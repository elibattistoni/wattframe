package org.wattframe.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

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
        assertEquals(0, b.trainer.releases)
        assertFalse(b.engine.holdForInterruption())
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
    fun `a trainer that wants to be asked for control is asked, and the target sent again`() {
        val b = Bench()
        b.trainer.answerNextWith(ControlResult.NOT_PERMITTED)
        b.startPlan(steady(60, 100))
        b.time.advance(300)
        assertEquals(1, b.trainer.controlRequests)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
    }

    @Test
    fun `a target without an answer is sent once more, then given up`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(2_900)
        assertEquals(listOf(100), b.trainer.targetsReceived)
        b.trainer.dropNextAnswer()
        b.time.advance(100)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)

        b.time.advance(20_000)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(1, b.log.eventsOf(Events.TARGET_FAIL).size)
        assertNull(b.snap.appliedW)
        assertEquals(RideState.RUNNING, b.snap.state)
    }

    @Test
    fun `a target without an answer succeeds on the second try`() {
        val b = Bench()
        b.trainer.dropNextAnswer()
        b.startPlan(steady(60, 100))
        b.time.advance(3_200)
        assertEquals(listOf(100, 100), b.trainer.targetsReceived)
        assertEquals(100, b.snap.appliedW)
        assertTrue(b.log.eventsOf(Events.TARGET_FAIL).isEmpty())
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
}
