import java.io.File
import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// La versione viene letta dall'app webOS, così tutte le piattaforme hanno lo stesso numero
val appVersion: String = run {
    val txt = File(rootDir, "../tvplayer/appinfo.json").readText()
    Regex("\"version\"\\s*:\\s*\"([^\"]+)\"").find(txt)?.groupValues?.get(1) ?: "1.0.0"
}
val appVersionCode: Int = appVersion.split(".").map { it.toIntOrNull() ?: 0 }.let { (it.getOrElse(0) { 0 }) * 10000 + (it.getOrElse(1) { 0 }) * 100 + (it.getOrElse(2) { 0 }) }

android {
    namespace = "com.medioplayer.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.medioplayer.app"
        minSdk = 21
        targetSdk = 34
        versionCode = appVersionCode
        versionName = appVersion
        ndk { abiFilters += listOf("armeabi-v7a", "arm64-v8a", "x86_64") }
    }

    // Firma: la chiave arriva dai segreti di GitHub (MP_KEYSTORE_B64 e MP_KEYSTORE_PASSWORD).
    // Senza segreti l'APK viene firmato con una chiave provvisoria (gli aggiornamenti
    // richiederebbero di disinstallare la versione precedente).
    val ksFile = file("release.jks")
    val ksB64 = System.getenv("MP_KEYSTORE_B64")
    if (!ksB64.isNullOrBlank()) ksFile.writeBytes(Base64.getMimeDecoder().decode(ksB64))
    val hasKey = ksFile.exists() && !System.getenv("MP_KEYSTORE_PASSWORD").isNullOrBlank()

    signingConfigs {
        create("release") {
            if (hasKey) {
                storeFile = ksFile
                storePassword = System.getenv("MP_KEYSTORE_PASSWORD")
                keyAlias = "medioplayer"
                keyPassword = System.getenv("MP_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (hasKey) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    packaging { jniLibs { useLegacyPackaging = true } }
}

// Copia l'interfaccia (la stessa della TV) negli asset dell'app
val copyWeb by tasks.registering(Copy::class) {
    duplicatesStrategy = DuplicatesStrategy.INCLUDE
    from(File(rootDir, "../tvplayer")) { exclude("appinfo.json", "icon*.png", "largeIcon.png") }
    from(File(rootDir, "../service/netlib.js")) { into("js") }
    into(layout.projectDirectory.dir("src/main/assets/www"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("org.videolan.android:libvlc-all:3.5.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
