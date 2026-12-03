// ============================================================================
// TAX RULES — the single place where GST and TDS are calculated.
// Pure functions only (no storage, no UI). Covered by tests/tax.test.ts.
//
// GST (only for GST-registered freelancers):
//   freelancer state (GSTIN digits 1-2) == company state → CGST + SGST, each half the GST rate
//   different states                                     → IGST at the full GST rate
//   not registered                                       → no GST ("No GST – unregistered supplier")
//
// TDS (deducted from the payout, never added to the invoice):
//   • base = taxable amount (GST excluded)
//   • per freelancer, per financial year, cumulative taxable of non-rejected invoices in booking order
//   • cumulative after this invoice ≤ threshold                → TDS 0
//   • this invoice takes the cumulative ABOVE the threshold    → catch-up: TDS on the full FY cumulative
//   • cumulative was already above the threshold               → TDS on this invoice's taxable amount
//   • rate: Professional / Technical from settings, or the No-PAN rate when PAN is missing
//
// Gross = taxable + GST.   Net payable = gross − TDS.
// All amounts are integer paise; rates are percents.
// ============================================================================

import type { FreelancerTaxProfile, GstType, RateSnapshot, TaxBreakdown, InvoiceStatus } from './types';
import { formatINR, percentOf } from './money';
import { GST_STATES } from './validation';

export interface GstResult {
  gstType: GstType;
  gstLabel: string;
  cgst: number;
  sgst: number;
  igst: number;
  gstTotal: number;
}

export function computeGst(
  taxable: number,
  gstRate: number,
  profile: Pick<FreelancerTaxProfile, 'gstRegistered' | 'gstStateCode'>,
  companyStateCode: string,
): GstResult {
  if (!profile.gstRegistered) {
    return { gstType: 'NONE', gstLabel: 'No GST – unregistered supplier', cgst: 0, sgst: 0, igst: 0, gstTotal: 0 };
  }
  if (!profile.gstStateCode) {
    throw new Error('GST-registered freelancer has no valid GSTIN state code.');
  }
  if (profile.gstStateCode === companyStateCode) {
    const half = gstRate / 2;
    const cgst = percentOf(taxable, half);
    const sgst = percentOf(taxable, half);
    const st = GST_STATES[companyStateCode] ?? companyStateCode;
    return {
      gstType: 'INTRA',
      gstLabel: `CGST ${fmtRate(half)} + SGST ${fmtRate(half)} (same state: ${st})`,
      cgst,
      sgst,
      igst: 0,
      gstTotal: cgst + sgst,
    };
  }
  const igst = percentOf(taxable, gstRate);
  const from = GST_STATES[profile.gstStateCode] ?? profile.gstStateCode;
  const to = GST_STATES[companyStateCode] ?? companyStateCode;
  return {
    gstType: 'INTER',
    gstLabel: `IGST ${fmtRate(gstRate)} (inter-state: ${from} → ${to})`,
    cgst: 0,
    sgst: 0,
    igst,
    gstTotal: igst,
  };
}

export function tdsRateFor(
  profile: Pick<FreelancerTaxProfile, 'hasPan' | 'serviceType'>,
  rates: RateSnapshot['tdsRates'],
): { rate: number; basis: TaxBreakdown['tdsRateBasis'] } {
  if (!profile.hasPan) return { rate: rates.noPan, basis: 'No PAN' };
  return profile.serviceType === 'Professional'
    ? { rate: rates.professional, basis: 'Professional' }
    : { rate: rates.technical, basis: 'Technical' };
}

export interface TdsResult {
  tds: number;
  tdsBase: number;
  tdsRate: number;
  thresholdState: TaxBreakdown['thresholdState'];
  cumulativeAfter: number;
  note: string;
}

export function computeTds(taxable: number, cumulativeBefore: number, threshold: number, rate: number): TdsResult {
  const cumulativeAfter = cumulativeBefore + taxable;
  if (cumulativeBefore > threshold) {
    const tds = percentOf(taxable, rate);
    return {
      tds,
      tdsBase: taxable,
      tdsRate: rate,
      thresholdState: 'above',
      cumulativeAfter,
      note: `Threshold already crossed this FY – TDS ${fmtRate(rate)} on this invoice's taxable amount ${formatINR(taxable)} = ${formatINR(tds)}.`,
    };
  }
  if (cumulativeAfter > threshold) {
    const tds = percentOf(cumulativeAfter, rate);
    return {
      tds,
      tdsBase: cumulativeAfter,
      tdsRate: rate,
      thresholdState: 'crossed',
      cumulativeAfter,
      note:
        `Threshold crossed – catch-up TDS applied: earlier invoices this FY ${formatINR(cumulativeBefore)} + ` +
        `this invoice ${formatINR(taxable)} = ${formatINR(cumulativeAfter)} (over ${formatINR(threshold)}) × ${fmtRate(rate)} = ${formatINR(tds)}.`,
    };
  }
  return {
    tds: 0,
    tdsBase: 0,
    tdsRate: 0,
    thresholdState: 'below',
    cumulativeAfter,
    note: `Below TDS threshold – FY total ${formatINR(cumulativeAfter)} of ${formatINR(threshold)}; no TDS deducted.`,
  };
}

export interface InvoiceTaxInput {
  taxable: number;
  rates: RateSnapshot;
  profile: FreelancerTaxProfile;
  /** Sum of taxable amounts of this freelancer's earlier, non-rejected invoices in the same FY. */
  cumulativeBefore: number;
}

export function computeInvoiceTax(input: InvoiceTaxInput): TaxBreakdown {
  const { taxable, rates, profile, cumulativeBefore } = input;
  if (!Number.isInteger(taxable) || taxable <= 0) throw new Error('Taxable amount must be a positive amount in paise.');
  const gst = computeGst(taxable, rates.gstRate, profile, rates.companyStateCode);
  const { rate, basis } = tdsRateFor(profile, rates.tdsRates);
  const tds = computeTds(taxable, cumulativeBefore, rates.tdsThreshold, rate);
  const gross = taxable + gst.gstTotal;
  const net = gross - tds.tds;

  const notes: string[] = [];
  const warnings: string[] = [];
  if (gst.gstType === 'NONE') notes.push('No GST – unregistered supplier.');
  notes.push(tds.note);
  if (!profile.hasPan) notes.push(`PAN not provided – TDS at the higher No-PAN rate of ${fmtRate(rates.tdsRates.noPan)}.`);
  if (net < 0) {
    warnings.push(
      `Catch-up TDS (${formatINR(tds.tds)}) exceeds this invoice's gross value (${formatINR(gross)}). ` +
        `The shortfall of ${formatINR(-net)} must be recovered from later payments.`,
    );
  }

  return {
    taxable,
    ...gst,
    gross,
    tdsRate: tds.tdsRate,
    tdsRateBasis: basis,
    tdsApplicableRate: rate,
    tdsBase: tds.tdsBase,
    tds: tds.tds,
    net,
    cumulativeBefore,
    cumulativeAfter: tds.cumulativeAfter,
    threshold: rates.tdsThreshold,
    thresholdState: tds.thresholdState,
    notes,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Recalculating a freelancer's financial year
// ---------------------------------------------------------------------------

export interface SequenceItem {
  id: string;
  seq: number;
  status: InvoiceStatus;
  taxable: number;
  rates: RateSnapshot;
  profile: FreelancerTaxProfile;
  /** Existing calculation, if any. */
  tax?: TaxBreakdown;
  /** Paid invoices are frozen (money has left the bank) unless explicitly forced. */
  frozen: boolean;
}

export const DRIFT_PREFIX = 'Recorded TDS differs from a fresh calculation';

/**
 * Recomputes tax for every invoice of ONE freelancer in ONE financial year, in booking (seq) order.
 * - Rejected invoices are excluded from the cumulative and keep their last calculation.
 * - Frozen (paid) invoices keep their recorded tax but still count toward the cumulative;
 *   if a fresh calculation would differ, a warning is attached so an Admin can reopen it.
 * Returns the new TaxBreakdown for every item, keyed by id.
 */
export function recalculateSequence(items: SequenceItem[]): Map<string, TaxBreakdown> {
  const out = new Map<string, TaxBreakdown>();
  let cumulative = 0;
  for (const item of [...items].sort((a, b) => a.seq - b.seq)) {
    if (item.status === 'Rejected') {
      const base = item.tax ?? computeInvoiceTax({ taxable: item.taxable, rates: item.rates, profile: item.profile, cumulativeBefore: cumulative });
      out.set(item.id, base);
      continue;
    }
    const fresh = computeInvoiceTax({ taxable: item.taxable, rates: item.rates, profile: item.profile, cumulativeBefore: cumulative });
    if (item.frozen && item.tax) {
      const warnings = item.tax.warnings.filter((w) => !w.startsWith(DRIFT_PREFIX));
      if (fresh.tds !== item.tax.tds) {
        warnings.push(
          `${DRIFT_PREFIX} (${formatINR(item.tax.tds)} recorded vs ${formatINR(fresh.tds)} now) because earlier invoices ` +
            `this FY changed after payment. Reopen this invoice to recalculate.`,
        );
      }
      out.set(item.id, { ...item.tax, warnings });
    } else {
      out.set(item.id, fresh);
    }
    cumulative += item.taxable;
  }
  return out;
}

/** FY cumulative taxable of non-rejected invoices (used for threshold progress and the watchlist). */
export function fyCumulative(invoices: { status: InvoiceStatus; taxableAmount: number }[]): number {
  return invoices.filter((i) => i.status !== 'Rejected').reduce((s, i) => s + i.taxableAmount, 0);
}

export function fmtRate(r: number): string {
  return `${Number.isInteger(r) ? r : Number(r.toFixed(4))}%`;
}
