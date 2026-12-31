package vn.stan.ghiamhop

import java.io.*
import java.net.ConnectException
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import kotlin.random.Random
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal class Failure(code: String, val backend: Boolean = true) : Exception() {
    val reason = code.takeIf { it.matches(Regex("[A-Z][A-Z0-9_]{1,39}")) } ?: "UNKNOWN"
}

internal fun reason(e: Exception) = when (e) {
    is UnknownHostException, is ConnectException -> "OFFLINE"
    is IOException -> "INTERRUPTED"
    is Failure -> e.reason
    else -> "UNKNOWN"
}

internal fun httpFailure(status: Int, drive: Boolean) = Failure(when {
    status == 429 || status in 500..599 -> "BUSY"
    drive -> "DRIVE"
    else -> "HTTP_$status"
}, backend = false)

internal fun description(code: String) = when (code) {
    "OFFLINE" -> "Chờ mạng để thử lại"
    "INTERRUPTED" -> "Mạng chậm hoặc bị ngắt, sẽ thử lại"
    "BUSY", "RATE_LIMIT" -> "Máy chủ bận, sẽ thử lại"
    "DENIED" -> "Sai mã truy cập. Nhập lại mã rồi gửi lại"
    "DRIVE", "INVALID_AUDIO", "UPLOAD_FAILED" -> "Drive từ chối tệp. Kiểm tra quyền và dung lượng"
    "MISSING" -> "Tệp âm thanh thiếu hoặc rỗng. Khôi phục tệp rồi gửi lại"
    else -> "Chưa gửi được ($code)"
}

internal fun <T> retryBusy(wait: (Long) -> Unit = { Thread.sleep(it) }, send: () -> T): T {
    var retries = 0
    while (true) {
        try { return send() } catch (e: Failure) {
            if (!e.backend || retries++ >= 3 || e.reason !in setOf("BUSY", "RATE_LIMIT")) throw e
            wait(Random.nextLong(3000, 10001))
        }
    }
}

internal object Sending {
    private val active = ConcurrentHashMap.newKeySet<String>()
    fun running(id: String) = id in active
    // Check and replace queued work atomically with respect to worker admission.
    @Synchronized fun whileIdle(id: String, schedule: () -> Unit): Boolean {
        if (running(id)) return false
        schedule()
        return true
    }

    fun <T> once(id: String, task: () -> T): T? {
        if (!synchronized(this) { active.add(id) }) return null
        try { return task() } finally { active.remove(id) }
    }
}

internal fun sendRecording(
    session: String?, file: String?, saveLive: () -> String,
    sendAudio: (String) -> String, storeFile: (String) -> Unit,
    finalize: (String, String) -> Unit
) {
    val current = session ?: saveLive()
    val uploaded = file ?: sendAudio(current).also(storeFile)
    finalize(current, uploaded)
}

internal data class Reply(val status: Int, val range: String? = null, val id: String? = null)

private fun valid(url: String) = url.toHttpUrlOrNull()?.let {
    it.isHttps && it.host.endsWith(".googleapis.com") && it.username.isEmpty() && it.password.isEmpty()
} == true

internal fun transfer(
    audio: File, saved: String?, legacy: Boolean,
    recover: () -> String?, start: (Boolean) -> String, remember: (String?) -> Unit,
    restartRequired: Boolean,
    progress: (Int) -> Unit, put: (String, String, ByteArray) -> Reply
): String {
    if (!restartRequired && saved == null && legacy) recover()?.let { return it }
    val size = audio.length()
    if (!audio.isFile || size == 0L) throw Failure("MISSING")
    fun reject(): Nothing {
        remember(null)
        throw Failure("DRIVE")
    }
    fun open(restart: Boolean): String {
        val url = start(restart)
        if (!valid(url)) reject()
        remember(url)
        return url
    }
    // start(false) can return an existing session after a lost backend response.
    var restarted = restartRequired || saved != null && !valid(saved)
    var url = saved?.takeIf(::valid) ?: open(restarted)
    var offset = if (restarted) 0L else -1L
    RandomAccessFile(audio, "r").use { input ->
        while (true) {
            val probe = offset < 0
            val bytes = if (probe) ByteArray(0) else {
                input.seek(offset)
                ByteArray(minOf(1048576L, size - offset).toInt()).also { input.readFully(it) }
            }
            val end = offset + bytes.size - 1
            val range = if (probe) "bytes */$size" else "bytes $offset-$end/$size"
            val reply = put(url, range, bytes)
            when (reply.status) {
                200, 201 -> return reply.id?.takeIf { it.isNotBlank() } ?: reject()
                308 -> {
                    val next = reply.range?.let {
                        val last = Regex("bytes=0-([0-9]+)", RegexOption.IGNORE_CASE)
                            .matchEntire(it.trim())?.groupValues?.get(1)?.toLongOrNull() ?: reject()
                        last + 1
                    } ?: 0L
                    if (next !in 0L until size || (!probe && next > end + 1) || next <= offset) reject()
                    offset = next
                    progress((offset * 100 / size).toInt())
                }
                404, 410 -> {
                    if (restarted) reject()
                    restarted = true
                    url = open(true)
                    offset = 0
                }
                429, in 500..599 -> throw httpFailure(reply.status, true)
                else -> reject()
            }
        }
    }
}
