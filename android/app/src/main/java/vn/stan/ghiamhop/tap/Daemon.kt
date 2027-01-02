package vn.stan.ghiamhop.tap

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Looper
import android.os.Process
import android.os.SystemClock.elapsedRealtime
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.system.exitProcess

/**
 * Bộ thu chạy bằng quyền shell (app_process). Chép tiếng cuộc gọi của mọi app dùng
 * USAGE_VOICE_COMMUNICATION và thu mic không giành quyền, rồi phát trực tiếp cho GAH Online.
 * Cách làm theo Voip.java của JemRec (Apache-2.0) và PlaybackCapture.kt của Myna (MIT).
 * App nào đánh dấu cấm thu (ALLOW_CAPTURE_BY_NONE) thì vẫn không thu được, không lách.
 */
object Daemon {
    private lateinit var ctx: ShellContext
    private var token = ""
    private var appUid = -1
    private var build = 0
    private var policy: FarPolicy? = null
    private var policyError = ""
    private var session: Session? = null

    fun log(s: String) {
        println("${java.time.LocalTime.now().withNano(0)} $s")
    }

    @JvmStatic fun main(args: Array<String>) {
        try {
            token = System.getenv("GAH_TOKEN").orEmpty()
            val name = System.getenv("GAH_APP").orEmpty()
            check(token.length >= 32) { "no token" }
            Looper.prepareMainLooper()
            ctx = ShellContext.create(::log)
            val info = ctx.packageManager.getPackageInfo(name, 0)
            appUid = info.applicationInfo!!.uid
            build = info.longVersionCode.toInt()
            val server = ServerSocket(Wire.PORT, 8, InetAddress.getByName(Wire.HOST))
            log("listening, uid ${Process.myUid()}, build $build, sdk ${android.os.Build.VERSION.SDK_INT}")
            arm()
            thread(name = "accept") {
                while (true) {
                    val s = server.accept()
                    thread(name = "client") {
                        try { serve(s) } catch (e: Throwable) { log("client: $e") }
                        finally { runCatching { s.close() } }
                    }
                }
            }
            thread(name = "custodian", isDaemon = true) {
                // Gỡ app thì bộ thu tự tắt theo.
                var missing = 0
                while (missing < 3) {
                    Thread.sleep(20000)
                    missing = try {
                        ctx.packageManager.getPackageUid(name, 0)
                        0
                    } catch (_: android.content.pm.PackageManager.NameNotFoundException) { missing + 1 }
                    catch (_: Throwable) { missing }
                }
                quit("app removed")
            }
            Looper.loop()
        } catch (e: Throwable) {
            log("fatal: " + (e.cause ?: e))
            e.printStackTrace(System.out)
            exitProcess(1)
        }
    }

    private fun quit(why: String) {
        log("quit: $why")
        synchronized(this) { session }?.close("quit")
        disarm()
        Thread.sleep(200)
        exitProcess(0)
    }

    @Synchronized private fun arm(): FarPolicy? {
        policy?.let { return it }
        for (rate in intArrayOf(48000, 16000)) {
            try {
                return FarPolicy.register(ctx, rate).also {
                    policy = it
                    policyError = ""
                    log("policy armed at $rate")
                }
            } catch (e: Throwable) {
                policyError = (e.cause ?: e).toString()
                log("policy refused at $rate: $policyError")
            }
        }
        return null
    }

    @Synchronized private fun disarm() {
        policy?.close()
        policy = null
    }

    private fun serve(s: Socket) {
        s.soTimeout = 4000
        s.tcpNoDelay = true
        val input = DataInputStream(s.getInputStream().buffered())
        val out = DataOutputStream(s.getOutputStream().buffered(8192))
        when (input.read()) {
            Wire.PING -> {
                out.writeInt(build)
                out.flush()
                return
            }
            Wire.AUTH -> if (!Wire.accept(input, out, token)) {
                log("refused a client")
                return
            }
            else -> return
        }
        when (input.read()) {
            Wire.STREAM -> {
                val next = Session(s, input, out)
                val old = synchronized(this) { session.also { session = next } }
                old?.close("replaced")
                try { next.run() } finally {
                    next.close("ended")
                    synchronized(this) { if (session === next) session = null }
                }
            }
            Wire.STATUS -> reply(out)
            Wire.ARM -> { arm(); reply(out) }
            Wire.DISARM -> { if (synchronized(this) { session } == null) disarm(); reply(out) }
            Wire.WIRELESS_OFF -> {
                // Tắt Wireless debugging khi USB debugging đã tắt sẽ giết chính bộ thu này.
                if (sh("settings", "get", "global", "adb_enabled") == "1")
                    sh("settings", "put", "global", "adb_wifi_enabled", "0")
                reply(out)
            }
            Wire.QUIT -> { reply(out); quit("asked") }
        }
    }

    private fun sh(vararg cmd: String): String? = runCatching {
        val p = ProcessBuilder(*cmd).redirectErrorStream(true).start()
        p.outputStream.close()
        if (!p.waitFor(8, TimeUnit.SECONDS)) { p.destroy(); null }
        else p.inputStream.bufferedReader().readText().trim().takeIf { p.exitValue() == 0 }
    }.getOrNull()

    private fun reply(out: DataOutputStream) {
        out.writeUTF(JSONObject().put("build", build).put("armed", policy != null)
            .put("error", policyError).toString())
        out.flush()
    }

    private fun uidOf(config: Any): Int = runCatching {
        config.javaClass.getMethod("getClientUid").invoke(config) as Int
    }.getOrDefault(-1)

    private class Reader(val record: AudioRecord, val sink: (ShortArray, Int) -> Unit, val size: Int) {
        @Volatile var running = true
        @Volatile var failed = 0
        private val worker = thread(name = "pcm") {
            val buf = ShortArray(size)
            while (running) {
                val n = record.read(buf, 0, buf.size)
                if (n < 0) { failed = n; break }
                if (n > 0) sink(buf, n)
            }
        }
        fun close() {
            running = false
            runCatching { record.stop() }
            worker.join(1000)
            if (!worker.isAlive) record.release() else log("reader stuck, record kept")
        }
    }

    private class Session(val socket: Socket, val input: DataInputStream, val out: DataOutputStream) {
        private val audio = ctx.audio
        private val farRing = Ring(960, 3200)
        private val nearRing = Ring(960, 3200)
        @Volatile private var open = true
        @Volatile private var muted = false
        private var far: Reader? = null
        private var near: Reader? = null
        private var farRate = 0
        private var farError = ""
        private var yielded = false
        private var nearState = "off"
        private var opens = 0
        private var retryAt = 0L
        @Volatile private var nearSound = elapsedRealtime()
        private val events = ArrayList<String>()

        private fun event(s: String) {
            log(s)
            synchronized(events) { events.add(s) }
        }

        fun close(why: String) {
            if (!open) return
            open = false
            log("session closed: $why")
            runCatching { socket.close() }
        }

        private fun openFar() {
            val p = arm()
            if (p == null) { farError = policyError; return }
            val record = p.sink()
            check(record.state == AudioRecord.STATE_INITIALIZED) { "far not initialized" }
            record.startRecording()
            farRate = p.rate
            val down = Down3()
            val small = ShortArray(1024)
            far = Reader(record, { buf, n ->
                if (p.rate == 16000) farRing.put(buf, n)
                else farRing.put(small, down.run(buf, n, small))
            }, if (p.rate == 16000) 320 else 1920)
            event("far open ${p.rate}")
        }

        @SuppressLint("MissingPermission")
        private fun openNear() {
            opens++
            nearRing.clear()
            val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(16000).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
            val record = AudioRecord.Builder().setContext(ctx)
                .setAudioSource(MediaRecorder.AudioSource.MIC).setAudioFormat(format)
                .setPrivacySensitive(false)
                .setBufferSizeInBytes(maxOf(16000, AudioRecord.getMinBufferSize(16000,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT) * 4)).build()
            try { record.startRecording() } catch (e: Throwable) { record.release(); throw e }
            nearSound = elapsedRealtime()
            near = Reader(record, { buf, n ->
                if (peak(buf, n) > 0) nearSound = elapsedRealtime()
                nearRing.put(buf, n)
            }, 320)
            nearState = "ok"
            event("mic open #$opens")
        }

        private fun closeNear() {
            near?.close()
            near = null
            nearRing.clear()
        }

        private class Scene(val playing: Boolean, val capturing: Boolean, val callMuted: Boolean)

        /** Ai đang gọi, và mic của app gọi có bị Android làm câm không. */
        private fun scene(): Scene {
            val players = audio.activePlaybackConfigurations.filter {
                it.audioAttributes.usage == AudioAttributes.USAGE_VOICE_COMMUNICATION && runCatching {
                    it.javaClass.getMethod("getPlayerState").invoke(it) as Int == 2
                }.getOrDefault(true)
            }
            val uids = players.map { uidOf(it) }.toSet()
            val others = audio.activeRecordingConfigurations.filter {
                val uid = uidOf(it)
                uid != Process.myUid() && uid != appUid
            }
            val call = others.filter {
                uidOf(it) in uids || it.clientAudioSource == MediaRecorder.AudioSource.VOICE_COMMUNICATION
            }
            return Scene(players.isNotEmpty(), call.isNotEmpty(), call.any { it.isClientSilenced })
        }

        private fun guard(s: Scene) {
            val mic = near
            if (s.callMuted && mic != null) {
                // Mic của cuộc gọi luôn được ưu tiên. Nhả ngay, không lấy lại trong buổi này.
                closeNear()
                yielded = true
                nearState = "yield"
                event("call mic was silenced, ours released")
                return
            }
            if (muted) {
                if (mic != null) closeNear()
                nearState = "muted"
                return
            }
            if (yielded) { nearState = "yield"; return }
            val now = elapsedRealtime()
            if (mic == null) {
                if (now < retryAt) return
                try { openNear() } catch (e: Throwable) {
                    nearState = "error"
                    retryAt = now + 10000
                    event("mic failed: $e")
                }
                return
            }
            val silenced = runCatching { mic.record.activeRecordingConfiguration?.isClientSilenced }.getOrNull() == true
            val dead = mic.failed != 0 || silenced || (s.capturing && now - nearSound > 2000)
            if (!dead) {
                if (nearState != "ok") event("mic back")
                nearState = "ok"
                return
            }
            if (silenced || mic.failed != 0) {
                if (nearState == "ok") event("mic lost: silenced=$silenced read=${mic.failed}")
                nearState = if (silenced) "silenced" else "error"
            } else nearState = "zero"
            if (now < retryAt) return
            val tries = intArrayOf(1000, 3000, 10000)
            if (opens > 3 && mic.failed == 0) return
            retryAt = now + tries[minOf(opens - 1, 2).coerceAtLeast(0)]
            closeNear()
            runCatching { openNear() }.onFailure { nearState = "error"; event("mic reopen failed: $it") }
        }

        fun run() {
            socket.soTimeout = 6000
            val ears = thread(name = "ears") {
                try {
                    while (open) when (input.read()) {
                        -1 -> break
                        'm'.code -> muted = true
                        'u'.code -> muted = false
                    }
                } catch (_: Throwable) { }
                close("client gone")
            }
            val watcher = thread(name = "guard", start = false) {
                while (open) {
                    try {
                        val s = scene()
                        guard(s)
                        send(s)
                    } catch (e: Throwable) { if (open) event("guard: $e") }
                    if (open) Thread.sleep(500)
                }
                closeNear()
            }
            try {
                try { openFar() } catch (e: Throwable) {
                    farError = (e.cause ?: e).toString()
                    event("far failed: $farError")
                }
                watcher.start()
                val l = ShortArray(Wire.FRAME)
                val r = ShortArray(Wire.FRAME)
                val frame = ByteArray(Wire.FRAME * 4)
                var due = System.nanoTime()
                while (open) {
                    due += 20_000_000
                    val wait = due - System.nanoTime()
                    if (wait > 0) Thread.sleep(wait / 1_000_000, (wait % 1_000_000).toInt())
                    else if (wait < -2_000_000_000) due = System.nanoTime()
                    nearRing.take(l, l.size)
                    farRing.take(r, r.size)
                    for (i in l.indices) {
                        frame[i * 4] = l[i].toByte()
                        frame[i * 4 + 1] = (l[i].toInt() shr 8).toByte()
                        frame[i * 4 + 2] = r[i].toByte()
                        frame[i * 4 + 3] = (r[i].toInt() shr 8).toByte()
                    }
                    synchronized(out) {
                        out.writeByte(1)
                        out.write(frame)
                        out.flush()
                    }
                    val f = far
                    if (f != null && f.failed != 0) {
                        event("far read failed ${f.failed}, reopening")
                        f.close()
                        far = null
                        disarm()
                        Thread.sleep(500)
                        runCatching { openFar() }.onFailure { farError = it.toString() }
                    }
                }
            } finally {
                close("writer ended")
                far?.close()
                if (watcher.isAlive) watcher.join(3000)
                ears.join(1000)
            }
        }

        private fun send(s: Scene) {
            val list = JSONArray()
            synchronized(events) {
                events.forEach { list.put(it) }
                events.clear()
            }
            val status = JSONObject().put("far", far != null).put("farRate", farRate).put("farError", farError)
                .put("playing", s.playing).put("capturing", s.capturing).put("callMuted", s.callMuted)
                .put("near", nearState).put("mode", audio.mode)
                .put("device", runCatching { audio.communicationDevice?.type }.getOrNull() ?: -1)
                .put("events", list).toString()
            synchronized(out) {
                out.writeByte(2)
                out.writeUTF(status)
                out.flush()
            }
        }
    }
}

/** Chính sách âm thanh chép tiếng cuộc gọi mà tai nghe hoặc loa vẫn kêu bình thường. */
@SuppressLint("PrivateApi", "SoonBlockedPrivateApi")
class FarPolicy private constructor(private val policy: Any, private val mix: Any, val rate: Int) {
    fun sink(): AudioRecord = type("Policy").getMethod("createAudioRecordSink", type("Mix"))
        .invoke(policy, mix) as AudioRecord

    fun close() {
        try { static("unregisterAudioPolicyAsyncStatic", policy) } catch (e: Throwable) { Daemon.log("unregister: $e") }
    }

    companion object {
        private fun type(name: String) = Class.forName("android.media.audiopolicy.Audio$name")
        private fun static(name: String, policy: Any): Any? =
            AudioManager::class.java.getDeclaredMethod(name, type("Policy"))
                .apply { isAccessible = true }.invoke(null, policy)

        fun register(ctx: Context, rate: Int): FarPolicy {
            val int = Int::class.javaPrimitiveType
            val rule = type("MixingRule\$Builder")
            val rb = rule.getConstructor().newInstance()
            rule.getMethod("setTargetMixRole", int)
                .invoke(rb, type("MixingRule").getField("MIX_ROLE_PLAYERS").getInt(null))
            rule.getMethod("addMixRule", int, Any::class.java).invoke(rb,
                type("MixingRule").getField("RULE_MATCH_ATTRIBUTE_USAGE").getInt(null),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).build())
            // Phải đặt trước build(), đặt sau thì không có tác dụng.
            rule.getMethod("voiceCommunicationCaptureAllowed", Boolean::class.javaPrimitiveType).invoke(rb, true)
            val mixType = type("Mix\$Builder")
            val mb = mixType.getConstructor(type("MixingRule")).newInstance(rule.getMethod("build").invoke(rb))
            mixType.getMethod("setFormat", AudioFormat::class.java).invoke(mb, AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate)
                .setChannelMask(if (rate == 48000) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_OUT_MONO)
                .build())
            mixType.getMethod("setRouteFlags", int)
                .invoke(mb, type("Mix").getField("ROUTE_FLAG_LOOP_BACK_RENDER").getInt(null))
            val mix = mixType.getMethod("build").invoke(mb)!!
            val pt = type("Policy\$Builder")
            val pb = pt.getConstructor(Context::class.java).newInstance(ctx)
            pt.getMethod("addMix", type("Mix")).invoke(pb, mix)
            val policy = pt.getMethod("build").invoke(pb)!!
            val result = static("registerAudioPolicyStatic", policy) as Int
            check(result == 0) { "registerAudioPolicyStatic=$result" }
            return FarPolicy(policy, mix, rate)
        }
    }
}
