import { useEffect, useMemo, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can, invoiceActions } from '../../data/permissions';
import { isValidationError } from '../../data/errors';
import { MAX_ATTACHMENT_BYTES } from '../../data/service';
import type { Attachment } from '../../domain/types';
import { formatINR, parseRupeesInput } from '../../domain/money';
import { formatDate, todayIso } from '../../domain/dates';
import { Alert, Button, Card, DateInput, EmptyState, ErrorState, Field, Loading, NotPermitted, PageHeader, Select, TextArea, TextInput, useToast } from '../components/common';
import { TaxBreakdownPanel } from '../components/TaxBreakdownPanel';
import { Icon } from '../components/icons';
import { navigate } from '../router';

interface FormState {
  freelancerId: string;
  invoiceNumber: string;
  invoiceDate: string;
  description: string;
  amountText: string;
  attachment: Attachment | null | undefined; // undefined = unchanged
}

export function InvoiceFormScreen({ id, presetFreelancerId }: { id?: string; presetFreelancerId?: string }) {
  const { user } = useSession();
  const svc = useService();
  const toast = useToast();
  const existing = useQuery((s) => (id ? s.getInvoice(id) : Promise.resolve(null)), [id]);
  // A freelancer raises invoices only in their own name; the Admin can raise one for any freelancer.
  const forOthers = can(user, 'invoice.createForOthers');
  const freelancers = useQuery((s) => (forOthers ? s.listFreelancers() : user.freelancerId ? s.getFreelancer(user.freelancerId).then((f) => [f]) : Promise.resolve([])), [forOthers, user.freelancerId]);
  const [form, setForm] = useState<FormState>({ freelancerId: presetFreelancerId ?? (forOthers ? '' : user.freelancerId ?? ''), invoiceNumber: '', invoiceDate: todayIso(), description: '', amountText: '', attachment: undefined });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!id);

  useEffect(() => {
    if (existing.data && !loaded) {
      const i = existing.data;
      setForm({ freelancerId: i.freelancerId, invoiceNumber: i.invoiceNumber, invoiceDate: i.invoiceDate, description: i.description, amountText: (i.taxableAmount / 100).toFixed(2), attachment: undefined });
      setLoaded(true);
    }
  }, [existing.data, loaded]);

  const amount = parseRupeesInput(form.amountText);
  const previewInput = { freelancerId: form.freelancerId, invoiceDate: form.invoiceDate, taxableAmount: amount ?? 0 };
  const preview = useQuery((s) => s.previewInvoiceTax(previewInput, id), [JSON.stringify(previewInput), id, loaded]);
  const dup = useQuery((s) => s.checkDuplicateInvoiceNumber(form.freelancerId, form.invoiceNumber, id), [form.freelancerId, form.invoiceNumber, id]);

  const activeFreelancers = useMemo(() => (freelancers.data ?? []).filter((f) => f.status === 'active' || f.id === existing.data?.freelancerId), [freelancers.data, existing.data]);
  const selected = (freelancers.data ?? []).find((f) => f.id === form.freelancerId);

  if (id) {
    if (existing.error) return <ErrorState error={existing.error} />;
    if (!existing.data) return <Loading />;
    if (!invoiceActions(user, existing.data).edit)
      return <NotPermitted message={existing.data.status !== 'Received' ? `This invoice is ${existing.data.status}; only an Admin can edit it now.` : 'You can only edit invoices you submitted.'} />;
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const onFile = (file: File | undefined) => {
    setErrors((e) => ({ ...e, attachment: '' }));
    if (!file) return;
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrors((e) => ({ ...e, attachment: 'Attachment must be a PDF, PNG, JPEG or WebP file.' }));
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setErrors((e) => ({ ...e, attachment: 'Attachment must be 2 MB or smaller (browser storage limit in this prototype).' }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set('attachment', { name: file.name, type: file.type, size: file.size, dataUrl: String(reader.result) });
    reader.onerror = () => setErrors((e) => ({ ...e, attachment: 'Could not read the file.' }));
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    setErrors({});
    setFormError(null);
    const clientErrors: Record<string, string> = {};
    if (amount == null || amount <= 0) clientErrors.taxableAmount = 'Enter a taxable amount greater than ₹0, with at most 2 decimals.';
    if (!form.invoiceDate) clientErrors.invoiceDate = 'Enter a valid invoice date (DD-MM-YYYY).';
    try {
      if (Object.keys(clientErrors).length) {
        setErrors(clientErrors);
        setFormError('Please fix the highlighted fields.');
        return;
      }
      const input = { freelancerId: form.freelancerId, invoiceNumber: form.invoiceNumber, invoiceDate: form.invoiceDate, description: form.description, taxableAmount: amount!, attachment: form.attachment };
      const saved = id ? await svc.updateInvoice(id, input) : await svc.createInvoice(input);
      toast(id ? 'Invoice updated' : 'Invoice submitted for approval');
      navigate(`/invoices/${saved.id}`);
    } catch (e) {
      if (isValidationError(e)) {
        setErrors(e.fieldErrors);
        setFormError(e.message);
      } else setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const currentAttachment = form.attachment === undefined ? existing.data?.attachment ?? null : form.attachment;

  return (
    <>
      <PageHeader title={id ? `Edit invoice ${existing.data?.invoiceNumber}` : 'New invoice'} subtitle={id ? `Status: ${existing.data?.status}` : 'The invoice goes to the Admin for approval and payment.'} />
      {id && existing.data?.status === 'Paid' && (
        <div className="mb-4">
          <Alert tone="warn" title="This invoice is already paid">
            Changing amounts will change its recorded tax. Consider <strong>Reopen</strong> on the invoice page instead, so the payment reversal is logged.
          </Alert>
        </div>
      )}
      <form
        className="grid grid-cols-1 gap-6 lg:grid-cols-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-6 lg:col-span-3">
          {formError && <Alert tone="error">{formError}</Alert>}
          <Card title="Invoice details">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label={forOthers ? 'Freelancer' : 'Raised by'} required error={errors.freelancerId} className="sm:col-span-2" hint={selected ? `${selected.serviceType} · ${selected.gstRegistered ? `GST registered (${selected.gstStateCode})` : 'not GST registered'} · ${selected.pan ? 'PAN on file' : 'no PAN — 20% TDS rate'}` : undefined}>
                {!forOthers ? (
                  <div className="rounded-md bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 ring-1 ring-inset ring-slate-200">{selected?.name ?? '…'}</div>
                ) : (
                <Select value={form.freelancerId} onChange={(e) => set('freelancerId', e.target.value)} invalid={!!errors.freelancerId}>
                  <option value="">Select freelancer…</option>
                  {activeFreelancers.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                      {f.status === 'inactive' ? ' (inactive)' : ''}
                    </option>
                  ))}
                </Select>
                )}
              </Field>
              <Field label={forOthers ? "Freelancer's invoice number" : 'Your invoice number'} required error={errors.invoiceNumber} hint="Must not repeat an earlier invoice number">
                <TextInput value={form.invoiceNumber} onChange={(e) => set('invoiceNumber', e.target.value)} invalid={!!errors.invoiceNumber || !!dup.data?.duplicate} placeholder="e.g. AI/26-27/005" />
              </Field>
              <Field label="Invoice date" required error={errors.invoiceDate} hint="DD-MM-YYYY">
                <DateInput value={form.invoiceDate} onChange={(v) => set('invoiceDate', v)} invalid={!!errors.invoiceDate} max={todayIso()} />
              </Field>
              {dup.data?.duplicate && !errors.invoiceNumber && (
                <div className="sm:col-span-2">
                  <Alert tone="warn" title="Duplicate invoice number">
                    {dup.data.existing ? (
                      <>
                        {selected?.name} already has invoice "{form.invoiceNumber}" ({dup.data.existing.status}, dated {formatDate(dup.data.existing.invoiceDate)}).{' '}
                        <a className="font-medium underline" href={`#/invoices/${dup.data.existing.id}`}>
                          View it
                        </a>
                        .
                      </>
                    ) : (
                      <>An invoice numbered "{form.invoiceNumber}" from {selected?.name} has already been submitted by a colleague.</>
                    )}{' '}
                    Saving will be blocked.
                  </Alert>
                </div>
              )}
              <Field label="Description of work" required error={errors.description} className="sm:col-span-2">
                <TextArea rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} invalid={!!errors.description} maxLength={500} />
              </Field>
              <Field label="Taxable amount (base fee, excl. GST)" required error={errors.taxableAmount} hint={amount != null && amount > 0 ? `= ${formatINR(amount)}` : 'In rupees, e.g. 25000 or 25,000.50'}>
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500">₹</span>
                  <TextInput value={form.amountText} onChange={(e) => set('amountText', e.target.value)} inputMode="decimal" className="pl-7 tabular-nums" invalid={!!errors.taxableAmount || (form.amountText !== '' && amount == null)} />
                </div>
              </Field>
              <Field label="Original invoice (PDF or image)" error={errors.attachment} hint="Optional · max 2 MB">
                {currentAttachment ? (
                  <div className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
                    <Icon name="paperclip" className="h-4 w-4 text-slate-400" />
                    <span className="min-w-0 flex-1 truncate">{currentAttachment.name}</span>
                    <button type="button" className="text-xs font-medium text-rose-600 hover:underline" onClick={() => set('attachment', null)}>
                      Remove
                    </button>
                  </div>
                ) : (
                  <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200" />
                )}
              </Field>
            </div>
          </Card>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : id ? 'Save changes' : 'Submit invoice'}
            </Button>
            <Button onClick={() => history.back()}>Cancel</Button>
          </div>
        </div>
        <div className="lg:col-span-2">
          <Card title="Live tax preview" className="lg:sticky lg:top-0">
            {preview.data ? (
              <>
                <TaxBreakdownPanel tax={preview.data.tax} rates={preview.data.rates} fy={preview.data.fy} excluded={existing.data?.status === 'Rejected'} />
                {id && <p className="mt-3 text-xs text-slate-500">Uses the rates this invoice was first saved with (GST {preview.data.rates.gstRate}%, TDS threshold {formatINR(preview.data.rates.tdsThreshold)}).</p>}
              </>
            ) : preview.error ? (
              <ErrorState error={preview.error} />
            ) : (
              <EmptyState>Choose a freelancer, date and amount to see GST, TDS and the net payable.</EmptyState>
            )}
          </Card>
        </div>
      </form>
    </>
  );
}
