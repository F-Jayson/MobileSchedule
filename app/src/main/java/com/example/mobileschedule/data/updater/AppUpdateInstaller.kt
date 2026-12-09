package com.example.mobileschedule.data.updater

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import com.example.mobileschedule.data.diagnostics.AppLog

object AppUpdateInstaller {

    /**
     * Launches the system package installer to install the specified APK file.
     */
    fun installApk(context: Context, apkFile: File): Result<Unit> {
        return try {
            if (!apkFile.exists()) {
                return Result.failure(IllegalArgumentException("安装包文件不存在: ${apkFile.absolutePath}"))
            }

            val authority = "${context.packageName}.fileprovider"
            val contentUri = FileProvider.getUriForFile(context, authority, apkFile)

            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (context !is Activity) {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            }
            context.startActivity(intent)
            Result.success(Unit)
        } catch (e: Exception) {
            AppLog.warn("AppUpdateInstaller", "installApk 执行失败", e)
            Result.failure(IllegalStateException("唤起安装器失败: ${e.localizedMessage ?: "未知错误"}", e))
        }
    }

    /**
     * Opens the specified URL in an external web browser.
     */
    fun openInBrowser(context: Context, url: String): Result<Unit> {
        return try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                if (context !is Activity) {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
            }
            context.startActivity(intent)
            Result.success(Unit)
        } catch (e: Exception) {
            AppLog.warn("AppUpdateInstaller", "openInBrowser 执行失败", e)
            Result.failure(IllegalStateException("无法打开浏览器: ${e.localizedMessage ?: "未知错误"}", e))
        }
    }
}
