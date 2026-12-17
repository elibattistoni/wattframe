package org.wattframe.engine.heartrate

import org.wattframe.engine.Cancellable
import org.wattframe.engine.HeartRateLink
import org.wattframe.engine.HeartRateListener
import org.wattframe.engine.LinkState
import org.wattframe.engine.Scheduler
import org.wattframe.engine.ble.GattClient
import org.wattframe.engine.ble.GattConnection
import org.wattframe.engine.ble.GattId
import org.wattframe.engine.ble.GattListener
import org.wattframe.engine.ble.GattOp
import org.wattframe.engine.ble.GattQueue
import org.wattframe.engine.devices.Services

/** Why the last attempt to connect a heart rate monitor did not end READY, or why it was lost. */
enum class HeartRateProblem(val wire: String) {
    /** The attempt could not even start: Bluetooth off, no Nearby devices permission, a bad address. */
    CANNOT_START("cannot_start"),

    /** The device does not offer the Heart Rate service. It is not tried again. */
    NO_HEART_RATE("no_heart_rate"),

    /** A step of the connection got no answer in time. */
    TIMEOUT("timeout"),

    /** A connection that was made was lost, or a step of it was refused. */
    LOST("lost"),
}

/**
 * The real heart rate monitor: a strap's Heart Rate service over Bluetooth, through the shared
 * connection layer ([GattClient]). It is read-only: it switches on the notifications of Heart
 * Rate Measurement and passes each heart rate on. Nothing else is ever sent to the strap.
 *
 * - **The rider connects it** ([connect]) and disconnects it ([disconnect]). A ride never
 *   connects a monitor that is not connected.
 * - **It connects again by itself only during a ride** ([setRideActive]), also while the ride is
 *   paused or on hold, until the ride ends. Without a ride, a failed attempt or a lost
 *   connection leaves it IDLE, with [problem] saying why. The end of a ride stops an attempt
 *   under way and the next one that waits.
 * - **Attempts alternate** a direct connection (fast, given up by the phone after about 30 s)
 *   and a background one (the phone waits for the strap to show up), as in the R0.0 ride: the
 *   first attempt is direct, so a strap that dropped for a moment is back at once.
 * - **Every step has a time limit**: [CONNECT_TIMEOUT_MS] (or [AUTO_CONNECT_TIMEOUT_MS]) to
 *   connect, then [SETUP_TIMEOUT_MS] to find the service and switch on its notifications.
 * - **A device without the Heart Rate service is given up** ([HeartRateProblem.NO_HEART_RATE]).
 * - **A packet without a heart rate is skipped** ([HeartRateMeasurement]): the heart rate is then
 *   missing, as the engine says of any value older than 3 s. Nothing is made up.
 *
 * States: IDLE (not connected, not trying), RECONNECTING (trying: the rider's connection or one
 * that was lost), READY (connected and its notifications on). Everything runs on the engine's
 * thread. A step does its own work first (closing, deciding whether to try again), then tells
 * the listener the new state, then [onEvent] what happened. Both may call back into the link
 * (end the ride, connect another strap): the step that called them then stops, so nothing it
 * was about to do outlives the change. The [GattClient] must call back only after `connect`
 * returned, as Android does (on the engine's thread, later).
 */
class HeartRateConnection(
    private val scheduler: Scheduler,
    private val client: GattClient,
) : HeartRateLink {

    override var state: LinkState = LinkState.IDLE
        private set
    override var listener: HeartRateListener? = null

    /** What happens on the connection, for the recording: `type` and `key=value` details. */
    var onEvent: ((type: String, detail: String) -> Unit)? = null

    /** The strap's Bluetooth address, once the rider connected one. */
    var address: String? = null
        private set

    /** Why the last attempt failed or the connection was lost; null once READY. */
    var problem: HeartRateProblem? = null
        private set

    private var rideActive = false

    /** The rider wants it connected: set by [connect], cleared by [disconnect] or by giving up. */
    private var wanted = false

    /** Attempts since the last READY. */
    private var attempts = 0
    private var current: Attempt? = null
    private var retryTimer: Cancellable? = null

    /**
     * Goes up at every change of attempt: a new one, or the current one stopped. A callback
     * out of the link ([onEvent], the listener) may call back into it, e.g. end the ride or
     * connect another strap; the step that called it goes on only if nothing changed ([calm]).
     */
    private var generation = 0L

    /** The rider's Connect: drops whatever there was and tries [address]. */
    fun connect(address: String) {
        if (wanted && this.address == address && state != LinkState.IDLE) return
        stopAll()
        this.address = address
        wanted = true
        attempts = 0
        problem = null
        // Trying from here on; an attempt that cannot even start then makes it IDLE again.
        if (!calm { setState(LinkState.RECONNECTING) }) return
        startAttempt()
    }

    /** The rider's Disconnect: the connection goes and nothing is tried again. */
    fun disconnect() {
        wanted = false
        stopAll()
        problem = null
        setState(LinkState.IDLE)
    }

    /**
     * The phone's Bluetooth went off, and every connection with it. Android does not always
     * report those (WF-40): a connection or an attempt ends here, as a loss does.
     */
    fun bluetoothOff() {
        if (current == null) return
        val why = if (state == LinkState.READY) HeartRateProblem.LOST else HeartRateProblem.CANNOT_START
        failed(why, " reason=bluetooth_off was=${state.name.lowercase()}")
    }

    /** Bluetooth is on again (WF-46): as [org.wattframe.engine.ftms.FtmsTrainerLink.bluetoothOn], with [HeartRateProblem.LOST]. */
    fun bluetoothOn() {
        if (problem == HeartRateProblem.CANNOT_START) {
            problem = if (state == LinkState.IDLE) null else HeartRateProblem.LOST
        }
    }

    override fun setRideActive(active: Boolean) {
        rideActive = active
        if (active || state == LinkState.READY || !wanted) return
        // The ride ended while the link was trying: no more attempts.
        wanted = false
        stopAll()
        announce(LinkState.IDLE, "hr_stopped", "reason=ride_ended")
    }

    private fun startAttempt() {
        val to = address ?: return
        attempts++
        val auto = attempts % 2 == 0
        val attempt = Attempt()
        current = attempt
        generation++
        if (!calm { event("hr_connect_attempt", "n=$attempts auto=$auto") }) return
        val connection = client.connect(to, auto, attempt)
        // The layer calls back only after connect returned. If it did not, and the attempt
        // was replaced meanwhile, its connection must not stay open.
        if (current !== attempt) {
            connection?.close()
            return
        }
        if (connection == null) {
            if (current === attempt) failed(HeartRateProblem.CANNOT_START, "", CANNOT_START_RETRY_MS)
            return
        }
        attempt.connection = connection
        attempt.queue = GattQueue(connection, scheduler, onTimeout = { op -> attempt.queueTimedOut(op) })
        attempt.watch(if (auto) AUTO_CONNECT_TIMEOUT_MS else CONNECT_TIMEOUT_MS, "connect")
    }

    /**
     * The attempt or the connection failed. With a ride it is tried again after [delayMs];
     * without, the link is IDLE.
     */
    private fun failed(why: HeartRateProblem, detail: String, delayMs: Long = RETRY_MS) {
        stopAll()
        problem = why
        // Decided now, by the ride as it is: a ride that a callback starts later does not
        // take over a strap lost before it.
        val retry = wanted && rideActive
        if (retry) {
            retryTimer = scheduler.schedule(delayMs) {
                retryTimer = null
                if (wanted && rideActive && current == null) startAttempt()
            }
        } else {
            wanted = false
        }
        announce(if (retry) LinkState.RECONNECTING else LinkState.IDLE, "hr_failed", "problem=${why.wire}$detail")
    }

    /** The device can never be a heart rate monitor: not tried again, ride or no ride. */
    private fun giveUp(why: HeartRateProblem) {
        wanted = false
        stopAll()
        problem = why
        announce(LinkState.IDLE, "hr_given_up", "problem=${why.wire}")
    }

    private fun ready() {
        current?.unwatch()
        attempts = 0
        problem = null
        announce(LinkState.READY, "hr_ready", "")
    }

    /**
     * The end of a step, once the link's own work is done: the listener hears the new state
     * first (so the engine drops a heart rate that is gone before anything else can happen),
     * then [onEvent] hears what happened, unless the listener changed the link meanwhile.
     * Nothing follows.
     */
    private fun announce(next: LinkState, type: String, detail: String) {
        if (!calm { setState(next) }) return
        event(type, detail)
    }

    /** Closes the attempt or connection and cancels the next one. Calls nothing back. */
    private fun stopAll() {
        generation++
        retryTimer?.cancel()
        retryTimer = null
        val attempt = current ?: return
        current = null
        attempt.close()
    }

    /** Runs [callback], a call out of the link; true if the link did not change meanwhile. */
    private inline fun calm(callback: () -> Unit): Boolean {
        val before = generation
        callback()
        return generation == before
    }

    private fun setState(next: LinkState) {
        if (state == next) return
        state = next
        listener?.onLinkState(next)
    }

    private fun event(type: String, detail: String) {
        onEvent?.invoke(type, detail)
    }

    /** One attempt and, once READY, its connection. Its callbacks count only while it is [current]. */
    private inner class Attempt : GattListener {
        var connection: GattConnection? = null
        var queue: GattQueue? = null
        private var watchdog: Cancellable? = null

        /** The strap answered: from here on a disconnect is a loss. */
        private var reached = false

        private val live: Boolean get() = current === this

        fun watch(ms: Long, step: String) {
            unwatch()
            watchdog = scheduler.schedule(ms) {
                watchdog = null
                if (live) failed(HeartRateProblem.TIMEOUT, " step=$step")
            }
        }

        fun unwatch() {
            watchdog?.cancel()
            watchdog = null
        }

        fun close() {
            unwatch()
            queue?.close()
            connection?.close()
        }

        fun queueTimedOut(op: GattOp) {
            if (live) failed(HeartRateProblem.TIMEOUT, " step=$op")
        }

        override fun onConnected() {
            reached = true
            if (!live || !calm { event("hr_connected", "") }) return
            watch(SETUP_TIMEOUT_MS, "setup")
            if (connection?.discoverServices() != true) failed(HeartRateProblem.LOST, " step=discover")
        }

        override fun onDisconnected(status: Int) {
            if (!live) return
            // Before any answer it is Android giving up the attempt, sooner than the link's limit.
            val why = if (reached) HeartRateProblem.LOST else HeartRateProblem.TIMEOUT
            failed(why, " status=$status was=${state.name.lowercase()}")
        }

        override fun onServicesDiscovered(ok: Boolean) {
            if (!live) return
            val c = connection ?: return
            if (!ok) return failed(HeartRateProblem.LOST, " step=discover")
            if (!c.has(MEASUREMENT)) return giveUp(HeartRateProblem.NO_HEART_RATE)
            queue?.enableNotifications(MEASUREMENT, indicate = false) { done ->
                if (!live) return@enableNotifications
                if (done) ready() else failed(HeartRateProblem.LOST, " step=subscribe")
            }
        }

        override fun onNotificationsEnabled(id: GattId, ok: Boolean) {
            if (live) queue?.notificationsEnabled(id, ok)
        }

        override fun onRead(id: GattId, value: ByteArray, ok: Boolean) {
            if (live) queue?.read(id, value, ok)
        }

        override fun onWritten(id: GattId, ok: Boolean) {
            if (live) queue?.written(id, ok)
        }

        override fun onChanged(id: GattId, value: ByteArray) {
            if (!live || id != MEASUREMENT || state != LinkState.READY) return
            val bpm = HeartRateMeasurement.bpm(value) ?: return
            listener?.onHeartRate(bpm)
        }
    }

    companion object {
        /** Heart Rate Measurement, in the Heart Rate service. */
        val MEASUREMENT = GattId(Services.HEART_RATE, 0x2A37)

        /** A direct attempt: the phone gives up by itself after about 30 s. Values of the R0.0 ride. */
        const val CONNECT_TIMEOUT_MS = 35_000L

        /** A background attempt, which the phone never gives up by itself. */
        const val AUTO_CONNECT_TIMEOUT_MS = 45_000L

        /** From connected to READY: find the service and switch on its notifications. */
        const val SETUP_TIMEOUT_MS = 10_000L

        /** The wait before trying again after a failed attempt or a lost connection. */
        const val RETRY_MS = 1_000L

        /** The wait when an attempt could not even start (Bluetooth off, permission taken back). */
        const val CANNOT_START_RETRY_MS = 5_000L
    }
}
