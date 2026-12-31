package vn.stan.ghiamhop

import java.io.*
import java.net.*
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread
import org.junit.Assert.*
import org.junit.Test

class RetryTest {
    private val url = "https://test.googleapis.com/session"
    private val source = kotlin.random.Random(12).nextBytes(2250000)
    private val audio = File.createTempFile("audio", ".test").apply { writeBytes(source); deleteOnExit() }
    private val received = ByteArrayOutputStream()
    private val prefs = mutableMapOf<String, Any>("session" to "s", "retrying" to true)
    private var lookups = 0
    private val starts = mutableListOf<Boolean>()
    private var recovered: String? = null
    private var expired = 0
    private var interruptAt = -1
    private var chunks = 0

    private fun upload(): String {
        var result = ""
        sendRecording(prefs["session"] as String?, prefs["file"] as String?,
            saveLive = { error("must reuse legacy session") },
            sendAudio = { sendAudio() },
            storeFile = { prefs["file"] = it },
            finalize = { session, file ->
                assertEquals(file, prefs["file"])
                result = "$session/$file"
            })
        return result
    }

    private fun sendAudio(): String {
        return transfer(audio, prefs["uploadUrl"] as String?, prefs["retrying"] == true,
            recover = { lookups++; recovered },
            start = { starts.add(it); url },
            restartRequired = prefs["restartUpload"] == true,
            remember = {
                if (it == null) prefs.remove("uploadUrl") else prefs["uploadUrl"] = it
                prefs["restartUpload"] = it == null
            }, progress = {}
        ) { target, range, bytes ->
            assertEquals(url, target)
            val offset = received.size()
            if (bytes.isEmpty()) {
                assertEquals("bytes */" + source.size, range)
                if (expired == 308) return@transfer Reply(308, "bad")
                if (expired != 0) return@transfer Reply(expired)
            } else {
                chunks++
                assertEquals("bytes $offset-" + (offset + bytes.size - 1) + "/" + source.size, range)
                if (interruptAt in (offset + 1)..(offset + bytes.size)) {
                    received.write(bytes, 0, interruptAt - offset)
                    throw SocketTimeoutException()
                }
                received.write(bytes)
            }
            val n = received.size()
            if (n == source.size) Reply(200, id = "file")
            else Reply(308, if (n == 0) null else "bytes=0-" + (n - 1))
        }
    }

    @Test fun discardRejectedButResumeBusy() {
        for (status in listOf(403, 400, 308, 429, 503)) {
            prefs.remove("file")
            prefs["uploadUrl"] = url
            received.reset()
            starts.clear()
            expired = status
            val busy = status == 429 || status >= 500
            if (busy) received.write(source, 0, 456789)
            val failure = assertThrows(Failure::class.java) { upload() }
            assertEquals(if (busy) "BUSY" else "DRIVE", failure.reason)
            assertEquals(busy, prefs.containsKey("uploadUrl"))
            expired = 0
            assertEquals("s/file", upload())
            assertEquals(if (busy) emptyList<Boolean>() else listOf(true), starts)
            assertArrayEquals(source, received.toByteArray())
        }
    }

    @Test fun legacyAndInterrupted() {
        interruptAt = 1250123
        assertThrows(SocketTimeoutException::class.java) { upload() }
        assertEquals("s/file", upload())
        assertEquals(1, lookups)
        assertEquals(listOf(false), starts)
        assertArrayEquals(source, received.toByteArray())
    }

    @Test fun legacyCompleted() {
        recovered = "old"
        assertEquals("s/old", upload())
        assertTrue(starts.isEmpty())
    }

    @Test fun lostFinalResponse() {
        interruptAt = source.size
        assertThrows(SocketTimeoutException::class.java) { upload() }
        val before = chunks
        assertEquals("s/file", upload())
        assertEquals(before, chunks)
        assertArrayEquals(source, received.toByteArray())
    }

    @Test fun renewOnlyExpiredOrInvalid() {
        for (code in listOf(404, 410, 0)) {
            prefs.remove("file")
            received.reset()
            starts.clear()
            prefs["uploadUrl"] = if (code == 0) "https://invalid.example/" else url
            expired = code
            assertEquals("s/file", upload())
            assertEquals(listOf(true), starts)
            assertArrayEquals(source, received.toByteArray())
        }
    }

    @Test fun busy() {
        var count = 0
        val result = retryBusy({ assertTrue(it in 3000L..10000L) }) {
            if (++count < 3) throw Failure("BUSY")
            "ok"
        }
        assertEquals("ok", result)
        assertEquals(3, count)
        for (code in listOf("DENIED", "RATE_LIMIT", "HTTP_400")) {
            count = 0
            assertThrows(Failure::class.java) {
                retryBusy<Unit>({}) { count++; throw Failure(code) }
            }
            assertEquals(if (code == "RATE_LIMIT") 4 else 1, count)
        }
    }

    @Test fun reasons() {
        for ((error, expected) in listOf(
            UnknownHostException() to "OFFLINE", ConnectException() to "OFFLINE",
            SocketTimeoutException() to "INTERRUPTED", IOException() to "INTERRUPTED",
            httpFailure(429, true) to "BUSY", httpFailure(503, false) to "BUSY",
            httpFailure(403, true) to "DRIVE", httpFailure(400, false) to "HTTP_400",
            Failure("DENIED") to "DENIED", Failure("RATE_LIMIT") to "RATE_LIMIT",
            Failure("https://invalid.example") to "UNKNOWN"
        )) assertEquals(expected, reason(error))
        audio.writeBytes(ByteArray(0))
        assertEquals("MISSING", reason(assertThrows(Failure::class.java) { upload() }))
    }

    @Test fun exclusive() {
        val ready = CountDownLatch(1)
        val release = CountDownLatch(1)
        val first = thread { Sending.once("a") { ready.countDown(); release.await() } }
        ready.await()
        try {
            assertFalse(Sending.whileIdle("a") { fail() })
            assertNull(Sending.once("a") { fail() })
            assertEquals("ok", Sending.once("b") { "ok" })
        } finally { release.countDown(); first.join() }
        assertFalse(Sending.running("a"))
    }
}
