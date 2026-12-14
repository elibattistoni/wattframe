package org.wattframe.engine.ftms

import org.wattframe.engine.VirtualTime
import org.wattframe.engine.ble.FakeGattClient
import org.wattframe.engine.ble.FakeGattConnection
import org.wattframe.engine.ble.bytes

/**
 * A trainer as the FTMS specification describes it. It answers every setup step at once,
 * every control point request after [replyMs], and sends a packet every second with the
 * power it holds and a cadence.
 */
class FakeFtmsTrainer(private val time: VirtualTime, private val client: FakeGattClient) {
    var replyMs = 100L
    var dropNextTarget = false
    var refuseControl = false
    var range = Packets.RANGE_0_2000

    /** False: the trainer is off or out of reach, so no attempt to connect gets an answer. */
    var present = true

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
