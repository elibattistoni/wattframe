package org.wattframe.engine.ble

import org.wattframe.engine.Cancellable
import org.wattframe.engine.Scheduler

/**
 * Runs the operations of one [GattConnection] one at a time, in the order they were asked
 * for: the phone refuses a second one while the first has no result yet.
 *
 * The owner passes the connection's results on ([notificationsEnabled], [read], [written]);
 * a result that is not the one of the running operation is ignored, so a stray callback never
 * completes the wrong operation.
 *
 * An operation without a result after [timeoutMs] stops the queue: nothing else runs, and
 * [onTimeout] tells the owner, which should drop the connection. A result that arrives after
 * that changes nothing.
 *
 * An operation that cannot be started is reported at once (its `done` gets false), possibly
 * before the call that asked for it returns; the queue then goes on with the next one.
 * Everything happens on the engine's thread.
 */
class GattQueue(
    private val connection: GattConnection,
    private val scheduler: Scheduler,
    private val timeoutMs: Long = DEFAULT_TIMEOUT_MS,
    private val onTimeout: (GattOp) -> Unit,
) {
    private val waiting = ArrayDeque<GattOp>()
    private var running: GattOp? = null
    private var timer: Cancellable? = null
    private var stopped = false
    private var draining = false

    /** Whether nothing runs and nothing waits. */
    val idle: Boolean get() = running == null && waiting.isEmpty()

    /** Switches on the notifications (or indications) of [id]. */
    fun enableNotifications(id: GattId, indicate: Boolean, done: (ok: Boolean) -> Unit) =
        add(GattOp(GattOp.Kind.ENABLE_NOTIFICATIONS, id, indicate, null) { ok, _ -> done(ok) })

    /** Reads [id]; [done] gets null if the read failed. */
    fun read(id: GattId, done: (value: ByteArray?) -> Unit) =
        add(GattOp(GattOp.Kind.READ, id, false, null) { ok, value -> done(if (ok) value else null) })

    /** Writes [value] to [id]. */
    fun write(id: GattId, value: ByteArray, done: (ok: Boolean) -> Unit) =
        add(GattOp(GattOp.Kind.WRITE, id, false, value.copyOf()) { ok, _ -> done(ok) })

    /** The connection's [GattListener.onNotificationsEnabled]. True if it completed the running operation. */
    fun notificationsEnabled(id: GattId, ok: Boolean): Boolean = complete(GattOp.Kind.ENABLE_NOTIFICATIONS, id, ok, EMPTY)

    /** The connection's [GattListener.onRead]. */
    fun read(id: GattId, value: ByteArray, ok: Boolean): Boolean = complete(GattOp.Kind.READ, id, ok, value)

    /** The connection's [GattListener.onWritten]. */
    fun written(id: GattId, ok: Boolean): Boolean = complete(GattOp.Kind.WRITE, id, ok, EMPTY)

    /** Drops every operation, without calling any `done`. Use it when the connection goes. */
    fun close() {
        stopped = true
        waiting.clear()
        running = null
        timer?.cancel()
        timer = null
    }

    private fun add(op: GattOp) {
        if (stopped) return
        waiting.addLast(op)
        drain()
    }

    private fun complete(kind: GattOp.Kind, id: GattId, ok: Boolean, value: ByteArray): Boolean {
        val op = running ?: return false
        if (op.kind != kind || op.id != id) return false
        running = null
        timer?.cancel()
        timer = null
        op.done(ok, value)
        drain()
        return true
    }

    private fun drain() {
        // A `done` may ask for the next operation: the loop below starts it.
        if (draining) return
        draining = true
        try {
            while (!stopped && running == null) {
                val op = waiting.removeFirstOrNull() ?: break
                if (start(op)) {
                    running = op
                    timer = scheduler.schedule(timeoutMs) { timedOut(op) }
                } else {
                    op.done(false, EMPTY)
                }
            }
        } finally {
            draining = false
        }
    }

    private fun start(op: GattOp): Boolean = when (op.kind) {
        GattOp.Kind.ENABLE_NOTIFICATIONS -> connection.enableNotifications(op.id, op.indicate)
        GattOp.Kind.READ -> connection.read(op.id)
        GattOp.Kind.WRITE -> connection.write(op.id, op.value ?: EMPTY)
    }

    private fun timedOut(op: GattOp) {
        if (running !== op) return
        timer = null
        close()
        onTimeout(op)
    }

    companion object {
        /**
         * How long one operation may take. A write or a read on a connected device takes a few
         * tens of milliseconds; the R0.0 app used the same 5 s.
         */
        const val DEFAULT_TIMEOUT_MS = 5_000L

        private val EMPTY = ByteArray(0)
    }
}

/** One operation of a [GattQueue]. */
class GattOp internal constructor(
    val kind: Kind,
    val id: GattId,
    internal val indicate: Boolean,
    internal val value: ByteArray?,
    internal val done: (ok: Boolean, value: ByteArray) -> Unit,
) {
    enum class Kind { ENABLE_NOTIFICATIONS, READ, WRITE }

    override fun toString(): String = "${kind.name.lowercase()} $id"
}
