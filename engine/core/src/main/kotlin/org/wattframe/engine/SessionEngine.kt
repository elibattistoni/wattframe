package org.wattframe.engine

/**
 * Runs one ride at a time.
 *
 * Everything happens on ONE thread (the engine's thread): every method here, every callback
 * of the links and every scheduled task. So there is no locking.
 *
 * Two clocks:
 *  - the session clock: real time since Start. It drives one recording row per second and
 *    never stops.
 *  - the workout clock: time ridden. It moves only while the ride is RUNNING. Targets are
 *    read from it.
 *
 * The ride is advanced by [pump], which is called by a timer AND by every trainer packet.
 * It never counts ticks: it looks at the clock and does whatever is due. A late timer is
 * therefore caught up by the next packet, and a late wake never replays the targets it
 * missed: only the target that is due now is sent.
 *
 * The gap rule: if the trainer disconnects, sends nothing for [NO_DATA_MS], or this engine
 * itself did not run for [STALL_MS], the ride goes on HOLD. On hold the recording goes on,
 * the workout clock stands still and no target is sent to the trainer. A trainer that may
 * still hold the app's target (the engine stalled, the app was interrupted, the trainer went
 * silent) is released, as on Pause. Only the rider's Resume continues, and it applies
 * again the target that is due at that moment.
 *
 * Requests go to the trainer one at a time, a target or a request for control: the next one
 * waits until the last one is answered. A request without an answer after
 * [ANSWER_TIMEOUT_MS] is not sent again: the engine drops the connection it was sent on
 * ([TrainerLink.invalidate]), so its answer can never be taken for a later one's. A running
 * ride goes on hold, a paused one stays paused, and without a ride the link does not
 * reconnect. Every target is sent from one place ([advance]), after the gap rule was checked
 * and only if it is still the target that is due. "Applied" is only what the trainer
 * confirmed, on the connection the target was sent on.
 *
 * Control: before the first target of a ride and on the rider's Resume, the trainer must be
 * able to take a target power and the app must hold control. If it does not, the engine
 * asks for it once: a Start waits for the answer ([StartResult.STARTING]) and a refused one
 * begins no ride; a Resume continues only when control is granted, and a refusal puts the
 * ride on hold ([HoldReason.CONTROL_UNAVAILABLE]). Nothing is asked again until the rider's
 * next Resume.
 *
 * The engine finishes one thing before it starts the next. A callback of a link that
 * arrives while the engine is busy (a link may call back from inside a call to it) waits
 * until the engine is done. The listener is called last, and never from inside another call
 * to the listener, so a listener may call back into the engine. A listener that throws is
 * reported to [onListenerFailure] and changes nothing else.
 *
 * A heart rate monitor is optional and read-only. Losing it never stops anything: the heart
 * rate is missing until it is back. The engine tells it when a ride begins and ends
 * ([HeartRateLink.setRideActive]): only during a ride does it connect again by itself.
 *
 * A cadence sensor is optional and read-only too, with the same ride signals
 * ([CadenceLink.setRideActive]). Its cadence is used only for a trainer that sends none: the
 * source ([CadenceSource]) is chosen when the trainer is READY, by [TrainerLink.sendsCadence],
 * and again when a trainer packet carries a cadence. Nothing else changes it: a trainer that
 * is lost or silent, or a cadence older than [DATA_FRESH_MS], leaves the cadence missing, and
 * the sensor never fills in for the trainer, also at 0 rpm. Sensor packets are not trainer
 * data: they never end or hide a gap of the trainer.
 *
 * Block change alerts are timed here, on the workout clock, so they come on time also when
 * the interface is asleep: [ALERT_LEAD_MS] before each change of step in a planned workout,
 * if a step follows, the listener is told once ([Listener.onBlockAlert]). Only on time: a
 * change whose mark is first seen more than [ALERT_LATE_MS] after it passed (a late wake
 * that is not yet a gap, a step shorter than 5 s) gets no alert, and neither does one whose
 * mark passed while the alerts were off. Either way the change counts as handled, so its
 * alert never comes later, also after a Pause and Resume. The workout clock moves only while
 * the ride runs, so a mark is always passed while running.
 */
class SessionEngine(
    private val clock: Clock,
    private val scheduler: Scheduler,
    private val trainer: TrainerLink,
    private val heartRate: HeartRateLink? = null,
    private val cadence: CadenceLink? = null,
) {
    interface Listener {
        /** Something in [snapshot] changed. */
        fun onUpdate()

        fun onRideEnded(result: RideResult)

        /**
         * A start that answered [StartResult.STARTING] is settled: [StartResult.STARTED] (the
         * ride began), [StartResult.TRAINER_NOT_READY] or [StartResult.CONTROL_UNAVAILABLE].
         * Called once per such start, unless it was cancelled with [cancelStart], always on a
         * later turn of the engine than the one that settled it, so never inside a call that
         * is still running, such as the start itself. [log] is the one the start was given.
         */
        fun onStartSettled(result: StartResult, log: RideLog) {}

        /** A block change is coming: told once per change, on time only. */
        fun onBlockAlert(alert: BlockAlert) {}
    }

    var listener: Listener? = null

    /** Told when the listener threw. The ride goes on whatever the listener does. */
    var onListenerFailure: ((Exception) -> Unit)? = null

    /**
     * A request the trainer has not answered yet: a target of [watts], or a request for
     * control when [watts] is null, made for a start ([forStart]) or for a Resume.
     */
    private class Request(val watts: Int?, val forStart: Boolean = false) {
        /**
         * Given up by a pause, a hold, the end of the ride or a cancelled start. Its answer
         * changes nothing, but no other request is sent until it arrived or timed out: a
         * trainer's answer does not say which target it answers.
         */
        var abandoned = false
    }

    /** A start that waits for the trainer to grant control. */
    private class PendingStart(val setup: RideSetup, val log: RideLog)

    /** How a start that waited ended, for [Listener.onStartSettled]. */
    private class Settled(val result: StartResult, val log: RideLog)

    /** How far the engine trusts the trainer's connection after it dropped one. */
    private enum class LinkTrust {
        /** The connection is one the engine can write to. */
        TRUSTED,

        /** The engine dropped the connection and waits to hear that it is gone. */
        AWAIT_DROP,

        /** It is gone; the next READY is a fresh connection. */
        AWAIT_READY,
    }

    private class Ride(val mode: RideMode, val log: RideLog, var t0Mono: Long) {
        val steps = ArrayList<Step>()

        /**
         * False while the start records are written. They describe the ride as it starts, so
         * they are stamped at session time 0, like the first row and the first target.
         */
        var clockStarted = false

        /** Where each step begins on the workout clock. */
        val starts = ArrayList<Long>()
        var totalMs = 0L
        var state = RideState.RUNNING
        var holdReason: HoldReason? = null
        var workoutMs = 0L
        var lastPumpMono = t0Mono
        var dataGraceFromMono = t0Mono
        var stepIndex = 0
        var rampEndLogged = false
        var lastSlot = -1L
        var missedSeconds = 0L
        var rows = 0L
        var logErrors = 0

        /**
         * The last target sent whose outcome is known: confirmed, or refused, or not sent.
         * Null while a target waits for its answer, because the trainer may hold either by then.
         */
        var settledW: Int? = null

        /** The rider's Resume waits for the trainer to grant control. */
        var resuming = false

        /** The last Resume of a ride already on hold for control was refused control. */
        var refusedAgain = false

        /**
         * The trainer said the app does not have control, or refused it. The next Resume asks
         * for control, whatever the link says it holds.
         */
        var controlLost = false

        /** What the trainer last confirmed. */
        var appliedW: Int? = null

        /**
         * The last step whose change is handled: its alert mark was passed, whether the
         * alert went out or not. Steps only move forward in a plan, so one number is enough.
         */
        var alertedStep = -1
    }

    private var ride: Ride? = null

    /** The ride being finished: its recording is still open for what the links report. */
    private var closing: Ride? = null
    private var pendingStart: PendingStart? = null
    private var inFlight: Request? = null
    private var pumpTimer: Cancellable? = null
    private var answerTimer: Cancellable? = null
    private var linkTrust = LinkTrust.TRUSTED

    /**
     * Whether block change alerts go out. The rider's choice ("Block change alerts" on
     * Profile): given with each start and whenever it changes, ride or no ride.
     */
    private var blockAlerts = true

    private var lastData: TrainerData? = null
    private var lastDataMono = Long.MIN_VALUE
    private var lastHeartRate: Int? = null
    private var lastHeartRateMono = Long.MIN_VALUE
    private var lastSensorCadence: Double? = null
    private var lastSensorCadenceMono = Long.MIN_VALUE

    /** Where the cadence comes from; null until the trainer was first READY. */
    private var cadenceSource: CadenceSource? = null

    /** How many calls deep the engine is in its own work. Above zero it is busy. */
    private var depth = 0

    /** Callbacks of the links that arrived while the engine was busy. */
    private val waiting = ArrayDeque<() -> Unit>()

    /**
     * How many of them say that the trainer's connection changed. Until they are handled,
     * the engine does not know which connection it would be writing to.
     */
    private var linkChangesWaiting = 0

    /** What the listener is owed, handed over by [deliver] when the engine is done. */
    private var delivering = false
    private var updateDue = false
    private val ended = ArrayDeque<RideResult>()
    private val settled = ArrayDeque<Settled>()

    private val alerts = ArrayDeque<PendingAlert>()

    /**
     * An alert whose mark was passed on time, waiting until the engine is done. [changeAtMono]
     * is when its change falls due, so the delay of what came between (a slow write) counts.
     */
    private class PendingAlert(val ride: Ride, val alert: BlockAlert, val changeAtMono: Long)

    init {
        trainer.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) {
                if (depth == 0) {
                    act { onTrainerState(state) }
                    return
                }
                linkChangesWaiting++
                waiting.addLast {
                    linkChangesWaiting--
                    onTrainerState(state)
                }
            }

            override fun onData(data: TrainerData) {
                // The packet is as old as its arrival, however long it waits to be handled.
                val at = clock.monoMs()
                fromLink { onTrainerData(data, at) }
            }

            override fun onTargetResponse(result: ControlResult) = fromLink { onTargetAnswer(result) }

            override fun onControlResponse(result: ControlResult) = fromLink { onControlAnswer(result) }

            override fun onControlLost() = fromLink { onTrainerControlLost() }
        }
        heartRate?.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) = fromLink { onHeartRateState(state) }

            override fun onHeartRate(bpm: Int) {
                val at = clock.monoMs()
                fromLink {
                    lastHeartRate = bpm
                    lastHeartRateMono = at
                    updateDue = true
                }
            }
        }
        // A trainer already READY says no more READY: the source is chosen from it now.
        chooseCadenceSource("trainer_ready")
        cadence?.listener = object : CadenceListener {
            override fun onLinkState(state: LinkState) = fromLink { onCadenceState(state) }

            override fun onCadence(rpm: Double) {
                val at = clock.monoMs()
                // Only the sensor's own value: the trainer's silence is judged by trainer packets alone.
                fromLink {
                    lastSensorCadence = rpm
                    lastSensorCadenceMono = at
                    updateDue = true
                }
            }
        }
    }

    // ------------------------------------------------------------ commands

    /**
     * Starts a ride, or asks the trainer for control first ([StartResult.STARTING]): then the
     * ride begins when control is granted, and a start that is refused begins no ride and
     * writes nothing to [log]. The listener hears how it ended ([Listener.onStartSettled]),
     * on a later turn, so always after this call returned.
     */
    fun start(setup: RideSetup, log: RideLog): StartResult = act {
        if (ride != null || pendingStart != null) return@act StartResult.ALREADY_RIDING
        if (setup.problem() != null) return@act StartResult.INVALID_SETUP
        if (!trainerUsable()) return@act StartResult.TRAINER_NOT_READY
        if (!trainer.supportsTargetPower) return@act StartResult.CONTROL_UNAVAILABLE
        if (!trainer.hasControl) {
            pendingStart = PendingStart(setup, log)
            updateDue = true
            sendControlIfDue()
            return@act StartResult.STARTING
        }
        begin(setup, log)
        StartResult.STARTED
    }

    /**
     * Gives up a start that waits for control. Its request is not answered by a ride: if the
     * answer never comes, the connection is still dropped after 3 seconds. The listener is
     * not told. Returns false if no start waits.
     */
    fun cancelStart(): Boolean = act {
        if (pendingStart == null) return@act false
        pendingStart = null
        inFlight?.takeIf { it.forStart }?.abandoned = true
        updateDue = true
        true
    }

    /** The ride begins: its records, its clocks, its first target. */
    private fun begin(setup: RideSetup, log: RideLog) {
        val r = Ride(setup.mode, log, clock.monoMs())
        var at = 0L
        for (step in setup.steps) {
            r.steps.add(step)
            r.starts.add(at)
            at += step.durationMs
        }
        r.totalMs = at
        ride = r
        event(
            r, Events.SESSION_START,
            "mode=${r.mode} steps=${r.steps.size} total_ms=${r.totalMs} block_alerts=${onOff(blockAlerts)}",
        )
        for (index in r.steps.indices) logStep(r, index)
        event(r, Events.STEP, "index=0 tag=${r.steps[0].tag}")
        // The clocks start once the start records are written: the time that took (a long
        // plan on a slow disk) is neither ridden nor a gap.
        val now = clock.monoMs()
        r.t0Mono = now
        r.lastPumpMono = now
        r.dataGraceFromMono = now
        r.clockStarted = true
        if (cadence != null) event(r, Events.CADENCE_SOURCE, "source=${cadenceSource?.wire ?: "unknown"}")
        // From now on a lost trainer, heart rate monitor or cadence sensor connects again by
        // itself, until the ride ends.
        linkCall(r, "ride_active") { trainer.setRideActive(true) }
        heartRateCall(r, "ride_active") { it.setRideActive(true) }
        cadenceCall(r, "ride_active") { it.setRideActive(true) }
        pump()
    }

    /** The rider's Pause: the resistance is released and the workout clock stops. */
    fun pause(): Boolean = act {
        val r = runningRide() ?: return@act false
        r.state = RideState.PAUSED
        dropAlerts(r)
        abandonRequest()
        r.settledW = null
        r.appliedW = null
        event(r, Events.PAUSE, "")
        release(r)
        pump()
        true
    }

    /**
     * The rider's Resume, after a pause or a hold. It does nothing, and returns false, until
     * the trainer is connected on a connection the engine can trust: the resistance never
     * comes back by itself. A trainer that cannot be given a target power puts the ride on
     * hold instead. If the app does not hold control, it is asked for, and the ride continues
     * when it is granted: until then it stays as it was.
     */
    fun resume(): Boolean = act {
        val r = ride ?: return@act false
        if (r.state != RideState.PAUSED && r.state != RideState.HOLD) return@act false
        if (r.resuming) return@act false
        if (!trainerUsable()) {
            val trust = if (linkTrust == LinkTrust.TRUSTED) "" else " link=dropped"
            event(r, Events.RESUME_IGNORED, "trainer=${trainer.state}$trust")
            return@act false
        }
        if (!trainer.supportsTargetPower) {
            event(r, Events.RESUME_REFUSED, "reason=no_target_power")
            holdForControl(r)
            pump()
            return@act false
        }
        event(r, Events.RESUME, "from=${r.state} reason=${r.holdReason ?: ""}")
        r.refusedAgain = false
        if (!trainer.hasControl || r.controlLost) {
            r.resuming = true
            pump()
            return@act true
        }
        proceed(r)
        true
    }

    /** The ride runs again. Whatever the trainer held before no longer counts. */
    private fun proceed(r: Ride) {
        val now = clock.monoMs()
        r.state = RideState.RUNNING
        r.holdReason = null
        // The time spent waiting is not ridden, and the trainer gets a fresh 5 s to send data.
        r.lastPumpMono = now
        r.dataGraceFromMono = now
        // Whatever the trainer held before no longer counts: the target is applied again.
        r.settledW = null
        pump()
    }

    /**
     * Puts a running ride on hold because the app can no longer be trusted to run. A Resume
     * that waits for control is given up too: a grant that arrives later must not start the
     * ride out of the rider's sight. Its request keeps its 3 seconds; only a new Resume
     * continues the ride.
     */
    fun holdForInterruption(): Boolean = act {
        val waiting = ride
        if (waiting != null && waiting.resuming) {
            waiting.resuming = false
            abandonRequest()
            event(waiting, Events.RESUME_CANCELLED, "")
            pump()
            return@act true
        }
        val r = runningRide() ?: return@act false
        hold(r, HoldReason.INTERRUPTED)
        pump()
        true
    }

    /** Free mode only: the rider chose a new target. It starts a new step now. */
    fun changeTarget(step: Step): Boolean = act {
        if (ride?.mode != RideMode.FREE) return@act false
        if (RideSetup.stepProblem(RideMode.FREE, step) != null) return@act false
        val r = runningRide() ?: return@act false
        r.steps.add(step)
        r.starts.add(r.workoutMs)
        r.stepIndex = r.steps.lastIndex
        r.rampEndLogged = false
        logStep(r, r.stepIndex)
        event(r, Events.STEP, "index=${r.stepIndex} tag=${step.tag}")
        pump()
        true
    }

    /**
     * Turns block change alerts on or off, at once. False if they already were. A change
     * whose mark passed while they were off gets no alert when they are turned on again.
     */
    fun setBlockAlerts(on: Boolean): Boolean = act {
        if (blockAlerts == on) return@act false
        // A mark that passed before this call is handled under the choice it passed under.
        if (ride?.state == RideState.RUNNING) pump()
        blockAlerts = on
        ride?.let { event(it, Events.BLOCK_ALERTS, onOff(on)) }
        true
    }

    /** "End and save". */
    fun end(): Boolean = act { finishByRider(EndReason.USER_END) }

    /** "Discard ride". */
    fun discard(): Boolean = act { finishByRider(EndReason.DISCARDED) }

    /**
     * Something a device link reported (an attempt, a control point request, a lost
     * connection), written to the ride's events as it is, if a ride exists; otherwise
     * dropped: there is no recording to keep it. It only writes: a link may call it from
     * inside a call of the engine to it, and nothing else changes.
     */
    fun linkEvent(type: String, detail: String) {
        val r = ride ?: closing ?: return
        event(r, type, detail)
    }

    fun snapshot(): Snapshot {
        val now = clock.monoMs()
        val r = ride
        val data = freshData(now)
        if (r == null) {
            return Snapshot(
                state = RideState.NONE, holdReason = null, mode = null,
                sessionMs = 0, workoutMs = 0, totalMs = null,
                stepIndex = 0, stepCount = 0, stepTag = "", stepElapsedMs = 0, stepRemainingMs = null,
                targetW = null, appliedW = null,
                powerW = data?.powerW, cadenceRpm = freshCadence(now, data), heartRateBpm = freshHeartRate(now),
                trainer = trainer.state, heartRate = heartRate?.state,
                rows = 0, missedSeconds = 0, logErrors = 0,
                starting = pendingStart != null,
                cadenceSensor = cadence?.state, cadenceSource = cadenceSource,
            )
        }
        val step = r.steps[r.stepIndex]
        val elapsed = r.workoutMs - r.starts[r.stepIndex]
        val hasEnd = r.mode == RideMode.PLAN || (step.isRamp && elapsed < step.durationMs)
        return Snapshot(
            state = r.state, holdReason = r.holdReason, mode = r.mode,
            sessionMs = now - r.t0Mono, workoutMs = r.workoutMs,
            totalMs = if (r.mode == RideMode.PLAN) r.totalMs else null,
            stepIndex = r.stepIndex, stepCount = r.steps.size, stepTag = step.tag,
            stepElapsedMs = elapsed,
            stepRemainingMs = if (hasEnd) step.durationMs - elapsed else null,
            targetW = targetNow(r), appliedW = r.appliedW,
            powerW = data?.powerW, cadenceRpm = freshCadence(now, data), heartRateBpm = freshHeartRate(now),
            trainer = trainer.state, heartRate = heartRate?.state,
            rows = r.rows, missedSeconds = r.missedSeconds, logErrors = r.logErrors,
            cadenceSensor = cadence?.state, cadenceSource = cadenceSource,
            resuming = r.resuming, refusedAgain = r.refusedAgain,
        )
    }

    // ------------------------------------------------------- the listener

    /**
     * Every way into the engine goes through here: a command, a callback of a link, a timer.
     * Once the outermost one is done, the link callbacks that waited are handled, and then
     * the listener hears about it all.
     */
    private inline fun <T> act(block: () -> T): T {
        depth++
        try {
            return block()
        } finally {
            depth--
            if (depth == 0) {
                try {
                    handleWaiting()
                } finally {
                    deliver()
                }
            }
        }
    }

    /**
     * A callback of a link. If the engine is busy (the link called back from inside a call
     * to it, such as a target or a release), it waits until the engine is done.
     */
    private fun fromLink(block: () -> Unit) {
        if (depth > 0) waiting.addLast(block) else act(block)
    }

    /**
     * Handles the callbacks that waited, in the order they arrived. One that fails does not
     * keep the others waiting: its failure is thrown once they are all handled.
     */
    private fun handleWaiting() {
        var failure: Exception? = null
        while (true) {
            val next = waiting.removeFirstOrNull() ?: break
            depth++
            try {
                next()
            } catch (e: Exception) {
                if (failure == null) failure = e
            } finally {
                depth--
            }
        }
        if (failure != null) throw failure
    }

    private fun deliver() {
        // The listener called back into the engine: the loop below hands over what that left.
        if (delivering) return
        delivering = true
        try {
            while (true) {
                val start = settled.removeFirstOrNull()
                val result = if (start == null) ended.removeFirstOrNull() else null
                val pending = if (start == null && result == null) alerts.removeFirstOrNull() else null
                val alert = pending?.let(::dispatch)
                try {
                    if (start != null) {
                        listener?.onStartSettled(start.result, start.log)
                    } else if (result != null) {
                        listener?.onRideEnded(result)
                    } else if (pending != null) {
                        if (alert != null) listener?.onBlockAlert(alert)
                    } else if (updateDue) {
                        updateDue = false
                        listener?.onUpdate()
                    } else {
                        break
                    }
                } catch (e: Exception) {
                    listenerFailed(e)
                }
            }
        } finally {
            delivering = false
        }
    }

    /** A listener that throws is its own problem: the ride and the other calls go on. */
    private fun listenerFailed(e: Exception) {
        val r = ride
        if (r != null) event(r, Events.LISTENER_ERROR, e.javaClass.simpleName)
        try {
            onListenerFailure?.invoke(e)
        } catch (ignored: Exception) {
            // Nothing more can be done about a failure handler that fails.
        }
    }

    // ------------------------------------------------------------ the pump

    /**
     * Brings the ride up to now: the gap rule, the workout clock, the target, the row of this
     * second, the next timer. [silenceSince] is when the trainer was last heard before now.
     */
    private fun pump(silenceSince: Long = lastDataMono) {
        updateDue = true
        sendControlIfDue()
        val r = ride ?: return
        val now = clock.monoMs()
        val delta = (now - r.lastPumpMono).coerceAtLeast(0L)
        r.lastPumpMono = now

        if (r.state == RideState.RUNNING) {
            val dataAge = now - maxOf(silenceSince, r.dataGraceFromMono)
            if (delta > STALL_MS) {
                // This engine did not run for a while. That time is not ridden, and the
                // workout does not move on to a later target.
                event(r, Events.STALL, "delta_ms=$delta")
                hold(r, HoldReason.INTERRUPTED)
            } else if (dataAge > NO_DATA_MS) {
                event(r, Events.NO_DATA, "age_ms=$dataAge")
                hold(r, HoldReason.TRAINER_SILENT)
            } else {
                r.workoutMs += delta
                advance(r)
                if (ride !== r) return // the workout just completed
                checkBlockAlert(r)
            }
        }

        writeRow(r, now)
        schedule(r, now)
    }

    /** The workout clock moved: a completed workout, a new step, a ramp's end, a new target. */
    private fun advance(r: Ride) {
        if (r.mode == RideMode.PLAN) {
            if (r.workoutMs >= r.totalMs) {
                r.workoutMs = r.totalMs
                finish(r, EndReason.COMPLETE)
                return
            }
            var index = r.stepIndex
            while (index + 1 < r.steps.size && r.starts[index + 1] <= r.workoutMs) index++
            if (index != r.stepIndex) {
                r.stepIndex = index
                event(r, Events.STEP, "index=$index tag=${r.steps[index].tag}")
            }
        } else if (!r.rampEndLogged) {
            val step = r.steps[r.stepIndex]
            if (step.isRamp && r.workoutMs - r.starts[r.stepIndex] >= step.durationMs) {
                // A free-ride ramp holds its last power. It never steps up on its own.
                r.rampEndLogged = true
                event(r, Events.RAMP_END, "hold_w=${step.endW}")
            }
        }
        val target = targetNow(r)
        // One request at a time: the next one goes out when the last one is answered. And
        // none goes out while a change of the connection waits to be handled: it would go
        // to a connection the engine has not heard about yet.
        if (canWrite() && target != r.settledW) sendTarget(r, target)
    }

    /**
     * The alert of the change at the end of the current step, once its mark is passed: sent
     * if the mark was passed at most [ALERT_LATE_MS] ago and alerts are on, and handled
     * either way. Called while RUNNING, after the workout clock moved.
     */
    private fun checkBlockAlert(r: Ride) {
        if (r.mode != RideMode.PLAN) return
        val index = r.stepIndex
        // Handled already, or the last step: the workout ends, no block follows.
        if (index <= r.alertedStep || index + 1 >= r.steps.size) return
        val changeInMs = r.starts[index + 1] - r.workoutMs
        if (changeInMs > ALERT_LEAD_MS) return
        r.alertedStep = index
        val detail = "step=$index change_in_ms=$changeInMs"
        when {
            ALERT_LEAD_MS - changeInMs > ALERT_LATE_MS -> event(r, Events.BLOCK_ALERT, "$detail sent=false reason=late")
            !blockAlerts -> event(r, Events.BLOCK_ALERT, "$detail sent=false reason=off")
            // Sent when the engine is done ([dispatch]), if still on time and still running.
            else -> alerts.addLast(
                PendingAlert(r, BlockAlert(index, r.steps[index + 1].tag, changeInMs), r.lastPumpMono + changeInMs),
            )
        }
    }

    /**
     * The alert to hand to the listener now, or null if it is no longer on time: the work
     * since its mark was seen (a slow write) took it past [ALERT_LATE_MS]. Its ride is still
     * running: a pause, a hold or an end drops it first ([dropAlerts]).
     */
    private fun dispatch(p: PendingAlert): BlockAlert? {
        val changeInMs = p.changeAtMono - clock.monoMs()
        val detail = "step=${p.alert.endingStep} change_in_ms=$changeInMs"
        if (ALERT_LEAD_MS - changeInMs > ALERT_LATE_MS) {
            event(p.ride, Events.BLOCK_ALERT, "$detail sent=false reason=late")
            return null
        }
        event(p.ride, Events.BLOCK_ALERT, "$detail sent=true")
        return p.alert.copy(changeInMs = changeInMs)
    }

    /** The ride stopped running before its alert went out: the alert goes, its change stays handled. */
    private fun dropAlerts(r: Ride) {
        alerts.removeAll { p ->
            if (p.ride !== r) return@removeAll false
            event(r, Events.BLOCK_ALERT, "step=${p.alert.endingStep} sent=false reason=stopped")
            true
        }
    }

    private fun targetNow(r: Ride): Int =
        r.steps[r.stepIndex].targetAt(r.workoutMs - r.starts[r.stepIndex])

    /** Writes the row of this second if a new second of the session clock has started. */
    private fun writeRow(r: Ride, now: Long) {
        val slot = (now - r.t0Mono) / 1000
        if (slot <= r.lastSlot) return
        countMissed(r, slot)
        r.lastSlot = slot
        val data = freshData(now)
        val row = Row(
            slot = slot,
            wallMs = clock.wallMs(),
            state = r.state,
            holdReason = r.holdReason,
            workoutMs = r.workoutMs,
            stepIndex = r.stepIndex,
            targetW = targetNow(r),
            appliedW = r.appliedW,
            powerW = data?.powerW,
            cadenceRpm = freshCadence(now, data),
            heartRateBpm = freshHeartRate(now),
        )
        try {
            r.log.row(row)
            r.rows++
        } catch (e: Exception) {
            // The ride goes on: a rider on the bike is not stopped by a full disk.
            r.logErrors++
            event(r, Events.LOG_ERROR, "slot=$slot")
        }
    }

    /**
     * Counts the whole seconds before [slot] that went by without a row. They are not filled
     * in afterwards: the gap stays in the recording as missing rows.
     */
    private fun countMissed(r: Ride, slot: Long) {
        val missed = slot - r.lastSlot - 1
        if (missed <= 0) return
        r.missedSeconds += missed
        event(r, Events.TICK_GAP, "missed=$missed first_missing_slot=${r.lastSlot + 1}")
    }

    /**
     * Sets the timer for the next thing that is due: the next second, the next step, or the
     * mark of the next block change alert.
     */
    private fun schedule(r: Ride, now: Long) {
        pumpTimer?.cancel()
        var delay = 1000L - (now - r.t0Mono) % 1000L
        if (r.state == RideState.RUNNING) {
            val step = r.steps[r.stepIndex]
            val elapsed = r.workoutMs - r.starts[r.stepIndex]
            val hasEnd = r.mode == RideMode.PLAN || (step.isRamp && elapsed < step.durationMs)
            val toEnd = step.durationMs - elapsed
            if (hasEnd && toEnd in 1 until delay) delay = toEnd
            val alertDue = r.mode == RideMode.PLAN && r.stepIndex > r.alertedStep && r.stepIndex + 1 < r.steps.size
            val toMark = toEnd - ALERT_LEAD_MS
            if (alertDue && toMark in 1 until delay) delay = toMark
        }
        // The work since [now] (a slow write) is part of the wait already.
        val spent = (clock.monoMs() - now).coerceAtLeast(0L)
        pumpTimer = scheduler.schedule((delay - spent).coerceAtLeast(0L)) {
            pumpTimer = null
            act { pump() }
        }
    }

    // ------------------------------------------------------------- targets

    /** Whether a request may go out now: none waits for an answer, and the connection is known. */
    private fun canWrite(): Boolean = inFlight == null && linkChangesWaiting == 0 && trainerUsable()

    /** The trainer is connected, and on a connection the engine did not drop. */
    private fun trainerUsable(): Boolean = trainer.state == LinkState.READY && linkTrust == LinkTrust.TRUSTED

    /** The only place a target is sent from. [advance] calls it, and only while RUNNING. */
    private fun sendTarget(r: Ride, watts: Int) {
        // From here on the trainer may hold this target or the one before: neither is known.
        r.settledW = null
        event(r, Events.TARGET_WRITE, "watts=$watts")
        var sent = false
        linkCall(r, "set_target") { sent = trainer.setTargetPower(watts) }
        if (!sent) {
            // Not sent, or the link failed while sending it: it is not tried again.
            event(r, Events.TARGET_FAIL, "watts=$watts reason=not_sent")
            r.settledW = watts
            return
        }
        awaitAnswer(Request(watts))
    }

    /**
     * Asks the trainer for control, for a start that waits or a Resume that waits, once the
     * last request is answered. The only place control is asked for.
     */
    private fun sendControlIfDue() {
        val r = ride
        val forStart = when {
            pendingStart != null -> true
            r != null && r.resuming -> false
            else -> return
        }
        if (!canWrite()) return
        if (r != null) event(r, Events.CONTROL_REQUEST, "")
        var sent = false
        linkCall(r, "request_control") { sent = trainer.requestControl() }
        if (!sent) {
            controlRefused(forStart, "reason=not_sent")
            return
        }
        awaitAnswer(Request(null, forStart))
    }

    private fun awaitAnswer(request: Request) {
        inFlight = request
        answerTimer?.cancel()
        answerTimer = scheduler.schedule(ANSWER_TIMEOUT_MS) {
            answerTimer = null
            act { onAnswerTimeout() }
        }
    }

    private fun abandonRequest() {
        inFlight?.abandoned = true
    }

    private fun dropRequest() {
        inFlight = null
        answerTimer?.cancel()
        answerTimer = null
    }

    /**
     * No answer in time. It is not asked again: the connection it was sent on is dropped,
     * so its answer cannot arrive later and be taken for the answer to another request.
     */
    private fun onAnswerTimeout() {
        val request = inFlight ?: return
        // The gap rule first: a timer that fires late because the engine did not run is a
        // gap, and the ride is held for that. Nothing is sent meanwhile: the request waits.
        pump()
        inFlight = null
        val r = ride
        if (r != null) {
            val watts = request.watts
            if (watts != null) {
                event(r, Events.TARGET_TIMEOUT, "watts=$watts abandoned=${request.abandoned}")
            } else {
                event(r, Events.CONTROL_FAIL, "reason=timeout abandoned=${request.abandoned}")
            }
        }
        dropConnection(r)
        pump()
    }

    private fun onTargetAnswer(result: ControlResult) {
        val request = inFlight
        val r = ride
        val watts = request?.watts
        if (watts == null) {
            // No target waits: one that timed out (its connection is gone), or the link
            // answered the wrong request. It changes nothing.
            if (r != null) event(r, Events.TARGET_RESPONSE_UNEXPECTED, "result=$result")
            return
        }
        dropRequest()
        if (r == null || request.abandoned) {
            // An answer to a target given up by a pause, a hold or the end of a ride.
            if (r != null) {
                event(r, Events.TARGET_RESPONSE_UNEXPECTED, "result=$result watts=$watts")
                // The trainer took another power than the one asked for: the last one is gone.
                if (result == ControlResult.FITTED) r.appliedW = null
                if (result == ControlResult.NOT_PERMITTED) {
                    r.controlLost = true
                    // A quick Resume may have run on before the trainer said so: no target goes
                    // out to a trainer that just refused one, until the rider's next Resume.
                    if (r.state == RideState.RUNNING) holdForControl(r)
                }
            }
        } else if (result == ControlResult.SUCCESS) {
            r.appliedW = watts
            event(r, Events.TARGET_ACK, "watts=$watts")
            r.settledW = watts
        } else if (result == ControlResult.NOT_PERMITTED) {
            // The app lost control. It is not asked for again by itself: only the rider's
            // Resume does, after a fresh check.
            event(r, Events.TARGET_FAIL, "watts=$watts result=$result")
            r.controlLost = true
            holdForControl(r)
        } else {
            // Refused. The same target is not sent again; the next different one is.
            event(r, Events.TARGET_FAIL, "watts=$watts result=$result")
            r.settledW = watts
            // The trainer took another power than the one asked for: the last one is gone too.
            if (result == ControlResult.FITTED) r.appliedW = null
        }
        pump()
    }

    private fun onControlAnswer(result: ControlResult) {
        val request = inFlight
        val r = ride
        if (request == null || request.watts != null) {
            if (r != null) event(r, Events.CONTROL_RESPONSE_UNEXPECTED, "result=$result")
            return
        }
        dropRequest()
        if (request.abandoned) {
            if (r != null) event(r, Events.CONTROL_RESPONSE_UNEXPECTED, "result=$result")
        } else if (result != ControlResult.SUCCESS) {
            controlRefused(request.forStart, "result=$result")
        } else if (request.forStart) {
            val start = pendingStart
            if (start != null) {
                pendingStart = null
                begin(start.setup, start.log)
                reportSettled(StartResult.STARTED, start.log)
            }
        } else if (r != null && r.resuming) {
            r.resuming = false
            r.controlLost = false
            event(r, Events.CONTROL_ACK, "")
            proceed(r)
        }
        pump()
    }

    /** Control was refused, or could not be asked for. Nothing is asked again by itself. */
    private fun controlRefused(forStart: Boolean, detail: String) {
        if (forStart) {
            settleStart(StartResult.CONTROL_UNAVAILABLE)
            return
        }
        val r = ride ?: return
        r.resuming = false
        r.controlLost = true
        r.refusedAgain = r.state == RideState.HOLD && r.holdReason == HoldReason.CONTROL_UNAVAILABLE
        event(r, Events.CONTROL_FAIL, detail)
        holdForControl(r)
    }

    /** A start that waits for control ends without a ride. */
    private fun settleStart(result: StartResult) {
        val start = pendingStart ?: return
        pendingStart = null
        reportSettled(result, start.log)
        updateDue = true
    }

    /**
     * Tells the listener how a start ended, on the engine's next turn: however the link
     * answered (from inside a request, from a packet an update delivered, by dropping), the
     * caller of [start] has its STARTING first, and each report names its own start's log.
     */
    private fun reportSettled(result: StartResult, log: RideLog) {
        scheduler.schedule(0) { act { settled.addLast(Settled(result, log)) } }
    }

    // ---------------------------------------------------------------- links

    private fun onTrainerState(state: LinkState) {
        val r = ride
        if (state != LinkState.READY) {
            lastData = null
            // An answer on its way is lost with the connection, and so is a start or a Resume
            // that waited for control on it.
            dropRequest()
            if (linkTrust == LinkTrust.AWAIT_DROP) linkTrust = LinkTrust.AWAIT_READY
            settleStart(StartResult.TRAINER_NOT_READY)
        } else if (linkTrust == LinkTrust.AWAIT_READY) {
            linkTrust = LinkTrust.TRUSTED
        }
        if (r != null) event(r, Events.LINK, "state=$state")
        if (state == LinkState.READY) {
            chooseCadenceSource("trainer_ready")
        } else if (r != null) {
            holdForLostTrainer(r)
        }
        pump()
    }

    /**
     * The trainer says, unasked, that the app lost control (another app took it, a reset).
     * Whatever it held for the app no longer counts. A running ride goes on hold until the
     * rider's Resume, which asks for control again; a paused or held ride stays as it is, and
     * its Resume asks too. A Resume that waits for control keeps waiting: the answer to its
     * request comes after this, on the same connection. A start that waits needs nothing:
     * it asks on its own request.
     */
    private fun onTrainerControlLost() {
        val r = ride ?: return
        event(r, Events.CONTROL_LOST, "state=${r.state}")
        r.controlLost = true
        r.appliedW = null
        if (r.state == RideState.RUNNING) holdForControl(r)
        pump()
    }

    private fun onTrainerData(data: TrainerData, arrivedMono: Long) {
        // The silence is judged before this packet ends it: a packet that arrives after too
        // long a silence does not undo the gap.
        val silenceSince = lastDataMono
        lastData = data
        lastDataMono = arrivedMono
        // A trainer that sends a cadence is the source, whatever it said before.
        if (data.cadenceRpm != null) chooseCadenceSource("trainer_cadence", sendsCadence = true)
        pump(silenceSince)
    }

    /**
     * Chooses where the cadence comes from: the trainer if it sends one ([sendsCadence], when
     * null what it says), else the sensor. Only while the trainer is READY: a gap never
     * changes the source.
     */
    private fun chooseCadenceSource(reason: String, sendsCadence: Boolean? = null) {
        if (trainer.state != LinkState.READY) return
        // Read only now: the link answers it only while READY.
        val next = if (sendsCadence ?: trainer.sendsCadence) CadenceSource.TRAINER else CadenceSource.SENSOR
        if (next == cadenceSource) return
        cadenceSource = next
        updateDue = true
        val r = ride
        if (r != null && cadence != null) event(r, Events.CADENCE_SOURCE, "source=${next.wire} reason=$reason")
    }

    private fun onCadenceState(state: LinkState) {
        // Recorded only, like the heart rate.
        if (state != LinkState.READY) lastSensorCadence = null
        val r = ride
        if (r != null) event(r, Events.CADENCE_LINK, "state=$state")
        updateDue = true
    }

    private fun onHeartRateState(state: LinkState) {
        // Recorded only. The heart rate controls nothing, so its state never changes the ride.
        if (state != LinkState.READY) lastHeartRate = null
        val r = ride
        if (r != null) event(r, Events.HR_LINK, "state=$state")
        updateDue = true
    }

    /** Values older than [DATA_FRESH_MS] count as missing. */
    private fun freshData(now: Long): TrainerData? =
        if (lastData != null && now - lastDataMono <= DATA_FRESH_MS) lastData else null

    private fun freshHeartRate(now: Long): Int? =
        if (lastHeartRate != null && now - lastHeartRateMono <= DATA_FRESH_MS) lastHeartRate else null

    /**
     * The cadence of the chosen source, if fresh. The sensor's only for a trainer that sends
     * none; until the trainer was READY, the trainer's (there is none yet).
     */
    private fun freshCadence(now: Long, data: TrainerData?): Double? = when (cadenceSource) {
        CadenceSource.SENSOR ->
            if (lastSensorCadence != null && now - lastSensorCadenceMono <= DATA_FRESH_MS) lastSensorCadence else null
        CadenceSource.TRAINER, null -> data?.cadenceRpm
    }

    // --------------------------------------------------------------- states

    /** Brings the ride up to now and returns it only if it is still running after that. */
    private fun runningRide(): Ride? {
        val before = ride ?: return null
        if (before.state != RideState.RUNNING) return null
        pump()
        return if (ride === before && before.state == RideState.RUNNING) before else null
    }

    /**
     * A running ride stops until the rider's Resume. When the trainer may still hold the app's
     * target (the app was interrupted, or the trainer went silent on a connection that is
     * still up), the resistance is released, as on Pause: nobody may be there to ride it. A
     * lost trainer has nothing to release, and a lost control ([holdForControl]) belongs to
     * someone else now.
     */
    private fun hold(r: Ride, reason: HoldReason) {
        if (r.state != RideState.RUNNING) return
        r.state = RideState.HOLD
        r.holdReason = reason
        dropAlerts(r)
        abandonRequest()
        event(r, Events.HOLD, "reason=$reason step=${r.stepIndex} target_w=${targetNow(r)} trainer=${trainer.state}")
        if (reason == HoldReason.INTERRUPTED || reason == HoldReason.TRAINER_SILENT) {
            r.settledW = null
            r.appliedW = null
            release(r)
        }
    }

    /**
     * The app may not set the trainer's resistance. A running ride, a paused one whose Resume
     * was refused, or one on hold for another reason: all go on hold until the rider's Resume.
     */
    private fun holdForControl(r: Ride) {
        if (r.state == RideState.RUNNING) {
            dropAlerts(r)
            abandonRequest()
        }
        r.state = RideState.HOLD
        r.holdReason = HoldReason.CONTROL_UNAVAILABLE
        r.appliedW = null
        event(
            r, Events.HOLD,
            "reason=${HoldReason.CONTROL_UNAVAILABLE} step=${r.stepIndex} target_w=${targetNow(r)} trainer=${trainer.state}",
        )
    }

    /**
     * The trainer's connection is gone, and with it whatever the trainer held, a Resume that
     * waited on it and a refusal of control: a new connection has not been asked yet, so a ride
     * on hold for control is now on hold for the lost trainer.
     */
    private fun holdForLostTrainer(r: Ride) {
        r.resuming = false
        r.refusedAgain = false
        r.appliedW = null
        if (r.state == RideState.HOLD && r.holdReason == HoldReason.CONTROL_UNAVAILABLE) {
            r.holdReason = HoldReason.TRAINER_DISCONNECTED
            event(
                r, Events.HOLD,
                "reason=${r.holdReason} from=${HoldReason.CONTROL_UNAVAILABLE} step=${r.stepIndex} trainer=${trainer.state}",
            )
        }
        hold(r, HoldReason.TRAINER_DISCONNECTED)
    }

    /**
     * Drops the trainer's connection after a request got no answer in time. A ride keeps its
     * link reconnecting; without one the link stays down until the rider connects it. Until a
     * fresh connection is READY, nothing is written and Resume does nothing.
     */
    private fun dropConnection(r: Ride?) {
        val reconnect = r != null
        linkTrust = LinkTrust.AWAIT_DROP
        lastData = null
        settleStart(StartResult.TRAINER_NOT_READY)
        if (r != null) {
            event(r, Events.LINK_INVALIDATE, "reconnect=$reconnect")
            holdForLostTrainer(r)
        }
        linkCall(r, "invalidate") { trainer.invalidate(reconnect) }
    }

    /**
     * Gives the resistance back to the trainer. Whether that needs a write is the link's
     * business: the FTMS link resets the trainer only while the app holds control
     * ([org.wattframe.engine.ftms.FtmsTrainerLink.release]).
     */
    private fun release(r: Ride) {
        if (trainer.state != LinkState.READY) return
        event(r, Events.RELEASE, "")
        linkCall(r, "release") { trainer.release() }
    }

    /**
     * A call into the trainer link. A link that throws is written to the recording and
     * changes nothing else: the ride goes on, or ends, as it would have.
     */
    private inline fun linkCall(r: Ride?, what: String, call: () -> Unit) {
        try {
            call()
        } catch (e: Exception) {
            if (r != null) event(r, Events.LINK_ERROR, "call=$what error=${e.javaClass.simpleName}")
        }
    }

    /** A call into the heart rate link, if there is one. A link that throws is recorded, as for the trainer. */
    private inline fun heartRateCall(r: Ride, what: String, call: (HeartRateLink) -> Unit) {
        val link = heartRate ?: return
        try {
            call(link)
        } catch (e: Exception) {
            event(r, Events.LINK_ERROR, "link=heart_rate call=$what error=${e.javaClass.simpleName}")
        }
    }

    /** A call into the cadence sensor link, if there is one. A link that throws is recorded, as for the trainer. */
    private inline fun cadenceCall(r: Ride, what: String, call: (CadenceLink) -> Unit) {
        val link = cadence ?: return
        try {
            call(link)
        } catch (e: Exception) {
            event(r, Events.LINK_ERROR, "link=cadence call=$what error=${e.javaClass.simpleName}")
        }
    }

    private fun finishByRider(reason: EndReason): Boolean {
        val before = ride ?: return false
        // Count the time ridden up to this moment. That can complete a planned workout.
        if (before.state == RideState.RUNNING) pump()
        if (ride !== before) return false
        finish(before, reason)
        return true
    }

    private fun finish(r: Ride, reason: EndReason) {
        // From this line on there is no ride: nothing that follows can end it a second time.
        ride = null
        closing = r
        pumpTimer?.cancel()
        pumpTimer = null
        abandonRequest()
        release(r)
        // No more attempts to get a lost trainer or heart rate monitor back: there is no ride
        // to record. The release above went out first, on a connection that was READY.
        linkCall(r, "ride_inactive") { trainer.setRideActive(false) }
        heartRateCall(r, "ride_inactive") { it.setRideActive(false) }
        cadenceCall(r, "ride_inactive") { it.setRideActive(false) }
        // Written while the recording is still open.
        dropAlerts(r)
        val sessionMs = clock.monoMs() - r.t0Mono
        // The second the ride ends in is not a whole one, so it is not missing.
        countMissed(r, sessionMs / 1000)
        // The end is the last event: what a link reports from here on is not recorded.
        closing = null
        event(
            r, Events.SESSION_END,
            "reason=$reason workout_ms=${r.workoutMs} rows=${r.rows} missed_seconds=${r.missedSeconds}",
        )
        var result = RideResult(
            reason, r.mode, clock.wallMs(), sessionMs, r.workoutMs, r.rows, r.missedSeconds, r.logErrors,
        )
        try {
            r.log.close(result)
        } catch (e: Exception) {
            result = result.copy(logErrors = result.logErrors + 1)
        }
        ended.addLast(result)
        updateDue = true
    }

    private fun logStep(r: Ride, index: Int) {
        try {
            r.log.step(index, r.starts[index], r.steps[index])
        } catch (e: Exception) {
            r.logErrors++
            event(r, Events.LOG_ERROR, "step=$index")
        }
    }

    private fun event(r: Ride, type: String, detail: String) {
        try {
            val sessionMs = if (r.clockStarted) clock.monoMs() - r.t0Mono else 0L
            r.log.event(RideEvent(clock.wallMs(), sessionMs, r.workoutMs, type, detail))
        } catch (e: Exception) {
            r.logErrors++
        }
    }

    companion object {
        /** The engine not running for longer than this, while RUNNING, is a gap. */
        const val STALL_MS = 3_000L

        /** No trainer packet for longer than this, while RUNNING, is a gap. */
        const val NO_DATA_MS = 5_000L

        /** Trainer, heart rate and cadence sensor values older than this are recorded as missing. */
        const val DATA_FRESH_MS = 3_000L

        /**
         * How long the trainer has to answer a target or a request for control. After that the
         * connection is dropped. The slowest answer in the feasibility ride took 148 ms.
         */
        const val ANSWER_TIMEOUT_MS = 3_000L

        /** How long before a block change its alert goes out. */
        const val ALERT_LEAD_MS = 5_000L

        /**
         * How late an alert may still go out after its mark: a timer that fired a little
         * late, or a Resume just after the mark. Later than this it would no longer mark 5 s.
         * The interface plays its sound by the same rule (`SOUND_LATE_MS`).
         */
        const val ALERT_LATE_MS = 300L

        private fun onOff(on: Boolean) = if (on) "on" else "off"
    }
}
