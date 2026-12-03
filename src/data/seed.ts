// Demo data. Built by replaying realistic actions THROUGH the service (as the right user,
// at the right simulated time), so every seeded tax figure comes from the real tax module.
// Dates are relative to "now": the previous financial year in full, and the current FY up to today.

import type { Database, Settings, User } from '../domain/types';
import { financialYearOf, todayIso } from '../domain/dates';
import { rupees } from '../domain/money';
import { gstinCheckChar } from '../domain/validation';
import { InvoiceTrackerService, DB_VERSION, type FreelancerInput } from './service';
import { MemoryAdapter, MemorySession } from './storage';

// The Admin is the head of the company; freelancers raise their invoices to her.
// Each freelancer's login is created automatically when the Admin adds the freelancer.
export const SEED_USERS: User[] = [{ id: 'usr_admin', name: 'Meera Shah', email: 'meera.shah@example.com', role: 'Admin', active: true, freelancerId: null }];

const gstin = (state: string, pan: string) => {
  const first14 = `${state}${pan}1Z`;
  return first14 + gstinCheckChar(first14);
};

export const DEFAULT_SETTINGS: Settings = {
  companyName: 'Your Company Pvt Ltd',
  companyGstin: gstin('27', 'AAHCY4821M'),
  companyStateCode: '27',
  gstRate: 18,
  tdsRates: { professional: 10, technical: 2, noPan: 20 },
  tdsThreshold: rupees(50000),
  fyStartMonth: 4,
  fyStartDay: 1,
};

type FKey = 'ananya' | 'rohan' | 'priya' | 'arjun' | 'sneha' | 'vikram' | 'farah' | 'deepak';

const FREELANCERS: Record<FKey, FreelancerInput & { prefix: string; work: string[]; createdBy: string; inCurrentFyOnly?: boolean }> = {
  ananya: {
    name: 'Ananya Iyer', email: 'ananya.iyer@gmail.com', phone: '9845012345', address: '14, 3rd Cross, Indiranagar, Bengaluru 560038', state: 'Karnataka',
    pan: 'AQIPI7345K', gstRegistered: true, gstin: gstin('29', 'AQIPI7345K'), serviceType: 'Professional',
    bank: { holder: 'Ananya Iyer', accountNumber: '50100234567812', ifsc: 'HDFC0000523' },
    prefix: 'AI', work: ['Brand strategy workshop', 'Website copywriting – product pages', 'Campaign messaging framework', 'Quarterly content audit'], createdBy: 'usr_admin',
  },
  rohan: {
    name: 'Rohan Deshpande', email: 'rohan.d@outlook.com', phone: '9822034567', address: 'Flat 7, Sai Heights, Kothrud, Pune 411038', state: 'Maharashtra',
    pan: 'BDRPD5521L', gstRegistered: true, gstin: gstin('27', 'BDRPD5521L'), serviceType: 'Technical',
    bank: { holder: 'Rohan Deshpande', accountNumber: '002301567890', ifsc: 'ICIC0000023' },
    prefix: 'RD', work: ['API integration – payments module', 'Cloud migration sprint', 'Mobile app bug-fix sprint', 'Performance tuning of reporting service'], createdBy: 'usr_admin',
  },
  priya: {
    name: 'Priya Nair', email: 'priya.nair.design@gmail.com', phone: '9447098765', address: 'TC 25/1432, Vazhuthacaud, Thiruvananthapuram 695014', state: 'Kerala',
    pan: 'CKNPN3318F', gstRegistered: false, gstin: null, serviceType: 'Professional',
    bank: { holder: 'Priya Nair', accountNumber: '67220145983', ifsc: 'SBIN0070028' },
    prefix: 'PN', work: ['Illustrations for annual report', 'Social media creative pack', 'Brochure layout and design'], createdBy: 'usr_admin',
  },
  arjun: {
    name: 'Arjun Mehta', email: 'arjun.mehta.dev@gmail.com', phone: '9925011223', address: '22 Satellite Road, Ahmedabad 380015', state: 'Gujarat',
    pan: 'AMHPM9012R', gstRegistered: true, gstin: gstin('24', 'AMHPM9012R'), serviceType: 'Technical',
    bank: { holder: 'Arjun Mehta', accountNumber: '918010045678123', ifsc: 'UTIB0000456' },
    prefix: 'AM', work: ['Database maintenance', 'Server hardening', 'CI pipeline setup', 'Data backup automation'], createdBy: 'usr_admin',
  },
  sneha: {
    name: 'Sneha Kulkarni', email: 'sneha.k.translations@gmail.com', phone: '9890456712', address: '5 Prabhat Road, Erandwane, Pune 411004', state: 'Maharashtra',
    pan: null, gstRegistered: false, gstin: null, serviceType: 'Professional',
    bank: { holder: 'Sneha Kulkarni', accountNumber: '3711452289', ifsc: 'KKBK0001766' },
    prefix: 'SK', work: ['Marathi translation – user manual', 'Hindi localisation of website', 'Translation review'], createdBy: 'usr_admin', inCurrentFyOnly: true,
  },
  vikram: {
    name: 'Vikram Singh', email: 'vikram.singh.photo@gmail.com', phone: '9810077889', address: 'B-12, Lajpat Nagar II, New Delhi 110024', state: 'Delhi',
    pan: 'DVSPS4467H', gstRegistered: true, gstin: gstin('07', 'DVSPS4467H'), serviceType: 'Professional',
    bank: { holder: 'Vikram Singh', accountNumber: '15670100023456', ifsc: 'PUNB0156700' },
    prefix: 'VS', work: ['Product photography', 'Event photography – team offsite', 'Headshots for website'], createdBy: 'usr_admin',
  },
  farah: {
    name: 'Farah Khan', email: 'farah.khan.qa@gmail.com', phone: '9849023456', address: 'Plot 41, Jubilee Hills, Hyderabad 500033', state: 'Telangana',
    pan: 'EFKPK2290B', gstRegistered: false, gstin: null, serviceType: 'Technical',
    bank: { holder: 'Farah Khan', accountNumber: '20187654321', ifsc: 'SBIN0011223' },
    prefix: 'FK', work: ['QA test cycle – release 4.2', 'Regression test automation', 'Accessibility testing'], createdBy: 'usr_admin', inCurrentFyOnly: true,
  },
  deepak: {
    name: 'Deepak Rao', email: 'deepak.rao.legal@gmail.com', phone: '9880123499', address: '88 Jayanagar 4th Block, Bengaluru 560011', state: 'Karnataka',
    pan: 'BDRPR6634Q', gstRegistered: false, gstin: null, serviceType: 'Professional',
    bank: { holder: 'Deepak Rao', accountNumber: '10345678901', ifsc: 'CNRB0002345' },
    prefix: 'DR', work: ['Contract review – vendor agreements', 'Legal opinion on data-processing terms'], createdBy: 'usr_admin',
  },
};

type Final = 'Received' | 'Approved' | 'Paid' | 'Rejected';
interface Plan {
  f: FKey;
  /** previous FY: month index from FY start (0 = first month) + day; current FY: fraction of the year elapsed so far */
  prev?: [number, number];
  cur?: number;
  amount: number;
  final: Final;
  /** 'self' = raised by the freelancer through their own login; otherwise a user id (Admin entering on their behalf). */
  by: string;
  reason?: string;
}

const PLANS: Plan[] = [
  // ---- previous FY ----
  { f: 'ananya', prev: [1, 8], amount: 18000, final: 'Paid', by: 'self' },
  { f: 'ananya', prev: [3, 12], amount: 22000, final: 'Paid', by: 'self' },
  { f: 'ananya', prev: [5, 6], amount: 25000, final: 'Paid', by: 'self' }, // crosses → catch-up
  { f: 'ananya', prev: [8, 18], amount: 30000, final: 'Paid', by: 'self' },
  { f: 'rohan', prev: [0, 20], amount: 35000, final: 'Paid', by: 'self' },
  { f: 'rohan', prev: [2, 15], amount: 28000, final: 'Paid', by: 'self' }, // crosses
  { f: 'rohan', prev: [6, 10], amount: 40000, final: 'Paid', by: 'usr_admin' },
  { f: 'rohan', prev: [10, 5], amount: 32000, final: 'Paid', by: 'self' },
  { f: 'priya', prev: [4, 22], amount: 15000, final: 'Paid', by: 'self' },
  { f: 'priya', prev: [9, 3], amount: 20000, final: 'Paid', by: 'self' },
  { f: 'arjun', prev: [2, 4], amount: 12000, final: 'Paid', by: 'self' },
  { f: 'arjun', prev: [5, 14], amount: 9000, final: 'Rejected', by: 'self', reason: 'Duplicate of invoice AM/25-26/001 — same work period billed twice.' },
  { f: 'arjun', prev: [7, 9], amount: 30000, final: 'Paid', by: 'self' },
  { f: 'arjun', prev: [11, 6], amount: 15000, final: 'Paid', by: 'self' }, // crosses
  { f: 'deepak', prev: [1, 25], amount: 20000, final: 'Paid', by: 'usr_admin' },
  { f: 'deepak', prev: [6, 2], amount: 26000, final: 'Paid', by: 'usr_admin' },
  { f: 'vikram', prev: [9, 21], amount: 8000, final: 'Paid', by: 'self' },
  // ---- current FY ----
  { f: 'ananya', cur: 0.05, amount: 26000, final: 'Paid', by: 'self' },
  { f: 'ananya', cur: 0.3, amount: 28000, final: 'Paid', by: 'self' }, // crosses
  { f: 'ananya', cur: 0.62, amount: 30000, final: 'Paid', by: 'self' },
  { f: 'ananya', cur: 0.93, amount: 24000, final: 'Received', by: 'self' },
  { f: 'rohan', cur: 0.1, amount: 45000, final: 'Paid', by: 'self' },
  { f: 'rohan', cur: 0.45, amount: 38000, final: 'Paid', by: 'self' }, // crosses
  { f: 'rohan', cur: 0.75, amount: 42000, final: 'Approved', by: 'self' },
  { f: 'rohan', cur: 0.97, amount: 30000, final: 'Received', by: 'self' },
  { f: 'priya', cur: 0.15, amount: 18000, final: 'Paid', by: 'self' },
  { f: 'priya', cur: 0.5, amount: 14000, final: 'Paid', by: 'self' },
  { f: 'priya', cur: 0.8, amount: 11000, final: 'Approved', by: 'self' }, // 86% of threshold → watchlist
  { f: 'arjun', cur: 0.2, amount: 22000, final: 'Paid', by: 'self' },
  { f: 'arjun', cur: 0.55, amount: 16000, final: 'Rejected', by: 'self', reason: 'Amount differs from the agreed PO (₹14,000). Please ask Arjun for a corrected invoice.' },
  { f: 'arjun', cur: 0.7, amount: 14000, final: 'Paid', by: 'self' },
  { f: 'arjun', cur: 0.9, amount: 9000, final: 'Received', by: 'self' }, // 90% → watchlist
  { f: 'sneha', cur: 0.25, amount: 20000, final: 'Paid', by: 'self' },
  { f: 'sneha', cur: 0.6, amount: 18000, final: 'Paid', by: 'self' },
  { f: 'sneha', cur: 0.85, amount: 15000, final: 'Approved', by: 'self' }, // crosses with No-PAN 20%
  { f: 'vikram', cur: 0.35, amount: 7500, final: 'Paid', by: 'usr_admin' },
  { f: 'vikram', cur: 0.88, amount: 9500, final: 'Received', by: 'self' },
  { f: 'farah', cur: 0.4, amount: 12000, final: 'Paid', by: 'self' },
  { f: 'farah', cur: 0.78, amount: 10000, final: 'Rejected', by: 'self', reason: 'Work not yet signed off by the project lead — resubmit after UAT sign-off.' },
  { f: 'farah', cur: 0.95, amount: 13000, final: 'Received', by: 'self' },
];

const DAY = 86400000;

function bootstrap(): Database {
  return {
    version: DB_VERSION,
    settings: structuredClone(DEFAULT_SETTINGS),
    users: structuredClone(SEED_USERS),
    freelancers: [],
    invoices: [],
    audit: [],
    notifications: [],
    tdsDeposits: [],
    nextSeq: 1,
  };
}

function isoAt(d: Date, hour = 11, minute = 0): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute);
}

function utrFor(n: number, date: Date): string {
  const banks = ['HDFCN', 'ICICN', 'SBINN', 'UTIBN'];
  const yy = String(date.getFullYear()).slice(2);
  return `${banks[n % banks.length]}${yy}${String(date.getMonth() + 1).padStart(2, '0')}${String(1000000 + ((n * 7919) % 8999999)).slice(-7)}`;
}

export async function buildSeedDatabase(now: Date): Promise<Database> {
  const adapter = new MemoryAdapter();
  adapter.save(bootstrap());
  const session = new MemorySession();
  let simNow = new Date(now.getTime());
  const svc = await InvoiceTrackerService.open(adapter, session, { clock: () => simNow });
  const as = (userId: string, at: Date) => {
    session.set(userId);
    simNow = at.getTime() > now.getTime() ? new Date(now.getTime() - 60000) : at;
  };

  const cfg = { fyStartMonth: DEFAULT_SETTINGS.fyStartMonth, fyStartDay: DEFAULT_SETTINGS.fyStartDay };
  const curFy = financialYearOf(todayIso(now), cfg);
  const prevStartYear = curFy.startYear - 1;
  const curStart = new Date(curFy.startYear, cfg.fyStartMonth - 1, cfg.fyStartDay);
  const prevStart = new Date(prevStartYear, cfg.fyStartMonth - 1, cfg.fyStartDay);
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const elapsedDays = Math.max(1, Math.floor((todayMidnight.getTime() - curStart.getTime()) / DAY));

  // Build the timeline of actions.
  type Ev = { at: Date; run: () => Promise<void> };
  const events: Ev[] = [];
  const ids = new Map<number, string>();
  const fIds = {} as Record<FKey, string>;
  const counters: Record<string, number> = {};

  // Freelancers get created shortly before they are first used.
  (Object.keys(FREELANCERS) as FKey[]).forEach((k, idx) => {
    const { prefix: _p, work: _w, createdBy, inCurrentFyOnly, ...input } = FREELANCERS[k];
    const at = new Date((inCurrentFyOnly ? curStart : prevStart).getTime() - (10 - idx) * DAY);
    events.push({
      at: isoAt(at, 10),
      run: async () => {
        as(createdBy, isoAt(at, 10));
        fIds[k] = (await svc.createFreelancer(input)).id;
      },
    });
  });

  PLANS.forEach((p, n) => {
    let date: Date;
    if (p.prev) {
      date = new Date(prevStartYear, cfg.fyStartMonth - 1 + p.prev[0], p.prev[1]);
    } else {
      date = new Date(curStart.getTime() + Math.floor(p.cur! * (elapsedDays - 1)) * DAY);
      if (date > todayMidnight) date = todayMidnight;
    }
    const fyShort = p.prev ? `${String(prevStartYear).slice(2)}-${String(prevStartYear + 1).slice(2)}` : `${String(curFy.startYear).slice(2)}-${String(curFy.startYear + 1).slice(2)}`;
    const def = FREELANCERS[p.f];
    const key = `${p.f}|${fyShort}`;
    counters[key] = (counters[key] ?? 0) + 1;
    const number = `${def.prefix}/${fyShort}/${String(counters[key]).padStart(3, '0')}`;
    const invoiceDate = todayIso(date);
    const createAt = isoAt(new Date(date.getTime() + DAY), 11, n % 50);
    events.push({
      at: createAt,
      run: async () => {
        as(p.by === 'self' ? `usr_${fIds[p.f]}` : p.by, createAt);
        const inv = await svc.createInvoice({
          freelancerId: fIds[p.f],
          invoiceNumber: number,
          invoiceDate,
          description: def.work[counters[key] % def.work.length] ?? def.work[0],
          taxableAmount: rupees(p.amount),
        });
        ids.set(n, inv.id);
      },
    });
    if (p.final === 'Rejected') {
      const at = isoAt(new Date(date.getTime() + 3 * DAY), 15);
      events.push({ at, run: async () => { as('usr_admin', at); await svc.rejectInvoice(ids.get(n)!, p.reason!); } });
    }
    if (p.final === 'Approved' || p.final === 'Paid') {
      const at = isoAt(new Date(date.getTime() + 3 * DAY), 16);
      events.push({ at, run: async () => { as('usr_admin', at); await svc.approveInvoice(ids.get(n)!); } });
    }
    if (p.final === 'Paid') {
      const at = isoAt(new Date(date.getTime() + 8 * DAY), 12);
      events.push({
        at,
        run: async () => {
          as('usr_admin', at);
          await svc.markPaid(ids.get(n)!, { paymentDate: todayIso(simNow), utr: utrFor(n, simNow) });
        },
      });
    }
  });

  // Deactivate Deepak after his last invoice of the previous FY was paid.
  const deactivateAt = isoAt(new Date(prevStartYear, cfg.fyStartMonth - 1 + 9, 1), 9);
  events.push({ at: deactivateAt, run: async () => { as('usr_admin', deactivateAt); await svc.setFreelancerStatus(fIds.deepak, 'inactive'); } });

  events.sort((a, b) => a.at.getTime() - b.at.getTime());

  for (const e of events) await e.run();

  // TDS deposits: every month whose due date is more than ~30 days ago gets a deposit.
  for (const fyStart of [prevStartYear, curFy.startYear]) {
    const fyLabel = `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
    for (let m = 0; m < 12; m++) {
      const d = new Date(fyStart, cfg.fyStartMonth - 1 + m, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const due = m === 11 ? new Date(d.getFullYear(), 3, 30) : new Date(d.getFullYear(), d.getMonth() + 1, 7);
      if (due.getTime() > now.getTime() - 30 * DAY) continue;
      const depAt = isoAt(new Date(due.getTime() - 2 * DAY), 14);
      as('usr_admin', depAt);
      const total = (await svc.tdsMonthlyReport(fyLabel, ym)).total;
      if (total <= 0) continue;
      await svc.recordTdsDeposit({ fy: fyLabel, month: ym, amount: total, challanNo: `0510308${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getFullYear()).slice(2)}${String(m + 11)}`, depositDate: todayIso(depAt) });
    }
  }

  // A couple of comments.
  const findPlan = (f: FKey, final: Final, cur = true) => PLANS.findIndex((p) => p.f === f && p.final === final && !!p.cur === cur);
  const commentOn = async (planIdx: number, userId: string, text: string, daysAfter: number) => {
    const id = ids.get(planIdx);
    if (!id) return;
    as('usr_admin', now);
    const inv = await svc.getInvoice(id);
    as(userId, new Date(new Date(inv.createdAt).getTime() + daysAfter * DAY));
    await svc.addComment(id, text);
  };
  const self = (f: FKey) => `usr_${fIds[f]}`;
  await commentOn(findPlan('arjun', 'Rejected'), self('arjun'), 'Understood — I will send a corrected invoice for ₹14,000 next week.', 4);
  await commentOn(findPlan('rohan', 'Approved'), 'usr_admin', 'Approved. Holding payment until the sprint demo is signed off.', 3);
  await commentOn(findPlan('rohan', 'Approved'), self('rohan'), 'Demo is scheduled for Friday; I will confirm here once it is done.', 4);
  await commentOn(findPlan('sneha', 'Approved'), self('sneha'), 'I have applied for a PAN and will share it as soon as it arrives.', 2);

  const db = adapter.load()!;
  // Older notifications are marked read so the bell shows only recent activity.
  const cutoff = new Date(now.getTime() - 21 * DAY).toISOString();
  for (const n of db.notifications) if (n.at < cutoff) n.read = true;
  return db;
}
