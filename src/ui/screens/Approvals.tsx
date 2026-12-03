import { useState } from 'react';
import { useQuery } from '../api';
import type { InvoiceView } from '../../data/service';
import { Badge, Button, Card, DateText, EmptyState, ErrorState, Loading, Money, PageHeader, Table, cx, td, tdNum, th, thNum } from '../components/common';
import { InvoiceActionModal, type ActionKind } from '../components/InvoiceActionModals';
import { Icon } from '../components/icons';

export function ApprovalsScreen() {
  const [tab, setTab] = useState<'Received' | 'Approved'>('Received');
  const [modal, setModal] = useState<{ inv: InvoiceView; kind: ActionKind } | null>(null);
  const received = useQuery((s) => s.listInvoices({ status: 'Received' }), []);
  const approved = useQuery((s) => s.listInvoices({ status: 'Approved' }), []);
  const err = received.error ?? approved.error;
  if (err) return <ErrorState error={err} />;
  const rows = (tab === 'Received' ? received.data : approved.data)?.slice().sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate));
  const total = (rows ?? []).reduce((s, i) => s + i.tax.net, 0);

  return (
    <>
      <PageHeader title="Approvals & Payments" subtitle="Oldest first. Every action is recorded in the audit log and the submitter is notified." />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(
          [
            ['Received', 'Awaiting approval', received.data?.length],
            ['Approved', 'Awaiting payment', approved.data?.length],
          ] as const
        ).map(([key, label, n]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700')}
          >
            {label} {n != null && <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-xs text-slate-700">{n}</span>}
          </button>
        ))}
      </div>
      <Card padded={false}>
        {!rows ? (
          <Loading />
        ) : rows.length === 0 ? (
          <div className="p-4">
            <EmptyState>{tab === 'Received' ? 'Nothing waiting for approval.' : 'Nothing waiting for payment.'}</EmptyState>
          </div>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Freelancer</th>
                <th className={th}>Invoice</th>
                <th className={th}>Date</th>
                <th className={th}>Entered by</th>
                <th className={thNum}>Gross</th>
                <th className={thNum}>TDS</th>
                <th className={thNum}>Net payable</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((i) => (
                <tr key={i.id} className="hover:bg-slate-50">
                  <td className={td}>
                    <div className="font-medium text-slate-900">{i.freelancerName}</div>
                    <div className="max-w-xs truncate text-xs text-slate-500">{i.description}</div>
                  </td>
                  <td className={td}>
                    <a href={`#/invoices/${i.id}`} className="font-medium text-indigo-700 hover:underline">
                      {i.invoiceNumber}
                    </a>
                    <div className="mt-0.5 flex gap-1">
                      {i.attachment && (
                        <span title="Has attachment" className="text-slate-400">
                          <Icon name="paperclip" className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {i.comments.length > 0 && <Badge>{i.comments.length} comment{i.comments.length > 1 ? 's' : ''}</Badge>}
                    </div>
                  </td>
                  <td className={td}>
                    <DateText iso={i.invoiceDate} />
                  </td>
                  <td className={td}>{i.submittedByName}</td>
                  <td className={tdNum}>
                    <Money paise={i.tax.gross} />
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.tds} />
                    {i.tax.thresholdState === 'crossed' && <div className="text-[10px] font-medium text-amber-700">catch-up</div>}
                  </td>
                  <td className={tdNum}>
                    <Money paise={i.tax.net} strong />
                    {i.tax.warnings.length > 0 && <div className="text-[10px] font-medium text-rose-700">see warning</div>}
                  </td>
                  <td className={cx(td, 'whitespace-nowrap text-right')}>
                    <div className="flex justify-end gap-1.5">
                      {tab === 'Received' ? (
                        <>
                          <Button size="sm" variant="success" onClick={() => setModal({ inv: i, kind: 'approve' })}>
                            Approve
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setModal({ inv: i, kind: 'reject' })}>
                            Reject
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button size="sm" variant="success" onClick={() => setModal({ inv: i, kind: 'pay' })}>
                            Mark paid
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setModal({ inv: i, kind: 'reject' })}>
                            Reject
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 font-medium">
              <tr>
                <td className={td} colSpan={6}>
                  {rows.length} invoices
                </td>
                <td className={tdNum}>
                  <Money paise={total} strong />
                </td>
                <td />
              </tr>
            </tfoot>
          </Table>
        )}
      </Card>
      <InvoiceActionModal invoice={modal?.inv ?? null} kind={modal?.kind ?? null} onClose={() => setModal(null)} />
    </>
  );
}
