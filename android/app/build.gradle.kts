import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mxclone.player"
    compileSdk = 35
    ndkVersion = "27.0.12077973"

    defaultConfig {
        applicationId = "com.mxstudio.player"
        minSdk = 23
        targetSdk = 35
        versionCode = 4
        versionName = "1.3.0"
        multiDexEnabled = true

        // Universal ARM compatibility for Samsung Galaxy M32 (ARM64-v8a + armeabi-v7a fallback)
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }

        externalNativeBuild {
            cmake {
                arguments("-DANDROID_STL=c++_shared")
                cppFlags("-std=c++17")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    val envKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    val envKeystorePass = System.getenv("ANDROID_KEYSTORE_PASS")
    val envKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
    val envKeyPass = System.getenv("ANDROID_KEY_PASS")
    val defaultKeystoreFile = rootProject.file("keystore/mxstudio-release.jks")
    val resolvedReleaseKeystore = when {
        !envKeystorePath.isNullOrBlank() && file(envKeystorePath).exists() -> file(envKeystorePath)
        defaultKeystoreFile.exists() -> defaultKeystoreFile
        else -> null
    }
    val hasReleaseSigningCredentials = resolvedReleaseKeystore != null &&
        !envKeystorePass.isNullOrBlank() &&
        !envKeyAlias.isNullOrBlank() &&
        !envKeyPass.isNullOrBlank()

    signingConfigs {
        if (hasReleaseSigningCredentials) {
            create("release") {
                storeFile = resolvedReleaseKeystore
                storePassword = envKeystorePass
                keyAlias = envKeyAlias
                keyPassword = envKeyPass
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseSigningCredentials) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    splits {
        abi {
            isEnable = false
        }
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/AL2.0",
                "META-INF/LGPL2.1",
                "META-INF/*.kotlin_module"
            )
        }
        jniLibs {
            useLegacyPackaging = true
            pickFirsts += setOf("**/libc++_shared.so")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        viewBinding = true
        prefab = true
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(platform("org.jetbrains.kotlin:kotlin-bom:2.1.21"))
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.2.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.multidex:multidex:2.0.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Google Oboe low-latency C++ audio engine
    implementation("com.google.oboe:oboe:1.9.3")

    // Jetpack Media3 1.8.0 + NextLib FFmpeg Video & Audio Decoder (HEVC/x265 8/10-bit + DD5.1 AC-3/E-AC-3/DTS, ARM64-v8a & armeabi-v7a)
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-exoplayer-hls:1.8.0")
    implementation("androidx.media3:media3-exoplayer-dash:1.8.0")
    implementation("androidx.media3:media3-extractor:1.8.0")
    implementation("androidx.media3:media3-ui:1.8.0")
    implementation("androidx.media3:media3-session:1.8.0")
    implementation("androidx.media3:media3-transformer:1.8.0")
    implementation("androidx.media3:media3-datasource-okhttp:1.8.0")
    implementation("io.github.anilbeesetti:nextlib-media3ext:1.8.0-0.9.0")

    // Isolated Movies OTT streaming stack (Cloudflare DoH 1.1.1.1, Coil posters, Shimmer, embedded libtorrent4j)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
    implementation("io.coil-kt:coil:2.7.0")
    implementation("com.facebook.shimmer:shimmer:0.5.0")
    implementation("com.github.TorrentStream:TorrentStream-Android:3.0.0")

    // Built-in per-app Cloudflare 1.1.1.1 WARP VPN tunnel core (WireGuard + reserved client_id support, minSdk 23+)
    implementation("net.clever-vpn:libbox-android:2.1.6")
}
