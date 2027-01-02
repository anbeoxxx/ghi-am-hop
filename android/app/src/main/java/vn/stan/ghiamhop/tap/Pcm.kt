package vn.stan.ghiamhop.tap

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin

/** Bộ đệm một kênh 16 kHz. Bên đọc chạy theo đồng hồ riêng: thiếu thì trả 0, dư thì bỏ phần cũ. */
class Ring(private val prime: Int, private val max: Int) {
    private val data = ShortArray(max * 2)
    private var head = 0
    private var size = 0
    private var primed = false

    @Synchronized fun put(src: ShortArray, n: Int) {
        for (i in 0 until n) {
            if (size == data.size) {
                head = (head + 1) % data.size
                size--
            }
            data[(head + size) % data.size] = src[i]
            size++
        }
    }

    /** true nếu có tiếng thật trong [dst], false nếu toàn phần bù. */
    @Synchronized fun take(dst: ShortArray, n: Int): Boolean {
        if (size > max) {
            val drop = size - prime
            head = (head + drop) % data.size
            size -= drop
        }
        if (!primed && size < prime) {
            dst.fill(0, 0, n)
            return false
        }
        primed = true
        val got = minOf(n, size)
        for (i in 0 until got) {
            dst[i] = data[head]
            head = (head + 1) % data.size
        }
        size -= got
        if (got < n) {
            dst.fill(0, got, n)
            primed = false
        }
        return got > 0
    }

    @Synchronized fun clear() {
        size = 0
        primed = false
    }
}

/** 48 kHz stereo xen kẽ về 16 kHz mono, lọc thông thấp trước khi bỏ mẫu. */
class Down3 {
    private val taps = FloatArray(63).also { h ->
        val fc = 7000.0 / 48000
        var sum = 0.0
        for (i in h.indices) {
            val x = i - 31
            val sinc = if (x == 0) 2 * fc else sin(2 * PI * fc * x) / (PI * x)
            val v = sinc * (0.54 - 0.46 * cos(2 * PI * i / 62))
            h[i] = v.toFloat()
            sum += v
        }
        for (i in h.indices) h[i] = (h[i] / sum).toFloat()
    }
    private val past = FloatArray(63)
    private var at = 0
    private var phase = 0

    fun run(src: ShortArray, n: Int, dst: ShortArray): Int {
        var out = 0
        var i = 0
        while (i + 1 < n) {
            past[at] = (src[i] + src[i + 1]) / 2f
            at = (at + 1) % 63
            if (++phase == 3) {
                phase = 0
                var v = 0f
                for (k in 0 until 63) v += taps[k] * past[(at + k) % 63]
                dst[out++] = v.toInt().coerceIn(-32768, 32767).toShort()
            }
            i += 2
        }
        return out
    }
}

/** Trộn hai phía thành một kênh, chặn tràn. Ghi little-endian. */
fun mix(a: ShortArray, b: ShortArray, n: Int, out: ByteArray) {
    for (i in 0 until n) {
        val v = (a[i] + b[i]).coerceIn(-32768, 32767)
        out[i * 2] = v.toByte()
        out[i * 2 + 1] = (v shr 8).toByte()
    }
}

fun peak(a: ShortArray, n: Int): Int {
    var p = 0
    for (i in 0 until n) p = maxOf(p, abs(a[i].toInt()))
    return p
}

/** -99 nghĩa là im tuyệt đối (toàn số 0). */
fun db(peak: Int) = if (peak <= 0) -99 else (20 * log10(peak / 32768.0)).toInt()
