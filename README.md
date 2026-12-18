# Busync

A college transportation management platform for live bus tracking, route and stop information, private bus communities, leave reporting, passenger manifests, announcements and transport operations.

**Project status:** Phase 0 scaffold. The API and web shell run locally against the v1.1 design baseline (18 December 2026). Production deployment and physical-device testing remain open.

## Documentation

- [Project documentation (PRD/SRS, architecture, APIs, testing and team ownership)](docs/Busync_Project_Documentation.md)
- Section 16 of the project documentation is the detailed two-person work plan, including contract handoffs, data ownership, integration gates and Git protocol.
- The [Word copy](docs/Busync_Project_Documentation.docx) is for college and staff review. The Markdown specification is the source of truth for developers.

## Product

| Student PWA | Driver Android | Staff portal | Admin portal |
| --- | --- | --- | --- |
| Own bus, map and ETA | Assigned trip and foreground GPS | Live fleet and delay/route intervention | Users, buses and routes |
| Stop timeline and trip alerts | Passenger manifest and boarding | Student leave and roster | Calendar, schedules and assignments |
| Private group, leave and inbox | Safe stopped-only updates | Communities, announcements and reports | Settings, audit and operation health |

**Stack:** React/Vite/TypeScript, Express/Node.js, MongoDB Atlas/Mongoose, MapLibre + OSM-derived tile provider, Socket.IO/shared event adapter, Firebase Cloud Messaging, native Android location service (with React Native if chosen), and Vercel web/API hosting. Both developers share one monorepo and one data model. Free-tier-first; verify provider eligibility and quotas, Android behavior, event delivery and cost before a real pilot. No live student locations are collected.

## Team and responsibilities

Proposed assignment: **Developer A — Abhin (transport and tracking); Developer B — teammate (identity, student management and communication).** Confirm or exchange the whole areas before starting; replace placeholder GitHub handles. Each person builds their domain end-to-end (API, schema, validation, web feature and tests). A alone builds the native driver application; B supplies its auth, manifest and messaging APIs. Both review contracts and cross-domain integration.

| A — transport/technical integration | B — people/communication/web foundation |
| --- | --- |
| A01 API/DB foundation, CI, deploy, event/outbox engine | B01 React role shell, design system/PWA, auth and authorization |
| A02 Fleet/vehicle/service and driver-schedule links | B02 Users/students/staff/driver profiles, CSV import, assignments/change requests |
| A03 Routes, stops, schedules and calendars | B03 Leave, expected manifests and attendance |
| A04 Trip lifecycle, stop events and substitutions | B04 Groups, membership, chat and moderation |
| A05 GPS ingestion/history, route map, ETA and freshness | B05 Targeted announcements and in-app/FCM notifications |
| A06 Whole driver Android client; consumes B APIs | B06 Staff/admin people tools, settings, audit, reports |
| A07 Delay, breakdown, detour, cancel, fleet and health | B07 Student home, community, leave, inbox, profile |
| A08 Android/transport tests, infrastructure/load/backup, deployment | B08 Auth/scope/engagement tests, web accessibility and workflow docs |

A owns transport map/fleet/route/trip components in every web portal. B owns the shared web shell, navigation and composed student home/admin overview. For staff trip detail A owns the page shell and imports B's exported manifest panel. A links existing B driver profiles to schedules; B creates and authorizes accounts. A owns the trip record; B owns its manifest. A creates service through a workflow that calls B's community provisioner. **Do not duplicate a module to unblock another module.**

### File boundaries

Phase 0 source tree and file ownership. Each planned module has an owner and a README describing its interfaces.

```text
busync/
  apps/
    api/
      app.ts / vercel.json           # A: Vercel entry and config
      src/
        server.ts                    # A: local listener
        app.ts                       # A: router composition
        config/                     # A
        middleware/                 # A general, B auth/authorize
        workflows/                  # A cross-domain composition
        infrastructure/
          mongo/ events/ outbox/     # A
          push/                      # B
        modules/
          fleet/ routes/ schedules/  # A
          trips/ tracking/           # A
          disruptions/ health/       # A
          auth/ users/ assignments/  # B
          leave/ manifests/          # B
          communities/ announcements/ notifications/ # B
          reports/ audit/            # B
    driver/                          # A: whole Android app
    web/
      vercel.json                    # A: web deployment config
      src/
        features/
          transport/                 # A
          identity/ people/ leave/    # B
          communities/ notifications/ # B
          reports/ admin/             # B
        components/ layouts/ router/ # B
        hooks/ lib/ styles/           # B
  packages/
    contracts/
      src/
        common/ index.ts             # A
        transport/                  # A
        people/ engagement/          # B
    geo/                             # A
    design-tokens/                   # B
    config/                          # A
  tests/
    transport/                       # A
    people/ engagement/               # B
    e2e/                             # A harness, both review
  scripts/                           # A seed/backup, B import; domain fixtures in modules
  docs/                              # A doc editor, both contribute unique ADR files
  .github/                           # A CI, CODEOWNERS, templates
  .env.example / .gitignore          # A; example values only
  package.json / package-lock.json    # A; coordinate all dependency changes
  README.md                          # A
```

**One owner per file.** A owns shared server entry, contract common/index, deployment config, root manifest and actual lockfile changes. B owns shared web route registry, layout/UI, web manifest/config and auth/scope middleware. B submits dependencies to A for a coordinated manifest/lockfile PR. A and B request cross-owner file changes instead of editing that file simultaneously. The owner may approve a recorded, temporary handoff for one PR.

### Integration contracts

Use `/api/v1`, shared request/response schemas, canonical string IDs, ISO UTC timestamps, local serviceDate in Asia/Kolkata, consistent role/scopes, response/error envelope, trip/location states and event envelope.

| Producer | Consumer / handoff |
| --- | --- |
| B auth and authorization | A server/GPS/socket routes and driver app; verify scopes and account state server side. |
| A services, stops, schedules, trips | B assignment forms, leave date validation, home and reports; consume approved read services/DTOs. |
| B assignments/permissions | A student route and socket access checks; revocation must take effect promptly. |
| A service/trip workflow | B ensureCommunity and ensureTripManifest using transaction-aware services; no duplicate records. |
| B leave and manifest | A driver's manifest UI and attendance actions; B owns leave and boarding state. |
| A trip/location/disruption events | B notification targeting, notices and FCM dispatch; publish committed events with dedupe. |
| B message/announcement/manifest events | A shared socket gateway; B decides authorized audience and data. |
| B audit | A privileged commands call B audit service with actor, reason, request ID and scope. |

A owns cross-domain workflow composition, notification transport (shared event/outbox mechanics) and server mount of B routers. B owns push sending, notification policy and the audit implementation. A and B own only their domain model writes; use a service interface when another domain is needed. Mandatory membership/manifest/audit invariants must not be left solely to delayed event delivery. Define and merge producer contracts and test fixtures before integrating callers; update them first when a field changes. No overlapping data schemas or alternative endpoint names. Full collection and endpoint ownership is in the project documentation.

## Initial setup (P0)

1. Confirm A/B ownership and real GitHub usernames, choose one repository, invite the teammate.
2. A creates the monorepo skeleton and root config. B creates the web shell and auth contract as a coordinated PR. Both agree common schemas, API versions, dependency versions, local ports and synthetic fixtures; merge the shared baseline before independent work.
3. A adds CI, protected-main review rules if supported, CODEOWNERS and PR template. If protection is unavailable, enforce the same review/test policy manually.
4. A opens A01–A08 issues; B opens B01–B08 issues. Break them into small feature issues with one owner, requirement IDs, paths, interface dependencies and acceptance tests.
5. Begin P1 in parallel.

### Local development

Use Node.js 22.17.0 as pinned in `.nvmrc` and npm 10.9.2 as pinned in `package.json`. From the repository root:

```bash
nvm use
npm ci
cp .env.example .env
```

Start a local MongoDB Community instance. If MongoDB is installed and no instance is already running:

```bash
mkdir -p data/mongo
mongod --dbpath data/mongo --bind_ip 127.0.0.1 --port 27017
```

Use a separate database name per developer in `MONGODB_URI`, such as `busync_dev_a` and `busync_dev_b`. A separate local daemon per developer also works. Use synthetic data and keep the actual `.env` out of Git. From another terminal:

```bash
npm run dev
```

Open `http://localhost:5173`. The API listens on `http://127.0.0.1:3000`. The startup screen checks `GET /api/v1/health`, which returns 200 when MongoDB responds and 503 when it is unavailable. Both processes can also be run independently with `npm run dev:api` and `npm run dev:web`. If you change the API port, update `VITE_API_URL` as well.

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` uses synthetic fixtures and local loopback listeners, with no dependency on a running MongoDB server. `npm run seed:dev --silent` writes the synthetic identity fixture to stdout in development or test. A database seed is pending the owned Mongoose models. This command creates no accounts and the web and API never load its output. See the [Android workspace](apps/driver/README.md) for native initialization and build commands.

### Environment and deployment setup

| Consumer | Variables and configuration |
| --- | --- |
| API and database | Set `MONGODB_URI`. Configure `WEB_ALLOWED_ORIGINS` with the exact web origins when they differ from the local defaults. `API_HOST`, `API_PORT`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS` and `MONGODB_MAX_POOL_SIZE` have local defaults. |
| Web | Set `VITE_API_URL` to the versioned API base, including `/api/v1`. Vite defaults to the local API during development and a same-origin API path in a production build without this setting. `VITE_WS_URL` and `VITE_MAP_STYLE_URL` are reserved for the gateway and map. All `VITE_` values are public. |
| Auth | `JWT_ACCESS_SECRET` and `REFRESH_TOKEN_SECRET` are reserved server-only variables. B will define validation and credential setup when the verifier is implemented. |
| Realtime | `EVENT_ADAPTER` defaults to `disabled`. The process-local `memory` implementation is for dev/test. A will select a shared Socket.IO adapter after cross-instance verification. `REDIS_URL` is reserved for a Redis integration. |
| Notifications | `FIREBASE_PROJECT_ID` and `FIREBASE_SERVICE_ACCOUNT_JSON` are reserved server-only variables. B will configure Firebase only when delivery is implemented. |
| Map tiles | A will choose a licensed MapLibre style/tile provider and confirm attribution before setting `VITE_MAP_STYLE_URL`. |
| GitHub | Replace the two CODEOWNERS handles, give both developers repository access and set up the main-branch PR/CI checks. |
| Vercel | Set up web and Express projects with roots `apps/web` and `apps/api`. Allow each project to include source files outside its root for npm workspaces. Put `VITE_API_URL` on the web project and the MongoDB URI and allowed origins on the API project. Confirm preview/production origins, deployment behavior and provider eligibility before activation. |

### Phase 0 status and handoff

- **Implemented:** one npm workspace and lockfile, CI definition, API config and middleware, MongoDB connection reuse and readiness, Zod contracts, an event adapter interface and local implementation, role-gated React layouts and a startup screen, provisional design tokens, geographic types, a synthetic fixture runner and foundational tests.
- **Developer A:** confirm the common and transport wire formats with B, including identifier and status conventions and pagination caps. Verify Vercel with a disposable database. Choose the React Native/Kotlin template and test a foreground service on a physical Android device. Begin the P1 fleet, service, route and calendar queries B needs.
- **Developer B:** implement verified sessions and scoped authorization, including the synthetic sign-in and disabled-account gate specified for P0. Wire verified identity into the web shell, then implement people, assignments and private community provisioning against A's transport contracts.
- **Open decisions and limits:** review the role and scope vocabulary, provider settings, Android SDK/device targets and provisional styling together. Android is a documented workspace. Socket.IO gateway, durable outbox, MapLibre, PWA/offline support, FCM and domain features remain scheduled for later work. Deployment and hosted CI still need a configured repository and preview projects. The source specification preserves the complete rollout criteria.

## Git workflow

One permanent branch: `main`. Every change uses a short-lived feature branch from the latest main:
- A: `feat/a-route-editor`, `feat/a-trip-start`, `fix/a-gps-ordering`.
- B: `feat/b-login`, `feat/b-leave-report`, `fix/b-group-scope`.

```bash
git switch main
git pull --ff-only origin main
git switch -c feat/b-leave-report
# Implement one small issue in owned paths.
git status
git add apps/api/src/modules/leave apps/web/src/features/leave
git diff --cached
git commit -m "feat(leave): add direction-specific leave reports"
git push -u origin feat/b-leave-report
```

Stage only the changed files that belong to the feature; the above paths are examples once created. Open a PR into main, request the other developer's review and wait for tests to pass. Before merging, update the branch if main moved:

```bash
git fetch origin
git merge origin/main
# If there is a conflict: resolve intentionally with the file owner.
# Rerun required checks, inspect changes and finish the merge commit.
git push
```

Squash merge after approval, delete the merged branch, switch back to main and pull before starting a new issue. Never direct-push main after bootstrap, force-push a shared branch, edit the other developer's files without coordination, use blanket conflict resolution, or introduce unrelated formatting and dependency updates. The root lockfile is regenerated by A after both agree a dependency change. The path owner resolves domain collisions; A handles shared server/config files; B handles web-shell files. Review and re-test rather than overwriting a teammate's changes.

### CODEOWNERS template

A creates `.github/CODEOWNERS` after replacing the two placeholders with real GitHub usernames (must have suitable repository access). Later matching patterns override earlier ones. The default designates A as integration maintainer; refine the exact paths when the skeleton is merged. CODEOWNERS alone is not a write lock. Review rules, small changes and ownership discipline still apply.

```text
# Replace @developer-a and @developer-b with actual handles.
* @developer-a
/apps/api/src/modules/auth/ @developer-b
/apps/api/src/modules/users/ @developer-b
/apps/api/src/modules/assignments/ @developer-b
/apps/api/src/modules/leave/ @developer-b
/apps/api/src/modules/manifests/ @developer-b
/apps/api/src/modules/communities/ @developer-b
/apps/api/src/modules/announcements/ @developer-b
/apps/api/src/modules/notifications/ @developer-b
/apps/api/src/modules/reports/ @developer-b
/apps/api/src/modules/audit/ @developer-b
/apps/api/src/middleware/auth/ @developer-b
/apps/api/src/middleware/authorize/ @developer-b
/apps/api/src/infrastructure/push/ @developer-b
/apps/web/ @developer-b
/apps/web/vercel.json @developer-a
/apps/web/src/features/transport/ @developer-a
/packages/contracts/src/people/ @developer-b
/packages/contracts/src/engagement/ @developer-b
/packages/design-tokens/ @developer-b
/tests/people/ @developer-b
/tests/engagement/ @developer-b
/scripts/import/ @developer-b
```

For cross-owner PRs, both agree first on the contract and exact file edits. Require review of contract, root and schema changes. If a PR author is the CODEOWNER, the other teammate still reviews; configure achievable review settings for a two-person team.

### Pull request checklist

- [ ] One issue/owner and linked requirement IDs.
- [ ] Owned paths only, or pre-agreed shared-file changes.
- [ ] Contract changes reviewed by consumer first.
- [ ] Validation, authorization and error/empty/offline states.
- [ ] Relevant unit/integration tests and lint/typecheck/build.
- [ ] Screenshots for visible changes, synthetic data only.
- [ ] Migration/seed impact and deployment considerations.
- [ ] Teammate review; no secrets or unresolved failures.

## Milestones and integration demos

| Stage | A | B | Shared exit check |
| --- | --- | --- | --- |
| P0 Foundation | Repo, DB/API, CI, contracts | Shell, auth interfaces and scopes | Scaffold verifies default-deny access. Synthetic sign-in and account-disable tests remain pending. |
| P1 Transport data | Fleet, services, routes, schedules | People, assignments, groups | Assign student to valid route; private group appears |
| P2 Journeys | Trip, GPS, map/ETA, offline | Leave, manifest/boarding, home | Active trip and correct leave manifest; map only for authorized student |
| P3 Communication | Event gateway and driver integration | Groups, announcements, inbox/push | Reconnect, no cross-bus messages, durable notice |
| P4 Operations | Delay/detour/substitute/cancel, health | Staff/admin workflows, reports | Transport event produces correct notification; history preserved |
| P5 Readiness | Device/load/backup/deploy tests | Access/accessibility/flow tests | Shared acceptance suite, cost and privacy review |
| P6 Pilot | Technical rollout | Staff/student feedback | College approval and measured one-service pilot |

Meet briefly each day to identify contract changes, dependencies and blockers. Demo from merged main each milestone, not individual branches. If integration is blocked, continue independently testable owned work with contract fixtures, not alternate APIs or duplicate UI.

## Deployment and safety

Vercel web/API, MongoDB Atlas, map tile provider and shared event adapter are proposed pilot services; confirm quotas/terms and test cross-instance communication. Native driver GPS must run only while an authorized trip is active with visible foreground notification and tested permissions. No fake live positions, unauthorized bus groups, automatic emergency dispatch, or unsupervised production import. No paid service, real college data or production deployment without approval. Use a small synthetic test first; expand only after sign-off.

## References

The full requirements, database collections, API catalogue, real-time event contracts, test cases, project risks and college decisions are documented in [the project specification](docs/Busync_Project_Documentation.md).
