import { describe, expect, it } from 'vitest';
import { computeGst, computeInvoiceTax, computeTds, recalculateSequence, tdsRateFor, type SequenceItem } from '../src/domain/tax';
import type { FreelancerTaxProfile, RateSnapshot } from '../src/domain/types';
import { formatINR, groupIndian, parseRupeesInput, percentOf, rupees } from '../src/domain/money';
import { financialYearOf, formatDate, monthsOfFy, parseDisplayDate, tdsDueDate } from '../src/domain/dates';
import { checkGstin, gstinCheckChar, isValidIfsc, isValidPan, maskTail } from '../src/domain/validation';

const RATES: RateSnapshot = {
  gstRate: 18,
  tdsRates: { professional: 10, technical: 2, noPan: 20 },
  tdsThreshold: rupees(50000),
  companyStateCode: '27', // Maharashtra
};

const profile = (over: Partial<FreelancerTaxProfile> = {}): FreelancerTaxProfile => ({
  gstRegistered: true,
  gstStateCode: '27',
  hasPan: true,
  serviceType: 'Professional',
  ...over,
});

const tax = (taxableRupees: number, cumulativeBeforeRupees: number, p = profile(), rates = RATES) =>
  computeInvoiceTax({ taxable: rupees(taxableRupees), cumulativeBefore: rupees(cumulativeBeforeRupees), profile: p, rates });

describe('GST', () => {
  it('same state → CGST + SGST at half the rate each', () => {
    const t = tax(10000, 0);
    expect(t.gstType).toBe('INTRA');
    expect(t.cgst).toBe(rupees(900));
    expect(t.sgst).toBe(rupees(900));
    expect(t.igst).toBe(0);
    expect(t.gstTotal).toBe(rupees(1800));
    expect(t.gross).toBe(rupees(11800));
    expect(t.gstLabel).toContain('CGST 9% + SGST 9%');
  });

  it('different states → IGST at the full rate', () => {
    const t = tax(10000, 0, profile({ gstStateCode: '29' })); // Karnataka → Maharashtra
    expect(t.gstType).toBe('INTER');
    expect(t.igst).toBe(rupees(1800));
    expect(t.cgst + t.sgst).toBe(0);
    expect(t.gross).toBe(rupees(11800));
    expect(t.gstLabel).toContain('IGST 18%');
  });

  it('unregistered supplier → no GST and labelled accordingly', () => {
    const t = tax(10000, 0, profile({ gstRegistered: false, gstStateCode: null }));
    expect(t.gstType).toBe('NONE');
    expect(t.gstTotal).toBe(0);
    expect(t.gross).toBe(rupees(10000));
    expect(t.gstLabel).toBe('No GST – unregistered supplier');
  });

  it('rounds each half to the paisa and keeps CGST = SGST', () => {
    const g = computeGst(rupees(333.33), 18, profile(), '27');
    expect(g.cgst).toBe(3000); // 33333 × 9% = 2999.97 → 3000 paise
    expect(g.sgst).toBe(g.cgst);
    expect(g.gstTotal).toBe(g.cgst * 2);
  });

  it('uses the GST rate passed in (rate snapshot), not a hard-coded 18%', () => {
    const t = tax(10000, 0, profile(), { ...RATES, gstRate: 12 });
    expect(t.gstTotal).toBe(rupees(1200));
  });

  it('throws if a GST-registered profile has no state code', () => {
    expect(() => computeGst(100, 18, { gstRegistered: true, gstStateCode: null }, '27')).toThrow();
  });
});

describe('TDS threshold', () => {
  it('below threshold → no TDS', () => {
    const t = tax(20000, 10000);
    expect(t.tds).toBe(0);
    expect(t.thresholdState).toBe('below');
    expect(t.net).toBe(t.gross);
  });

  it('cumulative exactly at the threshold → still no TDS', () => {
    const t = tax(20000, 30000); // 50,000 = threshold, not above
    expect(t.tds).toBe(0);
    expect(t.thresholdState).toBe('below');
    expect(t.cumulativeAfter).toBe(rupees(50000));
  });

  it('the invoice that crosses the threshold deducts catch-up TDS on the full FY cumulative', () => {
    const t = tax(20000, 40000); // 60,000 > 50,000
    expect(t.thresholdState).toBe('crossed');
    expect(t.tdsBase).toBe(rupees(60000));
    expect(t.tds).toBe(rupees(6000)); // 10% of 60,000
    expect(t.gross).toBe(rupees(23600));
    expect(t.net).toBe(rupees(17600)); // 23,600 − 6,000
    expect(t.notes.join(' ')).toContain('Threshold crossed – catch-up TDS applied');
    expect(t.notes.join(' ')).toContain('₹40,000.00');
    expect(t.notes.join(' ')).toContain('₹60,000.00');
  });

  it('crossing by a single paisa triggers catch-up', () => {
    const r = computeTds(1, rupees(50000), rupees(50000), 10);
    expect(r.thresholdState).toBe('crossed');
    expect(r.tds).toBe(percentOf(rupees(50000) + 1, 10));
  });

  it('after the threshold → TDS on the full taxable amount of each invoice', () => {
    const t = tax(15000, 60000);
    expect(t.thresholdState).toBe('above');
    expect(t.tdsBase).toBe(rupees(15000));
    expect(t.tds).toBe(rupees(1500));
  });

  it('TDS is calculated on the taxable amount, excluding GST (inter-state too)', () => {
    const t = tax(10000, 80000, profile({ gstStateCode: '07' }));
    expect(t.igst).toBe(rupees(1800));
    expect(t.tds).toBe(rupees(1000)); // 10% of 10,000, not of 11,800
    expect(t.net).toBe(rupees(10800));
  });

  it('technical services use the technical rate', () => {
    const t = tax(10000, 60000, profile({ serviceType: 'Technical' }));
    expect(t.tdsRate).toBe(2);
    expect(t.tds).toBe(rupees(200));
  });

  it('missing PAN → No-PAN rate (20%) regardless of service type', () => {
    expect(tdsRateFor({ hasPan: false, serviceType: 'Technical' }, RATES.tdsRates)).toEqual({ rate: 20, basis: 'No PAN' });
    const t = tax(10000, 60000, profile({ hasPan: false, gstRegistered: false, gstStateCode: null }));
    expect(t.tds).toBe(rupees(2000));
    expect(t.tdsRateBasis).toBe('No PAN');
    expect(t.notes.join(' ')).toContain('PAN not provided');
  });

  it('missing PAN still respects the threshold (no TDS below it)', () => {
    const t = tax(10000, 0, profile({ hasPan: false }));
    expect(t.tds).toBe(0);
  });

  it('uses the threshold from the rate snapshot', () => {
    const t = tax(20000, 0, profile(), { ...RATES, tdsThreshold: rupees(15000) });
    expect(t.thresholdState).toBe('crossed');
    expect(t.tds).toBe(rupees(2000));
  });

  it('flags a negative net payable when catch-up exceeds a small invoice', () => {
    const t = tax(2000, 49000, profile({ gstRegistered: false, gstStateCode: null }));
    expect(t.tds).toBe(rupees(5100));
    expect(t.net).toBe(rupees(-3100));
    expect(t.warnings[0]).toContain('shortfall');
  });

  it('rejects non-positive or fractional-paise taxable amounts', () => {
    expect(() => computeInvoiceTax({ taxable: 0, cumulativeBefore: 0, profile: profile(), rates: RATES })).toThrow();
    expect(() => computeInvoiceTax({ taxable: 10.5, cumulativeBefore: 0, profile: profile(), rates: RATES })).toThrow();
  });
});

describe('Recalculating a freelancer FY (sequence)', () => {
  const item = (id: string, seq: number, taxableRupees: number, over: Partial<SequenceItem> = {}): SequenceItem => ({
    id,
    seq,
    status: 'Received',
    taxable: rupees(taxableRupees),
    rates: RATES,
    profile: profile(),
    frozen: false,
    ...over,
  });

  it('applies below → crossed (catch-up) → above in booking order', () => {
    const r = recalculateSequence([item('c', 3, 10000), item('a', 1, 30000), item('b', 2, 25000)]);
    expect(r.get('a')!.tds).toBe(0);
    expect(r.get('b')!.thresholdState).toBe('crossed');
    expect(r.get('b')!.tds).toBe(rupees(5500)); // 10% of 55,000
    expect(r.get('c')!.thresholdState).toBe('above');
    expect(r.get('c')!.tds).toBe(rupees(1000));
  });

  it('rejected invoices are excluded from the cumulative', () => {
    const r = recalculateSequence([item('a', 1, 30000, { status: 'Rejected' }), item('b', 2, 25000), item('c', 3, 20000)]);
    expect(r.get('b')!.cumulativeBefore).toBe(0);
    expect(r.get('b')!.tds).toBe(0);
    expect(r.get('c')!.cumulativeBefore).toBe(rupees(25000));
    expect(r.get('c')!.tds).toBe(0); // 45,000 ≤ 50,000
  });

  it('rejecting the earlier invoice removes catch-up from the later one', () => {
    const before = recalculateSequence([item('a', 1, 40000), item('b', 2, 20000)]);
    expect(before.get('b')!.tds).toBe(rupees(6000));
    const after = recalculateSequence([item('a', 1, 40000, { status: 'Rejected' }), item('b', 2, 20000)]);
    expect(after.get('b')!.tds).toBe(0);
  });

  it('keeps each invoice\'s own rate snapshot (rate changes apply to new invoices only)', () => {
    const newRates = { ...RATES, tdsRates: { ...RATES.tdsRates, professional: 7.5 } };
    const r = recalculateSequence([item('a', 1, 60000), item('b', 2, 10000, { rates: newRates })]);
    expect(r.get('a')!.tds).toBe(rupees(6000)); // 10%
    expect(r.get('b')!.tds).toBe(rupees(750)); // 7.5%
  });

  it('paid (frozen) invoices keep recorded tax but still count, with a drift warning if stale', () => {
    const paidTax = computeInvoiceTax({ taxable: rupees(30000), cumulativeBefore: 0, profile: profile(), rates: RATES });
    const r = recalculateSequence([
      item('x', 1, 40000),
      item('p', 2, 30000, { status: 'Paid', frozen: true, tax: paidTax }),
      item('q', 3, 1000),
    ]);
    expect(r.get('p')!.tds).toBe(0); // recorded value preserved
    expect(r.get('p')!.warnings.some((w) => w.startsWith('Recorded TDS differs'))).toBe(true);
    expect(r.get('q')!.cumulativeBefore).toBe(rupees(70000));
    expect(r.get('q')!.tds).toBe(rupees(100));
  });
});

describe('Financial year', () => {
  const cfg = { fyStartMonth: 4, fyStartDay: 1 };

  it('April–March boundaries', () => {
    expect(financialYearOf('2026-03-31', cfg).label).toBe('2025-26');
    expect(financialYearOf('2026-04-01', cfg).label).toBe('2026-27');
    const fy = financialYearOf('2026-11-24', cfg);
    expect(fy.start).toBe('2026-04-01');
    expect(fy.end).toBe('2027-03-31');
    expect(monthsOfFy(fy)).toHaveLength(12);
  });

  it('FY rollover resets the cumulative: same amounts in a new FY start below threshold again', () => {
    // FY 2025-26: 45,000 then 10,000 → second invoice crosses
    const fy1 = recalculateSequence([
      { id: 'a', seq: 1, status: 'Paid', taxable: rupees(45000), rates: RATES, profile: profile(), frozen: false },
      { id: 'b', seq: 2, status: 'Paid', taxable: rupees(10000), rates: RATES, profile: profile(), frozen: false },
    ]);
    expect(fy1.get('b')!.thresholdState).toBe('crossed');
    // FY 2026-27 is a separate sequence: the first invoice starts from zero
    const fy2 = recalculateSequence([
      { id: 'c', seq: 3, status: 'Received', taxable: rupees(10000), rates: RATES, profile: profile(), frozen: false },
    ]);
    expect(fy2.get('c')!.cumulativeBefore).toBe(0);
    expect(fy2.get('c')!.tds).toBe(0);
    expect(financialYearOf('2026-03-15', cfg).label).not.toBe(financialYearOf('2026-04-15', cfg).label);
  });

  it('supports a custom FY start (calendar year)', () => {
    const cal = { fyStartMonth: 1, fyStartDay: 1 };
    const fy = financialYearOf('2026-07-01', cal);
    expect(fy.label).toBe('2026');
    expect(fy.end).toBe('2026-12-31');
  });

  it('TDS due dates: 7th of next month, March → 30 April', () => {
    expect(tdsDueDate('2026-05')).toBe('2026-06-07');
    expect(tdsDueDate('2026-12')).toBe('2027-01-07');
    expect(tdsDueDate('2027-03')).toBe('2027-04-30');
  });
});

describe('Formatting and validation helpers', () => {
  it('formats INR Indian-style', () => {
    expect(formatINR(rupees(123456))).toBe('₹1,23,456.00');
    expect(formatINR(rupees(12345678.9))).toBe('₹1,23,45,678.90');
    expect(formatINR(5)).toBe('₹0.05');
    expect(groupIndian('100')).toBe('100');
    expect(groupIndian('1000')).toBe('1,000');
  });

  it('parses rupee input to paise', () => {
    expect(parseRupeesInput('1,23,456.5')).toBe(12345650);
    expect(parseRupeesInput('₹ 50000')).toBe(5000000);
    expect(parseRupeesInput('12.345')).toBeNull();
    expect(parseRupeesInput('-5')).toBeNull();
  });

  it('formats and parses DD-MM-YYYY', () => {
    expect(formatDate('2026-04-01')).toBe('01-04-2026');
    expect(parseDisplayDate('29-02-2024')).toBe('2024-02-29');
    expect(parseDisplayDate('29-02-2026')).toBeNull();
    expect(parseDisplayDate('2026-04-01')).toBeNull();
  });

  it('validates PAN, GSTIN (incl. check character) and IFSC', () => {
    expect(isValidPan('ABCPK1234F')).toBe(true);
    expect(isValidPan('ABCP1234F')).toBe(false);
    const first14 = '27ABCPK1234F1Z';
    const gstin = first14 + gstinCheckChar(first14);
    expect(checkGstin(gstin)).toEqual({ ok: true, stateCode: '27', pan: 'ABCPK1234F' });
    const wrongCheck = first14 + (gstin[14] === 'A' ? 'B' : 'A');
    expect(checkGstin(wrongCheck).ok).toBe(false);
    expect(checkGstin('99ABCPK1234F1Z5').ok).toBe(false); // unknown state code
    expect(checkGstin('27ABCPK1234F1Z').ok).toBe(false); // 14 chars
    expect(checkGstin('27AAPFU0939F1ZV')).toMatchObject({ ok: true }); // real-world published sample
    expect(isValidIfsc('HDFC0001234')).toBe(true);
    expect(isValidIfsc('HDFC1001234')).toBe(false);
  });

  it('masks all but the last 4 characters', () => {
    expect(maskTail('50100123454321')).toBe('XXXXXXXXXX4321');
    expect(maskTail(null)).toBeNull();
  });
});
