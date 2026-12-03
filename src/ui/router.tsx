import { useEffect, useState } from 'react';

/** Minimal hash router: '#/invoices/abc' → ['invoices', 'abc']. */
export function useRoute(): { path: string; parts: string[]; query: URLSearchParams } {
  const read = () => {
    const raw = (typeof window !== 'undefined' ? window.location.hash : '').replace(/^#/, '') || '/dashboard';
    const [path, qs = ''] = raw.split('?');
    return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => {
      setRoute(read());
      document.querySelector('main')?.scrollTo?.(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function navigate(to: string) {
  const target = to.startsWith('#') ? to : `#${to}`;
  if (window.location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = target;
}
