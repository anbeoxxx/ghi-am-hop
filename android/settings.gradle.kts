pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
    plugins {
        id("com.android.application") version "9.2.0"
        id("com.android.library") version "9.2.0"
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        // spake2-android chỉ có trên JitPack. Mở đúng một nhóm này.
        exclusiveContent {
            forRepository { maven { url = uri("https://jitpack.io") } }
            filter { includeGroup("com.github.MuntashirAkon.spake2-java") }
        }
    }
}
rootProject.name = "GhiAmHop"
include(":app")
include(":libadb")
