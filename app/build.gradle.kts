import com.android.build.gradle.internal.api.BaseVariantOutputImpl
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

val ciVersionName = (project.findProperty("appVersionName") as? String)
    ?.trim()
    ?.removePrefix("v")
    ?.removePrefix("V")
    ?.takeIf { it.isNotEmpty() }
    ?: "1.8.0"

val ciVersionCode = (project.findProperty("appVersionCode") as? String)
    ?.trim()
    ?.toIntOrNull()
    ?.takeIf { it > 0 }
    ?: 10800

val releaseKeystorePath = (project.findProperty("ANDROID_KEYSTORE_PATH") as? String)
    ?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: System.getenv("ANDROID_KEYSTORE_PATH")?.trim()?.takeIf { it.isNotEmpty() }
val releaseKeystorePassword = (project.findProperty("ANDROID_KEYSTORE_PASSWORD") as? String)
    ?.takeIf { it.isNotEmpty() }
    ?: System.getenv("ANDROID_KEYSTORE_PASSWORD")?.takeIf { it.isNotEmpty() }
val releaseKeyAlias = (project.findProperty("ANDROID_KEY_ALIAS") as? String)
    ?.takeIf { it.isNotEmpty() }
    ?: System.getenv("ANDROID_KEY_ALIAS")?.takeIf { it.isNotEmpty() }
val releaseKeyPassword = (project.findProperty("ANDROID_KEY_PASSWORD") as? String)
    ?.takeIf { it.isNotEmpty() }
    ?: System.getenv("ANDROID_KEY_PASSWORD")?.takeIf { it.isNotEmpty() }

val hasReleaseKeystore = !releaseKeystorePath.isNullOrBlank() &&
    file(releaseKeystorePath).exists() &&
    !releaseKeystorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

android {
    namespace = "com.example.mobileschedule"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.example.mobileschedule"
        minSdk = 26
        targetSdk = 36
        versionCode = ciVersionCode
        versionName = ciVersionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = releaseKeystorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            // R8 压缩与资源裁剪：减小安装包体积，同时保留崩溃栈可读性所需的行号信息。
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging.resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"

    sourceSets.getByName("androidTest").assets.srcDir("$projectDir/schemas")

    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = true
        }
    }
}

configure<com.android.build.gradle.AppExtension> {
    applicationVariants.configureEach {
        val appVersion = versionName
        val buildTypeName = buildType.name
        outputs.configureEach {
            val output = this as BaseVariantOutputImpl
            val abi = output.getFilter("ABI")
            if (abi != null) {
                output.outputFileName = "mobileschedule-v$appVersion-$abi-$buildTypeName.apk"
            } else {
                output.outputFileName = "mobileschedule-v$appVersion-universal-$buildTypeName.apk"
            }
        }
    }
}

kotlin {
    jvmToolchain(21)
    compilerOptions.jvmTarget.set(JvmTarget.JVM_17)
}

ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.hilt.viewmodel.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation("androidx.compose.material3:material3-window-size-class")
    implementation(libs.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.room.runtime)
    implementation(libs.room.ktx)
    implementation(libs.hilt.android)
    implementation(libs.okhttp)
    ksp(libs.room.compiler)
    ksp(libs.hilt.compiler)

    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.mockwebserver)
    androidTestImplementation(libs.mockwebserver)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.androidx.test.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.room.testing)
    androidTestImplementation(libs.espresso.core)
    androidTestImplementation(libs.compose.ui.test.junit4)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)
    // Android tests resolve shared libraries from the app. Room's schema serializer needs 1.8.1.
    debugImplementation(libs.kotlinx.serialization.core)
}
