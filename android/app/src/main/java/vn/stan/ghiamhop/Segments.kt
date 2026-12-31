package vn.stan.ghiamhop

import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

interface Segment {
    var paused: Boolean
    fun accept(data: ByteArray, n: Int)
}

// Only the microphone thread calls boundary, accept and end.
// The bridge reserves the next read boundary before preparing the codec on disk.
class Segments<T : Segment>(initial: T, private val finish: (T) -> Unit) {
    class Cut<T> {
        val result = CompletableFuture<Boolean>()
        @Volatile var ready: T? = null
    }

    private val workers = Executors.newCachedThreadPool()
    private var pending: Cut<T>? = null
    private var ended = false
    private var holding = false
    private val held = ArrayDeque<ByteArray>()
    var buffered = 0L
        private set
    var active = initial
        private set

    @Synchronized fun reserve(): Cut<T> {
        check(!ended && pending == null)
        return Cut<T>().also { pending = it }
    }

    fun prepare(cut: Cut<T>, make: () -> T, discard: (T) -> Unit): Boolean {
        val next = try {
            make()
        } catch (e: Exception) {
            cut.result.complete(false)
            throw e
        }
        cut.ready = next
        return cut.result.join().also { if (!it) discard(next) }
    }

    fun boundary(switch: (T, T) -> Boolean): T {
        synchronized(this) {
            val cut = pending ?: return active
            val next = cut.ready
            // Bound temporary storage to about five seconds even on a stuck codec.
            holding = next == null && !cut.result.isDone && buffered < 160000
            if (holding) return active
            pending = null
            val old = active
            if (next != null && switch(old, next)) {
                active = next
                workers.execute { finish(old) }
                cut.result.complete(true)
            } else cut.result.complete(false)
        }
        flush()
        return active
    }

    fun accept(data: ByteArray, n: Int) {
        if (holding) {
            held.addLast(data.copyOf(n))
            buffered += n
        } else active.accept(data, n)
    }

    private fun flush() {
        while (held.isNotEmpty()) {
            val data = held.removeFirst()
            active.accept(data, data.size)
            buffered -= data.size
        }
    }

    fun end() {
        synchronized(this) {
            ended = true
            pending?.result?.complete(false)
            pending = null
        }
        try {
            flush()
        } finally {
            workers.execute { finish(active) }
            workers.shutdown()
            workers.awaitTermination(Long.MAX_VALUE, TimeUnit.NANOSECONDS)
        }
    }
}

fun inheritPause(old: Segment, next: Segment): Boolean {
    next.paused = old.paused
    return true
}
