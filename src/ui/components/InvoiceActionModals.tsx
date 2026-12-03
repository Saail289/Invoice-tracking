import { useEffect, useState } from 'react';
import { useService } from '../api';
import { isValidationError } from '../../data/errors';
import type { InvoiceView } from '../../data/service';
import { todayIso } from '../../domain/dates';
import { Alert, Button, DateInput, Field, Modal, Money, TextArea, TextInput, useToast } from './common';

export type ActionKind = 'approve' | 'reject' | 'pay' | 'reopen';

/** One modal for all workflow actions. The service re-checks permission and status on submit. */
export function InvoiceActionModal({ invoice, kind, onClose }: { invoice: InvoiceView | null; kind: ActionKind | null; onClose: () => void }) {
  const svc = useService();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [utr, setUtr] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setReason('');
    setUtr('');
    setPaymentDate(todayIso());
    setErrors({});
    setFormError(null);
  }, [invoice?.id, kind]);

  if (!invoice || !kind) return null;

  const submit = async () => {
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      if (kind === 'approve') await svc.approveInvoice(invoice.id);
      if (kind === 'reject') await svc.rejectInvoice(invoice.id, reason);
      if (kind === 'pay') await svc.markPaid(invoice.id, { paymentDate, utr });
      if (kind === 'reopen') await svc.reopenInvoice(invoice.id, reason);
      toast({ approve: 'Invoice approved', reject: 'Invoice rejected', pay: 'Invoice marked as paid', reopen: 'Invoice reopened' }[kind]);
      onClose();
    } catch (e) {
      if (isValidationError(e)) {
        setErrors(e.fieldErrors);
        setFormError(Object.keys(e.fieldErrors).length ? null : e.message);
      } else setFormError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const titles = { approve: 'Approve invoice', reject: 'Reject invoice', pay: 'Mark invoice as paid', reopen: 'Reopen invoice' };
  const button = { approve: 'Approve', reject: 'Reject invoice', pay: 'Mark paid', reopen: 'Reopen' };

  return (
    <Modal
      open
      onClose={onClose}
      title={`${titles[kind]} ${invoice.invoiceNumber}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={kind === 'reject' ? 'danger' : kind === 'pay' || kind === 'approve' ? 'success' : 'primary'} onClick={submit} disabled={busy}>
            {busy ? 'Working…' : button[kind]}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-md bg-slate-50 px-3 py-2 text-sm">
          <div className="font-medium text-slate-900">{invoice.freelancerName}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-4 text-slate-600">
            <span>
              Gross <Money paise={invoice.tax.gross} />
            </span>
            <span>
              TDS <Money paise={invoice.tax.tds} />
            </span>
            <span className="font-medium text-slate-900">
              Net payable <Money paise={invoice.tax.net} />
            </span>
          </div>
        </div>
        {formError && <Alert tone="error">{formError}</Alert>}
        {kind === 'approve' && <p className="text-sm text-slate-600">The submitter will be notified. The invoice then moves to the payment queue.</p>}
        {(kind === 'reject' || kind === 'reopen') && (
          <Field label={kind === 'reject' ? 'Reason for rejection' : 'Reason for reopening'} required error={errors.reason} hint={kind === 'reject' ? 'Shown to the submitter.' : 'Recorded in the audit log.'}>
            <TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} invalid={!!errors.reason} autoFocus />
          </Field>
        )}
        {kind === 'reopen' && (
          <Alert tone="warn">
            {invoice.status === 'Paid' ? 'Payment details (date and UTR) will be cleared and the invoice will go back to Received. ' : 'The invoice will go back to Received and count toward the TDS threshold again. '}
            Tax will be recalculated.
          </Alert>
        )}
        {kind === 'pay' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Payment date" required error={errors.paymentDate}>
              <DateInput value={paymentDate} onChange={setPaymentDate} invalid={!!errors.paymentDate} max={todayIso()} />
            </Field>
            <Field label="UTR / bank reference" required error={errors.utr} hint="NEFT 16, RTGS 22 or IMPS 12 characters">
              <TextInput value={utr} onChange={(e) => setUtr(e.target.value.toUpperCase())} className="font-mono uppercase" invalid={!!errors.utr} autoFocus />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}
