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
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

class CloudAuthUnauthorizedException(message: String) : Exception(message)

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

@Singleton
class CloudAccountClient @Inject constructor() {

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .build()

    private val jsonParser = Json { ignoreUnknownKeys = true }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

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

    fun buildMobileOidcStartUrl(rawOrigin: String, codeChallenge: String): String {
        val origin = validateServerOrigin(rawOrigin)
        val encodedChallenge = URLEncoder.encode(codeChallenge, "UTF-8")
        return "$origin/api/auth/oidc/start?mode=mobile&code_challenge=$encodedChallenge"
    }

    suspend fun exchangeMobileTicket(
        rawOrigin: String,
        ticket: String,
        codeVerifier: String,
    ): Result<MobileLoginResult> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val body = buildJsonObject {
                put("ticket", ticket)
                put("codeVerifier", codeVerifier)
            }.toString()
            val req = Request.Builder()
                .url("$origin/api/auth/mobile/exchange")
                .post(body.toRequestBody(jsonMediaType))
                .build()
            val root = executeJsonRequest(req)
            parseLoginResult(root)
        }
    }

    suspend fun devLogin(
        rawOrigin: String,
        nickname: String = "手机测试账号",
        email: String = "student@fjayson.com",
    ): Result<MobileLoginResult> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val body = buildJsonObject {
                put("subject", "dev-android-user")
                put("nickname", nickname)
                put("email", email)
                put("role", "user")
            }.toString()
            val req = Request.Builder()
                .url("$origin/api/auth/dev-login")
                .post(body.toRequestBody(jsonMediaType))
                .build()
            val root = executeJsonRequest(req)
            parseLoginResult(root)
        }
    }

    suspend fun logout(rawOrigin: String, token: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val req = Request.Builder()
                .url("$origin/api/auth/logout")
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            httpClient.newCall(req).execute().use { /* best-effort logout */ }
        }
    }

    suspend fun getSyncMeta(rawOrigin: String, token: String): Result<CloudSyncMeta> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val req = Request.Builder()
                .url("$origin/api/v1/sync/meta")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            val root = executeJsonRequest(req)
            parseSyncMeta(root)
        }
    }

    suspend fun pullSnapshot(rawOrigin: String, token: String): Result<JsonObject> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val req = Request.Builder()
                .url("$origin/api/v1/sync/snapshot")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeJsonRequest(req)
        }
    }

    suspend fun pushSnapshot(rawOrigin: String, token: String, payloadJson: String): Result<CloudSyncMeta> =
        withContext(Dispatchers.IO) {
            runCatching {
                val origin = validateServerOrigin(rawOrigin)
                val req = Request.Builder()
                    .url("$origin/api/v1/sync/snapshot")
                    .header("Authorization", "Bearer $token")
                    .put(payloadJson.toRequestBody(jsonMediaType))
                    .build()
                val root = executeJsonRequest(req)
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
    ): Result<CreatedShareKeyResult> = withContext(Dispatchers.IO) {
        runCatching {
            val origin = validateServerOrigin(rawOrigin)
            val body = buildJsonObject {
                if (!label.isNullOrBlank()) put("label", label.trim())
                put("ttlMinutes", ttlMinutes)
                put("privacyMode", privacyMode)
                if (maxUses != null) put("maxUses", maxUses)
            }.toString()
            val req = Request.Builder()
                .url("$origin/api/v1/share-keys")
                .header("Authorization", "Bearer $token")
                .post(body.toRequestBody(jsonMediaType))
                .build()
            val root = executeJsonRequest(req)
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

    suspend fun revokeShareKey(rawOrigin: String, token: String, shareKeyId: Long): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val origin = validateServerOrigin(rawOrigin)
                val req = Request.Builder()
                    .url("$origin/api/v1/share-keys/$shareKeyId")
                    .header("Authorization", "Bearer $token")
                    .delete()
                    .build()
                executeJsonRequest(req)
                Unit
            }
        }

    suspend fun redeemShareKey(rawOrigin: String, key: String): Result<RedeemedShareScheduleResult> =
        withContext(Dispatchers.IO) {
            runCatching {
                val origin = validateServerOrigin(rawOrigin)
                val body = buildJsonObject { put("key", key.trim()) }.toString()
                val req = Request.Builder()
                    .url("$origin/api/v1/compare/redeem")
                    .post(body.toRequestBody(jsonMediaType))
                    .build()
                val root = executeJsonRequest(req)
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

    private fun executeJsonRequest(request: Request): JsonObject {
        httpClient.newCall(request).execute().use { response ->
            val rawText = response.body?.string().orEmpty()
            val parsed = runCatching { jsonParser.parseToJsonElement(rawText).jsonObject }.getOrNull()
            if (response.code == 401) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull ?: "登录状态已失效，请重新登录"
                throw CloudAuthUnauthorizedException(msg)
            }
            if (!response.isSuccessful) {
                val msg = parsed?.get("error")?.jsonPrimitive?.contentOrNull
                    ?: "云端请求失败（HTTP ${response.code}）"
                throw IllegalStateException(msg)
            }
            return parsed ?: throw IllegalStateException("服务器返回了无效的 JSON 响应")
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
}
