package com.example.mobileschedule.data.updater

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApkSignatureMatcherTest {

    private val signerA = "signer-a-certificate-bytes".toByteArray()
    private val signerB = "signer-b-certificate-bytes".toByteArray()

    @Test
    fun `same signer matches`() {
        assertTrue(ApkSignatureMatcher.matches(listOf(signerA), listOf(signerA.copyOf())))
    }

    @Test
    fun `different signer is rejected`() {
        assertFalse(ApkSignatureMatcher.matches(listOf(signerA), listOf(signerB)))
    }

    @Test
    fun `empty actual signature set is rejected`() {
        assertFalse(ApkSignatureMatcher.matches(listOf(signerA), emptyList()))
    }

    @Test
    fun `empty expected signature set is rejected`() {
        assertFalse(ApkSignatureMatcher.matches(emptyList(), listOf(signerA)))
    }

    @Test
    fun `rotation keeps match when expected set is a superset`() {
        // 签名轮换期：已安装应用可能同时持有新旧证书，下载包只需命中其中一个即可。
        assertTrue(ApkSignatureMatcher.matches(listOf(signerA, signerB), listOf(signerB)))
    }

    @Test
    fun `additional unknown signer in download is rejected`() {
        assertFalse(ApkSignatureMatcher.matches(listOf(signerA), listOf(signerA, signerB)))
    }
}
