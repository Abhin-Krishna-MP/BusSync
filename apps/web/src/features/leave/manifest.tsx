import { manifestCountsSchema, manifestRowSchema } from '@busync/contracts';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  Feedback,
  Field,
  Metric,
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
import { optionsSchema, tripSchema } from '../people/data';

const resultSchema = z.object({ connected: z.boolean(), trips: z.array(tripSchema) });
export const manifestSchema = z.object({
  trip: tripSchema,
  finalized: z.boolean(),
  counts: manifestCountsSchema,
  rows: z.array(manifestRowSchema),
});

export function ManifestsPage() {
  const [params, setParams] = useSearchParams();
  const options = useResource('/assignment-options', optionsSchema);
  const [service, setService] = useState('');
  const [date, setDate] = useState(localDay);
  const [direction, setDirection] = useState('morning');
  const [stop, setStop] = useState('');
  const tripId = params.get('trip');
  const query = new URLSearchParams({ serviceId: service, date, direction });
  const trips = useResource(service && date ? `/trips-for-manifest?${query}` : null, resultSchema);
  const manifest = useResource(
    tripId && /^[a-f0-9]{24}$/.test(tripId)
      ? `/trips/${tripId}/manifest${stop ? `?stopId=${stop}` : ''}`
      : null,
    manifestSchema,
    45_000,
  );
  const trip = manifest.data?.trip;
  const resolvedService = options.data?.services.find(({ id }) => id === trip?.serviceId);
  return (
    <>
      <PageHeader
        title="Trip manifests"
        description="Review expected riders, non-travel reports, and confirmed boarding."
      />
      <Panel title="Find a journey">
        <Feedback error={options.error} loading={options.loading} retry={options.reload} />
        {options.data?.connected === false ? (
          <Blank title="Transport trips are unavailable" />
        ) : (
          <div className="form-grid manifest-trip-filters">
            <Field label="Service">
              <select
                value={service}
                onChange={(event) => {
                  setService(event.target.value);
                  setParams({});
                  setStop('');
                }}
              >
                <option value="">Select a service</option>
                {options.data?.services.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Service date">
              <input
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setParams({});
                  setStop('');
                }}
              />
            </Field>
            <Field label="Direction">
              <select
                value={direction}
                onChange={(event) => {
                  setDirection(event.target.value);
                  setParams({});
                  setStop('');
                }}
              >
                <option value="morning">Morning</option>
                <option value="evening">Evening</option>
              </select>
            </Field>
            <Field label="Journey">
              <select
                value={tripId && trips.data?.trips.some(({ id }) => id === tripId) ? tripId : ''}
                onChange={(event) => {
                  setParams(event.target.value ? { trip: event.target.value } : {});
                  setStop('');
                }}
              >
                <option value="">Select a journey</option>
                {trips.data?.trips.map((row) => (
                  <option key={row.id} value={row.id}>
                    {timeLabel(row.plannedStartAt)} · {label(row.status)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <Feedback error={trips.error} loading={trips.loading} retry={trips.reload} />
        {trips.data?.trips.length === 0 && (
          <p className="muted">No journeys match this service, date, and direction.</p>
        )}
      </Panel>
      <Feedback error={manifest.error} loading={manifest.loading} retry={manifest.reload} />
      {manifest.data && trip && (
        <ManifestPanel
          key={trip.id}
          data={manifest.data}
          refreshing={manifest.reload}
          stop={stop}
          setStop={setStop}
          service={resolvedService?.name}
          stops={resolvedService?.stops[trip.direction] ?? []}
        />
      )}
    </>
  );
}

export function ManifestPanel({
  data,
  refreshing,
  stop,
  setStop,
  service,
  stops,
}: {
  data: z.output<typeof manifestSchema>;
  refreshing: () => void;
  stop: string;
  setStop: (stop: string) => void;
  service?: string;
  stops: { id: string; name: string }[];
}) {
  const { request, session } = useIdentity();
  const action = useAction();
  const [edit, setEdit] = useState<{ id: string; kind: 'boarding' | 'leave' }>();
  const { trip, rows, counts, finalized } = data;
  const allowBoarding =
    session?.principal.roles.includes('admin') ||
    session?.principal.scope.capabilities.includes('attendance.manage');
  const allowLeave =
    session?.principal.roles.includes('admin') ||
    session?.principal.scope.capabilities.includes('leave.manage');
  return (
    <>
      <div className="metrics-grid manifest-metrics">
        <Metric label="Expected" value={counts.expected} />
        <Metric label="Not travelling" value={counts.notTravelling} />
        <Metric label="Boarded" value={counts.boarded} />
        <Metric label="Unconfirmed" value={counts.unconfirmed} />
        <Metric label="Not boarded" value={counts.notBoarded} />
      </div>
      <Panel
        title={`${service ?? label(trip.direction)} · ${dateLabel(trip.serviceDate)}`}
        actions={
          <Tag tone={finalized ? 'neutral' : 'green'}>
            {finalized ? 'Finalized' : label(trip.status)}
          </Tag>
        }
      >
        <div className="form-grid narrow">
          <Field label="Filter by stop">
            <select value={stop} onChange={(event) => setStop(event.target.value)}>
              <option value="">All stops</option>
              {trip.stopIds.map((id) => (
                <option key={id} value={id}>
                  {stops.find((item) => item.id === id)?.name ?? id}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Feedback error={action.error} notice={action.notice} />
        {rows.length ? (
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Student
                  </th>
                  <th role="columnheader" scope="col">
                    Stop
                  </th>
                  <th role="columnheader" scope="col">
                    Travel intent
                  </th>
                  <th role="columnheader" scope="col">
                    Boarding
                  </th>
                  <th role="columnheader" scope="col">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {rows.map((row) => (
                  <tr role="row" key={row.studentId}>
                    <td role="cell">
                      <strong>{row.name}</strong>
                    </td>
                    <td role="cell" data-label="Stop">
                      {stops.find(({ id }) => id === row.stopId)?.name ?? row.stopId}
                    </td>
                    <td role="cell" data-label="Travel intent">
                      <Tag tone={row.leaveState === 'expected' ? 'green' : 'amber'}>
                        {label(row.leaveState)}
                      </Tag>
                    </td>
                    <td role="cell" data-label="Boarding">
                      <Tag tone={row.boardingState === 'boarded' ? 'green' : 'neutral'}>
                        {label(row.boardingState)}
                      </Tag>
                    </td>
                    <td role="cell" data-label="Actions">
                      {!finalized &&
                        (edit?.id === row.studentId ? (
                          <form
                            className="stack compact-form"
                            onSubmit={(event) => {
                              event.preventDefault();
                              const fields = new FormData(event.currentTarget);
                              const reason = String(fields.get('reason') ?? '');
                              void action.run(async () => {
                                if (edit.kind === 'boarding') {
                                  await request(
                                    `/trips/${trip.id}/manifest/${row.studentId}`,
                                    z.unknown(),
                                    json('PATCH', {
                                      version: row.version,
                                      boardingState: fields.get('state'),
                                      ...(reason && { reason }),
                                    }),
                                  );
                                } else
                                  await request(
                                    `/trips/${trip.id}/leaves/${row.studentId}`,
                                    z.unknown(),
                                    json('PATCH', { state: fields.get('state'), reason }),
                                  );
                                refreshing();
                                setEdit(undefined);
                              }, 'Manifest updated.');
                            }}
                          >
                            <Field
                              label={edit.kind === 'boarding' ? 'Boarding status' : 'Travel intent'}
                            >
                              {edit.kind === 'boarding' ? (
                                <select
                                  name="state"
                                  defaultValue={
                                    row.boardingState === 'unconfirmed'
                                      ? 'boarded'
                                      : row.boardingState
                                  }
                                >
                                  <option value="boarded">Boarded</option>
                                  <option value="not_boarded">Not boarded</option>
                                </select>
                              ) : (
                                <select name="state" defaultValue={row.leaveState}>
                                  <option value="expected">Expected</option>
                                  <option value="not_travelling">Not travelling</option>
                                </select>
                              )}
                            </Field>
                            <Field label="Correction reason">
                              <input
                                name="reason"
                                minLength={3}
                                maxLength={240}
                                required={
                                  edit.kind === 'leave' || row.boardingState !== 'unconfirmed'
                                }
                              />
                            </Field>
                            <div className="action-row">
                              <button className="button primary" disabled={action.busy}>
                                Save
                              </button>
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => setEdit(undefined)}
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="action-row">
                            {allowBoarding &&
                              ['ready', 'in_progress', 'interrupted'].includes(trip.status) && (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setEdit({ id: row.studentId, kind: 'boarding' })}
                                >
                                  Boarding
                                </button>
                              )}
                            {allowLeave && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => setEdit({ id: row.studentId, kind: 'leave' })}
                              >
                                Correct leave
                              </button>
                            )}
                          </div>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Blank title="No riders for this stop selection" />
        )}
      </Panel>
    </>
  );
}
