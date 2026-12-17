package org.wattframe.engine.bridge

import kotlin.math.floor
import org.wattframe.engine.RideMode
import org.wattframe.engine.RideSetup
import org.wattframe.engine.Step
import org.wattframe.engine.connections.Device
import org.wattframe.engine.connections.DeviceFile
import org.wattframe.engine.connections.DeviceKind
import org.wattframe.engine.recording.SessionStore

/** A request from the interface that cannot be used. Its message says why, for a log. */
class BadRequest(message: String) : Exception(message)

/** A ride the interface asked to start, checked and in the engine's terms. */
class StartRequest(
    val setup: RideSetup,
    /** The FTP the ride is ridden at; null if the rider has none. */
    val ftpW: Int?,
    /** What the interface keeps with the ride (see `SessionStore.create`). Stored, never read. */
    val info: String?,
    /** Whether block change alerts go out ("Block change alerts" on Profile). */
    val blockAlerts: Boolean,
    /** What the ride notification says; null if the interface sent nothing. */
    val texts: RideTexts? = null,
)

/**
 * Turns the interface's requests into the engine's types, and refuses anything else.
 *
 * The values arrive as JSON gives them, already turned into plain Kotlin by the plugin: a
 * map for an object, a list for an array, a [Number], a [String], a [Boolean] or null. A
 * request is checked whole before anything is done with it.
 *
 * The steps of a planned workout are the interface's
 * `Step { start, duration, watts, toWatts?, block }` (`src/domain/workout.ts`): seconds, whole
 * watts and the index of the block. A step with `toWatts` is a ramp (a warm-up or a
 * cool-down) from `watts` to `toWatts`; without it the step is steady. The engine's [Step]
 * has no start: it is the sum of the durations before, so a step whose `start` is not that
 * sum is refused rather than silently moved.
 */
object Requests {

    /** The longest stretch, and the longest plan, the interface may ask for, in seconds. */
    const val MAX_SECONDS = 24L * 60 * 60

    /** The most steps a plan may have: far more than the builder makes. */
    const val MAX_STEPS = 2_000

    /** The largest `info` the engine stores with a ride, in bytes of UTF-8. */
    const val MAX_INFO_BYTES = 64 * 1024

    /** The longest label a free target may have, in bytes of UTF-8: it is written with the step. */
    const val MAX_LABEL_BYTES = 100

    /** The longest text of the ride notification, in characters. A longer one is cut. */
    const val MAX_TEXT = 200

    /** The longest device name kept, in characters: the search cuts names to this length. */
    const val MAX_DEVICE_NAME = 64

    /**
     * `{ mode: "plan", steps, ftp?, info?, blockAlerts? }` or
     * `{ mode: "free", target, ftp?, info?, blockAlerts? }`. A free ride starts with the one
     * target the rider chose (see [freeTarget]). Without `blockAlerts` the alerts are on, as
     * the rider's choice is until it is turned off.
     *
     * `texts` is what the ride notification says ([RideTexts]): `{ title, steps }` for a plan,
     * with one entry per step, and `{ title }` for a free ride, whose target carries its own
     * ([stepTexts]). Without it the notification has general texts.
     */
    fun start(request: Map<String, Any?>): StartRequest {
        val ftpW = request["ftp"]?.let { whole(it, "ftp", 1L..Step.MAX_TARGET_W.toLong()).toInt() }
        val info = request["info"]?.let(::info)
        val blockAlerts = request["blockAlerts"]?.let { flag(it, "blockAlerts") } ?: true
        val setup = when (val mode = request["mode"]) {
            "plan" -> RideSetup(RideMode.PLAN, planSteps(request["steps"]))
            "free" -> RideSetup(RideMode.FREE, listOf(freeTarget(asMap(request["target"], "target"))))
            else -> throw BadRequest("unknown mode: $mode")
        }
        setup.problem()?.let { throw BadRequest(it) }
        return StartRequest(setup, ftpW, info, blockAlerts, rideTexts(request, setup))
    }

    private fun rideTexts(request: Map<String, Any?>, setup: RideSetup): RideTexts? {
        val texts = request["texts"]?.let { asMap(it, "texts") }
        val title = texts?.let { shown(it["title"], "texts title") ?: throw BadRequest("texts title is missing") }
        if (setup.mode == RideMode.FREE) {
            return RideTexts(title, listOfNotNull(stepTexts(asMap(request["target"], "target")["texts"])))
        }
        if (texts == null) return null
        val steps = texts["steps"] as? List<*> ?: throw BadRequest("texts steps is not a list")
        if (steps.size != setup.steps.size) {
            throw BadRequest("${steps.size} texts for ${setup.steps.size} steps")
        }
        return RideTexts(title, steps.map { stepTexts(it) ?: throw BadRequest("a step has no texts") })
    }

    /** `{ line, held?, alertTitle?, alertText? }`: what the notification says of a step, or null. */
    fun stepTexts(value: Any?): StepTexts? {
        val texts = asMap(value ?: return null, "texts")
        return StepTexts(
            line = shown(texts["line"], "texts line") ?: throw BadRequest("texts line is missing"),
            held = shown(texts["held"], "texts held"),
            alertTitle = shown(texts["alertTitle"], "texts alertTitle"),
            alertText = shown(texts["alertText"], "texts alertText"),
        )
    }

    /** A text only shown: one that is too long is cut, since a long name must not stop a ride. */
    private fun shown(value: Any?, name: String): String? {
        val text = (value ?: return null) as? String ?: throw BadRequest("$name is not text")
        if (text.length <= MAX_TEXT) return text
        // Never half of a character that takes two.
        return text.take(if (text[MAX_TEXT - 1].isHighSurrogate()) MAX_TEXT - 1 else MAX_TEXT)
    }

    /** `{ on }`: block change alerts on or off. */
    fun blockAlerts(request: Map<String, Any?>): Boolean =
        flag(request["on"] ?: throw BadRequest("on is missing"), "on")

    private fun flag(value: Any, name: String): Boolean =
        value as? Boolean ?: throw BadRequest("$name is not true or false: $value")

    /**
     * A target the rider chose in free mode: `{ watts, toWatts?, seconds?, label? }`.
     * Without `toWatts` it is a steady target with no end. With it, a ramp from `watts` to
     * `toWatts` over `seconds`, which then holds `toWatts`. `label` is stored with the step
     * (a zone, for example) and never read by the engine.
     */
    fun freeTarget(target: Map<String, Any?>): Step {
        val startW = watts(target["watts"], "watts")
        val label = target["label"]?.let { it as? String ?: throw BadRequest("label is not text") } ?: ""
        if (label.toByteArray(Charsets.UTF_8).size > MAX_LABEL_BYTES) {
            throw BadRequest("label is longer than $MAX_LABEL_BYTES bytes")
        }
        val step = when (val to = target["toWatts"]) {
            null -> {
                if (target["seconds"] != null) throw BadRequest("a steady target has no seconds")
                Step(0L, startW, startW, label)
            }
            else -> {
                val seconds = whole(target["seconds"], "seconds", 1L..MAX_SECONDS)
                Step(seconds * 1000, startW, watts(to, "toWatts"), label)
            }
        }
        RideSetup.stepProblem(RideMode.FREE, step)?.let { throw BadRequest(it) }
        return step
    }

    /**
     * `{ id }`: a recorded ride, by the name of its folder. Only a name the engine makes is
     * accepted (`SessionStore.isId`), so it can never point out of the sessions folder.
     */
    fun rideId(request: Map<String, Any?>): String {
        val id = request["id"] ?: throw BadRequest("id is missing")
        if (id !is String) throw BadRequest("id is not text")
        if (!SessionStore.isId(id)) throw BadRequest("id is not the name of a ride")
        return id
    }

    /**
     * `{ id, info }`: what the interface keeps with a recorded ride, to replace what it kept
     * so far (a new name, for example). Checked as a start's `info`; here it is required.
     */
    fun rideInfo(request: Map<String, Any?>): Pair<String, String> {
        val id = rideId(request)
        return id to info(request["info"] ?: throw BadRequest("info is missing"))
    }

    /** What the interface keeps with a ride: text of at most [MAX_INFO_BYTES]. */
    private fun info(value: Any): String {
        val info = value as? String ?: throw BadRequest("info is not text")
        if (info.toByteArray(Charsets.UTF_8).size > MAX_INFO_BYTES) {
            throw BadRequest("info is longer than $MAX_INFO_BYTES bytes")
        }
        return info
    }

    /** `{ kind }`: `trainer`, `heart_rate` or `cadence`. */
    fun deviceKind(request: Map<String, Any?>): DeviceKind {
        val kind = request["kind"] ?: throw BadRequest("kind is missing")
        return DeviceKind.of(kind as? String ?: throw BadRequest("kind is not text"))
            ?: throw BadRequest("unknown kind: $kind")
    }

    /**
     * `{ kind, id?, name? }`: a device to connect. `id` is the Bluetooth address the search
     * gave (six pairs of capital hex digits, as Android writes it); without it, the device of
     * that kind already remembered. `name` is the advertised name, at most
     * [MAX_DEVICE_NAME] characters without control characters, or null; only with `id`.
     */
    fun device(request: Map<String, Any?>): Pair<DeviceKind, Device?> {
        val kind = deviceKind(request)
        val id = request["id"] ?: run {
            if (request["name"] != null) throw BadRequest("a name needs an id")
            return kind to null
        }
        if (id !is String || !DeviceFile.isAddress(id)) throw BadRequest("id is not a Bluetooth address")
        val name = request["name"]?.let { it as? String ?: throw BadRequest("name is not text") }
        if (name != null) {
            if (name.length > MAX_DEVICE_NAME) throw BadRequest("name is longer than $MAX_DEVICE_NAME characters")
            if (name.any { it.isISOControl() }) throw BadRequest("name has a control character")
        }
        return kind to Device(id, name?.ifEmpty { null })
    }

    private fun planSteps(value: Any?): List<Step> {
        val list = value as? List<*> ?: throw BadRequest("steps is not a list")
        if (list.size > MAX_STEPS) throw BadRequest("more than $MAX_STEPS steps")
        var expectedStart = 0L
        return list.mapIndexed { i, item ->
            val step = asMap(item, "step $i")
            val start = whole(step["start"], "step $i start", 0L..Long.MAX_VALUE)
            if (start != expectedStart) {
                throw BadRequest("step $i starts at $start s, after ${expectedStart} s of steps")
            }
            val duration = whole(step["duration"], "step $i duration", 1L..MAX_SECONDS)
            val w = watts(step["watts"], "step $i watts")
            val endW = step["toWatts"]?.let { watts(it, "step $i toWatts") } ?: w
            val block = whole(step["block"], "step $i block", 0L..Int.MAX_VALUE.toLong())
            expectedStart = start + duration
            if (expectedStart > MAX_SECONDS) throw BadRequest("the plan is longer than $MAX_SECONDS s")
            Step(duration * 1000, w, endW, block.toString())
        }
    }

    private fun watts(value: Any?, name: String): Int = whole(value, name, 0L..Step.MAX_TARGET_W.toLong()).toInt()

    private fun asMap(value: Any?, name: String): Map<String, Any?> {
        val map = value as? Map<*, *> ?: throw BadRequest("$name is not an object")
        return map.entries.associate { (key, v) -> (key as? String ?: throw BadRequest("$name has a key that is not text")) to v }
    }

    /** A whole number in [range]. JSON has one kind of number, so 300.0 counts as 300. */
    internal fun whole(value: Any?, name: String, range: LongRange): Long {
        val n = when (value) {
            is Int -> value.toLong()
            is Long -> value
            is Short -> value.toLong()
            is Byte -> value.toLong()
            is Double, is Float -> {
                val d = (value as Number).toDouble()
                if (!d.isFinite() || d != floor(d) || d !in -9.0e15..9.0e15) {
                    throw BadRequest("$name is not a whole number: $value")
                }
                d.toLong()
            }
            null -> throw BadRequest("$name is missing")
            else -> throw BadRequest("$name is not a number: $value")
        }
        if (n !in range) throw BadRequest("$name is outside ${range.first} to ${range.last}: $n")
        return n
    }
}
