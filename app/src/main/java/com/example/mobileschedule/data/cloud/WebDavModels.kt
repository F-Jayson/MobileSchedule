package com.example.mobileschedule.data.cloud

import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Configuration for connecting to a private WebDAV server.
 */
data class WebDavConfig(
    val serverUrl: String = "",
    val username: String = "",
    val password: String = "",
    val remoteDir: String = "/MobileSchedule/",
    val autoBackupOnExport: Boolean = false,
) {
    val isConfigured: Boolean
        get() = serverUrl.isNotBlank() && username.isNotBlank() && password.isNotBlank()

    /**
     * Normalizes the remote directory path to always start and end with '/'.
     */
    fun normalizedRemoteDir(): String {
        val trimmed = remoteDir.trim()
        if (trimmed.isEmpty() || trimmed == "/") return "/"
        val withStart = if (trimmed.startsWith("/")) trimmed else "/$trimmed"
        return if (withStart.endsWith("/")) withStart else "$withStart/"
    }

    /**
     * Resolves the full URL for the configured remote directory.
     */
    fun resolveCollectionUrl(): String {
        val base = serverUrl.trim().removeSuffix("/")
        val dir = normalizedRemoteDir()
        return "$base$dir"
    }

    /**
     * Resolves the full URL for a specific file inside the remote directory.
     *
     * 文件名按路径段逐个做百分号编码（[encodePathSegment]）：WebDAV 服务端把路径里的
     * `+`、`&`、`#`、`?`、空格 等视为分隔符 / 查询串起始符，不编码会把
     * `backup_2026秋 + 实验.json` 这类合法文件名写坏或请求到错误的资源。
     */
    fun resolveFileUrl(fileName: String): String {
        val collection = resolveCollectionUrl()
        val segments = fileName.trim()
            .split("/")
            .filter { it.isNotBlank() }
            .map { encodePathSegment(it) }
        return "$collection${segments.joinToString("/")}"
    }

    /**
     * 目标 URL 是否与 [serverUrl] 严格同源（scheme + host + effective port 完全一致）。
     *
     * 只有同源时才允许附带 Basic Authorization：否则一个被篡改的
     * `fileUrl`（或服务端返回的绝对 `href`）就能让 App 把账号密码发给第三方域名。
     */
    fun isSameOriginAsConfig(targetUrl: String): Boolean {
        val base = parseOrigin(serverUrl.trim()) ?: return false
        val target = parseOrigin(targetUrl.trim()) ?: return false
        return base == target
    }

    private data class OriginTriple(val scheme: String, val host: String, val port: Int)

    private fun parseOrigin(rawUrl: String): OriginTriple? {
        if (rawUrl.isBlank()) return null
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        val host = uri.host?.lowercase() ?: return null
        val port = if (uri.port > 0) uri.port else defaultPortOf(scheme)
        return OriginTriple(scheme = scheme, host = host, port = port)
    }

    private fun defaultPortOf(scheme: String): Int = when (scheme) {
        "https" -> 443
        "http" -> 80
        else -> -1
    }

    companion object {
        /**
         * 对单个路径段做百分号编码：`URLEncoder` 是按 `application/x-www-form-urlencoded`
         * 规则编码的，会把空格变成 `+`，而 URL 路径里的 `+` 是字面加号，必须改回 `%20`。
         */
        fun encodePathSegment(segment: String): String =
            URLEncoder.encode(segment, "UTF-8").replace("+", "%20")

        /**
         * 安全的百分号解码：只还原 `%XX`，其余字符（尤其 `+`）原样保留。
         *
         * 不能用 [java.net.URLDecoder.decode]：它按表单规则把 `+` 解码成空格，
         * 导致 `backup_2026+秋季.json` 这类文件名被静默改写成 `backup_2026 秋季.json`。
         */
        fun percentDecodePreservingPlus(raw: String): String {
            if (raw.indexOf('%') < 0) return raw
            val out = StringBuilder(raw.length)
            val buffer = ByteArrayOutputStream()
            var i = 0
            while (i < raw.length) {
                val ch = raw[i]
                if (ch == '%' && i + 2 < raw.length) {
                    val hi = Character.digit(raw[i + 1], 16)
                    val lo = Character.digit(raw[i + 2], 16)
                    if (hi >= 0 && lo >= 0) {
                        buffer.reset()
                        buffer.write((hi shl 4) + lo)
                        var cursor = i + 3
                        // 连续的多字节 UTF-8 序列（中文等）必须一起解码，否则会拆出替换字符
                        while (cursor + 2 < raw.length && raw[cursor] == '%') {
                            val h2 = Character.digit(raw[cursor + 1], 16)
                            val l2 = Character.digit(raw[cursor + 2], 16)
                            if (h2 < 0 || l2 < 0) break
                            buffer.write((h2 shl 4) + l2)
                            cursor += 3
                        }
                        out.append(String(buffer.toByteArray(), Charsets.UTF_8))
                        i = cursor
                        continue
                    }
                }
                out.append(ch)
                i++
            }
            return out.toString()
        }
    }
}

/**
 * Raw file item retrieved from a WebDAV PROPFIND response.
 */
data class WebDavFileItem(
    val href: String,
    val name: String,
    val isDirectory: Boolean,
    val contentLength: Long = 0L,
    val lastModified: String? = null,
    val lastModifiedEpochMillis: Long = 0L,
)

/**
 * High-level schedule backup item stored in the WebDAV cloud.
 */
data class WebDavBackupItem(
    val fileName: String,
    val fileUrl: String,
    val semesterName: String,
    val lastModifiedEpochMillis: Long,
    val sizeBytes: Long = 0L,
) {
    val formattedDate: String
        get() = if (lastModifiedEpochMillis > 0L) {
            val instant = Instant.ofEpochMilli(lastModifiedEpochMillis)
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
                .withZone(ZoneId.systemDefault())
                .format(instant)
        } else {
            "未知时间"
        }

    val formattedSize: String
        get() = when {
            sizeBytes <= 0L -> ""
            sizeBytes < 1024 -> "${sizeBytes} B"
            sizeBytes < 1024 * 1024 -> "${sizeBytes / 1024} KB"
            else -> String.format("%.1f MB", sizeBytes.toDouble() / (1024 * 1024))
        }
}
