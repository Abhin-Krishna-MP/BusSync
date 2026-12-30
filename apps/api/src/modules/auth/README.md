# Developer B API and integration

Busync’s identity, people, and communication APIs live in the Developer B modules. The local preview and MongoDB tests exercise the same routers and services as the integration entry point.

## Run the preview

Use the Node version in the repository’s `.nvmrc` and install workspace dependencies. The preview writes synthetic records to a local MongoDB replica set because leave, boarding, announcements, imports, and audit writes use transactions.

Start the web app and its seeded API together from the repo root.

```bash
npm run dev:demo -w @busync/web
```

Open [Busync on localhost](http://localhost:5173). Use the password `BusyncDemo2026!` with `student@busync.example`, `staff@busync.example`, or `admin@busync.example`. The administrator enrolls an authenticator on first use. The demo also provisions `driver@busync.example` for driver API testing. The accounts and services are synthetic.

The demo listens on API port 3017 and uses `busync_preview_local` on the loopback MongoDB port 27017. For a different MongoDB port, set `BUSYNC_DEMO_MONGODB_URI` in the environment or the gitignored root `.env.local`. Use a loopback address and a database named `busync_preview_*`. Set `BUSYNC_DEV_API_PORT` and `BUSYNC_DEMO_WEB_PORT` if either port is occupied. The launcher stores the demo MFA key in the gitignored `data/` directory. To use a custom demo password, set `BUSYNC_PREVIEW_PASSWORD` and use a fresh demo database.

The normal Vite app proxies `/api/v1` to `BUSYNC_DEV_API_PORT`, then `API_PORT`, then 3000. Use `VITE_API_URL` when connecting to an explicitly configured API endpoint. The demo uses the same-origin proxy and mounts the merged Busync API, including the assigned journey tracker. It seeds a scheduled journey and route without simulating live GPS.

Run `npm run lint`, `npm run typecheck`, and `npm run build`. To include the transactional HTTP workflow test, set `BUSYNC_TEST_MONGODB_URI` before running `npm test`. The test creates and removes its own `busync_test_*` database.

## Developer A handoff

The production API entry and transport workflows belong to Developer A. Import `createDeveloperB` from [developer-b.ts](developer-b.ts), then mount `publicRouter` and `protectedRouter` under `/api/v1` after the shared JSON, request metadata, and CORS middleware and before the shared 404 handler. The protected router exits for other domains' routes. Call `initialize()` during index provisioning or before serving. Use the established Mongo connection and an institution-specific MongoDB replica set or Atlas database. Configure a stable 32-byte MFA encryption key from secret storage and enable secure cookies for HTTPS. Route browser calls through the same origin or a first-party site with a configured API URL and CORS.

| Integration | Developer B interface |
| --- | --- |
| HTTP, sockets, and driver identity | `identity.verifier` and `identity.verifier.verifyCredentials` return the current principal and session ID. Use `canAccessService`, `canSubscribeTrip`, or `canSubscribeCommunity` for scoped access. Select the `tracking` or `manifest` trip audience explicitly. `findActiveDriver` returns only scheduling identity fields. |
| Services and rosters | Implement [TransportQueries](../assignments/transport.ts) with the scoped transport query layer. B passes effective dates, capacity acknowledgement, current occupancy, and the shared transaction to `validateAssignment`. Publish service and stop options from approved routes. |
| Service creation and archive | Call `ensureCommunity({ institutionId, serviceId, name }, session)` and `archiveCommunity({ institutionId, serviceId }, session)` inside the owning transaction. |
| Manifest lifecycle | Call `ensureTripManifest(tripSnapshot, session)` during trip creation/start and `finalizeTripManifest(tripSnapshot, session)` at completion/cancellation. Honor the passed transaction for trip lookups and boarding checks. Supply a trusted stopped state for boarding and use `driverPostingAllowed` for driver community messages. |
| Transport announcements and events | Pass the shared event adapter, or feed its durable events into `consumeTransportEvent`. A scoped `trip.eta.updated` event supplies `stopId`, `capturedAt`, `distanceM`, and `etaSeconds`. Call `publishAnnouncement` with the authorized actor for manual notices. Forward committed `trip.operational_notice.requested` events for automatic notices. |
| Push dispatch | Create a [push sender](../../infrastructure/push/index.ts) using a workload-identity token callback, or compose the [service account adapter](../../infrastructure/push/service-account.ts) with a server-only account value. Run `dispatchPending()` via the owning durable-job scheduler. Inbox persistence, device registration, leases, retries, and provider acceptance are tracked independently. |
| Access changes | Supply `events.stage(event, session)` to enqueue the internal `access.changed` event in A's outbox in the same MongoDB transaction. Use `data.userId` to reauthorize or evict that user's subscriptions after commit. For deployments without the outbox adapter, the same signal is published after commit. Recheck current access when delivering private events and on reconnect. |
| Transport presentation | Provide `TripSnapshot.presentation` for approved vehicle, location freshness, and ETA for the assigned stop. Provide `operationsOverview` for admin transport counts and disruption summaries. The portals show unavailable states until these read models are connected. |
| Audit | Call `appendAudit(principal, action, targetId, changedFields, requestId, session, reason)` with changed field names and an operational reason. |

For automatic notices, supply the institution and trip in the event scope and include a stable event ID. The `data` object accepts `category` set to `cancellation`, `delay`, `breakdown`, `route_change`, or `vehicle_change`, optional `state` set to `active` or `resolved`, and optional `delayMinutes`. The consumer verifies the committed trip and its scope. It stores the notice and recipient inbox entries together and deduplicates replay by event ID.

`access.changed` is a gateway control message. Filter it out of public client streams. The payload contains the affected user ID and a reason of `account`, `assignment`, or `community`. Use the event ID for deduplication and current database scope for authorization. Notify after durable commit when no outbox is configured.

The browser uses an HTTP-only refresh cookie. Native clients send `client: "native"` to `POST /auth/login` and exchange the returned refresh token with `POST /auth/refresh`. Send it with `POST /auth/logout` to revoke the session and its devices. Browser refresh and logout accept a JSON object. Both clients send the short-lived access token as `Authorization: Bearer …`.

For the first administrator, run the bootstrap command using a provisioned institution ID and deploy-time MongoDB configuration. Share the one-time activation code privately. Sign-in then requires authenticator enrollment. The account document holds the current role, staff scope, and profile fields, so verification can check the stored account in one read. The pilot accepts a globally unique institutional email.

```bash
node --env-file-if-exists=.env --conditions=development --import tsx scripts/import/bootstrap-admin.ts <institutionId> <email> <displayName>
```

The service-account adapter accepts the parsed value of `FIREBASE_SERVICE_ACCOUNT_JSON`, an optional `FIREBASE_PROJECT_ID` override, and an HTTPS web origin for browser links. Keep credentials in server-side secret storage. The adapter caches and refreshes short-lived OAuth tokens. FCM provider acceptance is reported separately from whether a recipient reads an inbox notice. Live verification needs operator-supplied Firebase credentials and a registered device. [FCM HTTP v1 API](https://firebase.google.com/docs/cloud-messaging/send/v1-api) · [Google service-account OAuth](https://developers.google.com/identity/protocols/oauth2/service-account)
