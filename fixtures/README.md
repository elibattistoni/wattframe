# Fixtures

Workout examples shared by the TypeScript tests of the interface and the Kotlin tests of
the session engine, so both expand a workout into the same steps.

Each file in `workouts/` holds:

- `description`: what the example shows.
- `blocks`: the workout as it is stored. `power` is a share of the FTP (1 is the FTP),
  `seconds` a duration.
- `expanded`: for one or more FTPs, the `steps` the workout gives: `start` and `duration`
  in seconds, `watts` as a whole number (`power × ftp`, halves rounded up), `block` as the
  index of the block the step comes from.

`src/domain/workout.test.ts` checks every file here. A change to the format changes both
sides in the same pull request.
