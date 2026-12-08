package org.wattframe.engine

import kotlin.math.roundToInt

/**
 * One stretch of a ride at a target power. This is the engine's whole view of a workout:
 * the interface expands a workout into a flat list of these (see docs/architecture.md,
 * "The contract between interface and engine").
 *
 * A steady step has the same start and end target. A ramp goes from one to the other in a
 * straight line. [tag] is a label the interface chooses (a zone, "warm-up", ...): the engine
 * stores it and hands it back, and never reads it.
 *
 * The field names are not final: they follow the TypeScript step type once it is merged.
 */
data class Step(
    val durationMs: Long,
    val startW: Int,
    val endW: Int,
    val tag: String = "",
) {
    val isRamp: Boolean
        get() = startW != endW

    /** The target [offsetMs] after the step began. Before it: the start. After it: the end. */
    fun targetAt(offsetMs: Long): Int {
        if (!isRamp || durationMs <= 0L || offsetMs >= durationMs) return endW
        if (offsetMs <= 0L) return startW
        return (startW + (endW - startW) * (offsetMs.toDouble() / durationMs)).roundToInt()
    }

    companion object {
        /** No target above this is ever sent to a trainer, whatever the workout says. */
        const val MAX_TARGET_W = 2000
    }
}

enum class RideMode {
    /** A planned workout: the steps are fixed, and the ride ends when the last one does. */
    PLAN,

    /** No plan: the rider chooses each target, and the ride ends when the rider ends it. */
    FREE,
}

/**
 * What a ride starts with. In plan mode: every step of the workout. In free mode: the one
 * step the rider chose to start with; a ramp there holds its last power when it ends.
 */
class RideSetup(val mode: RideMode, steps: List<Step>) {
    val steps: List<Step> = steps.toList()

    /** Null if the ride can start, otherwise what is wrong with it. */
    fun problem(): String? {
        if (steps.isEmpty()) return "no steps"
        if (mode == RideMode.FREE && steps.size != 1) return "a free ride starts with one step"
        var totalMs = 0L
        for ((i, step) in steps.withIndex()) {
            val problem = stepProblem(mode, step)
            if (problem != null) return "step $i: $problem"
            // No duration is negative here, so a total below zero is one that overflowed.
            totalMs += step.durationMs
            if (totalMs < 0L) return "the steps together are too long"
        }
        return null
    }

    companion object {
        fun stepProblem(mode: RideMode, step: Step): String? = when {
            step.startW !in 0..Step.MAX_TARGET_W || step.endW !in 0..Step.MAX_TARGET_W ->
                "target outside 0 to ${Step.MAX_TARGET_W} W"
            mode == RideMode.PLAN && step.durationMs <= 0L -> "no duration"
            step.isRamp && step.durationMs <= 0L -> "a ramp needs a duration"
            step.durationMs < 0L -> "negative duration"
            else -> null
        }
    }
}
