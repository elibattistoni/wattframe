package org.wattframe.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Block change alerts, timed by the engine on the workout clock. */
class BlockAlertTest {

    private fun Bench.alertDetails(): List<String> = log.eventsOf(Events.BLOCK_ALERT).map { it.detail }

    @Test
    fun `a block change alert goes out once, 5 s before each change, and not before the end`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"), steady(20, 120, "2"))
        b.time.advance(14_999)
        assertTrue(b.alerts.isEmpty())
        b.time.advance(1)
        assertEquals(listOf(t0 + 15_000 to BlockAlert(0, "1", 5_000)), b.alerts)

        b.time.advance(60_000)
        // The last step has none: the workout ends, no block follows.
        assertEquals(
            listOf(t0 + 15_000 to BlockAlert(0, "1", 5_000), t0 + 35_000 to BlockAlert(1, "2", 5_000)),
            b.alerts,
        )
        assertEquals(listOf("step=0 change_in_ms=5000 sent=true", "step=1 change_in_ms=5000 sent=true"), b.alertDetails())
        assertEquals(listOf(15_000L, 35_000L), b.log.eventsOf(Events.BLOCK_ALERT).map { it.workoutMs })
    }

    @Test
    fun `the alert is on time when its mark falls between two seconds`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(Step(12_300, 100, 100, "0"), steady(20, 150, "1"))
        b.time.advance(7_299)
        assertTrue(b.alerts.isEmpty())
        b.time.advance(1)
        assertEquals(listOf(t0 + 7_300 to BlockAlert(0, "1", 5_000)), b.alerts)
    }

    @Test
    fun `a ramp step's change has its alert too`() {
        val b = Bench()
        b.startPlan(Step(20_000, 100, 200, "0"), steady(20, 200, "1"))
        b.time.advance(15_000)
        assertEquals(listOf(BlockAlert(0, "1", 5_000)), b.alerts.map { it.second })
    }

    @Test
    fun `a free ride has no block change alerts, also at the end of a ramp`() {
        val b = Bench()
        b.startFree(Step(20_000, 100, 200, "Z2"))
        b.time.advance(30_000)
        b.engine.changeTarget(steady(0, 150, "Z3"))
        b.time.advance(10_000)
        assertTrue(b.alerts.isEmpty())
        assertTrue(b.alertDetails().isEmpty())
    }

    @Test
    fun `a step of exactly 5 s has its alert as it starts, a shorter one has none`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(5, 200, "1"), steady(3, 250, "2"), steady(20, 100, "3"))
        b.time.advance(48_000)
        assertEquals(
            listOf(t0 + 15_000 to BlockAlert(0, "1", 5_000), t0 + 20_000 to BlockAlert(1, "2", 5_000)),
            b.alerts,
        )
        // The 3 s step starts with less than 4.7 s left: too late for its alert.
        assertEquals("step=2 change_in_ms=3000 sent=false reason=late", b.alertDetails()[2])
    }

    @Test
    fun `a pause before the mark, the alert comes once the ride runs up to it`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(14_000)
        assertTrue(b.engine.pause())
        b.time.advance(10_000)
        assertTrue(b.alerts.isEmpty())
        assertTrue(b.engine.resume())
        b.time.advance(1_000)
        assertEquals(listOf(t0 + 25_000 to BlockAlert(0, "1", 5_000)), b.alerts)
    }

    @Test
    fun `a pause and a resume after the alert do not send it again`() {
        val b = Bench()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(15_500)
        assertEquals(1, b.alerts.size)
        assertTrue(b.engine.pause())
        b.time.advance(5_000)
        assertTrue(b.engine.resume())
        b.time.advance(5_000)
        assertEquals(1, b.alerts.size)
        assertEquals(1, b.alertDetails().size)
    }

    @Test
    fun `a hold before the mark, no alert while held, and on time after Resume`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(14_000)
        assertTrue(b.engine.holdForInterruption())
        b.time.advance(10_000)
        assertTrue(b.alerts.isEmpty())
        assertTrue(b.engine.resume())
        b.time.advance(1_000)
        assertEquals(listOf(t0 + 25_000 to BlockAlert(0, "1", 5_000)), b.alerts)
    }

    @Test
    fun `a wake up to 300 ms past the mark still sends the alert, a little late`() {
        val b = Bench()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(14_000)
        b.time.freeze(1_300)
        b.time.runDue()
        assertEquals(listOf(BlockAlert(0, "1", 4_700)), b.alerts.map { it.second })
    }

    @Test
    fun `a wake more than 300 ms past the mark sends no alert, then or later`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"), steady(20, 120, "2"))
        b.time.advance(14_000)
        // Not long enough to be a gap: the ride runs on, but its alert's moment is gone.
        b.time.freeze(2_000)
        b.time.runDue()
        assertEquals(RideState.RUNNING, b.snap.state)
        assertTrue(b.alerts.isEmpty())
        assertEquals("step=0 change_in_ms=4000 sent=false reason=late", b.alertDetails().single())
        b.time.advance(10_000)
        assertTrue(b.alerts.isEmpty())
        // The next change has its alert as usual. A wake under 3 s late is ridden time, so
        // the workout clock kept pace with the session.
        b.time.advance(20_000)
        assertEquals(listOf(t0 + 35_000 to BlockAlert(1, "2", 5_000)), b.alerts)
    }

    @Test
    fun `a gap before the mark holds the ride, and the alert comes on time after Resume`() {
        val b = Bench()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"), steady(20, 120, "2"))
        b.time.advance(12_000)
        b.time.freeze(4_000)
        b.time.runDue()
        assertEquals(RideState.HOLD, b.snap.state)
        assertTrue(b.engine.resume())
        b.time.advance(3_000)
        // The time of the gap was not ridden: the mark is still ahead, so it comes on time.
        assertEquals(listOf(BlockAlert(0, "1", 5_000)), b.alerts.map { it.second })
    }

    @Test
    fun `alerts turned off before the mark, none and none when turned on again`() {
        val b = Bench()
        val t0 = b.time.monoMs()
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"), steady(20, 120, "2"))
        b.time.advance(14_000)
        assertTrue(b.engine.setBlockAlerts(false))
        b.time.advance(2_000)
        assertTrue(b.engine.setBlockAlerts(true))
        b.time.advance(4_000)
        assertTrue(b.alerts.isEmpty())
        assertEquals("step=0 change_in_ms=5000 sent=false reason=off", b.alertDetails().single())
        assertEquals(listOf("off", "on"), b.log.eventsOf(Events.BLOCK_ALERTS).map { it.detail })
        // The next change has its alert again.
        b.time.advance(20_000)
        assertEquals(listOf(t0 + 35_000 to BlockAlert(1, "2", 5_000)), b.alerts)
    }

    @Test
    fun `alerts turned off before a ride stay off for it, and the start says so`() {
        val b = Bench()
        assertTrue(b.engine.setBlockAlerts(false))
        assertFalse(b.engine.setBlockAlerts(false))
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(40_000)
        assertTrue(b.alerts.isEmpty())
        assertTrue(b.log.eventsOf(Events.SESSION_START).single().detail.endsWith("block_alerts=off"))
        // A change with no ride is not written to any recording.
        assertTrue(b.log.eventsOf(Events.BLOCK_ALERTS).isEmpty())
    }

    @Test
    fun `the listener hears the alert before the update of the same moment, and may call back`() {
        val b = Bench()
        val heard = ArrayList<String>()
        b.engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                heard.add("update")
            }

            override fun onRideEnded(result: RideResult) {
                heard.add("ended")
            }

            override fun onBlockAlert(alert: BlockAlert) {
                heard.add("alert")
                // Calling back into the engine from here is allowed.
                b.engine.setBlockAlerts(false)
            }
        }
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"), steady(20, 120, "2"))
        b.time.advance(14_999)
        heard.clear()
        b.time.advance(1)
        assertEquals("alert", heard.first())
        assertTrue("update" in heard)
        heard.clear()
        // Turned off from inside the listener: the next change has none.
        b.time.advance(40_000)
        assertFalse("alert" in heard)
        assertEquals(listOf("off"), b.log.eventsOf(Events.BLOCK_ALERTS).map { it.detail })
    }

    // ------------------------------------------------------ review round 1

    /** A recording whose row of [slowSlot] takes [ms] to write, as a slow disk can. */
    private class SlowLog(
        private val time: VirtualTime,
        private val inner: MemoryLog,
        private val slowSlot: Long,
        private val ms: Long,
    ) : RideLog by inner {
        override fun row(row: Row) {
            if (row.slot == slowSlot) time.freeze(ms)
            inner.row(row)
        }
    }

    private fun Bench.startSlow(slowSlot: Long, ms: Long, vararg steps: Step) =
        engine.start(RideSetup(RideMode.PLAN, steps.toList()), SlowLog(time, log, slowSlot, ms))

    @Test
    fun `alerts turned on just after a mark that passed while they were off do not send it`() {
        val b = Bench()
        b.engine.setBlockAlerts(false)
        b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
        b.time.advance(14_999)
        // The mark's timer has not run yet when the rider turns the alerts on.
        b.time.freeze(100)
        assertTrue(b.engine.setBlockAlerts(true))
        b.time.advance(5_000)
        assertTrue(b.alerts.isEmpty())
        assertTrue(b.alertDetails().single().endsWith("sent=false reason=off"))
    }

    @Test
    fun `a pause, a hold, an end or a discard just after the mark drops its alert`() {
        val stops: List<Pair<String, (SessionEngine) -> Unit>> = listOf(
            "pause" to { e -> e.pause() },
            "hold" to { e -> e.holdForInterruption() },
            "end" to { e -> e.end() },
            "discard" to { e -> e.discard() },
        )
        for ((name, stop) in stops) {
            val b = Bench()
            b.startPlan(steady(20, 100, "0"), steady(20, 150, "1"))
            b.time.advance(14_999)
            // The command comes 100 ms after the mark, before its timer ran.
            b.time.freeze(100)
            stop(b.engine)
            assertTrue(b.alerts.isEmpty(), name)
            assertEquals("step=0 sent=false reason=stopped", b.alertDetails().single(), name)
            if (b.snap.state != RideState.NONE) {
                // Resume does not bring it back: its change is handled.
                assertTrue(b.engine.resume(), name)
                b.time.advance(10_000)
                assertTrue(b.alerts.isEmpty(), name)
            }
        }
    }

    @Test
    fun `an alert held up past 300 ms by a slow write is dropped, a shorter delay sends it late`() {
        val late = Bench()
        late.startSlow(15, 400, steady(20, 100, "0"), steady(20, 150, "1"))
        late.time.advance(16_000)
        assertTrue(late.alerts.isEmpty())
        assertEquals("step=0 change_in_ms=4600 sent=false reason=late", late.alertDetails().single())

        val onTime = Bench()
        onTime.startSlow(15, 200, steady(20, 100, "0"), steady(20, 150, "1"))
        onTime.time.advance(16_000)
        assertEquals(listOf(BlockAlert(0, "1", 4_800)), onTime.alerts.map { it.second })
        assertEquals("step=0 change_in_ms=4800 sent=true", onTime.alertDetails().single())
    }

    @Test
    fun `a slow write does not push the next wake past the mark`() {
        // A trainer that sends no packets: only the engine's own timer can reach the mark.
        val time = VirtualTime()
        val link = ScriptedLink()
        val engine = SessionEngine(time, time, link)
        val heard = ArrayList<Pair<Long, BlockAlert>>()
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {}

            override fun onRideEnded(result: RideResult) {}

            override fun onBlockAlert(alert: BlockAlert) {
                heard.add(time.monoMs() to alert)
            }
        }
        val t0 = time.monoMs()
        // The mark is at 2.4 s; the row of second 2 takes until then to write.
        val steps = listOf(Step(7_400, 100, 100, "0"), steady(20, 150, "1"))
        engine.start(RideSetup(RideMode.PLAN, steps), SlowLog(time, MemoryLog(), 2, 400))
        time.advance(3_000)
        assertEquals(listOf(t0 + 2_400 to BlockAlert(0, "1", 5_000)), heard)
    }
}
