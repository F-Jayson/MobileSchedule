package com.example.mobileschedule.data.cloud

import android.util.Base64
import androidx.room.InvalidationTracker
import com.example.mobileschedule.data.local.AppDatabase
import com.example.mobileschedule.data.notification.OngoingScheduleNotificationManager
import com.example.mobileschedule.data.reminder.CourseReminderNotifier
import com.example.mobileschedule.ui.widget.ScheduleWidgetNotifier
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 统一账号登录与网页课表双向自动同步管理器：
 * - 登录完全可选，未登录时保持零网络请求、纯离线运行；
 * - 登录后自动监听 Room 课表表变更（防抖 2.5 秒自动上传到云端），并在启动/回前台时自动检查网页端更新；
 * - 退出登录仅清除本地凭证，绝不删除手机已有本地课表。
 */
@Singleton
class CloudAccountSyncManager @Inject constructor(
    private val database: AppDatabase,
    val accountStore: CloudAccountStore,
    private val client: CloudAccountClient,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val syncMutex = Mutex()
    private val isObserving = AtomicBoolean(false)
    private val isApplyingRemotePull = AtomicBoolean(false)

    @Volatile
    private var lastForegroundCheckAt: Long = 0L

    @Volatile
    private var lastLocalMutationAt: Long = 0L

    private var debounceUploadJob: Job? = null

    private val mutableSyncStatus = MutableStateFlow<CloudSyncStatus>(CloudSyncStatus.Idle)
    val syncStatus: StateFlow<CloudSyncStatus> = mutableSyncStatus.asStateFlow()

    val accountConfig: StateFlow<CloudAccountConfig> = accountStore.configFlow

    fun startObservingDatabase() {
        if (!isObserving.compareAndSet(false, true)) return
        val observer = object : InvalidationTracker.Observer(
            "semesters",
            "semester_configs",
            "section_times",
            "courses",
            "course_weeks",
            "course_notes",
            "schedule_overrides",
            "course_tasks",
            "campus_tasks",
            "app_settings",
        ) {
            override fun onInvalidated(tables: Set<String>) {
                if (isApplyingRemotePull.get()) return
                lastLocalMutationAt = System.currentTimeMillis()
                val cfg = accountStore.getConfig()
                if (!cfg.isLoggedIn || !cfg.autoSyncEnabled) return
                scheduleDebouncedLocalPush()
            }
        }
        database.invalidationTracker.addObserver(observer)
    }

    fun syncOnForeground(force: Boolean = false) {
        val cfg = accountStore.getConfig()
        if (!cfg.isLoggedIn || !cfg.autoSyncEnabled) return
        val now = System.currentTimeMillis()
        if (!force && now - lastForegroundCheckAt < FOREGROUND_THROTTLE_MS) return
        lastForegroundCheckAt = now
        scope.launch {
            syncNow(CloudSyncDirection.AUTO)
        }
    }

    suspend fun beginOidcLogin(serverOrigin: String): Result<String> = runCatching {
        val validated = client.validateServerOrigin(serverOrigin)
        accountStore.saveServerOrigin(validated)
        val verifierBytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val codeVerifier = Base64.encodeToString(
            verifierBytes,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING,
        )
        val challengeBytes = MessageDigest.getInstance("SHA-256")
            .digest(codeVerifier.toByteArray(Charsets.US_ASCII))
        val codeChallenge = Base64.encodeToString(
            challengeBytes,
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING,
        )
        accountStore.savePendingPkceVerifier(codeVerifier)
        client.resolveMobileOidcStartUrl(validated, codeChallenge)
    }

    suspend fun resolveWebScheduleUrl(): String {
        val origin = accountStore.getConfig().normalizedOrigin
        return client.resolveReachableWebOrigin(origin)
    }

    suspend fun completeOidcLogin(ticket: String): Result<CloudAccountUser> {
        mutableSyncStatus.value = CloudSyncStatus.Syncing("正在验证统一账号登录...")
        val verifier = accountStore.consumePendingPkceVerifier()
        if (verifier.isNullOrBlank()) {
            val msg = "登录校验信息已失效，请在设置页重新点击登录"
            mutableSyncStatus.value = CloudSyncStatus.Error(msg)
            return Result.failure(IllegalStateException(msg))
        }
        val origin = accountStore.getConfig().normalizedOrigin
        val exchanged = client.exchangeMobileTicket(origin, ticket, verifier)
        return exchanged.fold(
            onSuccess = { login ->
                accountStore.saveSession(login.token, login.user, origin)
                syncNow(CloudSyncDirection.AUTO)
                Result.success(login.user)
            },
            onFailure = { err ->
                val msg = err.localizedMessage ?: "统一账号登录校验失败"
                mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                Result.failure(err)
            },
        )
    }

    suspend fun devLogin(serverOrigin: String): Result<CloudAccountUser> {
        mutableSyncStatus.value = CloudSyncStatus.Syncing("正在执行本地开发登录...")
        val validated = runCatching { client.validateServerOrigin(serverOrigin) }.getOrElse {
            mutableSyncStatus.value = CloudSyncStatus.Error(it.localizedMessage ?: "服务器地址无效")
            return Result.failure(it)
        }
        accountStore.saveServerOrigin(validated)
        val result = client.devLogin(validated)
        return result.fold(
            onSuccess = { login ->
                accountStore.saveSession(login.token, login.user, validated)
                syncNow(CloudSyncDirection.AUTO)
                Result.success(login.user)
            },
            onFailure = { err ->
                val msg = err.localizedMessage ?: "开发登录失败"
                mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                Result.failure(err)
            },
        )
    }

    suspend fun logout() {
        debounceUploadJob?.cancel()
        val cfg = accountStore.getConfig()
        if (cfg.isLoggedIn) {
            client.logout(cfg.normalizedOrigin, cfg.sessionToken)
        }
        accountStore.clearSession()
        mutableSyncStatus.value = CloudSyncStatus.Idle
    }

    fun setAutoSyncEnabled(enabled: Boolean) {
        accountStore.setAutoSyncEnabled(enabled)
        if (enabled && accountStore.getConfig().isLoggedIn) {
            scope.launch { syncNow(CloudSyncDirection.AUTO) }
        }
    }

    fun saveServerOrigin(origin: String): Result<String> = runCatching {
        val validated = client.validateServerOrigin(origin)
        accountStore.saveServerOrigin(validated)
        validated
    }

    private fun scheduleDebouncedLocalPush() {
        debounceUploadJob?.cancel()
        debounceUploadJob = scope.launch {
            delay(LOCAL_CHANGE_DEBOUNCE_MS)
            syncNow(CloudSyncDirection.PUSH_LOCAL_PREFERRED)
        }
    }

    suspend fun syncNow(direction: CloudSyncDirection = CloudSyncDirection.AUTO): Result<CloudSyncMeta> {
        val cfg = accountStore.getConfig()
        if (!cfg.isLoggedIn) {
            return Result.failure(IllegalStateException("尚未登录统一账号"))
        }

        return syncMutex.withLock {
            val latestCfg = accountStore.getConfig()
            if (!latestCfg.isLoggedIn) {
                return@withLock Result.failure(IllegalStateException("尚未登录统一账号"))
            }
            mutableSyncStatus.value = CloudSyncStatus.Syncing("正在与云端同步课表...")
            try {
                val origin = latestCfg.normalizedOrigin
                val token = latestCfg.sessionToken
                val local = CloudScheduleSnapshotMapper.exportLocalSnapshot(database)
                val remoteMeta = client.getSyncMeta(origin, token).getOrThrow()

                val action = decideSyncAction(
                    direction = direction,
                    local = local,
                    remote = remoteMeta,
                    lastSyncedRevision = latestCfg.lastSyncedRevision,
                    lastSyncedHash = latestCfg.lastSyncedHash,
                    lastLocalMutationAt = lastLocalMutationAt,
                )

                val finalMeta = when (action) {
                    SyncAction.NOOP -> {
                        accountStore.updateSyncCursor(
                            revision = remoteMeta.revision,
                            contentHash = local.contentHash,
                            updatedBy = remoteMeta.updatedBy.ifBlank { "synced" },
                        )
                        mutableSyncStatus.value = CloudSyncStatus.Synced(
                            message = "课表已是最新（云端 v${remoteMeta.revision}）",
                            revision = remoteMeta.revision,
                            syncedAt = System.currentTimeMillis(),
                        )
                        remoteMeta
                    }

                    SyncAction.PUSH -> {
                        val pushed = client.pushSnapshot(origin, token, local.payloadJson).getOrThrow()
                        accountStore.updateSyncCursor(
                            revision = pushed.revision,
                            contentHash = local.contentHash,
                            updatedBy = "android",
                        )
                        mutableSyncStatus.value = CloudSyncStatus.Synced(
                            message = "已上传至云端（${pushed.semesterCount} 个学期 · ${pushed.totalCourses} 门课，网页端可直接查看）",
                            revision = pushed.revision,
                            syncedAt = System.currentTimeMillis(),
                        )
                        pushed
                    }

                    SyncAction.PULL -> {
                        val snapshot = client.pullSnapshot(origin, token).getOrThrow()
                        isApplyingRemotePull.set(true)
                        val applied = try {
                            CloudScheduleSnapshotMapper.applyRemoteSnapshot(database, snapshot)
                        } finally {
                            isApplyingRemotePull.set(false)
                        }
                        val refreshedLocal = CloudScheduleSnapshotMapper.exportLocalSnapshot(database)
                        accountStore.updateSyncCursor(
                            revision = remoteMeta.revision,
                            contentHash = refreshedLocal.contentHash,
                            updatedBy = remoteMeta.updatedBy.ifBlank { "web" },
                        )
                        notifyLocalWidgetsAndReminders()
                        mutableSyncStatus.value = CloudSyncStatus.Synced(
                            message = "已从云端拉取更新（${applied.semesterCount} 个学期 · ${applied.totalCourses} 门课）",
                            revision = remoteMeta.revision,
                            syncedAt = System.currentTimeMillis(),
                        )
                        remoteMeta
                    }
                }
                Result.success(finalMeta)
            } catch (unauthorized: CloudAuthUnauthorizedException) {
                accountStore.clearSession()
                mutableSyncStatus.value = CloudSyncStatus.Error(
                    unauthorized.message ?: "登录会话已过期，请重新登录统一账号",
                )
                Result.failure(unauthorized)
            } catch (err: Exception) {
                val msg = err.localizedMessage ?: "云端同步失败，稍后将自动重试"
                mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                Result.failure(err)
            }
        }
    }

    private fun notifyLocalWidgetsAndReminders() {
        ScheduleWidgetNotifier.notifyDataChanged()
        CourseReminderNotifier.notifyDataChanged()
        OngoingScheduleNotificationManager.notifyDataChanged()
    }

    private enum class SyncAction { NOOP, PUSH, PULL }

    private fun decideSyncAction(
        direction: CloudSyncDirection,
        local: LocalSnapshotExport,
        remote: CloudSyncMeta,
        lastSyncedRevision: Long,
        lastSyncedHash: String,
        lastLocalMutationAt: Long,
    ): SyncAction {
        if (direction == CloudSyncDirection.FORCE_PUSH) return SyncAction.PUSH
        if (direction == CloudSyncDirection.FORCE_PULL) return SyncAction.PULL

        // 空对非空场景：绝不让空白端误清空有数据的一端
        if (remote.semesterCount == 0 && local.semesterCount == 0) return SyncAction.NOOP
        if (remote.semesterCount == 0 && local.semesterCount > 0) return SyncAction.PUSH
        if (local.semesterCount == 0 && remote.semesterCount > 0) return SyncAction.PULL

        val localChanged = lastSyncedHash.isBlank() || local.contentHash != lastSyncedHash
        val remoteChanged = lastSyncedRevision == 0L || remote.revision != lastSyncedRevision

        if (!localChanged && !remoteChanged) return SyncAction.NOOP
        if (localChanged && !remoteChanged) return SyncAction.PUSH
        if (!localChanged && remoteChanged) return SyncAction.PULL

        // 双方均有变化或首次关联时均非空
        if (direction == CloudSyncDirection.PUSH_LOCAL_PREFERRED) return SyncAction.PUSH
        return if (remote.updatedAt > lastLocalMutationAt && remote.updatedAt > 0L) {
            SyncAction.PULL
        } else {
            SyncAction.PUSH
        }
    }

    companion object {
        private const val LOCAL_CHANGE_DEBOUNCE_MS = 2_500L
        private const val FOREGROUND_THROTTLE_MS = 30_000L
    }
}
