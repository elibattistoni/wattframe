package org.wattframe.engine

/**
 * Everything the interface needs to draw a ride, at one moment. The interface asks for it
 * whenever it comes to the front; it never has to have seen every change.
 */
data class Snapshot(
    val state: RideState,
    val holdReason: HoldReason?,
    val mode: RideMode?,
    /** Time since Start. It never stops. */
    val sessionMs: Long,
    /** Time ridden. It stands still while paused or on hold. */
    val workoutMs: Long,
    /** Length of the planned workout; null in free mode and when there is no ride. */
    val totalMs: Long?,
    val stepIndex: Int,
    val stepCount: Int,
    val stepTag: String,
    val stepElapsedMs: Long,
    /** Null where a step has no end: a steady step of a free ride, or a ramp that ended. */
    val stepRemainingMs: Long?,
    /** What the workout asks for now. */
    val targetW: Int?,
    /**
     * What the trainer last confirmed, on the connection the target was sent on. Null until
     * it confirms, and after a lost connection, a Pause or lost control.
     */
    val appliedW: Int?,
    val powerW: Int?,
    val cadenceRpm: Double?,
    val heartRateBpm: Int?,
    val trainer: LinkState,
    val heartRate: LinkState?,
    val rows: Long,
    val missedSeconds: Long,
    val logErrors: Int,
    /**
     * A Start waits for the trainer to grant control ([StartResult.STARTING]). There is no
     * ride yet: it begins when control is granted, or never.
     */
    val starting: Boolean = false,
    /** The cadence sensor's connection; null when there is no sensor link. */
    val cadenceSensor: LinkState? = null,
    /** Where [cadenceRpm] comes from; null until the trainer was first READY. */
    val cadenceSource: CadenceSource? = null,
    /**
     * The rider's Resume waits for the trainer to grant control: the ride is still paused or
     * on hold. It runs once control is granted; a refusal puts or keeps it on hold
     * ([HoldReason.CONTROL_UNAVAILABLE]).
     */
    val resuming: Boolean = false,
    /**
     * The last Resume of a ride already on hold for control was refused control: the ride is as
     * it was before it. Until the next Resume, or until the trainer is lost. A Resume that was
     * cancelled was not refused.
     */
    val refusedAgain: Boolean = false,
)

/** How a ride ended, handed to the listener once. */
data class RideResult(
    val reason: EndReason,
    val mode: RideMode,
    /** The time of day the ride ended, in milliseconds since 1970. */
    val endedWallMs: Long,
    val sessionMs: Long,
    val workoutMs: Long,
    val rows: Long,
    val missedSeconds: Long,
    val logErrors: Int,
)

/**
 * A block change is coming: [changeInMs] before step [endingStep] of a planned workout ends
 * and step [endingStep] + 1 begins. Handed to the listener once per change, on time only
 * (see [SessionEngine.ALERT_LEAD_MS] and [SessionEngine.ALERT_LATE_MS]).
 */
data class BlockAlert(
    val endingStep: Int,
    /** The tag of the step that is coming: the index of its block in a plan. */
    val nextTag: String,
    /** How long until the change, at the moment of the alert: at most 5 s. */
    val changeInMs: Long,
)

enum class StartResult {
    STARTED,

    /**
     * The trainer is asked for control first. The ride begins when it is granted; the
     * listener hears how the start ended ([SessionEngine.Listener.onStartSettled]).
     */
    STARTING,
    ALREADY_RIDING,
    INVALID_SETUP,
    TRAINER_NOT_READY,

    /** The trainer cannot be given a target power, or it refused the app control. */
    CONTROL_UNAVAILABLE,
}
