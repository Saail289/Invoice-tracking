// Core entity types. All money values are integers in PAISE (₹1 = 100 paise)
// so that tax arithmetic never suffers from floating-point drift.
// All dates are ISO strings: 'YYYY-MM-DD' for calendar dates, full ISO for timestamps.

export type Role = 'Admin' | 'Freelancer';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  /** Set for Freelancer logins: the freelancer record this user is. */
  freelancerId: string | null;
}

export type ServiceType = 'Professional' | 'Technical';

export interface BankDetails {
  holder: string;
  accountNumber: string;
  ifsc: string;
}

export interface Freelancer {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  state: string; // state name from the address (informational; GST uses the GSTIN state code)
  pan: string | null; // null → "PAN not provided"
  gstRegistered: boolean;
  gstin: string | null;
  serviceType: ServiceType;
  bank: BankDetails | null;
  status: 'active' | 'inactive';
  createdAt: string;
  createdBy: string;
}

export interface TdsRates {
  professional: number; // percent, e.g. 10
  technical: number; // percent, e.g. 2
  noPan: number; // percent, e.g. 20
}

export interface Settings {
  companyName: string;
  companyGstin: string;
  companyStateCode: string; // 2-digit GST state code, e.g. '27'
  gstRate: number; // percent
  tdsRates: TdsRates;
  tdsThreshold: number; // paise
  fyStartMonth: number; // 1-12
  fyStartDay: number; // 1-31
}

/** Rates frozen onto an invoice when it is first saved. Settings changes never alter these. */
export interface RateSnapshot {
  gstRate: number;
  tdsRates: TdsRates;
  tdsThreshold: number;
  companyStateCode: string;
}

/** Freelancer tax attributes captured when the invoice is saved (refreshed when the invoice is edited). */
export interface FreelancerTaxProfile {
  gstRegistered: boolean;
  gstStateCode: string | null; // first 2 digits of the GSTIN
  hasPan: boolean;
  serviceType: ServiceType;
}

export type GstType = 'INTRA' | 'INTER' | 'NONE';

export interface TaxBreakdown {
  taxable: number;
  gstType: GstType;
  gstLabel: string;
  cgst: number;
  sgst: number;
  igst: number;
  gstTotal: number;
  gross: number; // taxable + GST
  tdsRate: number; // percent actually applied (0 if below threshold)
  tdsRateBasis: 'Professional' | 'Technical' | 'No PAN';
  tdsApplicableRate: number; // the rate that applies once over the threshold
  tdsBase: number; // amount TDS was calculated on
  tds: number;
  net: number; // gross − TDS (can be negative after a large catch-up; see warnings)
  cumulativeBefore: number; // FY taxable total of this freelancer's earlier, non-rejected invoices
  cumulativeAfter: number;
  threshold: number;
  thresholdState: 'below' | 'crossed' | 'above';
  notes: string[];
  warnings: string[];
}

export type InvoiceStatus = 'Received' | 'Approved' | 'Paid' | 'Rejected';

export interface Attachment {
  name: string;
  type: string;
  size: number;
  dataUrl: string;
}

export interface Comment {
  id: string;
  userId: string;
  text: string;
  at: string;
}

export interface Invoice {
  id: string;
  seq: number; // booking order; drives the FY cumulative for TDS
  freelancerId: string;
  invoiceNumber: string;
  invoiceDate: string;
  description: string;
  taxableAmount: number;
  fy: string; // FY label assigned at save time, e.g. '2026-27'
  submittedBy: string;
  createdAt: string;
  updatedAt: string;
  status: InvoiceStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  paidBy: string | null;
  paidAt: string | null;
  paymentDate: string | null;
  utr: string | null;
  attachment: Attachment | null;
  comments: Comment[];
  rates: RateSnapshot;
  profile: FreelancerTaxProfile;
  tax: TaxBreakdown;
}

export type AuditAction =
  | 'created'
  | 'edited'
  | 'approved'
  | 'rejected'
  | 'paid'
  | 'reopened'
  | 'deactivated'
  | 'activated'
  | 'tax-recalculated'
  | 'commented'
  | 'settings-changed'
  | 'tds-deposited'
  | 'exported';

export interface AuditEntry {
  id: string;
  at: string;
  userId: string;
  action: AuditAction;
  entityType: 'invoice' | 'freelancer' | 'settings' | 'user' | 'tds-deposit' | 'report';
  entityId: string;
  summary: string;
  changes?: { field: string; from: string; to: string }[];
}

export interface Notification {
  id: string;
  userId: string;
  at: string;
  text: string;
  link: string; // hash route
  read: boolean;
}

export interface TdsDeposit {
  id: string;
  fy: string;
  month: string; // 'YYYY-MM' — the month of deduction this deposit covers
  amount: number;
  challanNo: string;
  depositDate: string;
  recordedBy: string;
  recordedAt: string;
}

export interface Database {
  version: number;
  settings: Settings;
  users: User[];
  freelancers: Freelancer[];
  invoices: Invoice[];
  audit: AuditEntry[];
  notifications: Notification[];
  tdsDeposits: TdsDeposit[];
  nextSeq: number;
}
