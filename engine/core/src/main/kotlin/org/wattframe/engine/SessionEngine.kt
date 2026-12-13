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
 * the workout clock stands still and nothing is sent to the trainer. Only the rider's
 * Resume continues, and it applies again the target that is due at that moment.
 *
 * Targets go to the trainer one at a time: the next one waits until the last one is
 * answered or [TARGET_TIMEOUT_MS] have passed. Every target, a retry included, is sent from
 * one place ([advance]), after the gap rule was checked and only if it is still the target
 * that is due.
 *
 * The engine finishes one thing before it starts the next. A callback of a link that
 * arrives while the engine is busy (a link may call back from inside a call to it) waits
 * until the engine is done. The listener is called last, and never from inside another call
 * to the listener, so a listener may call back into the engine. A listener that throws is
 * reported to [onListenerFailure] and changes nothing else.
 *
 * A heart rate monitor is optional and read-only. Losing it never stops anything: the heart
 * rate is missing until it is back.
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
) {
    interface Listener {
        /** Something in [snapshot] changed. */
        fun onUpdate()

        fun onRideEnded(result: RideResult)

        /** A block change is coming: told once per change, on time only. */
        fun onBlockAlert(alert: BlockAlert) {}
    }

    var listener: Listener? = null

    /** Told when the listener threw. The ride goes on whatever the listener does. */
    var onListenerFailure: ((Exception) -> Unit)? = null

    /** A target the trainer was asked for and has not answered yet. */
    private class Command(val watts: Int) {
        /**
         * Given up by a pause, a hold or the end of the ride. Its answer changes nothing, but
         * no other target is sent until it arrived or timed out: a trainer's answer does not
         * say which command it answers, so two unanswered ones could be mixed up.
         */
        var abandoned = false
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
         * The last target sent whose outcome is known: confirmed, refused or given up. Null
         * while a target is being tried, because the trainer may hold either by then.
         */
        var settledW: Int? = null

        /** The target being tried, how often it was sent, and why it is sent again. */
        var tryingW: Int? = null
        var attempts = 0
        var retryReason: String? = null

        /** The trainer wants to be asked for control before the next target. */
        var askControl = false

        /** What the trainer last confirmed. */
        var appliedW: Int? = null

        /**
         * The last step whose change is handled: its alert mark was passed, whether the
         * alert went out or not. Steps only move forward in a plan, so one number is enough.
         */
        var alertedStep = -1
    }

    private var ride: Ride? = null
    private var inFlight: Command? = null
    private var pumpTimer: Cancellable? = null
    private var targetTimer: Cancellable? = null

    /**
     * Whether block change alerts go out. The rider's choice ("Block change alerts" on
     * Profile): given with each start and whenever it changes, ride or no ride.
     */
    private var blockAlerts = true

    private var lastData: TrainerData? = null
    private var lastDataMono = Long.MIN_VALUE
    private var lastHeartRate: Int? = null
    private var lastHeartRateMono = Long.MIN_VALUE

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
    }

    // ------------------------------------------------------------ commands

    fun start(setup: RideSetup, log: RideLog): StartResult = act {
        if (ride != null) return@act StartResult.ALREADY_RIDING
        if (setup.problem() != null) return@act StartResult.INVALID_SETUP
        if (trainer.state != LinkState.READY) return@act StartResult.TRAINER_NOT_READY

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
        pump()
        StartResult.STARTED
    }

    /** The rider's Pause: the resistance is released and the workout clock stops. */
    fun pause(): Boolean = act {
        val r = runningRide() ?: return@act false
        r.state = RideState.PAUSED
        dropAlerts(r)
        abandonCommand()
        forgetTarget(r)
        r.appliedW = null
        event(r, Events.PAUSE, "")
        release(r)
        pump()
        true
    }

    /**
     * The rider's Resume, after a pause or a hold. It does nothing, and returns false, until
     * the trainer is connected: the resistance never comes back by itself.
     */
    fun resume(): Boolean = act {
        val r = ride ?: return@act false
        if (r.state != RideState.PAUSED && r.state != RideState.HOLD) return@act false
        if (trainer.state != LinkState.READY) {
            event(r, Events.RESUME_IGNORED, "trainer=${trainer.state}")
            return@act false
        }
        val now = clock.monoMs()
        event(r, Events.RESUME, "from=${r.state} reason=${r.holdReason ?: ""}")
        r.state = RideState.RUNNING
        r.holdReason = null
        // The time spent waiting is not ridden, and the trainer gets a fresh 5 s to send data.
        r.lastPumpMono = now
        r.dataGraceFromMono = now
        // Whatever the trainer held before no longer counts: the target is applied again.
        forgetTarget(r)
        pump()
        true
    }

    /** Puts a running ride on hold because the app can no longer be trusted to run. */
    fun holdForInterruption(): Boolean = act {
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
                powerW = data?.powerW, cadenceRpm = data?.cadenceRpm, heartRateBpm = freshHeartRate(now),
                trainer = trainer.state, heartRate = heartRate?.state,
                rows = 0, missedSeconds = 0, logErrors = 0,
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
            powerW = data?.powerW, cadenceRpm = data?.cadenceRpm, heartRateBpm = freshHeartRate(now),
            trainer = trainer.state, heartRate = heartRate?.state,
            rows = r.rows, missedSeconds = r.missedSeconds, logErrors = r.logErrors,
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
                val result = ended.removeFirstOrNull()
                val pending = if (result == null) alerts.removeFirstOrNull() else null
                val alert = pending?.let(::dispatch)
                try {
                    if (result != null) {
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
        // One command at a time: the next one goes out when the last one is answered. And
        // none goes out while a change of the connection waits to be handled: it would go
        // to a connection the engine has not heard about yet.
        if (inFlight == null && linkChangesWaiting == 0 && target != r.settledW) sendTarget(r, target)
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
            cadenceRpm = data?.cadenceRpm,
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

    /** The only place a target is sent from. [advance] calls it, and only while RUNNING. */
    private fun sendTarget(r: Ride, watts: Int) {
        if (r.tryingW != watts) {
            r.tryingW = watts
            r.attempts = 0
            r.retryReason = null
        }
        r.attempts++
        // From here on the trainer may hold this target or the one before: neither is known.
        r.settledW = null
        if (r.attempts == 1) {
            event(r, Events.TARGET_WRITE, "watts=$watts")
        } else {
            event(r, Events.TARGET_RETRY, "watts=$watts reason=${r.retryReason ?: ""}")
        }
        if (r.askControl) {
            r.askControl = false
            linkCall(r, "request_control") { trainer.requestControl() }
        }
        var sent = false
        linkCall(r, "set_target") { sent = trainer.setTargetPower(watts) }
        if (!sent) {
            // Not sent, or the link failed while sending it: it is not tried again.
            event(r, Events.TARGET_FAIL, "watts=$watts reason=not_sent")
            settle(r, watts)
            return
        }
        inFlight = Command(watts)
        targetTimer?.cancel()
        targetTimer = scheduler.schedule(TARGET_TIMEOUT_MS) {
            targetTimer = null
            act { onTargetTimeout() }
        }
    }

    /** The outcome of [watts] is known. It is not sent again until the target changes. */
    private fun settle(r: Ride, watts: Int) {
        r.settledW = watts
        r.tryingW = null
        r.attempts = 0
        r.retryReason = null
    }

    /** Nothing is known about what the trainer holds: the target that is due is sent again. */
    private fun forgetTarget(r: Ride) {
        r.settledW = null
        r.tryingW = null
        r.attempts = 0
        r.retryReason = null
    }

    private fun abandonCommand() {
        inFlight?.abandoned = true
    }

    private fun dropCommand() {
        inFlight = null
        targetTimer?.cancel()
        targetTimer = null
    }

    private fun onTargetTimeout() {
        val command = inFlight ?: return
        inFlight = null
        val r = ride
        if (r != null && !command.abandoned) {
            if (r.attempts < MAX_ATTEMPTS) {
                r.retryReason = "timeout"
            } else {
                event(r, Events.TARGET_FAIL, "watts=${command.watts} reason=timeout")
                settle(r, command.watts)
            }
        }
        // Whether it is sent again is decided where every target is: after the gap rule,
        // and only if it is still the target that is due.
        pump()
    }

    private fun onTargetAnswer(result: ControlResult) {
        val command = inFlight
        val r = ride
        if (command == null) {
            // An answer to a command that timed out. It changes nothing.
            if (r != null) event(r, Events.TARGET_RESPONSE_UNEXPECTED, "result=$result")
            return
        }
        dropCommand()
        if (r == null || command.abandoned) {
            // An answer to a command given up by a pause, a hold or the end of a ride.
            if (r != null) event(r, Events.TARGET_RESPONSE_UNEXPECTED, "result=$result watts=${command.watts}")
        } else if (result == ControlResult.SUCCESS) {
            r.appliedW = command.watts
            event(r, Events.TARGET_ACK, "watts=${command.watts} attempts=${r.attempts}")
            settle(r, command.watts)
        } else if (result == ControlResult.NOT_PERMITTED && r.attempts < MAX_ATTEMPTS) {
            // Control is asked for where the target is sent again: after the gap rule.
            r.retryReason = "not_permitted"
            r.askControl = true
        } else {
            // Refused. The same target is not sent again; the next different one is.
            event(r, Events.TARGET_FAIL, "watts=${command.watts} result=$result")
            settle(r, command.watts)
        }
        pump()
    }

    // ---------------------------------------------------------------- links

    private fun onTrainerState(state: LinkState) {
        val r = ride
        if (state != LinkState.READY) {
            lastData = null
            // An answer on its way is lost with the connection, and so is what was agreed.
            dropCommand()
            r?.askControl = false
        }
        if (r != null) {
            event(r, Events.LINK, "state=$state")
            if (state != LinkState.READY) {
                // Whatever the trainer held is gone with the connection.
                r.appliedW = null
                hold(r, HoldReason.TRAINER_DISCONNECTED)
            }
        }
        pump()
    }

    private fun onTrainerData(data: TrainerData, arrivedMono: Long) {
        // The silence is judged before this packet ends it: a packet that arrives after too
        // long a silence does not undo the gap.
        val silenceSince = lastDataMono
        lastData = data
        lastDataMono = arrivedMono
        pump(silenceSince)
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

    // --------------------------------------------------------------- states

    /** Brings the ride up to now and returns it only if it is still running after that. */
    private fun runningRide(): Ride? {
        val before = ride ?: return null
        if (before.state != RideState.RUNNING) return null
        pump()
        return if (ride === before && before.state == RideState.RUNNING) before else null
    }

    private fun hold(r: Ride, reason: HoldReason) {
        if (r.state != RideState.RUNNING) return
        r.state = RideState.HOLD
        r.holdReason = reason
        dropAlerts(r)
        abandonCommand()
        event(r, Events.HOLD, "reason=$reason step=${r.stepIndex} target_w=${targetNow(r)} trainer=${trainer.state}")
    }

    private fun release(r: Ride) {
        if (trainer.state != LinkState.READY) return
        event(r, Events.RELEASE, "")
        linkCall(r, "release") { trainer.release() }
    }

    /**
     * A call into the trainer link. A link that throws is written to the recording and
     * changes nothing else: the ride goes on, or ends, as it would have.
     */
    private inline fun linkCall(r: Ride, what: String, call: () -> Unit) {
        try {
            call()
        } catch (e: Exception) {
            event(r, Events.LINK_ERROR, "call=$what error=${e.javaClass.simpleName}")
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
        pumpTimer?.cancel()
        pumpTimer = null
        abandonCommand()
        release(r)
        // Written while the recording is still open.
        dropAlerts(r)
        val sessionMs = clock.monoMs() - r.t0Mono
        // The second the ride ends in is not a whole one, so it is not missing.
        countMissed(r, sessionMs / 1000)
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

        /** Trainer and heart rate values older than this are recorded as missing. */
        const val DATA_FRESH_MS = 3_000L

        /** How long the trainer has to answer a target. */
        const val TARGET_TIMEOUT_MS = 3_000L

        /** A target is sent at most this many times. */
        const val MAX_ATTEMPTS = 2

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
