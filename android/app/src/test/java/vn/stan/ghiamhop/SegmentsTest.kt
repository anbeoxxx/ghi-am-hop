package vn.stan.ghiamhop

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import org.junit.Assert.*
import org.junit.Test

class SegmentsTest {
    private class Fake : Segment {
        override var paused = false
        val samples = mutableListOf<Int>()
        override fun accept(data: ByteArray, n: Int) {
            repeat(n) { samples.add(data[it].toInt() and 255) }
        }
    }

    @Test fun randomCutsKeepEverySampleExactlyOnce() {
        val random = Random(42)
        repeat(10) {
            val cuts = (1..49).shuffled(random).take(3).sorted()
            val parts = mutableListOf(Fake())
            val chain = Segments(parts.first()) {}
            val block = ByteArray(5)
            repeat(50) { i ->
                val cut = if (i in cuts) chain.reserve() else null
                chain.boundary(::inheritPause)
                repeat(5) { block[it] = (i * 5 + it).toByte() }
                chain.accept(block, 5)
                block.fill(0)
                if (cut != null) {
                    cut.ready = Fake().also { parts.add(it) }
                    chain.boundary(::inheritPause)
                    assertTrue(cut.result.join())
                }
            }
            chain.end()
            assertEquals((0..249).toList(), parts.flatMap { it.samples })
            assertEquals(listOf(0) + cuts.map { it * 5 }, parts.map { it.samples.first() })
        }
    }

    @Test fun failedPreparationReturnsBufferedAudio() {
        val first = Fake()
        val chain = Segments(first) {}
        chain.accept(byteArrayOf(1), 1)
        val cut = chain.reserve()
        chain.boundary(::inheritPause)
        chain.accept(byteArrayOf(2), 1)
        assertThrows(IllegalStateException::class.java) {
            chain.prepare(cut, { error("codec") }, {})
        }
        assertSame(first, chain.boundary(::inheritPause))
        chain.accept(byteArrayOf(3), 1)
        chain.end()
        assertEquals(listOf(1, 2, 3), first.samples)
    }

    @Test(timeout = 5000) fun pausedBackToBackCutsWhileOldStreamDrains() {
        val first = Fake().apply { paused = true }
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val chain = Segments(first) {
            if (it === first) {
                started.countDown()
                release.await(30, TimeUnit.SECONDS)
            }
        }
        try {
            repeat(2) {
                val next = Fake()
                chain.reserve().ready = next
                assertSame(next, chain.boundary(::inheritPause))
                assertTrue(next.paused)
                assertTrue(started.await(2, TimeUnit.SECONDS))
            }
            chain.active.paused = false
            repeat(300) { chain.accept(byteArrayOf(1), 1) }
            assertEquals(300, chain.active.samples.size)
        } finally {
            release.countDown()
            chain.end()
        }
    }
}
