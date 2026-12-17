package org.wattframe.engine.android

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import androidx.core.content.ContextCompat
import java.io.File
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.cadence.CadenceSensorConnection
import org.wattframe.engine.connections.Connections
import org.wattframe.engine.connections.DeviceFile
import org.wattframe.engine.ftms.FtmsTrainerLink
import org.wattframe.engine.heartrate.HeartRateConnection
import org.wattframe.engine.recording.SessionStore
import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

/**
 * The one engine of the app's process, on its own thread.
 *
 * It outlives the web view and the activity: if Android makes them again, the new plugin
 * finds the ride that is running. The recorded rides go to `sessions/` in the app's private
 * folder.
 *
 * The devices (R0.3 slice 7): [Connections] owns them. With no real trainer remembered, rides
 * use the simulated trainer and heart rate, connected at once. A debug build also has the real
 * trainer, heart rate and cadence sensor links, on Android's Bluetooth: the rider connects
 * them, and they are remembered in `devices.csv`. A release build has no real devices until
 * the evidence from real rides is there (WF-29): real riding stays in the owner's test build.
 *
 * A ride on a real trainer keeps running while the app is out of the front, in [RideService]
 * (R0.3 slice 11); a simulated ride goes on hold, as in R0.2.
 */
class EngineHost private constructor(context: Context) {
    private val thread = HandlerThread("wattframe-engine").apply { start() }
    private val handler = Handler(thread.looper)

    // Made on the engine's thread by the first task, so every later task finds it.
    private lateinit var controller: Controller

    init {
        val filesDir = context.filesDir
        val realDevices = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        handler.post {
            val time = AndroidTime(handler)
            val seed = System.nanoTime()
            val trainer = SimulatedTrainer(time, time, seed)
            val heartRate = SimulatedHeartRate(time, time, trainer, DEFAULT_FTP_W, seed + 1)
            val real = if (realDevices) {
                val gatt = AndroidGattClient(context, handler)
                Connections.RealLinks(
                    FtmsTrainerLink(gatt, time),
                    HeartRateConnection(time, gatt),
                    CadenceSensorConnection(time, time, gatt),
                )
            } else {
                null
            }
            val connections = Connections(time, DeviceFile(File(filesDir, DEVICES_FILE)), trainer, heartRate, real)
            val engine = SessionEngine(time, time, connections.trainer, connections.heartRate, connections.cadence)
            engine.onListenerFailure = { e -> Log.w(TAG, "the plugin failed to take an update", e) }
            val store = SessionStore(File(filesDir, SESSIONS_FOLDER))
            controller = Controller(engine, store, time, Connections.SOURCE_SIMULATED, connections) { ftp ->
                heartRate.ftpW = ftp ?: DEFAULT_FTP_W
            }
            // A ride on a real trainer runs on out of the front, in RideService (R0.3 slice 11).
            controller.background = RideService.Rides(context)
            connections.start()
            if (real != null) watchBluetooth(context, connections)
        }
    }

    /**
     * Tells [connections] when Bluetooth goes off and when it is on again. Here and not in the devices plugin, which
     * goes with the activity: a ride can run on without it. Never unregistered: the host lives
     * as long as the process. The broadcasts arrive on the engine's thread.
     */
    private fun watchBluetooth(context: Context, connections: Connections) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
                if (state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF) {
                    connections.bluetoothOff()
                } else if (state == BluetoothAdapter.STATE_ON &&
                    context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
                ) {
                    // Without Nearby devices a failed start may be about that, not about
                    // Bluetooth: its reason stays (WF-46).
                    connections.bluetoothOn()
                }
            }
        }
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
            null,
            handler,
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    /** Runs [task] on the engine's thread, after everything asked before it. */
    fun run(task: (Controller) -> Unit) {
        handler.post { task(controller) }
    }

    companion object {
        private const val TAG = "WattFrameEngine"
        private const val SESSIONS_FOLDER = "sessions"
        private const val DEVICES_FILE = "devices.csv"

        /** The FTP the simulated heart rate follows when the rider has none. */
        private const val DEFAULT_FTP_W = 200

        @Volatile
        private var instance: EngineHost? = null

        fun get(context: Context): EngineHost =
            instance ?: synchronized(this) {
                instance ?: EngineHost(context.applicationContext).also { instance = it }
            }
    }
}
