package vn.stan.ghiamhop.tap

import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Bắt tay hai chiều theo cách của JemRec (Apache-2.0): bộ thu chứng minh trước,
 * token không bao giờ đi qua socket, cả hai phía góp số ngẫu nhiên mới mỗi lần.
 */
object Wire {
    const val PORT = 28573
    const val HOST = "127.0.0.1"
    const val PING = 'P'.code
    const val AUTH = 'A'.code
    const val STREAM = 'S'.code
    const val STATUS = 'T'.code
    const val ARM = '1'.code
    const val DISARM = '0'.code
    const val WIRELESS_OFF = 'W'.code
    const val QUIT = 'Q'.code
    // Trong luồng, app gửi: k = còn sống, m = tắt mic, u = mở mic.
    const val FRAME = 320 // 20 ms mỗi kênh

    private fun mac(token: String, label: String, a: ByteArray, b: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(token.toByteArray(), "HmacSHA256"))
            update(label.toByteArray())
            update(a)
            update(b)
            doFinal()
        }

    private fun nonce() = ByteArray(16).also { SecureRandom().nextBytes(it) }

    /** Phía bộ thu, sau khi đã đọc byte AUTH. */
    fun accept(input: DataInputStream, out: DataOutputStream, token: String): Boolean {
        if (token.length < 32) return false
        val theirs = ByteArray(16).also { input.readFully(it) }
        val ours = nonce()
        out.write(ours)
        out.write(mac(token, "gah-daemon", theirs, ours))
        out.flush()
        val proof = ByteArray(32).also { input.readFully(it) }
        return MessageDigest.isEqual(proof, mac(token, "gah-client", theirs, ours))
    }

    /** Phía app. Lỗi nếu đầu kia không biết token. */
    fun prove(input: DataInputStream, out: DataOutputStream, token: String, command: Int) {
        val ours = nonce()
        out.writeByte(AUTH)
        out.write(ours)
        out.flush()
        val theirs = ByteArray(16).also { input.readFully(it) }
        val proof = ByteArray(32).also { input.readFully(it) }
        if (!MessageDigest.isEqual(proof, mac(token, "gah-daemon", ours, theirs))) throw IOException("wrong proof")
        out.write(mac(token, "gah-client", ours, theirs))
        out.writeByte(command)
        out.flush()
    }
}
