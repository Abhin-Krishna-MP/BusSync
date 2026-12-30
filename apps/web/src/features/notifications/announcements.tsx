import { announcementSchema } from '@busync/contracts';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  Feedback,
  Field,
  PageHeader,
  Pager,
  Panel,
  Tag,
  dateLabel,
  label,
  listPath,
  localDay,
  timeLabel,
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { optionsSchema, tripSchema } from '../people/data';
import { noticesSchema } from './data';

const audienceSchema = z.object({
  services: z.number(),
  trips: z.number(),
  recipients: z.number(),
});
const tripListSchema = z.array(tripSchema);
type Announcement = z.output<typeof announcementSchema>;
type Draft = Pick<
  Announcement,
  'title' | 'body' | 'severity' | 'audience' | 'serviceIds' | 'tripIds' | 'expiresAt'
>;

export function Announcements() {
  const { session, request } = useIdentity();
  const [search, setSearch] = useSearchParams();
  const selected = search.get('notice');
  const admin = session?.principal.roles.includes('admin') ?? false;
  const canManage =
    admin || !!session?.principal.scope.capabilities.includes('announcements.manage');
  const [manage, setManage] = useState(false);
  const [cursor, setCursor] = useState('');
  const [compose, setCompose] = useState(false);
  const [draft, setDraft] = useState<Announcement>();
  const notices = useResource(
    listPath('/announcements', cursor, new URLSearchParams(manage ? { manage: 'true' } : {})),
    noticesSchema,
    60_000,
  );
  const focused = useResource(
    selected && /^[a-f0-9]{24}$/.test(selected) ? `/announcements/${selected}` : null,
    announcementSchema,
  );
  const action = useAction();
  const rows = [...(notices.data ?? [])].sort((a, b) => Number(b.pinned) - Number(a.pinned));

  function change(item: Announcement, kind: 'retract' | 'pin' | 'publish') {
    if (kind === 'retract' && !window.confirm(`Retract “${item.title}”?`)) return;
    void action.run(
      async () => {
        await request(
          `/announcements/${item.id}/${kind}`,
          announcementSchema,
          json('POST', kind === 'pin' ? { pinned: !item.pinned } : {}),
        );
        notices.reload();
        focused.reload();
      },
      kind === 'pin'
        ? item.pinned
          ? 'Announcement unpinned.'
          : 'Announcement pinned.'
        : kind === 'retract'
        ? 'Announcement retracted.'
        : 'Announcement published.',
    );
  }

  function render(item: Announcement, focus = false) {
    const canEdit =
      manage &&
      canManage &&
      (admin || item.serviceIds.every((id) => session?.principal.scope.serviceIds.includes(id)));
    return (
      <article className={`announcement ${focus ? 'focused' : ''}`} key={item.id}>
        <div className="inline">
          {item.pinned && <Tag tone="green">Pinned</Tag>}
          <Tag
            tone={
              item.severity === 'critical'
                ? 'red'
                : item.severity === 'warning'
                ? 'amber'
                : 'neutral'
            }
          >
            {label(item.severity)}
          </Tag>
          {manage && <Tag>{label(item.status)}</Tag>}
        </div>
        <h3>{item.title}</h3>
        <p>{item.body}</p>
        <small className="muted">
          {dateLabel(item.effectiveAt, true)} · Expires {dateLabel(item.expiresAt, true)}
        </small>
        {canEdit && (
          <div className="action-row">
            {item.status === 'draft' && (
              <button
                className="button secondary"
                type="button"
                onClick={() => {
                  setDraft(item);
                  setCompose(true);
                }}
              >
                Edit draft
              </button>
            )}
            {item.status === 'published' && Date.parse(item.expiresAt) > Date.now() && (
              <>
                <button
                  className="button secondary"
                  type="button"
                  disabled={action.busy}
                  onClick={() => change(item, 'pin')}
                >
                  {item.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  className="button secondary"
                  type="button"
                  disabled={action.busy}
                  onClick={() => change(item, 'retract')}
                >
                  Retract
                </button>
              </>
            )}
            {item.status === 'published' && (
              <span className="muted">Saved to recipient inboxes</span>
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Service notices and changes from your transport team."
        actions={
          canManage && (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setDraft(undefined);
                setCompose(!compose);
              }}
            >
              {compose ? 'Close composer' : 'New announcement'}
            </button>
          )
        }
      />
      {compose && (
        <Composer
          key={draft?.id ?? 'new'}
          admin={admin}
          draft={draft}
          saved={() => {
            setCompose(false);
            setManage(true);
            setCursor('');
            notices.reload();
          }}
        />
      )}
      <Panel
        title={manage ? 'Manage announcements' : 'Active announcements'}
        actions={
          canManage && (
            <button
              className="button secondary"
              type="button"
              onClick={() => {
                setManage(!manage);
                setCursor('');
              }}
            >
              {manage ? 'View active notices' : 'Manage announcements'}
            </button>
          )
        }
      >
        <Feedback error={notices.error} loading={notices.loading} retry={notices.reload} />
        <Feedback error={action.error} notice={action.notice} />
        {selected && (
          <>
            <div className="action-row">
              <button className="text-button" type="button" onClick={() => setSearch({})}>
                Close selected notice
              </button>
            </div>
            <Feedback error={focused.error} loading={focused.loading} retry={focused.reload} />
            {focused.data && render(focused.data, true)}
          </>
        )}
        {rows.length ? (
          <div className="announcement-list">
            {rows.filter(({ id }) => id !== selected).map((item) => render(item))}
          </div>
        ) : (
          !notices.loading && !selected && <Blank title="No announcements available" />
        )}
        <Pager cursor={cursor} next={notices.meta?.nextCursor} move={setCursor} />
      </Panel>
    </>
  );
}

function Composer({
  admin,
  draft,
  saved,
}: {
  admin: boolean;
  draft?: Announcement;
  saved: () => void;
}) {
  const { request } = useIdentity();
  const options = useResource('/assignment-options', optionsSchema);
  const action = useAction();
  const [audience, setAudience] = useState<Announcement['audience']>(draft?.audience ?? 'services');
  const [tripService, setTripService] = useState(draft?.serviceIds[0] ?? '');
  const [date, setDate] = useState(localDay);
  const [direction, setDirection] = useState('morning');
  const [tripIds, setTripIds] = useState(draft?.tripIds ?? []);
  const [preview, setPreview] = useState<{
    payload: Draft;
    result: z.output<typeof audienceSchema>;
  }>();
  const query = new URLSearchParams({ serviceId: tripService, date, direction });
  const trips = useResource(
    audience === 'trips' && tripService && date ? `/announcements/trip-options?${query}` : null,
    tripListSchema,
  );
  const defaultExpiry = localDay();
  return (
    <Panel title={draft ? 'Edit announcement draft' : 'Compose announcement'}>
      <Feedback error={options.error} loading={options.loading} retry={options.reload} />
      {options.data?.connected === false && <Blank title="Transport audiences are unavailable" />}
      {options.data?.connected && (
        <form
          className="form-grid"
          onChange={() => setPreview(undefined)}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const submit = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
            const payload: Draft = {
              title: String(fields.get('title')),
              body: String(fields.get('body')),
              severity: fields.get('severity') as Draft['severity'],
              audience,
              serviceIds: audience === 'services' ? fields.getAll('services').map(String) : [],
              tripIds: audience === 'trips' ? tripIds : [],
              expiresAt: new Date(`${fields.get('expiry')}:00+05:30`).toISOString(),
            };
            void action.run(
              async () => {
                if (submit === 'draft') {
                  await request(
                    draft ? `/announcements/${draft.id}` : '/announcements',
                    announcementSchema,
                    json(draft ? 'PATCH' : 'POST', draft ? payload : { ...payload, draft: true }),
                  );
                  saved();
                  return;
                }
                const result = await request(
                  '/announcements/preview',
                  audienceSchema,
                  json('POST', payload),
                );
                setPreview({ payload, result: result.data });
              },
              submit === 'draft' ? 'Draft saved.' : undefined,
            );
          }}
        >
          <Field label="Title" wide>
            <input
              name="title"
              minLength={3}
              maxLength={100}
              defaultValue={draft?.title}
              required
            />
          </Field>
          <Field label="Message" wide>
            <textarea
              name="body"
              rows={4}
              minLength={3}
              maxLength={2400}
              defaultValue={draft?.body}
              required
            />
          </Field>
          <Field label="Severity">
            <select name="severity" defaultValue={draft?.severity ?? 'info'}>
              <option value="info">Information</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
          </Field>
          <Field label="Expires (India time)">
            <input
              type="datetime-local"
              name="expiry"
              required
              defaultValue={
                draft
                  ? new Date(Date.parse(draft.expiresAt) + 330 * 60_000).toISOString().slice(0, 16)
                  : `${defaultExpiry}T23:59`
              }
            />
          </Field>
          <Field label="Audience">
            <select
              value={audience}
              onChange={(event) => setAudience(event.target.value as Draft['audience'])}
            >
              <option value="services">Selected services</option>
              <option value="trips">Selected journeys</option>
              {admin && <option value="fleet">Entire fleet</option>}
            </select>
          </Field>
          {audience === 'services' && (
            <fieldset className="wide inline-checks">
              <legend>Services</legend>
              {options.data.services.map((service) => (
                <label key={service.id} className="checkbox">
                  <input
                    type="checkbox"
                    name="services"
                    value={service.id}
                    defaultChecked={draft?.serviceIds.includes(service.id)}
                  />
                  {service.name}
                </label>
              ))}
            </fieldset>
          )}
          {audience === 'trips' && (
            <>
              <Field label="Journey service">
                <select
                  value={tripService}
                  onChange={(event) => setTripService(event.target.value)}
                >
                  <option value="">Select a service</option>
                  {options.data.services.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Journey date">
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </Field>
              <Field label="Direction">
                <select value={direction} onChange={(event) => setDirection(event.target.value)}>
                  <option value="morning">Morning</option>
                  <option value="evening">Evening</option>
                </select>
              </Field>
              <fieldset className="wide inline-checks">
                <legend>Journeys ({tripIds.length} selected)</legend>
                <Feedback error={trips.error} loading={trips.loading} retry={trips.reload} />
                {trips.data?.length
                  ? trips.data.map((trip) => (
                      <label className="checkbox" key={trip.id}>
                        <input
                          type="checkbox"
                          checked={tripIds.includes(trip.id)}
                          onChange={(event) =>
                            setTripIds(
                              event.target.checked
                                ? [...tripIds, trip.id]
                                : tripIds.filter((id) => id !== trip.id),
                            )
                          }
                        />
                        {dateLabel(trip.serviceDate)} · {timeLabel(trip.plannedStartAt)} ·{' '}
                        {label(trip.status)}
                      </label>
                    ))
                  : !trips.loading && (
                      <span className="muted">Choose a service and date to find journeys.</span>
                    )}
                {tripIds.length > 0 && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setTripIds([]);
                      setPreview(undefined);
                    }}
                  >
                    Clear selected journeys
                  </button>
                )}
              </fieldset>
            </>
          )}
          <div className="wide action-row">
            <button className="button secondary" value="draft" disabled={action.busy}>
              Save draft
            </button>
            <button className="button primary" value="preview" disabled={action.busy}>
              Preview audience
            </button>
          </div>
        </form>
      )}
      <Feedback error={action.error} notice={action.notice} />
      {preview && (
        <section className="pane-inset">
          <h3>{preview.payload.title}</h3>
          <p>{preview.payload.body}</p>
          <p>
            {preview.result.recipients} eligible recipients across {preview.result.services}{' '}
            services.
          </p>
          <button
            className="button primary"
            type="button"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                if (draft) {
                  await request(
                    `/announcements/${draft.id}`,
                    announcementSchema,
                    json('PATCH', preview.payload),
                  );
                  await request(
                    `/announcements/${draft.id}/publish`,
                    announcementSchema,
                    json('POST'),
                  );
                } else
                  await request(
                    '/announcements',
                    announcementSchema,
                    json('POST', preview.payload),
                  );
                saved();
              }, 'Announcement published.')
            }
          >
            Publish announcement
          </button>
        </section>
      )}
    </Panel>
  );
}
