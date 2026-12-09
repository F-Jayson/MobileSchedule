package com.example.mobileschedule.ui.settings

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.data.model.AppUpdateInfo
import com.example.mobileschedule.data.model.DownloadMirror
import com.example.mobileschedule.data.model.RepoResult
import com.example.mobileschedule.data.model.Semester
import com.example.mobileschedule.data.model.SemesterImportPreview
import com.example.mobileschedule.data.repository.ScheduleRepository
import com.example.mobileschedule.data.repository.ScheduleManagementService
import com.example.mobileschedule.data.preferences.AppPreferencesStore
import com.example.mobileschedule.data.preferences.AppThemeColor
import com.example.mobileschedule.data.preferences.AppThemeMode
import android.net.Uri
import com.example.mobileschedule.data.reminder.CourseReminderNotifier
import com.example.mobileschedule.data.updater.AppUpdateChecker
import com.example.mobileschedule.data.updater.AppUpdateDownloader
import com.example.mobileschedule.data.updater.DownloadSourceStore
import com.example.mobileschedule.data.calendar.SystemCalendarSyncManager
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountSyncManager
import com.example.mobileschedule.data.cloud.CloudSyncDirection
import com.example.mobileschedule.data.cloud.CloudSyncMode
import com.example.mobileschedule.data.cloud.CloudSyncStatus
import com.example.mobileschedule.data.cloud.WebDavBackupItem
import com.example.mobileschedule.data.cloud.WebDavClient
import com.example.mobileschedule.data.cloud.WebDavConfig
import com.example.mobileschedule.data.cloud.WebDavConfigStore
import com.example.mobileschedule.data.cloud.WebDavSyncManager
import com.example.mobileschedule.ui.widget.ScheduleWidgetNotifier
import com.example.mobileschedule.data.diagnostics.AppLog
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

sealed interface SettingsHomeUiState {
    data object Loading : SettingsHomeUiState
    data object Error : SettingsHomeUiState
    data class Ready(val semesters: List<Semester>, val activeId: Long?) : SettingsHomeUiState
}

@HiltViewModel
class SettingsHomeViewModel @Inject constructor(
    private val repository: ScheduleRepository,
    @param:ApplicationContext private val context: Context,
    private val management: ScheduleManagementService,
    private val cloudAccountSyncManager: CloudAccountSyncManager,
    private val calendarSyncManager: SystemCalendarSyncManager = SystemCalendarSyncManager(context),
    val webDavConfigStore: WebDavConfigStore = WebDavConfigStore(context),
    val webDavSyncManager: WebDavSyncManager = WebDavSyncManager(WebDavClient(), webDavConfigStore, management),
) : ViewModel() {
    val state: StateFlow<SettingsHomeUiState> = combine(
        repository.observeSemesters(), repository.observeActiveSemester(),
    ) { semesters, active ->
        if (semesters is RepoResult.Err || active is RepoResult.Err) SettingsHomeUiState.Error
        else SettingsHomeUiState.Ready(
            (semesters as RepoResult.Ok).value,
            (active as RepoResult.Ok).value?.id,
        )
    }.catch { emit(SettingsHomeUiState.Error) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SettingsHomeUiState.Loading)

    private val mutableActionError = MutableStateFlow<String?>(null)
    val actionError: StateFlow<String?> = mutableActionError
    private val mutableActionMessage = MutableStateFlow<String?>(null)
    val actionMessage: StateFlow<String?> = mutableActionMessage.asStateFlow()
    private val mutableManaging = MutableStateFlow(false)
    val managing: StateFlow<Boolean> = mutableManaging.asStateFlow()
    private val preferences = AppPreferencesStore(context)
    private val preferenceWrites = Mutex()
    private val mutableQuickImport = MutableStateFlow(preferences.isQuickImportEnabled())
    val quickImport: StateFlow<Boolean> = mutableQuickImport.asStateFlow()
    private val mutableAutoUpdate = MutableStateFlow(preferences.isAutoUpdateEnabled())
    val autoUpdate: StateFlow<Boolean> = mutableAutoUpdate.asStateFlow()

    var updateChecker: AppUpdateChecker = AppUpdateChecker()
    var updateDownloader: AppUpdateDownloader = AppUpdateDownloader(context)
    val downloadSourceStore = DownloadSourceStore(context)

    private val mutableSelectedMirror = MutableStateFlow(downloadSourceStore.getSelectedMirror())
    val selectedMirror: StateFlow<DownloadMirror> = mutableSelectedMirror.asStateFlow()

    private val mutableCustomPrefix = MutableStateFlow(downloadSourceStore.getCustomPrefix())
    val customPrefix: StateFlow<String> = mutableCustomPrefix.asStateFlow()

    private val mutableBlogOrigin = MutableStateFlow(downloadSourceStore.getBlogOrigin())
    val blogOrigin: StateFlow<String> = mutableBlogOrigin.asStateFlow()

    private val mutableUpdateState = MutableStateFlow<UpdateUiState>(UpdateUiState.Idle)
    val updateState: StateFlow<UpdateUiState> = mutableUpdateState.asStateFlow()

    private var downloadJob: Job? = null
    private var lastCheckedInfo: AppUpdateInfo? = null
    private var checkJob: Job? = null
    private var automaticCheck = false
    private var startupCheckDone = false

    fun setQuickImport(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveQuickImport(enabled) }) mutableQuickImport.value = enabled
                else mutableActionError.value = "快速导入设置保存失败，请重试。"
            }
        }
    }

    val themeMode: StateFlow<AppThemeMode> = preferences.themeModeFlow
    val themeColor: StateFlow<AppThemeColor> = preferences.themeColorFlow
    val dynamicColor: StateFlow<Boolean> = preferences.dynamicColorFlow

    // Cloud Account & Web Sync (Optional)
    val cloudAccountConfig: StateFlow<CloudAccountConfig> = cloudAccountSyncManager.accountConfig
    val cloudSyncStatus: StateFlow<CloudSyncStatus> = cloudAccountSyncManager.syncStatus

    suspend fun beginCloudOidcLogin(serverOrigin: String): Result<String> =
        cloudAccountSyncManager.beginOidcLogin(serverOrigin)

    suspend fun resolveWebScheduleUrl(): String =
        cloudAccountSyncManager.resolveWebScheduleUrl()

    fun syncCloudNow(direction: CloudSyncDirection = CloudSyncDirection.AUTO) {
        viewModelScope.launch {
            cloudAccountSyncManager.syncNow(direction)
        }
    }

    /** 切换云端同步方向（默认「仅手机 → 网页」），立刻本地生效并在登录时上报服务端。 */
    fun setCloudSyncMode(mode: CloudSyncMode) {
        viewModelScope.launch {
            cloudAccountSyncManager.updateSyncMode(mode)
        }
    }

    fun setCloudAutoSync(enabled: Boolean) {
        cloudAccountSyncManager.setAutoSyncEnabled(enabled)
    }

    fun saveCloudServerOrigin(origin: String) {
        cloudAccountSyncManager.saveServerOrigin(origin).onFailure { err ->
            mutableActionError.value = err.localizedMessage ?: "同步服务器地址格式无效"
        }
    }

    fun logoutCloudAccount() {
        viewModelScope.launch {
            cloudAccountSyncManager.logout()
        }
    }

    // WebDAV Cloud Sync
    val webDavConfig: StateFlow<WebDavConfig> = webDavConfigStore.configFlow
    private val mutableWebDavBackups = MutableStateFlow<List<WebDavBackupItem>>(emptyList())
    val webDavBackups: StateFlow<List<WebDavBackupItem>> = mutableWebDavBackups.asStateFlow()
    private val mutableIsWebDavTesting = MutableStateFlow(false)
    val isWebDavTesting: StateFlow<Boolean> = mutableIsWebDavTesting.asStateFlow()
    private val mutableIsWebDavSyncing = MutableStateFlow(false)
    val isWebDavSyncing: StateFlow<Boolean> = mutableIsWebDavSyncing.asStateFlow()
    private val mutableWebDavStatusMessage = MutableStateFlow<String?>(null)
    val webDavStatusMessage: StateFlow<String?> = mutableWebDavStatusMessage.asStateFlow()
    private val mutableWebDavErrorMessage = MutableStateFlow<String?>(null)
    val webDavErrorMessage: StateFlow<String?> = mutableWebDavErrorMessage.asStateFlow()

    init {
        if (webDavConfigStore.getConfig().isConfigured) {
            refreshWebDavBackups()
        }
    }

    fun saveWebDavConfig(config: WebDavConfig) {
        // 密码要经 AndroidKeyStore 加密后落盘；加密不可用时明确报错，不写入任何明文。
        val saved = runCatching { webDavConfigStore.saveConfig(config) }
        val saveError = saved.exceptionOrNull()
        if (saveError != null) {
            mutableWebDavStatusMessage.value = null
            mutableWebDavErrorMessage.value =
                saveError.message ?: "无法安全保存 WebDAV 密码，请检查设备锁屏设置后重试"
            return
        }
        mutableWebDavStatusMessage.value = "WebDAV 配置已保存"
        mutableWebDavErrorMessage.value = null
        if (config.isConfigured) {
            refreshWebDavBackups()
        }
    }

    fun testWebDavConnection(config: WebDavConfig) {
        if (mutableIsWebDavTesting.value) return
        mutableIsWebDavTesting.value = true
        mutableWebDavStatusMessage.value = null
        mutableWebDavErrorMessage.value = null
        viewModelScope.launch {
            val result = webDavSyncManager.testConnection(config)
            mutableIsWebDavTesting.value = false
            result.onSuccess {
                val saved = runCatching { webDavConfigStore.saveConfig(config) }
                val saveError = saved.exceptionOrNull()
                if (saveError != null) {
                    mutableWebDavStatusMessage.value = null
                    mutableWebDavErrorMessage.value =
                        saveError.message ?: "连接成功，但无法安全保存密码，请检查设备锁屏设置后重试"
                    return@onSuccess
                }
                mutableWebDavStatusMessage.value = "WebDAV 连接成功，备份目录已就绪"
                refreshWebDavBackups()
            }.onFailure { err ->
                mutableWebDavErrorMessage.value = err.localizedMessage ?: "连接失败，请检查配置"
            }
        }
    }

    fun backupSemesterToWebDav(semesterId: Long) {
        if (mutableIsWebDavSyncing.value) return
        mutableIsWebDavSyncing.value = true
        mutableWebDavStatusMessage.value = null
        mutableWebDavErrorMessage.value = null
        viewModelScope.launch {
            val result = webDavSyncManager.backupSemester(semesterId)
            mutableIsWebDavSyncing.value = false
            result.onSuccess { item ->
                mutableWebDavStatusMessage.value = "已成功上传至云端: ${item.fileName}"
                refreshWebDavBackups()
            }.onFailure { err ->
                mutableWebDavErrorMessage.value = err.localizedMessage ?: "备份上传失败，请重试"
            }
        }
    }

    fun refreshWebDavBackups() {
        viewModelScope.launch {
            val result = webDavSyncManager.listCloudBackups()
            result.onSuccess { list ->
                mutableWebDavBackups.value = list
            }.onFailure { err ->
                if (!mutableIsWebDavTesting.value) {
                    mutableWebDavErrorMessage.value = err.localizedMessage ?: "拉取云端备份列表失败"
                }
            }
        }
    }

    fun restoreFromWebDav(item: WebDavBackupItem) {
        if (mutableIsWebDavSyncing.value) return
        mutableIsWebDavSyncing.value = true
        mutableWebDavStatusMessage.value = null
        mutableWebDavErrorMessage.value = null
        viewModelScope.launch {
            val result = webDavSyncManager.downloadAndPreparePreview(item)
            mutableIsWebDavSyncing.value = false
            result.onSuccess { preview ->
                mutableImportPreview.value = preview
                mutableWebDavStatusMessage.value = "已下载“${item.semesterName}”云端备份，请确认导入"
            }.onFailure { err ->
                mutableWebDavErrorMessage.value = err.localizedMessage ?: "下载备份失败"
            }
        }
    }

    fun deleteWebDavBackup(item: WebDavBackupItem) {
        viewModelScope.launch {
            val result = webDavSyncManager.deleteCloudBackup(item)
            result.onSuccess {
                mutableWebDavStatusMessage.value = "已删除云端备份: ${item.fileName}"
                refreshWebDavBackups()
            }.onFailure { err ->
                mutableWebDavErrorMessage.value = err.localizedMessage ?: "删除失败"
            }
        }
    }

    fun setThemeMode(mode: AppThemeMode) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (!withContext(Dispatchers.IO) { preferences.saveThemeMode(mode) }) {
                    mutableActionError.value = "外观主题保存失败，请重试。"
                }
            }
        }
    }

    fun setThemeColor(color: AppThemeColor) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (!withContext(Dispatchers.IO) { preferences.saveThemeColor(color) }) {
                    mutableActionError.value = "主题配色保存失败，请重试。"
                }
            }
        }
    }

    fun setDynamicColor(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (!withContext(Dispatchers.IO) { preferences.saveDynamicColorEnabled(enabled) }) {
                    mutableActionError.value = "动态取色设置保存失败，请重试。"
                }
            }
        }
    }

    val reminderEnabled: StateFlow<Boolean> = preferences.reminderEnabledFlow
    val reminderAdvanceMinutes: StateFlow<Int> = preferences.reminderAdvanceMinutesFlow

    fun setReminderEnabled(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveReminderEnabled(enabled) }) {
                    CourseReminderNotifier.notifyDataChanged()
                } else {
                    mutableActionError.value = "课前提醒设置保存失败，请重试。"
                }
            }
        }
    }

    fun setReminderAdvanceMinutes(minutes: Int) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveReminderAdvanceMinutes(minutes) }) {
                    CourseReminderNotifier.notifyDataChanged()
                } else {
                    mutableActionError.value = "提前提醒时间保存失败，请重试。"
                }
            }
        }
    }

    val ongoingNotificationEnabled: StateFlow<Boolean> = preferences.ongoingNotificationEnabledFlow

    fun setOngoingNotificationEnabled(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveOngoingNotificationEnabled(enabled) }) {
                    if (!enabled) {
                        com.example.mobileschedule.data.notification.OngoingScheduleNotificationManager.cancelNotification(context)
                    } else {
                        com.example.mobileschedule.data.notification.OngoingScheduleNotificationManager.notifyDataChanged()
                    }
                } else {
                    mutableActionError.value = "常驻通知卡片设置保存失败，请重试。"
                }
            }
        }
    }

    val classDndEnabled: StateFlow<Boolean> = preferences.classDndEnabledFlow

    fun setClassDndEnabled(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveClassDndEnabled(enabled) }) {
                    if (!enabled) {
                        com.example.mobileschedule.data.dnd.ClassDndManager.onSettingDisabled(context)
                    } else {
                        com.example.mobileschedule.data.dnd.ClassDndManager.rescheduleFromDatabase(context)
                    }
                } else {
                    mutableActionError.value = "上课自动免打扰设置保存失败，请重试。"
                }
            }
        }
    }

    fun setAutoUpdate(enabled: Boolean) {
        viewModelScope.launch {
            preferenceWrites.withLock {
                if (withContext(Dispatchers.IO) { preferences.saveAutoUpdate(enabled) }) {
                    mutableAutoUpdate.value = enabled
                    if (!enabled && automaticCheck) checkJob?.cancel()
                } else mutableActionError.value = "自动检查更新设置保存失败，请重试。"
            }
        }
    }

    fun checkUpdateOnStartup() {
        if (startupCheckDone) return
        startupCheckDone = true
        // 调试包跳过启动自动检查：本机常同时装有正式版，检查结果会弹出覆盖界面的更新对话框，
        // 干扰界面调试与仪器测试；需要验证更新流程时在设置页手动点击「检查更新」。
        if (BuildConfig.DEBUG) return
        if (mutableAutoUpdate.value) checkUpdate(automatic = true)
    }

    private val mutableImportPreview = MutableStateFlow<SemesterImportPreview?>(null)
    val importPreview: StateFlow<SemesterImportPreview?> = mutableImportPreview.asStateFlow()

    fun clearSemester(semesterId: Long) = manage("清除失败，请重试。") {
        val count = management.clearSemester(semesterId)
        ScheduleWidgetNotifier.notifyDataChanged()
        CourseReminderNotifier.notifyDataChanged()
        "已清除 $count 条课程安排"
    }

    fun deleteSemester(semesterId: Long) = manage("删除学期失败，请重试。") {
        management.deleteSemester(semesterId)
        ScheduleWidgetNotifier.notifyDataChanged()
        CourseReminderNotifier.notifyDataChanged()
        "学期已删除"
    }

    fun exportSemester(semesterId: Long, uri: Uri) = manage("导出失败，请检查保存位置后重试。") {
        val snapshot = management.exportSemester(semesterId)
        requireNotNull(context.contentResolver.openOutputStream(uri, "wt")).bufferedWriter(Charsets.UTF_8).use {
            it.write(snapshot)
        }
        "课表已导出"
    }

    fun exportSemesterIcs(semesterId: Long, uri: Uri) = manage("导出日历文件失败，请检查保存位置后重试。") {
        val icsText = management.exportSemesterIcs(semesterId)
        requireNotNull(context.contentResolver.openOutputStream(uri, "wt")).bufferedWriter(Charsets.UTF_8).use {
            it.write(icsText)
        }
        "ICS 日历文件已成功导出"
    }

    fun syncSemesterToSystemCalendar(semesterId: Long) = manage("同步至系统日历失败，请重试。") {
        val events = management.getSemesterCalendarEvents(semesterId)
        if (events.isEmpty()) {
            "该学期暂无课程安排，无需同步"
        } else {
            val result = calendarSyncManager.syncEvents(events)
            if (result.success) {
                result.message
            } else {
                throw IllegalStateException(result.message)
            }
        }
    }

    fun clearSystemCalendar() = manage("移除系统日历课表失败，请重试。") {
        val result = calendarSyncManager.clearCalendar()
        if (result.success) {
            result.message
        } else {
            throw IllegalStateException(result.message)
        }
    }

    fun loadSemesterJsonBackup(uri: Uri) {
        if (mutableManaging.value) return
        mutableManaging.value = true
        mutableActionError.value = null
        mutableActionMessage.value = null
        viewModelScope.launch {
            try {
                val previewResult = management.importSemesterFromJson(uri)
                previewResult.onSuccess { preview ->
                    mutableImportPreview.value = preview
                }.onFailure { error ->
                    mutableActionError.value = error.localizedMessage ?: "备份文件解析失败，请检查文件格式。"
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (e: Exception) {
                AppLog.warn("SettingsHomeViewModel", "loadSemesterJsonBackup 执行失败", e)
                mutableActionError.value = e.localizedMessage ?: "备份文件解析失败，请检查文件格式。"
            } finally {
                mutableManaging.value = false
            }
        }
    }

    fun dismissImportDialog() {
        mutableImportPreview.value = null
    }

    fun confirmImportJson(preview: SemesterImportPreview, overwriteExisting: Boolean) {
        mutableImportPreview.value = null
        manage(if (overwriteExisting) "覆盖学期失败，请重试。" else "导入新学期失败，请重试。") {
            val result = management.commitImport(preview, overwriteExisting)
            result.getOrThrow()
            ScheduleWidgetNotifier.notifyDataChanged()
            CourseReminderNotifier.notifyDataChanged()
            if (overwriteExisting) {
                "已恢复并覆盖“${preview.displayName}”（共 ${preview.arrangementCount} 条课程）"
            } else {
                "已导入新学期（共 ${preview.arrangementCount} 条课程）"
            }
        }
    }

    private fun manage(failureMessage: String, action: suspend () -> String) {
        if (mutableManaging.value) return
        mutableManaging.value = true
        mutableActionError.value = null
        mutableActionMessage.value = null
        viewModelScope.launch {
            try {
                mutableActionMessage.value = withContext(Dispatchers.IO) { action() }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                AppLog.warn("SettingsHomeViewModel", "manage 执行失败", error)
                mutableActionError.value = failureMessage
            } finally {
                mutableManaging.value = false
            }
        }
    }

    fun selectMirror(
        mirror: DownloadMirror,
        customPrefix: String = mutableCustomPrefix.value,
        blogOrigin: String = mutableBlogOrigin.value,
    ) {
        mutableSelectedMirror.value = mirror
        mutableCustomPrefix.value = customPrefix
        mutableBlogOrigin.value = blogOrigin
        downloadSourceStore.saveSelectedMirror(mirror, customPrefix, blogOrigin)
    }

    fun activate(semesterId: Long) {
        mutableActionError.value = null
        viewModelScope.launch {
            if (repository.setActiveSemester(semesterId) is RepoResult.Err) {
                mutableActionError.value = "无法切换当前学期，请重新打开设置页后重试。"
            }
        }
    }

    fun checkUpdate(automatic: Boolean = false) {
        if (mutableUpdateState.value is UpdateUiState.Downloading || mutableUpdateState.value is UpdateUiState.ReadyToInstall) return
        if (checkJob?.isActive == true) {
            if (automatic || !automaticCheck) return
            checkJob?.cancel()
        }
        automaticCheck = automatic
        if (!automatic) mutableUpdateState.value = UpdateUiState.Checking
        checkJob = viewModelScope.launch {
            val result = updateChecker.checkUpdate(
                mirror = mutableSelectedMirror.value,
                blogOrigin = mutableBlogOrigin.value,
            )
            result.onSuccess { info ->
                lastCheckedInfo = info
                if (info.hasUpdate) {
                    mutableUpdateState.value = UpdateUiState.Available(info)
                } else {
                    if (!automatic) mutableUpdateState.value = UpdateUiState.Latest(info)
                }
            }.onFailure { error ->
                if (!automatic) mutableUpdateState.value = UpdateUiState.Error(
                    message = error.localizedMessage ?: "检查更新失败，请稍后重试。",
                    info = lastCheckedInfo,
                )
            }
        }
    }

    fun startDownload(info: AppUpdateInfo) {
        val downloadUrl = info.downloadUrl
        if (downloadUrl.isNullOrBlank()) {
            mutableUpdateState.value = UpdateUiState.Error(
                message = "未找到可用的 APK 下载资源，请使用浏览器下载。",
                info = info,
            )
            return
        }

        downloadJob?.cancel()
        mutableUpdateState.value = UpdateUiState.Downloading(
            info = info,
            progress = 0f,
            downloadedBytes = 0L,
            totalBytes = info.apkSize ?: 0L,
        )

        downloadJob = viewModelScope.launch {
            val result = updateDownloader.downloadApk(
                downloadUrl = downloadUrl,
                versionName = info.latestVersionName,
                mirror = mutableSelectedMirror.value,
                customPrefix = mutableCustomPrefix.value,
                blogOrigin = mutableBlogOrigin.value,
                onProgress = { progress, downloaded, total ->
                    mutableUpdateState.value = UpdateUiState.Downloading(
                        info = info,
                        progress = progress,
                        downloadedBytes = downloaded,
                        totalBytes = total,
                    )
                },
            )

            result.onSuccess { file ->
                mutableUpdateState.value = UpdateUiState.ReadyToInstall(info, file)
            }.onFailure { error ->
                mutableUpdateState.value = UpdateUiState.Error(
                    message = error.localizedMessage ?: "下载安装包失败，请检查网络或重试。",
                    info = info,
                )
            }
        }
    }

    fun cancelDownload() {
        downloadJob?.cancel()
        downloadJob = null
        val info = lastCheckedInfo
        if (info != null && info.forceUpdate && info.hasUpdate) {
            mutableUpdateState.value = UpdateUiState.Available(info)
        } else {
            mutableUpdateState.value = UpdateUiState.Idle
        }
    }

    fun dismissUpdateDialog() {
        val current = mutableUpdateState.value
        val info = when (current) {
            is UpdateUiState.Available -> current.info
            is UpdateUiState.Downloading -> current.info
            is UpdateUiState.ReadyToInstall -> current.info
            else -> null
        }
        if (info != null && info.forceUpdate && info.hasUpdate) {
            return
        }
        checkJob?.cancel()
        if (mutableUpdateState.value is UpdateUiState.Downloading) {
            cancelDownload()
        } else {
            mutableUpdateState.value = UpdateUiState.Idle
        }
    }

    fun retryUpdate() {
        val current = mutableUpdateState.value
        if (current is UpdateUiState.Error && current.info != null && current.info.hasUpdate) {
            startDownload(current.info)
        } else {
            checkUpdate()
        }
    }
}
