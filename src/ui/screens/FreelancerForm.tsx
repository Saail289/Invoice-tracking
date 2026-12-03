import { useEffect, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can } from '../../data/permissions';
import { isValidationError } from '../../data/errors';
import type { FreelancerInput } from '../../data/service';
import { GST_STATES, checkGstin, isValidPan, normaliseId, stateName } from '../../domain/validation';
import { Alert, Button, Card, ErrorState, Field, Loading, PageHeader, Select, TextArea, TextInput, useToast } from '../components/common';
import { navigate } from '../router';

const EMPTY: FreelancerInput = {
  name: '',
  email: '',
  phone: '',
  address: '',
  state: '',
  pan: '',
  gstRegistered: false,
  gstin: '',
  serviceType: 'Professional',
  bank: { holder: '', accountNumber: '', ifsc: '' },
};

const STATE_NAMES = [...new Set(Object.values(GST_STATES))].filter((s) => s !== 'Other Territory').sort();

export function FreelancerFormScreen({ id }: { id?: string }) {
  const { user } = useSession();
  const svc = useService();
  const toast = useToast();
  const existing = useQuery((s) => (id ? s.getFreelancer(id) : Promise.resolve(null)), [id]);
  const [form, setForm] = useState<FreelancerInput>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (existing.data) {
      const f = existing.data;
      setForm({ name: f.name, email: f.email, phone: f.phone, address: f.address, state: f.state, pan: f.pan ?? '', gstRegistered: f.gstRegistered, gstin: f.gstin ?? '', serviceType: f.serviceType, bank: f.bank ?? { holder: '', accountNumber: '', ifsc: '' } });
    }
  }, [existing.data]);

  if (id && existing.error) return <ErrorState error={existing.error} />;
  if (id && !existing.data) return <Loading />;
  if (id && existing.data?.masked) return <ErrorState error={new Error('Not permitted: only an Admin can edit freelancers.')} />;

  const set = <K extends keyof FreelancerInput>(k: K, v: FreelancerInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setBank = (k: 'holder' | 'accountNumber' | 'ifsc', v: string) => setForm((f) => ({ ...f, bank: { ...(f.bank ?? { holder: '', accountNumber: '', ifsc: '' }), [k]: v } }));

  // Live format hints (the service re-validates everything on save).
  const pan = normaliseId(form.pan ?? '');
  const gstin = normaliseId(form.gstin ?? '');
  const panHint = pan && !isValidPan(pan) ? 'Format: AAAAA9999A' : undefined;
  const g = form.gstRegistered && gstin.length === 15 ? checkGstin(gstin) : null;
  const gstinHint = g ? (g.ok ? `State from GSTIN: ${stateName(g.stateCode)}${pan && g.pan !== pan ? ' — but PAN portion does not match the PAN above' : ''}` : g.error) : 'State code = first 2 digits';

  const save = async () => {
    setSaving(true);
    setErrors({});
    setFormError(null);
    const input: FreelancerInput = { ...form, pan: pan || null, gstin: form.gstRegistered ? gstin || null : null };
    try {
      const saved = id ? await svc.updateFreelancer(id, input) : await svc.createFreelancer(input);
      toast(id ? 'Freelancer updated' : 'Freelancer added');
      navigate(`/freelancers/${saved.id}`);
    } catch (e) {
      if (isValidationError(e)) {
        setErrors(e.fieldErrors);
        setFormError(e.message);
      } else setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title={id ? `Edit ${existing.data?.name}` : 'Add freelancer'} subtitle={id ? 'Changes are recorded in the audit log.' : undefined} />
      <form
        className="max-w-3xl space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        {formError && <Alert tone="error">{formError}</Alert>}
        <Card title="Contact">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name" required error={errors.name}>
              <TextInput value={form.name} onChange={(e) => set('name', e.target.value)} invalid={!!errors.name} />
            </Field>
            <Field label="Email" required error={errors.email} hint={id ? 'Also their login email' : 'A login is created for the freelancer with this email'}>
              <TextInput type="email" value={form.email} onChange={(e) => set('email', e.target.value)} invalid={!!errors.email} />
            </Field>
            <Field label="Phone" required error={errors.phone} hint="10-digit mobile, e.g. 9876543210">
              <TextInput value={form.phone} onChange={(e) => set('phone', e.target.value)} invalid={!!errors.phone} />
            </Field>
            <Field label="State" required error={errors.state}>
              <Select value={form.state} onChange={(e) => set('state', e.target.value)} invalid={!!errors.state}>
                <option value="">Select state…</option>
                {STATE_NAMES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label="Address" required error={errors.address} className="sm:col-span-2">
              <TextArea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} invalid={!!errors.address} />
            </Field>
          </div>
        </Card>

        <Card title="Tax details">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="PAN" error={errors.pan ?? panHint} hint="Leave blank if not provided — TDS will then be deducted at the No-PAN rate (20%).">
              <TextInput value={form.pan ?? ''} onChange={(e) => set('pan', e.target.value.toUpperCase())} maxLength={10} className="font-mono uppercase" invalid={!!errors.pan || !!panHint} placeholder="AAAAA9999A" />
            </Field>
            <Field label="Service type" required error={errors.serviceType} hint="Drives the TDS rate (Professional 10% / Technical 2% by default).">
              <Select value={form.serviceType} onChange={(e) => set('serviceType', e.target.value as FreelancerInput['serviceType'])}>
                <option value="Professional">Professional</option>
                <option value="Technical">Technical</option>
              </Select>
            </Field>
            <Field label="GST registered?">
              <div className="flex gap-4 pt-1.5 text-sm">
                {[true, false].map((v) => (
                  <label key={String(v)} className="flex items-center gap-1.5">
                    <input type="radio" name="gst" checked={form.gstRegistered === v} onChange={() => set('gstRegistered', v)} className="text-indigo-600" />
                    {v ? 'Yes' : 'No'}
                  </label>
                ))}
              </div>
            </Field>
            {form.gstRegistered && (
              <Field label="GSTIN" required error={errors.gstin ?? (g && !g.ok ? g.error : undefined)} hint={gstinHint}>
                <TextInput value={form.gstin ?? ''} onChange={(e) => set('gstin', e.target.value.toUpperCase())} maxLength={15} className="font-mono uppercase" invalid={!!errors.gstin || (!!g && !g.ok)} placeholder="27AAAAA9999A1Z5" />
              </Field>
            )}
          </div>
          {id && <p className="mt-4 text-xs text-slate-500">Existing invoices keep the freelancer details they were calculated with. Edit an invoice to recalculate it with the new details.</p>}
        </Card>

        <Card title="Bank details">
          {!id && !can(user, 'freelancer.update') && (
            <div className="mb-4">
              <Alert tone="warn">You can enter bank details once now. After saving, only an Admin can change them.</Alert>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Account holder" error={errors['bank.holder']}>
              <TextInput value={form.bank?.holder ?? ''} onChange={(e) => setBank('holder', e.target.value)} invalid={!!errors['bank.holder']} />
            </Field>
            <Field label="Account number" error={errors['bank.accountNumber']}>
              <TextInput value={form.bank?.accountNumber ?? ''} onChange={(e) => setBank('accountNumber', e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="font-mono" invalid={!!errors['bank.accountNumber']} />
            </Field>
            <Field label="IFSC" error={errors['bank.ifsc']}>
              <TextInput value={form.bank?.ifsc ?? ''} onChange={(e) => setBank('ifsc', e.target.value.toUpperCase())} maxLength={11} className="font-mono uppercase" invalid={!!errors['bank.ifsc']} placeholder="HDFC0001234" />
            </Field>
          </div>
          <p className="mt-2 text-xs text-slate-500">Optional. Leave all three blank to add later (Admin only).</p>
        </Card>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? 'Saving…' : id ? 'Save changes' : 'Add freelancer'}
          </Button>
          <Button onClick={() => history.back()}>Cancel</Button>
        </div>
      </form>
    </>
  );
}
