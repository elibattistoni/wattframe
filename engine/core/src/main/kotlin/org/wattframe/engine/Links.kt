package org.wattframe.engine

enum class LinkState {
    /** Not connected, and not trying to. */
    IDLE,

    /** Connected and usable. */
    READY,

    /** The connection was lost and the link is trying to get it back. */
    RECONNECTING,
}

/** One packet from the trainer. A value the trainer did not send is null, never 0. */
data class TrainerData(val powerW: Int?, val cadenceRpm: Double?)

/** The trainer's answer to a target. */
enum class ControlResult {
    SUCCESS,

    /** The trainer wants to be asked for control first. */
    NOT_PERMITTED,

    /** Any other refusal. */
    REJECTED,
}

/**
 * The connection to a trainer, real or simulated. The engine knows nothing else about it.
 * Every call and every callback happens on the engine's thread. A link may call its
 * listener from inside a call to it; the engine handles that callback once it is done.
 *
 * A link reports what goes wrong through its state and its answers; it should not throw.
 * If a call to it throws all the same, the engine writes that to the recording and goes on:
 * a target counts as not sent, and a ride that is ending still ends.
 */
interface TrainerLink {
    val state: LinkState
    var listener: TrainerListener?

    fun requestControl()

    /**
     * Asks the trainer to hold [watts]. Returns false if the request could not be sent.
     * The answer arrives later through [TrainerListener.onTargetResponse], once or never.
     *
     * An answer does not say which request it answers. So the engine sends one request at
     * a time: the next one only after the answer to the last one, or after 3 seconds
     * without one. A link must not answer a request that was sent on an earlier connection.
     *
     * Known limit: an answer that arrives more than 3 seconds after its request, when the
     * next request is already out, is taken for the answer to that next request. If the two
     * answers differ, the engine then reports a target as confirmed that the trainer
     * refused, or the other way round, until the next target is sent. A link that can tell
     * such an answer apart must drop it.
     */
    fun setTargetPower(watts: Int): Boolean

    /**
     * Gives the resistance back to the trainer: the app's target no longer applies. It may
     * be called while a target is not answered yet; the trainer then gets the two in that
     * order. A release has no answer of its own.
     */
    fun release()
}

interface TrainerListener {
    fun onLinkState(state: LinkState)

    fun onData(data: TrainerData)

    /** The answer to the last [TrainerLink.setTargetPower], and to nothing else. */
    fun onTargetResponse(result: ControlResult)
}

/** The connection to a heart rate monitor. It is read-only: nothing is ever sent to it. */
interface HeartRateLink {
    val state: LinkState
    var listener: HeartRateListener?
}

interface HeartRateListener {
    fun onLinkState(state: LinkState)

    fun onHeartRate(bpm: Int)
}
