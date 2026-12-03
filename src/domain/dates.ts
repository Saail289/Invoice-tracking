// Date helpers. Calendar dates are stored as ISO 'YYYY-MM-DD' and displayed as DD-MM-YYYY.

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DISPLAY_RE = /^(\d{2})-(\d{2})-(\d{4})$/;

export function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

/** '2026-04-01' → '01-04-2026'. Also accepts full ISO timestamps (uses the local date). */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = ISO_RE.exec(iso);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** Timestamp → 'DD-MM-YYYY HH:MM' in local time. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${formatDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 'DD-MM-YYYY' → 'YYYY-MM-DD', or null if invalid. */
export function parseDisplayDate(text: string): string | null {
  const m = DISPLAY_RE.exec(text.trim());
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  if (!isValidCalendarDate(y, mo, d)) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function isIsoDate(s: string): boolean {
  const m = ISO_RE.exec(s);
  return !!m && isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** '2026-04' → 'Apr 2026' */
export function formatMonth(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

// ---------- Financial year ----------

export interface FyConfig {
  fyStartMonth: number; // 1-12
  fyStartDay: number;
}

export interface FinancialYear {
  label: string; // '2026-27' (or '2026' when the FY is the calendar year)
  start: string; // ISO date, inclusive
  end: string; // ISO date, inclusive
  startYear: number;
}

/** Financial year that contains the given ISO date. Default config: 1 April → 31 March. */
export function financialYearOf(isoDate: string, cfg: FyConfig): FinancialYear {
  const [y, m, d] = isoDate.split('-').map(Number);
  const beforeStart = m < cfg.fyStartMonth || (m === cfg.fyStartMonth && d < cfg.fyStartDay);
  return financialYearStarting(beforeStart ? y - 1 : y, cfg);
}

export function financialYearStarting(startYear: number, cfg: FyConfig): FinancialYear {
  const startDay = Math.min(cfg.fyStartDay, daysInMonth(startYear, cfg.fyStartMonth));
  const start = `${startYear}-${pad(cfg.fyStartMonth)}-${pad(startDay)}`;
  // End = the day before the next FY start.
  const nextStartDay = Math.min(cfg.fyStartDay, daysInMonth(startYear + 1, cfg.fyStartMonth));
  const next = new Date(Date.UTC(startYear + 1, cfg.fyStartMonth - 1, nextStartDay));
  next.setUTCDate(next.getUTCDate() - 1);
  const end = `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
  const calendarYear = cfg.fyStartMonth === 1 && cfg.fyStartDay === 1;
  const label = calendarYear ? String(startYear) : `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  return { label, start, end, startYear };
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Months ('YYYY-MM') covered by a financial year, in order. */
export function monthsOfFy(fy: FinancialYear): string[] {
  const out: string[] = [];
  let [y, m] = fy.start.split('-').map(Number);
  const [ey, em] = fy.end.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${pad(m)}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/**
 * TDS deposit due date for deductions made in a month (Rule 30, non-government deductor):
 * 7th of the following month, except deductions in March which are due 30 April.
 */
export function tdsDueDate(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (m === 3) return `${y}-04-30`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${pad(nm)}-07`;
}
