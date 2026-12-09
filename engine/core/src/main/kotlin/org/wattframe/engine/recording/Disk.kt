package org.wattframe.engine.recording

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes

/**
 * The file operations of the recording, in one place.
 *
 * None of them follows a symbolic link. Only this code writes in the sessions folder, so a
 * link there was put by something else, and it would lead out of the folder: it is read as
 * an unreadable file, never written through, and removed itself, never what it points to.
 */
internal object Disk {
    private val NO_LINKS = LinkOption.NOFOLLOW_LINKS

    fun isDirectory(file: File): Boolean = Files.isDirectory(file.toPath(), NO_LINKS)

    fun isFile(file: File): Boolean = Files.isRegularFile(file.toPath(), NO_LINKS)

    /**
     * The text of [file], or null if there is nothing by that name. Throws if something is
     * there but cannot be read, or is not a plain file (a folder, a link).
     */
    fun readText(file: File): String? {
        val path = file.toPath()
        val attributes = try {
            Files.readAttributes(path, BasicFileAttributes::class.java, NO_LINKS)
        } catch (e: NoSuchFileException) {
            return null
        }
        if (!attributes.isRegularFile) throw IOException("${file.name} is not a plain file")
        return Files.newInputStream(path, StandardOpenOption.READ, NO_LINKS).use {
            String(it.readBytes(), Charsets.UTF_8)
        }
    }

    /** Opens a new file to append to. Fails if anything is there by that name, a link too. */
    fun openNew(file: File): FileChannel = FileChannel.open(
        file.toPath(), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, StandardOpenOption.APPEND, NO_LINKS,
    )

    /**
     * Writes a small file in one piece: the text goes to a temporary file, is put on the
     * disk, and that file is renamed; then the folder is synced. A reader sees all of the
     * file or none of it, also after a power cut.
     */
    fun writeWhole(file: File, text: String) {
        val tmp = File(file.parentFile, file.name + ".tmp")
        // A file left there is removed (a link or a hard link: the name only, never what it
        // leads to), and a new one is made: nothing that was there is ever written into.
        Files.deleteIfExists(tmp.toPath())
        FileChannel.open(
            tmp.toPath(), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, NO_LINKS,
        ).use { channel ->
            val bytes = ByteBuffer.wrap(text.toByteArray(Charsets.UTF_8))
            while (bytes.hasRemaining()) channel.write(bytes)
            channel.force(true)
        }
        Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
        syncDirectory(file.parentFile)
    }

    /** The start of the name a ride's folder gets while it is removed. Never a ride's id. */
    const val REMOVING_PREFIX = ".removing-"

    /**
     * Removes a ride's folder so that it is never seen half removed: it is first renamed to
     * a hidden name in the same folder ([REMOVING_PREFIX]), in one step, and then emptied.
     * If the rename fails, nothing was touched and this throws. If emptying it fails, the ride
     * is gone all the same and this returns: what is left is removed by [removeLeftovers].
     */
    fun removeRide(dir: File) {
        val parent = dir.absoluteFile.parentFile
        // A name of its own: a leftover of an earlier removal of a ride with the same id stays
        // where it is and never blocks this one.
        var hidden = File(parent, REMOVING_PREFIX + dir.name)
        var attempt = 1
        while (Files.exists(hidden.toPath(), NO_LINKS)) hidden = File(parent, "$REMOVING_PREFIX${dir.name}-${++attempt}")
        Files.move(dir.toPath(), hidden.toPath(), StandardCopyOption.ATOMIC_MOVE)
        syncDirectory(parent)
        try {
            deleteTree(hidden)
            syncDirectory(parent)
        } catch (e: IOException) {
            // Hidden already; tried again at the next start of a ride.
        }
    }

    /** Removes what is left of rides whose removal stopped halfway (see [removeRide]). Best effort. */
    fun removeLeftovers(root: File) {
        val leftovers = root.listFiles { file -> file.name.startsWith(REMOVING_PREFIX) } ?: return
        for (leftover in leftovers) {
            try {
                deleteTree(leftover)
            } catch (e: IOException) {
                // Tried again at the next start of a ride.
            }
        }
    }

    /**
     * Removes [dir] and everything in it. A link inside is removed itself; what it points to
     * is not touched. Nothing happens if [dir] is not there.
     */
    fun deleteTree(dir: File) {
        val start = dir.toPath()
        if (!Files.exists(start, NO_LINKS)) return
        // Without FOLLOW_LINKS the walk reports a link as a file and never enters it.
        Files.walkFileTree(start, object : SimpleFileVisitor<Path>() {
            override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                Files.delete(file)
                return FileVisitResult.CONTINUE
            }

            override fun visitFileFailed(file: Path, exc: IOException): FileVisitResult = throw exc

            override fun postVisitDirectory(dir: Path, exc: IOException?): FileVisitResult {
                if (exc != null) throw exc
                Files.delete(dir)
                return FileVisitResult.CONTINUE
            }
        })
    }

    /**
     * Asks the system to put the list of names in [dir] on the disk, so that a file created,
     * renamed or removed there survives a power cut. Syncing a file does not do that for its
     * name: on Linux (and Android) the folder must be synced too.
     *
     * Best effort: a system that cannot open a folder this way is not an error, because the
     * data itself is already on the disk.
     */
    fun syncDirectory(dir: File) {
        try {
            FileChannel.open(dir.toPath(), StandardOpenOption.READ).use { it.force(true) }
        } catch (e: IOException) {
            // Nothing more can be done; what was written is already on the disk.
        }
    }
}
