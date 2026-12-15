package vn.stan.ghiamhop

import android.app.*
import android.content.Intent
import android.os.PowerManager
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

class ImportService : Service() {
    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("imports", "Tải tệp", NotificationManager.IMPORTANCE_LOW))
        val notification = Notification.Builder(this, "imports")
            .setSmallIcon(android.R.drawable.stat_sys_upload).setOnlyAlertOnce(true)
            .setContentTitle("Ghi âm họp")
        val id = intent.getStringExtra("id")!!
        val prefs = getSharedPreferences(id, 0)
        fun update(percent: Int) {
            val label = if (percent < 100) "Đang nén tệp… $percent%" else "Đang tải lên…"
            prefs.edit().putInt("percent", percent).apply()
            startForeground(704, notification.setContentText(label).setProgress(100, percent, percent == 100).build())
        }
        update(0)
        val lock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ghiamhop:import")
        lock.acquire(6 * 3600000L)
        thread {
            val tmp = File(cacheDir, "$id.m4a")
            try {
                val m = Meeting(applicationContext, id)
                var last = 0
                val measuredMs = transcode(this, intent.data!!, tmp) {
                    if (it > last) {
                        update(it)
                        last = it
                    }
                }
                require(tmp.length() in 1L until 49000000L) { "size" }
                update(100)
                m.prefs.edit().putLong("duration", measuredMs).apply()
                m.upload(tmp)
                prefs.edit().putBoolean("complete", true).apply()
            } catch (e: Exception) {
                val message = when (e.message) {
                    "size" -> "Tệp sau nén vẫn từ 49 MB. Hãy chia nhỏ tệp."
                    "duration" -> "Thời lượng không hợp lệ hoặc quá 300 phút."
                    else -> "Không nén hoặc tải được tệp. Kiểm tra định dạng, mạng và Cài đặt."
                }
                prefs.edit().putString("failure", message).apply()
                manager.notify(705, notification.setProgress(0, 0, false).setContentText(message).build())
            } finally {
                tmp.delete()
                runCatching { vault(this).edit().remove("$id.url").remove("$id.code").apply() }
                if (lock.isHeld) lock.release()
                stopSelf(startId)
            }
        }
        return START_NOT_STICKY
    }
}
