package vn.stan.ghiamhop.tap

import android.content.Context
import android.media.*
import android.os.Looper
import kotlin.math.*
import kotlin.system.exitProcess

/** Chỉ có trong bản debug, để thử trên máy ảo: phát tiếng cuộc gọi giả và đo luồng của bộ thu. */
object Bench {
    private fun power(x: ShortArray, n: Int, hz: Double): Double {
        var re = 0.0; var im = 0.0
        for (i in 0 until n) { re += x[i] * cos(2 * PI * hz * i / 16000); im += x[i] * sin(2 * PI * hz * i / 16000) }
        return 2 * sqrt(re * re + im * im) / n
    }

    @JvmStatic fun main(args: Array<String>) {
        Looper.prepareMainLooper()
        if (args[0] == "tone") {
            ShellContext.create(::println)
            val track = AudioTrack.Builder().setAudioAttributes(AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setSampleRate(48000).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setBufferSizeInBytes(19200).build()
            track.play()
            val buf = ShortArray(4800) { (12000 * sin(2 * PI * 1000 * it / 48000)).toInt().toShort() }
            val end = System.nanoTime() + args[1].toLong() * 1_000_000_000
            while (System.nanoTime() < end) track.write(buf, 0, buf.size)
            exitProcess(0)
        }
        val token = System.getenv("GAH_TOKEN")!!
        runCatching { Tap.open("f".repeat(64), Wire.STREAM) }.onSuccess { println("FAIL wrong token accepted"); exitProcess(1) }
        val t = Tap.open(token, Wire.STREAM)
        val l = ShortArray(64000); val r = ShortArray(64000)
        var n = 0
        val began = System.nanoTime()
        val bytes = ByteArray(1280)
        var status = ""
        while (n < 96000) when (t.input.readByte().toInt()) {
            1 -> {
                t.input.readFully(bytes)
                for (i in 0 until 320) if (n + i >= 32000) {
                    l[n + i - 32000] = ((bytes[i * 4].toInt() and 255) or (bytes[i * 4 + 1].toInt() shl 8)).toShort()
                    r[n + i - 32000] = ((bytes[i * 4 + 2].toInt() and 255) or (bytes[i * 4 + 3].toInt() shl 8)).toShort()
                }
                n += 320
                if (n % 16000 == 0) t.send('k')
            }
            2 -> status = t.input.readUTF().also { println(it) }
        }
        t.close()
        val sec = (System.nanoTime() - began) / 1e9
        val p1 = power(r, 64000, 1000.0)
        println("seconds=%.2f rightPeak=%d right1k=%.0f right3k=%.0f leftPeak=%d".format(sec, peak(r, 64000), p1,
            power(r, 64000, 3000.0), peak(l, 64000)))
        val ok = p1 > 500 && power(r, 64000, 3000.0) < p1 / 10 && abs(sec - 6) < 0.5
        println(if (ok) "PASS" else "FAIL")
        exitProcess(if (ok) 0 else 1)
    }
}
