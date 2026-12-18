# Busync
## College transportation management system
**Product Requirements Document (PRD) and Software Requirements Specification (SRS)**

Version 1.1 — 18 December 2026

Status: Design baseline for implementation and pilot planning. No production application, live college records or operational tests exist yet.

Prepared for: the project owner, development team, transport staff and college administration.

---

## Document purpose and reading guide

Busync is a dedicated college transportation platform that integrates GPS-based bus tracking, scheduled routes, private bus communities, announcements, non-travel reporting, passenger manifests and administration. This specification defines what the software must do, who may use each operation, how the parts communicate, how it behaves during disruptions, and what evidence is needed before rollout.

The architecture uses a MERN stack with React, Express, Node.js and MongoDB. Web application and API hosting are planned on Vercel, with a native Android driver application for background GPS. The first target is a college-owned pilot with no new paid service subscriptions; a free production service cannot be assumed.

### Contents

1. Product vision and scope
2. Stakeholders, roles and permissions
3. Functional requirements
4. Application screens and interaction specifications
5. End-to-end operating workflows
6. Business policies and state machines
7. Technical architecture and domain model
8. Data design and MongoDB collections
9. API and real-time communication
10. Location tracking and route processing
11. Security, privacy and accessibility
12. Implementation, deployment and operations
13. Testing, acceptance and launch
14. Delivery backlog, risks and decision register
15. Technical references
16. Two-developer delivery plan and merge-conflict prevention

Requirement identifiers are stable for backlog items, QA and issue tracking. MUST denotes first-release acceptance; SHOULD denotes a desirable pilot feature that can follow an approved scope decision; LATER denotes an extension, not a launch dependency. Proposed timing thresholds, data retention, capacity targets and college policy are explicitly subject to confirmation.

## 1. Product vision and scope

### 1.1 Problem statement

Students may not know where their bus is, when it will reach their stop, or whether the driver will take a different route. Drivers and coordinators need an efficient way to know who will travel, communicate delays and update an entire bus group. Administrators need consistent records of routes, vehicles, assignments and operating changes. The exact college workflow has not yet been assessed; these are the operational problems the proposed solution is designed to address.

### 1.2 Project objectives

- Give authorized students one trustworthy source for their bus, scheduled stop, current location, arrival estimate and disruption notices.
- Allow students to report non-travel for individual morning or evening journeys, and allow staff to view the expected manifest before departure.
- Let drivers share locations automatically only during assigned active trips and send permitted operational alerts without distracting interaction while driving.
- Provide private, assignment-based bus communities and announcement delivery, with clear moderation and permission boundaries.
- Give transport staff a single console to monitor exceptions, substitute vehicles, approve temporary route changes and communicate cancellations.
- Give administrators auditable management of users, vehicles, routes, stops, calendars and assignments.
- Begin with free-tier services and retain a migration path if quotas, reliability commitments or deployment terms require institutional infrastructure.

### 1.3 Release scope

| In first release | Later, only after evaluation |
|---|---|
| Student PWA, staff/admin web app, Android driver app | Parent portal and public transport integrations |
| Account provisioning, access rules, role-based portals | Multi-college commercialization and tenant billing |
| Logical bus services, vehicles, stops, directional routes, schedules | Automatic fleet optimization |
| GPS, stop timeline, route display, approximate ETA, offline/stale state | Paid traffic predictions and automatic rerouting |
| Private text communities, announcements, in-app and push alerts | Attachments, voice notes, polls, advanced moderation |
| Leave reports, expected manifest and manual attendance | QR boarding or contactless attendance |
| Delay, detour, substitution, cancellation, audit and basic reports | Advanced predictive analytics, payments and fee management |

There is no student location collection, background driver tracking outside authorized trips, unrestricted public bus map, automatic emergency dispatch or biometric tracking in the design.

### 1.4 Success measures (proposed)

| Measure | Proposed pilot target / evidence |
|---|---|
| Position freshness | Normally within about 15–25 seconds on a healthy network; measured end to end |
| Offline transparency | Last-seen age and stale/unavailable message; no fabricated position |
| Trip activation and completion | Authorized driver can complete both transitions, with audit evidence |
| Leave correctness | Acknowledged report updates correct date, direction and expected manifest |
| Communication correctness | Same service members receive persisted announcement; unrelated services cannot read it |
| Data integrity | Duplicate messages, replayed GPS and concurrent reassignments do not corrupt records |
| Reliability | Small pilot passes peak-load, reconnect, offline and recovery scenarios before expansion |
| Cost | No paid service activated without approval; actual quota reports reviewed before rollout |

These are engineering acceptance targets, not promises of service-level availability or notification delivery.

## 2. Stakeholders, roles and permissions

| Role | Tasks and needs |
|---|---|
| Student | Know next bus and stop, see live tracking, receive updates, report non-travel, communicate within assigned community |
| Driver | Start/end own trip, safely transmit GPS, view necessary passenger list and receive/send operational updates |
| Transport coordinator/staff | Supervise authorized services, resolve operational disruptions, manage manifests, update temporary routes and communicate |
| College administrator | Control institutional records, staff permissions, assignments, global policies, reports and audits |
| IT/support administrator | Deploy, back up, observe health and handle account recovery under institutional approval; operational data access only if separately authorized |

### Permission matrix

| Operation | Student | Driver | Staff | Admin |
|---|---|---|---|---|
| View bus location | Assigned | Own active trip | Scoped fleet | College |
| View roster | Own status | Own trip, limited fields | Scoped | College |
| Report leave | Own only | No | Correct with reason | Policy/override |
| Start/end trip | No | Assigned only | Override with audit | Override with audit |
| Post in bus group | If permitted | Assigned group, safely stopped | Scoped/moderate | Manage |
| Publish announcement | No | Preset operational alerts | Scoped | College or scoped |
| Read student details | Own only | Minimum operational fields | Necessary scoped fields | Authorized college records |
| Change bus/stop | Request | Request/report | Temporary approved change | Permanent assignment |
| Change route | Request/report | Request/report | Trip override within scope | Publish route versions |
| Import accounts | No | No | Delegated only | Yes |
| Set roles | No | No | No by default | Yes |
| Review audit/export | Own history | Own trip summary | Scoped, delegated | Yes |

The API and socket gateway must enforce ownership, assignment, institution and service scope. The UI only indicates capabilities; hidden buttons are not a security boundary. Scope changes and account disabling invalidate former access.

## 3. Functional requirements

The following catalogue is the implementation contract. Each requirement is paired with an observable behavior. Staff and admin actions remain subject to explicit scopes.

### 3.1 Authentication and identity

| ID | Required behavior and verification |
|---|---|
| AUTH-01 | MUST: Only institution-provisioned or invited users sign in; rejected users receive a generic error without account disclosure. |
| AUTH-02 | MUST: First login, reset, logout, token refresh and account disable work; disabled accounts cannot refresh or subscribe to bus events. |
| AUTH-03 | MUST: A user lands in the correct role portal; server rejects cross-role and cross-resource requests even if manually constructed. |
| AUTH-04 | MUST: Admin can preview CSV import, inspect errors/duplicates, commit valid records, and view results without accidental double imports. |
| AUTH-05 | MUST: Admin can grant scoped permissions, revoke them and audit changes; no self-escalation. |
| AUTH-06 | MUST for live rollout: secure admin MFA or institutional identity option; development uses synthetic accounts. |

### 3.2 Fleet, routes and assignments

| ID | Required behavior and verification |
|---|---|
| FLEET-01 | MUST: Create, update, archive vehicles with registration, capacity and status; reject duplicate registrations. |
| FLEET-02 | MUST: Create logical transport service with unique code, display name and private community independently of physical vehicle. |
| FLEET-03 | MUST: Register drivers and staff, assign approved drivers/vehicles to schedules, prevent conflicting active assignments. |
| ROUTE-01 | MUST: Create named stops with valid coordinates, sequence, radius and planned offset for each direction. |
| ROUTE-02 | MUST: Display map editor and route preview, save GeoJSON, validate geometry and publish immutable effective route versions. |
| ROUTE-03 | MUST: Configure direction-specific calendars and schedules, exceptions/holidays, start times and recurring service days. |
| ROUTE-04 | MUST: Temporary detour override is trip-specific, reviewed and auditable; history retains original route and override. |
| ASSIGN-01 | MUST: Assign a student to service and stop independently for morning and evening; validate effective dates and capacity policy. |
| ASSIGN-02 | MUST: On reassignment, update manifest/group membership and revoke unrelated group/location access promptly. |
| ASSIGN-03 | SHOULD: Student submits bus or stop change request; staff/admin can approve/reject with reason; request history visible. |

### 3.3 Trips, GPS and arrival estimates

| ID | Required behavior and verification |
|---|---|
| TRIP-01 | MUST: Generate date/direction trip records from schedule and calendar; repeat generation does not create duplicates. |
| TRIP-02 | MUST: Driver can start assigned ready trip only; server verifies role, active driver/vehicle and permissions, creates tracking session. |
| TRIP-03 | MUST: Driver can end own trip safely; staff authorized cancellation/override requires reason and audit. GPS collection stops at completion. |
| GPS-01 | MUST: Driver Android app transmits validated coordinates automatically inside active trip, including timestamp, accuracy and sequence. |
| GPS-02 | MUST: Store latest accepted point separately from sampled history; duplicate/out-of-order events never rewind the displayed marker. |
| GPS-03 | MUST: Authorized student sees planned route, actual trail, current/next stop, estimated arrival range and age of update. |
| GPS-04 | MUST: Staff fleet view distinguishes live, stale, offline and ended journeys with timestamp and last accepted coordinates. |
| GPS-05 | MUST: Offline driver queues bounded records; reconnect securely reconciles the queue, without making obsolete history appear current. |
| GPS-06 | MUST: Stop arrival/skip can be confirmed or corrected by authorized staff/driver; log manual override. |
| GPS-07 | SHOULD: Use geofence dwell and route progress to suggest stop arrival. Do not treat GPS alone as proof of passenger boarding. |
| GPS-08 | SHOULD: Detect sustained deviation or significant delay against active route; surface warning with confidence and no automatic unsafe reroute. |
| ETA-01 | MUST: Estimate arrival using saved route distance, schedule and available movement data; stale/insufficient data yields scheduled estimate or unknown, not false precision. |

### 3.4 Leave, boarding and manifests

| ID | Required behavior and verification |
|---|---|
| LEAVE-01 | MUST: Student selects valid date(s), morning/evening/both; backend validates active assignment, calendar, cutoff and duplicates. |
| LEAVE-02 | MUST: Student receives confirmation after save and can review, edit or cancel eligible records, with reason optional. |
| LEAVE-03 | MUST: Staff and driver see expected manifest and non-travelling status for the exact trip; other students cannot see private reports. |
| LEAVE-04 | MUST: Late correction/override is restricted, logged and communicated to authorized staff/driver. |
| ATT-01 | MUST: Maintain boarding status independently of reported non-travel; unconfirmed never means absent automatically. |
| ATT-02 | MUST: Authorized driver/staff can mark boarded/not-boarded while safely stopped; correction includes actor and historical record. |
| ATT-03 | SHOULD: Filter manifest by stop and show expected, reported non-travel and confirmed boarding counts without misleading totals. |

### 3.5 Communities, announcements and alerts

| ID | Required behavior and verification |
|---|---|
| COMM-01 | MUST: Automatically provision private community by service; membership follows active assignments and authorized staff roles. |
| COMM-02 | MUST: Authorized members read/send text when discussion mode permits; durable message history, cursor pagination and client-message dedupe. |
| COMM-03 | MUST: Staff/admin restrict discussion, pin announcements, report/moderate inappropriate posts and revoke membership; audit moderation. |
| COMM-04 | MUST: Reconnect retrieves missed messages and notices; no cross-group access via guessed IDs or socket rooms. |
| ANN-01 | MUST: Staff/admin compose, preview and publish announcements to selected authorized services/trips/fleet, with severity and expiry. |
| ANN-02 | MUST: Published announcement persists before dispatch; recipients view targeted record and delivery state is not falsely reported. |
| NOTIF-01 | MUST: In-app notification list with read/unread, timestamps, deep links and deduplication. |
| NOTIF-02 | MUST: Optional FCM device registration, user permission and token revocation; supported devices receive best-effort push. |
| NOTIF-03 | SHOULD: Approaching-stop notifications use fresh location and threshold, deduplicate per trip/stop, respect allowed settings. |

### 3.6 Disruption and administration

| ID | Required behavior and verification |
|---|---|
| OPS-01 | MUST: Report and resolve delay with affected trip, estimated minutes/category, status, announcement and audit. |
| OPS-02 | MUST: Staff interrupts a broken-down trip, assigns checked substitute, preserves service community and invalidates old tracking session. |
| OPS-03 | MUST: Staff reviews temporary detour and affected stops, announces alternate plan or uncertainty, preserves version history. |
| OPS-04 | MUST: Cancellation stops active sharing and notifies affected students; history retained. |
| OPS-05 | MUST: Staff console filters by active status, delays, stale locations, unresolved disruption and service scope. |
| OPS-06 | MUST: Surface college contact/escalation workflow; predefined driver alerts only when safely stopped or delegated. Not guaranteed emergency dispatch. |
| ADM-01 | MUST: Dashboard provides bus, user, route, trip and leave records with filters, empty states and permissions. |
| ADM-02 | MUST: Admin can view audit entries, configure policies and archive records without destroying referenced trip history. |
| ADM-03 | SHOULD: Export authorized aggregate operations reports and sanitized CSV, audit export. Distinguish missing data from zero and expected from boarded. |
| ADM-04 | MUST: Ops health view includes GPS freshness, failed/pending dispatch, connectivity, storage/usage and incidents, with actionable errors. |

## 4. Application screens and interaction specifications

### 4.1 Design system and navigation

A calm, modern mobility interface: light neutral surface, deep navy/charcoal text, green for healthy/live, amber for delay/stale, red for critical or cancellation. Status is always expressed by words/icons as well as color. Typography should have readable hierarchy and avoid decorative filler. Student and driver are mobile-first; admin/staff are desktop-first with responsive alternatives. Use one consistent set of design tokens and components.

The sign-in screen uses institutional identity; it does not expose internal roles or invite unauthenticated users to register themselves. All application pages include loading, empty, permission-denied, retry and offline states. Dates/times are localized; primary service timezone is Asia/Kolkata.

### 4.2 Student portal

| Screen | Required content and actions |
|---|---|
| Home | Next applicable journey, service and direction, vehicle if confirmed, stop, ETA or scheduled time, journey freshness, pinned announcement and leave shortcut. |
| Track | Map with approved route, current location, actual trail and distinct stops; next/own stop highlighted; stop timeline, updated timestamp, status, optional follow bus toggle; map unavailable fallback. |
| Community | Assigned service groups (both directions if different), pinned notices, history, composer only if allowed, report/mute controls, read state. |
| Leave | Choose dates/direction, see affected trips, optional reason category, confirmation, pending/request history, edit/cancel where allowed. |
| Notifications | Read/unread chronology, severity, relevant trip/community deep link, mark read. If unavailable show source record rather than empty promise. |
| Profile | Institutional identity and own assignment, update allowed contacts, notification preferences, change-request form if enabled, support and sign-out. |

Critical states: no assigned bus shows a support/reassignment action; no active trip shows next scheduled journey; stale location shows last-known marker and age; if both journeys are already completed, show the next scheduled service; a substitute shows vehicle update without changing group; cancelled trip has a persistent alert and no live/ETA prediction.

### 4.3 Driver application

| Screen | Required content and actions |
|---|---|
| Today | Date, morning/evening assignment, vehicle, service, schedule, permissions/GPS/network status, readiness checks and start button. |
| Active trip | Large next-stop label, map or safe navigation view, location-sharing indicator, last send status, stop summary, safe end-trip confirmation. |
| Manifest | Stop-filtered expected/non-travelling/unconfirmed/boarded counts, minimized rider identity, mark/correct attendance while safely stopped. |
| Updates | Incoming notices, large predefined incident categories, no free-text or complex typing while driving. |
| Profile | Assigned information, device permissions/diagnostics, support numbers, sign-out when not tracking. |

Background location requires a visible Android foreground service notification and tested device permissions. Battery/network loss surfaces on both driver and staff views. The driver app does not run location sharing for unrelated or completed trips. A web driver demo is not a substitute for production locked-screen tracking.

### 4.4 Transport staff portal

| Screen | Required content and actions |
|---|---|
| Live fleet | Map with scoped vehicles, status counts, filterable trip list, last update time and exception queue; selecting bus opens detail. |
| Trip detail | Schedule vs actual, route version, GPS state, stop events, manifest counts, active disruptions and audit timeline. |
| Disruption console | Review delay/breakdown/detour/cancellation, impact preview, substitute selection, message preview and confirm. |
| Routes and schedules | View approved route versions, motorable paths, ordered stops, service calendar; temporary changes within permissions. |
| Students and leaves | Date/direction filters, authorized roster, expected vs confirmed, late-correction reason; no broad group disclosure. |
| Communities | Select authorized group, post announcement, pin/moderate, toggle announcement-only/discussion mode. |
| Reports | Route/trip summary, delayed or missing updates, incident resolution and access-controlled export where enabled. |

### 4.5 Admin portal

| Screen | Required content and actions |
|---|---|
| Overview | Active services/buses, user counts, recent disruptions and audit, alerts for operations health; no invented metrics. |
| Users and roles | Search, validated import preview, create/invite/reset/disable, role scopes, user detail and audit. |
| Fleet | Vehicle table, capacity, status, assigned service, driver; register/edit/archive and conflict checks. |
| Routes and stops | Map editor, stop management, route preview, ordered direction, schedule offsets, draft/publish immutable version. |
| Calendar and schedules | Morning/evening timing, operation days, holiday exceptions and effective dates. |
| Assignments | Student-service-stop association, direction, date range, capacity/overlap warning, change preview, confirm. |
| Communication | Service community settings, fleet broadcasts, notification delivery status and moderation history. |
| Analytics | Measured trip, delay, boarding and leave aggregates with definitions and scoped CSV exports. |
| Settings | Institution metadata, leave cutoff, permission policies, freshness thresholds, retention and routing configuration. |
| Audit and health | Sensitive changes, failed notifications, database/adapter health, quota alerts, export restrictions. |

### 4.6 Common form and accessibility requirements

Use labels, validation beneath inputs, keyboard access, visible focus, sufficient color contrast, meaningful icons, reduced-motion handling and screen-reader readable status text. Confirm irreversible or high-impact actions (cancel trip, publish route override, disable account, reassign many students). Do not require students to disclose medical details to report non-travel. Show server-confirmed completion only; reconcile optimistic chat posts with a pending/retry state rather than mislabeling unsaved data.

## 5. End-to-end operating workflows

### 5.1 Institution setup and first route

1. Admin configures institution timezone, academic calendar, leave rules and permissions, then creates staff and driver accounts.
2. Admin registers vehicles and creates logical services such as “Bus 07 — Kunnamkulam route”. Example only; actual route data must come from college.
3. Admin chooses mapped stops, draws/imports reviewed road route, defines ordered stops and schedule offsets separately for morning/evening, then publishes the route version.
4. Admin sets service days, timing, default driver/vehicle; CSV input preview detects invalid student IDs, duplicate usernames and improper assignments.
5. Admin assigns students to stops and service(s) with appropriate effective dates and confirms scoped group memberships.
6. Pilot participants sign in and verify own service/stop; driver tests permissions, mock trip and locked-screen updates; staff verifies live console with synthetic data.

### 5.2 Daily journey and student pickup

The system materializes a scheduled trip idempotently for the operative date. Student sees next assigned journey and can report non-travel. Driver reviews only their manifest. Once safely stopped at origin, driver starts trip; backend checks assigned driver/vehicle and trip state; Android begins active location service; server records latest validated point and publishes to authorized viewers. Students see ETA range, stop progression and update freshness. Driver/staff confirm arrival/skip or boarding when safe. Driver ends trip; location sharing ceases, trip summary and unresolved exceptions remain available to staff.

### 5.3 Leave and correction

Student submits date/direction selection after preview. Backend expands bounded dates, validates valid service and cutoff, upserts unique records and updates expected manifest. Acknowledged leave is visible to student and limited staff/driver. Student may cancel within permitted window; if cutoff passed, staff can review and record correction reason. Non-travel status changes expectation only; attendance remains actual separately. A trip already in progress is never retrospectively rewritten silently.

### 5.4 Bus delay

Driver reports predefined delay category/minutes when safely stopped; staff may create/adjust report after confirmation. Backend saves disruption and announcement, publishes an event and attempts notification delivery. Student map and trip header show delay plus latest location/ETA confidence. Staff updates estimate materially rather than spamming every change; resolution ends the active delay indicator while preserving history.

### 5.5 Breakdown and substitute vehicle

Staff opens trip incident, interrupts trip if needed, identifies compatible substitute vehicle, capacity and assigned driver, checks overlap, confirms replacement and records reason. Old tracking session stops if driver/device changes. New assignment and authorized session are created or resumed as appropriate. Logical service, community membership, trip manifest and route remain stable. Students see replacement vehicle and any delay; staff retains before/after audit.

### 5.6 Route change or cancellation

Driver reports obstruction; staff reviews route and affected stop sequence, prepares trip-specific detour, explicitly marks changed/skipped stops and alternate pickup guidance if known, confirms and sends targeted notice. Student sees versioned path and unresolved stops clearly. Permanent route revision is a separate publication for future effective dates. If a trip is cancelled, confirm reason and audience, stop sharing, update trip/leave display, retain historical records and notify the affected riders.

### 5.7 Messaging when connectivity is poor

A message submission uses client ID and server deduplication. Pending UI exists until persistence succeeds; no false “sent” state. On reconnect, clients refresh authorized snapshots and message cursors, then reconnect to group events. Failed push does not erase the message, which is available when the student next opens the app. Urgent matters require an authorized manual contact fallback.

## 6. Business policies and state machines

| Entity | Allowed state progression and rules |
|---|---|
| Trip | Scheduled → Ready → In progress → Completed. Scheduled/Ready may cancel; In progress may interrupt; interrupted may resume or cancel with review. Delay/detour are independent incident flags. |
| Tracking | Awaiting GPS → Live → Stale → Offline; can recover while active. Completed/cancelled → Ended. Captured time, receive time and session are separate. |
| Route version | Draft → Published → Retired. Published geometry remains immutable; corrections create new version or temporary trip override. |
| Leave | Reported → Cancelled, or edited within cutoff. Approval state only if college enables policy. Repeated date+direction does not duplicate. |
| Boarding | Unconfirmed → Boarded / Not boarded, with audited corrections. Not inferred from leave. |
| Disruption | Open → Acknowledged → Resolved. Updates store actor and time; cancellation remains a trip transition. |
| Announcement | Draft → Published → Expired / Retracted. Retractions and material edits remain auditable. |
| Membership | Scheduled → Active → Revoked/Expired, with authorization tied to effective assignments. |
| Account | Invited → Active → Disabled. Credential reset/role change revokes appropriate sessions. |
| Change request | Submitted → Under review → Approved/Rejected/Cancelled; approved updates assignment with effective date. |
| Notification | Pending → Dispatch attempted → Provider accepted/Failed; read/unread is separate. Provider acceptance does not prove delivery. |

Schedule operation uses the institution-local date and effective period. Dates with holidays/exceptions require explicit trip schedule. Capacity defaults to warning and staff confirmation, with safety and college policy controlling boarding; no automatic suggestion to overload a vehicle. Reassignment cannot produce overlapping active directional assignments for a student. Driver and vehicle availability cannot be double-booked. Label all timestamps; when crossing midnight, use service date tied to planned run.

Operational defaults to approve: GPS update 10–15 s, history 60 s, stale warning 30–45 s, offline indication around 90 s, raw samples 7–30 days, text-only groups, ordinary leave is non-travel notification not approval. These values are proposed settings, not confirmed policy. Trip creation is on-demand/idempotent for upcoming service dates with staff preparation; no assumption of a permanently running job.

## 7. Technical architecture and domain model

### 7.1 Logical architecture

| Layer | Components and responsibility |
|---|---|
| Client | Student/staff/admin React PWA; Android driver app |
| Vercel application | Static web, versioned Express API, authenticated Socket.IO gateway |
| Domain services | Transport, GPS, leave, attendance, communication, operations and admin modules |
| Persistence | MongoDB for authoritative data, shared event adapter for realtime fanout |
| External integrations | FCM best-effort push; configurable map tiles and optional route-authoring tool |

Data flow: clients send authenticated requests to Express; domain services validate and persist changes to MongoDB; event adapter fans compact updates out to authorized Socket.IO rooms; clients refresh state after reconnection. Map rendering happens on client, and notification event dispatch uses persisted outbox. No student-facing browser uses database credentials.

- React + TypeScript + Vite PWA. TanStack Query for server state, custom design system/Tailwind, route-based code splitting; MapLibre client rendering with licensed OSM-derived tiles and visible attribution. No paid map API required for fixed route geometry.
- Express + TypeScript + Zod modular monolith on Vercel Functions, separate HTTP and real-time entry points where useful. API routes use domain services, repositories, authorization and centralized error handling. No in-memory durable state, local persistent files, never-ending workers, or deployment-specific business logic.
- [MongoDB Atlas](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) + Mongoose authoritative datastore for all domain state. Reuse connection per warm instance and configure bounded pooling; protect credentials and separate dev/test/prod environment data.
- [Socket.IO for realtime](https://vercel.com/changelog/websocket-support-is-now-generally-available) with automatic reconnection, authenticated subscriptions and shared cross-instance event adapter. Validate real-time behavior on Vercel before rollout; configure WebSocket-only transport if supported and tested to avoid polling stickiness issues. MongoDB persists messages and trip state; sockets carry compact event updates only. [Upstash Redis](https://upstash.com/pricing/redis) pub/sub is a candidate free-tier event adapter, not authoritative storage. Its support, connection limits and usage must be tested; implement an EventBus interface so an alternative can replace it.
- [Firebase Cloud Messaging](https://firebase.google.com/products/cloud-messaging) for out-of-app alerts; persist notifications first. Push transport is best effort, is not the communication record, and must not be the sole emergency channel. Delivery requires supported browser/device, notification permissions and valid tokens.
- Native Android driver app (React Native or a suitable native wrapper with proper location service), foreground service with persistent notification during active trip, app-specific permissions, approved device identity, secure local queue, and battery optimized location update policy. A deployed web PWA cannot promise continuous locked-screen tracking.
- Optional free regional routing/route authoring tool uses permitted OSM extracts or licensed routing service. Save reviewed geometry once per published route; no public route API call per GPS update. Map tile source configurable; [public OSM tiles](https://operations.osmfoundation.org/policies/tiles/) are not unlimited free hosting. Do not bulk-download from a public tile endpoint.
- On Vercel, a bounded event/outbox dispatch attempt is performed after state change; retries require a verified compatible queue/scheduler or staff-triggered retry. No reliance on a long-running in-process background job. Failed notification delivery is shown as pending/failed, not falsely reported successful.

### 7.2 Domain relationships

A physical vehicle and a logical transport service are distinct. Example: Bus 07 (Kunnamkulam service) is a stable community and student assignment, while actual vehicle KL-XX-1234 can be replaced for one trip without losing membership or history. Morning and evening are separate direction schedules, possibly separate geometries and pickup/drop order.

College -> Services -> RouteVersions -> Ordered Stops
College -> Vehicles / Users / Settings
Service + Direction + ServiceDate + Schedule -> Trip
Trip -> Assigned Driver + Vehicle + RouteVersion + Manifest
Student + Service + Direction -> TransportAssignment + Stop
Service -> Community -> Messages
Trip -> LatestLocation + SampledHistory + Disruptions
Student + Date + Direction -> LeaveReport
All sensitive operational edits -> AuditLog

Version routes rather than modifying history; active trips reference an immutable route version or approved trip-specific override. Time is stored UTC, displayed in Asia/Kolkata; serviceDate is the local operational date. IDs are server generated; public display codes are not authorization credentials.

## 8. Data design and MongoDB collections

| Collection | Important fields | Index / invariants |
|---|---|---|
| institutions | name, timezone, status, settings | name or configured identifier |
| users | institutionId, email/loginId, passwordHash, roles, status, tokenVersion | unique institutionId+loginId; normalized email |
| sessions | userId, refreshTokenHash, deviceId, expiresAt, revokedAt | expiresAt TTL; unique token hash |
| studentProfiles | userId, studentNumber, department, year, contact fields | unique institutionId+studentNumber |
| driverProfiles | userId, employeeId, approvedDeviceIds, active | institution scope |
| staffScopes | userId, permittedServiceIds, capabilities | userId |
| vehicles | institutionId, registration, fleetCode, capacity, status, metadata | unique registration within institution |
| services | institutionId, displayCode, name, active, groupId | unique institutionId+displayCode |
| stops | institutionId, code, name, GeoJSON Point coordinates [longitude,latitude], radiusM, active | 2dsphere on GeoJSON Point; unique code |
| routeVersions | serviceId, direction, version, status, orderedStops[{stopId,sequence,scheduledOffsetMin,alongRouteM}], geometry LineString, distanceM, createdBy, effectiveFrom | unique serviceId+direction+version; immutable after publish |
| schedules | serviceId, direction, daysOfWeek, departureLocalTime, effectiveFrom/To, defaultVehicleId, defaultDriverId | no overlapping active effective periods for same schedule; validated |
| calendarExceptions | institutionId, serviceDate, serviceId optional, type, reason | indexed date/scope |
| assignments | studentId, serviceId, direction, stopId, activeFrom, activeTo, status | student+direction+effective date; enforce no overlapping active assignment |
| trips | serviceId, serviceDate, direction, runNumber, scheduleId, driverId, vehicleId, routeVersionId, routeOverrideVersionId, trackingSessionId, status, plannedStartAt, actualStartAt, completedAt, locationState, version | unique serviceId+serviceDate+direction+runNumber; status+date; prevent simultaneous overlapping driver/vehicle use |
| tripManifests | tripId, studentId, assignmentId, stopId, leaveState, boardingState, updatedBy | unique tripId+studentId |
| leaveReports | studentId, serviceDate, direction, tripId optional, state, reportedAt, reasonCategory optional, cancelledAt | unique studentId+serviceDate+direction; audit changes |
| latestLocations | tripId, vehicleId, deviceId, sessionId, sequence, capturedAt, receivedAt, point, speedMps, heading, accuracyM, updatedAt | unique tripId; atomic newest-event update |
| locationSamples | tripId, sessionId, capturedAt, point, accuracyM, sequence, expiresAt | tripId+capturedAt; unique tripId+sessionId+sequence; TTL |
| tripStopEvents | tripId, stopId, status, arrivedAt, departedAt, source, confidence | unique tripId+stop occurrence (sequence) |
| communities | serviceId, mode, name, moderationPolicy | unique serviceId |
| communityMemberships | communityId, userId, role, effectiveFrom, effectiveTo | unique active membership; reassignment revokes old membership |
| messages | communityId, authorId, text, type, createdAt, editedAt, moderationState, clientMessageId | communityId+createdAt+id; unique communityId+authorId+clientMessageId |
| announcements | institutionId, authorId, audience, serviceIds, tripIds, title, body, severity, effective/expiry times, pinned, status | scope + publishedAt; target snapshot/version |
| disruptions | tripId, type, severity, status, delayMinutes, notes, overrideRouteId, createdBy, resolvedAt | tripId+status |
| changeRequests | studentId, type, requestedService/stop, state, reviewedBy, decisionNote | studentId+createdAt; status |
| notifications | recipientId, eventId, type, payloadRef, readAt, createdAt, expiresAt | unique recipientId+eventId; TTL where policy permits |
| pushDevices | userId, deviceId, token, platform, enabled, lastSeenAt | unique token; revoke on logout |
| outbox | eventId, eventType, payloadRef, targetScope, status, attempts, nextAttemptAt, leaseUntil, createdAt, expiresAt | unique eventId; status+nextAttemptAt; TTL on completed events |
| auditLogs | actorId, scope, action, targetId, changedFields, timestamp, requestId, outcome | scope+timestamp; append-only through application |
| idempotencyKeys | actorId, key, requestHash, responseRef, expiresAt | actorId+key unique; TTL |

Avoid unbounded arrays of GPS samples or messages inside vehicle/group documents. Use projections, paginated lists, small connection pools, and lean Mongoose reads. All records scoped by institution, with resource-specific checks. Use database unique constraints and transactions where supported for critical multi-document changes; validate concurrent assignments explicitly. Archive with approved policy; never silently delete required institutional records. Explicitly test indexes and TTL behavior on the chosen Atlas tier.

### Data invariants and schema details
All latest locations store the active tracking session and a monotonic sequence. The GeoJSON LineString route geometry stores ordered longitude/latitude coordinate pairs; each stop occurrence has a unique sequence even if one physical stop repeats. Ensure every collection has institutionId, except strictly subordinate records where enforced through an indexed parent; tenant checks still apply. Update timestamps, server-generated immutable IDs and schemaVersion where migrations need them. Dates and time zones are normalized before validation.

## 9. API and real-time communication

Base path /api/v1. JSON, ISO 8601 UTC times, stable entity IDs, request IDs. Cursor pagination for lists (limit capped), 400 validation, 401 unauthorized, 403 forbidden, 404 not found, 409 conflict, 429 rate limit, 503 temporary service failure. Return {data, meta} or {error:{code,message,requestId}}. Reject unknown or unauthorized mutable fields. Use idempotency keys for trip transitions, leave and messages; ordered GPS events have their own session/sequence deduplication.

| Domain | Representative endpoints |
|---|---|
| Auth | POST /auth/login, /auth/refresh, /auth/logout; POST /auth/invitations/accept; GET /me |
| Student/home | GET /me/transport; GET /me/trips?date=; GET /me/leave; GET /me/notifications |
| Vehicles | GET/POST /vehicles; PATCH /vehicles/:id; POST /vehicles/:id/archive |
| Services & routes | GET/POST /services; PATCH /services/:id; GET/POST /stops; POST /services/:id/route-versions; POST /route-versions/:id/publish |
| Schedule | GET/POST /schedules; PATCH /schedules/:id; GET/POST /calendar-exceptions |
| Assignments | GET/POST /assignments; POST /assignments/:id/reassign; POST /students/import/preview and /commit |
| Trips | GET /trips?date=&status=; GET /trips/:id; POST /trips/:id/start; POST /trips/:id/end; POST /trips/:id/cancel; POST /trips/:id/assign-vehicle |
| GPS | POST /trips/:id/location (single or bounded batch); GET /trips/:id/location; GET /trips/:id/trail; GET /trips/:id/eta |
| Stops/manifest | GET /trips/:id/manifest; POST /trips/:id/stops/:sequence/arrive; POST /trips/:id/stops/:sequence/skip; PATCH /trips/:id/manifest/:studentId |
| Leave | POST /me/leave (date range, directions); PATCH /me/leave/:id; POST /me/leave/:id/cancel; GET /trips/:id/leaves |
| Community | GET /communities; GET /communities/:id/messages?before=; POST /communities/:id/messages; POST /messages/:id/report; POST /messages/:id/moderate |
| Announcements | GET /announcements; POST /announcements; PATCH /announcements/:id; POST /announcements/:id/pin; POST /announcements/:id/retract |
| Disruptions | GET/POST /trips/:id/disruptions; PATCH /disruptions/:id; POST /trips/:id/route-override |
| Requests | POST /me/change-requests; GET /change-requests; POST /change-requests/:id/decision |
| Notifications | POST /me/push-devices; DELETE /me/push-devices/:id; PATCH /me/notifications/:id/read; POST /me/notifications/read-all |
| Admin | GET/POST /users; PATCH /users/:id; POST /users/:id/disable; GET /audit-logs; GET /reports/fleet; POST /reports/exports |
| Health | GET /health (no secret details); authorized GET /ops/health for quota/status indicators |

Never let client specify an arbitrary authorId, role, institutionId, studentId for own actions or destination room without validated authorization. Driver route/vehicle commands need assignment and trip state checks. Admin edits must record actor, reason and changed fields.

### 9.1 Realtime event contract

trip.started, trip.status.changed, trip.location, trip.stop.updated, trip.eta.updated, trip.disruption.created/updated, trip.route.changed, trip.vehicle.changed, trip.completed;
community.message.created/edited/deleted, community.membership.changed, announcement.published/retracted, leave.updated, manifest.updated (staff/driver only), notification.created.

Common envelope: {eventId, type, version, occurredAt, scope:{institutionId,serviceId?,tripId?,communityId?}, data}. Deduplicate by eventId and apply only newer entity versions; GPS uses session/sequence. Client first loads snapshot/cursor then subscribes and reconciles missed updates on reconnect. Pub/sub is ephemeral, so database remains authority for messages, announcements and status. Never put student private leave reasons or full roster in public bus room.

Rooms: authenticated user:<id>, trip:<id>, community:<id>, staff scoped fleet room. On connect verify short-lived access token; join requests verified against current DB assignment. Membership revocation kicks/disconnects old sockets and forces reauthorization on reconnect/token expiry; do not assume socket authorization lasts forever. Scope payload at server. Use heartbeat, exponential backoff+jitter, and bounded reconnect rates. Fall back to slow, visible-view-only snapshot refresh (e.g. 30-60 seconds) with backoff; provide stale state when quota/connection fails. Avoid one DB change stream or independent polling timer per student.

### 9.2 API compatibility and response examples
The API contract is versioned. Use JSON request/response validation at the server and shared Zod packages. GPS input accepts latitude/longitude, capturedAt, sessionId, sequence, deviceId, optional speed/heading and accuracy; server derives trip/driver from verified context. Leave input accepts bounded service-date range and direction(s), optional reason category. Announcement input accepts authorized target scopes, title, body, severity and expiry. Keep the API version stable for older driver builds; breaking changes need coordinated release. Return machine-readable error codes, correlation IDs and user-safe explanations.

## 10. Location tracking and route processing

### Trip lifecycle

Scheduled -> Ready -> In progress -> Completed.
Scheduled/Ready -> Cancelled; In progress -> Interrupted or Completed; Interrupted -> In progress or Cancelled after staff review. Delay and detour are incident overlays, not mutually exclusive trip statuses. An explicit locationState (awaiting GPS, live, stale, offline, ended) is separate so connectivity does not imply trip cancellation.

Starting a trip requires authenticated driver, current assignment, valid route snapshot, vehicle and permission status. Create a tracking session ID. End or cancel stops live sharing, invalidates session, flushes allowed final records, and records status and final manifest. Drivers cannot track outside an authorized active trip.

### GPS pipeline

1. Native location service collects timestamped lat/lon, accuracy, speed and heading when available. Driver app generates increasing sequence numbers for the active tracking session.
2. Upload roughly every 10-15 seconds during journeys (adaptive, less frequently when stationary if safe); optionally batch with capped sample count after reconnect. Never rely on indefinite background web execution.
3. Validate active trip, driver/device, session, lat/lon ranges, timestamps, payload size, rate and accuracy. Flag suspicious jumps and unusable samples; avoid inventing replacement positions. Do not reject actual route deviation just because it is off planned geometry.
4. Atomically update latestLocations if session and event sequence are newer; preserve receive and capture timestamps independently. Older queued points must never move map marker backwards. Store sampled history every 60 seconds or significant turn/stop (configurable).
5. Compute approximate distance along route, next stop, recent speed and ETA; state confidence. GPS trail is actual movement, planned route is separate. Detect stop arrival using radius + consecutive good fixes/dwell and ordered stop sequence; support driver/staff corrections with audit.
6. Publish compact trip.location event only to authorized room. Persist critical transitions first.
7. Student client renders smoothly between known coordinates without pretending to know future position; periodically refresh authoritative snapshot, mark stale and show last received update. An initial example: stale after 30-45s, offline after 90s; tune in pilot. When off-route, show detour/low confidence, not misleading ETA.
8. On connectivity loss, device securely queues bounded records with expiry; UI warns locally. Reconnection sends ordered batch, and server updates newest record safely. After end-trip, historical upload allowed only with short, validated session reconciliation; never reactivate live status.

ETA v1: use distance remaining along saved route plus observed moving speed and stop dwell estimates, bounded by historical/scheduled pace; output range and confidence. Insufficient or stale data -> scheduled time only or unknown. No promise of live traffic awareness.

### 10.1 Technical leave and manifest rules

Student chooses local service date(s) and morning/evening/both. Backend expands date/directions within a capped range, validates existing assignment and institutional cutoff, checks calendar exceptions, and upserts idempotently. Default leave is notification of non-travel, not an approval request; college can enable approval rules separately if necessary. Reason optional and limited visibility, no unnecessary medical details. Before cutoff can update/cancel; after cutoff staff override with reason.

Generate trip manifest from active date-effective assignments. Absence modifies expected list, not actual attendance. Use distinct fields: leaveState = expected/not-travelling (cancelling a leave report restores expected); boardingState = unconfirmed/boarded/not-boarded; optionally alighted. Never infer boarding from lack of leave report. Driver only sees operationally necessary manifest. Staff sees count and roster. Late leave edits update active manifest and notify authorized staff/driver, no disclosure to group. Student receives confirmation and audit history. If vehicle changes, passenger list stays attached to logical trip.

### 10.2 Communication, disruption and notification rules

Every service creates a private group, with membership driven by active student/driver/staff assignments and retained per policy. Reassignment revokes former access promptly, including live subscriptions. Support announcement-only and moderated discussion; start text-only to limit storage and safety risks. Pin/expire announcements, mute ordinary discussion but not necessary operating alerts per policy, report and moderate abuse; sanitize rendering and rate limit. No public group links or arbitrary external file uploads in MVP.

Announcement publish: staff chooses one service, multiple services, active trip or fleet, severity, message and expiry. Server verifies scope, stores record, writes outbox event, broadcasts sockets and sends authorized push. Critical notifications deep-link to authoritative in-app announcement. Device tokens access restricted. Include notification de-duplication by event+recipient. Verify token ownership and invalid-token cleanup.
- Delay: driver/staff declares minutes/category (safe stopped workflow), ETA marks reported adjustment separately; notify affected riders once, update on material changes and resolution.
- Breakdown: staff interrupts trip and publishes status; selects substitute vehicle/driver and reviews capacity/availability. Preserve logical trip and community, version assignments and audit change. Disable old tracking session if driver/device changes.
- Route change: staff previews detour geometry and affected stops; confirm approved temporary override, explicitly mark skipped/changed stops, give alternative stop/time if known, notify impacted passengers. Permanent changes publish a new effective route version, never overwrite historical geometry.
- Cancellation: confirm and record reason, stop tracking, notify impacted students, preserve manifests and history.
- Emergency: display institutional emergency contact and predefined escalation while stopped or delegated. The system is not a replacement for calling emergency services or college transport staff; no promise of guaranteed push delivery.

## 11. Security, privacy and accessibility

- Import institutional users via validated CSV preview/commit; provision invitation codes or institution identity provider if supported. Do not use default shared passwords, arbitrary self-registration or paid SMS authentication. Hash passwords with Argon2id or bcrypt with measured cost. Admin reset and secure first-login/change-password flow; require admin MFA for live deployment (TOTP or institutional SSO).
- Short-lived access JWTs (e.g. 10-15 min); rotating opaque refresh tokens stored hashed server-side, revoke on logout/role change/disable. For web use Secure HttpOnly same-site cookies for refresh and access-in-memory; ensure CSRF protection and origin validation where cookies authenticate mutations. Android secure keystore-backed token storage. CORS strict allowed origins; TLS only; no credentials in logs or client bundle.
- RBAC plus resource scope (institution, service, trip, group, own record); reject horizontal privilege escalation. Recheck authorization for sockets and push audience. Rate limit sign-in, message, GPS, API and bulk operations; auth failure generic, validate inputs, CSP, security headers, safe output rendering, dependency checks.
- GPS of driver/vehicle only during assigned active trip; no student location collection, no tracking outside operation. Restrict driver location history and roster to authorized operational users. Do not expose driver private phone number by default. Never show live locations of unrelated buses to student.
- College approval, appropriate notice/consent, account recovery and retention policy before real data collection. Proposed retention: raw sampled GPS 7-30 days, messages/leave/operational records per institution policy; audit and backup retention separately approved. Free-tier TTL is a design proposal, not legal advice. Deletion/export requests addressed by authorized staff.
- Audit critical edits, role changes, exports, route overrides, manifest corrections, cancellations and manual dispatches; include actor/reason/requestId and minimized changed fields. Never log passwords, tokens, full medical reasons or raw GPS in general logs. Backups encrypted and access controlled.

### Client experience requirements
Use same read/validation semantics on all clients, right-sized text, accessible labels, focus, touch targets and status indicators. Support reduced motion and low-bandwidth text stop timeline. Localize date/time; consider English and Malayalam after confirming college preferences. Never require driver to interact while moving.

## 12. Implementation, deployment and operations

### 12.1 Repository and implementation boundaries

Use one repository with workspace packages; no microservices for the initial version.

```
busync/
  apps/
    web/                    # React/Vite: role layouts and PWA
      src/{features,components,layouts,router,hooks,lib}
    api/                    # Express/Vercel HTTP + websocket entries
      src/
        config/
        middleware/         # auth, authorization, validation, rate limits
        modules/
          auth/ users/ fleet/ routes/ schedules/ assignments/
          trips/ tracking/ leave/ manifests/ communities/
          announcements/ disruptions/ notifications/ reports/ audit/
        infrastructure/    # mongo, event adapter, push, outbox
        utils/
        app.ts
      api/                  # deployment entry points if needed
    driver/                 # Android native/React Native, GPS service
  packages/
    contracts/              # shared Zod schemas, typed domain API/events
    design-tokens/          # palette, spacing, typography
    geo/                    # route/stop math, deterministic unit tests
    config/                 # lint/typecheck shared rules
  docs/                     # ADRs, API contract, deployment + runbook
  scripts/                  # seed/import, backup, data migration
  tests/                    # integration fixtures/e2e/load
  package.json
  .env.example
  .github/workflows/ci.yml
```

Each domain: routes/controllers -> service -> repository -> model; shared authorization policy and event envelope. No direct Mongo access from browser. Use separate Vercel projects from one repo if operationally simpler (web and API); both still hosted on Vercel. Web proxies /api where compatible, otherwise strict cross-origin auth configuration. Test WebSocket upgrade route independently. Use dev-only synthetic seed data. No real college data in public previews.

Env keys (names only): MONGODB_URI, JWT_ACCESS_SECRET or keys, REFRESH_TOKEN_SECRET/pepper, WEB_ALLOWED_ORIGINS, FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_JSON (server-only), EVENT_ADAPTER, REDIS_URL (optional), VITE_API_URL, VITE_WS_URL, VITE_MAP_STYLE_URL, timezone/config identifiers. Never commit .env or service credentials; environment-specific access and secret rotation.

### 12.2 Deployment, costs and capacity

Vercel provides React and Express deployment and WebSockets, but each connection lives within [Function lifecycle](https://vercel.com/kb/guide/real-time-chat-websockets) and may require reconnection. It is not a continuously running Express host. Shared events and durable state are mandatory when requests run on different instances. [Vercel Hobby](https://vercel.com/docs/plans/hobby) is intended for personal/non-commercial usage; obtain eligibility/college approval before official service. Free tiers may throttle or pause; do not claim guaranteed free production operation.

| Service | MVP use | Constraint / fallback |
|---|---|---|
| Vercel Hobby | Web, API, sockets | Personal/non-commercial; quotas, function durations, memory/CPU; load-test then choose eligible plan/institution host |
| MongoDB Atlas free M0 | Core datastore | 512 MB and throughput/transfer constraints; sample history, pagination, retention, monitor size |
| Upstash Redis free candidate | Cross-instance pub/sub | 500K commands/month per published pricing, verify protocol/connection support and quota; replace adapter if too constrained |
| Firebase FCM | Push | Messaging free, delivery/permission/platform limitations; in-app durable notifications |
| MapLibre + OSM-derived tiles | Map | MapLibre and OSM data open; tile provider policy/usage, configurable self-hosting if infrastructure exists |
| Android APK / PWA | Client | Internal deployment avoids store publication fees but may require institutional signing/distribution approvals; existing mobile data and charging still required |

Example workload (not capacity guarantee): 10 buses, 4 hours GPS/day, 22 service days/month, 15s upload = 211,200 position uploads/month; 60s history sampling = 52,800 samples/month before retention. 100 concurrently watching students over same 4h/day, polling every 15s would make 2,112,000 reads/month. With 5-minute WebSocket reconnect ceilings, about 105,600 reconnects/month for those viewers, before real reconnection churn or other traffic. These are request counts only, not CPU/memory/transfer estimates; measure actual billing metrics. Live viewing restricted to journey windows and subscribed groups. Keep Redis event count near update count, not one publish per student.

Free-tier safeguards: no payment method or paid service enabled without user/college decision; budget/quota monitoring; per-service rate caps; bounded payload and GPS archives; map caching per provider policy; text-only messages first; route geometry cached in client for assigned service via authorized API; avoid preload of fleet-wide data for each student. Display stale data honestly if live delivery fails. College-hosted Node/Mongo/Redis/map stack is migration path if existing approved resources are available.

### 12.3 Failure handling and observability

| Failure | Required behavior |
|---|---|
| Driver network lost | Local bounded queue + offline indicator; last-known student position and age |
| Invalid GPS/jump | Mark sample rejected/low confidence; never fabricate |
| Socket timeout/redeployment | Exponential reconnect with jitter, reauthenticate, fetch snapshot/cursor |
| Pub/sub unavailable | Durable writes still accepted when DB healthy; slow snapshot fallback, warn |
| Database unavailable | Return explicit retryable error; do not claim leave/message saved |
| Push delivery fails | Persist in-app notification, retry with bounded attempts; alert staff of critical dispatch failure |
| Map tile unavailable | Text route timeline, stop and last-coordinate fallback; no fake map |
| Route change while active | Versioned override, review affected stops, publish and reconcile |
| Quota reached | Degrade high-frequency noncritical views; notify admin; never silently pretend live |

Collect request IDs, structured error types, response times, GPS age and rejection rate, pending/failed push count, active trips and socket reconnects, DB growth, service quotas and backup checks. Provide operations dashboard. Test restoration and dependency failures. Keep personal data out of logs.

### 12.4 Optional analytics and later features

Operational reports: daily trip completion, delay distribution, average reported delay, route-level performance, expected vs confirmed boardings, vehicle utilization, leave counts, incident resolution. Reports aggregated by date/service; individual records visible only with appropriate authorization. Do not confuse missing GPS/attendance confirmation with no-show. CSV export with safe escaping and audit.

Phase two: QR boarding (short-lived signed trip token; fraud/printing/privacy review), request/approval workflow, optional parent access with explicit authorization, multi-campus or multi-college tenancy, historical ETA calibration, detour suggestions from licensed routing, scheduled reports, richer moderated communication. No paid dependencies necessary for designing these interfaces; evaluate actual cost before enabling.

## 13. Testing, acceptance and launch

Use requirement IDs in test names, synthetic accounts and mock GPS fixtures. The acceptance catalogue complements integration testing; test actual physical driver devices and verify free-tier service conditions before launch. Treat a critical security or privacy failure as a release blocker.

### Test case catalogue

| Test ID | Linked requirements | Scenario and expected result |
|---|---|---|
| QA-01 | AUTH-01–06 | Invalid login, disabled account, stale refresh and unauthorized role access rejected. Admin MFA or institution login verified before real use. |
| QA-02 | FLEET-01, FLEET-03, ASSIGN-01 | Duplicate vehicle, concurrent driver/vehicle assignment, overlapping student direction rejected; valid assignment persisted. |
| QA-03 | ROUTE-01–04 | Invalid coordinate, repeated/out-of-order stop, geometry error, future version and detour: validate, retain history, only approved override visible. |
| QA-04 | TRIP-01–03 | Generate scheduled trip twice, start with wrong driver, duplicate start and end, cancel active trip: unique trip; only valid transitions; tracking ends. |
| QA-05 | GPS-01–05 | Simulate live device, delayed packets, duplicated sequence, poor accuracy, offline queue and reconnect; newest valid point persists, stale warning appears. |
| QA-06 | GPS-03–04, COMM-04 | Change service ID directly or request other socket room. Server rejects unauthorized live GPS/community access. |
| QA-07 | ETA-01, GPS-06–08 | Stops with fresh/stale, off-route and insufficient speed data; ETA range/unknown labeled, stop overrides audited. |
| QA-08 | LEAVE-01–04 | Both directions, holiday, multiple dates, duplicate request, cutoff, late override and cancellation; correct expected manifest and scope. |
| QA-09 | ATT-01–03 | Report non-travel, then board unexpectedly; record actual attendance separately; count and corrections remain consistent. |
| QA-10 | COMM-01–04 | Send with duplicate client ID, reconnect, pin, revoke old service membership; one message persisted, unauthorized access removed. |
| QA-11 | ANN-01–02, NOTIF-01–03 | Target service, fail push, retry, retract; notice available in app, unrelated users excluded, read distinct from provider acceptance. |
| QA-12 | OPS-01–04 | Delay, substitute bus/device, temporary detour, cancellation; correct route, notification, preserved community and trip history. |
| QA-13 | OPS-05–06, ADM-01–04 | Fleet filters and exception states, scoped reports, export, denied role actions, audit; failed dispatch and stale GPS visible. |
| QA-14 | NFR-01–05 | Locked-screen Android, restricted location permission, network loss/restore, separate backend instances, reconnect storm, map unavailable. |
| QA-15 | NFR-06–11 | Accessibility/keyboard, low-end phone, privacy and retention, secrets/logging, backup restore, deployment quota test, operational manual fallback. |

Test organization:
- **Unit:** validation, authorization policy, state machine, time/cutoff logic, GPS ordering, route distance, geofence, ETA, dedupe and notification targeting.
- **Integration:** API, real MongoDB test cluster or equivalent disposable replica set, transaction and index behavior, persistence/retry and cross-instance pub/sub.
- **Contract:** common JSON schemas, API response errors, Android client compatibility, versioned event envelope and reconnect cursor.
- **End to end:** complete student, driver, staff and admin task flows, including negative paths and permission changes.
- **Physical-device:** actual Android permission, foreground notification, locked screen, ordinary battery restrictions, weak network, upload reconciliation and stop sharing.
- **Performance and recovery:** simulated bus telemetry plus realistic peak viewers, continued messages after WebSocket timeout, quota monitoring, DB and event-adapter errors, restore backup and compare sample records.

### Non-functional requirements and release evidence

| ID | Requirement | Evidence before rollout |
|---|---|---|
| NFR-01 | Real-time freshness with truthful last-known state | Measured delay, freshness thresholds, map fallback |
| NFR-02 | Cross-instance delivery and durable reconnect | Separate instances, timeout/restart and missed-event recovery |
| NFR-03 | Network resilience | Physical driver loss/reconnect, bounded queue |
| NFR-04 | No single process memory as authority | Server redeploy retains trips and messages |
| NFR-05 | Native trip-only tracking | End/permission/restart tests; no unwanted collection |
| NFR-06 | Accessible responsive UI | Keyboard, contrast, screen reader, low-end phone |
| NFR-07 | Privacy and least privilege | Negative access tests, token revoke, approved policies |
| NFR-08 | Data integrity | Dedupe, concurrency, versioning and audit tests |
| NFR-09 | Recoverability | Encrypted tested backup/restore and operator runbook |
| NFR-10 | Cost guardrails | Quota/load measurement and approved plan eligibility |
| NFR-11 | Operational fallback | Staff contact instructions and rehearsed disruption escalation |

Acceptance checklist: no critical security/authorization defects; complete critical journeys; correct role-scoped records; actual driver tracking verified; valid route data reviewed; no stale-as-live display; notifications and fallback explained; backup recovery verified; load/quota and provider terms reviewed; approved institutional privacy and safety policies; staff and driver trained. Log final sign-off and known limitations rather than claiming zero defects.

## 14. Delivery backlog, risks and decision register

### 14.1 Development and staged rollout

| Stage | Deliverables | Exit gate |
|---|---|---|
| P0 foundation | Monorepo, CI, typed contracts, DB, auth, scopes, fake data, Vercel dev | Role boundary and account disable tests |
| P1 transport data | Services, vehicles, stops/routes, schedules, CSV import and student assignments | Direction-aware assignments, immutable route versions, no active conflicts |
| P2 live tracking | Trips, GPS service, map, stop timeline, snapshot, event adapter, stale/offline | Physical Android and cross-instance reconnect tests |
| P3 communication | Communities, membership, leave, attendance, announcements, notifications | Access revocation, persistence, exact manifest, outbox failure visibility |
| P4 operations | Staff fleet, delay, detour, substitute/cancellation, health, audit | Complete disruption scenarios, manual fallback |
| P5 readiness | Security, accessibility, reports, backup, load simulation and runbook | Approved small pilot on one service |
| P6 pilot expansion | Review actual measurements and rider feedback; fix issues | College sign-off and confirmed capacity/operating plan |

Begin with synthetic test data and a single route, then a limited consented real pilot. Do not roll out to every bus based only on a successful demo. Calendar timing, routes, staffing and expected concurrency depend on the college; do not invent a calendar date or commitment.

### 14.2 Risk register

| Risk | Impact | Mitigation / decision owner |
|---|---|---|
| Free-tier resource caps or unsuitable plan terms | paused service, missed live updates | Measure load; verify plan eligibility; institutional IT/sponsor approves migration before rollout |
| Driver phone locked or background permission restricted | stale GPS | Native foreground service, real-device tests, device checklist, manual contact fallback |
| Weak mobile coverage | delayed position/update | Bounded queue and offline indicator; retain last-known with timestamp |
| Reconnect or event adapter outage | inconsistent live clients | Persist authority in MongoDB, snapshot reconciliation/backoff and slow scoped refresh |
| Wrong route or stop data | wrong rider guidance | College reviews imported geometry, direction/stop order and versions |
| Cross-service data disclosure | privacy harm | Server role/resource checks, socket reauth, negative authorization tests, audit |
| Driver interacting while moving | safety risk | Large predefined controls only while safely stopped; staff handles complex communication |
| Push failure or disabled notifications | missed notice | In-app persistence and manual channel for urgent messages; show delivery limitation |
| Unbounded history/messages | storage quota exceeded | Sampling, paging, approved retention, text-only baseline and monitoring |
| Duplicate/concurrent transitions | incorrect trip/manifests | Idempotency, unique indexes, expected-state/version checks, transactions |
| Misleading ETA | student misses bus | Range/confidence, stale/unknown labels, actual route progress, pilot calibration |
| Unreviewed data policies or APK distribution | blocked college adoption | Sponsor, IT and transport policy approval before real information or installation |

### 14.3 Decisions proposed for implementation

| Decision | Reason |
|---|---|
| Busync name; one college initially | Focus first release; keep institution scope in data model |
| Logical service separate from vehicle | Substitute and route operations do not break groups or assignments |
| Direction-specific route/leave/assignment | Morning and evening may use distinct stops/services |
| Native Android driver client | More reliable active locked-screen GPS than browser-only PWA |
| Web PWA for other roles | One installable/responsive experience without app-store fee requirement |
| Free-tier-first Vercel, MongoDB Atlas and FCM | Fit MERN while preserving migration path |
| Shared event adapter | Vercel function instances cannot be authoritative in-memory bus rooms |
| Text-only private communities | Reduce scope, storage and moderation burden |
| Leave distinct from attendance | Expected riders are not evidence of boarding |
| Versioned routes and explicit stale state | Preserve historical truth and avoid misleading guidance |

### 14.4 College confirmation checklist

- Number of buses, actual operating schedules, student count and peak concurrent viewers.
- Reviewed stop coordinates, route geometry and distinct morning/evening service arrangements; calendar exceptions.
- Existing student IDs and signup/invitation policy; optional college identity provider.
- Drivers' available Android models, mobile data, power/charging and approved app distribution/testing.
- Which staff can moderate, publish announcements, approve substitutions and temporary detours.
- Leave cutoff, whether approval is needed, edit/cancel policy and stop change request rules.
- Data retention, backup privileges, notification and contact policy, privacy notice and location collection authorization.
- Critical incident escalation contacts and alternative communication for service outage.
- Vercel plan eligibility, quotas and available campus infrastructure; approval before any cost commitment.
- Accessibility/language preference, including whether Malayalam localization is needed.

These are open institutional decisions, not blockers to writing code against synthetic data. Before implementation, use defaults only as configuration, not hard-coded college policies.

### 14.5 Handoff instructions for developers

Use this full specification as the product baseline. Implement in phase order and link issues/PRs/tests to requirement IDs. Before UI polish, demonstrate real vertical slices using synthetic records: create service/route, assign student, start trip, update location, report leave, confirm manifest, post announcement and switch substitute. Every button and critical action must connect to a functioning API or be clearly labeled unavailable. Do not hard-code mock data into production screens. Keep implementation decisions in architecture decision records, log scope changes, and update docs when a requirement changes. No paid service, real institutional data import or production deployment without owner approval.

## 15. Technical references

- Vercel Express deployment: https://vercel.com/docs/frameworks/backend/express
- Vercel native WebSocket availability: https://vercel.com/changelog/websocket-support-is-now-generally-available
- Vercel connection lifecycle: https://vercel.com/kb/guide/real-time-chat-websockets
- Vercel functions limits: https://vercel.com/docs/functions/limitations
- Vercel Hobby plan: https://vercel.com/docs/plans/hobby
- MongoDB free-cluster limitations: https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/
- Upstash current free pricing: https://upstash.com/pricing/redis
- Firebase Cloud Messaging: https://firebase.google.com/products/cloud-messaging
- MapLibre: https://maplibre.org/projects/gl-js/
- OSM public tile policy: https://operations.osmfoundation.org/policies/tiles/

Provider limits can change. Validate at implementation and pilot deployment. This architecture is a planning specification, not a tested production system.

## 16. Two-developer delivery plan and merge-conflict prevention

This section defines ownership for a two-person team and is authoritative for collaboration, repository paths and handoffs. It supplements the product requirements and replaces any assumption that both developers independently build all portals. The proposed assignment is Abhin as Developer A (transport and tracking) and teammate as Developer B (people, communication and web experience). Swap the complete ownership areas before starting if skills or availability favor the reverse. No name, GitHub handle or workload estimate is assumed for the teammate.

### 16.1 Ownership principle

Use one MERN monorepo, one Express application, one database model per entity and one React web app. Divide work by domain, not by frontend versus backend: each developer delivers their own domain's API, validation, database schema, web feature and tests. The native Android driver client has one owner. Both developers review shared interfaces, but exactly one person edits any shared file. Avoid a long-lived branch for each person; merge small reviewed feature branches into main frequently.

### 16.2 Developer A — transport, tracking and infrastructure

| Work package | Deliverables and requirement coverage |
|---|---|
| A01 Foundation | Initialize workspaces, API entry, Mongo connection, request/error conventions, rate-limit framework, event adapter, outbox engine, server configuration, CI, Vercel deployment scaffolding and root dependency lockfile. |
| A02 Fleet and services | Vehicle CRUD, service creation and archive, vehicle-driver schedule validation, substitution rules; FLEET-01–03 (B provisions people; A links their records). |
| A03 Routes and scheduling | Stops, directional route editor and saved geometry, publish version, schedules, holiday exceptions, reviewed trip-specific overrides; ROUTE-01–04. |
| A04 Trips | Idempotent trip generation, ready/start/end/cancel, tracking sessions, driver/vehicle changes, stop arrival/skip; TRIP-01–03 and GPS-06. |
| A05 GPS and ETA | Driver location ingest, latest point/history, offline reconciliation, stop progress, confidence-based ETA, stale/offline handling, student map and staff fleet; GPS-01–08, ETA-01. |
| A06 Android driver app | Entire apps/driver tree: sign-in using B auth API, assigned journeys, foreground location, native permissions, network queue, manifest using B API, safe status/incident screens and notification presentation using B API. |
| A07 Disruptions | Delay, breakdown, substitute, detour, cancellation, staff live fleet, transport escalation and health view; OPS-01–06, ADM-04. B sends announcements and notifications through published contracts. |
| A08 Reliability | Server/DB/event-adapter health, backup/restore, quota/load measurement, GPS simulator, Android physical-device tests, build/deploy docs and operational fallback. A is integration maintainer. |

A owns transport widgets and pages inside the web app, not the entire student, staff or admin portal. No second authentication service, membership system, manifest API or push sender may be created inside A's modules.

### 16.3 Developer B — identity, students, communication and web foundation

| Work package | Deliverables and requirement coverage |
|---|---|
| B01 Web and identity | React shell, role routing/navigation, PWA, reusable visual components, shared tokens, login/invite/reset/refresh/logout, admin MFA or institution identity, server authorization and scopes; AUTH-01–06. |
| B02 People and assignment | User/student/driver/staff profiles, CSV preview/commit, user roles and scope editor, direction-specific student assignment and change requests; ASSIGN-01–03. A provides valid service/stop/schedule and capacity queries. |
| B03 Leave and attendance | Leave date/direction, cutoff, edit/cancel, per-trip expected manifest, leave impact, boarding confirmation and reporting counts; LEAVE-01–04, ATT-01–03. A's driver app consumes these APIs. |
| B04 Communities | Provision group per service, membership and revocation, private messages, read/pagination/reconnect, moderation; COMM-01–04. A creates service through the integration workflow. |
| B05 Announcements and notifications | Targeted publish/retract, pinned announcements, durable inbox, FCM delivery, device registration, preferences and approach-stop notification consumer; ANN-01–02, NOTIF-01–03. A publishes transport events; B decides eligible audience and delivery. |
| B06 Staff/admin management | User, assignment, community, announcements, leave, attendance, settings, audit pages; admin overview composition and reports/export; ADM-01–03. A supplies transport widgets/read APIs and health. |
| B07 Student experience | Home composition, assigned journey cards from A, community, leave, notification inbox, profile/change requests, support navigation and role-aware states. A owns map, trip/stop panels and transport API. |
| B08 Quality | Web accessibility and responsive tests, denied-account/role/scope checks, manifest/group/notification consistency, CSV/import and report privacy; user-flow documentation. |

B does not implement a second trip generator, route editor, GPS collector, ETA service, socket gateway or alternative driver app. B owns operationally necessary driver-facing backend endpoints, not native client files.

### 16.4 Screen ownership and integration

| Portal | A owns | B owns |
|---|---|---|
| Student web | Track page, map, ETA, stop timeline and reusable trip status cards | App shell, home assembly, login, community, leave, inbox, profile/change requests |
| Driver Android | Every native screen and native integration, including API consumers for manifest/auth/push | Backend identity, manifests, notices, devices; no edits to apps/driver |
| Staff web | Fleet map, trip detail shell, disruption console, routes/schedules and health | Manifest/leave components mounted in trip detail, students, community, announcements, report views |
| Admin web | Fleet, routes/stops, calendar, transport health view | Overview shell, users, roles, assignments, policies/settings, communication, analytics and audit |

For composed pages, the shell owner imports exported components of the other owner. A owns staff trip detail shell; B exports manifest/leave panels. B owns student home and admin overview; A exports trip/fleet/health cards. Each component must handle loading, empty, stale/disabled and failure states. B alone registers web routes and main navigation. A alone mounts API domain routers in the server entry. Other developers request changes through a small PR or issue with the exact route, export and permission.

### 16.5 Repository path ownership

The following extends the repository tree in section 12.1. During P0, both developers approve these paths and create the skeleton. Names are the proposed implementation paths; do not create alternative duplicate folders. Each domain owns its own controller, service, repository, model, validation, contract and tests.

| Owner | Paths reserved for that owner |
|---|---|
| A | apps/api/src/modules/{fleet,routes,schedules,trips,tracking,disruptions,health}/; apps/api/src/workflows/ for cross-domain commands; apps/api/src/infrastructure/{mongo,events,outbox}/; apps/api/src/config/, utils/, app.ts, deployment entries and general middleware except B's auth/scope functions |
| A | apps/web/src/features/transport/ (all A map/trip/fleet/route/schedule/disruption components and pages); apps/driver/; packages/geo/ |
| B | apps/api/src/modules/{auth,users,assignments,leave,manifests,communities,announcements,notifications,reports,audit}/; apps/api/src/middleware/{auth,authorize}/; apps/api/src/infrastructure/push/ |
| B | apps/web/src/features/{identity,people,leave,communities,notifications,reports,admin}/; apps/web/src/{components,layouts,router,hooks,lib}/, PWA config, app entry and styles; packages/design-tokens/ |
| A | Root package.json and lockfile, packages/config/, API/driver workspace manifests, .env.example, CI workflows, Vercel configuration, scripts/backup and shared seed/index runner, docs/API index, README and main documentation. A merges dependency requests from B. |
| B | Web workspace manifest/config, transport-agnostic client SDK, auth client and notification service worker; scripts/import; B creates domain seeds and model/index registrations in B modules. Web dependency changes must be coordinated with A before the single lockfile is regenerated. |
| Per domain | packages/contracts/src/transport/ (A); packages/contracts/src/people/ and engagement/ (B); tests/transport/ (A), tests/people/ and engagement/ (B); docs/adr/ with unique issue-ID filenames. |
| A | packages/contracts/src/common/ and index.ts, contract package build/export config, scripts/seed orchestration, tests/e2e/ integration harness and shared fixtures, CODEOWNERS and PR template. B contributes cross-domain test cases through separate files and review. |

No cross-owner edits by default, including generated files, global CSS, package locks, router indexes, schema indexes or configuration. The owner performs shared-file edits after a request. If necessary, a short explicitly agreed handoff can transfer a file for one PR; record it and restore ownership afterward. A builds and updates the root lockfile; never merge two independent lockfile changes. For atomic package additions, A coordinates the manifest/lockfile PR with the consuming developer. Do not commit build output or local environment files.

### 16.6 Data and API ownership

| Owner | Collections and related API responsibilities |
|---|---|
| A transport | vehicles, services, stops, routeVersions, schedules, calendarExceptions, trips, latestLocations, locationSamples, tripStopEvents, disruptions; vehicle/service/route/calendar/trip/location/ETA/disruption/health endpoints. |
| A infrastructure | outbox and idempotencyKeys; database connection, event bus, shared event envelope, durable dispatch mechanics and command infrastructure. |
| B people | institutions, users, sessions, studentProfiles, driverProfiles, staffScopes, assignments, changeRequests, auditLogs; auth, user/role, import, assignment, request and audit endpoints. |
| B engagement | leaveReports, tripManifests, communities, communityMemberships, messages, announcements, notifications, pushDevices; leave, manifest, community, announcement, notification and device endpoints. |
| B read models | Owns reports/export and admin overview query composition; calls A and B domain query services, not foreign repositories directly. |

Only the owning module writes its collection or defines its schema, indexes and migration. Other modules consume explicit service interfaces or published DTOs; do not import another domain's Mongoose model or update its collection directly. Keep a single MongoDB source of truth. A orchestrates cross-domain business commands; owners provide transaction-aware service methods so a required atomic change succeeds or rolls back together. Persist audit and required outbox records in the same transaction where supported. Do not use asynchronous delivery alone for immediate authorization revocation or correctness-critical records. Use idempotent retries and reconciliation for downstream notification delivery.

### 16.7 Contract-first handoff matrix

Before development beyond P0, approve shared vocabulary, object IDs, ISO UTC timestamps plus local serviceDate, directions, role/scopes, trip/location states, error envelope and pagination, route/stop representation, event envelope and idempotency. Keep request/response examples and JSON/Zod schemas in owner-specific contract files. Agree endpoint names in section 9, typed payloads and stable test fixtures before implementing callers. The following is the minimum producer-consumer interface, not a claim that endpoints already exist.

| Producer → consumer | Contract and required behavior |
|---|---|
| B → A | Auth login/refresh/logout, GET /me, role and scope claims, server authorize helpers. A's HTTP routes, sockets and driver sign-in use them; revoke access promptly after disable or reassignment. |
| A → B | GET /services, stops, schedules, trips and validated transport query services; assignment selection must reject invalid stops/directions and conflicting capacity. |
| B → A | Assignment lookup and current service-scoped permission decision; A uses this for student map and socket room checks. Never trust arbitrary IDs from the client. |
| A → B | Service creation workflow calls B ensureCommunity; archive/reassignment integrates B membership update; unique service group and active access must stay consistent. |
| A → B | Trip generation/start workflow calls B ensureTripManifest(trip snapshot, transaction), and trip end stores final state; B generates from date-effective assignments and leave. |
| B → A | Assignment/leave changes update B manifest and group scope in the transaction or authoritative workflow; B provides GET /trips/:id/manifest and PATCH /trips/:id/manifest/:studentId. A renders driver manifest and B staff panel. |
| A → B | Trip lifecycle, location, stop, disruption, route override and vehicle change events with eventId, scope, versions and timestamps. B subscribes and produces targeted persistent announcements/notifications when policy requires. |
| B → A | Community/message/announcement/manifest/notification events through A event adapter, plus authorized subscription policy. A owns gateway connection/reconnect; B owns domain event and payload. |
| Both via B | B provides appendAudit(actor, action, resource, changes, context); A passes request IDs and reason for privileged transport actions. B owns audit query and redaction. |

Integration notes: A owns cross-domain workflow entry points and owns registering B's exported workflow services; B owns the implementations for assignments/memberships/manifests. A also exposes a narrowly scoped query interface for transport validation rather than exporting repositories. For group and manifest consistency, reconcile within authoritative command boundaries; publish after commit. If a shared schema needs a breaking change, open a contract PR first, obtain consumer approval, merge compatible changes, then remove the deprecated field only after all clients, including older Android builds, are compatible. Use mock handlers only in development and tests; never duplicate server logic or return fake live data in production.

### 16.8 Parallel delivery milestones

| Stage | A's deliverable | B's deliverable |
|---|---|---|
| P0 shared baseline | Monorepo skeleton, API/DB/CI, health, common contracts, seed runner | React shell, design tokens, auth/scope contract, synthetic identities and role routes |
| P1 transport setup | Fleet/services/routes/stops/calendar; transport fixture and query contract | Users/CSV/scopes, assignment forms and APIs, group provisioning and membership fixture |
| P2 journey + rider workflows | Trip generator/current journey, driver GPS, map/ETA, offline and stop state | Leave, manifests/boarding, student home, driver API handoff, role guards |
| P3 communication | Event gateway, reconnect/snapshot, native notices/manifest UI and event producer integration | Bus groups/chat, announcement, inbox, FCM/device endpoints, push consumer |
| P4 operations | Disruption, detour/substitution/cancel, staff live fleet and health | Staff leave/group/moderation tools, admin overview/settings/audit/reports |
| P5 release readiness | Android device tests, GPS and cross-instance load, backup and deployment | Scope regression, accessibility, leave/chat/notification tests and guide |
| P6 pilot | A coordinates technical rollout and incident/runbook | B coordinates user-flow validation and staff feedback; both review go/no-go |

Stage gates follow section 14.1. P0 must merge before independent feature branches; A and B then work simultaneously against shared synthetic fixtures and approved contracts. At each stage demonstrate one end-to-end path with real integration and review outstanding issues. P2 integration requires P1 route/assignment data, P3 requires the event envelope and P2 trip actions, P4 requires both transport and communication events. Do not wait until the last day to integrate. If one workstream is blocked, work on independently testable owned functions and UI against mocks. Do not develop duplicate functionality.

### 16.9 Git workflow and merge protocol

Main is the only long-lived integration branch and always the target for PRs. Create a new short feature branch from current main for every issue, e.g., feat/a-trip-start, feat/b-leave-form, fix/a-gps-ordering. Prefix branch/issue names with A or B and link requirement IDs. No direct pushes to main after bootstrap. Configure branch protection and review requirements if repository plan supports them; otherwise enforce the same rules manually. Keep changes narrow; no unrelated formatting or dependency upgrades in a feature PR.

```bash
git switch main
git pull --ff-only origin main
git switch -c feat/a-trip-start
# Edit only owned paths; test and inspect the diff.
git add <owned-files>
git commit -m "feat(trips): implement authorized trip start"
git push -u origin feat/a-trip-start
# Open a pull request into main; the teammate reviews.
git fetch origin
git merge origin/main
# Resolve conflicts, rerun tests, then push the updated branch.
git push
```

Use the same pattern for B's branches. Do not rebase or force-push a branch another person is using. Prefer squash merge after the feature passes CI and receives the teammate's review. Delete merged branch; pull latest main before starting the next task. Do not use git add . if it would stage unrelated or secret files; inspect git status and git diff --cached. Never use git reset --hard, force push, or blanket ours/theirs to make a conflict disappear. The file owner and other developer inspect the intended changes, reconcile, and rerun affected tests. A resolves shared server/root/contract-index/lockfile conflicts; B resolves web-shell conflicts; domain owners resolve their own domain changes. For a dependency conflict, A regenerates the lockfile from the agreed manifests using the pinned package-manager version.

### 16.10 Working agreement and acceptance

- Each task is an issue containing requirement IDs, owner, owned paths, API/contract dependencies, expected behavior, test plan and status. No task has two editors.
- Before touching a non-owned path or changing a public contract, request the owner to make the change; both approve cross-domain contract changes. Make the shared-file change first, then consume it from a fresh main.
- PR template: summary, issue/requirement IDs, changed paths, contract/migration impact, test evidence, screenshots for UI, and any known limitations. A failing test, broken build, leaked data or incompatible contract blocks integration.
- A owns QA-03/04/05/07/12/14 and transport portions of QA-02/06/13/15; B owns QA-01/08/09/10/11 and people/communication portions of QA-02/06/13/15. A maintains integrated E2E harness; both reproduce the shared scenarios together without modifying each other's tests. A leads NFR-01–05, 09–11; B leads NFR-06–08; both review cross-domain privacy/data integrity and deployment readiness.
- Use separate local databases or isolated test prefixes and synthetic data; never commit credentials, real location history or student records. Only A changes deployment settings or merges releases; B reviews. The team agrees environment variables, API base URL, dev ports and fixture IDs during P0.
- Daily sync: share completed work, next owned issue, contract changes needed and blockers. At least once per milestone run integration together from main, not from two unrelated branches. Keep issue board and documentation current; A is documentation/README editor and B submits requested amendments.
- Definition of done: requirements satisfied, correct authorization and validation, durable data behavior, positive and negative tests, lint/typecheck/build/CI passed, failure states communicated, reviewer approval, and merged to main. The college pilot additionally requires section 13 sign-off and section 14.4 decisions. No claim of zero conflicts or real-world readiness before actual testing.

### 16.11 First session checklist

1. Confirm who takes A and B, exchange GitHub handles, agree one remote repository and invite the teammate.
2. A creates the root skeleton on one bootstrap branch, B supplies the web shell and auth interface in a second coordinated PR, both approve common conventions and fixtures. Merge these before building dependent features.
3. A establishes branch protection if available, CI, CODEOWNERS entries with real handles and PR template. Agree exact dependency versions and commands; write them in README after verifying scripts.
4. A opens A01–A08 issues and B opens B01–B08 issues with smaller feature sub-issues. Assign one owner to every sub-issue. Commit contracts before callers.
5. Begin P1 in parallel: A builds service/route/calendar; B builds user/assignment/community. Run a synthetic demo from main where an admin creates a route, a student is assigned, the group membership exists and an authorized user sees only that route.
