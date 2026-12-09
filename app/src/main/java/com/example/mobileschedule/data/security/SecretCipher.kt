package com.example.mobileschedule.data.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.Base64 as JavaBase64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import com.example.mobileschedule.data.diagnostics.AppLog

/**
 * 本机敏感字段的静态加密抽象。
 *
 * 约定：加密失败必须抛出异常，由调用方决定如何提示用户；任何实现都不允许降级为明文
 * 或弱算法（例如 AES/ECB 固定密钥），否则等于把凭据暴露给能读取应用私有目录的人。
 */
interface SecretCipher {
    fun encrypt(plain: String): String
    fun decrypt(encoded: String): String
}

/** 密文前缀：用于区分「已加密」与「历史明文」，便于一次性迁移。 */
object SecretCipherFormat {
    const val KEYSTORE_AES_GCM = "ks1:"
    const val LOCAL_TEST = "test1:"

    private val knownPrefixes = listOf(KEYSTORE_AES_GCM, LOCAL_TEST)

    fun isCiphertext(value: String): Boolean = knownPrefixes.any { value.startsWith(it) }
}

/**
 * 生产实现：AndroidKeyStore 托管密钥 + AES/GCM/NoPadding。
 *
 * 密钥不可导出，随应用卸载或 Keystore 重置失效；失效时解密抛异常，界面提示用户重新登录
 * 或重新填写密码，而不是退回明文存储。
 */
class KeystoreSecretCipher : SecretCipher {

    override fun encrypt(plain: String): String {
        require(plain.isNotEmpty()) { "待加密内容不能为空" }
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val body = cipher.doFinal(plain.toByteArray(StandardCharsets.UTF_8))
            SecretCipherFormat.KEYSTORE_AES_GCM + Base64.encodeToString(iv + body, Base64.NO_WRAP)
        } catch (e: Exception) {
            AppLog.warn("SecretCipher", "encrypt 执行失败", e)
            throw IllegalStateException("无法加密本机凭据：AndroidKeyStore 不可用（${e.javaClass.simpleName}）", e)
        }
    }

    override fun decrypt(encoded: String): String {
        if (encoded.isEmpty()) return ""
        if (!encoded.startsWith(SecretCipherFormat.KEYSTORE_AES_GCM)) {
            throw IllegalStateException("凭据格式无法识别，无法解密")
        }
        return try {
            val combined = Base64.decode(encoded.removePrefix(SecretCipherFormat.KEYSTORE_AES_GCM), Base64.NO_WRAP)
            if (combined.size <= IV_LENGTH) throw IllegalStateException("凭据长度不合法")
            val iv = combined.copyOfRange(0, IV_LENGTH)
            val body = combined.copyOfRange(IV_LENGTH, combined.size)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(body), StandardCharsets.UTF_8)
        } catch (e: Exception) {
            AppLog.warn("SecretCipher", "decrypt 执行失败", e)
            throw IllegalStateException("无法解密本机凭据：密钥已失效或数据被篡改", e)
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
        keyStore.load(null)
        (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val keyGen = KeyGenerator.getInstance("AES", KEYSTORE_PROVIDER)
        keyGen.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return keyGen.generateKey()
    }

    private companion object {
        const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        const val KEY_ALIAS = "mobileschedule_secret_cipher_v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_LENGTH = 12
        const val TAG_BITS = 128
    }
}

/**
 * 仅用于宿主机 JVM 单元测试的实现。
 *
 * 无 Context 的构造入口（`CloudAccountStore()`、`WebDavConfigStore()`）只在测试中使用，
 * 生产路径一律通过 Hilt 注入 [KeystoreSecretCipher]。这里使用固定密钥只是为了让测试可复现，
 * 不能用于任何真实凭据。
 */
class LocalTestSecretCipher : SecretCipher {

    override fun encrypt(plain: String): String {
        require(plain.isNotEmpty()) { "待加密内容不能为空" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(TEST_KEY, "AES"))
        val iv = cipher.iv
        val body = cipher.doFinal(plain.toByteArray(StandardCharsets.UTF_8))
        return SecretCipherFormat.LOCAL_TEST +
            JavaBase64.getEncoder().encodeToString(iv + body)
    }

    override fun decrypt(encoded: String): String {
        if (encoded.isEmpty()) return ""
        require(encoded.startsWith(SecretCipherFormat.LOCAL_TEST)) { "凭据格式无法识别，无法解密" }
        val combined = JavaBase64.getDecoder().decode(encoded.removePrefix(SecretCipherFormat.LOCAL_TEST))
        require(combined.size > IV_LENGTH) { "凭据长度不合法" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(TEST_KEY, "AES"),
            GCMParameterSpec(TAG_BITS, combined.copyOfRange(0, IV_LENGTH)),
        )
        return String(cipher.doFinal(combined.copyOfRange(IV_LENGTH, combined.size)), StandardCharsets.UTF_8)
    }

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_LENGTH = 12
        const val TAG_BITS = 128
        val TEST_KEY = byteArrayOf(
            0x4c, 0x6f, 0x63, 0x61, 0x6c, 0x54, 0x65, 0x73,
            0x74, 0x4b, 0x65, 0x79, 0x30, 0x31, 0x32, 0x33,
        )
    }
}
