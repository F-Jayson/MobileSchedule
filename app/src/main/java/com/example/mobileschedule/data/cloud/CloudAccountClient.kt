package com.example.mobileschedule.data.cloud

import com.example.mobileschedule.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class CloudAuthUnauthorizedException(message: String) : Exception(message)

/**
 * 云端快照版本冲突（HTTP 409）。
 *
 * 服务端要求推送携带 `baseRevision`，与云端当前 revision 不一致时拒绝覆盖，
 * 避免把其它设备的改动静默抹掉；调用方应重新拉取后再决定如何合并。
 */
class CloudSyncConflictException(
    message: String,
    val remoteRevision: Long,
    val code: String? = null,
) : Exception(message)

private class RetryableCloudGatewayException(
    val statusCode: Int,
    message: String,
) : IOException(message)

/** 粘滞路由快照：origin 与过期时间必须作为同一个不可变对象原子读写。 */
private data class StickyRoute(
    val origin: String,
    val expiresAtMs: Long,
)

/**
 * 与 [runCatching] 相同，但**不吞协程取消**。
 *
 * 协程被取消时 OkHttp / withContext 抛出的 [CancellationException] 若被 `runCatching`
 * 捕获并转换成 `Result.failure`，取消信号就丢失了：调用方会当成普通失败继续跑，
 * 快速退出页面时表现为「取消后仍在跑逻辑」。这里先重抛取消，再兜住真正错误。
 */
private inline fun <T> runCatchingCancellable(block: () -> T): Result<T> =
    try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        Result.failure(e)
    }

data class MobileLoginResult(
    val token: String,
    val expiresAt: Long,
    val user: CloudAccountUser,
)

data class CreatedShareKeyResult(
    val id: Long,
    val key: String,
    val label: String,
    val privacyMode: String,
    val expiresAt: Long,
)

data class RedeemedShareSlot(
    val courseName: String,
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
    val weeks: Set<Int>,
)

data class RedeemedShareScheduleResult(
    val ownerLabel: String,
    val semesterName: String,
    val privacyMode: String,
    val slots: List<RedeemedShareSlot>,
)

/**
 * 课表分享码创建结果（`SC-XXXX-XXXX-XXXX`，明文仅在创建响应中出现一次）。
 */
data class CreatedScheduleShareResult(
    val id: Long,
    val code: String,
    val codePreview: String,
    val label: String,
    val semesterName: String,
    val courseCount: Int,
    val maxUses: Int?,
    val usedCount: Int,
    val expiresAt: Long,
)

/** 自己创建的课表分享码概要（不含明文）。 */
data class ScheduleShareSummaryItem(
    val id: Long,
    val codePreview: String,
    val label: String,
    val semesterName: String,
    val courseCount: Int,
    val maxUses: Int?,
    val usedCount: Int,
    val expiresAt: Long,
    val revoked: Boolean,
    val createdAt: Long,
)

/** 兑换得到的单条课程安排。 */
data class RedeemedScheduleShareCourse(
    val name: String,
    val teacher: String?,
    val location: String?,
    val dayOfWeek: Int,
    val startSection: Int,
    val endSection: Int,
    val weeks: Set<Int>,
    val colorIndex: Int?,
)

/** 兑换结果：未登录访客也能拿到的完整课表快照。 */
data class RedeemedScheduleShareResult(
    val ownerLabel: String,
    val label: String,
    val semesterName: String,
    val firstWeekMonday: String,
    val totalWeeks: Int,
    val totalSections: Int,
    val sectionTimes: List<RedeemedSectionTime> = emptyList(),
    val courses: List<RedeemedScheduleShareCourse>,
    val createdAt: Long,
    val expiresAt: Long,
)

/** 分享快照中的单节时间（HH:mm）。 */
data class RedeemedSectionTime(
    val section: Int,
    val start: String,
    val end: String,
)

/**
 * 服务端公开校园快照清单（`GET /api/v1/campus/manifest` 的 `snapshot` 字段）。
 * 该接口公开只读，不需要 Authorization，未登录的离线用户也能同步管理员发布的最新空教室快照。
 */
data class RemoteCampusSnapshotManifest(
    val loaded: Boolean,
    val academicYear: String,
    val term: Int,
    val roomCount: Int,
    val sourceName: String?,
    val generatedAt: String?,
    val digest: String?,
)

@Singleton
class CloudAccountClient @Inject constructor() {

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private val probeClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .writeTimeout(3, TimeUnit.SECONDS)
        .build()

    private val jsonParser = Json { ignoreUnknownKeys = true }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    /**
     * 粘滞路由：最近一次成功响应的节点 + 其粘滞过期时间。
     * origin 与 expiresAt 合成单个不可变值对象并用单一 `@Volatile` 引用发布，
     * 避免并发读写读到「新 origin + 旧过期时间」的撕裂组合。
     */
    @Volatile
    private var stickyRoute: StickyRoute? = null

    fun validateServerOrigin(rawOrigin: String): String {
        val trimmed = rawOrigin.trim().trimEnd('/')
        val uri = runCatching { URI(trimmed) }.getOrNull()
            ?: throw IllegalArgumentException("服务器地址格式无效，请填写如 https://kb.fjayson.com")
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase() ?: throw IllegalArgumentException("服务器地址缺少域名")
        val isLocalDebug = BuildConfig.DEBUG && (host == "localhost" || host == "127.0.0.1" || host == "10.0.2.2")
        if (scheme != "https" && !(isLocalDebug && scheme == "http")) {
            throw IllegalArgumentException("云端同步服务器必须使用 HTTPS 地址")
        }
        return trimmed
    }

    /**
     * 解析有序候选节点列表：
     * - 始终优先尝试不带 cdn- 前缀的主域名（kb.fjayson.com），失败再尝试加速域名（cdn-kb.fjayson.com）；
     * - 若近期刚触发过故障切换（15 分钟粘性窗口内），优先走当前已验证可用的节点避免重复等待超时，
     *   窗口过期后自动恢复主域名优先。
     */
    fun resolveCandidateOrigins(
        rawOrigin: String,
        extraFallbacks: List<String> = emptyList(),
        nowMillis: Long = System.currentTimeMillis(),
    ): List<String> {
        val primary = validateServerOrigin(rawOrigin)
        val baseList = LinkedHashSet<String>()
        if (primary.equals(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN, ignoreCase = true)) {
            baseList.add(CloudAccountConfig.DEFAULT_SERVER_ORIGIN)
            baseList.add(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN)
        } else {
            baseList.add(primary)
            if (primary.equals(CloudAccountConfig.DEFAULT_SERVER_ORIGIN, ignoreCase = true)) {
                baseList.add(CloudAccountConfig.DEFAULT_FALLBACK_SERVER_ORIGIN)
            }
        }
        for (extra in extraFallbacks) {
            runCatching { validateServerOrigin(extra) }.getOrNull()?.let { baseList.add(it) }
        }
        val candidates = baseList.toList()
        val currentSticky = stickyRoute
        if (currentSticky != null && nowMillis < currentSticky.expiresAtMs && currentSticky.origin in candidates) {
            return listOf(currentSticky.origin) + candidates.filter { it != currentSticky.origin }
        }
        return candidates
    }

    fun clearStickyRoute() {
        stickyRoute = null
    }

    private fun stickyOriginOrNull(): String? = stickyRoute?.origin

    fun currentActiveOrigin(rawOrigin: String): String {
        val candidates = resolveCandidateOrigins(rawOrigin)
        return candidates.firstOrNull() ?: rawOrigin.trim().trimEnd('/')
    }

    fun buildMobileOidcStartUrl(
        rawOrigin: String,
        codeChallenge: String,
        authChannel: String? = null,
    ): String {
        val origin = validateServerOrigin(rawOrigin)
        val encodedChallenge = URLEncoder.encode(codeChallenge, "UTF-8")
        val authQuery = if (authChannel == "cdn" || authChannel == "fallback") "&auth=cdn" else ""
        return "$origin/api/auth/oidc/start?mode=mobile&code_challenge=$encodedChallenge$authQuery"
    }

    /**
     * 登录前双路短超时探活：
     * 1) 优先探测不带 cdn- 前缀的 kb.fjayson.com，不可达再试 cdn-kb.fjayson.com；
     * 2) 优先探测不带 cdn- 前缀的 auth.fjayson.com，不可达再携带 auth=cdn 走 cdn-auth.fjayson.com。
     */
    suspend fun resolveMobileOidcStartUrl(
        rawOrigin: String,
        codeChallenge: String,
    ): String = withContext(Dispatchers.IO) {
        val candidates = resolveCandidateOrigins(rawOrigin)
        val workingOrigin = resolveReachableOriginFrom(candidates) ?: candidates.first()
        if (workingOrigin != candidates.first()) {
            rememberWorkingOrigin(workingOrigin)
        }
        val authChannel = resolveBestAuthChannel()
        buildMobileOidcStartUrl(workingOrigin, codeChallenge, authChannel)
    }

    suspend fun resolveReachableWebOrigin(rawOrigin: String): String = withContext(Dispatchers.IO) {
        val candidates = resolveCandidateOrigins(rawOrigin)
        resolveReachableOriginFrom(candidates) ?: candidates.first()
    }

    private suspend fun resolveReachableOriginFrom(candidates: List<String>): String? {
        if (candidates.size <= 1) return candidates.firstOrNull()
        for (origin in candidates) {
            if (probeUrlOk("$origin/api/health")) {
                return origin
            }
        }
        return null
    }

    private suspend fun resolveBestAuthChannel(): String {
        val primaryDiscovery = "${CloudAccountConfig.DEFAULT_AUTH_ISSUER}/.well-known/openid-configuration"
        if (probeUrlOk(primaryDiscovery)) {
            return "primary"
        }
        val fallbackDiscovery = "${CloudAccountConfig.DEFAULT_FALLBACK_AUTH_ISSUER}/.well-known/openid-configuration"
        if (probeUrlOk(fallbackDiscovery)) {
            return "cdn"
        }
        return "primary"
    }

    /** 短超时探活：同样走可取消的 enqueue，3 秒超时不会把 IO 线程钉死。 */
    private suspend fun probeUrlOk(url: String): Boolean {
        val req = Request.Builder()
            .url(url)
            .header("Cache-Control", "no-store")
            .get()
            .build()
        return try {
            executeSuspend(req, probeClient).use { it.isSuccessful }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            false
        }
    }

    private fun rememberWorkingOrigin(origin: String) {
        stickyRoute = StickyRoute(
            origin = origin,
            expiresAtMs = System.currentTimeMillis() + STICKY_FALLBACK_TTL_MS,
        )
    }

    suspend fun exchangeMobileTicket(
        rawOrigin: String,
        ticket: String,
        codeVerifier: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<MobileLoginResult> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val body = buildJsonObject {
                put("ticket", ticket)
                put("codeVerifier", codeVerifier)
            }.toString()
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/auth/mobile/exchange")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
            }
            parseLoginResult(root)
        }
    }

    suspend fun logout(rawOrigin: String, token: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val candidates = resolveCandidateOrigins(rawOrigin)
            for (origin in candidates) {
                val req = Request.Builder()
                    .url("$origin/api/auth/logout")
                    .header("Authorization", "Bearer $token")
                    .post("{}".toRequestBody(jsonMediaType))
                    .build()
                // 逐个节点尝试，任意节点返回非 5xx 即视为登出成功；协程取消时立即断开连接。
                val ok = try {
                    executeSuspend(req).use { it.code < 500 }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: IOException) {
                    false
                }
                if (ok) break
            }
        }
    }

    suspend fun getSyncMeta(
        rawOrigin: String,
        token: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/sync/meta")
                    .header("Authorization", "Bearer $token")
                    .get()
                    .build()
            }
            parseSyncMeta(root)
        }
    }

    suspend fun pullSnapshot(
        rawOrigin: String,
        token: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<JsonObject> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/sync/snapshot")
                    .header("Authorization", "Bearer $token")
                    .get()
                    .build()
            }
        }
    }

    suspend fun pushSnapshot(
        rawOrigin: String,
        token: String,
        payloadJson: String,
        baseRevision: Long? = null,
        extraFallbacks: List<String> = emptyList(),
    ): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val body = withBaseRevision(payloadJson, baseRevision)
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/sync/snapshot")
                    .header("Authorization", "Bearer $token")
                    .put(body.toRequestBody(jsonMediaType))
                    .build()
            }
            parseSyncMeta(root)
        }
    }

    /**
     * 更新云端同步方向（PUT /api/v1/sync/settings），走主备域名自动故障转移。
     *
     * 服务端会把方向持久化到该用户工作区，手机端其它设备下次同步即可感知。
     */
    suspend fun updateSyncMode(
        rawOrigin: String,
        token: String,
        syncMode: CloudSyncMode,
        extraFallbacks: List<String> = emptyList(),
    ): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val body = buildJsonObject {
                put("syncMode", syncMode.wireValue)
            }.toString()
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/sync/settings")
                    .header("Authorization", "Bearer $token")
                    .put(body.toRequestBody(jsonMediaType))
                    .build()
            }
            parseSyncMeta(root)
        }
    }

    suspend fun createShareKey(
        rawOrigin: String,
        token: String,
        ttlMinutes: Int = 60,
        privacyMode: String = "BUSY_ONLY",
        maxUses: Int? = 5,
        label: String? = null,
        extraFallbacks: List<String> = emptyList(),
    ): Result<CreatedShareKeyResult> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val body = buildJsonObject {
                if (!label.isNullOrBlank()) put("label", label.trim())
                put("ttlMinutes", ttlMinutes)
                put("privacyMode", privacyMode)
                if (maxUses != null) put("maxUses", maxUses)
            }.toString()
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/share-keys")
                    .header("Authorization", "Bearer $token")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
            }
            CreatedShareKeyResult(
                id = root["id"]?.jsonPrimitive?.longOrNull ?: 0L,
                key = root["key"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                    ?: throw IllegalStateException("服务器未返回限时比对密钥"),
                label = root["label"]?.jsonPrimitive?.contentOrNull ?: "我",
                privacyMode = root["privacyMode"]?.jsonPrimitive?.contentOrNull ?: "BUSY_ONLY",
                expiresAt = root["expiresAt"]?.jsonPrimitive?.longOrNull ?: 0L,
            )
        }
    }

    suspend fun revokeShareKey(
        rawOrigin: String,
        token: String,
        shareKeyId: Long,
        extraFallbacks: List<String> = emptyList(),
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/share-keys/$shareKeyId")
                    .header("Authorization", "Bearer $token")
                    .delete()
                    .build()
            }
            Unit
        }
    }

    suspend fun redeemShareKey(
        rawOrigin: String,
        key: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<RedeemedShareScheduleResult> = withContext(Dispatchers.IO) {
        runCatchingCancellable {
            val body = buildJsonObject { put("key", key.trim()) }.toString()
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/compare/redeem")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
            }
            parseRedeemedShareSchedule(root)
        }
    }

    /**
     * 解析比对密钥兑换结果。
     *
     * 元素级容错 + 外层中文报错：
     * - 非对象元素（`null` / 字符串 / 数字）直接跳过，一条脏数据不能炸掉整个兑换；
     * - 字段类型不符 / 结构被截断时统一抛清晰中文，不把序列化库的英文异常甩给 UI。
     */
    private fun parseRedeemedShareSchedule(root: JsonObject): RedeemedShareScheduleResult {
        val ownerLabel = root["ownerLabel"]?.jsonPrimitive?.contentOrNull ?: "同学"
        val semesterName = root["semesterName"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val privacyMode = root["privacyMode"]?.jsonPrimitive?.contentOrNull ?: "BUSY_ONLY"
        val slots = try {
            root["arrangements"]?.jsonArray.orEmpty().mapNotNull { elem ->
                val obj = runCatching { elem.jsonObject }.getOrNull() ?: return@mapNotNull null
                val name = obj["name"]?.jsonPrimitive?.contentOrNull ?: "已排课"
                val day = obj["dayOfWeek"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
                val start = obj["startSection"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
                val end = obj["endSection"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
                val weeks = obj["weeks"]?.jsonArray.orEmpty()
                    .mapNotNull { it.jsonPrimitive.intOrNull }
                    .toSet()
                if (day in 1..7 && start >= 1 && end >= start && weeks.isNotEmpty()) {
                    RedeemedShareSlot(name, day, start, end, weeks)
                } else {
                    null
                }
            }
        } catch (e: IllegalArgumentException) {
            throw IllegalStateException("服务器返回的比对结果无法识别（课程安排格式异常），请稍后重试")
        } catch (e: kotlinx.serialization.SerializationException) {
            throw IllegalStateException("服务器返回的比对结果无法识别（数据格式异常），请稍后重试")
        }
        return RedeemedShareScheduleResult(
            ownerLabel = ownerLabel,
            semesterName = semesterName,
            privacyMode = privacyMode,
            slots = slots,
        )
    }

    // ==================== 课表分享码（SC-XXXX-XXXX-XXXX） ====================

    /**
     * 兑换课表分享码 —— **无需登录**，未安装账号的访客也能导入同学分享的课表。
     * 与比对密钥一致，走 kb → cdn-kb 主备域名自动故障转移。
     */
    suspend fun redeemScheduleShareCode(
        rawOrigin: String,
        code: String,
        extraFallbacks: List<String> = emptyList(),
    ): RedeemedScheduleShareResult = withContext(Dispatchers.IO) {
        val body = buildJsonObject { put("code", code.trim()) }.toString()
        val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin/api/v1/schedule-shares/redeem")
                .header("Cache-Control", "no-store")
                .post(body.toRequestBody(jsonMediaType))
                .build()
        }
        val courses = root["courses"]?.jsonArray.orEmpty().mapNotNull { elem ->
            val obj = runCatching { elem.jsonObject }.getOrNull() ?: return@mapNotNull null
            val name = obj["name"]?.jsonPrimitive?.contentOrNull?.trim()
                ?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val day = obj["dayOfWeek"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val start = obj["startSection"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val end = obj["endSection"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val weeks = obj["weeks"]?.jsonArray.orEmpty()
                .mapNotNull { it.jsonPrimitive.intOrNull }
                .toSet()
            if (day !in 1..7 || start < 1 || end < start || weeks.isEmpty()) {
                return@mapNotNull null
            }
            RedeemedScheduleShareCourse(
                name = name,
                teacher = obj["teacher"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                location = obj["location"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                dayOfWeek = day,
                startSection = start,
                endSection = end,
                weeks = weeks,
                colorIndex = obj["colorIndex"]?.jsonPrimitive?.intOrNull,
            )
        }
        if (courses.isEmpty()) {
            throw IllegalStateException("该分享码对应的课表暂无可用课程")
        }
        val sectionTimes = root["sectionTimes"]?.jsonArray.orEmpty().mapNotNull { elem ->
            val obj = runCatching { elem.jsonObject }.getOrNull() ?: return@mapNotNull null
            val section = obj["section"]?.jsonPrimitive?.intOrNull ?: return@mapNotNull null
            val start = obj["start"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val end = obj["end"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            RedeemedSectionTime(section, start, end)
        }
        RedeemedScheduleShareResult(
            ownerLabel = root["ownerLabel"]?.jsonPrimitive?.contentOrNull ?: "同学",
            label = root["label"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            semesterName = root["semesterName"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            firstWeekMonday = root["firstWeekMonday"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            totalWeeks = root["totalWeeks"]?.jsonPrimitive?.intOrNull ?: 0,
            totalSections = root["totalSections"]?.jsonPrimitive?.intOrNull ?: 0,
            sectionTimes = sectionTimes,
            courses = courses,
            createdAt = root["createdAt"]?.jsonPrimitive?.longOrNull ?: 0L,
            expiresAt = root["expiresAt"]?.jsonPrimitive?.longOrNull ?: 0L,
        )
    }

    /**
     * 生成课表分享码（需要登录）。[snapshotJson] 为本地打包的完整课表快照，
     * 服务端会再次校验并仅存储哈希 + 脱敏预览。
     */
    suspend fun createScheduleShareCode(
        rawOrigin: String,
        token: String,
        label: String?,
        ttlMinutes: Int,
        maxUses: Int?,
        snapshotJson: JsonObject,
        extraFallbacks: List<String> = emptyList(),
    ): CreatedScheduleShareResult = withContext(Dispatchers.IO) {
        val body = buildJsonObject {
            if (!label.isNullOrBlank()) put("label", label.trim())
            put("ttlMinutes", ttlMinutes)
            if (maxUses != null) put("maxUses", maxUses)
            put("snapshot", snapshotJson)
        }.toString()
        val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin/api/v1/schedule-shares")
                .header("Authorization", "Bearer $token")
                .post(body.toRequestBody(jsonMediaType))
                .build()
        }
        CreatedScheduleShareResult(
            id = root["id"]?.jsonPrimitive?.longOrNull ?: 0L,
            code = root["code"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: throw IllegalStateException("服务器未返回课表分享码"),
            codePreview = root["codePreview"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            label = root["label"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            semesterName = root["semesterName"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            courseCount = root["courseCount"]?.jsonPrimitive?.intOrNull ?: 0,
            maxUses = root["maxUses"]?.jsonPrimitive?.intOrNull,
            usedCount = root["usedCount"]?.jsonPrimitive?.intOrNull ?: 0,
            expiresAt = root["expiresAt"]?.jsonPrimitive?.longOrNull ?: 0L,
        )
    }

    /** 查看自己创建过的课表分享码（仅脱敏预览）。 */
    suspend fun listScheduleShareCodes(
        rawOrigin: String,
        token: String,
        extraFallbacks: List<String> = emptyList(),
    ): List<ScheduleShareSummaryItem> = withContext(Dispatchers.IO) {
        val root = executeTextWithFailover(rawOrigin, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin/api/v1/schedule-shares")
                .header("Authorization", "Bearer $token")
                .header("Cache-Control", "no-store")
                .get()
                .build()
        }
        // 畸形 JSON（HTML 错误页 / 被截断的响应 / 网关占位内容）必须显式失败：
        // 静默返回空列表会让用户误以为「自己没创建过分享码」。
        val array = runCatching { jsonParser.parseToJsonElement(root).jsonArray }.getOrNull()
            ?: throw IllegalStateException("服务器返回了无效的分享码列表")
        array.mapNotNull { elem ->
            val obj = runCatching { elem.jsonObject }.getOrNull() ?: return@mapNotNull null
            ScheduleShareSummaryItem(
                id = obj["id"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null,
                codePreview = obj["codePreview"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                label = obj["label"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                semesterName = obj["semesterName"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                courseCount = obj["courseCount"]?.jsonPrimitive?.intOrNull ?: 0,
                maxUses = obj["maxUses"]?.jsonPrimitive?.intOrNull,
                usedCount = obj["usedCount"]?.jsonPrimitive?.intOrNull ?: 0,
                expiresAt = obj["expiresAt"]?.jsonPrimitive?.longOrNull ?: 0L,
                revoked = obj["revoked"]?.jsonPrimitive?.contentOrNull == "true",
                createdAt = obj["createdAt"]?.jsonPrimitive?.longOrNull ?: 0L,
            )
        }
    }

    /** 立即作废自己的某个课表分享码。 */
    suspend fun revokeScheduleShareCode(
        rawOrigin: String,
        token: String,
        shareId: Long,
        extraFallbacks: List<String> = emptyList(),
    ): Unit = withContext(Dispatchers.IO) {
        executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
            Request.Builder()
                .url("$origin/api/v1/schedule-shares/$shareId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
        }
        Unit
    }

    /**
     * 拉取公开的校园快照清单（无需登录）。
     * 走 kb.fjayson.com 主域名优先、cdn-kb.fjayson.com 备用域名的自动故障转移。
     */
    suspend fun fetchCampusSnapshotManifest(rawOrigin: String): RemoteCampusSnapshotManifest =
        withContext(Dispatchers.IO) {
            val root = executeJsonWithFailover(rawOrigin) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/campus/manifest")
                    .header("Cache-Control", "no-store")
                    .get()
                    .build()
            }
            parseCampusSnapshotManifest(root["snapshot"] as? JsonObject)
        }

    /**
     * 拉取公开的完整校园快照 JSON（无需登录）。服务端未发布时返回 `null` 字面量，这里统一转成 null。
     * 同样走主域名优先、cdn 备用的故障转移。
     */
    suspend fun fetchCampusSnapshotRawJson(rawOrigin: String): String? = withContext(Dispatchers.IO) {
        val raw = executeTextWithFailover(rawOrigin) { origin ->
            Request.Builder()
                .url("$origin/api/v1/campus/snapshot")
                .header("Cache-Control", "no-store")
                .get()
                .build()
        }.trim()
        if (raw.isEmpty() || raw == "null") null else raw
    }

    private fun parseCampusSnapshotManifest(element: JsonObject?): RemoteCampusSnapshotManifest {
        if (element == null) return EMPTY_CAMPUS_MANIFEST
        return RemoteCampusSnapshotManifest(
            loaded = element["loaded"]?.jsonPrimitive?.contentOrNull == "true",
            academicYear = element["academicYear"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            term = element["term"]?.jsonPrimitive?.intOrNull ?: 0,
            roomCount = element["roomCount"]?.jsonPrimitive?.intOrNull ?: 0,
            sourceName = element["sourceName"]?.jsonPrimitive?.contentOrNull,
            generatedAt = element["generatedAt"]?.jsonPrimitive?.contentOrNull,
            digest = element["digest"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
        )
    }

    private suspend fun executeJsonWithFailover(
        rawOrigin: String,
        extraFallbacks: List<String> = emptyList(),
        requestFactory: (origin: String) -> Request,
    ): JsonObject {
        val candidates = resolveCandidateOrigins(rawOrigin, extraFallbacks)
        var lastRetryableError: Exception? = null
        for ((index, origin) in candidates.withIndex()) {
            try {
                val result = executeJsonRequest(requestFactory(origin))
                if (index > 0) {
                    // 故障切换到备用线路成功后短暂粘滞，避免连续请求反复等待超时
                    rememberWorkingOrigin(origin)
                } else if (origin == CloudAccountConfig.DEFAULT_SERVER_ORIGIN &&
                    stickyOriginOrNull() != null &&
                    stickyOriginOrNull() != origin
                ) {
                    clearStickyRoute()
                }
                return result
            } catch (err: CancellationException) {
                throw err
            } catch (err: IOException) {
                lastRetryableError = err
                if (stickyOriginOrNull() == origin) {
                    clearStickyRoute()
                }
            }
        }
        throw lastRetryableError ?: IOException("云端服务暂不可达，请检查网络后重试")
    }

    /** 与 [executeJsonWithFailover] 相同的故障转移策略，但返回原始响应文本（用于快照等非对象 JSON）。 */
    private suspend fun executeTextWithFailover(
        rawOrigin: String,
        extraFallbacks: List<String> = emptyList(),
        requestFactory: (origin: String) -> Request,
    ): String {
        val candidates = resolveCandidateOrigins(rawOrigin, extraFallbacks)
        var lastRetryableError: Exception? = null
        for ((index, origin) in candidates.withIndex()) {
            try {
                val result = executeRawRequest(requestFactory(origin))
                if (index > 0) {
                    rememberWorkingOrigin(origin)
                } else if (origin == CloudAccountConfig.DEFAULT_SERVER_ORIGIN &&
                    stickyOriginOrNull() != null &&
                    stickyOriginOrNull() != origin
                ) {
                    clearStickyRoute()
                }
                return result
            } catch (err: CancellationException) {
                throw err
            } catch (err: IOException) {
                lastRetryableError = err
                if (stickyOriginOrNull() == origin) {
                    clearStickyRoute()
                }
            }
        }
        throw lastRetryableError ?: IOException("云端服务暂不可达，请检查网络后重试")
    }

    /** 把 `baseRevision` 注入快照载荷；显式参数优先于载荷里已有的同名字段。 */
    private fun withBaseRevision(payloadJson: String, baseRevision: Long?): String {
        if (baseRevision == null) return payloadJson
        val obj = runCatching { jsonParser.parseToJsonElement(payloadJson).jsonObject }.getOrNull()
            ?: return payloadJson
        val merged = buildJsonObject {
            obj.forEach { (key, value) ->
                if (key != "baseRevision") put(key, value)
            }
            put("baseRevision", baseRevision)
        }
        return merged.toString()
    }

    private suspend fun executeJsonRequest(request: Request): JsonObject {
        val rawText = executeRawRequest(request)
        val parsed = runCatching { jsonParser.parseToJsonElement(rawText).jsonObject }.getOrNull()
        return parsed ?: throw IllegalStateException("服务器返回了无效的 JSON 响应")
    }

    /**
     * 执行请求并按状态码抛出统一的异常语义，返回成功响应的原始文本。
     *
     * 用 `enqueue` + `suspendCancellableCoroutine` 而不是阻塞式 `execute()`：
     * 前者在协程取消时会 `call.cancel()`，用户离开页面即可真正断开连接；
     * 阻塞式 `execute()` 只能等读超时（20s）结束，期间线程一直被占用。
     *
     * 响应体一律经过 [readBodyLimited] 的流式限长读取，避免异常 / 被劫持的服务器
     * 返回超大响应把整段内容读进内存导致 OOM。
     */
    private suspend fun executeRawRequest(request: Request): String {
        val response = executeSuspend(request, httpClient)
        response.use { res ->
            val rawText = readBodyLimited(res)
            val parsed = runCatching { jsonParser.parseToJsonElement(rawText).jsonObject }.getOrNull()
            if (res.code == 401) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull ?: "登录状态已失效，请重新登录"
                throw CloudAuthUnauthorizedException(msg)
            }
            if (res.code == 409) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端课表已在其它设备更新，本次上传已取消，请刷新后重试"
                val code = parsed?.get("code")?.jsonPrimitive?.contentOrNull
                val remoteRevision = parsed?.get("meta")
                    ?.jsonObject
                    ?.get("revision")
                    ?.jsonPrimitive
                    ?.longOrNull ?: 0L
                throw CloudSyncConflictException(msg, remoteRevision, code)
            }
            if (res.code in RETRYABLE_GATEWAY_CODES) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端节点暂时不可用（HTTP ${res.code}）"
                throw RetryableCloudGatewayException(res.code, msg)
            }
            if (!res.isSuccessful) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端请求失败（HTTP ${res.code}）"
                throw IllegalStateException(msg)
            }
            if (rawText.isBlank()) throw IllegalStateException("服务器返回了空响应")
            return rawText
        }
    }

    /**
     * 可取消地执行一个请求并返回响应（调用方负责 `use { }` 关闭）。
     *
     * 协程取消时立刻 `call.cancel()`，不让读超时把线程钉死。
     */
    private suspend fun executeSuspend(
        request: Request,
        client: OkHttpClient = httpClient,
    ): Response = suspendCancellableCoroutine { cont ->
        val call = client.newCall(request)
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
     * 读取响应体，超过 [MAX_RESPONSE_BYTES]（8 MB）立即中止。
     *
     * 服务端正常响应都在 2 MB 以内（最大的是完整校园快照）；不设上限时，
     * 一个异常或被劫持的域名可以返回几百 MB 让 App OOM。
     */
    private fun readBodyLimited(res: Response): String {
        val body = res.body ?: return ""
        val source = body.source()
        if (!source.request(MAX_RESPONSE_BYTES + 1L)) {
            return source.readUtf8()
        }
        val limitMb = MAX_RESPONSE_BYTES / (1024 * 1024)
        throw IllegalStateException("服务器返回的数据过大（超过 $limitMb MB），请稍后重试或联系管理员")
    }

    private fun parseLoginResult(root: JsonObject): MobileLoginResult {
        val token = root["token"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("服务器未返回会话凭证")
        val expiresAt = root["expiresAt"]?.jsonPrimitive?.longOrNull ?: 0L
        val userObj = root["user"]?.jsonObject ?: throw IllegalStateException("服务器未返回用户信息")
        val user = CloudAccountUser(
            id = userObj["id"]?.jsonPrimitive?.longOrNull ?: 0L,
            issuer = userObj["issuer"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            subject = userObj["subject"]?.jsonPrimitive?.contentOrNull.orEmpty(),
            nickname = userObj["nickname"]?.jsonPrimitive?.contentOrNull ?: "统一账号用户",
            email = userObj["email"]?.jsonPrimitive?.contentOrNull,
            role = userObj["role"]?.jsonPrimitive?.contentOrNull ?: "user",
        )
        return MobileLoginResult(token = token, expiresAt = expiresAt, user = user)
    }

    private fun parseSyncMeta(root: JsonObject): CloudSyncMeta = CloudSyncMeta(
        revision = root["revision"]?.jsonPrimitive?.longOrNull ?: 0L,
        updatedAt = root["updatedAt"]?.jsonPrimitive?.longOrNull ?: 0L,
        updatedBy = root["updatedBy"]?.jsonPrimitive?.contentOrNull.orEmpty(),
        contentHash = root["contentHash"]?.jsonPrimitive?.contentOrNull.orEmpty(),
        semesterCount = root["semesterCount"]?.jsonPrimitive?.intOrNull ?: 0,
        totalCourses = root["totalCourses"]?.jsonPrimitive?.intOrNull ?: 0,
        syncMode = CloudSyncMode.fromWire(root["syncMode"]?.jsonPrimitive?.contentOrNull),
    )

    companion object {
        private const val STICKY_FALLBACK_TTL_MS = 15L * 60L * 1000L
        private val RETRYABLE_GATEWAY_CODES = setOf(502, 503, 504, 520, 521, 522, 523, 524, 525, 526)

        /** 单个响应体的读取上限：8 MB（服务端正常响应均在 2 MB 以内）。 */
        private const val MAX_RESPONSE_BYTES = 8L * 1024L * 1024L

        val EMPTY_CAMPUS_MANIFEST = RemoteCampusSnapshotManifest(
            loaded = false,
            academicYear = "",
            term = 0,
            roomCount = 0,
            sourceName = null,
            generatedAt = null,
            digest = null,
        )
    }
}
