package org.wattframe.engine.bridge

import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.recording.SessionStore
import org.wattframe.engine.sim.SimulatedHeartRate
import org.wattframe.engine.sim.SimulatedTrainer

class ControllerTest {
    private val folder: File = Files.createTempDirectory("wattframe-controller-test").toFile()
    private val root = File(folder, "sessions")
    private val time = VirtualTime()
    private val trainer = SimulatedTrainer(time, time)
    private val heartRate = SimulatedHeartRate(time, time, trainer, 200)
    private val engine = SessionEngine(time, time, trainer, heartRate)
    private val store = SessionStore(root)
    private val controller = Controller(engine, store, time, "simulated") { ftp -> heartRate.ftpW = ftp ?: 200 }
    private val updates = ArrayList<Map<String, Any?>>()
    private val ended = ArrayList<Map<String, Any?>>()

    init {
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                updates.add(state)
            }

            override fun rideEnded(result: Map<String, Any?>) {
                ended.add(result)
            }
        }
        trainer.connect()
        heartRate.connect()
        time.advance(1_000)
    }

    @AfterTest
    fun removeFolder() {
        folder.deleteRecursively()
    }

    private val plan = mapOf(
        "mode" to "plan",
        "ftp" to 250,
        "info" to "{\"name\":\"Short\"}",
        "steps" to listOf(
            mapOf("start" to 0, "duration" to 10, "watts" to 150, "block" to 0),
            mapOf("start" to 10, "duration" to 5, "watts" to 200, "block" to 1),
        ),
    )

    @Suppress("UNCHECKED_CAST")
    private fun stateOf(answer: Map<String, Any?>) = answer["state"] as Map<String, Any?>

    @Test
    fun `a planned ride runs, is recorded, ends by itself and is reported once`() {
        // Packets update the interface with or without a ride.
        val before = updates.size
        val answer = controller.start(plan)
        assertEquals("started", answer["result"])
        val id = assertNotNull(stateOf(answer)["rideId"] as String?)
        assertEquals("running", stateOf(answer)["state"])
        assertEquals("plan", stateOf(answer)["mode"])
        assertEquals(15_000L, stateOf(answer)["totalMs"])
        assertEquals(250, heartRate.ftpW)
        // The first update already names the ride.
        assertEquals(id, updates[before]["rideId"])

        time.advance(16_000)
        val result = ended.single()
        assertEquals(id, result["rideId"])
        assertEquals("complete", result["reason"])
        assertEquals(0, result["writeErrors"])
        assertNull(controller.state()["rideId"])
        assertEquals("none", controller.state()["state"])

        val recording = assertNotNull(store.read(id))
        assertTrue(recording.finished)
        assertEquals(listOf("0", "1"), recording.steps.map { it.step.tag })
        assertEquals("{\"name\":\"Short\"}", recording.info)
        assertEquals(250, recording.header.ftpW)
        assertEquals("simulated", recording.header.source)
    }

    @Test
    fun `the state is in the interface's terms`() {
        controller.start(plan)
        time.advance(3_000)
        val state = controller.state()
        assertEquals(
            setOf(
                "rideId", "state", "holdReason", "mode", "sessionMs", "workoutMs", "totalMs", "stepIndex",
                "stepCount", "stepLabel", "stepElapsedMs", "stepRemainingMs", "targetW", "appliedW", "powerW",
                "cadenceRpm", "heartRateBpm", "trainer", "heartRate", "rows", "missedSeconds", "writeErrors",
            ),
            state.keys,
        )
        assertEquals("ready", state["trainer"])
        assertEquals(150, state["targetW"])
        assertEquals(150, state["appliedW"])
        assertEquals("0", state["stepLabel"])
        assertEquals(7_000L, state["stepRemainingMs"])
    }

    @Test
    fun `pause, resume and a hold when the app leaves the front`() {
        controller.start(plan)
        time.advance(2_000)

        assertEquals(true, controller.pause()["done"])
        assertEquals("paused", controller.state()["state"])
        assertEquals(false, controller.pause()["done"])
        assertEquals(true, controller.resume()["done"])

        val held = controller.appLeftFront()
        assertEquals(true, held["done"])
        assertEquals("hold", stateOf(held)["state"])
        assertEquals("interrupted", stateOf(held)["holdReason"])
        // Only the rider's Resume continues.
        time.advance(5_000)
        assertEquals("hold", controller.state()["state"])
        assertEquals(true, controller.resume()["done"])
        assertEquals("running", controller.state()["state"])
    }

    @Test
    fun `a second ride is refused while one runs, and leaves no folder`() {
        controller.start(plan)
        val second = controller.start(plan)
        assertEquals("already_riding", second["result"])
        assertEquals(1, store.ids().size)
    }

    @Test
    fun `a ride the trainer is not ready for does not start and leaves no folder`() {
        trainer.disconnect()
        val answer = controller.start(plan)
        assertEquals("trainer_not_ready", answer["result"])
        assertNull(stateOf(answer)["rideId"])
        assertEquals(emptyList(), store.ids())
        assertEquals(emptyList(), root.list()?.toList() ?: emptyList())
    }

    @Test
    fun `a bad request changes nothing`() {
        assertFailsWith<BadRequest> { controller.start(mapOf("mode" to "plan", "steps" to emptyList<Any>())) }
        assertFailsWith<BadRequest> { controller.changeTarget(mapOf("watts" to -5)) }
        assertEquals("none", controller.state()["state"])
        assertEquals(emptyList(), store.ids())
    }

    @Test
    fun `a ride that cannot be recorded is not started`() {
        // A file where the sessions folder should be.
        root.writeText("not a folder")
        assertFailsWith<RecordingFailed> { controller.start(plan) }
        assertEquals("none", controller.state()["state"])
        assertTrue(trainer.targetsReceived.isEmpty())
    }

    @Test
    fun `a free ride follows the rider's targets and is kept by End`() {
        val answer = controller.start(mapOf("mode" to "free", "target" to mapOf("watts" to 120, "label" to "z2")))
        assertEquals("started", answer["result"])
        assertEquals("free", stateOf(answer)["mode"])
        assertNull(stateOf(answer)["totalMs"])
        time.advance(3_000)

        assertEquals(true, controller.changeTarget(mapOf("watts" to 120, "toWatts" to 220, "seconds" to 10))["done"])
        time.advance(12_000)
        assertEquals(220, controller.state()["targetW"])
        assertNull(controller.state()["stepRemainingMs"])

        val id = controller.state()["rideId"] as String
        assertEquals(true, controller.end()["done"])
        assertEquals("user_end", ended.single()["reason"])
        assertEquals(listOf("z2", ""), assertNotNull(store.read(id)).steps.map { it.step.tag })
    }

    @Test
    fun `a target change is refused in a planned ride`() {
        controller.start(plan)
        assertEquals(false, controller.changeTarget(mapOf("watts" to 300))["done"])
    }

    @Test
    fun `a discarded ride is reported and leaves nothing`() {
        controller.start(plan)
        time.advance(3_000)
        val id = controller.state()["rideId"] as String
        assertEquals(true, controller.discard()["done"])
        assertEquals("discarded", ended.single()["reason"])
        assertEquals(id, ended.single()["rideId"])
        assertNull(store.read(id))
        assertEquals(emptyList(), store.ids())
    }

    @Test
    fun `the interface may start the next ride from inside the end of the last one`() {
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {}

            override fun rideEnded(result: Map<String, Any?>) {
                ended.add(result)
                if (ended.size == 1) {
                    assertEquals("started", controller.start(plan)["result"])
                }
            }
        }
        controller.start(plan)
        time.advance(1_000)
        controller.end()
        assertEquals(1, ended.size)
        assertEquals("running", controller.state()["state"])
        assertNotNull(controller.state()["rideId"])
    }
}
