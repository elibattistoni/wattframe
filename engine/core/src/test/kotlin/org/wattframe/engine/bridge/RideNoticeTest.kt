package org.wattframe.engine.bridge

import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.ControlResult
import org.wattframe.engine.SessionEngine
import org.wattframe.engine.VirtualTime
import org.wattframe.engine.recording.SessionStore
import org.wattframe.engine.sim.SimulatedTrainer

/** The ride notification: what it says in each state, and what its buttons may do (R0.3 slice 12). */
class RideNoticeTest {
    private val folder: File = Files.createTempDirectory("wattframe-notice-test").toFile()
    private val time = VirtualTime()
    private val trainer = SimulatedTrainer(time, time)
    private val engine = SessionEngine(time, time, trainer)
    private val store = SessionStore(File(folder, "sessions"))
    private val controller = Controller(engine, store, time, "ftms")

    /** What the host was told, in order: "wanted", "show" or "completed". */
    private val calls = ArrayList<String>()
    private val shown = ArrayList<RideNotice>()
    private val completed = ArrayList<CompletedNotice?>()

    init {
        controller.background = object : Controller.Background {
            override fun wanted(rideId: String?) {
                calls.add(if (rideId == null) "let go" else "wanted")
            }

            override fun show(notice: RideNotice) {
                calls.add("show")
                shown.add(notice)
            }

            override fun completed(notice: CompletedNotice?) {
                calls.add("completed")
                completed.add(notice)
            }
        }
        trainer.connect()
        time.advance(1_000)
    }

    @AfterTest
    fun removeFolder() {
        folder.deleteRecursively()
    }

    private fun step(line: String, alert: String? = null) = mapOf(
        "line" to line, "alertTitle" to alert?.let { "$it in 5 s" }, "alertText" to alert?.let { "Next block: $it" },
    )

    private val plan = mapOf(
        "mode" to "plan",
        "steps" to listOf(
            mapOf("start" to 0, "duration" to 20, "watts" to 150, "block" to 0),
            mapOf("start" to 20, "duration" to 70, "watts" to 100, "toWatts" to 170, "block" to 1),
        ),
        "texts" to mapOf("title" to "Sweet Spot", "steps" to listOf(step("Block 1"), step("Block 2", "Tempo"))),
    )

    private val free = mapOf(
        "mode" to "free",
        "target" to mapOf("watts" to 170, "label" to "Z3", "texts" to mapOf("line" to "Tempo · 170 W")),
        "texts" to mapOf("title" to "Free ride"),
    )

    /** Starts a ride the host runs in the background, and leaves the front. */
    private fun ride(request: Map<String, Any?> = plan, leave: Boolean = true): String {
        assertEquals("started", controller.start(request)["result"])
        val id = assertNotNull(controller.state()["rideId"] as String?)
        controller.backgroundStarted(id)
        if (leave) controller.appLeftFront()
        return id
    }

    private fun tap(notice: RideNotice, action: NoticeAction = assertNotNull(notice.action)) =
        controller.noticeAction(notice.rideId, notice.moment, action)

    private val now get() = shown.last()
    private val state get() = controller.state()["state"]

    // ---------------------------------------------------------- what it says

    @Test
    fun `riding names the workout and the block, and is shown again only when the block changes`() {
        ride()
        // The host has it before it is asked to run the ride.
        assertEquals(listOf("show", "wanted"), calls)
        assertEquals(NoticeKind.RIDING, now.kind)
        assertEquals("Sweet Spot", now.title)
        assertEquals("Block 1", now.text)
        assertEquals(NoticeAction.PAUSE, now.action)
        val started = assertNotNull(now.clockBaseMono)

        time.advance(14_000)
        assertEquals(1, shown.size)
        time.advance(7_000)
        assertEquals("Block 2", now.text)
        val count = shown.size
        // A ramp: the target changes every second, the notification does not.
        time.advance(30_000)
        assertEquals(count, shown.size)
        assertEquals(started, now.clockBaseMono)
    }

    @Test
    fun `the clock starts again from the time ridden after a pause`() {
        ride()
        time.advance(10_000)
        tap(now)
        time.advance(60_000)
        assertNull(now.clockBaseMono)
        tap(now)
        time.advance(1_000)
        assertEquals(NoticeKind.RIDING, now.kind)
        assertEquals(11_000L, time.monoMs() - assertNotNull(now.clockBaseMono))
    }

    @Test
    fun `paused says when and what is left`() {
        ride()
        time.advance(10_000)
        controller.pause()
        assertEquals(NoticeKind.PAUSED, now.kind)
        assertEquals("Ride paused", now.title)
        assertEquals("Sweet Spot · 1:20 left", now.text)
        assertEquals("paused at 0:10", now.header)
        assertEquals(NoticeAction.RESUME, now.action)
    }

    @Test
    fun `a lost trainer offers no Resume until it is back, and the ride never goes on by itself`() {
        ride()
        time.advance(10_000)
        trainer.disconnect()
        assertEquals(NoticeKind.TRAINER_LOST, now.kind)
        assertEquals("Trainer connection lost", now.title)
        assertTrue(now.text.startsWith("Ride paused at 0:10. "), now.text)
        assertEquals(NoticeAction.OPEN, now.action)
        assertFalse(tap(now, NoticeAction.RESUME))

        trainer.reconnect()
        time.advance(5_000)
        assertEquals("hold", state)
        assertEquals(NoticeKind.TRAINER_RECONNECTED, now.kind)
        assertEquals("Ride paused at 0:10. Resume to continue the workout.", now.text)
        assertTrue(tap(now))
        assertEquals("running", state)
    }

    @Test
    fun `a paused ride whose trainer goes away offers no Resume until it is back`() {
        ride()
        time.advance(10_000)
        controller.pause()
        val before = now
        trainer.disconnect()
        assertEquals("Ride paused", now.title)
        assertEquals("Trainer connection lost.", now.text)
        assertEquals(NoticeAction.OPEN, now.action)
        assertFalse(tap(before))
        trainer.reconnect()
        time.advance(1_000)
        assertEquals("Sweet Spot · 1:20 left", now.text)
        assertEquals(NoticeAction.RESUME, now.action)
        // The button from before the loss stays old, though it looks the same.
        assertFalse(tap(before))
        assertTrue(tap(now))
    }

    @Test
    fun `an interruption has its own text`() {
        ride(leave = false)
        time.advance(2_000)
        engine.holdForInterruption()
        assertEquals(NoticeKind.HELD, now.kind)
        assertEquals("Ride paused", now.title)
        assertEquals("WattFrame was interrupted. Resume when you are ready.", now.text)
        assertEquals("paused at 0:02", now.header)
        assertEquals(NoticeAction.RESUME, now.action)
    }

    @Test
    fun `refused control keeps the ride held, and nothing is asked again by itself`() {
        trainer.releaseDropsControl = true
        ride()
        time.advance(2_000)
        tap(now)
        trainer.answerNextControlWith(ControlResult.REJECTED)
        assertTrue(tap(now))
        time.advance(1_000)
        assertEquals("hold", state)
        assertEquals("Trainer control unavailable", now.title)
        assertEquals("Close other apps that use the trainer, then Resume.", now.text)
        val targets = trainer.targetsReceived.size
        val once = shown.size
        time.advance(30_000)
        assertEquals(targets, trainer.targetsReceived.size)
        assertEquals(once, shown.size)

        trainer.answerNextControlWith(ControlResult.REJECTED)
        assertTrue(tap(now))
        time.advance(1_000)
        assertEquals(
            "The trainer refused control again. Close other apps that use the trainer, then Resume.", now.text,
        )
        assertTrue(tap(now))
        time.advance(1_000)
        assertEquals("running", state)
    }

    @Test
    fun `a free ride follows the rider's targets, and a warm-up that ended says what it holds`() {
        val warmUp = mapOf(
            "watts" to 92, "toWatts" to 154, "seconds" to 10, "label" to "warm-up",
            "texts" to mapOf("line" to "Warm-up · 92→154 W", "held" to "Warm-up done · holding 154 W"),
        )
        ride(free, leave = false)
        assertEquals("Free ride", now.title)
        assertEquals("Tempo · 170 W", now.text)
        time.advance(1_000)
        val before = shown.size
        assertEquals(true, controller.changeTarget(warmUp)["done"])
        assertEquals(before + 1, shown.size)
        assertEquals("Warm-up · 92→154 W", now.text)
        time.advance(11_000)
        assertEquals("Warm-up done · holding 154 W", now.text)

        controller.pause()
        assertEquals("Free ride", now.text)
        // Refused while paused: its texts are not kept for the next step.
        val refused = mapOf("watts" to 200, "texts" to mapOf("line" to "Threshold · 200 W"))
        assertEquals(false, controller.changeTarget(refused)["done"])
        controller.resume()
        time.advance(1_000)
        assertEquals("Warm-up done · holding 154 W", now.text)
        assertEquals(true, controller.changeTarget(mapOf("watts" to 120))["done"])
        assertEquals("Recording continues with the screen off.", now.text)
    }

    // ------------------------------------------------------- the block warning

    @Test
    fun `a block change is announced for its 5 s, out of the front only`() {
        ride()
        time.advance(14_900)
        assertEquals(NoticeKind.RIDING, now.kind)
        val riding = now
        time.advance(200)
        assertEquals(NoticeKind.BLOCK_ALERT, now.kind)
        assertEquals("Tempo in 5 s", now.title)
        assertEquals("Next block: Tempo", now.text)
        assertNull(now.action)
        assertEquals(riding.moment, now.moment)
        time.advance(5_000)
        assertEquals(NoticeKind.RIDING, now.kind)
        assertEquals("Block 2", now.text)
    }

    @Test
    fun `no warning in front, after alerts are turned off, or after the app came back`() {
        ride(leave = false)
        time.advance(16_000)
        controller.appLeftFront()
        assertTrue(shown.none { it.kind == NoticeKind.BLOCK_ALERT })
        controller.end()

        controller.appCameToFront()
        ride()
        controller.setBlockAlerts(mapOf("on" to false))
        time.advance(16_000)
        assertTrue(shown.none { it.kind == NoticeKind.BLOCK_ALERT })
        controller.end()

        controller.appCameToFront()
        ride()
        time.advance(16_000)
        assertEquals(NoticeKind.BLOCK_ALERT, now.kind)
        controller.appCameToFront()
        assertEquals(NoticeKind.RIDING, now.kind)
        controller.appLeftFront()
        assertEquals(NoticeKind.RIDING, now.kind)
    }

    @Test
    fun `a warning cut short by a pause does not come back with Resume`() {
        ride()
        time.advance(16_000)
        assertEquals(NoticeKind.BLOCK_ALERT, now.kind)
        // The warning has no button, but a Pause tapped as it came still counts.
        assertTrue(tap(shown[shown.size - 2]))
        time.advance(10_000)
        tap(now)
        time.advance(500)
        assertEquals(NoticeKind.RIDING, now.kind)
        assertEquals("Block 1", now.text)
    }

    // ------------------------------------------------------------ the buttons

    @Test
    fun `Pause and Resume work out of the front, and a plain resume still does not`() {
        ride()
        time.advance(2_000)
        assertTrue(tap(now))
        assertEquals("paused", state)
        assertEquals(false, controller.resume()["done"])
        assertEquals("paused", state)
        val targets = trainer.targetsReceived.size
        assertTrue(tap(now))
        time.advance(1_000)
        assertEquals("running", state)
        assertEquals(targets + 1, trainer.targetsReceived.size)
    }

    @Test
    fun `a Resume pressed in the app just before leaving it still goes through`() {
        trainer.releaseDropsControl = true
        trainer.ackDelayMs = 500
        ride(leave = false)
        time.advance(2_000)
        controller.pause()
        assertEquals(true, controller.resume()["done"])
        val targets = trainer.targetsReceived.size
        controller.appLeftFront()
        time.advance(2_000)
        assertEquals("running", state)
        assertEquals(targets + 1, trainer.targetsReceived.size)
    }

    @Test
    fun `a button works once, and never after the state moved on`() {
        ride()
        time.advance(2_000)
        val pause = now
        assertTrue(tap(pause))
        assertFalse(tap(pause))
        val resume = now
        assertTrue(tap(resume))
        time.advance(1_000)
        // Riding again: both old buttons look right for some state, and neither does anything.
        assertFalse(tap(pause))
        assertFalse(tap(resume))
        assertEquals("running", state)
        tap(now)
        assertFalse(tap(resume))
        assertEquals("paused", state)
    }

    @Test
    fun `a button does only what it says`() {
        ride()
        assertFalse(tap(now, NoticeAction.RESUME))
        assertFalse(tap(now, NoticeAction.OPEN))
        assertEquals("running", state)
    }

    @Test
    fun `a button of an earlier ride never controls a newer one`() {
        ride()
        time.advance(2_000)
        val oldPause = now
        tap(oldPause)
        val oldResume = now
        controller.end()
        assertFalse(tap(oldResume))

        controller.appCameToFront()
        val second = ride()
        time.advance(2_000)
        assertNotEquals(oldPause.rideId, second)
        assertFalse(tap(oldPause))
        assertEquals("running", state)
        tap(now)
        assertFalse(tap(oldResume))
        // Nor with the new ride's id, as if only the id had been checked.
        assertFalse(controller.noticeAction(second, oldResume.moment, NoticeAction.RESUME))
        assertEquals("paused", state)
    }

    @Test
    fun `out of the front a button needs the background to run the ride`() {
        val id = ride()
        time.advance(2_000)
        tap(now)
        controller.backgroundStopped(id)
        assertFalse(tap(now))
        assertEquals("paused", state)
        controller.appCameToFront()
        assertTrue(tap(now))
    }

    @Test
    fun `a tap is written to the recording, valid or not`() {
        val id = ride()
        val pause = now
        tap(pause)
        tap(pause)
        controller.end()
        assertEquals(
            listOf("action=PAUSE valid=true", "action=PAUSE valid=false"),
            assertNotNull(store.read(id)).events.filter { it.type == "notice_action" }.map { it.detail },
        )
    }

    // ---------------------------------------------------------------- the end

    @Test
    fun `a workout that ends out of the front says so before the ride is let go`() {
        val id = ride()
        time.advance(91_000)
        assertEquals("none", state)
        assertEquals(listOf("completed", "let go"), calls.takeLast(2))
        val notice = assertNotNull(completed.single())
        assertEquals(id, notice.rideId)
        assertEquals("Workout complete", notice.title)
        val average = assertNotNull(store.read(id)).rows.mapNotNull { it.powerW }.average()
        assertEquals("Sweet Spot · 1:30 · ${Math.round(average)} W average. Saved in Completed.", notice.text)

        controller.appCameToFront()
        assertNull(completed.last())
        assertFalse(tap(now))
    }

    @Test
    fun `an end in front, End and Discard say nothing`() {
        ride(leave = false)
        time.advance(91_000)
        ride()
        controller.end()
        controller.appCameToFront()
        ride()
        controller.discard()
        assertTrue(completed.filterNotNull().isEmpty())
    }

    @Test
    fun `an hour is written as in the app`() {
        val long = mapOf("mode" to "plan", "steps" to listOf(mapOf("start" to 0, "duration" to 3_960, "watts" to 150, "block" to 0)))
        ride(long)
        time.advance(3_961_000)
        assertTrue(assertNotNull(completed.single()).text.startsWith("Planned workout · 1:06:00 · "))
    }

    @Test
    fun `a simulated ride has no notification`() {
        val simulated = Controller(engine, store, time, "simulated")
        simulated.background = controller.background
        simulated.start(plan)
        time.advance(91_000)
        assertTrue(shown.isEmpty())
    }

    // ------------------------------------------------------------- the request

    @Test
    fun `a free ride's first target keeps its texts without a title, and they are checked too`() {
        assertFailsWith<BadRequest> {
            controller.start(mapOf("mode" to "free", "target" to mapOf("watts" to 170, "texts" to "Tempo")))
        }
        ride(free - "texts")
        assertEquals("Free ride", now.title)
        assertEquals("Tempo · 170 W", now.text)
    }

    @Test
    fun `texts that do not fit the ride are refused, and a long one is cut`() {
        val one = mapOf("title" to "Sweet Spot", "steps" to listOf(step("Block 1")))
        assertFailsWith<BadRequest> { controller.start(plan + ("texts" to one)) }
        assertFailsWith<BadRequest> { controller.start(plan + ("texts" to mapOf("title" to 4))) }
        assertFailsWith<BadRequest> { controller.start(free + ("texts" to emptyMap<String, Any?>())) }
        assertEquals("none", state)

        val long = "a" + "\uD83D\uDEB4".repeat(150)
        ride(free + ("texts" to mapOf("title" to long)))
        assertEquals(199, now.title.length)
        assertTrue(now.title.last().isLowSurrogate())
    }
}
