package org.wattframe.engine.android

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import java.io.File
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.recording.SessionStore
import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

/**
 * The one engine of the app's process, on its own thread.
 *
 * It outlives the web view and the activity: if Android makes them again, the new plugin
 * finds the ride that is running. In R0.2 the devices are simulated and connected at once;
 * the recorded rides go to `sessions/` in the app's private folder.
 */
class EngineHost private constructor(filesDir: File) {
    private val thread = HandlerThread("wattframe-engine").apply { start() }
    private val handler = Handler(thread.looper)

    // Made on the engine's thread by the first task, so every later task finds it.
    private lateinit var controller: Controller

    init {
        handler.post {
            val time = AndroidTime(handler)
            val seed = System.nanoTime()
            val trainer = SimulatedTrainer(time, time, seed)
            val heartRate = SimulatedHeartRate(time, time, trainer, DEFAULT_FTP_W, seed + 1)
            val engine = SessionEngine(time, time, trainer, heartRate)
            engine.onListenerFailure = { e -> Log.w(TAG, "the plugin failed to take an update", e) }
            val store = SessionStore(File(filesDir, SESSIONS_FOLDER))
            controller = Controller(engine, store, time, SOURCE) { ftp -> heartRate.ftpW = ftp ?: DEFAULT_FTP_W }
            trainer.connect()
            heartRate.connect()
        }
    }

    /** Runs [task] on the engine's thread, after everything asked before it. */
    fun run(task: (Controller) -> Unit) {
        handler.post { task(controller) }
    }

    companion object {
        private const val TAG = "WattFrameEngine"
        private const val SESSIONS_FOLDER = "sessions"
        private const val SOURCE = "simulated"

        /** The FTP the simulated heart rate follows when the rider has none. */
        private const val DEFAULT_FTP_W = 200

        @Volatile
        private var instance: EngineHost? = null

        fun get(context: Context): EngineHost =
            instance ?: synchronized(this) {
                instance ?: EngineHost(context.applicationContext.filesDir).also { instance = it }
            }
    }
}
