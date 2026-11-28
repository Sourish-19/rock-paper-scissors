# Image sharing ? updated 20 October 2026

## Current behavior

- Share opens the supplied dialog on the existing result screen immediately, before PNG processing. No route transition or second dialog mount occurs.
- Preparation, app-launch, unavailable-app and attachment instructions are hidden. Only a successful explicit Download action briefly shows IMAGE SAVED (native) or IMAGE DOWNLOADED (web).
- The capture tree contains the actual result scene and current clouds. Share, Next and the dialog are separate siblings and never enter the capture.
- A second PNG composites that snapshot with the supplied phone and hand. Save and all image-sharing actions use this framed PNG, without the dimmer, dialog or Back button.
- Solo and online victory, defeat and draw use the same flow. Online Share remains available until Next is pressed; the old four-second disappearance was removed. Room invitation sharing and Firebase operations are preserved.
- More alone opens the generic image share chooser. Native installed builds use react-native-share for selected-app attachments.
- Named image targets require RNShare in an installed native build. App-home launching, URL/text fallback and automatic gallery saving from those buttons have been removed. WhatsApp attaches the PNG to its recipient picker (with WhatsApp Business support). Instagram attaches the PNG to the destinations exposed by its installed Android version. The operating system/app controls which destinations appear; a PNG cannot guarantee video-only Reels support. Unsupported named targets are disabled in Expo Go, without adding status text. Save and More remain available there.
- iOS Telegram and web named-image targets are disabled because these paths cannot attach the local PNG through the selected native target. Download and More remain available.
- Pending capture is canceled safely when the dialog is closed. Late files are released, and cannot reopen the dialog. Duplicate actions are locked internally.

## Scope

Current local work was preserved. No Git fetch, pull, merge, reset, branch switch, commit or push was performed. Original reference art and supplied assets were not edited. Changes are confined to sharing, result controls, the canvas overlay needed to exclude controls, and sharing dependencies/configuration.

Added dependencies: react-native-share, the matching SDK 57 expo-build-properties required by its plugin, The previously added expo-intent-launcher was removed after removing app-home launches. Native plugin configuration declares targeted packages and iOS schemes/photo descriptions. Existing Expo Media Library legacy saving is retained because SDK 57's top-level deprecated save method throws.

## Validation and limits

Latest checks: six-result browser suite, extra browser cases, native contracts and direct-target contracts passed. The delayed-capture test measured 74.5 ms to display the dialog, with capture still unresolved; this is a browser measurement, not a phone timing guarantee. TypeScript and lint passed during implementation. Android and iOS bundles compiled; the combined export stalled in its web phase and was stopped. The live web development bundle and Android manifest are serving successfully.

Browser scripts exercise all six result states, actual PNG downloads, the static preview, full framed PNGs, More's File attachment payload, cleanup and retries. Native contract scripts exercise save permissions/errors, direct target selection and image MIME/URI, Expo Go package launches, absent packages and Messages avoiding URL chooser fallback. These mocked native contracts are not on-device app delivery tests.

The local environment has no Android SDK/ADB, Android native project or modern JDK, and no iOS device/runtime. A native development/release build is necessary for automatic targeted image attachment; Expo Go cannot acquire RNShare through a JavaScript reload. Device capture duration and third-party app behavior still require phone verification. Dialog rendering no longer waits for capture completion.

Test scripts:
- scripts/share_image_test.mjs (suite, extras, latency)
- scripts/share_image_native_test.cjs
- scripts/share_target_test.cjs

Evidence is under .ui-reconstruction/sharing-tests. The latency mode deliberately holds capture unresolved, verifies that the dialog is already visible without preparation text, then verifies the same dialog stays mounted after the framed image is ready. It also cancels an in-flight capture and checks that no late dialog or stale image is published.

## API references

- https://docs.expo.dev/versions/v56.0.0/
- https://docs.expo.dev/versions/v56.0.0/sdk/intent-launcher/
- https://docs.expo.dev/versions/v56.0.0/sdk/sharing/
- https://react-native-share.github.io/react-native-share/docs/share-single

Installed SDK 57 package source and native implementations were also inspected, including the supported legacy media saving API and targeted Android package behavior.

## Native recipient screens ? latest correction

Direct target contract tests, TypeScript and lint passed after removing the home-screen fallback. EAS login is verified for sou19. This machine has no Android SDK/ADB for a local native build or device testing.

An internal Android APK profile is prepared in eas.json, and .easignore excludes browser profiles, screenshots, test bundles and design references from build uploads. The requested cloud build was submitted using EAS_NO_VCS=1, with project @sou19/temp_project and Android application ID com.sou19.rockpaperscissors. No Git history was modified.

Build 25da9124-84f6-436f-8c28-7fe58c83743c completed successfully; EAS status FINISHED was verified on October 21, 2026. Installation page: https://expo.dev/accounts/sou19/projects/temp_project/builds/25da9124-84f6-436f-8c28-7fe58c83743c

APK: https://expo.dev/artifacts/eas/wYDxbTPeSPYfAOWf73oWQfQRUdvH7ZWrRKHm0YeIdHQ.apk

The installation-page QR code is .ui-reconstruction/sharing-tests/apk-install-qr.png. Native compilation succeeded, but installation and delivery into third-party apps have not been verified on a physical phone.

Expo Go cannot load the custom RNShare native module by reloading JavaScript. An installed native APK is required to verify WhatsApp's recipient screen and Instagram's image-share destinations.

## Android startup crash investigation — October 21, 2026

USB debugging on the OnePlus 11R provided the actual crash: `java.lang.UnsatisfiedLinkError`, missing JSI `Value::asObject` symbol in `libexpo-av.so`, during `AVManager` initialization before JavaScript startup. The unused expo-av 16.0.8 dependency was removed from package.json and the lockfile; game audio already uses expo-audio. Android autolinking now excludes expo-av. TypeScript and native sharing contract checks pass.

Replacement build: https://expo.dev/accounts/sou19/projects/temp_project/builds/6ce805b1-f720-4a9c-8165-ed015823d3f1 . Build finished successfully, and inspection of the actual APK confirmed libexpo-av.so is absent. Installed over the previous version on the connected OnePlus 11R with adb install -r (Success), preserving app data. The onboarding screen renders correctly (startup-fixed.png). A subsequent force-stop and cold launch succeeded (681 ms Android activity launch time; not full UI readiness time). Crash evidence is saved locally in .ui-reconstruction/sharing-tests/startup-crash.txt. Third-party share recipient flows still require testing after login and a completed match.
