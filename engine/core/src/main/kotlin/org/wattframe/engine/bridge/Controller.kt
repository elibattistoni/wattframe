package org.wattframe.engine.bridge

import org.wattframe.engine.Clock
import org.wattframe.engine.RideResult
import org.wattframe.engine.RideState
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.StartResult
import org.wattframe.engine.recording.SessionStore

/** The ride could not be recorded, so it was not started. [cause] says why. */
class RecordingFailed(cause: Exception) : Exception("the ride cannot be recorded: ${cause.message}", cause)

/**
 * What the interface can ask of the engine, in the interface's terms. The plugin on Android
 * is a thin layer over this class: it moves each call to the engine's thread and turns the
 * maps into JSON. Everything that can be decided without Android is decided here, so it is
 * tested on the computer.
 *
 * Every command answers with `{ done, state }` (or `{ result, state }` for a start): whether
 * it changed anything, and the state right after it. The interface never has to wait for an
 * event to know where it stands.
 *
 * It is used on the engine's thread only, like the engine.
 */
class Controller(
    private val engine: SessionEngine,
    private val store: SessionStore,
    private val clock: Clock,
    /** What the header of each ride names as its source: `simulated` in R0.2. */
    private val source: String,
    /** Called before a ride starts, with its FTP: the simulated heart rate follows it. */
    private val beforeStart: (ftpW: Int?) -> Unit = {},
) {
    /** Where updates and the end of a ride go. The plugin, while there is one. */
    interface Output {
        /** Something in the state changed. Called often: at least once a second during a ride. */
        fun update(state: Map<String, Any?>)

        /** A ride ended, by itself, by End or by Discard. Called once per ride. */
        fun rideEnded(result: Map<String, Any?>)
    }

    var output: Output? = null

    /** The ride being recorded, or null. */
    private var rideId: String? = null

    init {
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                output?.update(state())
            }

            override fun onRideEnded(result: RideResult) {
                val id = rideId ?: return
                rideId = null
                output?.rideEnded(Results.rideEnded(result, id))
            }
        }
    }

    fun state(): Map<String, Any?> = Results.snapshot(engine.snapshot(), rideId)

    /**
     * Starts a ride: `{ result, state }`, where result is `started`, `already_riding`,
     * `invalid_setup` or `trainer_not_ready`. A ride that does not start leaves no folder.
     *
     * @throws BadRequest if the request cannot be used. Nothing was done.
     * @throws RecordingFailed if the ride's folder could not be written. Nothing was started.
     */
    fun start(request: Map<String, Any?>): Map<String, Any?> {
        val req = Requests.start(request)
        if (engine.snapshot().state != RideState.NONE) return started(StartResult.ALREADY_RIDING)
        val log = try {
            store.create(req.setup.mode, clock.wallMs(), source, req.ftpW, req.info)
        } catch (e: Exception) {
            throw RecordingFailed(e)
        }
        beforeStart(req.ftpW)
        // Known before the engine starts, so the first update already names the ride.
        rideId = log.id
        val result = try {
            engine.start(req.setup, log)
        } catch (e: Exception) {
            rideId = null
            log.discard()
            throw e
        }
        if (result != StartResult.STARTED) {
            rideId = null
            log.discard()
        }
        return started(result)
    }

    fun pause(): Map<String, Any?> = done(engine.pause())

    fun resume(): Map<String, Any?> = done(engine.resume())

    /** "End and save". */
    fun end(): Map<String, Any?> = done(engine.end())

    /** "Discard ride": the ride ends and its folder is removed. */
    fun discard(): Map<String, Any?> = done(engine.discard())

    /** Free mode: the rider chose a new target (see [Requests.freeTarget]). */
    fun changeTarget(target: Map<String, Any?>): Map<String, Any?> = done(engine.changeTarget(Requests.freeTarget(target)))

    /**
     * The app left the front (another app, the home screen, the screen turned off). Without
     * a foreground service nothing guarantees the engine keeps running, so a running ride
     * goes on hold, as for any gap: only the rider's Resume continues it.
     */
    fun appLeftFront(): Map<String, Any?> = done(engine.holdForInterruption())

    private fun done(changed: Boolean): Map<String, Any?> = mapOf("done" to changed, "state" to state())

    private fun started(result: StartResult): Map<String, Any?> =
        mapOf("result" to Results.name(result), "state" to state())
}
