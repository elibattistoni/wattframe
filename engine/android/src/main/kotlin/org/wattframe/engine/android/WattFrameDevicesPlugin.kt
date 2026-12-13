package org.wattframe.engine.android

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.wattframe.engine.devices.DeviceSearch
import org.wattframe.engine.devices.NearbyPermission
import org.wattframe.engine.devices.Radio
import org.wattframe.engine.devices.ScanQuota
import org.wattframe.engine.devices.SearchState

/**
 * The search for trainers and sensors as the interface sees it (`src/platform/devices.ts`).
 *
 * A thin layer over `DeviceSearch` (`engine/core`), which holds the rules. Everything runs on
 * the main thread, where Android delivers the permission answer, the Bluetooth broadcasts and
 * the activity callbacks. Answers and events go out on Capacitor's plugin thread, as in
 * [WattFrameEnginePlugin].
 *
 * - `getState`, `startSearch`, `stopSearch` answer with the state. `startSearch` is the only
 *   call that can open Android's permission dialog; it then answers once the dialog is.
 * - `turnOnBluetooth` opens Android's own "turn on Bluetooth" dialog; `openSettings` opens
 *   the app's page in Android's settings. Both answer `{ done, state }`.
 * - Event `change`: the state, at every change.
 *
 * The permission and Bluetooth are read again when the app comes back to the front (the
 * rider may have changed them in Android's settings) and when Bluetooth says it changed. The
 * radio rests while the app is away from the front.
 *
 * It only searches: connecting to a device found is the engine's (later R0.3 slices).
 */
@CapacitorPlugin(
    name = "WattFrameDevices",
    permissions = [
        Permission(
            alias = WattFrameDevicesPlugin.NEARBY,
            strings = [Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT],
        ),
    ],
)
class WattFrameDevicesPlugin : Plugin() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var search: DeviceSearch
    private lateinit var platform: AndroidSearchPlatform

    /** The `startSearch` call being run, while it may still open the permission dialog. Main thread. */
    private var starting: PluginCall? = null

    /** Whether the permission dialog took [starting], to answer it later. Main thread. */
    private var startingTaken = false

    /**
     * The `turnOnBluetooth` calls waiting for Android's dialog, first the one that opened it.
     * Only one dialog opens at a time: Capacitor keeps one call per activity result, so a
     * second dialog would leave the first call unanswered. Main thread.
     */
    private val enabling = ArrayList<PluginCall>()

    /** Set when the activity goes: callbacks still on their way then do nothing. */
    private var destroyed = false

    private val bluetoothChanged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (!destroyed && ::search.isInitialized) search.bluetoothChanged()
        }
    }

    /**
     * Capacitor loads plugins on the main thread, while the activity is made: the search is set
     * up at once, so an activity result Android delivers right after (to an activity made again
     * for it) finds it. Posted only if ever called from another thread.
     */
    override fun load() {
        if (Looper.myLooper() == Looper.getMainLooper()) setUp() else main.post(::setUp)
    }

    private fun setUp() {
        if (destroyed) return
        platform = AndroidSearchPlatform(
            context = context,
            main = main,
            permissionState = { getPermissionState(NEARBY) },
            askPermission = ::askPermission,
        )
        val time = AndroidTime(main)
        search = DeviceSearch(time, time, platform, quota = quota)
        search.onChange = { state -> publish(state) }
        // Bluetooth's state is a system broadcast: no other app can send it to us.
        ContextCompat.registerReceiver(
            context,
            bluetoothChanged,
            IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    @PluginMethod
    fun getState(call: PluginCall) = onMain(call) { call.resolve(json(search.state())) }

    @PluginMethod
    fun startSearch(call: PluginCall) = onMain(call) {
        starting = call
        startingTaken = false
        try {
            val state = search.start()
            if (!startingTaken) call.resolve(json(state))
        } finally {
            starting = null
        }
    }

    @PluginMethod
    fun stopSearch(call: PluginCall) = onMain(call) { call.resolve(json(search.stop())) }

    @PluginMethod
    fun turnOnBluetooth(call: PluginCall) = onMain(call) {
        val state = search.state()
        when {
            state.bluetooth == Radio.ON -> call.resolve(done(true, state))
            // Android's dialog needs BLUETOOTH_CONNECT; a search asks for it first.
            state.bluetooth == Radio.UNAVAILABLE || state.permission != NearbyPermission.GRANTED ->
                call.resolve(done(false, state))
            // The dialog is open already: this call gets its answer too.
            enabling.isNotEmpty() -> enabling.add(call)
            else -> {
                enabling.add(call)
                try {
                    startActivityForResult(call, Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), "bluetoothAnswered")
                } catch (e: SecurityException) {
                    Log.w(TAG, "Android refused to ask for Bluetooth", e)
                    answerEnabling(search.state())
                } catch (e: ActivityNotFoundException) {
                    answerEnabling(search.state())
                }
            }
        }
    }

    @PluginMethod
    fun openSettings(call: PluginCall) = onMain(call) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        val opened = try {
            val activity = activity
            if (activity != null) {
                activity.startActivity(intent)
                true
            } else {
                false
            }
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "Android settings could not be opened", e)
            false
        }
        call.resolve(done(opened, search.state()))
    }

    @PermissionCallback
    private fun nearbyAnswered(call: PluginCall?) {
        if (destroyed || !::search.isInitialized) return
        val state = search.permissionAnswered()
        if (call != null) {
            call.resolve(json(state))
            bridge.releaseCall(call)
        }
    }

    @ActivityCallback
    private fun bluetoothAnswered(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        if (destroyed || !::search.isInitialized) return
        // The broadcast may come before or after this: read the radio now all the same.
        val state = search.bluetoothChanged()
        if (call != null) {
            if (call !in enabling) call.resolve(done(state.bluetooth == Radio.ON, state))
            bridge.releaseCall(call)
        }
        answerEnabling(state)
    }

    /** Answers every call waiting for the "turn on Bluetooth" dialog. Main thread. */
    private fun answerEnabling(state: SearchState) {
        val answer = done(state.bluetooth == Radio.ON, state)
        for (waiting in enabling) waiting.resolve(answer)
        enabling.clear()
    }

    override fun handleOnStart() {
        main.post { if (!destroyed && ::search.isInitialized) search.appCameToFront() }
    }

    override fun handleOnStop() {
        main.post { if (!destroyed && ::search.isInitialized) search.appLeftFront() }
    }

    /** Called on the main thread, as every activity callback is. */
    override fun handleOnDestroy() {
        destroyed = true
        if (::search.isInitialized) {
            search.onChange = null
            search.stop()
            try {
                context.unregisterReceiver(bluetoothChanged)
            } catch (e: IllegalArgumentException) {
                // Never registered.
            }
        }
    }

    /** Asked by the search, inside [startSearch]: Android's dialog answers [starting] later. */
    private fun askPermission() {
        val call = starting ?: return
        startingTaken = true
        requestPermissionForAlias(NEARBY, call, "nearbyAnswered")
    }

    /** Runs [task] on the main thread, once the search exists; a failure rejects [call]. */
    private fun onMain(call: PluginCall, task: () -> Unit) {
        main.post {
            if (destroyed || !::search.isInitialized) return@post call.reject("the search is not available", "DEVICES_ERROR")
            try {
                task()
            } catch (e: Exception) {
                Log.e(TAG, "the search failed", e)
                call.reject(e.message ?: "the search failed", "DEVICES_ERROR", e)
            }
        }
    }

    /** Sends a change on Capacitor's thread, where it adds and removes listeners. */
    private fun publish(state: SearchState) {
        val data = json(state)
        bridge.execute { notifyListeners(CHANGE, data, false) }
    }

    private fun json(state: SearchState): JSObject = Json.toObject(state.toMap())

    private fun done(done: Boolean, state: SearchState): JSObject =
        Json.toObject(mapOf("done" to done, "state" to state.toMap()))

    companion object {
        const val NEARBY = "nearby"

        /** Android counts scan starts per app: one quota for every search of the process. Main thread. */
        private val quota = ScanQuota()
        private const val TAG = "WattFrameDevices"
        private const val CHANGE = "change"
    }
}
