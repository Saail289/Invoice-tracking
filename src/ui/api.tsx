// React bindings for the data-access layer. Components never touch storage —
// they call service methods through these hooks.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { InvoiceTrackerService, PublicConfig, UserDirectoryEntry } from '../data/service';
import type { User } from '../domain/types';

const ServiceContext = createContext<InvoiceTrackerService | null>(null);

export function ServiceProvider({ service, children }: { service: InvoiceTrackerService; children: ReactNode }) {
  return <ServiceContext.Provider value={service}>{children}</ServiceContext.Provider>;
}

export function useService(): InvoiceTrackerService {
  const s = useContext(ServiceContext);
  if (!s) throw new Error('ServiceProvider missing');
  return s;
}

export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/** Runs an async service call; re-runs when deps change or when any data changes. */
export function useQuery<T>(fn: (svc: InvoiceTrackerService) => Promise<T>, deps: unknown[]): QueryState<T> {
  const svc = useService();
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => svc.subscribe(() => setTick((t) => t + 1)), [svc]);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    fnRef.current(svc).then(
      (data) => !cancelled && setState({ data, error: null, loading: false }),
      (error) => !cancelled && setState({ data: undefined, error, loading: false }),
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svc, tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

// ---------- session context (current user + small shared lookups) ----------

interface SessionValue {
  user: User;
  config: PublicConfig;
  directory: UserDirectoryEntry[];
  userName: (id: string | null | undefined) => string;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ value, children }: { value: SessionValue; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const s = useContext(SessionContext);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}
