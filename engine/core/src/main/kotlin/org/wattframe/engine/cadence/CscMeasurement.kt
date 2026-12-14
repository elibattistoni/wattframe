package org.wattframe.engine.cadence

/**
 * Reads the Cycling Speed and Cadence service (CSC, 0x1816): what a cadence sensor sends.
 *
 * A sensor does not send a cadence. It sends two counters about once a second (CSC Measurement,
 * 0x2A5B): how many times the crank has turned since it was switched on, and when the last turn
 * happened. The cadence is worked out from two of them ([CrankCadence]). All values are
 * little-endian.
 *
 * - CSC Measurement: a flags byte. Bit 0: wheel data follows (a 32-bit count of wheel turns and
 *   a 16-bit time), bit 1: crank data follows (a 16-bit count of crank turns and a 16-bit time).
 *   Times are in 1/1024 s and both counters and times wrap around.
 * - CSC Feature (0x2A5C): 16 bits; bit 1 says the sensor measures the crank. A sensor without it
 *   is a speed sensor only.
 */
object CscMeasurement {
    /** One crank reading: the turns so far and the time of the last one, both as the sensor counts them. */
    data class Crank(val revolutions: Int, val eventTime: Int)

    /**
     * The crank data in [packet], or null if it has none: a speed-only packet, or one too short
     * to hold what its flags announce.
     */
    fun crank(packet: ByteArray): Crank? {
        if (packet.isEmpty()) return null
        val flags = packet[0].toInt() and 0xFF
        if (flags and FLAG_CRANK == 0) return null
        val at = 1 + if (flags and FLAG_WHEEL != 0) WHEEL_BYTES else 0
        if (packet.size < at + 4) return null
        return Crank(u16(packet, at), u16(packet, at + 2))
    }

    /** Whether CSC Feature [value] says the sensor measures the crank; null if it is too short to say. */
    fun measuresCrank(value: ByteArray): Boolean? {
        if (value.size < 2) return null
        return u16(value, 0) and FEATURE_CRANK != 0
    }

    private const val FLAG_WHEEL = 0x01
    private const val FLAG_CRANK = 0x02
    private const val FEATURE_CRANK = 0x02

    /** Cumulative wheel revolutions (4 bytes) and last wheel event time (2 bytes). */
    private const val WHEEL_BYTES = 6

    private fun u16(b: ByteArray, at: Int): Int = (b[at].toInt() and 0xFF) or ((b[at + 1].toInt() and 0xFF) shl 8)
}

/**
 * Works out the cadence from the crank readings of one connection, as they arrive. Its rules:
 *
 * - **A new turn gives the cadence**: the turns since the last reading over the time between
 *   them, both counted modulo 2^16 (the counters wrap around).
 * - **No new turn is not yet 0 rpm.** A sensor repeats its last reading between two turns; at
 *   30 rpm a turn comes every 2 s. Only after [STOP_MS] without a new turn, while the sensor
 *   keeps sending, is the cadence 0: the crank stands still. A sensor that sends nothing at all
 *   gives nothing here; the engine then counts the cadence as missing.
 * - **Counting needs a known start.** The first reading of a connection, and the first after
 *   more than [MAX_SILENCE_MS] without any, hold a turn of unknown age: the crank may have
 *   stood still for longer than the sensor's clock takes to wrap around (64 s). So the first
 *   new turn after it only sets the start, and the turn after that gives the cadence.
 * - **A reading that is not a cadence gives nothing**, and the cadence shown before is dropped,
 *   so the engine lets it age out instead of taking it as new: a turn without time, a time
 *   without a turn, more than [MAX_RPM], or the first turn more than [MAX_TURN_MS] after the
 *   last (pedalling again after a stop: one turn over a long time would show a cadence the
 *   rider never pedalled). Counting starts afresh from it; from an inconsistent reading, with a
 *   start of unknown age.
 *
 * [feed] returns the cadence to pass on after each reading, or null when there is none.
 */
class CrankCadence {
    private var last: CscMeasurement.Crank? = null

    /** Whether [last]'s turn is known to be recent: one seen happening, not one found on arrival. */
    private var lastKnown = false

    /** When the last new turn (or the reading counting started from) arrived, on the engine's clock. */
    private var lastTurnMono = 0L

    /** When the last reading of any kind arrived. */
    private var lastReadingMono = 0L
    private var rpm: Double? = null

    fun feed(crank: CscMeasurement.Crank, nowMono: Long): Double? {
        val before = last
        val silentMs = nowMono - lastReadingMono
        lastReadingMono = nowMono
        if (before == null || silentMs > MAX_SILENCE_MS) return restart(crank, nowMono, known = false)
        val turns = (crank.revolutions - before.revolutions) and 0xFFFF
        val ticks = (crank.eventTime - before.eventTime) and 0xFFFF
        if (turns == 0 && ticks == 0) {
            // The same reading again: the crank has not turned since.
            if (nowMono - lastTurnMono >= STOP_MS) rpm = 0.0
            return rpm
        }
        // A turn without a time, or a time without a turn: the sensor's counters disagree.
        if (turns == 0 || ticks == 0) return restart(crank, nowMono, known = false)
        // Checked first: a reading out of order or garbled is never a start to count from.
        val value = turns * 60.0 * TICKS_PER_S / ticks
        if (value > MAX_RPM) return restart(crank, nowMono, known = false)
        // The first turn seen happening: its time is recent, the one before it was not.
        if (!lastKnown) return restart(crank, nowMono, known = true)
        val gapMs = ticks * 1000L / TICKS_PER_S
        // The first turn after a stop.
        if (gapMs > MAX_TURN_MS || nowMono - lastTurnMono > MAX_TURN_MS + STOP_MS) {
            return restart(crank, nowMono, known = true)
        }
        last = crank
        lastTurnMono = nowMono
        rpm = value
        return value
    }

    /** Counting starts again from [crank]; nothing is passed on, and the cadence from before is dropped. */
    private fun restart(crank: CscMeasurement.Crank, nowMono: Long, known: Boolean): Double? {
        last = crank
        lastKnown = known
        lastTurnMono = nowMono
        rpm = null
        return null
    }

    companion object {
        /** The sensor's time unit. */
        const val TICKS_PER_S = 1024

        /** Sending, with no new turn for this long: the crank stands still (below 20 rpm). */
        const val STOP_MS = 3_000L

        /** Two turns further apart than this give no cadence: below 20 rpm a crank is not pedalled. */
        const val MAX_TURN_MS = 3_000L

        /** No reading for longer than this: what came before is too old to count from. */
        const val MAX_SILENCE_MS = 3_000L

        /** The highest cadence taken as real. */
        const val MAX_RPM = 250.0
    }
}
