import { formatDuration, stepDown, stepUp } from "../../domain/workout";

interface Limits {
  step: number;
  min: number;
  max: number;
}

/**
 * The − and + of a duration field. On a step they move a whole step, and say so ("Increase
 * duration by 30 seconds"). An imported duration off the steps moves to the step next to
 * it, so the buttons say where it goes ("Increase duration to 7:30" from 7:13).
 */
export function durationSteps(seconds: number, what: string, { step, min, max }: Limits) {
  const onStep = seconds % step === 0;
  const down = stepDown(seconds, step);
  const up = stepUp(seconds, step);
  return {
    down: {
      label: onStep
        ? `Decrease ${what} by ${step} seconds`
        : `Decrease ${what} to ${formatDuration(down)}`,
      value: seconds > min ? down : null,
    },
    up: {
      label: onStep
        ? `Increase ${what} by ${step} seconds`
        : `Increase ${what} to ${formatDuration(up)}`,
      value: seconds < max ? up : null,
    },
  };
}
