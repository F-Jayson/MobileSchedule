package com.example.mobileschedule.data.cloud

data class CloudAccountUser(
    val id: Long,
    val issuer: String,
    val subject: String,
    val nickname: String,
    val email: String?,
    val role: String,
)

data class CloudAccountConfig(
    val serverOrigin: String = DEFAULT_SERVER_ORIGIN,
    val sessionToken: String = "",
    val user: CloudAccountUser? = null,
    val autoSyncEnabled: Boolean = true,
    val lastSyncedRevision: Long = 0L,
    val lastSyncedHash: String = "",
    val lastSyncedAt: Long = 0L,
    val lastSyncedBy: String = "",
    val syncMode: CloudSyncMode = CloudSyncMode.MOBILE_TO_WEB,
) {
    val isLoggedIn: Boolean
        get() = sessionToken.isNotBlank() && user != null

    val normalizedOrigin: String
        get() = serverOrigin.trim().trimEnd('/')

    companion object {
        const val DEFAULT_SERVER_ORIGIN = "https://kb.fjayson.com"
        const val DEFAULT_FALLBACK_SERVER_ORIGIN = "https://cdn-kb.fjayson.com"
        const val DEFAULT_AUTH_ISSUER = "https://auth.fjayson.com/realms/fjayson"
        const val DEFAULT_FALLBACK_AUTH_ISSUER = "https://cdn-auth.fjayson.com/realms/fjayson"
    }
}

data class CloudSyncMeta(
    val revision: Long,
    val updatedAt: Long,
    val updatedBy: String,
    val contentHash: String,
    val semesterCount: Int,
    val totalCourses: Int,
    val syncMode: CloudSyncMode = CloudSyncMode.MOBILE_TO_WEB,
)

/**
 * 云端同步方向（手机 <-> 网页）。
 *
 * - [MOBILE_TO_WEB]（默认）：手机为唯一权威来源，网页仅展示；手机绝不从云端拉取覆盖本地。
 * - [WEB_TO_MOBILE]：网页为权威来源，手机仅拉取；手机绝不推送覆盖网页。
 * - [BIDIRECTIONAL]：两端按 revision/contentHash 比较后互相覆盖同步。
 */
enum class CloudSyncMode {
    MOBILE_TO_WEB,
    WEB_TO_MOBILE,
    BIDIRECTIONAL,
    ;

    val wireValue: String
        get() = name

    val displayLabel: String
        get() = when (this) {
            MOBILE_TO_WEB -> "仅手机 → 网页"
            WEB_TO_MOBILE -> "仅网页 → 手机"
            BIDIRECTIONAL -> "手机 ⇄ 网页双向同步"
        }

    val shortLabel: String
        get() = when (this) {
            MOBILE_TO_WEB -> "手机→网页"
            WEB_TO_MOBILE -> "网页→手机"
            BIDIRECTIONAL -> "双向同步"
        }

    /** 该模式下是否允许把手机本地课表推送覆盖云端 */
    val allowsLocalPush: Boolean
        get() = this != WEB_TO_MOBILE

    /** 该模式下是否允许从云端拉取覆盖手机本地课表 */
    val allowsRemotePull: Boolean
        get() = this != MOBILE_TO_WEB

    companion object {
        val DEFAULT: CloudSyncMode = MOBILE_TO_WEB

        /** 解析服务端 wire 字段，未知/空值统一回退到 [MOBILE_TO_WEB]。 */
        fun fromWire(raw: String?): CloudSyncMode {
            val normalized = raw?.trim()?.uppercase().orEmpty()
            return values().firstOrNull { it.name == normalized } ?: DEFAULT
        }
    }
}

sealed interface CloudSyncStatus {
    data object Idle : CloudSyncStatus
    data class Syncing(val message: String = "正在同步云端课表...") : CloudSyncStatus
    data class Synced(
        val message: String,
        val revision: Long,
        val syncedAt: Long,
    ) : CloudSyncStatus
    data class Error(val message: String) : CloudSyncStatus
}

enum class CloudSyncDirection {
    AUTO,
    PUSH_LOCAL_PREFERRED,
    FORCE_PUSH,
    FORCE_PULL,
}
