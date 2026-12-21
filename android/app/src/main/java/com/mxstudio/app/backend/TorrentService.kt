package com.mxstudio.app.backend

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.github.se_bastiaan.torrentstream.StreamStatus
import com.github.se_bastiaan.torrentstream.Torrent
import com.github.se_bastiaan.torrentstream.TorrentOptions
import com.github.se_bastiaan.torrentstream.TorrentStream
import com.github.se_bastiaan.torrentstream.listeners.TorrentListener
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionManager
import org.libtorrent4j.SettingsPack
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.swig.settings_pack
import java.io.BufferedOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class TorrentService(private val context: Context) {

    companion object {
        private val PUBLIC_TRACKERS = listOf(
            "udp://tracker.opentrackr.org:1337/announce",
            "udp://open.stealth.si:80/announce",
            "udp://tracker.torrent.eu.org:451/announce",
            "udp://exodus.desync.com:6969/announce",
            "udp://open.demonii.com:1337/announce",
            "udp://tracker.openbittorrent.com:80/announce",
            "udp://tracker.tiny-vps.com:6969/announce",
            "udp://tracker.moeking.me:6969/announce",
            "udp://explodie.org:6969/announce",
            "udp://tracker.dler.org:6969/announce",
            "udp://p4p.arenabg.com:1337/announce",
            "wss://tracker.openwebtorrent.com",
            "wss://tracker.btorrent.xyz",
            "https://tracker.tamersunion.org:443/announce"
        )
        private const val MAX_UPLOAD_BYTES_PER_SEC = 90 * 1024
        private const val MAX_CONNECTIONS = 220
        private const val PREPARE_SIZE_BYTES = 5L * 1024L * 1024L
    }

    private class ActiveSession(
        val infoHash: String,
        val requestedFileIdx: Int,
        val sessionDir: File
    ) {
        @Volatile var torrentStream: TorrentStream? = null
        @Volatile var torrent: Torrent? = null
        @Volatile var listener: TorrentListener? = null
        @Volatile var chosenFileIdx: Int = -1
        @Volatile var fileName: String = "movie.mkv"
        @Volatile var fileLength: Long = 0L
        @Volatile var peers: Int = 0
        @Volatile var downloadSpeedBytesPerSec: Float = 0f
        @Volatile var progress: Float = 0f
        @Volatile var ready: Boolean = false
        @Volatile var errorMsg: String? = null
        @Volatile var lastTouchedAt: Long = System.currentTimeMillis()
        val preparedLatch = CountDownLatch(1)
        val readyLatch = CountDownLatch(1)
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessions = ConcurrentHashMap<String, ActiveSession>()
    @Volatile
    private var activeHash: String? = null

    fun handlePrewarm(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder, movies: MoviesService) {
        val rawHash = req.queryParam("infoHash").orEmpty().trim().lowercase(Locale.US)
        if (!rawHash.matches(Regex("[a-f0-9]{32,40}"))) {
            res.sendJson(400, """{"ok":false,"error":"Invalid infoHash"}""")
            return
        }
        val fileIdx = req.queryParam("fileIdx")?.toIntOrNull() ?: -1
        val trackers = extractTrackers(req.rawQuery)
        val attachmentUrl = req.queryParam("attachmentUrl")
        val referer = req.queryParam("referer")
        getOrStartSession(rawHash, fileIdx, trackers, attachmentUrl, referer, movies)
        res.sendJson(200, JSONObject().put("ok", true).put("infoHash", rawHash).toString())
    }

    fun handlePrepare(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder, movies: MoviesService) {
        val rawHash = req.queryParam("infoHash").orEmpty().trim().lowercase(Locale.US)
        if (!rawHash.matches(Regex("[a-f0-9]{32,40}"))) {
            res.sendJson(400, """{"ready":false,"error":"Invalid infoHash"}""")
            return
        }
        val fileIdx = req.queryParam("fileIdx")?.toIntOrNull() ?: -1
        val audioIdx = req.queryParam("audioIdx")?.toIntOrNull() ?: 0
        val trackers = extractTrackers(req.rawQuery)
        val attachmentUrl = req.queryParam("attachmentUrl")
        val referer = req.queryParam("referer")

        val session = getOrStartSession(rawHash, fileIdx, trackers, attachmentUrl, referer, movies)
        session.lastTouchedAt = System.currentTimeMillis()
        session.preparedLatch.await(12, TimeUnit.SECONDS)

        val chosen = if (session.chosenFileIdx >= 0) session.chosenFileIdx else fileIdx.coerceAtLeast(0)
        val streamUrl = "/api/movies/torrent-stream/$rawHash?fileIdx=$chosen"
        val out = JSONObject().apply {
            put("ready", session.ready || session.torrent != null)
            put("infoHash", rawHash)
            put("fileIdx", chosen)
            put("fileName", session.fileName)
            put("fileLength", session.fileLength)
            put("peers", session.peers)
            put("downloadSpeedBytesPerSec", session.downloadSpeedBytesPerSec.toLong())
            put("downloadSpeedKb", (session.downloadSpeedBytesPerSec / 1024.0).toInt())
            put("playUrl", streamUrl)
            put("directRangeUrl", streamUrl)
            put("remuxUrl", "/api/movies/torrent-remux/$rawHash?fileIdx=$chosen")
            put("audioTracks", JSONArray())
            put("defaultAudioIdx", audioIdx.coerceAtLeast(0))
            if (!session.errorMsg.isNullOrBlank()) put("error", session.errorMsg)
        }
        res.sendJson(200, out.toString())
    }

    fun handleStatus(rawHashParam: String, res: LocalWebBridgeServer.HttpResponder) {
        val hash = rawHashParam.substringBefore('?').trim().lowercase(Locale.US)
        val s = sessions[hash]
        if (s == null) {
            res.sendJson(
                200,
                JSONObject().apply {
                    put("active", false)
                    put("ready", false)
                    put("infoHash", hash)
                    put("peers", 0)
                    put("downloadSpeedBytesPerSec", 0)
                    put("uploadSpeedBytesPerSec", 0)
                    put("downloadedBytes", 0)
                    put("totalBytes", 0)
                    put("progressPercent", 0)
                }.toString()
            )
            return
        }
        s.lastTouchedAt = System.currentTimeMillis()
        val downloadedBytes = ((s.progress.toDouble() / 100.0) * s.fileLength.toDouble()).toLong().coerceAtLeast(0L)
        res.sendJson(
            200,
            JSONObject().apply {
                put("active", true)
                put("infoHash", hash)
                put("ready", s.ready)
                put("progressPercent", s.progress.toDouble())
                put("peers", s.peers)
                put("downloadSpeedBytesPerSec", s.downloadSpeedBytesPerSec.toLong())
                put("uploadSpeedBytesPerSec", 0)
                put("downloadedBytes", downloadedBytes)
                put("totalBytes", s.fileLength)
                put("fileName", s.fileName)
                put("fileLength", s.fileLength)
            }.toString()
        )
    }

    fun handleTracks(rawHashParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val hash = rawHashParam.substringBefore('?').trim().lowercase(Locale.US)
        val audioIdx = req.queryParam("audioIdx")?.toIntOrNull() ?: 0
        res.sendJson(
            200,
            JSONObject().apply {
                put("infoHash", hash)
                put("tracks", JSONArray())
                put("defaultAudioIdx", audioIdx.coerceAtLeast(0))
            }.toString()
        )
    }

    fun handleStream(rawHashParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val hash = rawHashParam.substringBefore('?').trim().lowercase(Locale.US)
        val session = sessions[hash]
        if (session == null) {
            res.sendJson(404, """{"error":"Torrent session not active"}""")
            return
        }
        session.lastTouchedAt = System.currentTimeMillis()
        if (session.torrent == null) {
            session.preparedLatch.await(15, TimeUnit.SECONDS)
        }
        val torrent = session.torrent
        if (torrent == null) {
            res.sendJson(504, """{"error":"Torrent peers not ready"}""")
            return
        }

        val fileIdx = req.queryParam("fileIdx")?.toIntOrNull() ?: session.chosenFileIdx
        val targetFile = waitForTargetFile(torrent, fileIdx, session.sessionDir, 15_000L)
        if (targetFile == null) {
            res.sendJson(504, """{"error":"Video file not initialized yet"}""")
            return
        }

        val totalLen = session.fileLength.takeIf { it > 0L } ?: targetFile.length()
        if (totalLen <= 0L) {
            res.sendJson(504, """{"error":"Torrent file length unknown"}""")
            return
        }

        val rangeHeader = req.header("range")
        var startByte = 0L
        var endByte = totalLen - 1L
        var isPartial = false
        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=", ignoreCase = true)) {
            val spec = rangeHeader.substring(6).trim().substringBefore(',')
            val parts = spec.split('-')
            val rawStart = parts.getOrNull(0)?.trim().orEmpty()
            val rawEnd = parts.getOrNull(1)?.trim().orEmpty()
            if (rawStart.isEmpty() && rawEnd.isNotEmpty()) {
                val suffix = rawEnd.toLongOrNull() ?: 0L
                startByte = (totalLen - suffix).coerceAtLeast(0L)
            } else {
                startByte = rawStart.toLongOrNull()?.coerceIn(0L, totalLen - 1L) ?: 0L
                if (rawEnd.isNotEmpty()) {
                    endByte = rawEnd.toLongOrNull()?.coerceIn(startByte, totalLen - 1L) ?: (totalLen - 1L)
                }
            }
            isPartial = true
        }
        if (startByte > endByte || startByte >= totalLen) {
            res.sendText(416, "text/plain", "", mapOf("Content-Range" to "bytes */$totalLen"))
            return
        }

        val contentLen = (endByte - startByte) + 1L
        val mime = guessVideoMime(session.fileName)
        val headers = HashMap<String, String>()
        headers["Accept-Ranges"] = "bytes"
        if (isPartial) {
            headers["Content-Range"] = "bytes $startByte-$endByte/$totalLen"
        }

        if (req.method == "HEAD") {
            res.sendBytes(if (isPartial) 206 else 200, mime, ByteArray(0), headers)
            return
        }

        val outStream = res.beginChunked(
            status = if (isPartial) 206 else 200,
            contentType = mime,
            extraHeaders = headers + mapOf("Content-Length" to contentLen.toString()),
            noStore = true
        ) ?: return

        prioritizeByteRange(torrent, fileIdx, startByte)

        val buf = ByteArray(64 * 1024)
        var cursor = startByte
        var remaining = contentLen
        RandomAccessFile(targetFile, "r").use { raf ->
            while (remaining > 0L) {
                session.lastTouchedAt = System.currentTimeMillis()
                val ok = waitUntilByteAvailable(torrent, fileIdx, targetFile, cursor, 16_000L)
                if (!ok) break
                val toRead = minOf(buf.size.toLong(), remaining).toInt()
                raf.seek(cursor)
                val n = raf.read(buf, 0, toRead)
                if (n <= 0) {
                    Thread.sleep(150L)
                    continue
                }
                outStream.write(buf, 0, n)
                cursor += n
                remaining -= n
            }
            outStream.flush()
        }
    }

    private fun waitForTargetFile(torrent: Torrent, fileIdx: Int, sessionDir: File, timeoutMs: Long): File? {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            val resolved = resolveFileOnDisk(torrent, fileIdx, sessionDir)
            if (resolved != null && resolved.exists()) return resolved
            Thread.sleep(200L)
        }
        return resolveFileOnDisk(torrent, fileIdx, sessionDir)
    }

    private fun resolveFileOnDisk(torrent: Torrent, fileIdx: Int, sessionDir: File): File? {
        return try {
            val info = torrent.torrentHandle.torrentFile()
            if (info != null && fileIdx in 0 until info.numFiles()) {
                val rel = info.files().filePath(fileIdx)
                val f = File(torrent.saveLocation ?: sessionDir, rel)
                if (f.exists()) return f
            }
            torrent.videoFile
        } catch (_: Throwable) {
            null
        }
    }

    private fun prioritizeByteRange(torrent: Torrent, fileIdx: Int, byteOffset: Long) {
        try {
            val handle = torrent.torrentHandle
            val info = handle.torrentFile() ?: return
            val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
            val files = info.files()
            val numFiles = files.numFiles()
            val fileOffset = if (fileIdx in 0 until numFiles) files.fileOffset(fileIdx) else 0L
            val fileSize = if (fileIdx in 0 until numFiles) files.fileSize(fileIdx) else info.totalSize()
            val totalPieces = info.numPieces()
            val targetPiece = ((fileOffset + byteOffset) / pieceLen).toInt().coerceIn(0, (totalPieces - 1).coerceAtLeast(0))
            val lastFilePiece = ((fileOffset + (fileSize - 1L).coerceAtLeast(0L)) / pieceLen).toInt()
                .coerceIn(targetPiece, (totalPieces - 1).coerceAtLeast(0))
            val burstEnd = minOf(lastFilePiece, targetPiece + 14)
            for (p in targetPiece..burstEnd) {
                if (!handle.havePiece(p)) {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                    handle.setPieceDeadline(p, 500 + (p - targetPiece) * 200)
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun waitUntilByteAvailable(
        torrent: Torrent,
        fileIdx: Int,
        file: File,
        byteOffset: Long,
        timeoutMs: Long
    ): Boolean {
        val handle = torrent.torrentHandle
        val info = handle.torrentFile()
        if (info == null) {
            return file.length() > byteOffset
        }
        val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
        val files = info.files()
        val numFiles = files.numFiles()
        val fileOffset = if (fileIdx in 0 until numFiles) files.fileOffset(fileIdx) else 0L
        val pieceIdx = ((fileOffset + byteOffset) / pieceLen).toInt().coerceIn(0, (info.numPieces() - 1).coerceAtLeast(0))
        if (handle.havePiece(pieceIdx) && file.length() > byteOffset) return true

        prioritizeByteRange(torrent, fileIdx, byteOffset)
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (handle.havePiece(pieceIdx) && file.length() > byteOffset) return true
            Thread.sleep(160L)
        }
        return file.length() > byteOffset
    }

    @Synchronized
    private fun getOrStartSession(
        infoHash: String,
        fileIdx: Int,
        trackers: List<String>,
        attachmentUrl: String?,
        referer: String?,
        movies: MoviesService
    ): ActiveSession {
        sessions[infoHash]?.let { existing ->
            if (existing.errorMsg == null) {
                existing.lastTouchedAt = System.currentTimeMillis()
                return existing
            }
        }

        // Stop any previous active torrent session to keep device memory/disk clean on Android
        val prevHash = activeHash
        if (prevHash != null && prevHash != infoHash) {
            sessions.remove(prevHash)?.let { old ->
                stopSession(old)
            }
        }

        val rootDir = File(context.cacheDir, "movies_torrent_stream").apply {
            if (!exists()) mkdirs()
        }
        val dir = File(rootDir, infoHash).apply {
            if (!exists()) mkdirs()
        }
        val session = ActiveSession(infoHash, fileIdx, dir)
        sessions[infoHash] = session
        activeHash = infoHash

        val baseMagnet = buildMagnet(infoHash, trackers)
        var launchTarget = baseMagnet

        if (!attachmentUrl.isNullOrBlank() && NetClient.isSafePublicHttpUrl(attachmentUrl)) {
            val metaBytes = NetClient.fetchBytes(attachmentUrl, referer = referer, timeoutMs = 4500L)
            if (metaBytes != null && metaBytes.size >= 64) {
                startOneShotTorrentServer(metaBytes)?.let { launchTarget = it }
            }
        }

        val options = TorrentOptions.Builder()
            .saveLocation(dir)
            .prepareSize(PREPARE_SIZE_BYTES)
            .removeFilesAfterStop(true)
            .maxConnections(MAX_CONNECTIONS)
            .maxUploadSpeed(MAX_UPLOAD_BYTES_PER_SEC)
            .maxDownloadSpeed(0)
            .autoDownload(true)
            .build()

        val listener = object : TorrentListener {
            override fun onStreamPrepared(torrent: Torrent?) {
                val t = torrent ?: return
                session.torrent = t
                val chosen = resolveBestVideoFileIdx(t, session.requestedFileIdx)
                session.chosenFileIdx = chosen
                readFileMetadata(t, chosen, session)
                applyStreamingPriorities(t, chosen)
                runCatching { t.startDownload() }
                session.preparedLatch.countDown()
            }

            override fun onStreamStarted(torrent: Torrent?) {
                val t = torrent ?: return
                session.torrent = t
                if (session.chosenFileIdx < 0) {
                    session.chosenFileIdx = resolveBestVideoFileIdx(t, session.requestedFileIdx)
                    readFileMetadata(t, session.chosenFileIdx, session)
                }
                applyStreamingPriorities(t, session.chosenFileIdx)
                session.preparedLatch.countDown()
            }

            override fun onStreamProgress(torrent: Torrent?, status: StreamStatus?) {
                val st = status ?: return
                session.lastTouchedAt = System.currentTimeMillis()
                session.peers = st.seeds
                session.downloadSpeedBytesPerSec = st.downloadSpeed.toFloat()
                session.progress = st.progress
                if (st.progress >= 2.0f) {
                    session.ready = true
                    session.readyLatch.countDown()
                }
            }

            override fun onStreamReady(torrent: Torrent?) {
                if (torrent != null) session.torrent = torrent
                session.ready = true
                session.preparedLatch.countDown()
                session.readyLatch.countDown()
            }

            override fun onStreamError(torrent: Torrent?, e: Exception?) {
                session.errorMsg = e?.message ?: "Torrent error"
                session.preparedLatch.countDown()
                session.readyLatch.countDown()
            }

            override fun onStreamStopped() {
                session.preparedLatch.countDown()
                session.readyLatch.countDown()
            }
        }
        session.listener = listener

        mainHandler.post {
            try {
                val ts = TorrentStream.init(options)
                session.torrentStream = ts
                applySessionSettings(ts)
                ts.addListener(listener)
                ts.startStream(launchTarget)
            } catch (e: Throwable) {
                session.errorMsg = e.message ?: "Failed to init TorrentStream"
                session.preparedLatch.countDown()
                session.readyLatch.countDown()
            }
        }

        return session
    }

    private fun stopSession(s: ActiveSession) {
        s.listener?.let { l -> runCatching { s.torrentStream?.removeListener(l) } }
        runCatching { s.torrentStream?.stopStream() }
        runCatching { s.sessionDir.deleteRecursively() }
    }

    fun shutdown() {
        for (entry in sessions.values) {
            stopSession(entry)
        }
        sessions.clear()
    }

    private fun extractTrackers(rawQuery: String): List<String> {
        val out = LinkedHashSet<String>()
        if (rawQuery.isBlank()) return emptyList()
        for (pair in rawQuery.split('&')) {
            val eq = pair.indexOf('=')
            val k = if (eq >= 0) pair.substring(0, eq) else pair
            if (eq < 0) continue
            val decoded = runCatching { URLDecoder.decode(pair.substring(eq + 1), "UTF-8") }.getOrDefault("")
            if (decoded.isBlank()) continue
            val candidates = if (k == "trackers") decoded.split(',') else if (k == "tr") listOf(decoded) else emptyList()
            for (raw in candidates) {
                val v = raw.trim()
                if (v.startsWith("udp://") || v.startsWith("wss://") || v.startsWith("ws://") ||
                    v.startsWith("https://") || v.startsWith("http://")
                ) {
                    out.add(v)
                }
            }
        }
        return out.toList()
    }

    private fun buildMagnet(infoHash: String, extraTrackers: List<String>): String {
        val merged = LinkedHashSet<String>()
        merged.addAll(extraTrackers)
        merged.addAll(PUBLIC_TRACKERS)
        return buildString {
            append("magnet:?xt=urn:btih:").append(infoHash)
            for (tr in merged) {
                append("&tr=").append(URLEncoder.encode(tr, "UTF-8"))
            }
        }
    }

    private fun resolveBestVideoFileIdx(torrent: Torrent, requested: Int): Int {
        return try {
            val info = torrent.torrentHandle.torrentFile() ?: return 0
            val n = info.numFiles()
            if (requested in 0 until n) return requested
            val files = info.files()
            var bestIdx = 0
            var bestSize = -1L
            val videoExts = setOf("mkv", "mp4", "m4v", "avi", "mov", "webm", "ts", "m2ts")
            for (i in 0 until n) {
                val p = files.filePath(i).lowercase(Locale.US)
                if (p.contains("sample")) continue
                val ext = p.substringAfterLast('.', "")
                val sz = files.fileSize(i)
                if (ext in videoExts && sz > bestSize) {
                    bestSize = sz
                    bestIdx = i
                }
            }
            bestIdx
        } catch (_: Throwable) {
            0
        }
    }

    private fun readFileMetadata(torrent: Torrent, idx: Int, session: ActiveSession) {
        try {
            val info = torrent.torrentHandle.torrentFile() ?: return
            val files = info.files()
            if (idx in 0 until files.numFiles()) {
                session.fileName = files.filePath(idx).substringAfterLast('/')
                session.fileLength = files.fileSize(idx)
            }
        } catch (_: Throwable) {
        }
    }

    private fun applyStreamingPriorities(torrent: Torrent, chosenIdx: Int) {
        try {
            val handle = torrent.torrentHandle
            runCatching { handle.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD) }
            runCatching { handle.setUploadLimit(MAX_UPLOAD_BYTES_PER_SEC) }
            val info = handle.torrentFile() ?: return
            val numFiles = info.numFiles()
            if (chosenIdx in 0 until numFiles) {
                val priorities = Priority.array(Priority.IGNORE, numFiles)
                priorities[chosenIdx] = Priority.TOP_PRIORITY
                handle.prioritizeFiles(priorities)
            }
            val totalPieces = info.numPieces()
            val pieceLen = info.pieceLength().toLong().coerceAtLeast(16_384L)
            val files = info.files()
            val offset = if (chosenIdx in 0 until numFiles) files.fileOffset(chosenIdx) else 0L
            val size = if (chosenIdx in 0 until numFiles) files.fileSize(chosenIdx) else info.totalSize()
            if (totalPieces > 0 && size > 0L) {
                val firstPiece = (offset / pieceLen).toInt().coerceIn(0, totalPieces - 1)
                val lastPiece = ((offset + size - 1L) / pieceLen).toInt().coerceIn(firstPiece, totalPieces - 1)
                val span = (lastPiece - firstPiece + 1).coerceAtLeast(1)
                val headCount = maxOf(6, (span * 0.05).toInt())
                val tailCount = maxOf(4, (span * 0.02).toInt())
                val headEnd = minOf(lastPiece, firstPiece + headCount)
                for (p in firstPiece..headEnd) {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                }
                val tailStart = maxOf(firstPiece, lastPiece - tailCount + 1)
                for (p in tailStart..lastPiece) {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun applySessionSettings(ts: TorrentStream) {
        runCatching {
            val mgr = ts.sessionManager ?: run {
                val sessionField = ts.javaClass.declaredFields.firstOrNull {
                    SessionManager::class.java.isAssignableFrom(it.type)
                } ?: return@runCatching
                sessionField.isAccessible = true
                sessionField.get(ts) as? SessionManager
            } ?: return@runCatching
            val sp = SettingsPack().apply {
                anonymousMode(false)
                setBoolean(settings_pack.bool_types.enable_dht.swigValue(), true)
                setBoolean(settings_pack.bool_types.enable_lsd.swigValue(), true)
                setBoolean(settings_pack.bool_types.prefer_rc4.swigValue(), true)
                setInteger(settings_pack.int_types.out_enc_policy.swigValue(), settings_pack.enc_policy.pe_enabled.swigValue())
                setInteger(settings_pack.int_types.in_enc_policy.swigValue(), settings_pack.enc_policy.pe_enabled.swigValue())
                setInteger(settings_pack.int_types.allowed_enc_level.swigValue(), settings_pack.enc_level.pe_both.swigValue())
                uploadRateLimit(MAX_UPLOAD_BYTES_PER_SEC)
                connectionsLimit(MAX_CONNECTIONS)
            }
            mgr.applySettings(sp)
        }
    }

    private fun startOneShotTorrentServer(torrentBytes: ByteArray): String? {
        return try {
            val srv = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
            srv.soTimeout = 10_000
            val p = srv.localPort
            val t = Thread({
                try {
                    srv.accept().use { client ->
                        client.soTimeout = 4_000
                        val buf = ByteArray(1024)
                        runCatching { client.getInputStream().read(buf) }
                        val out = BufferedOutputStream(client.getOutputStream())
                        val hdr = "HTTP/1.1 200 OK\r\nContent-Type: application/x-bittorrent\r\nContent-Length: ${torrentBytes.size}\r\nConnection: close\r\n\r\n"
                        out.write(hdr.toByteArray(Charsets.US_ASCII))
                        out.write(torrentBytes)
                        out.flush()
                    }
                } catch (_: Throwable) {
                } finally {
                    runCatching { srv.close() }
                }
            }, "mx-meta-torrent")
            t.isDaemon = true
            t.start()
            "http://127.0.0.1:$p/meta.torrent"
        } catch (_: Throwable) {
            null
        }
    }

    private fun guessVideoMime(name: String): String {
        val lower = name.lowercase(Locale.US)
        return when {
            lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".avi") -> "video/x-msvideo"
            lower.endsWith(".ts") || lower.endsWith(".m2ts") -> "video/mp2t"
            else -> "video/x-matroska"
        }
    }
}
