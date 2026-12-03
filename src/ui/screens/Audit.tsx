import { useState } from 'react';
import { useQuery, useSession } from '../api';
import { formatDateTime } from '../../domain/dates';
import { Badge, Card, ErrorState, Field, Loading, PageHeader, Select, TextInput } from '../components/common';

const ACTIONS = ['created', 'edited', 'approved', 'rejected', 'paid', 'reopened', 'tax-recalculated', 'commented', 'activated', 'deactivated', 'settings-changed', 'tds-deposited', 'exported'];
const TONE: Record<string, 'slate' | 'indigo' | 'amber' | 'rose' | 'emerald' | 'sky'> = {
  created: 'sky',
  edited: 'indigo',
  approved: 'amber',
  paid: 'emerald',
  rejected: 'rose',
  reopened: 'rose',
  'tax-recalculated': 'amber',
  'settings-changed': 'indigo',
};

export function AuditScreen() {
  const { directory } = useSession();
  const [filter, setFilter] = useState<{ action?: string; userId?: string; entityType?: string; search?: string }>({});
  const [limit, setLimit] = useState(100);
  const q = useQuery((s) => s.auditLog(filter), [JSON.stringify(filter)]);
  if (q.error) return <ErrorState error={q.error} />;

  const link = (type: string, id: string) => (type === 'invoice' ? `#/invoices/${id}` : type === 'freelancer' ? `#/freelancers/${id}` : null);

  return (
    <>
      <PageHeader title="Audit log" subtitle="Who created, edited, approved, rejected, paid or reopened what, and when. Newest first." />
      <Card padded={false}>
        <div className="grid grid-cols-2 gap-3 border-b border-slate-100 p-3 md:grid-cols-4">
          <Field label={<span className="text-xs">Search</span>}>
            <TextInput value={filter.search ?? ''} onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value || undefined }))} placeholder="Invoice no., name…" />
          </Field>
          <Field label={<span className="text-xs">Action</span>}>
            <Select value={filter.action ?? ''} onChange={(e) => setFilter((f) => ({ ...f, action: e.target.value || undefined }))}>
              <option value="">All</option>
              {ACTIONS.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </Select>
          </Field>
          <Field label={<span className="text-xs">User</span>}>
            <Select value={filter.userId ?? ''} onChange={(e) => setFilter((f) => ({ ...f, userId: e.target.value || undefined }))}>
              <option value="">Anyone</option>
              {directory.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={<span className="text-xs">Record type</span>}>
            <Select value={filter.entityType ?? ''} onChange={(e) => setFilter((f) => ({ ...f, entityType: e.target.value || undefined }))}>
              <option value="">All</option>
              {['invoice', 'freelancer', 'settings', 'user', 'tds-deposit', 'report'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
        </div>
        {!q.data ? (
          <Loading />
        ) : (
          <ul className="divide-y divide-slate-100">
            {q.data.slice(0, limit).map((a) => {
              const href = link(a.entityType, a.entityId);
              return (
                <li key={a.id} className="flex gap-4 px-4 py-3 text-sm">
                  <div className="w-36 shrink-0 text-xs tabular-nums text-slate-500">{formatDateTime(a.at)}</div>
                  <div className="w-28 shrink-0">
                    <Badge tone={TONE[a.action] ?? 'slate'}>{a.action}</Badge>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-slate-800">{href ? <a href={href} className="hover:text-indigo-700 hover:underline">{a.summary}</a> : a.summary}</div>
                    <div className="text-xs text-slate-500">by {a.userName}</div>
                    {a.changes && a.changes.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                        {a.changes.map((c, i) => (
                          <li key={i}>
                            <span className="font-medium">{c.field}</span>: <span className="text-slate-400 line-through">{c.from}</span> → {c.to}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              );
            })}
            {q.data.length === 0 && <li className="px-4 py-10 text-center text-sm text-slate-500">No entries match.</li>}
          </ul>
        )}
        {q.data && q.data.length > limit && (
          <div className="border-t border-slate-100 p-3 text-center">
            <button type="button" className="text-sm font-medium text-indigo-600 hover:underline" onClick={() => setLimit((l) => l + 200)}>
              Show more ({q.data.length - limit} older)
            </button>
          </div>
        )}
      </Card>
    </>
  );
}
