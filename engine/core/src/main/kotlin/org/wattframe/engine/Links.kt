package org.wattframe.engine

enum class LinkState {
    /** Not connected, and not trying to. */
    IDLE,

    /** Connected and usable. */
    READY,

    /**
     * Not connected, and trying to: the connection was lost and the link is getting it back,
     * or the rider asked for a connection that is not ready yet.
     */
    RECONNECTING,
}

/** One packet from the trainer. A value the trainer did not send is null, never 0. */
data class TrainerData(val powerW: Int?, val cadenceRpm: Double?)

/** The trainer's answer to a target or to a request for control. */
enum class ControlResult {
    SUCCESS,

    /** The app does not have control: it must ask for it first. */
    NOT_PERMITTED,

    /** Any other refusal. */
    REJECTED,

    /**
     * A target refused as asked: the trainer took the nearest power it can hold instead (it was
     * outside its range). For the rider a refusal like [REJECTED], but the trainer no longer
     * holds the power it held before. Only ever an answer to a target.
     */
    FITTED,
}

/**
 * The connection to a trainer, real or simulated. The engine knows nothing else about it.
 * Every call and every callback happens on the engine's thread. A link may call its
 * listener from inside a call to it; the engine handles that callback once it is done.
 *
 * A link reports what goes wrong through its state and its answers; it should not throw.
 * If a call to it throws all the same, the engine writes that to the recording and goes on:
 * a request counts as not sent, and a ride that is ending still ends.
 *
 * **One request at a time.** An answer does not say which target it answers. So the engine
 * never has more than one request without an answer: a target or a request for control.
 * The next one goes out only after the answer to the last one. A request without an answer
 * after 3 seconds is not sent again: the engine calls [invalidate], and the connection it
 * was sent on is gone, so its answer can never arrive and be taken for a later one's.
 *
 * **Control.** The trainer obeys only the app that has control. Before the first target of a
 * ride, and again on the rider's Resume, the engine checks [supportsTargetPower] and
 * [hasControl], and asks for control with [requestControl] if the connection does not hold
 * it. A link never asks for control by itself.
 */
interface TrainerLink {
    val state: LinkState
    var listener: TrainerListener?

    /** Whether the trainer on this connection can be given a target power. Read while READY. */
    val supportsTargetPower: Boolean

    /**
     * Whether this trainer sends cadence: it says so, or it has sent one. Read while READY, and
     * after a packet with a cadence. The engine takes a cadence sensor's only if it is false.
     */
    val sendsCadence: Boolean

    /**
     * Whether the app holds control on this connection: granted, and not lost since. A new
     * connection starts without it, unless the trainer needs no request for control.
     */
    val hasControl: Boolean

    /**
     * Asks the trainer for control. Returns false if the request could not be sent. The
     * answer arrives later through [TrainerListener.onControlResponse], once or never.
     */
    fun requestControl(): Boolean

    /**
     * Asks the trainer to hold [watts]. Returns false if the request could not be sent.
     * The answer arrives later through [TrainerListener.onTargetResponse], once or never.
     * A link must not answer a request that was sent on an earlier connection.
     */
    fun setTargetPower(watts: Int): Boolean

    /**
     * Gives the resistance back to the trainer: the app's target no longer applies. It may
     * be called while a request is not answered yet; the trainer then gets the two in that
     * order. A release has no answer of its own. If it costs the app its control, [hasControl]
     * says so afterwards.
     */
    fun release()

    /**
     * Drops the current connection at once, because a request on it got no answer in time.
     * Nothing sent on it is answered afterwards, and the link reports a state that is not
     * READY. With [reconnect] (a ride exists) the link connects again, and the fresh
     * connection reports READY; without, it stays IDLE until the rider connects it again.
     */
    fun invalidate(reconnect: Boolean)

    /**
     * Whether a ride exists: the engine says so when a ride begins (true) and when it ends
     * (false), as for [HeartRateLink.setRideActive]. A real trainer connects again by itself
     * after a loss only while a ride exists; at the end of a ride it stops retrying (the
     * rider's own Connect goes on), and a connection that is READY stays. The simulated
     * trainer has nothing to do. The engine calls it from inside the trainer's own callbacks
     * too (a granted start begins the ride there): it must only note the signal, never call
     * back into the engine or start a connection on the same stack.
     */
    fun setRideActive(active: Boolean) {}
}

interface TrainerListener {
    fun onLinkState(state: LinkState)

    fun onData(data: TrainerData)

    /** The answer to the last [TrainerLink.setTargetPower], and to nothing else. */
    fun onTargetResponse(result: ControlResult)

    /** The answer to the last [TrainerLink.requestControl], and to nothing else. */
    fun onControlResponse(result: ControlResult)

    /**
     * The trainer says the app no longer holds control on this connection, without being
     * asked: another app took it, or the trainer was reset. [TrainerLink.hasControl] is false
     * from now on. Not called for a release, which says so through [TrainerLink.hasControl].
     */
    fun onControlLost() {}
}

/**
 * The connection to a heart rate monitor. It is read-only: nothing is ever sent to it, and
 * nothing in a ride depends on it. Every call and every callback happens on the engine's
 * thread, as for [TrainerLink].
 */
interface HeartRateLink {
    val state: LinkState
    var listener: HeartRateListener?

    /**
     * Whether a ride exists: the engine says so when a ride begins (true) and when it ends
     * (false). Only with a ride does a lost connection connect again by itself, also while
     * the ride is paused or on hold. When the ride ends, an attempt under way stops and the
     * link reports IDLE; a connection that is READY stays, but is not tried again once lost.
     * A ride never connects a monitor that is not connected: the rider does.
     */
    fun setRideActive(active: Boolean)
}

interface HeartRateListener {
    fun onLinkState(state: LinkState)

    fun onHeartRate(bpm: Int)
}

/**
 * The connection to a cadence sensor. Read-only, like [HeartRateLink], with the same rules: the
 * rider connects it, and only during a ride ([setRideActive]) does it connect again by itself.
 * The engine uses its cadence only for a trainer that sends none ([TrainerLink.sendsCadence]).
 */
interface CadenceLink {
    val state: LinkState
    var listener: CadenceListener?

    /** As [HeartRateLink.setRideActive]. */
    fun setRideActive(active: Boolean)
}

/** Where the cadence comes from: the trainer's own, or a sensor's for a trainer that sends none. */
enum class CadenceSource(val wire: String) {
    TRAINER("trainer"),
    SENSOR("sensor"),
}

interface CadenceListener {
    fun onLinkState(state: LinkState)

    /** The crank's cadence, 0 when it stands still. Called for every reading the sensor sends that gives one. */
    fun onCadence(rpm: Double)
}
