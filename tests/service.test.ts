// Workflow tests through the data-access layer: tax snapshots, recalculation, validation, notifications.

import { beforeEach, describe, expect, it } from 'vitest';
import { ValidationError } from '../src/data/errors';
import { rupees } from '../src/domain/money';
import { openSeeded } from './helpers';

type Ctx = Awaited<ReturnType<typeof openSeeded>>;
let ctx: Ctx;

beforeEach(async () => {
  ctx = await openSeeded();
  await ctx.loginAs('admin');
});

async function newFreelancer(over: Record<string, unknown> = {}) {
  return ctx.svc.createFreelancer({
    name: 'Test Freelancer', email: 'test.fl@example.com', phone: '9876501234', address: 'Mumbai', state: 'Maharashtra',
    pan: 'ABCPT1234Z', gstRegistered: false, gstin: null, serviceType: 'Professional', bank: null, ...over,
  } as never);
}

const inv = (freelancerId: string, number: string, amount: number, date = '2026-10-01') =>
  ctx.svc.createInvoice({ freelancerId, invoiceNumber: number, invoiceDate: date, description: 'Work', taxableAmount: rupees(amount) });

describe('Seed data', () => {
  it('has 8 freelancers (each with a login), ~40 invoices across two FYs, 1 admin', async () => {
    expect(await ctx.svc.listFreelancers()).toHaveLength(8);
    const all = await ctx.svc.listInvoices();
    expect(all.length).toBe(40);
    expect(new Set(all.map((i) => i.fy))).toEqual(new Set(['2025-26', '2026-27']));
    const users = await ctx.svc.listUsers();
    expect(users.filter((u) => u.role === 'Admin')).toHaveLength(1);
    expect(users.filter((u) => u.role === 'Freelancer')).toHaveLength(8);
    expect(all.filter((i) => users.find((u) => u.id === i.submittedBy)?.freelancerId === i.freelancerId).length).toBeGreaterThan(30); // mostly raised by the freelancers themselves
    for (const s of ['Received', 'Approved', 'Paid', 'Rejected'] as const) expect(all.some((i) => i.status === s)).toBe(true);
  });

  it('contains catch-up, after-threshold, no-PAN, inter- and intra-state examples', async () => {
    const all = await ctx.svc.listInvoices();
    expect(all.some((i) => i.tax.thresholdState === 'crossed')).toBe(true);
    expect(all.some((i) => i.tax.thresholdState === 'above')).toBe(true);
    expect(all.some((i) => i.tax.tdsRateBasis === 'No PAN' && i.tax.tds > 0)).toBe(true);
    expect(all.some((i) => i.tax.gstType === 'INTER')).toBe(true);
    expect(all.some((i) => i.tax.gstType === 'INTRA')).toBe(true);
    expect(all.some((i) => i.tax.gstType === 'NONE')).toBe(true);
  });

  it('watchlist includes freelancers at ≥80% of the threshold', async () => {
    const w = await ctx.svc.tdsWatchlist('2026-27');
    expect(w.some((x) => !x.crossed && x.percent >= 80)).toBe(true);
    expect(w.some((x) => x.crossed)).toBe(true);
    expect(w.every((x) => x.percent >= 80)).toBe(true);
  });
});

describe('Invoice workflow and tax through the service', () => {
  it('crossing invoice gets catch-up TDS and notifies admins', async () => {
    const f = await newFreelancer();
    await ctx.loginAs('Test Freelancer');
    await inv(f.id, 'T1', 30000);
    const second = await inv(f.id, 'T2', 25000);
    expect(second.tax.thresholdState).toBe('crossed');
    expect(second.tax.tds).toBe(rupees(5500));
    await ctx.loginAs('admin');
    const notes = await ctx.svc.notifications();
    expect(notes.some((n) => n.text.includes('crossed the TDS threshold'))).toBe(true);
    expect(notes.some((n) => n.text.includes('New invoice T2'))).toBe(true);
  });

  it('rejecting an earlier invoice recalculates the later unpaid one', async () => {
    const f = await newFreelancer();
    const a = await inv(f.id, 'A1', 40000);
    const b = await inv(f.id, 'B1', 20000);
    expect(b.tax.tds).toBe(rupees(6000));
    await ctx.svc.rejectInvoice(a.id, 'Wrong amount');
    const b2 = await ctx.svc.getInvoice(b.id);
    expect(b2.tax.tds).toBe(0);
    const audit = await ctx.svc.auditLog({ action: 'tax-recalculated' });
    expect(audit[0].summary).toContain('B1');
  });

  it('rate changes in Settings apply to new invoices only', async () => {
    const f = await newFreelancer();
    const before = await inv(f.id, 'R1', 60000);
    expect(before.tax.tds).toBe(rupees(6000));
    const s = await ctx.svc.getSettings();
    await ctx.svc.updateSettings({ ...s, gstRate: 5, tdsRates: { ...s.tdsRates, professional: 5 } });
    const after = await inv(f.id, 'R2', 10000);
    expect(after.tax.tds).toBe(rupees(500));
    const reread = await ctx.svc.getInvoice(before.id);
    expect(reread.rates.tdsRates.professional).toBe(10);
    expect(reread.tax.tds).toBe(rupees(6000));
  });

  it('editing keeps the original rate snapshot', async () => {
    const f = await newFreelancer();
    const a = await inv(f.id, 'E1', 60000);
    const s = await ctx.svc.getSettings();
    await ctx.svc.updateSettings({ ...s, tdsRates: { ...s.tdsRates, professional: 5 } });
    const edited = await ctx.svc.updateInvoice(a.id, { freelancerId: f.id, invoiceNumber: 'E1', invoiceDate: '2026-10-01', description: 'Work', taxableAmount: rupees(70000) });
    expect(edited.tax.tds).toBe(rupees(7000)); // still 10%
  });

  it('duplicate invoice number per freelancer is rejected (case-insensitive)', async () => {
    const f = await newFreelancer();
    await inv(f.id, 'DUP-1', 1000);
    expect((await ctx.svc.checkDuplicateInvoiceNumber(f.id, 'dup-1')).duplicate).toBe(true);
    await expect(inv(f.id, 'dup-1', 1000)).rejects.toBeInstanceOf(ValidationError);
  });

  it('validates invoice fields with field-level messages', async () => {
    try {
      await ctx.svc.createInvoice({ freelancerId: '', invoiceNumber: '', invoiceDate: '2030-01-01', description: '', taxableAmount: 0 });
      expect.fail('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      const fe = (e as ValidationError).fieldErrors;
      expect(Object.keys(fe).sort()).toEqual(['description', 'freelancerId', 'invoiceDate', 'invoiceNumber', 'taxableAmount']);
    }
  });

  it('inactive freelancers cannot receive new invoices', async () => {
    const f = await newFreelancer();
    await ctx.svc.setFreelancerStatus(f.id, 'inactive');
    await expect(inv(f.id, 'X1', 1000)).rejects.toThrow(/highlighted/);
  });

  it('payment requires a valid date and UTR', async () => {
    const f = await newFreelancer();
    const a = await inv(f.id, 'P1', 1000);
    await ctx.svc.approveInvoice(a.id);
    await expect(ctx.svc.markPaid(a.id, { paymentDate: '2026-09-01', utr: 'short' })).rejects.toBeInstanceOf(ValidationError);
    const paid = await ctx.svc.markPaid(a.id, { paymentDate: '2026-10-05', utr: 'hdfcn26100500001' });
    expect(paid.utr).toBe('HDFCN26100500001');
  });

  it('freelancer is also notified when the Admin enters an invoice on their behalf and approves it', async () => {
    const f = await newFreelancer();
    const a = await inv(f.id, 'B1', 1000);
    await ctx.svc.approveInvoice(a.id);
    await ctx.loginAs('Test Freelancer');
    expect((await ctx.svc.notifications()).some((n) => /B1.*approved/.test(n.text))).toBe(true);
  });

  it('rejection and reopen require a reason', async () => {
    const f = await newFreelancer();
    const a = await inv(f.id, 'Q1', 1000);
    await expect(ctx.svc.rejectInvoice(a.id, ' ')).rejects.toBeInstanceOf(ValidationError);
    await ctx.svc.rejectInvoice(a.id, 'Wrong PO');
    await expect(ctx.svc.reopenInvoice(a.id, '')).rejects.toBeInstanceOf(ValidationError);
  });

  it('the freelancer is notified when their invoice is approved, rejected and paid', async () => {
    const f = await newFreelancer();
    await ctx.loginAs('Test Freelancer');
    const a = await inv(f.id, 'N1', 1000);
    const b = await inv(f.id, 'N2', 1000);
    await ctx.loginAs('admin');
    await ctx.svc.approveInvoice(a.id);
    await ctx.svc.markPaid(a.id, { paymentDate: '2026-11-24', utr: 'HDFCN26112400002' });
    await ctx.svc.rejectInvoice(b.id, 'Not needed');
    await ctx.loginAs('Test Freelancer');
    const texts = (await ctx.svc.notifications()).map((n) => n.text).join('\n');
    expect(texts).toContain('N1');
    expect(texts).toMatch(/N1.*approved/);
    expect(texts).toMatch(/N1.*paid/);
    expect(texts).toMatch(/N2.*rejected: Not needed/);
  });

  it('GSTIN must match PAN and pass the checksum', async () => {
    await expect(newFreelancer({ gstRegistered: true, gstin: '27ABCPX1234Z1Z5' })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('Dashboard and reports', () => {
  it('dashboard totals are consistent with invoices', async () => {
    const d = await ctx.svc.companyDashboard('2026-27');
    const all = await ctx.svc.listInvoices({ fy: '2026-27' });
    const paid = all.filter((i) => i.status === 'Paid');
    expect(d.paid.net).toBe(paid.reduce((s, i) => s + i.tax.net, 0));
    expect(d.gstPaid.cgst + d.gstPaid.sgst + d.gstPaid.igst).toBe(paid.reduce((s, i) => s + i.tax.gstTotal, 0));
    expect(d.tdsPending).toBe(d.tdsDeducted - d.tdsDeposited);
    expect(d.tdsPending).toBeGreaterThan(0); // recent months not yet deposited in seed
  });

  it('TDS report lists PAN and rate; GST report splits CGST/SGST/IGST', async () => {
    const t = await ctx.svc.tdsMonthlyReport('2025-26', null);
    expect(t.rows.length).toBeGreaterThan(0);
    expect(t.rows.every((r) => r.pan && r.rate > 0)).toBe(true);
    expect(t.total).toBe(t.deposited); // previous FY fully deposited in seed
    const g = await ctx.svc.gstMonthlyReport('2025-26', null);
    expect(g.totals.gstTotal).toBe(g.totals.cgst + g.totals.sgst + g.totals.igst);
  });

  it('ledger closing balance equals approved-but-unpaid net payable', async () => {
    const fl = (await ctx.svc.listFreelancers()).find((f) => f.name === 'Rohan Deshpande')!;
    const l = await ctx.svc.freelancerLedger(fl.id, '2026-27');
    const invs = (await ctx.svc.listInvoices({ fy: '2026-27', freelancerId: fl.id })).filter((i) => i.status === 'Approved' || i.status === 'Received');
    expect(l.totals.closing).toBe(invs.reduce((s, i) => s + i.tax.net, 0));
  });
});
