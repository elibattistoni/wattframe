package org.wattframe.engine.recording

import java.io.File
import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import org.wattframe.engine.RideMode

/**
 * The folder that holds the recorded rides, one folder per ride (see [Format]).
 *
 * [root] is the `sessions` folder in the app's private storage. This class and
 * [FileRideLog] are the only code that writes there.
 */
class SessionStore internal constructor(private val root: File, private val sinks: SinkFactory) {
    constructor(root: File) : this(root, fileSinks)

    /**
     * Makes the folder of a new ride and returns where the engine records it. The ride's id
     * is its start time in UTC, as `20261208-204512`.
     *
     * [info] is whatever the interface wants to keep with the ride (the workout as it was
     * built, the zones, a name). It is stored as given and never read here.
     *
     * Throws if the folder or its first files cannot be written: a ride that cannot be
     * recorded should not start. If the ride then does not start, call
     * [FileRideLog.discard].
     */
    fun create(mode: RideMode, startedWallMs: Long, source: String, ftpW: Int?, info: String?): FileRideLog {
        Files.createDirectories(root.toPath())
        val base = ID_FORMAT.format(Instant.ofEpochMilli(startedWallMs))
        var id = base
        var dir = File(root, id)
        var attempt = 1
        while (true) {
            try {
                Files.createDirectory(dir.toPath())
                break
            } catch (e: FileAlreadyExistsException) {
                // Two rides started in the same second.
                if (++attempt > MAX_SAME_SECOND) throw IOException("no free folder for $base")
                id = "$base-$attempt"
                dir = File(root, id)
            }
        }

        val header = RideHeader(id, mode, startedWallMs, source, ftpW)
        val opened = ArrayList<LineSink>()
        try {
            if (info != null) FileRideLog.writeWhole(File(dir, Format.INFO_FILE), info)
            opened.add(sinks.open(File(dir, Format.STEPS_FILE), Format.STEPS_COLUMNS))
            opened.add(sinks.open(File(dir, Format.ROWS_FILE), Format.ROWS_COLUMNS))
            opened.add(sinks.open(File(dir, Format.EVENTS_FILE), Format.EVENTS_COLUMNS))
            // The header comes last: a folder with a header is a ride that can be recorded.
            FileRideLog.writeWhole(File(dir, Format.HEADER_FILE), Format.headerText(header))
        } catch (e: Exception) {
            for (sink in opened) {
                try {
                    sink.close()
                } catch (ignored: Exception) {
                    // The folder is removed just below.
                }
            }
            dir.deleteRecursively()
            throw e
        }
        return FileRideLog(header, dir, opened[0], opened[1], opened[2])
    }

    /** The ids of the rides that have a header, oldest first. */
    fun ids(): List<String> {
        val folders = root.listFiles { file -> file.isDirectory && isId(file.name) } ?: return emptyList()
        return folders.filter { File(it, Format.HEADER_FILE).isFile }
            .map { it.name }
            // By start time, then by the number of a ride that started in the same second:
            // "-10" comes after "-9".
            .sortedWith(compareBy({ it.substring(0, BASE_LENGTH) }, { sameSecondNumber(it) }))
    }

    /**
     * Reads a ride back. Null if there is no such ride, or its header cannot be read (a
     * folder left by a start that failed, or a recording from a newer version of the app).
     */
    fun read(id: String): Recording? {
        if (!isId(id)) return null
        val dir = File(root, id)
        val header = Format.parseHeader(text(File(dir, Format.HEADER_FILE)) ?: return null) ?: return null

        val steps = readLines(text(File(dir, Format.STEPS_FILE)) ?: "", Format.STEPS_COLUMNS, Format::parseStep)
        val rows = readLines(text(File(dir, Format.ROWS_FILE)) ?: "", Format.ROWS_COLUMNS, Format::parseRow)
        val events = readLines(text(File(dir, Format.EVENTS_FILE)) ?: "", Format.EVENTS_COLUMNS, Format::parseEvent)
        val end = text(File(dir, Format.END_FILE))?.let { Format.parseEnd(it, header.mode) }
        return Recording(
            header = header,
            info = text(File(dir, Format.INFO_FILE)),
            steps = steps.items,
            rows = rows.items,
            events = events.items,
            end = end,
            droppedLines = steps.dropped + rows.dropped + events.dropped,
        )
    }

    /** Removes a ride and everything recorded of it. False if it could not be removed. */
    fun delete(id: String): Boolean {
        if (!isId(id)) return false
        val dir = File(root, id)
        return !dir.exists() || dir.deleteRecursively()
    }

    private fun text(file: File): String? =
        try {
            if (file.isFile) String(Files.readAllBytes(file.toPath()), Charsets.UTF_8) else null
        } catch (e: IOException) {
            null
        }

    companion object {
        private const val MAX_SAME_SECOND = 100

        /** The length of an id without its number: `20261208-204512`. */
        private const val BASE_LENGTH = 15

        private val ID_FORMAT = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)

        /**
         * An id is a folder name this class made. Anything else is refused, so that an id
         * that came from outside can never point out of the sessions folder.
         */
        fun isId(text: String): Boolean = ID.matches(text)

        /** 1 for the first ride of a second, 2 for `20261208-204512-2`, and so on. */
        private fun sameSecondNumber(id: String): Int =
            if (id.length > BASE_LENGTH) id.substring(BASE_LENGTH + 1).toInt() else 1

        private val ID = Regex("[0-9]{8}-[0-9]{6}(-[0-9]{1,3})?")
    }
}
