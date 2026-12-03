// ============================================================================
// DATA-ACCESS LAYER
// Every read and write goes through this service. Each public method:
//   1. resolves the logged-in user from the session,
//   2. checks permissions (permissions.ts) — the UI hiding buttons is NOT the guard,
//   3. validates input,
//   4. mutates a copy of the database and commits it atomically through a StorageAdapter.
// Methods are async so a real HTTP backend can be dropped in behind the same interface.
// ============================================================================

import type {
  Attachment,
  AuditEntry,
  BankDetails,
  Database,
  Freelancer,
  FreelancerTaxProfile,
  Invoice,
  InvoiceStatus,
  Notification,
  RateSnapshot,
  Role,
  ServiceType,
  Settings,
  TaxBreakdown,
  TdsDeposit,
  User,
} from '../domain/types';
import { computeInvoiceTax, fyCumulative, recalculateSequence } from '../domain/tax';
import { financialYearOf, financialYearStarting, formatDate, formatMonth, isIsoDate, isValidCalendarDate, monthsOfFy, tdsDueDate, todayIso, type FinancialYear } from '../domain/dates';
import { formatINR } from '../domain/money';
import {
  checkGstin,
  GST_STATES,
  gstinStateCode,
  isValidAccountNumber,
  isValidEmail,
  isValidIfsc,
  isValidPan,
  isValidPhone,
  isValidUtr,
  maskTail,
  normaliseId,
} from '../domain/validation';
import { AuthError, NotFoundError, PermissionError, ValidationError } from './errors';
import { assertCan, assertCanEditInvoice, can, canSeeFreelancer, canSeeInvoice, isOwnFreelancer } from './permissions';
import { StorageFullError, type SessionStore, type StorageAdapter } from './storage';

export const DB_VERSION = 3;
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const ATTACHMENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MAX_TAXABLE = 10_00_00_000 * 100; // ₹10 crore sanity cap

// ---------- Inputs & views ----------

export interface FreelancerInput {
  name: string;
  email: string;
  phone: string;
  address: string;
  state: string;
  pan: string | null;
  gstRegistered: boolean;
  gstin: string | null;
  serviceType: ServiceType;
  bank: BankDetails | null;
}

export interface InvoiceInput {
  freelancerId: string;
  invoiceNumber: string;
  invoiceDate: string; // ISO
  description: string;
  taxableAmount: number; // paise
  /** undefined = keep existing; null = remove */
  attachment?: Attachment | null;
}

export interface FreelancerView extends Freelancer {
  /** true when PAN/GSTIN/account number have been masked for this viewer */
  masked: boolean;
  gstStateCode: string | null;
}

export interface InvoiceView extends Invoice {
  freelancerName: string;
  submittedByName: string;
  approvedByName: string | null;
  paidByName: string | null;
  rejectedByName: string | null;
}

export interface InvoiceFilter {
  freelancerId?: string;
  status?: InvoiceStatus;
  from?: string;
  to?: string;
  fy?: string;
  month?: string; // 'YYYY-MM'
  submittedBy?: string;
  search?: string;
}

export interface UserDirectoryEntry {
  id: string;
  name: string;
  role: Role;
  active: boolean;
}

export interface PublicConfig {
  companyName: string;
  currentFy: string;
  tdsThreshold: number;
  gstRate: number;
  fyStartMonth: number;
  fyStartDay: number;
}

export interface ExportTable {
  filename: string;
  sheetName: string;
  columns: { key: string; label: string; type: 'text' | 'money' | 'date' | 'number' | 'percent' }[];
  rows: Record<string, string | number | null>[];
}

export interface ServiceOptions {
  clock?: () => Date;
  /** Builds the initial database when storage is empty. */
  seed?: (now: Date) => Promise<Database>;
  idPrefix?: string;
}

type Listener = () => void;

export class InvoiceTrackerService {
  private db: Database;
  private listeners = new Set<Listener>();
  private clock: () => Date;
  private idCounter = 0;

  private constructor(
    private storage: StorageAdapter,
    private session: SessionStore,
    private options: ServiceOptions,
    db: Database,
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.db = db;
  }

  /** Opens the service, seeding storage with demo data if it is empty or from an older version. */
  static async open(storage: StorageAdapter, session: SessionStore, options: ServiceOptions = {}): Promise<InvoiceTrackerService> {
    const clock = options.clock ?? (() => new Date());
    let db = storage.load();
    if (!db || db.version !== DB_VERSION) {
      if (!options.seed) throw new Error('Database is empty and no seed function was provided.');
      db = await options.seed(clock());
      storage.save(db);
    }
    return new InvoiceTrackerService(storage, session, options, db);
  }

  // ======================= infrastructure =======================

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  private newId(prefix: string): string {
    this.idCounter++;
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${this.clock().getTime().toString(36)}${this.idCounter.toString(36)}${rand}`;
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private today(): string {
    return todayIso(this.clock());
  }

  /** Runs a mutation on a copy of the database and commits it only if everything succeeds. */
  private commit<T>(fn: (db: Database) => T): T {
    const draft = structuredClone(this.db);
    const result = fn(draft);
    try {
      this.storage.save(draft);
    } catch (e) {
      if (e instanceof StorageFullError) throw new ValidationError(e.message);
      throw e;
    }
    this.db = draft;
    this.emit();
    return result;
  }

  /** The logged-in user, freshly resolved from the database on every call. */
  private currentUser(): User {
    const id = this.session.get();
    if (!id) throw new AuthError();
    const user = this.db.users.find((u) => u.id === id);
    if (!user) throw new AuthError('Your session has expired. Please log in again.');
    if (!user.active) throw new AuthError('Your account has been deactivated.');
    return user;
  }

  private fyCfg() {
    return { fyStartMonth: this.db.settings.fyStartMonth, fyStartDay: this.db.settings.fyStartDay };
  }

  private fyOf(iso: string): string {
    return financialYearOf(iso, this.fyCfg()).label;
  }

  private currentFy(): FinancialYear {
    return financialYearOf(this.today(), this.fyCfg());
  }

  /** Resolve an FY label like '2026-27' to its date range using the current FY-start setting. */
  private fyByLabel(label: string): FinancialYear {
    const startYear = Number(label.slice(0, 4));
    if (!Number.isInteger(startYear)) throw new ValidationError(`Unknown financial year "${label}".`);
    return financialYearStarting(startYear, this.fyCfg());
  }

  private userName(id: string | null): string | null {
    if (!id) return null;
    return this.db.users.find((u) => u.id === id)?.name ?? 'Unknown user';
  }

  private audit(db: Database, actor: User, entry: Omit<AuditEntry, 'id' | 'at' | 'userId'>) {
    db.audit.push({ id: this.newId('aud'), at: this.now(), userId: actor.id, ...entry });
  }

  private notify(db: Database, userIds: string[], text: string, link: string) {
    for (const userId of new Set(userIds)) {
      db.notifications.push({ id: this.newId('ntf'), userId, at: this.now(), text, link, read: false });
    }
  }

  private activeAdminIds(db: Database, exceptId?: string): string[] {
    return db.users.filter((u) => u.role === 'Admin' && u.active && u.id !== exceptId).map((u) => u.id);
  }

  // ======================= auth =======================

  /** Prototype login: pick a seeded user by email. No password — replace with real auth later. */
  async login(email: string): Promise<User> {
    const user = this.db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    if (!user) throw new ValidationError('No user with that email.', { email: 'No user with that email.' });
    if (!user.active) throw new ValidationError('This user has been deactivated.', { email: 'This user has been deactivated.' });
    this.session.set(user.id);
    this.emit();
    return { ...user };
  }

  async logout(): Promise<void> {
    this.session.set(null);
    this.emit();
  }

  /** Returns the logged-in user, or null (never throws). */
  async me(): Promise<User | null> {
    try {
      return { ...this.currentUser() };
    } catch {
      return null;
    }
  }

  /** Users shown on the login screen (prototype only). */
  async loginOptions(): Promise<Pick<User, 'name' | 'email' | 'role'>[]> {
    return this.db.users
      .filter((u) => u.active)
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'Admin' ? -1 : 1))
      .map(({ name, email, role }) => ({ name, email, role }));
  }

  async userDirectory(): Promise<UserDirectoryEntry[]> {
    const user = this.currentUser();
    const visible = can(user, 'users.manage') ? this.db.users : this.db.users.filter((u) => u.role === 'Admin' || u.id === user.id);
    return visible.map(({ id, name, role, active }) => ({ id, name, role, active }));
  }

  async publicConfig(): Promise<PublicConfig> {
    this.currentUser();
    const s = this.db.settings;
    return {
      companyName: s.companyName,
      currentFy: this.currentFy().label,
      tdsThreshold: s.tdsThreshold,
      gstRate: s.gstRate,
      fyStartMonth: s.fyStartMonth,
      fyStartDay: s.fyStartDay,
    };
  }

  async listFinancialYears(): Promise<string[]> {
    const user = this.currentUser();
    const set = new Set(this.db.invoices.filter((i) => canSeeInvoice(user, i)).map((i) => i.fy));
    set.add(this.currentFy().label);
    return [...set].sort().reverse();
  }

  // ======================= freelancers =======================

  private toFreelancerView(f: Freelancer, user: User): FreelancerView {
    const sensitive = can(user, 'freelancer.viewSensitive') || isOwnFreelancer(user, f.id);
    const gstStateCode = gstinStateCode(f.gstin);
    if (sensitive) return { ...structuredClone(f), masked: false, gstStateCode };
    return {
      ...structuredClone(f),
      pan: maskTail(f.pan),
      gstin: maskTail(f.gstin),
      bank: f.bank ? { holder: f.bank.holder, ifsc: f.bank.ifsc, accountNumber: maskTail(f.bank.accountNumber)! } : null,
      masked: true,
      gstStateCode,
    };
  }

  async listFreelancers(): Promise<FreelancerView[]> {
    const user = this.currentUser();
    assertCan(user, 'freelancer.view');
    return this.db.freelancers.map((f) => this.toFreelancerView(f, user)).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getFreelancer(id: string): Promise<FreelancerView> {
    const user = this.currentUser();
    if (!canSeeFreelancer(user, id)) throw new PermissionError("view another freelancer's details");
    const f = this.db.freelancers.find((x) => x.id === id);
    if (!f) throw new NotFoundError('Freelancer');
    return this.toFreelancerView(f, user);
  }

  /** FY cumulative + threshold progress for every freelancer (Admin list screen). */
  async freelancerProgress(fy: string): Promise<Record<string, { cumulative: number; threshold: number; percent: number; invoiceCount: number }>> {
    const user = this.currentUser();
    assertCan(user, 'freelancer.view');
    const threshold = this.db.settings.tdsThreshold;
    const out: Record<string, { cumulative: number; threshold: number; percent: number; invoiceCount: number }> = {};
    for (const f of this.db.freelancers) {
      const invs = this.db.invoices.filter((i) => i.freelancerId === f.id && i.fy === fy);
      const cumulative = fyCumulative(invs);
      out[f.id] = { cumulative, threshold, percent: threshold > 0 ? (cumulative / threshold) * 100 : 0, invoiceCount: invs.length };
    }
    return out;
  }

  async freelancerSummary(id: string, fy: string) {
    const user = this.currentUser();
    if (!canSeeFreelancer(user, id)) throw new PermissionError("view another freelancer's details");
    const f = this.db.freelancers.find((x) => x.id === id);
    if (!f) throw new NotFoundError('Freelancer');
    const everyone = this.db.invoices.filter((i) => i.freelancerId === id);
    const all = everyone;
    const inFy = all.filter((i) => i.fy === fy);
    const live = inFy.filter((i) => i.status !== 'Rejected');
    const sum = (xs: Invoice[], fn: (i: Invoice) => number) => xs.reduce((s, i) => s + fn(i), 0);
    const threshold = this.db.settings.tdsThreshold;
    const cumulative = fyCumulative(everyone.filter((i) => i.fy === fy));
    return {
      fy,
      invoiceCount: inFy.length,
      taxable: sum(live, (i) => i.taxableAmount),
      gst: sum(live, (i) => i.tax.gstTotal),
      gross: sum(live, (i) => i.tax.gross),
      tds: sum(live, (i) => i.tax.tds),
      net: sum(live, (i) => i.tax.net),
      paid: sum(live.filter((i) => i.status === 'Paid'), (i) => i.tax.net),
      tdsOnPaid: sum(live.filter((i) => i.status === 'Paid'), (i) => i.tax.tds),
      outstanding: sum(live.filter((i) => i.status === 'Approved'), (i) => i.tax.net),
      cumulative,
      threshold,
      percent: threshold > 0 ? (cumulative / threshold) * 100 : 0,
      invoices: all.sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.seq - a.seq).map((i) => this.toInvoiceView(i, false)),
    };
  }

  private validateFreelancer(input: FreelancerInput, db: Database, existingId: string | null): { value: Omit<Freelancer, 'id' | 'status' | 'createdAt' | 'createdBy'>; errors: Record<string, string> } {
    const errors: Record<string, string> = {};
    const name = (input.name ?? '').trim();
    const email = (input.email ?? '').trim();
    const phone = (input.phone ?? '').trim();
    const address = (input.address ?? '').trim();
    const state = (input.state ?? '').trim();
    const pan = input.pan ? normaliseId(input.pan) : null;
    const gstin = input.gstRegistered && input.gstin ? normaliseId(input.gstin) : null;

    if (!name) errors.name = 'Name is required.';
    else if (name.length > 100) errors.name = 'Name must be 100 characters or fewer.';
    if (!email) errors.email = 'Email is required.';
    else if (!isValidEmail(email)) errors.email = 'Enter a valid email address.';
    if (!phone) errors.phone = 'Phone is required.';
    else if (!isValidPhone(phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number (optionally prefixed +91).';
    if (!address) errors.address = 'Address is required.';
    if (!state) errors.state = 'State is required.';
    if (input.serviceType !== 'Professional' && input.serviceType !== 'Technical') errors.serviceType = 'Choose Professional or Technical.';

    if (pan && !isValidPan(pan)) errors.pan = 'PAN must be in the format AAAAA9999A (5 letters, 4 digits, 1 letter).';
    if (pan && !errors.pan) {
      const dup = db.freelancers.find((f) => f.pan === pan && f.id !== existingId);
      if (dup) errors.pan = `Another freelancer (${dup.name}) already has this PAN.`;
    }

    if (input.gstRegistered) {
      if (!gstin) errors.gstin = 'GSTIN is required for GST-registered freelancers.';
      else {
        const g = checkGstin(gstin);
        if (!g.ok) errors.gstin = g.error;
        else {
          if (!pan && !errors.pan) errors.pan = `GST-registered freelancers have a PAN — the GSTIN suggests ${g.pan}.`;
          else if (pan && !errors.pan && g.pan !== pan) errors.gstin = `GSTIN characters 3–12 (${g.pan}) must match the PAN (${pan}).`;
          const dup = db.freelancers.find((f) => f.gstin === gstin && f.id !== existingId);
          if (dup && !errors.gstin) errors.gstin = `Another freelancer (${dup.name}) already has this GSTIN.`;
        }
      }
    }

    let bank: BankDetails | null = null;
    if (input.bank && (input.bank.holder?.trim() || input.bank.accountNumber?.trim() || input.bank.ifsc?.trim())) {
      const holder = input.bank.holder.trim();
      const accountNumber = input.bank.accountNumber.replace(/\s/g, '');
      const ifsc = normaliseId(input.bank.ifsc);
      if (!holder) errors['bank.holder'] = 'Account holder name is required.';
      if (!isValidAccountNumber(accountNumber)) errors['bank.accountNumber'] = 'Account number must be 9–18 digits.';
      if (!isValidIfsc(ifsc)) errors['bank.ifsc'] = 'IFSC must be 11 characters: 4 letters, 0, then 6 letters/digits (e.g. HDFC0001234).';
      bank = { holder, accountNumber, ifsc };
    }

    return {
      value: { name, email, phone, address, state, pan, gstRegistered: !!input.gstRegistered, gstin, serviceType: input.serviceType, bank },
      errors,
    };
  }

  async createFreelancer(input: FreelancerInput): Promise<FreelancerView> {
    const user = this.currentUser();
    assertCan(user, 'freelancer.create');
    return this.commit((db) => {
      const { value, errors } = this.validateFreelancer(input, db, null);
      if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted fields.', errors);
      const emailTaken = db.users.find((u) => u.email.toLowerCase() === value.email.toLowerCase());
      if (emailTaken) throw new ValidationError('Please fix the highlighted fields.', { email: `This email is already used by the login for ${emailTaken.name}.` });
      const f: Freelancer = { id: this.newId('fl'), ...value, status: 'active', createdAt: this.now(), createdBy: user.id };
      db.freelancers.push(f);
      // Every freelancer gets a login (prototype: no password) so they can raise invoices to the Admin.
      db.users.push({ id: `usr_${f.id}`, name: f.name, email: f.email, role: 'Freelancer', active: true, freelancerId: f.id });
      this.audit(db, user, { action: 'created', entityType: 'freelancer', entityId: f.id, summary: `Added freelancer ${f.name} (login: ${f.email})` });
      return this.toFreelancerView(f, user);
    });
  }

  /** Admin only. This is the ONLY way to change bank details after creation. */
  async updateFreelancer(id: string, input: FreelancerInput): Promise<FreelancerView> {
    const user = this.currentUser();
    assertCan(user, 'freelancer.update');
    return this.commit((db) => {
      const f = db.freelancers.find((x) => x.id === id);
      if (!f) throw new NotFoundError('Freelancer');
      const { value, errors } = this.validateFreelancer(input, db, id);
      if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted fields.', errors);
      const show = (k: string, v: unknown): string => {
        if (k === 'bank') {
          const b = v as BankDetails | null;
          return b ? `${b.holder} / ${maskTail(b.accountNumber)} / ${b.ifsc}` : '—';
        }
        if (typeof v === 'boolean') return v ? 'Yes' : 'No';
        return v == null || v === '' ? '—' : String(v);
      };
      const changes = (Object.keys(value) as (keyof typeof value)[])
        .filter((k) => JSON.stringify(f[k]) !== JSON.stringify(value[k]))
        .map((k) => ({ field: k, from: show(k, f[k]), to: show(k, value[k]) }));
      const login = db.users.find((u) => u.freelancerId === f.id);
      if (login && value.email.toLowerCase() !== login.email.toLowerCase()) {
        const taken = db.users.find((u) => u.id !== login.id && u.email.toLowerCase() === value.email.toLowerCase());
        if (taken) throw new ValidationError('Please fix the highlighted fields.', { email: `This email is already used by the login for ${taken.name}.` });
      }
      Object.assign(f, value);
      if (login) Object.assign(login, { name: f.name, email: f.email });
      if (changes.length) this.audit(db, user, { action: 'edited', entityType: 'freelancer', entityId: f.id, summary: `Edited freelancer ${f.name}`, changes });
      return this.toFreelancerView(f, user);
    });
  }

  async setFreelancerStatus(id: string, status: 'active' | 'inactive'): Promise<void> {
    const user = this.currentUser();
    assertCan(user, 'freelancer.setStatus');
    this.commit((db) => {
      const f = db.freelancers.find((x) => x.id === id);
      if (!f) throw new NotFoundError('Freelancer');
      if (f.status === status) return;
      f.status = status;
      // A deactivated freelancer can no longer log in; reactivating restores the login.
      for (const u of db.users) if (u.freelancerId === f.id) u.active = status === 'active';
      this.audit(db, user, {
        action: status === 'active' ? 'activated' : 'deactivated',
        entityType: 'freelancer',
        entityId: f.id,
        summary: `${status === 'active' ? 'Reactivated' : 'Deactivated'} freelancer ${f.name}`,
      });
    });
  }

  // ======================= invoices =======================

  private canSeeInvoice(user: User, inv: Pick<Invoice, 'freelancerId'>): boolean {
    return canSeeInvoice(user, inv);
  }

  private assertCanSeeInvoice(user: User, inv: Pick<Invoice, 'freelancerId'>): void {
    if (!this.canSeeInvoice(user, inv)) throw new PermissionError("view another freelancer's invoice");
  }

  /** Admins may raise invoices for any freelancer; a freelancer only in their own name. */
  private assertCanRaiseFor(user: User, freelancerId: string | undefined): void {
    if (!freelancerId || can(user, 'invoice.createForOthers')) return;
    if (!isOwnFreelancer(user, freelancerId)) throw new PermissionError('raise invoices on behalf of another freelancer');
  }

  /** Everyone who should hear about an invoice's progress: the freelancer's login and whoever entered it. */
  private invoiceWatchers(db: Database, inv: Invoice, actorId: string): string[] {
    const ids = db.users.filter((u) => u.active && u.freelancerId === inv.freelancerId).map((u) => u.id);
    ids.push(inv.submittedBy);
    return [...new Set(ids)].filter((id) => id !== actorId);
  }

  private toInvoiceView(i: Invoice, includeAttachmentData = true): InvoiceView {
    const copy = structuredClone(i);
    if (!includeAttachmentData && copy.attachment) copy.attachment = { ...copy.attachment, dataUrl: '' };
    return {
      ...copy,
      freelancerName: this.db.freelancers.find((f) => f.id === i.freelancerId)?.name ?? 'Unknown freelancer',
      submittedByName: this.userName(i.submittedBy) ?? '—',
      approvedByName: this.userName(i.approvedBy),
      paidByName: this.userName(i.paidBy),
      rejectedByName: this.userName(i.rejectedBy),
    };
  }

  async listInvoices(filter: InvoiceFilter = {}): Promise<InvoiceView[]> {
    const user = this.currentUser();
    assertCan(user, 'invoice.view');
    const q = filter.search?.trim().toLowerCase();
    return this.db.invoices
      .filter((i) => {
        if (!this.canSeeInvoice(user, i)) return false;
        if (filter.freelancerId && i.freelancerId !== filter.freelancerId) return false;
        if (filter.status && i.status !== filter.status) return false;
        if (filter.from && i.invoiceDate < filter.from) return false;
        if (filter.to && i.invoiceDate > filter.to) return false;
        if (filter.fy && i.fy !== filter.fy) return false;
        if (filter.month && !i.invoiceDate.startsWith(filter.month)) return false;
        if (filter.submittedBy && i.submittedBy !== filter.submittedBy) return false;
        if (q) {
          const fname = this.db.freelancers.find((f) => f.id === i.freelancerId)?.name.toLowerCase() ?? '';
          if (!i.invoiceNumber.toLowerCase().includes(q) && !fname.includes(q) && !i.description.toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.seq - a.seq)
      .map((i) => this.toInvoiceView(i, false));
  }

  async getInvoice(id: string): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.view');
    const inv = this.db.invoices.find((i) => i.id === id);
    if (!inv) throw new NotFoundError('Invoice');
    this.assertCanSeeInvoice(user, inv);
    return this.toInvoiceView(inv);
  }

  /** Audit trail of one invoice — Admin only. */
  async invoiceHistory(id: string): Promise<AuditEntry[]> {
    const user = this.currentUser();
    assertCan(user, 'audit.view');
    return structuredClone(this.db.audit.filter((a) => a.entityType === 'invoice' && a.entityId === id)).reverse();
  }

  private rateSnapshot(s: Settings): RateSnapshot {
    return { gstRate: s.gstRate, tdsRates: { ...s.tdsRates }, tdsThreshold: s.tdsThreshold, companyStateCode: s.companyStateCode };
  }

  private taxProfile(f: Freelancer): FreelancerTaxProfile {
    return { gstRegistered: f.gstRegistered, gstStateCode: gstinStateCode(f.gstin), hasPan: !!f.pan, serviceType: f.serviceType };
  }

  private isDuplicateNumber(db: Database, freelancerId: string, number: string, excludeId?: string): Invoice | undefined {
    const n = number.trim().toUpperCase();
    return db.invoices.find((i) => i.freelancerId === freelancerId && i.id !== excludeId && i.invoiceNumber.trim().toUpperCase() === n);
  }

  async checkDuplicateInvoiceNumber(freelancerId: string, invoiceNumber: string, excludeId?: string): Promise<{ duplicate: boolean; existing?: { id: string; status: InvoiceStatus; invoiceDate: string } }> {
    const user = this.currentUser();
    assertCan(user, 'invoice.view');
    if (!freelancerId || !invoiceNumber.trim()) return { duplicate: false };
    this.assertCanRaiseFor(user, freelancerId);
    const d = this.isDuplicateNumber(this.db, freelancerId, invoiceNumber, excludeId);
    if (!d) return { duplicate: false };
    return this.canSeeInvoice(user, d) ? { duplicate: true, existing: { id: d.id, status: d.status, invoiceDate: d.invoiceDate } } : { duplicate: true };
  }

  private validateInvoice(db: Database, input: InvoiceInput, existing: Invoice | null): Record<string, string> {
    const errors: Record<string, string> = {};
    const f = db.freelancers.find((x) => x.id === input.freelancerId);
    if (!input.freelancerId || !f) errors.freelancerId = 'Choose a freelancer.';
    else if (f.status !== 'active' && (!existing || existing.freelancerId !== f.id)) errors.freelancerId = `${f.name} is inactive — new invoices cannot be added.`;

    const num = (input.invoiceNumber ?? '').trim();
    if (!num) errors.invoiceNumber = "Enter the freelancer's invoice number.";
    else if (num.length > 40) errors.invoiceNumber = 'Invoice number must be 40 characters or fewer.';
    else if (f && this.isDuplicateNumber(db, f.id, num, existing?.id)) errors.invoiceNumber = `${f.name} already has an invoice numbered "${num}". Invoice numbers must be unique per freelancer.`;

    if (!input.invoiceDate || !isIsoDate(input.invoiceDate)) errors.invoiceDate = 'Enter a valid invoice date (DD-MM-YYYY).';
    else if (input.invoiceDate > this.today()) errors.invoiceDate = 'Invoice date cannot be in the future.';
    else if (input.invoiceDate < '2000-01-01') errors.invoiceDate = 'Invoice date looks too old.';

    const desc = (input.description ?? '').trim();
    if (!desc) errors.description = 'Describe the work invoiced.';
    else if (desc.length > 500) errors.description = 'Description must be 500 characters or fewer.';

    if (!Number.isInteger(input.taxableAmount) || input.taxableAmount <= 0) errors.taxableAmount = 'Enter a taxable amount greater than ₹0 (max 2 decimals).';
    else if (input.taxableAmount > MAX_TAXABLE) errors.taxableAmount = 'Amount exceeds ₹10,00,00,000 — please check.';

    if (input.attachment) {
      const a = input.attachment;
      if (!ATTACHMENT_TYPES.includes(a.type)) errors.attachment = 'Attachment must be a PDF, PNG, JPEG or WebP file.';
      else if (a.size > MAX_ATTACHMENT_BYTES) errors.attachment = 'Attachment must be 2 MB or smaller (browser storage limit in this prototype).';
      else if (!a.dataUrl?.startsWith('data:')) errors.attachment = 'Attachment could not be read.';
    }
    return errors;
  }

  /**
   * Live tax preview for the invoice form. Uses exactly the same calculation as saving.
   * Returns null when the inputs are not complete enough to calculate.
   */
  async previewInvoiceTax(input: Partial<InvoiceInput>, invoiceId?: string): Promise<{ tax: TaxBreakdown; fy: string; rates: RateSnapshot } | null> {
    const user = this.currentUser();
    const existing = invoiceId ? this.db.invoices.find((i) => i.id === invoiceId) ?? null : null;
    if (existing) assertCanEditInvoice(user, existing);
    else assertCan(user, 'invoice.create');
    this.assertCanRaiseFor(user, input.freelancerId);
    const f = this.db.freelancers.find((x) => x.id === input.freelancerId);
    if (!f || !input.invoiceDate || !isIsoDate(input.invoiceDate) || !input.taxableAmount || input.taxableAmount <= 0 || !Number.isInteger(input.taxableAmount)) return null;
    const fy = this.fyOf(input.invoiceDate);
    const rates = existing ? existing.rates : this.rateSnapshot(this.db.settings);
    const seq = existing ? existing.seq : Number.POSITIVE_INFINITY;
    const cumulativeBefore = fyCumulative(this.db.invoices.filter((i) => i.freelancerId === f.id && i.fy === fy && i.seq < seq && i.id !== invoiceId));
    const tax = computeInvoiceTax({ taxable: input.taxableAmount, rates, profile: this.taxProfile(f), cumulativeBefore });
    if (existing && existing.status === 'Rejected') tax.notes.push('This invoice is rejected and is excluded from the FY cumulative.');
    return { tax, fy, rates };
  }

  /**
   * Recalculates tax for every invoice of the given (freelancer, FY) groups.
   * Paid invoices stay frozen unless listed in `force`. Raises admin notifications on threshold crossings.
   */
  private recalcGroups(db: Database, actor: User, groups: [string, string][], force: Set<string>, reason: string, skipAudit: Set<string>, newId?: string) {
    const seen = new Set<string>();
    for (const [fid, fy] of groups) {
      const key = `${fid}|${fy}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const invs = db.invoices.filter((i) => i.freelancerId === fid && i.fy === fy);
      const crossed = (ignore?: string) => invs.some((i) => i.id !== ignore && i.status !== 'Rejected' && i.tax.thresholdState !== 'below');
      const crossedBefore = crossed(newId);
      const result = recalculateSequence(
        invs.map((i) => ({
          id: i.id,
          seq: i.seq,
          status: i.status,
          taxable: i.taxableAmount,
          rates: i.rates,
          profile: i.profile,
          // A forced (edited) rejected invoice gets a fresh calculation instead of keeping its stale one.
          tax: force.has(i.id) && i.status === 'Rejected' ? undefined : i.tax,
          frozen: i.status === 'Paid' && !force.has(i.id),
        })),
      );
      for (const inv of invs) {
        const next = result.get(inv.id)!;
        const prev = inv.tax;
        if (!skipAudit.has(inv.id) && (prev.tds !== next.tds || prev.net !== next.net || prev.gstTotal !== next.gstTotal)) {
          this.audit(db, actor, {
            action: 'tax-recalculated',
            entityType: 'invoice',
            entityId: inv.id,
            summary: `TDS recalculated on invoice ${inv.invoiceNumber} (${reason})`,
            changes: [
              { field: 'TDS', from: formatINR(prev.tds), to: formatINR(next.tds) },
              { field: 'Net payable', from: formatINR(prev.net), to: formatINR(next.net) },
            ],
          });
        }
        inv.tax = next;
      }
      if (!crossedBefore && crossed()) {
        const fl = db.freelancers.find((f) => f.id === fid);
        const crossing = invs.find((i) => i.status !== 'Rejected' && i.tax.thresholdState === 'crossed');
        this.notify(
          db,
          this.activeAdminIds(db),
          `${fl?.name ?? 'A freelancer'} crossed the TDS threshold for FY ${fy}` + (crossing ? ` on invoice ${crossing.invoiceNumber} — catch-up TDS ${formatINR(crossing.tax.tds)} applied.` : '.'),
          crossing ? `#/invoices/${crossing.id}` : `#/freelancers/${fid}`,
        );
      }
    }
  }

  async createInvoice(input: InvoiceInput): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.create');
    this.assertCanRaiseFor(user, input.freelancerId);
    return this.commit((db) => {
      const errors = this.validateInvoice(db, input, null);
      if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted fields.', errors);
      const f = db.freelancers.find((x) => x.id === input.freelancerId)!;
      const fy = this.fyOf(input.invoiceDate);
      const rates = this.rateSnapshot(db.settings);
      const profile = this.taxProfile(f);
      const cumulativeBefore = fyCumulative(db.invoices.filter((i) => i.freelancerId === f.id && i.fy === fy));
      const now = this.now();
      const inv: Invoice = {
        id: this.newId('inv'),
        seq: db.nextSeq++,
        freelancerId: f.id,
        invoiceNumber: input.invoiceNumber.trim(),
        invoiceDate: input.invoiceDate,
        description: input.description.trim(),
        taxableAmount: input.taxableAmount,
        fy,
        submittedBy: user.id,
        createdAt: now,
        updatedAt: now,
        status: 'Received',
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        paidBy: null,
        paidAt: null,
        paymentDate: null,
        utr: null,
        attachment: input.attachment ?? null,
        comments: [],
        rates,
        profile,
        tax: computeInvoiceTax({ taxable: input.taxableAmount, rates, profile, cumulativeBefore }),
      };
      db.invoices.push(inv);
      this.audit(db, user, {
        action: 'created',
        entityType: 'invoice',
        entityId: inv.id,
        summary: `Created invoice ${inv.invoiceNumber} for ${f.name} — taxable ${formatINR(inv.taxableAmount)}, net payable ${formatINR(inv.tax.net)}`,
      });
      this.recalcGroups(db, user, [[f.id, fy]], new Set(), `new invoice ${inv.invoiceNumber}`, new Set([inv.id]), inv.id);
      this.notify(db, this.activeAdminIds(db, user.id), `New invoice ${inv.invoiceNumber} from ${f.name} (${formatINR(inv.tax.gross)})${user.freelancerId === f.id ? '' : `, entered by ${user.name}`}.`, `#/invoices/${inv.id}`);
      return this.toInvoiceView(inv);
    });
  }

  async updateInvoice(id: string, input: InvoiceInput): Promise<InvoiceView> {
    const user = this.currentUser();
    const current = this.db.invoices.find((i) => i.id === id);
    if (!current) throw new NotFoundError('Invoice');
    assertCanEditInvoice(user, current);
    this.assertCanRaiseFor(user, input.freelancerId);
    return this.commit((db) => {
      const inv = db.invoices.find((i) => i.id === id)!;
      const errors = this.validateInvoice(db, input, inv);
      if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted fields.', errors);
      const f = db.freelancers.find((x) => x.id === input.freelancerId)!;
      const oldGroup: [string, string] = [inv.freelancerId, inv.fy];
      const before = { ...inv, tax: inv.tax };
      inv.freelancerId = f.id;
      inv.invoiceNumber = input.invoiceNumber.trim();
      inv.invoiceDate = input.invoiceDate;
      inv.description = input.description.trim();
      inv.taxableAmount = input.taxableAmount;
      inv.fy = this.fyOf(input.invoiceDate);
      if (input.attachment !== undefined) inv.attachment = input.attachment;
      inv.profile = this.taxProfile(f); // refresh freelancer details; rate snapshot is kept
      inv.updatedAt = this.now();
      this.recalcGroups(db, user, [oldGroup, [inv.freelancerId, inv.fy]], new Set([inv.id]), `invoice ${inv.invoiceNumber} edited`, new Set([inv.id]));

      const fname = (fid: string) => db.freelancers.find((x) => x.id === fid)?.name ?? fid;
      const changes: { field: string; from: string; to: string }[] = [];
      const cmp = (field: string, a: string, b: string) => a !== b && changes.push({ field, from: a, to: b });
      cmp('Freelancer', fname(before.freelancerId), fname(inv.freelancerId));
      cmp('Invoice number', before.invoiceNumber, inv.invoiceNumber);
      cmp('Invoice date', formatDate(before.invoiceDate), formatDate(inv.invoiceDate));
      cmp('Description', before.description, inv.description);
      cmp('Taxable amount', formatINR(before.taxableAmount), formatINR(inv.taxableAmount));
      cmp('Attachment', before.attachment?.name ?? '—', inv.attachment?.name ?? '—');
      cmp('GST', formatINR(before.tax.gstTotal), formatINR(inv.tax.gstTotal));
      cmp('TDS', formatINR(before.tax.tds), formatINR(inv.tax.tds));
      cmp('Net payable', formatINR(before.tax.net), formatINR(inv.tax.net));
      this.audit(db, user, {
        action: 'edited',
        entityType: 'invoice',
        entityId: inv.id,
        summary: `Edited invoice ${inv.invoiceNumber}${before.status !== 'Received' ? ` (status ${before.status})` : ''}`,
        changes,
      });
      return this.toInvoiceView(inv);
    });
  }

  async approveInvoice(id: string): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.approve');
    return this.commit((db) => {
      const inv = this.mustInvoice(db, id);
      if (inv.status !== 'Received') throw new ValidationError(`Only Received invoices can be approved (this one is ${inv.status}).`);
      inv.status = 'Approved';
      inv.approvedBy = user.id;
      inv.approvedAt = this.now();
      inv.updatedAt = this.now();
      this.audit(db, user, { action: 'approved', entityType: 'invoice', entityId: id, summary: `Approved invoice ${inv.invoiceNumber} — net payable ${formatINR(inv.tax.net)}` });
      this.notify(db, this.invoiceWatchers(db, inv, user.id), `Your invoice ${inv.invoiceNumber} (${this.flName(db, inv)}) was approved by ${user.name}.`, `#/invoices/${id}`);
      return this.toInvoiceView(inv);
    });
  }

  async rejectInvoice(id: string, reason: string): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.reject');
    const r = (reason ?? '').trim();
    if (r.length < 3) throw new ValidationError('A rejection reason is required.', { reason: 'A rejection reason is required.' });
    return this.commit((db) => {
      const inv = this.mustInvoice(db, id);
      if (inv.status !== 'Received' && inv.status !== 'Approved') throw new ValidationError(`Only Received or Approved invoices can be rejected (this one is ${inv.status}).`);
      const prev = inv.status;
      inv.status = 'Rejected';
      inv.rejectedBy = user.id;
      inv.rejectedAt = this.now();
      inv.rejectionReason = r;
      inv.approvedBy = null;
      inv.approvedAt = null;
      inv.updatedAt = this.now();
      this.audit(db, user, { action: 'rejected', entityType: 'invoice', entityId: id, summary: `Rejected invoice ${inv.invoiceNumber} (was ${prev}): ${r}` });
      this.recalcGroups(db, user, [[inv.freelancerId, inv.fy]], new Set(), `invoice ${inv.invoiceNumber} rejected`, new Set([inv.id]));
      this.notify(db, this.invoiceWatchers(db, inv, user.id), `Your invoice ${inv.invoiceNumber} (${this.flName(db, inv)}) was rejected: ${r}`, `#/invoices/${id}`);
      return this.toInvoiceView(inv);
    });
  }

  async markPaid(id: string, payment: { paymentDate: string; utr: string }): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.pay');
    return this.commit((db) => {
      const inv = this.mustInvoice(db, id);
      if (inv.status !== 'Approved') throw new ValidationError(`Only Approved invoices can be marked paid (this one is ${inv.status}).`);
      const errors: Record<string, string> = {};
      const utr = normaliseId(payment.utr ?? '');
      if (!payment.paymentDate || !isIsoDate(payment.paymentDate)) errors.paymentDate = 'Enter a valid payment date (DD-MM-YYYY).';
      else if (payment.paymentDate > this.today()) errors.paymentDate = 'Payment date cannot be in the future.';
      else if (payment.paymentDate < inv.invoiceDate) errors.paymentDate = `Payment date cannot be before the invoice date (${formatDate(inv.invoiceDate)}).`;
      if (!utr) errors.utr = 'UTR / bank reference is required.';
      else if (!isValidUtr(utr)) errors.utr = 'UTR must be 12–22 letters/digits (NEFT 16, RTGS 22, IMPS 12).';
      if (Object.keys(errors).length) throw new ValidationError('Please fix the payment details.', errors);
      inv.status = 'Paid';
      inv.paidBy = user.id;
      inv.paidAt = this.now();
      inv.paymentDate = payment.paymentDate;
      inv.utr = utr;
      inv.updatedAt = this.now();
      this.audit(db, user, { action: 'paid', entityType: 'invoice', entityId: id, summary: `Marked invoice ${inv.invoiceNumber} paid — ${formatINR(inv.tax.net)} on ${formatDate(inv.paymentDate)}, UTR ${utr}` });
      this.notify(db, this.invoiceWatchers(db, inv, user.id), `Your invoice ${inv.invoiceNumber} (${this.flName(db, inv)}) was paid: ${formatINR(inv.tax.net)}, UTR ${utr}.`, `#/invoices/${id}`);
      return this.toInvoiceView(inv);
    });
  }

  async reopenInvoice(id: string, reason: string): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.reopen');
    const r = (reason ?? '').trim();
    if (r.length < 3) throw new ValidationError('A reason is required to reopen an invoice.', { reason: 'A reason is required to reopen an invoice.' });
    return this.commit((db) => {
      const inv = this.mustInvoice(db, id);
      if (inv.status !== 'Paid' && inv.status !== 'Rejected') throw new ValidationError('Only Paid or Rejected invoices can be reopened.');
      const prev = inv.status;
      const detail = prev === 'Paid' ? ` (was paid ${formatDate(inv.paymentDate)}, UTR ${inv.utr})` : ` (was rejected: ${inv.rejectionReason})`;
      Object.assign(inv, {
        status: 'Received' as InvoiceStatus,
        approvedBy: null,
        approvedAt: null,
        paidBy: null,
        paidAt: null,
        paymentDate: null,
        utr: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        updatedAt: this.now(),
      });
      this.audit(db, user, { action: 'reopened', entityType: 'invoice', entityId: id, summary: `Reopened invoice ${inv.invoiceNumber} from ${prev}${detail}. Reason: ${r}` });
      this.recalcGroups(db, user, [[inv.freelancerId, inv.fy]], new Set([inv.id]), `invoice ${inv.invoiceNumber} reopened`, new Set());
      this.notify(db, this.invoiceWatchers(db, inv, user.id), `Your invoice ${inv.invoiceNumber} (${this.flName(db, inv)}) was reopened by ${user.name}: ${r}`, `#/invoices/${id}`);
      return this.toInvoiceView(inv);
    });
  }

  async addComment(id: string, text: string): Promise<InvoiceView> {
    const user = this.currentUser();
    assertCan(user, 'invoice.comment');
    const t = (text ?? '').trim();
    if (!t) throw new ValidationError('Comment cannot be empty.', { comment: 'Comment cannot be empty.' });
    if (t.length > 1000) throw new ValidationError('Comment must be 1000 characters or fewer.', { comment: 'Comment must be 1000 characters or fewer.' });
    return this.commit((db) => {
      const inv = this.mustInvoice(db, id);
      this.assertCanSeeInvoice(user, inv);
      inv.comments.push({ id: this.newId('cmt'), userId: user.id, text: t, at: this.now() });
      this.audit(db, user, { action: 'commented', entityType: 'invoice', entityId: id, summary: `Commented on invoice ${inv.invoiceNumber}` });
      return this.toInvoiceView(inv);
    });
  }

  private mustInvoice(db: Database, id: string): Invoice {
    const inv = db.invoices.find((i) => i.id === id);
    if (!inv) throw new NotFoundError('Invoice');
    return inv;
  }

  private flName(db: Database, inv: Invoice): string {
    return db.freelancers.find((f) => f.id === inv.freelancerId)?.name ?? 'freelancer';
  }

  // ======================= dashboards =======================

  async myDashboard() {
    const user = this.currentUser();
    assertCan(user, 'dashboard.own');
    const mine = this.db.invoices
      .filter((i) => (user.freelancerId ? i.freelancerId === user.freelancerId : i.submittedBy === user.id))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const by = (s: InvoiceStatus) => mine.filter((i) => i.status === s).map((i) => this.toInvoiceView(i, false));
    return { Received: by('Received'), Approved: by('Approved'), Paid: by('Paid'), Rejected: by('Rejected') };
  }

  async companyDashboard(fy: string) {
    const user = this.currentUser();
    assertCan(user, 'dashboard.company');
    const invs = this.db.invoices.filter((i) => i.fy === fy);
    const sum = (xs: Invoice[], fn: (i: Invoice) => number) => xs.reduce((s, i) => s + fn(i), 0);
    const live = invs.filter((i) => i.status !== 'Rejected');
    const approvedOrPaid = invs.filter((i) => i.status === 'Approved' || i.status === 'Paid');
    const paid = invs.filter((i) => i.status === 'Paid');
    const approved = invs.filter((i) => i.status === 'Approved');
    const received = invs.filter((i) => i.status === 'Received');
    const tdsDeducted = sum(approvedOrPaid, (i) => i.tax.tds);
    const tdsDeposited = this.db.tdsDeposits.filter((d) => d.fy === fy).reduce((s, d) => s + d.amount, 0);
    const fyObj = this.fyByLabel(fy);
    const monthly = monthsOfFy(fyObj).map((m) => {
      const xs = live.filter((i) => i.invoiceDate.startsWith(m));
      return { month: m, gross: sum(xs, (i) => i.tax.gross), count: xs.length };
    });
    return {
      fy,
      received: { count: invs.length, gross: sum(live, (i) => i.tax.gross), rejected: invs.length - live.length },
      approved: { count: approvedOrPaid.length, gross: sum(approvedOrPaid, (i) => i.tax.gross) },
      paid: { count: paid.length, net: sum(paid, (i) => i.tax.net) },
      outstanding: { count: approved.length, net: sum(approved, (i) => i.tax.net) },
      awaitingApproval: { count: received.length, net: sum(received, (i) => i.tax.net) },
      gstPaid: { cgst: sum(paid, (i) => i.tax.cgst), sgst: sum(paid, (i) => i.tax.sgst), igst: sum(paid, (i) => i.tax.igst) },
      tdsDeducted,
      tdsDeposited,
      tdsPending: tdsDeducted - tdsDeposited,
      monthly,
      watchlist: this.watchlistFor(fy),
    };
  }

  private watchlistFor(fy: string) {
    const threshold = this.db.settings.tdsThreshold;
    return this.db.freelancers
      .map((f) => {
        const cumulative = fyCumulative(this.db.invoices.filter((i) => i.freelancerId === f.id && i.fy === fy));
        const percent = threshold > 0 ? (cumulative / threshold) * 100 : 0;
        return { freelancerId: f.id, name: f.name, serviceType: f.serviceType, panProvided: !!f.pan, status: f.status, cumulative, threshold, percent, crossed: cumulative > threshold };
      })
      .filter((w) => w.percent >= 80)
      .sort((a, b) => b.percent - a.percent);
  }

  async tdsWatchlist(fy: string) {
    const user = this.currentUser();
    assertCan(user, 'tds.watchlist');
    return this.watchlistFor(fy);
  }

  // ======================= reports (Admin) =======================

  private reportInvoices(fy: string, month: string | null, includeReceived: boolean) {
    return this.db.invoices
      .filter((i) => i.fy === fy && (!month || i.invoiceDate.startsWith(month)))
      .filter((i) => i.status === 'Approved' || i.status === 'Paid' || (includeReceived && i.status === 'Received'))
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.seq - b.seq);
  }

  async tdsMonthlyReport(fy: string, month: string | null, includeReceived = false) {
    const user = this.currentUser();
    assertCan(user, 'reports.view');
    const rows = this.reportInvoices(fy, month, includeReceived)
      .filter((i) => i.tax.tds > 0)
      .map((i) => {
        const f = this.db.freelancers.find((x) => x.id === i.freelancerId)!;
        return {
          invoiceId: i.id,
          month: i.invoiceDate.slice(0, 7),
          freelancer: f.name,
          pan: f.pan ?? 'PAN NOT PROVIDED',
          nature: i.tax.tdsRateBasis,
          rate: i.tax.tdsRate,
          invoiceNumber: i.invoiceNumber,
          invoiceDate: i.invoiceDate,
          status: i.status,
          taxable: i.taxableAmount,
          tdsBase: i.tax.tdsBase,
          tds: i.tax.tds,
          catchUp: i.tax.thresholdState === 'crossed',
        };
      });
    const byFreelancer = new Map<string, { freelancer: string; pan: string; nature: string; rate: number; tdsBase: number; tds: number; count: number }>();
    for (const r of rows) {
      const k = `${r.freelancer}|${r.pan}|${r.rate}`;
      const cur = byFreelancer.get(k) ?? { freelancer: r.freelancer, pan: r.pan, nature: r.nature, rate: r.rate, tdsBase: 0, tds: 0, count: 0 };
      cur.tdsBase += r.tdsBase;
      cur.tds += r.tds;
      cur.count++;
      byFreelancer.set(k, cur);
    }
    const total = rows.reduce((s, r) => s + r.tds, 0);
    const deposits = this.db.tdsDeposits.filter((d) => d.fy === fy && (!month || d.month === month));
    const deposited = deposits.reduce((s, d) => s + d.amount, 0);
    return { fy, month, rows, summary: [...byFreelancer.values()], total, deposits: structuredClone(deposits), deposited, dueDate: month ? tdsDueDate(month) : null };
  }

  async gstMonthlyReport(fy: string, month: string | null, includeReceived = false) {
    const user = this.currentUser();
    assertCan(user, 'reports.view');
    const rows = this.reportInvoices(fy, month, includeReceived)
      .filter((i) => i.tax.gstTotal > 0)
      .map((i) => {
        const f = this.db.freelancers.find((x) => x.id === i.freelancerId)!;
        return {
          invoiceId: i.id,
          freelancer: f.name,
          gstin: f.gstin ?? '—',
          supplierState: GST_STATES[i.profile.gstStateCode ?? ''] ?? '—',
          invoiceNumber: i.invoiceNumber,
          invoiceDate: i.invoiceDate,
          status: i.status,
          taxable: i.taxableAmount,
          cgst: i.tax.cgst,
          sgst: i.tax.sgst,
          igst: i.tax.igst,
          gstTotal: i.tax.gstTotal,
          gross: i.tax.gross,
        };
      });
    const totals = rows.reduce(
      (t, r) => ({ taxable: t.taxable + r.taxable, cgst: t.cgst + r.cgst, sgst: t.sgst + r.sgst, igst: t.igst + r.igst, gstTotal: t.gstTotal + r.gstTotal, gross: t.gross + r.gross }),
      { taxable: 0, cgst: 0, sgst: 0, igst: 0, gstTotal: 0, gross: 0 },
    );
    return { fy, month, rows, totals };
  }

  async freelancerLedger(freelancerId: string, fy: string) {
    const user = this.currentUser();
    assertCan(user, 'reports.view');
    const f = this.db.freelancers.find((x) => x.id === freelancerId);
    if (!f) throw new NotFoundError('Freelancer');
    const invs = this.db.invoices.filter((i) => i.freelancerId === freelancerId && i.fy === fy && i.status !== 'Rejected');
    type Entry = { date: string; particulars: string; invoiceNumber: string; gross: number | null; tds: number | null; credit: number | null; debit: number | null; balance: number; sort: string };
    const entries: Omit<Entry, 'balance'>[] = [];
    for (const i of invs) {
      entries.push({
        date: i.invoiceDate,
        particulars: `Invoice ${i.invoiceNumber}${i.status === 'Received' ? ' (awaiting approval)' : ''}${i.tax.thresholdState === 'crossed' ? ' — catch-up TDS' : ''}`,
        invoiceNumber: i.invoiceNumber,
        gross: i.tax.gross,
        tds: i.tax.tds,
        credit: i.tax.net,
        debit: null,
        sort: `${i.invoiceDate}|0|${String(i.seq).padStart(6, '0')}`,
      });
      if (i.status === 'Paid' && i.paymentDate) {
        entries.push({ date: i.paymentDate, particulars: `Payment — UTR ${i.utr}`, invoiceNumber: i.invoiceNumber, gross: null, tds: null, credit: null, debit: i.tax.net, sort: `${i.paymentDate}|1|${String(i.seq).padStart(6, '0')}` });
      }
    }
    entries.sort((a, b) => a.sort.localeCompare(b.sort));
    let bal = 0;
    const rows: Entry[] = entries.map((e) => {
      bal += (e.credit ?? 0) - (e.debit ?? 0);
      return { ...e, balance: bal };
    });
    const tot = (k: 'gross' | 'tds' | 'credit' | 'debit') => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
    return {
      freelancer: this.toFreelancerView(f, user),
      fy,
      rows,
      totals: { gross: tot('gross'), tds: tot('tds'), credit: tot('credit'), debit: tot('debit'), closing: bal },
    };
  }

  async recordTdsDeposit(input: { fy: string; month: string; amount: number; challanNo: string; depositDate: string }): Promise<TdsDeposit> {
    const user = this.currentUser();
    assertCan(user, 'tds.deposit');
    const errors: Record<string, string> = {};
    const fyObj = this.fyByLabel(input.fy);
    if (!monthsOfFy(fyObj).includes(input.month)) errors.month = 'Choose a month within the financial year.';
    if (!Number.isInteger(input.amount) || input.amount <= 0) errors.amount = 'Enter the deposited amount.';
    const challan = (input.challanNo ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9/-]{5,30}$/.test(challan)) errors.challanNo = 'Enter the challan / CIN reference (5–30 letters, digits, / or -).';
    if (!input.depositDate || !isIsoDate(input.depositDate)) errors.depositDate = 'Enter a valid deposit date (DD-MM-YYYY).';
    else if (input.depositDate > this.today()) errors.depositDate = 'Deposit date cannot be in the future.';
    if (Object.keys(errors).length) throw new ValidationError('Please fix the deposit details.', errors);
    return this.commit((db) => {
      const d: TdsDeposit = { id: this.newId('tdsd'), fy: input.fy, month: input.month, amount: input.amount, challanNo: challan, depositDate: input.depositDate, recordedBy: user.id, recordedAt: this.now() };
      db.tdsDeposits.push(d);
      this.audit(db, user, { action: 'tds-deposited', entityType: 'tds-deposit', entityId: d.id, summary: `Recorded TDS deposit of ${formatINR(d.amount)} for ${formatMonth(d.month)} (challan ${challan}, ${formatDate(d.depositDate)})` });
      return { ...d };
    });
  }

  /**
   * Builds an export table. Permission is checked here, so a Freelancer cannot export
   * (in particular cannot export bank details) even by calling this directly.
   */
  async exportTable(kind: 'tds' | 'gst' | 'ledger' | 'freelancers' | 'invoices', params: { fy?: string; month?: string | null; freelancerId?: string; includeReceived?: boolean; filter?: InvoiceFilter } = {}): Promise<ExportTable> {
    const user = this.currentUser();
    assertCan(user, 'reports.export');
    if (kind === 'freelancers') assertCan(user, 'freelancer.exportBank');
    const fy = params.fy ?? this.currentFy().label;
    const suffix = params.month ? params.month : `FY${fy}`;
    let table: ExportTable;
    if (kind === 'tds') {
      const r = await this.tdsMonthlyReport(fy, params.month ?? null, params.includeReceived);
      table = {
        filename: `tds-summary-${suffix}`,
        sheetName: 'TDS summary',
        columns: [
          { key: 'month', label: 'Month', type: 'text' },
          { key: 'freelancer', label: 'Freelancer', type: 'text' },
          { key: 'pan', label: 'PAN', type: 'text' },
          { key: 'nature', label: 'Nature', type: 'text' },
          { key: 'rate', label: 'TDS rate %', type: 'percent' },
          { key: 'invoiceNumber', label: 'Invoice no.', type: 'text' },
          { key: 'invoiceDate', label: 'Invoice date', type: 'date' },
          { key: 'status', label: 'Status', type: 'text' },
          { key: 'tdsBase', label: 'TDS base (₹)', type: 'money' },
          { key: 'tds', label: 'TDS (₹)', type: 'money' },
          { key: 'catchUp', label: 'Catch-up', type: 'text' },
        ],
        rows: r.rows.map((x) => ({ ...x, month: formatMonth(x.month), catchUp: x.catchUp ? 'Yes' : '' })),
      };
    } else if (kind === 'gst') {
      const r = await this.gstMonthlyReport(fy, params.month ?? null, params.includeReceived);
      table = {
        filename: `gst-summary-${suffix}`,
        sheetName: 'GST summary',
        columns: [
          { key: 'freelancer', label: 'Supplier', type: 'text' },
          { key: 'gstin', label: 'GSTIN', type: 'text' },
          { key: 'supplierState', label: 'Supplier state', type: 'text' },
          { key: 'invoiceNumber', label: 'Invoice no.', type: 'text' },
          { key: 'invoiceDate', label: 'Invoice date', type: 'date' },
          { key: 'status', label: 'Status', type: 'text' },
          { key: 'taxable', label: 'Taxable (₹)', type: 'money' },
          { key: 'cgst', label: 'CGST (₹)', type: 'money' },
          { key: 'sgst', label: 'SGST (₹)', type: 'money' },
          { key: 'igst', label: 'IGST (₹)', type: 'money' },
          { key: 'gstTotal', label: 'Total GST (₹)', type: 'money' },
          { key: 'gross', label: 'Invoice value (₹)', type: 'money' },
        ],
        rows: r.rows,
      };
    } else if (kind === 'ledger') {
      if (!params.freelancerId) throw new ValidationError('Choose a freelancer.');
      const r = await this.freelancerLedger(params.freelancerId, fy);
      table = {
        filename: `ledger-${r.freelancer.name.replace(/\W+/g, '-').toLowerCase()}-FY${fy}`,
        sheetName: 'Ledger',
        columns: [
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'particulars', label: 'Particulars', type: 'text' },
          { key: 'gross', label: 'Invoice value (₹)', type: 'money' },
          { key: 'tds', label: 'TDS (₹)', type: 'money' },
          { key: 'credit', label: 'Net payable – Cr (₹)', type: 'money' },
          { key: 'debit', label: 'Paid – Dr (₹)', type: 'money' },
          { key: 'balance', label: 'Balance payable (₹)', type: 'money' },
        ],
        rows: r.rows,
      };
    } else if (kind === 'freelancers') {
      table = {
        filename: 'freelancer-master',
        sheetName: 'Freelancers',
        columns: [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'email', label: 'Email', type: 'text' },
          { key: 'phone', label: 'Phone', type: 'text' },
          { key: 'state', label: 'State', type: 'text' },
          { key: 'pan', label: 'PAN', type: 'text' },
          { key: 'gstin', label: 'GSTIN', type: 'text' },
          { key: 'serviceType', label: 'Service type', type: 'text' },
          { key: 'holder', label: 'Account holder', type: 'text' },
          { key: 'accountNumber', label: 'Account number', type: 'text' },
          { key: 'ifsc', label: 'IFSC', type: 'text' },
          { key: 'status', label: 'Status', type: 'text' },
        ],
        rows: this.db.freelancers.map((f) => ({
          name: f.name,
          email: f.email,
          phone: f.phone,
          state: f.state,
          pan: f.pan ?? 'PAN not provided',
          gstin: f.gstin ?? 'Not registered',
          serviceType: f.serviceType,
          holder: f.bank?.holder ?? '',
          accountNumber: f.bank?.accountNumber ?? '',
          ifsc: f.bank?.ifsc ?? '',
          status: f.status,
        })),
      };
    } else {
      const list = await this.listInvoices(params.filter ?? {});
      table = {
        filename: 'invoices',
        sheetName: 'Invoices',
        columns: [
          { key: 'freelancerName', label: 'Freelancer', type: 'text' },
          { key: 'invoiceNumber', label: 'Invoice no.', type: 'text' },
          { key: 'invoiceDate', label: 'Invoice date', type: 'date' },
          { key: 'fy', label: 'FY', type: 'text' },
          { key: 'status', label: 'Status', type: 'text' },
          { key: 'taxable', label: 'Taxable (₹)', type: 'money' },
          { key: 'cgst', label: 'CGST (₹)', type: 'money' },
          { key: 'sgst', label: 'SGST (₹)', type: 'money' },
          { key: 'igst', label: 'IGST (₹)', type: 'money' },
          { key: 'gross', label: 'Gross (₹)', type: 'money' },
          { key: 'tds', label: 'TDS (₹)', type: 'money' },
          { key: 'net', label: 'Net payable (₹)', type: 'money' },
          { key: 'submittedByName', label: 'Submitted by', type: 'text' },
          { key: 'paymentDate', label: 'Payment date', type: 'date' },
          { key: 'utr', label: 'UTR', type: 'text' },
        ],
        rows: list.map((i) => ({
          freelancerName: i.freelancerName,
          invoiceNumber: i.invoiceNumber,
          invoiceDate: i.invoiceDate,
          fy: i.fy,
          status: i.status,
          taxable: i.taxableAmount,
          cgst: i.tax.cgst,
          sgst: i.tax.sgst,
          igst: i.tax.igst,
          gross: i.tax.gross,
          tds: i.tax.tds,
          net: i.tax.net,
          submittedByName: i.submittedByName,
          paymentDate: i.paymentDate,
          utr: i.utr,
        })),
      };
    }
    this.commit((db) => this.audit(db, user, { action: 'exported', entityType: 'report', entityId: kind, summary: `Exported ${table.sheetName} (${table.rows.length} rows)` }));
    return table;
  }

  // ======================= audit =======================

  async auditLog(filter: { action?: string; userId?: string; entityType?: string; search?: string } = {}): Promise<(AuditEntry & { userName: string })[]> {
    const user = this.currentUser();
    assertCan(user, 'audit.view');
    const q = filter.search?.trim().toLowerCase();
    return this.db.audit
      .filter((a) => (!filter.action || a.action === filter.action) && (!filter.userId || a.userId === filter.userId) && (!filter.entityType || a.entityType === filter.entityType) && (!q || a.summary.toLowerCase().includes(q)))
      .slice()
      .reverse()
      .map((a) => ({ ...structuredClone(a), userName: this.userName(a.userId) ?? '—' }));
  }

  // ======================= settings & users (Admin) =======================

  async getSettings(): Promise<Settings> {
    const user = this.currentUser();
    assertCan(user, 'settings.view');
    return structuredClone(this.db.settings);
  }

  async updateSettings(input: Settings): Promise<Settings> {
    const user = this.currentUser();
    assertCan(user, 'settings.edit');
    const errors: Record<string, string> = {};
    const s: Settings = {
      companyName: (input.companyName ?? '').trim(),
      companyGstin: normaliseId(input.companyGstin ?? ''),
      companyStateCode: input.companyStateCode,
      gstRate: Number(input.gstRate),
      tdsRates: { professional: Number(input.tdsRates?.professional), technical: Number(input.tdsRates?.technical), noPan: Number(input.tdsRates?.noPan) },
      tdsThreshold: input.tdsThreshold,
      fyStartMonth: Number(input.fyStartMonth),
      fyStartDay: Number(input.fyStartDay),
    };
    if (!s.companyName) errors.companyName = 'Company name is required.';
    if (!GST_STATES[s.companyStateCode]) errors.companyStateCode = 'Choose the company state.';
    const g = checkGstin(s.companyGstin);
    if (!g.ok) errors.companyGstin = g.error;
    else if (g.stateCode !== s.companyStateCode) errors.companyGstin = `GSTIN state code (${g.stateCode}) does not match the company state (${s.companyStateCode}).`;
    const rateOk = (r: number) => Number.isFinite(r) && r >= 0 && r <= 50 && Math.round(r * 100) === r * 100;
    if (!rateOk(s.gstRate)) errors.gstRate = 'GST rate must be between 0 and 50 (max 2 decimals).';
    if (!rateOk(s.tdsRates.professional)) errors['tdsRates.professional'] = 'Rate must be between 0 and 50.';
    if (!rateOk(s.tdsRates.technical)) errors['tdsRates.technical'] = 'Rate must be between 0 and 50.';
    if (!rateOk(s.tdsRates.noPan)) errors['tdsRates.noPan'] = 'Rate must be between 0 and 50.';
    if (!Number.isInteger(s.tdsThreshold) || s.tdsThreshold <= 0) errors.tdsThreshold = 'Threshold must be greater than ₹0.';
    if (!isValidCalendarDate(2025, s.fyStartMonth, s.fyStartDay)) errors.fyStartDay = 'Choose a valid FY start day for that month.';
    if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted settings.', errors);
    return this.commit((db) => {
      const before = db.settings;
      const flat = (x: Settings): Record<string, string> => ({
        'Company name': x.companyName,
        'Company GSTIN': x.companyGstin,
        'Company state': x.companyStateCode,
        'GST rate': `${x.gstRate}%`,
        'TDS Professional': `${x.tdsRates.professional}%`,
        'TDS Technical': `${x.tdsRates.technical}%`,
        'TDS No-PAN': `${x.tdsRates.noPan}%`,
        'TDS threshold': formatINR(x.tdsThreshold),
        'FY start': `${x.fyStartDay}/${x.fyStartMonth}`,
      });
      const a = flat(before);
      const b = flat(s);
      const changes = Object.keys(a).filter((k) => a[k] !== b[k]).map((k) => ({ field: k, from: a[k], to: b[k] }));
      db.settings = s;
      if (changes.length) this.audit(db, user, { action: 'settings-changed', entityType: 'settings', entityId: 'settings', summary: 'Changed settings (applies to new invoices only)', changes });
      return structuredClone(s);
    });
  }

  async listUsers(): Promise<User[]> {
    const user = this.currentUser();
    assertCan(user, 'users.manage');
    return structuredClone(this.db.users);
  }

  private validateUser(db: Database, input: { name: string; email: string; role: Role }, existingId: string | null) {
    const errors: Record<string, string> = {};
    const name = (input.name ?? '').trim();
    const email = (input.email ?? '').trim().toLowerCase();
    if (!name) errors.name = 'Name is required.';
    if (!isValidEmail(email)) errors.email = 'Enter a valid email address.';
    else if (db.users.some((u) => u.email.toLowerCase() === email && u.id !== existingId)) errors.email = 'A user with this email already exists.';
    if (input.role !== 'Admin') errors.role = 'Only Admin accounts are added here. Freelancer logins are created when you add a freelancer.';
    if (Object.keys(errors).length) throw new ValidationError('Please fix the highlighted fields.', errors);
    return { name, email, role: input.role };
  }

  async addUser(input: { name: string; email: string; role: Role }): Promise<User> {
    const user = this.currentUser();
    assertCan(user, 'users.manage');
    return this.commit((db) => {
      const v = this.validateUser(db, input, null);
      const u: User = { id: this.newId('usr'), ...v, active: true, freelancerId: null };
      db.users.push(u);
      this.audit(db, user, { action: 'created', entityType: 'user', entityId: u.id, summary: `Added user ${u.name} (${u.role})` });
      return { ...u };
    });
  }

  async updateUser(id: string, input: { name: string; email: string; role: Role }): Promise<User> {
    const user = this.currentUser();
    assertCan(user, 'users.manage');
    return this.commit((db) => {
      const u = db.users.find((x) => x.id === id);
      if (!u) throw new NotFoundError('User');
      if (u.role === 'Freelancer') throw new ValidationError("Freelancer logins follow the freelancer's record — edit the freelancer instead.");
      const v = this.validateUser(db, input, id);
      const changes = (['name', 'email', 'role'] as const).filter((k) => u[k] !== v[k]).map((k) => ({ field: k, from: u[k], to: v[k] }));
      Object.assign(u, v);
      if (changes.length) this.audit(db, user, { action: 'edited', entityType: 'user', entityId: u.id, summary: `Edited user ${u.name}`, changes });
      return { ...u };
    });
  }

  /** "Removing" a user deactivates them so their history in invoices and the audit log stays intact. */
  async setUserActive(id: string, active: boolean): Promise<void> {
    const user = this.currentUser();
    assertCan(user, 'users.manage');
    this.commit((db) => {
      const u = db.users.find((x) => x.id === id);
      if (!u) throw new NotFoundError('User');
      if (u.role === 'Freelancer') throw new ValidationError("Freelancer logins follow the freelancer's status — deactivate or reactivate the freelancer instead.");
      if (!active) {
        if (u.id === user.id) throw new ValidationError('You cannot remove yourself.');
        if (u.role === 'Admin' && this.activeAdminIds(db, u.id).length === 0) throw new ValidationError('At least one active Admin is required.');
      }
      if (u.active === active) return;
      u.active = active;
      this.audit(db, user, { action: active ? 'activated' : 'deactivated', entityType: 'user', entityId: u.id, summary: `${active ? 'Restored' : 'Removed'} user ${u.name}` });
    });
  }

  async resetDemoData(): Promise<void> {
    const user = this.currentUser();
    assertCan(user, 'data.reset');
    if (!this.options.seed) throw new Error('No seed available.');
    const fresh = await this.options.seed(this.clock());
    this.storage.save(fresh);
    this.db = fresh;
    if (!fresh.users.some((u) => u.id === user.id && u.active)) this.session.set(null);
    this.emit();
  }

  // ======================= notifications =======================

  async notifications(): Promise<Notification[]> {
    const user = this.currentUser();
    return structuredClone(this.db.notifications.filter((n) => n.userId === user.id)).reverse();
  }

  async markNotificationsRead(ids?: string[]): Promise<void> {
    const user = this.currentUser();
    this.commit((db) => {
      for (const n of db.notifications) if (n.userId === user.id && (!ids || ids.includes(n.id))) n.read = true;
    });
  }
}

export { PermissionError };
