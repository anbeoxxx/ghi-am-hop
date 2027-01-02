package vn.stan.ghiamhop

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import androidx.work.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import android.os.Build
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit

val http = OkHttpClient.Builder().readTimeout(120, TimeUnit.SECONDS)
    .writeTimeout(180, TimeUnit.SECONDS).followSslRedirects(false).build()

@Suppress("DEPRECATION")
fun vault(c: Context) = EncryptedSharedPreferences.create(c, "connections",
    MasterKey.Builder(c).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM)

private val uploadHttp = http
private val driveHttp = uploadHttp.newBuilder().followRedirects(false).build()

class Meeting(val ctx: Context, val id: String, val stopped: () -> Boolean = { false }) {
    val dir = File(ctx.filesDir, id)
    val prefs = ctx.getSharedPreferences(id, 0)
    val audio = File(dir, "audio.m4a")
    val tokens = File(dir, "final.jsonl")
    val title get() = prefs.getString("title", "")!!
    val iso get() = prefs.getString("iso", "")!!
    @Volatile var duration = prefs.getLong("duration", 0)
    @Volatile var interim = JSONArray()
    @Volatile var status = "Đang kết nối…"
    @Volatile var paused = false
    @Volatile var stopping = false
    @Volatile var online = false
    @Volatile var warn: String? = null
    @Volatile var onWarn: ((Boolean) -> Unit)? = null

    fun init(data: JSONObject, page: String, importing: Boolean = false) {
        val url = data.getString("backend")
        require(Regex("https://script[.]google[.]com/macros/s/[A-Za-z0-9_-]+/exec").matches(url))
        require(data.getString("code").isNotBlank())
        if (!importing) require(dir.mkdir())
        if (!importing) tokens.createNewFile()
        check(vault(ctx).edit().putString("$page.backend", url)
            .putString("$page.code", data.getString("code")).putString("$id.url", url).putString("$id.code", data.getString("code")).commit())
        check(prefs.edit().putString("title", data.getString("title")).putString("iso", data.getString("startedAt"))
            .putString("status", "Bản ghi bị gián đoạn").commit())
        ctx.getSharedPreferences("transfers", 0).edit().putString(id, page).apply()
        if (!importing) ctx.getSharedPreferences("ui", 0).edit().putString(page, id).apply()
    }

    @Synchronized fun accept(batch: JSONArray) {
        val partial = JSONArray()
        val lines = StringBuilder()
        for (i in 0 until batch.length()) {
            val t = batch.getJSONObject(i)
            if (t.optBoolean("is_final")) lines.appendLine(t.toString()) else partial.put(t)
        }
        if (lines.isNotEmpty()) tokens.appendText(lines.toString())
        interim = partial
    }

    @Synchronized fun snapshot(offset: Long, active: Boolean): JSONObject {
        val batch = JSONArray()
        val (next, more) = readLinesPage(tokens, offset) { batch.put(JSONObject(it)) }
        if (!more && active) {
            val partial = interim
            for (i in 0 until partial.length()) batch.put(partial.get(i))
        }
        return JSONObject().put("id", id).put("title", title).put("startedAt", iso)
            .put("durationMs", duration).put("paused", paused).put("active", active)
            .put("status", if (active) status else prefs.getString("status", ""))
            .put("tokens", batch).put("offset", next).put("more", more)
    }

    @Volatile private var active: Call? = null
    fun cancel() { active?.cancel() }

    private fun <T> execute(call: Call, timeoutMs: Long, read: (Response) -> T): T {
        active = call
        try {
            if (stopped()) throw InterruptedException()
            call.timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
            return call.execute().use(read)
        } finally { active = null }
    }

    fun call(action: String, body: JSONObject = JSONObject(), timeoutMs: Long = 180000L): JSONObject {
        val keys = vault(ctx)
        val bytes = body.put("action", action).put("accessCode", keys.getString("$id.code", null))
            .toString().toByteArray()
        val request = Request.Builder().url(requireNotNull(keys.getString("$id.url", null)))
            .post(object : RequestBody() {
                override fun contentType() = "text/plain".toMediaType()
                override fun contentLength() = bytes.size.toLong()
                override fun writeTo(sink: okio.BufferedSink) { sink.write(bytes) }
                override fun isOneShot() = true
            }).build()
        return retryBusy {
            execute(uploadHttp.newCall(request), timeoutMs) { r ->
                if (!r.isSuccessful) throw httpFailure(r.code, false)
                JSONObject(r.body!!.string()).also {
                    if (!it.optBoolean("ok")) throw Failure(it.optString("error"))
                }
            }
        }
    }

    fun enqueue() {
        check(prefs.edit().putLong("duration", duration).putString("status", "Đã lưu, chờ gửi")
            .putBoolean("pending", true).commit())
        runCatching { formatLive() }
        schedule(ExistingWorkPolicy.KEEP)
    }

    fun schedule(policy: ExistingWorkPolicy) {
        val force = policy == ExistingWorkPolicy.REPLACE
        val work = OneTimeWorkRequest.Builder(Upload::class.java)
            .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
            .setInputData(workDataOf("id" to id, "force" to force))
        if (!force) work.setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        else if (Build.VERSION.SDK_INT >= 31)
            work.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        if (policy == ExistingWorkPolicy.APPEND_OR_REPLACE) work.setInitialDelay(30, TimeUnit.SECONDS)
        WorkManager.getInstance(ctx).enqueueUniqueWork(id, policy, work.build()).result.get()
    }

    private fun formatLive() {
        val local = File(dir, "live.txt")
        tokens.useLines { lines ->
            local.writeText(live(title, iso, duration, lines.map {
                val t = JSONObject(it)
                Word(t.optLong("start_ms"), t.getString("text"), t.optString("speaker").ifBlank { null }, t.optBoolean("reconnect"))
            }))
        }
    }

    fun upload(source: File? = null) {
        val audio = source ?: this.audio
        progress("upload", 0)
        if (source != null) {
            val response = call("startAudioUpload", JSONObject().put("type", "upload")
                .put("title", title).put("startedAt", iso).put("durationMs", duration.coerceAtLeast(1))
                .put("ext", prefs.getString("ext", "m4a")).put("size", audio.length()))
            val session = response.getString("sessionId")
            prefs.edit().putString("session", session).apply()
            finalize(session, putAudio(session, audio, response.getString("uploadUrl")))
            return
        }
        sendRecording(prefs.getString("session", null), prefs.getString("file", null),
            saveLive = { saveLive() },
            sendAudio = { putAudio(it, audio) },
            storeFile = { check(prefs.edit().putString("file", it).remove("uploadUrl").commit()) },
            finalize = ::finalize)
    }

    private fun saveLive(): String {
        if (!audio.isFile || audio.length() == 0L) throw Failure("MISSING")
        if (!File(dir, "live.txt").exists()) formatLive()
        val all = JSONArray()
        tokens.forEachLine { all.put(JSONObject(it)) }
        return call("saveTranscript", JSONObject().put("tokens", all).put("title", title)
            .put("startedAt", iso).put("durationMs", duration)).getString("sessionId")
            .also { check(prefs.edit().putString("session", it).commit()) }
    }

    fun untrack() = ctx.getSharedPreferences("transfers", 0).edit().remove(id).apply()

    fun progress(phase: String, percent: Int, label: String = when (phase) {
        "upload" -> "Đang tải lên $percent%"
        "submit" -> "Đang gửi Soniox"
        else -> "Chưa gửi được, máy sẽ tự thử lại"
    }) {
        prefs.edit().putString("phase", phase).putInt("percent", percent).apply()
        val manager = ctx.getSystemService(android.app.NotificationManager::class.java)
        manager.createNotificationChannel(android.app.NotificationChannel("imports", "Tải tệp", android.app.NotificationManager.IMPORTANCE_LOW))
        val n = android.app.Notification.Builder(ctx, "imports").setOnlyAlertOnce(true)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setContentTitle(title).setContentText(label)
            .setStyle(android.app.Notification.BigTextStyle().bigText(label))
            .setProgress(if (phase == "done") 0 else 100, percent, phase == "submit" || phase == "waiting").build()
        runCatching {
            if (phase in setOf("upload", "submit") && ImportService.running.contains(id)) manager.notify(704, n)
            else manager.notify(id, 706, n)
        }
    }

    private fun recover(session: String): String? {
        val list = call("listSessions").getJSONArray("sessions")
        for (i in 0 until list.length()) {
            val row = list.getJSONObject(i)
            if (row.optString("sessionId") == session && !row.isNull("audio"))
                return row.getString("audio").takeIf { it.isNotBlank() }
        }
        return null
    }

    private fun putAudio(session: String, audio: File, initial: String? = null): String {
        val ext = prefs.getString("ext", "m4a")
        val mime = when (ext) {
            "m4a", "mp4" -> "audio/mp4"
            "mp3" -> "audio/mpeg"
            "opus" -> "audio/ogg"
            else -> "audio/$ext"
        }.toMediaType()
        val legacy = prefs.getBoolean("retrying", false)
        check(prefs.edit().putBoolean("retrying", true).commit())
        return transfer(audio, initial ?: prefs.getString("uploadUrl", null), legacy,
            recover = { recover(session) },
            start = { restart ->
                call("startAudioUpload", JSONObject().put("sessionId", session)
                    .put("restart", restart).put("ext", ext).put("size", audio.length())).getString("uploadUrl")
            },
            restartRequired = prefs.getBoolean("restartUpload", false),
            remember = { check(prefs.edit().putString("uploadUrl", it).putBoolean("restartUpload", it == null).commit()) },
            progress = { progress("upload", it) }
        ) { url, range, bytes ->
            val request = Request.Builder().url(url).header("Content-Range", range)
                .put(bytes.toRequestBody(mime)).build()
            execute(driveHttp.newCall(request), 90000L) { r ->
                Reply(r.code, r.header("Range"), if (r.code == 200 || r.code == 201)
                    JSONObject(r.body!!.string()).getString("id") else null)
            }
        }
    }

    private fun finalize(session: String, file: String) {
        progress("submit", 0)
        call("finalizeSession", JSONObject().put("sessionId", session).put("fileId", file))
        val work = OneTimeWorkRequest.Builder(Monitor::class.java)
            .setInputData(workDataOf("id" to id, "since" to System.currentTimeMillis())).build()
        WorkManager.getInstance(ctx).enqueueUniqueWork("monitor-$id", ExistingWorkPolicy.KEEP, work).result.get()
    }
}

class Upload(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    private val meeting = Meeting(applicationContext, inputData.getString("id")!!) { isStopped }

    override fun onStopped() { meeting.cancel() }

    override fun doWork(): Result = Sending.once(meeting.id) {
        val m = meeting
        val p = m.prefs
        if (isStopped || !p.getBoolean("pending", false)) return@once Result.success()
        val attempt = p.getInt("attempts", 0) + 1
        try {
            p.edit().putInt("attempts", attempt).putLong("nextAt", 0)
                .putString("status", "Đang tải lên…").apply()
            m.upload()
            check(p.edit().putString("status", "Đã gửi bản ghi lên Drive").remove("reason")
                .putBoolean("pending", false).commit())
            m.untrack()
            Result.success()
        } catch (e: Exception) {
            if (isStopped) return@once Result.retry()
            val offline = e is java.io.IOException &&
                applicationContext.getSystemService(android.net.ConnectivityManager::class.java).activeNetwork == null
            val code = if (offline) "OFFLINE" else reason(e)
            val now = System.currentTimeMillis()
            val label = description(code)
            val permanent = code == "DENIED" || code == "MISSING"
            val next = if (permanent) 0L else now + minOf(18000000L, 30000L * (runAttemptCount + 1))
            p.edit().putString("reason", code).putLong("failedAt", now).putLong("nextAt", next)
                .putString("status", label).apply()
            m.progress("waiting", 0, label)
            when {
                permanent -> Result.failure()
                inputData.getBoolean("force", false) -> {
                    // Restore network constraints for subsequent automatic attempts.
                    try {
                        m.schedule(ExistingWorkPolicy.APPEND_OR_REPLACE)
                        Result.success()
                    } catch (_: Exception) { Result.retry() }
                }
                else -> Result.retry()
            }
        }
    } ?: Result.retry()
}

internal fun readLinesPage(file: File, offset: Long, consume: (String) -> Unit): Pair<Long, Boolean> =
    RandomAccessFile(file, "r").use { f ->
        val start = offset.coerceIn(0L, f.length())
        f.seek(start)
        val buf = ByteArray(65536)
        val n = f.read(buf)
        if (n <= 0) return@use start to false
        var end = n
        while (end > 0 && buf[end - 1] != 10.toByte()) end--
        // A partial line must wait for the next periodic poll.
        if (end == 0) return@use start to false
        String(buf, 0, end - 1, Charsets.UTF_8).lineSequence().forEach(consume)
        val next = start + end
        next to (next < f.length())
    }

class Monitor(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val m = Meeting(applicationContext, inputData.getString("id")!!)
        val since = inputData.getLong("since", 0)
        val estimate = maxOf(60000L, m.duration / 10)
        val start = System.currentTimeMillis()
        try {
            while (!isStopped) {
                val elapsed = System.currentTimeMillis() - since
                if (elapsed > 6 * 3600000L) {
                    m.progress("done", 0, "Mở Danh sách để cập nhật trạng thái")
                    break
                }
                val minutes = maxOf(1L, (estimate - elapsed + 59999) / 60000)
                m.progress("processing", minOf(95L, elapsed * 100 / estimate).toInt(),
                    "Soniox đang xử lý · ước tính còn ~$minutes phút")
                Thread.sleep(20000)
                if (isStopped) return Result.retry()
                val r = m.call("getSessionStatus", JSONObject().put("sessionId", m.prefs.getString("session", null)))
                if (!r.isNull("standard") || r.optString("status") == "completed") {
                    m.progress("done", 0, "Xong · Mở Danh sách để xem bản chuẩn")
                    break
                }
                if (r.optString("status") == "failed") {
                    m.progress("done", 0, "Lỗi Soniox · Mở Danh sách để thử lại")
                    break
                }
                if (System.currentTimeMillis() - start > 450000L) return Result.retry()
            }
        } catch (_: Exception) {
            return Result.retry()
        }
        if (isStopped) return Result.retry()
        vault(applicationContext).edit().remove(m.id + ".url").remove(m.id + ".code").apply()
        return Result.success()
    }
}
