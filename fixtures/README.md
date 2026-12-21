# Fixtures

Workout examples shared by the TypeScript tests of the interface and the Kotlin tests of
the session engine, so both expand a workout into the same steps.

Each file in `workouts/` holds:

- `description`: what the example shows.
- `blocks`: the workout as it is stored. A `steady` block has a `power`; a `warm-up` or a
  `cool-down` goes from `from` to `to`; `intervals` have a round of 2 to 6 `steps`
  (each a `power` and `seconds`) ridden `repeats` times. Powers are shares of the FTP (1 is the
  FTP), `seconds` a duration.
- `expanded`: for one or more FTPs, the `steps` the workout gives: `start` and `duration`
  in seconds, `watts` as a whole number, `block` as the index of the block the step comes
  from. A ramp's step also has `toWatts`, the whole watts at its end: the engine goes from
  `watts` to `toWatts` in a straight line, rounded a half up (`roundToInt`). Intervals give
  a steady step for each step of every round, in order, with the same `block`
  (`workouts/intervals.json`, `workouts/interval-steps.json`).

**Rounding.** `watts` is the product `power × ftp` of two double-precision numbers, as the
computer holds it, rounded to the nearest whole number, a half up: `Math.round(power * ftp)`
in TypeScript, `(power * ftp).roundToInt()` in Kotlin. It is not the product worked out in
decimals: 1.15 × 50 is 57.5 on paper, 57.49999999999999 in both languages, and gives 57 W
(`workouts/rounding-as-computed.json`).

`src/domain/workout.test.ts` checks every file here. A change to the format changes both
sides in the same pull request.

## .zwo files

`zwo/` holds .zwo workout files written for this project, for the import
(`src/domain/zwo.ts`): `zwo/imported/` the files that import, `zwo/rejected/` one file per
reason to reject one. `src/domain/zwo.test.ts` pins what each file gives;
`src/features/builder/ImportZwo.test.tsx` and `e2e/import.spec.ts` import them in the
Builder.
