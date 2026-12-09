package org.wattframe.engine.recording

import org.wattframe.engine.RideEvent
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult
import org.wattframe.engine.Row
import org.wattframe.engine.Step

/** What a ride is, fixed when it starts. */
data class RideHeader(
    /** The name of the ride's folder. */
    val id: String,
    val mode: RideMode,
    /** The time of day the ride started, in milliseconds since 1970. */
    val startedWallMs: Long,
    /** Where power and cadence come from: "simulated", later a trainer. */
    val source: String,
    /** The FTP the ride is ridden at. It stays with the ride when the rider's FTP changes. */
    val ftpW: Int?,
)

/** A ride as a list shows it: what it is, and how it ended (null if it did not end properly). */
class RideEntry(val header: RideHeader, val end: RideResult?)

/** A step of a recorded ride and where it began on the workout clock. */
data class RecordedStep(val index: Int, val startMs: Long, val step: Step)

/**
 * A recorded ride, read back from its folder.
 *
 * A ride that did not end properly (the app was stopped, the battery ran out) has no [end]:
 * it is read up to its last complete line, and nothing in it is made up.
 */
class Recording(
    val header: RideHeader,
    /** What the interface stored with the ride, as it gave it. Null if it stored nothing. */
    val info: String?,
    val steps: List<RecordedStep>,
    val rows: List<Row>,
    val events: List<RideEvent>,
    /** How the ride ended. Null for a ride that did not end properly. */
    val end: RideResult?,
    /** Lines that could not be used: cut off, or damaged. They are left out, not repaired. */
    val droppedLines: Int,
    /**
     * Files that should be there and are missing, or are there and could not be read whole
     * (`rows.csv`, a damaged `end.csv`...). What they held is not in this recording, so a
     * summary computed from it would be wrong: empty means everything was read.
     */
    val unreadableFiles: List<String>,
) {
    val finished: Boolean
        get() = end != null
}

/** The usable lines of a file that is written one line at a time. */
internal class Lines<T>(val items: List<T>, val dropped: Int)

/**
 * Reads [text], the content of a file with [columns] as its first line, and keeps every
 * line [parse] accepts. The last line counts only if it ends with a line feed: without one
 * it was cut off while it was written.
 */
internal fun <T : Any> readLines(text: String, columns: String, parse: (String) -> T?): Lines<T> {
    val items = ArrayList<T>()
    var dropped = 0
    var start = 0
    var first = true
    while (start < text.length) {
        val end = text.indexOf('\n', start)
        if (end < 0) {
            // No line feed: the line was not written to its end.
            dropped++
            break
        }
        val line = text.substring(start, end)
        start = end + 1
        // An empty line, or a damage mark with nothing before it, is a write that failed
        // before anything was written: nothing was cut off there.
        if (line.isEmpty() || line == Format.DAMAGE_MARK.toString()) continue
        if (first) {
            first = false
            if (line == columns) continue
        }
        val item = if (Format.DAMAGE_MARK in line) null else parse(line)
        if (item == null) dropped++ else items.add(item)
    }
    return Lines(items, dropped)
}
