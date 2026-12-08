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
)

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
