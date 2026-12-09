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
    /** What the trainer last confirmed. Null until it confirms, and after a lost connection. */
    val appliedW: Int?,
    val powerW: Int?,
    val cadenceRpm: Double?,
    val heartRateBpm: Int?,
    val trainer: LinkState,
    val heartRate: LinkState?,
    val rows: Long,
    val missedSeconds: Long,
    val logErrors: Int,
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

enum class StartResult {
    STARTED,
    ALREADY_RIDING,
    INVALID_SETUP,
    TRAINER_NOT_READY,
}
