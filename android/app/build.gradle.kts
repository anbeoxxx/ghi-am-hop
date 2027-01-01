plugins { id("com.android.application") version "9.2.0" }

android {
    namespace = "vn.stan.ghiamhop"
    compileSdk = 37
    defaultConfig {
        applicationId = "vn.stan.ghiamhop.online"
        minSdk = 34
        targetSdk = 37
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
    testImplementation("junit:junit:4.13.2")
}
