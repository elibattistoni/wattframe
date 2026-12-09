package org.wattframe.engine.bridge

import java.util.Locale
import org.wattframe.engine.RideResult
import org.wattframe.engine.Snapshot

/**
 * Turns the engine's answers into what the interface receives: maps of numbers, text, true
 * or false and null, which the plugin hands over as JSON. Names follow `src/platform/engine.ts`;
 * a value of an enum is its name in lower case (`RUNNING` → `"running"`).
 *
 * Times stay in milliseconds. They fit a JavaScript number exactly for 285,000 years.
 */
object Results {

    fun snapshot(s: Snapshot, rideId: String?): Map<String, Any?> = mapOf(
        "rideId" to rideId,
        "state" to name(s.state),
        "holdReason" to s.holdReason?.let(::name),
        "mode" to s.mode?.let(::name),
        "sessionMs" to s.sessionMs,
        "workoutMs" to s.workoutMs,
        "totalMs" to s.totalMs,
        "stepIndex" to s.stepIndex,
        "stepCount" to s.stepCount,
        "stepLabel" to s.stepTag,
        "stepElapsedMs" to s.stepElapsedMs,
        "stepRemainingMs" to s.stepRemainingMs,
        "targetW" to s.targetW,
        "appliedW" to s.appliedW,
        "powerW" to s.powerW,
        "cadenceRpm" to s.cadenceRpm,
        "heartRateBpm" to s.heartRateBpm,
        "trainer" to name(s.trainer),
        "heartRate" to s.heartRate?.let(::name),
        "rows" to s.rows,
        "missedSeconds" to s.missedSeconds,
        "writeErrors" to s.logErrors,
    )

    fun rideEnded(r: RideResult, rideId: String): Map<String, Any?> = mapOf(
        "rideId" to rideId,
        "reason" to name(r.reason),
        "mode" to name(r.mode),
        "endedWallMs" to r.endedWallMs,
        "sessionMs" to r.sessionMs,
        "workoutMs" to r.workoutMs,
        "rows" to r.rows,
        "missedSeconds" to r.missedSeconds,
        "writeErrors" to r.logErrors,
    )

    internal fun name(value: Enum<*>): String = value.name.lowercase(Locale.ROOT)
}
