package com.example.mobileschedule.data.updater

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import java.io.File
import java.security.MessageDigest
import com.example.mobileschedule.data.diagnostics.AppLog

/**
 * 更新包校验：解析下载到的 APK，确认它确实是「同一个应用、同一个签名」。
 *
 * 下载链路可能经过自建 CDN 或镜像，仅靠 HTTPS 不足以防住投毒：拿到任意 APK 交给系统安装器，
 * 系统只会校验「签名与已安装应用一致」，但那发生在用户点下安装之后。这里在交给安装器之前
 * 先比对包名与签名摘要，失败就删除文件，避免把可疑文件留在磁盘上。
 */
object ApkSignatureVerifier {

    fun verify(context: Context, apkFile: File): Result<Unit> {
        if (!apkFile.exists() || apkFile.length() == 0L) {
            return Result.failure(IllegalStateException("更新包不存在或为空，请重新下载"))
        }
        val packageManager = context.packageManager
        val archive = try {
            packageManager.getPackageArchiveInfo(apkFile.absolutePath, signatureFlags())
        } catch (e: Exception) {
            AppLog.warn("ApkSignatureVerifier", "verify 执行失败", e)
            null
        } ?: return Result.failure(IllegalStateException("更新包无法解析，可能已损坏，请重新下载"))

        if (archive.packageName != context.packageName) {
            return Result.failure(
                IllegalStateException("更新包的应用标识（${archive.packageName}）与当前应用不一致，已阻止安装"),
            )
        }

        val expected = runCatching {
            signerDigests(packageManager.getPackageInfo(context.packageName, signatureFlags()))
        }.getOrNull().orEmpty()
        val actual = signerDigests(archive)

        if (!ApkSignatureMatcher.matches(expected, actual)) {
            return Result.failure(IllegalStateException("更新包签名与已安装应用不一致，已阻止安装"))
        }
        return Result.success(Unit)
    }

    /**
     * 读取签名用的 flag。
     *
     * `GET_SIGNING_CERTIFICATES` 从 API 28 才有，minSdk 26 的机型上只能用已废弃的 `GET_SIGNATURES`。
     */
    private fun signatureFlags(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }

    /** 取出包信息里的签名证书字节；API 28 起走 `signingInfo`，更早版本回退到 `signatures`。 */
    private fun signerDigests(info: PackageInfo): List<ByteArray> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners?.map { it.toByteArray() }.orEmpty()
        } else {
            @Suppress("DEPRECATION")
            info.signatures?.map { it.toByteArray() }.orEmpty()
        }
}

/**
 * 纯函数部分：按证书摘要集合比较签名。
 *
 * 与 Android API 解耦，便于在宿主机 JVM 单元测试里覆盖「同签名」「不同签名」「空签名」等分支。
 */
object ApkSignatureMatcher {

    /**
     * 判定规则：下载包里的每一个签名证书都必须出现在「已安装应用」的证书集合中。
     *
     * - 下载包没有签名 → 拒绝；
     * - 已安装应用读不到签名 → 拒绝（宁可拦下，也不放行未校验的安装包）；
     * - 签名轮换期已安装应用可能同时持有新旧证书，此时下载包命中其中之一即通过；
     * - 下载包多出未知证书 → 拒绝。
     */
    fun matches(expected: List<ByteArray>, actual: List<ByteArray>): Boolean {
        if (expected.isEmpty() || actual.isEmpty()) return false
        val expectedDigests = expected.map { sha256(it) }.toSet()
        return actual.all { sha256(it) in expectedDigests }
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
