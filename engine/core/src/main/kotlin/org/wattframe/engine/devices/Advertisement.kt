package org.wattframe.engine.devices

/** What a found device can be for WattFrame, from the services it advertises. */
enum class DeviceKind(val wire: String) {
    TRAINER("trainer"),
    HEART_RATE("heart_rate"),
    CADENCE("cadence"),
}

/**
 * One advertisement heard during a search, as the phone's Bluetooth reports it.
 *
 * [serviceUuids] are the services the device says it offers, written as full UUIDs
 * (`0000180d-0000-1000-8000-00805f9b34fb`). Android merges the scan response into the
 * advertisement, so a service named in either is here.
 */
data class Advertisement(
    val address: String,
    val name: String?,
    val serviceUuids: List<String>,
)

/**
 * The Bluetooth services WattFrame searches for. Every other device is ignored, so the rider
 * never sees a phone, a watch or a pair of headphones in the list.
 */
object Services {
    /** Fitness Machine: a smart trainer that takes a target power (ERG). */
    const val FITNESS_MACHINE = 0x1826

    /** Heart Rate: a chest strap or an armband. */
    const val HEART_RATE = 0x180D

    /** Cycling Speed and Cadence: a cadence sensor. */
    const val CYCLING_SPEED_CADENCE = 0x1816

    /** The three, in the order a device's kinds are listed. */
    val searched: List<Int> = listOf(FITNESS_MACHINE, HEART_RATE, CYCLING_SPEED_CADENCE)

    /** A 16-bit service written as a full UUID on the Bluetooth base UUID. */
    fun fullUuid(short: Int): String = "0000%04x$BASE_SUFFIX".format(short)

    /**
     * The 16-bit number of a service written as a full UUID, or null if it is not on the
     * Bluetooth base UUID (a vendor's own service) or not a UUID at all.
     */
    fun shortUuid(uuid: String): Int? {
        val text = uuid.lowercase()
        if (text.length != 36 || !text.startsWith("0000") || !text.endsWith(BASE_SUFFIX)) return null
        return text.substring(4, 8).toIntOrNull(16)
    }

    /** What a device can be, from the services it advertises; empty if nothing WattFrame uses. */
    fun kindsOf(serviceUuids: List<String>): List<DeviceKind> {
        val shorts = serviceUuids.mapNotNullTo(HashSet()) { shortUuid(it) }
        val kinds = ArrayList<DeviceKind>(3)
        if (FITNESS_MACHINE in shorts) kinds.add(DeviceKind.TRAINER)
        if (HEART_RATE in shorts) kinds.add(DeviceKind.HEART_RATE)
        if (CYCLING_SPEED_CADENCE in shorts) kinds.add(DeviceKind.CADENCE)
        return kinds
    }

    private const val BASE_SUFFIX = "-0000-1000-8000-00805f9b34fb"
}
