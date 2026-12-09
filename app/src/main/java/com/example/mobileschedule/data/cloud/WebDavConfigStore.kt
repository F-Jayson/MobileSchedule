package com.example.mobileschedule.data.cloud

import android.content.Context
import android.util.Base64
import com.example.mobileschedule.data.security.KeystoreSecretCipher
import com.example.mobileschedule.data.security.LocalTestSecretCipher
import com.example.mobileschedule.data.security.SecretCipher
import com.example.mobileschedule.data.security.SecretPrefsCodec
import com.example.mobileschedule.data.diagnostics.AppLog
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.nio.charset.StandardCharsets
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
open class WebDavConfigStore private constructor(
    private val context: Context?,
    private val cipher: SecretCipher,
) {
    @Inject
    constructor(@ApplicationContext context: Context) : this(context, KeystoreSecretCipher())

    /** 仅供宿主机 JVM 单元测试使用，生产路径必须走带 Context 的构造入口。 */
    constructor() : this(null, LocalTestSecretCipher())

    /** 最近一次密码加解密失败的说明；界面据此提示用户重新填写。 */
    @Volatile
    var lastCredentialError: String? = null
        private set

    private val prefs = context?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private var inMemoryConfig: WebDavConfig = if (context != null) loadConfig() else WebDavConfig()
    private val mutableConfigFlow = MutableStateFlow(inMemoryConfig)
    val configFlow: StateFlow<WebDavConfig> = mutableConfigFlow.asStateFlow()

    open fun getConfig(): WebDavConfig = inMemoryConfig

    open fun saveConfig(config: WebDavConfig) {
        inMemoryConfig = config.copy(
            serverUrl = config.serverUrl.trim(),
            username = config.username.trim(),
            remoteDir = config.normalizedRemoteDir(),
        )
        // 密码先加密再落盘；加密失败抛给调用方，绝不退回明文或固定密钥。
        val encryptedPassword = SecretPrefsCodec.encode(cipher, config.password)
        prefs?.let { p ->
            p.edit()
                .putString(KEY_SERVER_URL, config.serverUrl.trim())
                .putString(KEY_USERNAME, config.username.trim())
                .putString(KEY_PASSWORD_ENC, encryptedPassword)
                .putString(KEY_REMOTE_DIR, config.normalizedRemoteDir())
                .putBoolean(KEY_AUTO_BACKUP, config.autoBackupOnExport)
                .apply()
        }
        mutableConfigFlow.value = inMemoryConfig
    }

    open fun clearConfig() {
        inMemoryConfig = WebDavConfig()
        prefs?.edit()?.clear()?.apply()
        mutableConfigFlow.value = inMemoryConfig
    }

    private fun loadConfig(): WebDavConfig {
        val p = prefs ?: return WebDavConfig()
        val serverUrl = p.getString(KEY_SERVER_URL, "").orEmpty()
        val username = p.getString(KEY_USERNAME, "").orEmpty()
        val encPassword = p.getString(KEY_PASSWORD_ENC, "").orEmpty()
        val remoteDir = p.getString(KEY_REMOTE_DIR, "/MobileSchedule/").orEmpty()
        val autoBackup = p.getBoolean(KEY_AUTO_BACKUP, false)

        val password = readPassword(encPassword)
        return WebDavConfig(
            serverUrl = serverUrl,
            username = username,
            password = password,
            remoteDir = if (remoteDir.isBlank()) "/MobileSchedule/" else remoteDir,
            autoBackupOnExport = autoBackup,
        )
    }

    private fun readPassword(stored: String): String {
        if (stored.isEmpty()) return ""
        return try {
            if (stored.startsWith(LEGACY_ECB_PREFIX)) {
                // 旧版本用固定密钥 + AES/ECB 存过密码，这里只做一次性迁移：解密后立刻用新方案重写。
                val legacy = decryptLegacyEcb(stored)
                if (legacy.isEmpty()) return ""
                prefs?.edit()?.putString(KEY_PASSWORD_ENC, SecretPrefsCodec.encode(cipher, legacy))?.apply()
                legacy
            } else {
                SecretPrefsCodec.decode(cipher, stored) { ciphertext ->
                    prefs?.edit()?.putString(KEY_PASSWORD_ENC, ciphertext)?.apply()
                }
            }
        } catch (e: Exception) {
            AppLog.warn("WebDavConfigStore", "readPassword 执行失败", e)
            lastCredentialError = "无法解密已保存的 WebDAV 密码，请重新填写"
            ""
        }
    }

    /** 仅用于迁移历史 `FB:` 前缀密文，不参与任何写入路径。 */
    private fun decryptLegacyEcb(stored: String): String {
        val clean = stored.removePrefix(LEGACY_ECB_PREFIX)
        val ecbCipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
        ecbCipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(LEGACY_ECB_KEY, "AES"))
        val decoded = Base64.decode(clean, Base64.NO_WRAP)
        return String(ecbCipher.doFinal(decoded), StandardCharsets.UTF_8)
    }

    companion object {
        private const val PREFS_NAME = "webdav_config_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_USERNAME = "username"
        private const val KEY_PASSWORD_ENC = "password_enc"
        private const val KEY_REMOTE_DIR = "remote_dir"
        private const val KEY_AUTO_BACKUP = "auto_backup"

        private const val LEGACY_ECB_PREFIX = "FB:"

        /** 旧版本硬编码密钥，仅用于迁移历史密文，新写入一律走 [KeystoreSecretCipher]。 */
        private val LEGACY_ECB_KEY = byteArrayOf(
            0x2d, 0x4a, 0x61, 0x79, 0x73, 0x6f, 0x6e, 0x57,
            0x65, 0x62, 0x44, 0x61, 0x76, 0x4b, 0x65, 0x79,
        )
    }
}
