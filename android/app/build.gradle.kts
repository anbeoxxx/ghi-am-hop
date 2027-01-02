plugins { id("com.android.application") }

android {
    namespace = "vn.stan.ghiamhop"
    compileSdk = 37
    defaultConfig {
        applicationId = "vn.stan.ghiamhop.online"
        minSdk = 34
        targetSdk = 36
        versionCode = 17 + (System.getenv("GITHUB_RUN_NUMBER")?.toInt() ?: 1)
        versionName = "1.0.$versionCode"
    }
    // Release signing comes only from environment variables (CI secrets or a local shell).
    // Without them, assembleRelease still builds an unsigned APK and debug builds are untouched.
    val keystorePath = System.getenv("ANDROID_KEYSTORE_FILE")
    val hasReleaseSigning = !keystorePath.isNullOrBlank() && file(keystorePath).exists() &&
        !System.getenv("ANDROID_KEYSTORE_PASSWORD").isNullOrBlank()
    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "ghiamhop"
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
                    ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (hasReleaseSigning) signingConfig = signingConfigs.getByName("release")
        }
    }
    packaging {
        resources.excludes += listOf("org/bouncycastle/pqc/**",
            "org/bouncycastle/x509/CertPathReviewerMessages*", "org/bouncycastle/pkix/CertPathReviewerMessages*",
            "META-INF/versions/**", "META-INF/LICENSE*", "META-INF/NOTICE*")
    }
    testOptions { unitTests.isReturnDefaultValues = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.13.0")
    implementation("androidx.security:security-crypto:1.1.0")
    implementation("androidx.work:work-runtime:2.10.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Tự ghép Wireless debugging trên chính máy (cách của JemRec).
    implementation(project(":libadb"))
    implementation("org.bouncycastle:bcprov-jdk15to18:1.87")
    implementation("org.bouncycastle:bcpkix-jdk15to18:1.87")
    implementation("org.conscrypt:conscrypt-android:2.10.0")
    implementation("androidx.core:core:1.15.0")
    testImplementation("junit:junit:4.13.2")
}
