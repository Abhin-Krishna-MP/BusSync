import { useState } from 'react';
import { operationsPresentationSchema } from '@busync/contracts';
import { Link } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  Feedback,
  Field,
  Metric,
  PageHeader,
  Pager,
  Panel,
  dateLabel,
  label,
  listPath,
  localDay,
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { institutionSchema } from '../people/data';

const overviewSchema = z.object({
  users: z.number(),
  invited: z.number(),
  services: z.number().nullable(),
  date: z.iso.date(),
  transport: operationsPresentationSchema.nullable(),
  delivery: z.object({
    pending: z.number(),
    accepted: z.number(),
    failed: z.number(),
    disabled: z.number(),
    configured: z.boolean(),
  }),
});
const auditSchema = z.array(
  z.object({
    id: z.string(),
    actorId: z.string(),
    targetId: z.string(),
    action: z.string(),
    changedFields: z.array(z.string()),
    timestamp: z.iso.datetime(),
    reason: z.string().optional(),
    requestId: z.string(),
  }),
);
const transportHealthSchema = z.object({
  active: z.number().int().nonnegative(),
  incidents: z.number().int().nonnegative(),
});

export function AdminHome() {
  const metrics = useResource('/admin/overview', overviewSchema);
  const audit = useResource('/audit-logs?limit=5', auditSchema);
  const health = useResource('/ops/health', transportHealthSchema, 45_000);
  return (
    <>
      <PageHeader
        title="Operations overview"
        description={`${dateLabel(localDay())} · Transport administration`}
      />
      <Feedback error={metrics.error} loading={metrics.loading} retry={metrics.reload} />
      <div className="metrics-grid">
        <Metric label="Active accounts" value={metrics.data?.users ?? '—'} />
        <Metric label="Open invitations" value={metrics.data?.invited ?? '—'} />
        <Metric
          label="Services"
          value={metrics.data?.services ?? '—'}
          hint={metrics.data?.services === null ? 'Transport data unavailable' : undefined}
        />
      </div>
      <Panel title="Transport operations" actions={<Link to="/admin/transport">View fleet</Link>}>
        {metrics.data?.transport ? (
          <>
            <div className="metrics-grid">
              <Metric label="Vehicles" value={metrics.data.transport.vehicles ?? '—'} />
              <Metric label="Published routes" value={metrics.data.transport.routes ?? '—'} />
              <Metric label="Active trips" value={metrics.data.transport.activeTrips ?? '—'} />
              <Metric
                label="Stale or offline trips"
                value={metrics.data.transport.staleTrips ?? '—'}
              />
            </div>
            <p className="muted">
              Transport snapshot {dateLabel(metrics.data.transport.measuredAt, true)}
            </p>
            {metrics.data.transport.disruptions.length > 0 && (
              <ul className="record-list">
                {metrics.data.transport.disruptions.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>
                        {item.serviceName} · {dateLabel(item.occurredAt, true)}
                      </small>
                    </div>
                    <span>{label(item.state)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : health.data ? (
          <div className="metrics-grid">
            <Metric label="Active trips" value={health.data.active} />
            <Metric label="Open disruptions" value={health.data.incidents} />
          </div>
        ) : (
          <Feedback loading={health.loading} error={health.error} retry={health.reload} />
        )}
      </Panel>
      {metrics.data && (
        <Panel title="Push delivery">
          {metrics.data.delivery.configured ? (
            <p>
              {metrics.data.delivery.pending} pending · {metrics.data.delivery.accepted} accepted by
              FCM · {metrics.data.delivery.failed} failed
            </p>
          ) : (
            <p className="muted">Inbox delivery is available. Push delivery is disabled.</p>
          )}
        </Panel>
      )}
      <div className="home-grid">
        <Panel title="Recent activity" actions={<Link to="/admin/audit">View audit trail</Link>}>
          <Feedback error={audit.error} loading={audit.loading} retry={audit.reload} />
          {audit.data?.length ? (
            <ul className="record-list">
              {audit.data.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.action.split('.').map(label).join(' · ')}</strong>
                    <small>{dateLabel(item.timestamp, true)}</small>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            !audit.loading && <Blank title="No recorded activity" />
          )}
        </Panel>
        <Panel title="Manage operations" className="shortcut-panel">
          <Link to="/admin/users">
            <span className="shortcut-icon" aria-hidden="true">
              ◉
            </span>
            <span>
              <strong>Users & roles</strong>
              <small>Accounts, invitations, and scopes</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link to="/admin/assignments">
            <span className="shortcut-icon" aria-hidden="true">
              ↝
            </span>
            <span>
              <strong>Assignments</strong>
              <small>Student stops and change requests</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link to="/admin/reports">
            <span className="shortcut-icon" aria-hidden="true">
              ◩
            </span>
            <span>
              <strong>Reports</strong>
              <small>Trip and boarding aggregates</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        </Panel>
      </div>
    </>
  );
}

export function StaffHome() {
  const { session } = useIdentity();
  const scope = session?.principal.scope;
  return (
    <>
      <PageHeader
        title="Transport workspace"
        description={`${dateLabel(localDay())} · Daily operations`}
      />
      <div className="home-grid">
        <section className="journey-card">
          <div className="journey-top">
            <span>Your service access</span>
          </div>
          <h2>{scope?.serviceIds.length ?? 0} scoped services</h2>
          <p>Review expected riders and completed boarding confirmations for your journeys.</p>
          {scope?.capabilities.some((item) =>
            ['attendance.manage', 'leave.manage'].includes(item),
          ) && (
            <Link className="button journey-button" to="/staff/manifests">
              Open trip manifests <span aria-hidden="true">→</span>
            </Link>
          )}
        </section>
        <Panel title="Operations shortcuts" className="shortcut-panel">
          {scope?.capabilities.includes('assignments.manage') && (
            <Link to="/staff/assignments">
              <span className="shortcut-icon" aria-hidden="true">
                ↝
              </span>
              <span>
                <strong>Student assignments</strong>
                <small>Review stops and change requests</small>
              </span>
              <span aria-hidden="true">→</span>
            </Link>
          )}
          <Link to="/staff/communities">
            <span className="shortcut-icon" aria-hidden="true">
              ◎
            </span>
            <span>
              <strong>Communities</strong>
              <small>Open your scoped service groups</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link to="/staff/announcements">
            <span className="shortcut-icon" aria-hidden="true">
              ◇
            </span>
            <span>
              <strong>Announcements</strong>
              <small>View service notices</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        </Panel>
      </div>
    </>
  );
}

export function AuditPage() {
  const [cursor, setCursor] = useState('');
  const audit = useResource(listPath('/audit-logs', cursor), auditSchema);
  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Review decisions and privileged changes across the institution."
      />
      <Panel title="Recent changes">
        <Feedback error={audit.error} loading={audit.loading} retry={audit.reload} />
        {audit.data?.length ? (
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Action
                  </th>
                  <th role="columnheader" scope="col">
                    Actor / record
                  </th>
                  <th role="columnheader" scope="col">
                    Changed fields
                  </th>
                  <th role="columnheader" scope="col">
                    Time
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {audit.data.map((item) => (
                  <tr role="row" key={item.id}>
                    <td role="cell">
                      <strong>{item.action.split('.').map(label).join(' · ')}</strong>
                      {item.reason && <small>{item.reason}</small>}
                    </td>
                    <td role="cell" data-label="Actor / record">
                      <code>{item.actorId}</code>
                      <small>{item.targetId}</small>
                    </td>
                    <td role="cell" data-label="Changed fields">
                      {item.changedFields.join(', ')}
                    </td>
                    <td role="cell" data-label="Time">
                      {dateLabel(item.timestamp, true)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !audit.loading && <Blank title="No audit records yet" />
        )}
        <Pager cursor={cursor} next={audit.meta?.nextCursor} move={setCursor} />
      </Panel>
    </>
  );
}

export function InstitutionSettings() {
  const { request } = useIdentity();
  const institution = useResource('/institution', institutionSchema);
  const action = useAction();
  return (
    <>
      <PageHeader
        title="Institution settings"
        description="Manage college transport details and leave policy."
      />
      <Panel title="Transport settings">
        <Feedback
          error={institution.error}
          loading={institution.loading}
          retry={institution.reload}
        />
        <Feedback error={action.error} notice={action.notice} />
        {institution.data && (
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              void action.run(async () => {
                await request(
                  '/institution',
                  institutionSchema,
                  json('PATCH', {
                    name: fields.get('name'),
                    supportEmail: fields.get('supportEmail'),
                    supportPhone: fields.get('supportPhone'),
                    changeRequestsEnabled: fields.has('changeRequests'),
                    approachingAlertsEnabled: fields.has('approachingAlerts'),
                    approachingDistanceMeters: Number(fields.get('approachingDistance')),
                    approachingEtaSeconds: Number(fields.get('approachingEta')),
                    approachingFreshnessSeconds: Number(fields.get('approachingFreshness')),
                    leaveCutoffMinutes: Number(fields.get('cutoff')),
                  }),
                );
                institution.reload();
              }, 'Institution settings saved.');
            }}
          >
            <Field label="Institution name">
              <input name="name" maxLength={100} required defaultValue={institution.data.name} />
            </Field>
            <Field label="Transport support email">
              <input
                name="supportEmail"
                type="email"
                defaultValue={institution.data.supportEmail}
              />
            </Field>
            <Field label="Transport support phone">
              <input
                name="supportPhone"
                type="tel"
                maxLength={32}
                defaultValue={institution.data.supportPhone}
              />
            </Field>
            <Field label="Leave cutoff (minutes)" hint="Minutes before scheduled departure.">
              <input
                name="cutoff"
                type="number"
                min={0}
                max={1440}
                required
                defaultValue={institution.data.leaveCutoffMinutes}
              />
            </Field>
            <Field label="Approach distance (metres)">
              <input
                name="approachingDistance"
                type="number"
                min={100}
                max={2000}
                required
                defaultValue={institution.data.approachingDistanceMeters}
              />
            </Field>
            <Field label="Approach ETA (seconds)">
              <input
                name="approachingEta"
                type="number"
                min={30}
                max={600}
                required
                defaultValue={institution.data.approachingEtaSeconds}
              />
            </Field>
            <Field label="Maximum update age for alerts (seconds)">
              <input
                name="approachingFreshness"
                type="number"
                min={15}
                max={120}
                required
                defaultValue={institution.data.approachingFreshnessSeconds}
              />
            </Field>
            <label className="checkbox">
              <input
                name="changeRequests"
                type="checkbox"
                defaultChecked={institution.data.changeRequestsEnabled}
              />
              Accept student assignment change requests
            </label>
            <label className="checkbox">
              <input
                name="approachingAlerts"
                type="checkbox"
                defaultChecked={institution.data.approachingAlertsEnabled}
              />
              Enable approaching-stop alerts
            </label>
            <div className="wide">
              <button className="button primary" disabled={action.busy}>
                Save settings
              </button>
            </div>
          </form>
        )}
      </Panel>
    </>
  );
}
