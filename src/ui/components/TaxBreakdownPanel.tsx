import type { RateSnapshot, TaxBreakdown } from '../../domain/types';
import { fmtRate } from '../../domain/tax';
import { formatINR } from '../../domain/money';
import { Money, cx } from './common';

export function TaxBreakdownPanel({ tax, rates, fy, excluded }: { tax: TaxBreakdown; rates?: RateSnapshot; fy?: string; excluded?: boolean }) {
  const half = tax.gstType === 'INTRA' ? (rates ? rates.gstRate / 2 : null) : null;
  const catchUp = tax.thresholdState === 'crossed';
  return (
    <div className="space-y-3">
      <dl className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
        <Line label="Taxable amount (base fee)" value={<Money paise={tax.taxable} />} />
        {tax.gstType === 'NONE' ? (
          <Line label={<span className="text-slate-500">GST — No GST – unregistered supplier</span>} value={<Money paise={0} />} sign="+" />
        ) : tax.gstType === 'INTRA' ? (
          <>
            <Line label={`CGST${half != null ? ` @ ${fmtRate(half)}` : ''}`} value={<Money paise={tax.cgst} />} sign="+" />
            <Line label={`SGST${half != null ? ` @ ${fmtRate(half)}` : ''}`} value={<Money paise={tax.sgst} />} sign="+" />
          </>
        ) : (
          <Line label={`IGST${rates ? ` @ ${fmtRate(rates.gstRate)}` : ''}`} value={<Money paise={tax.igst} />} sign="+" />
        )}
        <Line label="Gross invoice value" value={<Money paise={tax.gross} strong />} sign="=" strong />
        <Line
          label={
            <>
              TDS{' '}
              {tax.tds > 0 ? (
                <span className="text-slate-500">
                  @ {fmtRate(tax.tdsRate)} ({tax.tdsRateBasis}) on {formatINR(tax.tdsBase)}
                </span>
              ) : (
                <span className="text-slate-500">— below threshold ({tax.tdsRateBasis} rate {fmtRate(tax.tdsApplicableRate)} once crossed)</span>
              )}
            </>
          }
          value={<Money paise={tax.tds} />}
          sign="−"
        />
        <Line label="Net amount payable to freelancer" value={<Money paise={tax.net} strong />} sign="=" strong highlight />
      </dl>
      <p className="text-xs text-slate-500">{tax.gstLabel}. TDS is deducted from the payout and calculated on the taxable amount only (GST excluded).</p>

      {catchUp && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <div className="font-semibold">Threshold crossed – catch-up TDS applied</div>
          <div className="mt-1 tabular-nums">
            Earlier invoices this FY {formatINR(tax.cumulativeBefore)} + this invoice {formatINR(tax.taxable)} = {formatINR(tax.cumulativeAfter)} (over {formatINR(tax.threshold)}) × {fmtRate(tax.tdsRate)} = {formatINR(tax.tds)}
          </div>
        </div>
      )}
      {tax.warnings.map((w) => (
        <div key={w} className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {w}
        </div>
      ))}
      <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
        <div className="font-medium text-slate-700">TDS threshold tracking{fy ? ` · FY ${fy}` : ''}</div>
        <div className="mt-0.5 tabular-nums">
          Earlier non-rejected invoices: {formatINR(tax.cumulativeBefore)} · After this invoice: {formatINR(tax.cumulativeAfter)} · Threshold: {formatINR(tax.threshold)}
        </div>
        {excluded && <div className="mt-1 font-medium text-rose-700">This invoice is rejected, so it is excluded from the FY cumulative.</div>}
        {!catchUp &&
          tax.notes
            .filter((n) => !n.startsWith('No GST'))
            .map((n) => (
              <div key={n} className="mt-0.5">
                {n}
              </div>
            ))}
      </div>
    </div>
  );
}

function Line({ label, value, sign, strong, highlight }: { label: React.ReactNode; value: React.ReactNode; sign?: string; strong?: boolean; highlight?: boolean }) {
  return (
    <div className={cx('flex items-center justify-between gap-3 px-3 py-2', highlight && 'bg-indigo-50/60')}>
      <dt className={cx('flex items-center gap-2', strong ? 'font-semibold text-slate-900' : 'text-slate-700')}>
        <span className="w-3 text-center text-slate-400">{sign ?? ''}</span>
        <span>{label}</span>
      </dt>
      <dd className={cx('text-right', strong && 'text-base')}>{value}</dd>
    </div>
  );
}
