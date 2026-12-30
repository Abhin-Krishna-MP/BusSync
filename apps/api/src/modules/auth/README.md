# Developer B API and integration

Busync’s identity, people, and communication APIs live in the Developer B modules. The local preview and MongoDB tests exercise the same routers and services as the integration entry point.

## Run the preview

Use the Node version in the repository’s `.nvmrc`, install workspace dependencies, and run `npm run build:shared`. The preview requires a local MongoDB replica set because leave, boarding, announcements, imports, and audit writes use transactions.

Start the preview API from the repository root. Adjust the example port to match your MongoDB instance. Keep the same preview key between restarts if you reuse the database.

```bash
export MONGODB_URI='mongodb://127.0.0.1:27017/busync_preview_local?replicaSet=rs0'
export BUSYNC_PREVIEW_KEY="$(openssl rand -hex 32)"
export BUSYNC_PREVIEW_PASSWORD='local synthetic passphrase only'
node --import tsx tests/people/preview.ts
```

Run `npm run dev:web` in another terminal and open `http://localhost:5173`. The preview provisions synthetic accounts at `student@busync.example`, `staff@busync.example`, `admin@busync.example`, and `driver@busync.example`. Use the preview passphrase to sign in. The administrator enrolls an authenticator on first use. The preview includes fictional services and trips and accepts loopback connections with a database named `busync_preview_*`. If the API uses a different port, set `BUSYNC_DEV_API_PORT` for Vite.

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
