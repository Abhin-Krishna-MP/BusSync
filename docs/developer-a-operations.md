# Developer A delivery and verification

The project specification and its Word copy describe the same plan. Section 16.2 defines
A01–A08. The supplied README identifies the ownership split and expected handoffs. This
workspace uses the Developer B merge as the source of the current identity, assignment,
community, manifest, audit and notification interfaces.

## Run the integrated application

1. Set `MONGODB_URI` to a test or development replica set and `BUSYNC_MFA_KEY` to a
   stable 64-hex-character secret. Use a dedicated database for synthetic data.
2. Provision the institution and initial administrator with [Developer B’s bootstrap](../apps/api/src/modules/auth/README.md).
   Provision synthetic driver and student accounts from the admin portal.
3. Run `npm run dev:api` and `npm run dev:web`. Workspace checks are `npm run lint`,
   `npm run typecheck`, `npm test` and `npm run build`. Supply
   `BUSYNC_TEST_MONGODB_URI` to enable the replica-set integration suites.
4. In **Fleet operations → Transport setup**, create the vehicle, service and stops.
   Use the record IDs to enter a directional route, preview GeoJSON and publish the
   version. Create the schedule and generate the trip for the local service date.
   Create the student assignment in Developer B’s portal and mark the trip ready.
5. Start the trip from the driver client. Verify the map and manifest, then interrupt
   and cancel or substitute and resume. Check the driver app stops sharing when the
   active session is revoked. Verify a student in a different service receives no
   location data.

## Work packages

| Package | Implemented | Release evidence or work still needed |
| --- | --- | --- |
| A01 | API composition, Mongo indexes, rate limits, transactional outbox, outbox worker and health | Provider configuration and hosted cross-instance verification |
| A02 | Vehicle and service records, archival, scoped reads, driver and vehicle schedule validation | Service and resource replacement rules need field testing |
| A03 | Stops, ordered GeoJSON, published route snapshots, schedules, calendar exceptions and audited trip detours | Basemap integration and detours that reorder stops |
| A04 | Idempotent generation and transitions, session invalidation, substitutions, stop audit and manifest hooks | Validate the field procedure for interrupted journeys |
| A05 | Device-bound GPS, order checks, sampled history, freshness, route-based ETA, a student diagram and staff journey views | Post-end GPS reconciliation |
| A06 | Native sign-in, foreground GPS, encrypted offline queue, manifest, inbox and trip controls | Physical-device validation and configured FCM delivery |
| A07 | Delay and breakdown reporting, disruption review, substitution, cancellation, detour and health | Automatic notices require the operator’s announcement permission |
| A08 | Replica-set workflow suite, simulator and backup/restore runbook | Load and quota measurements, recovery timing at pilot scale, device matrix, deployment and college pilot sign-off |

## API and background delivery

For announcement-capable operators, the outbox publishes targeted notices through
Developer B’s announcement interface. Driver reports remain visible to transport staff
for review and escalation.

Use the versioned API paths in the specification. Transport setup writes carry
`{ "record": {...}, "reason": "..." }` except calendar exceptions, which carry their
reason in the record. Transport changes are audited in the same transaction as the
command. Trip action retries may supply `Idempotency-Key` scoped to the signed-in
actor and institution. GPS retries deduplicate through the active tracking session,
sequence and capture time.

To deliver FCM notices, configure `FIREBASE_PROJECT_ID` and Application Default
Credentials or a server-only `FIREBASE_SERVICE_ACCOUNT_JSON`. Place the matching
`google-services.json` under `apps/driver/android/app/` for configured builds.
Device registration is available from the Android inbox. Ensure the account's push
preference is enabled.

Set `EVENT_ADAPTER=mongo` to publish committed trip updates through a shared MongoDB
change stream. The browser subscribes to an authenticated trip stream and reconciles
through the snapshot endpoints. The API rechecks session and trip access as it sends
events. Trips and API reads remain the authority after a reconnect.

The standalone Node server runs the outbox and notification worker. Vercel uses the
same HTTP composition. Run a continuously available worker against its replica set
when choosing the serverless HTTP deployment. Confirm worker delivery and provider
quotas before the pilot. Authenticated status and map views refresh snapshots while
visible and increase the interval after failures. The map draws saved geometry and
sampled fixes. It can operate without external tiles.

## Load, recovery and device checklist

- Run the [GPS simulator](../scripts/transport/simulate-gps.mjs) with a synthetic
  driver's bearer in `BUSYNC_SIM_ACCESS_TOKEN` and arguments for trip ID, active
  session ID, bound device ID, first longitude, first latitude and sample count.
  It sends fixes every 12 seconds to a local API and records latency and request IDs.
  Measure batch retry, stale transitions, database growth and outbox delay at the
  intended number of drivers and viewers. Use an isolated database.
- Follow the [backup and restore drill](../scripts/backup/README.md) and record elapsed
  time, storage and application spot checks.
- On a physical Android device, test precise versus approximate location, denial,
  GPS disabled, notification denial, screen lock, battery saver, process kill,
  offline reconnection, expired identity, substitute assignment and cancellation.
  Verify that a restart requires the driver to sign in and resume sharing explicitly.
- During a GPS outage, show the scheduled estimate when available and use published
  college transport contact channels for escalation. Use the institution's manual
  operating procedure for outages and boarding.
