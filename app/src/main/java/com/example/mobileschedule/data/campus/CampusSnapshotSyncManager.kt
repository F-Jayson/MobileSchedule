package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.cloud.CloudAccountClient
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import com.example.mobileschedule.data.cloud.CloudAuthUnauthorizedException
import com.example.mobileschedule.data.cloud.RemoteCampusSnapshotManifest
import com.example.mobileschedule.data.diagnostics.AppLog
import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 校园空教室快照云同步结果。
 * - [Updated]：成功下载并激活（或复用了本地同摘要文件）；
 * - [AlreadyUpToDate]：服务端摘要与本地一致，跳过下载；
 * - [NotPublished]：管理员尚未在管理端发布快照，本地已有缓存在此情况下保持原样；
 * - [Failed]：网络/解析/校验失败，本地既有离线缓存绝不被清空。
 */
sealed interface CampusCloudSyncResult {
    data class Updated(
        val snapshot: CampusSnapshot,
        val reused: Boolean,
        val digestRepaired: Boolean = false,
    ) : CampusCloudSyncResult
    data class AlreadyUpToDate(val label: String) : CampusCloudSyncResult
    data object NotPublished : CampusCloudSyncResult
    data class Failed(val reason: String) : CampusCloudSyncResult
}

/**
 * 校园快照自动云同步管理器。
 *
 * 数据由管理员在 Web 管理端（`/admin`）统一维护并发布到 `GET /api/v1/campus/manifest`
 * 与 `GET /api/v1/campus/snapshot`。Android 端不需要登录即可拉取公开快照，
 * 拉取成功后写入 [CampusSnapshotStore] 落盘做离线缓存。
 */
@Singleton
class CampusSnapshotSyncManager @Inject constructor(
    private val store: CampusSnapshotStore,
    private val client: CloudAccountClient,
    private val cloudAccountStore: CloudAccountStore,
) {
    /**
     * 自动/手动同步服务端发布的最新校园快照。
     *
     * @param force 为 true 时忽略摘要比对强制重新下载（「检查更新」按钮的显式刷新）。
     */
    suspend fun syncFromCloud(force: Boolean = false): CampusCloudSyncResult {
        val origin = resolveOrigin()
        val manifest = try {
            client.fetchCampusSnapshotManifest(origin)
        } catch (error: CloudAuthUnauthorizedException) {
            // 公开接口理论上不会 401；若被网关拦截则退化成「未发布」，不破坏本地缓存。
            return CampusCloudSyncResult.NotPublished
        } catch (error: Exception) {
            if (error is java.util.concurrent.CancellationException) throw error
            AppLog.warn("CampusSnapshotSyncManager", "syncFromCloud 执行失败", error)
            return CampusCloudSyncResult.Failed(describeFailure(error))
        }

        if (!manifest.loaded) {
            return CampusCloudSyncResult.NotPublished
        }

        val ready = store.active.value as? CampusSnapshotLoad.Ready
        if (!force && ready != null && isSameDigest(manifest, ready.snapshot)) {
            return CampusCloudSyncResult.AlreadyUpToDate(ready.snapshot.label)
        }

        val rawJson = try {
            client.fetchCampusSnapshotRawJson(origin)
        } catch (error: CloudAuthUnauthorizedException) {
            return CampusCloudSyncResult.NotPublished
        } catch (error: Exception) {
            if (error is java.util.concurrent.CancellationException) throw error
            AppLog.warn("CampusSnapshotSyncManager", "syncFromCloud 执行失败", error)
            return CampusCloudSyncResult.Failed(describeFailure(error))
        }
        if (rawJson.isNullOrBlank()) {
            return CampusCloudSyncResult.NotPublished
        }

        // 发布链路可能改写快照而保留旧摘要：先按内容校验，摘要过期时用重算后的 JSON 落盘。
        val decoded = try {
            withContext(Dispatchers.IO) { CampusSnapshotCodec.decodeRepairingDigest(rawJson) }
        } catch (error: Exception) {
            if (error is java.util.concurrent.CancellationException) throw error
            AppLog.warn("CampusSnapshotSyncManager", "syncFromCloud 执行失败", error)
            return CampusCloudSyncResult.Failed(describeFailure(error))
        }

        val imported = try {
            withContext(Dispatchers.IO) {
                store.import(
                    if (decoded.digestRepaired) CampusSnapshotCodec.encode(decoded.snapshot) else rawJson,
                )
            }
        } catch (error: Exception) {
            if (error is java.util.concurrent.CancellationException) throw error
            AppLog.warn("CampusSnapshotSyncManager", "syncFromCloud 执行失败", error)
            return CampusCloudSyncResult.Failed(describeFailure(error))
        }

        return when (imported) {
            is CampusImportResult.Activated -> {
                manifest.digest?.takeIf { it.isNotBlank() }?.let(store::rememberRemoteDigest)
                CampusCloudSyncResult.Updated(
                    snapshot = imported.snapshot,
                    reused = imported.reused,
                    digestRepaired = decoded.digestRepaired,
                )
            }
            is CampusImportResult.Rejected -> CampusCloudSyncResult.Failed(imported.reason)
        }
    }

    private fun resolveOrigin(): String {
        val configured = cloudAccountStore.getConfig().serverOrigin.trim()
        return configured.ifBlank { CloudAccountConfig.DEFAULT_SERVER_ORIGIN }
    }

    private fun isSameDigest(
        manifest: RemoteCampusSnapshotManifest,
        local: CampusSnapshot,
    ): Boolean {
        val remoteDigest = manifest.digest?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        return remoteDigest.equals(local.sourceDigest, ignoreCase = true) ||
            remoteDigest.equals(store.lastRemoteDigest(), ignoreCase = true)
    }

    private fun describeFailure(error: Exception): String {
        val message = error.message?.trim().orEmpty()
        return when {
            error is IOException && message.isNotEmpty() -> "校园数据同步失败：$message"
            error is IOException -> "校园数据同步失败：网络不可用，已继续使用本地离线缓存"
            message.isNotEmpty() -> message
            else -> "校园数据同步失败，已继续使用本地离线缓存"
        }
    }
}
