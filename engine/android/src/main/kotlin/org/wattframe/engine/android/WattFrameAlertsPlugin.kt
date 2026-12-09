package org.wattframe.engine.android

import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * The alert sounds of a ride, as the interface plays them (`src/platform/alertSound.ts`).
 *
 * `playBlockChange` plays the block change chime ([BlockChangeChime]) once, at the media
 * volume (usage MEDIA): it is heard on a silent phone, since silent mutes the ringer and
 * notifications only, and it goes to headphones when they are in. Before it plays, the app
 * asks for a short audio focus that lets other apps lower their sound ("duck") instead of
 * stopping: music playing goes on, quieter for the chime, and the focus is given back after
 * it. When the focus is refused (a phone call) the chime is skipped. The call answers at
 * once, whatever happens to the sound.
 *
 * In R0.2 the interface times the countdown and asks for the sound. The alert over other
 * apps (R0.3) will need the engine to time it, from the foreground service.
 */
@CapacitorPlugin(name = "WattFrameAlerts")
class WattFrameAlertsPlugin : Plugin() {
    /** Everything below runs on the main thread, one call after another. */
    private val main = Handler(Looper.getMainLooper())
    private var player: Player? = null

    @PluginMethod
    fun playBlockChange(call: PluginCall) {
        main.post {
            try {
                (player ?: Player(context.getSystemService(AudioManager::class.java)).also { player = it })
                    .play()
            } catch (e: Exception) {
                // No sound this time; the edge of the screen still pulses.
                Log.w(TAG, "the block change sound could not play", e)
            }
        }
        call.resolve()
    }

    override fun handleOnDestroy() {
        main.post {
            player?.release()
            player = null
        }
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
            .also { it.write(samples, 0, samples.size) }
        private val giveBack = Runnable { audio.abandonAudioFocusRequest(focus) }

        fun play() {
            main.removeCallbacks(giveBack)
            if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return
            // A static track plays its samples again from the start after stop and reload.
            if (track.playState != AudioTrack.PLAYSTATE_STOPPED) track.stop()
            track.reloadStaticData()
            track.play()
            main.postDelayed(giveBack, BlockChangeChime.lengthMs + FOCUS_GRACE_MS)
        }

        fun release() {
            main.removeCallbacks(giveBack)
            audio.abandonAudioFocusRequest(focus)
            track.release()
        }
    }

    private companion object {
        const val TAG = "WattFrameAlerts"

        /** The focus is kept a little past the chime, so its end is not cut by the music. */
        const val FOCUS_GRACE_MS = 150L
    }
}
