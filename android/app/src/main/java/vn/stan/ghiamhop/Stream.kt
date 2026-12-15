package vn.stan.ghiamhop

import android.os.SystemClock.elapsedRealtime
import okhttp3.*
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class Stream(private val m: Meeting) {
    private val spool = File(m.dir, "replay.pcm")
    private val q = Replay(spool)
    private val events = LinkedBlockingQueue<String>()
    private val drain = DrainWindow { elapsedRealtime() }
    private val realtime = http.newBuilder().pingInterval(20, TimeUnit.SECONDS).build()
    @Volatile private var socket: WebSocket? = null
    private val runner = thread(name = "Soniox") { runStream() }

    fun feed(data: ByteArray, n: Int) = q.append(data, n)
    fun finish() {
        drain.stop()
        runner.join(31000)
        if (runner.isAlive) {
            socket?.cancel()
            runner.interrupt()
            runner.join()
        }
        q.close()
        spool.delete() // transient replay cache only
    }

    private fun runStream() {
        var delay = 1
        var reconnect = false
        while (drain.canConnect(q)) {
            try {
                val key = m.call("getTempKey", timeoutMs = drain.keyTimeoutMs())
                if (!drain.canConnect(q)) return
                val offset = q.rewind()
                events.clear()
                val request = Request.Builder().url("wss://stt-rt.soniox.com/transcribe-websocket")
                    .header("Sec-WebSocket-Protocol", "soniox-api-key, " + key.getString("apiKey")).build()
                val listener = object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        events.offer("open")
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) {
                        if (socket === webSocket) events.offer(text)
                    }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        if (socket === webSocket) events.offer("lost")
                    }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                        if (socket === webSocket) events.offer("lost")
                    }
                }
                val ws = realtime.newWebSocket(request, listener)
                socket = ws
                check(events.poll(15, TimeUnit.SECONDS) == "open")
                check(ws.send(JSONObject().put("model", "stt-rt-v6").put("audio_format", "pcm_s16le")
                    .put("sample_rate", 16000).put("num_channels", 1)
                    .put("language_hints", JSONArray(listOf("vi","en")))
                    .put("enable_speaker_diarization", true).put("context", key.opt("context")).toString()))
                if (reconnect) m.accept(JSONArray().put(JSONObject().put("reconnect", true)
                    .put("text", "Nối lại").put("is_final", true).put("start_ms", offset)))
                reconnect = true
                m.status = if (drain.stopping) "Đang lưu…" else "Đang ghi"
                val rotate = elapsedRealtime() + 240 * 60000
                var keep = elapsedRealtime()
                var sentEnd = false
                while (drain.open()) {
                    if (elapsedRealtime() >= rotate && !drain.stopping) break
                    if (!sentEnd && (!m.paused || drain.stopping)) {
                        while (ws.queueSize() < 128000 && drain.open()) {
                            if (!q.send { ws.send(it.toByteString()) }) {
                                if (drain.stopping) {
                                    ws.send("{\"type\":\"finalize\"}")
                                    ws.send("")
                                    sentEnd = true
                                }
                                break
                            }
                        }
                    } else if (m.paused && elapsedRealtime() - keep >= 20000) {
                        check(ws.send("{\"type\":\"keepalive\"}"))
                        keep = elapsedRealtime()
                    }
                    val event = events.poll(40, TimeUnit.MILLISECONDS) ?: continue
                    check(event != "lost")
                    val msg = JSONObject(event)
                    check(!msg.has("error_code") && !msg.has("error"))
                    delay = 1
                    val batch = JSONArray()
                    msg.optJSONArray("tokens")?.let { list ->
                        for (i in 0 until list.length()) {
                            val t = list.getJSONObject(i)
                            val text = t.optString("text")
                            if (text.isEmpty() || text == "<fin>" || text == "<end>") continue
                            val from = t.optLong("start_ms")
                            batch.put(JSONObject().put("text", text).put("is_final", t.optBoolean("is_final"))
                                .put("speaker", if (t.isNull("speaker")) null else t.optString("speaker"))
                                .put("start_ms", q.absolute(from)).put("end_ms", q.absolute(t.optLong("end_ms", from))))
                        }
                        m.accept(batch)
                    }
                    if (msg.has("final_audio_proc_ms")) q.ack(msg.getLong("final_audio_proc_ms"))
                    if (msg.optBoolean("finished")) {
                        if (sentEnd) return
                        error("closed")
                    }
                }
            } catch (_: InterruptedException) {
                return
            } catch (_: Exception) {
                if (!drain.canConnect(q)) return
                m.status = "Mất kết nối · đang giữ audio"
                m.interim = JSONArray()
                val alreadyStopping = drain.stopping
                val until = elapsedRealtime() + (if (alreadyStopping) 1000 else delay * 1000)
                delay = minOf(delay * 2, 30)
                while (elapsedRealtime() < until && drain.open() && drain.stopping == alreadyStopping) Thread.sleep(100)
            } finally {
                socket?.cancel()
                socket = null
            }
        }
    }
}
