package com.example.mobileschedule.data.cloud

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/**
 * WebDAV 安全加固与特殊字符编码的纯 JVM 单元测试（不依赖真实网络，全部走 MockWebServer / 纯函数）。
 *
 * 覆盖：
 * 1. P1-9 同源凭据保护：`downloadFile` / `deleteFile` 拒绝向非配置源发送 Basic Authorization；
 * 2. P1-10 特殊字符文件名（`+` / `&` / `#` / `?` / 空格）路径段编码，
 *    以及 PROPFIND `displayname` 不被 `URLDecoder` 把 `+` 破坏成空格；
 * 3. P2-2 缺失 `getlastmodified` 时 `lastModifiedEpochMillis` 为 `0L`（而非当前时间）；
 * 4. P1-8 XXE / DOCTYPE 外部实体加固：恶意多状态响应被拦截并转成中文可读错误；
 * 5. P2-1 `ensureRemoteDir` 复查失败时报告的是复查响应码；
 * 6. P2-3 协程取消不吞 `CancellationException`。
 */
class WebDavSecurityAndEncodingTest {

    private lateinit var server: MockWebServer
    private lateinit var client: WebDavClient
    private lateinit var config: WebDavConfig

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val baseUrl = server.url("/").toString()
        config = WebDavConfig(
            serverUrl = baseUrl,
            username = "test_user",
            password = "test_password123",
            remoteDir = "/MobileSchedule/",
        )
        client = WebDavClient()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    // ---------------------------------------------------------------- P1-9 同源凭据保护

    @Test
    fun `downloadFile refuses cross-origin absolute url without sending credentials`() = runBlocking {
        val result = client.downloadFile(config, "https://evil.example.com/steal.json")

        assertTrue("跨域 URL 必须直接失败", result.isFailure)
        val error = result.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(
            "错误提示应明确拒绝发送凭据，实际为：${error?.message}",
            error?.message?.contains("拒绝向非配置源发送 WebDAV 凭据") == true,
        )
        assertEquals("绝不能向第三方域名发出任何请求", 0, server.requestCount)
    }

    @Test
    fun `downloadFile refuses same-host-different-scheme url`() = runBlocking {
        // 同 host 但 scheme 不一致（http vs https）不同源，同样必须拒绝
        val httpConfig = config.copy(serverUrl = "https://localhost:${server.port}/")
        val result = client.downloadFile(httpConfig, "http://localhost:${server.port}/backup.json")

        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull() is IllegalArgumentException)
    }

    @Test
    fun `deleteFile refuses cross-origin absolute url without sending credentials`() = runBlocking {
        val result = client.deleteFile(config, "https://cdn.attacker.example/backup.json")

        assertTrue(result.isFailure)
        val error = result.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error?.message?.contains("拒绝向非配置源发送 WebDAV 凭据") == true)
        assertEquals(0, server.requestCount)
    }

    @Test
    fun `downloadFile accepts same-origin absolute url and sends credentials`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"ok":true}"""))
        val sameOriginUrl = "${config.serverUrl.trimEnd('/')}/MobileSchedule/backup.json"

        val result = client.downloadFile(config, sameOriginUrl)

        assertTrue(result.isSuccess)
        assertEquals("""{"ok":true}""", result.getOrThrow())
        val recorded = server.takeRequest()
        assertEquals("GET", recorded.method)
        assertTrue(recorded.getHeader("Authorization")!!.startsWith("Basic "))
    }

    // ---------------------------------------------------------------- P1-10 特殊字符编码

    @Test
    fun `resolveFileUrl percent-encodes plus ampersand hash and question mark`() {
        val fileName = "backup_2026+秋季&实验#01?final.json"
        val url = config.resolveFileUrl(fileName)

        // `+` 必须编码为 %2B（不能落成字面加号或空格），`&` / `#` / `?` 同样必须编码
        assertTrue("`+` 应编码为 %2B，实际：$url", url.contains("%2B"))
        assertFalse("不应残留字面 `+`", url.contains("+"))
        assertTrue(url.contains("%26"))
        assertTrue(url.contains("%23"))
        assertTrue(url.contains("%3F"))
        assertFalse("路径里不应出现 `#` 片段起始符", url.contains("#"))
        assertFalse("路径里不应出现 `?` 查询起始符", url.contains("?"))
        // 中文按 UTF-8 百分号编码
        assertTrue(url.contains("%E7%A7%8B"))
        // 前缀仍是配置的集合地址
        assertTrue(url.startsWith("${config.serverUrl.trimEnd('/')}/MobileSchedule/"))
    }

    @Test
    fun `resolveFileUrl encodes space as percent-20 not plus`() {
        val url = config.resolveFileUrl("backup 2026 秋季.json")
        assertTrue("空格必须是 %20，实际：$url", url.contains("%20"))
        assertFalse("空格不能编码成 `+`", url.contains("+"))
        assertFalse("文件名里不应有裸空格", url.contains(" "))
    }

    @Test
    fun `resolveFileUrl keeps nested directory segments separately encoded`() {
        val url = config.resolveFileUrl("sub dir/a+b.json")
        assertTrue(url.endsWith("sub%20dir/a%2Bb.json"))
    }

    @Test
    fun `uploadFile sends encoded path for file name containing plus and hash`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(201)) // MKCOL
        server.enqueue(MockResponse().setResponseCode(201)) // PUT

        val result = client.uploadFile(config, "backup_2026+秋季#01.json", "{}")
        assertTrue(result.isSuccess)

        server.takeRequest() // MKCOL
        val put = server.takeRequest()
        val path = put.path.orEmpty()
        assertTrue("PUT 路径应含 %2B：$path", path.contains("%2B"))
        assertTrue("PUT 路径应含 %23：$path", path.contains("%23"))
        assertFalse("PUT 路径不应被 `#` 截断", path.contains("#"))
        assertTrue(path.endsWith(".json"))
    }

    @Test
    fun `percentDecodePreservingPlus keeps literal plus and decodes percent escapes`() {
        assertEquals(
            "backup_2026+秋季.json",
            WebDavConfig.percentDecodePreservingPlus("backup_2026+%E7%A7%8B%E5%AD%A3.json"),
        )
        // 编码过的加号仍应解码成 `+`
        assertEquals("a+b.json", WebDavConfig.percentDecodePreservingPlus("a%2Bb.json"))
        // 没有百分号时原样返回
        assertEquals("plain+name.json", WebDavConfig.percentDecodePreservingPlus("plain+name.json"))
    }

    @Test
    fun `listFiles keeps plus in displayname instead of decoding it into space`() = runBlocking {
        val xml = """
            <?xml version="1.0" encoding="utf-8"?>
            <D:multistatus xmlns:D="DAV:">
                <D:response>
                    <D:href>/MobileSchedule/</D:href>
                    <D:propstat>
                        <D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>
                        <D:status>HTTP/1.1 200 OK</D:status>
                    </D:propstat>
                </D:response>
                <D:response>
                    <D:href>/MobileSchedule/backup_semester_2026+%E7%A7%8B_20261019_220000.json</D:href>
                    <D:propstat>
                        <D:prop>
                            <D:displayname>backup_semester_2026+秋季_20261019_220000.json</D:displayname>
                            <D:resourcetype/>
                            <D:getcontentlength>512</D:getcontentlength>
                            <D:getlastmodified>Mon, 19 Oct 2026 22:00:00 GMT</D:getlastmodified>
                        </D:prop>
                        <D:status>HTTP/1.1 200 OK</D:status>
                    </D:propstat>
                </D:response>
            </D:multistatus>
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(207).setBody(xml))

        val files = client.listFiles(config).getOrThrow()

        assertEquals(1, files.size)
        val name = files.first().name
        assertEquals("backup_semester_2026+秋季_20261019_220000.json", name)
        assertFalse("displayname 里的 `+` 不能被解码成空格：$name", name.contains(" "))
    }

    @Test
    fun `listFiles falls back to href file name preserving plus when displayname missing`() = runBlocking {
        val xml = """
            <?xml version="1.0" encoding="utf-8"?>
            <D:multistatus xmlns:D="DAV:">
                <D:response>
                    <D:href>/MobileSchedule/</D:href>
                    <D:propstat>
                        <D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>
                    </D:propstat>
                </D:response>
                <D:response>
                    <D:href>/MobileSchedule/backup_semester_a%2Bb_20261019_220000.json</D:href>
                    <D:propstat>
                        <D:prop>
                            <D:resourcetype/>
                            <D:getcontentlength>64</D:getcontentlength>
                        </D:prop>
                    </D:propstat>
                </D:response>
            </D:multistatus>
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(207).setBody(xml))

        val files = client.listFiles(config).getOrThrow()

        assertEquals(1, files.size)
        assertEquals("backup_semester_a+b_20261019_220000.json", files.first().name)
    }

    // ---------------------------------------------------------------- P2-2 缺失 getlastmodified

    @Test
    fun `listFiles returns zero epoch when getlastmodified is missing`() = runBlocking {
        val xml = """
            <?xml version="1.0" encoding="utf-8"?>
            <D:multistatus xmlns:D="DAV:">
                <D:response>
                    <D:href>/MobileSchedule/</D:href>
                    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
                </D:response>
                <D:response>
                    <D:href>/MobileSchedule/no-date.json</D:href>
                    <D:propstat>
                        <D:prop>
                            <D:displayname>no-date.json</D:displayname>
                            <D:resourcetype/>
                            <D:getcontentlength>10</D:getcontentlength>
                        </D:prop>
                    </D:propstat>
                </D:response>
            </D:multistatus>
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(207).setBody(xml))

        val files = client.listFiles(config).getOrThrow()

        assertEquals(1, files.size)
        val item = files.first()
        assertEquals("缺少 getlastmodified 必须是 0L，而不是当前时间", 0L, item.lastModifiedEpochMillis)
        assertNull(item.lastModified)
        assertEquals("未知时间", WebDavBackupItem(
            fileName = item.name,
            fileUrl = "/x",
            semesterName = "x",
            lastModifiedEpochMillis = item.lastModifiedEpochMillis,
        ).formattedDate)
    }

    // ---------------------------------------------------------------- P1-8 XXE 加固

    @Test
    fun `listFiles rejects XML with DOCTYPE external entity`() = runBlocking {
        val maliciousXml = """
            <?xml version="1.0" encoding="utf-8"?>
            <!DOCTYPE multistatus [
              <!ENTITY xxe SYSTEM "file:///etc/passwd">
            ]>
            <D:multistatus xmlns:D="DAV:">
                <D:response>
                    <D:href>/MobileSchedule/&xxe;</D:href>
                    <D:propstat><D:prop><D:displayname>&xxe;</D:displayname></D:prop></D:propstat>
                </D:response>
            </D:multistatus>
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(207).setBody(maliciousXml))

        val result = client.listFiles(config)

        assertTrue("含 DOCTYPE 外部实体的响应必须被拒绝解析", result.isFailure)
        val message = result.exceptionOrNull()?.message.orEmpty()
        assertTrue(
            "应转成中文可读错误，实际为：$message",
            message.contains("无法解析") && message.contains("WebDAV"),
        )
        assertFalse("错误信息里不应出现被读取的实体内容", message.contains("root:"))
    }

    @Test
    fun `listFiles returns empty list for well-formed but empty multistatus`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(207).setBody("<html><body>502 Bad Gateway</body></html>"))

        val result = client.listFiles(config)

        // `<html>` 是合法 XML 但没有 <response> 节点：解析成功、列表为空，不崩溃。
        assertTrue("HTML 错误页不应导致崩溃", result.isSuccess)
        assertTrue(result.getOrThrow().isEmpty())
    }

    @Test
    fun `listFiles converts malformed XML into readable Chinese error`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(207).setBody("not-xml-at-all <<<"))

        val result = client.listFiles(config)

        assertTrue(result.isFailure)
        val message = result.exceptionOrNull()?.message.orEmpty()
        assertTrue("应是中文可读错误，实际：$message", message.contains("无法解析") && message.contains("WebDAV"))
    }

    // ---------------------------------------------------------------- P2-1 复查状态码

    @Test
    fun `ensureRemoteDir reports the PROPFIND status code not the MKCOL one`() = runBlocking {
        // MKCOL 失败（500），随后 PROPFIND 复查返回 401：报错里应该是 401
        server.enqueue(MockResponse().setResponseCode(500))
        server.enqueue(MockResponse().setResponseCode(401))

        val result = client.ensureRemoteDir(config)

        assertTrue(result.isFailure)
        val message = result.exceptionOrNull()?.message.orEmpty()
        assertTrue("应报告复查得到的 401，实际：$message", message.contains("(HTTP 401)"))
        assertFalse("不应把 MKCOL 的 500 当成根因，实际：$message", message.contains("(HTTP 500)"))
    }

    // ---------------------------------------------------------------- P2-3 取消不吞

    @Test
    fun `downloadFile propagates cancellation instead of returning Result failure`() = runBlocking {
        // 服务端故意延迟响应头：让请求停在「已 enqueue、尚未拿到响应」的状态，
        // 此时取消协程必须走 cont.invokeOnCancellation → call.cancel() 并被重抛。
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("{}")
                .setHeadersDelay(1200, TimeUnit.MILLISECONDS),
        )

        var sawCancellation = false
        var returnedResult: Result<String>? = null

        val job = launch(Dispatchers.IO) {
            try {
                returnedResult = client.downloadFile(config, "slow.json")
            } catch (e: CancellationException) {
                sawCancellation = true
                throw e
            }
        }
        // 等请求真正发出（说明已经进入 OkHttp enqueue 阶段）后再取消
        server.takeRequest(10, TimeUnit.SECONDS)
        job.cancelAndJoin()

        assertTrue(
            "取消必须抛出 CancellationException，而不是被 runCatching 吞成 Result.failure",
            sawCancellation,
        )
        assertNull("取消不应被转换成 Result.failure", returnedResult)
    }
}
