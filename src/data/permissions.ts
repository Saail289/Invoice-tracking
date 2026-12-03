// ============================================================================
// ROLE MATRIX — the single source of truth for what each role may do.
// The data-access layer (service.ts) calls these before every operation;
// the UI uses the same functions only to decide what to show.
//
// Roles:
//   Admin      — the head of the company; freelancers raise invoices to them. Sees and does everything.
//   Freelancer — raises invoices to the Admin; sees only their own profile and invoices.
// ============================================================================

import type { Invoice, Role, User } from '../domain/types';
import { PermissionError } from './errors';

export const PERMISSIONS = {
  'dashboard.company': 'view the company-wide dashboard',
  'dashboard.own': 'view a personal dashboard',
  'freelancer.view': 'view other freelancers',
  'freelancer.viewSensitive': "view other freelancers' PAN, GSTIN and bank details",
  'freelancer.create': 'add freelancers',
  'freelancer.update': 'edit freelancer details or bank details',
  'freelancer.setStatus': 'activate or deactivate freelancers',
  'invoice.view': 'view your own invoices',
  'invoice.viewAll': "view other freelancers' invoices",
  'invoice.create': 'raise invoices',
  'invoice.createForOthers': 'raise invoices on behalf of other freelancers',
  'invoice.editOwnReceived': 'edit your own invoices while they are Received',
  'invoice.editAny': 'edit invoices at any stage',
  'invoice.approve': 'approve invoices',
  'invoice.reject': 'reject invoices',
  'invoice.pay': 'mark invoices as paid',
  'invoice.reopen': 'reopen paid or rejected invoices',
  'invoice.comment': 'comment on invoices',
  'tds.watchlist': 'view the TDS threshold watchlist',
  'tds.deposit': 'record TDS deposits',
  'reports.view': 'view company-wide TDS/GST reports',
  'reports.export': 'export reports',
  'freelancer.exportBank': 'export bank details',
  'audit.view': 'view the audit log',
  'settings.view': 'view settings',
  'settings.edit': 'change settings',
  'users.manage': 'manage users and roles',
  'data.reset': 'reset demo data',
} as const;

export type Permission = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  Admin: new Set(ALL),
  Freelancer: new Set<Permission>(['dashboard.own', 'invoice.view', 'invoice.create', 'invoice.editOwnReceived', 'invoice.comment']),
};

type Who = Pick<User, 'id' | 'role' | 'active' | 'freelancerId'>;

export function can(user: Pick<User, 'role' | 'active'> | null | undefined, permission: Permission): boolean {
  if (!user || !user.active) return false;
  return ROLE_PERMISSIONS[user.role]?.has(permission) ?? false;
}

export function assertCan(user: Pick<User, 'role' | 'active'>, permission: Permission): void {
  if (!can(user, permission)) throw new PermissionError(PERMISSIONS[permission]);
}

/** Is this the logged-in freelancer's own record? */
export function isOwnFreelancer(user: Who | null | undefined, freelancerId: string | null | undefined): boolean {
  return !!user && user.active && user.role === 'Freelancer' && !!user.freelancerId && user.freelancerId === freelancerId;
}

/** Admins see every freelancer; a freelancer sees only their own record. */
export function canSeeFreelancer(user: Who | null | undefined, freelancerId: string): boolean {
  return can(user, 'freelancer.view') || isOwnFreelancer(user, freelancerId);
}

/** Admins see every invoice; a freelancer sees only invoices raised in their name. */
export function canSeeInvoice(user: Who | null | undefined, inv: Pick<Invoice, 'freelancerId'>): boolean {
  return can(user, 'invoice.viewAll') || (can(user, 'invoice.view') && isOwnFreelancer(user, inv.freelancerId));
}

/** Resource-level rule: may this user edit this specific invoice? */
export function canEditInvoice(user: Who | null | undefined, inv: Pick<Invoice, 'freelancerId' | 'status'>): boolean {
  if (!user || !user.active) return false;
  if (can(user, 'invoice.editAny')) return true;
  return can(user, 'invoice.editOwnReceived') && isOwnFreelancer(user, inv.freelancerId) && inv.status === 'Received';
}

export function assertCanEditInvoice(user: Who, inv: Pick<Invoice, 'freelancerId' | 'status'>): void {
  if (canEditInvoice(user, inv)) return;
  if (!canSeeInvoice(user, inv)) throw new PermissionError("edit another freelancer's invoice");
  throw new PermissionError(`edit an invoice once it is ${inv.status}`);
}

/** Actions available on an invoice for a user (used by the UI and enforced again in the service). */
export function invoiceActions(user: Who | null | undefined, inv: Pick<Invoice, 'freelancerId' | 'status'>) {
  return {
    edit: canEditInvoice(user, inv),
    approve: can(user, 'invoice.approve') && inv.status === 'Received',
    reject: can(user, 'invoice.reject') && (inv.status === 'Received' || inv.status === 'Approved'),
    pay: can(user, 'invoice.pay') && inv.status === 'Approved',
    reopen: can(user, 'invoice.reopen') && (inv.status === 'Paid' || inv.status === 'Rejected'),
    comment: can(user, 'invoice.comment') && canSeeInvoice(user, inv),
  };
}
