package vn.stan.ghiamhop

import java.io.File
import java.io.RandomAccessFile
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// Byte positions in a disk spool. Only confirmed samples survive a rewind as skipped bytes.
class Replay(file: File) : AutoCloseable {
    private val disk = RandomAccessFile(file, "rw")
    private var confirmed = 0L
    private var cursor = 0L
    private var origin = 0L
    @Synchronized fun append(bytes: ByteArray, count: Int) {
        disk.seek(disk.length())
        disk.write(bytes, 0, count)
    }
    @Synchronized fun pending() = confirmed < disk.length()
    @Synchronized fun rewind(): Long {
        origin = confirmed
        cursor = origin
        return absolute(0)
    }
    fun absolute(ms: Long) = origin / 32 + ms
    @Synchronized fun ack(ms: Long) {
        confirmed = (origin + ms * 32).coerceIn(confirmed, cursor)
    }
    @Synchronized fun send(write: (ByteArray) -> Boolean): Boolean {
        val size = minOf(3200L, disk.length() - cursor).toInt()
        if (size == 0) return false
        disk.seek(cursor)
        val data = ByteArray(size)
        disk.readFully(data)
        check(write(data))
        cursor += size
        return true
    }
    override fun close() = disk.close()
}

// Stop closes the microphone first. A late key can still drain the disk queue.
internal class DrainWindow(private val now: () -> Long) {
    @Volatile private var deadline = Long.MAX_VALUE
    val stopping get() = deadline != Long.MAX_VALUE
    fun stop() { deadline = now() + 30000 }
    fun keyTimeoutMs() = (deadline - now()).coerceIn(1L, 24000L)
    fun open() = now() < deadline
    fun canConnect(queue: Replay) = !stopping || (open() && queue.pending())
}

private fun vn(iso: String) = Instant.parse(iso).atZone(ZoneId.of("Asia/Ho_Chi_Minh"))
fun base(title: String, iso: String, taken: Set<String> = emptySet()): String {
    val clean = title.filter { it >= ' ' && it !in "<>:\"/\\|?*" }
    require(clean.isNotBlank())
    val name = vn(iso).format(DateTimeFormatter.ofPattern("yyyyMMdd", Locale.ROOT)) + " " + clean
    var candidate = name
    var i = 2
    while (candidate in taken || "$candidate - live" in taken) candidate = "$name - " + i++
    return candidate
}
data class Word(val start: Long, val text: String, val speaker: String? = null, val marker: Boolean = false)
private fun stamp(ms: Long) = "%d:%02d".format(Locale.ROOT, ms / 60000, ms / 1000 % 60)

fun live(title: String, iso: String, duration: Long, words: Sequence<Word>): String {
    val date = vn(iso)
    val people = mutableSetOf<String>()
    val rows = StringBuilder()
    var person: String? = null
    var start = 0L
    val line = StringBuilder()
    fun flush() {
        if (line.isNotBlank()) {
            people.add(requireNotNull(person))
            rows.appendLine("[${stamp(start)}] Speaker $person: " + line.toString().trim().replace(Regex("[\\r\\n]+"), " "))
        }
        line.clear()
    }
    for (w in words) {
        if (w.marker) {
            flush()
            person = null
            rows.appendLine("--- Nối lại lúc ${stamp(w.start)} ---")
            continue
        }
        val next = w.speaker ?: person ?: "1"
        if (person != next) {
            flush()
            person = next
            start = w.start
        }
        line.append(w.text)
    }
    flush()
    return buildString {
        appendLine("Tên cuộc họp: $title")
        appendLine("Ngày: " + date.format(DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)))
        appendLine("Giờ bắt đầu: " + date.format(DateTimeFormatter.ofPattern("HH:mm:ss", Locale.ROOT)))
        appendLine("Thời lượng: " + stamp(duration))
        appendLine("Số người nói: " + people.size)
        appendLine("Loại: Bản live\n")
        append(rows)
    }
}
