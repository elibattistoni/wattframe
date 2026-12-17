package org.wattframe.engine.ftms

import org.wattframe.engine.Cancellable
import org.wattframe.engine.ControlResult
import org.wattframe.engine.LinkState
import org.wattframe.engine.Scheduler
import org.wattframe.engine.TrainerData
import org.wattframe.engine.TrainerLink
import org.wattframe.engine.TrainerListener
import org.wattframe.engine.ble.GattClient
import org.wattframe.engine.ble.GattConnection
import org.wattframe.engine.ble.GattId
import org.wattframe.engine.ble.GattListener
import org.wattframe.engine.ble.GattQueue

/**
 * A real smart trainer, over Bluetooth with the Fitness Machine Service ([Ftms]). It
 * implements the same [TrainerLink] as the simulated trainer, so the engine cannot tell them
 * apart. Everything happens on the engine's thread.
 *
 * **Connecting.** Only on request ([connect]): the link finds the FTMS service, switches on
 * the trainer's data, its control point and its status, reads what it can do and the range of
 * its target power, and then reports READY. A device without the service (or without its data
 * or its control point) is not a trainer: the link gives up and does not try again. Every
 * step has a time limit.
 *
 * **Trying again.** A lost connection is connected again by itself only while
 * [reconnectOnLoss] is on (its owner turns it on while a ride exists) or after
 * [invalidate] with reconnect. Otherwise the link goes IDLE: no attempts while no ride runs.
 * The attempts alternate between a direct connection and Android's background one, with a
 * short pause between them, until the connection is back or the retries are turned off.
 *
 * **One control point request at a time.** Requests are written in order and each waits for
 * its answer before the next goes out. An answer counts only on the connection it was
 * written on and only for the request it names: a reply to Set Target Power answers a target,
 * a reply to Request Control answers a request for control, and anything else is dropped. A
 * release (FTMS Reset) asked for while a target waits goes out after that target's answer;
 * its own answer is used up here and never passed on. A release reaches the trainer only if
 * the app holds control when its turn comes; otherwise it is skipped (`reset_skipped`), since
 * the trainer would refuse it (WF-34). A release refused, or without an answer
 * in [RELEASE_TIMEOUT_MS], drops the connection: the trainer may still hold the app's last
 * target, and a late answer cannot be taken for the answer to a later request. Targets and requests for control are timed by the engine.
 *
 * **A release sets a flat road first.** A trainer that can simulate a road is told to, just
 * before the Reset: the KICKR CORE accepts a Reset and goes on holding the last target (WF-39).
 * Both share one [RELEASE_TIMEOUT_MS]. If the trainer refuses the road, the Reset still goes out.
 *
 * **Control.** A new connection starts without it. A target is sent whatever the link thinks
 * it holds: the trainer's "control not permitted" is the authority. A release costs the app its
 * control (FTMS Reset does), so the engine asks again on Resume. The trainer's own status
 * "control permission lost", or a reset while the app holds control, is passed on as
 * [TrainerListener.onControlLost]. After its own Reset the app holds none, so the status that
 * may follow it changes nothing.
 *
 * **Power range.** A target outside the trainer's range is sent at the nearest power it
 * takes, and answered FITTED if the trainer accepts it: a refusal for the rider (the app never
 * claims a power it did not ask for), but the trainer no longer holds the previous one.
 *
 * **Data.** Power and cadence from Indoor Bike Data, while READY. A value the trainer does
 * not send is null. A reading split over several packets ("more data") is passed on once,
 * when its last packet arrives. Whether the trainer sends cadence at all is [sendsCadence].
 */
class FtmsTrainerLink(
    private val client: GattClient,
    private val scheduler: Scheduler,
) : TrainerLink {

    /** Where the link is, in more detail than [state], for the interface and the recording. */
    enum class Phase {
        /** Not connected and not trying. [problem] says why the last attempt ended, if it failed. */
        IDLE,

        /** An attempt or the setup after it is under way. */
        CONNECTING,

        /** Between two attempts, while the link tries again by itself. */
        WAITING,

        READY,
    }

    /** Why a connection could not be made or was given up. */
    enum class Problem {
        /** The attempt could not even start: Bluetooth off, no permission, a bad address. */
        CANNOT_CONNECT,

        /** The device was not found, or did not answer before the link or Android gave up. */
        NO_ANSWER,

        /** A connection that was made dropped, or a step of the setup failed. */
        LOST,

        /** The device has no Fitness Machine Service with data and a control point. Not tried again. */
        NOT_A_TRAINER,
    }

    /**
     * What the link tells its owner beyond [TrainerListener]: for the interface and the
     * recording. It only records and shows: it must not call back into the link (connect,
     * disconnect, release, ...). The link is in the middle of a change when it calls it.
     */
    interface Observer {
        fun onPhase(phase: Phase, problem: Problem?) {}

        /** Something worth recording, e.g. `connect_attempt` `n=2 auto=true`. */
        fun onEvent(type: String, detail: String) {}
    }

    override var state: LinkState = LinkState.IDLE
        private set
    override var listener: TrainerListener? = null
    var observer: Observer? = null

    override var supportsTargetPower = false
        private set
    override var hasControl = false
        private set

    /**
     * The trainer granted the app control on this connection, and nothing took it away since:
     * the app's own Reset, a "not permitted", a refused request, the trainer's status. Unlike
     * [hasControl], which already counts a Reset that still waits in the queue, it says whether
     * a Reset written now would be accepted.
     */
    private var owns = false

    var phase = Phase.IDLE
        private set
    var problem: Problem? = null
        private set

    /** The trainer the link connects to; null before the first [connect]. */
    var address: String? = null
        private set

    /** What the trainer said it can do, on this connection. */
    var features: Ftms.Features? = null
        private set
    var powerRange: Ftms.PowerRange? = null
        private set

    /**
     * The trainer says it measures cadence (Fitness Machine Feature), or it has sent one. Either
     * counts for the trainer at [address] across its connections: a reconnect whose features
     * cannot be read, or a trainer that forgets to say so, does not hand its cadence to a
     * sensor. Connecting another trainer forgets it.
     */
    override val sendsCadence: Boolean
        get() = features?.measuresCadence == true || (cadenceKnownFor != null && cadenceKnownFor == address)

    /** The trainer known to send cadence, by what it said or sent; null if none. */
    private var cadenceKnownFor: String? = null

    /**
     * Whether a lost connection is made again by itself. On while a ride exists
     * ([setRideActive]). Turning it off stops attempts that are under way after a loss, also
     * those after the engine's [invalidate] with reconnect: the ride they were for is over.
     * The rider's own [connect] is not a retry, and goes on. Turning it on only notes it.
     */
    var reconnectOnLoss = false
        set(value) {
            val was = field
            field = value
            if (was && !value && retrying) giveUp(problem ?: Problem.LOST)
        }

    /** The engine's ride signal: retries after a loss only while a ride exists. */
    override fun setRideActive(active: Boolean) {
        reconnectOnLoss = active
    }

    private enum class Kind { CONTROL, TARGET, FLAT_ROAD, RELEASE }

    /** A control point request: written, then waiting for its answer. */
    private class Request(val kind: Kind, val op: Int, val value: ByteArray, val watts: Int? = null, val fitted: Int? = null)

    /** Which connection callbacks and timers belong to. Every drop moves it on. */
    private var generation = 0
    private var connection: GattConnection? = null
    private var queue: GattQueue? = null
    private var deadline: Cancellable? = null
    private var retryTimer: Cancellable? = null
    private var attempts = 0

    /** The link connected, and it stays connected (or tries to) until [disconnect]. */
    private var wanted = false

    /** Attempts are under way after a loss, not after the rider's [connect]. */
    private var retrying = false

    /** The engine asked for a reconnect with [invalidate]: tried whatever [reconnectOnLoss] says. */
    private var invalidatedWithReconnect = false

    private val requests = ArrayDeque<Request>()
    private var written: Request? = null

    /** Runs from the first request of a release (flat road or Reset) to the Reset's answer. */
    private var releaseTimer: Cancellable? = null

    /** The first packets of a reading split over several ("more data"). */
    private var partial: Ftms.BikeData? = null

    // ------------------------------------------------------------ connecting

    /**
     * Connects to the trainer at [address]: the rider's Connect. A connection to another
     * trainer is dropped first. One attempt, without trying again unless [reconnectOnLoss] is on.
     */
    fun connect(address: String) {
        if (wanted && address == this.address && phase != Phase.IDLE) return
        close()
        // Another trainer: what the last one said or sent of cadence is not its.
        if (address != this.address) cadenceKnownFor = null
        this.address = address
        wanted = true
        retrying = false
        invalidatedWithReconnect = false
        attempts = 0
        problem = null
        attempt()
    }

    /** The rider's Disconnect, or the end of what needs the trainer: drops it and stops trying. */
    fun disconnect() {
        if (!wanted && phase == Phase.IDLE) return
        event("disconnect", "")
        wanted = false
        close()
        problem = null
        retrying = false
        setPhase(Phase.IDLE)
    }

    /**
     * The phone's Bluetooth went off, and every connection with it. Android does not always
     * report those (WF-40): a connection or an attempt ends here, as a loss does.
     */
    fun bluetoothOff() {
        if (connection == null) return
        lost(if (phase == Phase.READY) Problem.LOST else Problem.CANNOT_CONNECT, "disconnected", "reason=bluetooth_off")
    }

    /**
     * The phone's Bluetooth is on again (WF-46). "Could not even start" was about Bluetooth,
     * which is no longer true. A link that is not trying drops it; one still trying (a ride)
     * says [Problem.LOST] instead, so it still shows a reason, and one the ride's end stops
     * later does not keep a Bluetooth reason. Nothing is tried: only the rider connects.
     */
    fun bluetoothOn() {
        if (problem == Problem.CANNOT_CONNECT) problem = if (phase == Phase.IDLE) null else Problem.LOST
    }

    override fun invalidate(reconnect: Boolean) {
        event("invalidate", "reconnect=$reconnect")
        if (phase == Phase.IDLE) return
        close()
        if (reconnect && wanted) {
            invalidatedWithReconnect = true
            retrying = true
            problem = Problem.LOST
            attempt()
        } else {
            wanted = false
            problem = Problem.LOST
            setPhase(Phase.IDLE)
        }
    }

    private fun attempt() {
        val to = address ?: return
        retryTimer?.cancel()
        retryTimer = null
        attempts++
        // A direct attempt first; then Android's background attempt, which waits for the
        // trainer to show up, in turn with direct ones.
        val auto = attempts % 2 == 0
        val mine = ++generation
        setPhase(Phase.CONNECTING)
        event("connect_attempt", "n=$attempts auto=$auto")
        if (mine != generation) return // the observer dropped or replaced this attempt
        val opened = client.connect(to, auto, Callbacks(mine))
        if (mine != generation) {
            // The listener heard of the phase change and dropped or replaced this attempt.
            opened?.close()
            return
        }
        if (opened == null) {
            lost(Problem.CANNOT_CONNECT, "connect_failed", "reason=cannot_start")
            return
        }
        connection = opened
        queue = GattQueue(opened, scheduler) { op -> if (mine == generation) lost(Problem.LOST, "gatt_timeout", "op=$op") }
        setDeadline(mine, if (auto) AUTO_CONNECT_TIMEOUT_MS else CONNECT_TIMEOUT_MS, Problem.NO_ANSWER, "connect")
    }

    private fun setDeadline(mine: Int, ms: Long, why: Problem, step: String) {
        deadline?.cancel()
        deadline = scheduler.schedule(ms) {
            if (mine == generation) lost(why, "timeout", "step=$step")
        }
    }

    /** The connection went or failed. Tries again if it should, else goes IDLE. */
    private fun lost(why: Problem, type: String, detail: String) {
        event(type, detail)
        close()
        problem = why
        val again = wanted && why != Problem.NOT_A_TRAINER &&
            (reconnectOnLoss || invalidatedWithReconnect)
        if (!again) {
            wanted = false
            retrying = false
            setPhase(Phase.IDLE)
            return
        }
        retrying = true
        val mine = generation
        setPhase(Phase.WAITING)
        if (mine != generation || phase != Phase.WAITING) return // the observer moved the link on
        // 0 attempts: a connection that was READY just went. The pause grows with the failures.
        val delay = RETRY_DELAYS_MS[attempts.coerceIn(0, RETRY_DELAYS_MS.size - 1)]
        retryTimer = scheduler.schedule(delay) {
            if (mine == generation && phase == Phase.WAITING) attempt()
        }
    }

    private fun giveUp(why: Problem) {
        event("give_up", "problem=$why")
        close()
        wanted = false
        retrying = false
        invalidatedWithReconnect = false
        problem = why
        setPhase(Phase.IDLE)
    }

    /**
     * Drops the connection, if any, and everything that belongs to it: callbacks and timers of
     * it are ignored from now on, requests without an answer are forgotten, control is gone.
     */
    private fun close() {
        generation++
        deadline?.cancel()
        deadline = null
        retryTimer?.cancel()
        retryTimer = null
        releaseTimer?.cancel()
        releaseTimer = null
        queue?.close()
        queue = null
        connection?.close()
        connection = null
        requests.clear()
        written = null
        partial = null
        hasControl = false
        owns = false
        supportsTargetPower = false
        features = null
        powerRange = null
    }

    /**
     * Moves to [next], then tells the observer and the listener. Either may call back into the
     * link: a callback that moved it on again has already told the listener, so the move here
     * is not reported after it.
     */
    private fun setPhase(next: Phase) {
        val changed = next != phase
        val linkState = when (next) {
            Phase.IDLE -> LinkState.IDLE
            Phase.READY -> LinkState.READY
            Phase.CONNECTING, Phase.WAITING -> LinkState.RECONNECTING
        }
        val stateChanged = linkState != state
        phase = next
        state = linkState
        val mine = generation
        if (changed) observer?.onPhase(next, problem)
        if (stateChanged && mine == generation && phase == next) listener?.onLinkState(linkState)
    }

    // --------------------------------------------------------------- setup

    private fun onConnected(mine: Int) {
        event("connected", "")
        if (mine != generation) return
        setDeadline(mine, SETUP_TIMEOUT_MS, Problem.LOST, "setup")
        if (connection?.discoverServices() != true) lost(Problem.LOST, "setup_failed", "step=discover")
    }

    private fun onServicesDiscovered(ok: Boolean) {
        val c = connection ?: return
        val q = queue ?: return
        if (!ok) {
            lost(Problem.LOST, "setup_failed", "step=discover")
            return
        }
        if (!c.has(Ftms.INDOOR_BIKE_DATA) || !c.has(Ftms.CONTROL_POINT)) {
            val mine = generation
            event("not_a_trainer", "data=${c.has(Ftms.INDOOR_BIKE_DATA)} control_point=${c.has(Ftms.CONTROL_POINT)}")
            if (mine != generation) return
            giveUp(Problem.NOT_A_TRAINER)
            return
        }
        val mine = generation
        // Each step that fails drops the connection; the last one that succeeds makes it READY.
        val steps = ArrayList<(() -> Unit) -> Unit>()
        steps.add { next -> q.enableNotifications(Ftms.INDOOR_BIKE_DATA, false) { ok -> step(mine, ok, "data", next) } }
        steps.add { next -> q.enableNotifications(Ftms.CONTROL_POINT, true) { ok -> step(mine, ok, "control_point", next) } }
        if (c.has(Ftms.MACHINE_STATUS)) {
            steps.add { next -> q.enableNotifications(Ftms.MACHINE_STATUS, false) { ok -> step(mine, ok, "status", next) } }
        }
        if (c.has(Ftms.FEATURE)) {
            steps.add { next ->
                q.read(Ftms.FEATURE) { value ->
                    features = value?.let(Ftms::features)
                    step(mine, value != null, "feature", next)
                }
            }
        }
        if (c.has(Ftms.SUPPORTED_POWER_RANGE)) {
            steps.add { next ->
                q.read(Ftms.SUPPORTED_POWER_RANGE) { value ->
                    powerRange = value?.let(Ftms::powerRange)
                    step(mine, value != null, "power_range", next)
                }
            }
        }
        // Each step is asked for when the one before succeeded, so a failure stops the rest.
        fun run(index: Int) {
            if (index == steps.size) {
                ready()
                return
            }
            steps[index] { run(index + 1) }
        }
        run(0)
    }

    private fun step(mine: Int, ok: Boolean, what: String, next: () -> Unit) {
        if (mine != generation) return
        if (ok) next() else lost(Problem.LOST, "setup_failed", "step=$what")
    }

    private fun ready() {
        deadline?.cancel()
        deadline = null
        val f = features
        val range = powerRange
        // Both are needed to send a target safely: the trainer says it takes one, and in what range.
        supportsTargetPower = f?.takesTargetPower == true && range != null
        if (f?.measuresCadence == true) cadenceKnownFor = address
        hasControl = false
        owns = false
        attempts = 0
        retrying = false
        invalidatedWithReconnect = false
        problem = null
        val mine = generation
        event(
            "ready",
            "target_power=$supportsTargetPower cadence=$sendsCadence features=${f?.let { "%08x/%08x".format(it.machine, it.targets) }} " +
                "range=${range?.let { "${it.minW}..${it.maxW}/${it.stepW}" }}",
        )
        if (mine == generation) setPhase(Phase.READY)
    }

    // ------------------------------------------------------- the trainer's data

    private fun onBikeData(value: ByteArray) {
        if (phase != Phase.READY) return
        val packet = Ftms.bikeData(value)
        if (packet == null) {
            partial = null // the rest of a split reading is lost with it
            event("data_unreadable", "bytes=${value.size}")
            return
        }
        val held = partial
        val merged = if (held == null) {
            packet
        } else {
            Ftms.BikeData(packet.moreData, packet.powerW ?: held.powerW, packet.cadenceRpm ?: held.cadenceRpm)
        }
        if (packet.moreData) {
            partial = merged
            return
        }
        partial = null
        if (merged.cadenceRpm != null) cadenceKnownFor = address
        listener?.onData(TrainerData(merged.powerW, merged.cadenceRpm))
    }

    private fun onMachineStatus(value: ByteArray) {
        val status = Ftms.machineStatus(value) ?: return
        when (status) {
            Ftms.STATUS_CONTROL_LOST -> controlLost("status=control_lost")
            // After the app's own Reset it holds no control, so that reset's status changes nothing.
            Ftms.STATUS_RESET -> controlLost("status=reset")
        }
    }

    private fun controlLost(detail: String) {
        event("control_lost", detail)
        owns = false
        if (!hasControl) return
        hasControl = false
        listener?.onControlLost()
    }

    // ------------------------------------------------------ control point

    override fun requestControl(): Boolean {
        if (phase != Phase.READY) return false
        send(Request(Kind.CONTROL, Ftms.OP_REQUEST_CONTROL, Ftms.requestControl()))
        return true
    }

    override fun setTargetPower(watts: Int): Boolean {
        if (phase != Phase.READY || !supportsTargetPower) return false
        val fitted = powerRange?.fit(watts) ?: return false
        send(Request(Kind.TARGET, Ftms.OP_SET_TARGET_POWER, Ftms.setTargetPower(fitted), watts, fitted))
        return true
    }

    /**
     * FTMS Reset: it gives the resistance back to the trainer and costs the app its control.
     * It is written only if the app still holds control when its turn comes ([owns]): the
     * trainer refuses a Reset from an app without control, and a refused Reset drops the
     * connection. A second release, one after a refused request or a "not permitted", one on
     * a new connection: none is written.
     *
     * A trainer that simulates a road is set to a flat one first, under the same conditions:
     * a Reset alone does not make the KICKR CORE let go of its target (WF-39).
     */
    override fun release() {
        if (phase != Phase.READY) return
        hasControl = false
        if (features?.takesSimulation == true) {
            requests.addLast(Request(Kind.FLAT_ROAD, Ftms.OP_SET_SIMULATION, Ftms.flatRoad()))
        }
        send(Request(Kind.RELEASE, Ftms.OP_RESET, Ftms.reset()))
    }

    private fun send(request: Request) {
        requests.addLast(request)
        writeNext()
    }

    /** Writes the next request once the last one is answered. */
    private fun writeNext() {
        if (written != null) return
        val q = queue ?: return
        val mine = generation
        var next = requests.removeFirstOrNull() ?: return
        while ((next.kind == Kind.RELEASE || next.kind == Kind.FLAT_ROAD) && !owns) {
            // The trainer would refuse it: the app has no control to give back.
            if (next.kind == Kind.RELEASE) {
                releaseTimer?.cancel()
                releaseTimer = null
                event("reset_skipped", "reason=no_control")
                if (mine != generation) return // the observer dropped the connection
            }
            next = requests.removeFirstOrNull() ?: return
        }
        written = next
        event("cp_write", describe(next))
        if (mine != generation) return // the observer dropped the connection
        if ((next.kind == Kind.RELEASE || next.kind == Kind.FLAT_ROAD) && releaseTimer == null) {
            releaseTimer = scheduler.schedule(RELEASE_TIMEOUT_MS) {
                if (mine == generation) lost(Problem.LOST, "release_timeout", "")
            }
        }
        q.write(Ftms.CONTROL_POINT, next.value) { ok ->
            if (mine != generation || written !== next || ok) return@write
            // The trainer refused the write itself: no answer will come on the control point.
            answered(next, Ftms.RESULT_FAILED, "write_refused")
        }
    }

    private fun onControlPoint(value: ByteArray) {
        val response = Ftms.controlResponse(value)
        val waiting = written
        if (response == null || waiting == null || response.requestOp != waiting.op) {
            // Not an answer, an answer nothing waits for, or the answer to another request.
            event("cp_response_unexpected", "bytes=${value.toHex()} waiting=${waiting?.let(::describe)}")
            return
        }
        answered(waiting, response.result, "result=${response.result}")
    }

    private fun answered(request: Request, result: Int, detail: String) {
        val mine = generation
        written = null
        event("cp_response", "${describe(request)} $detail")
        if (mine != generation) return // the observer dropped the connection
        when (request.kind) {
            Kind.RELEASE -> {
                releaseTimer?.cancel()
                releaseTimer = null
                hasControl = false
                owns = false
                if (result != Ftms.RESULT_SUCCESS) {
                    // The trainer may still hold the app's last target: drop the connection.
                    lost(Problem.LOST, "release_failed", detail)
                    return
                }
            }
            // Refused or not, the Reset that follows decides whether the release worked.
            Kind.FLAT_ROAD -> Unit
            Kind.CONTROL -> {
                // A reset queued after this request takes the control away again: a grant
                // that arrives before it does not count.
                hasControl = result == Ftms.RESULT_SUCCESS && requests.none { it.kind == Kind.RELEASE }
                // ...but a reset that waits needs it: it is written only if this was granted.
                owns = result == Ftms.RESULT_SUCCESS
            }
            Kind.TARGET -> {
                if (result == Ftms.RESULT_CONTROL_NOT_PERMITTED) {
                    hasControl = false
                    owns = false
                }
            }
        }
        val answer = when (result) {
            Ftms.RESULT_SUCCESS ->
                if (request.kind == Kind.TARGET && request.fitted != request.watts) ControlResult.FITTED else ControlResult.SUCCESS
            Ftms.RESULT_CONTROL_NOT_PERMITTED -> ControlResult.NOT_PERMITTED
            else -> ControlResult.REJECTED
        }
        when (request.kind) {
            Kind.TARGET -> listener?.onTargetResponse(answer)
            Kind.CONTROL -> listener?.onControlResponse(answer)
            Kind.FLAT_ROAD, Kind.RELEASE -> Unit
        }
        // The listener may have dropped the connection meanwhile.
        if (mine == generation) writeNext()
    }

    private fun describe(request: Request): String = when (request.kind) {
        Kind.CONTROL -> "request=control"
        Kind.FLAT_ROAD -> "request=flat_road"
        Kind.RELEASE -> "request=reset"
        Kind.TARGET -> "request=target watts=${request.watts} sent_w=${request.fitted}"
    }

    private fun event(type: String, detail: String) = observer?.onEvent(type, detail)

    /** The callbacks of one connection; ignored once it is not the current one. */
    private inner class Callbacks(private val mine: Int) : GattListener {
        private val current: Boolean get() = mine == generation

        /** The trainer answered: from here on a disconnect is a loss. */
        private var reached = false

        override fun onConnected() {
            reached = true
            if (current) onConnected(mine)
        }

        override fun onDisconnected(status: Int) {
            // Before any answer it is Android giving up the attempt, sooner than the link's limit.
            if (current) lost(if (reached) Problem.LOST else Problem.NO_ANSWER, "disconnected", "status=$status")
        }

        override fun onServicesDiscovered(ok: Boolean) {
            if (current) this@FtmsTrainerLink.onServicesDiscovered(ok)
        }

        override fun onNotificationsEnabled(id: GattId, ok: Boolean) {
            if (current) queue?.notificationsEnabled(id, ok)
        }

        override fun onRead(id: GattId, value: ByteArray, ok: Boolean) {
            if (current) queue?.read(id, value, ok)
        }

        override fun onWritten(id: GattId, ok: Boolean) {
            if (current) queue?.written(id, ok)
        }

        override fun onChanged(id: GattId, value: ByteArray) {
            if (!current) return
            when (id) {
                Ftms.INDOOR_BIKE_DATA -> onBikeData(value)
                Ftms.CONTROL_POINT -> onControlPoint(value)
                Ftms.MACHINE_STATUS -> onMachineStatus(value)
            }
        }
    }

    companion object {
        /** A direct attempt: Android gives up by itself after about 30 s. */
        const val CONNECT_TIMEOUT_MS = 35_000L

        /** A background attempt waits for the trainer to show up. */
        const val AUTO_CONNECT_TIMEOUT_MS = 45_000L

        /** From connected to READY: discovery, three switches and two reads. */
        const val SETUP_TIMEOUT_MS = 10_000L

        /** The same cutoff as the engine's for a target or a request for control. */
        const val RELEASE_TIMEOUT_MS = 3_000L

        /** The pause before the next attempt, after n failed ones (0: a READY connection was lost); the last repeats. */
        private val RETRY_DELAYS_MS = longArrayOf(1_000L, 2_000L, 5_000L)

        private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xFF) }
    }
}
