package com.example.mobileschedule.data.cloud

import com.example.mobileschedule.BuildConfig
import kotlinx.coroutines.Dispatchers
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
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

class CloudAuthUnauthorizedException(message: String) : Exception(message)

private class RetryableCloudGatewayException(
    val statusCode: Int,
    message: String,
) : IOException(message)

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

    @Volatile
    private var stickyOrigin: String? = null

    @Volatile
    private var stickyExpiresAt: Long = 0L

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
        val currentSticky = stickyOrigin
        if (currentSticky != null && nowMillis < stickyExpiresAt && currentSticky in candidates) {
            return listOf(currentSticky) + candidates.filter { it != currentSticky }
        }
        return candidates
    }

    fun clearStickyRoute() {
        stickyOrigin = null
        stickyExpiresAt = 0L
    }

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

    private fun resolveReachableOriginFrom(candidates: List<String>): String? {
        if (candidates.size <= 1) return candidates.firstOrNull()
        for (origin in candidates) {
            if (probeUrlOk("$origin/api/health")) {
                return origin
            }
        }
        return null
    }

    private fun resolveBestAuthChannel(): String {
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

    private fun probeUrlOk(url: String): Boolean {
        val req = Request.Builder()
            .url(url)
            .header("Cache-Control", "no-store")
            .get()
            .build()
        return runCatching {
            probeClient.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    private fun rememberWorkingOrigin(origin: String) {
        stickyOrigin = origin
        stickyExpiresAt = System.currentTimeMillis() + STICKY_FALLBACK_TTL_MS
    }

    suspend fun exchangeMobileTicket(
        rawOrigin: String,
        ticket: String,
        codeVerifier: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<MobileLoginResult> = withContext(Dispatchers.IO) {
        runCatching {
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

    suspend fun devLogin(
        rawOrigin: String,
        nickname: String = "手机测试账号",
        email: String = "student@fjayson.com",
    ): Result<MobileLoginResult> = withContext(Dispatchers.IO) {
        runCatching {
            val body = buildJsonObject {
                put("subject", "dev-android-user")
                put("nickname", nickname)
                put("email", email)
                put("role", "user")
            }.toString()
            val root = executeJsonWithFailover(rawOrigin) { origin ->
                Request.Builder()
                    .url("$origin/api/auth/dev-login")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
            }
            parseLoginResult(root)
        }
    }

    suspend fun logout(rawOrigin: String, token: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val candidates = resolveCandidateOrigins(rawOrigin)
            for (origin in candidates) {
                val req = Request.Builder()
                    .url("$origin/api/auth/logout")
                    .header("Authorization", "Bearer $token")
                    .post("{}".toRequestBody(jsonMediaType))
                    .build()
                val ok = runCatching { httpClient.newCall(req).execute().use { it.code < 500 } }.getOrDefault(false)
                if (ok) break
            }
        }
    }

    suspend fun getSyncMeta(
        rawOrigin: String,
        token: String,
        extraFallbacks: List<String> = emptyList(),
    ): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatching {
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
        runCatching {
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
        extraFallbacks: List<String> = emptyList(),
    ): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatching {
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/sync/snapshot")
                    .header("Authorization", "Bearer $token")
                    .put(payloadJson.toRequestBody(jsonMediaType))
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
        runCatching {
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
        runCatching {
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
        runCatching {
            val body = buildJsonObject { put("key", key.trim()) }.toString()
            val root = executeJsonWithFailover(rawOrigin, extraFallbacks) { origin ->
                Request.Builder()
                    .url("$origin/api/v1/compare/redeem")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
            }
            val ownerLabel = root["ownerLabel"]?.jsonPrimitive?.contentOrNull ?: "同学"
            val semesterName = root["semesterName"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val privacyMode = root["privacyMode"]?.jsonPrimitive?.contentOrNull ?: "BUSY_ONLY"
            val slots = root["arrangements"]?.jsonArray.orEmpty().mapNotNull { elem ->
                val obj = elem.jsonObject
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
            RedeemedShareScheduleResult(
                ownerLabel = ownerLabel,
                semesterName = semesterName,
                privacyMode = privacyMode,
                slots = slots,
            )
        }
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

    private fun executeJsonWithFailover(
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
                } else if (origin == CloudAccountConfig.DEFAULT_SERVER_ORIGIN && stickyOrigin != null && stickyOrigin != origin) {
                    clearStickyRoute()
                }
                return result
            } catch (err: IOException) {
                lastRetryableError = err
                if (stickyOrigin == origin) {
                    clearStickyRoute()
                }
            }
        }
        throw lastRetryableError ?: IOException("云端服务暂不可达，请检查网络后重试")
    }

    /** 与 [executeJsonWithFailover] 相同的故障转移策略，但返回原始响应文本（用于快照等非对象 JSON）。 */
    private fun executeTextWithFailover(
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
                } else if (origin == CloudAccountConfig.DEFAULT_SERVER_ORIGIN && stickyOrigin != null && stickyOrigin != origin) {
                    clearStickyRoute()
                }
                return result
            } catch (err: IOException) {
                lastRetryableError = err
                if (stickyOrigin == origin) {
                    clearStickyRoute()
                }
            }
        }
        throw lastRetryableError ?: IOException("云端服务暂不可达，请检查网络后重试")
    }

    private fun executeJsonRequest(request: Request): JsonObject {
        val rawText = executeRawRequest(request)
        val parsed = runCatching { jsonParser.parseToJsonElement(rawText).jsonObject }.getOrNull()
        return parsed ?: throw IllegalStateException("服务器返回了无效的 JSON 响应")
    }

    /** 执行请求并按状态码抛出统一的异常语义，返回成功响应的原始文本。 */
    private fun executeRawRequest(request: Request): String {
        httpClient.newCall(request).execute().use { response ->
            val rawText = response.body?.string().orEmpty()
            val parsed = runCatching { jsonParser.parseToJsonElement(rawText).jsonObject }.getOrNull()
            if (response.code == 401) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull ?: "登录状态已失效，请重新登录"
                throw CloudAuthUnauthorizedException(msg)
            }
            if (response.code in RETRYABLE_GATEWAY_CODES) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端节点暂时不可用（HTTP ${response.code}）"
                throw RetryableCloudGatewayException(response.code, msg)
            }
            if (!response.isSuccessful) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端请求失败（HTTP ${response.code}）"
                throw IllegalStateException(msg)
            }
            if (rawText.isBlank()) throw IllegalStateException("服务器返回了空响应")
            return rawText
        }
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
    )

    companion object {
        private const val STICKY_FALLBACK_TTL_MS = 15L * 60L * 1000L
        private val RETRYABLE_GATEWAY_CODES = setOf(502, 503, 504, 520, 521, 522, 523, 524, 525, 526)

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
