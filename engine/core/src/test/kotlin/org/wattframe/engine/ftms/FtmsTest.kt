package org.wattframe.engine.ftms

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.ble.bytes
import org.wattframe.engine.ble.toHex

/**
 * Packets as a trainer sends them, built from the FTMS specification (little-endian). The
 * KICKR CORE's own bytes are checked on the phone (WF-29): R0.0 logged its packets but kept
 * no copy.
 */
object Packets {
    /** Indoor Bike Data with speed (26.00 km/h), cadence (90 rpm) and power (200 W): flags 0x0044. */
    const val SPEED_CADENCE_POWER = "4400 280a b400 c800"

    /** Power only (flags 0x0040): the trainer sends no cadence. */
    const val POWER_ONLY = "4000 280a c800"

    /** Cadence, distance and resistance come before the power: flags 0x0074. */
    const val FIELDS_BEFORE_POWER = "7400 280a b400 102700 0a00 c800"

    /** One reading over two packets: cadence with "more data" (flags 0x0005), then speed and power (0x0040). */
    const val SPLIT_FIRST = "0500 b400"
    const val SPLIT_LAST = "4000 280a c800"

    /** The power field is announced but cut short. */
    const val TRUNCATED = "4400 280a b400 c8"

    /** Fitness Machine Feature: cadence and power measured; target power taken, no simulation. */
    const val FEATURE_ERG = "02400000 08000000"

    /** What the KICKR CORE says (ride of 16 Dec 2026): it also takes a resistance and simulates a road. */
    const val FEATURE_KICKR = "03400000 0c600000"

    /** A trainer that measures power but not cadence (bit 1 of the first field clear), and takes target power. */
    const val FEATURE_ERG_NO_CADENCE = "00400000 08000000"

    /** The same trainer without target power (bit 3 of the second field clear). */
    const val FEATURE_NO_ERG = "02400000 00200000"

    /** Supported Power Range: 0 to 2000 W, in steps of 1 W. */
    const val RANGE_0_2000 = "0000 d007 0100"

    /** 50 to 1000 W in steps of 5 W. */
    const val RANGE_50_1000_BY_5 = "3200 e803 0500"

    const val GRANTED = "800001"
    const val CONTROL_REFUSED = "800005"
    const val TARGET_OK = "800501"
    const val TARGET_NOT_PERMITTED = "800505"
    const val TARGET_INVALID = "800503"
    const val RESET_OK = "800101"
    const val RESET_NOT_PERMITTED = "800105"
    const val FLAT_ROAD_OK = "801101"
    const val FLAT_ROAD_FAILED = "801104"
    const val STATUS_CONTROL_LOST = "ff"
    const val STATUS_RESET = "01"
}

class FtmsTest {

    @Test
    fun `speed, cadence and power`() {
        assertEquals(Ftms.BikeData(false, 200, 90.0), Ftms.bikeData(bytes(Packets.SPEED_CADENCE_POWER)))
    }

    @Test
    fun `a value the trainer does not send is null, never 0`() {
        assertEquals(Ftms.BikeData(false, 200, null), Ftms.bikeData(bytes(Packets.POWER_ONLY)))
        assertEquals(Ftms.BikeData(false, null, null), Ftms.bikeData(bytes("0000 280a")))
    }

    @Test
    fun `fields before the power are skipped by their sizes`() {
        assertEquals(Ftms.BikeData(false, 200, 90.0), Ftms.bikeData(bytes(Packets.FIELDS_BEFORE_POWER)))
    }

    @Test
    fun `more data means no speed field`() {
        assertEquals(Ftms.BikeData(true, null, 90.0), Ftms.bikeData(bytes(Packets.SPLIT_FIRST)))
    }

    @Test
    fun `cadence is in half rpm and power is signed`() {
        assertEquals(87.5, Ftms.bikeData(bytes("0400 280a af00"))?.cadenceRpm)
        assertEquals(-10, Ftms.bikeData(bytes("4000 0000 f6ff"))?.powerW)
    }

    @Test
    fun `a packet whose fields do not fit is not used`() {
        assertNull(Ftms.bikeData(bytes(Packets.TRUNCATED)))
        assertNull(Ftms.bikeData(bytes("44")))
        assertNull(Ftms.bikeData(bytes("1000 280a 1027")), "a cut distance, even without power")
    }

    @Test
    fun `features say whether the trainer takes a target power`() {
        assertTrue(Ftms.features(bytes(Packets.FEATURE_ERG))!!.takesTargetPower)
        assertFalse(Ftms.features(bytes(Packets.FEATURE_NO_ERG))!!.takesTargetPower)
        assertNull(Ftms.features(bytes("02400000 0820")))
    }

    @Test
    fun `features say whether the trainer measures cadence`() {
        assertTrue(Ftms.features(bytes(Packets.FEATURE_ERG))!!.measuresCadence)
        assertFalse(Ftms.features(bytes(Packets.FEATURE_ERG_NO_CADENCE))!!.measuresCadence)
    }

    @Test
    fun `the power range, and a target fitted into it`() {
        val range = Ftms.powerRange(bytes(Packets.RANGE_50_1000_BY_5))!!
        assertEquals(Ftms.PowerRange(50, 1000, 5), range)
        assertEquals(50, range.fit(0))
        assertEquals(50, range.fit(52))
        assertEquals(55, range.fit(53))
        assertEquals(200, range.fit(200))
        assertEquals(1000, range.fit(1500))
        // A maximum that is not on a step: the step below it.
        assertEquals(995, Ftms.PowerRange(50, 998, 5).fit(998))
    }

    @Test
    fun `a power range that makes no sense is not used`() {
        assertNull(Ftms.powerRange(bytes("e803 3200 0500")), "minimum above maximum")
        assertNull(Ftms.powerRange(bytes("0000 d007")))
        assertEquals(1, Ftms.powerRange(bytes("0000 d007 0000"))!!.stepW, "a step of 0 is any whole watt")
    }

    @Test
    fun `answers on the control point`() {
        assertEquals(Ftms.ControlResponse(0x05, 0x01), Ftms.controlResponse(bytes(Packets.TARGET_OK)))
        assertEquals(Ftms.ControlResponse(0x00, 0x05), Ftms.controlResponse(bytes(Packets.CONTROL_REFUSED)))
        assertNull(Ftms.controlResponse(bytes("0005")), "too short")
        assertNull(Ftms.controlResponse(bytes("050100")), "not an answer")
    }

    @Test
    fun `requests as written`() {
        assertEquals("00", Ftms.requestControl().toHex())
        assertEquals("01", Ftms.reset().toHex())
        assertEquals("11000000002833", Ftms.flatRoad().toHex())
        assertEquals("05c800", Ftms.setTargetPower(200).toHex())
        assertEquals("05d007", Ftms.setTargetPower(2000).toHex())
        assertEquals("050000", Ftms.setTargetPower(0).toHex())
    }

    @Test
    fun `machine status`() {
        assertEquals(Ftms.STATUS_CONTROL_LOST, Ftms.machineStatus(bytes(Packets.STATUS_CONTROL_LOST)))
        assertEquals(Ftms.STATUS_RESET, Ftms.machineStatus(bytes(Packets.STATUS_RESET)))
        assertNull(Ftms.machineStatus(ByteArray(0)))
    }
}
