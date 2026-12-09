package com.example.mobileschedule.data.cloud

import android.content.Context
import android.content.SharedPreferences
import com.example.mobileschedule.data.security.KeystoreSecretCipher
import com.example.mobileschedule.data.security.LocalTestSecretCipher
import com.example.mobileschedule.data.security.SecretCipher
import com.example.mobileschedule.data.security.SecretPrefsCodec
import com.example.mobileschedule.data.diagnostics.AppLog
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject
import javax.inject.Singleton

/**
 * 统一账号配置存储。
 *
 * 与 [WebDavConfigStore] 一致，这里额外提供一个无 Context 的构造入口，
 * 便于宿主机 JVM 单元测试（local unit test）在没有 Android 运行时的情况下复用配置读写语义。
 */
@Singleton
open class CloudAccountStore private constructor(
    private val prefs: SharedPreferences?,
    private val cipher: SecretCipher,
) {
    @Inject
    constructor(@ApplicationContext context: Context) : this(
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
        KeystoreSecretCipher(),
    )

    /** 仅供宿主机 JVM 单元测试使用，生产路径必须走带 Context 的构造入口。 */
    constructor() : this(null, LocalTestSecretCipher())

    /** 最近一次凭据加解密失败的说明；界面据此提示用户重新登录。 */
    @Volatile
    var lastCredentialError: String? = null
        private set

    /** 仅在没有 SharedPreferences（宿主机测试）时使用的内存副本。 */
    @Volatile
    private var memoryConfig: CloudAccountConfig = CloudAccountConfig()

    private val mutableConfig = MutableStateFlow(readConfig())
    val configFlow: StateFlow<CloudAccountConfig> = mutableConfig.asStateFlow()

    fun getConfig(): CloudAccountConfig = mutableConfig.value

    fun saveServerOrigin(origin: String) {
        val cleaned = origin.trim().trimEnd('/').ifBlank { CloudAccountConfig.DEFAULT_SERVER_ORIGIN }
        prefs?.edit()?.putString(KEY_SERVER_ORIGIN, cleaned)?.apply()
        if (prefs == null) {
            memoryConfig = memoryConfig.copy(serverOrigin = cleaned)
        }
        mutableConfig.value = readConfig()
    }

    fun saveSession(token: String, user: CloudAccountUser, serverOrigin: String? = null) {
        // 会话 token 属于长期有效凭据，必须加密后再落盘；加密失败直接抛给调用方提示用户。
        val encryptedToken = SecretPrefsCodec.encode(cipher, token)
        val editor = prefs?.edit()
            ?.putString(KEY_SESSION_TOKEN, encryptedToken)
            ?.putLong(KEY_USER_ID, user.id)
            ?.putString(KEY_USER_ISSUER, user.issuer)
            ?.putString(KEY_USER_SUBJECT, user.subject)
            ?.putString(KEY_USER_NICKNAME, user.nickname)
            ?.putString(KEY_USER_EMAIL, user.email)
            ?.putString(KEY_USER_ROLE, user.role)
            ?.remove(KEY_PENDING_PKCE_VERIFIER)
            ?.remove(KEY_PENDING_PKCE_STARTED_AT)
        if (!serverOrigin.isNullOrBlank()) {
            editor?.putString(KEY_SERVER_ORIGIN, serverOrigin.trim().trimEnd('/'))
        }
        editor?.apply()
        mutableConfig.value = readConfig()
    }

    fun setAutoSyncEnabled(enabled: Boolean) {
        prefs?.edit()?.putBoolean(KEY_AUTO_SYNC, enabled)?.apply()
        mutableConfig.value = readConfig()
    }

    /** 持久化云端同步方向（默认 [CloudSyncMode.MOBILE_TO_WEB]）。 */
    fun saveSyncMode(mode: CloudSyncMode) {
        prefs?.edit()?.putString(KEY_SYNC_MODE, mode.wireValue)?.apply()
        if (prefs == null) {
            memoryConfig = readConfig().copy(syncMode = mode)
        }
        mutableConfig.value = readConfig()
    }

    fun updateSyncCursor(revision: Long, contentHash: String, updatedBy: String, syncedAt: Long = System.currentTimeMillis()) {
        prefs?.edit()
            ?.putLong(KEY_LAST_SYNCED_REVISION, revision)
            ?.putString(KEY_LAST_SYNCED_HASH, contentHash)
            ?.putLong(KEY_LAST_SYNCED_AT, syncedAt)
            ?.putString(KEY_LAST_SYNCED_BY, updatedBy)
            ?.apply()
        mutableConfig.value = readConfig()
    }

    fun savePendingPkceVerifier(verifier: String) {
        prefs?.edit()
            ?.putString(KEY_PENDING_PKCE_VERIFIER, verifier)
            ?.putLong(KEY_PENDING_PKCE_STARTED_AT, System.currentTimeMillis())
            ?.apply()
    }

    /** 读取待用的 PKCE verifier，但**不**清除：换票成功后才允许丢弃，失败可重试。 */
    fun peekPendingPkceVerifier(): String? = prefs?.getString(KEY_PENDING_PKCE_VERIFIER, null)

    /** 本次登录流程的发起时间；没有进行中的登录时返回 0。 */
    fun pendingLoginStartedAt(): Long = prefs?.getLong(KEY_PENDING_PKCE_STARTED_AT, 0L) ?: 0L

    fun clearPendingPkceVerifier() {
        prefs?.edit()
            ?.remove(KEY_PENDING_PKCE_VERIFIER)
            ?.remove(KEY_PENDING_PKCE_STARTED_AT)
            ?.apply()
    }

    fun clearSession() {
        prefs?.edit()
            ?.remove(KEY_SESSION_TOKEN)
            ?.remove(KEY_USER_ID)
            ?.remove(KEY_USER_ISSUER)
            ?.remove(KEY_USER_SUBJECT)
            ?.remove(KEY_USER_NICKNAME)
            ?.remove(KEY_USER_EMAIL)
            ?.remove(KEY_USER_ROLE)
            ?.remove(KEY_LAST_SYNCED_REVISION)
            ?.remove(KEY_LAST_SYNCED_HASH)
            ?.remove(KEY_LAST_SYNCED_AT)
            ?.remove(KEY_LAST_SYNCED_BY)
            ?.remove(KEY_PENDING_PKCE_VERIFIER)
            ?.remove(KEY_PENDING_PKCE_STARTED_AT)
            ?.apply()
        mutableConfig.value = readConfig()
    }

    private fun readConfig(): CloudAccountConfig {
        val p = prefs ?: return memoryConfig
        val rawOrigin = p.getString(KEY_SERVER_ORIGIN, CloudAccountConfig.DEFAULT_SERVER_ORIGIN)
            ?.trim()
            ?.trimEnd('/')
            ?.ifBlank { CloudAccountConfig.DEFAULT_SERVER_ORIGIN }
            ?: CloudAccountConfig.DEFAULT_SERVER_ORIGIN
        val origin = if (rawOrigin.equals(LEGACY_PLACEHOLDER_ORIGIN, ignoreCase = true)) {
            p.edit().putString(KEY_SERVER_ORIGIN, CloudAccountConfig.DEFAULT_SERVER_ORIGIN).apply()
            CloudAccountConfig.DEFAULT_SERVER_ORIGIN
        } else {
            rawOrigin
        }
        val token = readSessionToken(p)
        val userId = p.getLong(KEY_USER_ID, -1L)
        val user = if (token.isNotBlank() && userId > 0L) {
            CloudAccountUser(
                id = userId,
                issuer = p.getString(KEY_USER_ISSUER, "").orEmpty(),
                subject = p.getString(KEY_USER_SUBJECT, "").orEmpty(),
                nickname = p.getString(KEY_USER_NICKNAME, "统一账号用户").orEmpty(),
                email = p.getString(KEY_USER_EMAIL, null),
                role = p.getString(KEY_USER_ROLE, "user").orEmpty(),
            )
        } else {
            null
        }
        return CloudAccountConfig(
            serverOrigin = origin,
            sessionToken = token,
            user = user,
            autoSyncEnabled = p.getBoolean(KEY_AUTO_SYNC, true),
            lastSyncedRevision = p.getLong(KEY_LAST_SYNCED_REVISION, 0L),
            lastSyncedHash = p.getString(KEY_LAST_SYNCED_HASH, "").orEmpty(),
            lastSyncedAt = p.getLong(KEY_LAST_SYNCED_AT, 0L),
            lastSyncedBy = p.getString(KEY_LAST_SYNCED_BY, "").orEmpty(),
            syncMode = CloudSyncMode.fromWire(p.getString(KEY_SYNC_MODE, null)),
        )
    }

    private fun readSessionToken(p: SharedPreferences): String {
        val stored = p.getString(KEY_SESSION_TOKEN, "").orEmpty()
        return try {
            SecretPrefsCodec.decode(cipher, stored) { ciphertext ->
                p.edit().putString(KEY_SESSION_TOKEN, ciphertext).apply()
            }
        } catch (e: Exception) {
            AppLog.warn("CloudAccountStore", "readSessionToken 执行失败", e)
            // 密钥失效或数据损坏：视为未登录，并记录原因供设置页提示，绝不退回明文。
            lastCredentialError = "无法解密本机保存的登录状态，请重新登录"
            ""
        }
    }

    companion object {
        private const val PREFS_NAME = "cloud_account_prefs"
        private const val LEGACY_PLACEHOLDER_ORIGIN = "https://schedule.fjayson.com"
        private const val KEY_SERVER_ORIGIN = "server_origin"
        private const val KEY_SESSION_TOKEN = "session_token"
        private const val KEY_USER_ID = "user_id"
        private const val KEY_USER_ISSUER = "user_issuer"
        private const val KEY_USER_SUBJECT = "user_subject"
        private const val KEY_USER_NICKNAME = "user_nickname"
        private const val KEY_USER_EMAIL = "user_email"
        private const val KEY_USER_ROLE = "user_role"
        private const val KEY_AUTO_SYNC = "auto_sync_enabled"
        private const val KEY_SYNC_MODE = "cloud_sync_mode"
        private const val KEY_LAST_SYNCED_REVISION = "last_synced_revision"
        private const val KEY_LAST_SYNCED_HASH = "last_synced_hash"
        private const val KEY_LAST_SYNCED_AT = "last_synced_at"
        private const val KEY_LAST_SYNCED_BY = "last_synced_by"
        private const val KEY_PENDING_PKCE_VERIFIER = "pending_pkce_verifier"
        private const val KEY_PENDING_PKCE_STARTED_AT = "pending_pkce_started_at"
    }
}
