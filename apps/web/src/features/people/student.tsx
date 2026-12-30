import { changeRequestSchema, userProfileSchema } from '@busync/contracts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  Feedback,
  Field,
  PageHeader,
  Panel,
  Tag,
  dateLabel,
  label,
  localDay,
  timeLabel,
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { noticesSchema } from '../notifications/data';
import { PushSettings } from '../notifications/push-settings';
import { institutionSchema, journeyLocationSchema, myTransportSchema, optionsSchema } from './data';
import { Destination } from './destination';

const requestsSchema = z.array(changeRequestSchema);

export function StudentHome() {
  const { session } = useIdentity();
  const transport = useResource('/me/transport', myTransportSchema, 45_000);
  const institution = useResource('/institution', institutionSchema);
  const notices = useResource('/announcements/pinned', noticesSchema, 60_000);
  const pinned = notices.data
    ?.filter((notice) => notice.pinned || notice.severity !== 'info')
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))[0];
  const upcoming = transport.data?.journeys
    .filter(({ status }) => status !== 'completed')
    .sort((a, b) => {
      const active = Number(b.status === 'in_progress') - Number(a.status === 'in_progress');
      const cancelled = Number(a.status === 'cancelled') - Number(b.status === 'cancelled');
      return active || cancelled || a.plannedStartAt.localeCompare(b.plannedStartAt);
    })[0];
  const presentation = upcoming?.presentation;
  const liveTrip = upcoming?.status === 'in_progress';
  const trackPath = upcoming?.canTrack ? (`/student/track/${upcoming.id}` as const) : undefined;
  const tracking = useResource(
    liveTrip && trackPath ? `/trips/${upcoming.id}/location` : null,
    journeyLocationSchema,
    15_000,
  );
  const observation = tracking.data?.point?.capturedAt ?? presentation?.observedAt;
  const location = tracking.data?.state ?? presentation?.locationState;
  const observedAt = observation ? Date.parse(observation) : 0;
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!liveTrip || !observedAt) return;
    const age = Date.now() - observedAt;
    if (age < 0 || age > 45_000) return;
    const timer = window.setTimeout(() => setClock(Date.now()), 45_001 - age);
    return () => window.clearTimeout(timer);
  }, [liveTrip, observedAt]);
  const age = Math.max(clock, Date.now()) - observedAt;
  const fresh = liveTrip && location === 'live' && age >= 0 && age < 45_000;
  const eta =
    fresh &&
    presentation?.stopEta &&
    presentation.stopEta.stopId === upcoming.pickupStopId &&
    Date.parse(presentation.stopEta.earliest) <= Date.parse(presentation.stopEta.latest) &&
    Date.parse(presentation.stopEta.latest) >= Date.now()
      ? presentation.stopEta
      : undefined;
  const locationLabel = {
    live: fresh ? 'Live update' : 'Last known update',
    stale: 'Last known update',
    offline: 'Location offline',
    awaiting_gps: 'Awaiting GPS',
    ended: 'Location sharing ended',
  };
  return (
    <>
      <PageHeader
        title={`Hello, ${session?.profile.name.split(' ')[0] ?? 'there'}`}
        description={`${dateLabel(localDay())} · Campus transport`}
      />
      <Feedback error={transport.error} retry={transport.reload} />
      {pinned && (
        <Link
          to={`/student/announcements?notice=${pinned.id}`}
          className={`notice-strip ${pinned.severity}`}
        >
          <Tag tone={pinned.severity === 'critical' ? 'red' : 'amber'}>
            {pinned.pinned ? 'Pinned' : label(pinned.severity)}
          </Tag>
          <strong>{pinned.title}</strong>
          <span aria-hidden="true">→</span>
        </Link>
      )}
      <div className="home-grid">
        <section className="journey-card">
          <div className="journey-top">
            <span>Next journey</span>
            {upcoming && (
              <Tag tone={upcoming.status === 'cancelled' ? 'red' : 'green'}>
                {label(upcoming.status)}
              </Tag>
            )}
          </div>
          <h2>
            {upcoming
              ? presentation?.serviceName ?? `${label(upcoming.direction)} service`
              : transport.loading
              ? 'Checking your schedule'
              : 'No upcoming journey'}
          </h2>
          {upcoming ? (
            <div className="journey-route">
              <div className="journey-detail">
                <span className="route-point" aria-hidden="true" />
                <div>
                  <p>Pickup stop</p>
                  <strong>{presentation?.stopName ?? 'Pickup stop unavailable'}</strong>
                </div>
              </div>
              <dl className="journey-timing">
                <div>
                  <dt>Scheduled departure</dt>
                  <dd>
                    {upcoming.status === 'cancelled'
                      ? 'Cancelled'
                      : timeLabel(upcoming.plannedStartAt)}
                  </dd>
                </div>
                <div>
                  <dt>{label(upcoming.direction)} service</dt>
                  <dd>{dateLabel(upcoming.serviceDate)}</dd>
                </div>
              </dl>
              {upcoming.status !== 'cancelled' && (
                <>
                  {eta && (
                    <div className="journey-update">
                      <strong>Estimated pickup</strong> {timeLabel(eta.earliest)}–
                      {timeLabel(eta.latest)}
                    </div>
                  )}
                  {presentation?.vehicleLabel && (
                    <div className="journey-update">
                      <strong>Vehicle</strong> {presentation.vehicleLabel}
                    </div>
                  )}
                  {location && (
                    <div className="journey-update">
                      <strong>{locationLabel[location]}</strong>
                      {observation && ` · ${timeLabel(observation)}`}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <p>
              {transport.data?.connected === false
                ? 'Timetables are unavailable until transport services are connected.'
                : transport.data?.assignments.length
                ? 'A journey will appear here when your service publishes its timetable.'
                : 'Contact the transport office if you need a bus assignment.'}
            </p>
          )}
          <div className="journey-actions">
            {trackPath && (
              <Link className="button journey-button" to={trackPath}>
                {liveTrip ? 'Track bus' : 'View journey'} <span aria-hidden="true">→</span>
              </Link>
            )}
            <Link
              className={`button ${trackPath ? 'journey-secondary' : 'journey-button'}`}
              to={
                upcoming && upcoming.status !== 'cancelled'
                  ? `/student/leave?date=${upcoming.serviceDate}&direction=${upcoming.direction}`
                  : '/student/leave'
              }
            >
              Report non-travel <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>
        <Panel title="Your shortcuts" className="shortcut-panel">
          <Link to="/student/communities">
            <span className="shortcut-icon" aria-hidden="true">
              ◎
            </span>
            <span>
              <strong>Communities</strong>
              <small>Talk to your bus group</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link to="/student/notifications">
            <span className="shortcut-icon" aria-hidden="true">
              ◫
            </span>
            <span>
              <strong>Inbox</strong>
              <small>See your transport updates</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
          <Link to="/student/profile">
            <span className="shortcut-icon" aria-hidden="true">
              ↝
            </span>
            <span>
              <strong>My assignments</strong>
              <small>Check your stops or request a change</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        </Panel>
      </div>
      <Panel title="Your assigned services">
        {transport.loading ? (
          <Feedback loading />
        ) : transport.data?.assignments.length ? (
          <div className="assignment-cards">
            {transport.data.assignments.map((row) => (
              <article key={row.id}>
                <Tag>{label(row.direction)}</Tag>
                <strong>{row.serviceName ?? 'Assigned service'}</strong>
                <span>{row.stopName ?? 'Stop details unavailable'}</span>
              </article>
            ))}
          </div>
        ) : (
          <Blank title="No current assignment">
            {institution.data?.supportEmail ? (
              <a href={`mailto:${institution.data.supportEmail}`}>Email the transport office</a>
            ) : (
              'Contact your institution’s transport office.'
            )}
          </Blank>
        )}
      </Panel>
    </>
  );
}

export function Profile() {
  const { session, request, accept } = useIdentity();
  const isStudent = session?.principal.roles.includes('student') ?? false;
  const transport = useResource(isStudent ? '/me/transport' : null, myTransportSchema);
  const options = useResource(isStudent ? '/assignment-options' : null, optionsSchema);
  const support = useResource('/institution', institutionSchema);
  const changes = useResource(isStudent ? '/me/change-requests' : null, requestsSchema);
  const profileAction = useAction();
  const changeAction = useAction();
  const [showRequest, setShowRequest] = useState(false);
  if (!session) return null;
  return (
    <>
      <PageHeader
        title="My profile"
        description="Manage your contact details and transport preferences."
      />
      <div className="split-grid">
        <Panel title="Account details">
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              void profileAction.run(async () => {
                const response = await request(
                  '/me/profile',
                  userProfileSchema,
                  json('PATCH', {
                    phone: fields.get('phone'),
                    preferences: {
                      push: fields.has('push'),
                      approachingStop: fields.has('approach'),
                    },
                  }),
                );
                accept({ ...session, profile: response.data });
              }, 'Profile saved.');
            }}
          >
            <Field label="Name">
              <input value={session.profile.name} readOnly />
            </Field>
            <Field label="Institutional email">
              <input value={session.profile.email} readOnly />
            </Field>
            {session.profile.studentNumber && (
              <Field label="Student number">
                <input value={session.profile.studentNumber} readOnly />
              </Field>
            )}
            <Field label="Contact number">
              <input
                name="phone"
                type="tel"
                maxLength={32}
                defaultValue={session.profile.phone}
                autoComplete="tel"
              />
            </Field>
            <label className="checkbox">
              <input
                type="checkbox"
                name="push"
                defaultChecked={session.profile.preferences.push}
              />{' '}
              Allow push on registered devices
            </label>
            {isStudent && (
              <label className="checkbox">
                <input
                  type="checkbox"
                  name="approach"
                  defaultChecked={session.profile.preferences.approachingStop}
                />{' '}
                Approaching-stop alerts
              </label>
            )}
            <Feedback error={profileAction.error} notice={profileAction.notice} />
            <div>
              <button className="button primary" disabled={profileAction.busy}>
                Save profile
              </button>
            </div>
          </form>
        </Panel>
        <div className="stack">
          <Panel title="Transport support">
            {support.data?.supportEmail ? (
              <a href={`mailto:${support.data.supportEmail}`}>{support.data.supportEmail}</a>
            ) : (
              !support.data?.supportPhone && (
                <p className="muted">Contact your institution’s transport office.</p>
              )
            )}
            {support.data?.supportPhone && (
              <p>
                <a href={`tel:${support.data.supportPhone.replace(/[^+0-9]/g, '')}`}>
                  {support.data.supportPhone}
                </a>
              </p>
            )}
          </Panel>
          <PushSettings />
          {isStudent && (
            <Panel title="Current assignments">
              <Feedback
                loading={transport.loading}
                error={transport.error}
                retry={transport.reload}
              />
              {transport.data?.assignments.length ? (
                <ul className="record-list">
                  {transport.data.assignments.map((row) => (
                    <li key={row.id}>
                      <div>
                        <strong>{row.serviceName ?? 'Assigned service'}</strong>
                        <small>{row.stopName ?? 'Stop details unavailable'}</small>
                      </div>
                      <Tag>{label(row.direction)}</Tag>
                    </li>
                  ))}
                </ul>
              ) : (
                <Blank title="No active assignment" />
              )}
              {support.data?.changeRequestsEnabled === false && (
                <p className="muted">The transport office has paused new change requests.</p>
              )}
              <button
                className="button secondary"
                type="button"
                disabled={!options.data?.connected || support.data?.changeRequestsEnabled === false}
                onClick={() => setShowRequest(!showRequest)}
              >
                {showRequest ? 'Close request' : 'Request a change'}
              </button>
            </Panel>
          )}
        </div>
      </div>
      {isStudent && (
        <>
          {showRequest && options.data && support.data?.changeRequestsEnabled !== false && (
            <Panel title="Request a service or stop change">
              <form
                className="form-grid"
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  void changeAction.run(async () => {
                    await request(
                      '/me/change-requests',
                      changeRequestSchema,
                      json('POST', Object.fromEntries(fields)),
                    );
                    setShowRequest(false);
                    changes.reload();
                  }, 'Change request submitted.');
                }}
              >
                <Destination services={options.data.services} />
                <Field label="Requested effective date">
                  <input
                    type="date"
                    name="effectiveDate"
                    required
                    min={localDay()}
                    defaultValue={localDay()}
                  />
                </Field>
                <Field label="Note (optional)" wide>
                  <textarea name="note" maxLength={240} rows={2} />
                </Field>
                <div className="wide">
                  <button className="button primary" disabled={changeAction.busy}>
                    Submit request
                  </button>
                </div>
              </form>
            </Panel>
          )}
          <Panel title="Change request history">
            <Feedback
              error={changeAction.error || changes.error}
              notice={changeAction.notice}
              loading={changes.loading}
              retry={changes.reload}
            />
            {changes.data?.length ? (
              <ul className="record-list">
                {changes.data.map((row) => (
                  <li key={row.id}>
                    <div>
                      <strong>
                        {label(row.direction)} · {dateLabel(row.effectiveDate)}
                      </strong>
                      {row.decisionNote && <small>{row.decisionNote}</small>}
                    </div>
                    <Tag
                      tone={
                        row.state === 'approved'
                          ? 'green'
                          : row.state === 'rejected'
                          ? 'red'
                          : 'neutral'
                      }
                    >
                      {label(row.state)}
                    </Tag>
                    {row.state === 'submitted' && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={changeAction.busy}
                        onClick={() =>
                          void changeAction.run(async () => {
                            await request(
                              `/me/change-requests/${row.id}/cancel`,
                              changeRequestSchema,
                              json('POST'),
                            );
                            changes.reload();
                          }, 'Request cancelled.')
                        }
                      >
                        Cancel request
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <Blank title="No change requests" />
            )}
          </Panel>
        </>
      )}
    </>
  );
}
