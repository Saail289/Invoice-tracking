import { useMemo, useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can } from '../../data/permissions';
import { stateName } from '../../domain/validation';
import { Badge, Button, Card, ErrorState, LinkButton, Loading, Money, PageHeader, ProgressBar, Select, Table, TextInput, cx, td, th, useToast } from '../components/common';
import { Icon } from '../components/icons';
import { FySelect } from './Dashboard';
import { downloadTable } from '../../lib/export';

export function FreelancersScreen() {
  const { user, config } = useSession();
  const svc = useService();
  const toast = useToast();
  const [fy, setFy] = useState(config.currentFy);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('active');
  const list = useQuery((s) => s.listFreelancers(), []);
  const progress = useQuery((s) => s.freelancerProgress(fy), [fy]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list.data ?? []).filter((f) => (status === 'all' || f.status === status) && (!q || f.name.toLowerCase().includes(q) || f.email.toLowerCase().includes(q)));
  }, [list.data, search, status]);

  if (list.error) return <ErrorState error={list.error} />;

  return (
    <>
      <PageHeader
        title="Freelancers"
        subtitle={can(user, 'freelancer.viewSensitive') ? 'Full details including PAN, GSTIN and bank accounts' : 'PAN, GSTIN and bank account numbers are masked for your role'}
        actions={
          <>
            {can(user, 'freelancer.exportBank') && (
              <Button
                onClick={async () => {
                  try {
                    await downloadTable(await svc.exportTable('freelancers'), 'xlsx');
                  } catch (e) {
                    toast((e as Error).message, 'error');
                  }
                }}
              >
                <Icon name="download" className="h-4 w-4" /> Export (with bank details)
              </Button>
            )}
            {can(user, 'freelancer.create') && (
              <LinkButton href="#/freelancers/new" variant="primary">
                <Icon name="plus" className="h-4 w-4" /> Add freelancer
              </LinkButton>
            )}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-3">
          <TextInput placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} className="w-72" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-36" aria-label="Status">
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="all">All</option>
          </Select>
          <div className="ml-auto flex items-center gap-2 whitespace-nowrap text-sm text-slate-500">
            TDS progress for <FySelect value={fy} onChange={setFy} />
          </div>
        </div>
        {!list.data ? (
          <Loading />
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <th className={th}>Name</th>
                <th className={th}>Service</th>
                <th className={th}>PAN</th>
                <th className={th}>GST</th>
                <th className={th}>Bank a/c</th>
                <th className={cx(th, 'min-w-56')}>FY {fy} vs TDS threshold</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((f) => {
                const p = progress.data?.[f.id];
                return (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className={td}>
                      <a href={`#/freelancers/${f.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                        {f.name}
                      </a>
                      <div className="text-xs text-slate-500">{f.email}</div>
                    </td>
                    <td className={td}>{f.serviceType}</td>
                    <td className={cx(td, 'font-mono text-xs')}>{f.pan ?? <Badge tone="rose">PAN not provided</Badge>}</td>
                    <td className={td}>
                      {f.gstRegistered ? (
                        <>
                          <span className="font-mono text-xs">{f.gstin}</span>
                          <div className="text-xs text-slate-500">{stateName(f.gstStateCode)}</div>
                        </>
                      ) : (
                        <Badge>Unregistered</Badge>
                      )}
                    </td>
                    <td className={cx(td, 'font-mono text-xs')}>{f.bank?.accountNumber ?? <span className="text-slate-400">—</span>}</td>
                    <td className={td}>
                      {p ? (
                        <ProgressBar percent={p.percent} label={<><Money paise={p.cumulative} /> · {Math.round(p.percent)}%</>} />
                      ) : (
                        '…'
                      )}
                    </td>
                    <td className={td}>{f.status === 'active' ? <Badge tone="emerald">Active</Badge> : <Badge>Inactive</Badge>}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-sm text-slate-500">
                    No freelancers match.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
