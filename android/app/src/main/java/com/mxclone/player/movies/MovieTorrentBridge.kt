package com.mxclone.player.movies

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.github.se_bastiaan.torrentstream.StreamStatus
import com.github.se_bastiaan.torrentstream.Torrent
import com.github.se_bastiaan.torrentstream.TorrentOptions
import com.github.se_bastiaan.torrentstream.TorrentStream
import com.github.se_bastiaan.torrentstream.listeners.TorrentListener
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.SettingsPack
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.swig.settings_pack
import java.io.BufferedOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.ceil

/**
 * Crash-safe, generation-guarded embedded torrent bridge for playing Movies inside
 * the normal MX Studio PlayerActivity.
 *
 * Key optimizations for fast, reliable startup:
 * 1. Prefetches .torrent metadata bytes over HTTPS (1TamilMV attachment / itorrents / torrage / btcache)
 *    using Cloudflare DoH and serves them locally over 127.0.0.1 so TorrentStream skips slow 15-45s DHT waits.
 * 2. Tunes initial prepareSize to ~850 KB and prioritizes head + tail pieces (MKV cues / MP4 moov atom)
 *    with deadline 0 so video frames begin rendering rapidly.
 * 3. Runs a stall/metadata timeout watchdog so dead/0-seed sources auto-failover cleanly instead of hanging.
 * 4. Wraps every libtorrent4j / TorrentStream JNI call in Throwable guards so bad torrents never crash the app.
 */
class MovieTorrentBridge(
    context: Context,
    private val callback: Callback
) {

    interface Callback {
        fun onStatusUpdate(title: String, detail: String)
        fun onStreamReady(localHttpUrl: String)
        fun onStreamFailed(reason: String)
    }

    companion object {
        private val coordinator = Executors.newSingleThreadExecutor()
        private val sessionCounter = AtomicLong(0L)

        @Volatile
        private var activeGlobalSessionId: Long = 0L

        @Volatile
        private var activeGlobalStream: TorrentStream? = null

        private const val TORRENT_PREFETCH_TIMEOUT_MS = 3_500L
        private const val METADATA_WATCHDOG_MS = 14_000L
        private const val BUFFER_STALL_WATCHDOG_MS = 22_000L
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val released = AtomicBoolean(false)

    @Volatile
    private var currentSessionId: Long = 0L

    @Volatile
    private var currentListener: TorrentListener? = null

    @Volatile
    private var localVideoServer: TorrentLocalHttpServer? = null

    @Volatile
    private var localMetaServer: ServerSocket? = null

    @Volatile
    private var currentSaveDir: File? = null

    @Volatile
    private var currentRequestedFileIdx: Int = -1

    @Volatile
    private var selectedFileIdx: Int = -1

    @Volatile
    private var streamReadyDispatched: Boolean = false

    @Volatile
    private var metadataPrepared: Boolean = false

    @Volatile
    private var lastProgressBytesAtMs: Long = 0L

    @Volatile
    private var lastPeerCount: Int = 0

    @Volatile
    private var lastDownloadSpeedBps: Int = 0

    private var watchdogRunnable: Runnable? = null

    /** Returns formatted live connected peers and download speed (KB/s or MB/s) for buffering HUD. */
    fun getLiveTelemetrySummary(): String {
        val speedText = TorrentTrackersConfig.formatTransferSpeed(lastDownloadSpeedBps.toFloat())
        return "$lastPeerCount peers · $speedText"
    }

    fun startCandidate(candidate: MoviePlaybackCandidate) {
        if (released.get()) return
        val sessionId = sessionCounter.incrementAndGet()
        currentSessionId = sessionId
        activeGlobalSessionId = sessionId
        currentRequestedFileIdx = candidate.fileIdx
        selectedFileIdx = -1
        streamReadyDispatched = false
        metadataPrepared = false
        lastProgressBytesAtMs = System.currentTimeMillis()
        cancelWatchdog()

        val magnet = candidate.magnetUri?.takeIf { it.isNotBlank() }
        val infoHash = candidate.infoHash?.takeIf { it.isNotBlank() }
        if (magnet == null && infoHash == null) {
            postFailure("Missing playable magnet or infoHash for this source.")
            return
        }

        postStatus(
            "Connecting to fastest stream...",
            buildString {
                append(candidate.qualityLabel)
                if (candidate.seeders > 0) append(" · ${candidate.seeders} seeds")
                append(" · Preparing metadata")
            }
        )
        scheduleWatchdog(sessionId)

        coordinator.execute {
            if (!isSessionActive(sessionId)) return@execute
            try {
                stopPreviousResourcesSync()
                if (!isSessionActive(sessionId)) return@execute

                // Step 1: Parse magnet and dynamically inject active public UDP/WSS fallback trackers (no duplicates)
                val baseMagnet = TorrentTrackersConfig.injectPublicTrackersIntoMagnet(
                    rawMagnetOrHash = magnet ?: infoHash!!,
                    displayName = candidate.displayTitle
                )
                var launchTarget = baseMagnet
                if (!infoHash.isNullOrBlank()) {
                    val prefetchedBytes = try {
                        runBlocking {
                            withTimeoutOrNull(TORRENT_PREFETCH_TIMEOUT_MS) {
                                StremioMoviesRepository.prefetchTorrentBytes(
                                    attachmentUrl = candidate.attachmentUrl,
                                    infoHash = infoHash,
                                    refererUrl = candidate.topicPageUrl
                                )
                            }
                        }
                    } catch (_: Throwable) {
                        null
                    }
                    if (!isSessionActive(sessionId)) return@execute
                    if (prefetchedBytes != null && prefetchedBytes.size >= 64) {
                        val localMetaUrl = startOneShotMetaServer(prefetchedBytes, sessionId)
                        if (localMetaUrl != null) {
                            launchTarget = localMetaUrl
                            postStatus(
                                "Metadata loaded instantly",
                                "${candidate.qualityLabel} · Connecting to peers..."
                            )
                        }
                    }
                }

                if (!isSessionActive(sessionId)) return@execute

                // Step 2: Prepare isolated session cache directory
                val rootCache = File(appContext.cacheDir, "movies_torrent_stream")
                if (!rootCache.exists()) rootCache.mkdirs()
                val folderName = "session_$sessionId"
                rootCache.listFiles()?.forEach { child ->
                    if (child.name != folderName) {
                        runCatching { child.deleteRecursively() }
                    }
                }
                val saveDir = File(rootCache, folderName).apply {
                    if (!exists()) mkdirs()
                }
                currentSaveDir = saveDir

                // Step 3: Balanced upload cap (~90 KB/s, never 0), DHT enabled, 1080p pre-buffer size
                val options = TorrentOptions.Builder()
                    .saveLocation(saveDir)
                    .prepareSize(TorrentTrackersConfig.PREBUFFER_PREPARE_SIZE_BYTES)
                    .removeFilesAfterStop(true)
                    .maxConnections(TorrentTrackersConfig.MAX_CONNECTIONS)
                    .maxUploadSpeed(TorrentTrackersConfig.MAX_UPLOAD_SPEED_BYTES_PER_SEC)
                    .maxDownloadSpeed(0)
                    .autoDownload(false)
                    .build()

                val listener = createSessionListener(sessionId, candidate)
                currentListener = listener

                mainHandler.post {
                    if (!isSessionActive(sessionId)) return@post
                    try {
                        val ts = TorrentStream.init(options)
                        activeGlobalStream = ts
                        applySessionDhtPexAndEncryption(ts)
                        ts.addListener(listener)
                        if (isSessionActive(sessionId)) {
                            ts.startStream(launchTarget)
                        }
                    } catch (e: Throwable) {
                        if (isSessionActive(sessionId)) {
                            postFailure("Torrent engine error: ${e.message ?: "init failed"}")
                        }
                    }
                }
            } catch (e: Throwable) {
                if (isSessionActive(sessionId)) {
                    postFailure("Stream setup failed: ${e.message ?: "unexpected error"}")
                }
            }
        }
    }

    fun stop() {
        currentSessionId = -1L
        cancelWatchdog()
        coordinator.execute {
            stopPreviousResourcesSync()
        }
    }

    fun release() {
        released.set(true)
        currentSessionId = -1L
        cancelWatchdog()
        mainHandler.removeCallbacksAndMessages(null)
        coordinator.execute {
            stopPreviousResourcesSync()
        }
    }

    private fun isSessionActive(sessionId: Long): Boolean {
        return !released.get() &&
            currentSessionId == sessionId &&
            activeGlobalSessionId == sessionId
    }

    private fun stopPreviousResourcesSync() {
        runCatching { localMetaServer?.close() }
        localMetaServer = null

        runCatching { localVideoServer?.stop() }
        localVideoServer = null

        val prevListener = currentListener
        currentListener = null

        activeGlobalStream?.let { prev ->
            runCatching {
                if (prevListener != null) prev.removeListener(prevListener)
            }
            runCatching {
                if (prev.isStreaming) {
                    prev.stopStream()
                    Thread.sleep(250L)
                } else {
                    prev.stopStream()
                }
            }
            activeGlobalStream = null
        }
    }

    private fun startOneShotMetaServer(torrentBytes: ByteArray, sessionId: Long): String? {
        return try {
            val tokenBytes = ByteArray(24)
            java.security.SecureRandom().nextBytes(tokenBytes)
            val tokenHex = buildString(tokenBytes.size * 2) {
                for (b in tokenBytes) append(String.format(java.util.Locale.US, "%02x", b.toInt() and 0xff))
            }
            val expectedPath = "/meta_$tokenHex.torrent"
            val expectedBytes = expectedPath.toByteArray(Charsets.US_ASCII)

            val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
            server.soTimeout = 10_000
            localMetaServer = server
            val port = server.localPort
            val thread = Thread({
                try {
                    var served = false
                    var attempts = 0
                    while (!served && attempts < 4) {
                        attempts++
                        val socket = server.accept()
                        socket.use { client ->
                            client.soTimeout = 4_000
                            val input = client.getInputStream()
                            val buf = ByteArray(4096)
                            val readCount = runCatching { input.read(buf) }.getOrDefault(-1)
                            val reqText = if (readCount > 0) String(buf, 0, readCount, Charsets.ISO_8859_1) else ""
                            val reqLine = reqText.lineSequence().firstOrNull().orEmpty().trim()
                            val parts = reqLine.split(' ')
                            val method = parts.getOrNull(0)?.uppercase(java.util.Locale.US).orEmpty()
                            val reqPath = parts.getOrNull(1)?.substringBefore('?')?.trim().orEmpty()
                            val pathMatches = reqPath.length == expectedPath.length &&
                                java.security.MessageDigest.isEqual(
                                    reqPath.toByteArray(Charsets.US_ASCII),
                                    expectedBytes
                                )

                            val out = BufferedOutputStream(client.getOutputStream())
                            if ((method == "GET" || method == "HEAD") && pathMatches) {
                                val headers = buildString {
                                    append("HTTP/1.1 200 OK\r\n")
                                    append("Content-Type: application/x-bittorrent\r\n")
                                    append("Content-Length: ${torrentBytes.size}\r\n")
                                    append("Cache-Control: no-store\r\n")
                                    append("Connection: close\r\n\r\n")
                                }
                                out.write(headers.toByteArray(Charsets.US_ASCII))
                                if (method == "GET") {
                                    out.write(torrentBytes)
                                }
                                out.flush()
                                served = true
                            } else {
                                out.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                                out.flush()
                            }
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    runCatching { server.close() }
                    if (localMetaServer === server) {
                        localMetaServer = null
                    }
                }
            }, "mx-meta-torrent-$sessionId")
            thread.isDaemon = true
            thread.start()
            "http://127.0.0.1:$port$expectedPath"
        } catch (_: Throwable) {
            null
        }
    }

    private fun scheduleWatchdog(sessionId: Long) {
        cancelWatchdog()
        val runnable = object : Runnable {
            override fun run() {
                if (!isSessionActive(sessionId) || streamReadyDispatched) return
                val elapsed = System.currentTimeMillis() - lastProgressBytesAtMs
                if (!metadataPrepared && elapsed >= METADATA_WATCHDOG_MS) {
                    postFailure("Source metadata timed out — trying faster source")
                    return
                }
                if (metadataPrepared && elapsed >= BUFFER_STALL_WATCHDOG_MS) {
                    postFailure("Source stalled with no active peers — switching source")
                    return
                }
                mainHandler.postDelayed(this, 2_000L)
            }
        }
        watchdogRunnable = runnable
        mainHandler.postDelayed(runnable, 2_000L)
    }

    private fun cancelWatchdog() {
        watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
        watchdogRunnable = null
    }

    private fun createSessionListener(
        sessionId: Long,
        candidate: MoviePlaybackCandidate
    ): TorrentListener = object : TorrentListener {
        override fun onStreamPrepared(torrent: Torrent) {
            if (!isSessionActive(sessionId)) return
            metadataPrepared = true
            lastProgressBytesAtMs = System.currentTimeMillis()
            val chosenIdx = resolveBestVideoFileIndex(torrent)
            selectedFileIdx = chosenIdx
            applyFastStartupPriorities(torrent, chosenIdx)
            runCatching { torrent.startDownload() }
            applyFastStartupPriorities(torrent, chosenIdx)
            postStatus(
                "Buffering ${candidate.qualityLabel} movie...",
                "Prioritizing opening frames for instant start"
            )
        }

        override fun onStreamStarted(torrent: Torrent) {
            if (!isSessionActive(sessionId)) return
            metadataPrepared = true
            lastProgressBytesAtMs = System.currentTimeMillis()
            postStatus(
                "Downloading opening pieces...",
                "${candidate.qualityLabel} · ${candidate.audioLabel}"
            )
        }

        override fun onStreamProgress(torrent: Torrent, status: StreamStatus) {
            if (!isSessionActive(sessionId)) return
            val speedBps = status.downloadSpeed.coerceAtLeast(0)
            lastPeerCount = status.seeds.coerceAtLeast(0)
            lastDownloadSpeedBps = speedBps
            val speedKb = (speedBps.toLong() / 1024L).coerceAtLeast(0L)
            val speedText = TorrentTrackersConfig.formatTransferSpeed(speedBps.toFloat())
            val bufPct = status.bufferProgress.toInt().coerceIn(0, 100)
            if (speedKb > 8L || bufPct > 5) {
                lastProgressBytesAtMs = System.currentTimeMillis()
            }
            if (!streamReadyDispatched) {
                postStatus(
                    "Pre-buffering ${candidate.qualityLabel} ($bufPct%)",
                    "${status.seeds} peers · $speedText · ${candidate.sourceAddon}"
                )
            }
        }

        override fun onStreamReady(torrent: Torrent) {
            if (!isSessionActive(sessionId) || streamReadyDispatched) return
            val videoFile = resolveTargetVideoFile(torrent)
            if (videoFile == null) {
                postFailure("No playable video file found inside this torrent.")
                return
            }
            val streamUrl = try {
                runCatching { localVideoServer?.stop() }
                val server = TorrentLocalHttpServer(torrent, videoFile, selectedFileIdx)
                localVideoServer = server
                server.start()
            } catch (e: Throwable) {
                postFailure("Local stream bridge error: ${e.message ?: "socket error"}")
                return
            }
            streamReadyDispatched = true
            cancelWatchdog()
            mainHandler.post {
                if (isSessionActive(sessionId)) {
                    callback.onStreamReady(streamUrl)
                }
            }
        }

        override fun onStreamError(torrent: Torrent, e: Exception) {
            if (!isSessionActive(sessionId)) return
            postFailure(e.message ?: "Torrent source unavailable")
        }

        override fun onStreamStopped() {
            // Cleaned up via stopPreviousResourcesSync
        }
    }

    private fun resolveBestVideoFileIndex(torrent: Torrent): Int {
        return try {
            val storage = torrent.torrentHandle.torrentFile()?.files() ?: return -1
            val numFiles = storage.numFiles()
            if (currentRequestedFileIdx in 0 until numFiles) {
                return currentRequestedFileIdx
            }
            var bestIdx = -1
            var bestSize = -1L
            val videoExts = setOf("mkv", "mp4", "m4v", "avi", "mov", "webm", "ts", "m2ts")
            for (i in 0 until numFiles) {
                val path = storage.filePath(i).lowercase(Locale.US)
                if (path.contains("sample")) continue
                val ext = path.substringAfterLast('.', "")
                val sz = storage.fileSize(i)
                if (ext in videoExts && sz > bestSize) {
                    bestSize = sz
                    bestIdx = i
                }
            }
            if (bestIdx >= 0) bestIdx else -1
        } catch (_: Throwable) {
            -1
        }
    }

    /**
     * Explicitly enables DHT, PEX (via full non-anonymous session extensions),
     * MSE/PE Protocol Encryption (to reduce ISP throttling), and the ~90 KB/s upload cap.
     */
    private fun applySessionDhtPexAndEncryption(ts: TorrentStream) {
        runCatching {
            val sessionField = ts.javaClass.declaredFields.firstOrNull {
                SessionManager::class.java.isAssignableFrom(it.type)
            } ?: return@runCatching
            sessionField.isAccessible = true
            val sessionManager = sessionField.get(ts) as? SessionManager ?: return@runCatching

            val sp = SettingsPack().apply {
                anonymousMode(false) // Keeps PEX (ut_pex) & DHT active
                setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true)
                setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true)
                setBoolean(settings_pack.bool_types.prefer_rc4.swigValue(), true)
                setInteger(
                    settings_pack.int_types.out_enc_policy.swigValue(),
                    settings_pack.enc_policy.pe_enabled.swigValue()
                )
                setInteger(
                    settings_pack.int_types.in_enc_policy.swigValue(),
                    settings_pack.enc_policy.pe_enabled.swigValue()
                )
                setInteger(
                    settings_pack.int_types.allowed_enc_level.swigValue(),
                    settings_pack.enc_level.pe_both.swigValue()
                )
                uploadRateLimit(TorrentTrackersConfig.MAX_UPLOAD_SPEED_BYTES_PER_SEC)
                connectionsLimit(TorrentTrackersConfig.MAX_CONNECTIONS)
            }
            sessionManager.applySettings(sp)
        }
    }

    private fun applyFastStartupPriorities(torrent: Torrent, chosenIdx: Int) {
        try {
            val handle = torrent.torrentHandle
            // Enforce strict sequential downloading & balanced ~90 KB/s upload limit (never 0)
            runCatching { handle.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD) }
            runCatching { handle.setUploadLimit(TorrentTrackersConfig.MAX_UPLOAD_SPEED_BYTES_PER_SEC) }

            val info = handle.torrentFile() ?: return
            val numFiles = info.numFiles()
            if (chosenIdx in 0 until numFiles) {
                val priorities = Priority.array(Priority.IGNORE, numFiles)
                priorities[chosenIdx] = Priority.TOP_PRIORITY
                handle.prioritizeFiles(priorities)
            }
            val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
            val totalPieces = info.numPieces()
            if (totalPieces <= 0) return

            val files = info.files()
            val fileOffset = if (chosenIdx in 0 until numFiles) files.fileOffset(chosenIdx) else 0L
            val fileSize = if (chosenIdx in 0 until numFiles) files.fileSize(chosenIdx) else info.totalSize()
            val firstPiece = (fileOffset / pieceLen).toInt().coerceIn(0, totalPieces - 1)
            val lastPiece = ((fileOffset + (fileSize - 1L).coerceAtLeast(0L)) / pieceLen)
                .toInt().coerceIn(firstPiece, totalPieces - 1)
            val totalFilePieces = (lastPiece - firstPiece + 1).coerceAtLeast(1)

            // Highest priority for the first 5% (opening frames) and last 2% (MP4 moov / MKV Cues)
            val headCount = maxOf(1, ceil(totalFilePieces * TorrentTrackersConfig.HEAD_PRIORITY_RATIO).toInt())
            val tailCount = maxOf(1, ceil(totalFilePieces * TorrentTrackersConfig.TAIL_PRIORITY_RATIO).toInt())
            val headEnd = minOf(firstPiece + headCount - 1, lastPiece)
            val tailStart = maxOf(lastPiece - tailCount + 1, headEnd + 1)

            for (p in firstPiece..headEnd) {
                runCatching {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                    handle.setPieceDeadline(p, (p - firstPiece) * 60)
                }
            }
            for (p in tailStart..lastPiece) {
                runCatching {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                    handle.setPieceDeadline(p, 0)
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun resolveTargetVideoFile(torrent: Torrent): File? {
        try {
            val idx = if (selectedFileIdx >= 0) {
                selectedFileIdx
            } else {
                resolveBestVideoFileIndex(torrent).also {
                    if (it >= 0) selectedFileIdx = it
                }
            }
            if (idx >= 0) {
                val files = torrent.torrentHandle.torrentFile()?.files()
                if (files != null && idx < files.numFiles()) {
                    val baseDir = currentSaveDir ?: torrent.saveLocation
                    if (baseDir != null) {
                        return File(baseDir, files.filePath(idx))
                    }
                }
            }
        } catch (_: Throwable) {
        }
        return runCatching { torrent.videoFile }.getOrNull()
    }

    private fun postStatus(title: String, detail: String) {
        mainHandler.post {
            if (!released.get()) {
                callback.onStatusUpdate(title, detail)
            }
        }
    }

    private fun postFailure(reason: String) {
        cancelWatchdog()
        mainHandler.post {
            if (!released.get()) {
                callback.onStreamFailed(reason)
            }
        }
    }
}
