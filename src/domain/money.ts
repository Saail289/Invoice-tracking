// Money helpers. Internally every amount is an integer number of paise.

/** Formats paise as Indian-style rupees: 12345600 → "₹1,23,456.00". */
export function formatINR(paise: number, opts: { symbol?: boolean } = {}): string {
  const symbol = opts.symbol ?? true;
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${negative ? '−' : ''}${symbol ? '₹' : ''}${groupIndian(String(rupees))}.${fraction}`;
}

/** Indian digit grouping: last three digits, then groups of two. "1234567" → "12,34,567". */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const groups: string[] = [];
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) groups.unshift(rest);
  return `${groups.join(',')},${last3}`;
}

/** Plain decimal string for CSV/Excel exports: 12345600 → "123456.00". */
export function paiseToDecimalString(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  return `${negative ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function paiseToNumber(paise: number): number {
  return Math.round(paise) / 100;
}

export function rupees(r: number): number {
  return Math.round(r * 100);
}

/**
 * Parses user input like "1,23,456.5" or "₹ 50000" into paise.
 * Returns null when the text is not a valid non-negative amount with at most 2 decimals.
 */
export function parseRupeesInput(text: string): number | null {
  const cleaned = text.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** paise × percent, rounded half-up to the nearest paisa. */
export function percentOf(paise: number, percent: number): number {
  // Scale to avoid float noise such as 0.1 + 0.2 issues on fractional rates.
  return Math.round((paise * Math.round(percent * 10000)) / 1000000);
}
