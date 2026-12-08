package org.wattframe.engine.recording

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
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
    private val channel = FileChannel.open(
        file.toPath(), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, StandardOpenOption.APPEND,
    )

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
 * stopped. Every [SYNC_EVERY_ROWS] rows it is also put on the disk, so a power cut loses a
 * few seconds at most.
 *
 * A call that cannot write throws. The engine counts it and the ride goes on; the next call
 * tries again.
 *
 * It is the only writer of these files, and it is used on the engine's thread only.
 */
class FileRideLog internal constructor(
    val header: RideHeader,
    private val dir: File,
    private val steps: LineSink,
    private val rows: LineSink,
    private val events: LineSink,
) : RideLog {
    val id: String
        get() = header.id

    private var unsyncedRows = 0
    private var closed = false

    override fun step(index: Int, startMs: Long, step: Step) {
        steps.line(Format.stepLine(index, startMs, step))
        steps.sync()
    }

    override fun row(row: Row) {
        rows.line(Format.rowLine(row))
        if (++unsyncedRows >= SYNC_EVERY_ROWS) {
            unsyncedRows = 0
            rows.sync()
            events.sync()
        }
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
        if (closed) return
        closed = true
        var failure: IOException? = null
        for (sink in listOf(steps, rows, events)) {
            try {
                sink.sync()
            } catch (e: IOException) {
                failure = failure ?: e
            }
            try {
                sink.close()
            } catch (e: IOException) {
                failure = failure ?: e
            }
        }
        writeWhole(File(dir, Format.END_FILE), Format.endText(result))
        if (failure != null) throw failure
    }

    /** Removes the ride and everything recorded of it. Also for a ride that never started. */
    fun discard() {
        closed = true
        for (sink in listOf(steps, rows, events)) {
            try {
                sink.close()
            } catch (e: IOException) {
                // The file is removed just below.
            }
        }
        if (!dir.deleteRecursively()) throw IOException("could not remove ${dir.name}")
    }

    companion object {
        const val SYNC_EVERY_ROWS = 5

        /**
         * Writes a small file in one piece: the text goes to a temporary file, is put on the
         * disk, and that file is then renamed. A reader sees the whole file or no file.
         */
        internal fun writeWhole(file: File, text: String) {
            val tmp = File(file.parentFile, file.name + ".tmp")
            FileChannel.open(
                tmp.toPath(),
                StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING,
            ).use { channel ->
                val bytes = ByteBuffer.wrap(text.toByteArray(Charsets.UTF_8))
                while (bytes.hasRemaining()) channel.write(bytes)
                channel.force(true)
            }
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
        }
    }
}
