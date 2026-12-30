import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { z } from 'zod';
import {
  entityIdSchema,
  locationStateSchema,
  routeLineSchema,
  stopPointSchema,
  tripStatusSchema,
} from '@busync/contracts';
import { Blank, Feedback, PageHeader, useAction, useResource } from '../../components/workspace';
import { identityError, json, useIdentity, type ApiPath } from '../identity/session';
import { ManifestPanel, manifestSchema } from '../leave/manifest';
import { ApiClientError } from '../../lib/api-client';
import { RouteMap } from './map';
import { useTripEvents } from './live';

const position = z.tuple([z.number(), z.number()]);
const tripSchema = z.object({
  id: entityIdSchema,
  serviceDate: z.string(),
  direction: z.string(),
  status: tripStatusSchema,
  plannedStartAt: z.string(),
  route: z.object({
    geometry: routeLineSchema,
    stops: z.array(z.object({ name: z.string(), point: stopPointSchema })),
  }),
  stops: z.record(z.string(), z.object({ state: z.string() })),
});
const trackSchema = z.object({
  state: locationStateSchema,
  point: z
    .object({ coordinates: position, capturedAt: z.string(), receivedAt: z.string() })
    .nullable(),
  nextStop: z.number().nullable(),
  eta: z
    .object({
      confidence: z.string(),
      scheduledAt: z.string(),
      earliestAt: z.string().optional(),
      latestAt: z.string().optional(),
    })
    .nullable(),
  offRoute: z.boolean(),
});
const trailSchema = z.array(z.object({ coordinates: position }));
const incidentsSchema = z.array(
  z.object({
    id: entityIdSchema,
    kind: z.string(),
    status: z.string(),
    delayMinutes: z.number().optional(),
  }),
);
const fleetSchema = z.array(
  z.object({
    trip: tripSchema,
    location: trackSchema,
    incidents: z.number(),
    delayed: z.boolean(),
  }),
);
type Trip = z.infer<typeof tripSchema>;
type Track = z.infer<typeof trackSchema>;

const statusLabel = (state: string) => state.replaceAll('_', ' ');
const time = (value: string) =>
  new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(value)) + ' IST';

export function TripCard({ trip, base, track }: { trip: Trip; base: string; track?: Track }) {
  return (
    <article className="panel">
      <h2>
        <Link to={base + '/' + trip.id}>
          {trip.direction === 'morning' ? 'Morning journey' : 'Evening journey'}
        </Link>
      </h2>
      <p>
        {trip.serviceDate} · {time(trip.plannedStartAt)} · {statusLabel(trip.status)}
      </p>
      <p>{trip.route.stops.map((stop) => stop.name).join(' → ')}</p>
      {track && (
        <p>
          Location {statusLabel(track.state)}
          {track.point && ' · ' + time(track.point.capturedAt)}
        </p>
      )}
    </article>
  );
}

export function TransportJourneys({ operations = false }: { operations?: boolean }) {
  const { session, request } = useIdentity();
  const [items, setItems] = useState<Trip[]>([]);
  const [fleet, setFleet] = useState<z.infer<typeof fleetSchema>>([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [incidentFilter, setIncidentFilter] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [date, setDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(),
  );
  const enabled = Boolean(session);
  const admin = session?.principal.roles.includes('admin');
  const base = operations ? (admin ? '/admin/transport' : '/staff/transport') : '/student/track';
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let interval = 45_000;
    const controller = new AbortController();
    async function refresh() {
      try {
        if (!document.hidden) {
          const filter = new URLSearchParams({
            limit: '30',
            ...(date && { date }),
            ...(status && { status }),
          });
          if (operations) {
            const payload = await request(`/ops/fleet?${filter}`, fleetSchema, {
              signal: controller.signal,
            });
            if (!alive) return;
            setFleet(payload.data);
          } else {
            const payload = await request(`/trips?${filter}`, z.array(tripSchema), {
              signal: controller.signal,
            });
            if (!alive) return;
            setItems(payload.data);
          }
          setError('');
          setLoaded(true);
          interval = 45_000;
        }
      } catch (failure) {
        if (alive) setError(identityError(failure));
        interval = Math.min(interval * 2, 180_000);
      } finally {
        if (alive) timer = setTimeout(refresh, interval);
      }
    }
    void refresh();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, request, date, status, operations]);
  const visibleFleet = fleet.filter(
    (row) =>
      (!locationFilter || row.location.state === locationFilter) &&
      (!incidentFilter || (incidentFilter === 'delay' ? row.delayed : row.incidents > 0)),
  );
  const markers = visibleFleet.flatMap(({ location }) =>
    location.point ? [{ point: location.point.coordinates, state: location.state }] : [],
  );

  return (
    <>
      <PageHeader title={operations ? 'Fleet operations' : 'Track my bus'} />
      {operations && (
        <p>
          <Link to={base + '/setup'}>Transport setup</Link>
          {admin && (
            <>
              {' '}
              · <Link to={base + '/health'}>Operations health</Link>
            </>
          )}
        </p>
      )}
      <div className="panel">
        <label>
          Service date{' '}
          <input
            type="date"
            value={date}
            onChange={(event) => {
              setItems([]);
              setFleet([]);
              setLoaded(false);
              setDate(event.target.value);
            }}
          />
        </label>
        {operations && (
          <label>
            {' '}
            Trip status{' '}
            <select
              value={status}
              onChange={(event) => {
                setItems([]);
                setFleet([]);
                setLoaded(false);
                setStatus(event.target.value);
              }}
            >
              <option value="">All statuses</option>
              {tripStatusSchema.options.map((value) => (
                <option value={value} key={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {operations && (
        <section className="panel">
          <label>
            GPS state{' '}
            <select
              value={locationFilter}
              onChange={(event) => setLocationFilter(event.target.value)}
            >
              <option value="">Any state</option>
              {locationStateSchema.options.map((state) => (
                <option key={state} value={state}>
                  {statusLabel(state)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {' '}
            Disruptions{' '}
            <select
              value={incidentFilter}
              onChange={(event) => setIncidentFilter(event.target.value)}
            >
              <option value="">All trips</option>
              <option value="open">Unresolved incidents</option>
              <option value="delay">Delayed trips</option>
            </select>
          </label>
          {markers.length > 0 && <RouteMap route={[]} vehicles={markers} />}
        </section>
      )}
      <Feedback error={error} />
      {!loaded && !error && <p role="status">Loading journeys…</p>}
      {loaded && !(operations ? visibleFleet.length : items.length) && (
        <Blank title="No journeys for this selection" />
      )}
      {operations
        ? visibleFleet.map((row) => (
            <TripCard key={row.trip.id} trip={row.trip} base={base} track={row.location} />
          ))
        : items.map((trip) => <TripCard key={trip.id} trip={trip} base={base} />)}
    </>
  );
}

function TripManifest({ trip }: { trip: Trip }) {
  const [stop, setStop] = useState('');
  const path = `/trips/${trip.id}/manifest` as const;
  const resource = useResource(
    stop ? `${path}?stopId=${encodeURIComponent(stop)}` : path,
    manifestSchema,
  );
  return (
    <section className="panel">
      <h2>Passenger manifest</h2>
      <Feedback error={resource.error} />
      {resource.data && (
        <ManifestPanel
          data={resource.data}
          refreshing={resource.reload}
          stop={stop}
          setStop={setStop}
          stops={trip.route.stops.map((item, index) => ({
            id: resource.data!.trip.stopIds[index]!,
            name: item.name,
          }))}
        />
      )}
    </section>
  );
}

export function TransportTrip({ operations = false }: { operations?: boolean }) {
  const { tripId } = useParams();
  const { request, session } = useIdentity();
  const action = useAction();
  const [trip, setTrip] = useState<Trip>();
  const [track, setTrack] = useState<Track>();
  const [trail, setTrail] = useState<z.infer<typeof trailSchema>>([]);
  const [incidents, setIncidents] = useState<z.infer<typeof incidentsSchema>>([]);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [vehicleId, setVehicle] = useState('');
  const [delayMinutes, setDelay] = useState(10);
  const [refresh, reload] = useState(0);
  const reconcile = useCallback(() => reload((value) => value + 1), []);
  useTripEvents(tripId, session?.accessToken, reconcile);
  useEffect(() => {
    if (!entityIdSchema.safeParse(tripId).success) return;
    const path = `/trips/${tripId}` as const;
    const controller = new AbortController();
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let interval = 45_000;
    async function load() {
      try {
        if (!document.hidden) {
          const options = { signal: controller.signal };
          const [journey, point, history, disruptions] = await Promise.all([
            request(path, tripSchema, options),
            request(`${path}/location`, trackSchema, options),
            request(`${path}/trail`, trailSchema, options),
            request(`${path}/disruptions`, incidentsSchema, options),
          ]);
          if (!alive) return;
          setTrip(journey.data);
          setTrack(point.data);
          setTrail(history.data);
          setIncidents(disruptions.data);
          setError('');
          interval = 45_000;
        }
      } catch (failure) {
        if (!alive) return;
        setError(identityError(failure));
        if (failure instanceof ApiClientError && [401, 403, 404].includes(failure.status)) {
          setTrip(undefined);
          setTrack(undefined);
          setTrail([]);
        } else setTrack((previous) => previous && { ...previous, state: 'offline' });
        interval = Math.min(180_000, interval * 2);
      } finally {
        if (alive) timer = setTimeout(load, interval);
      }
    }
    void load();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [tripId, request, refresh]);
  const command = (path: ApiPath, method: string, input: object) =>
    void action.run(async () => {
      await request(path, z.unknown(), json(method, input));
      reload((value) => value + 1);
    });
  if (!entityIdSchema.safeParse(tripId).success) return <Blank title="Unknown journey" />;
  if (!trip || trip.id !== tripId || !track)
    return error ? <Feedback error={error} /> : <p role="status">Loading journey…</p>;
  const path = `/trips/${trip.id}` as const;
  return (
    <>
      <PageHeader
        title={trip.direction === 'morning' ? 'Morning journey' : 'Evening journey'}
        description={`${trip.serviceDate} · ${time(trip.plannedStartAt)} · ${statusLabel(
          trip.status,
        )}`}
      />
      <Feedback error={error} />
      <section className="panel">
        <h2>Bus location</h2>
        <p role="status">
          Location {statusLabel(track.state)}
          {track.point && ` · Fix at ${time(track.point.capturedAt)}`}
        </p>
        {track.offRoute && <p>Bus appears off the planned route.</p>}
        <RouteMap
          route={trip.route.geometry.coordinates}
          trail={trail.map((row) => row.coordinates)}
          stops={trip.route.stops.map((stop) => stop.point.coordinates)}
          bus={track.point?.coordinates}
        />
        <h2>Stops</h2>
        <ol>
          {trip.route.stops.map((stop, index) => (
            <li key={index}>
              {stop.name}
              {trip.stops[index + 1] && ' · ' + trip.stops[index + 1]!.state}
              {track.nextStop === index + 1 &&
                track.eta &&
                (track.eta.earliestAt && track.eta.latestAt
                  ? ` · Estimated ${time(track.eta.earliestAt)} – ${time(track.eta.latestAt)}`
                  : ` · Scheduled ${time(track.eta.scheduledAt)}`)}
              {operations && trip.status === 'in_progress' && (
                <>
                  <button
                    type="button"
                    disabled={!reason || action.busy}
                    onClick={() => command(`${path}/stops/${index + 1}/arrive`, 'POST', { reason })}
                  >
                    Mark arrived
                  </button>
                  <button
                    type="button"
                    disabled={!reason || action.busy}
                    onClick={() => command(`${path}/stops/${index + 1}/skip`, 'POST', { reason })}
                  >
                    Skip stop
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      </section>
      <section className="panel">
        <h2>Disruptions</h2>
        {incidents.length ? (
          <ul>
            {incidents.map((item) => (
              <li key={item.id}>
                {item.kind} · {item.status}
                {item.delayMinutes && ` · ${item.delayMinutes} min`}
                {operations && item.status !== 'resolved' && (
                  <button
                    disabled={!reason || action.busy}
                    onClick={() =>
                      command(`/disruptions/${item.id}`, 'PATCH', {
                        reason,
                        status: item.status === 'open' ? 'acknowledged' : 'resolved',
                      })
                    }
                  >
                    {item.status === 'open' ? 'Acknowledge' : 'Resolve'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>No disruptions recorded.</p>
        )}
      </section>
      {operations &&
        (session?.principal.roles.includes('admin') ||
          session?.principal.scope.capabilities.includes('attendance.manage')) && (
          <TripManifest trip={trip} />
        )}
      {operations && (
        <section className="panel">
          <h2>Trip actions</h2>
          <Feedback error={action.error} />
          <label>
            Reason <input value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div>
            {[
              ...(trip.status === 'scheduled' ? ['ready'] : []),
              ...(trip.status === 'in_progress' ? ['interrupt'] : []),
              ...(trip.status === 'interrupted' ? ['resume'] : []),
              ...(['scheduled', 'ready', 'interrupted'].includes(trip.status) ? ['cancel'] : []),
            ].map((name) => (
              <button
                key={name}
                className="button secondary"
                disabled={!reason || action.busy}
                onClick={() => command(`${path}/${name}`, 'POST', { reason })}
              >
                {statusLabel(name)}
              </button>
            ))}
          </div>
          {!['in_progress', 'completed', 'cancelled'].includes(trip.status) && (
            <p>
              <label>
                Substitute vehicle ID{' '}
                <input value={vehicleId} onChange={(event) => setVehicle(event.target.value)} />
              </label>
              <button
                disabled={!reason || !entityIdSchema.safeParse(vehicleId).success || action.busy}
                onClick={() => command(`${path}/assign-vehicle`, 'POST', { vehicleId, reason })}
              >
                Assign substitute
              </button>
            </p>
          )}
          {['ready', 'in_progress', 'interrupted'].includes(trip.status) && (
            <div>
              <label>
                Delay in minutes{' '}
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={delayMinutes}
                  onChange={(event) => setDelay(Number(event.target.value))}
                />
              </label>
              <button
                disabled={!reason || action.busy}
                onClick={() =>
                  command(`${path}/disruptions`, 'POST', { kind: 'delay', reason, delayMinutes })
                }
              >
                Report delay
              </button>
              <button
                disabled={!reason || action.busy}
                onClick={() =>
                  command(`${path}/disruptions`, 'POST', { kind: 'breakdown', reason })
                }
              >
                Report breakdown
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
