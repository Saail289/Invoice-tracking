import { useEffect, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { isValidationError } from '../../data/errors';
import { financialYearStarting, formatDate, formatMonth, monthsOfFy, todayIso } from '../../domain/dates';
import { formatINR, parseRupeesInput } from '../../domain/money';
import { Alert, Badge, Button, Card, DateInput, DateText, EmptyState, ErrorState, Field, Loading, Modal, Money, PageHeader, Select, Stat, StatusBadge, Table, TextInput, cx, td, tdNum, th, thNum, useToast } from '../components/common';
import { Icon } from '../components/icons';
import { FySelect } from './Dashboard';
import { downloadTable } from '../../lib/export';

type Tab = 'tds' | 'gst' | 'ledger';

export function ReportsScreen() {
  const { config } = useSession();
  const svc = useService();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('tds');
  const [fy, setFy] = useState(config.currentFy);
  const [month, setMonth] = useState<string>('');
  const [includeReceived, setIncludeReceived] = useState(false);
  const [freelancerId, setFreelancerId] = useState('');
  const freelancers = useQuery((s) => s.listFreelancers(), []);
  const months = monthsOfFy(financialYearStarting(Number(fy.slice(0, 4)), config));

  useEffect(() => setMonth(''), [fy]);
  useEffect(() => {
    if (!freelancerId && freelancers.data?.length) setFreelancerId(freelancers.data[0].id);
  }, [freelancers.data, freelancerId]);

  const doExport = async (format: 'csv' | 'xlsx') => {
    try {
      await downloadTable(await svc.exportTable(tab, { fy, month: month || null, includeReceived, freelancerId }), format);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Company-wide TDS and GST summaries and freelancer ledgers"
        actions={
          <>
            <Button onClick={() => doExport('csv')}>
              <Icon name="download" className="h-4 w-4" /> CSV
            </Button>
            <Button onClick={() => doExport('xlsx')}>
              <Icon name="download" className="h-4 w-4" /> Excel
            </Button>
          </>
        }
      />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ['tds', 'Monthly TDS summary'],
            ['gst', 'Monthly GST summary'],
            ['ledger', 'Freelancer ledger'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
            {label}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={<span className="text-xs">Financial year</span>}>
          <FySelect value={fy} onChange={setFy} />
        </Field>
        {tab !== 'ledger' ? (
          <>
            <Field label={<span className="text-xs">Month</span>}>
              <Select value={month} onChange={(e) => setMonth(e.target.value)} className="w-40">
                <option value="">Whole year</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {formatMonth(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="mb-2 flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={includeReceived} onChange={(e) => setIncludeReceived(e.target.checked)} className="rounded text-indigo-600" />
              Include invoices still awaiting approval
            </label>
          </>
        ) : (
          <Field label={<span className="text-xs">Freelancer</span>}>
            <Select value={freelancerId} onChange={(e) => setFreelancerId(e.target.value)} className="w-56">
              {(freelancers.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      {tab === 'tds' && <TdsReport fy={fy} month={month || null} includeReceived={includeReceived} />}
      {tab === 'gst' && <GstReport fy={fy} month={month || null} includeReceived={includeReceived} />}
      {tab === 'ledger' && freelancerId && <Ledger fy={fy} freelancerId={freelancerId} />}
    </>
  );
}

function TdsReport({ fy, month, includeReceived }: { fy: string; month: string | null; includeReceived: boolean }) {
  const q = useQuery((s) => s.tdsMonthlyReport(fy, month, includeReceived), [fy, month, includeReceived]);
  const [depositOpen, setDepositOpen] = useState(false);
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <Loading />;
  const r = q.data;
  const pending = r.total - r.deposited;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label={`TDS ${month ? `for ${formatMonth(month)}` : `in FY ${fy}`}`} value={<Money paise={r.total} />} sub={`${r.rows.length} invoices with TDS`} />
        <Stat label="Deposited" value={<Money paise={r.deposited} />} sub={`${r.deposits.length} challan${r.deposits.length === 1 ? '' : 's'}`} tone="good" />
        <Stat
          label="Yet to deposit"
          value={<Money paise={pending} />}
          sub={r.dueDate ? <>Due by {formatDate(r.dueDate)}{r.dueDate < todayIso() && pending > 0 && <span className="ml-1 font-semibold text-rose-700">· overdue</span>}</> : 'Pick a month to see its due date'}
          tone={pending > 0 ? 'warn' : 'good'}
        />
      </div>
      {includeReceived && <Alert tone="warn">Including invoices not yet approved — these are not yet booked and may change.</Alert>}

      <Card
        title="Summary by deductee"
        padded={false}
        actions={
          <Button size="sm" variant="primary" onClick={() => setDepositOpen(true)}>
            Record TDS deposit
          </Button>
        }
      >
        {r.summary.length === 0 ? (
          <div className="p-4">
            <EmptyState>No TDS deducted in this period.</EmptyState>
          </div>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Freelancer</th>
                <th className={th}>PAN</th>
                <th className={th}>Nature</th>
                <th className={thNum}>Rate</th>
                <th className={thNum}>Invoices</th>
                <th className={thNum}>Amount TDS calculated on</th>
                <th className={thNum}>TDS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {r.summary.map((s) => (
                <tr key={`${s.freelancer}${s.rate}`}>
                  <td className={td}>{s.freelancer}</td>
                  <td className={cx(td, 'font-mono text-xs')}>{s.pan === 'PAN NOT PROVIDED' ? <Badge tone="rose">PAN not provided</Badge> : s.pan}</td>
                  <td className={td}>{s.nature}</td>
                  <td className={tdNum}>{s.rate}%</td>
                  <td className={tdNum}>{s.count}</td>
                  <td className={tdNum}>
                    <Money paise={s.tdsBase} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={s.tds} strong />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 font-medium">
              <tr>
                <td className={td} colSpan={6}>
                  Total
                </td>
                <td className={tdNum}>
                  <Money paise={r.total} strong />
                </td>
              </tr>
            </tfoot>
          </Table>
        )}
      </Card>

      <Card title="Invoice detail" padded={false}>
        {r.rows.length === 0 ? (
          <div className="p-4">
            <EmptyState>No invoices.</EmptyState>
          </div>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Month</th>
                <th className={th}>Freelancer</th>
                <th className={th}>Invoice</th>
                <th className={th}>Date</th>
                <th className={th}>Status</th>
                <th className={thNum}>Rate</th>
                <th className={thNum}>TDS base</th>
                <th className={thNum}>TDS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {r.rows.map((x) => (
                <tr key={x.invoiceId}>
                  <td className={td}>{formatMonth(x.month)}</td>
                  <td className={td}>{x.freelancer}</td>
                  <td className={td}>
                    <a className="text-indigo-700 hover:underline" href={`#/invoices/${x.invoiceId}`}>
                      {x.invoiceNumber}
                    </a>
                    {x.catchUp && (
                      <span className="ml-1.5">
                        <Badge tone="amber">catch-up</Badge>
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    <DateText iso={x.invoiceDate} />
                  </td>
                  <td className={td}>
                    <StatusBadge status={x.status} />
                  </td>
                  <td className={tdNum}>{x.rate}%</td>
                  <td className={tdNum}>
                    <Money paise={x.tdsBase} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.tds} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {r.deposits.length > 0 && (
        <Card title="Deposits recorded" padded={false}>
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>For month</th>
                <th className={th}>Challan / CIN</th>
                <th className={th}>Deposit date</th>
                <th className={thNum}>Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {r.deposits.map((d) => (
                <tr key={d.id}>
                  <td className={td}>{formatMonth(d.month)}</td>
                  <td className={cx(td, 'font-mono text-xs')}>{d.challanNo}</td>
                  <td className={td}>
                    <DateText iso={d.depositDate} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={d.amount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <DepositModal open={depositOpen} onClose={() => setDepositOpen(false)} fy={fy} defaultMonth={month} />
    </div>
  );
}

function DepositModal({ open, onClose, fy, defaultMonth }: { open: boolean; onClose: () => void; fy: string; defaultMonth: string | null }) {
  const svc = useService();
  const toast = useToast();
  const { config } = useSession();
  const months = monthsOfFy(financialYearStarting(Number(fy.slice(0, 4)), config));
  const [month, setMonth] = useState(defaultMonth ?? '');
  const [amountText, setAmountText] = useState('');
  const [challanNo, setChallan] = useState('');
  const [depositDate, setDepositDate] = useState(todayIso());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const monthReport = useQuery((s) => (month ? s.tdsMonthlyReport(fy, month) : Promise.resolve(null)), [fy, month]);

  useEffect(() => {
    if (open) {
      setMonth(defaultMonth ?? '');
      setErrors({});
      setChallan('');
      setDepositDate(todayIso());
    }
  }, [open, defaultMonth]);
  useEffect(() => {
    if (monthReport.data) setAmountText(((monthReport.data.total - monthReport.data.deposited) / 100).toFixed(2));
  }, [monthReport.data]);

  const submit = async () => {
    const amount = parseRupeesInput(amountText);
    try {
      await svc.recordTdsDeposit({ fy, month, amount: amount ?? 0, challanNo, depositDate });
      toast('TDS deposit recorded');
      onClose();
    } catch (e) {
      if (isValidationError(e)) setErrors(e.fieldErrors);
      else toast((e as Error).message, 'error');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record TDS deposit"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit}>
            Save deposit
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Month of deduction" required error={errors.month}>
          <Select value={month} onChange={(e) => setMonth(e.target.value)} invalid={!!errors.month}>
            <option value="">Select…</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonth(m)}
              </option>
            ))}
          </Select>
        </Field>
        {monthReport.data && (
          <p className="text-xs text-slate-600">
            TDS for {formatMonth(month)}: {formatINR(monthReport.data.total)} · already deposited {formatINR(monthReport.data.deposited)} · due {formatDate(monthReport.data.dueDate)}
          </p>
        )}
        <Field label="Amount deposited" required error={errors.amount}>
          <TextInput value={amountText} onChange={(e) => setAmountText(e.target.value)} inputMode="decimal" invalid={!!errors.amount} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Challan / CIN" required error={errors.challanNo}>
            <TextInput value={challanNo} onChange={(e) => setChallan(e.target.value.toUpperCase())} className="font-mono" invalid={!!errors.challanNo} />
          </Field>
          <Field label="Deposit date" required error={errors.depositDate}>
            <DateInput value={depositDate} onChange={setDepositDate} invalid={!!errors.depositDate} max={todayIso()} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function GstReport({ fy, month, includeReceived }: { fy: string; month: string | null; includeReceived: boolean }) {
  const q = useQuery((s) => s.gstMonthlyReport(fy, month, includeReceived), [fy, month, includeReceived]);
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <Loading />;
  const r = q.data;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="CGST" value={<Money paise={r.totals.cgst} />} />
        <Stat label="SGST" value={<Money paise={r.totals.sgst} />} />
        <Stat label="IGST" value={<Money paise={r.totals.igst} />} />
        <Stat label="Total GST (input tax credit)" value={<Money paise={r.totals.gstTotal} />} sub={<>on taxable value <Money paise={r.totals.taxable} /></>} />
      </div>
      <p className="text-xs text-slate-500">GST charged by registered freelancers, for reconciling input tax credit against GSTR-2B. Unregistered suppliers are not listed (no GST).</p>
      <Card padded={false}>
        {r.rows.length === 0 ? (
          <div className="p-4">
            <EmptyState>No GST invoices in this period.</EmptyState>
          </div>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Supplier</th>
                <th className={th}>GSTIN</th>
                <th className={th}>Invoice</th>
                <th className={th}>Date</th>
                <th className={th}>Status</th>
                <th className={thNum}>Taxable</th>
                <th className={thNum}>CGST</th>
                <th className={thNum}>SGST</th>
                <th className={thNum}>IGST</th>
                <th className={thNum}>Invoice value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {r.rows.map((x) => (
                <tr key={x.invoiceId}>
                  <td className={td}>
                    {x.freelancer}
                    <div className="text-xs text-slate-500">{x.supplierState}</div>
                  </td>
                  <td className={cx(td, 'font-mono text-xs')}>{x.gstin}</td>
                  <td className={td}>
                    <a className="text-indigo-700 hover:underline" href={`#/invoices/${x.invoiceId}`}>
                      {x.invoiceNumber}
                    </a>
                  </td>
                  <td className={td}>
                    <DateText iso={x.invoiceDate} />
                  </td>
                  <td className={td}>
                    <StatusBadge status={x.status} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.taxable} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.cgst} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.sgst} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.igst} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={x.gross} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 font-medium">
              <tr>
                <td className={td} colSpan={5}>
                  Total
                </td>
                <td className={tdNum}>
                  <Money paise={r.totals.taxable} />
                </td>
                <td className={tdNum}>
                  <Money paise={r.totals.cgst} />
                </td>
                <td className={tdNum}>
                  <Money paise={r.totals.sgst} />
                </td>
                <td className={tdNum}>
                  <Money paise={r.totals.igst} />
                </td>
                <td className={tdNum}>
                  <Money paise={r.totals.gross} />
                </td>
              </tr>
            </tfoot>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Ledger({ fy, freelancerId }: { fy: string; freelancerId: string }) {
  const q = useQuery((s) => s.freelancerLedger(freelancerId, fy), [fy, freelancerId]);
  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <Loading />;
  const r = q.data;
  return (
    <Card
      title={
        <span>
          Ledger statement — {r.freelancer.name} · FY {fy}
          <span className="ml-2 font-mono text-xs font-normal text-slate-500">PAN {r.freelancer.pan ?? 'not provided'}</span>
        </span>
      }
      padded={false}
    >
      {r.rows.length === 0 ? (
        <div className="p-4">
          <EmptyState>No entries in FY {fy}.</EmptyState>
        </div>
      ) : (
        <Table>
          <thead className="bg-slate-50">
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Particulars</th>
              <th className={thNum}>Invoice value</th>
              <th className={thNum}>TDS</th>
              <th className={thNum}>Net payable (Cr)</th>
              <th className={thNum}>Paid (Dr)</th>
              <th className={thNum}>Balance payable</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {r.rows.map((x, i) => (
              <tr key={i}>
                <td className={td}>
                  <DateText iso={x.date} />
                </td>
                <td className={td}>{x.particulars}</td>
                <td className={tdNum}>{x.gross != null ? <Money paise={x.gross} /> : ''}</td>
                <td className={tdNum}>{x.tds != null ? <Money paise={x.tds} /> : ''}</td>
                <td className={tdNum}>{x.credit != null ? <Money paise={x.credit} /> : ''}</td>
                <td className={tdNum}>{x.debit != null ? <Money paise={x.debit} /> : ''}</td>
                <td className={tdNum}>
                  <Money paise={x.balance} strong />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-50 font-medium">
            <tr>
              <td className={td} colSpan={2}>
                Totals / closing balance
              </td>
              <td className={tdNum}>
                <Money paise={r.totals.gross} />
              </td>
              <td className={tdNum}>
                <Money paise={r.totals.tds} />
              </td>
              <td className={tdNum}>
                <Money paise={r.totals.credit} />
              </td>
              <td className={tdNum}>
                <Money paise={r.totals.debit} />
              </td>
              <td className={tdNum}>
                <Money paise={r.totals.closing} strong />
              </td>
            </tr>
          </tfoot>
        </Table>
      )}
      <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Rejected invoices are excluded. Invoices awaiting approval are shown and marked.</p>
    </Card>
  );
}
