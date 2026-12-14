package com.example.mobileschedule.data.campus

import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.data.cloud.CloudAccountConfig
import com.example.mobileschedule.data.cloud.CloudAccountStore
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * 校园课表远端错误：网络不可达、节点不可用、服务端返回异常或数据格式错误时统一抛出。
 * message 一律是可读的中文提示，UI 可直接展示。
 *
 * [retryable] 标记该错误是否值得换备用节点重试：
 * - `false`（默认）：404 / 401 / 403 等业务语义错误，换节点也不会变，必须立即失败，
 *   否则备用节点的超时会把真正的错误原因覆盖掉；
 * - `true`：408 / 429 / 5xx 等节点级 / 网关级错误，可以继续尝试备用节点。
 */
class CampusRemoteException(
    message: String,
    cause: Throwable? = null,
    val retryable: Boolean = false,
) : Exception(message, cause)

/**
 * 粘滞路由快照：origin 与过期时间必须是同一个不可变对象，
 * 否则并发读写可能读到「新 origin + 旧过期时间」这种撕裂组合。
 */
private data class StickyRoute(
    val origin: String,
    val expiresAtMs: Long,
)

/**
 * 管理员后台统一发布的校园课表公开只读客户端。
 *
 * 特性：
 * - 全部接口免登录（不发送 Authorization），严格只读，不提供任何上传 / 导入能力；
 * - 复用 [CloudAccountStore] 中的配置域名（默认 `https://kb.fjayson.com`），
 *   自动在 `kb.fjayson.com` 与备用 `cdn-kb.fjayson.com` 之间做故障转移；
 * - 使用独立的 OkHttpClient（连接 8s / 读取 15s），不影响统一账号与云端同步的超时策略；
 * - 使用 `kotlinx.serialization.json` 手工宽容解析：字段缺失、类型轻微不一致、
 *   服务端返回 `null` 字面量都不会导致崩溃。
 */
@Singleton
class CampusRemoteClient @Inject constructor(
    private val store: CloudAccountStore,
) {

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonParser = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    /**
     * 最近一次成功响应的节点 + 其粘滞过期时间，短时间粘滞以避免连续请求反复等待主节点超时。
     *
     * origin 与 expiresAt 合成单个不可变值对象并用单一 `@Volatile` 引用发布，
     * 保证读取方看到的一定是自洽的一组值（不会出现 origin 已更新而过期时间还是旧的）。
     */
    @Volatile
    private var stickyRoute: StickyRoute? = null

    // ---------------------------------------------------------------- 9 个公开只读接口

    /** `GET /api/v1/campus/terms`：管理员已发布的多学期清单。 */
    suspend fun fetchTerms(
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): CampusTermCatalog = withContext(Dispatchers.IO) {
        val root = getJsonObject("/api/v1/campus/terms", originOverride, extraFallbacks)
        CampusTermCatalog(
            activeTermKey = root.str("activeTermKey")?.takeIf { it.isNotBlank() },
            terms = root.arrayObjects("terms").map { it.toTermInfo() },
        )
    }

    /** `GET /api/v1/campus/class-archive/search`：全校班级检索。 */
    suspend fun searchClasses(
        termKey: String,
        college: String? = null,
        grade: String? = null,
        keyword: String? = null,
        onlyWithCourses: Boolean = true,
        limit: Int = 100,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): List<CampusClassArchiveItem> = withContext(Dispatchers.IO) {
        val query = buildQuery(
            "termKey" to termKey,
            "college" to college,
            "grade" to grade,
            "keyword" to keyword,
            "onlyWithCourses" to if (onlyWithCourses) "true" else "false",
            "limit" to limit.toString(),
        )
        val elements = getJsonElements("/api/v1/campus/class-archive/search$query", originOverride, extraFallbacks)
        // 服务端档案里同一班级可能被重复登记（线上实测同一条记录返回两次），
        // 这里按业务键稳定去重，避免列表出现重复行以及下游的重复 key 崩溃。
        CampusListKeys.dedupeBy(
            items = elements.map { it.toClassArchiveItem() },
            keyOf = { it.stableKey },
            prefer = { it.courseCount },
        )
    }

    /** `GET /api/v1/campus/school-schedule/{classKey}`：单个班级的全校课表。 */
    suspend fun fetchSchoolSchedule(
        classKey: String,
        termKey: String? = null,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): CampusSchoolSchedule = withContext(Dispatchers.IO) {
        require(classKey.isNotBlank()) { "缺少班级标识，无法查询全校课表" }
        val query = buildQuery("termKey" to termKey)
        val root = getJsonObject(
            "/api/v1/campus/school-schedule/${encodePath(classKey)}$query",
            originOverride,
            extraFallbacks,
        )
        CampusSchoolSchedule(
            summary = root.str("summary").orEmpty(),
            courses = root.arrayObjects("courses").map { it.toScheduleCourse() },
            diagnosticsCount = root.int("diagnosticsCount"),
            maxWeek = root.int("maxWeek"),
        )
    }

    /** `GET /api/v1/campus/rooms/overview`：教室总览（校区 / 教学楼清单）。 */
    suspend fun fetchRoomOverview(
        termKey: String? = null,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): CampusRoomOverview = withContext(Dispatchers.IO) {
        val query = buildQuery("termKey" to termKey)
        val root = getJsonObject("/api/v1/campus/rooms/overview$query", originOverride, extraFallbacks)
        CampusRoomOverview(
            loaded = root.bool("loaded"),
            sourceName = root.str("sourceName").orEmpty(),
            totalRooms = root.int("totalRooms"),
            campuses = root.stringList("campuses"),
            buildings = root.stringList("buildings"),
            totalSlots = root.int("totalSlots"),
        )
    }

    /** `GET /api/v1/campus/rooms`：按校区 / 教学楼 / 关键词检索教室。 */
    suspend fun searchRooms(
        termKey: String? = null,
        campus: String? = null,
        building: String? = null,
        keyword: String? = null,
        limit: Int = 100,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): List<CampusRoomSummary> = withContext(Dispatchers.IO) {
        val query = buildQuery(
            "termKey" to termKey,
            "campus" to campus,
            "building" to building,
            "keyword" to keyword,
            "limit" to limit.toString(),
        )
        val elements = getJsonElements("/api/v1/campus/rooms$query", originOverride, extraFallbacks)
        // 同源去重：不同校区可能同名教室、服务端也可能重复登记同一间教室。
        CampusListKeys.dedupeBy(
            items = elements.map { it.toRoomSummary() },
            keyOf = { it.stableKey },
            prefer = { it.slotCount },
        )
    }

    /** `GET /api/v1/campus/rooms/detail`：单间教室的完整排课占用。 */
    suspend fun fetchRoomDetail(
        roomName: String,
        termKey: String? = null,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): CampusRoomDetail = withContext(Dispatchers.IO) {
        if (roomName.isBlank()) throw CampusRemoteException("缺少教室名称，无法查询教室课表")
        val query = buildQuery("roomName" to roomName, "termKey" to termKey)
        val root = getJsonObject("/api/v1/campus/rooms/detail$query", originOverride, extraFallbacks)
        CampusRoomDetail(
            roomName = root.str("roomName")?.takeIf { it.isNotBlank() } ?: roomName,
            campus = root.str("campus").orEmpty(),
            building = root.str("building").orEmpty(),
            maxWeek = root.int("maxWeek"),
            slots = root.arrayObjects("slots").map { it.toRoomSlot() },
        )
    }

    /** `GET /api/v1/campus/forecast/targets`：前瞻课表的预测目标学期清单。 */
    suspend fun fetchForecastTargets(
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): List<CampusForecastTarget> = withContext(Dispatchers.IO) {
        val elements = getJsonElements("/api/v1/campus/forecast/targets", originOverride, extraFallbacks)
        elements.map { it.toForecastTarget() }
    }

    /** `GET /api/v1/campus/forecast/options`：指定预测目标学期下可选的学院 / 专业 / 年级。 */
    suspend fun fetchForecastOptions(
        termKey: String,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): List<CampusForecastOption> = withContext(Dispatchers.IO) {
        val query = buildQuery("termKey" to termKey)
        val elements = getJsonElements("/api/v1/campus/forecast/options$query", originOverride, extraFallbacks)
        elements.map { it.toForecastOption() }
    }

    /** `POST /api/v1/campus/forecast/compute`：按学院 / 专业 / 年级推算前瞻课表。 */
    suspend fun computeForecast(
        majorName: String,
        targetGrade: Int,
        collegeName: String? = null,
        gradeDelta: Int? = null,
        targetTermKey: String? = null,
        referenceTermKey: String? = null,
        originOverride: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): CampusForecastResult = withContext(Dispatchers.IO) {
        if (majorName.isBlank()) throw CampusRemoteException("请先选择专业，再推算前瞻课表")
        if (targetGrade <= 0) throw CampusRemoteException("请先选择自己的年级，再推算前瞻课表")
        val payload = buildJsonObject {
            if (!collegeName.isNullOrBlank()) put("collegeName", collegeName.trim())
            put("majorName", majorName.trim())
            put("targetGrade", targetGrade)
            if (gradeDelta != null) put("gradeDelta", gradeDelta)
            if (!targetTermKey.isNullOrBlank()) put("targetTermKey", targetTermKey.trim())
            if (!referenceTermKey.isNullOrBlank()) put("referenceTermKey", referenceTermKey.trim())
        }.toString()
        val root = executeJsonWithFailover(originOverride, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin/api/v1/campus/forecast/compute")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
        }.jsonObjectOrNull()
            ?: throw CampusRemoteException("前瞻课表服务返回了无法识别的数据，请稍后重试")
        CampusForecastResult(
            targetGrade = root.int("targetGrade"),
            referenceGrade = root.int("referenceGrade"),
            collegeName = root.str("collegeName").orEmpty(),
            majorName = root.str("majorName").orEmpty(),
            matchMode = root.str("matchMode").orEmpty(),
            referenceClasses = root.int("referenceClasses"),
            courses = root.arrayObjects("courses").map { it.toForecastCourse() },
            notice = root.str("notice").orEmpty(),
        )
    }

    // ---------------------------------------------------------------- 节点解析与故障转移

    /**
     * 当前使用的服务器域名：优先 [CloudAccountStore] 中配置的域名，缺省回落 kb.fjayson.com。
     */
    fun currentOrigin(): String {
        val raw = store.getConfig().normalizedOrigin
        return raw.ifBlank { CloudAccountConfig.DEFAULT_SERVER_ORIGIN }
    }

    /**
     * 解析有序候选节点：
     * 1. 主域名 `https://kb.fjayson.com` 优先，失败后切备用 `https://cdn-kb.fjayson.com`；
     * 2. 若配置的就是备用域名，则先试备用域名再由主域名兜底；
     * 3. 允许 HTTPS 自定义域名；明文 `http://127.0.0.1`、`http://localhost`、`http://10.0.2.2`
     *    仅在 `BuildConfig.DEBUG` 构建放行，Release 正式包一律要求 HTTPS；
     * 4. 最近 15 分钟内已切换到备用节点时，优先复用该节点，避免连续请求反复超时。
     */
    fun resolveCandidateOrigins(
        rawOrigin: String,
        extraFallbacks: List<String> = emptyList(),
        nowMillis: Long = System.currentTimeMillis(),
    ): List<String> {
        val primary = normalizeOrigin(rawOrigin)
        val ordered = LinkedHashSet<String>()
        when {
            primary.equals(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN, ignoreCase = true) -> {
                ordered.add(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN)
                ordered.add(CloudAccountConfig.DEFAULT_SERVER_ORIGIN)
            }
            primary.equals(CloudAccountConfig.DEFAULT_SERVER_ORIGIN, ignoreCase = true) -> {
                ordered.add(CloudAccountConfig.DEFAULT_SERVER_ORIGIN)
                ordered.add(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN)
            }
            else -> ordered.add(primary)
        }
        for (extra in extraFallbacks) {
            runCatching { normalizeOrigin(extra) }.getOrNull()?.let { ordered.add(it) }
        }
        val candidates = ordered.toList()
        val sticky = stickyRoute
        return if (sticky != null && nowMillis < sticky.expiresAtMs && sticky.origin in candidates) {
            listOf(sticky.origin) + candidates.filter { it != sticky.origin }
        } else {
            candidates
        }
    }

    /**
     * 校验并规范化域名：只允许 HTTPS。
     *
     * 唯一例外是明文 `http://` 回环 / 模拟器地址，且**仅 Debug 构建**放行
     * （与 [com.example.mobileschedule.data.cloud.CloudAccountClient.validateServerOrigin] 保持一致）：
     * Release 正式包一律强制 HTTPS，避免中间人篡改校园课表数据。
     */
    fun normalizeOrigin(rawOrigin: String): String {
        val trimmed = rawOrigin.trim().trimEnd('/')
        if (trimmed.isBlank()) throw CampusRemoteException("校园课表服务地址为空，请检查账号设置中的服务器域名")
        val uri = runCatching { URI(trimmed) }.getOrNull()
            ?: throw CampusRemoteException("校园课表服务地址格式无效：$trimmed")
        val scheme = uri.scheme?.lowercase()
            ?: throw CampusRemoteException("校园课表服务地址缺少协议：$trimmed")
        val host = uri.host?.lowercase()
            ?: throw CampusRemoteException("校园课表服务地址缺少域名：$trimmed")
        if (scheme != "https" && !(isLocalDebugHost(host) && scheme == "http")) {
            throw CampusRemoteException("校园课表服务必须使用 HTTPS 地址：$trimmed")
        }
        return trimmed
    }

    /** 明文回环地址只在 Debug 构建放行，Release 构建永远返回 false。 */
    private fun isLocalDebugHost(host: String): Boolean {
        if (!BuildConfig.DEBUG) return false
        return host == "localhost" || host == "127.0.0.1" || host == "::1" || host == "[::1]" || host == "10.0.2.2"
    }

    /** 清除故障转移粘滞状态（例如用户手动切换了服务器域名）。 */
    fun clearStickyRoute() {
        stickyRoute = null
    }

    // ---------------------------------------------------------------- 内部 HTTP 执行

    private suspend fun getJsonObject(
        path: String,
        originOverride: String?,
        extraFallbacks: List<String>,
    ): JsonObject {
        val element = executeJsonWithFailover(originOverride, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin$path")
                .header("Cache-Control", "no-store")
                .get()
                .build()
        }
        return element.jsonObjectOrNull()
            ?: throw CampusRemoteException("校园课表服务返回了无法识别的数据，请稍后重试")
    }

    private suspend fun getJsonElements(
        path: String,
        originOverride: String?,
        extraFallbacks: List<String>,
    ): List<JsonObject> {
        val element = executeJsonWithFailover(originOverride, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin$path")
                .header("Cache-Control", "no-store")
                .get()
                .build()
        }
        val array: JsonArray = when (element) {
            is JsonArray -> element
            is JsonObject -> {
                // 宽容解析：个别环境可能把数组包在 `items` / `data` / `list` 字段里
                val nested = element["items"] ?: element["data"] ?: element["list"]
                (nested as? JsonArray) ?: JsonArray(emptyList())
            }
            else -> JsonArray(emptyList())
        }
        return array.mapNotNull { it as? JsonObject }
    }

    private suspend fun executeJsonWithFailover(
        originOverride: String?,
        extraFallbacks: List<String>,
        requestFactory: (origin: String) -> Request,
    ): JsonElement {
        val rawOrigin = originOverride?.takeIf { it.isNotBlank() } ?: currentOrigin()
        val candidates = resolveCandidateOrigins(rawOrigin, extraFallbacks)
        if (candidates.isEmpty()) throw CampusRemoteException("校园课表服务地址无效，请检查服务器域名设置")
        var lastError: Exception? = null
        for ((index, origin) in candidates.withIndex()) {
            // 用户退出页面或切换到别的学期时立刻停止后续节点的尝试
            currentCoroutineContext().ensureActive()
            try {
                val element = parseJson(executeRaw(requestFactory(origin)))
                if (element == null) {
                    // 解析失败通常是 CDN 返回了截断 / 错误页，换个节点仍可能成功。
                    throw CampusRemoteException("校园课表服务返回了无效的 JSON 数据", retryable = true)
                }
                if (index > 0) rememberWorkingOrigin(origin)
                return element
            } catch (err: CampusRemoteException) {
                // 业务语义错误（404 未发布 / 401 / 403 等）换节点也不会改变结果：
                // 立即原样抛出，避免备用节点的连接超时把真正的原因覆盖成「网络不可达」。
                if (!err.retryable) throw err
                lastError = err
            } catch (err: IOException) {
                // 连接 / 读写失败属于节点级问题，可以继续尝试备用节点。
                lastError = CampusRemoteException("无法连接校园课表服务，请检查网络后重试", err, retryable = true)
            }
        }
        throw lastError ?: CampusRemoteException("校园课表服务暂时不可用，请稍后重试", retryable = true)
    }

    private fun rememberWorkingOrigin(origin: String) {
        stickyRoute = StickyRoute(origin = origin, expiresAtMs = System.currentTimeMillis() + STICKY_TTL_MS)
    }

    private fun parseJson(rawText: String): JsonElement? {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return null
        return runCatching { jsonParser.parseToJsonElement(trimmed) }.getOrNull()
    }

    /**
     * 执行请求：网关类错误视为可重试（触发故障转移），其余错误直接给出中文提示。
     *
     * 用 `enqueue` + `suspendCancellableCoroutine` 而不是阻塞式 `execute()`：
     * 前者在协程取消时会 `call.cancel()`，用户离开页面即可真正断开连接；
     * 阻塞式 `execute()` 只能等读超时（15s）结束，期间线程一直被占用。
     */
    private suspend fun executeRaw(request: Request): String = suspendCancellableCoroutine { cont ->
        val call = httpClient.newCall(request)
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isCancelled) return
                cont.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                response.use { res ->
                    val outcome = runCatching { buildRawResult(res) }
                    if (cont.isCancelled) return@use
                    outcome.fold(
                        onSuccess = { text -> cont.resume(text) },
                        onFailure = { error -> cont.resumeWithException(error) },
                    )
                }
            }
        })
    }

    /** 解析响应体；体积超过 [MAX_RESPONSE_BYTES]（8 MB）时直接失败，避免整段内容读进内存。 */
    private fun buildRawResult(res: Response): String {
        val rawText = readBodyLimited(res)
        val errorMessage = runCatching {
            jsonParser.parseToJsonElement(rawText).jsonObject["error"]?.jsonPrimitive?.contentOrNull
        }.getOrNull()
        if (res.code in RETRYABLE_GATEWAY_CODES) {
            // 网关类错误：交给上层继续尝试备用节点
            throw IOException("校园课表节点暂时不可用（HTTP ${res.code}）")
        }
        if (!res.isSuccessful) {
            val fallback = when (res.code) {
                404 -> "管理员尚未发布该项校园课表数据（HTTP 404）"
                401, 403 -> "校园课表接口未开放访问（HTTP ${res.code}）"
                408 -> "校园课表请求超时（HTTP 408），请稍后重试"
                429 -> "校园课表服务请求过于频繁（HTTP 429），请稍后重试"
                in 500..599 -> "校园课表服务异常（HTTP ${res.code}），请稍后重试"
                else -> "校园课表请求失败（HTTP ${res.code}）"
            }
            throw CampusRemoteException(
                message = errorMessage?.takeIf { it.isNotBlank() } ?: fallback,
                retryable = isRetryableStatusCode(res.code),
            )
        }
        if (rawText.isBlank()) {
            throw CampusRemoteException("校园课表服务返回了空响应，请稍后重试", retryable = true)
        }
        return rawText
    }

    /**
     * 状态码是否值得换备用节点重试。
     *
     * 只有节点级 / 限流 / 网关级错误才有意义（408 / 429 / 5xx 以及 CDN 自定义 52x）；
     * 404 未发布、401 / 403 权限、以及其余 4xx 业务错误换节点也不会变，
     * 必须视为终态，否则备用节点的连接超时会覆盖掉真正的原因。
     */
    private fun isRetryableStatusCode(code: Int): Boolean =
        code == 408 || code == 429 || code in 500..599 || code in RETRYABLE_GATEWAY_CODES

    /**
     * 读取响应体，超过 [MAX_RESPONSE_BYTES]（8 MB）立即中止。
     *
     * 只读接口的最大响应是全校空教室快照，正常在 2 MB 以内；不设上限时，
     * 一个异常或被劫持的域名可以返回几百 MB 让 App OOM。
     */
    private fun readBodyLimited(res: Response): String {
        val body = res.body ?: return ""
        val source = body.source()
        if (!source.request(MAX_RESPONSE_BYTES + 1L)) {
            return source.readUtf8()
        }
        val limitMb = MAX_RESPONSE_BYTES / (1024 * 1024)
        throw CampusRemoteException("校园课表服务返回的数据过大（超过 $limitMb MB），请稍后重试或联系管理员")
    }

    // ---------------------------------------------------------------- 宽容解析工具

    private fun buildQuery(vararg pairs: Pair<String, String?>): String {
        val parts = pairs.mapNotNull { (key, value) ->
            val normalized = value?.trim()
            if (normalized.isNullOrEmpty()) null else "$key=${URLEncoder.encode(normalized, "UTF-8")}"
        }
        return if (parts.isEmpty()) "" else "?" + parts.joinToString("&")
    }

    private fun encodePath(segment: String): String = URLEncoder.encode(segment.trim(), "UTF-8").replace("+", "%20")

    private fun JsonElement.jsonObjectOrNull(): JsonObject? = (this as? JsonObject)

    private fun JsonObject.primitive(key: String): JsonPrimitive? = (this[key] as? JsonPrimitive)

    private fun JsonObject.str(key: String): String? =
        primitive(key)?.takeIf { it.contentOrNull != "null" }?.contentOrNull

    private fun JsonObject.int(key: String): Int {
        val raw = str(key) ?: return 0
        return raw.toIntOrNull() ?: primitive(key)?.intOrNull ?: 0
    }

    private fun JsonObject.bool(key: String): Boolean = when (str(key)?.lowercase()) {
        "true", "1", "yes" -> true
        else -> false
    }

    private fun JsonObject.arrayObjects(key: String): List<JsonObject> =
        (this[key] as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()

    private fun JsonObject.stringList(key: String): List<String> =
        (this[key] as? JsonArray)?.mapNotNull { element ->
            (element as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        }.orEmpty()

    private fun JsonObject.intList(key: String): List<Int> =
        (this[key] as? JsonArray)?.mapNotNull { element ->
            val primitive = element as? JsonPrimitive ?: return@mapNotNull null
            primitive.contentOrNull?.toIntOrNull() ?: primitive.intOrNull
        }.orEmpty()

    private fun JsonObject.toTermInfo(): CampusTermInfo = CampusTermInfo(
        termKey = str("termKey").orEmpty(),
        yearStart = int("yearStart"),
        term = int("term"),
        termLabel = str("termLabel").orEmpty(),
        sourceName = str("sourceName").orEmpty(),
        totalClasses = int("totalClasses"),
        classesWithCourses = int("classesWithCourses"),
        colleges = stringList("colleges"),
        grades = stringList("grades"),
        totalRooms = int("totalRooms"),
        totalBuildings = int("totalBuildings"),
        savedAt = str("savedAt"),
        isActive = bool("isActive"),
    )

    private fun JsonObject.toClassArchiveItem(): CampusClassArchiveItem = CampusClassArchiveItem(
        key = str("key").orEmpty(),
        classId = str("classId").orEmpty(),
        className = str("className").orEmpty(),
        gradeId = str("gradeId").orEmpty(),
        collegeName = str("collegeName").orEmpty(),
        majorName = str("majorName").orEmpty(),
        campus = str("campus").orEmpty(),
        courseCount = int("courseCount"),
    )

    private fun JsonObject.toScheduleCourse(): CampusScheduleCourse = CampusScheduleCourse(
        id = str("id").orEmpty(),
        name = str("name").orEmpty(),
        teacher = str("teacher")?.takeIf { it.isNotBlank() },
        location = str("location")?.takeIf { it.isNotBlank() },
        dayOfWeek = int("dayOfWeek"),
        startSection = int("startSection"),
        endSection = int("endSection"),
        weeks = intList("weeks"),
    )

    private fun JsonObject.toRoomSummary(): CampusRoomSummary = CampusRoomSummary(
        roomName = str("roomName").orEmpty(),
        campus = str("campus").orEmpty(),
        building = str("building").orEmpty(),
        slotCount = int("slotCount"),
        courseCount = int("courseCount"),
        classCount = int("classCount"),
    )

    private fun JsonObject.toRoomSlot(): CampusRoomSlot = CampusRoomSlot(
        id = str("id").orEmpty(),
        courseName = str("courseName").orEmpty(),
        teacher = str("teacher")?.takeIf { it.isNotBlank() },
        dayOfWeek = int("dayOfWeek"),
        startSection = int("startSection"),
        endSection = int("endSection"),
        weeks = intList("weeks"),
        classNames = stringList("classNames"),
    )

    private fun JsonObject.toForecastTarget(): CampusForecastTarget = CampusForecastTarget(
        targetTermKey = str("targetTermKey").orEmpty(),
        targetYearStart = int("targetYearStart"),
        targetTerm = int("targetTerm"),
        targetTermLabel = str("targetTermLabel").orEmpty(),
        offsetSemesters = int("offsetSemesters"),
        defaultReferenceTermKey = str("defaultReferenceTermKey").orEmpty(),
        defaultReferenceTermLabel = str("defaultReferenceTermLabel").orEmpty(),
        defaultGradeDelta = int("defaultGradeDelta"),
        availableReferenceTerms = ((this["availableReferenceTerms"] as? JsonArray) ?: JsonArray(emptyList()))
            .mapNotNull { element ->
                (element as? JsonObject)?.let { reference ->
                    CampusForecastReferenceTerm(
                        termKey = reference.str("termKey").orEmpty(),
                        termLabel = reference.str("termLabel").orEmpty(),
                        gradeDelta = reference.int("gradeDelta"),
                    )
                }
            },
    )

    private fun JsonObject.toForecastOption(): CampusForecastOption = CampusForecastOption(
        collegeName = str("collegeName").orEmpty(),
        majorName = str("majorName").orEmpty(),
        availableGrades = intList("availableGrades"),
    )

    private fun JsonObject.toForecastCourse(): CampusForecastCourse {
        val arrangement = (this["arrangement"] as? JsonObject)?.let { node ->
            CampusForecastArrangement(
                name = node.str("name").orEmpty(),
                teacher = node.str("teacher")?.takeIf { it.isNotBlank() },
                location = node.str("location")?.takeIf { it.isNotBlank() },
                dayOfWeek = node.int("dayOfWeek"),
                startSection = node.int("startSection"),
                endSection = node.int("endSection"),
                weeks = node.intList("weeks"),
            )
        } ?: CampusForecastArrangement()
        return CampusForecastCourse(
            arrangement = arrangement,
            sourceClassNames = stringList("sourceClassNames"),
            matchedClassCount = int("matchedClassCount"),
            totalSiblingClasses = int("totalSiblingClasses"),
            isCommonRequired = bool("isCommonRequired"),
        )
    }

    companion object {
        private const val STICKY_TTL_MS = 15L * 60L * 1000L

        /** 单个响应体的读取上限：8 MB（全校空教室快照正常不超过 2 MB，留足冗余仍可挡住异常超大响应）。 */
        private const val MAX_RESPONSE_BYTES = 8L * 1024L * 1024L
        private val RETRYABLE_GATEWAY_CODES = setOf(502, 503, 504, 520, 521, 522, 523, 524, 525, 526)
    }
}
