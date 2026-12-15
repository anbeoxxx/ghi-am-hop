plugins { id("com.android.application") version "9.2.0" }

android {
    namespace = "vn.stan.ghiamhop"
    compileSdk = 37
    defaultConfig {
        applicationId = "vn.stan.ghiamhop"
        minSdk = 29
        targetSdk = 37
        versionCode = 1
        versionName = "1.0"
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
