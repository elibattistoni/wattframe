package org.wattframe.engine.android

import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The block change chime, made in code (no audio file): two short notes, the second higher.
 * The browser stand-in plays the same notes (`src/platform/alertSoundStandIn.ts`): change
 * both together.
 *
 * Each note rises to [PEAK] over [ATTACK_MS], then fades away exponentially to its end, so
 * it starts and stops without a click.
 */
internal object BlockChangeChime {
    const val SAMPLE_RATE = 48_000

    private class Note(val hz: Double, val startMs: Int, val lengthMs: Int)

    private val NOTES = listOf(Note(523.25, 0, 115), Note(659.25, 135, 210))
    private const val ATTACK_MS = 4
    private const val PEAK = 0.59
    private const val FLOOR = 0.001

    /** How long the chime lasts. */
    val lengthMs: Int = NOTES.maxOf { it.startMs + it.lengthMs }

    /** The chime as 16-bit mono samples at [SAMPLE_RATE]. */
    fun samples(): ShortArray {
        val out = DoubleArray(SAMPLE_RATE * lengthMs / 1000)
        for (note in NOTES) {
            val first = SAMPLE_RATE * note.startMs / 1000
            val count = SAMPLE_RATE * note.lengthMs / 1000
            val attack = SAMPLE_RATE * ATTACK_MS / 1000
            for (i in 0 until count) {
                val level = if (i < attack) {
                    PEAK * i / attack
                } else {
                    PEAK * (FLOOR / PEAK).pow((i - attack).toDouble() / (count - attack))
                }
                out[first + i] += level * sin(2 * PI * note.hz * i / SAMPLE_RATE)
            }
        }
        return ShortArray(out.size) { i ->
            (out[i].coerceIn(-1.0, 1.0) * Short.MAX_VALUE).roundToInt().toShort()
        }
    }
}
