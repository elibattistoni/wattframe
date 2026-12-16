package org.wattframe.engine.ftms

import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.bytes

/**
 * A trainer as the FTMS specification describes it. It answers every setup step at once,
 * every control point request after [replyMs], and sends a packet every second with the
 * power it holds and, if it has one, a cadence ([sendsCadence]).
 *
 * Control is per connection, as the specification says: only a connection that was granted it
 * may set a target or reset the trainer; anything else is answered "control not permitted".
 * A Reset ends it. The power it holds is the trainer's own and outlives a connection.
 *
 * Two kinds of trainer: one with cadence (the default: Fitness Machine Feature says so and
 * every packet carries it, as on the KICKR CORE), and one without ([withoutCadence]: neither).
 */
class FakeFtmsTrainer(private val time: VirtualTime, private val client: FakeGattClient) {
    var replyMs = 100L
    var dropNextTarget = false
    var refuseControl = false
    var range = Packets.RANGE_0_2000

    /** What it answers to a read of Fitness Machine Feature. */
    var feature = Packets.FEATURE_ERG

    /** A Reset is accepted, but the trainer goes on holding its target ([likeKickr]). */
    private var keepsTargetAfterReset = false

    /** Whether its packets carry a cadence, and which. */
    var sendsCadence = true
    var cadenceRpm = 90.0

    /** While true it sends no packets: a trainer gone silent on a connection that stays. */
    var silent = false

    /** False: the trainer is off or out of reach, so no attempt to connect gets an answer. */
    var present = true

    /** The power the trainer holds for the app; null: its own resistance. */
    var holdingW: Int? = null
        private set

    private val connected = HashSet<FakeGattConnection>()

    /** The connections that hold control. */
    private val controlling = HashSet<FakeGattConnection>()

    /** Another app took control, without a status that says so. */
    fun revokeControl() = controlling.clear()

    /** How many Resets it refused for want of control. */
    var resetsRefused = 0
        private set

    init {
        tick()
        packets()
    }

    /** A trainer that neither says it measures cadence nor sends one. */
    fun withoutCadence(): FakeFtmsTrainer {
        feature = Packets.FEATURE_ERG_NO_CADENCE
        sendsCadence = false
        return this
    }

    /** As the KICKR CORE did on 16 Dec 2026 (WF-39): only a simulated road ends the target. */
    fun likeKickr(): FakeFtmsTrainer {
        feature = Packets.FEATURE_KICKR
        keepsTargetAfterReset = true
        return this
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
            if (c != null && !c.closed && c in connected && !silent) c.notify(Ftms.INDOOR_BIKE_DATA, packet())
            packets()
        }
    }

    /** Indoor Bike Data: speed, the cadence if it sends one (in half rpm), then the power. */
    private fun packet(): ByteArray {
        val w = holdingW ?: 0
        val power = byteArrayOf(w.toByte(), (w shr 8).toByte())
        if (!sendsCadence) return bytes("4000 280a") + power
        val half = (cadenceRpm * 2).toInt()
        return bytes("4400 280a") + byteArrayOf(half.toByte(), (half shr 8).toByte()) + power
    }

    private fun serve() {
        val c = client.connections.lastOrNull() ?: return
        if (c.closed || !present) return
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
                    value = bytes(if (op.id == Ftms.FEATURE) feature else range),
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
            Ftms.OP_REQUEST_CONTROL -> if (refuseControl) {
                Packets.CONTROL_REFUSED
            } else {
                controlling.add(c)
                Packets.GRANTED
            }
            Ftms.OP_RESET -> if (c !in controlling) {
                resetsRefused++
                Packets.RESET_NOT_PERMITTED
            } else {
                controlling.remove(c)
                if (!keepsTargetAfterReset) holdingW = null
                Packets.RESET_OK
            }
            Ftms.OP_SET_SIMULATION -> if (c !in controlling) {
                "801105"
            } else {
                holdingW = null
                Packets.FLAT_ROAD_OK
            }
            Ftms.OP_SET_TARGET_POWER -> {
                if (c !in controlling) {
                    time.schedule(replyMs) { c.notify(Ftms.CONTROL_POINT, bytes(Packets.TARGET_NOT_PERMITTED)) }
                    return
                }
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
