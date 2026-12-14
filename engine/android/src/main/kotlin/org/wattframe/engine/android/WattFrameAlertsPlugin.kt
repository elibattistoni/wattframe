package org.wattframe.engine.android

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * The alert sounds of a ride, as the interface plays them (`src/platform/alertSound.ts`).
 *
 * `playBlockChange` plays the block change chime ([BlockChangeChime]) once, at the media
 * volume (usage MEDIA): it is heard on a silent phone, since silent mutes the ringer and
 * notifications only, and it goes to headphones when they are in. Before it plays, the app
 * asks for a short audio focus that lets other apps lower their sound ("duck") instead of
 * stopping: music playing goes on, quieter for the chime, and the focus is given back after
 * it. When the focus is refused (a phone call) the chime is skipped. A chime that fails gives
 * the focus back at once, and its player is made again for the next one. The call answers at
 * once, whatever happens to the sound.
 *
 * In R0.2 the interface times the countdown and asks for the sound. The alert over other
 * apps (R0.3) will need the engine to time it, from the foreground service.
 *
 * The notifications of a ride (R0.3 slice 11, "Ride alerts"): `getNotifications` answers what
 * Android allows, `askNotifications` opens Android's dialog (Android 13 and later, and only
 * if Android may still ask) and answers once it closes, `openNotificationSettings` opens the
 * app's notification page in Android's settings (or the app's page, where there is none) and
 * answers `{ done }`. The state is facts
 * only: `askable` (Android 13 or later: notifications are a permission there), `permission`
 * (`granted`, `prompt` while Android may still show its dialog, or `denied`; always `granted`
 * before Android 13) and `enabled` (the app's notifications are on in Android's settings).
 * The interface decides from them.
 */
@CapacitorPlugin(
    name = "WattFrameAlerts",
    permissions = [Permission(alias = WattFrameAlertsPlugin.NOTIFICATIONS, strings = [Manifest.permission.POST_NOTIFICATIONS])],
)
class WattFrameAlertsPlugin : Plugin() {
    /** Everything below runs on the main thread, one call after another. */
    private val main = Handler(Looper.getMainLooper())
    private var player: Player? = null

    /** Set when the activity goes: a play still on its way then makes no new player. */
    private var destroyed = false

    @PluginMethod
    fun playBlockChange(call: PluginCall) {
        main.post {
            if (destroyed) return@post
            try {
                val chime = player ?: Player(context.getSystemService(AudioManager::class.java))
                player = chime
                chime.play()
            } catch (e: Exception) {
                // No sound this time; the edge of the screen still pulses. The player is made
                // again for the next chime rather than reused broken.
                Log.w(TAG, "the block change sound could not play", e)
                player?.release()
                player = null
            }
        }
        call.resolve()
    }

    @PluginMethod
    fun getNotifications(call: PluginCall) {
        call.resolve(notifications())
    }

    @PluginMethod
    fun askNotifications(call: PluginCall) {
        // Before Android 13 there is no dialog; once granted, or refused for good, Android
        // shows none either.
        val permission = permission()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || permission != PROMPT) {
            call.resolve(notifications())
            return
        }
        requestPermissionForAlias(NOTIFICATIONS, call, "notificationsAnswered")
    }

    @PermissionCallback
    private fun notificationsAnswered(call: PluginCall?) {
        call?.resolve(notifications())
    }

    /**
     * The app's notification page; where a phone has none, the app's page in Android's
     * settings, which leads to it.
     */
    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        val notifications = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        val app = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.fromParts("package", context.packageName, null))
        call.resolve(JSObject().put("done", open(notifications) || open(app)))
    }

    private fun open(intent: Intent): Boolean {
        val activity = activity ?: return false
        return try {
            activity.startActivity(intent)
            true
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "Android's settings could not be opened: ${intent.action}", e)
            false
        }
    }

    /** What Android allows now, as the interface reads it. */
    private fun notifications(): JSObject = JSObject()
        .put("askable", Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
        .put("permission", permission())
        .put("enabled", NotificationManagerCompat.from(context).areNotificationsEnabled())

    /**
     * `granted`, `prompt` (Android may still show its dialog, also after a first refusal) or
     * `denied` (it shows none any more). Before Android 13 notifications need no permission.
     */
    private fun permission(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return GRANTED
        return when (getPermissionState(NOTIFICATIONS)) {
            PermissionState.GRANTED -> GRANTED
            PermissionState.DENIED -> DENIED
            else -> PROMPT
        }
    }

    /** Called on the main thread, as every activity callback is. */
    override fun handleOnDestroy() {
        destroyed = true
        player?.release()
        player = null
    }

    /** The chime, made once and played again from its start each time. Main thread only. */
    private inner class Player(private val audio: AudioManager) {
        private val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .build()
        private val samples = BlockChangeChime.samples()
        private val track = AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(BlockChangeChime.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(samples.size * 2)
            .build()
        private val giveBack = Runnable { audio.abandonAudioFocusRequest(focus) }

        init {
            // A static track holds the whole chime before it can play: one written short is
            // released, not kept to fail at every alert.
            val written = track.write(samples, 0, samples.size)
            if (written != samples.size || track.state != AudioTrack.STATE_INITIALIZED) {
                track.release()
                throw IllegalStateException("the chime could not be written: $written")
            }
        }

        /** Plays the chime from its start. Throws if it could not, with the focus given back. */
        fun play() {
            main.removeCallbacks(giveBack)
            if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return
            try {
                // A static track plays its samples again from the start after stop and reload.
                if (track.playState != AudioTrack.PLAYSTATE_STOPPED) track.stop()
                val reloaded = track.reloadStaticData()
                check(reloaded == AudioTrack.SUCCESS) { "the chime could not be rewound: $reloaded" }
                track.play()
            } catch (e: Exception) {
                audio.abandonAudioFocusRequest(focus)
                throw e
            }
            main.postDelayed(giveBack, BlockChangeChime.lengthMs + FOCUS_GRACE_MS)
        }

        fun release() {
            main.removeCallbacks(giveBack)
            audio.abandonAudioFocusRequest(focus)
            track.release()
        }
    }

    companion object {
        /** The alias of the notification permission (Android 13 and later). */
        const val NOTIFICATIONS = "notifications"

        private const val TAG = "WattFrameAlerts"
        private const val GRANTED = "granted"
        private const val PROMPT = "prompt"
        private const val DENIED = "denied"

        /** The focus is kept a little past the chime, so its end is not cut by the music. */
        private const val FOCUS_GRACE_MS = 150L
    }
}
