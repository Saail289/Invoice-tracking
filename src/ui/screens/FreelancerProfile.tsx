import { useState } from 'react';
import { useQuery, useService, useSession } from '../api';
import { can, isOwnFreelancer } from '../../data/permissions';
import { stateName } from '../../domain/validation';
import { formatINR } from '../../domain/money';
import { Alert, Badge, Button, Card, ErrorState, LinkButton, Loading, Modal, Money, PageHeader, ProgressBar, Stat, useToast } from '../components/common';
import { Icon } from '../components/icons';
import { FySelect, InvoiceMiniTable } from './Dashboard';

export function FreelancerProfileScreen({ id }: { id: string }) {
  const { user, config } = useSession();
  const svc = useService();
  const toast = useToast();
  const [fy, setFy] = useState(config.currentFy);
  const [confirm, setConfirm] = useState(false);
  const f = useQuery((s) => s.getFreelancer(id), [id]);
  const sum = useQuery((s) => s.freelancerSummary(id, fy), [id, fy]);

  if (f.error) return <ErrorState error={f.error} />;
  if (!f.data) return <Loading />;
  const fl = f.data;
  const own = isOwnFreelancer(user, fl.id);
  const s = sum.data;
  const fyInvoices = s ? s.invoices.filter((i) => i.fy === fy) : [];

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {own ? 'My profile' : fl.name} {fl.status === 'inactive' && <Badge>Inactive</Badge>}
          </span>
        }
        subtitle={`${own ? `${fl.name} · ` : ''}${fl.serviceType} services · ${fl.gstRegistered ? 'GST registered' : 'Not GST registered'}`}
        actions={
          <>
            {can(user, 'invoice.create') && fl.status === 'active' && (
              <LinkButton href={`#/invoices/new?freelancer=${fl.id}`} variant="primary">
                <Icon name="plus" className="h-4 w-4" /> New invoice
              </LinkButton>
            )}
            {can(user, 'freelancer.update') && (
              <LinkButton href={`#/freelancers/${fl.id}/edit`}>
                <Icon name="edit" className="h-4 w-4" /> Edit
              </LinkButton>
            )}
            {can(user, 'freelancer.setStatus') && (
              <Button variant={fl.status === 'active' ? 'danger' : 'secondary'} onClick={() => setConfirm(true)}>
                {fl.status === 'active' ? 'Deactivate' : 'Reactivate'}
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Details" className="lg:col-span-1">
          <dl className="space-y-3 text-sm">
            <Row label="Email">{fl.email}</Row>
            <Row label="Phone">{fl.phone}</Row>
            <Row label="Address">
              {fl.address}
              <div className="text-slate-500">{fl.state}</div>
            </Row>
            <Row label="PAN">{fl.pan ? <span className="font-mono">{fl.pan}</span> : <Badge tone="rose">PAN not provided – 20% TDS rate applies</Badge>}</Row>
            <Row label="GSTIN">
              {fl.gstRegistered ? (
                <>
                  <span className="font-mono">{fl.gstin}</span>
                  <div className="text-slate-500">State: {stateName(fl.gstStateCode)}</div>
                </>
              ) : (
                'Not registered — invoices carry no GST'
              )}
            </Row>
            <Row label="Bank">
              {fl.bank ? (
                <>
                  <div>{fl.bank.holder}</div>
                  <div className="font-mono">{fl.bank.accountNumber}</div>
                  <div className="font-mono text-slate-500">{fl.bank.ifsc}</div>
                </>
              ) : (
                <span className="text-slate-400">Not provided</span>
              )}
            </Row>
          </dl>
          {own && <p className="mt-4 rounded bg-slate-50 px-3 py-2 text-xs text-slate-600">These are the details your invoices are calculated and paid with. To change them — including your bank account or PAN — contact the Admin.</p>}
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card title={`Financial year ${fy}`} actions={<FySelect value={fy} onChange={setFy} />}>
            {!s ? (
              <Loading />
            ) : (
              <>
                <div className="mb-5">
                  <div className="mb-1.5 flex items-baseline justify-between text-sm">
                    <span className="font-medium text-slate-700">Progress toward TDS threshold</span>
                    <span className="tabular-nums text-slate-600">
                      <Money paise={s.cumulative} /> / {formatINR(s.threshold)}
                    </span>
                  </div>
                  <ProgressBar percent={s.percent} />
                  <p className="mt-1.5 text-xs text-slate-500">
                    {s.cumulative > s.threshold
                      ? `Threshold crossed — TDS is deducted on every further invoice this FY (${fl.pan ? (fl.serviceType === 'Professional' ? 'Professional rate' : 'Technical rate') : 'No-PAN rate'}).`
                      : `${formatINR(s.threshold - s.cumulative)} left before TDS starts. The invoice that crosses it gets catch-up TDS on the full FY total.`}{' '}
                    Rejected invoices are excluded.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Stat label="Taxable" value={<Money paise={s.taxable} />} sub={`${s.invoiceCount} invoices`} />
                  <Stat label="GST" value={<Money paise={s.gst} />} />
                  <Stat label="TDS" value={<Money paise={s.tds} />} />
                  <Stat label="Paid (net)" value={<Money paise={s.paid} />} sub={<>Outstanding <Money paise={s.outstanding} /></>} />
                </div>
              </>
            )}
          </Card>
          <Card title={own ? `Your invoices in FY ${fy}` : `Invoices in FY ${fy}`} padded={false}>
            <InvoiceMiniTable invoices={fyInvoices} showFreelancer={false} />
          </Card>
          {s && s.invoices.length > fyInvoices.length && (
            <Card title={own ? 'Your invoices in other years' : 'Invoice history (other years)'} padded={false}>
              <InvoiceMiniTable invoices={s.invoices.filter((i) => i.fy !== fy)} showFreelancer={false} />
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={fl.status === 'active' ? `Deactivate ${fl.name}?` : `Reactivate ${fl.name}?`}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant={fl.status === 'active' ? 'danger' : 'primary'}
              onClick={async () => {
                try {
                  await svc.setFreelancerStatus(fl.id, fl.status === 'active' ? 'inactive' : 'active');
                  toast(fl.status === 'active' ? 'Freelancer deactivated' : 'Freelancer reactivated');
                } catch (e) {
                  toast((e as Error).message, 'error');
                }
                setConfirm(false);
              }}
            >
              {fl.status === 'active' ? 'Deactivate' : 'Reactivate'}
            </Button>
          </>
        }
      >
        <Alert tone="info">{fl.status === 'active' ? 'No new invoices can be created for an inactive freelancer. Existing invoices can still be approved and paid.' : 'The freelancer will be available for new invoices again.'}</Alert>
      </Modal>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-800">{children}</dd>
    </div>
  );
}
