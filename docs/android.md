# The Android app

`android/` is a small app around Engage's own phone layout. Engage's screens change without it; only its native part needs a new version.

## What the app does

- **Signs in through Firefox**, with the passkey, and keeps its own sign-in for two weeks.
- **Locks.** Opening it, or coming back after a minute, asks for the phone's own unlock. The page stays as it was behind the lock, asleep, and refreshes as it's unlocked.
- **Draws its own screens** for locked, loading, signing in and errors: the raven over the website banner's flock of squares, always dark (`Cover.kt`). The flock drifts from right to left only while something loads, and never when Android's animations are off. `Flock.kt` makes the squares from the same numbers as the website's `lib/flock.js`, and `flock.txt` holds the website's for the test. If the banner changes, change both.
- **Makes every request for the page**, adding the sign-in itself. The page never holds it. Engage's status codes, headers and page policies are passed on unchanged.
- **Shows nothing but Engage.** Every other link opens in Firefox. A frame can only show a formatted email.
- **Saves attachments** to the phone's Downloads.
- **Gets notifications** over its own connection to Engage, with no push service in between.

It talks to its own address, `APP_HOST`, where the Worker accepts only the app's token and refuses a browser's Access session.

## Its notifications

Turning them on, on the Settings page, registers the phone and gives it a key of its own. The key can only receive, so it needs no unlock, and Engage keeps only its hash. Removing the phone in Engage ends its connection and its key.

- A foreground service holds a WebSocket to the public host's `/v1/devices/connect`. Android requires a permanent notification for that, on its own channel, so it can be hidden.
- Every five minutes, or about nine while the phone sleeps, an alarm asks the connection to answer, and replaces one that doesn't.
- The phone says which notification it showed last when it connects, so nothing is lost or repeated. After more than 20 missed, one summary replaces them.
- Android must allow Engage to run in the background, or it closes the connection when the phone sleeps. The Settings page says so when it isn't allowed.
- After the phone restarts, nothing arrives until its first unlock.

To see why a connection ended, read the `Engage` tag in `adb logcat`.

## Working on it

You need a JDK 21 and the Android SDK, with `sdk.dir` in `android/local.properties`.

- `./gradlew check`, in `android/`, runs formatting, detekt, Android Lint, the unit tests and a release build.
- `./gradlew connectedDebugAndroidTest` runs the page view and key storage tests on an emulator. They prove that Engage's page policy holds, that an email runs no script and that the page never sees the sign-in.

To use a debug build with a local Engage:

1. Start Engage: `pnpm e2e:server`.
2. Start the stand-in for signing in: `node android/sign-in-server.mjs`. Each token lasts a minute; set `ACCESS_LASTS_S` to change that.
3. Let the emulator reach both: `adb reverse tcp:4180 tcp:4180`, and `adb reverse tcp:4173 tcp:4173` for notifications.
4. Give the emulator a PIN, install the debug build and sign in.

## Releasing it

Raise the number in `android/version.json` whenever the app itself changes. A check on the PR asks for it. Every GitHub Release then carries a signed `engage.apk`, and an older app offers the new one, from the release that's live.
