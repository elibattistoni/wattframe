package org.wattframe.engine.heartrate

/**
 * Reads a Heart Rate Measurement packet (characteristic 0x2A37 of the Heart Rate service), as
 * a strap sends it about once a second.
 *
 * The packet is a flags byte, then the heart rate: one byte, or two (little-endian) when flag
 * bit 0 is set. Bits 1 and 2 say whether the strap reports skin contact and whether it has it;
 * bit 3 adds the energy expended (2 bytes) and bit 4 one or more RR intervals (2 bytes each),
 * both after the heart rate. WattFrame needs only the heart rate.
 *
 * - **Only the heart rate's own bytes are required.** A packet too short to hold them is not
 *   read. The optional fields after it are never read, so a strap that announces one and
 *   leaves it out, or cuts the last RR interval, still gives its heart rate.
 * - **The contact flag is not used.** Straps set it inconsistently: some report "no contact"
 *   with a good value, others never report it. A value is taken or left by itself.
 * - **0 bpm is missing, never a heart rate.** Some straps send 0 when they lose contact; a
 *   missing value is never 0 in a recording.
 * - **Above [MAX_BPM] is missing too**: no rider's heart beats that fast, so such a value can
 *   only be a garbled packet.
 */
object HeartRateMeasurement {
    /** The highest heart rate taken as real. */
    const val MAX_BPM = 250

    /** The heart rate in [packet], or null if it holds none (too short, 0 or not plausible). */
    fun bpm(packet: ByteArray): Int? {
        if (packet.isEmpty()) return null
        val flags = packet[0].toInt() and 0xFF
        val bpm = if (flags and FLAG_16_BIT != 0) {
            if (packet.size < 3) return null
            (packet[1].toInt() and 0xFF) or ((packet[2].toInt() and 0xFF) shl 8)
        } else {
            if (packet.size < 2) return null
            packet[1].toInt() and 0xFF
        }
        return if (bpm in 1..MAX_BPM) bpm else null
    }

    private const val FLAG_16_BIT = 0x01
}
