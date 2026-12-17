package org.wattframe.engine

enum class RideState {
    /** No ride. */
    NONE,

    RUNNING,

    /** The rider paused: the resistance is released and the workout clock stands still. */
    PAUSED,

    /** The engine stopped the workout after a gap. Only the rider's Resume continues it. */
    HOLD,
}

enum class HoldReason {
    TRAINER_DISCONNECTED,

    /** The trainer is connected but sent nothing for too long. */
    TRAINER_SILENT,

    /** The engine itself did not run for a while, or the app asked for a hold. */
    INTERRUPTED,

    /**
     * The trainer is connected but the app may not set its resistance: it cannot be given a
     * target power, or it refused the app control. Nothing is asked again until Resume.
     */
    CONTROL_UNAVAILABLE,
}

enum class EndReason {
    /** The last step of a planned workout ended. */
    COMPLETE,

    /** The rider chose "End and save". */
    USER_END,

    /** The rider chose "Discard ride". */
    DISCARDED,

    /**
     * The app was stopped during the ride, and at the next launch the rider chose "Save what
     * was recorded". The engine never ends a ride this way: only
     * `SessionStore.finishInterrupted` writes it, from what the ride's files hold.
     */
    INTERRUPTED,
}

/**
 * One second of a ride. A value that was not measured is null: missing is not zero.
 * [slot] counts the seconds of the session clock since Start; a second in which the engine
 * did not run has no row.
 */
data class Row(
    val slot: Long,
    val wallMs: Long,
    val state: RideState,
    val holdReason: HoldReason?,
    val workoutMs: Long,
    val stepIndex: Int,
    val targetW: Int,
    val appliedW: Int?,
    val powerW: Int?,
    val cadenceRpm: Double?,
    val heartRateBpm: Int?,
)

/** Something that happened during a ride, with both clocks at that moment. */
data class RideEvent(
    val wallMs: Long,
    val sessionMs: Long,
    val workoutMs: Long,
    val type: String,
    val detail: String,
)

/**
 * Where a ride is recorded. The engine calls it for every row and event as they happen and
 * keeps nothing back, so a recording is complete up to the moment the process stops.
 */
interface RideLog {
    /**
     * A step of the ride and where it begins on the workout clock. A planned workout hands
     * over all its steps at the start; a free ride hands over each one as the rider chooses it.
     */
    fun step(index: Int, startMs: Long, step: Step)

    fun row(row: Row)

    fun event(event: RideEvent)

    /** The ride is over. No call follows. A discarded ride leaves nothing behind. */
    fun close(result: RideResult)
}

/** Event types, as they appear in a recording. */
object Events {
    const val SESSION_START = "session_start"
    const val SESSION_END = "session_end"
    const val STEP = "step"
    const val RAMP_END = "ramp_end"
    const val TARGET_WRITE = "target_write"
    const val TARGET_ACK = "target_ack"
    const val TARGET_FAIL = "target_fail"
    const val TARGET_TIMEOUT = "target_timeout"
    const val TARGET_RESPONSE_UNEXPECTED = "target_response_unexpected"
    const val CONTROL_REQUEST = "control_request"
    const val CONTROL_ACK = "control_ack"
    const val CONTROL_FAIL = "control_fail"
    const val CONTROL_RESPONSE_UNEXPECTED = "control_response_unexpected"
    const val CONTROL_LOST = "control_lost"
    const val LINK_INVALIDATE = "link_invalidate"
    const val PAUSE = "pause"
    const val RESUME = "resume"
    const val RESUME_IGNORED = "resume_ignored"
    const val RESUME_REFUSED = "resume_refused"
    const val RESUME_CANCELLED = "resume_cancelled"
    const val HOLD = "hold"
    const val STALL = "stall"
    const val NO_DATA = "no_data"
    const val TICK_GAP = "tick_gap"
    const val RELEASE = "release"
    const val LINK = "link"
    const val HR_LINK = "hr_link"
    const val CADENCE_LINK = "cadence_link"
    const val CADENCE_SOURCE = "cadence_source"
    const val LOG_ERROR = "log_error"
    const val LISTENER_ERROR = "listener_error"
    const val LINK_ERROR = "link_error"
    const val BLOCK_ALERT = "block_alert"
    const val BLOCK_ALERTS = "block_alerts"
    const val NOTICE_ACTION = "notice_action"
}
