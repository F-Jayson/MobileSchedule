import com.android.build.api.variant.impl.VariantOutputImpl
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
    ?: "1.9.2"

val ciVersionCode = (project.findProperty("appVersionCode") as? String)
    ?.trim()
    ?.toIntOrNull()
    ?.takeIf { it > 0 }
    ?: 10902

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

// 缺少正式签名密钥时，Release 打包默认直接失败（禁止静默回退 debug keystore）。
// 只有显式传入 -PallowDebugReleaseSigning=true 或环境变量
// ALLOW_DEBUG_RELEASE_SIGNING=true 才允许临时用 debug 签名。
val allowDebugReleaseSigning = (project.findProperty("allowDebugReleaseSigning") as? String)
    ?.trim()
    ?.equals("true", ignoreCase = true) == true ||
    System.getenv("ALLOW_DEBUG_RELEASE_SIGNING")?.trim()?.equals("true", ignoreCase = true) == true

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
            signingConfig = when {
                hasReleaseKeystore -> signingConfigs.getByName("release")
                // 显式放行时仍允许 debug 签名，仅用于本地 / CI 临时验证。
                allowDebugReleaseSigning -> signingConfigs.getByName("debug")
                // 否则保持未配置状态：下方 taskGraph 守卫会在真正执行 Release 打包时 fail-fast。
                else -> null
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

androidComponents {
    onVariants { variant ->
        val appVersion = ciVersionName
        val buildTypeName = variant.buildType ?: "release"
        variant.outputs.forEach { output ->
            // AGP 8.x 中 outputFileName 只存在于 VariantOutputImpl 上，
            // 旧写法依赖已废弃的 AppExtension / applicationVariants，
            // 这里改为在 onVariants 内做安全转换。
            val impl = output as? VariantOutputImpl ?: return@forEach
            val abi = output.filters
                .firstOrNull { it.filterType == com.android.build.api.variant.FilterConfiguration.FilterType.ABI }
                ?.identifier
            val fileName = if (abi != null) {
                "mobileschedule-v$appVersion-$abi-$buildTypeName.apk"
            } else {
                "mobileschedule-v$appVersion-universal-$buildTypeName.apk"
            }
            impl.outputFileName.set(fileName)
        }
    }
}

// P1-1：缺少正式签名密钥时禁止静默回退 debug keystore。
// 只在真正的 Release 打包任务（assembleRelease / bundleRelease / packageRelease…）执行前 fail-fast，
// assembleDebug / testDebugUnitTest / lintDebug 完全不受影响。
gradle.taskGraph.whenReady {
    if (hasReleaseKeystore || allowDebugReleaseSigning) return@whenReady
    val releasePackagingTasks = allTasks.filter { task ->
        val name = task.name
        val isReleaseTask = name.contains("Release", ignoreCase = true)
        val isPackaging = name.startsWith("assemble") ||
            name.startsWith("bundle") ||
            name.startsWith("package")
        isReleaseTask && isPackaging
    }
    if (releasePackagingTasks.isNotEmpty()) {
        throw GradleException(
            "Release 构建缺少正式签名密钥配置（ANDROID_KEYSTORE_*）。" +
                "如需临时使用 debug 签名测试，请显式传 -PallowDebugReleaseSigning=true",
        )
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
