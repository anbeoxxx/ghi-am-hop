package vn.stan.ghiamhop.tap

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import kotlin.concurrent.thread

/** Không làm gì cả. Chỉ cần bật để Android cho app thu mic song song với cuộc gọi. */
class MicHelper : AccessibilityService() {
    companion object { @Volatile var on = false }
    override fun onServiceConnected() { on = true }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit
    override fun onUnbind(intent: Intent?): Boolean {
        on = false
        return super.onUnbind(intent)
    }
}

/** Đường dự phòng bằng cáp: script trên máy tính đưa token vào đây. */
class TokenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        runCatching {
            Tap.setToken(applicationContext, intent.getStringExtra("token")!!)
            getSharedPreferences("ui", 0).edit().putBoolean("online", true).commit()
        }
        finish()
    }
}

/** Nhận mã 6 số từ ô trả lời trên thông báo, vì rời màn hình Settings là mã mất hiệu lực. */
class PairService : Service() {
    companion object {
        private const val CHANNEL = "pair"
        private const val ID = 7
        @Volatile private var busy = false

        private fun build(ctx: Context, text: String, reply: Boolean): Notification {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Ghép bộ thu", NotificationManager.IMPORTANCE_HIGH)
                .apply { setSound(null, null) })
            val b = Notification.Builder(ctx, CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("GAH Online · nhập mã ghép").setContentText(text)
                .setStyle(Notification.BigTextStyle().bigText(text))
                .setOnlyAlertOnce(!reply).setOngoing(reply || busy)
            if (reply) {
                val pi = PendingIntent.getForegroundService(ctx, 0, Intent(ctx, PairService::class.java),
                    PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                b.addAction(Notification.Action.Builder(null, "Nhập mã 6 số", pi)
                    .addRemoteInput(RemoteInput.Builder("code").setLabel("Mã 6 số").build()).build())
            }
            return b.build()
        }

        fun ask(ctx: Context) = ctx.getSystemService(NotificationManager::class.java).notify(ID, build(ctx,
            "Trong Wireless debugging, chọn Pair device with pairing code, rồi kéo thông báo này xuống và nhập mã.", true))

        /** "123456" hoặc "123456 41234" (mã và cổng). */
        fun parse(text: CharSequence?): Pair<String, Int?>? {
            val parts = Regex("\\d+").findAll(text ?: "").map { it.value }.toList()
            val joined = parts.joinToString("")
            return when {
                parts.size == 2 && parts[0].length == 6 && (parts[1].toIntOrNull() ?: 0) in 1024..65535 ->
                    parts[0] to parts[1].toInt()
                joined.length == 6 -> joined to null
                else -> null
            }
        }
    }

    override fun onBind(intent: Intent?) = null

    private fun show(text: String, reply: Boolean = false) =
        getSystemService(NotificationManager::class.java).notify(ID, build(this, text, reply))

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(ID, build(this, "Đang ghép…", false), ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
        if (busy) return START_NOT_STICKY
        val code = parse(intent?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence("code"))
        if (code == null) {
            done("Mã phải có 6 số. Nhập lại.", true)
            return START_NOT_STICKY
        }
        busy = true
        thread(name = "pair") {
            var text = "Xong. Bộ thu đã sẵn sàng, mở lại GAH Online."
            var again = false
            try {
                Online.init(applicationContext)
                AdbLink.pair(applicationContext, code.first, code.second)
                Online.note("paired")
                try {
                    show("Đã ghép. Đang bật bộ thu…")
                    Thread.sleep(1500)
                    Online.refresh(applicationContext, true)
                    if (Online.receiver != Online.Receiver.READY) text = "Đã ghép nhưng bộ thu chưa bật: ${Online.detail}"
                } catch (e: Exception) { text = "Đã ghép nhưng bộ thu chưa bật: ${e.message}" }
            } catch (e: Exception) {
                text = e.message ?: e.toString()
                again = true
                Online.detail = text
                Online.note("pair failed: $text")
            }
            busy = false
            mainExecutor.execute { done(text, again) }
        }
        return START_NOT_STICKY
    }

    private fun done(text: String, reply: Boolean) {
        stopForeground(STOP_FOREGROUND_DETACH)
        show(text, reply)
        stopSelf()
    }

    override fun onTimeout(startId: Int) = done("Quá lâu chưa xong. Mở lại hộp mã và nhập mã mới.", true)
}
