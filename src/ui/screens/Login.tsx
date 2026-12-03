import { useState } from 'react';
import { useQuery, useService } from '../api';
import { Alert, Button, Field, TextInput, cx } from '../components/common';
import { isValidationError } from '../../data/errors';
import { navigate } from '../router';

export function LoginScreen() {
  const svc = useService();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const opts = useQuery(() => svc.loginOptions(), []);

  const login = async (e: string) => {
    setError(null);
    try {
      await svc.login(e);
      navigate('/dashboard');
    } catch (err) {
      setError(isValidationError(err) ? err.message : 'Login failed.');
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center justify-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-lg font-bold text-white">₹</div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Freelancer Invoice Tracker</h1>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Sign in</h2>
            <p className="mt-1 text-sm text-slate-500">Prototype login — no password. Sign in as the Admin, or as one of the freelancers who raise invoices to her.</p>

            <div className="mt-5 space-y-2">
              {(opts.data ?? []).map((u) => (
                <button
                  key={u.email}
                  type="button"
                  onClick={() => login(u.email)}
                  className="flex w-full items-center justify-between rounded-md border border-slate-200 px-3 py-2.5 text-left hover:border-indigo-300 hover:bg-indigo-50/40"
                >
                  <span>
                    <span className="block text-sm font-medium text-slate-900">{u.name}</span>
                    <span className="block text-xs text-slate-500">{u.email}</span>
                  </span>
                  <span className={cx('rounded px-2 py-0.5 text-xs font-medium', u.role === 'Admin' ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-700')}>{u.role}</span>
                </button>
              ))}
            </div>

            <form
              className="mt-5 border-t border-slate-100 pt-5"
              onSubmit={(e) => {
                e.preventDefault();
                void login(email);
              }}
            >
              <Field label="Email">
                <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
              </Field>
              {error && (
                <div className="mt-3">
                  <Alert tone="error">{error}</Alert>
                </div>
              )}
              <Button type="submit" variant="primary" className="mt-4 w-full">
                Sign in
              </Button>
            </form>
          </div>
          <p className="mt-4 text-center text-xs text-slate-500">Data is stored in this browser only. The Admin can reset the demo data from Settings.</p>
        </div>
      </div>
      <footer className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-medium text-amber-900">Tax calculations are indicative — verify with your CA.</footer>
    </div>
  );
}
