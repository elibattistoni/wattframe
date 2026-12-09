package org.wattframe.engine.recording

import java.io.File
import java.io.IOException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import org.wattframe.engine.EndReason
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult

/**
 * The folder that holds the recorded rides, one folder per ride (see [Format]).
 *
 * [root] is the `sessions` folder in the app's private storage. This class and
 * [FileRideLog] are the only code that writes there, and the app has one store for it. It is
 * used on the engine's thread only.
 */
class SessionStore internal constructor(private val root: File, private val sinks: SinkFactory) {
    constructor(root: File) : this(root, fileSinks)

    /** The rides being recorded. They cannot be deleted. */
    private val open = HashSet<String>()

    /**
     * Every id this store has given out. A ride that was discarded or deleted has no folder
     * left, but its id is never given out again: the interface tells rides apart by id, and
     * a ride it saw end must never seem to come back (see `engineFollower`).
     */
    private val issued = HashSet<String>()

    /**
     * Makes the folder of a new ride and returns where the engine records it. The ride's id
     * is its start time in UTC, as `20261208-204512`; `-2`, `-3`… follow it if that id is
     * taken, by a folder or by a ride this store started before.
     *
     * [info] is whatever the interface wants to keep with the ride (the workout as it was
     * built, the zones, a name). It is stored as given and never read here.
     *
     * Throws if the folder or its first files cannot be written: a ride that cannot be
     * recorded should not start, and nothing is left behind. If the ride then does not
     * start, call [FileRideLog.discard].
     */
    fun create(mode: RideMode, startedWallMs: Long, source: String, ftpW: Int?, info: String?): FileRideLog {
        if (rootIsLink()) throw IOException("the sessions folder is a link")
        if (!Files.exists(root.toPath(), LinkOption.NOFOLLOW_LINKS)) {
            Files.createDirectories(root.toPath())
            // The new folder's name is in its parent: put it on the disk too.
            Disk.syncDirectory(root.absoluteFile.parentFile)
        }
        Disk.removeLeftovers(root)
        val base = ID_FORMAT.format(Instant.ofEpochMilli(startedWallMs))
        var id = base
        var dir = File(root, id)
        var attempt = 1
        while (true) {
            try {
                if (id !in issued) {
                    Files.createDirectory(dir.toPath())
                    break
                }
            } catch (e: FileAlreadyExistsException) {
                // Two rides started in the same second: the next name is tried below.
            }
            if (++attempt > MAX_SAME_SECOND) throw IOException("no free folder for $base")
            id = "$base-$attempt"
            dir = File(root, id)
        }
        issued.add(id)

        val header = RideHeader(id, mode, startedWallMs, source, ftpW)
        val opened = ArrayList<LineSink>()
        try {
            if (info != null) Disk.writeWhole(File(dir, Format.INFO_FILE), info)
            opened.add(sinks.open(File(dir, Format.STEPS_FILE), Format.STEPS_COLUMNS))
            opened.add(sinks.open(File(dir, Format.ROWS_FILE), Format.ROWS_COLUMNS))
            opened.add(sinks.open(File(dir, Format.EVENTS_FILE), Format.EVENTS_COLUMNS))
            // The header comes last: a folder with a header is a ride that can be recorded.
            // Writing it syncs the ride's folder, so every start file is listed on the disk;
            // then the sessions folder is synced, so the ride's folder is too.
            Disk.writeWhole(File(dir, Format.HEADER_FILE), Format.headerText(header))
            Disk.syncDirectory(root)
        } catch (e: Exception) {
            for (sink in opened) {
                try {
                    sink.close()
                } catch (ignored: Exception) {
                    // The folder is removed just below.
                }
            }
            try {
                Disk.deleteTree(dir)
            } catch (ignored: IOException) {
                // What is left has no header, so it is not a ride.
            }
            throw e
        }
        open.add(id)
        return FileRideLog(header, dir, opened[0], opened[1], opened[2]) { open.remove(id) }
    }

    /** The ids of the rides that have a header, oldest first. */
    fun ids(): List<String> {
        if (rootIsLink()) return emptyList()
        val folders = root.listFiles { file -> isId(file.name) && Disk.isDirectory(file) } ?: return emptyList()
        return folders.filter { Disk.isFile(File(it, Format.HEADER_FILE)) }
            .map { it.name }
            // By start time, then by the number of a ride that started in the same second:
            // "-10" comes after "-9".
            .sortedWith(compareBy({ it.substring(0, BASE_LENGTH) }, { sameSecondNumber(it) }))
    }

    /**
     * What a list of rides needs of one: its header and how it ended, read from its two small
     * files only. Null as for [read]. [RideEntry.end] is null for a ride that did not end
     * properly, and for one whose end file cannot be read whole.
     */
    fun entry(id: String): RideEntry? {
        if (!isId(id) || rootIsLink()) return null
        val dir = File(root, id)
        if (!Disk.isDirectory(dir)) return null
        fun load(name: String): String? =
            try {
                Disk.readText(File(dir, name))
            } catch (e: IOException) {
                null
            }
        val header = Format.parseHeader(load(Format.HEADER_FILE) ?: return null) ?: return null
        // A header that names another ride is not this folder's: never listed under that name.
        if (header.id != id) return null
        val end = load(Format.END_FILE)?.let { Format.parseEnd(it, header.mode) }
        return RideEntry(header, end)
    }

    /**
     * Reads a ride back. Null if there is no such ride, or its header cannot be read (a
     * folder left by a start that failed, or a recording from a newer version of the app), or
     * names another ride than its folder does.
     *
     * A file that should be there and is missing, or is there and cannot be read whole, is
     * listed in [Recording.unreadableFiles]; what the other files hold is still returned.
     */
    fun read(id: String): Recording? {
        if (!isId(id) || rootIsLink()) return null
        val dir = File(root, id)
        if (!Disk.isDirectory(dir)) return null
        val unreadable = ArrayList<String>()

        // The text of a file. A required file that is missing, and any file that is there
        // but cannot be read, is listed as unreadable.
        fun load(name: String, required: Boolean): String? =
            try {
                Disk.readText(File(dir, name)).also { if (it == null && required) unreadable.add(name) }
            } catch (e: IOException) {
                unreadable.add(name)
                null
            }

        val header = Format.parseHeader(load(Format.HEADER_FILE, required = false) ?: return null) ?: return null
        if (header.id != id) return null
        val info = load(Format.INFO_FILE, required = false)
        // A file the writer made always starts with its line of column names. Without it
        // (a file emptied or cut at its start) what it held is lost, whatever is left.
        fun <T : Any> csv(name: String, columns: String, parse: (String) -> T?): Lines<T> {
            val text = load(name, required = true) ?: return Lines(emptyList(), 0)
            if (!text.startsWith(columns + "\n")) unreadable.add(name)
            return readLines(text, columns, parse)
        }

        val steps = csv(Format.STEPS_FILE, Format.STEPS_COLUMNS, Format::parseStep)
        val rows = csv(Format.ROWS_FILE, Format.ROWS_COLUMNS, Format::parseRow)
        val events = csv(Format.EVENTS_FILE, Format.EVENTS_COLUMNS, Format::parseEvent)
        // No end file: the ride did not end properly. An end file that cannot be read whole
        // is unreadable as well.
        val endText = load(Format.END_FILE, required = false)
        val end = endText?.let { Format.parseEnd(it, header.mode) }
        if (endText != null && end == null) unreadable.add(Format.END_FILE)
        // A row the engine counts is a row in the file. Fewer rows than the end file counts:
        // some were lost after they were written (a final save that failed, then a power cut).
        if (end != null && rows.items.size < end.rows && Format.ROWS_FILE !in unreadable) {
            unreadable.add(Format.ROWS_FILE)
        }
        return Recording(
            header = header,
            info = info,
            steps = steps.items,
            rows = rows.items,
            events = events.items,
            end = end,
            droppedLines = steps.dropped + rows.dropped + events.dropped,
            unreadableFiles = unreadable,
        )
    }

    /**
     * Replaces what the interface keeps with a ride ([create]'s `info`) with [info], as given:
     * a renamed ride, for example. The file is written whole (see [Disk.writeWhole]), so a
     * reader finds the old text or the new one, never a mix.
     *
     * False, and nothing written, if there is no such ride (no folder, or a header that cannot
     * be read or names another ride) or it is still being recorded: its `info` stays the one
     * it started with until it ends.
     *
     * @throws IOException if the file could not be written. The old one is then still there.
     */
    fun writeInfo(id: String, info: String): Boolean {
        if (id in open) return false
        // The checks of reading it: a folder that is not a ride is never written in.
        if (entry(id) == null) return false
        Disk.writeWhole(File(File(root, id), Format.INFO_FILE), info)
        return true
    }

    /**
     * Removes a completed ride on the rider's request: as [delete], but only a folder that
     * reads as this ride ([entry]) and ended properly without being discarded, the rides the
     * Completed list shows. True if there is certainly no folder: the ride is gone either way;
     * a folder that cannot be checked is not gone. Anything else (a start that failed, a header
     * naming another ride, a newer version, a ride that did not end properly and may still be
     * recovered, a discard whose removal failed) is left for the engine's own handling.
     */
    fun deleteRecorded(id: String): Boolean {
        if (!isId(id) || id in open || rootIsLink()) return false
        // Gone only if certainly not there: a folder that cannot be checked is not gone.
        if (Files.notExists(File(root, id).toPath(), LinkOption.NOFOLLOW_LINKS)) return true
        val end = entry(id)?.end ?: return false
        if (end.reason == EndReason.DISCARDED) return false
        return delete(id)
    }

    /**
     * The rides that did not end properly, oldest first: a header this version can read, and
     * no end file that can be read whole (the app was stopped during the ride). The rides
     * being recorded are never among them.
     */
    fun interruptedIds(): List<String> = ids().filter { id -> isInterrupted(id) }

    /**
     * True if the ride's folder has a header this version reads and no end file at all, and
     * the ride is not being recorded. Anything by the end file's name (one that cannot be read,
     * is cut off, comes from a newer version, or is not a plain file) means the ride ended, or
     * may have: it is left alone, never replaced or removed as interrupted. An end file is
     * always written whole (a temporary file, then renamed), so a ride stopped while it was
     * written has either the whole file or none.
     */
    private fun isInterrupted(id: String): Boolean {
        if (id in open) return false
        entry(id) ?: return false
        // Only a file certainly not there: one that cannot even be checked counts as there.
        return Files.notExists(File(File(root, id), Format.END_FILE).toPath(), LinkOption.NOFOLLOW_LINKS)
    }

    /**
     * Ends a ride that did not end properly, as the rider asked ("Save what was recorded"):
     * writes its end file, with the reason [EndReason.INTERRUPTED], from what its files hold
     * ([interruptedEnd]). Nothing else is written: the rows and events stay exactly as
     * recorded, and nothing is made up. The ride then reads as a completed ride.
     *
     * True if the ride is now ended and kept: also when it already was (a second Save).
     * False, and nothing written, if there is no such ride, its header cannot be read or names
     * another ride, it is still being recorded, it was discarded, or its end file is there but
     * cannot be read (it is never replaced).
     *
     * @throws IOException if a recorded file is there but cannot be read, or the end file
     *   could not be written. The ride is then as it was, and Save can be tried again.
     */
    fun finishInterrupted(id: String): Boolean {
        if (!isId(id) || id in open || rootIsLink()) return false
        val entry = entry(id) ?: return false
        val known = entry.end
        if (known != null) return known.reason != EndReason.DISCARDED
        // An end file that is there but cannot be read: not this call's to replace.
        if (!isInterrupted(id)) return false
        // A recorded file that is there but cannot be read now (an input/output error) would
        // end the ride on part of what was recorded, for good: this throws, and Save can be
        // tried again. A file that is missing, or a line cut off, is saved around, as read.
        val dir = File(root, id)
        for (name in listOf(Format.STEPS_FILE, Format.ROWS_FILE, Format.EVENTS_FILE)) {
            Disk.readText(File(dir, name))
        }
        val recording = read(id) ?: return false
        Disk.writeWhole(File(File(root, id), Format.END_FILE), Format.endText(interruptedEnd(recording)))
        return true
    }

    /**
     * Removes a ride that did not end properly, as the rider asked ("Discard ride" on the
     * Interrupted ride sheet). Only such a ride: one that ended, one with an end file that
     * cannot be read, a folder that cannot be read as a ride, and a ride being recorded are
     * left alone. True if there is no folder: the ride is gone either way.
     */
    fun discardInterrupted(id: String): Boolean {
        if (!isId(id) || id in open || rootIsLink()) return false
        // Gone only if certainly not there: a folder that cannot be checked is not gone.
        if (Files.notExists(File(root, id).toPath(), LinkOption.NOFOLLOW_LINKS)) return true
        if (!isInterrupted(id)) return false
        return delete(id)
    }

    /**
     * Removes a ride and everything recorded of it. True if it was removed, or its folder is
     * certainly not there. False if it could not be removed, its folder cannot be checked, or
     * it is still being recorded.
     */
    fun delete(id: String): Boolean {
        if (!isId(id) || id in open || rootIsLink()) return false
        val dir = File(root, id)
        // Gone only if certainly not there: a folder that cannot be checked is not gone.
        if (Files.notExists(dir.toPath(), LinkOption.NOFOLLOW_LINKS)) return true
        return try {
            Disk.removeRide(dir)
            true
        } catch (e: IOException) {
            false
        }
    }

    /**
     * Only this code writes here, so a link in place of the sessions folder was put by
     * something else and could lead anywhere: it is never used.
     */
    private fun rootIsLink(): Boolean = Files.isSymbolicLink(root.toPath())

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

        /**
         * How an interrupted ride ended, from what its files hold:
         * - it ended at the latest moment they hold (its last row or event, or its start),
         *   with the session and workout time of that moment (the session never shorter
         *   than the workout);
         * - its rows are the whole rows the file holds, and every whole second up to that
         *   moment without one is missed. Lines that cannot be read stay dropped, as [read]
         *   reports.
         */
        internal fun interruptedEnd(r: Recording): RideResult {
            val lastRow = r.rows.lastOrNull()
            val lastEvent = r.events.lastOrNull()
            val rows = r.rows.size.toLong()
            val workoutMs = maxOf(lastRow?.workoutMs ?: 0L, lastEvent?.workoutMs ?: 0L)
            // A row's slot is its whole second, while its workout time keeps the milliseconds:
            // the session is never shorter than the workout ridden in it.
            val sessionMs = maxOf((lastRow?.slot ?: 0L) * 1000, lastEvent?.sessionMs ?: 0L, workoutMs)
            // Every whole second up to the end has a row or is missed, as at a normal end (the
            // second the ride ended in is not a whole one). Seconds after the last row count
            // too: a tick_gap event is written before the row that follows it.
            val seconds = maxOf((lastRow?.slot ?: -1L) + 1, sessionMs / 1000)
            return RideResult(
                reason = EndReason.INTERRUPTED,
                mode = r.header.mode,
                endedWallMs = maxOf(r.header.startedWallMs, lastRow?.wallMs ?: 0L, lastEvent?.wallMs ?: 0L),
                sessionMs = sessionMs,
                workoutMs = workoutMs,
                rows = rows,
                missedSeconds = maxOf(0L, seconds - rows),
                logErrors = 0,
            )
        }
    }
}
