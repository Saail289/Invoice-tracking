// Permission tests: these call the data-access layer DIRECTLY (no UI), proving that the
// Freelancer role's restrictions are enforced in the service, not just by hidden buttons.

import { beforeEach, describe, expect, it } from 'vitest';
import { PermissionError, AuthError, ValidationError } from '../src/data/errors';
import { ROLE_PERMISSIONS, can } from '../src/data/permissions';
import { DEFAULT_SETTINGS } from '../src/data/seed';
import { openSeeded } from './helpers';
import { rupees } from '../src/domain/money';
import type { InvoiceStatus } from '../src/domain/types';

type Ctx = Awaited<ReturnType<typeof openSeeded>>;
let ctx: Ctx;

const ANANYA = 'Ananya Iyer';
const ROHAN = 'Rohan Deshpande';

beforeEach(async () => {
  ctx = await openSeeded();
});

/** As Admin, find an invoice of the given freelancer (by name) and status. */
async function invoiceOf(freelancerName: string, status: InvoiceStatus) {
  await ctx.loginAs('admin');
  const inv = (await ctx.svc.listInvoices({ status })).find((i) => i.freelancerName === freelancerName);
  if (!inv) throw new Error(`no ${status} invoice for ${freelancerName}`);
  return inv;
}

describe('Freelancers see only their own invoices', () => {
  it('listInvoices returns only invoices raised in their name', async () => {
    const me = await ctx.loginAs(ANANYA);
    const mine = await ctx.svc.listInvoices();
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((i) => i.freelancerId === me.freelancerId)).toBe(true);
    await ctx.loginAs('admin');
    const rohanId = (await ctx.svc.listFreelancers()).find((f) => f.name === ROHAN)!.id;
    await ctx.loginAs(ANANYA);
    expect(await ctx.svc.listInvoices({ freelancerId: rohanId })).toHaveLength(0);
  });

  it("opening, commenting on or previewing another freelancer's invoice → PermissionError", async () => {
    const other = await invoiceOf(ROHAN, 'Received');
    await ctx.loginAs(ANANYA);
    await expect(ctx.svc.getInvoice(other.id)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.addComment(other.id, 'hi')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.previewInvoiceTax({}, other.id)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.updateInvoice(other.id, { freelancerId: other.freelancerId, invoiceNumber: 'X', invoiceDate: other.invoiceDate, description: 'x', taxableAmount: 100 })).rejects.toBeInstanceOf(PermissionError);
  });

  it('cannot see other freelancers or the freelancer list', async () => {
    await ctx.loginAs('admin');
    const rohanId = (await ctx.svc.listFreelancers()).find((f) => f.name === ROHAN)!.id;
    const me = await ctx.loginAs(ANANYA);
    await expect(ctx.svc.listFreelancers()).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.getFreelancer(rohanId)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.freelancerSummary(rohanId, '2026-27')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.freelancerProgress('2026-27')).rejects.toBeInstanceOf(PermissionError);
    const self = await ctx.svc.getFreelancer(me.freelancerId!);
    expect(self.name).toBe(ANANYA);
    expect(self.masked).toBe(false); // their own details are not masked
  });

  it('user directory exposes only the Admin and themselves', async () => {
    const me = await ctx.loginAs(ANANYA);
    const dir = await ctx.svc.userDirectory();
    expect(dir.every((u) => u.role === 'Admin' || u.id === me.userId)).toBe(true);
  });

  it('personal dashboard contains only their invoices', async () => {
    const me = await ctx.loginAs(ROHAN);
    const d = await ctx.svc.myDashboard();
    const all = [...d.Received, ...d.Approved, ...d.Paid, ...d.Rejected];
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((i) => i.freelancerId === me.freelancerId)).toBe(true);
  });
});

describe('Freelancers raise invoices only in their own name', () => {
  it('CAN raise an invoice for themselves and comment on it', async () => {
    const me = await ctx.loginAs(ANANYA);
    const inv = await ctx.svc.createInvoice({ freelancerId: me.freelancerId!, invoiceNumber: 'AI/TEST/1', invoiceDate: '2026-11-20', description: 'Test', taxableAmount: rupees(1000) });
    expect(inv.status).toBe('Received');
    expect((await ctx.svc.addComment(inv.id, 'Please confirm')).comments).toHaveLength(1);
  });

  it('cannot raise an invoice in another freelancer’s name', async () => {
    await ctx.loginAs('admin');
    const rohanId = (await ctx.svc.listFreelancers()).find((f) => f.name === ROHAN)!.id;
    await ctx.loginAs(ANANYA);
    await expect(ctx.svc.createInvoice({ freelancerId: rohanId, invoiceNumber: 'FAKE-1', invoiceDate: '2026-11-20', description: 'x', taxableAmount: 100 })).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.checkDuplicateInvoiceNumber(rohanId, 'RD/26-27/001')).rejects.toBeInstanceOf(PermissionError);
  });

  it('CAN edit their own invoice while Received, but cannot move it to another freelancer', async () => {
    const own = await invoiceOf(ANANYA, 'Received');
    await ctx.loginAs('admin');
    const rohanId = (await ctx.svc.listFreelancers()).find((f) => f.name === ROHAN)!.id;
    await ctx.loginAs(ANANYA);
    const updated = await ctx.svc.updateInvoice(own.id, { freelancerId: own.freelancerId, invoiceNumber: own.invoiceNumber, invoiceDate: own.invoiceDate, description: 'Updated', taxableAmount: own.taxableAmount });
    expect(updated.description).toBe('Updated');
    await expect(ctx.svc.updateInvoice(own.id, { freelancerId: rohanId, invoiceNumber: own.invoiceNumber, invoiceDate: own.invoiceDate, description: 'x', taxableAmount: own.taxableAmount })).rejects.toBeInstanceOf(PermissionError);
  });

  it('cannot edit their own invoice once Approved or Paid', async () => {
    const approved = await invoiceOf(ROHAN, 'Approved');
    await ctx.loginAs(ROHAN);
    await expect(
      ctx.svc.updateInvoice(approved.id, { freelancerId: approved.freelancerId, invoiceNumber: approved.invoiceNumber, invoiceDate: approved.invoiceDate, description: 'changed', taxableAmount: approved.taxableAmount }),
    ).rejects.toThrow(/Not permitted/);
  });
});

describe('Freelancers cannot approve, reject, pay or reopen — even their own invoices', () => {
  it('approve / reject / pay / reopen → PermissionError', async () => {
    const received = await invoiceOf(ANANYA, 'Received');
    const paid = await invoiceOf(ANANYA, 'Paid');
    const approved = await invoiceOf(ROHAN, 'Approved');
    await ctx.loginAs(ANANYA);
    await expect(ctx.svc.approveInvoice(received.id)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.rejectInvoice(received.id, 'nope')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.reopenInvoice(paid.id, 'try')).rejects.toBeInstanceOf(PermissionError);
    await ctx.loginAs(ROHAN);
    await expect(ctx.svc.markPaid(approved.id, { paymentDate: '2026-11-20', utr: 'HDFCN26110012345' })).rejects.toBeInstanceOf(PermissionError);
    await ctx.loginAs('admin');
    expect((await ctx.svc.getInvoice(received.id)).status).toBe('Received');
    expect((await ctx.svc.getInvoice(approved.id)).status).toBe('Approved');
  });
});

describe('Freelancers cannot change details, settings or reach admin-only areas', () => {
  it('cannot edit their own record or bank details, or add freelancers', async () => {
    const me = await ctx.loginAs(ANANYA);
    const self = await ctx.svc.getFreelancer(me.freelancerId!);
    await expect(ctx.svc.updateFreelancer(self.id, { ...self, bank: { holder: 'X', accountNumber: '111122223333', ifsc: 'HDFC0000001' } })).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.setFreelancerStatus(self.id, 'inactive')).rejects.toBeInstanceOf(PermissionError);
    await expect(
      ctx.svc.createFreelancer({ name: 'X', email: 'x@example.com', phone: '9876543210', address: 'a', state: 'Goa', pan: null, gstRegistered: false, gstin: null, serviceType: 'Technical', bank: null }),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it('settings, logins, audit log, reports, exports, watchlist, deposits, reset → PermissionError', async () => {
    await ctx.loginAs(ANANYA);
    await expect(ctx.svc.getSettings()).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.updateSettings({ ...DEFAULT_SETTINGS, gstRate: 5 })).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.listUsers()).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.addUser({ name: 'X', email: 'x@example.com', role: 'Admin' })).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.auditLog()).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.invoiceHistory('anything')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.companyDashboard('2026-27')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.tdsMonthlyReport('2026-27', null)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.gstMonthlyReport('2026-27', null)).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.exportTable('freelancers')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.exportTable('invoices')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.tdsWatchlist('2026-27')).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.recordTdsDeposit({ fy: '2026-27', month: '2026-10', amount: 100, challanNo: 'ABC12345', depositDate: '2026-11-05' })).rejects.toBeInstanceOf(PermissionError);
    await expect(ctx.svc.resetDemoData()).rejects.toBeInstanceOf(PermissionError);
  });

  it('role matrix: Freelancer has exactly the intended permissions', () => {
    expect([...ROLE_PERMISSIONS.Freelancer].sort()).toEqual(['dashboard.own', 'invoice.comment', 'invoice.create', 'invoice.editOwnReceived', 'invoice.view'].sort());
    expect(can({ role: 'Admin', active: false }, 'invoice.approve')).toBe(false);
  });
});

describe('Freelancer logins', () => {
  it('adding a freelancer creates their login; deactivating the freelancer blocks it', async () => {
    await ctx.loginAs('admin');
    const f = await ctx.svc.createFreelancer({
      name: 'New Person', email: 'new.person@example.com', phone: '9876543210', address: 'Panaji', state: 'Goa',
      pan: 'ABCPN1234Q', gstRegistered: false, gstin: null, serviceType: 'Technical', bank: { holder: 'New Person', accountNumber: '123456789012', ifsc: 'HDFC0001234' },
    });
    const login = (await ctx.svc.listUsers()).find((u) => u.freelancerId === f.id)!;
    expect(login).toMatchObject({ role: 'Freelancer', email: 'new.person@example.com', active: true });
    await ctx.svc.setFreelancerStatus(f.id, 'inactive');
    ctx.session.set(login.id);
    await expect(ctx.svc.listInvoices()).rejects.toBeInstanceOf(AuthError);
  });

  it('freelancer logins cannot be edited or toggled from user management', async () => {
    await ctx.loginAs('admin');
    const fl = (await ctx.svc.listUsers()).find((u) => u.role === 'Freelancer')!;
    await expect(ctx.svc.updateUser(fl.id, { name: 'X', email: fl.email, role: 'Admin' })).rejects.toBeInstanceOf(ValidationError);
    await expect(ctx.svc.setUserActive(fl.id, false)).rejects.toBeInstanceOf(ValidationError);
    await expect(ctx.svc.addUser({ name: 'X', email: 'x2@example.com', role: 'Freelancer' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('no session → AuthError', async () => {
    ctx.session.set(null);
    await expect(ctx.svc.listInvoices()).rejects.toBeInstanceOf(AuthError);
  });
});

describe('Admin can do everything', () => {
  it('sees every freelancer’s invoices', async () => {
    await ctx.loginAs('admin');
    const all = await ctx.svc.listInvoices();
    expect(new Set(all.map((i) => i.freelancerId)).size).toBe(8);
  });

  it('approve → pay → reopen flow, with history', async () => {
    const inv = await invoiceOf(ANANYA, 'Received');
    await ctx.loginAs('admin');
    await ctx.svc.approveInvoice(inv.id);
    expect((await ctx.svc.markPaid(inv.id, { paymentDate: '2026-11-24', utr: 'HDFCN26112400001' })).status).toBe('Paid');
    const reopened = await ctx.svc.reopenInvoice(inv.id, 'Paid to wrong account');
    expect(reopened.status).toBe('Received');
    expect(reopened.utr).toBeNull();
    const history = await ctx.svc.invoiceHistory(inv.id);
    expect(history.map((h) => h.action)).toEqual(expect.arrayContaining(['created', 'approved', 'paid', 'reopened']));
  });

  it('can raise an invoice on behalf of a freelancer and export bank details', async () => {
    await ctx.loginAs('admin');
    const fl = (await ctx.svc.listFreelancers()).find((f) => f.status === 'active')!;
    const inv = await ctx.svc.createInvoice({ freelancerId: fl.id, invoiceNumber: 'ADMIN-1', invoiceDate: '2026-11-20', description: 'Entered by admin', taxableAmount: rupees(500) });
    expect(inv.freelancerId).toBe(fl.id);
    const t = await ctx.svc.exportTable('freelancers');
    expect(t.rows.some((r) => /^\d{9,18}$/.test(String(r.accountNumber)))).toBe(true);
  });
});
