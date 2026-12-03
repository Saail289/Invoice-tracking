import { useEffect, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { isValidationError } from '../../data/errors';
import type { Role, Settings, User } from '../../domain/types';
import { GST_STATES } from '../../domain/validation';
import { MONTH_NAMES } from '../../domain/dates';
import { parseRupeesInput } from '../../domain/money';
import { Alert, Badge, Button, Card, ErrorState, Field, Loading, Modal, PageHeader, Select, Table, TextInput, td, th, useToast } from '../components/common';

export function SettingsScreen() {
  return (
    <>
      <PageHeader title="Settings & Logins" subtitle="Admin only. All changes are recorded in the audit log." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <SettingsForm />
        <div className="space-y-6">
          <UsersCard />
          <DemoDataCard />
        </div>
      </div>
    </>
  );
}

function SettingsForm() {
  const svc = useService();
  const toast = useToast();
  const q = useQuery((s) => s.getSettings(), []);
  const [form, setForm] = useState<(Omit<Settings, 'tdsThreshold'> & { thresholdText: string }) | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (q.data) {
      const { tdsThreshold, ...rest } = q.data;
      setForm({ ...rest, thresholdText: (tdsThreshold / 100).toFixed(2) });
    }
  }, [q.data]);

  if (q.error) return <ErrorState error={q.error} />;
  if (!form) return <Loading />;

  const save = async () => {
    setErrors({});
    setMsg(null);
    const threshold = parseRupeesInput(form.thresholdText);
    const { thresholdText: _t, ...rest } = form;
    try {
      await svc.updateSettings({ ...rest, tdsThreshold: threshold ?? -1 });
      toast('Settings saved — new rates apply to new invoices only');
    } catch (e) {
      if (isValidationError(e)) {
        setErrors({ ...e.fieldErrors, ...(threshold == null ? { tdsThreshold: 'Enter a valid amount.' } : {}) });
        setMsg(e.message);
      } else setMsg((e as Error).message);
    }
  };

  const num = (v: string) => (v === '' ? NaN : Number(v));

  return (
    <Card title="Company & tax settings">
      <form
        className="space-y-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {msg && <Alert tone="error">{msg}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Company name" required error={errors.companyName} className="sm:col-span-2">
            <TextInput value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} invalid={!!errors.companyName} />
          </Field>
          <Field label="Company GSTIN" required error={errors.companyGstin}>
            <TextInput value={form.companyGstin} onChange={(e) => setForm({ ...form, companyGstin: e.target.value.toUpperCase() })} maxLength={15} className="font-mono" invalid={!!errors.companyGstin} />
          </Field>
          <Field label="Company state" required error={errors.companyStateCode} hint="Decides CGST+SGST vs IGST">
            <Select value={form.companyStateCode} onChange={(e) => setForm({ ...form, companyStateCode: e.target.value })}>
              {Object.entries(GST_STATES).map(([code, name]) => (
                <option key={code} value={code}>
                  {code} – {name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="border-t border-slate-100 pt-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-800">Tax rates (%)</h3>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 [&_span]:whitespace-nowrap">
            <Field label="GST" error={errors.gstRate}>
              <TextInput type="number" step="0.01" value={Number.isNaN(form.gstRate) ? '' : form.gstRate} onChange={(e) => setForm({ ...form, gstRate: num(e.target.value) })} invalid={!!errors.gstRate} />
            </Field>
            <Field label="TDS Professional" error={errors['tdsRates.professional']}>
              <TextInput type="number" step="0.01" value={Number.isNaN(form.tdsRates.professional) ? '' : form.tdsRates.professional} onChange={(e) => setForm({ ...form, tdsRates: { ...form.tdsRates, professional: num(e.target.value) } })} invalid={!!errors['tdsRates.professional']} />
            </Field>
            <Field label="TDS Technical" error={errors['tdsRates.technical']}>
              <TextInput type="number" step="0.01" value={Number.isNaN(form.tdsRates.technical) ? '' : form.tdsRates.technical} onChange={(e) => setForm({ ...form, tdsRates: { ...form.tdsRates, technical: num(e.target.value) } })} invalid={!!errors['tdsRates.technical']} />
            </Field>
            <Field label="TDS No-PAN" error={errors['tdsRates.noPan']}>
              <TextInput type="number" step="0.01" value={Number.isNaN(form.tdsRates.noPan) ? '' : form.tdsRates.noPan} onChange={(e) => setForm({ ...form, tdsRates: { ...form.tdsRates, noPan: num(e.target.value) } })} invalid={!!errors['tdsRates.noPan']} />
            </Field>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
          <Field label="TDS threshold (₹)" error={errors.tdsThreshold} hint="Per freelancer, per FY">
            <TextInput value={form.thresholdText} onChange={(e) => setForm({ ...form, thresholdText: e.target.value })} inputMode="decimal" invalid={!!errors.tdsThreshold} />
          </Field>
          <Field label="FY starts – day" error={errors.fyStartDay}>
            <TextInput type="number" min={1} max={31} value={form.fyStartDay} onChange={(e) => setForm({ ...form, fyStartDay: num(e.target.value) })} invalid={!!errors.fyStartDay} />
          </Field>
          <Field label="FY starts – month">
            <Select value={form.fyStartMonth} onChange={(e) => setForm({ ...form, fyStartMonth: Number(e.target.value) })}>
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Alert tone="info">Rate and threshold changes apply to new invoices only. Saved invoices keep the rates they were calculated with. Changing the FY start affects new invoices and how reports group months.</Alert>
        <Button type="submit" variant="primary">
          Save settings
        </Button>
      </form>
    </Card>
  );
}

function UsersCard() {
  const { user: me } = useSession();
  const svc = useService();
  const toast = useToast();
  const q = useQuery((s) => s.listUsers(), []);
  const [editing, setEditing] = useState<Partial<User> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (q.error) return <ErrorState error={q.error} />;

  const save = async () => {
    if (!editing) return;
    setErrors({});
    setFormError(null);
    try {
      const input = { name: editing.name ?? '', email: editing.email ?? '', role: 'Admin' as Role };
      if (editing.id) await svc.updateUser(editing.id, input);
      else await svc.addUser(input);
      toast(editing.id ? 'User updated' : 'User added');
      setEditing(null);
    } catch (e) {
      if (isValidationError(e)) {
        setErrors(e.fieldErrors);
        setFormError(Object.keys(e.fieldErrors).length ? null : e.message);
      } else setFormError((e as Error).message);
    }
  };

  const toggle = async (u: User) => {
    try {
      await svc.setUserActive(u.id, !u.active);
      toast(u.active ? `${u.name} removed` : `${u.name} restored`);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <Card
      title="Logins"
      padded={false}
      actions={
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            setErrors({});
            setFormError(null);
            setEditing({ role: 'Admin' });
          }}
        >
          Add admin
        </Button>
      }
    >
      {!q.data ? (
        <Loading />
      ) : (
        <Table>
          <thead className="bg-slate-50">
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Role</th>
              <th className={th}>Status</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {q.data.map((u) => (
              <tr key={u.id}>
                <td className={td}>
                  <div className="font-medium text-slate-900">
                    {u.name}
                    {u.id === me.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}
                  </div>
                  <div className="text-xs text-slate-500">{u.email}</div>
                </td>
                <td className={td}>
                  <Badge tone={u.role === 'Admin' ? 'indigo' : 'slate'}>{u.role}</Badge>
                </td>
                <td className={td}>{u.active ? <Badge tone="emerald">Active</Badge> : <Badge>{u.role === 'Freelancer' ? 'Inactive' : 'Removed'}</Badge>}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {u.role === 'Freelancer' ? (
                    <a href={`#/freelancers/${u.freelancerId}`} className="text-xs font-medium text-indigo-600 hover:underline">
                      Manage via freelancer
                    </a>
                  ) : (
                  <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setErrors({});
                      setFormError(null);
                      setEditing(u);
                    }}
                  >
                    Edit
                  </Button>
                  {u.id !== me.id && (
                    <Button size="sm" variant={u.active ? 'danger' : 'secondary'} onClick={() => toggle(u)}>
                      {u.active ? 'Remove' : 'Restore'}
                    </Button>
                  )}
                  </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Each freelancer gets a login when you add them; deactivating the freelancer blocks it. Removing an admin blocks their login immediately but keeps their history in invoices and the audit log.</p>
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? 'Edit admin' : 'Add admin'}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="primary" onClick={save}>
              Save
            </Button>
          </>
        }
      >
        {editing && (
          <div className="space-y-4">
            {formError && <Alert tone="error">{formError}</Alert>}
            <Field label="Name" required error={errors.name}>
              <TextInput value={editing.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} invalid={!!errors.name} autoFocus />
            </Field>
            <Field label="Email" required error={errors.email} hint="Used to sign in">
              <TextInput type="email" value={editing.email ?? ''} onChange={(e) => setEditing({ ...editing, email: e.target.value })} invalid={!!errors.email} />
            </Field>
            <p className="text-xs text-slate-500">Admins approve and pay invoices and have full access. Freelancer logins are created automatically when you add a freelancer.</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function DemoDataCard() {
  const svc = useService();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  return (
    <Card title="Demo data">
      <p className="text-sm text-slate-600">This prototype stores everything in your browser. Resetting restores the 8 sample freelancers, 40 invoices and 3 users, and discards all changes.</p>
      <Button variant="danger" className="mt-3" onClick={() => setConfirm(true)}>
        Reset demo data
      </Button>
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Reset all demo data?"
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await svc.resetDemoData();
                  toast('Demo data reset');
                } catch (e) {
                  toast((e as Error).message, 'error');
                }
                setConfirm(false);
              }}
            >
              Reset
            </Button>
          </>
        }
      >
        <Alert tone="warn">All invoices, freelancers, users, comments and audit entries you created will be lost.</Alert>
      </Modal>
    </Card>
  );
}
