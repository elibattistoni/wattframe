package org.wattframe.engine.connections

import org.wattframe.engine.CadenceLink
import org.wattframe.engine.CadenceListener
import org.wattframe.engine.ControlResult
import org.wattframe.engine.HeartRateLink
import org.wattframe.engine.HeartRateListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.TrainerData
import org.wattframe.engine.TrainerLink
import org.wattframe.engine.TrainerListener

/**
 * The trainer the engine rides with: the simulated one or the rider's real one, whichever is
 * in use ([use]). The engine gets its trainer once, when it is made; the slot lets the
 * trainer behind it change between rides, never during one ([Connections] sees to that).
 *
 * Every call goes to the trainer in use. Only that trainer's callbacks reach the engine: one
 * that is no longer in use is not heard, even if it still calls back.
 */
class TrainerSlot(initial: TrainerLink) : TrainerLink {
    var current: TrainerLink = initial
        private set

    override var listener: TrainerListener? = null

    /** Which trainer callbacks belong to. Every change of trainer moves it on. */
    private var generation = 0

    init {
        attach()
    }

    /**
     * Rides from now on with [link]. The engine hears that the trainer it had is gone (IDLE),
     * then the state of the new one, if it is not IDLE: nothing it knew of the old one (its
     * data, a request on its way) counts for the new one.
     */
    fun use(link: TrainerLink) {
        if (link === current) return
        current.listener = null
        current = link
        val mine = attach()
        val l = listener ?: return
        l.onLinkState(LinkState.IDLE)
        if (mine == generation && link.state != LinkState.IDLE) l.onLinkState(link.state)
    }

    private fun attach(): Int {
        val mine = ++generation
        current.listener = object : TrainerListener {
            private fun heard() = if (mine == generation) listener else null

            override fun onLinkState(state: LinkState) {
                heard()?.onLinkState(state)
            }

            override fun onData(data: TrainerData) {
                heard()?.onData(data)
            }

            override fun onTargetResponse(result: ControlResult) {
                heard()?.onTargetResponse(result)
            }

            override fun onControlResponse(result: ControlResult) {
                heard()?.onControlResponse(result)
            }

            override fun onControlLost() {
                heard()?.onControlLost()
            }
        }
        return mine
    }

    override val state: LinkState get() = current.state
    override val supportsTargetPower: Boolean get() = current.supportsTargetPower
    override val sendsCadence: Boolean get() = current.sendsCadence
    override val hasControl: Boolean get() = current.hasControl

    override fun requestControl(): Boolean = current.requestControl()

    override fun setTargetPower(watts: Int): Boolean = current.setTargetPower(watts)

    override fun release() = current.release()

    override fun invalidate(reconnect: Boolean) = current.invalidate(reconnect)

    override fun setRideActive(active: Boolean) = current.setRideActive(active)
}

/** The heart rate monitor the engine rides with, as [TrainerSlot] is the trainer. */
class HeartRateSlot(initial: HeartRateLink) : HeartRateLink {
    var current: HeartRateLink = initial
        private set

    override var listener: HeartRateListener? = null

    private var generation = 0

    init {
        attach()
    }

    /** Rides from now on with [link]; the engine hears IDLE, then the new one's state. */
    fun use(link: HeartRateLink) {
        if (link === current) return
        current.listener = null
        current = link
        val mine = attach()
        val l = listener ?: return
        l.onLinkState(LinkState.IDLE)
        if (mine == generation && link.state != LinkState.IDLE) l.onLinkState(link.state)
    }

    private fun attach(): Int {
        val mine = ++generation
        current.listener = object : HeartRateListener {
            private fun heard() = if (mine == generation) listener else null

            override fun onLinkState(state: LinkState) {
                heard()?.onLinkState(state)
            }

            override fun onHeartRate(bpm: Int) {
                heard()?.onHeartRate(bpm)
            }
        }
        return mine
    }

    override val state: LinkState get() = current.state

    override fun setRideActive(active: Boolean) = current.setRideActive(active)
}

/**
 * The cadence sensor the engine rides with, as [HeartRateSlot] is the heart rate monitor, but
 * it may hold none ([current] null): while the simulated trainer rides, the real sensor is not
 * in use, even when connected (the simulated trainer sends its own cadence). With none it is
 * IDLE and ride signals go nowhere, so the sensor is neither tried again during a simulated
 * ride nor heard in it.
 */
class CadenceSlot(initial: CadenceLink?) : CadenceLink {
    var current: CadenceLink? = initial
        private set

    override var listener: CadenceListener? = null

    private var generation = 0

    init {
        attach()
    }

    /** Rides from now on with [link], or with none; the engine hears IDLE, then the new one's state. */
    fun use(link: CadenceLink?) {
        if (link === current) return
        current?.listener = null
        current = link
        val mine = attach()
        val l = listener ?: return
        l.onLinkState(LinkState.IDLE)
        if (mine == generation && link != null && link.state != LinkState.IDLE) l.onLinkState(link.state)
    }

    private fun attach(): Int {
        val mine = ++generation
        current?.listener = object : CadenceListener {
            private fun heard() = if (mine == generation) listener else null

            override fun onLinkState(state: LinkState) {
                heard()?.onLinkState(state)
            }

            override fun onCadence(rpm: Double) {
                heard()?.onCadence(rpm)
            }
        }
        return mine
    }

    override val state: LinkState get() = current?.state ?: LinkState.IDLE

    override fun setRideActive(active: Boolean) {
        current?.setRideActive(active)
    }
}
