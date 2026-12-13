package org.wattframe.engine.devices

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ServicesTest {

    @Test
    fun `a service on the Bluetooth base UUID reads as its 16-bit number, in any case`() {
        assertEquals(0x1826, Services.shortUuid("00001826-0000-1000-8000-00805f9b34fb"))
        assertEquals(0x180D, Services.shortUuid("0000180D-0000-1000-8000-00805F9B34FB"))
    }

    @Test
    fun `a vendor's own service or a malformed text has no 16-bit number`() {
        assertNull(Services.shortUuid("6e400001-b5a3-f393-e0a9-e50e24dcca9e"))
        assertNull(Services.shortUuid("00011826-0000-1000-8000-00805f9b34fb"))
        assertNull(Services.shortUuid("0000zz26-0000-1000-8000-00805f9b34fb"))
        assertNull(Services.shortUuid("1826"))
        assertNull(Services.shortUuid(""))
    }

    @Test
    fun `a full UUID written from a 16-bit number reads back as it`() {
        for (short in Services.searched) assertEquals(short, Services.shortUuid(Services.fullUuid(short)))
        assertEquals("00001816-0000-1000-8000-00805f9b34fb", Services.fullUuid(Services.CYCLING_SPEED_CADENCE))
    }

    @Test
    fun `a device's kinds come from its services, trainer first`() {
        val all = listOf(0x1816, 0x180D, 0x1826, 0x180F).map { Services.fullUuid(it) }
        assertEquals(listOf(DeviceKind.TRAINER, DeviceKind.HEART_RATE, DeviceKind.CADENCE), Services.kindsOf(all))
        assertEquals(emptyList(), Services.kindsOf(listOf(Services.fullUuid(0x180F))))
        assertEquals(emptyList(), Services.kindsOf(emptyList()))
    }
}
