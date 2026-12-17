package org.wattframe.engine.ftms

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.EndReason
import org.wattframe.engine.HoldReason
import org.wattframe.engine.LinkState
import org.wattframe.engine.MemoryLog
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideSetup
import org.wattframe.engine.RideState
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.StartResult
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.bytes
import org.wattframe.engine.steady

/**
 * The session engine with the real FTMS link, on a trainer that plays by the FTMS
 * specification: the order of what reaches the trainer, checked with simulated answers
 * before it is checked on the KICKR CORE.
 */
class FtmsRideTest {

    private val time = VirtualTime()
    private val client = FakeGattClient()
    private val link = FtmsTrainerLink(client, time)
    private val engine = SessionEngine(time, time, link)
    private val trainer = FakeFtmsTrainer(time, client)
    private val log = MemoryLog()

    private fun connected() {
        link.connect("C4:7C:8D:6A:4F:2A")
        time.advance(100)
        assertEquals(LinkState.READY, link.state)
    }

    /** Time passes in small steps until [hex] reaches the control point. */
    private fun untilWritten(hex: String) {
        repeat(2_000) {
            if (hex in trainer.writes()) return
            time.advance(50)
        }
        error("$hex was never written: ${trainer.writes()}")
    }

    private fun plan(vararg watts: Int): StartResult =
        engine.start(RideSetup(RideMode.PLAN, watts.map { steady(60, it) }), log)

    @Test
    fun `a planned ride asks for control first, sends each target once and resets at the end`() {
        connected()
        assertEquals(StartResult.STARTING, plan(100, 150))
        time.advance(1_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(100, engine.snapshot().appliedW)
        assertEquals(100, engine.snapshot().powerW)
        assertEquals(90.0, engine.snapshot().cadenceRpm, "the trainer's own cadence")

        time.advance(125_000)
        assertEquals(EndReason.COMPLETE, log.closed)
        assertEquals(listOf("00", "056400", "059600", "01"), trainer.writes())
        assertNull(trainer.holdingW, "the resistance went back to the trainer")
    }

    @Test
    fun `Pause resets the trainer, and Resume asks for control before the target`() {
        connected()
        plan(100, 150)
        time.advance(10_000)
        engine.pause()
        time.advance(5_000)
        assertNull(trainer.holdingW)
        assertEquals(listOf("00", "056400", "01"), trainer.writes())

        engine.resume()
        time.advance(1_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(listOf("00", "056400", "01", "00", "056400"), trainer.writes())
        assertEquals(100, engine.snapshot().appliedW)
    }

    @Test
    fun `a trainer that keeps its target after a Reset lets go of it on Pause and on a hold`() {
        trainer.likeKickr()
        connected()
        plan(100, 150)
        time.advance(10_000)
        engine.pause()
        time.advance(1_000)
        assertNull(trainer.holdingW, "released on Pause")
        assertEquals(listOf("00", "056400", "11000000002833", "01"), trainer.writes())

        engine.resume()
        time.advance(1_000)
        assertEquals(100, trainer.holdingW, "Resume brings the target back")
        assertEquals(RideState.RUNNING, engine.snapshot().state)

        engine.holdForInterruption()
        time.advance(1_000)
        assertNull(trainer.holdingW, "released on a hold")
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a hold after an interruption resets the trainer once, and End sends no second Reset`() {
        connected()
        plan(100, 150)
        time.advance(10_000)
        engine.holdForInterruption()
        time.advance(5_000)
        assertNull(trainer.holdingW, "nobody may be on the bike: the resistance went back to the trainer")
        assertEquals(listOf("00", "056400", "01"), trainer.writes())

        engine.end()
        time.advance(5_000)
        assertEquals(listOf("00", "056400", "01"), trainer.writes())
        assertEquals(LinkState.READY, link.state, "the trainer stays connected for the next ride")
    }

    @Test
    fun `End after Pause sends no second Reset, and the trainer stays connected`() {
        connected()
        plan(100)
        time.advance(5_000)
        engine.pause()
        time.advance(1_000)
        engine.end()
        time.advance(5_000)

        assertEquals(listOf("00", "056400", "01"), trainer.writes())
        assertEquals(0, trainer.resetsRefused)
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `End after a Resume the trainer refused control for sends no Reset`() {
        connected()
        plan(100)
        time.advance(5_000)
        engine.holdForInterruption()
        time.advance(1_000)
        trainer.refuseControl = true
        engine.resume()
        time.advance(1_000)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)
        engine.end()
        time.advance(5_000)

        assertEquals(listOf("00", "056400", "01", "00"), trainer.writes())
        assertEquals(0, trainer.resetsRefused)
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `End on a trainer that came back without control sends no Reset`() {
        connected()
        plan(100)
        time.advance(5_000)
        val first = trainer.connection
        first.disconnected()
        time.advance(5_000)
        assertEquals(LinkState.READY, link.state, "a ride reconnects by itself")
        assertEquals(HoldReason.TRAINER_DISCONNECTED, engine.snapshot().holdReason)
        engine.end()
        time.advance(5_000)

        assertEquals(emptyList(), trainer.writes(), "nothing on the new connection")
        assertEquals(0, trainer.resetsRefused)
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a Reset queued behind a target the trainer refuses for lack of control is not written`() {
        trainer.replyMs = 400
        connected()
        plan(100, 150)
        time.advance(30_000)
        trainer.revokeControl() // another app took it, and the trainer did not say so
        untilWritten("059600") // the 150 W target is out; its answer comes in 0.4 s
        engine.holdForInterruption() // the Reset waits behind it
        engine.end()
        time.advance(5_000)

        assertEquals(listOf("00", "056400", "059600"), trainer.writes())
        assertEquals(0, trainer.resetsRefused)
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a stall while a target goes unanswered drops the connection before the Reset is written`() {
        connected()
        plan(100, 150)
        time.advance(30_000)
        trainer.dropNextTarget = true
        untilWritten("059600") // the 150 W target is out and is never answered
        val first = trainer.connection
        time.freeze(4_000) // Android stops the engine past the target's 3 s
        time.runDue()
        time.advance(1_000)

        assertEquals(HoldReason.INTERRUPTED, engine.snapshot().holdReason)
        // The Reset waited behind the target; the timeout dropped the connection first. What
        // the trainer does with its resistance after that is to check on the KICKR (WF-29).
        assertEquals(listOf("00", "056400", "059600"), trainer.writes(first))
        assertTrue(first.closed)
    }

    @Test
    fun `a trainer gone silent is reset, and Resume asks for control before the target`() {
        connected()
        plan(100, 150)
        time.advance(10_000)
        trainer.silent = true
        time.advance(7_000)
        assertEquals(HoldReason.TRAINER_SILENT, engine.snapshot().holdReason)
        assertNull(trainer.holdingW)
        assertEquals(listOf("00", "056400", "01"), trainer.writes())

        trainer.silent = false
        time.advance(1_000)
        engine.resume()
        time.advance(1_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(listOf("00", "056400", "01", "00", "056400"), trainer.writes())
    }

    @Test
    fun `a quick Pause and Resume while a target waits keeps every request in order`() {
        connected()
        trainer.replyMs = 400
        plan(100)
        time.advance(450) // control granted at 400 ms, the target is out
        engine.pause()
        engine.resume()
        time.advance(3_000)
        // The reset waited for the target's answer, and control was asked for after the reset's.
        assertEquals(listOf("00", "056400", "01", "00", "056400"), trainer.writes())
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(100, engine.snapshot().appliedW)
    }

    @Test
    fun `a target without an answer drops the connection, and Resume starts again on a fresh one`() {
        connected()
        plan(100, 150)
        time.advance(59_000)
        val first = trainer.connection
        trainer.dropNextTarget = true
        // The ride began when control was granted, ~0.1 s after Start: its second target goes out
        // at ~60.1 s and has 3 s to be answered.
        time.advance(5_000)

        assertTrue(first.closed)
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.TRAINER_DISCONNECTED, engine.snapshot().holdReason)
        assertEquals(listOf("00", "056400", "059600"), trainer.writes(first))
        assertEquals(2, client.connections.size, "the ride keeps the link reconnecting")
        assertEquals(LinkState.READY, link.state)
        assertTrue(trainer.writes().isEmpty(), "nothing is written to the fresh connection before Resume")

        engine.resume()
        time.advance(1_000)
        assertEquals(listOf("00", "059600"), trainer.writes())
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(150, engine.snapshot().appliedW)
    }

    @Test
    fun `another app taking control holds the ride until Resume`() {
        connected()
        plan(100)
        time.advance(5_000)
        trainer.connection.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        time.advance(10_000)
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.CONTROL_UNAVAILABLE, engine.snapshot().holdReason)
        assertNull(engine.snapshot().appliedW)
        assertEquals(listOf("00", "056400"), trainer.writes())

        engine.resume()
        time.advance(1_000)
        assertEquals(listOf("00", "056400", "00", "056400"), trainer.writes())
        assertEquals(RideState.RUNNING, engine.snapshot().state)
    }

    @Test
    fun `a target above the trainer's range is held at its top, refused, and nothing is claimed as applied`() {
        trainer.range = Packets.RANGE_50_1000_BY_5
        connected()
        plan(200, 1200)
        time.advance(30_000)
        assertEquals(200, engine.snapshot().appliedW)

        time.advance(31_000)
        assertEquals(listOf("00", "05c800", "05e803"), trainer.writes(), "1,200 W sent as 1,000 W")
        assertEquals(1000, trainer.holdingW)
        assertNull(engine.snapshot().appliedW, "neither 200 W nor 1,200 W is what the trainer holds")
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertTrue(log.eventsOf("target_fail").any { "result=FITTED" in it.detail })
    }

    @Test
    fun `an adjusted target answered after an interruption still clears the applied power`() {
        trainer.range = Packets.RANGE_50_1000_BY_5
        trainer.replyMs = 400
        connected()
        plan(200, 1200)
        time.advance(60_600) // the 1,200 W target went out as 1,000 W, its answer is on its way
        assertEquals(200, engine.snapshot().appliedW)
        engine.holdForInterruption()
        time.advance(1_000)
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertNull(engine.snapshot().appliedW, "the trainer took 1,000 W: 200 W is gone")
        assertTrue(log.eventsOf("target_response_unexpected").any { "result=FITTED" in it.detail })
    }

    @Test
    fun `a ride started right after one ended during Resume asks for control again`() {
        trainer.replyMs = 400
        connected()
        plan(100)
        time.advance(2_000)
        engine.pause()
        time.advance(1_000)
        engine.resume() // Request Control goes out, its grant comes in 0.4 s
        time.advance(100)
        engine.end() // Reset is queued behind it
        time.advance(350) // the grant for the ended ride has arrived, the reset's answer not yet
        assertEquals(StartResult.STARTING, engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), MemoryLog()))
        time.advance(2_000)

        assertEquals(listOf("00", "056400", "01", "00", "01", "00", "059600"), trainer.writes())
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertEquals(150, engine.snapshot().appliedW)
    }

    @Test
    fun `a trainer that refuses control begins no ride`() {
        connected()
        trainer.refuseControl = true
        plan(100)
        time.advance(1_000)
        assertEquals(RideState.NONE, engine.snapshot().state)
        assertEquals(listOf("00"), trainer.writes())
    }
}
