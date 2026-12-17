package org.wattframe.engine.android

import android.content.Context
import androidx.core.content.edit

/**
 * The ride the last "Workout complete" notification opens, until it has been opened once
 * (R0.3 slice 12). Kept on disk: the notification may outlive the process.
 *
 * The activity that a tap starts is the app's launcher, which any app may start with any
 * extra, and Android gives an activity it makes again the intent it was first launched with. So
 * an intent opens a ride only if it names the one kept here.
 */
internal object CompletedTap {
    private const val PREFERENCES = "wattframe_engine"
    private const val RIDE = "completed_ride"

    /**
     * A notification for [rideId] is about to be shown; null for one that opens no ride. Written
     * to disk before it returns: Android may stop the process right after the ride ends.
     */
    fun offer(context: Context, rideId: String?) =
        preferences(context).edit(commit = true) { putString(RIDE, rideId) }

    fun isOffered(context: Context, rideId: String): Boolean =
        preferences(context).getString(RIDE, null) == rideId

    /** [rideId] is being opened: not again. */
    fun taken(context: Context, rideId: String) {
        if (isOffered(context, rideId)) offer(context, null)
    }

    private fun preferences(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
}
