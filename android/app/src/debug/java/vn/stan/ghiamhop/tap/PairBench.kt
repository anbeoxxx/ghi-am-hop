package vn.stan.ghiamhop.tap

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import kotlin.concurrent.thread

/** Broadcast chứ không phải màn hình, vì che Settings là mã ghép mất hiệu lực. */
class PairBench : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        Online.init(app)
        if (intent.hasExtra("record")) { record(app); return }
        val code = intent.getStringExtra("code")
        thread {
            val said = runCatching {
                if (code != null) AdbLink.pair(app, code, intent.getStringExtra("port")?.toInt())
                Log.i("GAHBench", "paired")
                AdbLink.start(app) { Log.i("GAHBench", it) }
                "ready wireless=${AdbLink.wireless(app)} secure=${AdbLink.canWrite(app)}"
            }.getOrElse { "error ${it.message}" }
            Log.i("GAHBench", "RESULT $said")
        }
    }

    /** Ghi thật 32 giây ở chế độ Họp online với backend giả, script giết bộ thu ở giây 10. */
    private fun record(app: Context) {
        fun say(s: String) = Log.i("GAHBench", s)
        val id = java.util.UUID.randomUUID().toString()
        val m = vn.stan.ghiamhop.Meeting(app, id)
        m.init(org.json.JSONObject().put("backend", "https://script.google.com/macros/s/TEST/exec").put("code", "x")
            .put("title", "thu").put("startedAt", "2027-01-02T02:00:00Z"), "bench")
        m.online = true
        vn.stan.ghiamhop.Recorder.current = m
        app.startForegroundService(Intent(app, vn.stan.ghiamhop.Recorder::class.java).setAction("start").putExtra("id", id))
        thread {
            for (i in 1..32) {
                Thread.sleep(1000)
                if (i % 3 == 0) say("t=$i up=${Online.source?.connected} far=${Online.source?.levelFar} near=${Online.source?.levelNear} warn=${m.warn} ms=${m.duration}")
            }
            m.stopping = true
            var n = 0
            while (vn.stan.ghiamhop.Recorder.current != null && n++ < 45) Thread.sleep(1000)
            val x = android.media.MediaExtractor()
            x.setDataSource(m.audio.path)
            val us = x.getTrackFormat(0).getLong(android.media.MediaFormat.KEY_DURATION)
            say("RECORD duration=${us / 1000} size=${m.audio.length()} status=${m.prefs.getString("status", "")}")
        }
    }
}
