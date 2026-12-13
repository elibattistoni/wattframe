package org.wattframe.engine.android

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.ParcelUuid
import android.util.Log
import com.getcapacitor.PermissionState
import java.util.UUID
import org.wattframe.engine.devices.Advertisement
import org.wattframe.engine.devices.NearbyPermission
import org.wattframe.engine.devices.Radio
import org.wattframe.engine.devices.ScanFailure
import org.wattframe.engine.devices.ScanListener
import org.wattframe.engine.devices.SearchPlatform
import org.wattframe.engine.devices.Services

/**
 * The phone's side of the search (`engine/core`, `DeviceSearch`): the Nearby devices
 * permission, the Bluetooth adapter and its scanner. Every call comes on the main thread, and
 * every scan callback is passed on there.
 *
 * The permission's state is Capacitor's ([permissionState]): Capacitor remembers that it was
 * asked and refused, which Android alone does not say, so "never asked" and "refused" can be
 * told apart before asking.
 */
internal class AndroidSearchPlatform(
    private val context: Context,
    private val main: Handler,
    private val permissionState: () -> PermissionState?,
    private val askPermission: () -> Unit,
) : SearchPlatform {

    private var scanner: BluetoothLeScanner? = null
    private var callback: ScanCallback? = null

    override fun permission(): NearbyPermission = when (permissionState()) {
        PermissionState.GRANTED -> NearbyPermission.GRANTED
        PermissionState.PROMPT, null -> NearbyPermission.NOT_ASKED
        // Refused once (Android would ask again) or for good: the Add device sheet sends the
        // rider to Android's settings in both cases, as the design shows.
        PermissionState.PROMPT_WITH_RATIONALE, PermissionState.DENIED -> NearbyPermission.REFUSED
    }

    override fun radio(): Radio {
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) return Radio.UNAVAILABLE
        val adapter = adapter() ?: return Radio.UNAVAILABLE
        return if (adapter.isEnabled) Radio.ON else Radio.OFF
    }

    override fun requestPermission() = askPermission()

    override fun startScan(listener: ScanListener): Int? {
        stopScan()
        val found = adapter()?.bluetoothLeScanner ?: return ScanFailure.NO_SCANNER
        val started = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val advertisement = advertisementOf(result)
                main.post { listener.found(advertisement) }
            }

            override fun onBatchScanResults(results: MutableList<ScanResult>) {
                val advertisements = results.map(::advertisementOf)
                main.post { advertisements.forEach(listener::found) }
            }

            override fun onScanFailed(errorCode: Int) {
                main.post { listener.failed(errorCode) }
            }
        }
        try {
            found.startScan(FILTERS, SETTINGS, started)
        } catch (e: SecurityException) {
            // The permission went between the check and the start.
            Log.w(TAG, "the scan was refused", e)
            return ScanFailure.NO_SCANNER
        } catch (e: IllegalStateException) {
            // Bluetooth went off between the check and the start.
            Log.w(TAG, "the scan could not start", e)
            return ScanFailure.NO_SCANNER
        }
        scanner = found
        callback = started
        return null
    }

    override fun stopScan() {
        val running = callback ?: return
        val from = scanner
        callback = null
        scanner = null
        try {
            from?.stopScan(running)
        } catch (e: SecurityException) {
            Log.w(TAG, "the scan could not be stopped", e)
        } catch (e: IllegalStateException) {
            // Bluetooth is off: Android has stopped every scan already.
        }
    }

    private fun adapter(): BluetoothAdapter? = context.getSystemService(BluetoothManager::class.java)?.adapter

    private fun advertisementOf(result: ScanResult): Advertisement {
        val record = result.scanRecord
        return Advertisement(
            address = result.device.address,
            name = record?.deviceName,
            serviceUuids = record?.serviceUuids?.map { it.uuid.toString() } ?: emptyList(),
        )
    }

    private companion object {
        const val TAG = "WattFrameDevices"

        /** Only devices that advertise one of the searched services wake the app at all. */
        val FILTERS: List<ScanFilter> = Services.searched.map { short ->
            ScanFilter.Builder().setServiceUuid(ParcelUuid(UUID.fromString(Services.fullUuid(short)))).build()
        }

        /** The rider is looking at the list: find devices fast. The search is short. */
        val SETTINGS: ScanSettings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
            .setReportDelay(0L)
            .build()
    }
}
