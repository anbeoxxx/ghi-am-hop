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
}
