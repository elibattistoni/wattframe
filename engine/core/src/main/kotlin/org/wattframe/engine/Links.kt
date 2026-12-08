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
 * Every call and every callback happens on the engine's thread.
 */
interface TrainerLink {
    val state: LinkState
    var listener: TrainerListener?

    fun requestControl()

    /**
     * Asks the trainer to hold [watts]. Returns false if the request could not be sent.
     * The answer arrives later through [TrainerListener.onTargetResponse].
     */
    fun setTargetPower(watts: Int): Boolean

    /** Gives the resistance back to the trainer: the app's target no longer applies. */
    fun release()
}

interface TrainerListener {
    fun onLinkState(state: LinkState)

    fun onData(data: TrainerData)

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
