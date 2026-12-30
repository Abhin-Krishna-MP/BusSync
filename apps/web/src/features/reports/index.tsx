import { manifestCountsSchema, tripStatusSchema } from '@busync/contracts';
import { useState } from 'react';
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
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { optionsSchema } from '../people/data';

const reportsSchema = z.object({
  connected: z.boolean(),
  rows: z.array(
    z.object({
      tripId: z.string(),
      service: z.string(),
      date: z.iso.date(),
      direction: z.string(),
      status: z.string(),
      counts: manifestCountsSchema.nullable(),
      delayMinutes: z.number().nullish(),
      locationState: z.string().nullish(),
      disruptionState: z.string().nullish(),
    }),
  ),
});
const exportSchema = z.object({ filename: z.string(), csv: z.string(), rows: z.number() });

export function Reports() {
  const today = localDay();
  const options = useResource('/assignment-options', optionsSchema);
  const { request } = useIdentity();
  const [filters, setFilters] = useState<Record<string, string>>({ from: today, to: today });
  const query = new URLSearchParams(filters);
  const report = useResource(`/reports/fleet?${query}`, reportsSchema);
  const action = useAction();
  return (
    <>
      <PageHeader
        title="Operations reports"
        description="Review scoped trip and attendance aggregates by service and date."
      />
      <Panel title="Report filters">
        <form
          className="form-grid"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setFilters(
              Object.fromEntries(
                [...data.entries()]
                  .filter(([, value]) => value !== '')
                  .map(([key, value]) => [key, String(value)]),
              ),
            );
          }}
        >
          <Field label="Start date">
            <input type="date" name="from" defaultValue={today} required />
          </Field>
          <Field label="End date">
            <input type="date" name="to" defaultValue={today} required />
          </Field>
          <Field label="Service">
            <select name="serviceId">
              <option value="">All services in scope</option>
              {options.data?.services.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Direction">
            <select name="direction">
              <option value="">Both directions</option>
              <option value="morning">Morning</option>
              <option value="evening">Evening</option>
            </select>
          </Field>
          <Field label="Trip status">
            <select name="status">
              <option value="">All statuses</option>
              {tripStatusSchema.options.map((status) => (
                <option key={status} value={status}>
                  {label(status)}
                </option>
              ))}
            </select>
          </Field>
          <div className="wide">
            <button className="button primary">Run report</button>
          </div>
        </form>
      </Panel>
      <Panel
        title="Trip summary"
        actions={
          <button
            className="button secondary"
            type="button"
            disabled={!report.data?.connected || action.busy}
            onClick={() =>
              void action.run(async () => {
                const { data } = await request(
                  '/reports/exports',
                  exportSchema,
                  json('POST', filters),
                );
                const url = URL.createObjectURL(
                  new Blob([data.csv], { type: 'text/csv;charset=utf-8' }),
                );
                const link = document.createElement('a');
                link.href = url;
                link.download = data.filename;
                link.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              }, 'Report exported.')
            }
          >
            Export CSV
          </button>
        }
      >
        <Feedback error={options.error} retry={options.reload} />
        <Feedback error={report.error} loading={report.loading} retry={report.reload} />
        <Feedback error={action.error} notice={action.notice} />
        {report.data?.rows.length ? (
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Journey
                  </th>
                  <th role="columnheader" scope="col">
                    Status
                  </th>
                  <th role="columnheader" scope="col">
                    Service updates
                  </th>
                  <th role="columnheader" scope="col">
                    Expected
                  </th>
                  <th role="columnheader" scope="col">
                    Non-travel
                  </th>
                  <th role="columnheader" scope="col">
                    Boarded
                  </th>
                  <th role="columnheader" scope="col">
                    Not boarded
                  </th>
                  <th role="columnheader" scope="col">
                    Unconfirmed
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {report.data.rows.map((row) => (
                  <tr role="row" key={row.tripId}>
                    <td role="cell">
                      <strong>{row.service}</strong>
                      <small>
                        {dateLabel(row.date)} · {label(row.direction)}
                      </small>
                    </td>
                    <td role="cell" data-label="Status">
                      <Tag>{label(row.status)}</Tag>
                    </td>
                    <td role="cell" data-label="Service updates">
                      {row.delayMinutes != null && <div>{row.delayMinutes} min reported delay</div>}
                      {row.locationState && <div>{label(row.locationState)}</div>}
                      {row.disruptionState && <div>Disruption {row.disruptionState}</div>}
                      {row.delayMinutes == null &&
                        !row.locationState &&
                        !row.disruptionState &&
                        '—'}
                    </td>
                    <td role="cell" data-label="Expected">
                      {row.counts?.expected ?? '—'}
                    </td>
                    <td role="cell" data-label="Non-travel">
                      {row.counts?.notTravelling ?? '—'}
                    </td>
                    <td role="cell" data-label="Boarded">
                      {row.counts?.boarded ?? '—'}
                    </td>
                    <td role="cell" data-label="Not boarded">
                      {row.counts?.notBoarded ?? '—'}
                    </td>
                    <td role="cell" data-label="Unconfirmed">
                      {row.counts?.unconfirmed ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">A dash indicates a missing manifest.</p>
          </div>
        ) : (
          !report.loading && (
            <Blank
              title={
                report.data?.connected === false
                  ? 'Transport reports are unavailable'
                  : 'No matching journeys'
              }
            />
          )
        )}
      </Panel>
    </>
  );
}
