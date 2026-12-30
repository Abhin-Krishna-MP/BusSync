import { notificationSchema } from '@busync/contracts';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { z } from 'zod';
import {
  Blank,
  Feedback,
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
import { inboxSchema } from './data';

export function Inbox() {
  const { request } = useIdentity();
  const base = useLocation().pathname.split('/')[1];
  const [cursor, setCursor] = useState('');
  const inbox = useResource(listPath('/me/notifications', cursor), inboxSchema, 45_000);
  const action = useAction();
  const unread = typeof inbox.meta?.unread === 'number' ? inbox.meta.unread : undefined;
  return (
    <>
      <PageHeader
        title="Inbox"
        description={
          unread === undefined
            ? 'Your transport updates.'
            : `${inbox.meta?.unreadCapped ? '100+' : unread} unread ${
                unread === 1 ? 'update' : 'updates'
              }`
        }
        actions={
          <button
            type="button"
            className="button secondary"
            disabled={!unread || action.busy}
            onClick={() =>
              void action.run(async () => {
                await request(
                  '/me/notifications/read-all',
                  z.object({ updated: z.number() }),
                  json('POST'),
                );
                inbox.reload();
              }, 'All updates marked as read.')
            }
          >
            Mark all as read
          </button>
        }
      />
      <Panel>
        <Feedback error={inbox.error} loading={inbox.loading} retry={inbox.reload} />
        <Feedback error={action.error} notice={action.notice} />
        {inbox.data?.length ? (
          <ul className="record-list inbox-list">
            {inbox.data.map((item) => {
              const safe =
                item.href.startsWith(`/${base}`) && !item.href.startsWith('//')
                  ? item.href
                  : undefined;
              return (
                <li key={item.id} className={item.readAt ? '' : 'unread'}>
                  <div>
                    <div className="inline">
                      <strong>{item.title}</strong>
                      {!item.readAt && <Tag tone="green">Unread</Tag>}
                      {item.severity !== 'info' && (
                        <Tag tone={item.severity === 'critical' ? 'red' : 'amber'}>
                          {label(item.severity)}
                        </Tag>
                      )}
                    </div>
                    <p>{item.message}</p>
                    <small>{dateLabel(item.createdAt, true)}</small>
                  </div>
                  <div className="action-row">
                    {safe && (
                      <Link
                        className="button secondary"
                        to={safe}
                        onClick={() => {
                          if (!item.readAt)
                            void action.run(async () => {
                              await request(
                                `/me/notifications/${item.id}/read`,
                                notificationSchema,
                                json('PATCH'),
                              );
                              inbox.reload();
                            });
                        }}
                      >
                        Open update
                      </Link>
                    )}
                    {!item.readAt && (
                      <button
                        className="text-button"
                        type="button"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            await request(
                              `/me/notifications/${item.id}/read`,
                              notificationSchema,
                              json('PATCH'),
                            );
                            inbox.reload();
                          }, 'Update marked as read.')
                        }
                      >
                        Mark as read
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          !inbox.loading && (
            <Blank title="You’re all caught up">New transport updates will appear here.</Blank>
          )
        )}
        <Pager cursor={cursor} next={inbox.meta?.nextCursor} move={setCursor} />
      </Panel>
    </>
  );
}
