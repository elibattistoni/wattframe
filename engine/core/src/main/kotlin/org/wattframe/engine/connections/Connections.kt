package org.wattframe.engine.connections

import org.wattframe.engine.Cancellable
import org.wattframe.engine.LinkState
import org.wattframe.engine.Scheduler
import org.wattframe.engine.cadence.CadenceSensorConnection
import org.wattframe.engine.ftms.FtmsTrainerLink
import org.wattframe.engine.heartrate.HeartRateConnection
import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

/** Where one remembered device stands, for the interface. */
data class DeviceStatus(
    val id: String,
    val name: String?,
    val state: LinkState,
    /** The trainer's [FtmsTrainerLink.Phase], lower case; null for a heart rate monitor or cadence sensor. */
    val phase: String?,
    /** Why the last attempt failed or the connection went, lower case; null if nothing did. */
    val problem: String?,
    /**
     * The trainer only, while it is ready: whether it sends cadence
     * ([FtmsTrainerLink.sendsCadence]). Null otherwise: what a trainer can do is read on each
     * connection. For Device details.
     */
    val sendsCadence: Boolean? = null,
    /**
     * The trainer only, while it is ready: whether the app can set its resistance with a
     * target power, ERG ([FtmsTrainerLink.supportsTargetPower]). Null otherwise.
     */
    val targetPower: Boolean? = null,
)

/** The devices as the interface sees them. */
data class DevicesStatus(
    /** Whether this build connects real devices at all (debug builds until WF-29). */
    val available: Boolean,
    /** Whether rides use the simulated trainer and heart rate: no real trainer is remembered. */
    val simulated: Boolean,
    val trainer: DeviceStatus?,
    val heartRate: DeviceStatus?,
    val cadence: DeviceStatus?,
)

/**
 * The one owner of the device connections (R0.3 slice 7). Everything runs on the engine's
 * thread.
 *
 * **Which trainer.** With no real trainer remembered, rides use the simulated trainer and
 * heart rate, connected at [start] and recorded as `simulated`, as in R0.2. Once the rider
 * connects a real trainer it is remembered, and from then on rides use only it, with the real
 * heart rate monitor (or none): a Start is refused while it is not connected, and the
 * simulated trainer never takes its place. Forget brings the simulated trainer back. The
 * trainer in use changes only while no ride exists and no start waits ([busy]).
 *
 * **Only the rider connects.** Nothing connects by itself: not at launch, not when the app
 * comes back, not after a ride. Connect (a new device, which is then remembered, or the
 * remembered one again), Disconnect and Forget are the rider's. Once a ride exists, a lost
 * trainer, strap or cadence sensor is tried again by itself until the ride ends (the engine's
 * ride signal, [org.wattframe.engine.TrainerLink.setRideActive]); after it, nothing is tried
 * again.
 *
 * **The cadence sensor** (WF-20) follows the strap: it rides with the real trainer only, and
 * the engine uses its cadence only for a trainer that sends none. While the simulated trainer
 * rides, a connected sensor stays connected but unused ([cadence] holds none).
 *
 * **Recording.** What the real links report goes to [onEvent], for the ride's events: the
 * trainer's with the prefix `ftms_`, the strap's as they are (`hr_...`). Only the links in
 * use are heard. Their observers only record: nothing here calls back into a link from them.
 * The sensor's events already carry their prefix (`cadence_...`).
 *
 * In a build without real devices ([real] null) Connect, Disconnect and Forget do nothing and
 * answer false, what a debug build remembered is not read, and there is no cadence sensor
 * ([cadence] null).
 */
class Connections(
    private val scheduler: Scheduler,
    private val memory: DeviceMemory,
    private val simulatedTrainer: SimulatedTrainer,
    private val simulatedHeartRate: SimulatedHeartRate,
    private val real: RealLinks?,
) {
    /** The real links, on the Bluetooth layer. */
    class RealLinks(
        val trainer: FtmsTrainerLink,
        val heartRate: HeartRateConnection,
        val cadence: CadenceSensorConnection,
    )

    var remembered: Remembered = if (real == null) Remembered() else memory.read()
        private set

    /** The trainer the engine rides with. Give it to the engine. */
    val trainer = TrainerSlot(if (realInUseAtStart()) real!!.trainer else simulatedTrainer)

    /** The heart rate monitor the engine rides with. Give it to the engine. */
    val heartRate = HeartRateSlot(if (realInUseAtStart()) real!!.heartRate else simulatedHeartRate)

    /**
     * The cadence sensor the engine rides with: the real one while the real trainer is in use,
     * none otherwise. Null in a build without real devices, where rides have no sensor at all.
     * Give it to the engine.
     */
    val cadence: CadenceSlot? = real?.let { CadenceSlot(if (realInUseAtStart()) it.cadence else null) }

    /** Whether a ride exists or a start waits: the trainer in use may not change then. */
    var busy: () -> Boolean = { false }

    /** Something a real link in use reported, for the ride's events. */
    var onEvent: ((type: String, detail: String) -> Unit)? = null

    /** The devices changed in a way the engine's state does not show: the interface reads again. */
    var onChange: (() -> Unit)? = null

    private var changeDue: Cancellable? = null

    init {
        val links = real
        if (links != null) {
            links.trainer.observer = object : FtmsTrainerLink.Observer {
                override fun onPhase(phase: FtmsTrainerLink.Phase, problem: FtmsTrainerLink.Problem?) = changed()

                override fun onEvent(type: String, detail: String) {
                    if (trainer.current === links.trainer) onEvent?.invoke("ftms_$type", detail)
                }
            }
            links.heartRate.onEvent = { type, detail ->
                if (heartRate.current === links.heartRate) onEvent?.invoke(type, detail)
                changed()
            }
            links.cadence.onEvent = { type, detail ->
                if (cadence?.current === links.cadence) onEvent?.invoke(type, detail)
                changed()
            }
        }
    }

    private fun realInUseAtStart() = real != null && remembered.trainer != null

    /** Whether rides use the simulated trainer and heart rate. */
    val simulated: Boolean get() = real == null || trainer.current !== real.trainer

    /** What a ride's header names as its source: where power and cadence come from. */
    val source: String get() = if (simulated) SOURCE_SIMULATED else SOURCE_FTMS

    /**
     * Connects the simulated devices if they are the ones in use. Called once, after the
     * engine is made, so it hears of them. Real devices are not connected: the rider does.
     */
    fun start() {
        if (simulated) {
            simulatedTrainer.connect()
            simulatedHeartRate.connect()
        }
    }

    /**
     * The rider's Connect: [device], which is then remembered in place of the one of its kind,
     * or the remembered one again when [device] is null. A trainer connected while the
     * simulated one is in use takes its place. False, and nothing changed, if this build has
     * no real devices, there is nothing to connect, or it would change the trainer while a
     * ride exists or a start waits.
     *
     * @throws java.io.IOException if a new device could not be remembered: nothing changed.
     */
    fun connect(kind: DeviceKind, device: Device?): Boolean {
        val links = real ?: return false
        val target = device ?: remembered[kind] ?: return false
        if (kind == DeviceKind.TRAINER && busy() && (simulated || target.id != remembered.trainer?.id)) return false
        if (target != remembered[kind]) remember(remembered.with(kind, target))
        when (kind) {
            DeviceKind.TRAINER -> {
                useReal(links)
                links.trainer.connect(target.id)
            }
            DeviceKind.HEART_RATE -> links.heartRate.connect(target.id)
            DeviceKind.CADENCE -> links.cadence.connect(target.id)
        }
        changed()
        return true
    }

    /**
     * The rider's Disconnect: the connection goes and nothing is tried again, also during a
     * ride (the engine then holds it, as for a lost trainer). The device stays remembered.
     * False if this build has no real devices or none of that kind is remembered.
     */
    fun disconnect(kind: DeviceKind): Boolean {
        val links = real ?: return false
        if (remembered[kind] == null) return false
        when (kind) {
            DeviceKind.TRAINER -> links.trainer.disconnect()
            DeviceKind.HEART_RATE -> links.heartRate.disconnect()
            DeviceKind.CADENCE -> links.cadence.disconnect()
        }
        changed()
        return true
    }

    /**
     * The rider's Forget: disconnects the device and forgets it. Forgetting the trainer brings
     * the simulated trainer and heart rate back. True also if none was remembered. False if
     * this build has no real devices, or it is the trainer and a ride exists or a start waits.
     *
     * @throws java.io.IOException if the change could not be written: nothing changed.
     */
    fun forget(kind: DeviceKind): Boolean {
        val links = real ?: return false
        if (remembered[kind] == null) return true
        if (kind == DeviceKind.TRAINER && busy()) return false
        remember(remembered.with(kind, null))
        when (kind) {
            DeviceKind.TRAINER -> {
                links.trainer.disconnect()
                useSimulated()
            }
            DeviceKind.HEART_RATE -> links.heartRate.disconnect()
            DeviceKind.CADENCE -> links.cadence.disconnect()
        }
        changed()
        return true
    }

    /**
     * The phone's Bluetooth went off: no real device is connected any more, whatever Android
     * reports. During a ride they are tried again, so they come back with Bluetooth; without
     * one the rider connects them.
     */
    fun bluetoothOff() {
        val links = real ?: return
        links.trainer.bluetoothOff()
        links.heartRate.bluetoothOff()
        links.cadence.bluetoothOff()
        changed()
    }

    /**
     * The phone's Bluetooth is on again (WF-46). No device says that Bluetooth is off, a
     * reason an attempt saved while it was: one that is not trying has none, one still trying
     * (a ride) says lost. Nothing is tried again.
     */
    fun bluetoothOn() {
        val links = real ?: return
        links.trainer.bluetoothOn()
        links.heartRate.bluetoothOn()
        links.cadence.bluetoothOn()
        changed()
    }

    fun status(): DevicesStatus {
        val links = real
        val t = remembered.trainer
        val h = remembered.heartRate
        val c = remembered.cadence
        return DevicesStatus(
            available = links != null,
            simulated = simulated,
            trainer = if (links == null || t == null) null else links.trainer.let { link ->
                val ready = link.phase == FtmsTrainerLink.Phase.READY
                DeviceStatus(
                    t.id, t.name, link.state,
                    link.phase.name.lowercase(), link.problem?.name?.lowercase(),
                    sendsCadence = if (ready) link.sendsCadence else null,
                    targetPower = if (ready) link.supportsTargetPower else null,
                )
            },
            heartRate = if (links == null || h == null) null else DeviceStatus(
                h.id, h.name, links.heartRate.state, null, links.heartRate.problem?.wire,
            ),
            cadence = if (links == null || c == null) null else DeviceStatus(
                c.id, c.name, links.cadence.state, null, links.cadence.problem?.wire,
            ),
        )
    }

    private fun remember(next: Remembered) {
        memory.write(next)
        remembered = next
    }

    private fun useReal(links: RealLinks) {
        if (trainer.current === links.trainer) return
        simulatedTrainer.disconnect()
        simulatedHeartRate.disconnect()
        trainer.use(links.trainer)
        heartRate.use(links.heartRate)
        cadence?.use(links.cadence)
    }

    private fun useSimulated() {
        if (trainer.current === simulatedTrainer) return
        trainer.use(simulatedTrainer)
        heartRate.use(simulatedHeartRate)
        cadence?.use(null)
        simulatedTrainer.connect()
        simulatedHeartRate.connect()
    }

    /** Tells [onChange] on a later turn, once for many changes: never from inside a link. */
    private fun changed() {
        if (changeDue != null) return
        changeDue = scheduler.schedule(0) {
            changeDue = null
            onChange?.invoke()
        }
    }

    companion object {
        const val SOURCE_SIMULATED = "simulated"
        const val SOURCE_FTMS = "ftms"
    }
}
