import { useMemo, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can } from '../../data/permissions';
import type { InvoiceFilter } from '../../data/service';
import type { InvoiceStatus } from '../../domain/types';
import { formatMonth } from '../../domain/dates';
import { Button, Card, DateInput, DateText, ErrorState, Field, LinkButton, Loading, Money, PageHeader, Select, StatusBadge, Table, TextInput, cx, td, tdNum, th, thNum, useToast } from '../components/common';
import { Icon } from '../components/icons';
import { downloadTable } from '../../lib/export';

const STATUSES: InvoiceStatus[] = ['Received', 'Approved', 'Paid', 'Rejected'];

export function InvoicesScreen({ query }: { query: URLSearchParams }) {
  const { user, directory } = useSession();
  const svc = useService();
  const toast = useToast();
  const [filter, setFilter] = useState<InvoiceFilter>(() => ({
    status: (query.get('status') as InvoiceStatus) || undefined,
    freelancerId: query.get('freelancer') || undefined,
    submittedBy: query.get('submittedBy') || undefined,
  }));
  const seeAll = can(user, 'invoice.viewAll');
  const set = (patch: Partial<InvoiceFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const freelancers = useQuery((s) => (seeAll ? s.listFreelancers() : Promise.resolve([])), [seeAll]);
  const fys = useQuery((s) => s.listFinancialYears(), []);
  const allForMonths = useQuery((s) => s.listInvoices({ fy: filter.fy }), [filter.fy]);
  const list = useQuery((s) => s.listInvoices(filter), [JSON.stringify(filter)]);

  const months = useMemo(() => [...new Set((allForMonths.data ?? []).map((i) => i.invoiceDate.slice(0, 7)))].sort().reverse(), [allForMonths.data]);
  const totals = useMemo(() => {
    const live = (list.data ?? []).filter((i) => i.status !== 'Rejected');
    return {
      taxable: live.reduce((s, i) => s + i.taxableAmount, 0),
      gst: live.reduce((s, i) => s + i.tax.gstTotal, 0),
      gross: live.reduce((s, i) => s + i.tax.gross, 0),
      tds: live.reduce((s, i) => s + i.tax.tds, 0),
      net: live.reduce((s, i) => s + i.tax.net, 0),
    };
  }, [list.data]);
  const active = Object.values(filter).some(Boolean);

  if (list.error) return <ErrorState error={list.error} />;

  const doExport = async (format: 'csv' | 'xlsx') => {
    try {
      await downloadTable(await svc.exportTable('invoices', { filter }), format);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader
        title={seeAll ? 'Invoices' : 'My invoices'}
        subtitle={seeAll ? 'All invoices raised by freelancers' : 'Invoices you have raised to the Admin and their status. You can edit them while they are Received.'}
        actions={
          <>
            {can(user, 'reports.export') && (
              <>
                <Button onClick={() => doExport('csv')}>
                  <Icon name="download" className="h-4 w-4" /> CSV
                </Button>
                <Button onClick={() => doExport('xlsx')}>
                  <Icon name="download" className="h-4 w-4" /> Excel
                </Button>
              </>
            )}
            {can(user, 'invoice.create') && (
              <LinkButton href="#/invoices/new" variant="primary">
                <Icon name="plus" className="h-4 w-4" /> New invoice
              </LinkButton>
            )}
          </>
        }
      />
      <Card padded={false}>
        <div className="grid grid-cols-2 gap-3 border-b border-slate-100 p-3 md:grid-cols-4 xl:grid-cols-8">
          <Field label={<span className="text-xs">Search</span>} className="col-span-2">
            <TextInput placeholder="Invoice no., freelancer, description" value={filter.search ?? ''} onChange={(e) => set({ search: e.target.value || undefined })} />
          </Field>
          {seeAll && (
          <Field label={<span className="text-xs">Freelancer</span>}>
            <Select value={filter.freelancerId ?? ''} onChange={(e) => set({ freelancerId: e.target.value || undefined })}>
              <option value="">All</option>
              {(freelancers.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
          )}
          <Field label={<span className="text-xs">Status</span>}>
            <Select value={filter.status ?? ''} onChange={(e) => set({ status: (e.target.value as InvoiceStatus) || undefined })}>
              <option value="">All</option>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          <Field label={<span className="text-xs">Financial year</span>}>
            <Select value={filter.fy ?? ''} onChange={(e) => set({ fy: e.target.value || undefined, month: undefined })}>
              <option value="">All</option>
              {(fys.data ?? []).map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={<span className="text-xs">Month</span>}>
            <Select value={filter.month ?? ''} onChange={(e) => set({ month: e.target.value || undefined })}>
              <option value="">All</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {formatMonth(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={<span className="text-xs">From</span>}>
            <DateInput value={filter.from ?? ''} onChange={(v) => set({ from: v || undefined })} />
          </Field>
          <Field label={<span className="text-xs">To</span>}>
            <DateInput value={filter.to ?? ''} onChange={(v) => set({ to: v || undefined })} />
          </Field>
          {seeAll && (
          <Field label={<span className="text-xs">Entered by</span>}>
            <Select value={filter.submittedBy ?? ''} onChange={(e) => set({ submittedBy: e.target.value || undefined })}>
              <option value="">Anyone</option>
              {directory.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.id === user.id ? ' (me)' : ''}
                </option>
              ))}
            </Select>
          </Field>
          )}
          {active && (
            <div className="flex items-end">
              <Button variant="ghost" size="sm" onClick={() => setFilter({})}>
                Clear filters
              </Button>
            </div>
          )}
        </div>
        {!list.data ? (
          <Loading />
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                {seeAll && <th className={th}>Freelancer</th>}
                <th className={th}>Invoice no.</th>
                <th className={th}>Date</th>
                <th className={th}>Status</th>
                <th className={thNum}>Taxable</th>
                <th className={thNum}>GST</th>
                <th className={thNum}>Gross</th>
                <th className={thNum}>TDS</th>
                <th className={thNum}>Net payable</th>
                {seeAll && <th className={th}>Entered by</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {list.data.map((i) => (
                <tr key={i.id} className={cx('cursor-pointer hover:bg-slate-50', i.status === 'Rejected' && 'opacity-60')} onClick={() => (window.location.hash = `#/invoices/${i.id}`)}>
                  {seeAll && <td className={cx(td, 'whitespace-nowrap')}>{i.freelancerName}</td>}
                  <td className={cx(td, 'whitespace-nowrap font-medium')}>
                    <a href={`#/invoices/${i.id}`} className="text-indigo-700 hover:underline">
                      {i.invoiceNumber}
                    </a>
                  </td>
                  <td className={td}>
                    <DateText iso={i.invoiceDate} />
                  </td>
                  <td className={td}>
                    <StatusBadge status={i.status} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.taxableAmount} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.gstTotal} />
                    <div className="text-[10px] text-slate-500">{i.tax.gstType === 'INTRA' ? 'CGST+SGST' : i.tax.gstType === 'INTER' ? 'IGST' : 'No GST'}</div>
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.gross} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.tds} />
                    {i.tax.thresholdState === 'crossed' && i.status !== 'Rejected' && <div className="text-[10px] font-medium text-amber-700">catch-up</div>}
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.net} strong />
                  </td>
                  {seeAll && <td className={td}>{i.submittedByName}</td>}
                </tr>
              ))}
              {list.data.length === 0 && (
                <tr>
                  <td colSpan={seeAll ? 10 : 8} className="px-3 py-10 text-center text-sm text-slate-500">
                    {seeAll || active ? 'No invoices match these filters.' : "You haven't raised any invoices yet."}
                  </td>
                </tr>
              )}
            </tbody>
            {list.data.length > 0 && (
              <tfoot className="bg-slate-50 font-medium">
                <tr>
                  <td className={td} colSpan={seeAll ? 4 : 3}>
                    {list.data.length} invoices · totals exclude rejected
                  </td>
                  <td className={tdNum}>
                    <Money paise={totals.taxable} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={totals.gst} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={totals.gross} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={totals.tds} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={totals.net} strong />
                  </td>
                  {seeAll && <td />}
                </tr>
              </tfoot>
            )}
          </Table>
        )}
      </Card>
    </>
  );
}
