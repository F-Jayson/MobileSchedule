package com.example.mobileschedule.data.cloud

import android.util.Base64
import androidx.room.InvalidationTracker
import com.example.mobileschedule.data.local.AppDatabase
import com.example.mobileschedule.data.notification.OngoingScheduleNotificationManager
import com.example.mobileschedule.data.reminder.CourseReminderNotifier
import com.example.mobileschedule.ui.widget.ScheduleWidgetNotifier
import com.example.mobileschedule.data.diagnostics.AppLog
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
 * 统一账号登录与网页课表自动同步管理器：
 * - 登录完全可选，未登录时保持零网络请求、纯离线运行；
 * - 登录后按当前 [CloudSyncMode] 自动执行：默认「仅手机 → 网页」单向推送，
 *   可选「仅网页 → 手机」单向拉取或「手机 ⇄ 网页双向同步」；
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

    private var debounceUploadJob: Job? = null
    private var conflictRecoveryJob: Job? = null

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
                val cfg = accountStore.getConfig()
                if (!cfg.isLoggedIn || !cfg.autoSyncEnabled) return
                // 「仅网页 → 手机」单向模式下手机本地改动绝不推送，避免覆盖网页课表
                if (cfg.syncMode == CloudSyncMode.WEB_TO_MOBILE) return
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
        // 先读取但不删除：换票失败时保留 verifier，用户可重试而不必重新走浏览器登录。
        val verifier = accountStore.peekPendingPkceVerifier()
        if (verifier.isNullOrBlank()) {
            val msg = "登录校验信息已失效，请在设置页重新点击登录"
            mutableSyncStatus.value = CloudSyncStatus.Error(msg)
            return Result.failure(IllegalStateException(msg))
        }
        // 深链可被任意应用构造，因此只有「刚刚发起过登录」的这段窗口内才接受回调。
        val startedAt = accountStore.pendingLoginStartedAt()
        val elapsed = System.currentTimeMillis() - startedAt
        if (startedAt <= 0L || elapsed > PENDING_LOGIN_TTL_MS) {
            accountStore.clearPendingPkceVerifier()
            val msg = "登录请求已过期，请在设置页重新点击登录"
            mutableSyncStatus.value = CloudSyncStatus.Error(msg)
            return Result.failure(IllegalStateException(msg))
        }
        val origin = accountStore.getConfig().normalizedOrigin
        val exchanged = client.exchangeMobileTicket(origin, ticket, verifier)
        return exchanged.fold(
            onSuccess = { login ->
                // 凭据加密失败时不能静默继续：既不能明文落盘，也不应把用户当成已登录。
                val saved = runCatching { accountStore.saveSession(login.token, login.user, origin) }
                val saveError = saved.exceptionOrNull()
                if (saveError != null) {
                    val msg = saveError.message ?: "无法安全保存登录状态，请检查设备锁屏设置后重试"
                    mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                    return Result.failure(saveError)
                }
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

    /**
     * 切换云端同步方向。
     *
     * 行为：
     * 1. 立刻持久化到本地 [CloudAccountStore]（保证离线/未登录也可切换并立即生效）；
     * 2. 已登录时同步上报服务端 `PUT /api/v1/sync/settings`，让网页端与其它设备感知；
     * 3. 上报失败不覆盖本地选择，仅在状态栏提示可稍后重试。
     */
    suspend fun updateSyncMode(mode: CloudSyncMode): Result<CloudSyncMode> {
        accountStore.saveSyncMode(mode)
        val cfg = accountStore.getConfig()
        if (!cfg.isLoggedIn) {
            return Result.success(mode)
        }
        return client.updateSyncMode(cfg.normalizedOrigin, cfg.sessionToken, mode).fold(
            onSuccess = { meta ->
                // 以服务端返回的方向为准（服务端可能做归一化）
                val confirmed = meta.syncMode
                if (confirmed != mode) accountStore.saveSyncMode(confirmed)
                mutableSyncStatus.value = CloudSyncStatus.Synced(
                    message = "同步方向已切换为「${confirmed.displayLabel}」",
                    revision = meta.revision,
                    syncedAt = System.currentTimeMillis(),
                )
                Result.success(confirmed)
            },
            onFailure = { err ->
                if (err is CloudAuthUnauthorizedException) {
                    accountStore.clearSession()
                }
                val msg = err.localizedMessage ?: "同步方向已保存在本机，但上报服务端失败，稍后将自动重试"
                mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                Result.success(mode)
            },
        )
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

    /**
     * 版本冲突后自动重新同步一次。
     *
     * 冲突说明云端 revision 已前进，下一次 plan 会据此选择拉取，把其它设备的改动合并进本地，
     * 而不是再次强行覆盖；只允许一个恢复任务在跑，避免反复冲突时打转。
     */
    private fun scheduleConflictRecovery() {
        if (conflictRecoveryJob?.isActive == true) return
        conflictRecoveryJob = scope.launch {
            delay(CONFLICT_RECOVERY_DELAY_MS)
            syncNow(CloudSyncDirection.AUTO)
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

                // 方向以云端为准（网页端可能已切换），但本地修改触发的推送若本地是「仅手机 → 网页」则保护本地方向
                val effectiveMode = resolveEffectiveSyncMode(
                    direction = direction,
                    localMode = latestCfg.syncMode,
                    remoteMode = remoteMeta.syncMode,
                )
                if (effectiveMode != latestCfg.syncMode) {
                    accountStore.saveSyncMode(effectiveMode)
                }

                val plan = planSyncAction(
                    syncMode = effectiveMode,
                    direction = direction,
                    local = local,
                    remote = remoteMeta,
                    lastSyncedRevision = latestCfg.lastSyncedRevision,
                    lastSyncedHash = latestCfg.lastSyncedHash,
                )

                if (plan is ModeSyncPlan.Blocked) {
                    mutableSyncStatus.value = CloudSyncStatus.Error(plan.message)
                    return@withLock Result.failure(IllegalStateException(plan.message))
                }

                val (action, notice) = plan as ModeSyncPlan.Act

                val finalMeta = when (action) {
                    SyncAction.NOOP -> {
                        accountStore.updateSyncCursor(
                            revision = remoteMeta.revision,
                            contentHash = local.contentHash,
                            updatedBy = remoteMeta.updatedBy.ifBlank { "synced" },
                        )
                        mutableSyncStatus.value = CloudSyncStatus.Synced(
                            message = notice ?: "课表已是最新（云端 v${remoteMeta.revision}）",
                            revision = remoteMeta.revision,
                            syncedAt = System.currentTimeMillis(),
                        )
                        remoteMeta
                    }

                    SyncAction.PUSH -> {
                        // 带上云端当前 revision 作为乐观锁基线：若期间其它设备写过，服务端返回 409 而不是静默覆盖
                        val pushed = client.pushSnapshot(
                            origin,
                            token,
                            local.payloadJson,
                            baseRevision = remoteMeta.revision,
                        ).getOrThrow()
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
            } catch (conflict: CloudSyncConflictException) {
                // 服务端已给出可读文案，但这里统一改成「已自动拉取」，避免把 revision 数字抛给用户。
                val msg = if (conflict.code == "SYNC_REVISION_CONFLICT") {
                    "云端课表已在其它设备更新，已自动改为拉取最新课表"
                } else {
                    conflict.message ?: "云端课表已在其它设备更新，已自动改为拉取最新课表"
                }
                mutableSyncStatus.value = CloudSyncStatus.Error(msg)
                scheduleConflictRecovery()
                Result.failure(conflict)
            } catch (unauthorized: CloudAuthUnauthorizedException) {
                accountStore.clearSession()
                mutableSyncStatus.value = CloudSyncStatus.Error(
                    unauthorized.message ?: "登录会话已过期，请重新登录统一账号",
                )
                Result.failure(unauthorized)
            } catch (err: Exception) {
                if (err is java.util.concurrent.CancellationException) throw err
                AppLog.warn("CloudAccountSyncManager", "syncNow 执行失败", err)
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

    /** 同步方向与本次同步动作的联合决策结果。 */
    private sealed interface ModeSyncPlan {
        data class Act(val action: SyncAction, val notice: String? = null) : ModeSyncPlan
        data class Blocked(val message: String) : ModeSyncPlan
    }

    /**
     * 决定本次同步真正生效的方向：
     * - 本地改动触发的 [CloudSyncDirection.PUSH_LOCAL_PREFERRED] 且本地明确是「仅手机 → 网页」时，优先保护本地；
     * - 其余场景以远端（网页端）设置为准，保证网页端切换方向后手机下次同步即可感知。
     */
    private fun resolveEffectiveSyncMode(
        direction: CloudSyncDirection,
        localMode: CloudSyncMode,
        remoteMode: CloudSyncMode,
    ): CloudSyncMode {
        if (direction == CloudSyncDirection.PUSH_LOCAL_PREFERRED && localMode == CloudSyncMode.MOBILE_TO_WEB) {
            return CloudSyncMode.MOBILE_TO_WEB
        }
        return remoteMode
    }

    private fun planSyncAction(
        syncMode: CloudSyncMode,
        direction: CloudSyncDirection,
        local: LocalSnapshotExport,
        remote: CloudSyncMeta,
        lastSyncedRevision: Long,
        lastSyncedHash: String,
    ): ModeSyncPlan = when (syncMode) {
        // 仅手机 → 网页：只允许推送，绝不拉取覆盖手机本地课表
        CloudSyncMode.MOBILE_TO_WEB -> when (direction) {
            CloudSyncDirection.FORCE_PULL -> ModeSyncPlan.Blocked(
                "当前为“仅手机 → 网页”单向模式，已保护本地课表不被覆盖；如需从网页拉取，请先切换同步方向",
            )
            CloudSyncDirection.FORCE_PUSH -> ModeSyncPlan.Act(SyncAction.PUSH)
            CloudSyncDirection.AUTO, CloudSyncDirection.PUSH_LOCAL_PREFERRED ->
                planMobileToWeb(local, lastSyncedRevision, lastSyncedHash)
        }

        // 仅网页 → 手机：只允许拉取，绝不推送覆盖网页课表
        CloudSyncMode.WEB_TO_MOBILE -> when (direction) {
            CloudSyncDirection.FORCE_PUSH, CloudSyncDirection.PUSH_LOCAL_PREFERRED -> ModeSyncPlan.Blocked(
                "当前为“仅网页 → 手机”单向模式，手机不会覆盖网页课表",
            )
            CloudSyncDirection.FORCE_PULL, CloudSyncDirection.AUTO ->
                planWebToMobile(remote, lastSyncedRevision)
        }

        // 双向同步：沿用基于 revision / contentHash 的对比策略
        CloudSyncMode.BIDIRECTIONAL -> ModeSyncPlan.Act(
            decideSyncAction(
                direction = direction,
                local = local,
                remote = remote,
                lastSyncedRevision = lastSyncedRevision,
                lastSyncedHash = lastSyncedHash,
            ),
        )
    }

    /** 「仅手机 → 网页」：本地有变化或从未上传过时上传，否则视为已同步。 */
    private fun planMobileToWeb(
        local: LocalSnapshotExport,
        lastSyncedRevision: Long,
        lastSyncedHash: String,
    ): ModeSyncPlan {
        if (local.semesterCount == 0) {
            return ModeSyncPlan.Act(
                SyncAction.NOOP,
                "手机本地暂无课表；仅手机 → 网页模式下不会从云端拉取覆盖手机本地课表",
            )
        }
        val localChanged = lastSyncedHash.isBlank() || local.contentHash != lastSyncedHash
        val neverPushed = lastSyncedRevision <= 0L
        return if (localChanged || neverPushed) {
            ModeSyncPlan.Act(SyncAction.PUSH)
        } else {
            ModeSyncPlan.Act(SyncAction.NOOP, "已与网页同步（仅手机 → 网页）")
        }
    }

    /** 「仅网页 → 手机」：远端有新版本即拉取，绝不推送覆盖网页。 */
    private fun planWebToMobile(
        remote: CloudSyncMeta,
        lastSyncedRevision: Long,
    ): ModeSyncPlan {
        if (remote.semesterCount == 0) {
            return ModeSyncPlan.Act(
                SyncAction.NOOP,
                "云端暂无课表；仅网页 → 手机模式下不会把手机本地课表上传覆盖网页",
            )
        }
        val remoteChanged = lastSyncedRevision <= 0L || remote.revision != lastSyncedRevision
        return if (remoteChanged) {
            ModeSyncPlan.Act(SyncAction.PULL)
        } else {
            ModeSyncPlan.Act(SyncAction.NOOP, "已与网页同步（仅网页 → 手机）")
        }
    }

    private fun decideSyncAction(
        direction: CloudSyncDirection,
        local: LocalSnapshotExport,
        remote: CloudSyncMeta,
        lastSyncedRevision: Long,
        lastSyncedHash: String,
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

        // 双方均有变化或首次关联时均非空。
        // 这里不再比较设备时钟：手机时间可被手动修改或长期漂移，
        // 一旦时钟快于服务器就会把网页端刚改的课表整体覆盖掉。
        // 统一以云端为准（拉取），确有需要时用户可切换「仅手机 → 网页」或显式强制推送。
        if (direction == CloudSyncDirection.PUSH_LOCAL_PREFERRED) return SyncAction.PUSH
        return SyncAction.PULL
    }

    companion object {
        private const val LOCAL_CHANGE_DEBOUNCE_MS = 2_500L
        private const val CONFLICT_RECOVERY_DELAY_MS = 1_500L
        private const val FOREGROUND_THROTTLE_MS = 30_000L

        /** 从点击登录到浏览器回跳的允许时长；超时视为过期请求，避免旧深链被反复触发。 */
        private const val PENDING_LOGIN_TTL_MS = 10 * 60 * 1000L
    }
}
