package org.wattframe.engine.ble

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.VirtualTime

class GattQueueTest {
    private val time = VirtualTime()
    private val client = FakeGattClient()
    private val listener = object : GattListener {
        override fun onConnected() {}

        override fun onDisconnected(status: Int) {}

        override fun onServicesDiscovered(ok: Boolean) {}

        override fun onNotificationsEnabled(id: GattId, ok: Boolean) {
            queue.notificationsEnabled(id, ok)
        }

        override fun onRead(id: GattId, value: ByteArray, ok: Boolean) {
            queue.read(id, value, ok)
        }

        override fun onWritten(id: GattId, ok: Boolean) {
            queue.written(id, ok)
        }

        override fun onChanged(id: GattId, value: ByteArray) {}
    }
    private val connection = client.connect("AA:BB:CC:DD:EE:FF", false, listener) as FakeGattConnection
    private val timeouts = ArrayList<GattOp>()
    private val queue: GattQueue = GattQueue(connection, time) { timeouts.add(it) }
    private val done = ArrayList<String>()

    private val a = GattId(0x1826, 0x2AD2)
    private val b = GattId(0x1826, 0x2AD9)
    private val c = GattId(0x1826, 0x2ACC)

    @Test
    fun `one operation at a time, in the order asked`() {
        queue.enableNotifications(a, false) { done.add("enable a $it") }
        queue.enableNotifications(b, true) { done.add("enable b $it") }
        queue.read(c) { done.add("read c ${it?.toHex()}") }
        assertEquals(1, connection.started.size, "the second waits for the first's result")
        connection.answer()
        assertEquals(2, connection.started.size)
        connection.answer()
        connection.answer(value = bytes("0102"))
        assertEquals(listOf("enable a true", "enable b true", "read c 0102"), done)
        assertEquals(
            listOf("enable 1826/2ad2 notify", "enable 1826/2ad9 indicate", "read 1826/2acc"),
            connection.started.map { it.toString() },
        )
        assertTrue(queue.idle)
    }

    @Test
    fun `a failed read gives null`() {
        queue.read(c) { done.add("read ${it?.toHex()}") }
        connection.answer(ok = false)
        assertEquals(listOf("read null"), done)
    }

    @Test
    fun `an operation that cannot start is reported at once and the next one runs`() {
        connection.refuseOps = true
        queue.write(b, bytes("00")) { done.add("write $it") }
        connection.refuseOps = false
        queue.read(c) { done.add("read ${it != null}") }
        assertEquals(listOf("write false"), done)
        assertEquals(listOf("read 1826/2acc"), connection.started.map { it.toString() })
    }

    @Test
    fun `a result for another operation is not taken for the running one`() {
        queue.read(c) { done.add("read") }
        assertFalse(queue.written(c, true), "a write result does not complete a read")
        assertFalse(queue.read(a, bytes("01"), true), "nor does a read of another characteristic")
        assertTrue(done.isEmpty())
        assertTrue(queue.read(c, bytes("01"), true))
        assertEquals(listOf("read"), done)
        assertFalse(queue.read(c, bytes("01"), true), "a second result for it changes nothing")
    }

    @Test
    fun `an operation without a result stops the queue once and is reported`() {
        queue.write(b, bytes("00")) { done.add("write $it") }
        queue.read(c) { done.add("read") }
        time.advance(GattQueue.DEFAULT_TIMEOUT_MS - 1)
        assertTrue(timeouts.isEmpty())
        time.advance(1)
        assertEquals(listOf("write 1826/2ad9"), timeouts.map { it.toString() })
        assertEquals(1, connection.started.size, "nothing else runs")
        connection.answer()
        assertTrue(done.isEmpty(), "a result after the timeout changes nothing")
        queue.read(a) { done.add("later") }
        assertEquals(1, connection.started.size, "a stopped queue starts nothing")
        time.advance(60_000)
        assertEquals(1, timeouts.size)
    }

    @Test
    fun `the timer starts when the operation starts, not when it is asked for`() {
        queue.write(b, bytes("00")) { done.add("first") }
        queue.write(b, bytes("01")) { done.add("second") }
        time.advance(4_000)
        connection.answer()
        time.advance(4_000)
        assertTrue(timeouts.isEmpty())
        connection.answer()
        assertEquals(listOf("first", "second"), done)
    }

    @Test
    fun `close drops everything without calling back`() {
        queue.write(b, bytes("00")) { done.add("first") }
        queue.write(b, bytes("01")) { done.add("second") }
        queue.close()
        connection.answer()
        time.advance(60_000)
        assertTrue(done.isEmpty())
        assertTrue(timeouts.isEmpty())
        queue.read(c) { done.add("after close") }
        assertEquals(1, connection.started.size)
    }

    @Test
    fun `a done may ask for the next operation`() {
        queue.read(c) { value ->
            done.add("read")
            if (value != null) queue.write(b, bytes("00")) { done.add("write $it") }
        }
        connection.answer(value = bytes("01"))
        assertEquals("write 1826/2ad9 00", connection.started.last().toString())
        connection.answer()
        assertEquals(listOf("read", "write true"), done)
    }

    @Test
    fun `a done that closes the queue stops the rest`() {
        queue.read(c) { queue.close() }
        queue.read(a) { done.add("never") }
        connection.answer()
        assertEquals(1, connection.started.size)
        assertTrue(done.isEmpty())
    }

    @Test
    fun `a done that asks for more and then closes starts nothing that was waiting`() {
        queue.read(c) {
            queue.read(a) { done.add("asked inside") }
            queue.close()
        }
        queue.write(b, bytes("00")) { done.add("waiting write") }
        connection.answer(value = bytes("01"))
        assertEquals(listOf("read 1826/2acc"), connection.started.map { it.toString() })
        assertTrue(done.isEmpty())
    }

    @Test
    fun `a done that asks for more runs the waiting ones first, in order`() {
        queue.read(c) { queue.read(a) { done.add("asked inside") } }
        queue.write(b, bytes("00")) { done.add("waiting write") }
        connection.answer(value = bytes("01"))
        assertEquals("write 1826/2ad9 00", connection.started.last().toString())
        connection.answer()
        connection.answer(value = bytes("02"))
        assertEquals(listOf("waiting write", "asked inside"), done)
    }

    @Test
    fun `the written value is copied when asked for`() {
        val value = bytes("05c800")
        queue.read(c) {}
        queue.write(b, value) {}
        value[1] = 0
        connection.answer()
        assertEquals("write 1826/2ad9 05c800", connection.started.last().toString())
        assertNull(timeouts.firstOrNull())
    }
}
