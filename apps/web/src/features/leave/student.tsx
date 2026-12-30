import { leaveReportSchema, serviceDateSchema } from '@busync/contracts';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  dateLabel,
  Feedback,
  Field,
  label,
  listPath,
  localDay,
  PageHeader,
  Pager,
  Panel,
  Tag,
  timeLabel,
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { institutionSchema } from '../people/data';

const reportsSchema = z.array(leaveReportSchema);
const previewSchema = z.array(
  z.object({
    date: z.iso.date(),
    direction: z.string(),
    times: z.array(z.iso.datetime()),
    eligible: z.boolean(),
    assigned: z.boolean(),
  }),
);

export function StudentLeave() {
  const { request } = useIdentity();
  const [cursor, setCursor] = useState('');
  const history = useResource(listPath('/me/leave', cursor), reportsSchema);
  const institution = useResource('/institution', institutionSchema);
  const action = useAction();
  const historyAction = useAction();
  const [params] = useSearchParams();
  const requestedDate = serviceDateSchema.safeParse(params.get('date'));
  const today = localDay();
  const initialDate =
    requestedDate.success && requestedDate.data >= today ? requestedDate.data : today;
  const [from, setFrom] = useState(initialDate);
  const [to, setTo] = useState(initialDate);
  const [direction, setDirection] = useState(
    params.get('direction') === 'evening' ? 'evening' : 'morning',
  );
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<z.output<typeof previewSchema>>();
  const [editing, setEditing] = useState('');
  const payload = {
    from,
    to,
    directions: direction === 'both' ? ['morning', 'evening'] : [direction],
    ...(reason && { reasonCategory: reason }),
  };
  const cutoff = institution.data?.leaveCutoffMinutes;
  return (
    <>
      <PageHeader
        title="My leave"
        description="Tell your transport team which journeys you won’t take."
      />
      <Panel title="Report non-travel">
        {cutoff !== undefined && (
          <p className="muted">
            {cutoff
              ? `Send changes at least ${cutoff} minutes before the scheduled journey.`
              : 'Send changes before the scheduled journey starts.'}
          </p>
        )}
        <form
          className="form-grid leave-date-form"
          onSubmit={(event) => {
            event.preventDefault();
            setPreview(undefined);
            void action.run(async () => {
              const result = await request(
                '/me/leave/preview',
                previewSchema,
                json('POST', payload),
              );
              setPreview(result.data);
            });
          }}
        >
          <Field label="Start date">
            <input
              name="from"
              type="date"
              min={localDay()}
              required
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                if (event.target.value > to) setTo(event.target.value);
                setPreview(undefined);
              }}
            />
          </Field>
          <Field label="End date">
            <input
              type="date"
              min={from}
              value={to}
              required
              onChange={(event) => {
                setTo(event.target.value);
                setPreview(undefined);
              }}
            />
          </Field>
          <Field label="Journey">
            <select
              value={direction}
              onChange={(event) => {
                setDirection(event.target.value);
                setPreview(undefined);
              }}
            >
              <option value="both">Morning and evening</option>
              <option value="morning">Morning only</option>
              <option value="evening">Evening only</option>
            </select>
          </Field>
          <Field label="Reason (optional)">
            <select value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">Choose a reason</option>
              <option value="personal">Personal</option>
              <option value="academic">Academic</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <div className="wide action-row">
            <button className="button secondary" disabled={action.busy}>
              Check affected journeys
            </button>
            {preview?.length && preview.every(({ eligible }) => eligible) ? (
              <button
                type="button"
                className="button primary"
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const result = await request('/me/leave', reportsSchema, json('POST', payload));
                    setPreview(undefined);
                    setCursor('');
                    history.reload();
                    return result;
                  }, 'Non-travel saved and added to the trip manifest.')
                }
              >
                Confirm non-travel
              </button>
            ) : null}
          </div>
        </form>
        <Feedback error={action.error} notice={action.notice} />
        {preview && (
          <ul className="record-list">
            {preview.map((row) => (
              <li key={`${row.date}:${row.direction}`}>
                <div>
                  <strong>
                    {dateLabel(row.date)} · {label(row.direction)}
                  </strong>
                  <small>
                    {row.times.length
                      ? row.times.map(timeLabel).join(', ')
                      : row.assigned
                      ? 'No scheduled journey'
                      : 'No assignment'}
                  </small>
                </div>
                <Tag tone={row.eligible ? 'green' : 'amber'}>
                  {row.eligible ? 'Eligible' : 'Unavailable'}
                </Tag>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Leave history">
        <Feedback error={history.error} loading={history.loading} retry={history.reload} />
        <Feedback error={historyAction.error} notice={historyAction.notice} />
        {history.data?.length ? (
          <ul className="record-list">
            {history.data.map((row) => (
              <li key={row.id}>
                <div>
                  <strong>
                    {dateLabel(row.serviceDate)} · {label(row.direction)}
                  </strong>
                  <small>
                    {row.reasonCategory ? label(row.reasonCategory) : 'No reason provided'}
                  </small>
                </div>
                <Tag tone={row.state === 'expected' ? 'neutral' : 'green'}>
                  {row.state === 'expected' ? 'Cancelled' : 'Not travelling'}
                </Tag>
                {row.editable && row.state === 'not_travelling' && editing !== row.id && (
                  <div className="action-row">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setEditing(row.id)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      disabled={historyAction.busy}
                      onClick={() =>
                        void historyAction.run(async () => {
                          await request(
                            `/me/leave/${row.id}/cancel`,
                            leaveReportSchema,
                            json('POST'),
                          );
                          history.reload();
                        }, 'Leave report cancelled.')
                      }
                    >
                      Cancel report
                    </button>
                  </div>
                )}
                {editing === row.id && (
                  <form
                    className="action-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const value = new FormData(event.currentTarget).get('reasonCategory') || null;
                      void historyAction.run(async () => {
                        await request(
                          `/me/leave/${row.id}`,
                          leaveReportSchema,
                          json('PATCH', { reasonCategory: value }),
                        );
                        setEditing('');
                        history.reload();
                      }, 'Leave reason updated.');
                    }}
                  >
                    <Field label="Reason">
                      <select name="reasonCategory" defaultValue={row.reasonCategory ?? ''}>
                        <option value="">None</option>
                        <option value="personal">Personal</option>
                        <option value="academic">Academic</option>
                        <option value="other">Other</option>
                      </select>
                    </Field>
                    <button className="button primary" disabled={historyAction.busy}>
                      Save
                    </button>
                    <button type="button" className="text-button" onClick={() => setEditing('')}>
                      Close
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          !history.loading && <Blank title="No leave reports" />
        )}
        <Pager cursor={cursor} next={history.meta?.nextCursor} move={setCursor} />
      </Panel>
    </>
  );
}
