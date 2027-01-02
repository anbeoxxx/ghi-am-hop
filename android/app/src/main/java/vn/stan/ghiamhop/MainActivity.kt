package vn.stan.ghiamhop

import android.Manifest.permission.*
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.*
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import okhttp3.Request
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import android.widget.EditText
import android.widget.Toast
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.UUID
import vn.stan.ghiamhop.tap.Online
import vn.stan.ghiamhop.tap.OnlineBar
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val ui by lazy { getSharedPreferences("ui", 0) }
    private val disk = Executors.newSingleThreadExecutor()
    private val page by lazy { ui.getString("page", "https://anbeoxxx.github.io/ghi-am-hop/")!! }
    private var chooser: ValueCallback<Array<Uri>>? = null

    private var selectedAudio: Uri? = null

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != 701) return super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data ?: data?.clipData?.takeIf { it.itemCount == 1 }?.getItemAt(0)?.uri
        selectedAudio = uri?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        chooser?.onReceiveValue(
            if (resultCode == RESULT_OK && uri != null && uri.scheme == "content") arrayOf(uri) else null
        )
        chooser = null
    }

    private var pending: (() -> Unit)? = null

    private val release = "https://github.com/anbeoxxx/ghi-am-hop/releases/download/android-online/"
    private val installed by lazy { packageManager.getPackageInfo(packageName, 0).longVersionCode }
    private lateinit var update: Button
    private lateinit var bar: OnlineBar

    override fun onPause() {
        bar.stop()
        super.onPause()
    }

    private fun showUpdate() {
        update.visibility = if (Recorder.current == null && ui.getLong("latest", 0) > installed)
            View.VISIBLE else View.GONE
    }

    override fun onResume() {
        super.onResume()
        bar.start()
        showUpdate()
        val now = System.currentTimeMillis()
        if (Recorder.current == null && now - ui.getLong("retryAt", 0) !in 0L until 60000L) {
            ui.edit().putLong("retryAt", now).apply()
            disk.execute { if (Recorder.current == null) runCatching { retry(null, null) } }
        }
        if (Recorder.current != null || now - ui.getLong("checked", 0) in 0L until TimeUnit.HOURS.toMillis(6)) return
        ui.edit().putLong("checked", now).apply()
        thread {
            val code = runCatching {
                val request = Request.Builder().url(release + "version.json").build()
                http.newCall(request).apply { timeout().timeout(12, TimeUnit.SECONDS) }.execute().use {
                    check(it.isSuccessful)
                    JSONObject(it.body!!.string()).getLong("versionCode")
                }
            }.getOrNull() ?: return@thread
            ui.edit().putLong("latest", code).apply()
            runOnUiThread { if (!isDestroyed) showUpdate() }
        }
    }

    private fun settings() {
        val field = EditText(this).apply { setText(page) }
        AlertDialog.Builder(this).setTitle("Chỉ dùng trang HTTPS tin cậy có quyền ghi âm")
            .setView(field).setNegativeButton("Hủy", null)
            .setPositiveButton("Lưu") { _, _ ->
                val next = field.text.toString().trim()
                val uri = Uri.parse(next)
                if (uri.scheme == "https" && !uri.host.isNullOrEmpty() && uri.userInfo == null &&
                    !next.contains('\\') && Recorder.current == null) {
                    ui.edit().putString("page", next).apply()
                    recreate()
                } else Toast.makeText(this, "Kiểm tra URL và dừng ghi trước", Toast.LENGTH_LONG).show()
            }.show()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        Online.init(applicationContext)
        bar = OnlineBar(this)
        update = Button(this).apply {
            text = "Có bản mới - Cài đặt"
            visibility = View.GONE
            setOnClickListener {
                if (Recorder.current == null) runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release + "gah-online.apk")))
                }.onFailure { Toast.makeText(context, "Không mở được trình duyệt", Toast.LENGTH_SHORT).show() }
            }
        }
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(bar)
            addView(update)
            addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        }
        setContentView(layout)
        layout.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() or
                    android.view.WindowInsets.Type.displayCutout())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            }
            insets
        }
        web.setOnLongClickListener { settings(); true }
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams
            ): Boolean {
                if (view.url != page || chooser != null) return false
                chooser = callback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    // Some document providers omit MIME. Web validates the signature.
                }
                try {
                    startActivityForResult(intent, 701)
                } catch (_: android.content.ActivityNotFoundException) {
                    chooser = null
                    callback.onReceiveValue(null)
                }
                return true
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.toString() == page) return false
                if (request.isForMainFrame && request.url.scheme == "https")
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                recreate()
                return true
            }
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Toast.makeText(this, "Cập nhật Android System WebView", Toast.LENGTH_LONG).show()
            return
        }
        val origin = "https://" + Uri.parse(page).authority
        WebViewCompat.addWebMessageListener(web, "AndroidAudio", setOf(origin)) { view, msg, _, main, reply ->
            if (main && view.url == page) {
                runCatching { handle(JSONObject(msg.data!!), reply) }
                    .onFailure { reply.postMessage("{\"error\":true}") }
            }
        }
        web.loadUrl(page)
    }

    private fun retry(job: String?, data: JSONObject?): JSONObject {
        val running = org.json.JSONArray()
        val queued = org.json.JSONArray()
        for ((key, owner) in getSharedPreferences("transfers", 0).all) {
            if (owner != page || (job != null && job != key)) continue
            val m = Meeting(applicationContext, key)
            val p = m.prefs
            val idle = Sending.whileIdle(key) {
                if (!p.getBoolean("pending", false)) return@whileIdle
                if (p.getString("reason", "") == "DENIED" && data != null && data.optString("code").isNotBlank()) {
                    val keys = vault(applicationContext)
                    if (keys.getString("$key.url", null) == data.optString("backend"))
                        check(keys.edit().putString("$key.code", data.getString("code"))
                            .putString("$page.code", data.getString("code")).commit())
                }
                p.edit().putInt("attempts", 0).putLong("nextAt", 0).apply()
                m.schedule(androidx.work.ExistingWorkPolicy.REPLACE)
                queued.put(key)
            }
            if (!idle) running.put(key)
        }
        return JSONObject().put("running", running).put("queued", queued)
    }

    private fun handle(data: JSONObject, reply: JavaScriptReplyProxy) {
        val cmd = data.getString("cmd")
        val id = ui.getString(page, null)
        when (cmd) {
            "importName" -> {
                val uri = requireNotNull(selectedAudio)
                val column = android.provider.OpenableColumns.DISPLAY_NAME
                Thread {
                    val name = runCatching {
                        contentResolver.query(uri, arrayOf(column), null, null, null)?.use {
                            if (it.moveToFirst()) it.getString(it.getColumnIndexOrThrow(column)) else null
                        }
                    }.getOrNull()
                    runOnUiThread { reply.postMessage(JSONObject().put("direct", true).put("name", name).toString()) }
                }.start()
            }
            "importAudio" -> {
                val uri = requireNotNull(selectedAudio)
                require(pending == null)
                val launch = {
                    runCatching {
                        val key = UUID.randomUUID().toString()
                        val m = Meeting(applicationContext, key)
                        val ms = data.optLong("durationMs", 0L)
                        require(ms in 0L..18000000L)
                        m.init(data, page, importing = true)
                        val ext = data.optString("ext", "m4a")
                        require(ext in setOf("m4a","mp3","wav","aac","ogg","opus","webm","amr","flac","mp4"))
                        m.prefs.edit().putString("ext", ext).putBoolean("compress", data.optBoolean("compress", true)).putLong("duration", ms).apply()
                        startForegroundService(Intent(this, ImportService::class.java).setData(uri).putExtra("id", key))
                        selectedAudio = null
                        reply.postMessage(JSONObject().put("job", key).toString())
                    }.onFailure { reply.postMessage("{\"error\":true}") }
                    Unit
                }
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(POST_NOTIFICATIONS) != PERMISSION_GRANTED) {
                    pending = launch
                    requestPermissions(arrayOf(POST_NOTIFICATIONS), 2)
                } else launch()
            }
            "retry" -> {
                val job = if (data.has("job")) UUID.fromString(data.getString("job")).toString() else null
                disk.execute {
                    val result = runCatching { retry(job, data) }.getOrElse { JSONObject().put("error", true) }
                    runOnUiThread { if (!isDestroyed) reply.postMessage(result.toString()) }
                }
            }
            "transfers" -> {
                val jobs = org.json.JSONArray()
                for ((key, owner) in getSharedPreferences("transfers", 0).all) {
                    if (owner != page) continue
                    val p = getSharedPreferences(key, 0)
                    if (!p.getBoolean("pending", false) && !ImportService.running.contains(key)) continue
                    val running = Sending.running(key) || ImportService.running.contains(key)
                    jobs.put(JSONObject().put("canRetry", p.getBoolean("pending", false))
                        .put("running", running).put("reason", p.getString("reason", ""))
                        .put("failedAt", p.getLong("failedAt", 0)).put("attempts", p.getInt("attempts", 0))
                        .put("nextAt", p.getLong("nextAt", 0)).put("job", key).put("title", p.getString("title", ""))
                        .put("startedAt", p.getString("iso", "")).put("durationMs", p.getLong("duration", 0))
                        .put("sessionId", p.getString("session", null)).put("phase", if (running) p.getString("phase", "upload") else "waiting")
                        .put("percent", p.getInt("percent", 0)).put("type", if (p.contains("ext")) "upload" else "record"))
                }
                reply.postMessage(JSONObject().put("jobs", jobs).toString())
            }
            "importStatus" -> {
                val key = UUID.fromString(data.getString("job")).toString()
                val p = getSharedPreferences(key, 0)
                reply.postMessage(JSONObject().put("percent", p.getInt("percent", 0))
                    .put("phase", p.getString("phase", null)).put("failure", p.getString("failure", null)).put("complete", p.getBoolean("complete", false))
                    .put("sessionId", p.getString("session", null)).toString())
            }
            "checkDelete", "delete" -> {
                val sessionId = data.getString("sessionId")
                require(sessionId.isNotBlank())
                disk.execute {
                    val json = runCatching {
                        val result = JSONObject()
                        for (dir in filesDir.listFiles().orEmpty()) {
                            val local = dir.name
                            if (!dir.isDirectory || runCatching { UUID.fromString(local).toString() }.getOrNull() != local) continue
                            val prefs = getSharedPreferences(local, 0)
                            if (prefs.getString("session", null) != sessionId) continue
                            check(Recorder.current?.id != local && !prefs.getBoolean("pending", false))
                            result.put("id", local)
                            if (cmd == "delete") {
                                androidx.work.WorkManager.getInstance(applicationContext)
                                    .cancelUniqueWork(local).result.get()
                                check(vault(applicationContext).edit().remove("$local.url").remove("$local.code").commit())
                                if (ui.getString(page, null) == local) check(ui.edit().remove(page).commit())
                                check(dir.deleteRecursively())
                                check(deleteSharedPreferences(local))
                            }
                        }
                        result.toString()
                    }.getOrDefault("{\"error\":true}")
                    runOnUiThread { if (!isDestroyed) reply.postMessage(json) }
                }
            }
            "settings" -> {
                val prefs = vault(applicationContext)
                reply.postMessage(JSONObject().put("backend", prefs.getString("$page.backend", null))
                    .put("code", prefs.getString("$page.code", null)).toString())
            }
            "read" -> {
                showUpdate()
                if (id == null) {
                    reply.postMessage("{}")
                    return
                }
                val active = Recorder.current?.takeIf { it.id == id }
                val offset = if (id == data.optString("id")) data.optLong("offset") else 0L
                disk.execute {
                    val json = runCatching {
                        (active ?: Meeting(applicationContext, id)).snapshot(offset, active != null).toString()
                    }.getOrDefault("{\"error\":true}")
                    runOnUiThread { if (!isDestroyed) reply.postMessage(json) }
                }
            }
            "start" -> {
                require(Recorder.current == null && pending == null)
                var online = Online.enabled(this)
                val launch = {
                    runCatching {
                        check(checkSelfPermission(RECORD_AUDIO) == PERMISSION_GRANTED)
                        check(Recorder.current == null && !isFinishing)
                        val uuid = UUID.fromString(data.getString("id")).toString()
                        val m = Meeting(applicationContext, uuid)
                        m.init(data, page)
                        m.online = online
                        Recorder.current = m
                        showUpdate()
                        try {
                            startForegroundService(Intent(this, Recorder::class.java).setAction("start").putExtra("id", uuid))
                        } catch (e: Exception) {
                            Recorder.current = null
                            showUpdate()
                            throw e
                        }
                        reply.postMessage("{}")
                    }.onFailure { reply.postMessage("{\"error\":true}") }
                    Unit
                }
                val permissions = mutableListOf(RECORD_AUDIO)
                if (Build.VERSION.SDK_INT >= 33) permissions.add(POST_NOTIFICATIONS)
                val go = {
                    if (permissions.any { checkSelfPermission(it) != PERMISSION_GRANTED }) {
                        pending = launch
                        requestPermissions(permissions.toTypedArray(), 1)
                    } else launch()
                }
                // Không bao giờ tự ghi câm: bộ thu chưa chạy thì hỏi trước.
                if (!online || Online.receiver == Online.Receiver.READY) go()
                else {
                    var answered = false
                    AlertDialog.Builder(this).setTitle("Bộ thu Họp online chưa bật")
                        .setMessage("Ghi lúc này chỉ có mic, không có tiếng người kia." +
                            (if (Online.detail.isBlank()) "" else "\n\n" + Online.detail))
                        .setPositiveButton("Bật bộ thu") { _, _ -> bar.launchReceiver() }
                        .setNegativeButton("Ghi bằng Micro") { _, _ -> answered = true; online = false; go() }
                        .setNeutralButton("Hủy", null)
                        .setOnDismissListener { if (!answered) reply.postMessage("{\"error\":true}") }
                        .show()
                }
            }
            "pause", "resume", "stop" -> {
                require(id == data.getString("id"))
                if (Recorder.current?.id == id)
                    startService(Intent(this, Recorder::class.java).setAction(cmd).putExtra("id", id))
                reply.postMessage("{}")
            }
            else -> error("command")
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        val action = pending
        pending = null
        action?.invoke()
    }

    override fun onDestroy() {
        disk.shutdown()
        chooser?.onReceiveValue(null)
        chooser = null
        web.destroy()
        super.onDestroy()
    }
}
