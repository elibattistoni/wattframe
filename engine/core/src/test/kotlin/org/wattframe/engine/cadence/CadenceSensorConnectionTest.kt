package org.wattframe.engine.cadence

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.CadenceListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.GattClient
import org.wattframe.engine.ble.GattConnection
import org.wattframe.engine.ble.GattId
import org.wattframe.engine.ble.bytes

/**
 * The cadence sensor link. Its connection rules are the heart rate monitor's
 * (`HeartRateConnectionTest` covers them in full); here: the same rules on this link, and what
 * differs: CSC Feature, crank data and the cadence worked out from it.
 */
class CadenceSensorConnectionTest {

    private val sensor = "D0:12:34:56:78:9A"
    private val measurement = CadenceSensorConnection.MEASUREMENT
    private val feature = CadenceSensorConnection.FEATURE

    private class Rig {
        val time = VirtualTime()
        val gatt = FakeGattClient()
        val link = CadenceSensorConnection(time, time, gatt)
        val states = ArrayList<LinkState>()
        val cadences = ArrayList<Double>()
        val events = ArrayList<String>()

        init {
            link.listener = object : CadenceListener {
                override fun onLinkState(state: LinkState) {
                    states.add(state)
                }

                override fun onCadence(rpm: Double) {
                    cadences.add(rpm)
                }
            }
            link.onEvent = { type, detail -> events.add("$type $detail".trim()) }
        }

        /** The sensor accepts the connection that waits: it measures the crank. */
        fun accept(c: FakeGattConnection = gatt.last) {
            c.connected()
            c.discovered(CadenceSensorConnection.MEASUREMENT, CadenceSensorConnection.FEATURE)
            c.answer(value = bytes(CscPackets.FEATURE_CRANK))
            c.answer()
        }

        /** A crank reading every second: [revolutions] turns so far, the last at [eventTime]. */
        fun reading(revolutions: Int, eventTime: Int) {
            time.advance(1_000)
            gatt.last.notify(CadenceSensorConnection.MEASUREMENT, CscPackets.crank(revolutions, eventTime))
        }
    }

    @Test
    fun `the rider's connect reads what the sensor measures, then switches on its notifications`() {
        val r = Rig()
        r.link.connect(sensor)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        val c = r.gatt.last
        assertEquals(sensor, c.address)
        assertFalse(c.autoConnect, "the first attempt is direct")
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.READY), r.states)
        assertEquals(listOf("discover", "read 1816/2a5c", "enable 1816/2a5b notify"), c.started.map { it.toString() })
        assertNull(r.link.problem)
    }

    @Test
    fun `each reading that gives a cadence goes to the listener, 0 rpm included`() {
        val r = Rig()
        r.link.connect(sensor)
        r.accept()
        r.reading(100, 0) // the first reading: no cadence yet
        r.reading(101, 1024) // the first turn seen: the start
        r.reading(102, 2048)
        r.reading(104, 3072)
        r.gatt.last.notify(measurement, bytes(CscPackets.WHEEL_ONLY)) // no crank data: skipped
        r.gatt.last.notify(GattId(0x180F, 0x2A19), CscPackets.crank(200, 4096)) // another characteristic
        repeat(3) { r.reading(104, 3072) } // the crank stopped
        assertEquals(listOf(60.0, 120.0, 120.0, 120.0, 0.0), r.cadences)
    }

    @Test
    fun `nothing is passed on before READY, and each connection counts from scratch`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement)
        c.notify(measurement, CscPackets.crank(100, 0))
        c.answer()
        r.reading(101, 1024)
        r.reading(102, 2048)
        assertTrue(r.cadences.isEmpty(), "the reading before READY was not counted from")
        r.reading(103, 3072)
        assertEquals(listOf(60.0), r.cadences)

        c.disconnected(8)
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        r.accept()
        r.reading(104, 4096)
        r.reading(105, 5120)
        assertEquals(listOf(60.0), r.cadences, "the new connection counts from scratch")
        r.reading(106, 6144)
        assertEquals(listOf(60.0, 60.0), r.cadences)
    }

    @Test
    fun `a sensor without CSC Feature is tried, its packets tell`() {
        val r = Rig()
        r.link.connect(sensor)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement)
        c.answer()
        assertEquals(LinkState.READY, r.link.state)
        assertEquals(listOf("discover", "enable 1816/2a5b notify"), c.started.map { it.toString() })
    }

    @Test
    fun `a speed sensor, or a device without the service, is given up, also during a ride`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement, feature)
        c.answer(value = bytes(CscPackets.FEATURE_WHEEL))
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(CadenceProblem.NO_CADENCE, r.link.problem)
        assertTrue(c.closed)
        assertEquals("cadence_given_up problem=no_cadence crank=false", r.events.last())

        r.link.connect(sensor)
        val d = r.gatt.last
        d.connected()
        d.discovered(GattId(0x180D, 0x2A37))
        assertEquals(CadenceProblem.NO_CADENCE, r.link.problem)
        assertEquals("cadence_given_up problem=no_cadence service=false", r.events.last())
        r.time.advance(120_000)
        assertEquals(2, r.gatt.connections.size)
    }

    @Test
    fun `an attempt Android gives up before the sensor answered is no answer, a lost connection is lost`() {
        val r = Rig()
        // Android's own give-up, after about 30 s: before the link's limit.
        r.link.connect(sensor)
        r.time.advance(30_000)
        r.gatt.last.disconnected(133)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(CadenceProblem.TIMEOUT, r.link.problem)

        // It answered, then went during the setup.
        r.link.connect(sensor)
        r.gatt.last.connected()
        r.gatt.last.disconnected(8)
        assertEquals(CadenceProblem.LOST, r.link.problem)

        // It was in use, then went; the rider's next Connect finds it off.
        r.link.connect(sensor)
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
        r.gatt.last.disconnected(8)
        assertEquals(CadenceProblem.LOST, r.link.problem)
        r.link.connect(sensor)
        r.gatt.last.disconnected(133)
        assertEquals(CadenceProblem.TIMEOUT, r.link.problem)
    }

    @Test
    fun `a failed read of CSC Feature counts as a lost connection, a short one does not`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement, feature)
        c.answer(ok = false)
        assertTrue(c.closed)
        assertEquals(CadenceProblem.LOST, r.link.problem)
        assertEquals(LinkState.RECONNECTING, r.link.state)

        r.time.advance(CadenceSensorConnection.RETRY_MS)
        val d = r.gatt.last
        d.connected()
        d.discovered(measurement, feature)
        d.answer(value = bytes("02"))
        d.answer()
        assertEquals(LinkState.READY, r.link.state)
    }

    @Test
    fun `without a ride a lost connection is not tried again, during a ride it is`() {
        val r = Rig()
        r.link.connect(sensor)
        r.accept()
        r.gatt.last.disconnected(8)
        assertEquals(LinkState.IDLE, r.link.state)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)

        r.link.connect(sensor)
        r.accept()
        r.link.setRideActive(true)
        r.gatt.last.disconnected(8)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        assertEquals(3, r.gatt.connections.size)
        assertFalse(r.gatt.last.autoConnect)
        r.gatt.last.disconnected(133)
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        assertTrue(r.gatt.last.autoConnect, "direct and background in turn")
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
    }

    @Test
    fun `the end of a ride stops an attempt under way`() {
        val r = Rig()
        r.link.connect(sensor)
        r.accept()
        r.link.setRideActive(true)
        r.gatt.last.disconnected(8)
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        val trying = r.gatt.last
        r.link.setRideActive(false)
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(trying.closed)
        assertEquals("cadence_stopped reason=ride_ended", r.events.last())
        r.time.advance(600_000)
        assertEquals(2, r.gatt.connections.size)
    }

    @Test
    fun `a ride never connects a sensor that is not connected`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.time.advance(600_000)
        assertEquals(0, r.gatt.connections.size)
        assertEquals(LinkState.IDLE, r.link.state)
    }

    @Test
    fun `every step has a time limit`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        r.time.advance(CadenceSensorConnection.CONNECT_TIMEOUT_MS)
        assertEquals(CadenceProblem.TIMEOUT, r.link.problem)
        assertTrue(r.gatt.connections[0].closed)

        r.time.advance(CadenceSensorConnection.RETRY_MS)
        r.time.advance(CadenceSensorConnection.AUTO_CONNECT_TIMEOUT_MS)
        assertTrue(r.gatt.connections[1].closed, "a background attempt has its own, longer limit")

        // Connected, the feature read never answered: the queue's own limit (5 s).
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement, feature)
        r.time.advance(5_000)
        assertTrue(c.closed)
        assertTrue(r.events.last().contains("problem=timeout"), r.events.last())

        // Connected, the services never come.
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        r.gatt.last.connected()
        r.time.advance(CadenceSensorConnection.SETUP_TIMEOUT_MS)
        assertTrue(r.events.last().startsWith("cadence_failed problem=timeout step=setup"), r.events.last())

        r.time.advance(CadenceSensorConnection.RETRY_MS)
        r.accept()
        assertEquals(LinkState.READY, r.link.state)
    }

    @Test
    fun `an attempt that cannot start is tried again after 5 s during a ride`() {
        val r = Rig()
        r.gatt.refuse = true
        r.link.setRideActive(true)
        r.link.connect(sensor)
        assertEquals(CadenceProblem.CANNOT_START, r.link.problem)
        assertEquals(LinkState.RECONNECTING, r.link.state)
        r.gatt.refuse = false
        r.time.advance(CadenceSensorConnection.CANNOT_START_RETRY_MS)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `the rider's disconnect ends everything, also during a ride`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        r.accept()
        r.link.disconnect()
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(r.gatt.last.closed)
        r.time.advance(600_000)
        assertEquals(1, r.gatt.connections.size)
    }

    @Test
    fun `the attempts are recorded as events`() {
        val r = Rig()
        r.link.connect(sensor)
        r.accept()
        r.gatt.last.disconnected(19)
        assertEquals(
            listOf(
                "cadence_connect_attempt n=1 auto=false",
                "cadence_connected",
                "cadence_ready",
                "cadence_failed problem=lost status=19 was=ready",
            ),
            r.events,
        )
    }

    // ------------------------------------------- callbacks that call back into the link

    @Test
    fun `a ride that ends inside the attempt's event opens no connection`() {
        val r = Rig()
        r.link.setRideActive(true)
        r.link.connect(sensor)
        r.accept()
        r.link.onEvent = { type, _ -> if (type == "cadence_connect_attempt") r.link.setRideActive(false) }
        r.gatt.last.disconnected(8)
        r.time.advance(CadenceSensorConnection.RETRY_MS)
        assertEquals(1, r.gatt.connections.size)
        assertEquals(LinkState.IDLE, r.link.state)
    }

    @Test
    fun `a disconnect inside the ready event leaves the link idle`() {
        val r = Rig()
        r.link.onEvent = { type, _ -> if (type == "cadence_ready") r.link.disconnect() }
        r.link.connect(sensor)
        r.accept()
        assertEquals(LinkState.IDLE, r.link.state)
        assertTrue(r.gatt.last.closed)
        assertEquals(listOf(LinkState.RECONNECTING, LinkState.READY, LinkState.IDLE), r.states)
    }

    @Test
    fun `a disconnect inside the feature read's answer leaves nothing behind`() {
        val r = Rig()
        r.link.connect(sensor)
        val c = r.gatt.last
        c.connected()
        c.discovered(measurement, feature)
        r.link.onEvent = { _, _ -> }
        r.link.disconnect()
        c.listener.onRead(feature, bytes(CscPackets.FEATURE_CRANK), true)
        assertEquals(LinkState.IDLE, r.link.state)
        assertEquals(listOf("discover", "read 1816/2a5c"), c.started.map { it.toString() })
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
        val link = CadenceSensorConnection(time, time, client)
        link.connect(sensor)
        assertEquals(LinkState.IDLE, link.state)
        assertTrue((returned as FakeGattConnection).closed)
    }
}
