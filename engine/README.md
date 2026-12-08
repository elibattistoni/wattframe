# Session engine

The native part of WattFrame that runs a ride. The design and its reasons are in
[docs/architecture.md](../docs/architecture.md).

| Folder            | What it holds                                                        | State          |
| ----------------- | -------------------------------------------------------------------- | -------------- |
| `engine/core/`    | The session logic in plain Kotlin, and a simulated trainer           | Built (R0.2)   |
| `engine/android/` | The Capacitor plugin around the core: the bridge to the interface    | Planned (R0.2) |
|                   | Bluetooth, the foreground service and the notification, in that part | Planned (R0.3) |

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
- `TrainerLink` and `HeartRateLink`: the devices. `sim/SimulatedTrainer` and
  `sim/SimulatedHeartRate` implement them in memory; the Bluetooth ones come in R0.3.

`SessionEngine` runs one ride at a time and hands every step, second and event to a
`RideLog`. `recording/` writes them to the phone's files (`SessionStore` makes a ride's
folder, `FileRideLog` writes it) and reads a ride back (`SessionStore.read`). The format is in
[docs/architecture.md](../docs/architecture.md), "Recorded rides". The engine's tests keep a
ride in memory; the recording's tests use the same files in a temporary folder.

## Rules for code in `engine/core`

- No Android import, no threads, no `Thread.sleep`, no `System.currentTimeMillis()`: time comes
  from `Clock`, later work goes through `Scheduler`. Everything runs on the one engine thread.
- A missing value is `null`, never 0. Zero is a measured value.
- Every rule of a ride gets a test named as the rule, in plain words.
