package org.wattframe.engine.android

import android.util.Log
import android.view.WindowManager
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.wattframe.engine.bridge.BadRequest
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.bridge.RecordingFailed

/**
 * The engine as the interface sees it (`src/platform/engine.ts`).
 *
 * Every method moves to the engine's thread and answers there with the state right after
 * it. Events: `update` (the state, at least once a second during a ride) and `rideEnded`
 * (kept until the interface listens, so an end is not lost while the web view is away).
 *
 * The app leaving the front puts a running ride on hold: without a foreground service
 * (R0.3) nothing keeps the engine running in the background. While a ride exists, the
 * screen stays on.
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

    override fun load() {
        host = EngineHost.get(context)
        output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                keepScreenOn(state)
                notifyListeners(UPDATE, Json.toObject(state))
            }

            override fun rideEnded(result: Map<String, Any?>) {
                notifyListeners(RIDE_ENDED, Json.toObject(result), true)
            }
        }
        host.run { controller ->
            controller.output = output
            keepScreenOn(controller.state())
        }
    }

    @PluginMethod
    fun getState(call: PluginCall) = answer(call) { it.state() }

    @PluginMethod
    fun startRide(call: PluginCall) {
        val request = Json.toMap(call.data)
        answer(call) { it.start(request) }
    }

    @PluginMethod
    fun pause(call: PluginCall) = answer(call) { it.pause() }

    @PluginMethod
    fun resume(call: PluginCall) = answer(call) { it.resume() }

    @PluginMethod
    fun end(call: PluginCall) = answer(call) { it.end() }

    @PluginMethod
    fun discard(call: PluginCall) = answer(call) { it.discard() }

    @PluginMethod
    fun changeTarget(call: PluginCall) {
        val target = Json.toMap(call.data)
        answer(call) { it.changeTarget(target) }
    }

    override fun handleOnStop() {
        host.run { controller -> keepScreenOn(controller.appLeftFront().state()) }
    }

    override fun handleOnDestroy() {
        host.run { controller -> if (controller.output === output) controller.output = null }
    }

    private fun answer(call: PluginCall, action: (Controller) -> Map<String, Any?>) {
        host.run { controller ->
            try {
                val answer = action(controller)
                keepScreenOn(answer.state())
                call.resolve(Json.toObject(answer))
            } catch (e: BadRequest) {
                call.reject(e.message, "BAD_REQUEST")
            } catch (e: RecordingFailed) {
                Log.w(TAG, "a ride could not be recorded", e)
                call.reject(e.message, "RECORDING_FAILED", e)
            } catch (e: Exception) {
                Log.e(TAG, "the engine failed", e)
                call.reject(e.message ?: "the engine failed", "ENGINE_ERROR", e)
            }
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun Map<String, Any?>.state(): Map<String, Any?> = this["state"] as Map<String, Any?>

    /** The screen stays on while a ride exists. Called on the engine's thread. */
    private fun keepScreenOn(state: Map<String, Any?>) {
        val on = state["state"] != "none"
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
        const val UPDATE = "update"
        const val RIDE_ENDED = "rideEnded"
    }
}
