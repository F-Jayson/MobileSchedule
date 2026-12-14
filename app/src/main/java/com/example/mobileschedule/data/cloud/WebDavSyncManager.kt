package com.example.mobileschedule.data.cloud

import com.example.mobileschedule.data.model.SemesterImportPreview
import com.example.mobileschedule.data.repository.ScheduleManagementService
import com.example.mobileschedule.data.diagnostics.AppLog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class WebDavSyncManager @Inject constructor(
    private val client: WebDavClient,
    private val configStore: WebDavConfigStore,
    private val scheduleManagementService: ScheduleManagementService,
) {

    /**
     * Verifies WebDAV server connectivity and ensures directory existence.
     */
    suspend fun testConnection(config: WebDavConfig = configStore.getConfig()): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "请先配置 WebDAV 服务器地址、用户名及密码" }
            client.testConnection(config).getOrThrow()
            client.ensureRemoteDir(config).getOrThrow()
        }
    }

    /**
     * Exports a semester and silently uploads it to the WebDAV cloud.
     * Naming convention: backup_semester_{semesterName}_{yyyyMMdd_HHmmss}.json
     */
    suspend fun backupSemester(
        semesterId: Long,
        config: WebDavConfig = configStore.getConfig(),
    ): Result<WebDavBackupItem> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "WebDAV 未配置，无法上传备份" }

            val jsonContent = scheduleManagementService.exportSemester(semesterId)
            val semesterDisplayName = parseSemesterDisplayName(jsonContent)
            val safeName = semesterDisplayName.replace(Regex("[\\\\/:*?\"<>|\\s]"), "_")

            val timestamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd_HHmmss"))
            val fileName = "backup_semester_${safeName}_${timestamp}.json"

            client.uploadFile(config, fileName, jsonContent).getOrThrow()

            WebDavBackupItem(
                fileName = fileName,
                fileUrl = config.resolveFileUrl(fileName),
                semesterName = semesterDisplayName,
                lastModifiedEpochMillis = System.currentTimeMillis(),
                sizeBytes = jsonContent.toByteArray(Charsets.UTF_8).size.toLong(),
            )
        }
    }

    /**
     * Fetches all schedule backups from the cloud directory.
     */
    suspend fun listCloudBackups(
        config: WebDavConfig = configStore.getConfig(),
    ): Result<List<WebDavBackupItem>> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "WebDAV 未配置" }
            val rawFiles = client.listFiles(config).getOrThrow()

            rawFiles.filter { !it.isDirectory && it.name.startsWith(BACKUP_PREFIX) && it.name.endsWith(".json") }
                .map { file ->
                    val semesterName = extractSemesterNameFromFileName(file.name)
                    WebDavBackupItem(
                        fileName = file.name,
                        fileUrl = file.href,
                        semesterName = semesterName,
                        lastModifiedEpochMillis = file.lastModifiedEpochMillis,
                        sizeBytes = file.contentLength,
                    )
                }
                // 先按修改时间倒序；时间未知（缺失 getlastmodified，值为 0）时按文件名倒序兜底，
                // 保证排序结果稳定，不会因为时间戳缺失而每次刷新顺序都变。
                .sortedWith(
                    compareByDescending<WebDavBackupItem> { it.lastModifiedEpochMillis }
                        .thenByDescending { it.fileName },
                )
        }
    }

    /**
     * 选择下载 / 删除的目标：
     * - `item.fileUrl` 是由 PROPFIND 的 `href` 解析得到的绝对地址，只有与配置的
     *   [WebDavConfig.serverUrl] 严格同源时才使用（避免把 Basic 凭据发往第三方域名）；
     * - 否则回退到按配置重新拼装的安全编码路径（[WebDavConfig.resolveFileUrl]）。
     */
    private fun resolveItemTarget(item: WebDavBackupItem, config: WebDavConfig): String =
        item.fileUrl.takeIf { url ->
            url.isNotBlank() &&
                (url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)) &&
                config.isSameOriginAsConfig(url)
        } ?: config.resolveFileUrl(item.fileName)

    /**
     * Downloads a remote backup JSON and prepares a [SemesterImportPreview] using existing validation logic.
     */
    suspend fun downloadAndPreparePreview(
        item: WebDavBackupItem,
        config: WebDavConfig = configStore.getConfig(),
    ): Result<SemesterImportPreview> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "WebDAV 未配置" }
            val jsonString = client.downloadFile(config, resolveItemTarget(item, config)).getOrThrow()
            scheduleManagementService.importSemesterFromJson(jsonString).getOrThrow()
        }
    }

    /**
     * Deletes a cloud backup file.
     */
    suspend fun deleteCloudBackup(
        item: WebDavBackupItem,
        config: WebDavConfig = configStore.getConfig(),
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "WebDAV 未配置" }
            client.deleteFile(config, resolveItemTarget(item, config)).getOrThrow()
        }
    }

    private fun parseSemesterDisplayName(jsonString: String): String {
        return try {
            val root = Json.parseToJsonElement(jsonString).jsonObject
            val semesterObj = root["semester"]?.jsonObject
            semesterObj?.get("displayName")?.jsonPrimitive?.content ?: "课程表"
        } catch (error: Exception) {
            AppLog.warn("WebDavSyncManager", "parseSemesterDisplayName 执行失败", error)
            "课程表"
        }
    }

    private fun extractSemesterNameFromFileName(fileName: String): String {
        // Filename format: backup_semester_{name}_{yyyyMMdd_HHmmss}.json
        val stripped = fileName.removePrefix(BACKUP_PREFIX).removeSuffix(".json")
        val lastUnderscore = stripped.lastIndexOf('_')
        return if (lastUnderscore > 0) {
            val candidate = stripped.substring(0, lastUnderscore)
            val secondLastUnderscore = candidate.lastIndexOf('_')
            if (secondLastUnderscore > 0 && stripped.substring(lastUnderscore + 1).length == 6) {
                // matched yyyyMMdd_HHmmss
                candidate.substring(0, secondLastUnderscore)
            } else {
                candidate
            }
        } else {
            stripped
        }
    }

    companion object {
        const val BACKUP_PREFIX = "backup_semester_"
    }
}

/**
 * 与 [runCatching] 相同，但**不吞协程取消**。
 *
 * 取消时 `withContext` / OkHttp 抛出的 [kotlinx.coroutines.CancellationException]
 * 若被转成 `Result.failure`，调用方会把它当成普通失败继续处理，取消就失效了。
 */
private inline fun <T> runCatchingCancellable(block: () -> T): Result<T> =
    try {
        Result.success(block())
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Throwable) {
        Result.failure(e)
    }
