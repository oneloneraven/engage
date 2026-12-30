# The Android app

`android/` is a small app around Engage's own phone layout. Engage's screens change without it; only its native part needs a new version.

## What the app does

- **Signs in through Firefox**, with the passkey, and keeps its own sign-in for two weeks.
- **Locks.** Opening it, or coming back after a minute, asks for the phone's own unlock. The page stays as it was behind the lock.
- **Makes every request for the page**, adding the sign-in itself. The page never holds it. Engage's status codes, headers and page policies are passed on unchanged.
- **Shows nothing but Engage.** Every other link opens in Firefox. A frame can only show a formatted email.
- **Saves attachments** to the phone's Downloads.

It talks to its own address, `APP_HOST`, where the Worker accepts only the app's token and refuses a browser's Access session.

## Working on it

You need a JDK 21 and the Android SDK, with `sdk.dir` in `android/local.properties`.

- `./gradlew check`, in `android/`, runs formatting, detekt, Android Lint, the unit tests and a release build.
- `./gradlew connectedDebugAndroidTest` runs the page view tests on an emulator. They prove that Engage's page policy holds, that an email runs no script and that the page never sees the sign-in.

To use a debug build with a local Engage:

1. Start Engage: `pnpm e2e:server`.
2. Start the stand-in for signing in: `node android/sign-in-server.mjs`. Each token lasts a minute; set `ACCESS_LASTS_S` to change that.
3. Let the emulator reach it: `adb reverse tcp:4180 tcp:4180`.
4. Give the emulator a PIN, install the debug build and sign in.

## Releasing it

Raise the number in `android/version.json` whenever the app itself changes. A check on the PR asks for it. Every GitHub Release then carries a signed `engage.apk`, and an older app offers the new one.
