import { useState, type FormEvent } from 'react';
import { z } from 'zod';
import { routeLineSchema } from '@busync/contracts';
import { Feedback, PageHeader, useAction } from '../../components/workspace';
import { json, useIdentity, type ApiPath } from '../identity/session';
import { RouteMap } from './map';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format();
const setup = {
  vehicles: { title: 'Vehicles', sample: { registration: '', capacity: 40, status: 'available' } },
  services: { title: 'Services', sample: { code: '', name: '' } },
  stops: { title: 'Stops', sample: { name: '', point: { type: 'Point', coordinates: [76, 10] } } },
  'route-versions': {
    title: 'Directional routes',
    sample: {
      direction: 'morning',
      effectiveFrom: today(),
      geometry: {
        type: 'LineString',
        coordinates: [
          [76, 10],
          [76.01, 10.01],
        ],
      },
      stops: [
        { stopId: '', offsetMinutes: 0, radiusMetres: 80 },
        { stopId: '', offsetMinutes: 15, radiusMetres: 80 },
      ],
    },
  },
  schedules: {
    title: 'Schedules',
    sample: {
      serviceId: '',
      direction: 'morning',
      startTime: '07:30',
      durationMinutes: 60,
      weekdays: [1, 2, 3, 4, 5],
      effectiveFrom: today(),
      driverId: '',
      vehicleId: '',
    },
  },
  'calendar-exceptions': {
    title: 'Calendar exceptions',
    sample: { scheduleId: '', date: today(), cancelled: true },
  },
} as const;
type Category = keyof typeof setup;
const rowsSchema = z.array(z.object({ id: z.string() }).passthrough());
const code = (value: unknown) => JSON.stringify(value, null, 2);

export function TransportSetup() {
  const { session, request } = useIdentity();
  const action = useAction();
  const admin = session?.principal.roles.includes('admin');
  const categories: Category[] = admin
    ? ['vehicles', 'services', 'stops', 'route-versions', 'schedules', 'calendar-exceptions']
    : ['route-versions', 'schedules', 'calendar-exceptions'];
  const [category, setCategory] = useState<Category>(admin ? 'vehicles' : 'route-versions');
  const [body, setBody] = useState(code(setup[category].sample));
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [output, setOutput] = useState<unknown>(null);
  const [cursor, setCursor] = useState<string>();
  const [preview, setPreview] = useState<z.output<typeof routeLineSchema>>();
  function editGeometry(coordinates: z.output<typeof routeLineSchema>['coordinates']) {
    void action.run(async () => {
      const geometry = routeLineSchema.parse({ type: 'LineString', coordinates });
      const draft = z.record(z.string(), z.unknown()).parse(JSON.parse(body));
      setBody(code({ ...draft, geometry }));
      setPreview(geometry);
    });
  }
  const [date, setDate] = useState(today);
  const [operation, setOperation] = useState('create');
  const path = `/${category}` as const;
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      let pathToSave: ApiPath = path;
      let method = 'POST';
      let payload: unknown = { reason };
      switch (operation) {
        case 'archive':
        case 'publish':
          pathToSave = `${path}/${target}/${operation}`;
          break;
        case 'generate':
          pathToSave = '/trips/generate';
          payload = { scheduleId: target, date };
          break;
        default: {
          const record: unknown = JSON.parse(body);
          if (operation === 'update') {
            method = 'PATCH';
            pathToSave = `${path}/${target}`;
          } else if (category === 'route-versions') {
            pathToSave =
              operation === 'detour'
                ? `/trips/${target}/route-override`
                : `/services/${target}/route-versions`;
          }
          payload =
            category === 'calendar-exceptions'
              ? { ...(record as object), reason }
              : { record, reason };
        }
      }
      setOutput((await request(pathToSave, z.unknown(), json(method, payload))).data);
    });
  }
  const needsId = category === 'route-versions' || operation !== 'create';
  return (
    <>
      <PageHeader title="Transport setup" />
      <section className="panel">
        <label>
          Records{' '}
          <select
            value={category}
            onChange={(event) => {
              const key = event.target.value as Category;
              setCategory(key);
              setBody(code(setup[key].sample));
              setOperation('create');
              setOutput(null);
              setPreview(undefined);
              setCursor(undefined);
              setTarget('');
            }}
          >
            {categories.map((key) => (
              <option key={key} value={key}>
                {setup[key].title}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button secondary"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const page = await request(path, rowsSchema);
              setOutput(page.data);
              setCursor(
                typeof page.meta?.nextCursor === 'string' ? page.meta.nextCursor : undefined,
              );
            })
          }
        >
          List records
        </button>
        {cursor && (
          <button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                const page = await request(`${path}?cursor=${cursor}`, rowsSchema);
                setOutput(page.data);
                setCursor(
                  typeof page.meta?.nextCursor === 'string' ? page.meta.nextCursor : undefined,
                );
              })
            }
          >
            Next page
          </button>
        )}
        <form className="stack" onSubmit={submit}>
          <label>
            Action{' '}
            <select value={operation} onChange={(event) => setOperation(event.target.value)}>
              <option value="create">Create</option>
              {['vehicles', 'services', 'schedules'].includes(category) && (
                <option value="update">Update</option>
              )}
              {['vehicles', 'services'].includes(category) && (
                <option value="archive">Archive</option>
              )}
              {category === 'route-versions' && (
                <>
                  <option value="publish">Publish version</option>
                  <option value="detour">Apply reviewed trip detour</option>
                </>
              )}
              {category === 'schedules' && <option value="generate">Generate trip</option>}
            </select>
          </label>
          {needsId && (
            <label>
              {category === 'route-versions' && operation === 'create'
                ? 'Service ID'
                : operation === 'detour'
                ? 'Trip ID'
                : 'Record ID'}
              <input
                required
                value={target}
                pattern="[a-f0-9]{24}"
                onChange={(event) => setTarget(event.target.value)}
              />
            </label>
          )}
          {operation === 'generate' && (
            <label>
              Service date{' '}
              <input
                required
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
          )}
          {['create', 'update', 'detour'].includes(operation) && (
            <label>
              Record fields (JSON)
              <textarea
                required
                rows={12}
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                  setPreview(undefined);
                }}
              />
            </label>
          )}
          {operation !== 'generate' && (
            <label>
              Reason{' '}
              <input required value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          )}
          <div>
            <button className="button" disabled={action.busy}>
              Save
            </button>
            {category === 'route-versions' && ['create', 'detour'].includes(operation) && (
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  void action.run(async () => {
                    const draft = z.object({ geometry: routeLineSchema }).parse(JSON.parse(body));
                    setPreview(draft.geometry);
                  })
                }
              >
                Preview geometry
              </button>
            )}
          </div>
        </form>
        <Feedback error={action.error} />
        {preview && (
          <section aria-label="Route geometry editor">
            <h2>Route preview</h2>
            <RouteMap route={preview.coordinates} />
            <ol>
              {preview.coordinates.map(([longitude, latitude], index, coordinates) => (
                <li key={index}>
                  <label>
                    Longitude{' '}
                    <input
                      key={longitude}
                      type="number"
                      min={-180}
                      max={180}
                      step="any"
                      defaultValue={longitude}
                      onBlur={(event) => {
                        if (!event.target.value || !event.target.validity.valid) return;
                        editGeometry(
                          coordinates.map((point, position) =>
                            position === index ? [Number(event.target.value), point[1]] : point,
                          ),
                        );
                      }}
                    />
                  </label>
                  <label>
                    Latitude{' '}
                    <input
                      key={latitude}
                      type="number"
                      min={-90}
                      max={90}
                      step="any"
                      defaultValue={latitude}
                      onBlur={(event) => {
                        if (!event.target.value || !event.target.validity.valid) return;
                        editGeometry(
                          coordinates.map((point, position) =>
                            position === index ? [point[0], Number(event.target.value)] : point,
                          ),
                        );
                      }}
                    />
                  </label>
                  {index < coordinates.length - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = coordinates[index + 1]!;
                        const middle: [number, number] = [
                          (longitude + next[0]) / 2,
                          (latitude + next[1]) / 2,
                        ];
                        editGeometry([
                          ...coordinates.slice(0, index + 1),
                          middle,
                          ...coordinates.slice(index + 1),
                        ]);
                      }}
                    >
                      Insert after this point
                    </button>
                  )}
                  {coordinates.length > 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        editGeometry(coordinates.filter((_, position) => index !== position))
                      }
                    >
                      Remove point
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}
        {output !== null && (
          <pre tabIndex={0} style={{ overflow: 'auto', maxHeight: 420 }}>
            {code(output)}
          </pre>
        )}
      </section>
    </>
  );
}

export function TransportHealth() {
  const { request } = useIdentity();
  const action = useAction();
  const [health, setHealth] = useState<z.infer<typeof healthSchema>>();
  return (
    <>
      <PageHeader title="Operations health" />
      <section className="panel">
        <button
          className="button"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () =>
              setHealth((await request('/ops/health', healthSchema)).data),
            )
          }
        >
          Check health
        </button>
        <Feedback error={action.error} />
        {health && (
          <dl>
            <dt>Database</dt>
            <dd>{health.database}</dd>
            <dt>Active trips</dt>
            <dd>{health.active}</dd>
            <dt>Open incidents</dt>
            <dd>{health.incidents}</dd>
            <dt>Stored GPS samples</dt>
            <dd>{health.sampleCount}</dd>
            <dt>Pending events</dt>
            <dd>{health.outbox.pending}</dd>
            <dt>Retrying events</dt>
            <dd>{health.outbox.retrying}</dd>
          </dl>
        )}
      </section>
    </>
  );
}
const healthSchema = z.object({
  database: z.string(),
  active: z.number(),
  incidents: z.number(),
  sampleCount: z.number(),
  outbox: z.object({ pending: z.number(), retrying: z.number() }),
});
