package org.wattframe.engine.sim

import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.wattframe.engine.ControlResult
import org.wattframe.engine.HeartRateListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.TrainerData
import org.wattframe.engine.TrainerListener
import org.wattframe.engine.VirtualTime

class SimulatedDevicesTest {

    private class Recorder : TrainerListener {
        val packets = ArrayList<TrainerData>()
        val answers = ArrayList<ControlResult>()
        val controlAnswers = ArrayList<ControlResult>()
        val states = ArrayList<LinkState>()

        override fun onLinkState(state: LinkState) {
            states.add(state)
        }

        override fun onData(data: TrainerData) {
            packets.add(data)
        }

        override fun onTargetResponse(result: ControlResult) {
            answers.add(result)
        }

        override fun onControlResponse(result: ControlResult) {
            controlAnswers.add(result)
        }
    }

    private fun trainer(time: VirtualTime, seed: Long = 1L): Pair<SimulatedTrainer, Recorder> {
        val recorder = Recorder()
        val trainer = SimulatedTrainer(time, time, seed)
        trainer.listener = recorder
        trainer.connect()
        return trainer to recorder
    }

    @Test
    fun `the power is close to a new target after 3 seconds and settles on it`() {
        val time = VirtualTime()
        val (trainer, recorder) = trainer(time)
        assertTrue(trainer.setTargetPower(200))
        time.advance(3_000)
        assertTrue(abs(recorder.packets.last().powerW!! - 200) <= 20, "after 3 s: ${recorder.packets.last()}")
        time.advance(7_000)
        assertTrue(abs(recorder.packets.last().powerW!! - 200) <= 6, "after 10 s: ${recorder.packets.last()}")
        assertTrue(recorder.packets.last().cadenceRpm!! in 80.0..96.0)
        assertEquals(listOf(ControlResult.SUCCESS), recorder.answers)
    }

    @Test
    fun `a released trainer has no target and the rider stops pedalling`() {
        val time = VirtualTime()
        val (trainer, recorder) = trainer(time)
        trainer.setTargetPower(200)
        time.advance(10_000)
        trainer.release()
        time.advance(15_000)
        assertEquals(0, recorder.packets.last().powerW)
        assertEquals(0.0, recorder.packets.last().cadenceRpm)
        // It still sends data: zero is a measured value here, not a missing one.
        assertEquals(25, recorder.packets.size)
    }

    @Test
    fun `it sends one packet a second, and none while disconnected or silent`() {
        val time = VirtualTime()
        val (trainer, recorder) = trainer(time)
        time.advance(5_000)
        assertEquals(5, recorder.packets.size)

        trainer.silent = true
        time.advance(5_000)
        assertEquals(5, recorder.packets.size)
        trainer.silent = false

        trainer.disconnect()
        assertFalse(trainer.setTargetPower(150))
        time.advance(5_000)
        assertEquals(5, recorder.packets.size)
        trainer.reconnect()
        time.advance(2_000)
        assertEquals(7, recorder.packets.size)
        assertEquals(listOf(LinkState.READY, LinkState.RECONNECTING, LinkState.READY), recorder.states)
    }

    @Test
    fun `an answer on its way is lost with the connection`() {
        val time = VirtualTime()
        val (trainer, recorder) = trainer(time)
        trainer.ackDelayMs = 500
        trainer.setTargetPower(150)
        time.advance(100)
        trainer.disconnect()
        trainer.reconnect()
        time.advance(1_000)
        assertTrue(recorder.answers.isEmpty())
        assertEquals(null, trainer.targetW)
    }

    @Test
    fun `the same seed gives the same ride`() {
        fun ride(seed: Long): List<TrainerData> {
            val time = VirtualTime()
            val (trainer, recorder) = trainer(time, seed)
            trainer.setTargetPower(180)
            time.advance(60_000)
            return recorder.packets
        }
        assertEquals(ride(7), ride(7))
        assertFalse(ride(7) == ride(8))
    }

    @Test
    fun `the heart rate follows the power slowly`() {
        val time = VirtualTime()
        val (trainer, _) = trainer(time)
        val heartRate = SimulatedHeartRate(time, time, trainer, ftpW = 200)
        val beats = ArrayList<Int>()
        heartRate.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) = Unit

            override fun onHeartRate(bpm: Int) {
                beats.add(bpm)
            }
        }
        heartRate.connect()

        trainer.setTargetPower(200)
        time.advance(10_000)
        assertTrue(beats.last() < 110, "after 10 s: ${beats.last()}")
        time.advance(290_000)
        assertTrue(beats.last() in 160..175, "after 5 min at the FTP: ${beats.last()}")

        heartRate.disconnect()
        val count = beats.size
        time.advance(10_000)
        assertEquals(count, beats.size)
    }

    @Test
    fun `a trainer reconnected from inside a packet still sends one packet a second`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        var packets = 0
        trainer.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) = Unit

            override fun onData(data: TrainerData) {
                packets++
                if (packets == 1) {
                    trainer.disconnect()
                    trainer.reconnect()
                }
            }

            override fun onTargetResponse(result: ControlResult) = Unit

            override fun onControlResponse(result: ControlResult) = Unit
        }
        trainer.connect()
        time.advance(5_000)
        assertEquals(5, packets)
    }

    @Test
    fun `a trainer whose listener throws keeps sending packets`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        var packets = 0
        trainer.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) = Unit

            override fun onData(data: TrainerData) {
                packets++
                if (packets == 1) throw IllegalStateException("the listener broke")
            }

            override fun onTargetResponse(result: ControlResult) = Unit

            override fun onControlResponse(result: ControlResult) = Unit
        }
        trainer.connect()
        try {
            time.advance(1_000)
        } catch (e: IllegalStateException) {
            // The first packet's listener threw, as the test asked it to.
        }
        time.advance(3_000)
        assertEquals(4, packets)
    }

    @Test
    fun `a trainer disconnected from inside the news of its connection sends nothing`() {
        val time = VirtualTime()
        val trainer = SimulatedTrainer(time, time)
        var packets = 0
        trainer.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) {
                if (state == LinkState.READY) trainer.disconnect()
            }

            override fun onData(data: TrainerData) {
                packets++
            }

            override fun onTargetResponse(result: ControlResult) = Unit

            override fun onControlResponse(result: ControlResult) = Unit
        }
        trainer.connect()
        time.advance(5_000)
        assertEquals(0, packets)
        assertEquals(LinkState.RECONNECTING, trainer.state)
    }

    @Test
    fun `a heart rate monitor reconnected from inside a beat still sends one beat a second`() {
        val time = VirtualTime()
        val (trainer, _) = trainer(time)
        val heartRate = SimulatedHeartRate(time, time, trainer, ftpW = 200)
        var beats = 0
        heartRate.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) = Unit

            override fun onHeartRate(bpm: Int) {
                beats++
                if (beats == 1) {
                    heartRate.disconnect()
                    heartRate.connect()
                }
            }
        }
        heartRate.connect()
        time.advance(5_000)
        assertEquals(5, beats)
    }

    @Test
    fun `a trainer asked for control answers it, and a target without control is not permitted`() {
        val time = VirtualTime()
        val recorder = Recorder()
        val trainer = SimulatedTrainer(time, time)
        trainer.listener = recorder
        trainer.controlOnConnect = false
        trainer.connect()
        assertFalse(trainer.hasControl)

        trainer.setTargetPower(150)
        time.advance(200)
        assertEquals(listOf(ControlResult.NOT_PERMITTED), recorder.answers)
        assertEquals(null, trainer.targetW)

        assertTrue(trainer.requestControl())
        time.advance(200)
        assertEquals(listOf(ControlResult.SUCCESS), recorder.controlAnswers)
        assertTrue(trainer.hasControl)
        trainer.setTargetPower(150)
        time.advance(200)
        assertEquals(ControlResult.SUCCESS, recorder.answers.last())
        assertEquals(150, trainer.targetW)
    }

    @Test
    fun `an invalidated connection answers nothing, and reconnects only when asked to`() {
        val time = VirtualTime()
        val (trainer, recorder) = trainer(time)
        trainer.ackDelayMs = 500
        trainer.setTargetPower(150)
        trainer.invalidate(reconnect = true)
        assertEquals(LinkState.RECONNECTING, trainer.state)
        assertFalse(trainer.hasControl)
        trainer.reconnect()
        time.advance(1_000)
        assertTrue(recorder.answers.isEmpty())

        trainer.invalidate(reconnect = false)
        assertEquals(LinkState.IDLE, trainer.state)
        assertFalse(trainer.requestControl())
        assertFalse(trainer.setTargetPower(150))
        assertEquals(listOf(true, false), trainer.invalidations)
        assertEquals(listOf(LinkState.READY, LinkState.RECONNECTING, LinkState.READY, LinkState.IDLE), recorder.states)
    }
}
