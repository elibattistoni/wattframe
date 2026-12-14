# Session engine

The native part of WattFrame that runs a ride. The design and its reasons are in
[docs/architecture.md](../docs/architecture.md).

| Folder            | What it holds                                                      | State          |
| ----------------- | ------------------------------------------------------------------ | -------------- |
| `engine/core/`    | The session logic in plain Kotlin, and a simulated trainer         | Built (R0.2)   |
|                   | The rules of the rider's device search (`devices/`)                | Built (R0.3)   |
| `engine/android/` | The Capacitor plugin around the core: the bridge to the interface  | Built (R0.2)   |
|                   | The device search plugin: permission, Bluetooth scanner            | Built (R0.3)   |
|                   | Connecting to devices, the foreground service and the notification | Planned (R0.3) |

## Running the tests

```sh
npm run engine:test
npm run engine:test -- --tests '*SessionEngineTest'   # one class
```

They run on the computer in about a second: no phone, no emulator, no Android SDK and no npm
packages. Only a JDK 21 is needed (`brew install openjdk@21`). The report is at
`engine/core/build/reports/tests/test/index.html`.

## How it is built

`engine/` is a Gradle build of its own (`engine/settings.gradle`), run with the Gradle wrapper
of the Android project. `engine/core` has no Android library on its classpath, so the compiler
itself refuses Android code there.

The core knows nothing about real time or Bluetooth. Four things are passed in:

- `Clock` and `Scheduler`: the time, and "run this later". In the tests time moves only when
  the test says so (`VirtualTime`), so an hour of riding takes milliseconds and a stopped
  process can be reproduced exactly.
- `TrainerLink`, `HeartRateLink` and `CadenceLink`: the devices. `sim/SimulatedTrainer` and
  `sim/SimulatedHeartRate` implement them in memory; the Bluetooth ones (`ftms/`,
  `heartrate/`, `cadence/`) are built in R0.3, and created in the app from slice 7.

`SessionEngine` runs one ride at a time and hands every step, second and event to a
`RideLog`. `recording/` writes them to the phone's files (`SessionStore` makes a ride's
folder, `FileRideLog` writes it) and reads a ride back (`SessionStore.read`). The format is in
[docs/architecture.md](../docs/architecture.md), "Recorded rides". The engine's tests keep a
ride in memory; the recording's tests use the same files in a temporary folder.

`bridge/` is what the interface can ask of the engine, in the interface's terms: `Requests`
checks a request, `Controller` runs it and records the ride, `Results` turns the answers into
plain maps. The Android plugin is a thin layer over it, so the bridge is tested here too.

## In the Android app

The Android build includes both modules (`android/settings.gradle`: `:engine-core` and
`:engine-android`), so `npm run android` compiles them into the app. `engine/core`'s output
then goes to `android/build/engine-core`, never to `engine/core/build`.

`engine/android` holds `EngineHost` (one engine per process, on its own thread, with the
simulated devices and the recorded rides in `filesDir/sessions`), `AndroidTime` (the clock and
the timers on that thread) and `WattFrameEnginePlugin`, registered in `MainActivity`. Its
methods and events are in [docs/architecture.md](../docs/architecture.md), "The engine plugin".

`WattFrameDevicesPlugin` is the search for trainers and sensors: a thin layer over
`devices/DeviceSearch` in the core, on the main thread, with `AndroidSearchPlatform` reading
the Nearby devices permission, the Bluetooth adapter and its scanner. It is a plugin of its
own, apart from the engine. See [docs/architecture.md](../docs/architecture.md), "Device
search".
It is built only with the app: `bash scripts/android.sh --no-install` builds it without a phone.

## Rules for code in `engine/core`

- No Android import, no threads, no `Thread.sleep`, no `System.currentTimeMillis()`: time comes
  from `Clock`, later work goes through `Scheduler`. Everything runs on the one engine thread.
- A missing value is `null`, never 0. Zero is a measured value.
- Every rule of a ride gets a test named as the rule, in plain words.
