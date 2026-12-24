package com.mxstudio.app

import android.content.Context
import com.mxstudio.app.backend.ExtractorService
import com.mxstudio.app.backend.LiveTvService
import com.mxstudio.app.backend.LocalMediaService
import com.mxstudio.app.backend.MoviesService
import com.mxstudio.app.backend.NetClient
import com.mxstudio.app.backend.SafePathUtils
import com.mxstudio.app.backend.TorrentService
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class LocalWebBridgeServer(private val context: Context) {

    data class HttpRequest(
        val method: String,
        val path: String,
        val rawQuery: String,
        val query: Map<String, String>,
        val headers: Map<String, String>,
        val bodyBytes: ByteArray
    ) {
        fun header(name: String): String? = headers[name.lowercase(Locale.US)]
        fun queryParam(name: String): String? = query[name]
        fun bodyJson(): JSONObject {
            if (bodyBytes.isEmpty()) return JSONObject()
            return try {
                JSONObject(String(bodyBytes, Charsets.UTF_8))
            } catch (_: Throwable) {
                JSONObject()
            }
        }
    }

    class HttpResponder(
        private val out: OutputStream,
        private val isHead: Boolean
    ) {
        @Volatile
        private var committed = false

        fun sendJson(status: Int, json: String) {
            sendBytes(status, "application/json; charset=utf-8", json.toByteArray(Charsets.UTF_8), noStore = true)
        }

        fun sendText(
            status: Int,
            contentType: String,
            text: String,
            extraHeaders: Map<String, String> = emptyMap(),
            noStore: Boolean = true
        ) {
            sendBytes(status, contentType, text.toByteArray(Charsets.UTF_8), extraHeaders, noStore)
        }

        fun sendBytes(
            status: Int,
            contentType: String,
            bytes: ByteArray,
            extraHeaders: Map<String, String> = emptyMap(),
            noStore: Boolean = false
        ) {
            if (committed) return
            committed = true
            val headerStr = buildHeaders(
                status = status,
                contentType = contentType,
                contentLength = bytes.size.toLong(),
                extraHeaders = extraHeaders,
                noStore = noStore
            )
            out.write(headerStr.toByteArray(Charsets.US_ASCII))
            if (!isHead && bytes.isNotEmpty()) {
                out.write(bytes)
            }
            out.flush()
        }

        fun sendStream(
            status: Int,
            contentType: String,
            contentLength: Long,
            input: InputStream,
            extraHeaders: Map<String, String> = emptyMap(),
            noStore: Boolean = true
        ) {
            if (committed) {
                runCatching { input.close() }
                return
            }
            committed = true
            try {
                val headerStr = buildHeaders(
                    status = status,
                    contentType = contentType,
                    contentLength = contentLength,
                    extraHeaders = extraHeaders,
                    noStore = noStore
                )
                out.write(headerStr.toByteArray(Charsets.US_ASCII))
                if (!isHead) {
                    val buf = ByteArray(64 * 1024)
                    var read = input.read(buf)
                    while (read != -1) {
                        out.write(buf, 0, read)
                        read = input.read(buf)
                    }
                }
                out.flush()
            } finally {
                runCatching { input.close() }
            }
        }

        fun beginChunked(
            status: Int,
            contentType: String,
            extraHeaders: Map<String, String> = emptyMap(),
            noStore: Boolean = true
        ): OutputStream? {
            if (committed) return null
            committed = true
            val headerStr = buildHeaders(
                status = status,
                contentType = contentType,
                contentLength = -1L,
                extraHeaders = extraHeaders,
                noStore = noStore
            )
            out.write(headerStr.toByteArray(Charsets.US_ASCII))
            out.flush()
            return if (isHead) null else out
        }

        private fun statusText(code: Int): String = when (code) {
            200 -> "OK"
            204 -> "No Content"
            206 -> "Partial Content"
            400 -> "Bad Request"
            403 -> "Forbidden"
            404 -> "Not Found"
            415 -> "Unsupported Media Type"
            416 -> "Range Not Satisfiable"
            500 -> "Internal Server Error"
            502 -> "Bad Gateway"
            503 -> "Service Unavailable"
            504 -> "Gateway Timeout"
            else -> "OK"
        }

        private fun buildHeaders(
            status: Int,
            contentType: String,
            contentLength: Long,
            extraHeaders: Map<String, String>,
            noStore: Boolean
        ): String {
            return buildString {
                append("HTTP/1.1 ").append(status).append(' ').append(statusText(status)).append("\r\n")
                append("Content-Type: ").append(contentType).append("\r\n")
                if (contentLength >= 0L) {
                    append("Content-Length: ").append(contentLength).append("\r\n")
                }
                if (!extraHeaders.containsKey("Accept-Ranges") && !extraHeaders.containsKey("accept-ranges")) {
                    append("Accept-Ranges: bytes\r\n")
                }
                append("Access-Control-Allow-Origin: *\r\n")
                append("Access-Control-Allow-Methods: GET, POST, HEAD, OPTIONS\r\n")
                append("Access-Control-Allow-Headers: Content-Type, Range\r\n")
                if (noStore) {
                    append("Cache-Control: no-store\r\n")
                }
                for ((k, v) in extraHeaders) {
                    val cleanV = v.replace("\r", "").replace("\n", "")
                    append(k).append(": ").append(cleanV).append("\r\n")
                }
                append("Connection: close\r\n\r\n")
            }
        }
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val pool: ExecutorService = Executors.newCachedThreadPool()
    private val preferredPorts = intArrayOf(18421, 18422, 18423, 18424, 18425, 0)

    private lateinit var moviesService: MoviesService
    private lateinit var torrentService: TorrentService
    private lateinit var liveTvService: LiveTvService
    private lateinit var extractorService: ExtractorService
    private lateinit var localMediaService: LocalMediaService

    @Volatile
    var port: Int = 0
        private set

    fun start(): Int {
        if (running.get() && port > 0) return port
        val appContext = context.applicationContext
        NetClient.init(appContext)
        torrentService = TorrentService(appContext)
        moviesService = MoviesService(appContext)
        liveTvService = LiveTvService(appContext)
        extractorService = ExtractorService(appContext, moviesService)
        localMediaService = LocalMediaService(appContext)

        val localhost = InetAddress.getByName("127.0.0.1")
        var bound: ServerSocket? = null
        for (candidate in preferredPorts) {
            try {
                bound = ServerSocket(candidate, 128, localhost)
                break
            } catch (_: Throwable) {
            }
        }
        val srv = bound ?: ServerSocket(0, 128, localhost)
        serverSocket = srv
        port = srv.localPort
        running.set(true)

        val acceptThread = Thread({
            while (running.get() && !srv.isClosed) {
                try {
                    val client = srv.accept()
                    pool.execute { handleClient(client) }
                } catch (_: Throwable) {
                    if (!running.get()) break
                }
            }
        }, "mx-bridge-accept")
        acceptThread.isDaemon = true
        acceptThread.start()
        return port
    }

    fun stop() {
        running.set(false)
        runCatching { serverSocket?.close() }
        serverSocket = null
        runCatching { torrentService.shutdown() }
        pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            runCatching { sock.soTimeout = 30_000 }
            val input = BufferedInputStream(sock.getInputStream(), 16 * 1024)
            val output = BufferedOutputStream(sock.getOutputStream(), 64 * 1024)
            var parsedReq: HttpRequest? = null
            var responder: HttpResponder? = null
            try {
                val req = parseHttpRequest(input) ?: return
                parsedReq = req
                val res = HttpResponder(output, req.method == "HEAD")
                responder = res
                if (req.method == "OPTIONS") {
                    res.sendBytes(204, "text/plain", ByteArray(0))
                    return
                }
                dispatchRequest(req, res)
            } catch (e: Throwable) {
                if (parsedReq?.path?.startsWith("/api/") == true && responder != null) {
                    val msg = JSONObject.quote(e.message ?: "Internal bridge error")
                    runCatching { responder.sendJson(500, """{"ok":false,"error":$msg}""") }
                }
            }
        }
    }

    private fun parseHttpRequest(input: BufferedInputStream): HttpRequest? {
        val requestLine = readAsciiLine(input) ?: return null
        if (requestLine.isBlank()) return null
        val parts = requestLine.split(' ')
        if (parts.size < 2) return null
        val method = parts[0].trim().uppercase(Locale.US)
        val rawTarget = parts[1].trim()

        val qIdx = rawTarget.indexOf('?')
        val rawPath = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
        val rawQuery = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
        val decodedPath = runCatching { URLDecoder.decode(rawPath, "UTF-8") }.getOrDefault(rawPath)

        val headers = HashMap<String, String>()
        var contentLength = 0
        var line = readAsciiLine(input)
        while (!line.isNullOrEmpty()) {
            val colon = line.indexOf(':')
            if (colon > 0) {
                val k = line.substring(0, colon).trim().lowercase(Locale.US)
                val v = line.substring(colon + 1).trim()
                headers[k] = v
                if (k == "content-length") {
                    contentLength = v.toIntOrNull()?.coerceIn(0, 4 * 1024 * 1024) ?: 0
                }
            }
            line = readAsciiLine(input)
        }

        val bodyBytes = if (contentLength > 0) {
            val buf = ByteArray(contentLength)
            var offset = 0
            while (offset < contentLength) {
                val n = input.read(buf, offset, contentLength - offset)
                if (n == -1) break
                offset += n
            }
            if (offset == contentLength) buf else buf.copyOf(offset)
        } else {
            ByteArray(0)
        }

        val queryMap = LinkedHashMap<String, String>()
        if (rawQuery.isNotEmpty()) {
            for (pair in rawQuery.split('&')) {
                if (pair.isEmpty()) continue
                val eq = pair.indexOf('=')
                val k = if (eq >= 0) pair.substring(0, eq) else pair
                val v = if (eq >= 0) pair.substring(eq + 1) else ""
                val dk = runCatching { URLDecoder.decode(k, "UTF-8") }.getOrDefault(k)
                val dv = runCatching { URLDecoder.decode(v, "UTF-8") }.getOrDefault(v)
                queryMap[dk] = dv
            }
        }

        return HttpRequest(
            method = method,
            path = decodedPath,
            rawQuery = rawQuery,
            query = queryMap,
            headers = headers,
            bodyBytes = bodyBytes
        )
    }

    private fun readAsciiLine(input: InputStream): String? {
        val baos = ByteArrayOutputStream(128)
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (baos.size() == 0) null else baos.toString("US-ASCII")
            }
            if (b == '\n'.code) {
                val arr = baos.toByteArray()
                val len = if (arr.isNotEmpty() && arr[arr.size - 1] == '\r'.code.toByte()) arr.size - 1 else arr.size
                return String(arr, 0, len, Charsets.US_ASCII)
            }
            baos.write(b)
            if (baos.size() > 16_384) throw EOFException("Header line too long")
        }
    }

    private fun dispatchRequest(req: HttpRequest, res: HttpResponder) {
        val path = req.path
        if (path.startsWith("/api/")) {
            when {
                path == "/api/health" -> {
                    res.sendJson(200, """{"ok":true,"runtime":"android-bridge","port":$port}""")
                }
                path == "/api/extract-video" -> extractorService.handleExtractVideo(req, res)
                path == "/api/download-video" -> extractorService.handleDownloadVideo(req, res)
                path == "/api/video-remux" -> liveTvService.handleVideoRemux(req, res)
                path == "/api/live-tv/tamil" -> liveTvService.handleGetTamilChannels(req, res)
                path == "/api/live-tv/proxy" -> when (req.method) {
                    "POST" -> liveTvService.handleSaveProxyConfig(req, res)
                    "DELETE" -> liveTvService.handleDeleteProxyConfig(res)
                    else -> liveTvService.handleGetProxyConfig(res)
                }
                path == "/api/live-tv/proxy/test" -> liveTvService.handleTestProxy(res)
                path == "/api/live-tv/probe" -> liveTvService.handleProbe(req, res)
                path == "/api/proxy-stream" -> liveTvService.handleProxyStream(req, res)
                path == "/api/live-remux" -> liveTvService.handleLiveRemux(req, res)
                path == "/api/movies/mirrors" -> moviesService.handleGetMirrors(req, res)
                path == "/api/movies/mirrors/refresh" -> moviesService.handleRefreshMirrors(res)
                path == "/api/movies/link-index/stats" -> moviesService.handleLinkIndexStats(res)
                path == "/api/movies/link-index/lookup" -> moviesService.handleLinkIndexLookup(req, res)
                path == "/api/movies/link-index/start" -> moviesService.handleLinkIndexStart(req, res)
                path == "/api/movies/link-index/pause" -> moviesService.handleLinkIndexPause(res)
                path == "/api/movies/link-index/expire" -> moviesService.handleLinkIndexExpire(req, res)
                path == "/api/movies/link-index/refresh-one" -> moviesService.handleLinkIndexRefreshOne(req, res)
                path == "/api/movies/link-index/export" -> moviesService.handleLinkIndexExport(req, res)
                path == "/api/scraper/config" -> moviesService.handleScraperConfig(res)
                path == "/api/scraper/list" -> moviesService.handleScraperList(req, res)
                path == "/api/scraper/detail" -> moviesService.handleScraperDetail(req, res)
                path == "/api/scraper/resolve" -> moviesService.handleScraperResolve(req, res)
                path == "/api/telegram/status" -> {
                    res.sendJson(200, """{"ok":true,"configured":false,"mode":"off","running":false,"allowedChatsCount":0,"webhookReady":false,"adminApiEnabled":false}""")
                }
                path == "/api/movies/tamilmv-latest" -> moviesService.handleTamilMvLatest(req, res)
                path == "/api/movies/database" -> moviesService.handleDatabase(req, res)
                path == "/api/movies/daily-updates" -> moviesService.handleDailyUpdates(req, res)
                path == "/api/movies/sync-daily" -> moviesService.handleSyncDaily(req, res)
                path == "/api/movies/home" -> moviesService.handleHome(req, res)
                path == "/api/movies/search" -> moviesService.handleSearch(req, res)
                path == "/api/movies/trailer" -> moviesService.handleTrailer(req, res)
                path == "/api/movies/trailer-stream" -> moviesService.handleTrailerStream(req, res)
                path.startsWith("/api/movies/meta/") -> {
                    val id = path.removePrefix("/api/movies/meta/")
                    moviesService.handleMeta(id, req, res)
                }
                path.startsWith("/api/movies/streams/") -> {
                    val id = path.removePrefix("/api/movies/streams/")
                    moviesService.handleStreams(id, req, res)
                }
                path.startsWith("/api/movies/series-episodes/") -> {
                    val id = path.removePrefix("/api/movies/series-episodes/")
                    moviesService.handleSeriesEpisodes(id, req, res)
                }
                path == "/api/movies/resolve-direct" -> moviesService.handleResolveDirect(req, res)
                path.startsWith("/api/movies/direct-stream/") -> {
                    val token = path.removePrefix("/api/movies/direct-stream/")
                    moviesService.handleDirectStream(token, req, res)
                }
                path == "/api/movies/torrent-prewarm" -> torrentService.handlePrewarm(req, res, moviesService)
                path == "/api/movies/torrent-prepare" -> torrentService.handlePrepare(req, res, moviesService)
                path.startsWith("/api/movies/torrent-status/") -> {
                    val hash = path.removePrefix("/api/movies/torrent-status/")
                    torrentService.handleStatus(hash, res)
                }
                path.startsWith("/api/movies/torrent-tracks/") -> {
                    val hash = path.removePrefix("/api/movies/torrent-tracks/")
                    torrentService.handleTracks(hash, req, res)
                }
                path.startsWith("/api/movies/torrent-stream/") -> {
                    val hash = path.removePrefix("/api/movies/torrent-stream/")
                    torrentService.handleStream(hash, req, res)
                }
                path.startsWith("/api/movies/torrent-remux/") -> {
                    val hash = path.removePrefix("/api/movies/torrent-remux/")
                    torrentService.handleStream(hash, req, res)
                }
                path == "/api/local-media/status" -> localMediaService.handleStatus(res)
                path == "/api/local-media/scan" -> localMediaService.handleScan(res)
                path.startsWith("/api/local-media/stream/video/") -> {
                    val id = path.removePrefix("/api/local-media/stream/video/")
                    localMediaService.handleStream("video", id, req, res)
                }
                path.startsWith("/api/local-media/stream/audio/") -> {
                    val id = path.removePrefix("/api/local-media/stream/audio/")
                    localMediaService.handleStream("audio", id, req, res)
                }
                path.startsWith("/api/local-media/thumb/video/") -> {
                    val id = path.removePrefix("/api/local-media/thumb/video/")
                    localMediaService.handleThumb("video", id, res)
                }
                path.startsWith("/api/local-media/thumb/audio/") -> {
                    val id = path.removePrefix("/api/local-media/thumb/audio/")
                    localMediaService.handleThumb("audio", id, res)
                }
                else -> res.sendJson(404, """{"error":"API route not found"}""")
            }
            return
        }

        serveStaticWebAsset(path, res)
    }

    private fun serveStaticWebAsset(rawPath: String, res: HttpResponder) {
        val cleanedRel = SafePathUtils.normalizeWebAssetRelPath(rawPath)
        val assetMgr = context.assets
        val tryPath = if (cleanedRel.isEmpty()) "web/index.html" else "web/$cleanedRel"
        val resolvedPath = try {
            assetMgr.open(tryPath).close()
            tryPath
        } catch (_: Throwable) {
            "web/index.html"
        }

        try {
            val bytes = assetMgr.open(resolvedPath).use { it.readBytes() }
            val mime = guessMimeType(resolvedPath)
            val isHtml = resolvedPath.endsWith(".html", ignoreCase = true)
            val cacheHeaders = if (isHtml) {
                mapOf("Cache-Control" to "no-store")
            } else {
                mapOf("Cache-Control" to "public, max-age=31536000")
            }
            res.sendBytes(200, mime, bytes, extraHeaders = cacheHeaders, noStore = isHtml)
        } catch (_: Throwable) {
            res.sendText(404, "text/plain; charset=utf-8", "Web assets bundle not found.")
        }
    }

    private fun guessMimeType(path: String): String {
        val lower = path.lowercase(Locale.US)
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            lower.endsWith(".css") -> "text/css; charset=utf-8"
            lower.endsWith(".json") -> "application/json; charset=utf-8"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".ico") -> "image/x-icon"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            lower.endsWith(".ttf") -> "font/ttf"
            lower.endsWith(".wasm") -> "application/wasm"
            else -> "application/octet-stream"
        }
    }
}
