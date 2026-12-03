import { SessionProvider, useQuery } from './api';
import { useRoute } from './router';
import { can, canSeeFreelancer, type Permission } from '../data/permissions';
import { Layout } from './components/Layout';
import { ErrorState, Loading, NotPermitted } from './components/common';
import { LoginScreen } from './screens/Login';
import { DashboardScreen } from './screens/Dashboard';
import { FreelancersScreen } from './screens/Freelancers';
import { FreelancerProfileScreen } from './screens/FreelancerProfile';
import { FreelancerFormScreen } from './screens/FreelancerForm';
import { InvoicesScreen } from './screens/Invoices';
import { InvoiceFormScreen } from './screens/InvoiceForm';
import { InvoiceDetailScreen } from './screens/InvoiceDetail';
import { ApprovalsScreen } from './screens/Approvals';
import { ReportsScreen } from './screens/Reports';
import { AuditScreen } from './screens/Audit';
import { SettingsScreen } from './screens/Settings';
import type { User } from '../domain/types';

export function App() {
  const me = useQuery((s) => s.me(), []);
  if (me.loading && !me.data) return <Loading />;
  if (!me.data) return <LoginScreen />;
  return <AuthedApp user={me.data} />;
}

function AuthedApp({ user }: { user: User }) {
  const config = useQuery((s) => s.publicConfig(), [user.id]);
  const directory = useQuery((s) => s.userDirectory(), [user.id]);
  const route = useRoute();
  const [section] = route.parts;
  if (config.error) return <ErrorState error={config.error} />;
  if (!config.data || !directory.data) return <Loading />;
  const dir = directory.data;
  const userName = (id: string | null | undefined) => (id ? dir.find((u) => u.id === id)?.name ?? 'Unknown' : '—');

  return (
    <SessionProvider value={{ user, config: config.data, directory: dir, userName }}>
      <Layout section={section ?? 'dashboard'}>
        <Routes user={user} parts={route.parts} query={route.query} />
      </Layout>
    </SessionProvider>
  );
}

/** Route table. `perm` hides nothing by itself — it shows "Not permitted" when reached directly by URL. */
function Routes({ user, parts, query }: { user: User; parts: string[]; query: URLSearchParams }) {
  const [a, b, c] = parts;
  const guard = (perm: Permission, el: React.ReactNode) => (can(user, perm) ? el : <NotPermitted />);
  switch (a ?? 'dashboard') {
    case 'dashboard':
      return <DashboardScreen />;
    case 'freelancers':
      if (b === 'new') return guard('freelancer.create', <FreelancerFormScreen />);
      if (b && c === 'edit') return guard('freelancer.update', <FreelancerFormScreen id={b} />);
      if (b) return canSeeFreelancer(user, b) ? <FreelancerProfileScreen id={b} /> : <NotPermitted />;
      return guard('freelancer.view', <FreelancersScreen />);
    case 'invoices':
      if (b === 'new') return guard('invoice.create', <InvoiceFormScreen presetFreelancerId={query.get('freelancer') ?? undefined} />);
      if (b && c === 'edit') return <InvoiceFormScreen id={b} />; // resource-level check inside
      if (b) return guard('invoice.view', <InvoiceDetailScreen id={b} />);
      return guard('invoice.view', <InvoicesScreen query={query} />);
    case 'profile':
      return user.freelancerId ? <FreelancerProfileScreen id={user.freelancerId} /> : <NotPermitted />;
    case 'approvals':
      return guard('invoice.approve', <ApprovalsScreen />);
    case 'reports':
      return guard('reports.view', <ReportsScreen />);
    case 'audit':
      return guard('audit.view', <AuditScreen />);
    case 'settings':
      return guard('settings.view', <SettingsScreen />);
    default:
      return (
        <div className="py-16 text-center">
          <h1 className="text-lg font-semibold">Page not found</h1>
          <a href="#/dashboard" className="mt-3 inline-block text-sm text-indigo-600 hover:underline">
            Back to dashboard
          </a>
        </div>
      );
  }
}
