package com.example.mobileschedule.data.cloud

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Credentials
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.w3c.dom.Element
import org.xml.sax.InputSource
import java.io.IOException
import java.io.StringReader
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory
import com.example.mobileschedule.data.diagnostics.AppLog
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

@Singleton
class WebDavClient(
    private val okHttpClient: OkHttpClient,
) {
    @Inject
    constructor() : this(
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .build()
    )

    /**
     * Tests connectivity and authentication against the WebDAV server.
     */
    suspend fun testConnection(config: WebDavConfig): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            require(config.isConfigured) { "请填写完整的服务器地址、用户名及密码" }
            val targetUrl = config.serverUrl.trim().removeSuffix("/")

            val request = buildRequest(config, targetUrl, method = "PROPFIND")
                .header("Depth", "0")
                .build()

            execute(request).use { response ->
                when (response.code) {
                    200, 207, 204 -> Unit
                    401 -> throw IllegalArgumentException("用户名或密码错误，鉴权失败 (HTTP 401)")
                    403 -> throw IllegalArgumentException("访问被拒绝，权限不足 (HTTP 403)")
                    404 -> Unit // Server is reachable, but path may require creation
                    else -> throw IllegalStateException("服务器响应异常 (HTTP ${response.code} ${response.message})")
                }
            }
        }
    }

    /**
     * Ensures that the target remote collection directory exists on the WebDAV server.
     */
    suspend fun ensureRemoteDir(config: WebDavConfig): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val dirPath = config.normalizedRemoteDir()
            if (dirPath == "/") return@runCatchingCancellable

            val segments = dirPath.split("/").filter { it.isNotBlank() }
            var currentPath = config.serverUrl.trim().removeSuffix("/")

            for (segment in segments) {
                currentPath = "$currentPath/${WebDavConfig.encodePathSegment(segment)}"
                val mkcolRequest = buildRequest(config, currentPath, method = "MKCOL", body = null).build()
                execute(mkcolRequest).use { response ->
                    when (response.code) {
                        201, 200, 204, 405 -> {
                            // 201: Created; 405: Already exists as collection; all treated as success
                        }
                        else -> {
                            // Verify whether it exists via PROPFIND Depth 0
                            val checkRequest = buildRequest(config, currentPath, method = "PROPFIND")
                                .header("Depth", "0")
                                .build()
                            execute(checkRequest).use { checkResponse ->
                                if (checkResponse.code !in listOf(200, 207, 204)) {
                                    // 报错里的状态码必须是这次 PROPFIND 复查得到的，
                                    // 用外层 MKCOL 的 response.code 会把真正原因（如 401/404）藏起来。
                                    throw IllegalStateException(
                                        "创建远程目录失败: $currentPath (HTTP ${checkResponse.code})"
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Lists files inside the configured remote directory (Depth: 1).
     */
    suspend fun listFiles(config: WebDavConfig): Result<List<WebDavFileItem>> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val collectionUrl = config.resolveCollectionUrl()
            val request = buildRequest(config, collectionUrl, method = "PROPFIND")
                .header("Depth", "1")
                .build()

            execute(request).use { response ->
                when (response.code) {
                    207, 200 -> {
                        val body = response.body?.string().orEmpty()
                        parseMultiStatusXml(body, collectionUrl)
                    }
                    404 -> emptyList() // Directory not yet created or empty
                    401 -> throw IllegalArgumentException("WebDAV 鉴权失败，请检查账号密码 (HTTP 401)")
                    else -> throw IllegalStateException("获取云端列表失败 (HTTP ${response.code} ${response.message})")
                }
            }
        }
    }

    /**
     * Uploads content to a file in the configured remote directory.
     */
    suspend fun uploadFile(config: WebDavConfig, fileName: String, content: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            ensureRemoteDir(config).getOrThrow()
            val fileUrl = config.resolveFileUrl(fileName)
            val requestBody = content.toRequestBody("application/json; charset=utf-8".toMediaType())
            val request = buildRequest(config, fileUrl, method = "PUT", body = requestBody).build()

            execute(request).use { response ->
                if (response.code in listOf(200, 201, 204)) {
                    Unit
                } else if (response.code == 401) {
                    throw IllegalArgumentException("WebDAV 上传鉴权失败 (HTTP 401)")
                } else {
                    throw IllegalStateException("上传至 WebDAV 失败 (HTTP ${response.code} ${response.message})")
                }
            }
        }
    }

    /**
     * Downloads file content from the WebDAV server.
     *
     * 只允许访问与 [WebDavConfig.serverUrl] 严格同源（scheme + host + effective port）的地址：
     * 绝对 URL 可能来自被篡改的 PROPFIND `href`，若不加校验就会把 Basic Authorization
     * 连同账号密码一起发给第三方域名。
     */
    suspend fun downloadFile(config: WebDavConfig, fileNameOrUrl: String): Result<String> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val fileUrl = resolveTargetFileUrl(config, fileNameOrUrl)

            val request = buildRequest(config, fileUrl, method = "GET").build()
            execute(request).use { response ->
                if (response.isSuccessful) {
                    response.body?.string() ?: throw IllegalStateException("服务器返回空内容")
                } else if (response.code == 404) {
                    throw IllegalArgumentException("远程备份文件不存在 (HTTP 404)")
                } else if (response.code == 401) {
                    throw IllegalArgumentException("WebDAV 下载鉴权失败 (HTTP 401)")
                } else {
                    throw IllegalStateException("从 WebDAV 下载失败 (HTTP ${response.code} ${response.message})")
                }
            }
        }
    }

    /**
     * Deletes a file on the WebDAV server.
     *
     * 与 [downloadFile] 一致，绝对 URL 必须先通过同源校验，绝不向第三方域名附带凭据。
     */
    suspend fun deleteFile(config: WebDavConfig, fileNameOrUrl: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val fileUrl = resolveTargetFileUrl(config, fileNameOrUrl)

            val request = buildRequest(config, fileUrl, method = "DELETE").build()
            execute(request).use { response ->
                if (response.code in listOf(200, 204, 404)) {
                    Unit
                } else {
                    throw IllegalStateException("删除文件失败 (HTTP ${response.code} ${response.message})")
                }
            }
        }
    }

    /**
     * 解析下载 / 删除的目标 URL，并在**发请求之前**完成同源校验。
     *
     * - 绝对 URL（`http://` / `https://` 开头，通常来自服务端返回的 `href`）先校验同源；
     * - 相对文件名走 [WebDavConfig.resolveFileUrl] 的路径段安全编码。
     */
    private fun resolveTargetFileUrl(config: WebDavConfig, fileNameOrUrl: String): String {
        val trimmed = fileNameOrUrl.trim()
        val isAbsoluteUrl = trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true)
        val target = if (isAbsoluteUrl) trimmed else config.resolveFileUrl(trimmed)
        if (!config.isSameOriginAsConfig(target)) {
            throw IllegalArgumentException("拒绝向非配置源发送 WebDAV 凭据")
        }
        return target
    }

    private fun buildRequest(
        config: WebDavConfig,
        url: String,
        method: String,
        body: RequestBody? = null,
    ): Request.Builder {
        val credentials = Credentials.basic(config.username, config.password, Charsets.UTF_8)
        val builder = Request.Builder()
            .url(url)
            .header("Authorization", credentials)
            .header("User-Agent", "MobileSchedule-WebDAV/1.0")

        return when (method.uppercase()) {
            "GET" -> builder.get()
            "PUT" -> builder.put(checkNotNull(body) { "PUT requires body" })
            "DELETE" -> builder.delete(body)
            "MKCOL" -> builder.method("MKCOL", body)
            "PROPFIND" -> builder.method("PROPFIND", body)
            else -> builder.method(method, body)
        }
    }

    /**
     * 执行请求：用 `enqueue` + `suspendCancellableCoroutine` 而不是阻塞式 `execute()`。
     *
     * 前者在协程取消时会立刻 `call.cancel()` 断开连接；阻塞式 `execute()` 只能等
     * 读超时（25s）结束，期间 IO 线程一直被占用。调用方负责 `use { }` 关闭响应。
     */
    private suspend fun execute(request: Request): Response = suspendCancellableCoroutine { cont ->
        val call = okHttpClient.newCall(request)
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isCancelled) return
                cont.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                if (cont.isCancelled) {
                    response.close()
                    return
                }
                cont.resume(response)
            }
        })
    }

    /**
     * Parses standard WebDAV XML response for PROPFIND Depth: 1.
     *
     * 解析器必须加固：外部实体 / DOCTYPE / XInclude 一律禁用，
     * 否则一个恶意或被劫持的 WebDAV 服务端可以在 PROPFIND 响应里塞 XXE 载荷，
     * 读取 App 私有目录文件或触发实体展开导致内存爆炸（Billion Laughs）。
     */
    private fun parseMultiStatusXml(xml: String, collectionUrl: String): List<WebDavFileItem> {
        if (xml.isBlank()) return emptyList()

        val doc = try {
            val factory = DocumentBuilderFactory.newInstance().apply {
                isNamespaceAware = true
                // XXE / 实体展开加固：各平台对个别特性支持不一致，逐项 runCatching
                runCatching { setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
                runCatching { setFeature("http://xml.org/sax/features/external-general-entities", false) }
                runCatching { setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
                runCatching { setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false) }
                runCatching { setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true) }
                runCatching { isExpandEntityReferences = false }
                runCatching { isXIncludeAware = false }
            }
            factory.newDocumentBuilder().parse(InputSource(StringReader(xml)))
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            AppLog.warn("WebDavClient", "parseMultiStatusXml 执行失败", error)
            throw IllegalStateException("无法解析 WebDAV 服务器返回的目录列表（响应不是有效的 XML 或包含不受支持的内容）")
        }

        val responseNodes = doc.getElementsByTagNameNS("*", "response")

        val items = mutableListOf<WebDavFileItem>()
        val normalizedCollectionPath = cleanPath(collectionUrl)

        for (i in 0 until responseNodes.length) {
            val element = responseNodes.item(i) as? Element ?: continue
            val href = getChildText(element, "href") ?: continue
            val cleanedHref = cleanPath(href)

            // Skip the collection itself
            if (cleanedHref == normalizedCollectionPath || cleanedHref.isEmpty()) {
                continue
            }

            val isDirectory = hasChild(element, "collection")
            // displayname 是服务端给出的**字面量**文件名，绝不能再做 URL 解码：
            // URLDecoder 会把 `+` 变成空格，把 `backup_2026+秋季.json` 破坏成 `backup_2026 秋季.json`。
            val rawName = getChildText(element, "displayname")
                ?.takeIf { it.isNotBlank() }
                ?: hrefHrefFileName(href)

            val lengthStr = getChildText(element, "getcontentlength")
            val contentLength = lengthStr?.toLongOrNull() ?: 0L

            val lastModifiedStr = getChildText(element, "getlastmodified")
            val epochMillis = parseHttpDate(lastModifiedStr)

            items.add(
                WebDavFileItem(
                    href = href,
                    name = rawName,
                    isDirectory = isDirectory,
                    contentLength = contentLength,
                    lastModified = lastModifiedStr,
                    lastModifiedEpochMillis = epochMillis,
                )
            )
        }
        return items
    }

    /**
     * 从 `href` 里提取文件名：只对路径做百分号解码，且保留 `+` 字面值。
     *
     * 手写安全解码而不是 [java.net.URLDecoder.decode]：后者按表单规则把 `+` 解码成空格。
     */
    private fun hrefHrefFileName(href: String): String {
        val pathPart = href.substringBefore('?').substringBefore('#').removeSuffix("/")
        val encodedName = pathPart.substringAfterLast("/")
        return WebDavConfig.percentDecodePreservingPlus(encodedName)
    }

    private fun cleanPath(urlOrPath: String): String {
        val path = if (urlOrPath.contains("://")) {
            urlOrPath.substringAfter("://").substringAfter("/", "")
        } else {
            urlOrPath
        }
        return "/" + path.trim().removePrefix("/").removeSuffix("/")
    }

    private fun getChildText(element: Element, localName: String): String? {
        val list = element.getElementsByTagNameNS("*", localName)
        if (list.length > 0) {
            return list.item(0).textContent?.trim()
        }
        return null
    }

    private fun hasChild(element: Element, localName: String): Boolean {
        val list = element.getElementsByTagNameNS("*", localName)
        return list.length > 0
    }

    /**
     * 解析 HTTP 日期。
     *
     * 缺失 / 空白 / 无法解析时统一返回 `0L`（表示「未知时间」），
     * 绝不回退到 [System.currentTimeMillis]：否则每次列表刷新都会把
     * 一个没有元数据的旧备份显示成「刚刚更新」并排到最前面。
     */
    private fun parseHttpDate(dateStr: String?): Long {
        if (dateStr.isNullOrBlank()) return 0L
        return try {
            ZonedDateTime.parse(dateStr, DateTimeFormatter.RFC_1123_DATE_TIME)
                .toInstant()
                .toEpochMilli()
        } catch (error: Exception) {
            AppLog.warn("WebDavClient", "parseHttpDate 执行失败", error)
            try {
                ZonedDateTime.parse(dateStr, DateTimeFormatter.ISO_DATE_TIME)
                    .toInstant()
                    .toEpochMilli()
            } catch (error: Exception) {
                AppLog.warn("WebDavClient", "parseHttpDate 执行失败", error)
                0L
            }
        }
    }

    /**
     * 与 [runCatching] 相同，但**不吞协程取消**。
     *
     * 协程取消时 OkHttp / withContext 抛出的 [CancellationException] 若被 `runCatching`
     * 转成 `Result.failure`，取消信号就丢失了（界面已退出但连接仍在继续）。
     */
    private inline fun <T> runCatchingCancellable(block: () -> T): Result<T> =
        try {
            Result.success(block())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            Result.failure(e)
        }
}
