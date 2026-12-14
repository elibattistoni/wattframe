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
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.bytes
import org.wattframe.engine.steady

/**
 * The session engine with the real FTMS link, on a trainer that plays by the FTMS
 * specification: the order of what reaches the trainer, checked with simulated answers
 * before it is checked on the KICKR CORE.
 */
class FtmsRideTest {

    /**
     * A trainer as the FTMS specification describes it. It answers every setup step at once,
     * every control point request after [replyMs], and sends a packet every second with the
     * power it holds and a cadence.
     */
    private class Trainer(private val time: VirtualTime, private val client: FakeGattClient) {
        var replyMs = 100L
        var dropNextTarget = false
        var refuseControl = false
        var range = Packets.RANGE_0_2000

        /** The power the trainer holds for the app; null: its own resistance. */
        var holdingW: Int? = null
            private set

        private val connected = HashSet<FakeGattConnection>()

        init {
            tick()
            packets()
        }

        val connection: FakeGattConnection get() = client.last

        /** What reached the trainer's control point on [c], as hex. */
        fun writes(c: FakeGattConnection = connection): List<String> =
            c.started.filter { it.kind == "write" && it.id == Ftms.CONTROL_POINT }
                .map { it.toString().substringAfterLast(' ') }

        private fun tick() {
            time.schedule(10) {
                serve()
                tick()
            }
        }

        private fun packets() {
            time.schedule(1_000) {
                val c = client.connections.lastOrNull()
                if (c != null && !c.closed && c in connected) {
                    val w = holdingW ?: 0
                    c.notify(Ftms.INDOOR_BIKE_DATA, bytes("4400 280a b400") + byteArrayOf(w.toByte(), (w shr 8).toByte()))
                }
                packets()
            }
        }

        private fun serve() {
            val c = client.connections.lastOrNull() ?: return
            if (c.closed) return
            if (connected.add(c)) {
                c.connected()
                return
            }
            while (c.unanswered.isNotEmpty() && !c.closed) {
                val op = c.unanswered.first()
                when (op.kind) {
                    "discover" -> c.discovered(
                        Ftms.INDOOR_BIKE_DATA, Ftms.CONTROL_POINT, Ftms.MACHINE_STATUS, Ftms.FEATURE,
                        Ftms.SUPPORTED_POWER_RANGE,
                    )
                    "read" -> c.answer(
                        value = bytes(if (op.id == Ftms.FEATURE) Packets.FEATURE_ERG else range),
                    )
                    "enable" -> c.answer()
                    "write" -> {
                        c.answer()
                        request(c, op.value!!)
                    }
                }
            }
        }

        private fun request(c: FakeGattConnection, value: ByteArray) {
            val reply = when (value[0].toInt()) {
                Ftms.OP_REQUEST_CONTROL -> if (refuseControl) Packets.CONTROL_REFUSED else Packets.GRANTED
                Ftms.OP_RESET -> {
                    holdingW = null
                    Packets.RESET_OK
                }
                Ftms.OP_SET_TARGET_POWER -> {
                    if (dropNextTarget) {
                        dropNextTarget = false
                        return
                    }
                    holdingW = (value[1].toInt() and 0xFF) or ((value[2].toInt() and 0xFF) shl 8)
                    Packets.TARGET_OK
                }
                else -> return
            }
            time.schedule(replyMs) { c.notify(Ftms.CONTROL_POINT, bytes(reply)) }
        }
    }

    private val time = VirtualTime()
    private val client = FakeGattClient()
    private val link = FtmsTrainerLink(client, time)
    private val engine = SessionEngine(time, time, link)
    private val trainer = Trainer(time, client)
    private val log = MemoryLog()

    private fun connected() {
        link.connect("C4:7C:8D:6A:4F:2A")
        time.advance(100)
        assertEquals(LinkState.READY, link.state)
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
