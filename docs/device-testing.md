# Testing on a phone and the emulator

Rules and tips for checks that browser tests cannot do. For installing the app, see the
[README](../README.md#installing-on-a-phone).

## A phone over adb

A test phone may also be someone's personal phone.

- Touch only WattFrame (`org.wattframe.app`). Before any tap, swipe, key press or screenshot,
  check that it is in front, and stop if it is not.
- Leave the phone's settings, other apps, files outside the app and notifications alone: ask the
  person who owns the phone to do those steps.
- Ask before clearing the app's data.
- Do not start a swipe near the top or bottom edge: it can open the system's panels.

## Measuring what the phone draws

- The system text size changes how large the app's text is drawn and where lines wrap. Measure
  it before reporting a text size or a line-wrap result, and give it with the result.
- The debug build's WebView can be inspected. Forward its socket, then use the Chrome DevTools
  Protocol (`Runtime.evaluate`) for font sizes, line counts and element positions:

  ```sh
  pid=$(adb shell pidof org.wattframe.app)
  adb forward tcp:9333 "localabstract:webview_devtools_remote_$pid"
  ```

  Taps still go through `adb input`.

## A simulated ride

The app offers a simulated ride only when no real trainer is saved. On a phone that has one saved,
do not remove the saved devices: use an emulator.

- Start it with `-read-only -no-window`, so nothing on it is kept.
- If it holds an older WattFrame signed with another key, uninstall that first.
- With two devices attached, pass `adb -s <serial>`, and run `ANDROID_SERIAL=<serial> npm run android`:
  without it nothing is installed, although the build says OK.

## Rides with a real trainer

- The rider stays on the bike: group the checks so that no step needs them to get off.
- Simulate a lost trainer by asking the phone's owner to turn Bluetooth off and on. This drops
  every sensor, not only the trainer. Do not plan steps that cut the trainer's power; if a check
  really needs that, ask first.

## In a pull request

List what has to be checked on a phone under "To check on a phone" in the description.
