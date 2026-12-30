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

The normal Vite app proxies `/api/v1` to `BUSYNC_DEV_API_PORT`, then `API_PORT`, then 3017. Use `VITE_API_URL` when connecting to an explicitly configured API endpoint. The demo command uses the same-origin proxy.

Run `npm run lint`, `npm run typecheck`, and `npm run build`. To include the transactional HTTP workflow test, set `BUSYNC_TEST_MONGODB_URI` before running `npm test`. The test creates and removes its own `busync_test_*` database.

## Developer A handoff

The production API entry and transport workflows belong to Developer A. Import `createDeveloperB` from [developer-b.ts](developer-b.ts), then mount `publicRouter` and `protectedRouter` under `/api/v1` after the shared JSON, request metadata, and CORS middleware and before the shared 404 handler. The protected router exits for other domains' routes. Call `initialize()` during index provisioning or before serving. Use the established Mongo connection and an institution-specific MongoDB replica set or Atlas database. Configure a stable 32-byte MFA encryption key from secret storage and enable secure cookies for HTTPS. Route browser calls through the same origin or a first-party site with a configured API URL and CORS.

| Integration | Developer B interface |
| --- | --- |
| HTTP, sockets, and driver identity | `identity.verifier` and `identity.verifier.verifyCredentials` return the current principal and session ID. Pass `canAccessService` or `canSubscribeCommunity` into resource authorization. Reauthorize subscriptions when account rights, assignment, or membership change. |
| Services and rosters | Implement [TransportQueries](../assignments/transport.ts) with the scoped transport query layer. B passes effective dates, capacity acknowledgement, current occupancy, and the shared transaction to `validateAssignment`. Publish service and stop options from approved routes. |
| Service creation and archive | Call `ensureCommunity({ institutionId, serviceId, name }, session)` and `archiveCommunity({ institutionId, serviceId }, session)` inside the owning transaction. |
| Manifest lifecycle | Call `ensureTripManifest(tripSnapshot, session)` during trip creation/start and `finalizeTripManifest(tripSnapshot, session)` at completion/cancellation. The boarding check must verify the active trip and a trusted stopped state. |
| Transport announcements and events | Pass the shared event adapter, or feed its durable events into `consumeTransportEvent`. A scoped `trip.eta.updated` event supplies `stopId`, `capturedAt`, `distanceM`, and `etaSeconds`. Call `publishAnnouncement` with the authorized actor for operational notices. |
| Push dispatch | Create a [push sender](../../infrastructure/push/index.ts) with the Firebase project and an OAuth token callback. Run `dispatchPending()` via the owning durable-job scheduler. Inbox persistence, device registration, leases, retries, and provider acceptance are tracked independently. |
| Audit | Call `appendAudit(principal, action, targetId, changedFields, requestId, session, reason)` with changed field names and an operational reason. |

The browser uses an HTTP-only refresh cookie. Native clients send `client: "native"` to `POST /auth/login` and exchange the returned refresh token with `POST /auth/refresh`. Send it with `POST /auth/logout` to revoke the session and its devices. Browser refresh and logout accept a JSON object. Both clients send the short-lived access token as `Authorization: Bearer …`.

For the first administrator, run the bootstrap command using a provisioned institution ID and deploy-time MongoDB configuration. Share the one-time activation code privately. Sign-in then requires authenticator enrollment. The account document holds the current role, staff scope, and profile fields, so verification can check the stored account in one read. The pilot accepts a globally unique institutional email.

```bash
node --env-file-if-exists=.env --import tsx scripts/import/bootstrap-admin.ts <institutionId> <email> <displayName>
```

Live notification verification needs real FCM credentials and a registered device. The test suite exercises the delivery contract with a test sender. [FCM HTTP v1 API](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
