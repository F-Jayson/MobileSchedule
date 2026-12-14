package com.example.mobileschedule.data.campus

import com.example.mobileschedule.data.cloud.CloudAccountClient
import com.example.mobileschedule.data.cloud.CloudAccountStore
import java.io.File
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CampusSnapshotSyncManagerTest {

    private lateinit var server: MockWebServer
    private lateinit var store: CampusSnapshotStore
    private lateinit var syncManager: CampusSnapshotSyncManager
    private lateinit var accountStore: CloudAccountStore

    private val payload = CampusIndexBuilder.build(bundle(roomCount = 1))

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        store = CampusSnapshotStore(File(tempDir(), "campus-snapshots"))
        accountStore = CloudAccountStore()
        accountStore.saveServerOrigin(server.url("/").toString().trimEnd('/'))
        syncManager = CampusSnapshotSyncManager(store, CloudAccountClient(), accountStore)
    }

    @After
    fun tearDown() {
        runCatching { server.shutdown() }
    }

    @Test
    fun returnsNotPublishedAndKeepsLocalCacheWhenServerHasNoSnapshot() = runTest {
        val activated = store.import(CampusSnapshotCodec.encode(payload)) as CampusImportResult.Activated
        assertEquals(activated.snapshot.sourceDigest, (store.active.value as CampusSnapshotLoad.Ready).snapshot.sourceDigest)

        server.enqueue(json(manifestJson(loaded = false)))

        val result = syncManager.syncFromCloud()
        assertEquals(CampusCloudSyncResult.NotPublished, result)

        // 本地缓存完全不受影响
        val ready = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(payload.sourceDigest, ready.snapshot.sourceDigest)
        assertEquals(1, server.requestCount)
        assertNull(store.lastRemoteDigest())
    }

    @Test
    fun skipsDownloadWhenDigestMatchesAndForceIsFalse() = runTest {
        store.import(CampusSnapshotCodec.encode(payload))
        server.enqueue(json(manifestJson(loaded = true, digest = payload.sourceDigest)))

        val result = syncManager.syncFromCloud(force = false)

        assertTrue(result is CampusCloudSyncResult.AlreadyUpToDate)
        assertEquals(payload.label, (result as CampusCloudSyncResult.AlreadyUpToDate).label)
        // 只请求了 manifest，没有下载完整快照
        assertEquals(1, server.requestCount)
        val manifestRequest = server.takeRequest()
        assertEquals("/api/v1/campus/manifest", manifestRequest.path)
    }

    @Test
    fun downloadsAndActivatesNewSnapshotThenRemembersRemoteDigest() = runTest {
        val fresh = CampusIndexBuilder.build(bundle(roomCount = 2, extraRoom = true))
        server.enqueue(json(manifestJson(loaded = true, digest = fresh.sourceDigest)))
        server.enqueue(json(CampusSnapshotCodec.encode(fresh)))

        val result = syncManager.syncFromCloud()

        assertTrue(result is CampusCloudSyncResult.Updated)
        val updated = result as CampusCloudSyncResult.Updated
        assertEquals(fresh.sourceDigest, updated.snapshot.sourceDigest)
        assertTrue(updated.reused.not())
        val ready = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(fresh.sourceDigest, ready.snapshot.sourceDigest)
        assertEquals(fresh.rooms.size, ready.snapshot.rooms.size)
        assertEquals(fresh.sourceDigest, store.lastRemoteDigest())
        assertEquals(2, server.requestCount)
        assertEquals("/api/v1/campus/manifest", server.takeRequest().path)
        assertEquals("/api/v1/campus/snapshot", server.takeRequest().path)
    }

    @Test
    fun returnsFailedAndKeepsExistingCacheWhenNetworkIsDown() = runTest {
        store.import(CampusSnapshotCodec.encode(payload))
        server.shutdown()

        val result = syncManager.syncFromCloud(force = true)

        assertTrue(result is CampusCloudSyncResult.Failed)
        assertTrue((result as CampusCloudSyncResult.Failed).reason.isNotBlank())
        val ready = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(payload.sourceDigest, ready.snapshot.sourceDigest)
    }

    @Test
    fun repairsStalePublishedDigestAndActivatesSnapshot() = runTest {
        val fresh = CampusIndexBuilder.build(bundle(roomCount = 2, extraRoom = true))
        val staleDigest = "0".repeat(64)
        val published = CampusSnapshotCodec.encode(fresh).replace(fresh.sourceDigest, staleDigest)
        server.enqueue(json(manifestJson(loaded = true, digest = staleDigest)))
        server.enqueue(json(published))

        val result = syncManager.syncFromCloud()

        assertTrue(result is CampusCloudSyncResult.Updated)
        val updated = result as CampusCloudSyncResult.Updated
        assertTrue(updated.digestRepaired)
        assertEquals(fresh.sourceDigest, updated.snapshot.sourceDigest)
        val ready = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(fresh.sourceDigest, ready.snapshot.sourceDigest)
        assertEquals(fresh.rooms.size, ready.snapshot.rooms.size)
        assertEquals(staleDigest, store.lastRemoteDigest())
    }

    @Test
    fun returnsFailedWhenServerSendsUndecodableSnapshot() = runTest {
        store.import(CampusSnapshotCodec.encode(payload))
        server.enqueue(json(manifestJson(loaded = true, digest = "DEADBEEF0011")))
        server.enqueue(json("""{"formatVersion":1,"academicYear":"2026-2027"}"""))

        val result = syncManager.syncFromCloud()

        assertTrue(result is CampusCloudSyncResult.Failed)
        assertTrue((result as CampusCloudSyncResult.Failed).reason.contains("快照"))
        val ready = store.active.value as CampusSnapshotLoad.Ready
        assertEquals(payload.sourceDigest, ready.snapshot.sourceDigest)
    }

    @Test
    fun fetchCampusSnapshotRawJsonReturnsNullWhenServerHasNoSnapshot() = runTest {
        server.enqueue(MockResponse().setResponseCode(200).setBody("null"))
        val client = CloudAccountClient()
        assertNull(client.fetchCampusSnapshotRawJson(server.url("/").toString().trimEnd('/')))
    }

    @Test
    fun fetchCampusSnapshotManifestParsesSnapshotBlock() = runTest {
        val origin = server.url("/").toString().trimEnd('/')
        server.enqueue(json(manifestJson(loaded = true, digest = "ABC123")))

        val manifest = CloudAccountClient().fetchCampusSnapshotManifest(origin)
        assertTrue(manifest.loaded)
        assertEquals("2026-2027", manifest.academicYear)
        assertEquals(1, manifest.term)
        assertEquals(1, manifest.roomCount)
        assertEquals("campus-snapshot.json", manifest.sourceName)
        assertNotNull(manifest.generatedAt)
        assertEquals("ABC123", manifest.digest)
    }

    // ------------------------------ helpers ------------------------------

    private fun manifestJson(
        loaded: Boolean,
        digest: String? = null,
        roomCount: Int = 1,
    ): String = """
        {
          "updatedAt": 1733560000000,
          "classArchive": null,
          "snapshot": {
            "loaded": $loaded,
            "academicYear": "2026-2027",
            "term": 1,
            "roomCount": $roomCount,
            "sourceName": "campus-snapshot.json",
            "generatedAt": "2026-11-30T12:00:00.000Z",
            "digest": ${digest?.let { "\"$it\"" } ?: "null"}
          },
          "forecastReference": {
            "loaded": false,
            "sourceName": null,
            "sourceMode": "NONE",
            "totalClasses": 0,
            "classesWithCourses": 0,
            "availableGrades": []
          }
        }
    """.trimIndent()

    private fun json(body: String): MockResponse = MockResponse()
        .setResponseCode(200)
        .setHeader("Content-Type", "application/json; charset=utf-8")
        .setBody(body)

    private fun tempDir(): File = File(System.getProperty("java.io.tmpdir"), "campus-sync-${System.nanoTime()}")

    private fun bundle(roomCount: Int = 1, extraRoom: Boolean = false): CampusSourceBundle {
        val rooms = mutableListOf(CampusRoomRecord("r1", "笃行1-101", "旗山校区", "笃行楼", "普通教室", 60))
        if (extraRoom || roomCount > 1) {
            rooms.add(CampusRoomRecord("r2", "笃行1-102", "旗山校区", "笃行楼", "普通教室", 45))
        }
        return CampusSourceBundle(
            year = 2026,
            term = 1,
            classes = listOf(
                CampusClassRecord(
                    key = "class-a",
                    className = "甲班",
                    tjkbzxsdm = "0",
                    xnm = "2026",
                    xqm = "1",
                    academicYearName = "2026-2027",
                ),
            ),
            timetables = listOf(
                CampusTimetableRecord(
                    key = "class-a",
                    className = "甲班",
                    courses = listOf(
                        CampusCourseRow(
                            weekday = 1,
                            sessions = listOf(1, 2),
                            weeks = (1..18).toList(),
                            campus = "旗山校区",
                            place = "笃行1-101",
                            fingerprint = "fp-1",
                        ),
                    ),
                    exportsTjkbzxsdm = false,
                ),
            ),
            rooms = rooms,
            usageCells = null,
            sourceFingerprints = mapOf("timetables-2026-1.jsonl" to "FP-A"),
        )
    }
}
