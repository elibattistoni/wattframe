package org.wattframe.engine.devices

import org.wattframe.engine.Cancellable
import org.wattframe.engine.Clock
import org.wattframe.engine.Scheduler

/** The Nearby devices permission, as the search needs to know it. */
enum class NearbyPermission(val wire: String) {
    GRANTED("granted"),

    /** Never asked: asking shows Android's dialog. */
    NOT_ASKED("not_asked"),

    /** Asked and refused, or taken back: only Android's settings give it now. */
    REFUSED("refused"),
}

/** The phone's Bluetooth. */
enum class Radio(val wire: String) {
    ON("on"),
    OFF("off"),

    /** The phone has no Bluetooth Low Energy: no device can ever be found. */
    UNAVAILABLE("unavailable"),
}

/** Where the rider's search stands. */
enum class SearchStatus(val wire: String) {
    /** No search: none was asked for, or the rider closed it. */
    IDLE("idle"),

    /** Android's permission dialog is open. */
    ASKING("asking"),

    /** The permission is refused. The search starts by itself once it is given. */
    NEEDS_PERMISSION("needs_permission"),

    /** Bluetooth is off. The search starts by itself once it is on. */
    BLUETOOTH_OFF("bluetooth_off"),

    /** The phone has no Bluetooth Low Energy. */
    UNAVAILABLE("unavailable"),

    /** Searching. While the app is away from the front the radio rests; it starts again on return. */
    SEARCHING("searching"),

    /** The search ran its time. The devices it found stay listed. */
    FINISHED("finished"),

    /** Android refused to search; [SearchState.failure] says why. */
    FAILED("failed"),
}

/** A device found by the search: listed once, however often it advertises. */
data class FoundDevice(
    /** Its Bluetooth address, `AA:BB:CC:DD:EE:FF`: what a later Connect names. */
    val id: String,
    /** The name it advertises, or null if it gave none. */
    val name: String?,
    /** What it can be for WattFrame, never empty. */
    val kinds: List<DeviceKind>,
)

/** Everything the interface needs about the search, at one moment. */
data class SearchState(
    /** Goes up by one at every change, so a later state can be told from an earlier one. */
    val version: Long,
    val permission: NearbyPermission,
    val bluetooth: Radio,
    val status: SearchStatus,
    /** Why Android refused to search, when [status] is FAILED; null otherwise. */
    val failure: String?,
    /** In the order they were found. */
    val devices: List<FoundDevice>,
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "version" to version,
        "permission" to permission.wire,
        "bluetooth" to bluetooth.wire,
        "status" to status.wire,
        "failure" to failure,
        "devices" to devices.map { device ->
            mapOf(
                "id" to device.id,
                "name" to device.name,
                "kinds" to device.kinds.map { it.wire },
            )
        },
    )
}

/**
 * What the search needs from the phone. On Android: the permission, the Bluetooth adapter and
 * its scanner (`engine/android`, `AndroidSearchPlatform`); in the tests, a fake.
 */
interface SearchPlatform {
    fun permission(): NearbyPermission

    fun radio(): Radio

    /** Opens Android's permission dialog. The answer comes back as [DeviceSearch.permissionAnswered]. */
    fun requestPermission()

    /**
     * Starts scanning for the [Services.searched] devices and reports to [listener] until
     * [stopScan]. Answers null when the scan started, or the failure code when it did not.
     */
    fun startScan(listener: ScanListener): Int?

    fun stopScan()
}

/** What a running scan reports. Every call comes on the search's thread. */
interface ScanListener {
    fun found(advertisement: Advertisement)

    /** Android stopped the scan, or never started it: one of the codes in [ScanFailure]. */
    fun failed(code: Int)
}

/** Android's scan failure codes (`ScanCallback.SCAN_FAILED_*`), and one of the platform's own. */
object ScanFailure {
    const val ALREADY_STARTED = 1
    const val REGISTRATION_FAILED = 2
    const val INTERNAL_ERROR = 3
    const val UNSUPPORTED = 4
    const val OUT_OF_RESOURCES = 5
    const val TOO_FREQUENT = 6

    /** The platform could not reach the scanner: it vanished with the radio, or was refused. */
    const val NO_SCANNER = -1

    fun name(code: Int): String = when (code) {
        ALREADY_STARTED -> "already_started"
        REGISTRATION_FAILED -> "registration_failed"
        INTERNAL_ERROR -> "internal_error"
        UNSUPPORTED -> "unsupported"
        OUT_OF_RESOURCES -> "out_of_resources"
        TOO_FREQUENT -> "too_frequent"
        NO_SCANNER -> "no_scanner"
        else -> "error_$code"
    }
}

/**
 * The recent scan starts of the app. Android counts them per app, not per search, so one
 * quota is shared by every search of the process: a search made again with a new activity
 * still knows the starts of the one before. One thread only, as [DeviceSearch].
 */
class ScanQuota {
    private val starts = ArrayDeque<Long>()

    /** How long a start at [now] must wait so that Android does not ignore it; 0 if none. */
    fun waitMs(now: Long): Long {
        while (starts.isNotEmpty() && now - starts.first() >= START_WINDOW_MS) starts.removeFirst()
        return if (starts.size < MAX_STARTS_PER_WINDOW) 0L else starts.first() + START_WINDOW_MS + START_MARGIN_MS - now
    }

    fun started(now: Long) {
        starts.addLast(now)
    }

    companion object {
        /** Android ignores more scan starts than this within [START_WINDOW_MS], silently. */
        const val MAX_STARTS_PER_WINDOW = 5
        const val START_WINDOW_MS = 30_000L
        private const val START_MARGIN_MS = 500L
    }
}

/**
 * The search for trainers and sensors that the rider starts from "Add device".
 *
 * - **Only the rider starts it** ([start]), and only [start] opens Android's permission
 *   dialog, and only while the permission was never asked: a refusal then shows
 *   [SearchStatus.NEEDS_PERMISSION] until the permission is given in Android's settings.
 *   A dialog that returns no answer holds this search the same way; a later search asks
 *   again, since Android was never told no. Nothing else in the app asks.
 * - **The rider's request stays open** until [stop], the time runs out or Android refuses to
 *   search. While it is open, a permission given in settings or Bluetooth turned on starts
 *   the search by itself, as soon as it is seen (on return to the front, or when Bluetooth
 *   says it changed).
 * - **It is bounded.** It scans for [durationMs] and then stops ([SearchStatus.FINISHED]),
 *   keeping what it found. The radio rests while the app is away from the front and the time
 *   starts again on return. Android ignores a sixth scan start within 30 s without saying so,
 *   so a start that would be the sixth waits until it is allowed ([ScanQuota]).
 * - **A failure ends the request**, unless the permission or Bluetooth went in the meantime:
 *   then the search holds for them as if they had gone before the start.
 * - **Each device is listed once**, in the order found, with the kinds its services say. A
 *   device that advertises nothing WattFrame uses is never listed.
 * - **It only searches.** Connecting to a device is the engine's, never this class's.
 *
 * Everything runs on one thread: every call, the platform's callbacks and the timers.
 */
class DeviceSearch(
    private val clock: Clock,
    private val scheduler: Scheduler,
    private val platform: SearchPlatform,
    private val durationMs: Long = DEFAULT_DURATION_MS,
    private val quota: ScanQuota = ScanQuota(),
) {
    /** Told of every change, with the new state. */
    var onChange: ((SearchState) -> Unit)? = null

    private var wanted = false
    private var inFront = true
    private var status = SearchStatus.IDLE
    private var failure: String? = null
    private val devices = LinkedHashMap<String, FoundDevice>()
    private var permission = platform.permission()
    private var radio = platform.radio()
    private var version = 0L
    private var last: SearchState? = null

    /** The scan running now, if any. Callbacks of an older one are ignored. */
    private var scan: Scan? = null
    private var pendingStart: Cancellable? = null
    private var endTimer: Cancellable? = null

    /**
     * The state now, with the permission and Bluetooth read again and acted on, as on return
     * to the front. It never asks for the permission and never restarts an ended search.
     */
    fun state(): SearchState {
        evaluate(mayAsk = false)
        return publish()
    }

    /** The rider's "Add device": asks for the permission if never asked, then searches. */
    fun start(): SearchState {
        if (status == SearchStatus.ASKING) return publish()
        stopScan()
        devices.clear()
        failure = null
        wanted = true
        evaluate(mayAsk = true)
        return publish()
    }

    /** The rider closed the search: the radio stops, the list is cleared. */
    fun stop(): SearchState {
        wanted = false
        stopScan()
        devices.clear()
        failure = null
        status = SearchStatus.IDLE
        return publish()
    }

    /** Android's permission dialog was answered. */
    fun permissionAnswered(): SearchState {
        if (status == SearchStatus.ASKING) status = SearchStatus.IDLE
        evaluate(mayAsk = false)
        return publish()
    }

    /** Bluetooth was turned on or off. */
    fun bluetoothChanged(): SearchState {
        evaluate(mayAsk = false)
        return publish()
    }

    /** The app came back to the front: the permission may have changed in Android's settings. */
    fun appCameToFront(): SearchState {
        inFront = true
        evaluate(mayAsk = false)
        return publish()
    }

    /** The app left the front: the radio rests until it is back. */
    fun appLeftFront(): SearchState {
        inFront = false
        stopScan()
        return publish()
    }

    /** Reads the permission and Bluetooth, and moves the search to where they let it be. */
    private fun evaluate(mayAsk: Boolean) {
        readPlatform()
        if (!wanted) return
        if (status == SearchStatus.ASKING) return
        when (permission) {
            NearbyPermission.NOT_ASKED -> {
                if (mayAsk) {
                    status = SearchStatus.ASKING
                    platform.requestPermission()
                } else {
                    // Asked once already in this request: the rider dismissed the dialog.
                    blocked(SearchStatus.NEEDS_PERMISSION)
                }
                return
            }
            NearbyPermission.REFUSED -> return blocked(SearchStatus.NEEDS_PERMISSION)
            NearbyPermission.GRANTED -> Unit
        }
        when (radio) {
            Radio.OFF -> return blocked(SearchStatus.BLUETOOTH_OFF)
            Radio.UNAVAILABLE -> {
                blocked(SearchStatus.UNAVAILABLE)
                wanted = false
                return
            }
            Radio.ON -> Unit
        }
        status = SearchStatus.SEARCHING
        if (inFront && scan == null && pendingStart == null) beginScan()
    }

    /** The search cannot run now: the radio stops and what was found goes. */
    private fun blocked(reason: SearchStatus) {
        stopScan()
        devices.clear()
        status = reason
    }

    private fun beginScan() {
        val now = clock.monoMs()
        val wait = quota.waitMs(now)
        if (wait > 0) {
            pendingStart = scheduler.schedule(wait) {
                pendingStart = null
                if (wanted && inFront && status == SearchStatus.SEARCHING && scan == null) beginScan()
                publish()
            }
            return
        }
        quota.started(now)
        val started = Scan()
        scan = started
        val code = platform.startScan(started)
        if (code != null) {
            scan = null
            scanFailed(code)
            return
        }
        endTimer = scheduler.schedule(durationMs) {
            endTimer = null
            if (scan !== started) return@schedule
            stopScan()
            wanted = false
            status = SearchStatus.FINISHED
            publish()
        }
    }

    /**
     * The scan did not start or stopped. If the permission or Bluetooth went meanwhile, that
     * is the reason: the search holds for it and the rider's request stays open.
     */
    private fun scanFailed(code: Int) {
        stopScan()
        readPlatform()
        if (permission != NearbyPermission.GRANTED || radio != Radio.ON) return evaluate(mayAsk = false)
        wanted = false
        devices.clear()
        status = SearchStatus.FAILED
        failure = ScanFailure.name(code)
    }

    private fun stopScan() {
        pendingStart?.cancel()
        pendingStart = null
        endTimer?.cancel()
        endTimer = null
        if (scan != null) {
            scan = null
            platform.stopScan()
        }
    }

    private fun found(advertisement: Advertisement) {
        if (status != SearchStatus.SEARCHING) return
        val id = advertisement.address.uppercase()
        if (!ADDRESS.matches(id)) return
        val kinds = Services.kindsOf(advertisement.serviceUuids)
        if (kinds.isEmpty()) return
        val name = cleanName(advertisement.name)
        val known = devices[id]
        if (known == null) {
            if (devices.size >= MAX_DEVICES) return
            devices[id] = FoundDevice(id, name, kinds)
        } else {
            // A name or a service heard later (in a scan response) completes the entry; a
            // device that goes quiet about them keeps what it said before.
            val merged = (known.kinds + kinds).distinct().sortedBy { it.ordinal }
            devices[id] = FoundDevice(id, name ?: known.name, merged)
        }
        publish()
    }

    private fun readPlatform() {
        permission = platform.permission()
        radio = platform.radio()
    }

    /** Tells [onChange] if anything changed since the last state, and answers the state now. */
    private fun publish(): SearchState {
        val now = SearchState(version, permission, radio, status, failure, devices.values.toList())
        val previous = last
        if (previous != null && previous == now) return previous
        val next = now.copy(version = ++version)
        last = next
        onChange?.invoke(next)
        return next
    }

    /** One scan's callbacks: they count only while it is the scan running. */
    private inner class Scan : ScanListener {
        override fun found(advertisement: Advertisement) {
            if (scan === this) this@DeviceSearch.found(advertisement)
        }

        override fun failed(code: Int) {
            if (scan !== this) return
            // Android says this when a scan of the same callback runs already: it does.
            if (code == ScanFailure.ALREADY_STARTED) return
            // Stopped all the same, so Android lets go of the scan's callback.
            scanFailed(code)
            publish()
        }
    }

    companion object {
        /** How long a search scans. The rider can start it again. */
        const val DEFAULT_DURATION_MS = 30_000L

        /** More than a room of devices holds; the rest are not listed. */
        const val MAX_DEVICES = 50

        /** A name longer than this is cut: the list shows one line. */
        const val MAX_NAME_LENGTH = 64

        private val ADDRESS = Regex("^[0-9A-F]{2}(:[0-9A-F]{2}){5}$")

        /** The advertised name without control characters, cut to length; null if nothing is left. */
        fun cleanName(name: String?): String? {
            if (name == null) return null
            val clean = name.filterNot { it.isISOControl() }.trim()
            if (clean.isEmpty()) return null
            return if (clean.length <= MAX_NAME_LENGTH) clean else clean.take(MAX_NAME_LENGTH).trimEnd()
        }
    }
}
