package com.example.mobileschedule.data.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SecretPrefsCodecTest {

    private val cipher = LocalTestSecretCipher()

    @Test
    fun `encode produces ciphertext with prefix and round trips`() {
        val encoded = SecretPrefsCodec.encode(cipher, "token-abc-123")

        assertTrue(encoded.startsWith(SecretCipherFormat.LOCAL_TEST))
        assertNotEquals("token-abc-123", encoded)
        assertEquals("token-abc-123", SecretPrefsCodec.decode(cipher, encoded))
    }

    @Test
    fun `empty value stays empty instead of becoming ciphertext`() {
        assertEquals("", SecretPrefsCodec.encode(cipher, ""))
        assertEquals("", SecretPrefsCodec.decode(cipher, ""))
    }

    @Test
    fun `legacy plaintext is returned and migrated through callback`() {
        var migrated: String? = null

        val value = SecretPrefsCodec.decode(cipher, "plain-legacy-password") { migrated = it }

        assertEquals("plain-legacy-password", value)
        assertTrue(migrated!!.startsWith(SecretCipherFormat.LOCAL_TEST))
        assertEquals("plain-legacy-password", SecretPrefsCodec.decode(cipher, migrated!!))
    }

    @Test
    fun `legacy plaintext without callback is still readable`() {
        assertEquals("plain-legacy-password", SecretPrefsCodec.decode(cipher, "plain-legacy-password"))
    }

    @Test
    fun `isCiphertext distinguishes stored formats`() {
        assertTrue(SecretCipherFormat.isCiphertext(SecretPrefsCodec.encode(cipher, "x")))
        assertFalse(SecretCipherFormat.isCiphertext("x"))
        assertFalse(SecretCipherFormat.isCiphertext(""))
    }

    @Test
    fun `tampered ciphertext fails loudly instead of returning garbage`() {
        val encoded = SecretPrefsCodec.encode(cipher, "token-abc-123")
        val combined = java.util.Base64.getDecoder()
            .decode(encoded.removePrefix(SecretCipherFormat.LOCAL_TEST))
        // 翻转密文体中的一个字节：GCM 校验位不匹配，必须抛错而不是返回半截明文。
        combined[combined.size - 1] = (combined[combined.size - 1].toInt() xor 0x01).toByte()
        val tampered = SecretCipherFormat.LOCAL_TEST +
            java.util.Base64.getEncoder().encodeToString(combined)

        val error = runCatching { SecretPrefsCodec.decode(cipher, tampered) }.exceptionOrNull()

        assertNotNull(error)
    }
}
