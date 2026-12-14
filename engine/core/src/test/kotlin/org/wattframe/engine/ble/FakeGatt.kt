package org.wattframe.engine.ble

/**
 * The phone's Bluetooth as a test drives it. A link's calls are recorded; the test plays the
 * device: it connects, offers services, answers each operation and sends notifications.
 */
class FakeGattClient : GattClient {
    /** While true, an attempt cannot even start (Bluetooth off, no permission). */
    var refuse = false
    val connections = ArrayList<FakeGattConnection>()
    val last: FakeGattConnection get() = connections.last()

    override fun connect(address: String, autoConnect: Boolean, listener: GattListener): GattConnection? {
        if (refuse) return null
        return FakeGattConnection(address, autoConnect, listener).also { connections.add(it) }
    }
}

class FakeGattConnection(
    val address: String,
    val autoConnect: Boolean,
    /** The link's listener: a test can call it directly, as a late callback the fake would drop. */
    val listener: GattListener,
) : GattConnection {

    /** An operation the link started and the test has not answered yet. */
    data class Op(val kind: String, val id: GattId?, val value: ByteArray? = null, val indicate: Boolean = false) {
        override fun toString(): String = when (kind) {
            "write" -> "write $id ${value?.toHex()}"
            "enable" -> "enable $id ${if (indicate) "indicate" else "notify"}"
            else -> "$kind ${id ?: ""}".trim()
        }

        override fun equals(other: Any?): Boolean = other is Op && other.toString() == toString()

        override fun hashCode(): Int = toString().hashCode()
    }

    /** What the device offers, once the test says the services were discovered. */
    val offered = HashSet<GattId>()

    /** Every operation started, in order. */
    val started = ArrayList<Op>()

    /** The ones still without an answer, oldest first. */
    val unanswered = ArrayDeque<Op>()

    /** While true, operations cannot be started (they return false). */
    var refuseOps = false

    var closed = false
        private set

    private var discovered = false

    override fun discoverServices(): Boolean {
        if (closed || refuseOps) return false
        started.add(Op("discover", null))
        unanswered.addLast(Op("discover", null))
        return true
    }

    override fun has(id: GattId): Boolean = discovered && id in offered

    override fun enableNotifications(id: GattId, indicate: Boolean): Boolean = op(Op("enable", id, indicate = indicate))

    override fun read(id: GattId): Boolean = op(Op("read", id))

    override fun write(id: GattId, value: ByteArray): Boolean = op(Op("write", id, value.copyOf()))

    override fun close() {
        closed = true
    }

    private fun op(op: Op): Boolean {
        if (closed || refuseOps) return false
        started.add(op)
        unanswered.addLast(op)
        return true
    }

    // ------------------------------------------------- the device's side

    fun connected() {
        if (!closed) listener.onConnected()
    }

    fun disconnected(status: Int = 8) {
        if (!closed) listener.onDisconnected(status)
    }

    /** Answers the discovery that waits: the device offers [ids]. */
    fun discovered(vararg ids: GattId, ok: Boolean = true) {
        val op = unanswered.removeFirst()
        check(op.kind == "discover") { "the oldest operation is $op, not a discovery" }
        offered.addAll(ids)
        discovered = ok
        if (!closed) listener.onServicesDiscovered(ok)
    }

    /** Answers the oldest operation; [value] for a read. */
    fun answer(ok: Boolean = true, value: ByteArray = ByteArray(0)): Op {
        val op = unanswered.removeFirst()
        if (closed) return op
        val id = op.id!!
        when (op.kind) {
            "enable" -> listener.onNotificationsEnabled(id, ok)
            "read" -> listener.onRead(id, if (ok) value else ByteArray(0), ok)
            "write" -> listener.onWritten(id, ok)
            else -> error("cannot answer $op")
        }
        return op
    }

    /** Answers every operation that waits, as long as there are any; reads get [reads]. */
    fun answerAll(reads: Map<GattId, ByteArray> = emptyMap()) {
        while (unanswered.isNotEmpty() && unanswered.first().kind != "discover") {
            val next = unanswered.first()
            answer(value = reads[next.id] ?: ByteArray(0))
        }
    }

    /** The device sends a notification or an indication. */
    fun notify(id: GattId, value: ByteArray) {
        if (!closed) listener.onChanged(id, value)
    }
}

fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xFF) }

/** Bytes written in a test as hex, e.g. `bytes("0005c800")`. */
fun bytes(hex: String): ByteArray {
    val clean = hex.replace(" ", "")
    require(clean.length % 2 == 0) { "odd hex: $hex" }
    return ByteArray(clean.length / 2) { clean.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
}
