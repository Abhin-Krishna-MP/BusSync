# Developer B web flows

The Busync PWA provides student, transport staff, and administrator portals. See the [API integration guide](../../../../api/src/modules/auth/README.md) for the synthetic preview and the transport handoff.

- Students can view assigned services and upcoming journeys, preview and report non-travel, edit eligible reports, request assignment changes, participate in their bus communities, and read their inbox.
- Staff can find scoped journeys, filter manifests by stop, record boarding when transport confirms a safe stopped state, correct leave with a reason, and work with service communities and notices using assigned permissions.
- Administrators can invite and disable accounts, assign roles and service scopes, preview and commit CSV imports, review change requests, export aggregate reports, and inspect audit records. One-time account links are shown for private delivery.
- The installed PWA uses cached public assets and shows connection state. API responses and private records are fetched using the current session. Community and inbox views recheck on reconnect and when the view is visible.
- Browser push uses public Firebase web settings `VITE_FCM_API_KEY`, `VITE_FCM_PROJECT_ID`, `VITE_FCM_SENDER_ID`, `VITE_FCM_APP_ID`, and `VITE_FCM_VAPID_KEY`. From **My profile**, register the browser and allow push in preferences. Native clients register through the push-device API.

For a keyboard and responsive check, tab through the sign-in form, verify the skip link and route focus, then check the student and staff portals at desktop and 390 px. Use the mobile bottom bar for common actions and More for the full portal menu. Verify keyboard focus returns when More closes and record cards remain readable at 320 px. Confirm a denied portal, an offline banner, an empty service list, draft or failed submission feedback, and a completed operation using the relevant fixture or account.

The sign-in artwork is drawn with CSS. The locally hosted font files are in the [fonts directory](../../styles/fonts/). [Manrope license](../../../public/licenses/manrope-OFL.txt) · [Space Grotesk license](../../../public/licenses/space-grotesk-OFL.txt)
