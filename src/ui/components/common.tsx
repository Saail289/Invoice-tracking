import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import type { InvoiceStatus } from '../../domain/types';
import { formatINR } from '../../domain/money';
import { formatDate, parseDisplayDate } from '../../domain/dates';
import { isPermissionError } from '../../data/errors';
import { Icon } from './icons';

export const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

// ---------- Buttons ----------

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-indigo-600 disabled:bg-indigo-300',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:outline-emerald-600 disabled:bg-emerald-300',
  danger: 'bg-white text-rose-700 ring-1 ring-inset ring-rose-300 hover:bg-rose-50 disabled:opacity-50',
  secondary: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:opacity-50',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50',
};

export function Button({ variant = 'secondary', size = 'md', className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed',
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm',
        VARIANTS[variant],
        className,
      )}
    />
  );
}

export function LinkButton({ href, children, variant = 'secondary', size = 'md', className }: { href: string; children: ReactNode; variant?: Variant; size?: 'sm' | 'md'; className?: string }) {
  return (
    <a
      href={href}
      className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors', size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm', VARIANTS[variant], className)}
    >
      {children}
    </a>
  );
}

// ---------- Layout bits ----------

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ children, className, title, actions, padded = true }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode; padded?: boolean }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white shadow-xs', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions}
        </header>
      )}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone = 'default' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'warn' | 'good' }) {
  return (
    <div className={cx('rounded-lg border bg-white p-4 shadow-xs', tone === 'warn' ? 'border-amber-200' : tone === 'good' ? 'border-emerald-200' : 'border-slate-200')}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1.5 text-lg font-semibold tabular-nums text-slate-900">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Money({ paise, className, strong }: { paise: number | null | undefined; className?: string; strong?: boolean }) {
  if (paise == null) return <span className="text-slate-400">—</span>;
  return <span className={cx('tabular-nums whitespace-nowrap', paise < 0 && 'text-rose-700', strong && 'font-semibold', className)}>{formatINR(paise)}</span>;
}

export function DateText({ iso }: { iso: string | null | undefined }) {
  return <span className="tabular-nums whitespace-nowrap">{formatDate(iso)}</span>;
}

const STATUS_STYLE: Record<InvoiceStatus, string> = {
  Received: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  Approved: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  Paid: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  Rejected: 'bg-rose-50 text-rose-700 ring-rose-600/20',
};

export function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', STATUS_STYLE[status])}>{status}</span>;
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'indigo' | 'amber' | 'rose' | 'emerald' | 'sky' }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700',
    indigo: 'bg-indigo-50 text-indigo-700',
    amber: 'bg-amber-50 text-amber-800',
    rose: 'bg-rose-50 text-rose-700',
    emerald: 'bg-emerald-50 text-emerald-700',
    sky: 'bg-sky-50 text-sky-700',
  };
  return <span className={cx('inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>;
}

export function ProgressBar({ percent, label }: { percent: number; label?: ReactNode }) {
  const p = Math.max(0, percent);
  const color = p > 100 ? 'bg-rose-500' : p >= 80 ? 'bg-amber-500' : 'bg-indigo-500';
  return (
    <div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
        <div className={cx('h-full rounded-full', color)} style={{ width: `${Math.min(100, p)}%` }} />
      </div>
      {label && <div className="mt-1 text-xs text-slate-500">{label}</div>}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-500">{children}</div>;
}

export function Loading() {
  return <div className="py-16 text-center text-sm text-slate-400">Loading…</div>;
}

export function NotPermitted({ message }: { message?: string }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-lg border border-rose-200 bg-white p-8 text-center shadow-xs">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-600">
        <Icon name="lock" />
      </div>
      <h1 className="text-lg font-semibold text-slate-900">Not permitted</h1>
      <p className="mt-2 text-sm text-slate-600">{message ?? "Your role doesn't have access to this page or action."}</p>
      <a href="#/dashboard" className="mt-5 inline-block text-sm font-medium text-indigo-600 hover:underline">
        Back to dashboard
      </a>
    </div>
  );
}

/** Renders the right thing for an error thrown by the data layer. */
export function ErrorState({ error }: { error: unknown }) {
  if (isPermissionError(error)) return <NotPermitted message={(error as Error).message} />;
  return <Alert tone="error">{error instanceof Error ? error.message : 'Something went wrong.'}</Alert>;
}

export function Alert({ children, tone = 'info', title }: { children: ReactNode; tone?: 'info' | 'warn' | 'error' | 'success'; title?: ReactNode }) {
  const tones = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-rose-200 bg-rose-50 text-rose-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  };
  return (
    <div className={cx('rounded-md border px-3 py-2 text-sm', tones[tone])} role={tone === 'error' ? 'alert' : undefined}>
      {title && <div className="font-semibold">{title}</div>}
      <div>{children}</div>
    </div>
  );
}

// ---------- Forms ----------

export function Field({ label, error, hint, children, required, className }: { label: ReactNode; error?: string; hint?: ReactNode; children: ReactNode; required?: boolean; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-sm font-medium text-slate-700">
        {label}
        {required && <span className="ml-0.5 text-rose-600">*</span>}
      </span>
      {children}
      {error ? <span className="mt-1 block text-xs text-rose-700">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </label>
  );
}

const inputBase = 'block rounded-md border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset placeholder:text-slate-400 focus:ring-2 focus:ring-inset disabled:bg-slate-50 disabled:text-slate-500';
const width = (className?: string) => (className && /(^|\s)w-/.test(className) ? '' : 'w-full');
const inputRing = (invalid?: boolean) => (invalid ? 'ring-rose-400 focus:ring-rose-500' : 'ring-slate-300 focus:ring-indigo-500');

export function TextInput({ invalid, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...props} aria-invalid={invalid || undefined} className={cx(inputBase, width(className), inputRing(invalid), className)} />;
}

export function TextArea({ invalid, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea {...props} aria-invalid={invalid || undefined} className={cx(inputBase, 'w-full', inputRing(invalid), className)} />;
}

export function Select({ invalid, className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select {...props} aria-invalid={invalid || undefined} className={cx(inputBase, width(className), inputRing(invalid), 'pr-8', className)}>
      {children}
    </select>
  );
}

/** Date input that shows and accepts DD-MM-YYYY, with a native calendar picker button. Value is ISO or ''. */
export function DateInput({ value, onChange, invalid, placeholder = 'DD-MM-YYYY', max, id, className }: { value: string; onChange: (iso: string) => void; invalid?: boolean; placeholder?: string; max?: string; id?: string; className?: string }) {
  const [text, setText] = useState(value ? formatDate(value) : '');
  const pickerRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // keep text in sync when value changes from outside
    const parsed = parseDisplayDate(text);
    if ((parsed ?? '') !== value) setText(value ? formatDate(value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const bad = invalid || (text !== '' && !parseDisplayDate(text));
  return (
    <div className={cx('relative', className)}>
      <TextInput
        id={id}
        value={text}
        inputMode="numeric"
        placeholder={placeholder}
        invalid={bad}
        onChange={(e) => {
          let t = e.target.value.replace(/[^\d-]/g, '');
          if (/^\d{2}$/.test(t) && text.length < t.length) t += '-';
          if (/^\d{2}-\d{2}$/.test(t) && text.length < t.length) t += '-';
          t = t.slice(0, 10);
          setText(t);
          const iso = parseDisplayDate(t);
          onChange(iso ?? '');
        }}
        className="pr-9"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Open calendar"
        className="absolute inset-y-0 right-0 flex items-center px-2.5 text-slate-400 hover:text-slate-600"
        onClick={() => {
          const el = pickerRef.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
      >
        <Icon name="calendar" />
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden
        max={max}
        value={value}
        onChange={(e) => {
          const iso = e.target.value;
          setText(iso ? formatDate(iso) : '');
          onChange(iso);
        }}
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
      />
    </div>
  );
}

// ---------- Modal ----------

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('w-full rounded-lg bg-white shadow-xl', wide ? 'max-w-2xl' : 'max-w-md')}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- Toasts ----------

const ToastContext = createContext<(msg: string, tone?: 'success' | 'error') => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; msg: string; tone: 'success' | 'error' }[]>([]);
  const push = useCallback((msg: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-14 right-4 z-[60] flex flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto rounded-md px-4 py-2.5 text-sm text-white shadow-lg', t.tone === 'success' ? 'bg-slate-900' : 'bg-rose-600')}>
            {t.msg}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// ---------- Tables ----------

export const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap';
export const thNum = 'px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap';
export const td = 'px-3 py-2.5 text-sm text-slate-700';
export const tdNum = 'px-3 py-2.5 text-right text-sm tabular-nums text-slate-700 whitespace-nowrap';

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">{children}</table>
    </div>
  );
}
