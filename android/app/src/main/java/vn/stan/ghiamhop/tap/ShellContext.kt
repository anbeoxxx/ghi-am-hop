package vn.stan.ghiamhop.tap

import android.annotation.SuppressLint
import android.app.Application
import android.app.Instrumentation
import android.content.AttributionSource
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ApplicationInfo
import android.media.AudioManager
import android.os.Process

/**
 * Context tối thiểu cho tiến trình app_process chạy bằng quyền shell.
 * Theo Workarounds và FakeContext của scrcpy (Apache-2.0), gồm phần sửa cho máy Samsung.
 */
@SuppressLint("PrivateApi", "DiscouragedPrivateApi", "SoonBlockedPrivateApi", "BlockedPrivateApi")
class ShellContext private constructor(base: Context) : ContextWrapper(base) {
    override fun getPackageName() = NAME
    override fun getOpPackageName() = NAME
    override fun getApplicationContext(): Context = this
    override fun createPackageContext(name: String?, flags: Int): Context = this
    override fun getDeviceId() = 0
    override fun getAttributionSource(): AttributionSource =
        AttributionSource.Builder(Process.myUid()).setPackageName(NAME).build()

    val audio: AudioManager by lazy {
        runCatching {
            AudioManager::class.java.getDeclaredConstructor(Context::class.java)
                .apply { isAccessible = true }.newInstance(this)
        }.getOrElse { getSystemService(AudioManager::class.java) }
    }

    companion object {
        private const val NAME = "com.android.shell"

        fun create(log: (String) -> Unit): ShellContext {
            val type = Class.forName("android.app.ActivityThread")
            fun set(target: Any?, name: String, value: Any?) =
                type.getDeclaredField(name).apply { isAccessible = true }.set(target, value)
            fun soft(what: String, block: () -> Unit) =
                try { block() } catch (e: Throwable) { log("context $what: $e") }
            val thread = type.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
            set(null, "sCurrentActivityThread", thread)
            set(thread, "mSystemThread", true)
            soft("config") {
                set(thread, "mConfigurationController", Class.forName("android.app.ConfigurationController")
                    .getDeclaredConstructor(Class.forName("android.app.ActivityThreadInternal"))
                    .apply { isAccessible = true }.newInstance(thread))
            }
            soft("info") {
                val bind = Class.forName("android.app.ActivityThread\$AppBindData")
                val data = bind.getDeclaredConstructor().apply { isAccessible = true }.newInstance()
                bind.getDeclaredField("appInfo").apply { isAccessible = true }
                    .set(data, ApplicationInfo().apply { packageName = NAME })
                set(thread, "mBoundApplication", data)
            }
            val shell = ShellContext(type.getDeclaredMethod("getSystemContext").invoke(thread) as Context)
            soft("app") {
                set(thread, "mInitialApplication", Instrumentation.newApplication(Application::class.java, shell))
            }
            return shell
        }
    }
}
