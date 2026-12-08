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
 * A heart rate monitor is optional and read-only. Losing it never stops anything: the heart
 * rate is missing until it is back.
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
    }

    var listener: Listener? = null

    private class Pending(val watts: Int) {
        var attempts = 1
    }

    private class Ride(val mode: RideMode, val log: RideLog, val t0Mono: Long) {
        val steps = ArrayList<Step>()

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

        /** The last target handed to the trainer link, acknowledged or not. */
        var lastSentW: Int? = null
        var appliedW: Int? = null
        var pending: Pending? = null
    }

    private var ride: Ride? = null
    private var pumpTimer: Cancellable? = null
    private var targetTimer: Cancellable? = null

    private var lastData: TrainerData? = null
    private var lastDataMono = Long.MIN_VALUE
    private var lastHeartRate: Int? = null
    private var lastHeartRateMono = Long.MIN_VALUE

    init {
        trainer.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) = onTrainerState(state)

            override fun onData(data: TrainerData) = onTrainerData(data)

            override fun onTargetResponse(result: ControlResult) = onTargetAnswer(result)
        }
        heartRate?.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) = onHeartRateState(state)

            override fun onHeartRate(bpm: Int) {
                lastHeartRate = bpm
                lastHeartRateMono = clock.monoMs()
            }
        }
    }

    // ------------------------------------------------------------ commands

    fun start(setup: RideSetup, log: RideLog): StartResult {
        if (ride != null) return StartResult.ALREADY_RIDING
        if (setup.problem() != null) return StartResult.INVALID_SETUP
        if (trainer.state != LinkState.READY) return StartResult.TRAINER_NOT_READY

        val r = Ride(setup.mode, log, clock.monoMs())
        var at = 0L
        for (step in setup.steps) {
            r.steps.add(step)
            r.starts.add(at)
            at += step.durationMs
        }
        r.totalMs = at
        ride = r
        event(r, Events.SESSION_START, "mode=${r.mode} steps=${r.steps.size} total_ms=${r.totalMs}")
        event(r, Events.STEP, "index=0 tag=${r.steps[0].tag}")
        pump()
        return StartResult.STARTED
    }

    /** The rider's Pause: the resistance is released and the workout clock stops. */
    fun pause(): Boolean {
        val r = runningRide() ?: return false
        r.state = RideState.PAUSED
        clearPending(r)
        r.lastSentW = null
        r.appliedW = null
        event(r, Events.PAUSE, "")
        release(r)
        pump()
        return true
    }

    /**
     * The rider's Resume, after a pause or a hold. It does nothing, and returns false, until
     * the trainer is connected: the resistance never comes back by itself.
     */
    fun resume(): Boolean {
        val r = ride ?: return false
        if (r.state != RideState.PAUSED && r.state != RideState.HOLD) return false
        if (trainer.state != LinkState.READY) {
            event(r, Events.RESUME_IGNORED, "trainer=${trainer.state}")
            return false
        }
        val now = clock.monoMs()
        event(r, Events.RESUME, "from=${r.state} reason=${r.holdReason ?: ""}")
        r.state = RideState.RUNNING
        r.holdReason = null
        // The time spent waiting is not ridden, and the trainer gets a fresh 5 s to send data.
        r.lastPumpMono = now
        r.dataGraceFromMono = now
        // Whatever the trainer held before no longer counts: the target is applied again.
        r.lastSentW = null
        pump()
        return true
    }

    /** Puts a running ride on hold because the app can no longer be trusted to run. */
    fun holdForInterruption(): Boolean {
        val r = runningRide() ?: return false
        hold(r, HoldReason.INTERRUPTED)
        pump()
        return true
    }

    /** Free mode only: the rider chose a new target. It starts a new step now. */
    fun changeTarget(step: Step): Boolean {
        if (ride?.mode != RideMode.FREE) return false
        if (RideSetup.stepProblem(RideMode.FREE, step) != null) return false
        val r = runningRide() ?: return false
        r.steps.add(step)
        r.starts.add(r.workoutMs)
        r.stepIndex = r.steps.lastIndex
        r.rampEndLogged = false
        event(r, Events.STEP, "index=${r.stepIndex} tag=${step.tag}")
        pump()
        return true
    }

    /** "End and save". */
    fun end(): Boolean = finishByRider(EndReason.USER_END)

    /** "Discard ride". */
    fun discard(): Boolean = finishByRider(EndReason.DISCARDED)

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

    // ------------------------------------------------------------ the pump

    private fun pump() {
        val r = ride
        if (r == null) {
            listener?.onUpdate()
            return
        }
        val now = clock.monoMs()
        val delta = (now - r.lastPumpMono).coerceAtLeast(0L)
        r.lastPumpMono = now

        if (r.state == RideState.RUNNING) {
            val dataAge = now - maxOf(lastDataMono, r.dataGraceFromMono)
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
            }
        }

        writeRow(r, now)
        listener?.onUpdate()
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
        // One command at a time: the next one goes out when this one is answered.
        if (r.pending == null && target != r.lastSentW) sendTarget(r, target)
    }

    private fun targetNow(r: Ride): Int =
        r.steps[r.stepIndex].targetAt(r.workoutMs - r.starts[r.stepIndex])

    /** Writes the row of this second if a new second of the session clock has started. */
    private fun writeRow(r: Ride, now: Long) {
        val slot = (now - r.t0Mono) / 1000
        if (slot <= r.lastSlot) return
        if (slot > r.lastSlot + 1) {
            // Seconds went by without a row. They are not filled in afterwards: the gap
            // stays in the recording as missing rows.
            val missed = slot - r.lastSlot - 1
            r.missedSeconds += missed
            event(r, Events.TICK_GAP, "missed=$missed first_missing_slot=${r.lastSlot + 1}")
        }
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

    /** Sets the timer for the next thing that is due: the next second, or the next step. */
    private fun schedule(r: Ride, now: Long) {
        pumpTimer?.cancel()
        var delay = 1000L - (now - r.t0Mono) % 1000L
        if (r.state == RideState.RUNNING) {
            val step = r.steps[r.stepIndex]
            val elapsed = r.workoutMs - r.starts[r.stepIndex]
            val hasEnd = r.mode == RideMode.PLAN || (step.isRamp && elapsed < step.durationMs)
            val toEnd = step.durationMs - elapsed
            if (hasEnd && toEnd in 1 until delay) delay = toEnd
        }
        pumpTimer = scheduler.schedule(delay) {
            pumpTimer = null
            pump()
        }
    }

    // ------------------------------------------------------------- targets

    /** The only place a target is sent from, and only while the ride is RUNNING. */
    private fun sendTarget(r: Ride, watts: Int) {
        r.lastSentW = watts
        event(r, Events.TARGET_WRITE, "watts=$watts")
        if (!trainer.setTargetPower(watts)) {
            event(r, Events.TARGET_FAIL, "watts=$watts reason=not_sent")
            return
        }
        r.pending = Pending(watts)
        armTargetTimer()
    }

    private fun armTargetTimer() {
        targetTimer?.cancel()
        targetTimer = scheduler.schedule(TARGET_TIMEOUT_MS) {
            targetTimer = null
            onTargetTimeout()
        }
    }

    private fun clearPending(r: Ride) {
        r.pending = null
        targetTimer?.cancel()
        targetTimer = null
    }

    private fun onTargetTimeout() {
        val r = ride ?: return
        val p = r.pending ?: return
        if (r.state == RideState.RUNNING && p.attempts < MAX_ATTEMPTS && trainer.state == LinkState.READY) {
            p.attempts++
            event(r, Events.TARGET_RETRY, "watts=${p.watts} reason=timeout")
            if (trainer.setTargetPower(p.watts)) {
                armTargetTimer()
                return
            }
        }
        r.pending = null
        event(r, Events.TARGET_FAIL, "watts=${p.watts} reason=timeout")
    }

    private fun onTargetAnswer(result: ControlResult) {
        val r = ride ?: return
        val p = r.pending
        if (p == null) {
            // An answer to a command that was given up: after a pause, a hold or a timeout.
            // It changes nothing.
            event(r, Events.TARGET_RESPONSE_UNEXPECTED, "result=$result")
            return
        }
        when {
            result == ControlResult.SUCCESS -> {
                clearPending(r)
                r.appliedW = p.watts
                event(r, Events.TARGET_ACK, "watts=${p.watts} attempts=${p.attempts}")
            }
            result == ControlResult.NOT_PERMITTED && p.attempts < MAX_ATTEMPTS -> {
                p.attempts++
                event(r, Events.TARGET_RETRY, "watts=${p.watts} reason=not_permitted")
                trainer.requestControl()
                if (trainer.setTargetPower(p.watts)) {
                    armTargetTimer()
                } else {
                    clearPending(r)
                    event(r, Events.TARGET_FAIL, "watts=${p.watts} reason=not_sent")
                }
            }
            else -> {
                // Refused. The same target is not sent again; the next different one is.
                clearPending(r)
                event(r, Events.TARGET_FAIL, "watts=${p.watts} result=$result")
            }
        }
        pump()
    }

    // ---------------------------------------------------------------- links

    private fun onTrainerState(state: LinkState) {
        if (state != LinkState.READY) lastData = null
        val r = ride
        if (r != null) {
            event(r, Events.LINK, "state=$state")
            if (state != LinkState.READY) {
                // Whatever the trainer held is gone with the connection.
                r.appliedW = null
                clearPending(r)
                hold(r, HoldReason.TRAINER_DISCONNECTED)
            }
        }
        pump()
    }

    private fun onTrainerData(data: TrainerData) {
        lastData = data
        lastDataMono = clock.monoMs()
        pump()
    }

    private fun onHeartRateState(state: LinkState) {
        // Recorded only. The heart rate controls nothing, so its state never changes the ride.
        if (state != LinkState.READY) lastHeartRate = null
        val r = ride
        if (r != null) event(r, Events.HR_LINK, "state=$state")
        listener?.onUpdate()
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
        clearPending(r)
        event(r, Events.HOLD, "reason=$reason step=${r.stepIndex} target_w=${targetNow(r)} trainer=${trainer.state}")
    }

    private fun release(r: Ride) {
        if (trainer.state != LinkState.READY) return
        event(r, Events.RELEASE, "")
        trainer.release()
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
        pumpTimer?.cancel()
        pumpTimer = null
        clearPending(r)
        release(r)
        val sessionMs = clock.monoMs() - r.t0Mono
        event(
            r, Events.SESSION_END,
            "reason=$reason workout_ms=${r.workoutMs} rows=${r.rows} missed_seconds=${r.missedSeconds}",
        )
        ride = null
        try {
            r.log.close(reason)
        } catch (e: Exception) {
            r.logErrors++
        }
        listener?.onRideEnded(
            RideResult(reason, r.mode, sessionMs, r.workoutMs, r.rows, r.missedSeconds, r.logErrors),
        )
        listener?.onUpdate()
    }

    private fun event(r: Ride, type: String, detail: String) {
        try {
            r.log.event(RideEvent(clock.wallMs(), clock.monoMs() - r.t0Mono, r.workoutMs, type, detail))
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
    }
}
