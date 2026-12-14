package org.wattframe.engine.heartrate

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Packet fixtures: Heart Rate Measurement packets as straps send them. */
class HeartRateMeasurementTest {

    private fun packet(vararg bytes: Int) = ByteArray(bytes.size) { bytes[it].toByte() }

    @Test
    fun `an 8-bit heart rate is read`() {
        assertEquals(72, HeartRateMeasurement.bpm(packet(0x00, 72)))
        // Above 127: the byte is unsigned.
        assertEquals(185, HeartRateMeasurement.bpm(packet(0x00, 185)))
    }

    @Test
    fun `a 16-bit heart rate is read little-endian`() {
        assertEquals(150, HeartRateMeasurement.bpm(packet(0x01, 150, 0x00)))
        assertEquals(0x00FA, HeartRateMeasurement.bpm(packet(0x01, 0xFA, 0x00)))
    }

    @Test
    fun `energy expended and RR intervals after the heart rate change nothing`() {
        // Energy (flag 3) and two RR intervals (flag 4), as a chest strap sends them.
        assertEquals(98, HeartRateMeasurement.bpm(packet(0x18, 98, 0x10, 0x00, 0x70, 0x02, 0x68, 0x02)))
        // The same with a 16-bit value.
        assertEquals(98, HeartRateMeasurement.bpm(packet(0x19, 98, 0x00, 0x10, 0x00, 0x70, 0x02)))
    }

    @Test
    fun `a field announced and left out, or a cut RR interval, still gives the heart rate`() {
        assertEquals(120, HeartRateMeasurement.bpm(packet(0x18, 120)))
        assertEquals(120, HeartRateMeasurement.bpm(packet(0x10, 120, 0x70)))
    }

    @Test
    fun `the contact flag is not used`() {
        // Contact supported and not detected (bits 1-2 = 0b10), with a value: taken.
        assertEquals(64, HeartRateMeasurement.bpm(packet(0x04, 64)))
        // Contact supported and detected.
        assertEquals(64, HeartRateMeasurement.bpm(packet(0x06, 64)))
        // Not supported.
        assertEquals(64, HeartRateMeasurement.bpm(packet(0x00, 64)))
    }

    @Test
    fun `0 bpm is missing, with or without contact`() {
        assertNull(HeartRateMeasurement.bpm(packet(0x00, 0)))
        assertNull(HeartRateMeasurement.bpm(packet(0x04, 0)))
        assertNull(HeartRateMeasurement.bpm(packet(0x01, 0, 0)))
    }

    @Test
    fun `a heart rate above the plausible is missing`() {
        assertEquals(HeartRateMeasurement.MAX_BPM, HeartRateMeasurement.bpm(packet(0x00, HeartRateMeasurement.MAX_BPM)))
        assertNull(HeartRateMeasurement.bpm(packet(0x00, 251)))
        assertNull(HeartRateMeasurement.bpm(packet(0x01, 0x00, 0x01)))
        assertNull(HeartRateMeasurement.bpm(packet(0x01, 0xFF, 0xFF)))
    }

    @Test
    fun `a packet too short for its heart rate is not read`() {
        assertNull(HeartRateMeasurement.bpm(ByteArray(0)))
        assertNull(HeartRateMeasurement.bpm(packet(0x00)))
        assertNull(HeartRateMeasurement.bpm(packet(0x01, 150)))
    }
}
