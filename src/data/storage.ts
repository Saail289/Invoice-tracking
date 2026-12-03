// Storage adapters. The service only talks to this interface, so swapping
// localStorage for a real backend means replacing the adapter + service transport,
// not touching any component.

import type { Database } from '../domain/types';

export interface StorageAdapter {
  load(): Database | null;
  save(db: Database): void;
  clear(): void;
}

export interface SessionStore {
  get(): string | null;
  set(userId: string | null): void;
}

export class StorageFullError extends Error {}

export class MemoryAdapter implements StorageAdapter {
  private db: Database | null = null;
  load() {
    return this.db ? structuredClone(this.db) : null;
  }
  save(db: Database) {
    this.db = structuredClone(db);
  }
  clear() {
    this.db = null;
  }
}

/** localStorage-backed adapter with an in-memory fallback when storage is unavailable. */
export class LocalStorageAdapter implements StorageAdapter {
  private fallback = new MemoryAdapter();
  private available: boolean;
  constructor(private key = 'freelancer-invoice-tracker.db.v1') {
    this.available = probe();
  }
  load(): Database | null {
    if (!this.available) return this.fallback.load();
    try {
      const raw = window.localStorage.getItem(this.key);
      return raw ? (JSON.parse(raw) as Database) : null;
    } catch {
      return null;
    }
  }
  save(db: Database) {
    if (!this.available) return this.fallback.save(db);
    try {
      window.localStorage.setItem(this.key, JSON.stringify(db));
    } catch (e) {
      if (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22)) {
        throw new StorageFullError('Browser storage is full. Remove large attachments or reset demo data.');
      }
      throw e;
    }
  }
  clear() {
    if (!this.available) return this.fallback.clear();
    try {
      window.localStorage.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }
}

export class MemorySession implements SessionStore {
  private id: string | null = null;
  get() {
    return this.id;
  }
  set(id: string | null) {
    this.id = id;
  }
}

export class LocalSession implements SessionStore {
  private mem = new MemorySession();
  private available = probe();
  constructor(private key = 'freelancer-invoice-tracker.session') {}
  get() {
    if (!this.available) return this.mem.get();
    try {
      return window.localStorage.getItem(this.key);
    } catch {
      return this.mem.get();
    }
  }
  set(id: string | null) {
    this.mem.set(id);
    if (!this.available) return;
    try {
      if (id) window.localStorage.setItem(this.key, id);
      else window.localStorage.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }
}

function probe(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const k = '__fit_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}
