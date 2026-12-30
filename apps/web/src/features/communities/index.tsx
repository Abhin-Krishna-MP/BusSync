import { communitySchema, messageSchema } from '@busync/contracts';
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
  useAction,
  useResource,
} from '../../components/workspace';
import { json, useIdentity } from '../identity/session';

const groupsSchema = z.array(communitySchema);
const messagesSchema = z.array(messageSchema);
const saved = z.object({ saved: z.boolean() });

export function Communities() {
  const groups = useResource('/communities', groupsSchema, 45_000);
  const [selected, select] = useState('');
  const group = groups.data?.find(({ id }) => id === selected) ?? groups.data?.[0];
  return (
    <>
      <PageHeader title="Communities" description="Private conversations for your bus services." />
      <Feedback error={groups.error} loading={groups.loading} retry={groups.reload} />
      {group ? (
        <div className="chat-layout">
          <Panel title="Your groups">
            <nav aria-label="Bus groups" className="group-list">
              {groups.data?.map((item) => (
                <button
                  className="group-button"
                  data-selected={item.id === group.id}
                  aria-pressed={item.id === group.id}
                  key={item.id}
                  type="button"
                  onClick={() => select(item.id)}
                >
                  <span className="shortcut-icon" aria-hidden="true">
                    ◎
                  </span>
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {label(item.mode)}
                      {item.muted ? ' · Muted' : ''}
                    </small>
                  </span>
                  {item.unread && <span className="unread-dot" aria-label="Unread messages" />}
                </button>
              ))}
            </nav>
          </Panel>
          <Conversation key={group.id} group={group} reloadGroups={groups.reload} />
        </div>
      ) : (
        !groups.loading && (
          <Panel>
            <Blank title="No communities available">
              Your service groups appear after an assignment is active.
            </Blank>
          </Panel>
        )
      )}
    </>
  );
}

function Conversation({
  group,
  reloadGroups,
}: {
  group: z.output<typeof communitySchema>;
  reloadGroups: () => void;
}) {
  const { request } = useIdentity();
  const [cursor, setCursor] = useState('');
  const [text, setText] = useState('');
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [report, setReport] = useState<{ id: string; action: 'report' | 'moderate' }>();
  const [muted, setMuted] = useState(group.muted ?? false);
  const history = useResource(
    listPath(`/communities/${group.id}/messages`, cursor),
    messagesSchema,
    45_000,
  );
  const action = useAction();
  return (
    <Panel title={group.name} actions={<Tag>{label(group.mode)}</Tag>} className="conversation">
      <div className="action-row chat-tools">
        <button
          type="button"
          className="text-button"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              await request(`/communities/${group.id}/me`, saved, json('PATCH', { read: true }));
              reloadGroups();
            }, 'Messages marked as read.')
          }
        >
          Mark as read
        </button>
        <button
          type="button"
          className="text-button"
          disabled={action.busy}
          onClick={() =>
            void action.run(
              async () => {
                await request(
                  `/communities/${group.id}/me`,
                  saved,
                  json('PATCH', { muted: !muted }),
                );
                setMuted(!muted);
                reloadGroups();
              },
              muted ? 'Group unmuted.' : 'Group muted.',
            )
          }
        >
          {muted ? 'Unmute group' : 'Mute group'}
        </button>
      </div>
      <Feedback error={history.error} loading={history.loading} retry={history.reload} />
      <Feedback error={action.error} notice={action.notice} />
      {history.data?.length ? (
        <ol className="messages" aria-label="Messages">
          {[...history.data].reverse().map((message) => (
            <li key={message.id} className={message.own ? 'own' : ''}>
              <div>
                <strong>{message.authorName}</strong>
                <time dateTime={message.createdAt}>{dateLabel(message.createdAt, true)}</time>
              </div>
              <p>{message.text}</p>
              {message.state === 'visible' && (
                <div className="action-row">
                  {message.reported && <Tag tone="amber">Reported</Tag>}
                  {!message.own && (
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setReport({ id: message.id, action: 'report' })}
                    >
                      Report
                    </button>
                  )}
                  {group.canManage && (
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => setReport({ id: message.id, action: 'moderate' })}
                    >
                      Remove
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        !history.loading && <Blank title="No messages yet" />
      )}
      <Pager cursor={cursor} next={history.meta?.nextCursor} move={setCursor} />
      {report && (
        <form
          className="stack pane-inset"
          onSubmit={(event) => {
            event.preventDefault();
            const reason = new FormData(event.currentTarget).get('reason');
            void action.run(
              async () => {
                await request(
                  `/messages/${report.id}/${report.action}`,
                  messageSchema,
                  json('POST', { reason }),
                );
                setReport(undefined);
                history.reload();
              },
              report.action === 'report' ? 'Message reported.' : 'Message removed.',
            );
          }}
        >
          <Field label={report.action === 'report' ? 'Report reason' : 'Removal reason'}>
            <input name="reason" minLength={3} maxLength={240} required />
          </Field>
          <div className="action-row">
            <button className="button primary" disabled={action.busy}>
              Confirm
            </button>
            <button className="text-button" type="button" onClick={() => setReport(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {group.canWrite ? (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              await request(
                `/communities/${group.id}/messages`,
                messageSchema,
                json('POST', { text, clientMessageId: clientId }),
              );
              setText('');
              setClientId(crypto.randomUUID());
              setCursor('');
              history.reload();
            }, 'Message sent.');
          }}
        >
          <Field label="Message">
            <textarea
              rows={2}
              maxLength={1200}
              required
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setClientId(crypto.randomUUID());
              }}
              placeholder="Write to your bus group"
            />
          </Field>
          <button type="submit" className="button primary" disabled={action.busy || !text.trim()}>
            Send
          </button>
        </form>
      ) : (
        <p className="muted pane-inset">
          Only moderators can post while announcement-only mode is active.
        </p>
      )}
      {group.canManage && (
        <details className="manage-group">
          <summary>Community controls</summary>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = Object.fromEntries(new FormData(event.currentTarget));
              void action.run(async () => {
                await request(
                  `/communities/${group.id}`,
                  z.object({ mode: z.string() }),
                  json('PATCH', fields),
                );
                reloadGroups();
              }, 'Community mode updated.');
            }}
          >
            <Field label="Discussion mode">
              <select name="mode" defaultValue={group.mode}>
                <option value="announcements_only">Announcements only</option>
                <option value="discussion">Discussion</option>
              </select>
            </Field>
            <Field label="Reason">
              <input name="reason" required minLength={3} maxLength={240} />
            </Field>
            <div className="wide">
              <button className="button secondary" disabled={action.busy}>
                Save mode
              </button>
            </div>
          </form>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const user = String(fields.get('user'));
              void action.run(async () => {
                await request(
                  `/communities/${group.id}/members/${user}`,
                  z.object({ revoked: z.boolean() }),
                  json('PATCH', {
                    reason: fields.get('reason'),
                    revoked: fields.get('access') === 'revoke',
                  }),
                );
              }, 'Member access updated.');
            }}
          >
            <Field label="Member account ID">
              <input name="user" pattern="[a-f0-9]{24}" required />
            </Field>
            <Field label="Membership">
              <select name="access">
                <option value="revoke">Revoke access</option>
                <option value="restore">Restore access</option>
              </select>
            </Field>
            <Field label="Reason">
              <input name="reason" minLength={3} maxLength={240} required />
            </Field>
            <div className="wide">
              <button className="button secondary" disabled={action.busy}>
                Update member
              </button>
            </div>
          </form>
        </details>
      )}
    </Panel>
  );
}
