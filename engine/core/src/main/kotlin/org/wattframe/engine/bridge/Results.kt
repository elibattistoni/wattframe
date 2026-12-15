package org.wattframe.engine.bridge

import java.util.Locale
import org.wattframe.engine.BlockAlert
import org.wattframe.engine.RideResult
import org.wattframe.engine.Snapshot
import org.wattframe.engine.connections.DeviceStatus
import org.wattframe.engine.connections.DevicesStatus
import org.wattframe.engine.recording.RideEntry
import org.wattframe.engine.recording.Recording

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
        "cadenceSensor" to s.cadenceSensor?.let(::name),
        "cadenceSource" to s.cadenceSource?.wire,
        "rows" to s.rows,
        "missedSeconds" to s.missedSeconds,
        "writeErrors" to s.logErrors,
        "starting" to s.starting,
        "resuming" to s.resuming,
        "refusedAgain" to s.refusedAgain,
    )

    /**
     * `{ available, simulated, trainer, heartRate, cadence }`: whether this build connects real
     * devices, whether rides use the simulated trainer, and each remembered real device
     * (`{ id, name, state, phase, problem, sendsCadence, targetPower }`) or null. The last two
     * are the trainer's, while it is ready; null otherwise.
     */
    fun devices(d: DevicesStatus): Map<String, Any?> = mapOf(
        "available" to d.available,
        "simulated" to d.simulated,
        "trainer" to d.trainer?.let(::device),
        "heartRate" to d.heartRate?.let(::device),
        "cadence" to d.cadence?.let(::device),
    )

    private fun device(d: DeviceStatus): Map<String, Any?> = mapOf(
        "id" to d.id,
        "name" to d.name,
        "state" to name(d.state),
        "phase" to d.phase,
        "problem" to d.problem,
        "sendsCadence" to d.sendsCadence,
        "targetPower" to d.targetPower,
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

    fun blockAlert(a: BlockAlert, rideId: String?): Map<String, Any?> = mapOf(
        "rideId" to rideId,
        "stepIndex" to a.endingStep,
        "nextStepLabel" to a.nextTag,
        "changeInMs" to a.changeInMs,
    )

    /** A recorded ride as a list shows it. Its [RideEntry.end] must be there. */
    fun rideEntry(entry: RideEntry): Map<String, Any?> = mapOf(
        "id" to entry.header.id,
        "mode" to name(entry.header.mode),
        "startedWallMs" to entry.header.startedWallMs,
        "source" to entry.header.source,
        "ftp" to entry.header.ftpW,
        "end" to entry.end?.let(::end),
    )

    /**
     * A recorded ride, whole. The rows go as one list per column, in the order of the rows:
     * a ride of an hour has 3,600 of them, and a column of numbers is far smaller in JSON
     * than as many objects with their names repeated. A missing value stays null.
     */
    fun recording(r: Recording): Map<String, Any?> {
        val rows = r.rows
        return mapOf(
            "id" to r.header.id,
            "mode" to name(r.header.mode),
            "startedWallMs" to r.header.startedWallMs,
            "source" to r.header.source,
            "ftp" to r.header.ftpW,
            "info" to r.info,
            "end" to r.end?.let(::end),
            "steps" to r.steps.map {
                mapOf(
                    "index" to it.index,
                    "startMs" to it.startMs,
                    "durationMs" to it.step.durationMs,
                    "startW" to it.step.startW,
                    "endW" to it.step.endW,
                    "label" to it.step.tag,
                )
            },
            "rows" to mapOf(
                "wallMs" to rows.map { it.wallMs },
                "state" to rows.map { name(it.state) },
                "holdReason" to rows.map { row -> row.holdReason?.let(::name) },
                "workoutMs" to rows.map { it.workoutMs },
                "stepIndex" to rows.map { it.stepIndex },
                "targetW" to rows.map { it.targetW },
                "appliedW" to rows.map { it.appliedW },
                "powerW" to rows.map { it.powerW },
                "cadenceRpm" to rows.map { it.cadenceRpm },
                "heartRateBpm" to rows.map { it.heartRateBpm },
            ),
            "events" to r.events.map {
                mapOf(
                    "wallMs" to it.wallMs,
                    "sessionMs" to it.sessionMs,
                    "workoutMs" to it.workoutMs,
                    "type" to it.type,
                    "detail" to it.detail,
                )
            },
            "droppedLines" to r.droppedLines,
            "unreadableFiles" to r.unreadableFiles,
        )
    }

    /** How a recorded ride ended: [rideEnded] without the ride's id and mode. */
    private fun end(r: RideResult): Map<String, Any?> = mapOf(
        "reason" to name(r.reason),
        "endedWallMs" to r.endedWallMs,
        "sessionMs" to r.sessionMs,
        "workoutMs" to r.workoutMs,
        "rows" to r.rows,
        "missedSeconds" to r.missedSeconds,
        "writeErrors" to r.logErrors,
    )

    internal fun name(value: Enum<*>): String = value.name.lowercase(Locale.ROOT)
}
