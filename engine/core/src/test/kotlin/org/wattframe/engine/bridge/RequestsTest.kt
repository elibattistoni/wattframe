package org.wattframe.engine.bridge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import org.wattframe.engine.RideMode
import org.wattframe.engine.Step
import org.wattframe.engine.connections.Device
import org.wattframe.engine.connections.DeviceKind

class RequestsTest {

    private fun step(start: Any?, duration: Any?, watts: Any?, block: Any?) =
        mapOf("start" to start, "duration" to duration, "watts" to watts, "block" to block)

    @Test
    fun `the builder's steps become the engine's steps, in milliseconds, tagged with their block`() {
        val request = Requests.start(
            mapOf(
                "mode" to "plan",
                "ftp" to 250,
                "info" to "{\"name\":\"Sweet spot\"}",
                "steps" to listOf(step(0, 600, 125, 0), step(600, 300, 225, 1), step(900.0, 300.0, 125.0, 2.0)),
            ),
        )
        assertEquals(RideMode.PLAN, request.setup.mode)
        assertEquals(
            listOf(Step(600_000, 125, 125, "0"), Step(300_000, 225, 225, "1"), Step(300_000, 125, 125, "2")),
            request.setup.steps,
        )
        assertEquals(250, request.ftpW)
        assertEquals("{\"name\":\"Sweet spot\"}", request.info)
    }

    @Test
    fun `the steps of a fixture reach the engine unchanged`() {
        // fixtures/workouts/steady-blocks.json at 205 W, as expand() gives it.
        val steps = listOf(step(0, 600, 105, 0), step(600, 1200, 135, 1), step(1800, 300, 170, 2))
        val request = Requests.start(mapOf("mode" to "plan", "steps" to steps))
        assertEquals(listOf(600_000L, 1_200_000L, 300_000L), request.setup.steps.map { it.durationMs })
        assertEquals(listOf(105, 135, 170), request.setup.steps.map { it.startW })
        assertNull(request.ftpW)
        assertNull(request.info)
    }

    @Test
    fun `a ramp step of a fixture reaches the engine as a ramp`() {
        // fixtures/workouts/ramps.json at 205 W, as expand() gives it: a warm-up, a steady
        // block and a cool-down. A step with toWatts is a ramp; one without is steady.
        val steps = listOf(
            step(0, 600, 92, 0) + ("toWatts" to 154),
            step(600, 1200, 170, 1),
            step(1800, 480, 133, 2) + ("toWatts" to 82),
        )
        val request = Requests.start(mapOf("mode" to "plan", "steps" to steps))
        assertEquals(listOf(92, 170, 133), request.setup.steps.map { it.startW })
        assertEquals(listOf(154, 170, 82), request.setup.steps.map { it.endW })
        assertEquals(listOf(true, false, true), request.setup.steps.map { it.isRamp })
        // The middle of the warm-up: 92 + 62 × 0.5 = 123 W.
        assertEquals(123, request.setup.steps[0].targetAt(300_000L))
    }

    @Test
    fun `the rounds of an intervals block reach the engine as steady steps of one block`() {
        // fixtures/workouts/intervals.json at 205 W, as expand() gives it: a warm-up, 3 rounds
        // of 12:00 at 189 W and 4:00 at 103 W, 2 rounds of 0:45 at 246 W and 1:15 at 103 W,
        // and a cool-down. Every work and every recovery is a step tagged with its block.
        val steps = listOf(
            step(0, 600, 92, 0) + ("toWatts" to 154),
            step(600, 720, 189, 1),
            step(1320, 240, 103, 1),
            step(1560, 720, 189, 1),
            step(2280, 240, 103, 1),
            step(2520, 720, 189, 1),
            step(3240, 240, 103, 1),
            step(3480, 45, 246, 2),
            step(3525, 75, 103, 2),
            step(3600, 45, 246, 2),
            step(3645, 75, 103, 2),
            step(3720, 480, 133, 3) + ("toWatts" to 82),
        )
        val request = Requests.start(mapOf("mode" to "plan", "steps" to steps))
        assertEquals(12, request.setup.steps.size)
        assertEquals(4_200_000L, request.setup.steps.sumOf { it.durationMs })
        assertEquals(listOf("0", "1", "1", "1", "1", "1", "1", "2", "2", "2", "2", "3"), request.setup.steps.map { it.tag })
        assertEquals(listOf(189, 103, 189, 103, 189, 103), request.setup.steps.subList(1, 7).map { it.startW })
        assertEquals(listOf(false, false), request.setup.steps.subList(7, 9).map { it.isRamp })
    }

    @Test
    fun `a ramp target that is a half only on paper is rounded as the interface rounds it`() {
        // 3 + 204 × 325/600 is 113.5 on paper, 113.49999999999999 as computed: 113 W, as
        // rampWattsAt in src/domain/workout.ts gives it (src/domain/ramp.test.ts).
        val request = Requests.start(
            mapOf("mode" to "plan", "steps" to listOf(step(0, 600, 3, 0) + ("toWatts" to 207))),
        )
        assertEquals(113, request.setup.steps[0].targetAt(325_000L))
    }

    @Test
    fun `a ramp step whose end is not whole watts in range is refused`() {
        for (end in listOf(100.5, -1, 2_001, "154")) {
            val steps = listOf(step(0, 600, 92, 0) + ("toWatts" to end))
            assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to steps)) }
        }
    }

    @Test
    fun `a step that does not start where the steps before it end is refused`() {
        val gap = listOf(step(0, 60, 100, 0), step(90, 60, 100, 1))
        val overlap = listOf(step(0, 60, 100, 0), step(30, 60, 100, 1))
        val late = listOf(step(10, 60, 100, 0))
        for (steps in listOf(gap, overlap, late)) {
            assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to steps)) }
        }
    }

    @Test
    fun `a value that is not a whole number in its range is refused`() {
        val bad = listOf(
            step(0, 60, 100.5, 0),
            step(0, 60, -1, 0),
            step(0, 60, 2_001, 0),
            step(0, 0, 100, 0),
            step(0, 60.5, 100, 0),
            step(0, 60, "100", 0),
            step(0, 60, null, 0),
            step(0, 60, 100, -1),
            step(0, Double.NaN, 100, 0),
            step(0, Double.POSITIVE_INFINITY, 100, 0),
            step(0, 24 * 60 * 60 + 1, 100, 0),
        )
        for (s in bad) {
            assertFailsWith<BadRequest>("$s") { Requests.start(mapOf("mode" to "plan", "steps" to listOf(s))) }
        }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to listOf(step(0, 60, 100, 0)), "ftp" to 0)) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to listOf(step(0, 60, 100, 0)), "info" to 3)) }
    }

    @Test
    fun `a request without a known mode or with no steps is refused`() {
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "race", "steps" to listOf(step(0, 60, 100, 0)))) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("steps" to listOf(step(0, 60, 100, 0)))) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to emptyList<Any>())) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to "all of them")) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to listOf(42))) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "free")) }
    }

    @Test
    fun `a free target is steady with no end, or a ramp that then holds its last power`() {
        assertEquals(Step(0, 180, 180, "z3"), Requests.freeTarget(mapOf("watts" to 180, "label" to "z3")))
        assertEquals(Step(120_000, 100, 250, ""), Requests.freeTarget(mapOf("watts" to 100, "toWatts" to 250, "seconds" to 120)))

        val free = Requests.start(mapOf("mode" to "free", "target" to mapOf("watts" to 150), "ftp" to 200))
        assertEquals(RideMode.FREE, free.setup.mode)
        assertEquals(listOf(Step(0, 150, 150, "")), free.setup.steps)
    }

    @Test
    fun `a free target that is not whole is refused`() {
        val bad = listOf(
            mapOf("watts" to 2_500),
            mapOf("watts" to 100, "seconds" to 60),
            mapOf("watts" to 100, "toWatts" to 200),
            mapOf("watts" to 100, "toWatts" to 200, "seconds" to 0),
            mapOf("watts" to 100, "label" to 7),
            mapOf("toWatts" to 200, "seconds" to 60),
        )
        for (target in bad) {
            assertFailsWith<BadRequest>("$target") { Requests.freeTarget(target) }
        }
    }

    @Test
    fun `a request larger than any ride needs is refused`() {
        val oneStep = listOf(step(0, 60, 100, 0))
        val bigInfo = "x".repeat(Requests.MAX_INFO_BYTES + 1)
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to oneStep, "info" to bigInfo)) }
        // Bytes, not characters: an accented letter takes two.
        val bigAccents = "è".repeat(Requests.MAX_INFO_BYTES / 2 + 1)
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to oneStep, "info" to bigAccents)) }
        Requests.start(mapOf("mode" to "plan", "steps" to oneStep, "info" to "x".repeat(Requests.MAX_INFO_BYTES)))

        val tooMany = List(Requests.MAX_STEPS + 1) { step(it * 30, 30, 100, it) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to tooMany)) }

        val day = Requests.MAX_SECONDS.toInt() / 2
        val tooLong = listOf(step(0, day, 100, 0), step(day, day, 100, 1), step(2 * day, 30, 100, 2))
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to tooLong)) }
    }

    @Test
    fun `a free target's label is short`() {
        val ok = "z".repeat(Requests.MAX_LABEL_BYTES)
        assertEquals(ok, Requests.freeTarget(mapOf("watts" to 100, "label" to ok)).tag)
        assertFailsWith<BadRequest> { Requests.freeTarget(mapOf("watts" to 100, "label" to ok + "z")) }
        // Bytes, not characters.
        val accents = "è".repeat(Requests.MAX_LABEL_BYTES / 2 + 1)
        assertFailsWith<BadRequest> { Requests.freeTarget(mapOf("watts" to 100, "label" to accents)) }
    }

    @Test
    fun `block alerts are on unless the start turns them off, and only true or false is taken`() {
        val steps = listOf(step(0, 60, 100, 0))
        assertEquals(true, Requests.start(mapOf("mode" to "plan", "steps" to steps)).blockAlerts)
        assertEquals(true, Requests.start(mapOf("mode" to "plan", "steps" to steps, "blockAlerts" to null)).blockAlerts)
        assertEquals(false, Requests.start(mapOf("mode" to "plan", "steps" to steps, "blockAlerts" to false)).blockAlerts)
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to steps, "blockAlerts" to "false")) }
        assertFailsWith<BadRequest> { Requests.start(mapOf("mode" to "plan", "steps" to steps, "blockAlerts" to 0)) }
        assertEquals(false, Requests.blockAlerts(mapOf("on" to false)))
        assertFailsWith<BadRequest> { Requests.blockAlerts(mapOf("on" to null)) }
    }

    @Test
    fun `a device to connect is a kind, and a Bluetooth address with its name or nothing`() {
        val kickr = "C4:7C:8D:6A:4F:2A"
        assertEquals(
            DeviceKind.TRAINER to Device(kickr, "KICKR CORE"),
            Requests.device(mapOf("kind" to "trainer", "id" to kickr, "name" to "KICKR CORE")),
        )
        assertEquals(DeviceKind.HEART_RATE to Device(kickr, null), Requests.device(mapOf("kind" to "heart_rate", "id" to kickr)))
        assertEquals(DeviceKind.HEART_RATE to Device(kickr, null), Requests.device(mapOf("kind" to "heart_rate", "id" to kickr, "name" to "")))
        assertEquals(DeviceKind.TRAINER to null, Requests.device(mapOf("kind" to "trainer")))
        assertEquals(DeviceKind.TRAINER, Requests.deviceKind(mapOf("kind" to "trainer")))
        assertEquals(DeviceKind.CADENCE to Device(kickr, null), Requests.device(mapOf("kind" to "cadence", "id" to kickr)))
        for (bad in listOf(
            mapOf("kind" to "speed"),
            mapOf("kind" to null),
            mapOf("kind" to 1),
            mapOf("kind" to "trainer", "id" to "c4:7c:8d:6a:4f:2a"),
            mapOf("kind" to "trainer", "id" to "../devices"),
            mapOf("kind" to "trainer", "id" to 12),
            mapOf("kind" to "trainer", "name" to "KICKR"),
            mapOf("kind" to "trainer", "id" to kickr, "name" to 5),
            mapOf("kind" to "trainer", "id" to kickr, "name" to "x".repeat(65)),
            mapOf("kind" to "trainer", "id" to kickr, "name" to "KICKR\nCORE"),
        )) {
            assertFailsWith<BadRequest>("$bad") { Requests.device(bad) }
        }
    }
}
