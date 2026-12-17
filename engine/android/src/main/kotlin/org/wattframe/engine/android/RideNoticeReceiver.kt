package org.wattframe.engine.android

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import org.wattframe.engine.bridge.RideNotice

/**
 * The buttons of the ride notification and its swipe (R0.3 slice 12), also from the lock
 * screen. Not exported: only the app's own pending intents reach it.
 *
 * Each intent names its ride, the stretch of the ride it was made for and what it does in its
 * address, `wattframe://ride/<ride id>/<moment>/<what>`. Android tells pending intents apart
 * by the address and not by the extras, so a button of an earlier ride or state can never turn
 * into the one shown now; [org.wattframe.engine.bridge.Controller.noticeAction] then refuses it.
 */
class RideNoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val parts = intent.data?.pathSegments ?: return
        if (parts.size != 3) return
        val moment = parts[1].toLongOrNull() ?: return
        RideService.onNotice(context.applicationContext, parts[0], moment, parts[2])
    }

    internal companion object {
        const val DISMISS = "DISMISS"

        fun intent(context: Context, notice: RideNotice, what: String): PendingIntent {
            val address = Uri.Builder().scheme("wattframe").authority("ride")
                .appendPath(notice.rideId).appendPath(notice.moment.toString()).appendPath(what)
                .build()
            return PendingIntent.getBroadcast(
                context,
                0,
                Intent(context, RideNoticeReceiver::class.java).setData(address),
                PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
