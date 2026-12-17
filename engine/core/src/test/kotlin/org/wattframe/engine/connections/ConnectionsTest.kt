package org.wattframe.engine.connections

import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.LinkState
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.bytes
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.cadence.CadenceProblem
import org.wattframe.engine.cadence.CadenceSensorConnection
import org.wattframe.engine.cadence.CscPackets
import org.wattframe.engine.ftms.FakeFtmsTrainer
import org.wattframe.engine.ftms.FtmsTrainerLink
import org.wattframe.engine.heartrate.HeartRateConnection
import org.wattframe.engine.heartrate.HeartRateProblem
import org.wattframe.engine.recording.SessionStore
import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

class ConnectionsTest {
    private val folder: File = Files.createTempDirectory("wattframe-connections-test").toFile()

    @AfterTest
    fun cleanUp() {
        folder.deleteRecursively()
    }

    private val kickr = Device("C4:7C:8D:6A:4F:2A", "KICKR CORE 5A1B")
    private val other = Device("D0:11:22:33:44:55", "Other trainer")
    private val strap = Device("F0:11:22:33:44:55", "HRM-Pro")
    private val sensor = Device("D0:11:22:33:77:D1", null)

    /** Remembered devices kept in memory, with a write that can fail. */
    private class MemoryDevices(var kept: Remembered = Remembered()) : DeviceMemory {
        var reads = 0
        var failWrites = false

        override fun read(): Remembered {
            reads++
            return kept
        }

        override fun write(remembered: Remembered) {
            if (failWrites) throw IOException("disk full")
            kept = remembered
        }
    }

    /** The app's engine, controller and connections, on a fake trainer, strap and cadence sensor. */
    private inner class Rig(
        val memory: MemoryDevices = MemoryDevices(),
        realDevices: Boolean = true,
    ) {
        val time = VirtualTime()
        val trainerGatt = FakeGattClient()
        val strapGatt = FakeGattClient()
        val sensorGatt = FakeGattClient()
        val fakeTrainer = FakeFtmsTrainer(time, trainerGatt)
        val simTrainer = SimulatedTrainer(time, time, 1L)
        val simHeartRate = SimulatedHeartRate(time, time, simTrainer, 200, 2L)
        val ftms = FtmsTrainerLink(trainerGatt, time)
        val hr = HeartRateConnection(time, strapGatt)
        val csc = CadenceSensorConnection(time, time, sensorGatt)
        val connections = Connections(
            time, memory, simTrainer, simHeartRate,
            if (realDevices) Connections.RealLinks(ftms, hr, csc) else null,
        )
        val engine = SessionEngine(time, time, connections.trainer, connections.heartRate, connections.cadence)
        val store = SessionStore(File(folder, "sessions"))
        val controller = Controller(engine, store, time, "simulated", connections)
        val updates = ArrayList<Map<String, Any?>>()

        init {
            controller.output = object : Controller.Output {
                override fun update(state: Map<String, Any?>) {
                    updates.add(state)
                }

                override fun rideEnded(result: Map<String, Any?>) {}
            }
            connections.start()
        }

        fun startFree(): String = controller.start(free)["result"] as String

        @Suppress("UNCHECKED_CAST")
        fun devices(): Map<String, Any?> = controller.state()["devices"] as Map<String, Any?>

        @Suppress("UNCHECKED_CAST")
        fun trainerStatus(): Map<String, Any?>? = devices()["trainer"] as Map<String, Any?>?

        @Suppress("UNCHECKED_CAST")
        fun sensorStatus(): Map<String, Any?>? = devices()["cadence"] as Map<String, Any?>?

        /** The sensor accepts the connection that waits: it measures the crank. */
        fun acceptSensor() {
            val c = sensorGatt.last
            c.connected()
            c.discovered(CadenceSensorConnection.MEASUREMENT, CadenceSensorConnection.FEATURE)
            c.answer(value = bytes(CscPackets.FEATURE_CRANK))
            c.answer()
        }

        /** [seconds] of pedalling at 60 rpm: one crank turn and one sensor reading a second. */
        fun pedal(seconds: Int) {
            repeat(seconds) {
                time.advance(1_000)
                turns++
                sensorGatt.last.notify(CadenceSensorConnection.MEASUREMENT, CscPackets.crank(turns, turns * 1024))
            }
        }

        private var turns = 0

        /** The strap accepts the connection that waits and switches its heart rate on. */
        fun acceptStrap() {
            val c = strapGatt.last
            c.connected()
            c.discovered(HeartRateConnection.MEASUREMENT)
            c.answer()
        }
    }

    private val free = mapOf("mode" to "free", "target" to mapOf("watts" to 150))

    @Test
    fun `without a real trainer remembered, rides use the simulated trainer, connected at start`() {
        val r = Rig()
        assertTrue(r.connections.simulated)
        assertEquals(LinkState.READY, r.engine.snapshot().trainer)
        assertEquals(LinkState.READY, r.engine.snapshot().heartRate)
        assertEquals(true, r.devices()["simulated"])
        assertEquals(true, r.devices()["available"])
        assertNull(r.devices()["trainer"])
        assertEquals("started", r.startFree())
        r.time.advance(3_000)
        r.controller.end()
        val id = r.store.ids().single()
        assertEquals("simulated", r.store.read(id)!!.header.source)
        assertTrue(r.trainerGatt.connections.isEmpty(), "nothing real was tried")
    }

    @Test
    fun `a remembered trainer is the one in use at launch, but nothing connects until the rider's Connect`() {
        val r = Rig(MemoryDevices(Remembered(trainer = kickr, heartRate = strap)))
        assertFalse(r.connections.simulated)
        assertEquals(LinkState.IDLE, r.engine.snapshot().trainer)
        assertEquals(LinkState.IDLE, r.engine.snapshot().heartRate)
        assertEquals(LinkState.IDLE, r.simTrainer.state, "the simulated trainer is not connected")
        r.time.advance(10 * 60_000)
        assertTrue(r.trainerGatt.connections.isEmpty())
        assertTrue(r.strapGatt.connections.isEmpty())
        // No fallback: without the real trainer there is no ride.
        assertEquals("trainer_not_ready", r.startFree())
        assertTrue(r.store.ids().isEmpty())
        val status = r.trainerStatus()!!
        assertEquals(kickr.id, status["id"])
        assertEquals(kickr.name, status["name"])
        assertEquals("idle", status["state"])
    }

    @Test
    fun `Connect with a new trainer remembers it and takes the simulated trainer's place`() {
        val r = Rig()
        assertTrue(r.connections.connect(DeviceKind.TRAINER, kickr))
        assertEquals(kickr, r.memory.kept.trainer)
        assertFalse(r.connections.simulated)
        assertTrue(r.simTrainer.state != LinkState.READY, "the simulated trainer stopped")
        assertTrue(r.simHeartRate.state != LinkState.READY, "and so did its heart rate")
        assertEquals(LinkState.RECONNECTING, r.engine.snapshot().trainer)
        assertEquals(LinkState.IDLE, r.engine.snapshot().heartRate, "no strap: no heart rate, never a simulated one")
        r.time.advance(200)
        assertEquals(LinkState.READY, r.engine.snapshot().trainer)
        assertEquals(kickr.id, r.trainerGatt.last.address)
        assertEquals("ready", r.trainerStatus()!!["phase"])
    }

    @Test
    fun `the trainer's cadence and target power are in its status while it is ready, and null otherwise`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        assertNull(r.trainerStatus()!!["sendsCadence"], "not known while it connects")
        assertNull(r.trainerStatus()!!["targetPower"])
        r.time.advance(200)
        assertEquals(true, r.trainerStatus()!!["sendsCadence"])
        assertEquals(true, r.trainerStatus()!!["targetPower"])
        assertTrue(r.connections.disconnect(DeviceKind.TRAINER))
        assertNull(r.trainerStatus()!!["sendsCadence"], "read again on each connection")
        assertNull(r.trainerStatus()!!["targetPower"])

        // A trainer that says it has neither.
        val other = Rig()
        other.fakeTrainer.feature = "00400000 00200000"
        other.fakeTrainer.sendsCadence = false
        other.connections.connect(DeviceKind.TRAINER, kickr)
        other.time.advance(200)
        assertEquals("ready", other.trainerStatus()!!["phase"])
        assertEquals(false, other.trainerStatus()!!["sendsCadence"])
        assertEquals(false, other.trainerStatus()!!["targetPower"])
    }

    @Test
    fun `the heart rate monitor's status has no trainer capabilities`() {
        val r = Rig()
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        @Suppress("UNCHECKED_CAST")
        val status = r.devices()["heartRate"] as Map<String, Any?>
        assertEquals("ready", status["state"])
        assertNull(status["sendsCadence"])
        assertNull(status["targetPower"])
    }

    @Test
    fun `Connect without an id connects the remembered trainer again, without a search`() {
        val r = Rig(MemoryDevices(Remembered(trainer = kickr)))
        assertTrue(r.connections.connect(DeviceKind.TRAINER, null))
        r.time.advance(200)
        assertEquals(kickr.id, r.trainerGatt.last.address)
        assertEquals(LinkState.READY, r.engine.snapshot().trainer)
    }

    @Test
    fun `Connect without an id and nothing remembered does nothing`() {
        val r = Rig()
        assertFalse(r.connections.connect(DeviceKind.TRAINER, null))
        assertTrue(r.connections.simulated)
    }

    @Test
    fun `a ride on the real trainer is recorded as ftms, with the trainer's cadence and its events`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        assertEquals("starting", r.startFree(), "control is asked for first")
        r.time.advance(5_000)
        assertEquals("running", r.controller.state()["state"])
        r.controller.end()
        val ride = r.store.read(r.store.ids().single())!!
        assertEquals("ftms", ride.header.source)
        assertTrue(ride.rows.isNotEmpty())
        assertTrue(ride.rows.any { it.cadenceRpm == 90.0 }, "the trainer's own cadence")
        assertTrue(ride.rows.all { it.heartRateBpm == null }, "no strap: no heart rate, never a simulated one")
        val types = ride.events.map { it.type }
        assertTrue("ftms_cp_write" in types, "the link's requests are recorded: $types")
        assertTrue("ftms_cp_response" in types)
        assertEquals("session_end", types.last(), "nothing after the end")
    }

    @Test
    fun `the trainer in use cannot change while a ride exists or a start waits`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        assertEquals("starting", r.startFree())
        assertFalse(r.connections.connect(DeviceKind.TRAINER, other), "not while the start waits")
        r.time.advance(1_000)
        assertFalse(r.connections.connect(DeviceKind.TRAINER, other), "not during the ride")
        assertFalse(r.connections.forget(DeviceKind.TRAINER))
        assertEquals(kickr, r.memory.kept.trainer)
        assertTrue(r.connections.connect(DeviceKind.TRAINER, kickr), "the same trainer again is fine")
        r.controller.end()
        assertTrue(r.connections.connect(DeviceKind.TRAINER, other), "after the ride")
        assertEquals(other, r.memory.kept.trainer)
    }

    @Test
    fun `the simulated trainer cannot be swapped for a real one during a ride`() {
        val r = Rig()
        assertEquals("started", r.startFree())
        assertFalse(r.connections.connect(DeviceKind.TRAINER, kickr))
        assertTrue(r.connections.simulated)
        assertNull(r.memory.kept.trainer)
    }

    @Test
    fun `during a ride a lost trainer is tried again, and once the ride ends nothing is tried`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        r.startFree()
        r.time.advance(2_000)
        r.fakeTrainer.present = false
        r.trainerGatt.last.disconnected(8)
        r.time.advance(10_000)
        assertEquals(2, r.trainerGatt.connections.size, "tried again during the ride")
        assertEquals("hold", r.controller.state()["state"])
        r.controller.end()
        assertEquals(LinkState.IDLE, r.ftms.state)
        val attempts = r.trainerGatt.connections.size
        r.time.advance(10 * 60_000)
        assertEquals(attempts, r.trainerGatt.connections.size, "no attempt after the ride")
    }

    @Test
    fun `without a ride a lost trainer is not tried again`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        r.fakeTrainer.present = false
        r.trainerGatt.last.disconnected(8)
        r.time.advance(10 * 60_000)
        assertEquals(1, r.trainerGatt.connections.size)
        assertEquals(LinkState.IDLE, r.engine.snapshot().trainer)
        assertEquals("lost", r.trainerStatus()!!["problem"])
    }

    @Test
    fun `Bluetooth off without a ride disconnects every device, and nothing is tried again`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        assertEquals(LinkState.READY, r.ftms.state)
        assertEquals(LinkState.READY, r.hr.state)
        assertEquals(LinkState.READY, r.csc.state)

        // Android says nothing about the connections themselves.
        r.connections.bluetoothOff()
        r.connections.bluetoothOff() // turning off, then off
        assertEquals("idle", r.trainerStatus()!!["state"])
        assertEquals("lost", r.trainerStatus()!!["problem"])
        assertEquals(LinkState.IDLE, r.hr.state)
        assertEquals(LinkState.IDLE, r.csc.state)
        assertTrue(r.trainerGatt.last.closed && r.strapGatt.last.closed && r.sensorGatt.last.closed)
        r.time.advance(60_000)
        assertEquals(1, r.trainerGatt.connections.size, "only the rider connects")
        assertEquals(1, r.strapGatt.connections.size)

        assertTrue(r.connections.connect(DeviceKind.TRAINER, null))
        r.time.advance(200)
        assertEquals(LinkState.READY, r.ftms.state)
    }

    @Test
    fun `Bluetooth off during a ride holds it, and the devices come back by themselves`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        r.time.advance(200)
        r.startFree()
        r.time.advance(3_000)
        assertEquals("running", r.controller.state()["state"])

        // While Bluetooth is off, no attempt can even start.
        val lost = r.trainerGatt.last
        r.trainerGatt.refuse = true
        r.strapGatt.refuse = true
        r.connections.bluetoothOff()
        assertEquals("hold", r.controller.state()["state"])
        assertEquals(LinkState.RECONNECTING, r.ftms.state)
        assertEquals(LinkState.RECONNECTING, r.hr.state)
        r.time.advance(20_000)
        assertEquals(LinkState.RECONNECTING, r.ftms.state, "failed attempts do not stop the next ones")
        assertEquals(LinkState.RECONNECTING, r.hr.state)
        assertEquals(1, r.trainerGatt.connections.size)

        // Off again while an attempt is open: it ends, and another one follows.
        r.trainerGatt.refuse = false
        r.strapGatt.refuse = false
        r.fakeTrainer.present = false
        r.time.advance(6_000)
        val open = r.trainerGatt.last
        assertEquals(2, r.trainerGatt.connections.size)
        assertFalse(open.closed)
        r.connections.bluetoothOff()
        assertTrue(open.closed)

        r.fakeTrainer.present = true
        r.time.advance(6_000)
        r.acceptStrap()
        assertEquals(LinkState.READY, r.ftms.state)
        assertEquals(LinkState.READY, r.hr.state)
        // Android reports the first connection's end only now.
        lost.listener.onDisconnected(8)
        assertEquals(LinkState.READY, r.ftms.state)
        assertEquals("hold", r.controller.state()["state"], "only the rider's Resume goes on")
        assertEquals(emptyList(), r.fakeTrainer.writes(), "nothing is sent before Resume")

        r.controller.resume()
        r.time.advance(1_000)
        assertEquals("running", r.controller.state()["state"])
        assertEquals(listOf("00", "059600"), r.fakeTrainer.writes())
    }

    @Test
    fun `a ride that ends while Bluetooth is off leaves no old reason once Bluetooth is on again`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        r.startFree()
        r.time.advance(3_000)

        // Bluetooth goes off in the ride: no attempt can start, and each one saves its reason.
        r.trainerGatt.refuse = true
        r.strapGatt.refuse = true
        r.sensorGatt.refuse = true
        r.connections.bluetoothOff()
        r.time.advance(20_000)
        assertEquals("cannot_connect", r.trainerStatus()!!["problem"])
        assertEquals(HeartRateProblem.CANNOT_START, r.hr.problem)
        assertEquals(CadenceProblem.CANNOT_START, r.csc.problem)

        // The ride ends and the devices stop trying, still with Bluetooth off: the reason is true.
        r.controller.end()
        r.time.advance(1_000)
        assertEquals("idle", r.trainerStatus()!!["state"])
        assertEquals("cannot_connect", r.trainerStatus()!!["problem"])
        assertEquals(HeartRateProblem.CANNOT_START, r.hr.problem)
        assertEquals(CadenceProblem.CANNOT_START, r.csc.problem)

        // Bluetooth is on again: nothing says it is off, and nothing is tried by itself.
        r.trainerGatt.refuse = false
        r.strapGatt.refuse = false
        r.sensorGatt.refuse = false
        val attempts = listOf(r.trainerGatt, r.strapGatt, r.sensorGatt).map { it.connections.size }
        r.connections.bluetoothOn()
        assertEquals("idle", r.trainerStatus()!!["state"])
        assertNull(r.trainerStatus()!!["problem"])
        assertNull(r.hr.problem)
        assertNull(r.csc.problem)
        r.time.advance(60_000)
        assertEquals(
            attempts,
            listOf(r.trainerGatt, r.strapGatt, r.sensorGatt).map { it.connections.size },
            "only the rider connects",
        )
    }

    @Test
    fun `Bluetooth on again while a ride still retries leaves lost, also after the ride ends`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        r.startFree()
        r.time.advance(3_000)

        r.trainerGatt.refuse = true
        r.strapGatt.refuse = true
        r.sensorGatt.refuse = true
        r.connections.bluetoothOff()
        r.time.advance(20_000)

        // On again, but the devices are not there yet: still trying.
        r.fakeTrainer.present = false
        r.trainerGatt.refuse = false
        r.strapGatt.refuse = false
        r.sensorGatt.refuse = false
        r.connections.bluetoothOn()
        r.time.advance(6_000)
        r.controller.end()
        r.time.advance(1_000)
        assertEquals("lost", r.trainerStatus()!!["problem"])
        assertEquals(HeartRateProblem.LOST, r.hr.problem)
        assertEquals(CadenceProblem.LOST, r.csc.problem)
    }

    @Test
    fun `Bluetooth on again keeps a reason that is still true`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        r.time.advance(200)
        r.fakeTrainer.present = false
        r.trainerGatt.last.disconnected(8)
        r.hr.bluetoothOff() // the strap: lost, as Android would not tell
        r.time.advance(10_000)
        assertEquals("lost", r.trainerStatus()!!["problem"])
        assertEquals(HeartRateProblem.LOST, r.hr.problem)

        r.connections.bluetoothOn()
        assertEquals("lost", r.trainerStatus()!!["problem"], "a lost trainer stays lost")
        assertEquals(HeartRateProblem.LOST, r.hr.problem, "a lost strap stays lost")
    }

    @Test
    fun `Bluetooth off with nothing connected changes nothing`() {
        val r = Rig(MemoryDevices(Remembered(trainer = kickr, heartRate = strap)))
        r.connections.bluetoothOff()
        assertEquals("idle", r.trainerStatus()!!["state"])
        assertNull(r.trainerStatus()!!["problem"])
    }

    @Test
    fun `a trainer that is READY when the ride ends stays connected`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        r.startFree()
        r.time.advance(3_000)
        r.controller.end()
        r.time.advance(1_000)
        assertEquals(LinkState.READY, r.ftms.state)
        assertEquals(1, r.trainerGatt.connections.size)
    }

    @Test
    fun `Disconnect drops the connection and keeps the device`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        assertTrue(r.connections.disconnect(DeviceKind.TRAINER))
        assertEquals(LinkState.IDLE, r.engine.snapshot().trainer)
        assertEquals(kickr, r.memory.kept.trainer)
        assertFalse(r.connections.simulated, "the simulated trainer does not come back")
        r.time.advance(10 * 60_000)
        assertEquals(1, r.trainerGatt.connections.size)
    }

    @Test
    fun `Forget brings the simulated trainer back, and stays forgotten after a restart`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.time.advance(200)
        assertTrue(r.connections.forget(DeviceKind.TRAINER))
        assertNull(r.memory.kept.trainer)
        assertTrue(r.connections.simulated)
        assertEquals(LinkState.READY, r.engine.snapshot().trainer)
        assertTrue(r.trainerGatt.last.closed)
        assertTrue(r.connections.forget(DeviceKind.TRAINER), "forgetting again is not an error")

        val again = Rig(r.memory)
        assertTrue(again.connections.simulated)
        assertNull(again.devices()["trainer"])
    }

    @Test
    fun `a strap is connected and forgotten by the rider, and gives the heart rate with the real trainer`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        assertTrue(r.connections.connect(DeviceKind.HEART_RATE, strap))
        r.acceptStrap()
        r.time.advance(200)
        assertEquals(strap, r.memory.kept.heartRate)
        assertEquals(LinkState.READY, r.engine.snapshot().heartRate)
        assertTrue(r.connections.forget(DeviceKind.HEART_RATE))
        assertNull(r.memory.kept.heartRate)
        assertEquals(LinkState.IDLE, r.engine.snapshot().heartRate)
        assertEquals(kickr, r.memory.kept.trainer, "the trainer stays")
    }

    @Test
    fun `with the simulated trainer, rides keep the simulated heart rate even with a strap connected`() {
        val r = Rig()
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.acceptStrap()
        assertTrue(r.connections.simulated)
        assertTrue(r.connections.heartRate.current === r.simHeartRate)
        assertEquals("ready", (r.devices()["heartRate"] as Map<*, *>)["state"])
    }

    @Test
    fun `a device that cannot be remembered changes nothing`() {
        val r = Rig()
        r.memory.failWrites = true
        assertFailsWith<IOException> { r.connections.connect(DeviceKind.TRAINER, kickr) }
        assertTrue(r.connections.simulated)
        assertTrue(r.trainerGatt.connections.isEmpty())
        assertNull(r.connections.remembered.trainer)
    }

    @Test
    fun `a build without real devices reads nothing remembered and refuses Connect, Disconnect and Forget`() {
        val memory = MemoryDevices(Remembered(trainer = kickr))
        val r = Rig(memory, realDevices = false)
        assertEquals(0, memory.reads)
        assertTrue(r.connections.simulated)
        assertEquals(false, r.devices()["available"])
        assertNull(r.devices()["trainer"])
        assertFalse(r.connections.connect(DeviceKind.TRAINER, kickr))
        assertFalse(r.connections.disconnect(DeviceKind.TRAINER))
        assertFalse(r.connections.forget(DeviceKind.TRAINER))
        assertEquals(LinkState.READY, r.engine.snapshot().trainer)
    }

    @Test
    fun `the interface hears where the trainer is, on a later turn`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.updates.clear()
        r.time.advance(1)
        @Suppress("UNCHECKED_CAST")
        val phases = r.updates.map { ((it["devices"] as Map<String, Any?>)["trainer"] as Map<String, Any?>)["phase"] }
        assertTrue("connecting" in phases || "ready" in phases, "updates: $phases")
    }

    @Test
    fun `many device changes in one turn ask for one update`() {
        val r = Rig()
        r.time.advance(1)
        var changes = 0
        val toController = r.connections.onChange
        r.connections.onChange = {
            changes++
            toController?.invoke()
        }
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.HEART_RATE, strap)
        r.connections.disconnect(DeviceKind.HEART_RATE)
        assertEquals(0, changes, "never from inside the call")
        r.time.advance(1)
        assertEquals(1, changes)
    }

    @Test
    fun `the controller's commands answer with the state, and check their requests`() {
        val r = Rig()
        val answer = r.controller.handle("connectDevice", mapOf("kind" to "trainer", "id" to kickr.id, "name" to kickr.name))
        assertEquals(true, answer.body["done"])
        assertNotNull(answer.body["state"])
        assertEquals(kickr, r.memory.kept.trainer)
        assertEquals(true, r.controller.handle("disconnectDevice", mapOf("kind" to "trainer")).body["done"])
        assertEquals(true, r.controller.handle("forgetDevice", mapOf("kind" to "trainer")).body["done"])
        assertTrue(r.connections.simulated)
        assertEquals(true, r.controller.handle("connectDevice", mapOf("kind" to "cadence", "id" to sensor.id)).body["done"])
        assertEquals(sensor, r.memory.kept.cadence)
    }

    @Test
    fun `a cadence sensor gives the cadence of a real trainer that sends none, and its events are recorded`() {
        val r = Rig()
        r.fakeTrainer.withoutCadence()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        assertTrue(r.connections.connect(DeviceKind.CADENCE, sensor))
        assertEquals(sensor, r.memory.kept.cadence)
        assertEquals("reconnecting", r.sensorStatus()!!["state"])
        r.acceptSensor()
        r.time.advance(200)
        assertEquals("ready", r.sensorStatus()!!["state"])
        assertNull(r.sensorStatus()!!["phase"])
        assertNull(r.sensorStatus()!!["sendsCadence"])
        assertEquals("starting", r.startFree())
        r.pedal(6)
        val state = r.controller.state()
        assertEquals("running", state["state"])
        assertEquals("ready", state["cadenceSensor"])
        assertEquals("sensor", state["cadenceSource"])
        assertEquals(60.0, state["cadenceRpm"])
        r.controller.end()
        val ride = r.store.read(r.store.ids().single())!!
        assertEquals("ftms", ride.header.source)
        assertTrue(ride.rows.any { it.cadenceRpm == 60.0 }, "the sensor's cadence")
        val events = ride.events.map { "${it.type} ${it.detail}".trim() }
        assertTrue("cadence_source source=sensor" in events, "events: $events")
    }

    @Test
    fun `a sensor lost during a real ride is tried again and recorded, and the end of the ride stops it`() {
        val r = Rig()
        r.fakeTrainer.withoutCadence()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        r.startFree()
        r.pedal(6)
        r.sensorGatt.last.disconnected(8)
        r.time.advance(10_000)
        val state = r.controller.state()
        assertEquals("running", state["state"], "a lost sensor does not hold the ride")
        assertEquals("sensor", state["cadenceSource"])
        assertNull(state["cadenceRpm"], "missing, never made up")
        assertTrue(r.sensorGatt.connections.size >= 2, "tried again during the ride")
        r.controller.end()
        assertEquals(LinkState.IDLE, r.csc.state, "the end of the ride stops the attempt")
        val attempts = r.sensorGatt.connections.size
        r.time.advance(60_000)
        assertEquals(attempts, r.sensorGatt.connections.size, "nothing tried after the ride")
        val types = r.store.read(r.store.ids().single())!!.events.map { it.type }
        assertTrue("cadence_failed" in types, "the sensor's own events are recorded: $types")
        assertTrue("cadence_connect_attempt" in types)
        assertEquals("session_end", types.last())
    }

    @Test
    fun `with a trainer that sends cadence, a connected sensor's cadence is not used`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        r.startFree()
        r.pedal(6)
        val state = r.controller.state()
        assertEquals("trainer", state["cadenceSource"])
        assertEquals(90.0, state["cadenceRpm"], "the trainer's own")
    }

    @Test
    fun `with the simulated trainer, a connected sensor stays connected but unused and is not heard`() {
        val r = Rig()
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        assertTrue(r.connections.simulated)
        assertNull(r.connections.cadence!!.current)
        assertEquals(LinkState.IDLE, r.engine.snapshot().cadenceSensor)
        assertEquals("ready", r.sensorStatus()!!["state"])
        assertEquals("started", r.startFree())
        // A sensor lost during a simulated ride is not tried again: the ride does not use it.
        r.sensorGatt.last.disconnected(8)
        r.time.advance(10_000)
        assertEquals(1, r.sensorGatt.connections.size)
        r.controller.end()
        val ride = r.store.read(r.store.ids().single())!!
        assertEquals("simulated", ride.header.source)
        val sensorEvents = ride.events.map { it.type }.filter { it.startsWith("cadence_") && it != "cadence_source" }
        assertTrue(sensorEvents.isEmpty(), "nothing of the sensor in a simulated ride: $sensorEvents")
    }

    @Test
    fun `the real trainer brings the sensor into use, and Forget of the trainer takes it out`() {
        val r = Rig()
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        assertTrue(r.connections.cadence!!.current === r.csc)
        assertEquals(LinkState.READY, r.engine.snapshot().cadenceSensor)
        assertTrue(r.connections.forget(DeviceKind.TRAINER))
        assertNull(r.connections.cadence!!.current)
        assertEquals(LinkState.IDLE, r.engine.snapshot().cadenceSensor)
        assertEquals(sensor, r.memory.kept.cadence, "the sensor stays remembered")
        assertEquals(LinkState.READY, r.csc.state, "and connected")
    }

    @Test
    fun `a sensor remembered with the trainer is in use at launch, but nothing connects until the rider's Connect`() {
        val r = Rig(MemoryDevices(Remembered(trainer = kickr, cadence = sensor)))
        assertTrue(r.connections.cadence!!.current === r.csc)
        r.time.advance(10 * 60_000)
        assertTrue(r.sensorGatt.connections.isEmpty())
        assertEquals("idle", r.sensorStatus()!!["state"])
        assertTrue(r.connections.connect(DeviceKind.CADENCE, null))
        assertEquals(sensor.id, r.sensorGatt.last.address)
    }

    @Test
    fun `the sensor is disconnected and forgotten by the rider, also during a ride`() {
        val r = Rig()
        r.connections.connect(DeviceKind.TRAINER, kickr)
        r.connections.connect(DeviceKind.CADENCE, sensor)
        r.acceptSensor()
        r.time.advance(200)
        r.startFree()
        r.time.advance(5_000)
        assertTrue(r.connections.disconnect(DeviceKind.CADENCE))
        assertEquals("idle", r.sensorStatus()!!["state"])
        assertEquals(sensor, r.memory.kept.cadence)
        r.time.advance(10_000)
        assertEquals(1, r.sensorGatt.connections.size, "the rider's Disconnect is not undone by the ride")
        assertTrue(r.connections.forget(DeviceKind.CADENCE))
        assertNull(r.memory.kept.cadence)
        assertNull(r.sensorStatus())
        assertEquals("running", r.controller.state()["state"], "the ride goes on")
    }

    @Test
    fun `a build without real devices has no cadence sensor`() {
        val r = Rig(MemoryDevices(Remembered(cadence = sensor)), realDevices = false)
        assertNull(r.connections.cadence)
        assertNull(r.engine.snapshot().cadenceSensor)
        assertFalse(r.connections.connect(DeviceKind.CADENCE, sensor))
        assertNull(r.devices()["cadence"])
        assertNull(r.controller.state()["cadenceSensor"])
    }
}

class DeviceFileTest {
    private val folder: File = Files.createTempDirectory("wattframe-devices-test").toFile()
    private val file = File(folder, "devices.csv")

    @AfterTest
    fun cleanUp() {
        folder.deleteRecursively()
    }

    @Test
    fun `nothing kept reads as nothing remembered`() {
        assertEquals(Remembered(), DeviceFile(file).read())
    }

    @Test
    fun `what is written is read back, names with commas and line feeds too`() {
        val kept = Remembered(
            trainer = Device("C4:7C:8D:6A:4F:2A", "KICKR, CORE\nwith \\ a"),
            heartRate = Device("F0:11:22:33:44:55", null),
            cadence = Device("D0:11:22:33:77:D1", "CAD 77D1"),
        )
        DeviceFile(file).write(kept)
        assertEquals(kept, DeviceFile(file).read())
        assertEquals(
            Remembered(heartRate = kept.heartRate, cadence = kept.cadence),
            DeviceFile(file).apply { write(kept.with(DeviceKind.TRAINER, null)) }.read(),
        )
    }

    @Test
    fun `a file written before the cadence sensor reads as it was`() {
        file.writeText("kind,id,name\ntrainer,C4:7C:8D:6A:4F:2A,KICKR\nheart_rate,F0:11:22:33:44:55,\n")
        assertEquals(
            Remembered(trainer = Device("C4:7C:8D:6A:4F:2A", "KICKR"), heartRate = Device("F0:11:22:33:44:55", null)),
            DeviceFile(file).read(),
        )
    }

    @Test
    fun `a damaged file reads as nothing remembered, and a line cut short is left out`() {
        file.writeText("kind,id,name\ntrainer,not an address,X\n")
        assertEquals(Remembered(), DeviceFile(file).read())
        file.writeText("something else\n")
        assertEquals(Remembered(), DeviceFile(file).read())
        file.writeText("kind,id,name\nspeed,C4:7C:8D:6A:4F:2A,X\n")
        assertEquals(Remembered(), DeviceFile(file).read())
        file.writeText("kind,id,name\ntrainer,C4:7C:8D:6A:4F:2A,KICKR\nheart_rate,F0:11:22:33:4")
        assertEquals(Remembered(trainer = Device("C4:7C:8D:6A:4F:2A", "KICKR")), DeviceFile(file).read())
    }

    @Test
    fun `a file cut off in its header reads as nothing remembered`() {
        for (text in listOf("kind,id,name", "kind,id", "")) {
            file.writeText(text)
            assertEquals(Remembered(), DeviceFile(file).read(), "file: \"$text\"")
        }
    }
}

class SlotsTest {
    private val time = VirtualTime()

    @Test
    fun `the engine hears only the trainer in use, and IDLE then the new state when it changes`() {
        val a = SimulatedTrainer(time, time, 1L)
        val b = SimulatedTrainer(time, time, 2L)
        val slot = TrainerSlot(a)
        val heard = ArrayList<String>()
        slot.listener = object : org.wattframe.engine.TrainerListener {
            override fun onLinkState(state: LinkState) {
                heard.add("state $state")
            }

            override fun onData(data: org.wattframe.engine.TrainerData) {
                heard.add("data")
            }

            override fun onTargetResponse(result: org.wattframe.engine.ControlResult) {}

            override fun onControlResponse(result: org.wattframe.engine.ControlResult) {}
        }
        a.connect()
        assertEquals(listOf("state READY"), heard)
        b.connect()
        heard.clear()
        slot.use(b)
        assertEquals(listOf("state IDLE", "state READY"), heard)
        assertTrue(slot.current === b)
        heard.clear()
        a.disconnect()
        assertTrue(heard.isEmpty(), "the old trainer is not heard: $heard")
        time.advance(1_000)
        assertTrue(heard.all { it == "data" } && heard.isNotEmpty(), "only the new trainer's data: $heard")
    }

    @Test
    fun `the heart rate slot hears only the monitor in use`() {
        val trainer = SimulatedTrainer(time, time, 1L)
        val a = SimulatedHeartRate(time, time, trainer, 200, 1L)
        val b = SimulatedHeartRate(time, time, trainer, 200, 2L)
        val slot = HeartRateSlot(a)
        val heard = ArrayList<LinkState>()
        slot.listener = object : org.wattframe.engine.HeartRateListener {
            override fun onLinkState(state: LinkState) {
                heard.add(state)
            }

            override fun onHeartRate(bpm: Int) {}
        }
        a.connect()
        slot.use(b)
        assertEquals(listOf(LinkState.READY, LinkState.IDLE), heard, "b is not connected: only IDLE")
        a.disconnect()
        assertEquals(2, heard.size)
        slot.setRideActive(true)
        assertTrue(b.rideActive)
        assertFalse(a.rideActive)
    }

    @Test
    fun `the cadence slot hears only the sensor in use, and with none it is IDLE and signals go nowhere`() {
        val gatt = FakeGattClient()
        val a = CadenceSensorConnection(time, time, gatt)
        val slot = CadenceSlot(a)
        val heard = ArrayList<LinkState>()
        slot.listener = object : org.wattframe.engine.CadenceListener {
            override fun onLinkState(state: LinkState) {
                heard.add(state)
            }

            override fun onCadence(rpm: Double) {}
        }
        a.connect("D0:11:22:33:77:D1")
        assertEquals(listOf(LinkState.RECONNECTING), heard)
        slot.use(null)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.IDLE), heard)
        assertEquals(LinkState.IDLE, slot.state)
        a.disconnect()
        assertEquals(2, heard.size, "the sensor no longer in use is not heard")
        slot.setRideActive(true)
        a.connect("D0:11:22:33:77:D1")
        gatt.last.disconnected(8)
        time.advance(10_000)
        assertEquals(LinkState.IDLE, a.state, "not told of the ride: not tried again")
        slot.use(a)
        assertTrue(slot.current === a)
    }
}
