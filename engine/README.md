# Session engine (from R0.2)

This folder is reserved for the native session engine. It has no code yet.

- `engine/core/` will be a plain Kotlin module with no Android library on its classpath,
  so the compiler itself refuses Android code in the core. It holds the session logic:
  the two clocks, the workout steps, the hold and resume rules, and the recording.
  The clock and the trainer link are passed in from outside.
- `engine/android/` will be the Capacitor plugin around the core: the foreground service,
  Bluetooth, the notification, and the bridge to the interface.

The design is described in [docs/architecture.md](../docs/architecture.md).
