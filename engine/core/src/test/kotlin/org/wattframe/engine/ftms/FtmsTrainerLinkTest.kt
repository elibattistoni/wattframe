package org.wattframe.engine.ftms

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.ControlResult
import org.wattframe.engine.LinkState
import org.wattframe.engine.TrainerData
import org.wattframe.engine.TrainerListener
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.bytes

class FtmsTrainerLinkTest {
    private val time = VirtualTime()
    private val client = FakeGattClient()
    private val link = FtmsTrainerLink(client, time)

    /** What the engine would hear, in order. */
    private val heard = ArrayList<String>()
    private val events = ArrayList<String>()

    init {
        link.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) {
                heard.add("state $state")
            }

            override fun onData(data: TrainerData) {
                heard.add("data ${data.powerW} ${data.cadenceRpm}")
            }

            override fun onTargetResponse(result: ControlResult) {
                heard.add("target $result")
            }

            override fun onControlResponse(result: ControlResult) {
                heard.add("control $result")
            }

            override fun onControlLost() {
                heard.add("control lost")
            }
        }
        link.observer = object : FtmsTrainerLink.Observer {
            override fun onEvent(type: String, detail: String) {
                events.add("$type $detail".trim())
            }
        }
    }

    private val trainer = "C4:7C:8D:6A:4F:2A"
    private val allIds = arrayOf(
        Ftms.INDOOR_BIKE_DATA, Ftms.CONTROL_POINT, Ftms.MACHINE_STATUS, Ftms.FEATURE, Ftms.SUPPORTED_POWER_RANGE,
    )

    /** The rider connects; the trainer answers every step of the setup. */
    private fun ready(
        feature: String = Packets.FEATURE_ERG,
        range: String = Packets.RANGE_0_2000,
    ): FakeGattConnection {
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(*allIds)
        c.answerAll(mapOf(Ftms.FEATURE to bytes(feature), Ftms.SUPPORTED_POWER_RANGE to bytes(range)))
        heard.clear()
        return c
    }

    /** Ready, and the trainer granted the app control. */
    private fun controlled(): FakeGattConnection {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        return c
    }

    /** The control point writes so far, as hex. */
    private fun FakeGattConnection.cpWrites(): List<String> =
        started.filter { it.kind == "write" && it.id == Ftms.CONTROL_POINT }.map { it.toString().substringAfterLast(' ') }

    private fun FakeGattConnection.reply(hex: String) {
        // The phone acknowledges the write first, then the trainer's answer comes as an indication.
        if (unanswered.isNotEmpty()) answer()
        notify(Ftms.CONTROL_POINT, bytes(hex))
    }

    // ---------------------------------------------------------------- setup

    @Test
    fun `the trainer sends cadence if it says so, or once it sent one, until another trainer is connected`() {
        ready()
        assertTrue(link.sendsCadence)
        assertTrue(events.any { it.startsWith("ready target_power=true cadence=true") }, events.toString())

        // A trainer that says nothing of cadence, until it sends one.
        val c = readyAt("C4:00:00:00:00:01", Packets.FEATURE_ERG_NO_CADENCE)
        assertFalse(link.sendsCadence, "another trainer: only its own word counts")
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.POWER_ONLY))
        assertFalse(link.sendsCadence, "a packet without a cadence says nothing")
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPEED_CADENCE_POWER))
        assertTrue(link.sendsCadence)

        // The same trainer on a new connection: what it sent still counts.
        c.disconnected(8)
        readyAt("C4:00:00:00:00:01", Packets.FEATURE_ERG_NO_CADENCE)
        assertTrue(link.sendsCadence)

        // A trainer that said it has cadence, then features that cannot be read: what it said still counts.
        readyAt("C4:00:00:00:00:02", Packets.FEATURE_ERG)
        client.last.disconnected(8)
        readyAt("C4:00:00:00:00:02", "02")
        assertNull(link.features)
        assertTrue(link.sendsCadence)

        // Another trainer that says nothing of cadence.
        readyAt("C4:00:00:00:00:03", Packets.FEATURE_ERG_NO_CADENCE)
        assertFalse(link.sendsCadence)

        // Back to the trainer that said it has cadence, which now says it has none: forgotten.
        readyAt("C4:00:00:00:00:02", Packets.FEATURE_ERG_NO_CADENCE)
        assertFalse(link.sendsCadence)
    }

    /** The rider connects the trainer at [address]; it answers every step of the setup. */
    private fun readyAt(address: String, feature: String): FakeGattConnection {
        link.connect(address)
        val c = client.last
        c.connected()
        c.discovered(*allIds)
        c.answerAll(mapOf(Ftms.FEATURE to bytes(feature), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)))
        assertEquals(LinkState.READY, link.state)
        return c
    }

    @Test
    fun `the setup switches on data, control point and status, reads features and range, then READY`() {
        link.connect(trainer)
        val c = client.last
        assertEquals(LinkState.RECONNECTING, link.state)
        assertEquals(FtmsTrainerLink.Phase.CONNECTING, link.phase)
        assertFalse(c.autoConnect, "the rider's connect tries at once")
        c.connected()
        c.discovered(*allIds)
        c.answerAll(
            mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)),
        )

        assertEquals(
            listOf(
                "discover",
                "enable 1826/2ad2 notify",
                "enable 1826/2ad9 indicate",
                "enable 1826/2ada notify",
                "read 1826/2acc",
                "read 1826/2ad8",
            ),
            c.started.map { it.toString() },
        )
        assertEquals(LinkState.READY, link.state)
        assertEquals(listOf("state RECONNECTING", "state READY"), heard)
        assertTrue(link.supportsTargetPower)
        assertFalse(link.hasControl, "a new connection starts without control")
        assertEquals(Ftms.PowerRange(0, 2000, 1), link.powerRange)
    }

    @Test
    fun `a trainer without a status characteristic is still a trainer`() {
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(Ftms.INDOOR_BIKE_DATA, Ftms.CONTROL_POINT, Ftms.FEATURE, Ftms.SUPPORTED_POWER_RANGE)
        c.answerAll(
            mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)),
        )
        assertEquals(LinkState.READY, link.state)
        assertTrue(link.supportsTargetPower)
    }

    @Test
    fun `a device without a control point is not a trainer, and is not tried again`() {
        link.reconnectOnLoss = true
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(Ftms.INDOOR_BIKE_DATA)

        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.NOT_A_TRAINER, link.problem)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `a trainer that does not take a target power, or gives no range, connects but takes no target`() {
        ready(feature = Packets.FEATURE_NO_ERG)
        assertEquals(LinkState.READY, link.state)
        assertFalse(link.supportsTargetPower)
        assertFalse(link.setTargetPower(150))

        link.disconnect()
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(Ftms.INDOOR_BIKE_DATA, Ftms.CONTROL_POINT, Ftms.FEATURE)
        c.answerAll(mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG)))
        assertEquals(LinkState.READY, link.state)
        assertFalse(link.supportsTargetPower, "without a range the app cannot fit a target")
    }

    @Test
    fun `a step of the setup that fails drops the connection`() {
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(*allIds)
        c.answer() // data on
        c.answer(ok = false) // control point refused
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.LOST, link.problem)
        assertEquals(listOf("enable 1826/2ad2 notify", "enable 1826/2ad9 indicate"), c.started.drop(1).map { it.toString() })
    }

    @Test
    fun `an attempt that cannot start, or gets no answer, gives up without trying again`() {
        client.refuse = true
        link.connect(trainer)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.CANNOT_CONNECT, link.problem)

        client.refuse = false
        link.connect(trainer)
        time.advance(FtmsTrainerLink.CONNECT_TIMEOUT_MS)
        assertTrue(client.last.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.NO_ANSWER, link.problem)
        time.advance(120_000)
        assertEquals(1, client.connections.size, "no attempts while no ride runs")
    }

    @Test
    fun `an attempt Android gives up before the trainer answered is no answer, a lost connection is lost`() {
        // Android's own give-up, after about 30 s: before the link's limit.
        link.connect(trainer)
        time.advance(30_000)
        client.last.disconnected(133)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.NO_ANSWER, link.problem)

        // It answered, then went during the setup.
        link.connect(trainer)
        client.last.connected()
        client.last.disconnected(8)
        assertEquals(FtmsTrainerLink.Problem.LOST, link.problem)

        // It was in use, then went; the rider's next Connect finds it off.
        ready().disconnected(8)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(FtmsTrainerLink.Problem.LOST, link.problem)
        link.connect(trainer)
        assertNull(link.problem)
        client.last.disconnected(133)
        assertEquals(FtmsTrainerLink.Problem.NO_ANSWER, link.problem)
    }

    @Test
    fun `a setup that stalls is dropped`() {
        link.connect(trainer)
        val c = client.last
        c.connected() // the discovery never answers
        time.advance(FtmsTrainerLink.SETUP_TIMEOUT_MS - 1)
        assertFalse(c.closed)
        time.advance(1)
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
    }

    // ------------------------------------------------------------- control

    @Test
    fun `control is asked for and granted`() {
        val c = ready()
        assertTrue(link.requestControl())
        assertEquals(listOf("00"), c.cpWrites())
        c.reply(Packets.GRANTED)
        assertEquals(listOf("control SUCCESS"), heard)
        assertTrue(link.hasControl)
    }

    @Test
    fun `control refused`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.CONTROL_REFUSED)
        assertEquals(listOf("control NOT_PERMITTED"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `a target is written as whole watts and confirmed by its own answer`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()

        assertTrue(link.setTargetPower(200))
        assertEquals(listOf("00", "05c800"), c.cpWrites())
        c.reply(Packets.TARGET_OK)
        assertEquals(listOf("target SUCCESS"), heard)
    }

    @Test
    fun `control not permitted on a target costs the app its control`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        link.setTargetPower(200)
        c.reply(Packets.TARGET_NOT_PERMITTED)
        assertEquals(listOf("target NOT_PERMITTED"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `any other refusal of a target is REJECTED`() {
        val c = ready()
        link.setTargetPower(200)
        c.reply(Packets.TARGET_INVALID)
        assertEquals(listOf("target REJECTED"), heard)
    }

    @Test
    fun `a target outside the range is sent at the nearest power and answered FITTED`() {
        val c = ready(range = Packets.RANGE_50_1000_BY_5)
        link.setTargetPower(20)
        c.reply(Packets.TARGET_OK)
        link.setTargetPower(203)
        c.reply(Packets.TARGET_OK)
        link.setTargetPower(200)
        c.reply(Packets.TARGET_OK)

        assertEquals(listOf("053200", "05cd00", "05c800"), c.cpWrites(), "50 W, 205 W, 200 W")
        assertEquals(listOf("target FITTED", "target FITTED", "target SUCCESS"), heard)
    }

    @Test
    fun `an answer to another request is not taken for the target's`() {
        val c = ready()
        link.setTargetPower(200)
        c.answer() // the write is acknowledged
        c.notify(Ftms.CONTROL_POINT, bytes(Packets.GRANTED)) // a reply to Request Control
        c.notify(Ftms.CONTROL_POINT, bytes(Packets.RESET_OK)) // a reply to Reset
        assertTrue(heard.isEmpty())
        assertFalse(link.hasControl, "a stray grant gives no control")
        c.notify(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        assertEquals(listOf("target SUCCESS"), heard)
    }

    @Test
    fun `an answer nothing waits for is dropped`() {
        val c = ready()
        c.notify(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        c.notify(Ftms.CONTROL_POINT, bytes("0501"))
        assertTrue(heard.isEmpty())
        assertEquals(2, events.count { it.startsWith("cp_response_unexpected") })
    }

    @Test
    fun `a write the phone refuses is answered REJECTED`() {
        val c = ready()
        link.setTargetPower(200)
        c.answer(ok = false)
        assertEquals(listOf("target REJECTED"), heard)
        c.notify(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        assertEquals(listOf("target REJECTED"), heard, "a late answer to it changes nothing")
    }

    @Test
    fun `nothing is written while not READY`() {
        assertFalse(link.requestControl())
        assertFalse(link.setTargetPower(200))
        link.release()
        assertTrue(client.connections.isEmpty())
    }

    // --------------------------------------------------------------- release

    @Test
    fun `a release waits for the target's answer, and its own answer is not passed on`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        link.setTargetPower(200)
        link.release()
        assertFalse(link.hasControl, "a reset costs the app its control")
        assertEquals(listOf("00", "05c800"), c.cpWrites(), "the reset waits")

        c.reply(Packets.TARGET_OK)
        assertEquals(listOf("00", "05c800", "01"), c.cpWrites())
        c.reply(Packets.RESET_OK)
        assertEquals(listOf("target SUCCESS"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `a request for control after a release goes out after the reset's answer`() {
        val c = controlled()
        link.release()
        link.requestControl()
        assertEquals(listOf("00", "01"), c.cpWrites())
        c.reply(Packets.RESET_OK)
        assertTrue(heard.isEmpty(), "the reset's answer is not the control's")
        assertEquals(listOf("00", "01", "00"), c.cpWrites())
        c.reply(Packets.GRANTED)
        assertEquals(listOf("control SUCCESS"), heard)
        assertTrue(link.hasControl)
    }

    // ------------------------------------------- a flat road before the Reset (WF-39)

    /** Ready and in control, on a trainer that simulates a road. */
    private fun controlledKickr(): FakeGattConnection {
        val c = ready(Packets.FEATURE_KICKR)
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        return c
    }

    @Test
    fun `a trainer that simulates a road is set to a flat one, then reset`() {
        val c = controlledKickr()
        link.release()
        assertEquals(listOf("00", "11000000002833"), c.cpWrites(), "the reset waits")
        c.reply(Packets.FLAT_ROAD_OK)
        assertEquals(listOf("00", "11000000002833", "01"), c.cpWrites())
        c.reply(Packets.RESET_OK)
        assertTrue(heard.isEmpty(), "neither answer is passed on")
        time.advance(FtmsTrainerLink.RELEASE_TIMEOUT_MS)
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a refused flat road does not stop the Reset`() {
        val c = controlledKickr()
        link.release()
        c.reply(Packets.FLAT_ROAD_FAILED)
        assertEquals(listOf("00", "11000000002833", "01"), c.cpWrites())
        assertFalse(c.closed)
    }

    @Test
    fun `without control neither the flat road nor the Reset is written`() {
        val c = ready(Packets.FEATURE_KICKR)
        link.release()
        assertEquals(emptyList(), c.cpWrites())
        assertEquals(1, events.count { it.startsWith("reset_skipped") })
    }

    @Test
    fun `control lost between the flat road and the Reset skips the Reset and keeps the connection`() {
        val c = controlledKickr()
        link.release()
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        c.reply(Packets.FLAT_ROAD_OK)
        assertEquals(listOf("00", "11000000002833"), c.cpWrites())
        time.advance(FtmsTrainerLink.RELEASE_TIMEOUT_MS)
        assertFalse(c.closed, "the release is over: its time limit too")
    }

    @Test
    fun `the flat road and the Reset share one time limit`() {
        val c = controlledKickr()
        link.release()
        time.advance(2_000)
        c.reply(Packets.FLAT_ROAD_OK)
        c.answer()
        time.advance(FtmsTrainerLink.RELEASE_TIMEOUT_MS - 2_001)
        assertFalse(c.closed)
        time.advance(1)
        assertTrue(c.closed)
    }

    // ------------------------------------------------- a Reset needs control (WF-34)

    @Test
    fun `a release without control is not written`() {
        val c = ready()
        link.release()
        assertEquals(emptyList(), c.cpWrites())
        assertTrue(events.contains("reset_skipped reason=no_control"))
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a second release is not written, because the first one cost the control`() {
        val c = controlled()
        link.release()
        c.reply(Packets.RESET_OK)
        link.release()
        assertEquals(listOf("00", "01"), c.cpWrites())
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a release that waits behind a request for control is written after a grant`() {
        val c = ready()
        link.requestControl()
        link.release()
        assertFalse(link.hasControl, "the reset that waits takes it away again")
        c.reply(Packets.GRANTED)
        assertEquals(listOf("00", "01"), c.cpWrites())
        c.reply(Packets.RESET_OK)
        assertFalse(link.hasControl)
    }

    @Test
    fun `a release that waits behind a refused request for control is not written`() {
        val c = ready()
        link.requestControl()
        link.release()
        c.reply(Packets.CONTROL_REFUSED)
        assertEquals(listOf("00"), c.cpWrites())
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a release that waits behind a target refused for lack of control is not written`() {
        val c = controlled()
        link.setTargetPower(200)
        link.release()
        c.reply(Packets.TARGET_NOT_PERMITTED)
        assertEquals(listOf("00", "05c800"), c.cpWrites())
        assertEquals(LinkState.READY, link.state)
    }

    @Test
    fun `a release after the trainer said the control was lost is not written`() {
        val c = controlled()
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        link.release()
        assertEquals(listOf("00"), c.cpWrites())
    }

    @Test
    fun `a release on a new connection is not written, because control does not outlive one`() {
        val c = controlled()
        c.disconnected(8)
        val again = readyAt(trainer, Packets.FEATURE_ERG)
        link.release()
        assertEquals(emptyList(), again.cpWrites())
    }

    @Test
    fun `a release the trainer refuses drops the connection`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        link.setTargetPower(200)
        c.reply(Packets.TARGET_OK)
        heard.clear()
        link.release()
        c.reply("800104") // Reset: operation failed
        assertTrue(c.closed, "the trainer may still hold 200 W")
        assertEquals(listOf("state IDLE"), heard)
        assertTrue(events.contains("release_failed result=4"))
    }

    @Test
    fun `a release whose write the phone refuses drops the connection`() {
        val c = controlled()
        link.release()
        c.answer(ok = false)
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertTrue(events.contains("release_failed write_refused"))
    }

    @Test
    fun `a release without an answer drops the connection`() {
        val c = controlled()
        link.release()
        c.answer()
        time.advance(FtmsTrainerLink.RELEASE_TIMEOUT_MS - 1)
        assertFalse(c.closed)
        time.advance(1)
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertTrue(events.contains("release_timeout"))
    }

    // ----------------------------------------------------- control lost

    @Test
    fun `control permission lost is passed on once`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        assertEquals(listOf("control lost"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `a reset while the app holds control is a loss of control, the status of its own reset is not`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        link.release()
        c.reply(Packets.RESET_OK)
        heard.clear()
        // The status of the app's own reset, if the trainer sends it: the app holds no control.
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_RESET))
        assertTrue(heard.isEmpty())

        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        // Another app resets the trainer.
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_RESET))
        assertEquals(listOf("control lost"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `the app's own reset without a status leaves nothing behind to hide the next loss`() {
        val c = ready()
        link.requestControl()
        c.reply(Packets.GRANTED)
        link.release()
        c.reply(Packets.RESET_OK) // no status follows: FTMS sends it to the other apps
        link.requestControl()
        c.reply(Packets.GRANTED)
        heard.clear()
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_RESET))
        assertEquals(listOf("control lost"), heard)
    }

    @Test
    fun `control lost without control says nothing`() {
        val c = ready()
        c.notify(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        assertTrue(heard.isEmpty())
    }

    // ----------------------------------------------------------------- data

    @Test
    fun `power and cadence are passed on, a missing value as null`() {
        val c = ready()
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPEED_CADENCE_POWER))
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.POWER_ONLY))
        assertEquals(listOf("data 200 90.0", "data 200 null"), heard)
    }

    @Test
    fun `a reading split over two packets is passed on once, whole`() {
        val c = ready()
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPLIT_FIRST))
        assertTrue(heard.isEmpty())
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPLIT_LAST))
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.POWER_ONLY))
        assertEquals(listOf("data 200 90.0", "data 200 null"), heard, "the held cadence does not carry over")
    }

    @Test
    fun `an unreadable last packet ends a split reading`() {
        val c = ready()
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPLIT_FIRST)) // cadence, more to come
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.TRUNCATED))
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.POWER_ONLY))
        assertEquals(listOf("data 200 null"), heard, "the held cadence is not passed on as fresh")
    }

    @Test
    fun `an unreadable packet is skipped`() {
        val c = ready()
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.TRUNCATED))
        assertTrue(heard.isEmpty())
        assertTrue(events.contains("data_unreadable bytes=7"))
    }

    @Test
    fun `no data is passed on before READY`() {
        link.connect(trainer)
        val c = client.last
        c.connected()
        c.discovered(*allIds)
        c.answer() // data on, setup goes on
        c.notify(Ftms.INDOOR_BIKE_DATA, bytes(Packets.SPEED_CADENCE_POWER))
        assertEquals(listOf("state RECONNECTING"), heard)
    }

    // ------------------------------------------------- losing the connection

    @Test
    fun `a lost connection goes IDLE without retries while no ride runs`() {
        val c = ready()
        c.disconnected(8)
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertEquals(listOf("state IDLE"), heard)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `during a ride a lost connection is tried again, in turn direct and in the background`() {
        val c = ready()
        link.reconnectOnLoss = true
        c.disconnected(8)
        assertEquals(LinkState.RECONNECTING, link.state)
        assertEquals(FtmsTrainerLink.Phase.WAITING, link.phase)
        time.advance(999)
        assertEquals(1, client.connections.size)
        time.advance(1)
        assertEquals(2, client.connections.size)
        assertFalse(client.last.autoConnect, "the counter restarted at READY: a direct attempt first")
        client.last.disconnected(133)
        time.advance(2_000)
        assertEquals(3, client.connections.size)
        assertTrue(client.last.autoConnect)

        // Back: a fresh connection, without control, READY again.
        val back = client.last
        back.connected()
        back.discovered(*allIds)
        back.answerAll(
            mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)),
        )
        assertEquals(LinkState.READY, link.state)
        assertFalse(link.hasControl)
        assertEquals(listOf("state RECONNECTING", "state READY"), heard)
    }

    @Test
    fun `turning the retries off stops them`() {
        val c = ready()
        link.reconnectOnLoss = true
        c.disconnected(8)
        link.reconnectOnLoss = false
        assertEquals(LinkState.IDLE, link.state)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `nothing of a lost connection counts on the next one`() {
        val c = ready()
        link.reconnectOnLoss = true
        link.requestControl()
        c.reply(Packets.GRANTED)
        link.setTargetPower(200)
        c.disconnected(8)
        heard.clear()
        time.advance(1_000)
        val next = client.last
        next.connected()
        next.discovered(*allIds)
        next.answerAll(
            mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)),
        )
        assertEquals(listOf("state READY"), heard)
        assertTrue(next.cpWrites().isEmpty(), "the queued target did not move to the new connection")

        // The new connection waits for a target's answer when one of the old connection's
        // arrives, past the fake (which drops it): the link itself must drop it.
        link.setTargetPower(150)
        next.answer()
        c.listener.onChanged(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        c.listener.onChanged(Ftms.MACHINE_STATUS, bytes(Packets.STATUS_CONTROL_LOST))
        assertEquals(listOf("state READY"), heard)
        next.notify(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        assertEquals(listOf("state READY", "target SUCCESS"), heard)
    }

    @Test
    fun `invalidate drops the connection at once, and its answer never arrives`() {
        val c = ready()
        link.setTargetPower(200)
        link.invalidate(reconnect = true)
        assertTrue(c.closed)
        assertEquals(LinkState.RECONNECTING, link.state)
        assertEquals(2, client.connections.size, "with reconnect, the next attempt starts at once")
        val next = client.last
        next.connected()
        next.discovered(*allIds)
        next.answerAll(
            mapOf(Ftms.FEATURE to bytes(Packets.FEATURE_ERG), Ftms.SUPPORTED_POWER_RANGE to bytes(Packets.RANGE_0_2000)),
        )
        link.setTargetPower(200)
        next.answer()
        // The dropped connection's answer, past the fake: the waiting target is not answered by it.
        c.listener.onChanged(Ftms.CONTROL_POINT, bytes(Packets.TARGET_OK))
        assertEquals(listOf("state RECONNECTING", "state READY"), heard)
    }

    @Test
    fun `after invalidate with reconnect the link keeps trying even with retries off`() {
        ready()
        link.invalidate(reconnect = true)
        client.last.disconnected(133)
        // The attempt after invalidate went at once and failed: the next one waits 2 s.
        time.advance(2_000)
        assertEquals(3, client.connections.size)
    }

    @Test
    fun `the end of a ride stops the attempts, also those after invalidate with reconnect`() {
        ready()
        link.setRideActive(true)
        link.invalidate(reconnect = true)
        client.last.disconnected(133)
        assertEquals(LinkState.RECONNECTING, link.state)
        link.setRideActive(false)
        assertEquals(LinkState.IDLE, link.state)
        // The last attempt's reason: the trainer did not answer it.
        assertEquals(FtmsTrainerLink.Problem.NO_ANSWER, link.problem)
        val attempts = client.connections.size
        time.advance(120_000)
        assertEquals(attempts, client.connections.size, "no attempt after the ride")
    }

    @Test
    fun `a connection that is READY when the ride ends stays, but is not tried again once lost`() {
        val c = ready()
        link.setRideActive(true)
        link.setRideActive(false)
        assertEquals(LinkState.READY, link.state)
        c.disconnected(8)
        assertEquals(LinkState.IDLE, link.state)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `invalidate without reconnect goes IDLE and stays there`() {
        val c = ready()
        link.reconnectOnLoss = true
        link.invalidate(reconnect = false)
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `disconnect stops everything`() {
        val c = ready()
        link.reconnectOnLoss = true
        link.disconnect()
        assertTrue(c.closed)
        assertEquals(LinkState.IDLE, link.state)
        assertNull(link.problem)
        time.advance(120_000)
        assertEquals(1, client.connections.size)
    }

    @Test
    fun `an observer that drops the link as it starts connecting opens nothing`() {
        link.observer = object : FtmsTrainerLink.Observer {
            override fun onPhase(phase: FtmsTrainerLink.Phase, problem: FtmsTrainerLink.Problem?) {
                if (phase == FtmsTrainerLink.Phase.CONNECTING) link.disconnect()
            }
        }
        link.connect(trainer)
        assertTrue(client.connections.isEmpty(), "no Bluetooth attempt was opened")
        assertEquals(FtmsTrainerLink.Phase.IDLE, link.phase)
        assertEquals(LinkState.IDLE, link.state)
        assertFalse("state RECONNECTING" in heard, "a move the observer undid is not reported after it")
    }

    @Test
    fun `an observer that drops the link while an answer is reported passes nothing on`() {
        val c = ready()
        link.observer = object : FtmsTrainerLink.Observer {
            override fun onEvent(type: String, detail: String) {
                if (type == "cp_response") link.disconnect()
            }
        }
        link.requestControl()
        c.reply(Packets.GRANTED)
        assertEquals(listOf("state IDLE"), heard)
        assertFalse(link.hasControl)
    }

    @Test
    fun `a listener that drops the link from inside a callback ends that connection cleanly`() {
        // With control, so the reset would be written if the queue went on too early.
        val c = controlled()
        link.listener = object : TrainerListener {
            override fun onLinkState(state: LinkState) {}

            override fun onData(data: TrainerData) {}

            override fun onTargetResponse(result: ControlResult) {
                link.invalidate(reconnect = false)
            }

            override fun onControlResponse(result: ControlResult) {}
        }
        link.setTargetPower(200)
        link.release()
        c.reply(Packets.TARGET_OK)
        assertEquals(listOf("00", "05c800"), c.cpWrites(), "the reset did not go to a dropped connection")
        assertEquals(LinkState.IDLE, link.state)
    }
}
