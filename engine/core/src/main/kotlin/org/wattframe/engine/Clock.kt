package org.wattframe.engine

/** The time, passed in from outside so tests can move it by hand. */
interface Clock {
    /**
     * Milliseconds on a clock that never jumps and keeps counting while the phone sleeps.
     * Every duration in the engine is measured on it.
     */
    fun monoMs(): Long

    /** Milliseconds since 1970. For timestamps in the recording only, never for a duration. */
    fun wallMs(): Long
}

/** Runs a task later, on the engine's thread. On Android this is a Handler. */
interface Scheduler {
    fun schedule(delayMs: Long, task: () -> Unit): Cancellable
}

fun interface Cancellable {
    fun cancel()
}
