package org.wattframe.engine.connections

import java.io.File
import org.wattframe.engine.recording.Disk
import org.wattframe.engine.recording.Format

/** The kinds of device the rider connects. */
enum class DeviceKind(val wire: String) {
    TRAINER("trainer"),
    HEART_RATE("heart_rate"),

    /** A cadence sensor (WF-20): used only for a trainer that sends no cadence. */
    CADENCE("cadence"),
    ;

    companion object {
        fun of(wire: String): DeviceKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** A device the rider chose: its Bluetooth address and the name it advertised, if any. */
data class Device(val id: String, val name: String?)

/** The devices the rider connected, at most one of each kind, kept across launches. */
data class Remembered(
    val trainer: Device? = null,
    val heartRate: Device? = null,
    val cadence: Device? = null,
) {
    operator fun get(kind: DeviceKind): Device? = when (kind) {
        DeviceKind.TRAINER -> trainer
        DeviceKind.HEART_RATE -> heartRate
        DeviceKind.CADENCE -> cadence
    }

    fun with(kind: DeviceKind, device: Device?): Remembered = when (kind) {
        DeviceKind.TRAINER -> copy(trainer = device)
        DeviceKind.HEART_RATE -> copy(heartRate = device)
        DeviceKind.CADENCE -> copy(cadence = device)
    }
}

/** Where the remembered devices are kept. */
interface DeviceMemory {
    /** What was kept; nothing if nothing was, or if it cannot be read. */
    fun read(): Remembered

    /** Keeps [remembered] in place of what was kept. Throws if it could not be written: the old stays. */
    fun write(remembered: Remembered)
}

/**
 * The remembered devices in one small file in the app's private folder, `devices.csv`:
 *
 * ```
 * kind,id,name
 * trainer,C4:7E:12:34:56:78,KICKR CORE 5A1B
 * heart_rate,F0:11:22:33:44:55,
 * cadence,D0:11:22:33:77:D1,
 * ```
 *
 * The name is the last field, escaped as in the recording, and empty when the device
 * advertised none. The file is written whole (a temporary file, synced, renamed), so it is
 * there whole or not at all. A file that cannot be read, or a line that is not one of these,
 * is read as nothing remembered: the rider connects again, and nothing is made up.
 */
class DeviceFile(private val file: File) : DeviceMemory {

    override fun read(): Remembered {
        val text = try {
            Disk.readText(file)
        } catch (e: Exception) {
            null
        } ?: return Remembered()
        val lines = text.split('\n')
        // The header, whole: a file cut off before its line feed holds nothing.
        if (lines.size < 2 || lines[0] != HEADER) return Remembered()
        var remembered = Remembered()
        // Only whole lines: the last one ends with a line feed.
        for (line in lines.subList(1, lines.size - 1)) {
            val parts = line.split(',', limit = 3)
            if (parts.size != 3) return Remembered()
            val kind = DeviceKind.of(parts[0]) ?: return Remembered()
            if (!isAddress(parts[1])) return Remembered()
            val name = try {
                Format.unescape(parts[2])
            } catch (e: Exception) {
                return Remembered()
            }
            remembered = remembered.with(kind, Device(parts[1], name.ifEmpty { null }))
        }
        return remembered
    }

    override fun write(remembered: Remembered) {
        val text = buildString {
            append(HEADER).append('\n')
            for (kind in DeviceKind.entries) {
                val device = remembered[kind] ?: continue
                append(kind.wire).append(',').append(device.id).append(',')
                append(Format.escape(device.name ?: "")).append('\n')
            }
        }
        file.parentFile?.mkdirs()
        Disk.writeWhole(file, text)
    }

    companion object {
        private const val HEADER = "kind,id,name"

        /** A Bluetooth address as Android gives it: six pairs of capital hex digits. */
        private val ADDRESS = Regex("[0-9A-F]{2}(:[0-9A-F]{2}){5}")

        fun isAddress(text: String): Boolean = ADDRESS.matches(text)
    }
}
