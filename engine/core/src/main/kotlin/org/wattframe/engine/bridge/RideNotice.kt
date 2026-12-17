package org.wattframe.engine.bridge

import org.wattframe.engine.Clock
import org.wattframe.engine.HoldReason
import org.wattframe.engine.LinkState
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideState
import org.wattframe.engine.Snapshot

/**
 * What the ride notification says of one step, as the interface wrote it: the rules for block
 * numbers, rounds and zone names stay there, in one place. The engine shows the texts and
 * never reads them.
 */
class StepTexts(
    /** "Block 4 of 8 · Threshold · 189 W": while the step is ridden. */
    val line: String,
    /** "Warm-up done · holding 154 W": once a free ride's ramp has ended. Null: [line] stays. */
    val held: String? = null,
    /** "Recovery in 5 s" and "Next block: 4:00 at 103 W": the warning before this step. */
    val alertTitle: String? = null,
    val alertText: String? = null,
)

/**
 * The texts of a ride: its name (null: a general one), and one entry per step (a free ride's grow
 * with its targets).
 */
class RideTexts(val title: String?, val steps: List<StepTexts>)

/** The state a ride notification shows (Android board 15, "Ride notification · states"). */
enum class NoticeKind {
    RIDING,

    /** A block change is coming, with the app out of the front. */
    BLOCK_ALERT,
    PAUSED,
    TRAINER_LOST,
    TRAINER_RECONNECTED,

    /** On hold with the trainer there: an interruption, a silent trainer, refused control. */
    HELD,
}

/** The one button of a ride notification. [OPEN] only opens the app. */
enum class NoticeAction { PAUSE, RESUME, OPEN }

/**
 * The ride notification at one moment. The host shows it as it is; two equal ones are the
 * same notification, so nothing is shown again while the block and the state stay.
 */
data class RideNotice(
    val rideId: String,
    /**
     * Which stretch of the ride this is about: it goes up whenever the ride's state, the
     * reason for a hold or the trainer's readiness changes, and is never used twice. A button
     * works only in the stretch it was made for ([Controller.noticeAction]).
     */
    val moment: Long,
    val kind: NoticeKind,
    val title: String,
    val text: String,
    /** "paused at 30:18", beside the app's name; null where the host shows a time. */
    val header: String?,
    /**
     * While riding: when the time ridden was 0, on the engine's clock ([Clock.monoMs]), so the
     * host's clock counts by itself. Null while it stands still.
     */
    val clockBaseMono: Long?,
    /** Null for the block warning, which has no button (board 15). */
    val action: NoticeAction?,
) {
    /**
     * Whether [action] is a button of this stretch of the ride. The block warning shows none,
     * but a Pause tapped as it takes the place of the riding notification still counts.
     */
    fun accepts(action: NoticeAction): Boolean =
        action == this.action || (kind == NoticeKind.BLOCK_ALERT && action == NoticeAction.PAUSE)
}

/** "Workout complete": a planned workout ended by itself with the app out of the front. */
data class CompletedNotice(
    val rideId: String,
    val title: String,
    val text: String,
    /**
     * Whether a tap opens the ride's own view. Not when the phone could not store all of it: the
     * app then says so on the Ride view instead.
     */
    val opensRide: Boolean,
)

/**
 * Works out the ride notification from the engine's snapshot. The texts of the holds are
 * those of the Ride view's notices (`RideNotice.tsx`).
 */
internal class RideNotices(private val clock: Clock) {
    /** What a button depends on. A change of any of it makes the buttons shown before it old. */
    private data class Situation(
        val rideId: String,
        val state: RideState,
        val holdReason: HoldReason?,
        val trainerReady: Boolean,
        val refusedAgain: Boolean,
    )

    private var rideId: String? = null
    private var title: String? = null
    private val steps = HashMap<Int, StepTexts>()

    private var situation: Situation? = null
    private var moment = 0L
    private var clockBaseMono = 0L

    /** The step whose end is announced, until it ends or the ride stops running. */
    private var alertStep: Int? = null

    /** The notification now; null without a ride that may run in the background. */
    var current: RideNotice? = null
        private set

    /** A ride is about to start, with the interface's [texts], if it sent any. */
    fun begin(rideId: String, texts: RideTexts?) {
        this.rideId = rideId
        title = texts?.title
        steps.clear()
        texts?.steps?.forEachIndexed { index, step -> steps[index] = step }
        alertStep = null
    }

    /** The texts of step [index] of a free ride; null takes them back (the target was refused). */
    fun setStep(index: Int, texts: StepTexts?) {
        if (texts == null) steps.remove(index) else steps[index] = texts
    }

    /** A block change was announced with the app out of the front. */
    fun announce(endingStep: Int) {
        alertStep = endingStep
    }

    /** The app is in front: it announces block changes itself. */
    fun stopAnnouncing() {
        alertStep = null
    }

    /** No ride runs in the background: every button shown so far is old. */
    fun clear() {
        situation = null
        current = null
    }

    fun update(s: Snapshot, rideId: String): RideNotice {
        val now = Situation(rideId, s.state, s.holdReason, s.trainer == LinkState.READY, s.refusedAgain)
        if (now != situation) {
            situation = now
            moment++
            // Kept for the whole stretch: the clock must not jump at each block.
            clockBaseMono = clock.monoMs() - s.workoutMs
        }
        if (s.state != RideState.RUNNING || alertStep != s.stepIndex) alertStep = null
        return notice(s, rideId, now.trainerReady).also { current = it }
    }

    private fun notice(s: Snapshot, rideId: String, trainerReady: Boolean): RideNotice {
        val at = duration(s.workoutMs / 1000)
        fun of(
            kind: NoticeKind,
            title: String,
            text: String,
            action: NoticeAction?,
            header: String? = null,
            clockBaseMono: Long? = null,
        ) = RideNotice(rideId, moment, kind, title, text, header, clockBaseMono, action)

        if (s.state == RideState.RUNNING) {
            val next = alertStep?.let { steps[it + 1] }
            if (next?.alertTitle != null) {
                return of(NoticeKind.BLOCK_ALERT, next.alertTitle, next.alertText ?: "", action = null)
            }
            return of(NoticeKind.RIDING, name(s), line(s), NoticeAction.PAUSE, clockBaseMono = clockBaseMono)
        }
        if (s.state == RideState.PAUSED) {
            if (!trainerReady) {
                return of(
                    NoticeKind.PAUSED, "Ride paused", "Trainer connection lost.", NoticeAction.OPEN, "paused at $at",
                )
            }
            // Rounded up, as on the Paused sheet: 0:00 only at the end.
            val left = s.totalMs?.let { " · ${duration((it - s.workoutMs + 999) / 1000)} left" } ?: ""
            return of(NoticeKind.PAUSED, "Ride paused", name(s) + left, NoticeAction.RESUME, "paused at $at")
        }
        // On hold. A trainer that is away comes first, whatever put the ride on hold.
        if (!trainerReady) {
            val next = if (s.trainer == LinkState.RECONNECTING) "Reconnecting…" else "Connect it again in Devices."
            return of(
                NoticeKind.TRAINER_LOST, "Trainer connection lost", "Ride paused at $at. $next", NoticeAction.OPEN,
            )
        }
        return when (s.holdReason) {
            HoldReason.INTERRUPTED -> of(
                NoticeKind.HELD, "Ride paused", "WattFrame was interrupted. Resume when you are ready.",
                NoticeAction.RESUME, "paused at $at",
            )
            HoldReason.TRAINER_SILENT -> of(
                NoticeKind.HELD, "The trainer stopped sending data", "Paused at $at. Resume when it sends again.",
                NoticeAction.RESUME,
            )
            HoldReason.CONTROL_UNAVAILABLE -> of(
                NoticeKind.HELD, "Trainer control unavailable",
                (if (s.refusedAgain) "The trainer refused control again. " else "") +
                    "Close other apps that use the trainer, then Resume.",
                NoticeAction.RESUME,
            )
            HoldReason.TRAINER_DISCONNECTED, null -> of(
                NoticeKind.TRAINER_RECONNECTED, "Trainer reconnected",
                "Ride paused at $at. Resume to continue the ${if (s.mode == RideMode.PLAN) "workout" else "ride"}.",
                NoticeAction.RESUME,
            )
        }
    }

    private fun name(s: Snapshot): String =
        title ?: if (s.mode == RideMode.PLAN) "Planned workout" else "Free ride"

    private fun line(s: Snapshot): String {
        val step = steps[s.stepIndex] ?: return "Recording continues with the screen off."
        // In a free ride a ramp that ended holds its last power, with no end.
        val held = step.held?.takeIf { s.mode == RideMode.FREE && s.stepRemainingMs == null }
        return held ?: step.line
    }

    /** "Workout complete" for a ride that just ended; [averageW] null when no power was measured. */
    fun completed(rideId: String, workoutMs: Long, averageW: Int?, storedWhole: Boolean): CompletedNotice {
        val ridden = title?.takeIf { this.rideId == rideId } ?: "Planned workout"
        val average = averageW?.let { " · $it W average" } ?: ""
        val saved = if (storedWhole) "Saved in Completed." else "The phone could not store all of it."
        return CompletedNotice(
            rideId, "Workout complete", "$ridden · ${duration((workoutMs + 500) / 1000)}$average. $saved",
            opensRide = storedWhole,
        )
    }

    /** As the interface's `formatDuration`: "30:18", "1:06:00". */
    private fun duration(seconds: Long): String {
        val two = { value: Long -> value.toString().padStart(2, '0') }
        val minutes = seconds % 3600 / 60
        val rest = seconds % 60
        return if (seconds >= 3600) "${seconds / 3600}:${two(minutes)}:${two(rest)}" else "$minutes:${two(rest)}"
    }
}
