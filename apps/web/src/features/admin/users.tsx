import {
  capabilitySchema,
  userProfileSchema,
  userRoleSchema,
  type UserProfile,
} from '@busync/contracts';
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
  label,
  listPath,
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';
import { optionsSchema } from '../people/data';

const usersSchema = z.array(userProfileSchema);
const invitedSchema = z.object({ profile: userProfileSchema, code: z.string() });
const outcome = z.object({ code: z.string().optional(), status: z.string() });
const previewSchema = z.object({
  previewId: z.string(),
  rows: z.array(
    z.object({
      row: z.number(),
      error: z.string().optional(),
      value: z
        .object({ name: z.string(), email: z.string(), studentNumber: z.string() })
        .optional(),
    }),
  ),
});
const importSchema = z.object({
  imported: z.number(),
  replayed: z.boolean(),
  invitations: z.array(invitedSchema),
});

function activationLink(code: string, mode: 'activate' | 'reset' = 'activate') {
  return `${window.location.origin}/${mode}#code=${encodeURIComponent(code)}`;
}

export function UsersPage() {
  const { request, session } = useIdentity();
  const options = useResource('/assignment-options', optionsSchema);
  const [cursor, setCursor] = useState('');
  const [filter, filterBy] = useState({ search: '', role: '' });
  const query = new URLSearchParams();
  if (filter.search) query.set('search', filter.search);
  if (filter.role) query.set('role', filter.role);
  const users = useResource(listPath('/users', cursor, query), usersSchema);
  const [form, setForm] = useState<UserProfile | 'create'>();
  const [importing, setImporting] = useState(false);
  const [credentials, setCredentials] = useState<{ name: string; href: string }[]>([]);
  const [accountAction, setAccountAction] = useState<{
    user: UserProfile;
    action: 'disable' | 'reset' | 'reinvite';
  }>();
  const action = useAction();
  const self = typeof form === 'object' && form.id === session?.profile.id;

  return (
    <>
      <PageHeader
        title="Users & roles"
        description="Provision institutional accounts and manage transport access."
        actions={
          <div className="action-row">
            <button
              type="button"
              className="button secondary"
              onClick={() => setImporting(!importing)}
            >
              {importing ? 'Close import' : 'Import CSV'}
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => setForm(form ? undefined : 'create')}
            >
              {form ? 'Close form' : 'Invite user'}
            </button>
          </div>
        }
      />
      <Feedback error={action.error} notice={action.notice} />
      {credentials.length > 0 && (
        <Panel
          title="One-time account links"
          actions={
            <button type="button" className="text-button" onClick={() => setCredentials([])}>
              Dismiss
            </button>
          }
        >
          <p className="muted">Share each link privately with its recipient.</p>
          <ul className="record-list">
            {credentials.map(({ name, href }) => (
              <li key={href}>
                <div>
                  <strong>{name}</strong>
                  <input
                    aria-label={`One-time link for ${name}`}
                    readOnly
                    value={href}
                    onFocus={(event) => event.target.select()}
                  />
                </div>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() =>
                    void action.run(() => navigator.clipboard.writeText(href), 'Link copied.')
                  }
                >
                  Copy link
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {importing && (
        <ImportStudents
          after={(result) => {
            setCredentials(
              result.invitations.map(({ profile, code }) => ({
                name: profile.name,
                href: activationLink(code),
              })),
            );
            users.reload();
          }}
        />
      )}
      {form && (
        <Panel title={form === 'create' ? 'Invite a user' : `Edit ${form.name}`}>
          <Feedback error={options.error} retry={options.reload} />
          <UserForm
            key={form === 'create' ? 'create' : form.id}
            user={form === 'create' ? undefined : form}
            self={self}
            services={options.data?.services}
            busy={action.busy}
            onSave={(fields) =>
              void action.run(
                async () => {
                  const values = {
                    name: fields.get('name'),
                    reason: fields.get('reason'),
                    ...(fields.get('studentNumber') && {
                      studentNumber: fields.get('studentNumber'),
                    }),
                    ...(fields.get('employeeId') && { employeeId: fields.get('employeeId') }),
                    ...(fields.has('department') && { department: fields.get('department') }),
                    ...(fields.get('year') && { year: Number(fields.get('year')) }),
                    ...(!self && {
                      roles: fields.getAll('roles'),
                      serviceIds: fields.getAll('serviceIds'),
                      capabilities: fields.getAll('capabilities'),
                    }),
                  };
                  if (form === 'create') {
                    const result = await request(
                      '/users',
                      invitedSchema,
                      json('POST', { ...values, email: fields.get('email') }),
                    );
                    setCredentials([
                      { name: result.data.profile.name, href: activationLink(result.data.code) },
                    ]);
                  } else
                    await request(`/users/${form.id}`, userProfileSchema, json('PATCH', values));
                  users.reload();
                  setForm(undefined);
                },
                form === 'create' ? 'Invitation created.' : 'Account updated.',
              )
            }
          />
        </Panel>
      )}
      {accountAction && (
        <Panel title={`${label(accountAction.action)} ${accountAction.user.name}`}>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              void action.run(async () => {
                const { user, action: command } = accountAction;
                const result = await request(
                  `/users/${user.id}/${command}`,
                  outcome,
                  json('POST', { reason: fields.get('reason') }),
                );
                if (result.data.code)
                  setCredentials([
                    {
                      name: user.name,
                      href: activationLink(
                        result.data.code,
                        command === 'reset' ? 'reset' : 'activate',
                      ),
                    },
                  ]);
                setAccountAction(undefined);
                users.reload();
              }, 'Account action saved.');
            }}
          >
            <Field label="Reason" wide>
              <input name="reason" required minLength={3} maxLength={240} />
            </Field>
            <div className="wide action-row">
              <button
                className={`button ${accountAction.action === 'disable' ? 'danger' : 'primary'}`}
                disabled={action.busy}
              >
                Confirm {accountAction.action}
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => setAccountAction(undefined)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Panel>
      )}
      <Panel title="People directory">
        <form
          className="directory-filter"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setCursor('');
            filterBy({
              search: String(data.get('search') ?? ''),
              role: String(data.get('role') ?? ''),
            });
          }}
        >
          <Field label="Search people">
            <input
              type="search"
              name="search"
              placeholder="Name, email, or student number"
              defaultValue={filter.search}
            />
          </Field>
          <Field label="Role">
            <select name="role" defaultValue={filter.role}>
              <option value="">All roles</option>
              {userRoleSchema.options.map((role) => (
                <option key={role} value={role}>
                  {label(role)}
                </option>
              ))}
            </select>
          </Field>
          <button className="button secondary">Search</button>
        </form>
        <Feedback error={users.error} loading={users.loading} retry={users.reload} />
        {users.data?.length ? (
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Name
                  </th>
                  <th role="columnheader" scope="col">
                    Roles
                  </th>
                  <th role="columnheader" scope="col">
                    Status
                  </th>
                  <th role="columnheader" scope="col">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {users.data.map((user) => (
                  <tr role="row" key={user.id}>
                    <td role="cell">
                      <strong>{user.name}</strong>
                      <small>{user.email}</small>
                    </td>
                    <td role="cell" data-label="Roles">
                      {user.roles.map(label).join(', ')}
                    </td>
                    <td role="cell" data-label="Status">
                      <Tag
                        tone={
                          user.status === 'active'
                            ? 'green'
                            : user.status === 'invited'
                            ? 'amber'
                            : 'red'
                        }
                      >
                        {label(user.status)}
                      </Tag>
                    </td>
                    <td role="cell" data-label="Actions">
                      <div className="action-row">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            setForm(user);
                            window.scrollTo(0, 0);
                          }}
                        >
                          Edit
                        </button>
                        {user.id !== session?.profile.id && (
                          <>
                            {user.status !== 'disabled' && (
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => {
                                  setAccountAction({ user, action: 'disable' });
                                  window.scrollTo(0, 0);
                                }}
                              >
                                Disable
                              </button>
                            )}
                            {user.status === 'active' && (
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => {
                                  setAccountAction({ user, action: 'reset' });
                                  window.scrollTo(0, 0);
                                }}
                              >
                                Reset password
                              </button>
                            )}
                            {user.status !== 'active' && (
                              <button
                                className="text-button"
                                type="button"
                                onClick={() => {
                                  setAccountAction({ user, action: 'reinvite' });
                                  window.scrollTo(0, 0);
                                }}
                              >
                                Reissue invitation
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !users.loading && <Blank title="No matching accounts" />
        )}
        <Pager cursor={cursor} next={users.meta?.nextCursor} move={setCursor} />
      </Panel>
    </>
  );
}

function UserForm({
  user,
  self,
  services,
  busy,
  onSave,
}: {
  user?: UserProfile;
  self?: boolean;
  services?: { id: string; name: string }[];
  busy: boolean;
  onSave: (data: FormData) => void;
}) {
  const known = new Set(services?.map(({ id }) => id));
  return (
    <form
      className="form-grid"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(new FormData(event.currentTarget));
      }}
    >
      <Field label="Full name">
        <input name="name" maxLength={100} required defaultValue={user?.name} />
      </Field>
      {!user && (
        <Field label="Institutional email">
          <input type="email" name="email" maxLength={254} required />
        </Field>
      )}
      <Field label="Student number">
        <input name="studentNumber" maxLength={40} defaultValue={user?.studentNumber} />
      </Field>
      <Field label="Employee ID">
        <input name="employeeId" maxLength={40} defaultValue={user?.employeeId} />
      </Field>
      <Field label="Department">
        <input name="department" maxLength={80} defaultValue={user?.department} />
      </Field>
      <Field label="Year">
        <input type="number" min={1} max={10} name="year" defaultValue={user?.year} />
      </Field>
      {!self && (
        <>
          <fieldset className="wide inline-checks">
            <legend>Roles</legend>
            {userRoleSchema.options.map((role) => (
              <label className="checkbox" key={role}>
                <input
                  name="roles"
                  type="checkbox"
                  value={role}
                  defaultChecked={user ? user.roles.includes(role) : role === 'student'}
                />
                {label(role)}
              </label>
            ))}
          </fieldset>
          <fieldset className="wide inline-checks">
            <legend>Staff service access</legend>
            {services?.map(({ id, name }) => (
              <label className="checkbox" key={id}>
                <input
                  name="serviceIds"
                  type="checkbox"
                  value={id}
                  defaultChecked={user?.serviceIds.includes(id)}
                />
                {name}
              </label>
            ))}
            {user?.serviceIds
              .filter((id) => !known.has(id))
              .map((id) => (
                <label className="checkbox" key={id}>
                  <input name="serviceIds" type="checkbox" value={id} defaultChecked />
                  {id}
                </label>
              ))}
            {!services?.length && !user?.serviceIds.length && (
              <span className="muted">No services available.</span>
            )}
          </fieldset>
          <fieldset className="wide inline-checks">
            <legend>Staff permissions</legend>
            {capabilitySchema.options.map((capability) => (
              <label className="checkbox" key={capability}>
                <input
                  name="capabilities"
                  type="checkbox"
                  value={capability}
                  defaultChecked={user?.capabilities.includes(capability)}
                />
                {capability.split('.').map(label).join(' · ')}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <Field wide label="Reason for this change">
        <input name="reason" required minLength={3} maxLength={240} />
      </Field>
      <div className="wide">
        <button className="button primary" disabled={busy}>
          {user ? 'Save account' : 'Create invitation'}
        </button>
      </div>
    </form>
  );
}

function ImportStudents({ after }: { after: (result: z.output<typeof importSchema>) => void }) {
  const { request } = useIdentity();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<z.output<typeof previewSchema>>();
  const action = useAction();
  const valid = preview?.rows.filter(({ value }) => !!value).length ?? 0;
  return (
    <Panel title="Import students from CSV">
      <p className="muted">
        Use the columns name, email, studentNumber, department, and year. A file can contain up to
        200 students.
      </p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          setPreview(undefined);
          void action.run(async () => {
            const result = await request(
              '/students/import/preview',
              previewSchema,
              json('POST', { csv }),
            );
            setPreview(result.data);
          });
        }}
      >
        <Field label="CSV file">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setPreview(undefined);
              if (file.size > 55_000) {
                setCsv('');
                event.target.setCustomValidity('Choose a file smaller than 55 KB.');
                return;
              }
              event.target.setCustomValidity('');
              void action.run(async () => setCsv(await file.text()));
            }}
          />
        </Field>
        <Field label="CSV data">
          <textarea
            rows={4}
            value={csv}
            onChange={(event) => {
              setCsv(event.target.value);
              setPreview(undefined);
            }}
            required
            maxLength={55_000}
          />
        </Field>
        <div>
          <button className="button secondary" disabled={action.busy || !csv}>
            Preview import
          </button>
        </div>
      </form>
      <Feedback error={action.error} notice={action.notice} />
      {preview && (
        <>
          <div className="table-scroll">
            <table className="mobile-record-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    Row
                  </th>
                  <th role="columnheader" scope="col">
                    Student
                  </th>
                  <th role="columnheader" scope="col">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {preview.rows.map((row) => (
                  <tr role="row" key={row.row}>
                    <td role="cell">{row.row}</td>
                    <td role="cell" data-label="Student">
                      {row.value?.name ?? '—'}
                      <small>{row.value?.email}</small>
                    </td>
                    <td role="cell" data-label="Result">
                      <Tag tone={row.error ? 'amber' : 'green'}>{row.error ?? 'Ready'}</Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="action-row">
            <button
              type="button"
              className="button primary"
              disabled={!valid || action.busy}
              onClick={() =>
                void action.run(async () => {
                  const result = await request(
                    '/students/import/commit',
                    importSchema,
                    json('POST', { csv, previewId: preview.previewId }),
                  );
                  after(result.data);
                  setPreview(undefined);
                  setCsv('');
                }, 'Import finished.')
              }
            >
              Import {valid} valid {valid === 1 ? 'record' : 'records'}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
