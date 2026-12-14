package org.wattframe.engine.android

import android.Manifest
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.util.Log
import java.util.UUID
import org.wattframe.engine.ble.GattClient
import org.wattframe.engine.ble.GattConnection
import org.wattframe.engine.ble.GattId
import org.wattframe.engine.ble.GattListener
import org.wattframe.engine.devices.Services

/**
 * The phone's Bluetooth for the device links (`engine/core`, `ble/`). Every callback arrives
 * on [handler], the engine's thread: Android delivers them there when it is passed to
 * `connectGatt`.
 *
 * The rules are in `engine/core`; this only translates. Each connection keeps its own
 * `BluetoothGatt` and drops every callback once it is closed, so a late callback of an old
 * connection never reaches a newer one.
 *
 * Android 13 (API 33) changed how values are read, written and delivered. Both forms are
 * handled: the app runs from Android 12 (API 31).
 */
class AndroidGattClient(private val context: Context, private val handler: Handler) : GattClient {

    override fun connect(address: String, autoConnect: Boolean, listener: GattListener): GattConnection? {
        // Checked first: on Android 12 a call refused for the permission may neither throw nor
        // ever call back.
        if (context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            return null
        }
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return null
        if (!adapter.isEnabled) return null
        val device = try {
            adapter.getRemoteDevice(address)
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "not a Bluetooth address", e)
            return null
        }
        val connection = Connection(listener)
        val gatt = try {
            device.connectGatt(
                context, autoConnect, connection.callback,
                BluetoothDevice.TRANSPORT_LE, BluetoothDevice.PHY_LE_1M_MASK, handler,
            )
        } catch (e: SecurityException) {
            // The Nearby devices permission was taken back.
            Log.w(TAG, "the connection was refused", e)
            null
        } ?: return null
        connection.gatt = gatt
        return connection
    }

    private class Connection(private val listener: GattListener) : GattConnection {
        var gatt: BluetoothGatt? = null
        private var closed = false

        /**
         * The connection's `BluetoothGatt` after [close]. On Android 12 a close that comes
         * before Android has registered the attempt does not cancel it: the attempt may still
         * connect, or fail, later. Either report closes it again, without telling the listener.
         */
        private var abandoned: BluetoothGatt? = null

        /** The characteristic for [id], once the services are discovered; null if the device has none. */
        private fun find(id: GattId): BluetoothGattCharacteristic? =
            gatt?.getService(uuid(id.service))?.getCharacteristic(uuid(id.characteristic))

        override fun discoverServices(): Boolean = guarded { it.discoverServices() }

        override fun has(id: GattId): Boolean = !closed && find(id) != null

        override fun enableNotifications(id: GattId, indicate: Boolean): Boolean = guarded { g ->
            val characteristic = find(id) ?: return@guarded false
            val descriptor = characteristic.getDescriptor(CCCD) ?: return@guarded false
            if (!g.setCharacteristicNotification(characteristic, true)) return@guarded false
            val value = if (indicate) {
                BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            } else {
                BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                g.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS
            } else {
                writeDescriptorBefore33(g, descriptor, value)
            }
        }

        override fun read(id: GattId): Boolean = guarded { g ->
            val characteristic = find(id) ?: return@guarded false
            g.readCharacteristic(characteristic)
        }

        override fun write(id: GattId, value: ByteArray): Boolean = guarded { g ->
            val characteristic = find(id) ?: return@guarded false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                g.writeCharacteristic(
                    characteristic, value, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT,
                ) == BluetoothStatusCodes.SUCCESS
            } else {
                writeCharacteristicBefore33(g, characteristic, value)
            }
        }

        override fun close() {
            if (closed) return
            closed = true
            val g = gatt ?: return
            gatt = null
            abandoned = g
            shut(g)
        }

        private fun shut(g: BluetoothGatt) {
            try {
                g.disconnect()
                g.close()
            } catch (e: SecurityException) {
                Log.w(TAG, "the connection could not be closed", e)
            }
        }

        /**
         * Runs a call on the open connection. False if it is closed, or if Android refuses the
         * call (the permission went, or Bluetooth went off: then a disconnect follows).
         */
        private inline fun guarded(call: (BluetoothGatt) -> Boolean): Boolean {
            if (closed) return false
            val g = gatt ?: return false
            return try {
                call(g)
            } catch (e: SecurityException) {
                Log.w(TAG, "a Bluetooth call was refused", e)
                false
            }
        }

        /** Whether a callback belongs to this connection, still open. */
        private fun mine(g: BluetoothGatt): Boolean = !closed && g === gatt

        val callback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
                if (closed && g === abandoned) {
                    // Registered after the close, then connected or failed: either way Android now
                    // holds a client for it, which only a second close frees.
                    Log.w(TAG, "a closed connection reported state $newState: closing it again")
                    shut(g)
                    return
                }
                if (!mine(g)) return
                when (newState) {
                    BluetoothProfile.STATE_CONNECTED -> listener.onConnected()
                    BluetoothProfile.STATE_DISCONNECTED -> listener.onDisconnected(status)
                }
            }

            override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
                if (mine(g)) listener.onServicesDiscovered(status == BluetoothGatt.GATT_SUCCESS)
            }

            override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
                if (!mine(g) || descriptor.uuid != CCCD) return
                val id = idOf(descriptor.characteristic) ?: return
                listener.onNotificationsEnabled(id, status == BluetoothGatt.GATT_SUCCESS)
            }

            override fun onCharacteristicWrite(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                if (!mine(g)) return
                val id = idOf(characteristic) ?: return
                listener.onWritten(id, status == BluetoothGatt.GATT_SUCCESS)
            }

            // From Android 13: the value comes as an argument.
            override fun onCharacteristicRead(
                g: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray,
                status: Int,
            ) = read(g, characteristic, value, status)

            // Android 12: the value is kept in the characteristic. Some Android 13 builds call this
            // form too, after the one above: only Android 12's call is passed on, so each read is once.
            @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
            override fun onCharacteristicRead(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    read(g, characteristic, characteristic.value ?: ByteArray(0), status)
                }
            }

            override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) =
                changed(g, characteristic, value)

            // Android 12, as for the read: only its own call is passed on.
            @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
            override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                    changed(g, characteristic, characteristic.value ?: ByteArray(0))
                }
            }
        }

        private fun read(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
            if (!mine(g)) return
            val id = idOf(characteristic) ?: return
            val ok = status == BluetoothGatt.GATT_SUCCESS
            listener.onRead(id, if (ok) value.copyOf() else ByteArray(0), ok)
        }

        private fun changed(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            if (!mine(g)) return
            val id = idOf(characteristic) ?: return
            listener.onChanged(id, value.copyOf())
        }
    }

    companion object {
        private const val TAG = "WattFrameGatt"

        /** The descriptor that switches a characteristic's notifications on (Client Characteristic Configuration). */
        private val CCCD: UUID = uuid(0x2902)

        private fun uuid(short: Int): UUID = UUID.fromString(Services.fullUuid(short))

        /** A characteristic's id, or null if it or its service is not a standard 16-bit one. */
        private fun idOf(characteristic: BluetoothGattCharacteristic): GattId? {
            val service = characteristic.service?.uuid ?: return null
            val s = Services.shortUuid(service.toString()) ?: return null
            val c = Services.shortUuid(characteristic.uuid.toString()) ?: return null
            return GattId(s, c)
        }

        @Suppress("DEPRECATION")
        private fun writeDescriptorBefore33(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, value: ByteArray): Boolean {
            descriptor.value = value
            return g.writeDescriptor(descriptor)
        }

        @Suppress("DEPRECATION")
        private fun writeCharacteristicBefore33(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ): Boolean {
            characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            characteristic.value = value
            return g.writeCharacteristic(characteristic)
        }
    }
}
