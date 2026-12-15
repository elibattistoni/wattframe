package org.wattframe.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.sim.SimulatedTrainer

class SessionEngineTest {

    // ---------------------------------------------------------------- start

    @Test
    fun `a ride does not start without a connected trainer`() {
        val b = Bench()
        b.trainer.disconnect()
        assertEquals(StartResult.TRAINER_NOT_READY, b.startPlan(steady(60, 100)))
        assertEquals(RideState.NONE, b.snap.state)
    }

    @Test
    fun `a ride does not start with steps that cannot be ridden`() {
        val b = Bench()
        assertEquals(StartResult.INVALID_SETUP, b.startPlan())
        assertEquals(StartResult.INVALID_SETUP, b.startPlan(steady(0, 100)))
        assertEquals(StartResult.INVALID_SETUP, b.startPlan(steady(60, Step.MAX_TARGET_W + 1)))
        assertEquals(StartResult.INVALID_SETUP, b.startPlan(steady(60, -1)))
        assertTrue(b.trainer.targetsReceived.isEmpty())
    }

    @Test
    fun `a second ride does not start while one is running`() {
        val b = Bench()
        assertEquals(StartResult.STARTED, b.startPlan(steady(60, 100)))
        assertEquals(StartResult.ALREADY_RIDING, b.startPlan(steady(60, 150)))
        assertEquals(listOf(100), b.trainer.targetsReceived)
    }

    // ------------------------------------------------------------ plan mode

    @Test
    fun `a planned workout runs from start to end and ends by itself`() {
        val b = Bench()
        b.startPlan(steady(60, 100, "a"), steady(60, 150, "b"), steady(60, 120, "c"))
        b.time.advance(180_000)

        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(1, b.ended.size)
        assertEquals(EndReason.COMPLETE, b.ended[0].reason)
        assertEquals(180_000, b.ended[0].workoutMs)
        assertEquals(EndReason.COMPLETE, b.log.closed)
        // Each target once, in order, and the resistance released at the end.
        assertEquals(listOf(100, 150, 120), b.trainer.targetsReceived)
        assertEquals(1, b.trainer.releases)
        // One row for every second, none missing.
        assertEquals((0L until 180L).toList(), b.log.rows.map { it.slot })
        assertEquals(0, b.ended[0].missedSeconds)
    }

    @Test
    fun `the trainer's answer makes a target the applied one`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        assertEquals(100, b.snap.targetW)
        assertNull(b.snap.appliedW)
        b.time.advance(200)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a step that ends between two seconds changes on time`() {
        val b = Bench()
        b.startPlan(Step(2_500, 100, 100), Step(2_500, 150, 150))
        b.time.advance(2_499)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        b.time.advance(1)
        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
        assertEquals(2_500, b.log.eventsOf(Events.STEP).last().workoutMs)
    }

    @Test
    fun `a ramp in a planned workout raises the target second by second`() {
        val b = Bench()
        b.startPlan(Step(10_000, 100, 200), steady(60, 200))
        b.time.advance(5_000)
        assertEquals(150, b.snap.targetW)
        b.time.advance(5_200)
        assertEquals(200, b.snap.targetW)
        val sent = b.trainer.targetsReceived
        assertEquals(100, sent.first())
        assertEquals(200, sent.last())
        assertEquals(sent.sorted(), sent)
        assertEquals(sent.distinct(), sent)
    }

    @Test
    fun `the first row has no power, because none was measured yet`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        assertNull(b.log.rows[0].powerW)
        assertNull(b.log.rows[0].cadenceRpm)
        assertNull(b.log.rows[0].heartRateBpm)
        assertNotNull(b.log.rows[1].powerW)
        // The first heart rate arrives just after the row of second 1 was written.
        assertNull(b.log.rows[1].heartRateBpm)
        assertNotNull(b.log.rows[2].heartRateBpm)
    }

    // ----------------------------------------------------- pause and resume

    @Test
    fun `pause releases the resistance and stops the workout clock, not the recording`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(10_000)
        assertTrue(b.engine.pause())

        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(1, b.trainer.releases)
        assertNull(b.snap.appliedW)

        b.time.advance(30_000)
        assertEquals(10_000, b.snap.workoutMs)
        assertEquals(40_000, b.snap.sessionMs)
        assertEquals(RideState.PAUSED, b.log.rows.last().state)
        assertEquals(40, b.log.rows.last().slot)
        // Nothing was sent while paused.
        assertEquals(listOf(100), b.trainer.targetsReceived)
    }

    @Test
    fun `resume applies the target again and the workout continues where it stopped`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(10_000)
        b.engine.pause()
        b.time.advance(30_000)

        assertTrue(b.engine.resume())
        assertEquals(RideState.RUNNING, b.snap.state)
        b.time.advance(200)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
        b.time.advance(800)
        assertEquals(11_000, b.snap.workoutMs)
    }

    @Test
    fun `pause and resume do nothing when they do not apply`() {
        val b = Bench()
        assertFalse(b.engine.pause())
        assertFalse(b.engine.resume())
        b.startPlan(steady(60, 100))
        assertFalse(b.engine.resume())
        b.engine.pause()
        assertFalse(b.engine.pause())
        assertEquals(1, b.trainer.releases)
    }

    @Test
    fun `an answer that arrives after a pause changes nothing`() {
        val b = Bench()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.pause()
        b.time.advance(1_000)

        assertEquals(1, b.log.eventsOf(Events.TARGET_RESPONSE_UNEXPECTED).size)
        assertNull(b.snap.appliedW)
        assertEquals(RideState.PAUSED, b.snap.state)
        // The release came after the target, so the trainer holds nothing.
        assertNull(b.trainer.targetW)
    }

    // ------------------------------------------------------------- the gaps

    @Test
    fun `a lost trainer puts the ride on hold, and only Resume continues it`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(10_000)
        b.trainer.disconnect()

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        assertNull(b.snap.appliedW)
        assertNull(b.snap.powerW)

        // Resume does nothing until the trainer is back.
        assertFalse(b.engine.resume())
        assertEquals(1, b.log.eventsOf(Events.RESUME_IGNORED).size)

        b.time.advance(20_000)
        assertNull(b.log.rows.last().powerW)
        assertNull(b.log.rows.last().cadenceRpm)
        assertNotNull(b.log.rows.last().heartRateBpm)

        // The trainer comes back by itself: still on hold, and nothing is sent to it.
        b.trainer.reconnect()
        b.time.advance(20_000)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(10_000, b.snap.workoutMs)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertNotNull(b.snap.powerW)

        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertNull(b.snap.holdReason)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
        // The 50 seconds since Start were recorded, on hold or not.
        assertEquals((0L..50L).toList(), b.log.rows.map { it.slot })
    }

    @Test
    fun `a trainer that goes silent for more than 5 seconds puts the ride on hold`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)
        b.trainer.silent = true

        b.time.advance(5_000)
        assertEquals(RideState.RUNNING, b.snap.state)
        b.time.advance(1_000)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_SILENT, b.snap.holdReason)
        assertEquals(15_000, b.snap.workoutMs)
        // Values older than 3 seconds are missing, not repeated.
        assertNull(b.log.rows.last().powerW)
    }

    @Test
    fun `an engine that did not run for more than 3 seconds puts the ride on hold`() {
        val b = Bench()
        b.startPlan(steady(10, 100), steady(10, 150), steady(60, 200))
        b.time.advance(9_000)
        // Android stops the process for 14 seconds, across two step changes.
        b.time.freeze(14_000)
        b.time.runDue()

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.INTERRUPTED, b.snap.holdReason)
        // That time was not ridden, and no later target was sent.
        assertEquals(9_000, b.snap.workoutMs)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        // The seconds without a row stay missing.
        assertEquals(13, b.snap.missedSeconds)
        assertEquals(1, b.log.eventsOf(Events.TICK_GAP).size)

        // Resume applies the target of 9 seconds in; the step change follows one second later.
        assertTrue(b.engine.resume())
        b.time.advance(1_000)
        assertEquals(10_000, b.snap.workoutMs)
        assertEquals(listOf(100, 100, 150), b.trainer.targetsReceived)
    }

    @Test
    fun `a late wake sends only the target that is due now`() {
        val b = Bench()
        b.startPlan(steady(1, 100), steady(1, 150), steady(1, 200), steady(60, 250))
        b.time.advance(200)
        // 2.5 seconds late: under the limit, so the time counts, but two steps went by.
        b.time.freeze(2_500)
        b.time.runDue()

        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(2_700, b.snap.workoutMs)
        assertEquals(2, b.snap.stepIndex)
        assertEquals(listOf(100, 200), b.trainer.targetsReceived)
    }

    @Test
    fun `the app can put a running ride on hold`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(5_000)
        assertTrue(b.engine.holdForInterruption())
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.INTERRUPTED, b.snap.holdReason)
        b.time.advance(120_000)
        assertEquals(5_000, b.snap.workoutMs)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(1, b.trainer.releases)
        assertFalse(b.engine.holdForInterruption())
    }

    // ------------------------------------------- what a hold does to the resistance

    @Test
    fun `a hold after an interruption releases the resistance, as Pause does`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(5_000)
        assertEquals(100, b.snap.appliedW)
        assertTrue(b.engine.holdForInterruption())

        assertEquals(1, b.trainer.releases)
        // The trainer no longer holds the target: nothing claims it does.
        assertNull(b.snap.appliedW)
        assertEquals(100, b.snap.targetW)
        val events = b.log.events.map { it.type }
        assertTrue(events.indexOf(Events.HOLD) < events.indexOf(Events.RELEASE))
    }

    @Test
    fun `a hold after the engine did not run releases the resistance`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        b.time.freeze(4_000)
        b.time.runDue()

        assertEquals(HoldReason.INTERRUPTED, b.snap.holdReason)
        assertEquals(1, b.trainer.releases)
        assertNull(b.snap.appliedW)
    }

    @Test
    fun `a hold after the trainer went silent releases the resistance`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)
        b.trainer.silent = true
        b.time.advance(6_000)

        assertEquals(HoldReason.TRAINER_SILENT, b.snap.holdReason)
        assertEquals(1, b.trainer.releases)
        assertNull(b.snap.appliedW)
        // Released once: the hold sends nothing more, however long it lasts.
        b.time.advance(60_000)
        assertEquals(1, b.trainer.releases)
        assertEquals(listOf(100), b.trainer.targetsReceived)
    }

    @Test
    fun `a hold after the trainer was lost sends nothing to it, also once it is back`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        b.trainer.disconnect()
        b.trainer.reconnect()
        b.time.advance(10_000)

        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        assertEquals(0, b.trainer.releases)
    }

    @Test
    fun `a hold for lost control does not release a trainer another app may control`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        b.trainer.loseControl()

        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertEquals(0, b.trainer.releases)
    }

    @Test
    fun `Resume after a hold that released the trainer asks for control, then applies the target`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(5_000)
        b.engine.holdForInterruption()
        assertFalse(b.trainer.hasControl)

        assertTrue(b.engine.resume())
        assertEquals(1, b.trainer.controlRequests)
        b.time.advance(200)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
        assertEquals(5_000, b.log.eventsOf(Events.RESUME).single().workoutMs)
    }

    @Test
    fun `a lost heart rate monitor never stops the ride`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)
        assertNotNull(b.log.rows.last().heartRateBpm)
        b.heartRate.disconnect()
        assertNull(b.snap.heartRateBpm)

        b.time.advance(10_000)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(20_000, b.snap.workoutMs)
        assertNull(b.log.rows.last().heartRateBpm)
        assertNotNull(b.log.rows.last().powerW)
        assertEquals(LinkState.RECONNECTING, b.snap.heartRate)
    }

    @Test
    fun `the heart rate monitor is told once when a ride begins and once when it ends, however it ends`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        val heartRate = ManualHeartRate()
        val engine = SessionEngine(time, time, trainer, heartRate)
        trainer.connect()
        val plan = RideSetup(RideMode.PLAN, listOf(steady(60, 100)))

        // "End and save", after a pause and a hold: neither is the end of the ride.
        engine.start(plan, MemoryLog())
        time.advance(5_000)
        engine.pause()
        engine.resume()
        time.advance(5_000)
        engine.holdForInterruption()
        engine.resume()
        time.advance(5_000)
        assertEquals(listOf(true), heartRate.rideActive)
        engine.end()
        assertEquals(listOf(true, false), heartRate.rideActive)

        // "Discard ride".
        engine.start(RideSetup(RideMode.FREE, listOf(steady(60, 100))), MemoryLog())
        engine.discard()
        assertEquals(listOf(true, false, true, false), heartRate.rideActive)

        // A plan that completes by itself.
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(30, 100))), MemoryLog())
        time.advance(31_000)
        assertEquals(RideState.NONE, engine.snapshot().state)
        assertEquals(listOf(true, false, true, false, true, false), heartRate.rideActive)

        // Nothing more without a ride.
        assertFalse(engine.end())
        time.advance(60_000)
        assertEquals(6, heartRate.rideActive.size)
    }

    @Test
    fun `a ride that waits for control is not a ride for the heart rate monitor yet`() {
        val time = VirtualTime()
        val trainer = ScriptedLink().apply { hasControl = false }
        val heartRate = ManualHeartRate()
        val engine = SessionEngine(time, time, trainer, heartRate)
        val plan = RideSetup(RideMode.PLAN, listOf(steady(60, 100)))

        // Refused, then cancelled: no ride, no signal.
        assertEquals(StartResult.STARTING, engine.start(plan, MemoryLog()))
        trainer.answerControl(ControlResult.REJECTED)
        time.advance(1)
        assertEquals(StartResult.STARTING, engine.start(plan, MemoryLog()))
        assertTrue(engine.cancelStart())
        // A grant that arrives after the cancel begins no ride either.
        trainer.answerControl(ControlResult.SUCCESS)
        time.advance(1)
        assertEquals(RideState.NONE, engine.snapshot().state)
        assertEquals(emptyList(), heartRate.rideActive)

        // Granted: the ride begins, and only then.
        assertEquals(StartResult.STARTING, engine.start(plan, MemoryLog()))
        assertEquals(emptyList(), heartRate.rideActive)
        trainer.answerControl(ControlResult.SUCCESS)
        assertEquals(listOf(true), heartRate.rideActive)
    }

    @Test
    fun `a heart rate older than 3 s is missing, and comes back without Resume`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        val heartRate = ManualHeartRate()
        val engine = SessionEngine(time, time, trainer, heartRate)
        val log = MemoryLog()
        trainer.connect()
        heartRate.ready()
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(120, 150))), log)

        // A strap that sends every second.
        repeat(10) {
            heartRate.beat(120)
            time.advance(1_000)
        }
        assertEquals(120, log.rows.last().heartRateBpm)

        // It goes quiet without dropping the connection: missing after 3 s, nothing else.
        time.advance(3_500)
        assertNull(engine.snapshot().heartRateBpm)
        assertNull(log.rows.last().heartRateBpm)
        assertEquals(LinkState.READY, engine.snapshot().heartRate)
        time.advance(10_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        // The workout clock moved on with the trainer's packets (the snapshot shows it as of the last one).
        assertEquals(23_000, engine.snapshot().workoutMs)
        assertEquals(150, log.rows.last().targetW)
        assertNotNull(log.rows.last().powerW)

        // Back: the next row has it, without Resume.
        heartRate.beat(131)
        time.advance(1_000)
        assertEquals(131, log.rows.last().heartRateBpm)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(0, log.eventsOf(Events.RESUME).size)
        // The seconds without a heart rate stay empty in the recording; none is filled in.
        assertEquals(11, log.rows.count { it.heartRateBpm == null && it.slot >= 13 })
    }

    @Test
    fun `a heart rate link that throws on the ride signal changes nothing else`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        val heartRate = ManualHeartRate().apply { failRideSignal = true }
        val engine = SessionEngine(time, time, trainer, heartRate)
        val log = MemoryLog()
        trainer.connect()
        assertEquals(StartResult.STARTED, engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 100))), log))
        time.advance(5_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertTrue(engine.end())
        assertEquals(EndReason.USER_END, log.result?.reason)
        assertEquals(
            listOf("link=heart_rate call=ride_active error=IllegalStateException", "link=heart_rate call=ride_inactive error=IllegalStateException"),
            log.eventsOf(Events.LINK_ERROR).map { it.detail },
        )
    }

    // -------------------------------------------------------------- packets

    @Test
    fun `the same packet delivered several times changes nothing`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        val rows = b.log.rows.size
        val workoutMs = b.snap.workoutMs
        val sent = b.trainer.targetsReceived.toList()

        repeat(3) { b.trainer.listener!!.onData(TrainerData(123, 90.0)) }

        assertEquals(rows, b.log.rows.size)
        assertEquals(workoutMs, b.snap.workoutMs)
        assertEquals(sent, b.trainer.targetsReceived)
        assertEquals(RideState.RUNNING, b.snap.state)
    }

    @Test
    fun `packets alone keep the ride moving when the timer is late`() {
        val b = Bench()
        b.startPlan(steady(2, 100), steady(60, 150))
        b.time.advance(200)
        // No scheduled task runs for a while; only packets arrive, one a second.
        for (i in 1..4) {
            b.time.freeze(1_000)
            b.trainer.listener!!.onData(TrainerData(100, 90.0))
        }
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(4_200, b.snap.workoutMs)
        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
        assertEquals(0, b.snap.missedSeconds)
    }

    // ------------------------------------------------------------- commands

    @Test
    fun `a rejected target is not sent again, and the next one is`() {
        val b = Bench()
        b.startPlan(steady(10, 100), steady(10, 150), steady(10, 180))
        b.time.advance(9_900)
        b.trainer.answerNextWith(ControlResult.REJECTED)
        b.time.advance(5_000)

        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
        assertEquals(1, b.log.eventsOf(Events.TARGET_FAIL).size)
        // The app does not pretend: what applies is still the last confirmed target.
        assertEquals(100, b.snap.appliedW)
        assertEquals(150, b.snap.targetW)
        assertEquals(RideState.RUNNING, b.snap.state)

        b.time.advance(5_400)
        assertEquals(listOf(100, 150, 180), b.trainer.targetsReceived)
        assertEquals(180, b.snap.appliedW)
    }

    @Test
    fun `a trainer that says the app has no control holds the ride, and only Resume asks for it`() {
        val b = Bench()
        b.trainer.answerNextWith(ControlResult.NOT_PERMITTED)
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertNull(b.snap.appliedW)
        assertEquals(0, b.trainer.controlRequests)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        // The recording goes on.
        assertEquals(6, b.log.rows.size)

        assertTrue(b.engine.resume())
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a target without an answer drops the connection and holds the ride, without a retry`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(2_900)
        assertEquals(RideState.RUNNING, b.snap.state)
        b.time.advance(100)

        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(listOf(true), b.trainer.invalidations)
        assertEquals(LinkState.RECONNECTING, b.trainer.state)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        assertNull(b.snap.appliedW)
        assertEquals(1, b.log.eventsOf(Events.TARGET_TIMEOUT).size)
        assertEquals(listOf("reconnect=true"), b.log.eventsOf(Events.LINK_INVALIDATE).map { it.detail })

        // Resume waits for a fresh connection; then it applies the target that is due.
        assertFalse(b.engine.resume())
        b.trainer.reconnect()
        b.time.advance(10_000)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `an answer that arrives after its 3 second timeout never confirms a target`() {
        val b = Bench()
        b.trainer.ackDelayMs = 4_000
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)

        // The connection the target went out on was dropped at 3 s: its answer never came.
        assertEquals(RideState.HOLD, b.snap.state)
        assertNull(b.snap.appliedW)
        assertTrue(b.log.eventsOf(Events.TARGET_ACK).isEmpty())
        assertTrue(b.log.rows.all { it.appliedW == null })

        b.trainer.ackDelayMs = 100
        b.trainer.reconnect()
        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(100, b.snap.appliedW)
        assertEquals(listOf("watts=100"), b.log.eventsOf(Events.TARGET_ACK).map { it.detail })
    }

    // ------------------------------------------------------------ free mode

    @Test
    fun `a free ride's ramp ends and holds its last power`() {
        val b = Bench()
        b.startFree(Step(10_000, 100, 160, "warm-up"))
        b.time.advance(5_000)
        assertEquals(130, b.snap.targetW)
        assertEquals(5_000L, b.snap.stepRemainingMs)
        assertNull(b.snap.totalMs)

        b.time.advance(10_000)
        assertEquals(160, b.snap.targetW)
        assertNull(b.snap.stepRemainingMs)
        assertEquals(1, b.log.eventsOf(Events.RAMP_END).size)

        // It never ends and never steps up by itself.
        b.time.advance(600_000)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(160, b.trainer.targetsReceived.max())
        assertEquals(160, b.snap.appliedW)
        assertEquals(1, b.log.eventsOf(Events.RAMP_END).size)
        assertTrue(b.ended.isEmpty())
    }

    @Test
    fun `in a free ride the rider's new target starts a new step`() {
        val b = Bench()
        b.startFree(steady(0, 150, "Z2"))
        b.time.advance(30_000)
        assertTrue(b.engine.changeTarget(steady(0, 200, "Z4")))
        b.time.advance(1_000)

        assertEquals(200, b.snap.targetW)
        assertEquals(200, b.snap.appliedW)
        assertEquals(1, b.snap.stepIndex)
        assertEquals(2, b.snap.stepCount)
        assertEquals("Z4", b.snap.stepTag)
        assertEquals(1_000, b.snap.stepElapsedMs)
        assertEquals(31_000, b.snap.workoutMs)
        assertEquals(listOf(150, 200), b.trainer.targetsReceived)
    }

    @Test
    fun `a new target is refused in a planned workout, while paused, and when it is not valid`() {
        val plan = Bench()
        plan.startPlan(steady(60, 100))
        assertFalse(plan.engine.changeTarget(steady(0, 200)))

        val free = Bench()
        assertFalse(free.engine.changeTarget(steady(0, 200)))
        free.startFree(steady(0, 150))
        assertFalse(free.engine.changeTarget(steady(0, Step.MAX_TARGET_W + 1)))
        assertFalse(free.engine.changeTarget(Step(0, 100, 200)))
        free.engine.pause()
        assertFalse(free.engine.changeTarget(steady(0, 200)))
        assertEquals(listOf(150), free.trainer.targetsReceived)
    }

    // ------------------------------------------------------------------ end

    @Test
    fun `End and save closes the ride, releases the resistance, and a new ride can start`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_500)
        assertTrue(b.engine.end())

        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(EndReason.USER_END, b.ended.single().reason)
        assertEquals(5_500, b.ended.single().workoutMs)
        assertEquals(EndReason.USER_END, b.log.closed)
        assertEquals(1, b.trainer.releases)
        assertFalse(b.engine.end())

        // Nothing of the old ride runs on.
        val rows = b.log.rows.size
        b.time.advance(10_000)
        assertEquals(rows, b.log.rows.size)
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 120))), MemoryLog()))
    }

    @Test
    fun `Discard ride ends the ride as discarded, also from a pause`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        b.engine.pause()
        b.time.advance(5_000)
        assertTrue(b.engine.discard())
        assertEquals(EndReason.DISCARDED, b.ended.single().reason)
        assertEquals(5_000, b.ended.single().workoutMs)
        assertEquals(EndReason.DISCARDED, b.log.closed)
    }

    @Test
    fun `a row that cannot be written is counted and the ride goes on`() {
        val b = Bench()
        b.log.failingSlots = 3L..5L
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)

        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(3, b.snap.logErrors)
        assertEquals(10_000, b.snap.workoutMs)
        assertEquals(listOf(0L, 1L, 2L, 6L, 7L, 8L, 9L, 10L), b.log.rows.map { it.slot })
        assertEquals(3, b.log.eventsOf(Events.LOG_ERROR).size)
    }

    @Test
    fun `the listener hears about every change`() {
        val b = Bench()
        val before = b.updates
        b.startPlan(steady(60, 100))
        assertTrue(b.updates > before)
        val running = b.updates
        b.time.advance(3_000)
        assertTrue(b.updates >= running + 3)
    }

    // ------------------------------------------- one command at a time

    @Test
    fun `the late answer to a command given up by a pause does not confirm the next one`() {
        val b = Bench()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.pause()
        b.trainer.answerNextWith(ControlResult.REJECTED)
        assertTrue(b.engine.resume())

        // The first command is not answered yet, so the target is not sent again yet.
        b.time.advance(300)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        // Its answer arrives at 500 ms and changes nothing; then the target goes out.
        b.time.advance(200)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertNull(b.snap.appliedW)
        // The trainer refuses it: the app does not claim a target the trainer does not hold.
        b.time.advance(600)
        assertNull(b.snap.appliedW)
        assertNull(b.trainer.targetW)
        assertEquals(1, b.log.eventsOf(Events.TARGET_FAIL).size)
        assertEquals(RideState.RUNNING, b.snap.state)
    }

    @Test
    fun `a target given up by a pause and never answered drops the connection, and the ride stays paused`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.pause()
        b.time.advance(3_000)

        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(listOf(true), b.trainer.invalidations)
        assertEquals(listOf("watts=100 abandoned=true"), b.log.eventsOf(Events.TARGET_TIMEOUT).map { it.detail })
        assertFalse(b.engine.resume())

        b.trainer.reconnect()
        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `after a quick Pause and Resume the next target waits, and a target never answered holds the ride`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.pause()
        assertTrue(b.engine.resume())

        b.time.advance(2_800)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertNull(b.snap.appliedW)
        b.time.advance(300)
        // No retry: the connection is dropped and the running ride goes on hold.
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        assertNull(b.snap.appliedW)
    }

    @Test
    fun `a target given up by End and never answered drops the connection for good`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.end()
        b.time.advance(3_000)

        assertEquals(listOf(false), b.trainer.invalidations)
        assertEquals(LinkState.IDLE, b.trainer.state)
        b.time.advance(60_000)
        assertEquals(LinkState.IDLE, b.trainer.state)
        assertEquals(StartResult.TRAINER_NOT_READY, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), MemoryLog()))

        // The rider connects again: a new ride starts as usual.
        b.trainer.connect()
        val second = MemoryLog()
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), second))
        b.time.advance(200)
        assertEquals(150, b.snap.appliedW)
    }

    @Test
    fun `a new ride is held when the last ride's target was never answered`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.end()
        val second = MemoryLog()
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), second))
        b.time.advance(3_000)

        // The new ride's first target never went out on that connection.
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(listOf(true), b.trainer.invalidations)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        assertEquals(1, second.eventsOf(Events.TARGET_TIMEOUT).size)

        b.trainer.reconnect()
        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
        assertEquals(150, b.snap.appliedW)
    }

    @Test
    fun `a new ride's first target waits for the answer to the last ride's command`() {
        val b = Bench()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.engine.end()
        b.trainer.answerNextWith(ControlResult.REJECTED)
        val second = MemoryLog()
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), second))

        assertEquals(listOf(100), b.trainer.targetsReceived)
        b.time.advance(500)
        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
        b.time.advance(600)
        // The old ride's answer did not confirm the new ride's target.
        assertNull(b.snap.appliedW)
        assertEquals(150, b.snap.targetW)
        assertEquals(1, second.eventsOf(Events.TARGET_FAIL).size)
    }

    @Test
    fun `a target is not sent again after the engine did not run`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 200))
        b.time.advance(2_500)
        // The answer's 3 seconds run out while the process is stopped for 4.
        b.time.freeze(4_000)
        b.time.runDue()

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.INTERRUPTED, b.snap.holdReason)
        assertEquals(listOf(200), b.trainer.targetsReceived)
        // The answer's time ran out as well: its connection is dropped all the same.
        assertEquals(listOf(true), b.trainer.invalidations)
    }

    // ------------------------------------------------ more about the gaps

    @Test
    fun `a packet that arrives after more than 5 seconds of silence does not undo the gap`() {
        val b = Bench()
        b.trainer.silent = true
        b.startPlan(steady(60, 100))
        b.time.advance(5_000)
        assertEquals(RideState.RUNNING, b.snap.state)

        // Between two timer ticks, 5.5 seconds after the start, the first packet arrives.
        b.time.advance(500)
        b.trainer.listener!!.onData(TrainerData(100, 90.0))

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_SILENT, b.snap.holdReason)
        assertEquals(5_000, b.snap.workoutMs)
        // What it measured is shown all the same.
        assertEquals(100, b.snap.powerW)
    }

    @Test
    fun `seconds without a row are counted when a workout completes late`() {
        val b = Bench()
        b.startPlan(steady(3, 100))
        b.time.advance(1_500)
        b.time.freeze(2_000)
        b.time.runDue()

        assertEquals(EndReason.COMPLETE, b.ended.single().reason)
        assertEquals(listOf(0L, 1L), b.log.rows.map { it.slot })
        // Second 2 has no row. Second 3 had only begun, so it is not missing.
        assertEquals(1, b.ended.single().missedSeconds)
        assertEquals(1, b.log.eventsOf(Events.TICK_GAP).size)
    }

    @Test
    fun `seconds without a row are counted when a paused ride is ended late`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(5_500)
        b.engine.pause()
        b.time.freeze(4_000)
        assertTrue(b.engine.end())

        assertEquals(5L, b.log.rows.last().slot)
        assertEquals(3, b.ended.single().missedSeconds)
    }

    // ------------------------------------------ a listener that calls back

    @Test
    fun `a listener may pause the ride from inside an update`() {
        val b = Bench()
        var inside = false
        var nested = false
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                if (inside) nested = true
                inside = true
                if (b.engine.snapshot().state == RideState.RUNNING) b.engine.pause()
                inside = false
            }

            override fun onRideEnded(result: RideResult) = Unit
        }

        assertEquals(StartResult.STARTED, b.startPlan(steady(60, 100)))
        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(1, b.trainer.releases)
        assertFalse(nested)
    }

    @Test
    fun `a ride started from inside an update keeps its own timer`() {
        val b = Bench()
        b.trainer.silent = true
        var restarted = false
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                if (!restarted && b.engine.snapshot().sessionMs >= 1_000) {
                    restarted = true
                    b.engine.end()
                    b.engine.start(RideSetup(RideMode.PLAN, listOf(Step(250, 100, 100), steady(60, 150))), MemoryLog())
                }
            }

            override fun onRideEnded(result: RideResult) = Unit
        }
        b.startPlan(steady(60, 100))
        b.time.advance(1_000)
        assertTrue(restarted)

        // The new ride's first step ends 250 ms in, between two seconds.
        b.time.advance(300)
        assertEquals(1, b.snap.stepIndex)
        assertEquals(2, b.snap.stepCount)
    }

    @Test
    fun `nothing runs on after a ride was ended from inside an update`() {
        val b = Bench()
        // No packets of any kind: only the ride's own timer could still tell the listener.
        b.trainer.silent = true
        b.heartRate.disconnect()
        var updates = 0
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                updates++
                if (b.engine.snapshot().sessionMs >= 1_000) b.engine.end()
            }

            override fun onRideEnded(result: RideResult) = Unit
        }
        b.startPlan(steady(60, 100))
        b.time.advance(1_000)
        assertEquals(RideState.NONE, b.snap.state)

        val after = updates
        b.time.advance(10_000)
        assertEquals(after, updates)
    }

    @Test
    fun `the listener hears that a ride ended before it hears the update`() {
        val b = Bench()
        val heard = ArrayList<String>()
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                heard.add("update:${b.engine.snapshot().state}")
            }

            override fun onRideEnded(result: RideResult) {
                heard.add("ended:${result.reason}")
            }
        }
        b.startPlan(steady(60, 100))
        heard.clear()
        b.engine.end()
        assertEquals(listOf("ended:USER_END", "update:NONE"), heard)
    }

    // ------------------------------------------- a recording that fails

    @Test
    fun `an event that cannot be written is counted and the ride goes on`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(1_000)
        assertEquals(0, b.snap.logErrors)

        b.log.failEvents = true
        assertTrue(b.engine.pause())
        // The pause and the release could not be written.
        assertEquals(2, b.snap.logErrors)
        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(1, b.trainer.releases)
    }

    @Test
    fun `a recording that cannot be closed still ends the ride, once`() {
        val b = Bench()
        b.log.failClose = true
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        assertTrue(b.engine.end())

        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(1, b.ended.size)
        assertEquals(EndReason.USER_END, b.ended[0].reason)
        assertEquals(1, b.ended[0].logErrors)
    }

    @Test
    fun `the steps are handed to the recording, and one that cannot be written is counted`() {
        val b = Bench()
        b.startFree(steady(0, 100, "Z2"))
        b.time.advance(2_000)
        b.log.failSteps = true
        assertTrue(b.engine.changeTarget(steady(0, 150, "Z3")))
        b.time.advance(2_000)

        assertEquals(listOf(0L to steady(0, 100, "Z2")), b.log.steps)
        assertEquals(1, b.snap.logErrors)
        assertEquals(listOf("step=1"), b.log.eventsOf(Events.LOG_ERROR).map { it.detail })
        // The ride goes on with the step that could not be written.
        assertEquals(150, b.snap.targetW)
        assertEquals(RideState.RUNNING, b.snap.state)
    }

    @Test
    fun `the time the start records take is not ridden`() {
        val b = Bench()
        // Each step takes 400 ms to write: ten of them take longer than a stall.
        val slow = object : RideLog by b.log {
            override fun step(index: Int, startMs: Long, step: Step) {
                b.time.freeze(400)
                b.log.step(index, startMs, step)
            }
        }
        val steps = listOf(steady(1, 111)) + List(9) { steady(60, 200) }
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, steps), slow))

        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(0L, b.snap.workoutMs)
        assertEquals(0, b.snap.stepIndex)
        assertEquals(listOf(111), b.trainer.targetsReceived.take(1))
    }

    @Test
    fun `the start records are stamped at the start of the session, so its timeline never runs back`() {
        val b = Bench()
        val slow = object : RideLog by b.log {
            override fun step(index: Int, startMs: Long, step: Step) {
                b.time.freeze(400)
                b.log.step(index, startMs, step)
            }
        }
        val steps = listOf(steady(1, 111)) + List(9) { steady(60, 200) }
        assertEquals(StartResult.STARTED, b.engine.start(RideSetup(RideMode.PLAN, steps), slow))
        b.time.advance(5_000)

        val times = b.log.events.map { it.sessionMs }
        assertEquals(times.sorted(), times)
        assertEquals(listOf(0L, 0L), b.log.events.take(2).map { it.sessionMs })
        assertEquals(listOf(Events.SESSION_START, Events.STEP), b.log.events.take(2).map { it.type })
    }

    // ---------------------------------------------------- review round 2

    @Test
    fun `a target the rider goes back to waits while the one between has no answer`() {
        val b = Bench()
        b.startFree(steady(0, 100))
        b.time.advance(200)
        assertEquals(100, b.snap.appliedW)

        // 200 W reaches the trainer, but its answer is lost. The rider goes back to 100 W.
        b.trainer.dropNextAnswer()
        b.engine.changeTarget(steady(0, 200))
        b.time.advance(1_000)
        // Applied is what the trainer last confirmed, never the target that waits.
        assertEquals(100, b.snap.appliedW)
        b.engine.changeTarget(steady(0, 100))
        b.time.advance(2_000)

        // 100 W was never sent, and nothing is shown as confirmed.
        assertEquals(listOf(100, 200), b.trainer.targetsReceived)
        assertEquals(RideState.HOLD, b.snap.state)
        assertNull(b.snap.appliedW)

        b.trainer.reconnect()
        assertTrue(b.engine.resume())
        b.time.advance(200)
        assertEquals(listOf(100, 200, 100), b.trainer.targetsReceived)
        assertEquals(100, b.trainer.targetW)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `control is not asked for after the engine did not run`() {
        val b = Bench()
        b.trainer.ackDelayMs = 500
        b.trainer.answerNextWith(ControlResult.NOT_PERMITTED)
        b.startPlan(steady(60, 100))
        // The trainer's "not permitted" is waiting when the process wakes 4 seconds later.
        b.time.freeze(4_000)
        b.time.runDue()

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertEquals(0, b.trainer.controlRequests)
        assertEquals(listOf(100), b.trainer.targetsReceived)

        // Resume asks for control, then sends the target.
        assertTrue(b.engine.resume())
        b.time.advance(1_100)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a link that calls back from inside a target gets one target and its answer counts`() {
        val time = VirtualTime()
        val link = EagerLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()

        assertEquals(StartResult.STARTED, engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 100))), log))
        assertEquals(listOf(100), link.targets)
        assertEquals(100, engine.snapshot().appliedW)
        assertEquals(100, engine.snapshot().powerW)
        assertTrue(log.eventsOf(Events.TARGET_RESPONSE_UNEXPECTED).isEmpty())
    }

    @Test
    fun `a link that calls back from inside the release does not end the ride twice`() {
        val time = VirtualTime()
        val link = EagerLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        val ended = ArrayList<RideResult>()
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() = Unit

            override fun onRideEnded(result: RideResult) {
                ended.add(result)
            }
        }
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(1, 100))), log)
        time.advance(1_000)

        assertEquals(EndReason.COMPLETE, ended.single().reason)
        assertEquals(1, link.releases)
        assertEquals(1, log.closes)
        assertEquals(0, log.callsAfterClose)
        assertEquals(1, log.eventsOf(Events.SESSION_END).size)
        assertEquals(RideState.NONE, engine.snapshot().state)
    }

    @Test
    fun `a listener that throws is reported and the ride goes on`() {
        val b = Bench()
        val failures = ArrayList<Exception>()
        b.engine.onListenerFailure = { failures.add(it) }
        var updates = 0
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                updates++
                if (updates == 3) throw IllegalStateException("the screen broke")
            }

            override fun onRideEnded(result: RideResult) {
                throw IllegalStateException("the screen broke again")
            }
        }
        b.startPlan(steady(60, 100))
        b.time.advance(10_000)

        // The trainer's packets went on, so the ride did not go on hold.
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(10_000, b.snap.workoutMs)
        assertEquals(1, failures.size)
        assertEquals(1, b.log.eventsOf(Events.LISTENER_ERROR).size)

        // A listener that throws when the ride ends still hears the update after it.
        val before = updates
        assertTrue(b.engine.end())
        assertEquals(2, failures.size)
        assertTrue(updates > before)
        assertEquals(RideState.NONE, b.snap.state)
    }

    @Test
    fun `a heart rate packet tells the listener, also with no ride and no trainer`() {
        val b = Bench()
        b.trainer.disconnect()
        val before = b.updates
        b.time.advance(1_000)

        assertTrue(b.updates > before)
        assertNotNull(b.snap.heartRateBpm)
    }

    // ---------------------------------------------------- review round 3

    @Test
    fun `nothing is sent on a new connection before its disconnect was handled`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        // Inside the first target the trainer refuses it, drops the connection and is back.
        link.duringTarget = {
            if (targets.size == 1) {
                answer(ControlResult.NOT_PERMITTED)
                changeState(LinkState.RECONNECTING)
                changeState(LinkState.READY)
            }
        }
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), log)

        assertEquals(RideState.HOLD, engine.snapshot().state)
        // The refusal went with its connection.
        assertEquals(HoldReason.TRAINER_DISCONNECTED, engine.snapshot().holdReason)
        assertEquals(listOf(200), link.targets)
        assertEquals(0, link.controlRequests)

        // The resistance comes back with the rider's Resume, after control is granted.
        link.duringControl = { answerControl(ControlResult.SUCCESS) }
        link.duringTarget = { answer(ControlResult.SUCCESS) }
        assertTrue(engine.resume())
        assertEquals(1, link.controlRequests)
        assertEquals(listOf(200, 200), link.targets)
        assertEquals(200, engine.snapshot().appliedW)
    }

    @Test
    fun `a link that throws on the release still lets the ride end, once`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        val ended = ArrayList<RideResult>()
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() = Unit

            override fun onRideEnded(result: RideResult) {
                ended.add(result)
            }
        }
        link.failRelease = true
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 100))), log)
        time.advance(1_500)

        // Pause releases too: the ride is paused all the same.
        assertTrue(engine.pause())
        assertEquals(RideState.PAUSED, engine.snapshot().state)

        assertTrue(engine.end())
        assertEquals(EndReason.USER_END, ended.single().reason)
        assertEquals(1, log.closes)
        assertEquals(EndReason.USER_END, log.closed)
        assertEquals(1, log.eventsOf(Events.SESSION_END).size)
        assertEquals(2, link.releases)
        assertEquals(
            listOf("call=release error=IllegalStateException", "call=release error=IllegalStateException"),
            log.eventsOf(Events.LINK_ERROR).map { it.detail },
        )
        assertFalse(engine.end())
    }

    @Test
    fun `a link that throws on a target gets it once, and the ride and its recording go on`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        link.failTarget = true
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), log)
        repeat(5) {
            time.advance(1_000)
            link.packet(150)
        }

        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(listOf(200), link.targets)
        assertNull(engine.snapshot().appliedW)
        assertEquals(6, log.rows.size)
        assertEquals(1, log.eventsOf(Events.LINK_ERROR).size)
        assertEquals(1, log.eventsOf(Events.TARGET_FAIL).size)
    }

    @Test
    fun `a link that throws when asked for control leaves the ride on hold`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        link.failControl = true
        link.duringTarget = { answer(ControlResult.NOT_PERMITTED) }
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), log)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)

        assertTrue(engine.resume())
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)
        assertEquals(1, link.controlRequests)
        assertEquals(listOf(200), link.targets)
        assertEquals(listOf("call=request_control error=IllegalStateException"), log.eventsOf(Events.LINK_ERROR).map { it.detail })
        assertEquals(listOf("reason=not_sent"), log.eventsOf(Events.CONTROL_FAIL).map { it.detail })
    }

    @Test
    fun `a waiting callback that fails does not keep the ones behind it waiting`() {
        val time = VirtualTime()
        val scheduler = FaultyScheduler(time)
        val link = ScriptedLink()
        val engine = SessionEngine(time, scheduler, link)
        var updates = 0
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                updates++
            }

            override fun onRideEnded(result: RideResult) = Unit
        }
        link.duringTarget = { answer(ControlResult.SUCCESS) }
        engine.start(RideSetup(RideMode.FREE, listOf(steady(0, 100))), MemoryLog())
        time.advance(500)

        // Two packets arrive inside the next target. Handling the first one fails: the
        // target's timer and the next second's timer are set, the timer after those is not.
        link.duringTarget = {
            packet(100)
            packet(150)
            scheduler.failIn = 3
        }
        val before = updates
        assertFailsWith<IllegalStateException> { engine.changeTarget(steady(0, 180)) }
        assertEquals(150, engine.snapshot().powerW)
        assertTrue(updates > before)

        // A newer packet is not overtaken by an older one.
        link.duringTarget = null
        time.advance(500)
        link.packet(200)
        assertEquals(200, engine.snapshot().powerW)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
    }

    @Test
    fun `a packet that waited to be handled is as old as its arrival`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        // A packet arrives inside the target, and the target takes 3.5 s to return.
        link.duringTarget = {
            packet(199)
            time.freeze(3_500)
        }
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), MemoryLog())

        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.INTERRUPTED, engine.snapshot().holdReason)
        assertNull(engine.snapshot().powerW)
    }

    // ------------------------------------------------- control (R0.3 slice 1)

    /** A trainer whose connections start without control: the app has to ask for it. */
    private fun Bench.withoutControl(): Bench {
        trainer.controlOnConnect = false
        trainer.disconnect()
        trainer.reconnect()
        return this
    }

    @Test
    fun `a trainer that cannot take a target power starts no ride`() {
        val b = Bench()
        b.trainer.supportsTargetPower = false
        assertEquals(StartResult.CONTROL_UNAVAILABLE, b.startPlan(steady(60, 100)))
        b.time.advance(5_000)

        assertEquals(RideState.NONE, b.snap.state)
        assertTrue(b.log.events.isEmpty())
        assertTrue(b.log.rows.isEmpty())
        assertTrue(b.trainer.targetsReceived.isEmpty())
        assertEquals(0, b.trainer.controlRequests)
    }

    @Test
    fun `a start without control waits for it, and the ride begins when it is granted`() {
        val b = Bench().withoutControl()
        b.trainer.ackDelayMs = 300
        assertEquals(StartResult.STARTING, b.startPlan(steady(60, 100)))
        assertTrue(b.snap.starting)
        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(1, b.trainer.controlRequests)
        assertTrue(b.trainer.targetsReceived.isEmpty())
        assertTrue(b.log.events.isEmpty())

        b.time.advance(300)
        assertEquals(listOf(StartResult.STARTED), b.startsSettled)
        assertFalse(b.snap.starting)
        assertEquals(RideState.RUNNING, b.snap.state)
        // The ride's clocks start when control is granted.
        assertEquals(0, b.snap.sessionMs)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(Events.SESSION_START, b.log.events.first().type)

        b.time.advance(300)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a refused start begins no ride, writes nothing and is not asked again`() {
        val b = Bench().withoutControl()
        b.trainer.answerNextControlWith(ControlResult.REJECTED)
        assertEquals(StartResult.STARTING, b.startPlan(steady(60, 100)))
        b.time.advance(30_000)

        assertEquals(listOf(StartResult.CONTROL_UNAVAILABLE), b.startsSettled)
        assertEquals(RideState.NONE, b.snap.state)
        assertFalse(b.snap.starting)
        assertTrue(b.log.events.isEmpty())
        assertTrue(b.log.rows.isEmpty())
        assertEquals(0, b.log.closes)
        assertTrue(b.trainer.targetsReceived.isEmpty())
        assertEquals(1, b.trainer.controlRequests)
        assertTrue(b.ended.isEmpty())
    }

    @Test
    fun `a start whose request for control gets no answer drops the connection and begins no ride`() {
        val b = Bench().withoutControl()
        b.trainer.dropNextControlAnswer()
        assertEquals(StartResult.STARTING, b.startPlan(steady(60, 100)))
        b.time.advance(3_000)

        assertEquals(listOf(StartResult.TRAINER_NOT_READY), b.startsSettled)
        assertEquals(RideState.NONE, b.snap.state)
        // No ride, so the link does not reconnect.
        assertEquals(listOf(false), b.trainer.invalidations)
        assertEquals(LinkState.IDLE, b.trainer.state)
        assertTrue(b.log.events.isEmpty())
    }

    @Test
    fun `a start that waits ends when the trainer disconnects`() {
        val b = Bench().withoutControl()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.trainer.disconnect()
        b.trainer.reconnect()
        b.time.advance(5_000)

        assertEquals(listOf(StartResult.TRAINER_NOT_READY), b.startsSettled)
        assertEquals(RideState.NONE, b.snap.state)
        assertTrue(b.trainer.targetsReceived.isEmpty())
    }

    @Test
    fun `a start that waits can be cancelled, and its answer begins nothing`() {
        val b = Bench().withoutControl()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        assertEquals(StartResult.ALREADY_RIDING, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), MemoryLog()))
        assertTrue(b.engine.cancelStart())
        assertFalse(b.engine.cancelStart())
        b.time.advance(5_000)

        assertTrue(b.startsSettled.isEmpty())
        assertEquals(RideState.NONE, b.snap.state)
        assertTrue(b.trainer.targetsReceived.isEmpty())
        assertTrue(b.log.events.isEmpty())
        // The answer came, so the connection stays.
        assertTrue(b.trainer.invalidations.isEmpty())
    }

    @Test
    fun `a new ride's request for control waits for the answer to the last ride's target`() {
        val b = Bench()
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(100)
        b.trainer.releaseDropsControl = true
        b.engine.end()
        b.time.advance(100)
        // The release cost the app its control; the target is still unanswered.
        assertEquals(StartResult.STARTING, b.engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), MemoryLog()))
        assertEquals(0, b.trainer.controlRequests)
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        b.time.advance(500)
        assertEquals(listOf(StartResult.STARTED), b.startsSettled)
        assertEquals(listOf(100, 150), b.trainer.targetsReceived)
    }

    @Test
    fun `Resume after a release that cost the app its control asks for it first`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        assertFalse(b.trainer.hasControl)

        assertTrue(b.engine.resume())
        // Until control is granted the ride stays as it was, and nothing more is sent.
        assertEquals(RideState.PAUSED, b.snap.state)
        assertTrue(b.snap.resuming)
        assertFalse(b.engine.resume())
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(listOf(100), b.trainer.targetsReceived)

        b.time.advance(100)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertFalse(b.snap.resuming)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        b.time.advance(100)
        assertEquals(100, b.snap.appliedW)
        assertEquals(1, b.log.eventsOf(Events.CONTROL_ACK).size)
    }

    @Test
    fun `control refused on Resume holds the ride, and nothing is asked again until the next Resume`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        b.trainer.answerNextControlWith(ControlResult.NOT_PERMITTED)
        assertTrue(b.engine.resume())
        b.time.advance(30_000)

        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertEquals(2_000, b.snap.workoutMs)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(listOf("result=NOT_PERMITTED"), b.log.eventsOf(Events.CONTROL_FAIL).map { it.detail })
        // The recording goes on.
        assertEquals(33, b.log.rows.size)

        assertTrue(b.engine.resume())
        b.time.advance(300)
        assertEquals(2, b.trainer.controlRequests)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a ride held for control stays held when Resume is refused again, and says when it waits`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.trainer.loseControl()
        assertFalse(b.snap.resuming)

        b.trainer.answerNextControlWith(ControlResult.NOT_PERMITTED)
        assertTrue(b.engine.resume())
        assertEquals(RideState.HOLD, b.snap.state)
        assertTrue(b.snap.resuming)

        b.time.advance(300)
        assertFalse(b.snap.resuming)
        assertTrue(b.snap.refusedAgain)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertEquals(2_000, b.snap.workoutMs)
        assertNull(b.snap.appliedW)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        // The trainer is connected: what it and the strap measure is still there.
        assertNotNull(b.snap.powerW)
    }

    @Test
    fun `a control request that fails at once is a refusal too, and the next Resume clears it`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), MemoryLog())
        time.advance(100)
        link.answer(ControlResult.SUCCESS)
        engine.pause()
        link.hasControl = false
        // The phone could not even send the request: the answer comes from inside it.
        link.duringControl = { answerControl(ControlResult.REJECTED) }
        engine.resume()
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)
        // The first refusal brought the hold, which says it: not "again".
        assertFalse(engine.snapshot().refusedAgain)

        engine.resume()
        assertFalse(engine.snapshot().resuming)
        assertTrue(engine.snapshot().refusedAgain)

        link.duringControl = null
        engine.resume()
        assertTrue(engine.snapshot().resuming)
        assertFalse(engine.snapshot().refusedAgain)
    }

    @Test
    fun `a Resume cancelled by leaving the app was not refused`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.trainer.loseControl()
        b.engine.resume()
        assertTrue(b.snap.resuming)
        assertTrue(b.engine.holdForInterruption())
        b.time.advance(5_000)
        assertFalse(b.snap.resuming)
        assertFalse(b.snap.refusedAgain)
    }

    @Test
    fun `a trainer lost during a control hold comes back as a lost trainer`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.trainer.loseControl()
        b.trainer.disconnect()
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        b.trainer.reconnect()
        b.time.advance(2_000)
        // Nothing continues by itself, and the new connection has refused nothing.
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, b.snap.holdReason)
        b.engine.resume()
        b.time.advance(500)
        assertEquals(RideState.RUNNING, b.snap.state)
    }

    @Test
    fun `a trainer lost while Resume waits for control ends the wait`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.trainer.loseControl()
        assertTrue(b.engine.resume())
        assertTrue(b.snap.resuming)
        b.trainer.disconnect()
        assertFalse(b.snap.resuming)
        assertEquals(RideState.HOLD, b.snap.state)
    }

    @Test
    fun `control lost during a ride holds it, and only Resume asks for control again`() {
        val b = Bench()
        b.startPlan(steady(60, 100), steady(60, 150))
        b.time.advance(2_000)
        assertEquals(100, b.snap.appliedW)

        b.trainer.loseControl()
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertNull(b.snap.appliedW)
        assertEquals(listOf("state=RUNNING"), b.log.eventsOf(Events.CONTROL_LOST).map { it.detail })

        // Nothing is sent and nothing is asked for while the ride waits for the rider.
        b.time.advance(70_000)
        assertEquals(2_000, b.snap.workoutMs)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(0, b.trainer.controlRequests)
        assertEquals(RideState.HOLD, b.snap.state)

        assertTrue(b.engine.resume())
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `control lost while paused keeps the ride paused, and Resume asks for it`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        assertTrue(b.trainer.hasControl, "this trainer keeps control over a release")

        b.trainer.loseControl()
        assertEquals(RideState.PAUSED, b.snap.state)
        assertNull(b.snap.holdReason)

        assertTrue(b.engine.resume())
        assertEquals(RideState.PAUSED, b.snap.state, "it runs once control is granted")
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a target confirmed after control was lost is not taken as applied`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        // The target is out; its answer is on its way when another app takes control.
        b.trainer.loseControl()
        b.time.advance(500)

        assertNull(b.snap.appliedW)
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(1, b.log.eventsOf(Events.TARGET_RESPONSE_UNEXPECTED).size)
        assertTrue(b.log.eventsOf(Events.TARGET_ACK).isEmpty())
    }

    @Test
    fun `control lost without a ride changes nothing, and the next start asks for control`() {
        val b = Bench()
        b.trainer.loseControl()
        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(StartResult.STARTING, b.startPlan(steady(60, 100)))
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a request for control on Resume without an answer drops the connection, and the ride stays paused`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        b.trainer.dropNextControlAnswer()
        assertTrue(b.engine.resume())
        b.time.advance(3_000)

        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(listOf(true), b.trainer.invalidations)
        assertEquals(listOf("reason=timeout abandoned=false"), b.log.eventsOf(Events.CONTROL_FAIL).map { it.detail })
        assertFalse(b.engine.resume())

        b.trainer.reconnect()
        assertTrue(b.engine.resume())
        b.time.advance(300)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `Resume puts the ride on hold when the trainer cannot take a target power`() {
        val b = Bench()
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        b.trainer.supportsTargetPower = false

        assertFalse(b.engine.resume())
        assertEquals(RideState.HOLD, b.snap.state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, b.snap.holdReason)
        assertEquals(1, b.log.eventsOf(Events.RESUME_REFUSED).size)
        assertEquals(0, b.trainer.controlRequests)
        assertEquals(listOf(100), b.trainer.targetsReceived)
    }

    @Test
    fun `End while a Resume waits for control lets go of it`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        assertTrue(b.engine.resume())
        assertTrue(b.engine.end())
        b.time.advance(5_000)

        assertEquals(EndReason.USER_END, b.ended.single().reason)
        assertEquals(RideState.NONE, b.snap.state)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertTrue(b.trainer.invalidations.isEmpty())
    }

    @Test
    fun `requested, confirmed and measured watts stay apart`() {
        val b = Bench()
        b.trainer.ackDelayMs = 1_500
        b.startPlan(steady(60, 200))
        b.time.advance(1_000)

        // Asked for, not confirmed yet; the power is what the trainer measured.
        assertEquals(200, b.snap.targetW)
        assertNull(b.snap.appliedW)
        val measured = assertNotNull(b.snap.powerW)
        assertTrue(measured < 200)
        assertEquals(200, b.log.rows.last().targetW)
        assertNull(b.log.rows.last().appliedW)

        b.time.advance(600)
        assertEquals(200, b.snap.appliedW)
        b.time.advance(400)
        assertEquals(200, b.log.rows.last().appliedW)
    }

    // ------------------------------------------------- Codex round 1 on PR 46

    @Test
    fun `a Resume that waits for control is given up when the app leaves the front`() {
        val b = Bench()
        b.trainer.releaseDropsControl = true
        b.trainer.ackDelayMs = 500
        b.startPlan(steady(60, 100))
        b.time.advance(2_000)
        b.engine.pause()
        assertTrue(b.engine.resume())
        assertTrue(b.engine.holdForInterruption())
        b.time.advance(5_000)

        // The grant arrived, but nothing continues the ride out of the rider's sight.
        assertEquals(RideState.PAUSED, b.snap.state)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        assertEquals(1, b.log.eventsOf(Events.RESUME_CANCELLED).size)
        assertTrue(b.trainer.invalidations.isEmpty())

        assertTrue(b.engine.resume())
        b.time.advance(1_100)
        assertEquals(RideState.RUNNING, b.snap.state)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a late not permitted for a given-up target holds a ride that a quick Resume ran on`() {
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val log = MemoryLog()
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 200))), log)
        time.advance(100)
        assertTrue(engine.pause())
        // The link still thinks it has control: Resume runs on, and the target waits.
        assertTrue(engine.resume())
        assertEquals(RideState.RUNNING, engine.snapshot().state)

        // Only now the trainer refuses the given-up target, and the link learns it has no control.
        link.hasControl = false
        link.answer(ControlResult.NOT_PERMITTED)

        assertEquals(listOf(200), link.targets)
        assertEquals(0, link.controlRequests)
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)

        link.hasControl = true
        link.duringControl = { answerControl(ControlResult.SUCCESS) }
        link.duringTarget = { answer(ControlResult.SUCCESS) }
        assertTrue(engine.resume())
        assertEquals(1, link.controlRequests)
        assertEquals(listOf(200, 200), link.targets)
        assertEquals(200, engine.snapshot().appliedW)
    }
}
