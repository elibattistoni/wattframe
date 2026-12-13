package org.wattframe.engine.devices

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.wattframe.engine.VirtualTime

class DeviceSearchTest {

    /** The phone as a test sets it: permission, Bluetooth, and a scanner that records its use. */
    private class FakePlatform : SearchPlatform {
        var permission = NearbyPermission.NOT_ASKED
        var radio = Radio.ON
        var permissionRequests = 0
        var scanStarts = 0
        var scanStops = 0
        var listener: ScanListener? = null
        var startFails: Int? = null

        /** Runs inside [startScan], before it answers: what changes on the phone meanwhile. */
        var duringStart: (() -> Unit)? = null

        override fun permission() = permission

        override fun radio() = radio

        override fun requestPermission() {
            permissionRequests++
        }

        override fun startScan(listener: ScanListener): Int? {
            scanStarts++
            duringStart?.invoke()
            startFails?.let { return it }
            this.listener = listener
            return null
        }

        override fun stopScan() {
            scanStops++
            listener = null
        }

        val scanning get() = listener != null

        /** A device advertises, as the scanner would report it. */
        fun advertise(address: String, name: String?, vararg services: Int) {
            listener?.found(Advertisement(address, name, services.map { Services.fullUuid(it) }))
        }
    }

    private val time = VirtualTime()
    private val platform = FakePlatform()
    private val changes = ArrayList<SearchState>()
    private val search = DeviceSearch(time, time, platform).also { it.onChange = { s -> changes.add(s) } }

    private fun granted(): DeviceSearch {
        platform.permission = NearbyPermission.GRANTED
        return search
    }

    private val trainer = "C4:7C:8D:6A:4F:2A"
    private val strap = "E1:22:33:44:91:C0"
    private val cadence = "D0:11:22:33:77:D1"

    @Test
    fun `nothing asks for the permission or searches until the rider starts a search`() {
        search.state()
        search.appLeftFront()
        search.appCameToFront()
        search.bluetoothChanged()
        assertEquals(0, platform.permissionRequests)
        assertEquals(0, platform.scanStarts)
        assertEquals(SearchStatus.IDLE, search.state().status)
        assertEquals(NearbyPermission.NOT_ASKED, search.state().permission)
    }

    @Test
    fun `the first start asks for the permission and searches once it is given`() {
        assertEquals(SearchStatus.ASKING, search.start().status)
        assertEquals(1, platform.permissionRequests)
        assertEquals(0, platform.scanStarts)

        platform.permission = NearbyPermission.GRANTED
        val after = search.permissionAnswered()
        assertEquals(SearchStatus.SEARCHING, after.status)
        assertEquals(NearbyPermission.GRANTED, after.permission)
        assertTrue(platform.scanning)
    }

    @Test
    fun `a start while the dialog is open does not ask again`() {
        search.start()
        search.start()
        assertEquals(1, platform.permissionRequests)
    }

    @Test
    fun `a refusal shows that the permission is needed, and Add never asks again`() {
        search.start()
        platform.permission = NearbyPermission.REFUSED
        assertEquals(SearchStatus.NEEDS_PERMISSION, search.permissionAnswered().status)

        assertEquals(SearchStatus.NEEDS_PERMISSION, search.start().status)
        assertEquals(1, platform.permissionRequests)
        assertEquals(0, platform.scanStarts)
    }

    @Test
    fun `a dialog that returns no answer holds this search without asking again`() {
        search.start()
        // Android answered without a decision: the permission is still not asked.
        assertEquals(SearchStatus.NEEDS_PERMISSION, search.permissionAnswered().status)
        search.appLeftFront()
        search.appCameToFront()
        search.state()
        assertEquals(1, platform.permissionRequests)
    }

    @Test
    fun `a new search after a dialog that returned no answer asks again, since Android was never told no`() {
        search.start()
        search.permissionAnswered()
        search.stop()
        assertEquals(SearchStatus.ASKING, search.start().status)
        assertEquals(2, platform.permissionRequests)
    }

    @Test
    fun `a permission given in settings starts the search on return to the front`() {
        platform.permission = NearbyPermission.REFUSED
        search.start()
        search.appLeftFront()
        platform.permission = NearbyPermission.GRANTED
        assertEquals(SearchStatus.SEARCHING, search.appCameToFront().status)
        assertTrue(platform.scanning)
    }

    @Test
    fun `after Not now, a permission given in settings starts nothing`() {
        platform.permission = NearbyPermission.REFUSED
        search.start()
        search.stop()
        platform.permission = NearbyPermission.GRANTED
        val back = search.appCameToFront()
        assertEquals(SearchStatus.IDLE, back.status)
        assertEquals(NearbyPermission.GRANTED, back.permission)
        assertEquals(0, platform.scanStarts)
    }

    @Test
    fun `Bluetooth off holds the search, and turning it on starts it`() {
        platform.radio = Radio.OFF
        val off = granted().start()
        assertEquals(SearchStatus.BLUETOOTH_OFF, off.status)
        assertEquals(Radio.OFF, off.bluetooth)
        assertEquals(0, platform.scanStarts)

        platform.radio = Radio.ON
        assertEquals(SearchStatus.SEARCHING, search.bluetoothChanged().status)
        assertTrue(platform.scanning)
    }

    @Test
    fun `Bluetooth turned off during a search stops the radio and clears the list`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        platform.radio = Radio.OFF
        val off = search.bluetoothChanged()
        assertEquals(SearchStatus.BLUETOOTH_OFF, off.status)
        assertEquals(emptyList(), off.devices)
        assertEquals(false, platform.scanning)
    }

    @Test
    fun `a phone without Bluetooth Low Energy says so and does not keep trying`() {
        platform.radio = Radio.UNAVAILABLE
        assertEquals(SearchStatus.UNAVAILABLE, granted().start().status)
        assertEquals(0, platform.scanStarts)
        platform.radio = Radio.ON
        assertEquals(SearchStatus.UNAVAILABLE, search.bluetoothChanged().status)
        assertEquals(0, platform.scanStarts)
    }

    @Test
    fun `the permission is checked before Bluetooth, so turning Bluetooth on is never asked without it`() {
        platform.radio = Radio.OFF
        assertEquals(SearchStatus.ASKING, search.start().status)
        platform.permission = NearbyPermission.GRANTED
        assertEquals(SearchStatus.BLUETOOTH_OFF, search.permissionAnswered().status)
    }

    @Test
    fun `a device is listed once, however often it advertises`() {
        granted().start()
        repeat(20) { platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE) }
        val devices = search.state().devices
        assertEquals(1, devices.size)
        assertEquals(FoundDevice(trainer, "KICKR CORE 4F2A", listOf(DeviceKind.TRAINER)), devices[0])
    }

    @Test
    fun `repeated advertisements send no new state`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        val before = changes.size
        repeat(20) { platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE) }
        assertEquals(before, changes.size)
    }

    @Test
    fun `devices are listed in the order found, each with its kind`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        platform.advertise(strap, "HRM-Pro 91C0", Services.HEART_RATE)
        platform.advertise(cadence, null, Services.CYCLING_SPEED_CADENCE)
        val devices = search.state().devices
        assertEquals(listOf(trainer, strap, cadence), devices.map { it.id })
        assertEquals(
            listOf(listOf(DeviceKind.TRAINER), listOf(DeviceKind.HEART_RATE), listOf(DeviceKind.CADENCE)),
            devices.map { it.kinds },
        )
        assertNull(devices[2].name)
    }

    @Test
    fun `a device that offers nothing WattFrame uses is never listed`() {
        granted().start()
        platform.advertise("AA:BB:CC:DD:EE:FF", "Headphones", 0x110B)
        platform.listener?.found(Advertisement("AA:BB:CC:DD:EE:F0", "Vendor", listOf("6e400001-b5a3-f393-e0a9-e50e24dcca9e")))
        assertEquals(emptyList(), search.state().devices)
    }

    @Test
    fun `a name or a service heard later completes the entry, and silence keeps what was said`() {
        granted().start()
        platform.advertise(trainer, null, Services.FITNESS_MACHINE)
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.HEART_RATE)
        platform.advertise(trainer, null, Services.FITNESS_MACHINE)
        assertEquals(
            FoundDevice(trainer, "KICKR CORE 4F2A", listOf(DeviceKind.TRAINER, DeviceKind.HEART_RATE)),
            search.state().devices.single(),
        )
    }

    @Test
    fun `an address that is not a Bluetooth address is ignored`() {
        granted().start()
        platform.advertise("not an address", "X", Services.HEART_RATE)
        platform.advertise("c4:7c:8d:6a:4f:2a", "lower case", Services.HEART_RATE)
        assertEquals(listOf(trainer), search.state().devices.map { it.id })
    }

    @Test
    fun `names lose control characters and are cut to one line`() {
        assertEquals("KICKR", DeviceSearch.cleanName(" KICKR\u0000\n "))
        assertNull(DeviceSearch.cleanName("\u0001  "))
        assertNull(DeviceSearch.cleanName(null))
        assertEquals(DeviceSearch.MAX_NAME_LENGTH, DeviceSearch.cleanName("x".repeat(200))!!.length)
    }

    @Test
    fun `the list stops growing at its limit`() {
        granted().start()
        repeat(DeviceSearch.MAX_DEVICES + 10) { i ->
            platform.advertise("AA:BB:CC:DD:%02X:%02X".format(i / 256, i % 256), null, Services.HEART_RATE)
        }
        assertEquals(DeviceSearch.MAX_DEVICES, search.state().devices.size)
    }

    @Test
    fun `the search stops by itself after its time and keeps what it found`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        time.advance(DeviceSearch.DEFAULT_DURATION_MS - 1)
        assertTrue(platform.scanning)
        time.advance(1)
        val done = search.state()
        assertEquals(SearchStatus.FINISHED, done.status)
        assertEquals(false, platform.scanning)
        assertEquals(1, done.devices.size)
        assertEquals(done, changes.last())
    }

    @Test
    fun `after the time runs out nothing starts the radio again by itself`() {
        granted().start()
        time.advance(DeviceSearch.DEFAULT_DURATION_MS)
        search.appLeftFront()
        search.appCameToFront()
        search.bluetoothChanged()
        assertEquals(1, platform.scanStarts)
        assertEquals(SearchStatus.FINISHED, search.state().status)
    }

    @Test
    fun `closing the search stops the radio and clears the list`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        val closed = search.stop()
        assertEquals(SearchStatus.IDLE, closed.status)
        assertEquals(emptyList(), closed.devices)
        assertEquals(false, platform.scanning)
        assertEquals(1, platform.scanStops)
    }

    @Test
    fun `an advertisement from a stopped scan is ignored`() {
        granted().start()
        val old = platform.listener!!
        search.stop()
        old.found(Advertisement(trainer, "late", listOf(Services.fullUuid(Services.FITNESS_MACHINE))))
        granted().start()
        old.found(Advertisement(trainer, "late", listOf(Services.fullUuid(Services.FITNESS_MACHINE))))
        assertEquals(emptyList(), search.state().devices)
    }

    @Test
    fun `a closed search does not end later on its old timer`() {
        granted().start()
        time.advance(20_000)
        search.stop()
        search.start()
        time.advance(15_000)
        assertEquals(SearchStatus.SEARCHING, search.state().status)
        time.advance(15_000)
        assertEquals(SearchStatus.FINISHED, search.state().status)
    }

    @Test
    fun `leaving the front rests the radio, and the time starts again on return`() {
        granted().start()
        time.advance(25_000)
        search.appLeftFront()
        assertEquals(false, platform.scanning)
        assertEquals(SearchStatus.SEARCHING, search.state().status)
        time.advance(60_000)
        search.appCameToFront()
        assertTrue(platform.scanning)
        time.advance(DeviceSearch.DEFAULT_DURATION_MS - 1)
        assertEquals(SearchStatus.SEARCHING, search.state().status)
        time.advance(1)
        assertEquals(SearchStatus.FINISHED, search.state().status)
    }

    @Test
    fun `Bluetooth turned on while the app is away waits for the front`() {
        platform.radio = Radio.OFF
        granted().start()
        search.appLeftFront()
        platform.radio = Radio.ON
        search.bluetoothChanged()
        assertEquals(0, platform.scanStarts)
        search.appCameToFront()
        assertEquals(1, platform.scanStarts)
    }

    @Test
    fun `a sixth start within 30 seconds waits until Android allows it`() {
        granted()
        repeat(ScanQuota.MAX_STARTS_PER_WINDOW) {
            search.start()
            time.advance(1_000)
        }
        assertEquals(5, platform.scanStarts)
        val sixth = search.start()
        assertEquals(SearchStatus.SEARCHING, sixth.status)
        assertEquals(5, platform.scanStarts)
        // The first started at 0 s; the window ends at 30 s, plus a margin.
        time.advance(25_000 - 1 + 500)
        assertEquals(5, platform.scanStarts)
        time.advance(1)
        assertEquals(6, platform.scanStarts)
        assertTrue(platform.scanning)
    }

    @Test
    fun `a search made again with a new activity still keeps under the limit`() {
        granted()
        val quota = ScanQuota()
        val first = DeviceSearch(time, time, platform, quota = quota)
        repeat(5) {
            first.start()
            first.stop()
        }
        val second = DeviceSearch(time, time, platform, quota = quota)
        assertEquals(SearchStatus.SEARCHING, second.start().status)
        assertEquals(5, platform.scanStarts)
        time.advance(30_500)
        assertEquals(6, platform.scanStarts)
    }

    @Test
    fun `a waiting start is dropped when the rider closes the search`() {
        granted()
        repeat(6) { search.start() }
        search.stop()
        time.advance(60_000)
        assertEquals(5, platform.scanStarts)
    }

    @Test
    fun `a scan Android refuses ends the search with the reason and clears the list`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        platform.listener!!.failed(ScanFailure.OUT_OF_RESOURCES)
        val failed = search.state()
        assertEquals(SearchStatus.FAILED, failed.status)
        assertEquals("out_of_resources", failed.failure)
        assertEquals(emptyList(), failed.devices)
        assertEquals(false, platform.scanning)
    }

    @Test
    fun `Bluetooth turned off while the scan starts holds the search, and turning it on starts it`() {
        platform.duringStart = { platform.radio = Radio.OFF }
        platform.startFails = ScanFailure.NO_SCANNER
        assertEquals(SearchStatus.BLUETOOTH_OFF, granted().start().status)
        platform.duringStart = null
        platform.startFails = null
        platform.radio = Radio.ON
        assertEquals(SearchStatus.SEARCHING, search.bluetoothChanged().status)
        assertTrue(platform.scanning)
    }

    @Test
    fun `a scan that fails because Bluetooth went off holds the search instead of ending it`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE)
        platform.radio = Radio.OFF
        platform.listener!!.failed(ScanFailure.INTERNAL_ERROR)
        val off = search.state()
        assertEquals(SearchStatus.BLUETOOTH_OFF, off.status)
        assertNull(off.failure)
        assertEquals(emptyList(), off.devices)
    }

    @Test
    fun `a permission lost while the scan starts shows that it is needed`() {
        platform.duringStart = { platform.permission = NearbyPermission.REFUSED }
        platform.startFails = ScanFailure.NO_SCANNER
        assertEquals(SearchStatus.NEEDS_PERMISSION, granted().start().status)
    }

    @Test
    fun `reading the state acts on a permission given or Bluetooth turned off`() {
        platform.permission = NearbyPermission.REFUSED
        search.start()
        platform.permission = NearbyPermission.GRANTED
        val read = search.state()
        assertEquals(NearbyPermission.GRANTED, read.permission)
        assertEquals(SearchStatus.SEARCHING, read.status)
        assertTrue(platform.scanning)

        platform.radio = Radio.OFF
        val off = search.state()
        assertEquals(Radio.OFF, off.bluetooth)
        assertEquals(SearchStatus.BLUETOOTH_OFF, off.status)
        assertEquals(false, platform.scanning)
    }

    @Test
    fun `reading the state never asks and never restarts an ended search`() {
        search.start()
        search.state()
        assertEquals(1, platform.permissionRequests)
        assertEquals(SearchStatus.ASKING, search.state().status)

        platform.permission = NearbyPermission.GRANTED
        search.permissionAnswered()
        time.advance(DeviceSearch.DEFAULT_DURATION_MS)
        assertEquals(SearchStatus.FINISHED, search.state().status)
        search.stop()
        assertEquals(SearchStatus.IDLE, search.state().status)
        assertEquals(1, platform.scanStarts)
    }

    @Test
    fun `a scan that cannot start ends the search with the reason`() {
        platform.startFails = ScanFailure.NO_SCANNER
        val failed = granted().start()
        assertEquals(SearchStatus.FAILED, failed.status)
        assertEquals("no_scanner", failed.failure)
    }

    @Test
    fun `already started is not a failure`() {
        granted().start()
        platform.listener!!.failed(ScanFailure.ALREADY_STARTED)
        assertEquals(SearchStatus.SEARCHING, search.state().status)
    }

    @Test
    fun `a new start after a failure clears it`() {
        granted().start()
        platform.listener!!.failed(ScanFailure.INTERNAL_ERROR)
        val again = search.start()
        assertEquals(SearchStatus.SEARCHING, again.status)
        assertNull(again.failure)
    }

    @Test
    fun `a permission taken back in settings shows that it is needed on return`() {
        granted().start()
        search.appLeftFront()
        platform.permission = NearbyPermission.REFUSED
        val back = search.appCameToFront()
        assertEquals(SearchStatus.NEEDS_PERMISSION, back.status)
        assertEquals(1, platform.scanStarts)
    }

    @Test
    fun `every change has a higher version, and no change keeps it`() {
        val first = search.state()
        val same = search.state()
        assertEquals(first.version, same.version)
        val started = granted().start()
        assertTrue(started.version > first.version)
        assertEquals(changes.map { it.version }, changes.map { it.version }.sorted().distinct())
    }

    @Test
    fun `the state as the interface reads it`() {
        granted().start()
        platform.advertise(trainer, "KICKR CORE 4F2A", Services.FITNESS_MACHINE, Services.HEART_RATE)
        val map = search.state().toMap()
        assertEquals("granted", map["permission"])
        assertEquals("on", map["bluetooth"])
        assertEquals("searching", map["status"])
        assertNull(map["failure"])
        assertEquals(
            listOf(mapOf("id" to trainer, "name" to "KICKR CORE 4F2A", "kinds" to listOf("trainer", "heart_rate"))),
            map["devices"],
        )
    }
}
