package vn.stan.ghiamhop.tap

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock.elapsedRealtime
import org.json.JSONObject
import java.io.File
import java.time.LocalTime
import kotlin.concurrent.thread

/** Tình trạng dùng chung cho thanh điều khiển, thông báo và báo cáo. */
object Online {
    enum class Receiver { OFF, STARTING, READY }
    @Volatile var receiver = Receiver.OFF
    @Volatile var detail = ""
    @Volatile var policyError: String? = null
    @Volatile var source: OnlineSource? = null
    private var file: File? = null

    fun enabled(ctx: Context) = ctx.getSharedPreferences("ui", 0).getBoolean("online", false)

    fun init(ctx: Context) {
        synchronized(this) { if (file == null) file = File(ctx.filesDir, "online-log.txt") }
    }

    /** Nhật ký kỹ thuật. Không bao giờ ghi lời họp, tên cuộc họp, token, mã hay URL. */
    @Synchronized fun note(s: String) {
        val f = file ?: return
        runCatching {
            if (f.length() > 3_000_000) f.renameTo(File(f.path + ".old"))
            f.appendText("${LocalTime.now().withNano(0)} $s\n")
        }
    }

    /** Hỏi bộ thu, rồi tự bật nếu [launch]. Chạy ngoài luồng chính. */
    fun refresh(ctx: Context, launch: Boolean) {
        if (Tap.ready(ctx)) {
            receiver = Receiver.READY
            detail = policyError?.let { "Android từ chối chép tiếng cuộc gọi: $it" } ?: ""
            return
        }
        if (!launch) {
            if (receiver != Receiver.STARTING) receiver = Receiver.OFF
            return
        }
        receiver = Receiver.STARTING
        try {
            AdbLink.start(ctx) { detail = it }
            receiver = Receiver.READY
            detail = policyError?.let { "Android từ chối chép tiếng cuộc gọi: $it" } ?: ""
            note("receiver ready")
        } catch (e: Exception) {
            receiver = Receiver.OFF
            detail = e.message ?: e.toString()
            note("receiver failed: $detail")
        }
    }
}

/** Câu cảnh báo và có nghiêm trọng không. Tách riêng để kiểm thử. */
data class Warning(val text: String, val red: Boolean)

fun warning(
    connected: Boolean, downMs: Long, playing: Boolean, playingMs: Long, farHeard: Boolean, farQuietMs: Long,
    near: String, nearBadMs: Long, muted: Boolean, local: Boolean, helper: Boolean, farError: String,
): Warning? = when {
    !connected && downMs > 1500 -> Warning("MẤT TIẾNG NGƯỜI KIA: bộ thu đã tắt, đang nối lại. Tạm ghi bằng mic.", true)
    farError.isNotEmpty() -> Warning("KHÔNG THU ĐƯỢC NGƯỜI KIA: Android từ chối ($farError)", true)
    playing && !farHeard && playingMs > 20000 -> Warning("CHƯA NGHE ĐƯỢC NGƯỜI KIA dù cuộc gọi đang phát tiếng", true)
    !muted && !local && near in setOf("yield", "silenced", "error") && nearBadMs > 4000 ->
        Warning(if (helper) "KHÔNG THU ĐƯỢC GIỌNG ANH, vẫn thu người kia"
            else "KHÔNG THU ĐƯỢC GIỌNG ANH. Bật quyền trợ năng cho GAH Online ở màn hình Bộ thu", true)
    !muted && !local && near == "zero" && nearBadMs > 20000 ->
        Warning("Mic của anh im hoàn toàn. Nếu anh đang nói thì mic bị chặn", false)
    playing && farHeard && farQuietMs > 120000 -> Warning("Người kia im 2 phút", false)
    else -> null
}

/** Nguồn tiếng hai phía cho Capture. Ra một kênh 16 kHz theo đồng hồ, mất bộ thu cũng không đứt bản ghi. */
class OnlineSource(private val ctx: Context, private val changed: (Warning?, Boolean) -> Unit) {
    private val left = Ring(2560, 6400)
    private val right = Ring(2560, 6400)
    @Volatile private var alive = true
    @Volatile private var paused = false
    @Volatile var muted = false
        set(value) {
            field = value
            tap?.let { t -> thread { runCatching { t.send(if (value) 'm' else 'u') } } }
            Online.note("mute=$value")
        }
    @Volatile private var tap: Tap? = null
    @Volatile private var local: LocalMic? = null
    @Volatile var connected = false
        private set
    private var downAt = elapsedRealtime()
    @Volatile private var playing = false
    private var playingAt = 0L
    @Volatile private var farHeard = false
    @Volatile private var farAt = elapsedRealtime()
    @Volatile private var near = "off"
    private var nearBadAt = 0L
    @Volatile private var farError = ""
    @Volatile private var callMuted = false
    private var localBanned = false
    @Volatile private var peakL = 0
    @Volatile private var peakR = 0
    @Volatile var levelNear = -99
        private set
    @Volatile var levelFar = -99
        private set
    @Volatile var warn: Warning? = null
        private set
    private var due = 0L
    private val l = ShortArray(1600)
    private val r = ShortArray(1600)
    private val worker = thread(name = "tap") { link() }
    private val watcher = thread(name = "tap-watch") { watch() }

    private fun link() {
        var launchAt = elapsedRealtime() + 1000
        while (alive) {
            if (paused) { Thread.sleep(100); continue }
            try {
                Tap.open(Tap.token(ctx), Wire.STREAM).use { t ->
                    tap = t
                    if (muted) t.send('m')
                    connected = true
                    Online.receiver = Online.Receiver.READY
                    Online.note("stream connected")
                    listen(t)
                }
            } catch (e: Exception) {
                if (alive && !paused && connected) Online.note("stream lost: $e")
            }
            tap = null
            if (connected) {
                connected = false
                downAt = elapsedRealtime()
                playing = false
                callMuted = false
            }
            if (!alive || paused) continue
            if (elapsedRealtime() >= launchAt) {
                launchAt = elapsedRealtime() + 45000
                Online.receiver = Online.Receiver.OFF
                thread(name = "tap-launch") { Online.refresh(ctx, true) }
            }
            val until = elapsedRealtime() + 3000
            while (alive && !paused && elapsedRealtime() < until) Thread.sleep(100)
        }
    }

    private fun listen(t: Tap) {
        val bytes = ByteArray(Wire.FRAME * 4)
        val a = ShortArray(Wire.FRAME)
        val b = ShortArray(Wire.FRAME)
        var frames = 0
        while (alive && !paused) {
            when (t.input.readByte().toInt()) {
                1 -> {
                    t.input.readFully(bytes)
                    for (i in a.indices) {
                        a[i] = ((bytes[i * 4].toInt() and 255) or (bytes[i * 4 + 1].toInt() shl 8)).toShort()
                        b[i] = ((bytes[i * 4 + 2].toInt() and 255) or (bytes[i * 4 + 3].toInt() shl 8)).toShort()
                    }
                    if (local == null && !muted) left.put(a, a.size)
                    right.put(b, b.size)
                    if (local == null) peakL = maxOf(peakL, peak(a, a.size))
                    val p = peak(b, b.size)
                    peakR = maxOf(peakR, p)
                    if (p > 30) { farHeard = true; farAt = elapsedRealtime() }
                    if (++frames % 50 == 0) t.send('k')
                }
                2 -> status(JSONObject(t.input.readUTF()))
                else -> error("protocol")
            }
        }
    }

    private fun status(s: JSONObject) {
        val p = s.optBoolean("playing")
        if (p && !playing) { playingAt = elapsedRealtime(); farAt = playingAt }
        playing = p
        near = s.optString("near")
        farError = s.optString("farError")
        callMuted = s.optBoolean("callMuted")
        s.optJSONArray("events")?.let { for (i in 0 until it.length()) Online.note("receiver: " + it.getString(i)) }
        last = "far=${s.optInt("farRate")} playing=$p capturing=${s.optBoolean("capturing")} " +
            "callMuted=$callMuted near=$near mode=${s.optInt("mode")} device=${s.optInt("device")}"
    }
    @Volatile private var last = ""

    private fun watch() {
        var count = 0
        while (alive) {
            Thread.sleep(500)
            if (paused) { levelNear = -99; levelFar = -99; closeLocal(); continue }
            val now = elapsedRealtime()
            val helper = MicHelper.on
            if (callMuted && local != null) {
                // Mic của mình làm câm mic cuộc gọi: nhả và không thử lại trong buổi này.
                localBanned = true
                Online.note("local mic released for the call")
            }
            val lost = !connected && now - downAt > 1000
            val want = !muted && !localBanned && (lost || (helper && near in setOf("yield", "silenced", "error")))
            if (want && local == null) {
                left.clear()
                local = runCatching { LocalMic { buf, n ->
                    left.put(buf, n)
                    peakL = maxOf(peakL, peak(buf, n))
                } }.onFailure { Online.note("local mic failed: $it") }.getOrNull()
                if (local != null) Online.note("local mic on, helper=$helper")
            } else if (!want) closeLocal()
            val bad = connected && near in setOf("yield", "silenced", "error", "zero")
            if (!bad) nearBadAt = 0 else if (nearBadAt == 0L) nearBadAt = now
            levelNear = if (muted) -99 else db(peakL)
            levelFar = db(peakR)
            peakL = 0
            peakR = 0
            val w = warning(connected, now - downAt, playing, now - playingAt, farHeard, now - farAt, near,
                if (nearBadAt == 0L) 0 else now - nearBadAt, muted, local != null && connected, helper, farError)
            val fresh = w != null && w.red && warn?.text != w.text
            if (w != warn) {
                warn = w
                if (w != null) Online.note("warning: ${w.text}")
                changed(w, fresh)
            }
            if (++count % 2 == 0)
                Online.note("you=$levelNear far=$levelFar local=${local != null} helper=$helper muted=$muted " +
                    "up=$connected $last")
        }
        closeLocal()
    }

    private fun closeLocal() {
        local?.close()
        local = null
    }

    /** Chờ tới nhịp rồi trả đúng 100 ms tiếng. */
    fun read(out: ByteArray): Int {
        if (due == 0L) due = System.nanoTime() + 200_000_000
        due += 100_000_000
        val wait = due - System.nanoTime()
        if (wait > 0) Thread.sleep(wait / 1_000_000, (wait % 1_000_000).toInt())
        else if (wait < -5_000_000_000) due = System.nanoTime()
        left.take(l, l.size)
        if (muted) l.fill(0)
        right.take(r, r.size)
        mix(l, r, l.size, out)
        return l.size * 2
    }

    fun pause() {
        if (paused) return
        paused = true
        tap?.close()
        due = 0
        left.clear()
        right.clear()
    }

    fun resume() {
        if (!paused) return
        downAt = elapsedRealtime()
        paused = false
    }

    fun close() {
        alive = false
        tap?.close()
        worker.join(3000)
        watcher.join(3000)
    }
}

/** Mic mở trong app. Khi quyền trợ năng bật, Android cho thu song song với cuộc gọi (cách của Myna). */
@SuppressLint("MissingPermission")
private class LocalMic(sink: (ShortArray, Int) -> Unit) {
    private val record = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, 32000)
    @Volatile private var running = true
    private val worker: Thread

    init {
        try {
            record.startRecording()
            check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        } catch (e: Exception) {
            record.release()
            throw e
        }
        worker = thread(name = "local-mic") {
            val buf = ShortArray(320)
            while (running) {
                val n = record.read(buf, 0, buf.size)
                if (n <= 0) break
                sink(buf, n)
            }
        }
    }

    fun close() {
        running = false
        runCatching { record.stop() }
        worker.join(1000)
        record.release()
    }
}
