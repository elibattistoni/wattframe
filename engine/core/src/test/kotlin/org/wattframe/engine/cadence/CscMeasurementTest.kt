package org.wattframe.engine.cadence

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.ble.bytes

/** CSC packets as a sensor sends them. All little-endian; times in 1/1024 s. */
object CscPackets {
    /** Crank data only: [revolutions] turns so far, the last at [eventTime]. */
    fun crank(revolutions: Int, eventTime: Int): ByteArray =
        byteArrayOf(0x02, revolutions.toByte(), (revolutions shr 8).toByte(), eventTime.toByte(), (eventTime shr 8).toByte())

    /** Wheel data (12,345 turns at 0x0400), then crank data. */
    fun wheelAndCrank(revolutions: Int, eventTime: Int): ByteArray =
        bytes("03 39300000 0004") + crank(revolutions, eventTime).copyOfRange(1, 5)

    /** Wheel data only: a speed sensor. */
    const val WHEEL_ONLY = "01 39300000 0004"

    /** CSC Feature: wheel and crank measured. */
    const val FEATURE_BOTH = "0300"

    /** CSC Feature: wheel only (a speed sensor). */
    const val FEATURE_WHEEL = "0100"

    /** CSC Feature: crank only. */
    const val FEATURE_CRANK = "0200"
}

class CscMeasurementTest {

    @Test
    fun `crank data is read, alone or after wheel data`() {
        assertEquals(CscMeasurement.Crank(10, 0x0800), CscMeasurement.crank(CscPackets.crank(10, 0x0800)))
        assertEquals(CscMeasurement.Crank(10, 0x0800), CscMeasurement.crank(CscPackets.wheelAndCrank(10, 0x0800)))
        assertEquals(CscMeasurement.Crank(0xFFFF, 0xFFFF), CscMeasurement.crank(bytes("02 ffff ffff")))
    }

    @Test
    fun `a packet without crank data, or too short for it, gives none`() {
        assertNull(CscMeasurement.crank(bytes(CscPackets.WHEEL_ONLY)))
        assertNull(CscMeasurement.crank(bytes("02 0a00 00")))
        assertNull(CscMeasurement.crank(bytes("03 39300000 0004 0a00")), "the wheel data comes first")
        assertNull(CscMeasurement.crank(ByteArray(0)))
    }

    @Test
    fun `CSC Feature says whether the crank is measured`() {
        assertEquals(true, CscMeasurement.measuresCrank(bytes(CscPackets.FEATURE_BOTH)))
        assertEquals(true, CscMeasurement.measuresCrank(bytes(CscPackets.FEATURE_CRANK)))
        assertEquals(false, CscMeasurement.measuresCrank(bytes(CscPackets.FEATURE_WHEEL)))
        assertNull(CscMeasurement.measuresCrank(bytes("02")))
    }
}

class CrankCadenceTest {
    private val cadence = CrankCadence()
    private var now = 10_000L

    /** A reading [afterMs] after the last one, with [revolutions] turns, the last at [eventTime]. */
    private fun feed(revolutions: Int, eventTime: Int, afterMs: Long = 1_000): Double? {
        now += afterMs
        return cadence.feed(CscMeasurement.Crank(revolutions and 0xFFFF, eventTime and 0xFFFF), now)
    }

    @Test
    fun `the first turn after an unknown start sets the start, the next turn gives the cadence`() {
        assertNull(feed(100, 0))
        assertNull(feed(103, 2048), "how long ago the crank turned before the first reading is unknown")
        // 1 turn in 0.5 s is 120 rpm.
        assertEquals(120.0, feed(104, 2048 + 512))
        // 3 turns in 2 s (2048 ticks) is 90 rpm.
        assertEquals(90.0, feed(107, 4096 + 512))
    }

    @Test
    fun `a first reading that holds an old turn does not fake a cadence`() {
        // The last turn was at the sensor's 1 s, more than a minute before the app listened.
        assertNull(feed(100, 1024))
        // The rider turns at the sensor's 66 s: modulo 2^16 that looks like 1 s after the last.
        assertNull(feed(101, 66 * 1024))
        assertEquals(60.0, feed(102, 67 * 1024))
    }

    @Test
    fun `counters that wrap around still give the cadence`() {
        assertNull(feed(0xFFFD, 0xFB00))
        assertNull(feed(0xFFFF, 0xFF00))
        // 2 turns in 1 s, both counters past 2^16.
        assertEquals(120.0, feed(1, 0xFF00 + 1024))
    }

    @Test
    fun `the same reading keeps the cadence for a while, then the crank stands still at 0 rpm`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        assertEquals(60.0, feed(102, 2048), "a slow cadence repeats its reading between turns")
        assertEquals(60.0, feed(102, 2048))
        assertEquals(0.0, feed(102, 2048), "3 s without a turn")
        assertEquals(0.0, feed(102, 2048))
    }

    @Test
    fun `a sensor on a crank that never turned says 0 rpm after the same wait`() {
        assertNull(feed(5, 300))
        assertNull(feed(5, 300))
        assertNull(feed(5, 300))
        assertNull(feed(5, 300, afterMs = 999))
        assertEquals(0.0, feed(5, 300, afterMs = 1))
    }

    @Test
    fun `the first turn after a stop gives nothing, the next one the cadence`() {
        feed(100, 0)
        feed(101, 1024)
        feed(102, 2048)
        repeat(10) { feed(102, 2048) }
        // One turn over 11 s would be 5 rpm.
        assertNull(feed(103, 1024 * 13))
        assertEquals(80.0, feed(104, 1024 * 13 + 768, afterMs = 750))
    }

    @Test
    fun `after a silence the old cadence is not passed on, and counting needs a known start again`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        // 64 s later the sensor's 16-bit time has wrapped around to almost the same value.
        assertNull(feed(103, 3072, afterMs = 64_000))
        assertNull(feed(104, 4096))
        assertEquals(60.0, feed(105, 5120))
    }

    @Test
    fun `a crank standing still longer than the sensor's clock wraps does not fake a cadence`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        repeat(64) { feed(102, 2048) }
        // 64.5 s without a turn: modulo 2^16 the sensor's time says 0.5 s, which would be 120 rpm.
        assertNull(feed(103, 2048 + 512, afterMs = 500))
    }

    @Test
    fun `impossible readings give nothing, and the cadence before them is dropped`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        assertNull(feed(112, 2560), "20 turns a second is not a cadence")
        assertNull(feed(113, 2560), "a turn without time is not one either")
        assertNull(feed(113, 3584), "nor a time without a turn")
        assertNull(feed(114, 4608), "the first turn after them sets the start")
        assertEquals(60.0, feed(115, 5632))
    }

    @Test
    fun `a reading out of order is not a start to count from`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        // Counters that went back: 65,534 turns in 62 s, not a stop.
        assertNull(feed(100, 0, afterMs = 2_000))
        assertNull(feed(102, 2048, afterMs = 1_001), "the next good reading only sets the start")
        assertEquals(60.0, feed(103, 3072))
    }

    @Test
    fun `a sensor whose time is stuck never passes on its last cadence again`() {
        feed(100, 0)
        feed(101, 1024)
        assertEquals(60.0, feed(102, 2048))
        val after = (103..110).map { feed(it, 2048) }
        assertTrue(after.all { it == null }, after.toString())
    }
}
