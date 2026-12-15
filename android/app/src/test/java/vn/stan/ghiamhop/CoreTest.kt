package vn.stan.ghiamhop

import java.io.File
import org.junit.Assert.*
import org.junit.Test

class CoreTest {
    @Test fun immediateRestartWithKeyArrivingAfterStop() {
        var now = 0L
        repeat(2) { index ->
            val dir = java.nio.file.Files.createTempDirectory("meeting").toFile()
            val drain = DrainWindow { now }
            Replay(File(dir, "replay.pcm")).use { q ->
                assertTrue(drain.canConnect(q))
                q.append(ByteArray(3200), 3200)
                if (index == 1) {
                    now += 31000 // previous upload delayed authentication
                    drain.stop()
                    now += 3000
                }
                assertTrue(drain.canConnect(q))
                assertEquals(0L, q.rewind())
                val words = mutableListOf<Word>()
                while (q.send { words.add(Word(q.absolute(0), "test-$index")); true }) {}
                q.ack(100)
                if (index == 0) drain.stop()
                assertFalse(drain.canConnect(q))
                val txt = File(dir, "live.txt")
                txt.writeText(live("Test meeting", "2026-12-15T13:31:00Z", 100, words.asSequence()))
                assertTrue(txt.readText().contains("Speaker 1: test-$index"))
                now += 30000
                assertFalse(drain.open())
            }
        }
    }

    @Test fun tokenPages() {
        val file = File.createTempFile("tokens", ".jsonl").apply { deleteOnExit() }
        val lines = mutableListOf<String>()
        fun read(offset: Long) = readLinesPage(file, offset) { lines.add(it) }
        assertEquals(0L to false, read(-1))
        assertEquals(0L to false, read(0))
        file.writeText("việt")
        assertEquals(0L to false, read(0))
        assertTrue(lines.isEmpty())
        file.appendText("\nnext")
        val (next, more) = read(-1)
        assertTrue(more)
        assertEquals(next to false, read(next))
        file.appendText("\n")
        val eof = file.length()
        assertEquals(eof to false, read(next))
        repeat(3) { assertEquals(eof to false, read(eof)) }
        assertEquals(eof to false, read(eof + 10))
        assertEquals(listOf("việt", "next"), lines)
    }

    private val iso = "2026-12-14T18:00:00Z"
    @Test fun replayFromPartialAck() {
        val file = File.createTempFile("pcm", ".tmp").apply { deleteOnExit() }
        Replay(file).use { q ->
            val frame = ByteArray(3200) { it.toByte() }
            q.append(frame, frame.size)
            q.send { true }
            q.ack(75)
            assertEquals(75L, q.rewind())
            assertEquals(95L, q.absolute(20))
            assertTrue(q.send { assertArrayEquals(frame.copyOfRange(2400, 3200), it); true })
            q.ack(25)
            assertEquals(100L, q.rewind())
            assertFalse(q.send { true })
        }
    }
    @Test fun fileName() {
        assertEquals("20261215 Họp - 2.m4a", base("Họ/p?", iso, setOf("20261215 Họp")) + ".m4a")
    }
    @Test fun format() {
        val txt = live("Họp", iso, 3901000, sequenceOf(Word(0," Xin"), Word(30," chào"),
            Word(3900000,"Hi","2")))
        assertTrue(txt.contains("15/12/2026\nGiờ bắt đầu: 01:00:00"))
        assertTrue(txt.contains("Số người nói: 2"))
        assertTrue(txt.endsWith("[0:00] Speaker 1: Xin chào\n[65:00] Speaker 2: Hi\n"))
    }
}
