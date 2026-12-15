package vn.stan.ghiamhop

import android.annotation.SuppressLint
import android.media.*
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.SystemClock.elapsedRealtime
import java.io.File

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

@SuppressLint("MissingPermission")
fun capture(m: Meeting) {
    val channel = AudioFormat.CHANNEL_IN_MONO
    val format = AudioFormat.ENCODING_PCM_16BIT
    val mic = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, channel, format,
        maxOf(32000, AudioRecord.getMinBufferSize(16000, channel, format) * 2))
    val effects = listOfNotNull(
        runCatching { NoiseSuppressor.create(mic.audioSessionId) }.getOrNull(),
        runCatching { AutomaticGainControl.create(mic.audioSessionId) }.getOrNull()
    )
    var stream: Stream? = null
    try {
        effects.forEach { runCatching { it.enabled = true } }
        Aac(m.audio).use { encoder ->
            encoder.start()
            val live = Stream(m)
            stream = live
            val data = ByteArray(3200)
            var total = 0L
            while (!m.stopping && total < 576000000L && encoder.bytes < 46000000L &&
                m.audio.length() < 47500000L && m.dir.usableSpace > 32000000L) {
                if (m.paused) {
                    if (mic.recordingState == AudioRecord.RECORDSTATE_RECORDING) mic.stop()
                    Thread.sleep(80)
                    continue
                }
                if (mic.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                    mic.startRecording()
                    check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                }
                val n = mic.read(data, 0, minOf(data.size.toLong(), 576000000L - total).toInt())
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
        effects.forEach { it.release() }
        mic.release()
        stream?.finish()
    }
    check(m.audio.length() in 1L until 49000000L)
    m.enqueue()
}
