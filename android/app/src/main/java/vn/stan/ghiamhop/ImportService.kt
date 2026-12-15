package vn.stan.ghiamhop

import android.app.*
import android.content.Intent
import android.os.PowerManager
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

class ImportService : Service() {
    companion object { val running = java.util.concurrent.ConcurrentHashMap.newKeySet<String>() }
    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("imports", "Tải tệp", NotificationManager.IMPORTANCE_LOW))
        val notification = Notification.Builder(this, "imports")
            .setSmallIcon(android.R.drawable.stat_sys_upload).setOnlyAlertOnce(true)
            .setContentTitle("Ghi âm họp")
        val id = intent.getStringExtra("id")!!
        val prefs = getSharedPreferences(id, 0)
        running.add(id)
        val compress = prefs.getBoolean("compress", true)
        fun update(percent: Int) {
            val label = if (percent < 100) "Đang nén tệp… $percent%" else "Đang tải lên…"
            prefs.edit().putString("phase", if (percent < 100) "compress" else "upload").putInt("percent", if (percent < 100) percent else 0).apply()
            startForeground(704, notification.setContentText(label).setProgress(100, percent, percent == 100).build())
        }
        update(if (compress) 0 else 100)
        val lock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ghiamhop:import")
        lock.acquire(6 * 3600000L)
        thread {
            val tmp = File(cacheDir, "$id.m4a")
            try {
                val m = Meeting(applicationContext, id)
                var last = 0
                val measuredMs = if (compress) transcode(this, intent.data!!, tmp) {
                    if (it > last) {
                        update(it)
                        last = it
                    }
                }
                else {
                    requireNotNull(contentResolver.openInputStream(intent.data!!)).use { input ->
                        tmp.outputStream().use { output -> input.copyTo(output) }
                    }
                    m.duration
                }
                require(tmp.length() in 1L until 49000000L) { "size" }
                update(100)
                m.prefs.edit().putLong("duration", measuredMs).apply()
                m.duration = measuredMs
                m.upload(tmp)
                prefs.edit().putBoolean("complete", true).apply()
            } catch (e: Exception) {
                val message = when (e.message) {
                    "size" -> "Tệp sau nén vẫn từ 49 MB. Hãy chia nhỏ tệp."
                    "duration" -> "Thời lượng không hợp lệ hoặc quá 300 phút."
                    else -> "Không nén hoặc tải được tệp. Kiểm tra định dạng, mạng và Cài đặt."
                }
                prefs.edit().putString("failure", message).apply()
                manager.cancel(id, 706)
                manager.notify(705, notification.setProgress(0, 0, false).setContentText(message).build())
            } finally {
                tmp.delete()
                running.remove(id)
                Meeting(applicationContext, id).untrack()
                if (!prefs.getBoolean("complete", false)) runCatching { vault(this).edit().remove("$id.url").remove("$id.code").apply() }
                if (lock.isHeld) lock.release()
                stopSelf(startId)
            }
        }
        return START_NOT_STICKY
    }
}
