package org.wattframe.engine.recording

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.Bench
import org.wattframe.engine.EndReason
import org.wattframe.engine.Events
import org.wattframe.engine.MemoryLog
import org.wattframe.engine.RideEvent
import org.wattframe.engine.RideLog
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult
import org.wattframe.engine.RideSetup
import org.wattframe.engine.RideState
import org.wattframe.engine.Row
import org.wattframe.engine.StartResult
import org.wattframe.engine.Step
import org.wattframe.engine.steady

/** Hands everything to two recordings: the files under test, and one in memory to compare. */
private class Tee(val file: RideLog, val memory: MemoryLog) : RideLog {
    override fun step(index: Int, startMs: Long, step: Step) {
        memory.step(index, startMs, step)
        file.step(index, startMs, step)
    }

    override fun row(row: Row) {
        // The file first: when it fails, the row is not in the memory copy either.
        file.row(row)
        memory.row(row)
    }

    override fun event(event: RideEvent) {
        file.event(event)
        memory.event(event)
    }

    override fun close(result: RideResult) {
        memory.close(result)
        file.close(result)
    }
}

/** A file that can be told to write only the first half of its next line and then fail. */
private class TearingSink(file: File) : FileLineSink(file) {
    var tearNext = false
    var failNext = 0

    override fun put(bytes: ByteBuffer) {
        if (failNext > 0) {
            failNext--
            throw IOException("disk full")
        }
        if (tearNext) {
            tearNext = false
            val half = bytes.duplicate()
            half.limit(bytes.remaining() / 2)
            super.put(half)
            throw IOException("disk full")
        }
        super.put(bytes)
    }
}

/** A file whose next syncs can be made to fail, and that counts the syncs that worked. */
private class SyncingSink(file: File) : FileLineSink(file) {
    var failSyncs = 0
    var syncs = 0

    override fun sync() {
        if (failSyncs > 0) {
            failSyncs--
            throw IOException("disk full")
        }
        super.sync()
        syncs++
    }
}

class RecordingTest {
    private val folder: File = Files.createTempDirectory("wattframe-recording-test").toFile()
    private val root = File(folder, "sessions")
    private val store = SessionStore(root)

    @AfterTest
    fun removeFolder() {
        folder.deleteRecursively()
    }

    private class Ride(val bench: Bench, val log: FileRideLog, val memory: MemoryLog) {
        val id: String
            get() = log.id
    }

    private fun start(
        mode: RideMode,
        steps: List<Step>,
        info: String? = null,
        on: SessionStore = store,
    ): Ride {
        val bench = Bench()
        val log = on.create(mode, bench.time.wallMs(), "simulated", 200, info)
        val memory = MemoryLog()
        assertEquals(StartResult.STARTED, bench.engine.start(RideSetup(mode, steps), Tee(log, memory)))
        return Ride(bench, log, memory)
    }

    private fun file(ride: Ride, name: String) = File(File(root, ride.id), name)

    // ----------------------------------------------------------- read back

    @Test
    fun `a recorded ride read back gives the same steps, rows and events`() {
        val info = "{\"name\":\"Sweet spot\",\n \"blocks\":[1,2,3],\"note\":\"più forte, 100 %\"}"
        val ride = start(
            RideMode.PLAN,
            listOf(
                steady(30, 100, "Z2"),
                Step(20_000, 100, 180, "ramp, up"),
                steady(10, 120, "two\nlines \\ and a slash"),
            ),
            info,
        )
        ride.bench.time.advance(15_000)
        ride.bench.engine.pause()
        ride.bench.time.advance(5_000)
        ride.bench.engine.resume()
        ride.bench.time.advance(60_000)
        assertEquals(EndReason.COMPLETE, ride.bench.ended.single().reason)

        val read = assertNotNull(store.read(ride.id))
        assertTrue(read.finished)
        assertEquals(ride.bench.ended.single(), read.end)
        assertEquals(0, read.droppedLines)

        assertEquals(RideHeader(ride.id, RideMode.PLAN, read.header.startedWallMs, "simulated", 200), read.header)
        assertEquals(info, read.info)
        assertEquals(ride.memory.steps.map { it.second }, read.steps.map { it.step })
        assertEquals(listOf(0L, 30_000L, 50_000L), read.steps.map { it.startMs })
        assertEquals(listOf(0, 1, 2), read.steps.map { it.index })
        assertEquals(ride.memory.rows, read.rows)
        assertEquals(ride.memory.events, read.events)
        // One row a second, and some of them without a value: before the first packet,
        // and the applied target while paused.
        assertEquals(65, read.rows.size)
        assertNull(read.rows[0].powerW)
        assertNull(read.rows[17].appliedW)
        assertEquals(RideState.PAUSED, read.rows[17].state)
    }

    @Test
    fun `a free ride's steps are recorded as the rider chooses them`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(30_000)
        ride.bench.engine.changeTarget(Step(60_000, 120, 180, "ramp"))
        ride.bench.time.advance(90_000)
        ride.bench.engine.changeTarget(steady(0, 150, "Z3"))
        ride.bench.time.advance(10_000)
        ride.bench.engine.end()

        val read = assertNotNull(store.read(ride.id))
        assertEquals(RideMode.FREE, read.header.mode)
        assertEquals(EndReason.USER_END, read.end?.reason)
        assertEquals(
            listOf(
                RecordedStep(0, 0, steady(0, 120, "Z2")),
                RecordedStep(1, 30_000, Step(60_000, 120, 180, "ramp")),
                RecordedStep(2, 120_000, steady(0, 150, "Z3")),
            ),
            read.steps,
        )
        assertEquals(ride.memory.rows, read.rows)
    }

    @Test
    fun `a ride with nothing from the interface has no info`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)))
        ride.bench.time.advance(2_000)
        assertNull(assertNotNull(store.read(ride.id)).info)
    }

    // ------------------------------------------------------ unfinished rides

    @Test
    fun `a ride that never ended is read as unfinished, up to its last row`() {
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)))
        ride.bench.time.advance(10_000)
        // The app is stopped here: nothing is closed.

        val read = assertNotNull(store.read(ride.id))
        assertFalse(read.finished)
        assertNull(read.end)
        assertEquals((0L..10L).toList(), read.rows.map { it.slot })
        assertEquals(ride.memory.rows, read.rows)
        assertEquals(ride.memory.events, read.events)
        assertEquals(0, read.droppedLines)
    }

    @Test
    fun `a recording cut at every position of its last line still reads`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        ride.bench.engine.changeTarget(steady(0, 150, "a tag, with a comma"))
        ride.bench.time.advance(2_000)
        val whole = assertNotNull(store.read(ride.id))
        assertEquals(0, whole.droppedLines)

        var cuts = 0
        for (name in listOf(Format.ROWS_FILE, Format.EVENTS_FILE, Format.STEPS_FILE)) {
            val file = file(ride, name)
            val bytes = file.readBytes()
            // The last line starts after the line feed before the final one.
            val lastLine = bytes.dropLast(1).lastIndexOf('\n'.code.toByte()) + 1
            for (kept in lastLine until bytes.size) {
                file.writeBytes(bytes.copyOf(kept))
                val read = assertNotNull(store.read(ride.id), "$name cut at $kept")
                val expectDropped = if (kept == lastLine) 0 else 1
                assertEquals(expectDropped, read.droppedLines, "$name cut at $kept")
                when (name) {
                    Format.ROWS_FILE -> assertEquals(whole.rows.dropLast(1), read.rows, "cut at $kept")
                    Format.EVENTS_FILE -> assertEquals(whole.events.dropLast(1), read.events, "cut at $kept")
                    else -> assertEquals(whole.steps.dropLast(1), read.steps, "cut at $kept")
                }
                cuts++
            }
            file.writeBytes(bytes)
        }
        assertTrue(cuts > 100, "only $cuts cuts were tried")
    }

    @Test
    fun `a ride whose end file is damaged is read as unfinished`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        assertTrue(assertNotNull(store.read(ride.id)).finished)

        file(ride, Format.END_FILE).writeText("version,1\nreason,comp")
        val read = assertNotNull(store.read(ride.id))
        assertFalse(read.finished)
        assertEquals(3, read.rows.size)
        assertEquals(listOf(Format.END_FILE), read.unreadableFiles)
    }

    @Test
    fun `a header or an end file cut short is never read as whole`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        val whole = assertNotNull(store.read(ride.id))
        assertTrue(whole.finished)
        assertEquals(emptyList(), whole.unreadableFiles)

        val header = file(ride, Format.HEADER_FILE)
        val headerBytes = header.readBytes()
        for (kept in 0 until headerBytes.size) {
            header.writeBytes(headerBytes.copyOf(kept))
            assertNull(store.read(ride.id), "header cut at $kept")
        }
        header.writeBytes(headerBytes)

        val end = file(ride, Format.END_FILE)
        val endBytes = end.readBytes()
        for (kept in 0 until endBytes.size) {
            end.writeBytes(endBytes.copyOf(kept))
            val read = assertNotNull(store.read(ride.id), "end cut at $kept")
            assertFalse(read.finished, "end cut at $kept")
            assertEquals(listOf(Format.END_FILE), read.unreadableFiles, "end cut at $kept")
        }
        end.writeBytes(endBytes)
        assertEquals(whole.end, assertNotNull(store.read(ride.id)).end)
    }

    @Test
    fun `a file that is missing or cannot be read is reported, and the rest is read`() {
        val ride = start(RideMode.PLAN, listOf(steady(6, 100)))
        ride.bench.time.advance(6_000)

        assertTrue(file(ride, Format.ROWS_FILE).delete())
        val events = file(ride, Format.EVENTS_FILE)
        assertTrue(events.delete())
        assertTrue(events.mkdir())

        val read = assertNotNull(store.read(ride.id))
        assertEquals(listOf(Format.ROWS_FILE, Format.EVENTS_FILE), read.unreadableFiles)
        assertEquals(emptyList(), read.rows)
        assertEquals(1, read.steps.size)
        // The ride did end properly, and says how many rows it had.
        assertTrue(read.finished)
        assertEquals(6L, read.end?.rows)
    }

    // --------------------------------------------------------- failed writes

    @Test
    fun `a row that cannot be written is counted, the ride goes on, and the rest is recorded`() {
        val sinks = ArrayList<TearingSink>()
        val failing = SessionStore(root) { file, columns ->
            TearingSink(file).also {
                it.line(columns)
                sinks.add(it)
            }
        }
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)), on = failing)
        val rows = sinks[1]
        ride.bench.time.advance(3_000)

        // The disk is full for two rows, then half of a third one gets through.
        rows.failNext = 2
        ride.bench.time.advance(2_000)
        rows.tearNext = true
        ride.bench.time.advance(1_000)
        ride.bench.time.advance(4_000)

        assertEquals(RideState.RUNNING, ride.bench.snap.state)
        assertEquals(3, ride.bench.snap.logErrors)
        assertEquals(10_000, ride.bench.snap.workoutMs)

        val read = assertNotNull(failing.read(ride.id))
        assertEquals(listOf(0L, 1L, 2L, 3L, 7L, 8L, 9L, 10L), read.rows.map { it.slot })
        assertEquals(ride.memory.rows, read.rows)
        // The half row is left out. It is not taken for a shorter row with other values.
        assertEquals(1, read.droppedLines)
        assertEquals(3, read.events.count { it.type == Events.LOG_ERROR })
    }

    @Test
    fun `a final save that fails is counted the same in the end file and in the app`() {
        val sinks = ArrayList<SyncingSink>()
        val failing = SessionStore(root) { file, columns ->
            SyncingSink(file).also {
                it.line(columns)
                sinks.add(it)
            }
        }
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)), on = failing)
        ride.bench.time.advance(3_000)
        sinks[1].failSyncs = 1
        assertTrue(ride.bench.engine.end())

        val result = ride.bench.ended.single()
        assertEquals(1, result.logErrors)
        val read = assertNotNull(failing.read(ride.id))
        assertTrue(read.finished)
        assertEquals(result, read.end)
    }

    @Test
    fun `a sync that fails leaves the next row out, counts it, and is tried again`() {
        val sinks = ArrayList<SyncingSink>()
        val failing = SessionStore(root) { file, columns ->
            SyncingSink(file).also {
                it.line(columns)
                sinks.add(it)
            }
        }
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)), on = failing)
        val rows = sinks[1]
        // Rows 0 to 4 are written; the sync is due before row 5.
        ride.bench.time.advance(4_500)
        assertEquals(0, rows.syncs)
        rows.failSyncs = 1
        ride.bench.time.advance(1_000)
        assertEquals(0, rows.syncs)
        ride.bench.time.advance(1_000)
        assertEquals(1, rows.syncs)
        assertTrue(ride.bench.engine.end())

        val result = ride.bench.ended.single()
        val read = assertNotNull(failing.read(ride.id))
        assertEquals(listOf(0L, 1L, 2L, 3L, 4L, 6L), read.rows.map { it.slot })
        // Every row the engine counted is in the file, and no other.
        assertEquals(result.rows, read.rows.size.toLong())
        assertEquals(1, result.logErrors)
        assertEquals(result, read.end)
    }

    @Test
    fun `the steps of a plan are not put on the disk one by one`() {
        val sinks = ArrayList<SyncingSink>()
        val counting = SessionStore(root) { file, columns ->
            SyncingSink(file).also {
                it.line(columns)
                sinks.add(it)
            }
        }
        val ride = start(RideMode.PLAN, List(40) { steady(60, 100 + it) }, on = counting)
        assertEquals(0, sinks[0].syncs)
        assertEquals(40, ride.memory.steps.size)
        // They go on the disk with the first rows.
        ride.bench.time.advance(5_500)
        assertEquals(1, sinks[0].syncs)
        assertEquals(40, assertNotNull(counting.read(ride.id)).steps.size)
    }

    @Test
    fun `a ride that cannot be recorded does not get a folder`() {
        root.parentFile.mkdirs()
        root.writeText("a file where the sessions folder should be")
        assertFailsWith<IOException> { store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null) }

        root.delete()
        val broken = SessionStore(root) { _, _ -> throw IOException("disk full") }
        assertFailsWith<IOException> { broken.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, "{}") }
        assertEquals(emptyList(), root.list()?.toList())
        assertEquals(emptyList(), store.ids())
    }

    // ------------------------------------------------- discard, list, delete

    @Test
    fun `a discarded ride leaves nothing behind`() {
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)), "{}")
        ride.bench.time.advance(5_000)
        assertTrue(ride.bench.engine.discard())

        assertEquals(EndReason.DISCARDED, ride.bench.ended.single().reason)
        assertEquals(0, ride.bench.ended.single().logErrors)
        assertNull(store.read(ride.id))
        assertEquals(emptyList(), root.list()?.toList())
    }

    @Test
    fun `a ride being recorded cannot be deleted`() {
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)))
        ride.bench.time.advance(2_000)
        assertFalse(store.delete(ride.id))
        assertTrue(File(root, ride.id).isDirectory)

        assertTrue(ride.bench.engine.end())
        assertTrue(store.delete(ride.id))
        assertNull(store.read(ride.id))
    }

    @Test
    fun `a discarded ride's id is never given out again by the same store`() {
        val first = store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        first.discard()
        val second = store.create(RideMode.PLAN, 1_796_760_000_400, "simulated", 200, null)
        assertEquals("${first.id}-2", second.id)
        // A completed ride that is deleted keeps its id too.
        second.close(RideResult(EndReason.USER_END, RideMode.PLAN, 1_796_760_000_600, 200, 200, 0, 0, 0))
        assertTrue(store.deleteRecorded(second.id))
        val third = store.create(RideMode.PLAN, 1_796_760_000_800, "simulated", 200, null)
        assertEquals("${first.id}-3", third.id)
        assertEquals(listOf(third.id), store.ids())
    }

    @Test
    fun `a discard that comes too late leaves a new ride with the same name alone`() {
        val first = store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        first.discard()
        // Only another store (the next launch) gives the same id out again.
        val second = nextLaunch().create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        assertEquals(first.id, second.id)

        // A second discard of the first ride, and a discard after a ride was closed, do nothing.
        first.discard()
        assertNotNull(store.read(second.id))
        second.close(RideResult(EndReason.USER_END, RideMode.PLAN, 1_796_760_001_000, 1_000, 1_000, 1, 0, 0))
        second.discard()
        assertTrue(assertNotNull(store.read(second.id)).finished)
    }

    @Test
    fun `links in a ride's folder are never followed`() {
        val outside = File(folder, "outside").apply { mkdirs() }
        val secret = File(outside, "secret.txt").apply { writeText("not the app's\n") }
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        val dir = File(root, ride.id)

        // A link in place of a file is not read through.
        val rows = file(ride, Format.ROWS_FILE)
        assertTrue(rows.delete())
        Files.createSymbolicLink(rows.toPath(), secret.toPath())
        val read = assertNotNull(store.read(ride.id))
        assertEquals(listOf(Format.ROWS_FILE), read.unreadableFiles)
        assertEquals(emptyList(), read.rows)

        // Deleting the ride removes a link to a folder, not what is in that folder.
        Files.createSymbolicLink(File(dir, "elsewhere").toPath(), outside.toPath())
        assertTrue(store.delete(ride.id))
        assertFalse(dir.exists())
        assertEquals("not the app's\n", secret.readText())
    }

    @Test
    fun `a link where a temporary file goes is not written through`() {
        val target = File(folder, "target.txt").apply { writeText("keep") }
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)))
        ride.bench.time.advance(2_000)
        Files.createSymbolicLink(File(File(root, ride.id), Format.END_FILE + ".tmp").toPath(), target.toPath())

        assertTrue(ride.bench.engine.end())
        assertEquals("keep", target.readText())
        // The link is removed, not written through, and the end file is written in its place.
        assertEquals(0, ride.bench.ended.single().logErrors)
        assertTrue(assertNotNull(store.read(ride.id)).finished)
    }

    @Test
    fun `a file left where a temporary file goes is never written into`() {
        val target = File(folder, "target.txt").apply { writeText("keep") }
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)))
        ride.bench.time.advance(2_000)
        // A hard link is a second name for the same file: writing to it would change the file.
        Files.createLink(File(File(root, ride.id), Format.END_FILE + ".tmp").toPath(), target.toPath())

        assertTrue(ride.bench.engine.end())
        assertEquals("keep", target.readText())
        assertTrue(assertNotNull(store.read(ride.id)).finished)
    }

    @Test
    fun `a link in place of the sessions folder is never used`() {
        val outside = File(folder, "outside").apply { mkdirs() }
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        // The real folder moves out of the way, and a link to it takes its place.
        val moved = File(outside, "sessions")
        assertTrue(root.renameTo(moved))
        Files.createSymbolicLink(root.toPath(), moved.toPath())

        assertEquals(emptyList(), store.ids())
        assertNull(store.read(ride.id))
        assertFalse(store.delete(ride.id))
        assertTrue(File(moved, ride.id).isDirectory)
        assertFailsWith<IOException> { store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null) }
        assertEquals(listOf(ride.id), moved.list()?.toList())
    }

    @Test
    fun `a ride is never seen half removed, and what a removal left is cleared later`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        // A folder inside the ride whose content cannot be removed.
        val stuck = File(File(root, ride.id), "stuck").apply { mkdirs() }
        File(stuck, "file").writeText("x")
        assertTrue(stuck.setWritable(false))
        val hiddenStuck = File(File(root, Disk.REMOVING_PREFIX + ride.id), "stuck")
        try {
            assertTrue(store.delete(ride.id))
            assertEquals(emptyList(), store.ids())
            assertNull(store.read(ride.id))
            assertEquals(listOf(Disk.REMOVING_PREFIX + ride.id), root.list()?.toList())
        } finally {
            hiddenStuck.setWritable(true)
            stuck.setWritable(true)
        }

        val next = store.create(RideMode.PLAN, 1_796_770_000_000, "simulated", 200, null)
        assertEquals(listOf(next.id), root.list()?.toList())
    }

    @Test
    fun `what an earlier removal left never blocks removing a ride with the same id`() {
        val first = store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        val leftover = File(root, Disk.REMOVING_PREFIX + first.id).apply { mkdirs() }
        val stuck = File(leftover, "stuck").apply { mkdirs() }
        File(stuck, "file").writeText("x")
        assertTrue(stuck.setWritable(false))
        try {
            // The ride is discarded while the leftover of an earlier one with its id is stuck.
            first.discard()
            assertNull(store.read(first.id))
            assertEquals(emptyList(), store.ids())
        } finally {
            stuck.setWritable(true)
        }
    }

    @Test
    fun `a sessions folder given by a relative name is made on first use`() {
        val relative = File("wattframe-recording-test-${System.nanoTime()}")
        try {
            val log = SessionStore(relative).create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
            assertEquals(listOf(log.id), SessionStore(relative).ids())
        } finally {
            relative.deleteRecursively()
        }
    }

    @Test
    fun `a required file emptied or cut at its start is reported`() {
        val ride = start(RideMode.PLAN, listOf(steady(6, 100)))
        ride.bench.time.advance(6_000)
        file(ride, Format.ROWS_FILE).writeText("")
        val events = file(ride, Format.EVENTS_FILE)
        events.writeText(events.readText().substringAfter('\n'))

        val read = assertNotNull(store.read(ride.id))
        assertEquals(listOf(Format.ROWS_FILE, Format.EVENTS_FILE), read.unreadableFiles)
        assertEquals(emptyList(), read.rows)
        // What is left of the events is still read.
        assertTrue(read.events.isNotEmpty())
    }

    @Test
    fun `rows lost after the end was written are reported`() {
        val ride = start(RideMode.PLAN, listOf(steady(6, 100)))
        ride.bench.time.advance(6_000)
        assertTrue(assertNotNull(store.read(ride.id)).unreadableFiles.isEmpty())

        // The last two rows never reached the disk (a final save that failed, then a power cut).
        val rows = file(ride, Format.ROWS_FILE)
        rows.writeText(rows.readLines().dropLast(2).joinToString("\n", postfix = "\n"))

        val read = assertNotNull(store.read(ride.id))
        assertTrue(read.finished)
        assertEquals(listOf(Format.ROWS_FILE), read.unreadableFiles)
        assertEquals(ride.memory.rows.dropLast(2), read.rows)
    }

    @Test
    fun `a ride that did not start is removed with discard`() {
        val bench = Bench()
        bench.trainer.disconnect()
        val log = store.create(RideMode.PLAN, bench.time.wallMs(), "simulated", 200, null)
        assertEquals(
            StartResult.TRAINER_NOT_READY,
            bench.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 100))), log),
        )
        log.discard()
        assertEquals(emptyList(), store.ids())
    }

    @Test
    fun `rides are listed oldest first, and two in the same second get their own folders`() {
        val later = store.create(RideMode.FREE, 1_796_760_100_000, "simulated", 200, null)
        val first = store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        val second = store.create(RideMode.PLAN, 1_796_760_000_500, "simulated", null, null)
        // A folder without a header is not a ride, and neither is anything else lying there.
        File(root, "20270101-000000").mkdirs()
        File(root, "notes.txt").writeText("x")

        assertEquals(listOf(first.id, second.id, later.id), store.ids())
        assertEquals("${first.id}-2", second.id)
        assertTrue(SessionStore.isId(first.id) && SessionStore.isId(second.id))
        assertNull(assertNotNull(store.read(second.id)).header.ftpW)
        assertEquals(1_796_760_100_000, assertNotNull(store.read(later.id)).header.startedWallMs)
    }

    @Test
    fun `more than nine rides in one second are listed in the order they started`() {
        val made = (1..11).map { store.create(RideMode.FREE, 1_796_760_000_000, "simulated", 200, null).id }
        assertEquals("${made[0]}-10", made[9])
        assertEquals(made, store.ids())
    }

    @Test
    fun `an id that is not a ride's id is refused`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)))
        ride.bench.time.advance(2_000)
        File(folder, "outside").mkdirs()

        for (id in listOf("../outside", "..", "", ".", "${ride.id}/../${ride.id}", "20261208-20451", "abc")) {
            assertFalse(SessionStore.isId(id), id)
            assertNull(store.read(id), id)
            assertFalse(store.delete(id), id)
        }
        assertTrue(File(folder, "outside").isDirectory)
        assertNotNull(store.read(ride.id))

        assertTrue(store.delete(ride.id))
        assertNull(store.read(ride.id))
        // Deleting what is not there is not a failure.
        assertTrue(store.delete(ride.id))
    }

    @Test
    fun `a recording from a newer version of the app is not read`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)))
        ride.bench.time.advance(2_000)
        val header = file(ride, Format.HEADER_FILE)
        header.writeText(header.readText().replace("version,1", "version,2"))

        assertNull(store.read(ride.id))
        // It is still listed, so that nothing removes it by mistake.
        assertEquals(listOf(ride.id), store.ids())
    }

    @Test
    fun `a ride's entry is read from its header and end file only`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        val entry = assertNotNull(store.entry(ride.id))
        assertEquals(ride.log.header, entry.header)
        assertEquals(assertNotNull(store.read(ride.id)).end, entry.end)

        // The rows are not read: a damaged rows file leaves the entry as it was.
        file(ride, Format.ROWS_FILE).writeText("")
        assertEquals(assertNotNull(store.read(ride.id)).end, assertNotNull(store.entry(ride.id)).end)

        // An end file that cannot be read whole: the ride did not end properly.
        file(ride, Format.END_FILE).writeText("version,1\nreason,comp")
        assertNull(assertNotNull(store.entry(ride.id)).end)
        file(ride, Format.END_FILE).delete()
        assertNull(assertNotNull(store.entry(ride.id)).end)

        // No header that this version can read, or no ride: no entry.
        file(ride, Format.HEADER_FILE).writeText(file(ride, Format.HEADER_FILE).readText().replace("version,1", "version,2"))
        assertNull(store.entry(ride.id))
        assertNull(store.entry("20200101-000000"))
        assertNull(store.entry("../outside"))
    }

    @Test
    fun `a header that names another ride is not read under either name`() {
        val first = start(RideMode.PLAN, listOf(steady(2, 100)))
        first.bench.time.advance(2_000)
        val other = "20200101-000000"
        val header = file(first, Format.HEADER_FILE)
        header.writeText(header.readText().replace("id,${first.id}", "id,$other"))

        assertNull(store.entry(first.id))
        assertNull(store.read(first.id))
        assertNull(store.entry(other))
        assertNull(store.read(other))
    }

    // ----------------------------------------------------------- info rewritten (slice 7)

    @Test
    fun `a ride's info is replaced whole once it has ended`() {
        val ride = start(RideMode.FREE, listOf(Step(0, 100, 100, "Z2")), "{\"name\":\"Free ride\"}")
        ride.bench.time.advance(3_000)
        // Not while it is recorded: it keeps the info it started with.
        assertFalse(store.writeInfo(ride.id, "{\"name\":\"Too soon\"}"))
        assertEquals("{\"name\":\"Free ride\"}", assertNotNull(store.read(ride.id)).info)

        assertTrue(ride.bench.engine.end())
        val before = assertNotNull(store.read(ride.id))
        assertTrue(store.writeInfo(ride.id, "{\"name\":\"Hills\"}"))
        val after = assertNotNull(store.read(ride.id))
        assertEquals("{\"name\":\"Hills\"}", after.info)
        // Nothing else changes, and no temporary file is left.
        assertEquals(before.header, after.header)
        assertEquals(before.steps, after.steps)
        assertEquals(before.rows, after.rows)
        assertEquals(before.events, after.events)
        assertEquals(before.end, after.end)
        assertEquals(emptyList(), after.unreadableFiles)
        assertEquals(
            listOf(Format.END_FILE, Format.EVENTS_FILE, Format.HEADER_FILE, Format.INFO_FILE, Format.ROWS_FILE, Format.STEPS_FILE),
            File(root, ride.id).list()?.sorted(),
        )
    }

    @Test
    fun `a ride started without info gets one`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)))
        ride.bench.time.advance(3_000)
        assertNull(assertNotNull(store.read(ride.id)).info)
        assertTrue(store.writeInfo(ride.id, "{}"))
        assertEquals("{}", assertNotNull(store.read(ride.id)).info)
    }

    @Test
    fun `info is written only in the folder of a ride`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)))
        ride.bench.time.advance(3_000)
        // No such ride: no folder is made.
        assertFalse(store.writeInfo("20200101-000000", "{}"))
        assertFalse(File(root, "20200101-000000").exists())
        assertFalse(store.writeInfo("../outside", "{}"))
        assertFalse(File(folder, "outside").exists())
        // A folder without a header that this version can read is not a ride.
        val header = file(ride, Format.HEADER_FILE)
        header.writeText(header.readText().replace("version,1", "version,2"))
        assertFalse(store.writeInfo(ride.id, "{}"))
        assertFalse(file(ride, Format.INFO_FILE).exists())
    }

    @Test
    fun `info is never written through a link`() {
        val target = File(folder, "target.txt").apply { writeText("keep") }
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)), "{}")
        ride.bench.time.advance(3_000)
        // A link in place of the file, and one where its temporary file goes.
        val info = file(ride, Format.INFO_FILE)
        assertTrue(info.delete())
        Files.createSymbolicLink(info.toPath(), target.toPath())
        Files.createSymbolicLink(File(File(root, ride.id), Format.INFO_FILE + ".tmp").toPath(), target.toPath())

        assertTrue(store.writeInfo(ride.id, "{\"name\":\"New\"}"))
        assertEquals("keep", target.readText())
        assertFalse(Files.isSymbolicLink(info.toPath()))
        assertEquals("{\"name\":\"New\"}", assertNotNull(store.read(ride.id)).info)
    }

    @Test
    fun `info that cannot be written leaves the old one`() {
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)), "{\"name\":\"Old\"}")
        ride.bench.time.advance(3_000)
        // A folder where the temporary file goes: it cannot be made.
        File(File(root, ride.id), Format.INFO_FILE + ".tmp").mkdirs()
        File(File(File(root, ride.id), Format.INFO_FILE + ".tmp"), "inside").writeText("x")

        assertFailsWith<IOException> { store.writeInfo(ride.id, "{\"name\":\"New\"}") }
        assertEquals("{\"name\":\"Old\"}", assertNotNull(store.read(ride.id)).info)
    }

    @Test
    fun `info is not written through a link in place of the sessions folder`() {
        val outside = File(folder, "outside").apply { mkdirs() }
        val ride = start(RideMode.PLAN, listOf(steady(2, 100)), "{}")
        ride.bench.time.advance(3_000)
        val moved = File(outside, "sessions")
        assertTrue(root.renameTo(moved))
        Files.createSymbolicLink(root.toPath(), moved.toPath())

        assertFalse(store.writeInfo(ride.id, "{\"name\":\"New\"}"))
        assertEquals("{}", File(File(moved, ride.id), Format.INFO_FILE).readText())
    }

    // ------------------------------------------------------ interrupted rides (slice 10)

    /** The store of the next launch: the process that recorded the ride is gone. */
    private fun nextLaunch() = SessionStore(root)

    private fun bytesOf(ride: Ride) =
        listOf(Format.HEADER_FILE, Format.STEPS_FILE, Format.ROWS_FILE, Format.EVENTS_FILE)
            .associateWith { file(ride, it).readBytes().toList() }

    @Test
    fun `an interrupted ride is finished from what its files hold, and nothing else is written`() {
        val ride = start(RideMode.PLAN, listOf(steady(600, 100)), "{\"name\":\"Long\"}")
        ride.bench.time.advance(10_000)
        ride.bench.engine.pause()
        ride.bench.time.advance(5_000)
        ride.bench.engine.resume()
        ride.bench.time.advance(7_000)
        // The app is stopped here: nothing is closed.
        val before = bytesOf(ride)

        val store = nextLaunch()
        assertEquals(listOf(ride.id), store.interruptedIds())
        assertTrue(store.finishInterrupted(ride.id))
        assertEquals(before, bytesOf(ride))
        assertEquals(emptyList(), store.interruptedIds())

        val read = assertNotNull(store.read(ride.id))
        val end = assertNotNull(read.end)
        val lastRow = ride.memory.rows.last()
        assertEquals(EndReason.INTERRUPTED, end.reason)
        assertEquals(RideMode.PLAN, end.mode)
        assertEquals(maxOf(lastRow.wallMs, ride.memory.events.last().wallMs), end.endedWallMs)
        assertEquals(lastRow.slot * 1000, end.sessionMs)
        assertEquals(lastRow.workoutMs, end.workoutMs)
        assertEquals(17_000L, end.workoutMs)
        assertEquals(ride.memory.rows.size.toLong(), end.rows)
        assertEquals(0L, end.missedSeconds)
        assertEquals(0, end.logErrors)
        assertEquals(emptyList(), read.unreadableFiles)
        assertEquals(0, read.droppedLines)
        assertEquals(ride.memory.rows, read.rows)
        assertEquals("{\"name\":\"Long\"}", read.info)

        // A second Save changes nothing and is not a failure.
        val endBytes = file(ride, Format.END_FILE).readBytes()
        assertTrue(store.finishInterrupted(ride.id))
        assertTrue(endBytes.contentEquals(file(ride, Format.END_FILE).readBytes()))
    }

    @Test
    fun `a ride cut in the middle of a row is finished up to its last whole row`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(8_000)
        val rows = file(ride, Format.ROWS_FILE)
        val whole = rows.readText()
        // A power cut in the middle of the last line.
        rows.writeText(whole.dropLast(whole.length - whole.dropLast(1).lastIndexOf('\n') - 1) +
            whole.dropLast(1).substringAfterLast('\n').take(7))
        val kept = whole.dropLast(1).substringBeforeLast('\n') + "\n"
        assertTrue(rows.readText().startsWith(kept))

        val store = nextLaunch()
        assertTrue(store.finishInterrupted(ride.id))
        val read = assertNotNull(store.read(ride.id))
        val end = assertNotNull(read.end)
        assertEquals(ride.memory.rows.dropLast(1), read.rows)
        assertEquals(read.rows.size.toLong(), end.rows)
        assertEquals(read.rows.last().workoutMs, end.workoutMs)
        assertEquals(1, read.droppedLines)
        // The rows the end counts are all in the file: nothing is reported lost.
        assertEquals(emptyList(), read.unreadableFiles)
    }

    @Test
    fun `seconds without a row in an interrupted ride are counted as missed`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(6_000)
        val rows = file(ride, Format.ROWS_FILE)
        val lines = rows.readLines().filter { it.isNotEmpty() }
        // Two seconds were never written (the rows of slots 2 and 3).
        rows.writeText((lines.take(3) + lines.drop(5)).joinToString("\n", postfix = "\n"))

        val store = nextLaunch()
        assertTrue(store.finishInterrupted(ride.id))
        val end = assertNotNull(assertNotNull(store.read(ride.id)).end)
        assertEquals(5L, end.rows)
        assertEquals(2L, end.missedSeconds)
    }

    @Test
    fun `an interrupted ride with no row yet ends at its start`() {
        val log = store.create(RideMode.PLAN, 1_796_760_000_000, "simulated", 200, null)
        val store = nextLaunch()
        assertEquals(listOf(log.id), store.interruptedIds())
        assertTrue(store.finishInterrupted(log.id))
        val end = assertNotNull(assertNotNull(store.read(log.id)).end)
        assertEquals(1_796_760_000_000, end.endedWallMs)
        assertEquals(0L, end.rows)
        assertEquals(0L, end.missedSeconds)
        assertEquals(0L, end.workoutMs)
    }

    @Test
    fun `the ride being recorded is not interrupted, and is neither finished nor discarded`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        assertEquals(emptyList(), store.interruptedIds())
        assertFalse(store.finishInterrupted(ride.id))
        assertFalse(store.discardInterrupted(ride.id))
        assertFalse(file(ride, Format.END_FILE).exists())
        assertTrue(File(root, ride.id).isDirectory)
        // The ride goes on and ends as usual.
        ride.bench.engine.end()
        assertEquals(EndReason.USER_END, assertNotNull(store.read(ride.id)).end?.reason)
    }

    @Test
    fun `a ride that ended is neither finished again nor discarded as interrupted`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        val end = file(ride, Format.END_FILE)
        val text = end.readText()

        assertEquals(emptyList(), store.interruptedIds())
        // Saved already: Save says so, and writes nothing.
        assertTrue(store.finishInterrupted(ride.id))
        assertEquals(text, end.readText())
        assertFalse(store.discardInterrupted(ride.id))
        assertTrue(File(root, ride.id).isDirectory)

        // A discard whose removal failed: it is not saved.
        end.writeText(text.replace("reason,complete", "reason,discarded"))
        assertFalse(store.finishInterrupted(ride.id))
        assertFalse(store.discardInterrupted(ride.id))
        assertTrue(end.readText().contains("reason,discarded"))
    }

    @Test
    fun `an interrupted ride is discarded, and nothing else is`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        File(folder, "outside").mkdirs()
        val noHeader = File(root, "20200101-000000").also { it.mkdirs() }

        val store = nextLaunch()
        for (id in listOf("../outside", "..", "", "abc")) {
            assertFalse(store.discardInterrupted(id), id)
            assertFalse(store.finishInterrupted(id), id)
        }
        assertFalse(store.discardInterrupted(noHeader.name))
        assertFalse(store.finishInterrupted(noHeader.name))
        assertTrue(noHeader.isDirectory)
        assertTrue(File(folder, "outside").isDirectory)

        assertTrue(store.discardInterrupted(ride.id))
        assertFalse(File(root, ride.id).exists())
        assertEquals(emptyList(), store.ids())
        // Again: it is gone either way. Saving it is not possible any more.
        assertTrue(store.discardInterrupted(ride.id))
        assertFalse(store.finishInterrupted(ride.id))
    }

    @Test
    fun `a late tick never makes the session shorter than the workout`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        val rows = file(ride, Format.ROWS_FILE)
        val last = ride.memory.rows.last()
        // The last tick came 250 ms late: its slot is a whole second, its workout time is not.
        val late = last.copy(workoutMs = last.slot * 1000 + 250)
        rows.writeText(ride.memory.rows.dropLast(1).plus(late).joinToString("") { Format.rowLine(it) + "\n" })
        file(ride, Format.EVENTS_FILE).writeText(
            ride.memory.events.filter { it.sessionMs < last.slot * 1000 }.joinToString("") { Format.eventLine(it) + "\n" },
        )

        val store = nextLaunch()
        assertTrue(store.finishInterrupted(ride.id))
        val end = assertNotNull(assertNotNull(store.read(ride.id)).end)
        assertEquals(late.workoutMs, end.workoutMs)
        assertEquals(late.workoutMs, end.sessionMs)
        assertEquals(0L, end.missedSeconds)
    }

    @Test
    fun `seconds missed after the last row are counted, from the gap event before it`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(1_000)
        val first = ride.memory.rows.first()
        // Stopped after the engine wrote tick_gap and before the row that follows it.
        file(ride, Format.ROWS_FILE).writeText(Format.rowLine(first) + "\n")
        val gap = RideEvent(first.wallMs + 6_000, 6_000, 6_000, Events.TICK_GAP, "missed=5 first_missing_slot=1")
        file(ride, Format.EVENTS_FILE).appendText(Format.eventLine(gap) + "\n")

        val store = nextLaunch()
        assertTrue(store.finishInterrupted(ride.id))
        val end = assertNotNull(assertNotNull(store.read(ride.id)).end)
        assertEquals(1L, end.rows)
        assertEquals(6_000L, end.sessionMs)
        assertEquals(5L, end.missedSeconds)
        assertEquals(gap.wallMs, end.endedWallMs)
    }

    @Test
    fun `an end file that is there but cannot be read is never replaced or removed`() {
        val ride = start(RideMode.PLAN, listOf(steady(3, 100)))
        ride.bench.time.advance(3_000)
        val end = file(ride, Format.END_FILE)
        val whole = end.readText()
        val damaged = listOf(
            "cut off" to { end.writeText("version,1\nreason,comp") },
            "a newer version" to { end.writeText(whole.replace("version,1", "version,2")) },
            "an unknown reason" to { end.writeText(whole.replace("reason,complete", "reason,someday")) },
            "not a plain file" to { end.delete(); end.mkdir(); File(end, "x").writeText("x") },
        )
        for ((what, damage) in damaged) {
            damage()
            val before = bytesOf(ride)
            val store = nextLaunch()
            assertNull(assertNotNull(store.entry(ride.id)).end, what)
            assertEquals(emptyList(), store.interruptedIds(), what)
            assertFalse(store.finishInterrupted(ride.id), what)
            assertFalse(store.discardInterrupted(ride.id), what)
            assertTrue(Files.exists(end.toPath()), what)
            assertEquals(before, bytesOf(ride), what)
            end.deleteRecursively()
            end.writeText(whole)
        }

        // A whole end file that cannot be opened (not when the tests run as root).
        assertTrue(end.setReadable(false))
        try {
            if (!end.canRead()) {
                val store = nextLaunch()
                assertEquals(emptyList(), store.interruptedIds())
                assertFalse(store.finishInterrupted(ride.id))
                assertFalse(store.discardInterrupted(ride.id))
                assertTrue(File(root, ride.id).isDirectory)
            }
        } finally {
            end.setReadable(true)
        }
        assertEquals(whole, end.readText())
    }

    @Test
    fun `a recorded file that cannot be read now is not saved around, and Save can be tried again`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        val rows = file(ride, Format.ROWS_FILE)
        val store = nextLaunch()

        // Not when the tests run as root: root reads it all the same.
        assertTrue(rows.setReadable(false))
        try {
            if (!rows.canRead()) {
                assertFailsWith<IOException> { store.finishInterrupted(ride.id) }
                assertFalse(file(ride, Format.END_FILE).exists())
            }
        } finally {
            rows.setReadable(true)
        }
        assertEquals(listOf(ride.id), store.interruptedIds())
        assertTrue(store.finishInterrupted(ride.id))
        assertEquals(ride.memory.rows.size.toLong(), assertNotNull(store.read(ride.id)).end?.rows)
    }

    @Test
    fun `a recorded file that is missing is saved around`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        assertTrue(file(ride, Format.ROWS_FILE).delete())

        val store = nextLaunch()
        assertTrue(store.finishInterrupted(ride.id))
        val read = assertNotNull(store.read(ride.id))
        assertEquals(0L, read.end?.rows)
        assertEquals(listOf(Format.ROWS_FILE), read.unreadableFiles)
    }

    @Test
    fun `a ride whose folder cannot be checked is not discarded, nor reported gone`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        val store = nextLaunch()

        // The sessions folder cannot be searched (not when the tests run as root).
        assertTrue(root.setExecutable(false))
        try {
            if (!File(root, ride.id).exists()) {
                assertFalse(store.discardInterrupted(ride.id))
            }
        } finally {
            root.setExecutable(true)
        }
        assertTrue(File(root, ride.id).isDirectory)
        assertEquals(listOf(ride.id), store.interruptedIds())
    }

    @Test
    fun `a completed ride whose folder cannot be checked is not deleted, nor reported gone`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        assertTrue(ride.bench.engine.end())
        val store = nextLaunch()

        // The sessions folder cannot be searched (not when the tests run as root).
        assertTrue(root.setExecutable(false))
        try {
            if (!File(root, ride.id).exists()) {
                assertFalse(store.deleteRecorded(ride.id))
                assertFalse(store.delete(ride.id))
            }
        } finally {
            root.setExecutable(true)
        }
        assertTrue(File(root, ride.id).isDirectory)
        assertNotNull(store.read(ride.id))

        // Once it can be checked again, Delete works, and a second one finds it gone.
        assertTrue(store.deleteRecorded(ride.id))
        assertFalse(File(root, ride.id).exists())
        assertTrue(store.deleteRecorded(ride.id))
        assertTrue(store.delete(ride.id))
    }

    @Test
    fun `an end file that cannot be written leaves the interrupted ride as it was`() {
        val ride = start(RideMode.FREE, listOf(steady(0, 120, "Z2")))
        ride.bench.time.advance(3_000)
        // Something in the way of the end file's temporary file: it cannot be written.
        val tmp = File(File(root, ride.id), Format.END_FILE + ".tmp")
        assertTrue(tmp.mkdir())
        File(tmp, "x").writeText("x")

        val store = nextLaunch()
        assertEquals(listOf(ride.id), store.interruptedIds())
        assertFailsWith<IOException> { store.finishInterrupted(ride.id) }
        assertEquals(listOf(ride.id), store.interruptedIds())
        assertEquals(ride.memory.rows, assertNotNull(store.read(ride.id)).rows)
    }
}
