import { assignmentSchema, changeRequestSchema } from '@busync/contracts';
import { useState } from 'react';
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
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { Destination } from './destination';
import { optionsSchema } from './data';

const rowsSchema = z.array(assignmentSchema.extend({ studentName: z.string().optional() }));
const rosterSchema = z.array(
  z.object({ id: z.string(), name: z.string(), studentNumber: z.string().optional() }),
);
const requestsSchema = z.array(changeRequestSchema);
type Assignment = z.output<typeof rowsSchema>[number];

export function AssignmentsPage() {
  const { request } = useIdentity();
  const [cursor, setCursor] = useState('');
  const [requestCursor, setRequestCursor] = useState('');
  const [edit, setEdit] = useState<Assignment | 'new'>();
  const [decision, setDecision] = useState<string>();
  const [archive, setArchive] = useState<Assignment>();
  const [search, setSearch] = useState('');
  const options = useResource('/assignment-options', optionsSchema);
  const rosterQuery = new URLSearchParams({ limit: '100', ...(search && { search }) });
  const roster = useResource(`/assignment-roster?${rosterQuery}`, rosterSchema);
  const assignments = useResource(listPath('/assignments', cursor), rowsSchema);
  const changes = useResource(listPath('/change-requests', requestCursor), requestsSchema);
  const action = useAction();
  const decisions = useAction();
  function serviceName(id: string) {
    return options.data?.services.find((service) => service.id === id)?.name ?? id;
  }
  const previous = edit && edit !== 'new' ? edit : undefined;

  return (
    <>
      <PageHeader
        title="Student assignments"
        description="Manage direction-specific routes, stops, and change requests."
        actions={
          <button
            className="button primary"
            type="button"
            disabled={!options.data?.connected}
            onClick={() => setEdit(edit ? undefined : 'new')}
          >
            {edit ? 'Close form' : 'New assignment'}
          </button>
        }
      />
      <Feedback error={options.error} retry={options.reload} />
      {options.data?.connected === false && (
        <Feedback notice="Service and stop selection will be available when transport is connected." />
      )}
      <Feedback error={action.error} notice={action.notice} />
      {edit && options.data && (
        <Panel
          title={previous ? `Reassign ${previous.studentName ?? 'student'}` : 'New assignment'}
        >
          <Feedback error={roster.error} loading={roster.loading} retry={roster.reload} />
          {!previous && (
            <form
              className="directory-filter"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(String(new FormData(event.currentTarget).get('studentSearch') ?? ''));
              }}
            >
              <Field label="Find student">
                <input type="search" name="studentSearch" placeholder="Name, ID, or email" />
              </Field>
              <button type="submit" className="button secondary">
                Search students
              </button>
            </form>
          )}
          <form
            key={previous?.id ?? 'new'}
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const common = {
                serviceId: fields.get('serviceId'),
                stopId: fields.get('stopId'),
                direction: fields.get('direction'),
                activeFrom: fields.get('activeFrom'),
                ...(fields.get('activeTo') && { activeTo: fields.get('activeTo') }),
                reason: fields.get('reason'),
                acknowledgeCapacity: fields.has('capacity'),
              };
              void action.run(
                async () => {
                  await request(
                    previous ? `/assignments/${previous.id}/reassign` : '/assignments',
                    assignmentSchema,
                    json(
                      'POST',
                      previous ? common : { ...common, studentId: fields.get('studentId') },
                    ),
                  );
                  setEdit(undefined);
                  assignments.reload();
                },
                previous ? 'Student reassigned.' : 'Assignment created.',
              );
            }}
          >
            {!previous && (
              <Field label="Student">
                <select name="studentId" required>
                  <option value="">Select a student</option>
                  {roster.data?.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                      {user.studentNumber ? ` · ${user.studentNumber}` : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Destination
              services={options.data.services}
              initialDirection={previous?.direction}
              initialService={previous?.serviceId}
              initialStop={previous?.stopId}
              fixedDirection={!!previous}
            />
            <Field label="Effective from">
              <input
                type="date"
                min={localDay()}
                name="activeFrom"
                required
                defaultValue={localDay()}
              />
            </Field>
            <Field label="Effective until (optional)">
              <input type="date" min={localDay()} name="activeTo" />
            </Field>
            <Field wide label="Reason">
              <input name="reason" minLength={3} maxLength={240} required />
            </Field>
            <label className="checkbox wide">
              <input type="checkbox" name="capacity" /> I reviewed and acknowledge an applicable
              capacity warning.
            </label>
            <div className="wide">
              <button className="button primary" disabled={action.busy}>
                Save assignment
              </button>
            </div>
          </form>
        </Panel>
      )}
      {archive && (
        <Panel title={`Archive the assignment for ${archive.studentName ?? 'this student'}`}>
          <p className="muted">
            The assignment ends today. Past journeys remain in the student’s transport history.
          </p>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = new FormData(event.currentTarget).get('reason');
              void action.run(async () => {
                await request(
                  `/assignments/${archive.id}/archive`,
                  assignmentSchema,
                  json('POST', { reason }),
                );
                setArchive(undefined);
                assignments.reload();
                roster.reload();
              }, 'Assignment archived.');
            }}
          >
            <Field label="Archive reason" wide>
              <input name="reason" minLength={3} maxLength={240} required />
            </Field>
            <div className="wide action-row">
              <button className="button danger" disabled={action.busy}>
                Archive assignment
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => setArchive(undefined)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Panel>
      )}
      <Panel title="Assignment records">
        <Feedback
          error={assignments.error}
          loading={assignments.loading}
          retry={assignments.reload}
        />
        {assignments.data?.length ? (
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Student
                  </th>
                  <th role="columnheader" scope="col">
                    Service and stop
                  </th>
                  <th role="columnheader" scope="col">
                    Direction
                  </th>
                  <th role="columnheader" scope="col">
                    Effective period
                  </th>
                  <th role="columnheader" scope="col">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {assignments.data.map((row) => {
                  const stop = options.data?.services
                    .find(({ id }) => id === row.serviceId)
                    ?.stops[row.direction]?.find(({ id }) => id === row.stopId);
                  return (
                    <tr role="row" key={row.id}>
                      <td role="cell">
                        <strong>{row.studentName ?? row.studentId}</strong>
                      </td>
                      <td role="cell" data-label="Service and stop">
                        {serviceName(row.serviceId)}
                        <small>{stop?.name ?? 'Stop unavailable'}</small>
                      </td>
                      <td role="cell" data-label="Direction">
                        {label(row.direction)}
                      </td>
                      <td role="cell" data-label="Effective period">
                        {dateLabel(row.activeFrom)}
                        <small>
                          {row.archived || row.archivedAt
                            ? 'Archived'
                            : row.activeTo
                            ? `Through ${dateLabel(row.activeTo)}`
                            : 'Ongoing'}
                        </small>
                      </td>
                      <td role="cell" data-label="Actions">
                        {!row.archived &&
                          !row.archivedAt &&
                          (!row.activeTo || row.activeTo >= localDay()) && (
                            <div className="action-row">
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => {
                                  setEdit(row);
                                  window.scrollTo(0, 0);
                                }}
                              >
                                Reassign
                              </button>
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => {
                                  setArchive(row);
                                  window.scrollTo(0, 0);
                                }}
                              >
                                Archive
                              </button>
                            </div>
                          )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          !assignments.loading && <Blank title="No assignments in scope" />
        )}
        <Pager cursor={cursor} next={assignments.meta?.nextCursor} move={setCursor} />
      </Panel>
      <Panel title="Change requests">
        <Feedback error={changes.error} loading={changes.loading} retry={changes.reload} />
        <Feedback error={decisions.error} notice={decisions.notice} />
        {changes.data?.length ? (
          <ul className="record-list">
            {changes.data.map((row) => (
              <li key={row.id}>
                <div>
                  <strong>
                    {serviceName(row.serviceId)} · {label(row.direction)}
                  </strong>
                  <small>
                    {roster.data?.find(({ id }) => id === row.studentId)?.name ?? row.studentId} ·{' '}
                    {dateLabel(row.effectiveDate)}
                  </small>
                  {row.note && <small>{row.note}</small>}
                  {row.decisionNote && <small>{row.decisionNote}</small>}
                </div>
                <Tag
                  tone={
                    row.state === 'approved'
                      ? 'green'
                      : row.state === 'submitted'
                      ? 'amber'
                      : 'neutral'
                  }
                >
                  {label(row.state)}
                </Tag>
                {row.state === 'submitted' && decision !== row.id && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setDecision(row.id)}
                  >
                    Review
                  </button>
                )}
                {decision === row.id && (
                  <form
                    className="stack compact-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const fields = new FormData(event.currentTarget);
                      void decisions.run(async () => {
                        await request(
                          `/change-requests/${row.id}/decision`,
                          changeRequestSchema,
                          json('POST', {
                            decision: fields.get('decision'),
                            note: fields.get('note'),
                            acknowledgeCapacity: fields.has('capacity'),
                          }),
                        );
                        setDecision(undefined);
                        changes.reload();
                        assignments.reload();
                      }, 'Decision saved.');
                    }}
                  >
                    <Field label="Decision">
                      <select name="decision">
                        <option value="approved">Approve</option>
                        <option value="rejected">Reject</option>
                      </select>
                    </Field>
                    <Field label="Decision reason">
                      <input name="note" minLength={3} maxLength={240} required />
                    </Field>
                    <label className="checkbox">
                      <input type="checkbox" name="capacity" /> Acknowledge capacity warning
                    </label>
                    <div className="action-row">
                      <button className="button primary" disabled={decisions.busy}>
                        Confirm
                      </button>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => setDecision(undefined)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </li>
            ))}
          </ul>
        ) : (
          !changes.loading && <Blank title="No change requests in scope" />
        )}
        <Pager cursor={requestCursor} next={changes.meta?.nextCursor} move={setRequestCursor} />
      </Panel>
    </>
  );
}
