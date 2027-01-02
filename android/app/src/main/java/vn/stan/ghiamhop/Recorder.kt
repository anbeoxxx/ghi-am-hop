package vn.stan.ghiamhop

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.PowerManager
import kotlin.concurrent.thread

class Recorder : Service() {
    companion object {
        @Volatile var current: Meeting? = null
    }
    override fun onBind(intent: Intent?) = null

    private fun notification(m: Meeting): Notification {
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        fun action(label: String, cmd: String) = Notification.Action.Builder(null, label,
            PendingIntent.getService(this, 0, Intent(this, Recorder::class.java).setAction(cmd)
                .putExtra("id", m.id), flags)).build()
        val b = Notification.Builder(this, "record")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Đang ghi: " + m.title)
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags))
            .setOngoing(true).setOnlyAlertOnce(true)
            .setWhen(System.currentTimeMillis() - m.duration)
            .setUsesChronometer(!m.paused && !m.stopping)
        if (android.os.Build.VERSION.SDK_INT >= 31)
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if (m.paused) b.setContentText("Tạm dừng · " + android.text.format.DateUtils.formatElapsedTime(m.duration / 1000))
        if (!m.stopping) {
            b.addAction(if (m.paused) action("Tiếp tục", "resume") else action("Tạm dừng", "pause"))
            b.addAction(action("Dừng", "stop"))
            if (!m.paused) m.warn?.let {
                b.setContentTitle("⚠ " + it).setContentText(m.title)
                b.setStyle(Notification.BigTextStyle().bigText(m.title))
            }
        } else b.setContentText("Đang lưu…")
        return b.build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val m = current
        if (m == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent == null || intent.getStringExtra("id") != m.id) return START_NOT_STICKY
        val manager = getSystemService(NotificationManager::class.java)!!
        when (intent.action) {
            "start" -> {
                manager.createNotificationChannel(NotificationChannel("record", "Ghi âm", NotificationManager.IMPORTANCE_LOW))
                startForeground(1, notification(m), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                val lock = getSystemService(PowerManager::class.java)!!
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GhiAmHop:Mic")
                m.onWarn = { fresh ->
                    mainExecutor.execute {
                        if (current === m && !m.stopping) manager.notify(1, notification(m))
                        if (fresh) runCatching {
                            getSystemService(android.os.VibratorManager::class.java).defaultVibrator
                                .vibrate(android.os.VibrationEffect.createOneShot(600, 255))
                        }
                    }
                }
                thread(name = "AudioRecord") {
                    try {
                        lock.acquire()
                        capture(m)
                    } catch (_: Exception) {
                        m.prefs.edit().putString("status", "Lỗi ghi hoặc lưu. Kiểm tra mic và bộ nhớ máy.")
                            .putLong("duration", m.duration).commit()
                    } finally {
                        if (lock.isHeld) lock.release()
                        mainExecutor.execute {
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            current = null
                            stopSelf()
                        }
                    }
                }
                return START_NOT_STICKY
            }
            "pause" -> m.paused = true
            "resume" -> m.paused = false
            "stop" -> m.stopping = true
        }
        manager.notify(1, notification(m))
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        current?.stopping = true
        super.onDestroy()
    }
}
