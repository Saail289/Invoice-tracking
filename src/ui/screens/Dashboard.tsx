import { useState } from 'react';
import { useQuery, useSession } from '../api';
import { can } from '../../data/permissions';
import type { InvoiceView } from '../../data/service';
import type { InvoiceStatus } from '../../domain/types';
import { formatMonth } from '../../domain/dates';
import { formatINR } from '../../domain/money';
import { Badge, Card, DateText, EmptyState, ErrorState, LinkButton, Loading, Money, PageHeader, ProgressBar, Select, Stat, StatusBadge, Table, cx, td, tdNum, th, thNum } from '../components/common';
import { Icon } from '../components/icons';

export function DashboardScreen() {
  const { user } = useSession();
  return can(user, 'dashboard.company') ? <CompanyDashboard /> : <FreelancerDashboard />;
}

export function FySelect({ value, onChange }: { value: string; onChange: (fy: string) => void }) {
  const fys = useQuery((s) => s.listFinancialYears(), []);
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-36" aria-label="Financial year">
      {(fys.data ?? [value]).map((fy) => (
        <option key={fy} value={fy}>
          FY {fy}
        </option>
      ))}
    </Select>
  );
}

function CompanyDashboard() {
  const { config } = useSession();
  const [fy, setFy] = useState(config.currentFy);
  const q = useQuery((s) => s.companyDashboard(fy), [fy]);
  if (q.error) return <ErrorState error={q.error} />;
  const d = q.data;

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Company-wide totals for FY ${fy}`} actions={<FySelect value={fy} onChange={setFy} />} />
      {!d ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Invoices received" value={<Money paise={d.received.gross} />} sub={`${d.received.count} invoices${d.received.rejected ? ` · ${d.received.rejected} rejected (excluded)` : ''}`} />
            <Stat label="Amount approved" value={<Money paise={d.approved.gross} />} sub={`Gross value of ${d.approved.count} approved or paid invoices`} />
            <Stat label="Amount paid" value={<Money paise={d.paid.net} />} sub={`Net paid on ${d.paid.count} invoices`} tone="good" />
            <Stat
              label="Outstanding payable"
              value={<Money paise={d.outstanding.net} />}
              sub={
                <>
                  {d.outstanding.count} approved, unpaid · plus <Money paise={d.awaitingApproval.net} /> awaiting approval ({d.awaitingApproval.count})
                </>
              }
              tone={d.outstanding.net > 0 ? 'warn' : 'default'}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">GST paid (on paid invoices)</div>
              <div className="mt-1.5 text-lg font-semibold">
                <Money paise={d.gstPaid.cgst + d.gstPaid.sgst + d.gstPaid.igst} />
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                {(['cgst', 'sgst', 'igst'] as const).map((k) => (
                  <div key={k} className="rounded bg-slate-50 px-2 py-1.5">
                    <dt className="font-medium uppercase text-slate-500">{k}</dt>
                    <dd className="mt-0.5 text-sm text-slate-800">
                      <Money paise={d.gstPaid[k]} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <Stat label="TDS deducted" value={<Money paise={d.tdsDeducted} />} sub="On approved and paid invoices (booked liability)" />
            <Stat
              label="TDS yet to be deposited"
              value={<Money paise={d.tdsPending} />}
              sub={
                <>
                  <Money paise={d.tdsDeposited} /> deposited so far ·{' '}
                  <a href="#/reports" className="font-medium text-indigo-600 hover:underline">
                    record a deposit
                  </a>
                </>
              }
              tone={d.tdsPending > 0 ? 'warn' : 'good'}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <Card title="Invoice value by month" className="lg:col-span-3">
              <MonthlyBars data={d.monthly} />
            </Card>
            <Card
              title={
                <span className="flex items-center gap-2">
                  TDS threshold watchlist <Badge tone="amber">≥ 80% of {formatINR(config.tdsThreshold)}</Badge>
                </span>
              }
              className="lg:col-span-2"
              padded={false}
            >
              {d.watchlist.length === 0 ? (
                <div className="p-4">
                  <EmptyState>No freelancer is near the threshold in FY {fy}.</EmptyState>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {d.watchlist.map((w) => (
                    <li key={w.freelancerId} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <a href={`#/freelancers/${w.freelancerId}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                          {w.name}
                        </a>
                        {w.crossed ? <Badge tone="rose">Crossed – TDS applies</Badge> : <Badge tone="amber">Approaching</Badge>}
                      </div>
                      <div className="mt-2">
                        <ProgressBar
                          percent={w.percent}
                          label={
                            <>
                              <Money paise={w.cumulative} /> of <Money paise={w.threshold} /> ({Math.round(w.percent)}%) · {w.serviceType}
                              {!w.panProvided && <span className="ml-1 font-medium text-rose-700">· No PAN (20%)</span>}
                            </>
                          }
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="flex flex-wrap gap-3">
            <LinkButton href="#/approvals" variant="primary">
              <Icon name="check" className="h-4 w-4" /> Review {d.awaitingApproval.count} awaiting approval · {d.outstanding.count} awaiting payment
            </LinkButton>
            <LinkButton href="#/invoices/new">
              <Icon name="plus" className="h-4 w-4" /> New invoice
            </LinkButton>
          </div>
        </div>
      )}
    </>
  );
}

function MonthlyBars({ data }: { data: { month: string; gross: number; count: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.gross));
  return (
    <div>
      <div className="flex h-44 items-end gap-1.5">
        {data.map((d) => (
          <div key={d.month} className="group relative flex h-full flex-1 flex-col justify-end" title={`${formatMonth(d.month)}: ${formatINR(d.gross)} (${d.count} invoices)`}>
            <div className={cx('w-full rounded-t-sm', d.gross > 0 ? 'bg-indigo-500 group-hover:bg-indigo-600' : 'bg-slate-100')} style={{ height: `${d.gross > 0 ? Math.max(3, (d.gross / max) * 100) : 2}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {data.map((d) => (
          <div key={d.month} className="flex-1 text-center text-[10px] text-slate-500">
            {formatMonth(d.month).split(' ')[0]}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">Gross invoice value (taxable + GST) of non-rejected invoices, by invoice date. Hover a bar for the amount.</p>
    </div>
  );
}

// ---------------- Freelancer ----------------

const COLUMNS: { status: InvoiceStatus; title: string; hint: string }[] = [
  { status: 'Received', title: 'Received', hint: 'Waiting for the Admin to approve — you can still edit these' },
  { status: 'Approved', title: 'Approved', hint: 'Approved, waiting for payment' },
  { status: 'Paid', title: 'Paid', hint: 'Payment made' },
  { status: 'Rejected', title: 'Rejected', hint: 'See the reason, then resubmit if needed' },
];

function FreelancerDashboard() {
  const { user, config } = useSession();
  const q = useQuery((s) => s.myDashboard(), [user.id]);
  const progress = useQuery((s) => (user.freelancerId ? s.freelancerSummary(user.freelancerId, config.currentFy) : Promise.resolve(null)), [user.id, config.currentFy]);
  if (q.error) return <ErrorState error={q.error} />;
  const d = q.data;
  const p = progress.data;
  return (
    <>
      <PageHeader
        title={`Welcome, ${user.name.split(' ')[0]}`}
        subtitle={`Invoices you have raised to ${config.companyName}, by status`}
        actions={
          <LinkButton href="#/invoices/new" variant="primary">
            <Icon name="plus" className="h-4 w-4" /> New invoice
          </LinkButton>
        }
      />
      {p && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs md:col-span-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-slate-500">FY {config.currentFy} · TDS threshold</span>
              <span className="text-sm tabular-nums text-slate-700">
                <Money paise={p.cumulative} /> / <Money paise={p.threshold} />
              </span>
            </div>
            <div className="mt-3">
              <ProgressBar percent={p.percent} />
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {p.cumulative > p.threshold
                ? 'Threshold crossed — TDS is deducted from each further payment this year.'
                : `${formatINR(p.threshold - p.cumulative)} more this year before TDS starts. The invoice that crosses it has TDS on the full year's total.`}
            </p>
          </div>
          <Stat label="Paid to you this FY" value={<Money paise={p.paid} />} sub="Net of TDS" tone="good" />
          <Stat label="TDS deducted from payments" value={<Money paise={p.tdsOnPaid} />} sub={`FY ${config.currentFy} · shows in your Form 26AS / AIS once deposited`} />
        </div>
      )}
      {!d ? (
        <Loading />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => (
            <StatusColumn key={col.status} title={col.title} hint={col.hint} invoices={d[col.status]} status={col.status} />
          ))}
        </div>
      )}
    </>
  );
}

function StatusColumn({ title, hint, invoices, status }: { title: string; hint: string; invoices: InvoiceView[]; status: InvoiceStatus }) {
  const total = invoices.reduce((s, i) => s + i.tax.net, 0);
  return (
    <section className="flex flex-col rounded-lg border border-slate-200 bg-white shadow-xs">
      <header className="border-b border-slate-100 px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          <span className="rounded-full bg-slate-100 px-2 text-xs font-medium text-slate-700">{invoices.length}</span>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
        {invoices.length > 0 && status !== 'Rejected' && (
          <p className="mt-1 text-xs text-slate-600">
            Net payable: <Money paise={total} />
          </p>
        )}
      </header>
      <ul className="max-h-[60vh] flex-1 divide-y divide-slate-100 overflow-y-auto">
        {invoices.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-400">None</li>}
        {invoices.map((i) => (
          <li key={i.id}>
            <a href={`#/invoices/${i.id}`} className="block px-4 py-3 hover:bg-slate-50">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-slate-900">{i.invoiceNumber}</div>
                  <div className="truncate text-xs text-slate-500">
                    <DateText iso={i.invoiceDate} /> · {i.description}
                  </div>
                </div>
                <Money paise={i.tax.gross} className="text-sm text-slate-800" />
              </div>
              {status === 'Rejected' && i.rejectionReason && (
                <div className="mt-2 rounded border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-800">
                  <span className="font-semibold">Reason:</span> {i.rejectionReason}
                </div>
              )}
              {status === 'Paid' && i.paymentDate && (
                <div className="mt-1 text-xs text-emerald-700">
                  Paid <DateText iso={i.paymentDate} /> · UTR {i.utr}
                </div>
              )}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function InvoiceMiniTable({ invoices, showFreelancer = true }: { invoices: InvoiceView[]; showFreelancer?: boolean }) {
  if (!invoices.length) return <EmptyState>No invoices.</EmptyState>;
  return (
    <Table>
      <thead className="bg-slate-50">
        <tr>
          {showFreelancer && <th className={th}>Freelancer</th>}
          <th className={th}>Invoice no.</th>
          <th className={th}>Date</th>
          <th className={th}>FY</th>
          <th className={th}>Status</th>
          <th className={thNum}>Taxable</th>
          <th className={thNum}>GST</th>
          <th className={thNum}>TDS</th>
          <th className={thNum}>Net payable</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 bg-white">
        {invoices.map((i) => (
          <tr key={i.id} className="cursor-pointer hover:bg-slate-50" onClick={() => (window.location.hash = `#/invoices/${i.id}`)}>
            {showFreelancer && <td className={td}>{i.freelancerName}</td>}
            <td className={cx(td, 'font-medium text-indigo-700')}>
              <a href={`#/invoices/${i.id}`}>{i.invoiceNumber}</a>
            </td>
            <td className={td}>
              <DateText iso={i.invoiceDate} />
            </td>
            <td className={td}>{i.fy}</td>
            <td className={td}>
              <StatusBadge status={i.status} />
            </td>
            <td className={tdNum}>
              <Money paise={i.taxableAmount} />
            </td>
            <td className={tdNum}>
              <Money paise={i.tax.gstTotal} />
            </td>
            <td className={tdNum}>
              <Money paise={i.tax.tds} />
              {i.tax.thresholdState === 'crossed' && i.status !== 'Rejected' && <div className="text-[10px] font-medium text-amber-700">catch-up</div>}
            </td>
            <td className={tdNum}>
              <Money paise={i.tax.net} strong />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

