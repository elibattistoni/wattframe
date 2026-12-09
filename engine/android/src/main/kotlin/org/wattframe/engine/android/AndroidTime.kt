package org.wattframe.engine.android

import android.os.Handler
import android.os.SystemClock
import org.wattframe.engine.Cancellable
import org.wattframe.engine.Clock
import org.wattframe.engine.Scheduler

/**
 * The engine's time on a phone, and "run this later" on the engine's thread.
 *
 * The clock is `elapsedRealtime`: it never jumps and keeps counting while the phone sleeps,
 * as the engine's [Clock] requires. The timers are [Handler] timers, which count only the time
 * the phone is awake: with the app in front (R0.2) the phone does not sleep, and a late timer
 * is caught up by the engine all the same. Background riding (R0.3) has to revisit this.
 */
class AndroidTime(private val handler: Handler) : Clock, Scheduler {

    override fun monoMs(): Long = SystemClock.elapsedRealtime()

    override fun wallMs(): Long = System.currentTimeMillis()

    override fun schedule(delayMs: Long, task: () -> Unit): Cancellable {
        val runnable = Runnable { task() }
        handler.postDelayed(runnable, delayMs.coerceAtLeast(0L))
        return Cancellable { handler.removeCallbacks(runnable) }
    }
}
