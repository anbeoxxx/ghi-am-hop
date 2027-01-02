// Lấy từ JemRec (github.com/jemcik/JemRec, commit adb3a40, Apache-2.0), đã rút gọn và đổi tên cho GAH Online.
package vn.stan.ghiamhop.tap

import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

internal class LoopbackProbe(
    private val check: (Int) -> AdbdCheck.Answer = { AdbdCheck.check(it) },
    private val ports: IntRange = EPHEMERAL,
    private val parallel: Int = PARALLEL,
    private val budgetMs: Long = BUDGET_MS,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
    
    private val cancelled: () -> Boolean = { false },
    
    private val passOver: Set<Int> = emptySet(),
) {

    data class Result(
        
        val port: Int?,
        
        val asked: Int,
        
        val others: Int,
        
        val timedOut: Int,
        val ms: Long,
        
        val blocked: Boolean = false,
        
        val outOfTime: Boolean = false,
        
        val cancelled: Boolean = false,
    ) {
        
        val unsure: Boolean get() = port == null && !blocked && !cancelled && (others > 0 || timedOut > 0)

        fun summary(): String = when {
            blocked -> "loopback dropped for JemRec (a closed port timed out), no probe"
            port != null -> "found by the probe on $port after $asked ports in $ms ms"
            cancelled -> "probe stopped by its caller after $asked ports"
            outOfTime -> "probe stopped at ${ms} ms after $asked ports, adbd not among them"
            else -> "probe: $asked ports in $ms ms, adbd not among them" +
                (if (others > 0) ", $others other listener" + (if (others == 1) "" else "s") else "") +
                (if (timedOut > 0) ", $timedOut timed out" else "")
        }
    }

    fun run(): Result {
        val start = now()
        if (check(CLOSED_PORT) == AdbdCheck.Answer.TIMED_OUT) {
            return Result(null, 1, 0, 1, now() - start, blocked = true)
        }
        val next = AtomicInteger(ports.first)
        val found = AtomicInteger(0)
        val asked = AtomicInteger(0)
        val others = AtomicInteger(0)
        val timedOut = AtomicInteger(0)
        val deadline = start + budgetMs
        val workers = (1..parallel).map {
            thread(isDaemon = true, name = "adbd-probe") {
                while (found.get() == 0 && now() < deadline && !cancelled()) {
                    val port = next.getAndIncrement()
                    if (port > ports.last) break
                    asked.incrementAndGet()
                    if (port in passOver) {
                        others.incrementAndGet()
                        continue
                    }
                    when (check(port)) {
                        AdbdCheck.Answer.ADBD -> found.compareAndSet(0, port)
                        AdbdCheck.Answer.OTHER -> others.incrementAndGet()
                        AdbdCheck.Answer.TIMED_OUT -> timedOut.incrementAndGet()
                        AdbdCheck.Answer.CLOSED -> Unit
                    }
                }
            }
        }
        workers.forEach { it.join(budgetMs + AdbdCheck.CONNECT_MS + AdbdCheck.ANSWER_MS) }
        val port = found.get().takeIf { it > 0 }
        return Result(
            port = port,
            asked = asked.get(),
            others = others.get(),
            timedOut = timedOut.get(),
            ms = now() - start,
            outOfTime = port == null && next.get() <= ports.last && !cancelled(),
            cancelled = port == null && cancelled(),
        )
    }

    companion object {
        
        val EPHEMERAL = 32768..60999

        const val PARALLEL = 32

        const val BUDGET_MS = 10_000L

        const val CLOSED_PORT = 1
    }
}
