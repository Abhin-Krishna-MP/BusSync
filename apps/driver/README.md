# Busync Driver

The Android app uses the deployed Busync API for driver sign-in, assigned journeys,
boarding and notices. Location requires a started trip, precise location permission and
a visible foreground notification. The app retries recent encrypted GPS records after a
connection loss and stops sharing when the server rejects the active session.

## Build and run

- Install JDK 17, Android SDK Platform 35 and the Android SDK build tools.
- From `apps/driver/android`, run `./gradlew :app:assembleDebug :app:lintDebug`.
- Install `app/build/outputs/apk/debug/app-debug.apk` with `adb install -r`.
- Enter the HTTPS origin of the API and use a synthetic driver account assigned to a ready trip.
  For development, the emulator can use `http://10.0.2.2:3000`. A USB-connected device can use
  `adb reverse tcp:3000 tcp:3000` and `http://127.0.0.1:3000`.

The app presents the authenticated inbox. To enable device notifications, build with
Firebase configuration and register the phone from the inbox. Device and configured FCM
delivery verification are pending. See [Developer A operations](../../docs/developer-a-operations.md) for test steps.
