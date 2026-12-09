package com.example.mobileschedule.data.campus

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import com.example.mobileschedule.data.diagnostics.AppLog

sealed interface CampusSnapshotLoad {
    data object Empty : CampusSnapshotLoad
    data class Ready(val snapshot: CampusSnapshot, val importedAt: String) : CampusSnapshotLoad
    data class Damaged(val message: String) : CampusSnapshotLoad
}

sealed interface CampusImportResult {
    data class Activated(val snapshot: CampusSnapshot, val reused: Boolean) : CampusImportResult
    data class Rejected(val reason: String) : CampusImportResult
}

class CampusSnapshotStore(private val root: File) {
    private val lock = Any()
    private val activeFile = root.resolve("active.digest")
    private val importedAtFile = root.resolve("imported-at.txt")
    private val lastCampusFile = root.resolve("last-campus.txt")
    private val remoteDigestFile = root.resolve("remote-digest.txt")
    private val state = MutableStateFlow<CampusSnapshotLoad>(CampusSnapshotLoad.Empty)

    val active: StateFlow<CampusSnapshotLoad> = state.asStateFlow()

    init {
        reload()
    }

    fun reload() {
        synchronized(lock) {
            state.value = readActive()
        }
    }

    fun import(text: String): CampusImportResult = synchronized(lock) {
        val snapshot = try {
            CampusSnapshotCodec.decode(text)
        } catch (error: CampusSnapshotFormatException) {
            return CampusImportResult.Rejected(error.reason)
        } catch (error: Exception) {
            AppLog.warn("CampusSnapshotStore", "import 执行失败", error)
            return CampusImportResult.Rejected("无法读取快照：不是有效的 JSON")
        }
        val destination = root.resolve("${snapshot.sourceDigest}.json")
        val reused = destination.isFile && try {
            CampusSnapshotCodec.decode(destination.readText(Charsets.UTF_8)).sourceDigest == snapshot.sourceDigest
        } catch (error: Exception) {
            AppLog.warn("CampusSnapshotStore", "import 执行失败", error)
            false
        }
        if (!reused) {
            root.mkdirs()
            val temporary = root.resolve("${snapshot.sourceDigest}.json.tmp")
            temporary.writeText(text, Charsets.UTF_8)
            moveReplacing(temporary, destination)
        }
        val importedAt = if (reused && importedAtFile.isFile) {
            importedAtFile.readText(Charsets.UTF_8).trim().ifBlank { Instant.now().toString() }
        } else {
            Instant.now().toString()
        }
        writeAtomic(importedAtFile, importedAt)
        writeAtomic(activeFile, snapshot.sourceDigest)
        state.value = CampusSnapshotLoad.Ready(snapshot, importedAt)
        CampusImportResult.Activated(snapshot, reused)
    }

    fun rememberCampus(campus: String) {
        if (campus.isBlank()) return
        synchronized(lock) {
            root.mkdirs()
            writeAtomic(lastCampusFile, campus.trim())
        }
    }

    fun lastCampus(): String? = synchronized(lock) {
        lastCampusFile.takeIf { it.isFile }?.readText(Charsets.UTF_8)?.trim()?.takeIf { it.isNotEmpty() }
    }

    /** 上一次从服务端同步成功时记下的远端摘要，用于与 manifest.digest 精准比对避免重复下载大文件。 */
    fun lastRemoteDigest(): String? = synchronized(lock) {
        remoteDigestFile.takeIf { it.isFile }?.readText(Charsets.UTF_8)?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun rememberRemoteDigest(digest: String) {
        if (digest.isBlank()) return
        synchronized(lock) {
            root.mkdirs()
            writeAtomic(remoteDigestFile, digest.trim())
        }
    }

    private fun readActive(): CampusSnapshotLoad {
        if (!activeFile.isFile) return CampusSnapshotLoad.Empty
        val digest = activeFile.readText(Charsets.UTF_8).trim()
        val file = root.resolve("$digest.json")
        if (!file.isFile) return CampusSnapshotLoad.Damaged("当前快照已损坏，请重新导入")
        return try {
            val snapshot = CampusSnapshotCodec.decode(file.readText(Charsets.UTF_8))
            val importedAt = importedAtFile.takeIf { it.isFile }?.readText(Charsets.UTF_8)?.trim().orEmpty()
            CampusSnapshotLoad.Ready(snapshot, importedAt.ifBlank { "未知导入时间" })
        } catch (_: CampusSnapshotFormatException) {
            CampusSnapshotLoad.Damaged("当前快照已损坏，请重新导入")
        }
    }

    private fun writeAtomic(target: File, text: String) {
        root.mkdirs()
        val temporary = File(target.parentFile, "${target.name}.tmp")
        temporary.writeText(text, Charsets.UTF_8)
        moveReplacing(temporary, target)
    }

    private fun moveReplacing(source: File, target: File) {
        try {
            Files.move(
                source.toPath(),
                target.toPath(),
                StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING,
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } catch (_: IOException) {
            if (target.exists() && !target.delete()) {
                throw IOException("无法替换 ${target.name}")
            }
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }
}
