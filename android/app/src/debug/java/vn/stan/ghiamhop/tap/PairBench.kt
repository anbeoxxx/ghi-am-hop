package vn.stan.ghiamhop.tap

import android.app.Activity
import android.os.Bundle
import android.util.Log
import kotlin.concurrent.thread

class PairBench : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = applicationContext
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
