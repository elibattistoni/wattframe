package org.wattframe.engine.sim

import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random
import org.wattframe.engine.Cancellable
import org.wattframe.engine.Clock
import org.wattframe.engine.ControlResult
import org.wattframe.engine.LinkState
import org.wattframe.engine.Scheduler
import org.wattframe.engine.TrainerData
import org.wattframe.engine.TrainerLink
import org.wattframe.engine.TrainerListener

/**
 * A trainer that exists only in memory. It is the demo device in the app and the test
 * harness of the engine: it implements the same [TrainerLink] a real trainer will.
 *
 * It behaves like a trainer in ERG mode with a rider who follows it: the power moves
 * towards the target and is nearly there after 3 seconds; without a target the rider stops
 * pedalling. The same [seed] always gives the same ride.
 *
 * The faults a test needs are methods here: [disconnect], [reconnect], [silent],
 * [ackDelayMs], [answerNextWith], [dropNextAnswer], and for control [controlOnConnect], [loseControl],
 * [answerNextControlWith], [dropNextControlAnswer], [releaseDropsControl] and
 * [supportsTargetPower].
 *
 * Control: by default a connection starts with it, as a trainer that needs no request for
 * control. A target the trainer gets without control is answered NOT_PERMITTED, and that
 * answer costs the app its control.
 *
 * [invalidate] drops the connection like [disconnect] (or to IDLE without reconnect), and
 * a test decides when the fresh connection comes, with [reconnect].
 */
class SimulatedTrainer(
    private val clock: Clock,
    private val scheduler: Scheduler,
    seed: Long = 1L,
) : TrainerLink {

    override var state: LinkState = LinkState.IDLE
        private set
    override var listener: TrainerListener? = null

    /** How long the trainer takes to answer a target. */
    var ackDelayMs = 100L

    /** While true the trainer stays connected but sends no data. */
    var silent = false

    /** Whether a new connection starts with control. False: the app has to ask for it. */
    var controlOnConnect = true

    /** Whether a release costs the app its control, as a trainer reset does. */
    var releaseDropsControl = false

    override var supportsTargetPower = true

    /** The simulated trainer always sends a cadence. */
    override val sendsCadence = true

    override var hasControl = false
        private set

    /** Every [invalidate], with its reconnect, in order. */
    val invalidations = ArrayList<Boolean>()

    /** Every target the trainer was asked for, in order. */
    val targetsReceived = ArrayList<Int>()
    var releases = 0
        private set
    var controlRequests = 0
        private set

    /** The target the trainer holds; null when it has none. */
    var targetW: Int? = null
        private set

    /** The power the rider is producing right now, before it is rounded for a packet. */
    var powerW = 0.0
        private set

    private val random = Random(seed)
    private var cadenceRpm = 0.0
    private var lastTickMono = 0L
    private var ticker: Cancellable? = null
    private var nextAnswer: ControlResult? = null
    private var dropAnswer = false
    private var nextControlAnswer: ControlResult? = null
    private var dropControlAnswer = false

    /** Each answer on its way carries the connection it belongs to; a lost one is dropped. */
    private var connection = 0

    fun connect() {
        if (state == LinkState.READY) return
        val mine = ++connection
        state = LinkState.READY
        hasControl = controlOnConnect
        lastTickMono = clock.monoMs()
        // Before the listener hears of it: the listener may disconnect again at once.
        scheduleTick(mine)
        listener?.onLinkState(LinkState.READY)
    }

    /** The connection drops, as when the trainer is unplugged. */
    fun disconnect() {
        if (state != LinkState.READY) return
        drop(LinkState.RECONNECTING)
    }

    override fun invalidate(reconnect: Boolean) {
        invalidations.add(reconnect)
        if (state == LinkState.IDLE) return
        val to = if (reconnect) LinkState.RECONNECTING else LinkState.IDLE
        if (state == to) return
        drop(to)
    }

    private fun drop(to: LinkState) {
        connection++
        ticker?.cancel()
        ticker = null
        // A trainer that lost its controller is back at its own resistance.
        targetW = null
        hasControl = false
        state = to
        listener?.onLinkState(state)
    }

    fun reconnect() = connect()

    /**
     * Another app takes control, or the trainer is reset: the app's target no longer applies,
     * and the trainer says so ([TrainerListener.onControlLost]). Nothing happens without
     * control or a connection.
     */
    fun loseControl() {
        if (state != LinkState.READY || !hasControl) return
        hasControl = false
        targetW = null
        listener?.onControlLost()
    }

    /** The next target gets this answer instead of SUCCESS. */
    fun answerNextWith(result: ControlResult) {
        nextAnswer = result
    }

    /** The next target gets no answer at all. */
    fun dropNextAnswer() {
        dropAnswer = true
    }

    /** The next request for control gets this answer instead of SUCCESS. */
    fun answerNextControlWith(result: ControlResult) {
        nextControlAnswer = result
    }

    /** The next request for control gets no answer at all. */
    fun dropNextControlAnswer() {
        dropControlAnswer = true
    }

    override fun requestControl(): Boolean {
        if (state != LinkState.READY) return false
        controlRequests++
        val result = nextControlAnswer ?: ControlResult.SUCCESS
        nextControlAnswer = null
        if (dropControlAnswer) {
            dropControlAnswer = false
            return true
        }
        val sentOn = connection
        scheduler.schedule(ackDelayMs) {
            if (sentOn == connection) {
                hasControl = result == ControlResult.SUCCESS
                listener?.onControlResponse(result)
            }
        }
        return true
    }

    override fun setTargetPower(watts: Int): Boolean {
        if (state != LinkState.READY) return false
        targetsReceived.add(watts)
        val result = nextAnswer ?: if (hasControl) ControlResult.SUCCESS else ControlResult.NOT_PERMITTED
        nextAnswer = null
        if (result == ControlResult.NOT_PERMITTED) hasControl = false
        // The trainer acts on a command when it gets it, and answers a moment later. So a
        // release that follows a target wins, whenever the answer to the target arrives.
        if (result == ControlResult.SUCCESS) targetW = watts
        if (dropAnswer) {
            dropAnswer = false
            return true
        }
        val sentOn = connection
        scheduler.schedule(ackDelayMs) {
            if (sentOn == connection) listener?.onTargetResponse(result)
        }
        return true
    }

    override fun release() {
        if (state != LinkState.READY) return
        releases++
        targetW = null
        if (releaseDropsControl) hasControl = false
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

        val goal = targetW?.toDouble() ?: 0.0
        powerW += (goal - powerW) * (1 - exp(-dt / POWER_TAU_MS))
        val pedalling = targetW != null
        val cadenceGoal = if (pedalling) CADENCE_RPM + 3 * sin(now / 47_000.0) else 0.0
        cadenceRpm += (cadenceGoal - cadenceRpm) * (1 - exp(-dt / CADENCE_TAU_MS))

        if (silent) return
        val power = (powerW * (1 + NOISE * (random.nextDouble() * 2 - 1))).roundToInt().coerceAtLeast(0)
        val cadence = if (cadenceRpm < 1) 0.0 else ((cadenceRpm + random.nextDouble() - 0.5) * 2).roundToInt() / 2.0
        listener?.onData(TrainerData(power, cadence))
    }

    companion object {
        const val PACKET_MS = 1_000L

        /** After three of these the power is within 5 % of a new target. */
        private const val POWER_TAU_MS = 1_000.0
        private const val CADENCE_TAU_MS = 1_500.0
        private const val CADENCE_RPM = 88.0
        private const val NOISE = 0.015
    }
}
