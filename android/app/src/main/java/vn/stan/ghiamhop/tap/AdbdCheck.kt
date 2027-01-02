// Lấy từ JemRec (github.com/jemcik/JemRec, commit adb3a40, Apache-2.0), đã rút gọn và đổi tên cho GAH Online.
package vn.stan.ghiamhop.tap

import java.net.InetSocketAddress
import java.net.Socket
import java.io.IOException
import java.net.SocketTimeoutException
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal object AdbdCheck {

    enum class Answer {
        
        ADBD,

        OTHER,

        CLOSED,

        TIMED_OUT,
    }

    const val A_CNXN = 0x4e584e43
    const val A_STLS = 0x534c5453
    const val HEADER = 24

    const val A_VERSION = 0x01000001

    const val MAX_DATA = 4096

    private val IDENTITY = "host::\u0000".toByteArray(Charsets.US_ASCII)

    const val CONNECT_MS = 200

    const val ANSWER_MS = 300

    fun connectMessage(): ByteArray {
        val check = IDENTITY.sumOf { it.toInt() and 0xff }
        return ByteBuffer.allocate(HEADER + IDENTITY.size).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(A_CNXN)
            .putInt(A_VERSION)
            .putInt(MAX_DATA)
            .putInt(IDENTITY.size)
            .putInt(check)
            .putInt(A_CNXN.inv())
            .put(IDENTITY)
            .array()
    }

    fun isStls(header: ByteArray): Boolean {
        if (header.size < HEADER) return false
        val b = ByteBuffer.wrap(header, 0, HEADER).order(ByteOrder.LITTLE_ENDIAN)
        return b.getInt(0) == A_STLS && b.getInt(20) == A_STLS.inv()
    }

    fun check(port: Int, connectMs: Int = CONNECT_MS, answerMs: Int = ANSWER_MS): Answer {
        val connected = try {
            Socket().apply {
                try { connect(InetSocketAddress("127.0.0.1", port), connectMs) } catch (e: IOException) { close(); throw e }
            }
        } catch (e: SocketTimeoutException) {
            return Answer.TIMED_OUT
        } catch (e: IOException) {
            return Answer.CLOSED
        }
        connected.use { socket ->
            return try {
                socket.soTimeout = answerMs
                socket.getOutputStream().run {
                    write(connectMessage())
                    flush()
                }
                val header = ByteArray(HEADER)
                val input = socket.getInputStream()
                var read = 0
                while (read < HEADER) {
                    val n = input.read(header, read, HEADER - read)
                    if (n < 0) break
                    read += n
                }
                if (read == HEADER && isStls(header)) Answer.ADBD else Answer.OTHER
            } catch (e: IOException) {
                Answer.OTHER
            }
        }
    }
}
