package org.wattframe.engine

import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

/**
 * Time that moves only when a test says so. It is both the clock and the scheduler, so a
 * test decides exactly what runs when, including the case where nothing runs at all.
 */
class VirtualTime(start: Long = 50_000L) : Clock, Scheduler {
    private class Task(val due: Long, val seq: Long, val run: () -> Unit)

    private var now = start
    private val wallOffset = 1_796_760_000_000L - start
    private val tasks = ArrayList<Task>()
    private var seq = 0L

    override fun monoMs(): Long = now

    override fun wallMs(): Long = now + wallOffset

    override fun schedule(delayMs: Long, task: () -> Unit): Cancellable {
        val t = Task(now + delayMs.coerceAtLeast(0L), seq++, task)
        tasks.add(t)
        return Cancellable { tasks.remove(t) }
    }

    /** Time passes, and everything that falls due runs on time, in order. */
    fun advance(ms: Long) {
        val end = now + ms
        while (true) {
            val next = tasks.filter { it.due <= end }.minWithOrNull(compareBy({ it.due }, { it.seq })) ?: break
            tasks.remove(next)
            if (next.due > now) now = next.due
            next.run()
        }
        now = end
    }

    /**
     * Time passes and nothing runs, as when Android stops the process. What fell due in the
     * meantime runs late, at the next [advance] or [runDue].
     */
    fun freeze(ms: Long) {
        now += ms
    }

    fun runDue() = advance(0)
}

/** A recording kept in memory. */
class MemoryLog : RideLog {
    val steps = ArrayList<Pair<Long, Step>>()
    val rows = ArrayList<Row>()
    val events = ArrayList<RideEvent>()
    var result: RideResult? = null
    val closed: EndReason?
        get() = result?.reason

    /** Slots whose row cannot be written, as when the disk is full. */
    var failingSlots: LongRange = LongRange.EMPTY
    var failEvents = false
    var failClose = false

    /** How often the recording was closed, and what was handed to it after that. */
    var closes = 0
    var callsAfterClose = 0

    var failSteps = false

    override fun step(index: Int, startMs: Long, step: Step) {
        if (closes > 0) callsAfterClose++
        if (failSteps) throw IllegalStateException("disk full")
        check(index == steps.size) { "step $index handed over out of order" }
        steps.add(startMs to step)
    }

    override fun row(row: Row) {
        if (closes > 0) callsAfterClose++
        if (row.slot in failingSlots) throw IllegalStateException("disk full")
        rows.add(row)
    }

    override fun event(event: RideEvent) {
        if (closes > 0) callsAfterClose++
        if (failEvents) throw IllegalStateException("disk full")
        events.add(event)
    }

    override fun close(result: RideResult) {
        closes++
        if (failClose) throw IllegalStateException("disk full")
        this.result = result
    }

    fun eventsOf(type: String): List<RideEvent> = events.filter { it.type == type }
}

/**
 * A trainer link that calls its listener from inside the calls made to it, which a link is
 * allowed to do: the answer from inside the target, a packet from inside the target and
 * from inside the release.
 */
class EagerLink : TrainerLink {
    override val state = LinkState.READY
    override var listener: TrainerListener? = null
    override val supportsTargetPower = true
    override val sendsCadence = true
    override val hasControl = true
    val targets = ArrayList<Int>()
    var releases = 0
    var controlRequests = 0

    override fun requestControl(): Boolean {
        controlRequests++
        listener?.onControlResponse(ControlResult.SUCCESS)
        return true
    }

    override fun invalidate(reconnect: Boolean) = Unit

    override fun setTargetPower(watts: Int): Boolean {
        targets.add(watts)
        listener?.onData(TrainerData(watts, 90.0))
        listener?.onTargetResponse(ControlResult.SUCCESS)
        return true
    }

    override fun release() {
        releases++
        listener?.onData(TrainerData(0, 0.0))
    }
}

/**
 * A trainer link a test scripts by hand: what happens inside a target, and which calls
 * throw. It sends no packets of its own; the test hands them over with [packet].
 */
class ScriptedLink : TrainerLink {
    override var state = LinkState.READY
    override var listener: TrainerListener? = null
    override var supportsTargetPower = true
    override var sendsCadence = true
    override var hasControl = true
    val targets = ArrayList<Int>()
    var releases = 0
    var controlRequests = 0
    val invalidations = ArrayList<Boolean>()

    /** Runs inside every request for control, after it is counted. */
    var duringControl: (ScriptedLink.() -> Unit)? = null

    /** Runs inside every target, after it is counted and before it returns or throws. */
    var duringTarget: (ScriptedLink.() -> Unit)? = null
    var failTarget = false
    var failControl = false
    var failRelease = false

    override fun requestControl(): Boolean {
        controlRequests++
        duringControl?.invoke(this)
        if (failControl) throw IllegalStateException("the link broke")
        return true
    }

    override fun invalidate(reconnect: Boolean) {
        invalidations.add(reconnect)
    }

    override fun setTargetPower(watts: Int): Boolean {
        targets.add(watts)
        duringTarget?.invoke(this)
        if (failTarget) throw IllegalStateException("the link broke")
        return true
    }

    override fun release() {
        releases++
        if (failRelease) throw IllegalStateException("the link broke")
    }

    fun packet(powerW: Int) {
        listener?.onData(TrainerData(powerW, 90.0))
    }

    fun answer(result: ControlResult) {
        listener?.onTargetResponse(result)
    }

    fun answerControl(result: ControlResult) {
        listener?.onControlResponse(result)
    }

    fun changeState(to: LinkState) {
        state = to
        listener?.onLinkState(to)
    }
}

/** A heart rate link a test drives by hand: its state, each packet, and what the engine told it. */
class ManualHeartRate : HeartRateLink {
    override var state = LinkState.IDLE
    override var listener: HeartRateListener? = null

    /** Each ride signal of the engine, in order. */
    val rideActive = ArrayList<Boolean>()
    var failRideSignal = false

    override fun setRideActive(active: Boolean) {
        rideActive.add(active)
        if (failRideSignal) throw IllegalStateException("the link broke")
    }

    fun ready() {
        state = LinkState.READY
        listener?.onLinkState(state)
    }

    fun beat(bpm: Int) {
        listener?.onHeartRate(bpm)
    }
}

/** A cadence sensor link a test drives by hand: its state, each reading, and what the engine told it. */
class ManualCadence : CadenceLink {
    override var state = LinkState.IDLE
    override var listener: CadenceListener? = null

    /** Each ride signal of the engine, in order. */
    val rideActive = ArrayList<Boolean>()
    var failRideSignal = false

    override fun setRideActive(active: Boolean) {
        rideActive.add(active)
        if (failRideSignal) throw IllegalStateException("the link broke")
    }

    fun changeState(to: LinkState) {
        state = to
        listener?.onLinkState(to)
    }

    fun ready() = changeState(LinkState.READY)

    fun reading(rpm: Double) {
        listener?.onCadence(rpm)
    }
}

/** A scheduler that can be told to fail once: the [failIn]th time something is scheduled. */
class FaultyScheduler(private val inner: Scheduler) : Scheduler {
    var failIn = 0

    override fun schedule(delayMs: Long, task: () -> Unit): Cancellable {
        if (failIn > 0 && --failIn == 0) throw IllegalStateException("the scheduler broke")
        return inner.schedule(delayMs, task)
    }
}

/** An engine wired to a simulated trainer and heart rate monitor, both connected. */
class Bench(ftpW: Int = 200) {
    val time = VirtualTime()
    val trainer = SimulatedTrainer(time, time)
    val heartRate = SimulatedHeartRate(time, time, trainer, ftpW)
    val engine = SessionEngine(time, time, trainer, heartRate)
    val log = MemoryLog()
    val ended = ArrayList<RideResult>()
    val startsSettled = ArrayList<StartResult>()
    var updates = 0

    /** Each block change alert, with the moment the listener heard it. */
    val alerts = ArrayList<Pair<Long, BlockAlert>>()

    init {
        engine.listener = object : SessionEngine.Listener {
            override fun onUpdate() {
                updates++
            }

            override fun onRideEnded(result: RideResult) {
                ended.add(result)
            }

            override fun onStartSettled(result: StartResult, log: RideLog) {
                startsSettled.add(result)
            }

            override fun onBlockAlert(alert: BlockAlert) {
                alerts.add(time.monoMs() to alert)
            }
        }
        trainer.connect()
        heartRate.connect()
    }

    fun startPlan(vararg steps: Step): StartResult =
        engine.start(RideSetup(RideMode.PLAN, steps.toList()), log)

    fun startFree(first: Step): StartResult =
        engine.start(RideSetup(RideMode.FREE, listOf(first)), log)

    val snap: Snapshot
        get() = engine.snapshot()
}

fun steady(seconds: Int, watts: Int, tag: String = ""): Step = Step(seconds * 1000L, watts, watts, tag)
