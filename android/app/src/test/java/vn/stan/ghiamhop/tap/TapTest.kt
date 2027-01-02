package vn.stan.ghiamhop.tap

import org.junit.Assert.*
import org.junit.Test
import java.io.*
import kotlin.concurrent.thread
import kotlin.math.*

class TapTest {
    private fun tone(hz: Double, rate: Int, n: Int) = ShortArray(n) { (10000 * sin(2 * PI * hz * it / rate)).toInt().toShort() }

    @Test fun mixClipsInsteadOfWrapping() {
        val out = ByteArray(4)
        mix(shortArrayOf(30000, -30000), shortArrayOf(20000, -20000), 2, out)
        assertArrayEquals(byteArrayOf(-1, 127, 0, -128), out)
    }

    @Test fun downsampleKeepsSpeechAndDropsAliases() {
        fun through(hz: Double): Int {
            val mono = tone(hz, 48000, 48000)
            val st = ShortArray(96000) { mono[it / 2] }
            val out = ShortArray(17000)
            val d = Down3()
            var n = 0
            var at = 0
            val part = ShortArray(1024)
            while (at < st.size) { // khúc lẻ như AudioRecord trả về
                val size = minOf(1000, st.size - at)
                val k = d.run(st.copyOfRange(at, at + size), size, part)
                part.copyInto(out, n, 0, k)
                n += k
                at += size
            }
            assertEquals(16000, n)
            return peak(out.copyOfRange(1000, 15000), 14000)
        }
        assertTrue(through(1000.0) in 9500..10300)
        assertTrue(through(10000.0) < 200)
    }

    @Test fun ringFillsGapsAndNeverDriftsBehind() {
        val ring = Ring(960, 3200)
        val dst = ShortArray(320)
        assertFalse(ring.take(dst, 320))
        // Bên ghi nhanh hơn 1% trong 3 giờ mô phỏng: độ trễ phải bị chặn.
        val src = ShortArray(3232) { 5 }
        ring.put(src, 960)
        repeat(108_000) {
            ring.put(src, 3232 / 10)
            assertTrue(ring.take(dst, 320))
        }
        var left = 0
        while (ring.take(dst, 320)) left += 320
        assertTrue("left $left", left <= 3520)
        // Cạn thì trả 0 rồi đợi đủ đệm.
        ring.put(src, 320)
        assertFalse(ring.take(dst, 320))
        assertEquals(0, dst[0].toInt())
    }

    private fun handshake(daemonToken: String, clientToken: String): Pair<Boolean, Int?> {
        val a = PipedInputStream(); val b = PipedInputStream()
        val toDaemon = PipedOutputStream(a); val toClient = PipedOutputStream(b)
        var accepted = false
        var command: Int? = null
        val t = thread {
            runCatching {
                val input = DataInputStream(a)
                assertEquals(Wire.AUTH, input.read())
                accepted = Wire.accept(input, DataOutputStream(toClient), daemonToken)
                if (accepted) command = input.read()
            }
            toClient.close()
        }
        runCatching { Wire.prove(DataInputStream(b), DataOutputStream(toDaemon), clientToken, Wire.STREAM) }
        toDaemon.close()
        t.join(3000)
        return accepted to command
    }

    @Test fun handshakeNeedsTheSameToken() {
        val t = "a".repeat(64)
        assertEquals(true to Wire.STREAM, handshake(t, t))
        assertEquals(false to null, handshake(t, "b".repeat(64)))
        assertEquals(false to null, handshake("", ""))
    }

    private fun warn(connected: Boolean = true, down: Long = 0, playing: Boolean = true, playingMs: Long = 60000,
        heard: Boolean = true, quiet: Long = 0, near: String = "ok", bad: Long = 0, muted: Boolean = false,
        local: Boolean = false, helper: Boolean = false, err: String = "") =
        warning(connected, down, playing, playingMs, heard, quiet, near, bad, muted, local, helper, err)

    @Test fun warnsAboutTheRightSide() {
        assertNull(warn())
        assertTrue(warn(connected = false, down = 2000)!!.text.contains("NGƯỜI KIA"))
        assertTrue(warn(heard = false)!!.red)
        assertNull(warn(heard = false, playing = false))
        assertTrue(warn(near = "silenced", bad = 5000)!!.text.contains("GIỌNG ANH"))
        assertNull(warn(near = "silenced", bad = 5000, muted = true))
        assertNull(warn(near = "silenced", bad = 5000, local = true, helper = true))
        assertFalse(warn(near = "zero", bad = 30000)!!.red)
    }

    @Test fun readsPairingCode() {
        assertEquals("123456" to null, PairService.parse("123 456"))
        assertEquals("123456" to 41234, PairService.parse("123456 41234"))
        assertNull(PairService.parse("12345"))
    }
}
