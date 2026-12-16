package org.wattframe.engine.ftms

import kotlin.math.roundToInt
import org.wattframe.engine.ble.GattId

/**
 * The parts of the Bluetooth Fitness Machine Service (FTMS) that WattFrame uses: the standard
 * a smart trainer follows to report power and cadence and to take a target power (ERG).
 * Numbers and layouts are the FTMS specification's (v1.0); all values are little-endian.
 */
object Ftms {
    const val SERVICE = 0x1826

    /** What the trainer can do: two 32-bit fields, its features and the targets it takes. Read once. */
    val FEATURE = GattId(SERVICE, 0x2ACC)

    /** Power, cadence and more, sent about once a second (notifications). */
    val INDOOR_BIKE_DATA = GattId(SERVICE, 0x2AD2)

    /** The lowest and highest target power, and the step between targets. Read once. */
    val SUPPORTED_POWER_RANGE = GattId(SERVICE, 0x2AD8)

    /** Where requests are written; each is answered by an indication on the same characteristic. */
    val CONTROL_POINT = GattId(SERVICE, 0x2AD9)

    /** What happened to the trainer (reset, control lost…), sent by itself (notifications). Optional. */
    val MACHINE_STATUS = GattId(SERVICE, 0x2ADA)

    // Control point requests.
    const val OP_REQUEST_CONTROL = 0x00
    const val OP_RESET = 0x01
    const val OP_SET_TARGET_POWER = 0x05
    const val OP_SET_SIMULATION = 0x11

    /** The first byte of every answer on the control point: 0x80, the request's op code, the result. */
    const val OP_RESPONSE = 0x80

    // Results of a control point request.
    const val RESULT_SUCCESS = 0x01
    const val RESULT_NOT_SUPPORTED = 0x02
    const val RESULT_INVALID_PARAMETER = 0x03
    const val RESULT_FAILED = 0x04
    const val RESULT_CONTROL_NOT_PERMITTED = 0x05

    // Machine status op codes (first byte).
    const val STATUS_RESET = 0x01
    const val STATUS_CONTROL_LOST = 0xFF

    /** Bit 3 of the target setting features: the trainer takes a target power. */
    private const val TARGET_POWER_BIT = 1L shl 3

    /** Bit 13 of the target setting features: the trainer simulates a road (wind, slope, rolling resistance). */
    private const val SIMULATION_BIT = 1L shl 13

    /** Bit 1 of the machine features: the trainer measures cadence ("Cadence Supported"). */
    private const val CADENCE_BIT = 1L shl 1

    /** What the trainer says it can do (Fitness Machine Feature). */
    data class Features(val machine: Long, val targets: Long) {
        val takesTargetPower: Boolean get() = targets and TARGET_POWER_BIT != 0L
        val takesSimulation: Boolean get() = targets and SIMULATION_BIT != 0L
        val measuresCadence: Boolean get() = machine and CADENCE_BIT != 0L
    }

    /**
     * The target powers the trainer takes: from [minW] to [maxW] watts, in steps of [stepW]
     * from [minW].
     */
    data class PowerRange(val minW: Int, val maxW: Int, val stepW: Int) {
        /** The target the trainer can take that is nearest to [watts]. */
        fun fit(watts: Int): Int {
            val inside = watts.coerceIn(minW, maxW)
            val steps = ((inside - minW).toDouble() / stepW).roundToInt()
            val onStep = minW + steps * stepW
            // A maximum that is not on a step: the nearest step below it.
            return if (onStep > maxW) onStep - stepW else onStep
        }
    }

    /**
     * One Indoor Bike Data packet: only what WattFrame uses. A value the packet does not
     * carry is null, never 0. [moreData] says that the trainer split one reading over several
     * packets and more of it follows.
     */
    data class BikeData(val moreData: Boolean, val powerW: Int?, val cadenceRpm: Double?)

    /** An answer on the control point: to which request ([requestOp]) and the [result]. */
    data class ControlResponse(val requestOp: Int, val result: Int)

    // ------------------------------------------------------------ reading

    fun features(value: ByteArray): Features? {
        if (value.size < 8) return null
        return Features(u32(value, 0), u32(value, 4))
    }

    /** Null if the packet is short or makes no sense (a minimum above the maximum). */
    fun powerRange(value: ByteArray): PowerRange? {
        if (value.size < 6) return null
        val min = s16(value, 0)
        val max = s16(value, 2)
        val step = u16(value, 4)
        if (min > max) return null
        // A step of 0 is not one: any whole watt then.
        return PowerRange(min, max, step.coerceAtLeast(1))
    }

    /**
     * Reads an Indoor Bike Data packet. The flags (first 16 bits) say which fields follow, in
     * a fixed order; only the fields up to the power are read. Null if a field the flags
     * announce does not fit: such a packet is not used at all.
     */
    fun bikeData(value: ByteArray): BikeData? {
        if (value.size < 2) return null
        val flags = u16(value, 0)
        var at = 2
        var cadence: Double? = null
        var power: Int? = null
        val moreData = flags and 0x0001 != 0

        // Bit 0 ("more data") set means the instantaneous speed is NOT in this packet.
        if (!moreData) at += 2 // instantaneous speed
        if (flags and 0x0002 != 0) at += 2 // average speed
        if (flags and 0x0004 != 0) { // instantaneous cadence, in half rpm
            if (at + 2 > value.size) return null
            cadence = u16(value, at) / 2.0
            at += 2
        }
        if (flags and 0x0008 != 0) at += 2 // average cadence
        if (flags and 0x0010 != 0) at += 3 // total distance
        if (flags and 0x0020 != 0) at += 2 // resistance level
        if (flags and 0x0040 != 0) { // instantaneous power, watts
            if (at + 2 > value.size) return null
            power = s16(value, at)
            at += 2
        }
        if (at > value.size) return null
        return BikeData(moreData, power, cadence)
    }

    /** Null if [value] is not an answer (it must start with 0x80 and hold three bytes). */
    fun controlResponse(value: ByteArray): ControlResponse? {
        if (value.size < 3 || u8(value, 0) != OP_RESPONSE) return null
        return ControlResponse(u8(value, 1), u8(value, 2))
    }

    /** The op code of a Fitness Machine Status packet; null if empty. */
    fun machineStatus(value: ByteArray): Int? = if (value.isEmpty()) null else u8(value, 0)

    // ------------------------------------------------------------ writing

    fun requestControl(): ByteArray = byteArrayOf(OP_REQUEST_CONTROL.toByte())

    fun reset(): ByteArray = byteArrayOf(OP_RESET.toByte())

    /**
     * Set Indoor Bike Simulation Parameters, for a flat road without wind: the resistance then
     * follows the rider's speed instead of holding a power. Wind 0 (0.001 m/s) and slope 0
     * (0.01 %), both signed 16-bit; rolling resistance 0.004 (in 0.0001) and wind resistance
     * 0.51 kg/m (in 0.01), both unsigned 8-bit.
     */
    fun flatRoad(): ByteArray = byteArrayOf(OP_SET_SIMULATION.toByte(), 0, 0, 0, 0, 40, 51)

    /** Set Target Power: the watts as a signed 16-bit number. */
    fun setTargetPower(watts: Int): ByteArray {
        val w = watts.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
        return byteArrayOf(OP_SET_TARGET_POWER.toByte(), (w and 0xFF).toByte(), ((w shr 8) and 0xFF).toByte())
    }

    private fun u8(v: ByteArray, i: Int): Int = v[i].toInt() and 0xFF

    private fun u16(v: ByteArray, i: Int): Int = u8(v, i) or (u8(v, i + 1) shl 8)

    private fun s16(v: ByteArray, i: Int): Int = u16(v, i).toShort().toInt()

    private fun u32(v: ByteArray, i: Int): Long = u16(v, i).toLong() or (u16(v, i + 2).toLong() shl 16)
}
