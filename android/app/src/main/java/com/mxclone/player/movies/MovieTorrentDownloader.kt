package com.mxclone.player.movies

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.widget.Toast
import androidx.core.app.NotificationCompat
import com.github.se_bastiaan.torrentstream.StreamStatus
import com.github.se_bastiaan.torrentstream.Torrent
import com.github.se_bastiaan.torrentstream.TorrentOptions
import com.github.se_bastiaan.torrentstream.TorrentStream
import com.github.se_bastiaan.torrentstream.listeners.TorrentListener
import com.mxclone.player.R
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.SettingsPack
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.swig.settings_pack
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Downloads torrent movies and series episodes cleanly into the device's public Downloads folder
 * with live Android progress notifications, DoH .torrent prefetch, and single-file prioritization.
 */
object MovieTorrentDownloader {

    private const val CHANNEL_ID = "mx_movie_torrent_downloads"
    private const val CHANNEL_NAME = "Movie & Episode Downloads"
    private const val TORRENT_PREFETCH_TIMEOUT_MS = 4_000L

    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val activeFlag = AtomicBoolean(false)
    private val notifCounter = AtomicInteger(8100)

    @Volatile
    private var activeTorrentStream: TorrentStream? = null

    @Volatile
    private var activeListener: TorrentListener? = null

    @Volatile
    private var localMetaServer: ServerSocket? = null

    @Volatile
    private var activeTitle: String = ""

    fun isDownloading(): Boolean = activeFlag.get()

    fun enqueueTorrentDownload(
        context: Context,
        movie: MovieCatalogItem,
        stream: MovieStreamOption
    ) {
        val appContext = context.applicationContext
        val candidate = stream.toPlaybackCandidate()
        val infoHash = candidate.infoHash?.takeIf { it.isNotBlank() }
        val magnet = candidate.magnetUri?.takeIf { it.isNotBlank() }

        if (infoHash == null && magnet == null) {
            showToast(appContext, "No playable torrent hash found for download.")
            return
        }

        if (!activeFlag.compareAndSet(false, true)) {
            showToast(appContext, "Download already in progress: $activeTitle")
            return
        }

        val notificationId = notifCounter.incrementAndGet()
        val label = "${movie.name} (${stream.qualityLabel})"
        activeTitle = label
        ensureNotificationChannel(appContext)
        updateNotification(
            appContext,
            notificationId,
            title = "Downloading ${movie.name}",
            detail = "Preparing torrent metadata (${stream.qualityLabel})...",
            progress = 0,
            indeterminate = true,
            ongoing = true
        )
        showToast(appContext, "Starting torrent download: $label")

        val requestedFileIdx = candidate.fileIdx
        val targetFilenameHint = sanitizeDownloadFilename(
            rawName = stream.filename ?: stream.displayTitle,
            fallbackTitle = "${movie.name}_${stream.qualityLabel}"
        )

        executor.execute {
            try {
                val baseMagnet = TorrentTrackersConfig.injectPublicTrackersIntoMagnet(
                    rawMagnetOrHash = magnet ?: infoHash!!,
                    displayName = movie.name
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
                    if (prefetchedBytes != null && prefetchedBytes.size >= 64) {
                        startOneShotMetaServer(prefetchedBytes)?.let { url ->
                            launchTarget = url
                        }
                    }
                }

                val rootDir = File(appContext.cacheDir, "movies_torrent_downloads").apply {
                    if (!exists()) mkdirs()
                }
                rootDir.listFiles()?.forEach { child ->
                    runCatching { child.deleteRecursively() }
                }
                val sessionDir = File(rootDir, "dl_$notificationId").apply {
                    if (!exists()) mkdirs()
                }

                val options = TorrentOptions.Builder()
                    .saveLocation(sessionDir)
                    .prepareSize(TorrentTrackersConfig.PREBUFFER_PREPARE_SIZE_BYTES)
                    .removeFilesAfterStop(false)
                    .maxConnections(TorrentTrackersConfig.MAX_CONNECTIONS)
                    .maxUploadSpeed(TorrentTrackersConfig.MAX_UPLOAD_SPEED_BYTES_PER_SEC)
                    .maxDownloadSpeed(0)
                    .autoDownload(true)
                    .build()

                val completedExport = AtomicBoolean(false)
                var chosenFileIdx = -1
                var lastNotifAtMs = 0L

                val listener = object : TorrentListener {
                    override fun onStreamPrepared(torrent: Torrent) {
                        chosenFileIdx = resolveBestVideoFileIndex(torrent, requestedFileIdx)
                        applyDownloadPriorities(torrent, chosenFileIdx)
                        runCatching { torrent.startDownload() }
                        applyDownloadPriorities(torrent, chosenFileIdx)
                        updateNotification(
                            appContext,
                            notificationId,
                            title = "Downloading ${movie.name}",
                            detail = "Connecting to peers (${stream.qualityLabel})...",
                            progress = 1,
                            indeterminate = true,
                            ongoing = true
                        )
                    }

                    override fun onStreamStarted(torrent: Torrent) {
                        updateNotification(
                            appContext,
                            notificationId,
                            title = "Downloading ${movie.name}",
                            detail = "Peers connected · Starting download",
                            progress = 2,
                            indeterminate = false,
                            ongoing = true
                        )
                    }

                    override fun onStreamProgress(torrent: Torrent, status: StreamStatus) {
                        if (completedExport.get()) return
                        val now = System.currentTimeMillis()
                        val filePct = computeTargetFileProgress(torrent, chosenFileIdx, status.progress)
                        val speedText = TorrentTrackersConfig.formatTransferSpeed(status.downloadSpeed.toFloat())

                        if (now - lastNotifAtMs >= 1_200L) {
                            lastNotifAtMs = now
                            updateNotification(
                                appContext,
                                notificationId,
                                title = "Downloading ${movie.name} ($filePct%)",
                                detail = "${status.seeds} peers · $speedText · ${stream.qualityLabel}",
                                progress = filePct,
                                indeterminate = false,
                                ongoing = true
                            )
                        }

                        if (isTargetFileComplete(torrent, chosenFileIdx, status)) {
                            if (completedExport.compareAndSet(false, true)) {
                                finalizeCompletedDownload(
                                    appContext = appContext,
                                    torrent = torrent,
                                    chosenFileIdx = chosenFileIdx,
                                    sessionDir = sessionDir,
                                    fallbackFilename = targetFilenameHint,
                                    movieTitle = movie.name,
                                    notificationId = notificationId
                                )
                            }
                        }
                    }

                    override fun onStreamReady(torrent: Torrent) {
                        if (completedExport.get()) return
                        if (isTargetFileComplete(torrent, chosenFileIdx, null)) {
                            if (completedExport.compareAndSet(false, true)) {
                                finalizeCompletedDownload(
                                    appContext = appContext,
                                    torrent = torrent,
                                    chosenFileIdx = chosenFileIdx,
                                    sessionDir = sessionDir,
                                    fallbackFilename = targetFilenameHint,
                                    movieTitle = movie.name,
                                    notificationId = notificationId
                                )
                            }
                        }
                    }

                    override fun onStreamError(torrent: Torrent, e: Exception) {
                        if (completedExport.get()) return
                        updateNotification(
                            appContext,
                            notificationId,
                            title = "Download failed: ${movie.name}",
                            detail = e.message ?: "Torrent source unavailable",
                            progress = 0,
                            indeterminate = false,
                            ongoing = false
                        )
                        showToast(appContext, "Download failed: ${e.message ?: "No active peers"}")
                        cleanupSession(sessionDir)
                    }

                    override fun onStreamStopped() {
                        // Handled on finalize/error
                    }
                }

                activeListener = listener
                mainHandler.post {
                    try {
                        val ts = TorrentStream.init(options)
                        activeTorrentStream = ts
                        applySessionSettings(ts)
                        ts.addListener(listener)
                        ts.startStream(launchTarget)
                    } catch (e: Throwable) {
                        updateNotification(
                            appContext,
                            notificationId,
                            title = "Download failed: ${movie.name}",
                            detail = e.message ?: "Torrent engine error",
                            progress = 0,
                            indeterminate = false,
                            ongoing = false
                        )
                        showToast(appContext, "Download failed: ${e.message ?: "Torrent init error"}")
                        cleanupSession(sessionDir)
                    }
                }
            } catch (e: Throwable) {
                updateNotification(
                    appContext,
                    notificationId,
                    title = "Download failed: ${movie.name}",
                    detail = e.message ?: "Unexpected error",
                    progress = 0,
                    indeterminate = false,
                    ongoing = false
                )
                showToast(appContext, "Download failed: ${e.message ?: "Unexpected error"}")
                activeFlag.set(false)
            }
        }
    }

    private fun finalizeCompletedDownload(
        appContext: Context,
        torrent: Torrent,
        chosenFileIdx: Int,
        sessionDir: File,
        fallbackFilename: String,
        movieTitle: String,
        notificationId: Int
    ) {
        executor.execute {
            try {
                updateNotification(
                    appContext,
                    notificationId,
                    title = "Saving $movieTitle...",
                    detail = "Moving file to Downloads folder",
                    progress = 100,
                    indeterminate = true,
                    ongoing = true
                )

                val sourceFile = resolveTargetVideoFile(torrent, chosenFileIdx, sessionDir)
                if (sourceFile == null || !sourceFile.exists() || sourceFile.length() <= 0L) {
                    throw IllegalStateException("Downloaded file not found")
                }

                val finalName = sanitizeDownloadFilename(
                    rawName = sourceFile.name,
                    fallbackTitle = fallbackFilename
                )
                val savedLabel = exportFileToPublicDownloads(appContext, sourceFile, finalName)

                updateNotification(
                    appContext,
                    notificationId,
                    title = "Download complete",
                    detail = "Saved $savedLabel in Downloads",
                    progress = 100,
                    indeterminate = false,
                    ongoing = false
                )
                showToast(appContext, "Downloaded to Downloads/$savedLabel")
            } catch (e: Throwable) {
                updateNotification(
                    appContext,
                    notificationId,
                    title = "Save failed: $movieTitle",
                    detail = e.message ?: "Storage error",
                    progress = 0,
                    indeterminate = false,
                    ongoing = false
                )
                showToast(appContext, "Failed to save download: ${e.message ?: "Storage error"}")
            } finally {
                cleanupSession(sessionDir)
            }
        }
    }

    private fun exportFileToPublicDownloads(
        context: Context,
        source: File,
        desiredName: String
    ): String {
        val ext = desiredName.substringAfterLast('.', "mkv").lowercase(Locale.US)
        val mime = when (ext) {
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            "avi" -> "video/x-msvideo"
            "ts", "m2ts" -> "video/mp2t"
            else -> "video/x-matroska"
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, desiredName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("MediaStore rejected Downloads entry")
            try {
                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(source).use { inp ->
                        inp.copyTo(out, bufferSize = 256 * 1024)
                    }
                    out.flush()
                } ?: throw IllegalStateException("Unable to open Downloads output stream")
                val doneValues = ContentValues().apply {
                    put(MediaStore.Downloads.IS_PENDING, 0)
                }
                resolver.update(uri, doneValues, null, null)
                return desiredName
            } catch (e: Throwable) {
                runCatching { resolver.delete(uri, null, null) }
                throw e
            }
        } else {
            @Suppress("DEPRECATION")
            val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (!downloadsDir.exists()) downloadsDir.mkdirs()
            var target = File(downloadsDir, desiredName)
            var suffix = 1
            val stem = desiredName.substringBeforeLast('.')
            while (target.exists() && suffix < 50) {
                target = File(downloadsDir, "${stem}_$suffix.$ext")
                suffix++
            }
            FileInputStream(source).use { inp ->
                FileOutputStream(target).use { out ->
                    inp.copyTo(out, bufferSize = 256 * 1024)
                    out.flush()
                }
            }
            MediaScannerConnection.scanFile(
                context,
                arrayOf(target.absolutePath),
                arrayOf(mime),
                null
            )
            return target.name
        }
    }

    private fun cleanupSession(sessionDir: File) {
        runCatching { localMetaServer?.close() }
        localMetaServer = null

        val listener = activeListener
        activeListener = null
        activeTorrentStream?.let { ts ->
            runCatching {
                if (listener != null) ts.removeListener(listener)
            }
            runCatching { ts.stopStream() }
            activeTorrentStream = null
        }
        runCatching { sessionDir.deleteRecursively() }
        activeTitle = ""
        activeFlag.set(false)
    }

    private fun resolveBestVideoFileIndex(torrent: Torrent, requestedFileIdx: Int): Int {
        return try {
            val storage = torrent.torrentHandle.torrentFile()?.files() ?: return -1
            val numFiles = storage.numFiles()
            if (requestedFileIdx in 0 until numFiles) return requestedFileIdx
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
            bestIdx
        } catch (_: Throwable) {
            -1
        }
    }

    private fun resolveTargetVideoFile(torrent: Torrent, chosenFileIdx: Int, sessionDir: File): File? {
        try {
            val files = torrent.torrentHandle.torrentFile()?.files()
            if (files != null && chosenFileIdx in 0 until files.numFiles()) {
                val baseDir = torrent.saveLocation ?: sessionDir
                val candidate = File(baseDir, files.filePath(chosenFileIdx))
                if (candidate.exists()) return candidate
            }
        } catch (_: Throwable) {
        }
        return runCatching { torrent.videoFile }.getOrNull()
    }

    private fun applyDownloadPriorities(torrent: Torrent, chosenIdx: Int) {
        try {
            val handle = torrent.torrentHandle
            runCatching { handle.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD) }
            runCatching { handle.setUploadLimit(TorrentTrackersConfig.MAX_UPLOAD_SPEED_BYTES_PER_SEC) }
            val info = handle.torrentFile() ?: return
            val numFiles = info.numFiles()
            if (chosenIdx in 0 until numFiles) {
                val priorities = Priority.array(Priority.IGNORE, numFiles)
                priorities[chosenIdx] = Priority.TOP_PRIORITY
                handle.prioritizeFiles(priorities)
            }
        } catch (_: Throwable) {
        }
    }

    private fun computeTargetFileProgress(torrent: Torrent, chosenIdx: Int, fallbackPct: Float): Int {
        return try {
            val handle = torrent.torrentHandle
            val info = handle.torrentFile() ?: return fallbackPct.toInt().coerceIn(0, 99)
            val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
            val totalPieces = info.numPieces()
            if (totalPieces <= 0) return fallbackPct.toInt().coerceIn(0, 99)
            val files = info.files()
            val numFiles = files.numFiles()
            val fileOffset = if (chosenIdx in 0 until numFiles) files.fileOffset(chosenIdx) else 0L
            val fileSize = if (chosenIdx in 0 until numFiles) files.fileSize(chosenIdx) else info.totalSize()
            val firstPiece = (fileOffset / pieceLen).toInt().coerceIn(0, totalPieces - 1)
            val lastPiece = ((fileOffset + (fileSize - 1L).coerceAtLeast(0L)) / pieceLen)
                .toInt().coerceIn(firstPiece, totalPieces - 1)
            var haveCount = 0
            val count = (lastPiece - firstPiece + 1).coerceAtLeast(1)
            for (p in firstPiece..lastPiece) {
                if (handle.havePiece(p)) haveCount++
            }
            ((haveCount * 100) / count).coerceIn(0, 100)
        } catch (_: Throwable) {
            fallbackPct.toInt().coerceIn(0, 100)
        }
    }

    private fun isTargetFileComplete(torrent: Torrent, chosenIdx: Int, status: StreamStatus?): Boolean {
        return try {
            val handle = torrent.torrentHandle
            if (handle.status().isFinished) return true
            val info = handle.torrentFile() ?: return (status?.progress ?: 0f) >= 99.9f
            val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
            val totalPieces = info.numPieces()
            if (totalPieces <= 0) return (status?.progress ?: 0f) >= 99.9f
            val files = info.files()
            val numFiles = files.numFiles()
            val fileOffset = if (chosenIdx in 0 until numFiles) files.fileOffset(chosenIdx) else 0L
            val fileSize = if (chosenIdx in 0 until numFiles) files.fileSize(chosenIdx) else info.totalSize()
            val firstPiece = (fileOffset / pieceLen).toInt().coerceIn(0, totalPieces - 1)
            val lastPiece = ((fileOffset + (fileSize - 1L).coerceAtLeast(0L)) / pieceLen)
                .toInt().coerceIn(firstPiece, totalPieces - 1)
            for (p in firstPiece..lastPiece) {
                if (!handle.havePiece(p)) return false
            }
            true
        } catch (_: Throwable) {
            (status?.progress ?: 0f) >= 99.9f
        }
    }

    private fun applySessionSettings(ts: TorrentStream) {
        runCatching {
            val sessionField = ts.javaClass.declaredFields.firstOrNull {
                SessionManager::class.java.isAssignableFrom(it.type)
            } ?: return@runCatching
            sessionField.isAccessible = true
            val sessionManager = sessionField.get(ts) as? SessionManager ?: return@runCatching
            val sp = SettingsPack().apply {
                anonymousMode(false)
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

    private fun startOneShotMetaServer(torrentBytes: ByteArray): String? {
        return try {
            val server = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
            server.soTimeout = 10_000
            localMetaServer = server
            val port = server.localPort
            val thread = Thread({
                try {
                    val socket = server.accept()
                    socket.use { client ->
                        client.soTimeout = 4_000
                        val input = client.getInputStream()
                        val buf = ByteArray(1024)
                        runCatching { input.read(buf) }
                        val out = BufferedOutputStream(client.getOutputStream())
                        val headers = buildString {
                            append("HTTP/1.1 200 OK\r\n")
                            append("Content-Type: application/x-bittorrent\r\n")
                            append("Content-Length: ${torrentBytes.size}\r\n")
                            append("Connection: close\r\n\r\n")
                        }
                        out.write(headers.toByteArray(Charsets.US_ASCII))
                        out.write(torrentBytes)
                        out.flush()
                    }
                } catch (_: Throwable) {
                } finally {
                    runCatching { server.close() }
                    if (localMetaServer === server) {
                        localMetaServer = null
                    }
                }
            }, "mx-dl-meta-torrent")
            thread.isDaemon = true
            thread.start()
            "http://127.0.0.1:$port/meta.torrent"
        } catch (_: Throwable) {
            null
        }
    }

    private fun sanitizeDownloadFilename(rawName: String?, fallbackTitle: String): String {
        val candidate = (rawName?.takeIf { it.isNotBlank() } ?: fallbackTitle).trim()
        val lastSeg = candidate.split('/', '\\').lastOrNull().orEmpty()
        var cleaned = lastSeg
            .replace(Regex("""[\u0000-\u001f\u007f]"""), "")
            .replace(Regex("""\.\.+"""), ".")
            .replace(Regex("""[<>:"/\\|?*;'`]"""), "_")
            .replace(Regex("""\s+"""), " ")
            .trimStart('.')
            .trim()
        if (cleaned.isEmpty() || cleaned == ".") cleaned = "movie"
        val extRx = Regex("""\.(mkv|mp4|webm|mov|avi|m4v)$""", RegexOption.IGNORE_CASE)
        val extMatch = extRx.find(cleaned)
        var stem = if (extMatch != null) cleaned.dropLast(extMatch.value.length) else cleaned
        stem = stem.trim().ifEmpty { "movie" }.take(110).trim()
        val ext = extMatch?.value?.lowercase(Locale.US) ?: ".mkv"
        return "$stem$ext"
    }

    private fun ensureNotificationChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_LOW
                )
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun updateNotification(
        context: Context,
        id: Int,
        title: String,
        detail: String,
        progress: Int,
        indeterminate: Boolean,
        ongoing: Boolean
    ) {
        runCatching {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_download)
                .setContentTitle(title)
                .setContentText(detail)
                .setOnlyAlertOnce(true)
                .setOngoing(ongoing)
                .setAutoCancel(!ongoing)
            if (ongoing || indeterminate) {
                builder.setProgress(100, progress.coerceIn(0, 100), indeterminate)
            }
            nm.notify(id, builder.build())
        }
    }

    private fun showToast(context: Context, msg: String) {
        mainHandler.post {
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
        }
    }
}
