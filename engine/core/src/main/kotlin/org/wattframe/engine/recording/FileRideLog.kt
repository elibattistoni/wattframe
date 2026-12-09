package org.wattframe.engine.recording

import java.io.File
import java.nio.ByteBuffer
import org.wattframe.engine.EndReason
import org.wattframe.engine.RideEvent
import org.wattframe.engine.RideLog
import org.wattframe.engine.RideResult
import org.wattframe.engine.Row
import org.wattframe.engine.Step

/** A file that grows by one line at a time. */
internal interface LineSink {
    /** Hands [text] and a line feed to the operating system. It survives the app being stopped. */
    fun line(text: String)

    /** Asks the operating system to put what was written on the disk. It survives a power cut. */
    fun sync()

    fun close()
}

/** Opens a new file that starts with [columns] as its first line. */
internal fun interface SinkFactory {
    fun open(file: File, columns: String): LineSink
}

/** The sinks of the app: real files. */
internal val fileSinks = SinkFactory { file, columns ->
    val sink = FileLineSink(file)
    try {
        sink.line(columns)
    } catch (e: Exception) {
        sink.close()
        throw e
    }
    sink
}

internal open class FileLineSink(file: File) : LineSink {
    private val channel = Disk.openNew(file)

    /** The last line may have been written in part. */
    private var damaged = false

    override fun line(text: String) {
        // After a failed write, close whatever is left of that line and mark it as damaged,
        // so that this line does not run on from it.
        val prefix = if (damaged) "${Format.DAMAGE_MARK}\n" else ""
        damaged = true
        put(ByteBuffer.wrap("$prefix$text\n".toByteArray(Charsets.UTF_8)))
        damaged = false
    }

    /** Hands [bytes] to the operating system. Tests replace it to make a write fail. */
    protected open fun put(bytes: ByteBuffer) {
        while (bytes.hasRemaining()) channel.write(bytes)
    }

    override fun sync() {
        channel.force(false)
    }

    override fun close() {
        channel.close()
    }
}

/**
 * Records one ride in its folder (see [Format]). Every step, row and event is handed to the
 * operating system as it happens, so the recording is complete up to the moment the app is
 * stopped. After every [SYNC_EVERY_ROWS] rows it is also put on the disk, so a power cut
 * loses a few seconds at most.
 *
 * A call that cannot write throws. The engine counts it and the ride goes on; the next call
 * tries again. A row is counted by the engine exactly when it is in the file.
 *
 * It acts on its folder only while its ride is open: once the ride is closed or discarded,
 * the folder is no longer its own (the store may delete it, a new ride may get its name).
 * It is used on the engine's thread only.
 */
class FileRideLog internal constructor(
    val header: RideHeader,
    private val dir: File,
    private val steps: LineSink,
    private val rows: LineSink,
    private val events: LineSink,
    /** Tells the store the ride is no longer open. */
    private val whenDone: () -> Unit,
) : RideLog {
    val id: String
        get() = header.id

    private enum class State { OPEN, CLOSED, DISCARDED }

    private var state = State.OPEN
    private var unsyncedRows = 0

    /** True until the ride is closed or discarded. */
    val isOpen: Boolean
        get() = state == State.OPEN

    /**
     * A step is handed to the operating system, and put on the disk with the rows. Not one by
     * one: a long plan is written at the start, and the ride waits for that.
     */
    override fun step(index: Int, startMs: Long, step: Step) {
        steps.line(Format.stepLine(index, startMs, step))
    }

    override fun row(row: Row) {
        // The rows before this one go on the disk first. If that fails, this row is not
        // written either: the engine counts it as not written, and that is the truth. The
        // sync stays due and is tried again with the next row.
        if (unsyncedRows >= SYNC_EVERY_ROWS) {
            steps.sync()
            rows.sync()
            events.sync()
            unsyncedRows = 0
        }
        rows.line(Format.rowLine(row))
        unsyncedRows++
    }

    override fun event(event: RideEvent) {
        events.line(Format.eventLine(event))
    }

    /**
     * The ride is over. A discarded ride's folder is removed. Any other ride gets its
     * `end.csv`, the mark of a ride that ended properly.
     */
    override fun close(result: RideResult) {
        if (result.reason == EndReason.DISCARDED) {
            discard()
            return
        }
        if (state != State.OPEN) return
        state = State.CLOSED
        whenDone()
        var failure: Exception? = null
        for (sink in listOf(steps, rows, events)) {
            try {
                sink.sync()
            } catch (e: Exception) {
                failure = failure ?: e
            }
            try {
                sink.close()
            } catch (e: Exception) {
                failure = failure ?: e
            }
        }
        // A failure above is one more write error. The end file counts it as the engine
        // does when this call throws, so the file and the app report the same ride.
        val recorded = if (failure == null) result else result.copy(logErrors = result.logErrors + 1)
        Disk.writeWhole(File(dir, Format.END_FILE), Format.endText(recorded))
        if (failure != null) throw failure
    }

    /**
     * Removes the ride and everything recorded of it. Also for a ride that never started.
     * Only an open ride is removed: called again, or after the ride was closed, it does
     * nothing, so it can never remove a folder that is no longer its own.
     */
    fun discard() {
        if (state != State.OPEN) return
        state = State.DISCARDED
        whenDone()
        for (sink in listOf(steps, rows, events)) {
            try {
                sink.close()
            } catch (e: Exception) {
                // The file is removed just below.
            }
        }
        Disk.deleteTree(dir)
        Disk.syncDirectory(dir.parentFile)
    }

    companion object {
        const val SYNC_EVERY_ROWS = 5
    }
}
