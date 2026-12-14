package org.wattframe.engine.cadence

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.CadenceSource
import org.wattframe.engine.HoldReason
import org.wattframe.engine.LinkState
import org.wattframe.engine.ManualCadence
import org.wattframe.engine.MemoryLog
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideSetup
import org.wattframe.engine.RideState
import org.wattframe.engine.ScriptedLink
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ftms.FakeFtmsTrainer
import org.wattframe.engine.ftms.FtmsTrainerLink
import org.wattframe.engine.TrainerLink
import org.wattframe.engine.TrainerListener
import org.wattframe.engine.steady

/**
 * Which cadence a ride shows and records, with the real FTMS link on the two kinds of trainer:
 * one that sends cadence (as the KICKR CORE does) and one that does not. The sensor is driven
 * by hand ([ManualCadence]); its own connection is `CadenceSensorConnectionTest`'s.
 */
class CadenceRideTest {

    private val time = VirtualTime()
    private val client = FakeGattClient()
    private val link = FtmsTrainerLink(client, time)
    private val sensor = ManualCadence()
    private val engine = SessionEngine(time, time, link, cadence = sensor)
    private val trainer = FakeFtmsTrainer(time, client)
    private val log = MemoryLog()

    private val kickr = "C4:7C:8D:6A:4F:2A"

    private fun connect(address: String = kickr) {
        link.connect(address)
        time.advance(100)
        assertEquals(LinkState.READY, link.state)
    }

    private fun ride() {
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(600, 150))), log)
        time.advance(1_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
    }

    /** The sensor sends [rpm] every second for [seconds] seconds. */
    private fun pedal(rpm: Double, seconds: Int) {
        repeat(seconds) {
            time.advance(1_000)
            sensor.reading(rpm)
        }
    }

    // ------------------------------------------------------ a trainer with cadence

    @Test
    fun `with a trainer that sends cadence the sensor is never used, also at 0 rpm`() {
        sensor.ready()
        connect()
        ride()
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)
        pedal(75.0, 3)
        assertEquals(90.0, engine.snapshot().cadenceRpm)

        trainer.cadenceRpm = 0.0
        pedal(75.0, 3)
        assertEquals(0.0, engine.snapshot().cadenceRpm, "the trainer's 0 rpm, not the sensor's 75")
        assertTrue(log.rows.takeLast(2).all { it.cadenceRpm == 0.0 })
        assertTrue(log.rows.none { it.cadenceRpm == 75.0 })
        assertEquals(listOf("source=trainer"), log.eventsOf("cadence_source").map { it.detail })
    }

    @Test
    fun `a trainer gap leaves the cadence missing and keeps the trainer as its source`() {
        link.reconnectOnLoss = true
        sensor.ready()
        connect()
        ride()

        trainer.silent = true
        pedal(75.0, 6)
        assertEquals(RideState.HOLD, engine.snapshot().state, "the sensor does not hide the silent trainer")
        assertEquals(HoldReason.TRAINER_SILENT, engine.snapshot().holdReason)
        assertNull(engine.snapshot().cadenceRpm)
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)

        trainer.silent = false
        trainer.connection.disconnected(8)
        pedal(75.0, 4)
        assertEquals(LinkState.READY, link.state, "reconnected")
        assertEquals(90.0, engine.snapshot().cadenceRpm)
        assertTrue(log.rows.none { it.cadenceRpm == 75.0 })
        assertEquals(listOf("source=trainer"), log.eventsOf("cadence_source").map { it.detail })
    }

    // --------------------------------------------------- a trainer without cadence

    @Test
    fun `with a trainer that sends no cadence the sensor's is shown and recorded`() {
        trainer.withoutCadence()
        connect()
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
        ride()
        assertNull(engine.snapshot().cadenceRpm, "no sensor connected: the cadence is missing")
        assertEquals(listOf("source=sensor"), log.eventsOf("cadence_source").map { it.detail })

        sensor.ready()
        pedal(82.5, 3)
        assertEquals(82.5, engine.snapshot().cadenceRpm)
        assertEquals(LinkState.READY, engine.snapshot().cadenceSensor)
        assertEquals(82.5, log.rows.last().cadenceRpm)
        assertEquals(150, engine.snapshot().powerW, "the power is still the trainer's")

        pedal(0.0, 2)
        assertEquals(0.0, engine.snapshot().cadenceRpm, "the crank stands still: 0 rpm, not missing")
        assertEquals(listOf("state=READY"), log.eventsOf("cadence_link").map { it.detail })
    }

    @Test
    fun `a sensor that drops out leaves the cadence missing without a hold`() {
        trainer.withoutCadence()
        sensor.ready()
        connect()
        ride()
        pedal(80.0, 3)

        // It stops sending: missing once its last value is older than 3 s.
        time.advance(SessionEngine.DATA_FRESH_MS)
        assertEquals(80.0, engine.snapshot().cadenceRpm)
        time.advance(1)
        assertNull(engine.snapshot().cadenceRpm)
        assertEquals(RideState.RUNNING, engine.snapshot().state)

        // Back, then lost: missing at once.
        pedal(80.0, 1)
        assertEquals(80.0, engine.snapshot().cadenceRpm)
        sensor.changeState(LinkState.RECONNECTING)
        assertNull(engine.snapshot().cadenceRpm)
        time.advance(30_000)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertNull(log.rows.last().cadenceRpm)
        // READY came before the ride, so only the loss is in its recording.
        assertEquals(listOf("state=RECONNECTING"), log.eventsOf("cadence_link").map { it.detail })
    }

    @Test
    fun `the sensor does not hide a silent trainer`() {
        trainer.withoutCadence()
        sensor.ready()
        connect()
        ride()
        trainer.silent = true
        pedal(80.0, 6)
        assertEquals(RideState.HOLD, engine.snapshot().state)
        assertEquals(HoldReason.TRAINER_SILENT, engine.snapshot().holdReason)
        assertNull(engine.snapshot().powerW)
        assertEquals(80.0, engine.snapshot().cadenceRpm, "the sensor's cadence is still the rider's")

        // Its packets do not end the hold either: only the rider's Resume does.
        trainer.silent = false
        time.advance(3_000)
        assertEquals(RideState.HOLD, engine.snapshot().state)
    }

    @Test
    fun `a trainer that says no cadence but sends one becomes the source, also after a reconnect`() {
        link.reconnectOnLoss = true
        trainer.withoutCadence()
        trainer.sendsCadence = true // its feature bits are wrong
        sensor.ready()
        link.connect(kickr)
        time.advance(100)
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
        ride()
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)
        pedal(70.0, 2)
        assertEquals(90.0, engine.snapshot().cadenceRpm)

        trainer.connection.disconnected(8)
        time.advance(3_000)
        assertEquals(LinkState.READY, link.state)
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource, "the same trainer: what it sent still counts")
        pedal(70.0, 2)
        assertTrue(log.rows.none { it.cadenceRpm == 70.0 })
        assertEquals(
            listOf("source=trainer reason=trainer_cadence"),
            log.eventsOf("cadence_source").map { it.detail }.filter { "reason" in it },
        )
    }

    @Test
    fun `a reconnect whose features cannot be read keeps a trainer that said it sends cadence`() {
        link.reconnectOnLoss = true
        trainer.silent = true // nothing sent yet: only its word says it has cadence
        sensor.ready()
        connect()
        ride()
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)

        trainer.feature = "02" // too short to read
        trainer.connection.disconnected(8)
        time.advance(3_000)
        assertEquals(LinkState.READY, link.state)
        pedal(75.0, 3)
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)
        assertNull(engine.snapshot().cadenceRpm, "the sensor does not fill in")
        assertTrue(log.rows.none { it.cadenceRpm == 75.0 })
    }

    @Test
    fun `an engine started with a trainer already READY chooses the source from it`() {
        val time = VirtualTime()
        val trainer = ScriptedLink()
        trainer.sendsCadence = false
        val sensor = ManualCadence()
        val engine = SessionEngine(time, time, trainer, cadence = sensor)
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
        sensor.ready()
        sensor.reading(70.0)
        assertEquals(70.0, engine.snapshot().cadenceRpm)
    }

    @Test
    fun `the trainer's cadence flag is read only while it is READY`() {
        val time = VirtualTime()
        val strict = object : TrainerLink {
            override var state = LinkState.IDLE
            override var listener: TrainerListener? = null
            override val supportsTargetPower = true
            override val sendsCadence: Boolean
                get() = check(state == LinkState.READY) { "read while $state" }.let { false }
            override val hasControl = true

            override fun requestControl() = true

            override fun setTargetPower(watts: Int) = true

            override fun release() = Unit

            override fun invalidate(reconnect: Boolean) = Unit
        }
        val engine = SessionEngine(time, time, strict, cadence = ManualCadence())
        assertNull(engine.snapshot().cadenceSource)
        strict.state = LinkState.READY
        strict.listener?.onLinkState(LinkState.READY)
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
    }

    @Test
    fun `a real sensor whose time is stuck lets its last cadence age out`() {
        trainer.withoutCadence()
        val sensorGatt = FakeGattClient()
        val real = CadenceSensorConnection(time, time, sensorGatt)
        val engine = SessionEngine(time, time, link, cadence = real)
        link.connect(kickr)
        time.advance(100)
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(600, 150))), log)
        real.connect("D0:12:34:56:78:9A")
        val c = sensorGatt.last
        c.connected()
        c.discovered(CadenceSensorConnection.MEASUREMENT)
        c.answer()
        fun reading(revolutions: Int, eventTime: Int) {
            time.advance(1_000)
            c.notify(CadenceSensorConnection.MEASUREMENT, CscPackets.crank(revolutions, eventTime))
        }
        reading(100, 0)
        reading(101, 1024)
        reading(102, 2048)
        assertEquals(60.0, engine.snapshot().cadenceRpm)

        // New turns, but the sensor's time no longer moves: no cadence from them.
        (103..108).forEach { reading(it, 2048) }
        assertNull(engine.snapshot().cadenceRpm)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertTrue(log.rows.takeLast(2).all { it.cadenceRpm == null })
    }

    @Test
    fun `another trainer is chosen for again`() {
        sensor.ready()
        connect()
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)
        trainer.withoutCadence()
        link.connect("C4:00:00:00:00:01")
        time.advance(100)
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
    }

    @Test
    fun `a trainer packet with a cadence makes the trainer the source, whatever its link says`() {
        val time = VirtualTime()
        val trainer = ScriptedLink()
        trainer.sendsCadence = false
        val sensor = ManualCadence()
        val engine = SessionEngine(time, time, trainer, cadence = sensor)
        trainer.changeState(LinkState.RECONNECTING)
        trainer.changeState(LinkState.READY)
        sensor.ready()
        sensor.reading(70.0)
        assertEquals(CadenceSource.SENSOR, engine.snapshot().cadenceSource)
        assertEquals(70.0, engine.snapshot().cadenceRpm)
        trainer.packet(150)
        assertEquals(CadenceSource.TRAINER, engine.snapshot().cadenceSource)
        assertEquals(90.0, engine.snapshot().cadenceRpm)
    }

    // ---------------------------------------------------------------- ride signals

    @Test
    fun `the sensor hears when a ride begins and ends`() {
        connect()
        ride()
        engine.end()
        assertEquals(listOf(true, false), sensor.rideActive)
    }

    @Test
    fun `a sensor that throws on a ride signal is recorded, and the ride goes on`() {
        sensor.failRideSignal = true
        connect()
        ride()
        assertTrue(log.eventsOf("link_error").any { "link=cadence call=ride_active" in it.detail })
        engine.end()
        assertTrue(log.eventsOf("link_error").any { "link=cadence call=ride_inactive" in it.detail })
    }

    @Test
    fun `without a sensor link nothing about cadence sources is recorded`() {
        val time = VirtualTime()
        val client = FakeGattClient()
        val link = FtmsTrainerLink(client, time)
        val engine = SessionEngine(time, time, link)
        FakeFtmsTrainer(time, client).withoutCadence()
        val log = MemoryLog()
        link.connect(kickr)
        time.advance(100)
        engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 150))), log)
        time.advance(5_000)
        assertTrue(log.eventsOf("cadence_source").isEmpty())
        assertNull(engine.snapshot().cadenceRpm)
        assertNull(engine.snapshot().cadenceSensor)
    }
}
