# Developer B web flows

The Busync PWA provides student, transport staff, and administrator portals. See the [API integration guide](../../../../api/src/modules/auth/README.md) for the synthetic preview and the transport handoff.

- Students can view assigned services and upcoming journeys, preview and report non-travel, edit eligible reports, request assignment changes, participate in their bus communities, and read their inbox.
- Staff can find scoped journeys, filter manifests by stop, record boarding when transport confirms a safe stopped state, correct leave with a reason, and work with service communities and notices using assigned permissions.
- Administrators can invite and disable accounts, assign roles and service scopes, preview and commit CSV imports, review change requests, export aggregate reports, and inspect audit records. One-time account links are shown for private delivery.
- The installed PWA uses cached public assets and shows connection state. API responses and private records are fetched using the current session. Community and inbox views recheck on reconnect and when the view is visible.
- Browser push uses public Firebase web settings `VITE_FCM_API_KEY`, `VITE_FCM_PROJECT_ID`, `VITE_FCM_SENDER_ID`, `VITE_FCM_APP_ID`, and `VITE_FCM_VAPID_KEY`. From **My profile**, register the browser and allow push in preferences. Native clients register through the push-device API.

For a keyboard and responsive check, tab through the sign-in form, verify the skip link and route focus, then check the student and staff portals at desktop and 390 px. Use the mobile Menu to reach Leave, Communities, Inbox, and Trip manifests. Confirm a denied portal, an offline banner, an empty service list, draft or failed submission feedback, and a completed operation using the relevant fixture or account.

The sign-in photo [campus-shuttle.webp](../../../public/campus-shuttle.webp) was generated with the built-in imagegen tool. It uses the prompt “Use case: photorealistic-natural. Asset: Busync web sign-in panel, a 2:3 portrait editorial photograph. A single cream and forest-green college shuttle bus seen from its front three-quarter angle on a leafy South Indian campus road, framed by mature trees and a contemporary understated academic building. Soft cloudy morning light, subtle film grain, gentle green and warm neutral palette, paved curb, authentic everyday transport photography. Place the bus in the central lower half, with clear visual separation from trees. No people in foreground, text, logos, legible plates or watermark.”
