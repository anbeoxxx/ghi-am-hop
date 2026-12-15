package vn.stan.ghiamhop

import android.content.Context
import android.media.*
import android.net.Uri
import java.io.File
import java.nio.ByteOrder

// Interleave decoder and encoder so only one PCM block is held at a time.
fun transcode(ctx: Context, uri: Uri, file: File, progress: (Int) -> Unit): Long {
    val source = MediaExtractor()
    var decoder: MediaCodec? = null
    var encoder: MediaCodec? = null
    var writer: MediaMuxer? = null
    try {
        source.setDataSource(ctx, uri, null)
        val index = (0 until source.trackCount).first {
            source.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
        }
        source.selectTrack(index)
        val input = source.getTrackFormat(index)
        val metadataMs = runCatching {
            val reader = MediaMetadataRetriever()
            try {
                reader.setDataSource(ctx, uri)
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            } finally {
                reader.release()
            }
        }.getOrNull()
        val duration = metadataMs?.takeIf { it > 0 }?.times(1000L)
            ?: runCatching { input.getLong(MediaFormat.KEY_DURATION) }.getOrDefault(0L)
        require(duration <= 18_000_000_000L) { "duration" }
        val estimate = if (duration > 0) duration else 18_000_000_000L
        val dec = MediaCodec.createDecoderByType(input.getString(MediaFormat.KEY_MIME)!!)
        decoder = dec
        dec.configure(input, null, null, 0)
        dec.start()
        val enc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        encoder = enc
        val target = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, 16000, 1)
        target.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        target.setInteger(MediaFormat.KEY_BIT_RATE, if (estimate > 14_400_000_000L) 20000 else 24000)
        enc.configure(target, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        enc.start()
        val mux = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        writer = mux
        var track = -1
        val encoded = MediaCodec.BufferInfo()
        val eos = MediaCodec.BUFFER_FLAG_END_OF_STREAM
        fun drain(end: Boolean) {
            while (true) {
                val slot = enc.dequeueOutputBuffer(encoded, if (end) 10000L else 0L)
                if (slot == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    track = mux.addTrack(enc.outputFormat)
                    mux.start()
                } else if (slot >= 0) {
                    if (encoded.size > 0 && encoded.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0)
                        mux.writeSampleData(track, enc.getOutputBuffer(slot)!!, encoded)
                    enc.releaseOutputBuffer(slot, false)
                    if (encoded.flags and eos != 0) return
                } else if (!end) return
            }
        }
        var sent = 0L
        val block = ShortArray(1024)
        var count = 0
        fun feed() {
            var slot: Int
            do {
                drain(false)
                slot = enc.dequeueInputBuffer(1000)
            } while (slot < 0)
            enc.getInputBuffer(slot)!!.order(ByteOrder.nativeOrder()).asShortBuffer().put(block, 0, count)
            enc.queueInputBuffer(slot, 0, count * 2, sent * 1000000 / 16000, if (count == 0) eos else 0)
            sent += count
            count = 0
            require(sent <= 288_002_048L) { "duration" }
            progress((sent * 6250 / estimate).coerceAtMost(99).toInt())
        }
        var done = false
        var phase = 0
        var sum = 0L
        var n = 0
        val info = MediaCodec.BufferInfo()
        while (true) {
            if (!done) {
                val slot = dec.dequeueInputBuffer(1000)
                if (slot >= 0) {
                    val size = source.readSampleData(dec.getInputBuffer(slot)!!, 0)
                    done = size < 0
                    dec.queueInputBuffer(slot, 0, maxOf(0, size), if (done) 0L else source.sampleTime, if (done) eos else 0)
                    if (!done) source.advance()
                }
            }
            val slot = dec.dequeueOutputBuffer(info, if (done) 10000L else 0L)
            if (slot < 0) continue
            if (info.size > 0) {
                val fmt = dec.getOutputFormat(slot)
                if (fmt.containsKey(MediaFormat.KEY_PCM_ENCODING))
                    check(fmt.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_16BIT)
                val rate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                val channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                require(rate > 0 && channels > 0)
                val pcm = dec.getOutputBuffer(slot)!!.order(ByteOrder.nativeOrder()).asShortBuffer()
                while (pcm.remaining() >= channels) {
                    var frame = 0
                    repeat(channels) { frame += pcm.get().toInt() }
                    sum += frame / channels
                    n++
                    phase += 16000
                    if (phase >= rate) {
                        val sample = (sum / n).toShort()
                        sum = 0
                        n = 0
                        while (phase >= rate) {
                            phase -= rate
                            block[count++] = sample
                            if (count == block.size) feed()
                        }
                    }
                }
            }
            dec.releaseOutputBuffer(slot, false)
            if (info.flags and eos != 0) break
        }
        if (count > 0) feed()
        check(sent > 0 && sent * 1000000 / 16000 >= duration - 1000000)
        feed()
        drain(true)
        mux.stop()
        return (sent / 16).coerceIn(1L, 18_000_000L)
    } finally {
        runCatching { decoder?.release() }
        runCatching { encoder?.release() }
        runCatching { writer?.release() }
        source.release()
    }
}
