package vn.stan.ghiamhop.tap

import android.Manifest.permission.WRITE_SECURE_SETTINGS
import android.content.Context
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.SystemClock.elapsedRealtime
import android.provider.Settings
import android.util.Log
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.AdbConnection
import io.github.muntashirakon.adb.AdbPairingRequiredException
import java.io.BufferedReader
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Lỗi có câu tiếng Việt cho người dùng. */
class Say(message: String) : Exception(message)

/**
 * App tự nối vào Wireless debugging của chính máy qua 127.0.0.1, khởi động bộ thu rồi đóng phiên.
 * Cách làm theo AdbTransport và DaemonLauncher của JemRec (Apache-2.0), viết gọn lại.
 */
object AdbLink {
    private const val TAG = "GAHOnline"
    private const val LOG = "/data/local/tmp/gah-online.log"
    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "adb-timer").apply { isDaemon = true } }

    private class Manager(ctx: Context) : AbsAdbConnectionManager() {
        private val id = AdbIdentity.getOrCreate(ctx)
        init {
            setApi(Build.VERSION.SDK_INT)
            setTimeout(10, TimeUnit.SECONDS)
        }
        override fun getPrivateKey() = id.privateKey
        override fun getCertificate() = id.certificate
        override fun getDeviceName() = "GAH Online"
    }

    fun paired(ctx: Context) = ctx.getSharedPreferences("ui", 0).getBoolean("adbPaired", false)
    fun canWrite(ctx: Context) = ctx.checkSelfPermission(WRITE_SECURE_SETTINGS) == PERMISSION_GRANTED
    private fun read(ctx: Context, key: String) =
        runCatching { Settings.Global.getInt(ctx.contentResolver, key, -1) }.getOrDefault(-1)
    /** null khi Android không cho đọc. */
    fun usb(ctx: Context) = read(ctx, "adb_enabled").let { if (it < 0) null else it == 1 }
    fun wireless(ctx: Context) = read(ctx, "adb_wifi_enabled").let { if (it < 0) null else it == 1 }

    fun onWifi(ctx: Context): Boolean {
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        return cm.allNetworks.any {
            cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
        }
    }

    private fun <T> within(ms: Long, stop: () -> Unit, block: () -> T): T {
        val job = timer.schedule({ runCatching(stop) }, ms, TimeUnit.MILLISECONDS)
        try { return block() } finally { job.cancel(false) }
    }

    @Synchronized fun pair(ctx: Context, code: String, typedPort: Int?) {
        if (!onWifi(ctx)) throw Say("Chưa có Wi-Fi. Nối Wi-Fi rồi thử lại.")
        val mgr = Manager(ctx)
        /** false khi cổng này không có ai nghe (mDNS còn thấy máy khác trong mạng). */
        fun attempt(port: Int): Boolean {
            val ok = try { mgr.pair(Wire.HOST, port, code) } catch (e: Exception) {
                Log.w(TAG, "pair: $e")
                if (generateSequence<Throwable>(e) { it.cause }.take(9).any { it is ConnectException }) return false
                throw Say("Ghép không được (${short(e)}). Mở lại hộp mã để lấy mã mới rồi nhập lại.")
            }
            if (!ok) throw Say("Mã không đúng. Mở lại hộp mã để lấy mã mới.")
            return true
        }
        val done = if (typedPort != null) attempt(typedPort) else MdnsLook(ctx, MdnsLook.PAIRING).use { look ->
            val end = elapsedRealtime() + 15000
            var ok = false
            while (!ok && elapsedRealtime() < end) ok = attempt(look.next(end - elapsedRealtime()) ?: break)
            ok
        }
        if (!done) throw Say("Không thấy hộp mã ghép. Giữ hộp \"Pair with device\" mở rồi nhập lại, " +
            "hoặc gõ mã và số sau dấu hai chấm, ví dụ: 123456 41234")
        ctx.getSharedPreferences("ui", 0).edit().putBoolean("adbPaired", true).commit()
    }

    private fun short(e: Throwable): String {
        var t = e
        while (t.cause != null && t.cause !== t) t = t.cause!!
        return t.javaClass.simpleName + (t.message?.let { ": " + it.take(80) } ?: "")
    }

    private fun findPort(ctx: Context): Int? {
        MdnsLook(ctx).use { look ->
            val end = elapsedRealtime() + 5000
            while (elapsedRealtime() < end) {
                val port = look.next(end - elapsedRealtime()) ?: break
                if (AdbdCheck.check(port) == AdbdCheck.Answer.ADBD) return port
            }
        }
        return LoopbackProbe().run().port
    }

    /** Một phiên shell. Giữ một luồng duy nhất, vì mỗi lệnh một luồng sẽ treo sau tám lệnh. */
    private class Shell(val conn: AdbConnection) {
        private val stream = conn.open("exec:sh")
        private val out = stream.openOutputStream()
        private val input: BufferedReader = stream.openInputStream().bufferedReader()
        private val mark = "__gah_" + UUID.randomUUID().toString().take(8)
        init {
            // adbd vẫn cấp PTY. Shell lúc khởi động xóa phần gõ sớm, nên tắt echo rồi đợi nó yên (như JemRec).
            out.write("stty -echo 2>/dev/null; PS1=''\n".toByteArray())
            out.flush()
            val end = elapsedRealtime() + 600
            while (elapsedRealtime() < end) if (input.ready()) input.read() else Thread.sleep(20)
        }
        fun run(command: String): String {
            Log.i(TAG, "shell: " + command.substringBefore(' '))
            out.write("echo $mark-B; ( $command ) 2>&1; echo; echo $mark-E\n".toByteArray())
            out.flush()
            fun line() = input.readLine() ?: throw IOException("shell closed")
            while (line().trimEnd() != "$mark-B") Unit
            val sb = StringBuilder()
            while (true) {
                val l = line()
                if (l.trimEnd() == "$mark-E") return sb.toString().trim()
                sb.appendLine(l)
            }
        }
    }

    /** Khởi động bộ thu nếu chưa chạy. Gọi ngoài luồng chính. Ném [Say] khi không được. */
    @Synchronized fun start(ctx: Context, say: (String) -> Unit = {}) {
        if (Tap.ready(ctx)) return
        if (!onWifi(ctx)) throw Say("Cần Wi-Fi để bật bộ thu (không cần Internet). Bật xong thì không cần Wi-Fi nữa.")
        if (!paired(ctx)) throw Say("Chưa ghép. Làm bước nhập mã 6 số trước.")
        val cr = ctx.contentResolver
        if (canWrite(ctx)) {
            if (usb(ctx) != true) Settings.Global.putInt(cr, "adb_enabled", 1)
            if (wireless(ctx) != true) {
                Settings.Global.putInt(cr, "adb_wifi_enabled", 1)
                Thread.sleep(2500)
            }
            if (usb(ctx) == false) throw Say("Máy không cho bật USB debugging. Kiểm tra Auto Blocker đã tắt chưa.")
            if (wireless(ctx) == false)
                throw Say("Wireless debugging chưa bật được. Nếu máy hỏi, chọn Always allow on this network rồi Allow.")
        } else if (usb(ctx) == false || wireless(ctx) == false)
            throw Say("Bật USB debugging và Wireless debugging trong Developer options rồi thử lại.")
        say("Đang tìm cổng gỡ lỗi…")
        val port = findPort(ctx) ?: throw Say("Không tìm thấy Wireless debugging trên máy. Tắt rồi bật lại mục này.")
        say("Đang bật bộ thu…")
        val mgr = Manager(ctx)
        try {
            val ok = try { mgr.connect(Wire.HOST, port) } catch (e: AdbPairingRequiredException) {
                ctx.getSharedPreferences("ui", 0).edit().putBoolean("adbPaired", false).apply()
                throw Say("Máy đã quên lần ghép trước (Android xóa sau 7 ngày không dùng). Nhập lại mã 6 số.")
            } catch (e: Exception) {
                throw Say("Không nối được vào Wireless debugging (${short(e)}).")
            }
            if (!ok && !mgr.isConnected) throw Say("Wireless debugging không nhận kết nối.")
            val conn = mgr.adbConnection ?: throw Say("Mất kết nối gỡ lỗi.")
            within(25000, { conn.close() }) { launch(ctx, conn) }
        } catch (e: Say) { throw e } catch (e: Exception) {
            throw Say("Bật bộ thu bị ngắt giữa chừng (${short(e)}). Bấm thử lại.")
        } finally { runCatching { mgr.disconnect() } }
        if (!Tap.ready(ctx)) throw Say("Bộ thu vừa bật đã tắt. Kiểm tra USB debugging còn bật không.")
        // Có USB debugging giữ adbd sống thì không cần để Wireless debugging mở trên mạng.
        if (!ctx.getSharedPreferences("ui", 0).getBoolean("keepWireless", false) && canWrite(ctx)) {
            Tap.command(ctx, Wire.WIRELESS_OFF)
            Thread.sleep(3000)
            if (!Tap.ready(ctx)) {
                ctx.getSharedPreferences("ui", 0).edit().putBoolean("keepWireless", true).commit()
                start(ctx, say)
            }
        }
    }

    private fun launch(ctx: Context, conn: AdbConnection) {
        val sh = Shell(conn)
        // Chứng minh đầu kia đúng là shell của máy trước khi đưa token.
        val dir = ctx.getExternalFilesDir(null) ?: throw Say("Không mở được bộ nhớ của app.")
        val proof = File(dir, "proof-" + UUID.randomUUID() + ".txt")
        val value = UUID.randomUUID().toString()
        try {
            proof.writeText(value)
            if (sh.run("cat '${proof.absolutePath}'") != value) throw Say("Cổng gỡ lỗi không phải của máy này.")
        } finally { proof.delete() }
        if (!canWrite(ctx)) sh.run("pm grant ${ctx.packageName} android.permission.WRITE_SECURE_SETTINGS")
        sh.run("pkill -f 'tap[.]Daemon'; sleep 0.5")
        sh.run("mv -f $LOG $LOG.1 2>/dev/null; " + command(ctx))
        for (i in 1..24) {
            Thread.sleep(250)
            if (Tap.ready(ctx)) return
        }
        val tail = sh.run("tail -n 4 $LOG").take(300)
        Online.note("daemon did not start: $tail")
        throw Say("Bộ thu không chạy: $tail")
    }

    private fun command(ctx: Context) =
        "GAH_TOKEN=${Tap.token(ctx)} GAH_APP=${ctx.packageName} CLASSPATH='${ctx.applicationInfo.sourceDir}' " +
            "setsid nohup app_process / vn.stan.ghiamhop.tap.Daemon < /dev/null > $LOG 2>&1 &"

    /** Dừng bộ thu, tắt gỡ lỗi (ví dụ để mở app ngân hàng). */
    fun turnOff(ctx: Context) {
        runCatching { Tap.command(ctx, Wire.QUIT) }
        if (!canWrite(ctx)) throw Say("Bộ thu đã dừng. Tự tắt USB debugging và Wireless debugging trong Developer options.")
        Settings.Global.putInt(ctx.contentResolver, "adb_wifi_enabled", 0)
        Settings.Global.putInt(ctx.contentResolver, "adb_enabled", 0)
    }
}
