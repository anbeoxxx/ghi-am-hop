package vn.stan.ghiamhop

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import androidx.work.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.asRequestBody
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

class Meeting(val ctx: Context, val id: String) {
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

    fun call(action: String, body: JSONObject = JSONObject(), timeoutMs: Long = 180000L): JSONObject {
        val keys = vault(ctx)
        val request = Request.Builder().url(requireNotNull(keys.getString("$id.url", null)))
            .post(body.put("action", action).put("accessCode", keys.getString("$id.code", null))
                .toString().toRequestBody("text/plain".toMediaType())).build()
        return http.newCall(request).apply {
            timeout().timeout(timeoutMs, TimeUnit.MILLISECONDS)
        }.execute().use { r ->
            check(r.isSuccessful)
            JSONObject(r.body!!.string()).also { check(it.getBoolean("ok")) }
        }
    }

    fun enqueue() {
        check(prefs.edit().putLong("duration", duration).putString("status", "Chờ mạng để tải lên")
            .putBoolean("pending", true).commit())
        val work = OneTimeWorkRequest.Builder(Upload::class.java)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(workDataOf("id" to id)).build()
        runCatching { formatLive() }
        WorkManager.getInstance(ctx).enqueueUniqueWork(id, ExistingWorkPolicy.KEEP, work).result.get()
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
        if (source != null) {
            val response = call("startAudioUpload", JSONObject().put("type", "upload")
                .put("title", title).put("startedAt", iso).put("durationMs", duration)
                .put("ext", "m4a").put("size", audio.length()))
            val session = response.getString("sessionId")
            prefs.edit().putString("session", session).apply()
            finalize(session, putAudio(response, audio))
            return
        }
        if (!File(dir, "live.txt").exists()) formatLive()
        val session = prefs.getString("session", null) ?: run {
            val all = JSONArray()
            tokens.forEachLine { all.put(JSONObject(it)) }
            call("saveTranscript", JSONObject().put("tokens", all).put("title", title)
                .put("startedAt", iso).put("durationMs", duration)).getString("sessionId")
                .also { check(prefs.edit().putString("session", it).commit()) }
        }
        val file = prefs.getString("file", null) ?: run {
            val upload = call("startAudioUpload", JSONObject().put("sessionId", session)
                .put("restart", true).put("ext", "m4a").put("size", audio.length()))
            putAudio(upload, audio).also { check(prefs.edit().putString("file", it).commit()) }
        }
        finalize(session, file)
    }

    private fun putAudio(upload: JSONObject, audio: File): String {
        val put = Request.Builder().url(upload.getString("uploadUrl"))
            .put(audio.asRequestBody("audio/mp4".toMediaType())).build()
        require(put.url.isHttps && put.url.host.endsWith(".googleapis.com"))
        return http.newCall(put).execute().use {
            check(it.isSuccessful)
            JSONObject(it.body!!.string()).getString("id")
        }
    }

    private fun finalize(session: String, file: String) {
        call("finalizeSession", JSONObject().put("sessionId", session).put("fileId", file))
    }
}

class Upload(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val m = Meeting(applicationContext, inputData.getString("id")!!)
        return try {
            m.prefs.edit().putString("status", "Đang tải lên…").apply()
            m.upload()
            check(m.prefs.edit().putString("status", "Đã gửi bản ghi lên Drive").putBoolean("pending", false).commit())
            vault(applicationContext).edit().remove(m.id + ".url").remove(m.id + ".code").apply()
            Result.success()
        } catch (_: Exception) {
            m.prefs.edit().putString("status", "Chưa gửi được, đã giữ bản ghi và sẽ thử lại").apply()
            Result.retry()
        }
    }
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
