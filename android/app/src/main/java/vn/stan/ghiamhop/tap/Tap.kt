package vn.stan.ghiamhop.tap

import android.content.Context
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import vn.stan.ghiamhop.vault

/** Đầu app của kết nối tới bộ thu. */
class Tap private constructor(private val socket: Socket, val input: DataInputStream, private val out: DataOutputStream) :
    AutoCloseable {
    @Synchronized fun send(c: Char) {
        out.writeByte(c.code)
        out.flush()
    }
    override fun close() { runCatching { socket.close() } }

    companion object {
        @Volatile private var cached: String? = null

        fun token(ctx: Context): String = cached ?: synchronized(this) {
            val v = vault(ctx)
            (v.getString("tap.token", null) ?: ByteArray(32).also { SecureRandom().nextBytes(it) }
                .joinToString("") { "%02x".format(it) }
                .also { check(v.edit().putString("tap.token", it).commit()) }).also { cached = it }
        }

        fun setToken(ctx: Context, value: String) {
            require(Regex("[0-9a-f]{64}").matches(value))
            synchronized(this) {
                check(vault(ctx).edit().putString("tap.token", value).commit())
                cached = value
            }
        }

        fun open(token: String, command: Int): Tap {
            val s = Socket()
            try {
                s.connect(InetSocketAddress(Wire.HOST, Wire.PORT), 1500)
                s.soTimeout = 4000
                s.tcpNoDelay = true
                val input = DataInputStream(s.getInputStream().buffered(16384))
                val out = DataOutputStream(s.getOutputStream().buffered())
                Wire.prove(input, out, token, command)
                return Tap(s, input, out)
            } catch (e: Exception) {
                runCatching { s.close() }
                throw e
            }
        }

        fun command(ctx: Context, command: Int): JSONObject? = runCatching {
            open(token(ctx), command).use { JSONObject(it.input.readUTF()) }
        }.getOrNull()

        /** Bộ thu đang chạy, biết token và đúng bản của app này. */
        fun ready(ctx: Context): Boolean {
            val s = command(ctx, Wire.ARM) ?: return false
            Online.policyError = if (s.optBoolean("armed")) null else s.optString("error")
            return s.optInt("build") == ctx.packageManager.getPackageInfo(ctx.packageName, 0).longVersionCode.toInt()
        }
    }
}
