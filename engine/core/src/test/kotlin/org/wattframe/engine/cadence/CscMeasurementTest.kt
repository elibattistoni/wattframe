package org.wattframe.engine.cadence

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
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
    fun `one reading is not a cadence, the next turn gives one`() {
        assertNull(feed(100, 0))
        // 1.5 turns a second: 3 turns in 2 s (2048 ticks) is 90 rpm.
        assertEquals(90.0, feed(103, 2048))
        // 1 turn in 0.5 s is 120 rpm.
        assertEquals(120.0, feed(104, 2048 + 512))
    }

    @Test
    fun `counters that wrap around still give the cadence`() {
        assertNull(feed(0xFFFF, 0xFF00))
        // 2 turns in 1 s, both counters past 2^16.
        assertEquals(120.0, feed(1, 0xFF00 + 1024))
    }

    @Test
    fun `the same reading keeps the cadence for a while, then the crank stands still at 0 rpm`() {
        feed(100, 0)
        assertEquals(60.0, feed(101, 1024))
        assertEquals(60.0, feed(101, 1024), "a slow cadence repeats its reading between turns")
        assertEquals(60.0, feed(101, 1024))
        assertEquals(0.0, feed(101, 1024), "3 s without a turn")
        assertEquals(0.0, feed(101, 1024))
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
    fun `the first turn after a stop starts counting afresh instead of a cadence never pedalled`() {
        feed(100, 0)
        feed(101, 1024)
        repeat(10) { feed(101, 1024) }
        // One turn over 11 s would be 5 rpm.
        assertEquals(0.0, feed(102, 1024 * 12))
        assertEquals(80.0, feed(103, 1024 * 12 + 768, afterMs = 750))
    }

    @Test
    fun `after a silence the old cadence is not passed on, also when the sensor's clock seems close`() {
        feed(100, 0)
        assertEquals(60.0, feed(101, 1024))
        // 64 s later the sensor's 16-bit time has wrapped around to almost the same value.
        assertNull(feed(102, 2048, afterMs = 64_000))
        assertEquals(60.0, feed(103, 3072))
    }

    @Test
    fun `a crank standing still longer than the sensor's clock wraps does not fake a cadence`() {
        feed(100, 0)
        assertEquals(60.0, feed(101, 1024))
        repeat(64) { feed(101, 1024) }
        // 64.5 s without a turn: modulo 2^16 the sensor's time says 0.5 s, which would be 120 rpm.
        assertEquals(0.0, feed(102, 1024 + 512, afterMs = 500))
    }

    @Test
    fun `impossible readings give no cadence and count from there`() {
        feed(100, 0)
        assertEquals(60.0, feed(101, 1024))
        assertEquals(60.0, feed(111, 1024 + 512), "20 turns a second is not a cadence")
        assertEquals(60.0, feed(112, 1024 + 512), "a turn without time is not one either")
        assertEquals(60.0, feed(113, 1024 + 1536))
    }
}
