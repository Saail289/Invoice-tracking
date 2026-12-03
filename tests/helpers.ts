import { InvoiceTrackerService } from '../src/data/service';
import { MemoryAdapter, MemorySession } from '../src/data/storage';
import { buildSeedDatabase } from '../src/data/seed';
import type { Database } from '../src/domain/types';

export const NOW = new Date(2026, 10, 24, 12, 0); // 24-11-2026, FY 2026-27

let cached: Database | null = null;

/** A fresh service over a copy of the seeded demo database. */
export async function openSeeded(now: Date = NOW) {
  if (!cached || now !== NOW) cached = await buildSeedDatabase(now);
  const db = structuredClone(cached);
  const adapter = new MemoryAdapter();
  adapter.save(db);
  const session = new MemorySession();
  let clockNow = now;
  const svc = await InvoiceTrackerService.open(adapter, session, { clock: () => clockNow, seed: buildSeedDatabase });

  /** Log in as the Admin, or as a freelancer by name (e.g. 'Ananya Iyer'). Returns the user's id. */
  const loginAs = async (who: 'admin' | string): Promise<{ userId: string; freelancerId: string | null }> => {
    const current = adapter.load()!;
    const u = who === 'admin' ? current.users.find((x) => x.role === 'Admin') : current.users.find((x) => x.name === who);
    if (!u) throw new Error(`no user ${who}`);
    session.set(u.id);
    return { userId: u.id, freelancerId: u.freelancerId };
  };
  return { svc, adapter, session, loginAs, setNow: (d: Date) => (clockNow = d) };
}
