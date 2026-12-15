package org.wattframe.engine.bridge

import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.ControlResult
import org.wattframe.engine.LinkState
import org.wattframe.engine.FaultyScheduler
import org.wattframe.engine.ScriptedLink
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
    private val alerts = ArrayList<Map<String, Any?>>()

    init {
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                updates.add(state)
            }

            override fun rideEnded(result: Map<String, Any?>) {
                ended.add(result)
            }

            override fun blockAlert(alert: Map<String, Any?>) {
                alerts.add(alert)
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
                "cadenceRpm", "heartRateBpm", "trainer", "heartRate", "cadenceSensor", "cadenceSource", "rows",
                "missedSeconds", "writeErrors", "starting", "resuming",
                "refusedAgain", "lastEnded", "devices",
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
        // Only the rider's Resume continues, once the app is in front again.
        time.advance(5_000)
        assertEquals("hold", controller.state()["state"])
        controller.appCameToFront()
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

    // ------------------------------------------------------ review round 1

    @Test
    fun `getState answers the state itself, and every command the state after it`() {
        val idle = controller.handle("getState", emptyMap())
        assertEquals("none", idle.body["state"])
        assertFalse(idle.rideExists)

        val started = controller.handle("startRide", plan)
        assertEquals("started", started.body["result"])
        assertTrue(started.rideExists)
        val riding = controller.handle("getState", emptyMap())
        assertEquals("running", riding.body["state"])
        assertTrue(riding.rideExists)

        assertEquals(true, controller.handle("pause", emptyMap()).body["done"])
        val ended = controller.handle("end", emptyMap())
        assertEquals(true, ended.body["done"])
        assertFalse(ended.rideExists)
        assertFailsWith<BadRequest> { controller.handle("selfDestruct", emptyMap()) }
    }

    @Test
    fun `the end of a ride that ended while no screen was attached is handed to the next one`() {
        controller.start(plan)
        controller.output = null
        time.advance(16_000)
        assertEquals(emptyList(), ended)

        val later = ArrayList<Map<String, Any?>>()
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {}

            override fun rideEnded(result: Map<String, Any?>) {
                later.add(result)
            }
        }
        assertEquals(listOf("complete"), later.map { it["reason"] })
        // Handed over once.
        controller.output = controller.output
        assertEquals(1, later.size)
    }

    @Test
    fun `out of the front nothing starts or continues a ride`() {
        controller.appLeftFront()
        assertEquals("not_in_front", controller.start(plan)["result"])
        assertEquals(emptyList(), store.ids())

        controller.appCameToFront()
        assertEquals("started", controller.start(plan)["result"])
        controller.appLeftFront()
        assertEquals("hold", controller.state()["state"])
        assertEquals(false, controller.resume()["done"])
        controller.appCameToFront()
        // On hold until the rider's Resume.
        assertEquals("hold", controller.state()["state"])
        assertEquals(true, controller.resume()["done"])
    }

    @Test
    fun `a start that fails before the engine leaves no folder behind`() {
        val failing = Controller(engine, store, time, "simulated") { throw IllegalStateException("broken hook") }
        assertFailsWith<IllegalStateException> { failing.start(plan) }
        assertEquals("none", failing.state()["state"])
        assertEquals(emptyList(), store.ids())
        assertEquals(emptyList(), root.list()?.toList())
    }

    @Test
    fun `an engine that fails while it starts lets go of the ride, and the next start works`() {
        val faulty = FaultyScheduler(time)
        // The trainer's own timers work: a link that fails is caught by the engine by design.
        val otherTrainer = SimulatedTrainer(time, time)
        val otherEngine = SessionEngine(time, faulty, otherTrainer)
        val other = Controller(otherEngine, store, time, "simulated")
        val reported = ArrayList<Map<String, Any?>>()
        other.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {}

            override fun rideEnded(result: Map<String, Any?>) {
                reported.add(result)
            }
        }
        otherTrainer.connect()
        time.advance(1_000)

        // The first timer the start asks for cannot be set.
        faulty.failIn = 1
        assertFailsWith<IllegalStateException> { other.start(plan) }
        assertEquals("none", other.state()["state"])
        assertNull(other.state()["rideId"])
        assertEquals(emptyList(), store.ids())
        // Not a ride the interface knew of: no end is reported.
        assertEquals(emptyList(), reported)

        assertEquals("started", other.start(plan)["result"])
    }

    // ------------------------------------------------------ review round 2

    @Test
    fun `the state says how the last ride ended, for an interface that missed the event`() {
        assertNull(controller.state()["lastEnded"])
        controller.start(plan)
        val id = controller.state()["rideId"]
        controller.end()
        @Suppress("UNCHECKED_CAST")
        val last = controller.state()["lastEnded"] as Map<String, Any?>
        assertEquals(id, last["rideId"])
        assertEquals("user_end", last["reason"])
        assertEquals(ended.single(), last)
    }

    @Test
    fun `an end comes before the update that says there is no ride`() {
        val events = ArrayList<String>()
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                events.add("update:${state["state"]}")
            }

            override fun rideEnded(result: Map<String, Any?>) {
                events.add("rideEnded")
            }
        }
        controller.start(plan)
        events.clear()
        controller.end()
        assertEquals(listOf("rideEnded", "update:none"), events.filter { it == "rideEnded" || it == "update:none" })
        assertEquals("rideEnded", events.first { it == "rideEnded" || it == "update:none" })
    }

    @Test
    fun `ends are handed over in the order they happened, even one that happens while handing over`() {
        controller.output = null
        controller.start(plan)
        controller.end()
        time.advance(2_000)
        controller.start(plan)
        controller.discard()
        time.advance(2_000)

        val order = ArrayList<String?>()
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {}

            override fun rideEnded(result: Map<String, Any?>) {
                order.add(result["reason"] as String?)
                if (order.size == 1) {
                    // A ride that starts and ends while the first end is handed over.
                    controller.start(plan)
                    controller.end()
                }
            }
        }
        assertEquals(listOf<String?>("user_end", "discarded", "user_end"), order)
    }

    // ------------------------------------------------------ recorded rides (slice 8)

    @Suppress("UNCHECKED_CAST")
    private fun ridesOf(answer: Map<String, Any?>) = answer["rides"] as List<Map<String, Any?>>

    @Suppress("UNCHECKED_CAST")
    private fun rideOf(answer: Map<String, Any?>) = answer["ride"] as Map<String, Any?>?

    @Suppress("UNCHECKED_CAST")
    private fun endOf(ride: Map<String, Any?>) = ride["end"] as Map<String, Any?>

    private val free = mapOf("mode" to "free", "ftp" to 240, "target" to mapOf("watts" to 120, "label" to "Z2"))

    /** A ride of [request] that ends by End after [seconds]; returns its id. */
    private fun rideAndEnd(request: Map<String, Any?>, seconds: Int): String {
        assertEquals("started", controller.start(request)["result"])
        val id = controller.state()["rideId"] as String
        time.advance(seconds * 1_000L)
        controller.end()
        // The next ride starts in another second, so it gets a folder of its own.
        time.advance(1_000)
        return id
    }

    @Test
    fun `completed rides are listed newest first, and only those`() {
        assertEquals(emptyList(), ridesOf(controller.listRides()))

        controller.start(plan)
        val planned = controller.state()["rideId"] as String
        time.advance(16_000)
        time.advance(1_000)
        val freeRide = rideAndEnd(free, 5)
        // A ride whose discard could not remove it still says it was discarded.
        val discarded = rideAndEnd(free, 2)
        val end = File(File(root, discarded), "end.csv")
        end.writeText(end.readText().replace("reason,user_end", "reason,discarded"))
        // A ride that did not end properly: it has no end file.
        val unfinished = rideAndEnd(free, 2)
        File(File(root, unfinished), "end.csv").delete()
        // The ride being recorded.
        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        assertEquals(listOf(planned, freeRide, discarded, unfinished, open), store.ids())

        val rides = ridesOf(controller.listRides())
        assertEquals(listOf(freeRide, planned), rides.map { it["id"] })
        val (newest, oldest) = rides
        assertEquals("free", newest["mode"])
        assertEquals(240, newest["ftp"])
        assertEquals("simulated", newest["source"])
        assertEquals("user_end", endOf(newest)["reason"])
        assertEquals(5_000L, endOf(newest)["workoutMs"])
        assertEquals("plan", oldest["mode"])
        assertEquals(250, oldest["ftp"])
        assertEquals("complete", endOf(oldest)["reason"])
        assertEquals(15_000L, endOf(oldest)["workoutMs"])
        assertTrue((newest["startedWallMs"] as Long) > (oldest["startedWallMs"] as Long))

        // Through the plugin's entry point: the ride still runs.
        val reply = controller.handle("listRides", emptyMap())
        assertEquals(rides, ridesOf(reply.body))
        assertTrue(reply.rideExists)
        // Once it ended, it is listed too.
        controller.end()
        assertEquals(open, ridesOf(controller.listRides()).first()["id"])
    }

    @Test
    fun `a ride with an unreadable header is not listed`() {
        val id = rideAndEnd(free, 3)
        val header = File(File(root, id), "header.csv")
        header.writeText(header.readText().replace("version,1", "version,2"))
        assertEquals(emptyList(), ridesOf(controller.listRides()))
        assertNull(rideOf(controller.readRide(mapOf("id" to id))))
    }

    @Test
    fun `a recorded ride is read whole, its rows as columns`() {
        controller.start(plan)
        val id = controller.state()["rideId"] as String
        time.advance(16_000)

        val reply = controller.handle("readRide", mapOf("id" to id))
        assertFalse(reply.rideExists)
        val ride = assertNotNull(rideOf(reply.body))
        assertEquals(id, ride["id"])
        assertEquals("plan", ride["mode"])
        assertEquals(250, ride["ftp"])
        assertEquals("{\"name\":\"Short\"}", ride["info"])
        assertEquals("complete", endOf(ride)["reason"])
        assertEquals(0, ride["droppedLines"])
        assertEquals(emptyList<String>(), ride["unreadableFiles"])

        @Suppress("UNCHECKED_CAST")
        val steps = ride["steps"] as List<Map<String, Any?>>
        assertEquals(listOf("0", "1"), steps.map { it["label"] })
        assertEquals(listOf(0L, 10_000L), steps.map { it["startMs"] })
        assertEquals(listOf(10_000L, 5_000L), steps.map { it["durationMs"] })
        assertEquals(listOf(150, 200), steps.map { it["startW"] })

        @Suppress("UNCHECKED_CAST")
        val rows = ride["rows"] as Map<String, List<Any?>>
        val count = endOf(ride)["rows"] as Long
        assertTrue(count >= 15)
        for ((column, values) in rows) assertEquals(count, values.size.toLong(), column)
        assertEquals(setOf("running"), rows.getValue("state").toSet())
        assertEquals(setOf(null), rows.getValue("holdReason").toSet())
        assertTrue(rows.getValue("powerW").any { it is Int && it > 0 })
        assertEquals(150, rows.getValue("targetW").first())
        assertEquals(200, rows.getValue("targetW").last())
        @Suppress("UNCHECKED_CAST")
        val workoutMs = rows.getValue("workoutMs") as List<Long>
        assertEquals(workoutMs.sorted(), workoutMs)

        @Suppress("UNCHECKED_CAST")
        val events = ride["events"] as List<Map<String, Any?>>
        assertTrue(events.isNotEmpty())
        assertTrue(events.all { it["type"] is String && it["wallMs"] is Long })
    }

    @Test
    fun `the ride being recorded and a ride that is not there read as none`() {
        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        assertNull(rideOf(controller.readRide(mapOf("id" to open))))
        assertNull(rideOf(controller.readRide(mapOf("id" to "20200101-000000"))))
        // Once it ended, it can be read.
        controller.end()
        assertEquals(open, assertNotNull(rideOf(controller.readRide(mapOf("id" to open))))["id"])
    }

    @Test
    fun `the ride being recorded is read so far, its steps and whole rows with no end`() {
        assertNull(rideOf(controller.handle("readRideSoFar", emptyMap()).body))

        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        controller.changeTarget(mapOf("watts" to 120, "toWatts" to 200, "seconds" to 3, "label" to "Z4"))
        time.advance(2_000)

        val reply = controller.handle("readRideSoFar", emptyMap())
        assertTrue(reply.rideExists)
        val ride = assertNotNull(rideOf(reply.body))
        assertEquals(open, ride["id"])
        assertEquals("free", ride["mode"])
        assertNull(ride["end"])
        assertEquals(emptyList<String>(), ride["unreadableFiles"])
        @Suppress("UNCHECKED_CAST")
        val steps = ride["steps"] as List<Map<String, Any?>>
        assertEquals(listOf("Z2", "Z4"), steps.map { it["label"] })
        assertEquals(listOf(120, 120), steps.map { it["startW"] })
        assertEquals(listOf(120, 200), steps.map { it["endW"] })
        @Suppress("UNCHECKED_CAST")
        val rows = ride["rows"] as Map<String, List<Any?>>
        val rowCount = rows.getValue("stepIndex").size
        assertTrue(rowCount >= 5, "rows: $rowCount")
        for ((column, values) in rows) assertEquals(rowCount, values.size, column)
        assertEquals(setOf(0, 1), rows.getValue("stepIndex").toSet())

        // A second later, a second more.
        time.advance(1_000)
        @Suppress("UNCHECKED_CAST")
        val later = rideOf(controller.readRideSoFar())!!["rows"] as Map<String, List<Any?>>
        assertEquals(rowCount + 1, later.getValue("stepIndex").size)

        // Once it ended, there is no ride so far; the ride is read as a completed one.
        controller.end()
        assertNull(rideOf(controller.readRideSoFar()))
        assertNotNull(rideOf(controller.readRide(mapOf("id" to open))))
    }

    @Test
    fun `a ride is read only by an id the engine makes`() {
        File(folder, "outside").mkdirs()
        for (id in listOf("../outside", "..", "", "sessions", "20261208-204512/..", "20261208-204512-1000")) {
            assertFailsWith<BadRequest>(id) { controller.handle("readRide", mapOf("id" to id)) }
        }
        assertFailsWith<BadRequest> { controller.handle("readRide", emptyMap()) }
        assertFailsWith<BadRequest> { controller.handle("readRide", mapOf("id" to 20261208)) }
        assertFailsWith<BadRequest> { controller.handle("readRide", mapOf("id" to null)) }
    }

    // ------------------------------------------------- rename and delete a ride (slice 7)

    @Test
    fun `a completed ride's info is replaced, and only that ride's`() {
        val first = rideAndEnd(free, 3)
        val second = rideAndEnd(plan, 3)
        val reply = controller.handle("setRideInfo", mapOf("id" to first, "info" to "{\"version\":1,\"name\":\"Hills\"}"))
        assertEquals(mapOf("done" to true), reply.body)
        assertFalse(reply.rideExists)
        assertEquals("{\"version\":1,\"name\":\"Hills\"}", rideOf(controller.readRide(mapOf("id" to first)))?.get("info"))
        assertEquals("{\"name\":\"Short\"}", rideOf(controller.readRide(mapOf("id" to second)))?.get("info"))
        // Still listed as before.
        assertEquals(listOf(second, first), ridesOf(controller.listRides()).map { it["id"] })
    }

    @Test
    fun `the ride being recorded and a ride that is not there are not renamed`() {
        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        val reply = controller.handle("setRideInfo", mapOf("id" to open, "info" to "{}"))
        assertEquals(mapOf("done" to false), reply.body)
        assertTrue(reply.rideExists)
        assertEquals(mapOf("done" to false), controller.setRideInfo(mapOf("id" to "20200101-000000", "info" to "{}")))
        assertFalse(File(root, "20200101-000000").exists())
        controller.end()
        assertNull(rideOf(controller.readRide(mapOf("id" to open))).let { it?.get("info") })
    }

    @Test
    fun `info that cannot be used is refused, and nothing changes`() {
        val id = rideAndEnd(free, 3)
        val tooLong = "x".repeat(Requests.MAX_INFO_BYTES + 1)
        for (request in listOf(
            mapOf("id" to id),
            mapOf("id" to id, "info" to null),
            mapOf("id" to id, "info" to 12),
            mapOf("id" to id, "info" to tooLong),
            mapOf("info" to "{}"),
            mapOf("id" to "../outside", "info" to "{}"),
        )) {
            assertFailsWith<BadRequest>(request.toString()) { controller.handle("setRideInfo", request) }
        }
        assertNull(rideOf(controller.readRide(mapOf("id" to id)))?.get("info"))
        // The longest info a start takes is taken here too.
        val longest = "x".repeat(Requests.MAX_INFO_BYTES)
        assertEquals(mapOf("done" to true), controller.setRideInfo(mapOf("id" to id, "info" to longest)))
    }

    @Test
    fun `a completed ride is deleted, and a ride that is not there is gone already`() {
        val first = rideAndEnd(free, 3)
        val second = rideAndEnd(free, 3)
        val reply = controller.handle("deleteRide", mapOf("id" to first))
        assertEquals(mapOf("done" to true), reply.body)
        assertFalse(reply.rideExists)
        assertEquals(listOf(second), ridesOf(controller.listRides()).map { it["id"] })
        assertNull(rideOf(controller.readRide(mapOf("id" to first))))
        // Again: it is gone either way.
        assertEquals(mapOf("done" to true), controller.deleteRide(mapOf("id" to first)))
    }

    @Test
    fun `the ride being recorded is not deleted`() {
        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        val reply = controller.handle("deleteRide", mapOf("id" to open))
        assertEquals(mapOf("done" to false), reply.body)
        assertTrue(reply.rideExists)
        assertTrue(File(root, open).isDirectory)
        assertEquals("running", controller.state()["state"])
        controller.end()
        assertEquals(listOf(open), ridesOf(controller.listRides()).map { it["id"] })
    }

    @Test
    fun `a folder that is not a ride that can be read is not deleted`() {
        val id = rideAndEnd(free, 3)
        val header = File(File(root, id), "header.csv")
        header.writeText(header.readText().replace("id,$id", "id,20200101-000000"))
        assertEquals(mapOf("done" to false), controller.deleteRide(mapOf("id" to id)))
        assertTrue(File(root, id).isDirectory)

        val noHeader = "20200101-000001"
        File(root, noHeader).mkdirs()
        assertEquals(mapOf("done" to false), controller.deleteRide(mapOf("id" to noHeader)))
        assertTrue(File(root, noHeader).isDirectory)
    }

    @Test
    fun `a ride that did not end properly, or was discarded, is not deleted`() {
        val unfinished = rideAndEnd(free, 3)
        File(File(root, unfinished), "end.csv").delete()
        assertEquals(mapOf("done" to false), controller.deleteRide(mapOf("id" to unfinished)))
        assertTrue(File(root, unfinished).isDirectory)

        val discarded = rideAndEnd(free, 3)
        val end = File(File(root, discarded), "end.csv")
        end.writeText(end.readText().replace(Regex("(?m)^reason,.*$"), "reason,discarded"))
        assertEquals(mapOf("done" to false), controller.deleteRide(mapOf("id" to discarded)))
        assertTrue(File(root, discarded).isDirectory)
    }

    @Test
    fun `a ride whose folder cannot be checked is not reported deleted`() {
        val id = rideAndEnd(free, 3)
        // The sessions folder cannot be searched (not when the tests run as root).
        assertTrue(root.setExecutable(false))
        try {
            if (!File(root, id).exists()) {
                assertEquals(mapOf("done" to false), controller.deleteRide(mapOf("id" to id)))
            }
        } finally {
            root.setExecutable(true)
        }
        assertTrue(File(root, id).isDirectory)
        assertEquals(listOf(id), ridesOf(controller.listRides()).map { it["id"] })
    }

    @Test
    fun `a ride is deleted only by an id the engine makes`() {
        File(folder, "outside").mkdirs()
        for (id in listOf("../outside", "..", "", "sessions", "20261208-204512/..")) {
            assertFailsWith<BadRequest>(id) { controller.handle("deleteRide", mapOf("id" to id)) }
        }
        assertFailsWith<BadRequest> { controller.handle("deleteRide", emptyMap()) }
        assertTrue(File(folder, "outside").isDirectory)
    }

    // ------------------------------------------------------ interrupted rides (slice 10)

    /** A ride of [request] that the app's stop cut short after [seconds]: no end file. */
    private fun interruptedRide(request: Map<String, Any?>, seconds: Int): String {
        val id = rideAndEnd(request, seconds)
        assertTrue(File(File(root, id), "end.csv").delete())
        return id
    }

    @Test
    fun `interrupted rides are listed newest first, then saved or discarded`() {
        assertEquals(emptyList(), ridesOf(controller.listInterrupted()))
        val older = interruptedRide(plan, 4)
        val completed = rideAndEnd(free, 3)
        val newer = interruptedRide(free, 6)

        val reply = controller.handle("listInterrupted", emptyMap())
        assertFalse(reply.rideExists)
        val rides = ridesOf(reply.body)
        assertEquals(listOf(newer, older), rides.map { it["id"] })
        assertNull(rides[0]["end"])
        assertEquals("free", rides[0]["mode"])
        assertEquals(240, rides[0]["ftp"])
        assertEquals("plan", rides[1]["mode"])
        assertEquals(listOf(completed), ridesOf(controller.listRides()).map { it["id"] })

        // Save what was recorded: it is a completed ride now.
        assertEquals(mapOf("done" to true), controller.handle("finishInterrupted", mapOf("id" to older)).body)
        assertEquals(listOf(newer), ridesOf(controller.listInterrupted()).map { it["id"] })
        val listed = ridesOf(controller.listRides())
        assertEquals(listOf(completed, older), listed.map { it["id"] })
        assertEquals("interrupted", endOf(listed[1])["reason"])
        assertEquals(4_000L, endOf(listed[1])["workoutMs"])
        val ride = assertNotNull(rideOf(controller.readRide(mapOf("id" to older))))
        assertEquals("interrupted", endOf(ride)["reason"])
        assertEquals("{\"name\":\"Short\"}", ride["info"])

        // Discard ride: it is gone.
        assertEquals(mapOf("done" to true), controller.handle("discardInterrupted", mapOf("id" to newer)).body)
        assertEquals(emptyList(), ridesOf(controller.listInterrupted()))
        assertFalse(File(root, newer).exists())
        assertEquals(mapOf("done" to true), controller.discardInterrupted(mapOf("id" to newer)))
        // A saved ride is not discarded this way: it is deleted from the Completed view.
        assertEquals(mapOf("done" to false), controller.discardInterrupted(mapOf("id" to older)))
        assertTrue(File(root, older).isDirectory)
    }

    @Test
    fun `the ride being recorded is never offered as interrupted`() {
        controller.start(free)
        val open = controller.state()["rideId"] as String
        time.advance(3_000)
        assertEquals(emptyList(), ridesOf(controller.listInterrupted()))
        val finish = controller.handle("finishInterrupted", mapOf("id" to open))
        assertEquals(mapOf("done" to false), finish.body)
        assertTrue(finish.rideExists)
        assertEquals(mapOf("done" to false), controller.discardInterrupted(mapOf("id" to open)))
        assertTrue(File(root, open).isDirectory)
        assertFalse(File(File(root, open), "end.csv").exists())
        assertEquals("running", controller.state()["state"])
        controller.end()
        assertEquals("user_end", endOf(ridesOf(controller.listRides()).single())["reason"])
    }

    @Test
    fun `interrupted rides are saved and discarded only by an id the engine makes`() {
        File(folder, "outside").mkdirs()
        for (method in listOf("finishInterrupted", "discardInterrupted")) {
            for (id in listOf("../outside", "..", "", "sessions", "20261208-204512/..")) {
                assertFailsWith<BadRequest>("$method $id") { controller.handle(method, mapOf("id" to id)) }
            }
            assertFailsWith<BadRequest>(method) { controller.handle(method, emptyMap()) }
        }
        assertTrue(File(folder, "outside").isDirectory)
    }

    // --------------------------------------------- control (R0.3 slice 1)

    /** The trainer's connections start without control, so a start waits for it. */
    private fun withoutControl() {
        trainer.controlOnConnect = false
        trainer.disconnect()
        trainer.reconnect()
    }

    private val settled = ArrayList<Map<String, Any?>>()

    private fun listenForStarts() {
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                updates.add(state)
            }

            override fun rideEnded(result: Map<String, Any?>) {
                ended.add(result)
            }

            override fun startSettled(result: Map<String, Any?>) {
                settled.add(result)
            }
        }
    }

    @Test
    fun `a start that waits for control keeps its folder, and the ride begins when control is granted`() {
        withoutControl()
        listenForStarts()
        val answer = controller.start(plan)
        assertEquals("starting", answer["result"])
        assertEquals("none", stateOf(answer)["state"])
        val id = assertNotNull(stateOf(answer)["rideId"] as String?)
        assertEquals(listOf(id), store.ids())
        assertEquals("already_riding", controller.start(plan)["result"])

        time.advance(200)
        assertEquals("started", settled.single()["result"])
        assertEquals(id, settled.single()["rideId"])
        assertEquals("running", stateOf(settled.single())["state"])
        assertEquals(id, controller.state()["rideId"])
        time.advance(16_000)
        assertEquals("complete", ended.single()["reason"])
        assertTrue(assertNotNull(store.read(id)).finished)
    }

    @Test
    fun `a start refused by the trainer leaves no folder`() {
        withoutControl()
        listenForStarts()
        trainer.answerNextControlWith(ControlResult.REJECTED)
        val answer = controller.start(plan)
        assertEquals("starting", answer["result"])
        time.advance(200)

        assertEquals("control_unavailable", settled.single()["result"])
        // The refused start, by its own id, not the state's (none by now).
        assertEquals(stateOf(answer)["rideId"], settled.single()["rideId"])
        assertNull(controller.state()["rideId"])
        assertEquals(emptyList(), store.ids())
        assertTrue(ended.isEmpty())
    }

    @Test
    fun `a trainer that cannot take a target power starts no ride and leaves no folder`() {
        trainer.supportsTargetPower = false
        val answer = controller.start(plan)
        assertEquals("control_unavailable", answer["result"])
        assertNull(stateOf(answer)["rideId"])
        assertEquals(emptyList(), store.ids())
    }

    @Test
    fun `a start that waits is given up when the app leaves the front, or by Discard`() {
        withoutControl()
        listenForStarts()
        trainer.ackDelayMs = 500
        controller.start(plan)
        assertEquals(true, controller.appLeftFront()["done"])
        assertEquals(emptyList(), store.ids())
        controller.appCameToFront()
        time.advance(1_000)
        assertEquals("none", controller.state()["state"])
        assertTrue(settled.isEmpty())

        controller.start(plan)
        assertEquals(true, controller.discard()["done"])
        assertEquals(emptyList(), store.ids())
        assertNull(controller.state()["rideId"])
        time.advance(1_000)
        assertEquals("none", controller.state()["state"])
        assertTrue(settled.isEmpty())
    }

    // ------------------------------------------- Codex round 1 on PR 46

    @Test
    fun `a Resume that waits for control does not continue the ride after the app left the front`() {
        trainer.releaseDropsControl = true
        trainer.ackDelayMs = 500
        controller.start(plan)
        time.advance(2_000)
        controller.pause()
        assertEquals(true, controller.resume()["done"])
        assertEquals(true, controller.appLeftFront()["done"])
        time.advance(2_000)

        assertEquals("paused", controller.state()["state"])
        assertEquals(listOf(150), trainer.targetsReceived)

        controller.appCameToFront()
        assertEquals(true, controller.resume()["done"])
        time.advance(1_100)
        assertEquals("running", controller.state()["state"])
        assertEquals(listOf(150, 150), trainer.targetsReceived)
    }

    @Test
    fun `a ride started from the update of a discarded start keeps its own folder`() {
        withoutControl()
        trainer.ackDelayMs = 500
        var second: Map<String, Any?>? = null
        var armed = false
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {
                if (armed && second == null && state["state"] == "none") {
                    armed = false
                    second = controller.start(plan)
                }
            }

            override fun rideEnded(result: Map<String, Any?>) = Unit
        }
        val first = assertNotNull(stateOf(controller.start(plan))["rideId"] as String?)
        armed = true
        assertEquals(true, controller.discard()["done"])

        val answer = assertNotNull(second)
        assertEquals("starting", answer["result"])
        val id = assertNotNull(stateOf(answer)["rideId"] as String?)
        assertFalse(id == first)
        assertEquals(listOf(id), store.ids())
        assertEquals(id, controller.state()["rideId"])

        time.advance(1_000)
        assertEquals("running", controller.state()["state"])
        assertEquals(id, controller.state()["rideId"])
    }

    @Test
    fun `a refusal is reported even when the start's folder cannot be removed`() {
        withoutControl()
        listenForStarts()
        trainer.answerNextControlWith(ControlResult.REJECTED)
        controller.start(plan)
        assertTrue(root.setWritable(false))
        try {
            time.advance(200)
        } finally {
            root.setWritable(true)
        }

        assertEquals("control_unavailable", settled.single()["result"])
        assertNull(controller.state()["rideId"])
        assertEquals("none", controller.state()["state"])
        // The folder stayed: it is offered as an interrupted ride.
        assertEquals(1, store.interruptedIds().size)
    }

    /** A controller on a scripted trainer whose answers come from inside the requests. */
    private class Scripted(time: VirtualTime, root: File, beforeStart: (Int?) -> Unit = {}) {
        val link = ScriptedLink().apply { hasControl = false }
        val engine = SessionEngine(time, time, link)
        val store = SessionStore(root)
        val controller = Controller(engine, store, time, "simulated", beforeStart = beforeStart)
        val settled = ArrayList<Map<String, Any?>>()
        var onUpdate: (Map<String, Any?>) -> Unit = {}

        init {
            controller.output = object : Controller.Output {
                override fun update(state: Map<String, Any?>) = onUpdate(state)

                override fun rideEnded(result: Map<String, Any?>) = Unit

                override fun startSettled(result: Map<String, Any?>) {
                    settled.add(result)
                }
            }
        }
    }

    @Test
    fun `a link that answers from inside the request settles the start after the reply`() {
        val s = Scripted(time, root)
        s.link.duringControl = { answerControl(ControlResult.REJECTED) }
        val refused = s.controller.start(plan)
        assertEquals("starting", refused["result"])
        assertTrue(s.settled.isEmpty())
        time.runDue()
        assertEquals("control_unavailable", s.settled.single()["result"])
        assertNull(s.controller.state()["rideId"])
        assertEquals(emptyList(), store.ids())

        s.link.duringControl = { answerControl(ControlResult.SUCCESS) }
        val granted = s.controller.start(plan)
        assertEquals("starting", granted["result"])
        val id = stateOf(granted)["rideId"]
        time.runDue()
        assertEquals("started", s.settled.last()["result"])
        assertEquals("running", stateOf(s.settled.last())["state"])
        assertEquals(id, s.controller.state()["rideId"])
        assertEquals(listOf(id), store.ids())
    }

    @Test
    fun `a start refused at once is reported after a start made from its update`() {
        val s = Scripted(time, root)
        // The first request is refused, the next one granted, each from inside the request.
        s.link.duringControl = {
            answerControl(if (controlRequests == 1) ControlResult.REJECTED else ControlResult.SUCCESS)
        }
        var nested: Map<String, Any?>? = null
        s.onUpdate = { state ->
            if (nested == null && state["state"] == "none" && s.link.controlRequests == 1) {
                nested = emptyMap()
                nested = s.controller.start(plan)
            }
        }
        val outer = s.controller.start(plan)
        assertEquals("starting", outer["result"])
        val second = assertNotNull(nested)
        assertEquals("starting", second["result"])
        val secondId = assertNotNull(stateOf(second)["rideId"] as String?)
        assertTrue(s.settled.isEmpty())

        time.runDue()
        // Each report went to its own start: the refused one's folder is gone, not the other.
        assertEquals(listOf("control_unavailable", "started"), s.settled.map { it["result"] })
        assertEquals(secondId, s.controller.state()["rideId"])
        assertEquals("running", s.controller.state()["state"])
        assertEquals(listOf(secondId), store.ids())
    }

    @Test
    fun `a packet delivered from an update does not settle the start before its reply`() {
        val s = Scripted(time, root)
        s.link.duringControl = { answerControl(ControlResult.REJECTED) }
        val order = ArrayList<String>()
        var sent = false
        s.onUpdate = {
            if (!sent) {
                sent = true
                s.link.packet(100)
            }
        }
        val outerOutput = s.controller.output!!
        s.controller.output = object : Controller.Output by outerOutput {
            override fun startSettled(result: Map<String, Any?>) {
                order.add("event:${result["result"]}")
                outerOutput.startSettled(result)
            }
        }
        order.add("reply:${s.controller.start(plan)["result"]}")
        time.runDue()

        assertTrue(sent)
        assertEquals(listOf("reply:starting", "event:control_unavailable"), order)
        assertEquals(emptyList(), store.ids())
    }

    @Test
    fun `a disconnect and a new start from the same update leave the new start its folder`() {
        val s = Scripted(time, root)
        var second: Map<String, Any?>? = null
        s.onUpdate = { state ->
            if (second == null && state["state"] == "none" && s.link.controlRequests == 1) {
                second = emptyMap()
                s.link.changeState(LinkState.RECONNECTING)
                s.link.changeState(LinkState.READY)
                second = s.controller.start(plan)
            }
        }
        s.controller.start(plan)
        val next = assertNotNull(second)
        assertEquals("starting", next["result"])
        val secondId = assertNotNull(stateOf(next)["rideId"] as String?)

        time.runDue()
        assertEquals("trainer_not_ready", s.settled.single()["result"])
        assertEquals(listOf(secondId), store.ids())

        s.link.answerControl(ControlResult.SUCCESS)
        time.runDue()
        assertEquals("started", s.settled.last()["result"])
        assertEquals(secondId, s.controller.state()["rideId"])
        assertEquals(listOf(secondId), store.ids())
    }

    @Test
    fun `a start refused at once still answers when its folder cannot be removed`() {
        var locked = false
        val s = Scripted(time, root) { locked = root.setWritable(false) }
        s.link.hasControl = true
        s.link.supportsTargetPower = false
        val answer = try {
            s.controller.start(plan)
        } finally {
            root.setWritable(true)
        }

        assertTrue(locked)
        assertEquals("control_unavailable", answer["result"])
        assertNull(stateOf(answer)["rideId"])
        // The folder stayed: it is offered as an interrupted ride.
        assertEquals(1, store.ids().size)
    }

    // ------------------------------------------------- block change alerts

    @Test
    fun `a block change alert goes to the output, naming the ride, the step and the next block`() {
        val id = stateOf(controller.start(plan))["rideId"]
        time.advance(4_999)
        assertEquals(emptyList(), alerts)
        time.advance(1)
        assertEquals(
            listOf(mapOf("rideId" to id, "stepIndex" to 0, "nextStepLabel" to "1", "changeInMs" to 5_000L)),
            alerts,
        )
        // The last step has none.
        time.advance(11_000)
        assertEquals(1, alerts.size)
        assertEquals(1, ended.size)
    }

    @Test
    fun `a ride started with block alerts off has none, until they are turned on before a mark`() {
        val threeSteps = plan + (
            "steps" to listOf(
                mapOf("start" to 0, "duration" to 10, "watts" to 150, "block" to 0),
                mapOf("start" to 10, "duration" to 10, "watts" to 200, "block" to 1),
                mapOf("start" to 20, "duration" to 5, "watts" to 150, "block" to 2),
            )
        )
        controller.handle("startRide", threeSteps + ("blockAlerts" to false))
        time.advance(6_000)
        assertEquals(emptyList(), alerts)
        // Turned on after the first mark: that alert never comes, the next one does.
        assertEquals(true, controller.handle("setBlockAlerts", mapOf("on" to true)).body["done"])
        assertEquals(false, controller.handle("setBlockAlerts", mapOf("on" to true)).body["done"])
        time.advance(9_000)
        assertEquals(listOf(1), alerts.map { it["stepIndex"] })
    }

    @Test
    fun `setBlockAlerts works with no ride, and the next ride's start sets the choice again`() {
        val answer = controller.handle("setBlockAlerts", mapOf("on" to false))
        assertEquals(true, answer.body["done"])
        assertFalse(answer.rideExists)
        // The start's own choice wins: on, since the request leaves it out.
        controller.start(plan)
        time.advance(6_000)
        assertEquals(1, alerts.size)
    }

    @Test
    fun `an alert while no screen is attached is not kept for the next one`() {
        controller.start(plan)
        controller.output = null
        time.advance(6_000)
        val later = ArrayList<Map<String, Any?>>()
        controller.output = object : Controller.Output {
            override fun update(state: Map<String, Any?>) {}

            override fun rideEnded(result: Map<String, Any?>) {}

            override fun blockAlert(alert: Map<String, Any?>) {
                later.add(alert)
            }
        }
        time.advance(10_000)
        assertEquals(emptyList(), later)
        assertEquals(emptyList(), alerts)
    }

    @Test
    fun `setBlockAlerts needs on, as true or false`() {
        assertFailsWith<BadRequest> { controller.handle("setBlockAlerts", emptyMap()) }
        assertFailsWith<BadRequest> { controller.handle("setBlockAlerts", mapOf("on" to "yes")) }
        assertFailsWith<BadRequest> { controller.handle("setBlockAlerts", mapOf("on" to 1)) }
    }

    // ------------------------------------ riding in the background (R0.3 slice 11)

    /** What the host was told, in order: a ride id, or null for none. */
    private val wanted = ArrayList<String?>()

    /** A controller whose rides name a real trainer as their source, on the same engine. */
    private fun realRides(): Controller {
        val real = Controller(engine, store, time, "ftms")
        real.background = object : Controller.Background {
            override fun wanted(rideId: String?) {
                wanted.add(rideId)
            }
        }
        return real
    }

    @Test
    fun `a ride on a real trainer may run in the background, and goes on there once the host runs it`() {
        val real = realRides()
        val id = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        assertEquals(listOf<String?>(id), wanted)

        real.backgroundStarted(id)
        assertEquals(false, real.appLeftFront()["done"])
        time.advance(3_000)
        assertEquals("running", real.state()["state"])
        assertEquals(3_000L, real.state()["workoutMs"])
        // Targets go on too: the second step's target arrives out of the front.
        time.advance(8_000)
        assertEquals(200, real.state()["appliedW"])

        real.appCameToFront()
        assertEquals("running", real.state()["state"])
        time.advance(5_000)
        assertEquals("complete", (real.state()["lastEnded"] as Map<*, *>)["reason"])
        assertEquals(listOf(id, null), wanted)
    }

    @Test
    fun `until the host runs it, a real ride holds when the app leaves the front`() {
        val real = realRides()
        real.start(plan)
        time.advance(1_000)
        assertEquals(true, real.appLeftFront()["done"])
        assertEquals("hold", real.state()["state"])
        assertEquals("interrupted", real.state()["holdReason"])
    }

    @Test
    fun `a simulated ride never runs in the background`() {
        controller.background = object : Controller.Background {
            override fun wanted(rideId: String?) {
                wanted.add(rideId)
            }
        }
        val id = assertNotNull(stateOf(controller.start(plan))["rideId"] as String?)
        // Even a confirmation the host was never asked for does not count.
        controller.backgroundStarted(id)
        controller.appLeftFront()
        assertEquals("hold", controller.state()["state"])
        assertEquals(emptyList(), wanted)
    }

    @Test
    fun `a start that waits for control is not run in the background, and a refused one never is`() {
        withoutControl()
        val real = realRides()
        trainer.answerNextControlWith(ControlResult.REJECTED)
        real.start(plan)
        assertEquals(emptyList(), wanted)
        time.advance(200)
        assertNull(real.state()["rideId"])
        assertEquals(emptyList(), wanted)

        val id = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        assertEquals(emptyList(), wanted)
        time.advance(200)
        assertEquals("running", real.state()["state"])
        assertEquals(listOf<String?>(id), wanted)
    }

    @Test
    fun `End and Discard let go of the background`() {
        val real = realRides()
        val first = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.backgroundStarted(first)
        time.advance(2_000)
        real.end()
        val second = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.backgroundStarted(second)
        real.discard()
        assertEquals(listOf(first, null, second, null), wanted)
        // A confirmation that comes late, for a ride that is gone, is not taken.
        real.backgroundStarted(second)
        val third = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.appLeftFront()
        assertEquals(third, real.state()["rideId"])
        assertEquals("hold", real.state()["state"])
    }

    @Test
    fun `when the background stops out of the front, the ride goes on hold`() {
        val real = realRides()
        val id = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.backgroundStarted(id)
        real.appLeftFront()
        time.advance(2_000)
        assertEquals("running", real.state()["state"])

        real.backgroundStopped(id)
        assertEquals("hold", real.state()["state"])
        assertEquals("interrupted", real.state()["holdReason"])
        // Resume continues it in front, and it holds again at the next leave: nothing runs it now.
        real.appCameToFront()
        assertEquals(true, real.resume()["done"])
        assertEquals(true, real.appLeftFront()["done"])
        assertEquals("hold", real.state()["state"])
        assertEquals(listOf<String?>(id), wanted)
    }

    @Test
    fun `when the background stops in front, nothing changes until the app leaves`() {
        val real = realRides()
        val id = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.backgroundStarted(id)
        real.backgroundStopped(id)
        assertEquals("running", real.state()["state"])
        real.appLeftFront()
        assertEquals("hold", real.state()["state"])
    }

    @Test
    fun `in the background the hold rules stay, so a lost trainer still holds the ride`() {
        val real = realRides()
        val id = assertNotNull(stateOf(real.start(plan))["rideId"] as String?)
        real.backgroundStarted(id)
        real.appLeftFront()
        time.advance(2_000)
        trainer.disconnect()
        time.advance(1_000)
        assertEquals("hold", real.state()["state"])
        assertEquals("trainer_disconnected", real.state()["holdReason"])
        // Still the background's ride: it keeps recording until End.
        assertEquals(listOf<String?>(id), wanted)
        assertEquals(false, real.resume()["done"])
    }
}
