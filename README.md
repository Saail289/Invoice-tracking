# Freelancer Invoice Tracker — prototype

An internal web app for an Indian company that works with freelancers. Each freelancer logs in and raises invoices to the **Admin**, the head of the company they work for. The Admin approves and pays them, and tracks GST, TDS and the TDS threshold. It's a single-page React + Tailwind app that keeps its data in the browser (`localStorage`), so it runs with no backend.

> Tax calculations are indicative. Verify them with your CA.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # tax, permission and workflow tests (Vitest)
npm run typecheck
npm run build        # production build → dist/
npm run build:single # one self-contained HTML file → dist-single/index.html
```

The login screen lists the demo users. There are no passwords; click a user to sign in.

| User | Role |
|---|---|
| Meera Shah (meera.shah@example.com) | Admin — head of the company |
| Ananya Iyer, Rohan Deshpande, Priya Nair, Arjun Mehta, Sneha Kulkarni, Vikram Singh, Farah Khan | Freelancer — each logs in with the email on their freelancer record |

Deepak Rao is an inactive freelancer, so his login is blocked.

### Seed data

The seed covers 8 freelancers and 40 invoices across the previous and current financial years, relative to today's date. It includes every status, plus:

- same-state GST (CGST + SGST)
- inter-state GST (IGST)
- unregistered suppliers
- a freelancer with no PAN (20% TDS)
- invoices raised by the freelancers themselves, plus a few entered by the Admin on their behalf
- catch-up TDS invoices
- freelancers on the ≥ 80% watchlist
- an inactive freelancer
- comments and TDS deposits

The seed is built by replaying real actions through the service, so every seeded figure comes from the same tax module the app uses. To restore it, go to **Settings → Reset demo data** (Admin only).

## Where things live

```
src/
  domain/            pure business logic — no storage, no UI
    tax.ts           ★ ALL GST/TDS RULES (computeGst, computeTds, computeInvoiceTax, recalculateSequence)
    money.ts         paise arithmetic, ₹1,23,456.00 formatting, input parsing
    dates.ts         DD-MM-YYYY, financial-year logic, TDS due dates
    validation.ts    PAN / GSTIN (incl. check digit) / IFSC / UTR validation, masking
    types.ts         entity types (all money in integer paise)
  data/              data-access layer
    permissions.ts   ★ ROLE MATRIX: Admin / Freelancer (single source of truth, used by service and UI)
    service.ts       every read/write; checks permissions, validates, audits, notifies
    storage.ts       StorageAdapter interface + localStorage / in-memory adapters
    seed.ts          demo data
  lib/export.ts      CSV and .xlsx writers
  ui/                React screens and components (they only call the service)
tests/
  tax.test.ts          unit tests for the tax module
  permissions.test.ts  Freelancer restrictions enforced in the data layer
  service.test.ts      workflow tests: recalculation, rate snapshots, notifications, reports
```

### Swapping in a real backend

Components never touch storage. They call `InvoiceTrackerService` through `useService()` / `useQuery()`, and every service method is `async`. To move to a server:

1. Implement the same method signatures over HTTP. The simplest way is to move `service.ts` to the server as-is, behind real auth, and put a thin client with the same interface in its place.
2. Replace `LocalStorageAdapter` / `LocalSession` in `src/main.tsx`, the only composition root.

Permission checks already sit inside the service, so they move to the server with it.

## Role matrix

There are two roles. Permissions are defined in `src/data/permissions.ts` and enforced in `src/data/service.ts`. Hiding a button is never the guard: a page reached directly by URL shows "Not permitted", and a service call that isn't allowed throws `PermissionError`.

| Capability | Admin | Freelancer |
|---|:-:|:-:|
| Company-wide dashboard (FY totals, GST split, TDS deducted / to deposit) | ✅ | — |
| Personal dashboard (own invoices by status, rejection reasons, own TDS progress, paid and TDS this FY) | — | ✅ |
| Freelancer list and other freelancers' profiles | ✅ full PAN, GSTIN, bank | — |
| Own profile (PAN, GSTIN, bank details) | — | ✅ read-only |
| Add, edit, deactivate freelancers (incl. bank details) | ✅ | — |
| View invoices and their tax breakdown | ✅ all freelancers | **only their own** |
| Raise an invoice, upload attachment | ✅ for any freelancer | ✅ in their own name only |
| Edit invoice | ✅ any stage | own invoices, only while **Received** |
| Approve / reject (reason required) | ✅ | — |
| Mark paid (payment date + UTR) | ✅ | — |
| Reopen paid / rejected (reason required, logged) | ✅ | — |
| Internal comments | ✅ | ✅ on their own invoices |
| TDS threshold watchlist | ✅ | — |
| Reports (TDS, GST, ledger), record TDS deposits | ✅ | — |
| Export CSV / Excel (incl. bank details) | ✅ | — |
| Audit log | ✅ | — |
| Settings and Admin logins | ✅ | — |
| Notifications | new invoice, threshold crossed | own invoice approved / rejected / paid / reopened |

How logins work:

- Adding a freelancer creates their login, using the freelancer's email. Changing the freelancer's name or email updates the login, and deactivating the freelancer blocks it.
- **Settings & Logins** is for adding and removing Admins only. Freelancer logins follow the freelancer record.
- A freelancer can't see other freelancers, their invoices or their names anywhere, even by URL or a direct service call. They can't raise an invoice in someone else's name.
- The service resolves the user from the database on every call, so a deactivated login loses access on its next action.

## Tax rules (`src/domain/tax.ts`)

All amounts are integer **paise** and are rounded half-up to the paisa.

**GST** applies only when the freelancer is GST-registered.

- Freelancer state (the first 2 digits of the GSTIN) equals the company state: **CGST + SGST**, each at half the GST rate.
- Different states: **IGST** at the full rate.
- Not registered: GST is 0 and the invoice is labelled "No GST – unregistered supplier".

**TDS** is deducted from the payout and never added to the invoice.

- It is calculated on the **taxable amount only**; GST is excluded.
- For each freelancer and financial year, the app keeps a cumulative taxable total of **non-rejected** invoices, in booking order.
  - Cumulative after this invoice is at or below the threshold: TDS = 0.
  - This invoice takes the cumulative **above** the threshold: **catch-up**. TDS is charged on the full FY cumulative, and the invoice shows the note "Threshold crossed – catch-up TDS applied" with the breakdown.
  - The cumulative was already above the threshold: TDS is charged on this invoice's taxable amount.
- The rate is Professional or Technical from settings. If the PAN is missing, the No-PAN rate applies.
- Counters reset each financial year (default 1 April – 31 March).

Every invoice shows: Taxable + GST = **Gross**, and Gross − TDS = **Net payable**.

### Design decisions worth knowing

- **Rate snapshot.** An invoice stores the GST rate, TDS rates, threshold and company state it was first calculated with. Changes in Settings apply only to new invoices, and editing an invoice keeps its original rates.
- **Freelancer snapshot.** An invoice stores the freelancer's GST state, PAN status and service type when it is saved. Editing the freelancer doesn't silently change existing invoices; editing the invoice refreshes them.
- **Recalculation.** Rejecting, reopening or editing an invoice recalculates the other **unpaid** invoices of that freelancer in that FY. For example, rejecting an earlier invoice can remove catch-up TDS from a later one. Each change is written to the audit log as `tax-recalculated`.
- **Paid invoices are frozen.** Money has already left the bank, so paid invoices keep their recorded TDS. If later changes mean a paid invoice's TDS would now be different, it shows a warning; reopen it to recalculate.
- **Negative net.** A small invoice that crosses the threshold can carry catch-up TDS larger than its gross value. The formula is applied as specified and the invoice shows a shortfall warning.
- **"TDS deducted"** on the dashboard and reports counts **Approved + Paid** invoices, i.e. the liability booked at approval. "TDS yet to be deposited" is that figure minus the deposits recorded in Reports. The deposit due date is the 7th of the next month, or 30 April for March.
- **Rounding.** Each amount is rounded to the paisa. Some practices round TDS to the nearest rupee; confirm the convention with your CA.

## Validation highlights

- PAN must match `AAAAA9999A`. GSTIN gets a 15-character structure check, a valid state code, a **check-digit** check, and its PAN portion must match the PAN.
- IFSC, account number (9–18 digits), UTR (12–22 alphanumeric), email and Indian mobile numbers are all format-checked.
- Invoice numbers must be unique per freelancer (case-insensitive). The form warns live and the service blocks the save.
- Invoice and payment dates can't be in the future, and the payment date can't be before the invoice date.
- Inactive freelancers can't receive new invoices. Attachments must be PDF or image files of 2 MB or less.

## Prototype limitations

- There's no real authentication; the login just picks a user. Data lives in one browser's `localStorage`, about 5 MB, which limits how many attachments it can hold.
- Section numbers, Form 26Q/GSTR-2B formats and challan validation aren't modelled. The reports give the figures you need to prepare them.
