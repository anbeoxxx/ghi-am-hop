// libadb-android 3.1.1 (Muntashir Al-Islam), bản vá của JemRec, dùng theo Apache-2.0. Xem PATCHES.md.
plugins { id("com.android.library") }

android {
    namespace = "io.github.muntashirakon.adb"
    compileSdk = 37
    defaultConfig { minSdk = 34 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.annotation:annotation:1.9.1")
    implementation("org.bouncycastle:bcprov-jdk15to18:1.87")
    implementation("com.github.MuntashirAkon.spake2-java:spake2-android:2.2.1")
}
