package org.wattframe.engine.heartrate

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.HeartRateListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.MemoryLog
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideSetup
import org.wattframe.engine.RideState
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.GattClient
import org.wattframe.engine.ble.GattConnection
import org.wattframe.engine.ble.GattId
import org.wattframe.engine.ble.GattListener
import org.wattframe.engine.ble.bytes
import org.wattframe.engine.sim.SimulatedTrainer
import org.wattframe.engine.steady

class HeartRateConnectionTest {

    private val strap = "C4:12:34:56:78:9A"
    private val measurement = HeartRateConnection.MEASUREMENT

    private class Rig {
        val time = VirtualTime()
        val gatt = FakeGattClient()
        val link = HeartRateConnection(time, gatt)
        val states = ArrayList<LinkState>()
        val beats = ArrayList<Int>()
        val events = ArrayList<String>()

        init {
            link.listener = object : HeartRateListener {
                override fun onLinkState(state: LinkState) {
                    states.add(state)
                }

                override fun onHeartRate(bpm: Int) {
                    beats.add(bpm)
                }
            }
            link.onEvent = { type, detail -> events.add("$type $detail".trim()) }
        }

        /** The strap accepts the connection that waits and offers its heart rate. */
        fun accept(c: FakeGattConnection = gatt.last) {
            c.connected()
            c.discovered(MEASUREMENT_ID)
            c.answer()
        }
    }

    @Test
    fun `the rider's connect goes from trying to ready, with notifications on`() {
        val r = Rig()
        r.link.connect(strap)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        val c = r.gatt.last
        assertEquals(strap, c.address)
        assertFalse(c.autoConnect, "the first attempt is direct")
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.READY), r.states)
        assertEquals(listOf("discover", "enable 180d/2a37 notify"), c.started.map { it.toString() })
        assertNull(r.link.problem)
        assertEquals(strap, r.link.address)
    }

    @Test
    fun `each heart rate goes to the listener, a packet without one is skipped`() {
        val r = Rig()
        r.link.connect(strap)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement)
        // Before READY: not passed on.
        c.notify(measurement, bytes("0048"))
        c.answer()
        c.notify(measurement, bytes("0048"))
        c.notify(measurement, bytes("00b9"))
        c.notify(measurement, bytes("0000")) // 0 bpm: missing
        c.notify(measurement, bytes("00")) // too short
        c.notify(GattId(0x180F, 0x2A19), bytes("0050")) // another characteristic
        c.notify(measurement, bytes("189804")) // energy announced, cut
        assertEquals(listOf(72, 185, 152), r.beats)
    }

    @Test
    fun `a device without the Heart Rate service is given up, also during a ride`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(strap)
        val c = r.gatt.last
        c.connected()
        c.discovered(GattId(0x1826, 0x2AD2))
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(HeartRateProblem.NO_HEART_RATE, r.link.problem)
        assertTrue(c.closed)
        r.time.advance(120_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `without a ride a lost connection is not tried again`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        r.gatt.last.disconnected(8)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(HeartRateProblem.LOST, r.link.problem)
        assertTrue(r.gatt.last.closed)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `an attempt Android gives up before the strap answered is no answer, a lost connection is lost`() {
        val r = Rig()
        // Android's own give-up, after about 30 s: before the link's limit.
        r.link.connect(strap)
        r.time.advance(30_000)
        r.gatt.last.disconnected(133)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(HeartRateProblem.TIMEOUT, r.link.problem)

        // It answered, then went during the setup.
        r.link.connect(strap)
        r.gatt.last.connected()
        r.gatt.last.disconnected(8)
        assertEquals(HeartRateProblem.LOST, r.link.problem)

        // It was in use, then went; the rider's next Connect finds it off.
        r.link.connect(strap)
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
        r.gatt.last.disconnected(8)
        assertEquals(HeartRateProblem.LOST, r.link.problem)
        r.link.connect(strap)
        r.gatt.last.disconnected(133)
        assertEquals(HeartRateProblem.TIMEOUT, r.link.problem)
    }

    @Test
    fun `without a ride a failed attempt is not tried again`() {
        val r = Rig()
        r.link.connect(strap)
        r.gatt.last.disconnected(133)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.IDLE), r.states)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `during a ride a lost connection is tried again, direct and background in turn`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        r.link.setRideActive(true)

        r.gatt.last.disconnected(8)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        assertEquals(1, r.gatt.connections.size)
        r.time.advance(HeartRateConnection.RETRY_MS)
        assertEquals(2, r.gatt.connections.size)
        assertFalse(r.gatt.last.autoConnect, "the first attempt after READY is direct")

        r.gatt.last.disconnected(133)
        r.time.advance(HeartRateConnection.RETRY_MS)
        assertTrue(r.gatt.last.autoConnect)
        r.gatt.last.disconnected(133)
        r.time.advance(HeartRateConnection.RETRY_MS)
        assertFalse(r.gatt.last.autoConnect)

        r.accept()
        assertEquals(LinkState.READY, r.link.state)
        assertEquals(4, r.gatt.connections.size)
        assertEquals(1, r.gatt.connections.count { !it.closed })
        assertEquals(
            listOf(LinkState.RECONNECTING, LinkState.READY, LinkState.RECONNECTING, LinkState.READY),
            r.states,
        )
        r.gatt.last.notify(measurement, bytes("0064"))
        assertEquals(listOf(100), r.beats)
    }

    @Test
    fun `the end of a ride stops an attempt under way and the one that waits`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        r.link.setRideActive(true)

        // An attempt under way.
        r.gatt.last.disconnected(8)
        r.time.advance(HeartRateConnection.RETRY_MS)
        val trying = r.gatt.last
        r.link.setRideActive(false)
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(trying.closed)
        r.time.advance(600_000)
        assertEquals(2, r.gatt.connections.size)

        // A retry that waits.
        r.link.connect(strap)
        r.accept()
        r.link.setRideActive(true)
        r.gatt.last.disconnected(8)
        r.link.setRideActive(false)
        assertEquals(LinkState.IDLE, r.link.state)
        r.time.advance(600_000)
        assertEquals(3, r.gatt.connections.size)
    }

    @Test
    fun `a connection that is ready when the ride ends stays, but is not tried again once lost`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        r.link.setRideActive(true)
        r.link.setRideActive(false)
        assertEquals(LinkState.READY, r.link.state)
        r.gatt.last.disconnected(8)
        assertEquals(LinkState.IDLE, r.link.state)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `a ride never connects a monitor that is not connected`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.time.advance(600_000)
        assertEquals(0, r.gatt.connections.size)
        assertEquals(LinkState.IDLE, r.link.state)

        // Lost before the ride began: it stays lost.
        r.link.setRideActive(false)
        r.link.connect(strap)
        r.accept()
        r.gatt.last.disconnected(8)
        r.link.setRideActive(true)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `an attempt that cannot start is tried again after 5 s during a ride, and not without`() {
        val r = Rig()
        r.gatt.refuse = true
        r.link.connect(strap)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(HeartRateProblem.CANNOT_START, r.link.problem)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.IDLE), r.states)

        r.link.setRideActive(true)
        r.link.connect(strap)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        r.time.advance(HeartRateConnection.CANNOT_START_RETRY_MS - 1)
        r.gatt.refuse = false
        assertEquals(0, r.gatt.connections.size)
        r.time.advance(1)
        assertEquals(1, r.gatt.connections.size)
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
    }

    @Test
    fun `every step has a time limit`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(strap)

        // The connection never comes.
        r.time.advance(HeartRateConnection.CONNECT_TIMEOUT_MS)
        assertEquals(HeartRateProblem.TIMEOUT, r.link.problem)
        assertTrue(r.gatt.connections[0].closed)
        assertEquals(LinkState.RECONNECTING, r.link.state)

        // A background attempt has longer.
        r.time.advance(HeartRateConnection.RETRY_MS)
        assertTrue(r.gatt.last.autoConnect)
        r.time.advance(HeartRateConnection.CONNECT_TIMEOUT_MS)
        assertEquals(2, r.gatt.connections.size)
        r.time.advance(HeartRateConnection.AUTO_CONNECT_TIMEOUT_MS - HeartRateConnection.CONNECT_TIMEOUT_MS)
        assertTrue(r.gatt.connections[1].closed)

        // Connected, but the services never come.
        r.time.advance(HeartRateConnection.RETRY_MS)
        r.gatt.last.connected()
        r.time.advance(HeartRateConnection.SETUP_TIMEOUT_MS)
        assertTrue(r.gatt.connections[2].closed)
        assertTrue(r.events.last().startsWith("hr_failed problem=timeout step=setup"), r.events.last())

        // Services, but notifications are never switched on: the queue's own limit (5 s).
        r.time.advance(HeartRateConnection.RETRY_MS)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement)
        r.time.advance(5_000)
        assertTrue(c.closed)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        assertTrue(r.events.last().contains("problem=timeout"), r.events.last())

        // And then it works.
        r.time.advance(HeartRateConnection.RETRY_MS)
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
    }

    @Test
    fun `a refused step counts as a lost connection`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(strap)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement)
        c.answer(ok = false)
        assertTrue(c.closed)
        assertEquals(HeartRateProblem.LOST, r.link.problem)
        assertEquals(LinkState.RECONNECTING, r.link.state)

        r.time.advance(HeartRateConnection.RETRY_MS)
        val d = r.gatt.last
        d.connected()
        d.discovered(measurement, ok = false)
        assertTrue(d.closed)
        assertEquals(LinkState.RECONNECTING, r.link.state)
    }

    @Test
    fun `the rider's disconnect ends everything, also during a ride`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(strap)
        r.accept()
        r.link.disconnect()
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(r.gatt.last.closed)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
        assertNull(r.link.problem)
    }

    @Test
    fun `connecting another strap drops the first`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        val first = r.gatt.last
        r.link.connect("C4:00:00:00:00:01")
        assertTrue(first.closed)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        r.accept()
        assertEquals("C4:00:00:00:00:01", r.gatt.last.address)
        // The same strap again while connected changes nothing.
        r.link.connect("C4:00:00:00:00:01")
        assertEquals(2, r.gatt.connections.size)
    }

    @Test
    fun `the attempts are recorded as events`() {
        val r = Rig()
        r.link.connect(strap)
        r.accept()
        r.gatt.last.disconnected(19)
        assertEquals(
            listOf(
                "hr_connect_attempt n=1 auto=false",
                "hr_connected",
                "hr_ready",
                "hr_failed problem=lost status=19 was=ready",
            ),
            r.events,
        )
    }

    // ------------------------------------------- callbacks that call back into the link

    @Test
    fun `a ride that ends inside the attempt's event opens no connection`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(strap)
        r.accept()
        r.link.onEvent = { type, detail ->
            r.events.add("$type $detail".trim())
            if (type == "hr_connect_attempt") r.link.setRideActive(false)
        }
        r.gatt.last.disconnected(8)
        r.time.advance(HeartRateConnection.RETRY_MS)
        assertEquals(1, r.gatt.connections.size, "the retry opened nothing")
        assertEquals(LinkState.IDLE, r.link.state)
        r.time.advance(120_000)
        assertEquals(1, r.gatt.connections.size)
        assertTrue(r.gatt.connections.all { it.closed })
        assertEquals(LinkState.IDLE, r.states.last())
    }

    @Test
    fun `a disconnect inside the ready event leaves the link idle`() {
        val r = Rig()
        r.link.onEvent = { type, _ -> if (type == "hr_ready") r.link.disconnect() }
        r.link.connect(strap)
        r.accept()
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(r.gatt.last.closed)
        // The listener heard READY before the event: the link was ready when it said so.
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.READY, LinkState.IDLE), r.states)
    }

    @Test
    fun `a ride started from the loss event does not get the lost strap`() {
        val time = VirtualTime()
        val gatt = FakeGattClient()
        val link = HeartRateConnection(time, gatt)
        val trainer = SimulatedTrainer(time, time)
        val engine = SessionEngine(time, time, trainer, link)
        val log = MemoryLog()
        trainer.connect()
        link.connect(strap)
        gatt.last.connected()
        gatt.last.discovered(measurement)
        gatt.last.answer()
        gatt.last.notify(measurement, bytes("0078"))
        assertEquals(120, engine.snapshot().heartRateBpm)

        // Lost before any ride; the recording's callback starts one on hearing it.
        link.onEvent = { type, _ ->
            if (type == "hr_failed") engine.start(RideSetup(RideMode.PLAN, listOf(steady(60, 100))), log)
        }
        gatt.last.disconnected(8)
        assertEquals(RideState.RUNNING, engine.snapshot().state)
        assertNull(log.rows.first().heartRateBpm)
        assertEquals(LinkState.IDLE, link.state)
        time.advance(120_000)
        assertEquals(1, gatt.connections.size, "a strap lost before the ride is not tried again")
    }

    @Test
    fun `a connection returned for an attempt that was replaced meanwhile is closed`() {
        val time = VirtualTime()
        val fake = FakeGattClient()
        var returned: GattConnection? = null
        // A layer that calls back before connect returns, against the contract.
        val client = GattClient { address, auto, listener ->
            fake.connect(address, auto, listener).also {
                listener.onDisconnected(133)
                returned = it
            }
        }
        val link = HeartRateConnection(time, client)
        link.connect(strap)
        assertEquals(LinkState.IDLE, link.state)
        assertTrue((returned as FakeGattConnection).closed)
        time.advance(120_000)
        assertEquals(1, fake.connections.size)
    }

    @Test
    fun `another strap connected from inside the state callback is tried once, and again 5 s later`() {
        val time = VirtualTime()
        val client = KeepingClient(time)
        val link = HeartRateConnection(time, client)
        link.setRideActive(true)
        var swapped = false
        link.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) {
                if (swapped) return
                swapped = true
                link.connect(other)
            }

            override fun onHeartRate(bpm: Int) = Unit
        }
        client.fake.refuse = true
        link.connect(strap)
        client.fake.refuse = false
        time.advance(HeartRateConnection.CANNOT_START_RETRY_MS)
        assertEquals(listOf("$other auto=false at 0", "$other auto=true at 5000"), client.calls)
    }

    @Test
    fun `callbacks of a replaced connection reach nothing`() {
        val time = VirtualTime()
        val client = KeepingClient(time)
        val link = HeartRateConnection(time, client)
        val beats = ArrayList<Int>()
        link.listener = object : HeartRateListener {
            override fun onLinkState(state: LinkState) = Unit

            override fun onHeartRate(bpm: Int) {
                beats.add(bpm)
            }
        }
        link.setRideActive(true)
        link.connect(strap)
        val a = client.fake.last
        a.connected()
        a.discovered(measurement)
        a.answer()
        assertEquals(LinkState.READY, link.state)

        link.connect(other)
        val b = client.fake.last
        b.connected()
        // The first strap's connection is closed, but Android may still have its callbacks on the way.
        val stale = client.listeners[0]
        stale.onDisconnected(8)
        stale.onConnected()
        stale.onServicesDiscovered(true)
        stale.onNotificationsEnabled(measurement, true)
        stale.onChanged(measurement, bytes("0050"))
        assertEquals(LinkState.RECONNECTING, link.state)
        assertFalse(b.closed)
        assertEquals(listOf("discover"), b.started.map { it.toString() })
        assertEquals(2, client.fake.connections.size)

        b.discovered(measurement)
        stale.onNotificationsEnabled(measurement, false)
        b.answer()
        assertEquals(LinkState.READY, link.state)
        stale.onChanged(measurement, bytes("0050"))
        b.notify(measurement, bytes("0048"))
        assertEquals(listOf(72), beats)
        assertEquals(other, link.address)
    }

    /** A client that keeps every listener it was given and when each attempt was made. */
    private class KeepingClient(private val time: VirtualTime) : GattClient {
        val fake = FakeGattClient()
        val calls = ArrayList<String>()
        val listeners = ArrayList<GattListener>()
        private val t0 = time.monoMs()

        override fun connect(address: String, autoConnect: Boolean, listener: GattListener): GattConnection? {
            calls.add("$address auto=$autoConnect at ${time.monoMs() - t0}")
            listeners.add(listener)
            return fake.connect(address, autoConnect, listener)
        }
    }

    private companion object {
        val MEASUREMENT_ID = HeartRateConnection.MEASUREMENT
        const val other = "C4:00:00:00:00:02"
    }
}
