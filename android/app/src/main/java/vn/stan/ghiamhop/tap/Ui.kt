package vn.stan.ghiamhop.tap

import android.Manifest.permission.POST_NOTIFICATIONS
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.content.res.ColorStateList
import android.graphics.Color
import android.media.AudioDeviceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File
import kotlin.concurrent.thread
import vn.stan.ghiamhop.Recorder

private val NAVY = Color.rgb(0, 54, 94)
private val TEAL = Color.rgb(0, 127, 147)
private val RED = Color.rgb(200, 30, 24)
private fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()

/** Thanh mỏng trên cùng: chọn Micro hay Họp online, tình trạng bộ thu, mức tiếng hai phía. */
class OnlineBar(private val act: Activity) : LinearLayout(act) {
    private val prefs = act.getSharedPreferences("ui", 0)
    private val ticker = Handler(Looper.getMainLooper())
    private var running = false
    private var checking = false
    private var lastCheck = 0L
    private var autoTried = false

    private fun button(label: String, tap: () -> Unit) = Button(act).apply {
        text = label
        isAllCaps = false
        textSize = 13f
        minWidth = 0
        minimumWidth = 0
        minHeight = act.dp(40)
        minimumHeight = act.dp(40)
        setPadding(act.dp(12), 0, act.dp(12), 0)
        setOnClickListener { tap() }
    }
    private fun meter(label: String): Pair<LinearLayout, ProgressBar> {
        val p = ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 60
            progressTintList = ColorStateList.valueOf(Color.rgb(90, 220, 150))
        }
        return LinearLayout(act).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(TextView(act).apply { text = label; setTextColor(Color.WHITE); textSize = 12f })
            addView(p, LayoutParams(0, act.dp(16), 1f).apply { marginStart = act.dp(6); marginEnd = act.dp(10) })
        } to p
    }

    private val mic = button("Micro") { choose(false) }
    private val call = button("Họp online") { choose(true) }
    private val state = TextView(act).apply { setTextColor(Color.WHITE); textSize = 13f; maxLines = 2 }
    private val action = button("Bộ thu") { act.startActivity(Intent(act, SetupActivity::class.java)) }
    private val mute = button("Tắt giọng anh") { Online.source?.let { it.muted = !it.muted }; draw() }
    private val far = meter("Người kia")
    private val near = meter("Anh")
    private val meters = LinearLayout(act).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(far.first, LayoutParams(0, WRAP_CONTENT, 1f))
        addView(near.first, LayoutParams(0, WRAP_CONTENT, 1f))
        addView(mute)
    }
    private val alarm = TextView(act).apply {
        setTextColor(Color.WHITE)
        textSize = 14f
        setPadding(act.dp(10), act.dp(6), act.dp(10), act.dp(6))
    }

    init {
        orientation = VERTICAL
        setBackgroundColor(NAVY)
        setPadding(act.dp(8), act.dp(2), act.dp(8), act.dp(2))
        addView(LinearLayout(act).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(mic)
            addView(call)
            addView(state, LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = act.dp(8) })
            addView(action)
        })
        addView(meters)
        addView(alarm)
    }

    private fun choose(online: Boolean) {
        if (Recorder.current != null) {
            Toast.makeText(act, "Dừng ghi rồi mới đổi được", Toast.LENGTH_SHORT).show()
            return
        }
        prefs.edit().putBoolean("online", online).apply()
        autoTried = false
        lastCheck = 0
        if (!online) thread { Tap.command(act.applicationContext, Wire.DISARM) }
        draw()
    }

    /** Bật bộ thu; chưa ghép thì mở màn hình hướng dẫn. */
    fun launchReceiver() {
        if (!AdbLink.paired(act)) {
            act.startActivity(Intent(act, SetupActivity::class.java))
            return
        }
        check(true)
    }

    private fun check(launch: Boolean) {
        if (checking) return
        checking = true
        val app = act.applicationContext
        thread(name = "receiver-check") {
            try { Online.refresh(app, launch) } finally {
                checking = false
                post { draw() }
            }
        }
    }

    fun start() {
        running = true
        ticker.removeCallbacksAndMessages(null)
        tick()
    }

    fun stop() {
        running = false
        ticker.removeCallbacksAndMessages(null)
    }

    private fun tick() {
        if (!running) return
        val now = System.currentTimeMillis()
        if (Online.enabled(act) && Recorder.current == null && now - lastCheck !in 0..4000 && !checking) {
            lastCheck = now
            // Mở app ở chế độ Họp online thì tự bật lại một lần.
            val launch = !autoTried && AdbLink.paired(act) && Online.receiver != Online.Receiver.READY
            if (launch) autoTried = true
            check(launch)
        }
        draw()
        ticker.postDelayed(::tick, 250)
    }

    private fun paint(b: Button, on: Boolean) {
        b.backgroundTintList = ColorStateList.valueOf(if (on) TEAL else Color.rgb(225, 232, 238))
        b.setTextColor(if (on) Color.WHITE else NAVY)
    }

    private fun draw() {
        val m = Recorder.current
        val source = Online.source
        val online = m?.online ?: Online.enabled(act)
        paint(mic, !online)
        paint(call, online)
        state.text = when {
            !online -> "Ghi bằng mic của máy"
            m != null && source != null -> if (source.connected) "Đang thu hai phía" else "Đang nối bộ thu…"
            Online.receiver == Online.Receiver.READY -> if (Online.detail.isBlank()) "Bộ thu sẵn sàng" else Online.detail
            Online.receiver == Online.Receiver.STARTING -> Online.detail.ifBlank { "Đang bật bộ thu…" }
            else -> Online.detail.ifBlank { "Bộ thu chưa bật" }
        }
        action.visibility = if (online) View.VISIBLE else View.GONE
        meters.visibility = if (source != null) View.VISIBLE else View.GONE
        if (source != null) {
            far.second.progress = (source.levelFar + 60).coerceIn(0, 60)
            near.second.progress = (source.levelNear + 60).coerceIn(0, 60)
            mute.text = if (source.muted) "Bật giọng anh" else "Tắt giọng anh"
            paint(mute, source.muted)
        }
        val w = if (m?.paused == true) null else source?.warn
        alarm.visibility = if (w != null) View.VISIBLE else View.GONE
        if (w != null) {
            alarm.text = w.text
            alarm.setBackgroundColor(if (w.red) RED else Color.rgb(150, 100, 0))
        }
    }
}

/** Màn hình bật bộ thu lần đầu. Tên mục giữ tiếng Anh vì S11 để giao diện tiếng Anh. */
class SetupActivity : Activity() {
    private val ticker = Handler(Looper.getMainLooper())
    private lateinit var steps: List<Pair<TextView, () -> String>>
    private lateinit var status: TextView
    @Volatile private var busy = false

    private fun open(vararg actions: String) {
        for (a in actions) if (runCatching { startActivity(Intent(a)) }.isSuccess) return
        Toast.makeText(this, "Mở Settings bằng tay", Toast.LENGTH_SHORT).show()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Online.init(applicationContext)
        val app = applicationContext
        val list = ArrayList<Pair<TextView, () -> String>>()
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(12), dp(20), dp(24))
        }
        fun text(size: Float) = TextView(this).apply {
            textSize = size
            setTextColor(Color.rgb(20, 30, 40))
            setPadding(0, dp(10), 0, dp(2))
        }
        fun button(label: String, tap: () -> Unit) = body.addView(Button(this).apply {
            text = label
            isAllCaps = false
            setOnClickListener { tap() }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        fun step(say: () -> String) = text(15f).also { body.addView(it); list.add(it to say) }
        fun mark(v: Boolean?) = when (v) { true -> "✓ "; false -> "○ "; null -> "• " }

        text(22f).also { it.text = "Bộ thu Họp online"; body.addView(it) }
        status = text(17f).also { body.addView(it) }
        button("Bật bộ thu") { run { Online.refresh(app, true) } }
        step { "• 1. Tắt Auto Blocker: Settings > Security and privacy > Auto Blocker > Off. Máy không cho app đọc mục này, anh tự kiểm." }
        button("Mở Security") { open(Settings.ACTION_SECURITY_SETTINGS, Settings.ACTION_SETTINGS) }
        step { mark(AdbLink.usb(app)) + "2. Bật USB debugging trong Developer options. Chưa có mục này: Settings > About tablet > Software information, chạm Build number 7 lần." }
        button("Mở Developer options") { open(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS, Settings.ACTION_DEVICE_INFO_SETTINGS) }
        step { mark(if (AdbLink.onWifi(app)) AdbLink.wireless(app) == true || AdbLink.paired(app) else false) +
            "3. Nối Wi-Fi, bật Wireless debugging (máy hỏi thì chọn Always allow on this network)." }
        step { mark(AdbLink.paired(app)) + "4. Ghép một lần: bấm nút dưới, vào Wireless debugging > Pair device with pairing code. Giữ hộp mã mở, kéo thông báo GAH Online xuống, bấm Nhập mã 6 số." }
        button("Hiện ô nhập mã rồi mở Developer options") { pair() }
        step { mark(if (MicHelper.on) true else null) + "5. Chỉ khi app báo không thu được giọng anh: bật Settings > Accessibility > Installed apps > GAH Online. Nếu bị chặn: App info của GAH Online > ⋮ > Allow restricted settings." }
        button("Mở Accessibility") { open(Settings.ACTION_ACCESSIBILITY_SETTINGS) }
        step { "• Bộ thu hay tắt khi khóa màn hình: Developer options > Default USB configuration > No data transfer. Khởi động lại máy thì mở app khi có Wi-Fi để bật lại." }
        button("Gửi báo cáo kỹ thuật") { report() }
        button("Tắt bộ thu và gỡ lỗi (trước khi mở app ngân hàng)") {
            AlertDialog.Builder(this).setTitle("Tắt bộ thu, USB debugging và Wireless debugging?")
                .setMessage("Muốn ghi Họp online lại thì vào đây bấm Bật bộ thu, cần Wi-Fi.")
                .setNegativeButton("Không", null)
                .setPositiveButton("Tắt") { _, _ ->
                    if (Recorder.current != null) Toast.makeText(this, "Dừng ghi trước", Toast.LENGTH_SHORT).show()
                    else run {
                        Online.detail = "Đã tắt"
                        try { AdbLink.turnOff(app) } catch (e: Exception) { Online.detail = e.message ?: "$e" }
                        Online.receiver = Online.Receiver.OFF
                        getSharedPreferences("ui", 0).edit().putBoolean("online", false).apply()
                    }
                }.show()
        }
        steps = list
        setContentView(ScrollView(this).apply {
            addView(body)
            setOnApplyWindowInsetsListener { v, insets ->
                val b = insets.getInsets(android.view.WindowInsets.Type.systemBars() or
                    android.view.WindowInsets.Type.displayCutout())
                v.setPadding(b.left, b.top, b.right, b.bottom)
                insets
            }
        })
        if (checkSelfPermission(POST_NOTIFICATIONS) != PERMISSION_GRANTED) requestPermissions(arrayOf(POST_NOTIFICATIONS), 1)
    }

    private fun run(block: () -> Unit) {
        if (busy) return
        busy = true
        getSharedPreferences("ui", 0).edit().putBoolean("online", true).apply()
        thread { try { block() } finally { busy = false } }
    }

    private fun pair() {
        if (checkSelfPermission(POST_NOTIFICATIONS) != PERMISSION_GRANTED) {
            requestPermissions(arrayOf(POST_NOTIFICATIONS), 1)
            Toast.makeText(this, "Cho phép thông báo rồi bấm lại", Toast.LENGTH_LONG).show()
            return
        }
        getSharedPreferences("ui", 0).edit().putBoolean("online", true).apply()
        PairService.ask(this)
        open(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS)
    }

    private fun report() {
        val outs = getSystemService(android.media.AudioManager::class.java)
            .getDevices(android.media.AudioManager.GET_DEVICES_ALL)
            .joinToString { d: AudioDeviceInfo -> "${if (d.isSink) "out" else "in"}:${d.type}" }
        val dir = File(cacheDir, "report").apply { mkdirs() }
        val f = File(dir, "gah-online-bao-cao.txt")
        runCatching {
            f.writeText("GAH Online ${packageManager.getPackageInfo(packageName, 0).versionName}\n" +
                "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (sdk ${Build.VERSION.SDK_INT}), ${Build.DISPLAY}\n" +
                "usb=${AdbLink.usb(this)} wireless=${AdbLink.wireless(this)} paired=${AdbLink.paired(this)} " +
                "secure=${AdbLink.canWrite(this)} helper=${MicHelper.on} receiver=${Online.receiver} ${Online.detail}\n" +
                "devices $outs\n\n")
            for (name in listOf("online-log.txt.old", "online-log.txt"))
                File(filesDir, name).takeIf { it.exists() }?.let { f.appendBytes(it.readBytes()) }
            val uri = FileProvider.getUriForFile(this, "$packageName.report", f)
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Gửi báo cáo"))
        }.onFailure { Toast.makeText(this, "Không tạo được báo cáo: $it", Toast.LENGTH_LONG).show() }
    }

    private fun tick() {
        status.text = when {
            Online.receiver == Online.Receiver.READY -> "Bộ thu sẵn sàng. Quay lại app và bấm Ghi."
            busy || Online.receiver == Online.Receiver.STARTING -> Online.detail.ifBlank { "Đang bật bộ thu…" }
            else -> "Bộ thu chưa bật. " + Online.detail
        }
        steps.forEach { (view, say) -> say().let { if (view.text.toString() != it) view.text = it } }
        ticker.postDelayed(::tick, 500)
    }

    override fun onResume() {
        super.onResume()
        tick()
        if (!busy) thread { Online.refresh(applicationContext, false) }
    }

    override fun onPause() {
        ticker.removeCallbacksAndMessages(null)
        super.onPause()
    }
}
