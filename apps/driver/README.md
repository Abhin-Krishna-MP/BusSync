# Busync Android driver

Developer A owns the entire driver workspace. B supplies the auth, manifests, notices and push registration interfaces. Phase 0 records the native workspace layout and the interface handoffs. The current environment has ADB, lacks Android SDK build tools and platforms, and cannot start its ADB listener within the sandbox. No Android project has been generated or built.

## Native setup

Use the [React Native Android environment setup](https://reactnative.dev/docs/set-up-your-environment) and install Android Studio, the SDK platform/build tools and JDK required by the chosen React Native release. The community setup currently recommends JDK 17. Configure `ANDROID_HOME`, put the SDK's `platform-tools` on PATH and confirm an emulator or device with `adb devices`. Choose a supported React Native release and its compatible Community CLI, Android Gradle Plugin and Gradle wrapper versions together.

Generate the native template outside the repository first, using the [React Native Community CLI](https://reactnative.dev/docs/getting-started-without-a-framework). Substitute the agreed versions in the command.

```sh
npx @react-native-community/cli@<cli-version> init BusyncDriver --version <react-native-version> --skip-install
```

Move the Android project, Metro/Babel config, native entry point and application source into `apps/driver`. Merge the template manifest into the existing workspace manifest, retain the single root npm lockfile, configure Metro to resolve linked workspace packages and agree the Android application ID. Keep the generated React/React Native versions compatible with the workspace. Then install at the repository root, and check Metro and the debug build.

```sh
npm install
npm run start --workspace=@busync/driver
npm run android --workspace=@busync/driver
# Direct Gradle build after Android has been initialized
cd apps/driver/android
./gradlew assembleDebug
```

The Metro and Android scripts above are the commands to add from the generated template. For USB debug against the local API, use `adb reverse tcp:3000 tcp:3000` and the debug API URL `http://127.0.0.1:3000/api/v1`. Keep any Android cleartext debug exception confined to debug builds.

## Background GPS evaluation

React Native can host trip and manifest screens and call a native Android module. Use Kotlin for the lifecycle of the location foreground service, ongoing notification and secure native queue. A JavaScript timer or a web view can be suspended after screen lock. Start sharing from a visible activity once the driver grants location permission and the server confirms an active authorized trip. Declare the Android `location` foreground service type and applicable permissions. Scope location and recovery to the current trip, session and device, and stop collection on end, cancellation or lost access. Review the [foreground service types](https://developer.android.com/about/versions/14/changes/fgs-types-required) and [background start restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start).

Verify on physical driver devices with screen lock, permission revocation, battery restrictions, process restart, poor network and reconnect, duplicate uploads and trip termination. Use GPS-01–08 and QA-14 from the specification. The emulator is suitable for a UI smoke check. Physical-device tracking behavior is unverified.
