package org.wattframe.engine.bridge

import kotlin.math.roundToInt
import org.wattframe.engine.BlockAlert
import org.wattframe.engine.Clock
import org.wattframe.engine.EndReason
import org.wattframe.engine.Events
import org.wattframe.engine.RideLog
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideResult
import org.wattframe.engine.RideState
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.StartResult
import org.wattframe.engine.connections.Connections
import org.wattframe.engine.recording.FileRideLog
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
 * event to know where it stands. The state also carries `lastEnded`, how the last ride ended,
 * so an interface that missed the `rideEnded` event still finds it.
 *
 * Events go out in the order they happen: for an end, `rideEnded` first, then the update that
 * says there is no ride.
 *
 * It is used on the engine's thread only, like the engine.
 */
class Controller(
    private val engine: SessionEngine,
    private val store: SessionStore,
    private val clock: Clock,
    /** What the header of each ride names as its source, without [connections]. */
    private val source: String,
    /**
     * The device connections (R0.3 slice 7): the rider's Connect, Disconnect and Forget, and
     * the source of each ride. Null where the engine rides only a trainer it was given.
     */
    private val connections: Connections? = null,
    /** Called before a ride starts, with its FTP: the simulated heart rate follows it. */
    private val beforeStart: (ftpW: Int?) -> Unit = {},
) {
    /** Where updates and the end of a ride go. The plugin, while there is one. */
    interface Output {
        /** Something in the state changed. Called often: at least once a second during a ride. */
        fun update(state: Map<String, Any?>)

        /** A ride ended, by itself, by End or by Discard. Called once per ride. */
        fun rideEnded(result: Map<String, Any?>)

        /**
         * A start that answered `starting` is settled: `{ result, state }`, where result is
         * `started`, `trainer_not_ready` or `control_unavailable`. Only a real trainer makes a
         * start wait (the simulated one grants control when it connects); the plugin hands it
         * on from R0.3 slice 7.
         */
        fun startSettled(result: Map<String, Any?>) {}

        /**
         * A block change is coming ([Results.blockAlert]): once per change, on time only. Not
         * kept for a later output: an alert that comes late is no alert.
         */
        fun blockAlert(alert: Map<String, Any?>) {}
    }

    /**
     * What keeps a ride running while the app is out of the front (R0.3 slice 11): on Android,
     * a foreground service. Only a ride on a real trainer may run there; a simulated ride goes
     * on hold when the app leaves the front, as in R0.2.
     */
    interface Background {
        /**
         * The ride that may run in the background now, or null when none may: the host starts
         * or stops what keeps it running. Called on a change only, on the engine's thread. The
         * host answers with [backgroundStarted] once it runs, or [backgroundStopped] if it
         * could not start or stopped.
         */
        fun wanted(rideId: String?)

        /**
         * The ride notification as it is now (R0.3 slice 12), for the ride that is [wanted]:
         * called before that ride is wanted, then on every change. On the engine's thread.
         */
        fun show(notice: RideNotice) {}

        /**
         * A planned workout ended by itself with the app out of the front, told before the
         * ride is no longer [wanted]; or null: the app is in front, and says so itself.
         */
        fun completed(notice: CompletedNotice?) {}
    }

    /** Where a ride may run out of the front. Null: nowhere, every ride holds when the app leaves. */
    var background: Background? = null
        set(value) {
            field = value
            toldBackground = null
            backgroundOwner = null
            shown = null
            syncBackground()
        }

    /**
     * Where updates and ends go. The ends of rides that ended while there was none are kept
     * and handed to the next one, oldest first.
     */
    var output: Output? = null
        set(value) {
            field = value
            reportEnds()
        }

    /** Whether the ride being recorded (or started) rides a real trainer: only such a ride may run in the background. */
    private var rideReal = false

    /** The ride [background] was last told it may keep running, or null. */
    private var toldBackground: String? = null

    /**
     * The ride the background keeps running, as the host confirmed ([backgroundStarted]), or
     * null. While it is the ride being recorded, leaving the front does not hold it.
     */
    private var backgroundOwner: String? = null

    private val notices = RideNotices(clock)

    /** The ride notification [background] was last given, or null. */
    private var shown: RideNotice? = null

    /** The ride being recorded, or null. Also set while a start waits for control. */
    private var rideId: String? = null

    /** The folder of a start that waits for control: removed if the start is refused. */
    private var pendingLog: FileRideLog? = null

    /** Ends of rides that no output has taken yet, oldest first. */
    private val unreported = ArrayDeque<Map<String, Any?>>()

    /** True while ends are being handed over: an end that happens meanwhile waits its turn. */
    private var reporting = false

    /** How the last ride ended, or null if none has ended since the app started. */
    private var lastEnded: Map<String, Any?>? = null

    /**
     * Whether the app is in front. Out of the front, nothing may start or continue a ride: a
     * Start or a Resume still on its way when the app left is refused.
     */
    private var inFront = true

    init {
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                syncBackground()
                output?.update(state())
            }

            override fun onRideEnded(result: RideResult) {
                val id = rideId ?: return
                // Before the background lets go of the ride: until then the phone stays awake.
                if (result.reason == EndReason.COMPLETE && !inFront && toldBackground == id) {
                    background?.completed(
                        notices.completed(id, result.workoutMs, averagePower(id), result.logErrors == 0),
                    )
                }
                rideId = null
                syncBackground()
                val ended = Results.rideEnded(result, id)
                lastEnded = ended
                unreported.addLast(ended)
                reportEnds()
            }

            override fun onStartSettled(result: StartResult, log: RideLog) {
                // Only that start's folder: another start may wait by now.
                if (result == StartResult.STARTED) {
                    if (pendingLog === log) pendingLog = null
                } else if (log is FileRideLog) {
                    forget(log)
                    discardQuietly(log)
                }
                // The start it is about, by its ride's id: the state is the one of now, and a
                // later start may already wait or ride (ids are never given out again).
                output?.startSettled(started(result) + ("rideId" to (log as? FileRideLog)?.id))
            }

            override fun onBlockAlert(alert: BlockAlert) {
                if (!inFront) {
                    notices.announce(alert.endingStep)
                    syncBackground()
                }
                output?.blockAlert(Results.blockAlert(alert, rideId))
            }
        }
        connections?.let { c ->
            // A ride, or a start that waits for control, has its folder and its trainer.
            c.busy = { rideId != null }
            c.onEvent = engine::linkEvent
            c.onChange = { output?.update(state()) }
        }
    }

    /**
     * The average power of the seconds ridden, as the Completed view works it out
     * (`rideDetail.ts`); null if none was measured or the ride cannot be read back.
     */
    private fun averagePower(id: String): Int? {
        val watts = try {
            store.read(id)?.rows?.filter { it.state == RideState.RUNNING }?.mapNotNull { it.powerW }
        } catch (e: Exception) {
            // The notification does without it: the end of the ride is reported all the same.
            null
        }
        return if (watts.isNullOrEmpty()) null else watts.average().roundToInt()
    }

    /**
     * Removes the folder of a ride that never began. If that fails, the folder stays and is
     * offered as an interrupted ride at the next launch, which the rider can discard: the
     * refusal is still reported.
     */
    private fun discardQuietly(log: FileRideLog) {
        try {
            log.discard()
        } catch (e: Exception) {
            // See above.
        }
    }

    /** Hands the kept ends to the output, oldest first, one hand-over at a time. */
    private fun reportEnds() {
        if (reporting) return
        reporting = true
        try {
            while (unreported.isNotEmpty()) {
                val out = output ?: break
                out.rideEnded(unreported.removeFirst())
            }
        } finally {
            reporting = false
        }
    }

    /** What a call answers, and whether a ride exists after it (the screen stays on while one does). */
    class Reply(val body: Map<String, Any?>, val rideExists: Boolean)

    /**
     * One call of the plugin, by its method name: `getState` answers the state itself,
     * `listRides`, `readRide`, `readRideSoFar` and `listInterrupted` the recorded rides
     * ([listRides], [readRide], [readRideSoFar], [listInterrupted]), `setRideInfo`, `deleteRide`,
     * `finishInterrupted` and `discardInterrupted` `{ done }` ([setRideInfo], [deleteRide],
     * [finishInterrupted], [discardInterrupted]),
     * every other method `{ done, state }` or `{ result, state }`: also `connectDevice`,
     * `disconnectDevice` and `forgetDevice` ([connectDevice], [disconnectDevice], [forgetDevice]).
     *
     * @throws BadRequest for an unknown method or a request that cannot be used.
     * @throws RecordingFailed as [start].
     * @throws java.io.IOException as [setRideInfo].
     */
    fun handle(method: String, data: Map<String, Any?>): Reply {
        if (method == "getState") {
            val state = state()
            return Reply(state, rideExists(state))
        }
        val answer = when (method) {
            "startRide" -> start(data)
            "pause" -> pause()
            "resume" -> resume()
            "end" -> end()
            "discard" -> discard()
            "changeTarget" -> changeTarget(data)
            "setBlockAlerts" -> setBlockAlerts(data)
            "connectDevice" -> connectDevice(data)
            "disconnectDevice" -> disconnectDevice(data)
            "forgetDevice" -> forgetDevice(data)
            "listRides" -> return Reply(listRides(), rideExists(state()))
            "readRide" -> return Reply(readRide(data), rideExists(state()))
            "readRideSoFar" -> return Reply(readRideSoFar(), rideExists(state()))
            "setRideInfo" -> return Reply(setRideInfo(data), rideExists(state()))
            "deleteRide" -> return Reply(deleteRide(data), rideExists(state()))
            "listInterrupted" -> return Reply(listInterrupted(), rideExists(state()))
            "finishInterrupted" -> return Reply(finishInterrupted(data), rideExists(state()))
            "discardInterrupted" -> return Reply(discardInterrupted(data), rideExists(state()))
            else -> throw BadRequest("unknown method: $method")
        }
        @Suppress("UNCHECKED_CAST")
        return Reply(answer, rideExists(answer["state"] as Map<String, Any?>))
    }

    /**
     * `{ rides }`: the completed rides, newest first, each as [Results.rideEntry]. A completed
     * ride ended properly and was not discarded; the ride being recorded is never one. A ride
     * that did not end properly is not listed here ([listInterrupted] lists it), nor one
     * whose header cannot be read.
     */
    fun listRides(): Map<String, Any?> {
        val rides = store.ids().asReversed().mapNotNull { id ->
            if (id == rideId) return@mapNotNull null
            val entry = store.entry(id) ?: return@mapNotNull null
            val end = entry.end ?: return@mapNotNull null
            if (end.reason == EndReason.DISCARDED) null else Results.rideEntry(entry)
        }
        return mapOf("rides" to rides)
    }

    /**
     * `{ ride }`: a recorded ride, whole ([Results.recording]), or null if there is none by
     * that id, its header cannot be read, or it is the ride being recorded: that one is
     * read once it has ended.
     *
     * @throws BadRequest if the id is not the name of a ride.
     */
    fun readRide(request: Map<String, Any?>): Map<String, Any?> {
        val id = Requests.rideId(request)
        val recording = if (id == rideId) null else store.read(id)
        return mapOf("ride" to recording?.let(Results::recording))
    }

    /**
     * `{ done }`: replaces what the interface keeps with a recorded ride (its `info`, as
     * `startRide` took it) with `info`, as given. The rider renamed it, for example.
     * False, and nothing changed, if there is no such ride or it is the ride being recorded:
     * the interface then has nothing to rename.
     *
     * @throws BadRequest if the id is not the name of a ride, or the info cannot be used.
     * @throws java.io.IOException if the file could not be written: the old `info` stays.
     */
    fun setRideInfo(request: Map<String, Any?>): Map<String, Any?> {
        val (id, info) = Requests.rideInfo(request)
        return mapOf("done" to (id != rideId && store.writeInfo(id, info)))
    }

    /**
     * `{ done }`: removes a recorded ride and everything recorded of it. True also if there
     * was no such ride: either way it is gone. False if it is the ride being recorded (that
     * one is discarded, not deleted), the folder is not a ride that can be read, or it could
     * not be removed: the ride is then still whole.
     *
     * @throws BadRequest if the id is not the name of a ride.
     */
    fun deleteRide(request: Map<String, Any?>): Map<String, Any?> {
        val id = Requests.rideId(request)
        return mapOf("done" to (id != rideId && store.deleteRecorded(id)))
    }

    /**
     * `{ rides }`: the rides that did not end properly (the app was stopped during them),
     * newest first, each as [Results.rideEntry] with `end` null. The ride being recorded is
     * never one. The interface offers to save or discard them at the next launch; it reads
     * one whole with [readRide].
     */
    fun listInterrupted(): Map<String, Any?> {
        val rides = store.interruptedIds().asReversed().mapNotNull { id ->
            if (id == rideId) return@mapNotNull null
            store.entry(id)?.let(Results::rideEntry)
        }
        return mapOf("rides" to rides)
    }

    /**
     * `{ done }`: "Save what was recorded". Writes the end of a ride that did not end
     * properly, from what its files hold ([SessionStore.finishInterrupted]); it is then a
     * completed ride. True also if it had already ended and was kept. False if there is no
     * such ride, it is the ride being recorded, or it was discarded.
     *
     * @throws BadRequest if the id is not the name of a ride.
     * @throws java.io.IOException if the end file could not be written: the ride is as it was.
     */
    fun finishInterrupted(request: Map<String, Any?>): Map<String, Any?> {
        val id = Requests.rideId(request)
        return mapOf("done" to (id != rideId && store.finishInterrupted(id)))
    }

    /**
     * `{ done }`: "Discard ride" for a ride that did not end properly. Removes only such a
     * ride ([SessionStore.discardInterrupted]); a completed ride is deleted with [deleteRide].
     * True also if there was no such ride. False if it is the ride being recorded, it ended,
     * it is not a ride that can be read, or it could not be removed.
     *
     * @throws BadRequest if the id is not the name of a ride.
     */
    fun discardInterrupted(request: Map<String, Any?>): Map<String, Any?> {
        val id = Requests.rideId(request)
        return mapOf("done" to (id != rideId && store.discardInterrupted(id)))
    }

    /**
     * `{ ride }`: what the ride being recorded holds so far ([Results.recording]), read from
     * its files as they are now: every whole line, no end. Null when there is no ride. The
     * free Ride view lists the segments ridden so far from it ("This ride so far"), with the
     * same rule as the completed ride, and needs no store of its own: an interface that was
     * made again mid-ride reads the same.
     */
    fun readRideSoFar(): Map<String, Any?> {
        val recording = rideId?.let { store.read(it) }
        return mapOf("ride" to recording?.let(Results::recording))
    }

    fun state(): Map<String, Any?> =
        Results.snapshot(engine.snapshot(), rideId) + ("lastEnded" to lastEnded) +
            ("devices" to connections?.let { Results.devices(it.status()) })

    /**
     * `{ kind, id?, name? }`: the rider's Connect ([Connections.connect]). With `id`, the
     * device found by the search, which is then remembered; without, the remembered one.
     * `done` is false if nothing could be connected: no real devices in this build, nothing
     * remembered, or a change of trainer while a ride exists or a start waits.
     *
     * @throws BadRequest if the request cannot be used.
     * @throws java.io.IOException if a new device could not be remembered: nothing changed.
     */
    fun connectDevice(request: Map<String, Any?>): Map<String, Any?> {
        val (kind, device) = Requests.device(request)
        return done(connections?.connect(kind, device) ?: false)
    }

    /** `{ kind }`: the rider's Disconnect ([Connections.disconnect]). */
    fun disconnectDevice(request: Map<String, Any?>): Map<String, Any?> =
        done(connections?.disconnect(Requests.deviceKind(request)) ?: false)

    /**
     * `{ kind }`: the rider's Forget ([Connections.forget]).
     *
     * @throws java.io.IOException if the change could not be written: nothing changed.
     */
    fun forgetDevice(request: Map<String, Any?>): Map<String, Any?> =
        done(connections?.forget(Requests.deviceKind(request)) ?: false)

    /**
     * Starts a ride: `{ result, state }`, where result is `started`, `starting`,
     * `already_riding`, `invalid_setup`, `trainer_not_ready`, `control_unavailable` or
     * `not_in_front`. A ride that does not start leaves no folder. `starting`: the trainer is
     * asked for control first, and the output hears how it ended ([Output.startSettled]);
     * the ride's folder exists meanwhile and goes if the start is refused. The request's
     * `blockAlerts` becomes the engine's choice as the ride starts (see [setBlockAlerts]).
     *
     * @throws BadRequest if the request cannot be used. Nothing was done.
     * @throws RecordingFailed if the ride's folder could not be written. Nothing was started.
     */
    fun start(request: Map<String, Any?>): Map<String, Any?> {
        val req = Requests.start(request)
        val now = engine.snapshot()
        if (now.state != RideState.NONE || now.starting) return started(StartResult.ALREADY_RIDING)
        if (!inFront) return started(NOT_IN_FRONT)
        val rideSource = connections?.source ?: source
        val log = try {
            store.create(req.setup.mode, clock.wallMs(), rideSource, req.ftpW, req.info)
        } catch (e: Exception) {
            throw RecordingFailed(e)
        }
        // Known before the engine starts, so the first update already names the ride.
        rideId = log.id
        rideReal = rideSource != Connections.SOURCE_SIMULATED
        notices.begin(log.id, req.texts)
        // Before the engine is asked: a start that waits for control may be refused before
        // the engine even answers.
        pendingLog = log
        try {
            beforeStart(req.ftpW)
            engine.setBlockAlerts(req.blockAlerts)
            val result = engine.start(req.setup, log)
            // A listener may have started another ride meanwhile: only this call's folder and
            // ride are touched below. A start that waits is settled later, never inside the call.
            if (result == StartResult.STARTED) {
                if (pendingLog === log) pendingLog = null
            } else if (result != StartResult.STARTING) {
                forget(log)
                discardQuietly(log)
            }
            return started(result)
        } catch (e: Exception) {
            // Not a ride the interface knows of: its end is not reported.
            forget(log)
            // An engine that took the ride before it failed lets go of it, then its folder goes.
            try {
                if (!engine.cancelStart() && engine.snapshot().state != RideState.NONE) engine.discard()
            } catch (cleanup: Exception) {
                e.addSuppressed(cleanup)
            }
            try {
                log.discard()
            } catch (cleanup: Exception) {
                e.addSuppressed(cleanup)
            }
            throw e
        }
    }

    /** Lets go of [log] as the ride being started, if it still is that. */
    private fun forget(log: FileRideLog) {
        if (pendingLog === log) pendingLog = null
        if (rideId == log.id) rideId = null
    }

    fun pause(): Map<String, Any?> = done(engine.pause())

    /**
     * Refused out of the front: the interface may be asleep, and the rider does not see it.
     * The ride notification's Resume is the one exception ([noticeAction]).
     */
    fun resume(): Map<String, Any?> = done(inFront && engine.resume())

    /** "End and save". */
    fun end(): Map<String, Any?> = done(engine.end())

    /** "Discard ride": the ride ends and its folder is removed. Also a start that waits for control. */
    fun discard(): Map<String, Any?> = done(cancelStart() || engine.discard())

    /** Gives up a start that waits for control, and its folder. */
    private fun cancelStart(): Boolean {
        if (!engine.snapshot().starting) return false
        // Let go of it before the engine tells anyone: an output that starts the next ride
        // from that update gets a folder of its own, which nothing here touches.
        val log = pendingLog
        pendingLog = null
        rideId = null
        engine.cancelStart()
        if (log != null) discardQuietly(log)
        return true
    }

    /**
     * `{ on }`: the rider turned block change alerts on or off. Ride or no ride, it holds
     * from now on: the interface may be asleep when the next alert is due. `done` is false
     * if they already were.
     */
    fun setBlockAlerts(request: Map<String, Any?>): Map<String, Any?> =
        done(engine.setBlockAlerts(Requests.blockAlerts(request)))

    /** Free mode: the rider chose a new target (see [Requests.freeTarget]). */
    fun changeTarget(target: Map<String, Any?>): Map<String, Any?> {
        val step = Requests.freeTarget(target)
        val texts = Requests.stepTexts(target["texts"])
        val now = engine.snapshot()
        // Known before the engine takes the step, so the first update already shows them.
        if (now.mode == RideMode.FREE) notices.setStep(now.stepCount, texts)
        val changed = engine.changeTarget(step)
        if (!changed && now.mode == RideMode.FREE) notices.setStep(now.stepCount, null)
        return done(changed)
    }

    /**
     * The rider tapped [action] on the ride notification made for [rideId] at [moment]
     * ([RideNotice.moment]). False, and nothing changed, unless that notification is still the
     * one that counts: a button of an earlier ride, or from before the last change of state,
     * does nothing. This is the only way to resume a ride out of the front, and only while the
     * background runs it: the rider acts on this ride, in sight of its state. The engine still
     * refuses a trainer that is not ready, and asks for control first ([SessionEngine.resume]).
     */
    fun noticeAction(rideId: String, moment: Long, action: NoticeAction): Boolean {
        val now = notices.current
        val valid = now != null && now.rideId == rideId && now.moment == moment && now.accepts(action) &&
            this.rideId == rideId && (inFront || backgroundOwner == rideId)
        engine.linkEvent(Events.NOTICE_ACTION, "action=$action valid=$valid")
        if (!valid) return false
        return when (action) {
            NoticeAction.PAUSE -> engine.pause()
            NoticeAction.RESUME -> engine.resume()
            NoticeAction.OPEN -> false
        }
    }

    /**
     * The app left the front (another app, the home screen, the screen turned off). A ride the
     * [background] keeps running ([backgroundStarted]) goes on as it was: recording, targets
     * and every hold rule of the engine. Any other running ride goes on hold, as for any gap,
     * since nothing guarantees the engine keeps running: only the rider's Resume continues it.
     */
    fun appLeftFront(): Map<String, Any?> {
        inFront = false
        // A start that waits for control is given up: the ride would begin out of the front.
        if (cancelStart()) return done(true)
        if (backgroundOwner != null && backgroundOwner == rideId) return done(false)
        return done(engine.holdForInterruption())
    }

    /**
     * The host's answer to [Background.wanted]: [rideId] now runs in the background. Ignored
     * unless it is still the ride that may: a ride that ended meanwhile is not taken back.
     */
    fun backgroundStarted(rideId: String): Map<String, Any?> {
        if (rideId == toldBackground && rideId == this.rideId) backgroundOwner = rideId
        return state()
    }

    /**
     * The host's answer to [Background.wanted]: [rideId] does not run in the background (it
     * could not start, or it stopped, e.g. Android stopped the service). Out of the front, a
     * running ride then goes on hold, as if the app had just left. If the ride may still run
     * there, the host is not asked again: the next ride asks anew.
     */
    fun backgroundStopped(rideId: String): Map<String, Any?> {
        if (backgroundOwner != rideId) return state()
        backgroundOwner = null
        if (!inFront && rideId == this.rideId) engine.holdForInterruption()
        return state()
    }

    /**
     * Tells [background] which ride may run out of the front: the ride being recorded, once it
     * has begun (not while its start waits for control), and only on a real trainer. Its
     * notification goes first, so the host has it when it starts.
     */
    private fun syncBackground() {
        val now = engine.snapshot()
        val wanted = rideId?.takeIf { rideReal && now.state != RideState.NONE && !now.starting }
        if (wanted == null) {
            notices.clear()
            shown = null
        } else {
            val notice = notices.update(now, wanted)
            if (notice != shown) {
                shown = notice
                background?.show(notice)
            }
        }
        if (wanted == toldBackground) return
        toldBackground = wanted
        if (backgroundOwner != wanted) backgroundOwner = null
        background?.wanted(wanted)
    }

    /** The app is in front again. A ride on hold stays on hold until the rider's Resume. */
    fun appCameToFront(): Map<String, Any?> {
        inFront = true
        notices.stopAnnouncing()
        syncBackground()
        background?.completed(null)
        return state()
    }

    private fun rideExists(state: Map<String, Any?>): Boolean = state["state"] != Results.name(RideState.NONE)

    private fun done(changed: Boolean): Map<String, Any?> = mapOf("done" to changed, "state" to state())

    private fun started(result: StartResult): Map<String, Any?> = started(Results.name(result))

    private fun started(result: String): Map<String, Any?> = mapOf("result" to result, "state" to state())

    private companion object {
        const val NOT_IN_FRONT = "not_in_front"
    }
}
