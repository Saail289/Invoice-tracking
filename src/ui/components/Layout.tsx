import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can, type Permission } from '../../data/permissions';
import { formatDateTime } from '../../domain/dates';
import { navigate } from '../router';
import { cx } from './common';
import { Icon } from './icons';

interface NavItem {
  href: string;
  label: string;
  icon: string;
  perm?: Permission;
  match: string;
  freelancerOnly?: boolean;
}

export const NAV: NavItem[] = [
  { href: '#/dashboard', label: 'Dashboard', icon: 'dashboard', match: 'dashboard' },
  { href: '#/freelancers', label: 'Freelancers', icon: 'users', perm: 'freelancer.view', match: 'freelancers' },
  { href: '#/invoices', label: 'Invoices', icon: 'file', perm: 'invoice.view', match: 'invoices' },
  { href: '#/profile', label: 'My profile', icon: 'users', match: 'profile', freelancerOnly: true },
  { href: '#/approvals', label: 'Approvals & Payments', icon: 'check', perm: 'invoice.approve', match: 'approvals' },
  { href: '#/reports', label: 'Reports', icon: 'chart', perm: 'reports.view', match: 'reports' },
  { href: '#/audit', label: 'Audit log', icon: 'history', perm: 'audit.view', match: 'audit' },
  { href: '#/settings', label: 'Settings & Logins', icon: 'settings', perm: 'settings.view', match: 'settings' },
];

export function Layout({ section, children }: { section: string; children: ReactNode }) {
  const { user, config } = useSession();
  const svc = useService();
  const items = NAV.filter((n) => (n.freelancerOnly ? !!user.freelancerId : !n.perm || can(user, n.perm)));
  const queue = useQuery((s) => (can(user, 'invoice.approve') ? s.listInvoices() : Promise.resolve([])), [user.id]);
  const pending = (queue.data ?? []).filter((i) => i.status === 'Received' || i.status === 'Approved').length;

  return (
    <div className="flex h-screen flex-col bg-slate-50">
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
          <div className="border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-sm font-bold text-white">₹</div>
              <div className="text-sm font-semibold leading-tight text-slate-900">Freelancer Invoice Tracker</div>
            </div>
            <div className="mt-2 truncate text-xs text-slate-500" title={config.companyName}>
              {config.companyName}
            </div>
          </div>
          <nav className="flex-1 space-y-0.5 p-3" aria-label="Main">
            {items.map((n) => (
              <a
                key={n.href}
                href={n.href}
                className={cx(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium',
                  section === n.match ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                )}
              >
                <Icon name={n.icon} className="h-4.5 w-4.5" />
                <span className="flex-1">{n.match === 'invoices' && !can(user, 'invoice.viewAll') ? 'My invoices' : n.label}</span>
                {n.match === 'approvals' && pending > 0 && <span className="rounded-full bg-indigo-600 px-1.5 text-xs text-white">{pending}</span>}
              </a>
            ))}
          </nav>
          <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">FY {config.currentFy}</div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 md:px-6">
            <nav className="flex gap-1 overflow-x-auto md:hidden" aria-label="Main (mobile)">
              {items.map((n) => (
                <a key={n.href} href={n.href} className={cx('rounded px-2 py-1 text-xs font-medium whitespace-nowrap', section === n.match ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600')}>
                  {n.label.split(' ')[0]}
                </a>
              ))}
            </nav>
            <div className="hidden md:block" />
            <div className="flex items-center gap-3">
              <NotificationBell />
              <div className="text-right leading-tight">
                <div className="text-sm font-medium text-slate-900">{user.name}</div>
                <div className="text-xs">
                  <span className={cx('rounded px-1.5 py-0.5 font-medium', user.role === 'Admin' ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-700')}>{user.role}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await svc.logout();
                  navigate('/dashboard');
                }}
                className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                title="Log out"
                aria-label="Log out"
              >
                <Icon name="logout" />
              </button>
            </div>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
            <div className="mx-auto max-w-7xl">{children}</div>
          </main>
        </div>
      </div>
      <footer className="shrink-0 border-t border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900">
        Tax calculations are indicative — verify with your CA.
      </footer>
    </div>
  );
}

function NotificationBell() {
  const svc = useService();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data } = useQuery((s) => s.notifications(), []);
  const unread = (data ?? []).filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        aria-label={`Notifications (${unread} unread)`}
      >
        <Icon name="bell" />
        {unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-4 text-white">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <span className="text-sm font-semibold text-slate-800">Notifications</span>
            {unread > 0 && (
              <button type="button" className="text-xs font-medium text-indigo-600 hover:underline" onClick={() => svc.markNotificationsRead()}>
                Mark all read
              </button>
            )}
          </div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {(data ?? []).length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">No notifications yet.</li>}
            {(data ?? []).slice(0, 40).map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={async () => {
                    setOpen(false);
                    if (!n.read) await svc.markNotificationsRead([n.id]);
                    navigate(n.link);
                  }}
                  className={cx('block w-full px-4 py-2.5 text-left hover:bg-slate-50', !n.read && 'bg-indigo-50/50')}
                >
                  <div className="flex gap-2">
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-600" />}
                    <div className="min-w-0">
                      <div className="text-sm text-slate-800">{n.text}</div>
                      <div className="mt-0.5 text-xs text-slate-500">{formatDateTime(n.at)}</div>
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
