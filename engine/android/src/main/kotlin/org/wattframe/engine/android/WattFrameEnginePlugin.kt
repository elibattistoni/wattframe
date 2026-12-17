package org.wattframe.engine.android

import android.content.Context
import android.content.Intent
import android.util.Log
import android.view.WindowManager
import androidx.core.content.edit
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject
import org.wattframe.engine.bridge.BadRequest
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.bridge.RecordingFailed
import org.wattframe.engine.recording.SessionStore

/**
 * The engine as the interface sees it (`src/platform/engine.ts`).
 *
 * Every method moves to the engine's thread (`Controller.handle`) and answers with the state
 * right after it; `listRides`, `readRide`, `readRideSoFar` and `listInterrupted` answer with the
 * recorded rides, `setRideInfo`, `deleteRide`, `finishInterrupted` and `discardInterrupted` with
 * `{ done }`. `connectDevice`, `disconnectDevice` and `forgetDevice` are the rider's Connect,
 * Disconnect and Forget (R0.3 slice 7), answered with `{ done, state }`. Events: `update` (the
 * state, at least once a second during a ride), `rideEnded` (kept until the interface listens,
 * so an end is not lost while the web view is away), `startSettled` (a start that answered
 * `starting` began or was refused; not kept), and `blockAlert` (a block change is
 * coming; not kept, and nothing in the interface listens to it yet: the alert over other apps
 * uses it, R0.3 slice 13). Answers and events go out on Capacitor's own plugin thread, where it
 * keeps its listeners: Capacitor does not lock them.
 *
 * Only the plugin attached to the engine acts: when the activity is made again, calls and
 * lifecycle callbacks still queued for the old one are ignored.
 *
 * The app leaving the front puts a running ride on hold, unless [RideService] runs it (a ride
 * on a real trainer, R0.3 slice 11): otherwise nothing keeps the engine running in the
 * background. While a ride exists, the screen stays on.
 *
 * Errors: `BAD_REQUEST` (the request cannot be used; nothing was done), `RECORDING_FAILED`
 * (the ride's folder cannot be written; the ride did not start), `ENGINE_ERROR` (anything
 * else).
 */
@CapacitorPlugin(name = "WattFrameEngine")
class WattFrameEnginePlugin : Plugin() {
    private lateinit var host: EngineHost
    private lateinit var output: Controller.Output

    /** Whether this plugin last asked for the screen to stay on. Engine's thread only. */
    private var screenKeptOn: Boolean? = null

    /** See [takeOpenedRide]. */
    private val openedRide = AtomicReference<String?>(null)

    override fun load() {
        host = EngineHost.get(context)
        output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                keepScreenOn(state["state"] != "none")
                publish(UPDATE, Json.toObject(state), retain = false)
            }

            override fun rideEnded(result: Map<String, Any?>) {
                publish(RIDE_ENDED, Json.toObject(result), retain = true)
            }

            override fun startSettled(result: Map<String, Any?>) {
                @Suppress("UNCHECKED_CAST")
                keepScreenOn((result["state"] as Map<String, Any?>)["state"] != "none")
                // Not kept: a kept one would reach the listener of a later start. `startAndSettle`
                // also reads the state while a start waits, so a lost one is not missed.
                publish(START_SETTLED, Json.toObject(result), retain = false)
            }

            override fun blockAlert(alert: Map<String, Any?>) {
                // Not kept: an alert heard late is no alert.
                publish(BLOCK_ALERT, Json.toObject(alert), retain = false)
            }
        }
        host.run { controller ->
            controller.output = output
            keepScreenOn(controller.handle(GET_STATE, emptyMap()).rideExists)
        }
    }

    @PluginMethod
    fun getState(call: PluginCall) = respond(call, GET_STATE)

    @PluginMethod
    fun startRide(call: PluginCall) = respond(call, "startRide")

    @PluginMethod
    fun pause(call: PluginCall) = respond(call, "pause")

    @PluginMethod
    fun resume(call: PluginCall) = respond(call, "resume")

    @PluginMethod
    fun end(call: PluginCall) = respond(call, "end")

    @PluginMethod
    fun discard(call: PluginCall) = respond(call, "discard")

    @PluginMethod
    fun changeTarget(call: PluginCall) = respond(call, "changeTarget")

    @PluginMethod
    fun setBlockAlerts(call: PluginCall) = respond(call, "setBlockAlerts")

    @PluginMethod
    fun connectDevice(call: PluginCall) = respond(call, "connectDevice")

    @PluginMethod
    fun disconnectDevice(call: PluginCall) = respond(call, "disconnectDevice")

    @PluginMethod
    fun forgetDevice(call: PluginCall) = respond(call, "forgetDevice")

    @PluginMethod
    fun listRides(call: PluginCall) = respond(call, "listRides")

    @PluginMethod
    fun readRide(call: PluginCall) = respond(call, "readRide")

    @PluginMethod
    fun readRideSoFar(call: PluginCall) = respond(call, "readRideSoFar")

    @PluginMethod
    fun setRideInfo(call: PluginCall) = respond(call, "setRideInfo")

    @PluginMethod
    fun deleteRide(call: PluginCall) = respond(call, "deleteRide")

    @PluginMethod
    fun listInterrupted(call: PluginCall) = respond(call, "listInterrupted")

    @PluginMethod
    fun finishInterrupted(call: PluginCall) = respond(call, "finishInterrupted")

    @PluginMethod
    fun discardInterrupted(call: PluginCall) = respond(call, "discardInterrupted")

    /**
     * The ride whose "Workout complete" notification brought the app here (R0.3 slice 12), once:
     * `{ rideId }`, or null. Asked at launch and whenever the app comes to the front: the
     * notification may outlive the process, and the interface with it.
     */
    @PluginMethod
    fun takeOpenedRide(call: PluginCall) {
        val ride = openedRide.getAndSet(null)
        if (ride != null) preferences().edit { putString(LAST_OPENED, ride) }
        call.resolve(JSObject().put("rideId", ride ?: JSONObject.NULL))
    }

    /** Called with the intent of the launch too. */
    override fun handleOnNewIntent(intent: Intent) {
        val ride = intent.getStringExtra(RideService.EXTRA_OPEN_RIDE) ?: return
        // Android gives an activity it makes again the intent it was first launched with: that
        // ride was opened already.
        if (SessionStore.isId(ride) && ride != preferences().getString(LAST_OPENED, null)) openedRide.set(ride)
    }

    private fun preferences() = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    override fun handleOnStart() {
        host.run { controller -> if (attached(controller)) controller.appCameToFront() }
    }

    override fun handleOnStop() {
        host.run { controller ->
            if (!attached(controller)) return@run
            val after = controller.appLeftFront()
            @Suppress("UNCHECKED_CAST")
            keepScreenOn((after["state"] as Map<String, Any?>)["state"] != "none")
        }
    }

    override fun handleOnDestroy() {
        host.run { controller -> if (attached(controller)) controller.output = null }
    }

    /** Whether this plugin is the one the engine reports to. Engine's thread only. */
    private fun attached(controller: Controller): Boolean = controller.output === output

    /** Runs [method] on the engine's thread and answers on Capacitor's thread. */
    private fun respond(call: PluginCall, method: String) {
        val data = Json.toMap(call.data)
        host.run { controller ->
            // A call from an activity that is gone: its page is gone too, nobody waits for it.
            if (!attached(controller)) return@run
            try {
                val reply = controller.handle(method, data)
                keepScreenOn(reply.rideExists)
                val body = Json.toObject(reply.body)
                bridge.execute { call.resolve(body) }
            } catch (e: BadRequest) {
                bridge.execute { call.reject(e.message, "BAD_REQUEST") }
            } catch (e: RecordingFailed) {
                Log.w(TAG, "a ride could not be recorded", e)
                bridge.execute { call.reject(e.message, "RECORDING_FAILED", e) }
            } catch (e: Exception) {
                Log.e(TAG, "the engine failed", e)
                bridge.execute { call.reject(e.message ?: "the engine failed", "ENGINE_ERROR", e) }
            }
        }
    }

    /** Sends an event on Capacitor's thread, where it adds and removes listeners. */
    private fun publish(event: String, data: JSObject, retain: Boolean) {
        bridge.execute { notifyListeners(event, data, retain) }
    }

    /** The screen stays on while a ride exists. Called on the engine's thread. */
    private fun keepScreenOn(on: Boolean) {
        if (on == screenKeptOn) return
        screenKeptOn = on
        val activity = activity ?: return
        activity.runOnUiThread {
            val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if (on) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
        }
    }

    private companion object {
        const val TAG = "WattFrameEngine"
        const val GET_STATE = "getState"
        const val UPDATE = "update"
        const val RIDE_ENDED = "rideEnded"
        const val BLOCK_ALERT = "blockAlert"
        const val START_SETTLED = "startSettled"
        const val PREFERENCES = "wattframe_engine"
        const val LAST_OPENED = "last_opened_ride"
    }
}
