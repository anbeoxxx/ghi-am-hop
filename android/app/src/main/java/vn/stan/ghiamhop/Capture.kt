package vn.stan.ghiamhop

import android.annotation.SuppressLint
import android.media.*
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.SystemClock.elapsedRealtime
import java.io.File
import vn.stan.ghiamhop.tap.Online
import vn.stan.ghiamhop.tap.OnlineSource

private class Aac(file: File) : AutoCloseable {
    private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
    private val mux = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    private val info = MediaCodec.BufferInfo()
    private var track = -1
    private var samples = 0L
    var bytes = 0L
        private set

    fun start() {
        val fmt = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, 16000, 1)
        fmt.setInteger(MediaFormat.KEY_BIT_RATE, 20000)
        fmt.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        codec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
    }

    fun encode(data: ByteArray, size: Int) {
        val deadline = elapsedRealtime() + 5000
        var pos = 0
        do {
            check(elapsedRealtime() < deadline)
            val i = codec.dequeueInputBuffer(10000)
            if (i < 0) {
                drain(false)
                continue
            }
            val buf = codec.getInputBuffer(i)!!
            buf.clear()
            val count = minOf(size - pos, buf.remaining()) and -2
            buf.put(data, pos, count)
            codec.queueInputBuffer(i, 0, count, samples * 1000000 / 16000,
                if (size == 0) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
            samples += count / 2
            pos += count
            drain(size == 0)
            if (size == 0) return
        } while (pos < size || size == 0)
    }

    private fun drain(end: Boolean) {
        val deadline = elapsedRealtime() + 5000
        while (elapsedRealtime() < deadline) {
            val i = codec.dequeueOutputBuffer(info, if (end) 10000L else 0L)
            when {
                i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    track = mux.addTrack(codec.outputFormat)
                    mux.start()
                }
                i >= 0 -> {
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                        mux.writeSampleData(track, codec.getOutputBuffer(i)!!, info)
                        bytes += info.size
                    }
                    codec.releaseOutputBuffer(i, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
                !end -> return
            }
        }
        error("AAC timeout")
    }

    override fun close() {
        try {
            if (track >= 0) mux.stop()
        } finally {
            mux.release()
            codec.release()
        }
    }
}

/** Nơi lấy tiếng: mic của máy, hoặc hai phía cuộc họp online. */
private interface Source {
    fun read(data: ByteArray, max: Int): Int
    fun pause()
    fun resume()
    fun release()
}

@SuppressLint("MissingPermission")
private class MicSource : Source {
    private val channel = AudioFormat.CHANNEL_IN_MONO
    private val format = AudioFormat.ENCODING_PCM_16BIT
    private val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, channel, format,
        maxOf(32000, AudioRecord.getMinBufferSize(16000, channel, format) * 2))
    private val effects = listOfNotNull(
        runCatching { NoiseSuppressor.create(mic.audioSessionId) }.getOrNull(),
        runCatching { AutomaticGainControl.create(mic.audioSessionId) }.getOrNull()
    )
    init { effects.forEach { runCatching { it.enabled = true } } }

    override fun read(data: ByteArray, max: Int) = mic.read(data, 0, max)
    override fun pause() {
        if (mic.recordingState == AudioRecord.RECORDSTATE_RECORDING) mic.stop()
    }
    override fun resume() {
        if (mic.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            mic.startRecording()
            check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        }
    }
    override fun release() {
        effects.forEach { it.release() }
        mic.release()
    }
}

private class CallSource(m: Meeting) : Source {
    private val online = OnlineSource(m.ctx) { w, fresh -> m.warn = w?.text; m.onWarn?.invoke(fresh) }
    init { Online.source = online }
    override fun read(data: ByteArray, max: Int) = minOf(online.read(data), max)
    override fun pause() = online.pause()
    override fun resume() = online.resume()
    override fun release() {
        Online.source = null
        online.close()
    }
}

fun capture(m: Meeting) {
    val source: Source = if (m.online) CallSource(m) else MicSource()
    var stream: Stream? = null
    try {
        Aac(m.audio).use { encoder ->
            encoder.start()
            val live = Stream(m)
            stream = live
            val data = ByteArray(3200)
            var total = 0L
            while (!m.stopping && total < 576000000L && encoder.bytes < 46000000L &&
                m.audio.length() < 47500000L && m.dir.usableSpace > 32000000L) {
                if (m.paused) {
                    source.pause()
                    Thread.sleep(80)
                    continue
                }
                source.resume()
                val n = source.read(data, minOf(data.size.toLong(), 576000000L - total).toInt())
                check(n > 0)
                encoder.encode(data, n)
                live.feed(data, n)
                total += n
                m.duration = total / 32
            }
            m.stopping = true
            m.status = "Đang lưu…"
            encoder.encode(data, 0)
            check(encoder.bytes > 0)
        }
    } finally {
        source.release()
        stream?.finish()
    }
    check(m.audio.length() in 1L until 49000000L)
    m.enqueue()
}
