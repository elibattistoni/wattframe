import { CheckIcon, ChevronRightIcon } from "../../ui/icons";
import styles from "./FirstLaunch.module.css";

interface FirstLaunchProps {
  onSetFtp: () => void;
  /**
   * The design's second step, "Connect your trainer": opens the Add device sheet. Null in a
   * build without real devices (`devices.available` false), where the step is left out and the
   * line under the title speaks of one thing, not two (that line is not on the design).
   */
  trainerStep: { onConnect: () => void; trainer: string | null } | null;
}

/**
 * What a new rider sees in place of the Planned workouts list, until the FTP is set. The
 * trainer is not needed to build workouts, so it does not keep the welcome on screen; once one
 * is added, its step shows a check and the trainer's name (not on the design).
 */
export function FirstLaunch({ onSetFtp, trainerStep }: FirstLaunchProps) {
  return (
    <div className={styles.first}>
      <div className={styles.intro}>
        <h2 className={styles.title}>Welcome to WattFrame</h2>
        <p className={styles.text}>
          {trainerStep
            ? "Two things to set up before your first ride."
            : "One thing to set up before you build your first workout."}
        </p>
      </div>

      <Step
        number={1}
        title="Set your FTP"
        text="Your zones and watt targets are calculated from it."
        onClick={onSetFtp}
      />
      {trainerStep ? (
        <Step
          number={2}
          done={trainerStep.trainer !== null}
          title="Connect your trainer"
          text={trainerStep.trainer ?? "Needed to ride. You can build workouts without it."}
          onClick={trainerStep.onConnect}
        />
      ) : null}

      <p className={styles.footnote}>
        Your planned workouts will be listed here once you build or import one.
      </p>
    </div>
  );
}

interface StepProps {
  number: number;
  title: string;
  text: string;
  done?: boolean;
  onClick: () => void;
}

function Step({ number, title, text, done = false, onClick }: StepProps) {
  return (
    <button type="button" className={styles.step} onClick={onClick}>
      <span className={styles.number} data-done={done ? "" : undefined} aria-hidden="true">
        {done ? <CheckIcon size={16} /> : number}
      </span>
      <span>
        {/* The space keeps the two lines apart when they are read out as the button's name. */}
        <strong className={styles.stepTitle}>{title}</strong>{" "}
        <span className={styles.stepText}>{done ? `Done: ${text}` : text}</span>
      </span>
      <span className={styles.chevron}>
        <ChevronRightIcon size={18} />
      </span>
    </button>
  );
}
