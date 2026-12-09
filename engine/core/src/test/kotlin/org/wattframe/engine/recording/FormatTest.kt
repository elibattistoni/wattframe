package org.wattframe.engine.recording

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import org.wattframe.engine.EndReason
import org.wattframe.engine.HoldReason
import org.wattframe.engine.RideEvent
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult
import org.wattframe.engine.RideState
import org.wattframe.engine.Row
import org.wattframe.engine.Step

class FormatTest {

    @Test
    fun `any text fits on one line and comes back the same`() {
        val texts = listOf(
            "",
            "plain",
            "a, b, c",
            "two\nlines",
            "windows\r\nline",
            "back\\slash",
            "\\n is not a line feed",
            "ends with a backslash\\",
            "zero\u0000byte",
            "più forte 🚴 100 %",
        )
        for (text in texts) {
            val line = Format.escape(text)
            assertFalse('\n' in line || '\r' in line || Format.DAMAGE_MARK in line, text)
            assertEquals(text, Format.unescape(line), text)
        }
    }

    @Test
    fun `a row keeps a missing value apart from zero`() {
        val full = Row(12, 1_796_760_012_000, RideState.RUNNING, null, 12_000, 1, 150, 150, 148, 88.5, 131)
        val empty = Row(13, 1_796_760_013_000, RideState.HOLD, HoldReason.TRAINER_DISCONNECTED, 12_400, 1, 150, null, null, null, null)
        val zero = Row(14, 1_796_760_014_000, RideState.PAUSED, null, 12_400, 1, 0, 0, 0, 0.0, 0)

        assertEquals("12,1796760012000,running,,12000,1,150,150,148,88.5,131", Format.rowLine(full))
        assertEquals("13,1796760013000,hold,trainer_disconnected,12400,1,150,,,,", Format.rowLine(empty))
        assertEquals("14,1796760014000,paused,,12400,1,0,0,0,0.0,0", Format.rowLine(zero))
        for (row in listOf(full, empty, zero)) assertEquals(row, Format.parseRow(Format.rowLine(row)))
    }

    @Test
    fun `a cadence that is not a number is recorded as missing`() {
        val row = Row(1, 1_000, RideState.RUNNING, null, 1_000, 0, 100, 100, 100, Double.NaN, null)
        assertNull(assertNotNull(Format.parseRow(Format.rowLine(row))).cadenceRpm)
    }

    @Test
    fun `a line that is not a whole row is refused`() {
        val good = "12,1796760012000,running,,12000,1,150,150,148,88.5,131"
        assertNotNull(Format.parseRow(good))
        val bad = listOf(
            "",
            "12,1796760012000,running,,12000,1,150,150,148,88.5",
            "$good,7",
            good.replace("running", "sprinting"),
            good.replace("12000", "12 000"),
            good.replace("88.5", "NaN"),
            good.replace("88.5", "0x1p3"),
            good.replace("148", "148.0"),
            good.replace(",150,", ",,"),
            Format.ROWS_COLUMNS,
        )
        for (line in bad) assertNull(Format.parseRow(line), line)
    }

    @Test
    fun `an event and a step keep free text with commas and line feeds`() {
        val event = RideEvent(1_796_760_000_000, 1_500, 1_200, "step", "index=1 tag=hard, then\neasy")
        assertEquals(event, Format.parseEvent(Format.eventLine(event)))
        assertEquals(RideEvent(5, 4, 3, "pause", ""), Format.parseEvent("5,4,3,pause,"))
        assertNull(Format.parseEvent("5,4,3,pause"))
        assertNull(Format.parseEvent("5,4,x,pause,"))

        val step = RecordedStep(3, 90_000, Step(60_000, 120, 180, "ramp, up\\down"))
        assertEquals(step, Format.parseStep(Format.stepLine(step.index, step.startMs, step.step)))
        assertEquals(RecordedStep(0, 0, Step(0, 150, 150, "")), Format.parseStep("0,0,0,150,150,"))
        assertNull(Format.parseStep("0,0,0,150,150"))
    }

    @Test
    fun `the header and the end of a ride come back the same`() {
        val header = RideHeader("20261208-204512", RideMode.FREE, 1_796_762_712_000, "simulated", 215)
        assertEquals(header, Format.parseHeader(Format.headerText(header)))
        val noFtp = header.copy(ftpW = null)
        assertEquals(noFtp, Format.parseHeader(Format.headerText(noFtp)))
        assertEquals(
            "version,1\nid,20261208-204512\nmode,free\nstarted_wall_ms,1796762712000\nsource,simulated\nftp_w,215\n",
            Format.headerText(header),
        )

        val end = RideResult(EndReason.USER_END, RideMode.FREE, 1_796_766_312_000, 3_600_000, 3_480_000, 3_598, 2, 1)
        assertEquals(end, Format.parseEnd(Format.endText(end), RideMode.FREE))
    }

    @Test
    fun `a header or an end that is cut off or from another version is refused`() {
        val header = Format.headerText(RideHeader("20261208-204512", RideMode.PLAN, 1, "simulated", 200))
        assertNull(Format.parseHeader(""))
        assertNull(Format.parseHeader(header.replace("version,1", "version,2")))
        assertNull(Format.parseHeader(header.replace("mode,plan", "mode,race")))
        assertNull(Format.parseHeader(header.substringBefore("started_wall_ms")))
        // A key this version does not know is ignored.
        assertNotNull(Format.parseHeader(header + "colour,blue\n"))
        // Without its last line feed, or without a key the writer always writes, it is not whole.
        assertNull(Format.parseHeader(header.dropLast(1)))
        assertNull(Format.parseHeader(header.replace("source,simulated\n", "")))
        assertNull(Format.parseHeader(header.replace("ftp_w,200\n", "")))
        assertNotNull(Format.parseHeader(header.replace("ftp_w,200\n", "ftp_w,\n")))

        val end = Format.endText(RideResult(EndReason.COMPLETE, RideMode.PLAN, 9, 8, 7, 6, 5, 4))
        assertNull(Format.parseEnd(end.substringBefore("rows"), RideMode.PLAN))
        assertNull(Format.parseEnd(end.dropLast(1), RideMode.PLAN))
        assertNotNull(Format.parseEnd(end, RideMode.PLAN))
        assertNull(Format.parseEnd(end.replace("reason,complete", "reason,bored"), RideMode.PLAN))
    }

    @Test
    fun `a file is read up to its last whole line, and damaged lines are left out`() {
        val columns = "a,b"
        val parse: (String) -> Pair<Int, Int>? = { line ->
            val f = line.split(',')
            val a = f.getOrNull(0)?.toIntOrNull()
            val b = f.getOrNull(1)?.toIntOrNull()
            if (f.size == 2 && a != null && b != null) a to b else null
        }

        val whole = readLines("a,b\n1,2\n3,4\n", columns, parse)
        assertEquals(listOf(1 to 2, 3 to 4), whole.items)
        assertEquals(0, whole.dropped)

        // The last line has no line feed: it was cut off, although it looks complete.
        val cut = readLines("a,b\n1,2\n3,4", columns, parse)
        assertEquals(listOf(1 to 2), cut.items)
        assertEquals(1, cut.dropped)

        // A line marked as damaged is left out, although what stands before the mark looks
        // complete; the line written after it counts.
        val marked = readLines("a,b\n1,2\n3,4${Format.DAMAGE_MARK}\n5,6\n", columns, parse)
        assertEquals(listOf(1 to 2, 5 to 6), marked.items)
        assertEquals(1, marked.dropped)

        assertEquals(0, readLines("", columns, parse).items.size)
        assertEquals(1, readLines("a,", columns, parse).dropped)
        assertEquals(listOf(7 to 8), readLines("\n\n7,8\n", columns, parse).items)
    }
}
