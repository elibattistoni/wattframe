package org.wattframe.engine

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class StepTest {

    @Test
    fun `a steady step has one target`() {
        val step = Step(60_000, 150, 150)
        assertEquals(150, step.targetAt(-5))
        assertEquals(150, step.targetAt(0))
        assertEquals(150, step.targetAt(30_000))
        assertEquals(150, step.targetAt(90_000))
    }

    @Test
    fun `a ramp goes in a straight line and stops at its ends`() {
        val up = Step(10_000, 100, 200)
        assertEquals(100, up.targetAt(-1))
        assertEquals(100, up.targetAt(0))
        assertEquals(125, up.targetAt(2_500))
        assertEquals(150, up.targetAt(5_000))
        assertEquals(200, up.targetAt(10_000))
        assertEquals(200, up.targetAt(99_000))

        val down = Step(10_000, 160, 90)
        assertEquals(160, down.targetAt(0))
        assertEquals(125, down.targetAt(5_000))
        assertEquals(90, down.targetAt(10_000))
    }

    @Test
    fun `a ride's steps are checked before it starts`() {
        assertNotNull(RideSetup(RideMode.PLAN, emptyList()).problem())
        assertNotNull(RideSetup(RideMode.PLAN, listOf(Step(0, 100, 100))).problem())
        assertNotNull(RideSetup(RideMode.PLAN, listOf(Step(60_000, 100, 2_001))).problem())
        assertNotNull(RideSetup(RideMode.PLAN, listOf(Step(60_000, -1, 100))).problem())
        assertNull(RideSetup(RideMode.PLAN, listOf(Step(60_000, 100, 100), Step(30_000, 100, 180))).problem())
        // Each duration is fine, but together they are more than a number can hold.
        assertNotNull(RideSetup(RideMode.PLAN, listOf(Step(Long.MAX_VALUE, 100, 100), Step(1, 100, 100))).problem())

        // A free ride starts with one step; a steady one needs no duration, a ramp does.
        assertNull(RideSetup(RideMode.FREE, listOf(Step(0, 150, 150))).problem())
        assertNull(RideSetup(RideMode.FREE, listOf(Step(600_000, 92, 154))).problem())
        assertNotNull(RideSetup(RideMode.FREE, listOf(Step(0, 92, 154))).problem())
        assertNotNull(RideSetup(RideMode.FREE, listOf(Step(0, 150, 150), Step(0, 160, 160))).problem())
    }
}
