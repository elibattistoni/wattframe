package org.wattframe.engine.recording

import org.wattframe.engine.EndReason
import org.wattframe.engine.HoldReason
import org.wattframe.engine.RideEvent
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult
import org.wattframe.engine.RideState
import org.wattframe.engine.Row
import org.wattframe.engine.Step

/**
 * How a recorded ride looks on disk (docs/architecture.md, "Recorded rides"). One folder per
 * ride, plain text files, one line per fact:
 *
 *  - `header.csv`  what the ride is. `key,value` lines. Written once, when the ride starts.
 *  - `info.json`   what the interface wants to keep with the ride. Stored as given.
 *  - `steps.csv`   one line per step. Grows during a free ride.
 *  - `rows.csv`    one line per second.
 *  - `events.csv`  one line per event.
 *  - `end.csv`     how the ride ended. `key,value` lines. Written once, at the end: a ride
 *                  without it did not end properly.
 *
 * A line is complete when it ends with a line feed. A missing value is an empty field.
 */
internal object Format {
    const val VERSION = 1

    const val HEADER_FILE = "header.csv"
    const val INFO_FILE = "info.json"
    const val STEPS_FILE = "steps.csv"
    const val ROWS_FILE = "rows.csv"
    const val EVENTS_FILE = "events.csv"
    const val END_FILE = "end.csv"

    const val STEPS_COLUMNS = "index,start_ms,duration_ms,start_w,end_w,tag"
    const val ROWS_COLUMNS =
        "slot,wall_ms,state,hold,workout_ms,step,target_w,applied_w,power_w,cadence_rpm,heart_rate_bpm"
    const val EVENTS_COLUMNS = "wall_ms,session_ms,workout_ms,type,detail"

    /**
     * Written after a line that could not be written whole, before the next one. No field
     * ever holds this character ([escape] sees to it), so whatever stands before it on its
     * line is known to be damaged and is not taken for a shorter, valid line.
     */
    const val DAMAGE_MARK = '\u0000'

    // ------------------------------------------------------------ free text

    /** Makes any text fit on one line. Used for the last field of a line only. */
    fun escape(text: String): String {
        if (text.none { it == '\\' || it == '\n' || it == '\r' || it == DAMAGE_MARK }) return text
        val out = StringBuilder(text.length + 8)
        for (c in text) {
            when (c) {
                '\\' -> out.append("\\\\")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                DAMAGE_MARK -> out.append("\\0")
                else -> out.append(c)
            }
        }
        return out.toString()
    }

    fun unescape(text: String): String {
        if ('\\' !in text) return text
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val c = text[i++]
            if (c != '\\' || i == text.length) {
                out.append(c)
                continue
            }
            when (val next = text[i++]) {
                'n' -> out.append('\n')
                'r' -> out.append('\r')
                '0' -> out.append(DAMAGE_MARK)
                else -> out.append(next)
            }
        }
        return out.toString()
    }

    // ----------------------------------------------------------------- rows

    fun rowLine(row: Row): String = buildString {
        append(row.slot).append(',')
        append(row.wallMs).append(',')
        append(row.state.name.lowercase()).append(',')
        append(row.holdReason?.name?.lowercase() ?: "").append(',')
        append(row.workoutMs).append(',')
        append(row.stepIndex).append(',')
        append(row.targetW).append(',')
        append(row.appliedW ?: "").append(',')
        append(row.powerW ?: "").append(',')
        // A value that is not a number was not measured.
        append(row.cadenceRpm?.takeIf { it.isFinite() } ?: "").append(',')
        append(row.heartRateBpm ?: "")
    }

    /** Null if [line] is not a whole, valid row. */
    fun parseRow(line: String): Row? {
        val f = line.split(',')
        if (f.size != 11) return null
        return try {
            Row(
                slot = long(f[0]),
                wallMs = long(f[1]),
                state = RideState.valueOf(f[2].uppercase()),
                holdReason = if (f[3].isEmpty()) null else HoldReason.valueOf(f[3].uppercase()),
                workoutMs = long(f[4]),
                stepIndex = int(f[5]),
                targetW = int(f[6]),
                appliedW = if (f[7].isEmpty()) null else int(f[7]),
                powerW = if (f[8].isEmpty()) null else int(f[8]),
                cadenceRpm = if (f[9].isEmpty()) null else decimal(f[9]),
                heartRateBpm = if (f[10].isEmpty()) null else int(f[10]),
            )
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    // --------------------------------------------------------------- events

    fun eventLine(event: RideEvent): String =
        "${event.wallMs},${event.sessionMs},${event.workoutMs},${event.type},${escape(event.detail)}"

    fun parseEvent(line: String): RideEvent? {
        val f = line.split(',', limit = 5)
        if (f.size != 5 || f[3].isEmpty()) return null
        return try {
            RideEvent(long(f[0]), long(f[1]), long(f[2]), f[3], unescape(f[4]))
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    // ---------------------------------------------------------------- steps

    fun stepLine(index: Int, startMs: Long, step: Step): String =
        "$index,$startMs,${step.durationMs},${step.startW},${step.endW},${escape(step.tag)}"

    fun parseStep(line: String): RecordedStep? {
        val f = line.split(',', limit = 6)
        if (f.size != 6) return null
        return try {
            RecordedStep(int(f[0]), long(f[1]), Step(long(f[2]), int(f[3]), int(f[4]), unescape(f[5])))
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    // ------------------------------------------------- header and end files

    fun headerText(header: RideHeader): String = keyValues(
        "version" to VERSION.toString(),
        "id" to header.id,
        "mode" to header.mode.name.lowercase(),
        "started_wall_ms" to header.startedWallMs.toString(),
        "source" to header.source,
        "ftp_w" to (header.ftpW?.toString() ?: ""),
    )

    /**
     * Null if [text] is not the whole header of a ride this code can read: cut off, a key
     * missing, or another version. An empty `ftp_w` is a ride without an FTP.
     */
    fun parseHeader(text: String): RideHeader? {
        val map = parseKeyValues(text) ?: return null
        return try {
            if (int(map["version"] ?: return null) != VERSION) return null
            val ftp = map["ftp_w"] ?: return null
            RideHeader(
                id = map["id"]?.takeIf { it.isNotEmpty() } ?: return null,
                mode = RideMode.valueOf((map["mode"] ?: return null).uppercase()),
                startedWallMs = long(map["started_wall_ms"] ?: return null),
                source = map["source"] ?: return null,
                ftpW = if (ftp.isEmpty()) null else int(ftp),
            )
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    fun endText(result: RideResult): String = keyValues(
        "version" to VERSION.toString(),
        "reason" to result.reason.name.lowercase(),
        "ended_wall_ms" to result.endedWallMs.toString(),
        "session_ms" to result.sessionMs.toString(),
        "workout_ms" to result.workoutMs.toString(),
        "rows" to result.rows.toString(),
        "missed_seconds" to result.missedSeconds.toString(),
        "log_errors" to result.logErrors.toString(),
    )

    /** Null if [text] is not a whole end file of this version: cut off, or a key missing. */
    fun parseEnd(text: String, mode: RideMode): RideResult? {
        val map = parseKeyValues(text) ?: return null
        return try {
            if (int(map["version"] ?: return null) != VERSION) return null
            RideResult(
                reason = EndReason.valueOf((map["reason"] ?: return null).uppercase()),
                mode = mode,
                endedWallMs = long(map["ended_wall_ms"] ?: return null),
                sessionMs = long(map["session_ms"] ?: return null),
                workoutMs = long(map["workout_ms"] ?: return null),
                rows = long(map["rows"] ?: return null),
                missedSeconds = long(map["missed_seconds"] ?: return null),
                logErrors = int(map["log_errors"] ?: return null),
            )
        } catch (e: IllegalArgumentException) {
            null
        }
    }

    private fun keyValues(vararg pairs: Pair<String, String>): String =
        pairs.joinToString("") { (key, value) -> "$key,${escape(value)}\n" }

    /** Null if the last line has no line feed: the file was cut off. */
    private fun parseKeyValues(text: String): Map<String, String>? {
        if (!text.endsWith('\n')) return null
        val map = HashMap<String, String>()
        for (line in text.split('\n')) {
            val comma = line.indexOf(',')
            if (comma > 0) map[line.substring(0, comma)] = unescape(line.substring(comma + 1))
        }
        return map
    }

    // -------------------------------------------------------------- numbers

    private fun long(text: String): Long = text.toLongOrNull() ?: throw IllegalArgumentException(text)

    private fun int(text: String): Int = text.toIntOrNull() ?: throw IllegalArgumentException(text)

    /** A number as Kotlin writes one, and nothing else a number parser would accept. */
    private fun decimal(text: String): Double {
        if (text.isEmpty() || text.any { it !in '0'..'9' && it != '.' && it != '-' && it != 'E' }) {
            throw IllegalArgumentException(text)
        }
        return text.toDoubleOrNull()?.takeIf { it.isFinite() } ?: throw IllegalArgumentException(text)
    }
}
