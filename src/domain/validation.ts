// Format validators for Indian tax and banking identifiers.

export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

export function stateName(code: string | null | undefined): string {
  if (!code) return '—';
  return GST_STATES[code] ? `${GST_STATES[code]} (${code})` : code;
}

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_RE = /^[0-9]{9,18}$/;
const UTR_RE = /^[A-Z0-9]{12,22}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^(\+91[-\s]?)?[6-9][0-9]{9}$/;

export const normaliseId = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '');

export function isValidPan(pan: string): boolean {
  return PAN_RE.test(pan);
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Computes the 15th (check) character of a GSTIN from its first 14 characters. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(first14[i]);
    const product = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

export type GstinCheck = { ok: true; stateCode: string; pan: string } | { ok: false; error: string };

/** Validates a GSTIN: 15-char structure, known state code, and check digit. */
export function checkGstin(gstin: string): GstinCheck {
  if (gstin.length !== 15) return { ok: false, error: 'GSTIN must be exactly 15 characters.' };
  if (!GSTIN_RE.test(gstin))
    return { ok: false, error: 'GSTIN format is invalid (expected 2-digit state code + PAN + entity no. + Z + check character).' };
  const stateCode = gstin.slice(0, 2);
  if (!GST_STATES[stateCode]) return { ok: false, error: `GSTIN state code "${stateCode}" is not a valid GST state code.` };
  if (gstinCheckChar(gstin.slice(0, 14)) !== gstin[14])
    return { ok: false, error: 'GSTIN check character does not match — please re-check the number.' };
  return { ok: true, stateCode, pan: gstin.slice(2, 12) };
}

export function gstinStateCode(gstin: string | null | undefined): string | null {
  if (!gstin) return null;
  const r = checkGstin(gstin);
  return r.ok ? r.stateCode : null;
}

export const isValidIfsc = (s: string) => IFSC_RE.test(s);
export const isValidAccountNumber = (s: string) => ACCOUNT_RE.test(s);
export const isValidUtr = (s: string) => UTR_RE.test(s);
export const isValidEmail = (s: string) => EMAIL_RE.test(s.trim());
export const isValidPhone = (s: string) => PHONE_RE.test(s.replace(/[\s-]/g, '').replace(/^\+91/, ''));

/** Masks all but the last 4 characters: '123456784321' → 'XXXXXXXX4321'. */
export function maskTail(value: string | null | undefined, visible = 4): string | null {
  if (!value) return value ?? null;
  if (value.length <= visible) return 'X'.repeat(value.length);
  return 'X'.repeat(value.length - visible) + value.slice(-visible);
}
