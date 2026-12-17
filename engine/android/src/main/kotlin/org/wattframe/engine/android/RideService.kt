package org.wattframe.engine.android

import android.Manifest
import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.wattframe.engine.bridge.CompletedNotice
import org.wattframe.engine.bridge.Controller
import org.wattframe.engine.bridge.NoticeAction
import org.wattframe.engine.bridge.RideNotice

/**
 * Keeps a ride on a real trainer running while the app is out of the front (R0.3 slice 11):
 * a foreground service of type `connectedDevice`, which Android keeps running with its
 * ongoing notification, and a partial wake lock, which keeps the processor awake with the
 * screen off so the engine's timers ([AndroidTime]) keep counting.
 *
 * The controller decides which ride may run here ([Controller.Background]); [Rides] starts and
 * stops the service for it and reports back ([Controller.backgroundStarted],
 * [Controller.backgroundStopped]). A ride that this service does not run goes on hold when the
 * app leaves the front, as in R0.2.
 *
 * Android's rules it follows:
 * - Started only while the app is in front (a ride begins only then), with
 *   `startForegroundService`; `startForeground` is called first thing in [onStartCommand],
 *   also for a start that is no longer wanted, which then stops at once. Android ends an app
 *   whose service does not call it in time.
 * - Android 14 and later start a `connectedDevice` service only with a device permission
 *   granted: here Nearby devices (BLUETOOTH_CONNECT), which a real trainer needs anyway.
 *   Without it the service is not started, and the ride holds when the app leaves.
 * - Not started when the rider set the app's battery use to Restricted: Android may then take
 *   the foreground away when the app leaves. A switch to Restricted during a ride is not
 *   caught (it takes the rider out of the app; listed in the architecture doc).
 * - Not exported, not sticky: nothing outside the app starts it, and Android does not make it
 *   again after it stopped the app (recovery after that is R0.3 slice 14).
 * - The notification is posted also when notifications are refused: Android then shows it
 *   only in the task manager.
 *
 * The notification (R0.3 slice 12) shows what the controller says ([RideNotice]), on the lock
 * screen too. Its Pause and Resume go through [RideNoticeReceiver] back to the controller,
 * which takes only a button that still counts ([Controller.noticeAction]). A rider may swipe
 * it away (Android 14 and later): it stays away until the ride's state changes.
 *
 * Everything here runs on the main thread.
 */
class RideService : Service() {
    /** The ride this service runs, as reported to the controller, or null. */
    private var owned: String? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            ServiceCompat.startForeground(
                this, NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
            )
        } catch (e: Exception) {
            // E.g. the permission was taken away since the check: the ride holds when the app leaves.
            Log.w(TAG, "the ride service could not start", e)
            return failed(intent, startId)
        }
        // Android 14 and later can return without making it a foreground service, e.g. for an
        // app with restricted battery use that left the front meanwhile: Android asks itself.
        if (foregroundServiceType and ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE == 0) {
            Log.w(TAG, "the ride service did not become a foreground service")
            return failed(intent, startId)
        }
        running = this
        sync()
        return START_NOT_STICKY
    }

    /** Shows [notice] in place of the one before, unless the rider swiped this stretch's away. */
    private fun post() {
        val now = notice ?: return
        if (dismissed == now.rideId to now.moment) return
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
    }

    /**
     * This start did not make a foreground service: its ride holds when the app leaves. Only
     * this start stops: a newer one already on its way still gets its turn.
     */
    private fun failed(intent: Intent?, startId: Int): Int {
        intent?.getStringExtra(EXTRA_RIDE)?.let { report(this, it, started = false) }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        return START_NOT_STICKY
    }

    /** Takes on the ride that is [wanted] now, or stops if none is. */
    private fun sync() {
        val ride = wanted
        if (ride == null) {
            finish()
            return
        }
        if (ride == owned) return
        owned = ride
        holdWakeLock()
        report(this, ride, started = true)
    }

    /**
     * No ride runs here any more: the notification goes with the service. A ride wanted after
     * this starts a new service: this one is on its way out.
     */
    private fun finish() {
        if (running === this) running = null
        owned = null
        releaseWakeLock()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        if (running === this) running = null
        releaseWakeLock()
        // Stopped while its ride was still wanted (not by [finish]): the ride is on its own now.
        val ride = owned
        owned = null
        if (ride != null) report(this, ride, started = false)
        super.onDestroy()
    }

    private fun holdWakeLock() {
        if (wakeLock?.isHeld == true) return
        val lock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            .apply { setReferenceCounted(false) }
        // A limit in case a stop is ever missed; longer than any ride.
        lock.acquire(WAKE_LOCK_LIMIT_MS)
        wakeLock = lock
        // Android lets the lock go at the limit: the ride then gives up the background rather
        // than run on without it (a ride left paused overnight), and holds when out of front.
        main.postDelayed(lockRanOut, WAKE_LOCK_LIMIT_MS)
    }

    private val main = Handler(Looper.getMainLooper())

    private val lockRanOut = Runnable {
        val ride = owned ?: return@Runnable
        Log.w(TAG, "the wake lock ran out: the ride leaves the background")
        finish()
        report(this, ride, started = false)
    }

    private fun releaseWakeLock() {
        main.removeCallbacks(lockRanOut)
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    private fun notification(): Notification {
        val now = notice
        val open = openApp(this, null)
        val builder = builder(this)
            .setContentIntent(open)
            .setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        if (now == null) {
            // Only for a start that is no longer wanted: it stops at once.
            return builder.setContentTitle(getString(R.string.wattframe_ride_title)).setShowWhen(false).build()
        }
        builder.setContentTitle(now.title).setContentText(now.text)
            // Opened by the rider, it shows a long text whole.
            .setStyle(NotificationCompat.BigTextStyle().bigText(now.text))
            .setDeleteIntent(RideNoticeReceiver.intent(this, now, RideNoticeReceiver.DISMISS))
        val base = now.clockBaseMono
        if (base != null) {
            // Counts by itself from the time ridden: `when` is on the clock of the day.
            val ridden = SystemClock.elapsedRealtime() - base
            builder.setUsesChronometer(true).setShowWhen(true).setWhen(System.currentTimeMillis() - ridden)
        } else if (now.header != null) {
            builder.setSubText(now.header).setShowWhen(false)
        }
        when (now.action) {
            NoticeAction.PAUSE -> builder.addAction(
                0, getString(R.string.wattframe_ride_pause),
                RideNoticeReceiver.intent(this, now, NoticeAction.PAUSE.name),
            )
            NoticeAction.RESUME -> builder.addAction(
                0, getString(R.string.wattframe_ride_resume),
                RideNoticeReceiver.intent(this, now, NoticeAction.RESUME.name),
            )
            NoticeAction.OPEN -> builder.addAction(0, getString(R.string.wattframe_ride_open), open)
            null -> Unit
        }
        return builder.build()
    }

    /**
     * The controller's [Controller.Background]: it says which ride may run in the background,
     * on the engine's thread; the service follows on the main thread.
     */
    class Rides(private val context: Context) : Controller.Background {
        private val main = Handler(Looper.getMainLooper())

        override fun wanted(rideId: String?) {
            main.post { want(context, rideId) }
        }

        override fun show(notice: RideNotice) {
            main.post {
                RideService.notice = notice
                running?.post()
            }
        }

        override fun completed(notice: CompletedNotice?) {
            main.post { showCompleted(context, notice) }
        }
    }

    companion object {
        private const val TAG = "WattFrameRide"
        private const val EXTRA_RIDE = "org.wattframe.engine.android.RIDE"

        /**
         * The second channel: the first ("ride", R0.3 slice 11) was a silent one, which a phone
         * may leave off the lock screen, and an app cannot raise a channel that exists.
         */
        private const val CHANNEL = "ride_status"
        private const val OLD_CHANNEL = "ride"
        private const val NOTIFICATION_ID = 1
        private const val COMPLETED_ID = 2

        /** On the launch intent of "Workout complete": the ride to open. */
        const val EXTRA_OPEN_RIDE = "org.wattframe.engine.android.OPEN_RIDE"
        private const val WAKE_LOCK_TAG = "wattframe:ride"
        private const val WAKE_LOCK_LIMIT_MS = 12 * 60 * 60 * 1000L

        /** The ride that may run in the background now, or null. Main thread only. */
        private var wanted: String? = null

        /** The service once it runs in the foreground, until it is destroyed. Main thread only. */
        private var running: RideService? = null

        /** What the notification shows, or null without a ride. Main thread only. */
        private var notice: RideNotice? = null

        /** The ride and the moment whose notification the rider swiped away. Main thread only. */
        private var dismissed: Pair<String, Long>? = null

        /**
         * A button of the notification, or its swipe: [what] is a [NoticeAction]'s name or
         * [RideNoticeReceiver.DISMISS]. Main thread. Without a service there is no ride in the
         * background, e.g. a button left from a process that is gone: nothing is done, and no
         * engine is made for it.
         */
        internal fun onNotice(context: Context, rideId: String, moment: Long, what: String) {
            if (running == null) {
                Log.w(TAG, "a notification button without a ride: ignored")
                return
            }
            if (what == RideNoticeReceiver.DISMISS) {
                // A swipe can be told late: it counts only for the state shown now, and not if
                // a block change put the notification back meanwhile (it would then go stale).
                val shown = context.getSystemService(NotificationManager::class.java)
                    .activeNotifications.any { it.id == NOTIFICATION_ID }
                if (!shown && notice?.rideId == rideId && notice?.moment == moment) dismissed = rideId to moment
                return
            }
            val action = NoticeAction.entries.find { it.name == what } ?: return
            EngineHost.get(context).run { controller -> controller.noticeAction(rideId, moment, action) }
        }

        /** "Workout complete", on its own: the rider can swipe it away. Null takes it away. */
        private fun showCompleted(context: Context, notice: CompletedNotice?) {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (notice == null) {
                manager.cancel(COMPLETED_ID)
                return
            }
            CompletedTap.offer(context, notice.rideId.takeIf { notice.opensRide })
            manager.notify(
                COMPLETED_ID,
                builder(context)
                    .setContentTitle(notice.title)
                    .setContentText(notice.text)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(notice.text))
                    .setContentIntent(openApp(context, notice.rideId.takeIf { notice.opensRide }))
                    .setAutoCancel(true)
                    .build(),
            )
        }

        /** What every ride notification has: the channel, and the same text on the lock screen. */
        private fun builder(context: Context): NotificationCompat.Builder {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.deleteNotificationChannel(OLD_CHANNEL)
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL, context.getString(R.string.wattframe_ride_channel), NotificationManager.IMPORTANCE_DEFAULT,
                ).apply {
                    description = context.getString(R.string.wattframe_ride_channel_description)
                    // Of normal importance, so it is not among the silent ones, but with no sound.
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                },
            )
            return NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.wattframe_ride_notification)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_WORKOUT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        }

        /** Opens the app as its icon does, and [rideId]'s own view if given. */
        private fun openApp(context: Context, rideId: String?): PendingIntent? {
            val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
            // The identifier makes it another intent for Android, which does not compare extras.
            if (rideId != null) intent.setIdentifier(rideId).putExtra(EXTRA_OPEN_RIDE, rideId)
            return PendingIntent.getActivity(
                context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }

        /** Main thread. Starts the service for [rideId], hands it the ride, or stops it (null). */
        private fun want(context: Context, rideId: String?) {
            wanted = rideId
            if (rideId == null) {
                notice = null
                dismissed = null
            }
            val service = running
            if (service != null) {
                service.sync()
                return
            }
            if (rideId == null) return
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                Log.w(TAG, "no Nearby devices permission: the ride cannot run in the background")
                report(context, rideId, started = false)
                return
            }
            // Battery use set to Restricted: Android may make the service a foreground one
            // while the app is in front and take that away as soon as it leaves.
            if (context.getSystemService(ActivityManager::class.java).isBackgroundRestricted) {
                Log.w(TAG, "battery use is restricted: the ride cannot run in the background")
                report(context, rideId, started = false)
                return
            }
            try {
                val intent = Intent(context, RideService::class.java).putExtra(EXTRA_RIDE, rideId)
                ContextCompat.startForegroundService(context, intent)
            } catch (e: Exception) {
                // ForegroundServiceStartNotAllowedException: the app left the front meanwhile.
                Log.w(TAG, "the ride service could not be started", e)
                report(context, rideId, started = false)
            }
        }

        /** Tells the controller, on the engine's thread. */
        private fun report(context: Context, rideId: String, started: Boolean) {
            EngineHost.get(context).run { controller ->
                if (started) controller.backgroundStarted(rideId) else controller.backgroundStopped(rideId)
            }
        }
    }
}
