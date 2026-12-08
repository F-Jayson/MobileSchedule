package com.example.mobileschedule.data.security

/**
 * SharedPreferences 中敏感字段的编解码规则。
 *
 * 规则只有三条：
 * 1. 写入：非空明文一律走 [SecretCipher.encrypt]；空字符串保持为空，避免为「未设置」造出密文。
 * 2. 读取：带已知前缀的值按密文解密；不带前缀的值视为旧版本遗留的明文。
 * 3. 迁移：读到历史明文时通过 [decode] 的 `onLegacyPlaintext` 回调把密文写回，下次启动即完成迁移。
 *
 * 之所以单独抽出来，是因为 Android 的 SharedPreferences 无法在宿主机 JVM 单元测试中直接构造，
 * 而这套规则恰好是最容易出错、也最需要测试的部分。
 */
object SecretPrefsCodec {

    fun encode(cipher: SecretCipher, plain: String): String =
        if (plain.isEmpty()) "" else cipher.encrypt(plain)

    /**
     * @param onLegacyPlaintext 当 [stored] 是历史明文时回调，参数为应回写的密文；
     *   由调用方负责真正写入 SharedPreferences。
     */
    fun decode(
        cipher: SecretCipher,
        stored: String,
        onLegacyPlaintext: (ciphertext: String) -> Unit = {},
    ): String {
        if (stored.isEmpty()) return ""
        if (!SecretCipherFormat.isCiphertext(stored)) {
            onLegacyPlaintext(cipher.encrypt(stored))
            return stored
        }
        return cipher.decrypt(stored)
    }
}
