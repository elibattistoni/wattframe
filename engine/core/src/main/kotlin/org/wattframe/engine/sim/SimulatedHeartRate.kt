package org.wattframe.engine.sim

import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.random.Random
import org.wattframe.engine.Cancellable
import org.wattframe.engine.Clock
import org.wattframe.engine.HeartRateLink
import org.wattframe.engine.HeartRateListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.Scheduler

/**
 * A heart rate monitor that exists only in memory. The heart rate follows the power of a
 * [SimulatedTrainer] slowly, as a heart does: about 115 bpm at half the FTP, 170 at the FTP.
 */
class SimulatedHeartRate(
    private val clock: Clock,
    private val scheduler: Scheduler,
    private val trainer: SimulatedTrainer,
    ftpW: Int,
    seed: Long = 2L,
) : HeartRateLink {

    /** The FTP the heart rate is shaped on. The app sets it to the rider's at each ride. */
    var ftpW: Int = ftpW

    override var state: LinkState = LinkState.IDLE
        private set
    override var listener: HeartRateListener? = null

    private val random = Random(seed)
    private var bpm = REST_BPM
    private var lastTickMono = 0L
    private var ticker: Cancellable? = null
    private var connection = 0

    /**
     * Whether the engine said a ride exists. The simulated monitor never connects again by
     * itself, so this only shows what the engine said.
     */
    var rideActive = false
        private set

    override fun setRideActive(active: Boolean) {
        rideActive = active
    }

    fun connect() {
        if (state == LinkState.READY) return
        val mine = ++connection
        state = LinkState.READY
        lastTickMono = clock.monoMs()
        // Before the listener hears of it: the listener may disconnect again at once.
        scheduleTick(mine)
        listener?.onLinkState(LinkState.READY)
    }

    fun disconnect() {
        if (state != LinkState.READY) return
        connection++
        ticker?.cancel()
        ticker = null
        state = LinkState.RECONNECTING
        listener?.onLinkState(LinkState.RECONNECTING)
    }

    /** One packet timer per connection: it stops by itself once [owner] is not the connection. */
    private fun scheduleTick(owner: Int) {
        ticker = scheduler.schedule(PACKET_MS) {
            if (owner == connection) {
                ticker = null
                try {
                    tick()
                } finally {
                    // Also if the listener threw. It may have dropped the connection, or
                    // made a new one, meanwhile.
                    if (owner == connection) scheduleTick(owner)
                }
            }
        }
    }

    private fun tick() {
        val now = clock.monoMs()
        val dt = (now - lastTickMono).coerceAtLeast(0L)
        lastTickMono = now
        val effort = (trainer.powerW / ftpW.coerceAtLeast(1)).coerceIn(0.0, 1.2)
        val goal = REST_BPM + BPM_AT_FTP * effort
        bpm += (goal - bpm) * (1 - exp(-dt / TAU_MS))
        listener?.onHeartRate((bpm + random.nextDouble() - 0.5).roundToInt())
    }

    companion object {
        const val PACKET_MS = 1_000L
        private const val REST_BPM = 60.0
        private const val BPM_AT_FTP = 110.0
        private const val TAU_MS = 25_000.0
    }
}
