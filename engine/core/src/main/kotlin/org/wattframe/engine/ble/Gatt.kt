package org.wattframe.engine.ble

/**
 * A Bluetooth Low Energy connection to one device, as the device links (trainer, heart rate
 * monitor) see it: no Android code, so the links are tested on the computer with a fake.
 *
 * Bluetooth in three sentences: a device offers small values ("characteristics") grouped in
 * "services". The app reads one, writes one, or switches on its notifications, so the device
 * sends every new value by itself. A phone handles one such operation at a time per
 * connection, which [GattQueue] takes care of.
 *
 * Everything here happens on the engine's thread: every call, and every callback of a
 * [GattListener].
 */

/**
 * A characteristic, named by its service and its own 16-bit number on the Bluetooth base UUID
 * (`0000xxxx-0000-1000-8000-00805f9b34fb`), the form every standard service uses.
 */
data class GattId(val service: Int, val characteristic: Int) {
    override fun toString(): String = "%04x/%04x".format(service, characteristic)
}

/** Opens connections. On the phone: Android's Bluetooth; in tests: a fake. */
fun interface GattClient {
    /**
     * Starts connecting to [address] (the device's Bluetooth address). With [autoConnect] the
     * phone waits for the device to show up, with no time limit of its own; without, it tries
     * at once and gives up after about 30 seconds. Either way the result arrives through
     * [listener]: [GattListener.onConnected] or [GattListener.onDisconnected].
     *
     * Returns null if the attempt cannot even start (Bluetooth off or missing, the Nearby
     * devices permission not given, an address that is not one). Nothing is called back then.
     *
     * Each connection has its own [listener]: callbacks of a connection that was closed never
     * reach the listener of a newer one. Nothing reaches [listener] before this call has returned.
     */
    fun connect(address: String, autoConnect: Boolean, listener: GattListener): GattConnection?
}

/**
 * One connection, from the attempt to [close]. Each operation returns false if it could not be
 * started (then no callback follows); otherwise its result arrives once through the listener,
 * and never before the call that started it returned. Only one operation may run at a time:
 * use [GattQueue].
 *
 * Nothing here has a time limit of its own, not the attempt, not the discovery: on Android 12
 * a returned connection may even never call back (the system refused it quietly). The link
 * that owns the connection bounds every step and drops it when one takes too long.
 */
interface GattConnection {
    /** Asks the device for its services; [GattListener.onServicesDiscovered] follows. */
    fun discoverServices(): Boolean

    /** Whether the device offers [id]. Meaningful once the services are discovered. */
    fun has(id: GattId): Boolean

    /**
     * Switches on the notifications of [id]: unconfirmed ([indicate] false) or confirmed by
     * the phone ("indications", [indicate] true). [GattListener.onNotificationsEnabled] follows.
     */
    fun enableNotifications(id: GattId, indicate: Boolean): Boolean

    /** Reads [id] once; [GattListener.onRead] follows. */
    fun read(id: GattId): Boolean

    /** Writes [value] to [id] and waits for the device's acknowledgement; [GattListener.onWritten] follows. */
    fun write(id: GattId, value: ByteArray): Boolean

    /** Disconnects and frees the connection. Nothing is called back after this, not even a disconnect. */
    fun close()
}

/** What happens on one connection. Called on the engine's thread, never after [GattConnection.close]. */
interface GattListener {
    fun onConnected()

    /**
     * The connection is gone, or the attempt failed. [status] is the phone's reason (on
     * Android, the GATT status code), for the recording only.
     */
    fun onDisconnected(status: Int)

    fun onServicesDiscovered(ok: Boolean)

    fun onNotificationsEnabled(id: GattId, ok: Boolean)

    /** [value] is empty when the read failed. */
    fun onRead(id: GattId, value: ByteArray, ok: Boolean)

    fun onWritten(id: GattId, ok: Boolean)

    /** A notification or an indication: the characteristic's new value, as the device sent it. */
    fun onChanged(id: GattId, value: ByteArray)
}
