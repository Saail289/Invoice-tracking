import { useEffect, useMemo, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can, invoiceActions } from '../../data/permissions';
import type { Attachment } from '../../domain/types';
import { formatDateTime } from '../../domain/dates';
import { Alert, Button, Card, DateText, ErrorState, Field, LinkButton, Loading, PageHeader, StatusBadge, TextArea, useToast } from '../components/common';
import { TaxBreakdownPanel } from '../components/TaxBreakdownPanel';
import { InvoiceActionModal, type ActionKind } from '../components/InvoiceActionModals';
import { Icon } from '../components/icons';
import { isValidationError } from '../../data/errors';
import { saveFile } from '../../lib/saveFile';

export function InvoiceDetailScreen({ id }: { id: string }) {
  const { user, userName } = useSession();
  const svc = useService();
  const toast = useToast();
  const q = useQuery((s) => s.getInvoice(id), [id]);
  const history = useQuery((s) => (can(user, 'audit.view') ? s.invoiceHistory(id) : Promise.resolve(null)), [id, user.id]);
  const [action, setAction] = useState<ActionKind | null>(null);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string>();

  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <Loading />;
  const inv = q.data;
  const acts = invoiceActions(user, inv);

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            Invoice {inv.invoiceNumber} <StatusBadge status={inv.status} />
          </span>
        }
        subtitle={
          <>
            <a href={`#/freelancers/${inv.freelancerId}`} className="font-medium text-indigo-700 hover:underline">
              {inv.freelancerName}
            </a>{' '}
            · <DateText iso={inv.invoiceDate} /> · FY {inv.fy}
          </>
        }
        actions={
          <>
            {acts.edit && (
              <LinkButton href={`#/invoices/${inv.id}/edit`}>
                <Icon name="edit" className="h-4 w-4" /> Edit
              </LinkButton>
            )}
            {acts.approve && (
              <Button variant="success" onClick={() => setAction('approve')}>
                Approve
              </Button>
            )}
            {acts.reject && (
              <Button variant="danger" onClick={() => setAction('reject')}>
                Reject
              </Button>
            )}
            {acts.pay && (
              <Button variant="success" onClick={() => setAction('pay')}>
                Mark paid
              </Button>
            )}
            {acts.reopen && <Button onClick={() => setAction('reopen')}>Reopen</Button>}
          </>
        }
      />

      {inv.status === 'Rejected' && inv.rejectionReason && (
        <div className="mb-6">
          <Alert tone="error" title={`Rejected by ${inv.rejectedByName} on ${formatDateTime(inv.rejectedAt!)}`}>
            {inv.rejectionReason}
          </Alert>
        </div>
      )}
      {!acts.edit && !!user.freelancerId && inv.status !== 'Received' && (
        <div className="mb-6">
          <Alert tone="info">This invoice is {inv.status} and can no longer be edited. Add a comment if something needs changing — the Admin will see it.</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card title="Details">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
              <Item label="Description" wide>
                {inv.description}
              </Item>
              <Item label="Entered by">
                {inv.submittedByName}
                <div className="text-xs text-slate-500">{formatDateTime(inv.createdAt)}</div>
              </Item>
              <Item label="Approved by">
                {inv.approvedByName ?? '—'}
                {inv.approvedAt && <div className="text-xs text-slate-500">{formatDateTime(inv.approvedAt)}</div>}
              </Item>
              <Item label="Paid by">
                {inv.paidByName ?? '—'}
                {inv.paidAt && <div className="text-xs text-slate-500">recorded {formatDateTime(inv.paidAt)}</div>}
              </Item>
              <Item label="Payment">
                {inv.paymentDate ? (
                  <>
                    <DateText iso={inv.paymentDate} />
                    <div className="font-mono text-xs text-slate-600">UTR {inv.utr}</div>
                  </>
                ) : (
                  '—'
                )}
              </Item>
            </dl>
          </Card>

          <Card title="Original invoice">{inv.attachment ? <AttachmentView attachment={inv.attachment} /> : <p className="text-sm text-slate-500">No attachment uploaded.{acts.edit ? ' Use Edit to upload one.' : ''}</p>}</Card>

          <Card title={`Internal comments (${inv.comments.length})`}>
            <ul className="space-y-3">
              {inv.comments.map((c) => (
                <li key={c.id} className="rounded-md bg-slate-50 px-3 py-2">
                  <div className="flex justify-between gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{userName(c.userId)}</span>
                    <span>{formatDateTime(c.at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{c.text}</p>
                </li>
              ))}
              {inv.comments.length === 0 && <li className="text-sm text-slate-500">No comments yet.</li>}
            </ul>
            {acts.comment && (
              <form
                className="mt-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setCommentError(undefined);
                  try {
                    await svc.addComment(inv.id, comment);
                    setComment('');
                  } catch (err) {
                    if (isValidationError(err)) setCommentError(err.message);
                    else toast((err as Error).message, 'error');
                  }
                }}
              >
                <Field label="Add a comment" error={commentError}>
                  <TextArea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} invalid={!!commentError} placeholder="Visible only to you and the Admin" />
                </Field>
                <Button type="submit" size="sm" variant="primary" className="mt-2">
                  Post comment
                </Button>
              </form>
            )}
          </Card>

          {history.data && (
            <Card title="Audit history" padded={false}>
              <ul className="divide-y divide-slate-100">
                {history.data.map((h) => (
                  <li key={h.id} className="px-4 py-2.5 text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-800">{h.summary}</span>
                      <span className="shrink-0 text-xs text-slate-500">{formatDateTime(h.at)}</span>
                    </div>
                    <div className="text-xs text-slate-500">by {userName(h.userId)}</div>
                    {h.changes && h.changes.length > 0 && (
                      <ul className="mt-1 text-xs text-slate-600">
                        {h.changes.map((c, idx) => (
                          <li key={idx}>
                            {c.field}: <span className="line-through">{c.from}</span> → {c.to}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="lg:col-span-2">
          <Card title="Tax breakdown">
            <TaxBreakdownPanel tax={inv.tax} rates={inv.rates} fy={inv.fy} excluded={inv.status === 'Rejected'} />
            <p className="mt-3 text-xs text-slate-500">
              Calculated with the rates in force when this invoice was first saved: GST {inv.rates.gstRate}%, TDS {inv.rates.tdsRates.professional}% / {inv.rates.tdsRates.technical}% / {inv.rates.tdsRates.noPan}% (Professional / Technical / No PAN).
            </p>
          </Card>
        </div>
      </div>

      <InvoiceActionModal invoice={inv} kind={action} onClose={() => setAction(null)} />
    </>
  );
}

function Item({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-800">{children}</dd>
    </div>
  );
}

function AttachmentView({ attachment }: { attachment: Attachment }) {
  const toast = useToast();
  const url = useMemo(() => {
    try {
      const [meta, b64] = attachment.dataUrl.split(',');
      const mime = /data:([^;]+)/.exec(meta)?.[1] ?? attachment.type;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch {
      return null;
    }
  }, [attachment.dataUrl, attachment.type]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  if (!url) return <p className="text-sm text-rose-700">The attachment could not be read.</p>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon name="paperclip" className="h-4 w-4 shrink-0 text-slate-400" />
          <span className="truncate">{attachment.name}</span>
          <span className="shrink-0 text-xs text-slate-500">({Math.ceil(attachment.size / 1024)} KB)</span>
        </span>
        <button
          type="button"
          onClick={async () => {
            try {
              await saveFile(attachment.name, await (await fetch(url)).blob());
            } catch (e) {
              toast((e as Error).message, 'error');
            }
          }}
          className="shrink-0 text-sm font-medium text-indigo-600 hover:underline"
        >
          Download
        </button>
      </div>
      {attachment.type.startsWith('image/') ? (
        <img src={url} alt={attachment.name} className="max-h-[500px] rounded border border-slate-200" />
      ) : (
        <p className="rounded border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">PDF attached — use Download to open it.</p>
      )}
    </div>
  );
}
