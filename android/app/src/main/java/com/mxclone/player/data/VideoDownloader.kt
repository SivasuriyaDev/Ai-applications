package com.mxclone.player.data

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.CookieManager
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import org.json.JSONObject

data class DetectedStream(
    val url: String,
    val title: String,
    val formatLabel: String,
    val qualityLabel: String,
    val referer: String?,
    val isDirectDownload: Boolean,
    val cookie: String? = null,
    val authHeader: String? = null,
    val audioTrackUrl: String? = null
)

data class ExtractionOutcome(
    val sourceUrl: String,
    val pageTitle: String,
    val embedUrls: List<String>,
    val streams: List<DetectedStream>
)

data class DownloadedMediaResult(
    val uri: Uri,
    val filename: String,
    val bytesSaved: Long
)

object VideoDownloader {

    const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private val BLOCKED_HOST_REGEX =
        Regex("^(localhost|127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.0\\.0\\.0|\\[?::1]?|\\[?fe80:|\\[?fc00:|\\[?fd)", RegexOption.IGNORE_CASE)

    fun isSafeHttpUrl(raw: String): Boolean {
        return try {
            val uri = URI(raw.trim())
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme != "http" && scheme != "https") return false
            val host = uri.host?.lowercase() ?: return false
            if (BLOCKED_HOST_REGEX.containsMatchIn(host)) return false
            if (host.startsWith("172.")) {
                val octet = host.split('.').getOrNull(1)?.toIntOrNull() ?: 0
                if (octet in 16..31) return false
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    fun parseInputTarget(rawInput: String): Pair<String?, Boolean> {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return null to false

        val srcRegex = Regex("<(?:iframe|video|source|audio)\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        val match = srcRegex.find(trimmed)
        if (match != null) {
            val rawSrc = decodeHtml(match.groupValues[1].trim())
            val normalized = if (rawSrc.startsWith("//")) "https:$rawSrc" else rawSrc
            return (if (isSafeHttpUrl(normalized)) normalized else null) to true
        }

        val normalized = if (trimmed.startsWith("//")) "https:$trimmed" else trimmed
        if (isSafeHttpUrl(normalized)) {
            return normalized to false
        }

        val urlRegex = Regex("https?://[^\\s\"'<>]+", RegexOption.IGNORE_CASE)
        val found = urlRegex.find(trimmed)?.value
        if (found != null && isSafeHttpUrl(found)) {
            return found to false
        }
        return null to false
    }

    const val DESKTOP_CHROME_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    fun looksLikeVideoOrAudioUrl(url: String): Boolean {
        val clean = url.substringBefore('?').substringBefore('#').lowercase()
        if (clean.endsWith(".jpg") || clean.endsWith(".jpeg") || clean.endsWith(".png") ||
            clean.endsWith(".webp") || clean.endsWith(".gif") || clean.endsWith(".css") ||
            clean.endsWith(".js") || clean.endsWith(".svg")
        ) {
            return false
        }
        val lower = url.lowercase()
        if (lower.contains("googlevideo.com/videoplayback") ||
            lower.contains("mime=video") ||
            lower.contains("mime=audio") ||
            lower.contains("mime%3dvideo") ||
            lower.contains("mime%3daudio")
        ) {
            return true
        }
        if ((lower.contains("fbcdn.net") || lower.contains("cdninstagram.com") || lower.contains("video.twimg.com")) &&
            (clean.endsWith(".mp4") || clean.endsWith(".m3u8") || lower.contains(".mp4") || lower.contains("/v/t"))
        ) {
            return true
        }
        return clean.endsWith(".mp4") ||
            clean.endsWith(".m4v") ||
            clean.endsWith(".webm") ||
            clean.endsWith(".mkv") ||
            clean.endsWith(".mov") ||
            clean.endsWith(".avi") ||
            clean.endsWith(".flv") ||
            clean.endsWith(".wmv") ||
            clean.endsWith(".ts") ||
            clean.endsWith(".m2ts") ||
            clean.endsWith(".3gp") ||
            clean.endsWith(".m3u8") ||
            clean.endsWith(".mpd") ||
            clean.endsWith(".mp3") ||
            clean.endsWith(".m4a") ||
            clean.endsWith(".aac") ||
            clean.endsWith(".flac") ||
            clean.endsWith(".opus") ||
            clean.endsWith(".ogg") ||
            clean.endsWith(".wav") ||
            clean.endsWith(".wma")
    }

    fun inferFormatLabel(url: String, mime: String = ""): Pair<String, Boolean> {
        val clean = url.substringBefore('?').substringBefore('#').lowercase()
        val full = url.lowercase()
        val m = mime.lowercase()
        return when {
            clean.endsWith(".m3u8") || m.contains("mpegurl") -> "HLS Stream" to false
            clean.endsWith(".mpd") || m.contains("dash") -> "DASH Stream" to false
            clean.endsWith(".webm") || m.contains("webm") ||
                full.contains("mime=video/webm") || full.contains("mime=video%2fwebm") -> "WEBM" to true
            clean.endsWith(".mkv") || m.contains("matroska") -> "MKV" to true
            clean.endsWith(".mov") || m.contains("quicktime") -> "MOV" to true
            clean.endsWith(".avi") -> "AVI" to false
            clean.endsWith(".flv") -> "FLV" to false
            clean.endsWith(".wmv") -> "WMV" to false
            clean.endsWith(".ts") || clean.endsWith(".m2ts") -> "MPEG-TS" to false
            clean.endsWith(".mp3") || clean.endsWith(".m4a") || clean.endsWith(".flac") ||
                clean.endsWith(".opus") || clean.endsWith(".aac") || clean.endsWith(".ogg") ||
                clean.endsWith(".wav") || m.startsWith("audio/") ||
                full.contains("mime=audio/") || full.contains("mime=audio%2f") -> "AUDIO" to true
            else -> "MP4" to true
        }
    }

    fun inferQuality(url: String): String {
        val lower = url.lowercase()
        return when {
            lower.contains("2160") || lower.contains("4k") -> "4K UHD"
            lower.contains("1080") -> "1080p HD"
            lower.contains("720") -> "720p HD"
            lower.contains("480") -> "480p SD"
            lower.contains("360") -> "360p"
            else -> "Source"
        }
    }

    fun resolveMergedCookie(url: String, customCookie: String?): String? {
        val webViewCookie = try {
            CookieManager.getInstance().getCookie(url)?.trim()
        } catch (_: Exception) {
            null
        }
        val manual = customCookie?.trim()?.takeIf { it.isNotEmpty() }
        return when {
            !manual.isNullOrEmpty() && !webViewCookie.isNullOrEmpty() -> "$webViewCookie; $manual"
            !manual.isNullOrEmpty() -> manual
            !webViewCookie.isNullOrEmpty() -> webViewCookie
            else -> null
        }
    }

    fun extractYouTubeVideoId(rawUrl: String): String? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = uri.host?.lowercase() ?: return null
            if (host == "youtu.be" || host.endsWith(".youtu.be")) {
                val id = uri.path?.trim('/')?.split('/')?.firstOrNull()
                if (id != null && Regex("^[A-Za-z0-9_-]{11}$").matches(id)) return id
            }
            if (host.contains("youtube.com") || host.contains("youtube-nocookie.com")) {
                val query = uri.rawQuery.orEmpty()
                val vParam = Regex("(?:^|&)v=([A-Za-z0-9_-]{11})(?:&|$)").find(query)?.groupValues?.get(1)
                if (vParam != null) return vParam
                val parts = uri.path.orEmpty().split('/').filter { it.isNotEmpty() }
                val idx = parts.indexOfFirst { it == "shorts" || it == "embed" || it == "live" || it == "v" }
                if (idx >= 0) {
                    val candidate = parts.getOrNull(idx + 1)
                    if (candidate != null && Regex("^[A-Za-z0-9_-]{11}$").matches(candidate)) return candidate
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    fun extractTwitterStatusInfo(rawUrl: String): Pair<String, String>? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = uri.host?.lowercase() ?: return null
            if (host.contains("twitter.com") || host == "x.com" || host.endsWith(".x.com") ||
                host.contains("fxtwitter.com") || host.contains("vxtwitter.com")
            ) {
                val match = Regex("^/(?:([^/]+)/)?(?:status|statuses)/(\\d{8,25})").find(uri.path.orEmpty())
                if (match != null) {
                    val user = match.groupValues[1].ifBlank { "i" }
                    val id = match.groupValues[2]
                    return user to id
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    fun extractInstagramShortcode(rawUrl: String): String? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = uri.host?.lowercase() ?: return null
            if (host.contains("instagram.com") || host.contains("instagr.am")) {
                Regex("/(?:p|reel|reels|tv)/([A-Za-z0-9_-]{5,30})").find(uri.path.orEmpty())?.groupValues?.get(1)
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    fun isFacebookVideoUrl(rawUrl: String): Boolean {
        return try {
            val host = URI(rawUrl.trim()).host?.lowercase() ?: return false
            host.contains("facebook.com") || host == "fb.watch" || host.endsWith(".fb.watch") || host == "fb.com"
        } catch (_: Exception) {
            false
        }
    }

    fun extractFromUrl(
        targetUrl: String,
        referer: String? = null,
        customCookie: String? = null,
        authHeader: String? = null
    ): ExtractionOutcome {
        val mergedCookie = resolveMergedCookie(targetUrl, customCookie)

        extractTwitterStatusInfo(targetUrl)?.let { (twUser, twId) ->
            extractTwitterStreams(twUser, twId)?.let { return it }
        }

        if (isFacebookVideoUrl(targetUrl)) {
            extractFacebookStreams(targetUrl, mergedCookie)?.let { return it }
        }

        extractInstagramShortcode(targetUrl)?.let { shortcode ->
            extractInstagramStreams(targetUrl, shortcode, mergedCookie)?.let { return it }
        }

        extractYouTubeVideoId(targetUrl)?.let { ytId ->
            extractYouTubeStreams(ytId, targetUrl, mergedCookie)?.let { return it }
        }

        val (contentType, finalUrl, bodyText) = fetchUrl(
            url = targetUrl,
            referer = referer ?: targetUrl,
            cookie = mergedCookie,
            authHeader = authHeader
        )
        val lowerCt = contentType.lowercase()
        val isDirectBinary = lowerCt.startsWith("video/") ||
            lowerCt.startsWith("audio/") ||
            lowerCt.contains("mpegurl") ||
            lowerCt.contains("dash+xml") ||
            bodyText == null

        if (isDirectBinary) {
            val fileTitle = URI(finalUrl).path.substringAfterLast('/').ifEmpty { "MX_Media" }
            val (fmtLabel, isDirect) = inferFormatLabel(finalUrl, contentType)
            return ExtractionOutcome(
                sourceUrl = finalUrl,
                pageTitle = fileTitle,
                embedUrls = emptyList(),
                streams = listOf(
                    DetectedStream(
                        url = finalUrl,
                        title = fileTitle,
                        formatLabel = fmtLabel,
                        qualityLabel = inferQuality(finalUrl),
                        referer = referer ?: targetUrl,
                        isDirectDownload = isDirect,
                        cookie = mergedCookie,
                        authHeader = authHeader
                    )
                )
            )
        }

        val parsed = extractFromHtml(bodyText, finalUrl, mergedCookie, authHeader)
        val combinedStreams = parsed.streams.toMutableList()
        val seenUrls = combinedStreams.map { it.url }.toMutableSet()

        // Inspect up to 2 nested iframe pages for direct video sources
        parsed.embedUrls.take(2).forEach { embedUrl ->
            try {
                val embedCookie = resolveMergedCookie(embedUrl, customCookie)
                val (nestedCt, nestedFinal, nestedHtml) = fetchUrl(
                    url = embedUrl,
                    referer = finalUrl,
                    cookie = embedCookie,
                    authHeader = authHeader
                )
                if (nestedHtml == null) {
                    if (seenUrls.add(nestedFinal)) {
                        val (fmt, direct) = inferFormatLabel(nestedFinal, nestedCt)
                        combinedStreams.add(
                            DetectedStream(
                                url = nestedFinal,
                                title = "${parsed.pageTitle} (Embed)",
                                formatLabel = fmt,
                                qualityLabel = inferQuality(nestedFinal),
                                referer = embedUrl,
                                isDirectDownload = direct,
                                cookie = embedCookie,
                                authHeader = authHeader
                            )
                        )
                    }
                } else {
                    val nestedParsed = extractFromHtml(nestedHtml, nestedFinal, embedCookie, authHeader)
                    nestedParsed.streams.forEach { s ->
                        if (seenUrls.add(s.url)) {
                            combinedStreams.add(s)
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }

        return parsed.copy(streams = combinedStreams)
    }

    private fun extractFromHtml(
        html: String,
        baseUrl: String,
        cookie: String?,
        authHeader: String?
    ): ExtractionOutcome {
        val ogTitle = Regex("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
        val htmlTitle = Regex("<title[^>]*>([^<]+)</title>", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
        val pageTitle = decodeHtml((ogTitle ?: htmlTitle ?: "Extracted Media").trim())

        val streams = mutableListOf<DetectedStream>()
        val seen = mutableSetOf<String>()
        val embeds = linkedSetOf<String>()

        fun addCandidate(raw: String) {
            val resolved = resolveSafe(raw, baseUrl) ?: return
            if (!seen.add(resolved)) return
            val (fmt, isDirect) = inferFormatLabel(resolved)
            streams.add(
                DetectedStream(
                    url = resolved,
                    title = pageTitle,
                    formatLabel = fmt,
                    qualityLabel = inferQuality(resolved),
                    referer = baseUrl,
                    isDirectDownload = isDirect,
                    cookie = cookie,
                    authHeader = authHeader
                )
            )
        }

        val ogMediaRegex = Regex("<meta[^>]+(?:property|name)=[\"'](?:og:video(?::url|:secure_url)?|og:audio(?::url|:secure_url)?|twitter:player:stream)[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        ogMediaRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val mediaTagRegex = Regex("<(?:video|audio|source)\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        mediaTagRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val unescaped = html.replace("\\/", "/").replace("\\u002F", "/", ignoreCase = true)
        val rawMediaRegex = Regex(
            "https?://[^\\s\"'<>\\\\`]+?\\.(?:mp4|m4v|webm|mkv|mov|avi|flv|wmv|ts|m2ts|3gp|m3u8|mpd|mp3|m4a|aac|flac|opus|ogg|wav)(?:\\?[^\\s\"'<>\\\\`]*)?",
            RegexOption.IGNORE_CASE
        )
        rawMediaRegex.findAll(unescaped).forEach { addCandidate(it.value) }

        val iframeRegex = Regex("<iframe\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        iframeRegex.findAll(html).forEach { match ->
            resolveSafe(match.groupValues[1], baseUrl)?.let { embeds.add(it) }
        }

        return ExtractionOutcome(
            sourceUrl = baseUrl,
            pageTitle = pageTitle,
            embedUrls = embeds.toList(),
            streams = streams
        )
    }

    fun buildCleanFilename(rawTitle: String, ext: String): String {
        val safeBase = rawTitle
            .replace(Regex("[^a-zA-Z0-9._\\-\\s]"), "")
            .trim()
            .replace(Regex("\\s+"), "_")
            .replace(Regex("\\.[a-z0-9]{2,5}$", RegexOption.IGNORE_CASE), "")
            .take(48)
            .ifEmpty { "MX_Download_${System.currentTimeMillis()}" }
        return "$safeBase.$ext"
    }

    fun downloadDirectStream(
        context: Context,
        stream: DetectedStream,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): DownloadedMediaResult {
        val effectiveCookie = resolveMergedCookie(stream.url, stream.cookie)
        val conn = (URL(stream.url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 20_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", BROWSER_UA)
            if (!stream.referer.isNullOrBlank()) {
                setRequestProperty("Referer", stream.referer)
            }
            if (!effectiveCookie.isNullOrBlank()) {
                setRequestProperty("Cookie", effectiveCookie)
            }
            if (!stream.authHeader.isNullOrBlank()) {
                setRequestProperty("Authorization", stream.authHeader)
            }
        }

        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                if (code == 401 || code == 403) {
                    throw IllegalStateException("Auth required (HTTP $code). Sign in inside Embed Browser or add Cookie.")
                }
                throw IllegalStateException("Server returned HTTP $code")
            }

            val totalBytes = conn.contentLengthLong.coerceAtLeast(-1L)
            val ext = when (stream.formatLabel) {
                "WEBM" -> "webm"
                "MKV" -> "mkv"
                "MOV" -> "mov"
                "AUDIO" -> {
                    val lower = stream.url.substringBefore('?').lowercase()
                    when {
                        lower.endsWith(".mp3") -> "mp3"
                        lower.endsWith(".flac") -> "flac"
                        lower.endsWith(".opus") -> "opus"
                        lower.endsWith(".ogg") -> "ogg"
                        lower.endsWith(".aac") -> "aac"
                        lower.endsWith(".wav") -> "wav"
                        else -> "m4a"
                    }
                }
                else -> "mp4"
            }
            val filename = buildCleanFilename(stream.title, ext)
            val mimeType = when (ext) {
                "webm" -> "video/webm"
                "mkv" -> "video/x-matroska"
                "mov" -> "video/quicktime"
                "mp3" -> "audio/mpeg"
                "flac" -> "audio/flac"
                "opus" -> "audio/opus"
                "ogg" -> "audio/ogg"
                "wav" -> "audio/wav"
                "aac" -> "audio/aac"
                "m4a" -> "audio/mp4"
                else -> "video/mp4"
            }

            val buffer = ByteArray(16 * 1024)
            var downloaded = 0L

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, filename)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/MXStudio")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = context.contentResolver
                val destUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("Could not create Download file")

                try {
                    resolver.openOutputStream(destUri)?.use { output ->
                        conn.inputStream.use { input ->
                            while (true) {
                                val read = input.read(buffer)
                                if (read == -1) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                val pct = if (totalBytes > 0) ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 99) else -1
                                onProgress(pct, downloaded, totalBytes)
                            }
                        }
                    } ?: throw IllegalStateException("Unable to write to Downloads")

                    val doneValues = ContentValues().apply {
                        put(MediaStore.Downloads.IS_PENDING, 0)
                    }
                    resolver.update(destUri, doneValues, null, null)
                    onProgress(100, downloaded, totalBytes)
                    return DownloadedMediaResult(destUri, filename, downloaded)
                } catch (err: Exception) {
                    resolver.delete(destUri, null, null)
                    throw err
                }
            } else {
                @Suppress("DEPRECATION")
                val downloadsDir = File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "MXStudio"
                )
                if (!downloadsDir.exists()) downloadsDir.mkdirs()
                val outFile = File(downloadsDir, filename)

                FileOutputStream(outFile).use { output ->
                    conn.inputStream.use { input ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read
                            val pct = if (totalBytes > 0) ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 99) else -1
                            onProgress(pct, downloaded, totalBytes)
                        }
                    }
                }
                MediaScannerConnection.scanFile(context, arrayOf(outFile.absolutePath), arrayOf(mimeType), null)
                onProgress(100, downloaded, totalBytes)
                return DownloadedMediaResult(Uri.fromFile(outFile), filename, downloaded)
            }
        } finally {
            conn.disconnect()
        }
    }

    fun saveTempFileToDownloads(
        context: Context,
        sourceFile: File,
        filename: String,
        mimeType: String
    ): DownloadedMediaResult {
        val totalBytes = sourceFile.length()
        val buffer = ByteArray(16 * 1024)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, filename)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/MXStudio")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val destUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create output file in Downloads")

            try {
                resolver.openOutputStream(destUri)?.use { output ->
                    FileInputStream(sourceFile).use { input ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                        }
                    }
                } ?: throw IllegalStateException("Unable to write to Downloads")

                resolver.update(destUri, ContentValues().apply {
                    put(MediaStore.Downloads.IS_PENDING, 0)
                }, null, null)
                return DownloadedMediaResult(destUri, filename, totalBytes)
            } catch (err: Exception) {
                resolver.delete(destUri, null, null)
                throw err
            }
        } else {
            @Suppress("DEPRECATION")
            val downloadsDir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                "MXStudio"
            )
            if (!downloadsDir.exists()) downloadsDir.mkdirs()
            val outFile = File(downloadsDir, filename)
            sourceFile.copyTo(outFile, overwrite = true)
            MediaScannerConnection.scanFile(context, arrayOf(outFile.absolutePath), arrayOf(mimeType), null)
            return DownloadedMediaResult(Uri.fromFile(outFile), filename, totalBytes)
        }
    }

    private fun fetchUrl(
        url: String,
        referer: String,
        cookie: String? = null,
        authHeader: String? = null
    ): Triple<String, String, String?> {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("User-Agent", BROWSER_UA)
            setRequestProperty("Referer", referer)
            setRequestProperty("Accept", "*/*")
            if (!cookie.isNullOrBlank()) {
                setRequestProperty("Cookie", cookie)
            }
            if (!authHeader.isNullOrBlank()) {
                setRequestProperty("Authorization", authHeader)
            }
        }
        try {
            val code = conn.responseCode
            if (code == 401 || code == 403) {
                throw IllegalStateException("HTTP $code (Sign in via Embed Browser or provide Cookie/Auth)")
            }
            val ct = conn.contentType ?: ""
            val finalUrl = conn.url?.toString() ?: url
            val lower = ct.lowercase()
            if (lower.startsWith("video/") || lower.startsWith("audio/") || lower.contains("mpegurl") || lower.contains("dash+xml")) {
                return Triple(ct, finalUrl, null)
            }
            val html = conn.inputStream.bufferedReader().use { reader ->
                val maxChars = 600_000
                val buf = CharArray(8192)
                val sb = StringBuilder()
                while (sb.length < maxChars) {
                    val count = reader.read(buf)
                    if (count == -1) break
                    sb.append(buf, 0, count)
                }
                sb.toString()
            }
            return Triple(ct, finalUrl, html)
        } finally {
            conn.disconnect()
        }
    }

    private fun extractTwitterStreams(user: String, tweetId: String): ExtractionOutcome? {
        val streams = mutableListOf<DetectedStream>()
        val seen = mutableSetOf<String>()
        var pageTitle = "X Video $tweetId"
        val refUrl = "https://x.com/$user/status/$tweetId"

        fun addTwStream(url: String, mime: String, bitrate: Int) {
            if (!isSafeHttpUrl(url) || !seen.add(url)) return
            val (fmt, direct) = inferFormatLabel(url, mime)
            val kbps = bitrate / 1000
            val quality = when {
                fmt.startsWith("HLS") -> "Adaptive HLS"
                kbps >= 5000 -> "1080p HD"
                kbps >= 1500 -> "720p HD"
                kbps >= 600 -> "480p SD"
                else -> inferQuality(url)
            }
            streams.add(
                DetectedStream(
                    url = url,
                    title = pageTitle,
                    formatLabel = fmt,
                    qualityLabel = quality,
                    referer = refUrl,
                    isDirectDownload = direct
                )
            )
        }

        // 1. FxTwitter public JSON API (no login needed)
        try {
            val encodedUser = URLEncoder.encode(user, "UTF-8")
            val body = httpGetText(
                url = "https://api.fxtwitter.com/$encodedUser/status/$tweetId",
                headers = mapOf("User-Agent" to "MXStudio/1.0", "Accept" to "application/json")
            )
            if (body != null) {
                val tweet = JSONObject(body).optJSONObject("tweet")
                if (tweet != null) {
                    val authorObj = tweet.optJSONObject("author")
                    val author = authorObj?.optString("name")?.takeIf { it.isNotBlank() }
                        ?: authorObj?.optString("screen_name")?.takeIf { it.isNotBlank() }
                        ?: user
                    val snippet = tweet.optString("text")
                        .replace(Regex("https?://\\S+"), "")
                        .trim()
                        .take(50)
                    pageTitle = if (snippet.isNotEmpty()) "$author: $snippet" else "$author X Video"

                    val videos = tweet.optJSONObject("media")?.optJSONArray("videos")
                    if (videos != null) {
                        for (i in 0 until videos.length()) {
                            val vid = videos.optJSONObject(i) ?: continue
                            val variants = vid.optJSONArray("variants")
                            val sorted = mutableListOf<Triple<String, String, Int>>()
                            if (variants != null) {
                                for (j in 0 until variants.length()) {
                                    val v = variants.optJSONObject(j) ?: continue
                                    val u = v.optString("url")
                                    if (u.isNotBlank()) {
                                        sorted.add(Triple(u, v.optString("content_type"), v.optInt("bitrate", 0)))
                                    }
                                }
                            }
                            sorted.sortByDescending { it.third }
                            sorted.forEach { (u, ct, br) -> addTwStream(u, ct, br) }
                            val fallbackUrl = vid.optString("url")
                            if (fallbackUrl.isNotBlank()) addTwStream(fallbackUrl, "video/mp4", 0)
                        }
                    }
                    if (streams.isNotEmpty()) {
                        return ExtractionOutcome(refUrl, pageTitle, emptyList(), streams)
                    }
                }
            }
        } catch (_: Exception) {
        }

        // 2. Fallback: Twitter Syndication API (no login needed)
        try {
            val body = httpGetText(
                url = "https://cdn.syndication.twimg.com/tweet-result?id=$tweetId&token=4c2dd2s",
                headers = mapOf("User-Agent" to DESKTOP_CHROME_UA, "Accept" to "application/json")
            )
            if (body != null) {
                val json = JSONObject(body)
                val name = json.optJSONObject("user")?.optString("name")
                if (!name.isNullOrBlank()) pageTitle = "$name X Video"

                val details = json.optJSONArray("mediaDetails")
                if (details != null) {
                    for (i in 0 until details.length()) {
                        val variants = details.optJSONObject(i)
                            ?.optJSONObject("video_info")
                            ?.optJSONArray("variants") ?: continue
                        val sorted = mutableListOf<Triple<String, String, Int>>()
                        for (j in 0 until variants.length()) {
                            val v = variants.optJSONObject(j) ?: continue
                            val u = v.optString("url")
                            if (u.isNotBlank()) {
                                sorted.add(Triple(u, v.optString("content_type"), v.optInt("bitrate", 0)))
                            }
                        }
                        sorted.sortByDescending { it.third }
                        sorted.forEach { (u, ct, br) -> addTwStream(u, ct, br) }
                    }
                }

                val directVariants = json.optJSONObject("video")?.optJSONArray("variants")
                if (directVariants != null) {
                    for (i in 0 until directVariants.length()) {
                        val v = directVariants.optJSONObject(i) ?: continue
                        val src = v.optString("src")
                        if (src.isNotBlank()) addTwStream(src, v.optString("type"), 0)
                    }
                }
                if (streams.isNotEmpty()) {
                    return ExtractionOutcome(refUrl, pageTitle, emptyList(), streams)
                }
            }
        } catch (_: Exception) {
        }

        return null
    }

    private fun extractFacebookStreams(targetUrl: String, cookie: String?): ExtractionOutcome? {
        val navHeaders = mutableMapOf(
            "User-Agent" to DESKTOP_CHROME_UA,
            "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language" to "en-US,en;q=0.9",
            "Sec-Fetch-Mode" to "navigate",
            "Sec-Fetch-Site" to "none",
            "Sec-Fetch-Dest" to "document"
        )
        if (!cookie.isNullOrBlank()) navHeaders["Cookie"] = cookie

        var finalUrl = targetUrl
        var pageTitle = "Facebook Video"
        val streams = mutableListOf<DetectedStream>()
        val seen = mutableSetOf<String>()

        fun parseFbHtml(html: String, baseRef: String) {
            val ogTitle = Regex("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
                .find(html)?.groupValues?.getOrNull(1)
                ?: Regex("<title[^>]*>([^<]+)</title>", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            if (!ogTitle.isNullOrBlank()) {
                val cleaned = decodeHtml(ogTitle).replace(Regex("\\s*\\|\\s*Facebook$", RegexOption.IGNORE_CASE), "").trim()
                if (cleaned.isNotBlank()) pageTitle = cleaned
            }

            fun addFbUrl(raw: String, quality: String) {
                val decoded = decodeJsonUrl(raw) ?: return
                if (!seen.add(decoded)) return
                streams.add(
                    DetectedStream(
                        url = decoded,
                        title = pageTitle,
                        formatLabel = "MP4",
                        qualityLabel = quality,
                        referer = baseRef,
                        isDirectDownload = true,
                        cookie = cookie
                    )
                )
            }

            listOf("playable_url_quality_hd", "browser_native_hd_url", "hd_src_no_ratelimit", "hd_src").forEach { key ->
                Regex("\"$key\"\\s*:\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(html).forEach { m ->
                    addFbUrl(m.groupValues[1], "1080p / HD")
                }
            }
            listOf("playable_url", "browser_native_sd_url", "sd_src_no_ratelimit", "sd_src").forEach { key ->
                Regex("\"$key\"\\s*:\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(html).forEach { m ->
                    addFbUrl(m.groupValues[1], "SD")
                }
            }

            val unescaped = html.replace("\\/", "/").replace("\\u003C", "<", ignoreCase = true).replace("\\u003E", ">", ignoreCase = true)
            Regex("<BaseURL>([^<]+)</BaseURL>", RegexOption.IGNORE_CASE).findAll(unescaped).forEach { m ->
                val cleaned = decodeHtml(m.groupValues[1].trim())
                if (isSafeHttpUrl(cleaned) && seen.add(cleaned)) {
                    val (fmt, direct) = inferFormatLabel(cleaned)
                    streams.add(
                        DetectedStream(
                            url = cleaned,
                            title = pageTitle,
                            formatLabel = fmt,
                            qualityLabel = inferQuality(cleaned),
                            referer = baseRef,
                            isDirectDownload = direct,
                            cookie = cookie
                        )
                    )
                }
            }
        }

        try {
            val (resolved, html) = httpGetWithFinalUrl(targetUrl, navHeaders)
            finalUrl = resolved
            if (html != null) parseFbHtml(html, finalUrl)
        } catch (_: Exception) {
        }

        if (streams.isEmpty()) {
            try {
                val pluginUrl = "https://www.facebook.com/plugins/video.php?href=${URLEncoder.encode(finalUrl, "UTF-8")}&show_text=0"
                val html = httpGetText(pluginUrl, navHeaders)
                if (html != null) parseFbHtml(html, finalUrl)
            } catch (_: Exception) {
            }
        }

        return if (streams.isNotEmpty()) ExtractionOutcome(finalUrl, pageTitle, emptyList(), streams) else null
    }

    private fun extractInstagramStreams(targetUrl: String, shortcode: String, cookie: String?): ExtractionOutcome? {
        var pageTitle = "Instagram $shortcode"
        val streams = mutableListOf<DetectedStream>()
        val seen = mutableSetOf<String>()
        val refUrl = "https://www.instagram.com/p/$shortcode/"

        fun addIgUrl(url: String, quality: String) {
            if (!isSafeHttpUrl(url) || !seen.add(url)) return
            streams.add(
                DetectedStream(
                    url = url,
                    title = pageTitle,
                    formatLabel = "MP4",
                    qualityLabel = quality,
                    referer = refUrl,
                    isDirectDownload = true,
                    cookie = cookie
                )
            )
        }

        fun parseIgHtml(html: String) {
            val ogTitle = Regex("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
                .find(html)?.groupValues?.getOrNull(1)
            if (!ogTitle.isNullOrBlank()) pageTitle = decodeHtml(ogTitle.trim())

            listOf("video_url", "playback_url", "contentUrl").forEach { key ->
                Regex("\"$key\"\\s*:\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE).findAll(html).forEach { m ->
                    val u = decodeJsonUrl(m.groupValues[1])
                    if (u != null && (u.contains(".mp4") || u.contains("cdninstagram") || u.contains("fbcdn"))) {
                        addIgUrl(u, "Original HD")
                    }
                }
            }
            Regex("\"width\"\\s*:\\s*(\\d+)\\s*,\\s*\"height\"\\s*:\\s*(\\d+)[^}]*?\"url\"\\s*:\\s*\"([^\"]+)\"", RegexOption.IGNORE_CASE)
                .findAll(html).forEach { m ->
                    val u = decodeJsonUrl(m.groupValues[3])
                    if (u != null && (u.contains(".mp4") || u.contains("cdninstagram") || u.contains("fbcdn"))) {
                        addIgUrl(u, "${m.groupValues[1]}x${m.groupValues[2]}")
                    }
                }
            val unescaped = html.replace("\\/", "/").replace("\\u0026", "&", ignoreCase = true)
            Regex("https?://[^\\s\"'<>\\\\`]+?\\.mp4(?:\\?[^\\s\"'<>\\\\`]*)?", RegexOption.IGNORE_CASE)
                .findAll(unescaped).forEach { m ->
                    if (m.value.contains("cdninstagram") || m.value.contains("fbcdn")) {
                        addIgUrl(m.value, inferQuality(m.value))
                    }
                }
        }

        // 1. Public /embed/captioned/ page
        try {
            val embedHeaders = mutableMapOf(
                "User-Agent" to DESKTOP_CHROME_UA,
                "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language" to "en-US,en;q=0.9"
            )
            if (!cookie.isNullOrBlank()) embedHeaders["Cookie"] = cookie
            val html = httpGetText("https://www.instagram.com/p/$shortcode/embed/captioned/", embedHeaders)
            if (html != null) parseIgHtml(html)
            if (streams.isNotEmpty()) return ExtractionOutcome(targetUrl, pageTitle, emptyList(), streams)
        } catch (_: Exception) {
        }

        // 2. Guest CSRF / LSD tokens + Instagram GraphQL
        try {
            val conn = (URL(refUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 10_000
                readTimeout = 10_000
                setRequestProperty("User-Agent", DESKTOP_CHROME_UA)
                setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                setRequestProperty("Accept-Language", "en-US,en;q=0.9")
                if (!cookie.isNullOrBlank()) setRequestProperty("Cookie", cookie)
            }
            val setCookies = conn.headerFields["Set-Cookie"].orEmpty()
            val initHtml = try {
                conn.inputStream.bufferedReader().use { it.readText().take(800_000) }
            } catch (_: Exception) {
                ""
            } finally {
                conn.disconnect()
            }

            if (initHtml.isNotEmpty()) {
                parseIgHtml(initHtml)
                if (streams.isNotEmpty()) return ExtractionOutcome(targetUrl, pageTitle, emptyList(), streams)
            }

            val cookiePairs = mutableListOf<String>()
            var csrf = ""
            for (raw in setCookies) {
                val kv = raw.substringBefore(';').trim()
                if (kv.isNotEmpty()) cookiePairs.add(kv)
                if (kv.startsWith("csrftoken=")) csrf = kv.removePrefix("csrftoken=")
            }
            if (csrf.isEmpty()) {
                csrf = Regex("\"csrf_token\"\\s*:\\s*\"([^\"]+)\"").find(initHtml)?.groupValues?.getOrNull(1) ?: ""
                if (csrf.isNotEmpty()) cookiePairs.add("csrftoken=$csrf")
            }
            val lsd = Regex("\"LSD\",\\[\\],\\{\"token\":\"([^\"]+)\"").find(initHtml)?.groupValues?.getOrNull(1) ?: "AVqbxe3J_YA"
            val merged = listOfNotNull(cookiePairs.joinToString("; ").takeIf { it.isNotEmpty() }, cookie).joinToString("; ")

            val vars = JSONObject().apply {
                put("shortcode", shortcode)
                put("fetch_tagged_user_count", JSONObject.NULL)
                put("hoisted_comment_id", JSONObject.NULL)
                put("hoisted_reply_id", JSONObject.NULL)
            }.toString()

            for (docId in listOf("10015901848480474", "8845758582119845")) {
                val formBody = "variables=${URLEncoder.encode(vars, "UTF-8")}&doc_id=$docId&lsd=${URLEncoder.encode(lsd, "UTF-8")}"
                val gqlHeaders = mutableMapOf(
                    "User-Agent" to DESKTOP_CHROME_UA,
                    "X-IG-App-ID" to "936619743392459",
                    "X-CSRFToken" to csrf,
                    "X-FB-LSD" to lsd,
                    "X-ASBD-ID" to "129477",
                    "Content-Type" to "application/x-www-form-urlencoded",
                    "Referer" to refUrl,
                    "Origin" to "https://www.instagram.com"
                )
                if (merged.isNotBlank()) gqlHeaders["Cookie"] = merged
                val gqlText = httpPostText("https://www.instagram.com/api/graphql", formBody, gqlHeaders) ?: continue
                if (!gqlText.trimStart().startsWith("{")) continue

                val media = JSONObject(gqlText).optJSONObject("data")?.optJSONObject("xdt_shortcode_media") ?: continue
                val caption = media.optJSONObject("edge_media_to_caption")
                    ?.optJSONArray("edges")?.optJSONObject(0)
                    ?.optJSONObject("node")?.optString("text")?.trim()?.take(60)
                if (!caption.isNullOrBlank()) pageTitle = caption

                media.optString("video_url").takeIf { it.isNotBlank() }?.let { addIgUrl(it, "Original HD") }
                val versions = media.optJSONArray("video_versions")
                if (versions != null) {
                    for (i in 0 until versions.length()) {
                        val v = versions.optJSONObject(i) ?: continue
                        val u = v.optString("url")
                        val w = v.optInt("width", 0)
                        val h = v.optInt("height", 0)
                        if (u.isNotBlank()) addIgUrl(u, if (w > 0 && h > 0) "${w}x${h}" else "HD")
                    }
                }
                val children = media.optJSONObject("edge_sidecar_to_children")?.optJSONArray("edges")
                if (children != null) {
                    for (i in 0 until children.length()) {
                        val u = children.optJSONObject(i)?.optJSONObject("node")?.optString("video_url")
                        if (!u.isNullOrBlank()) addIgUrl(u, "Carousel HD")
                    }
                }
                if (streams.isNotEmpty()) return ExtractionOutcome(targetUrl, pageTitle, emptyList(), streams)
            }
        } catch (_: Exception) {
        }

        return null
    }

    private fun extractYouTubeStreams(videoId: String, targetUrl: String, cookie: String?): ExtractionOutcome? {
        var visitorData = ""
        var apiKey = ""
        var pageTitle = "YouTube Video ($videoId)"

        try {
            val headers = mutableMapOf("User-Agent" to DESKTOP_CHROME_UA, "Accept-Language" to "en-US,en;q=0.9")
            if (!cookie.isNullOrBlank()) headers["Cookie"] = cookie
            val embedHtml = httpGetText("https://www.youtube.com/embed/$videoId", headers)
            if (embedHtml != null) {
                visitorData = Regex("\"visitorData\"\\s*:\\s*\"([^\"]+)\"").find(embedHtml)?.groupValues?.getOrNull(1) ?: ""
                apiKey = Regex("\"INNERTUBE_API_KEY\"\\s*:\\s*\"([^\"]+)\"").find(embedHtml)?.groupValues?.getOrNull(1) ?: ""
                val t = Regex("<title[^>]*>([^<]+)</title>", RegexOption.IGNORE_CASE).find(embedHtml)?.groupValues?.getOrNull(1)
                if (!t.isNullOrBlank()) {
                    pageTitle = decodeHtml(t).replace(Regex("\\s*-\\s*YouTube$", RegexOption.IGNORE_CASE), "").trim().ifEmpty { pageTitle }
                }
            }
        } catch (_: Exception) {
        }

        val playerEndpoint = if (apiKey.isNotEmpty()) {
            "https://www.youtube.com/youtubei/v1/player?key=${URLEncoder.encode(apiKey, "UTF-8")}&prettyPrint=false"
        } else {
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
        }

        data class ClientProfile(val name: String, val version: String, val ua: String, val androidSdk: Int?)
        val clients = listOf(
            ClientProfile("ANDROID_VR", "1.61.48", "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip", 32),
            ClientProfile("IOS", "20.10.4", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)", null),
            ClientProfile("TVHTML5", "7.20250312.16.00", "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version", null),
            ClientProfile("MWEB", "2.20250312.04.00", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1", null)
        )

        for (c in clients) {
            try {
                val clientJson = JSONObject().apply {
                    put("clientName", c.name)
                    put("clientVersion", c.version)
                    put("hl", "en")
                    put("gl", "US")
                    if (visitorData.isNotEmpty()) put("visitorData", visitorData)
                    if (c.androidSdk != null) put("androidSdkVersion", c.androidSdk)
                }
                val reqBody = JSONObject().apply {
                    put("videoId", videoId)
                    put("context", JSONObject().put("client", clientJson))
                }.toString()

                val headers = mutableMapOf("Content-Type" to "application/json", "User-Agent" to c.ua)
                if (visitorData.isNotEmpty()) headers["X-Goog-Visitor-Id"] = visitorData
                if (!cookie.isNullOrBlank()) headers["Cookie"] = cookie

                val prText = httpPostText(playerEndpoint, reqBody, headers) ?: continue
                val pr = JSONObject(prText)
                pr.optJSONObject("videoDetails")?.optString("title")?.takeIf { it.isNotBlank() }?.let {
                    pageTitle = it
                }
                val sd = pr.optJSONObject("streamingData") ?: continue

                val out = mutableListOf<DetectedStream>()
                val seen = mutableSetOf<String>()

                // 1. Muxed MP4 streams (complete video + audio)
                val fmts = sd.optJSONArray("formats")
                if (fmts != null) {
                    for (i in 0 until fmts.length()) {
                        val f = fmts.optJSONObject(i) ?: continue
                        val u = f.optString("url")
                        if (isSafeHttpUrl(u) && seen.add(u)) {
                            val q = f.optString("qualityLabel").ifBlank { "360p/720p" }
                            out.add(
                                DetectedStream(
                                    url = u,
                                    title = pageTitle,
                                    formatLabel = "MP4",
                                    qualityLabel = q,
                                    referer = targetUrl,
                                    isDirectDownload = true,
                                    cookie = cookie
                                )
                            )
                        }
                    }
                }

                // 2. Full HD Adaptive HLS manifest (Media3 Transformer downloads video + audio natively)
                val hlsUrl = sd.optString("hlsManifestUrl")
                if (hlsUrl.isNotBlank() && isSafeHttpUrl(hlsUrl) && seen.add(hlsUrl)) {
                    out.add(
                        DetectedStream(
                            url = hlsUrl,
                            title = pageTitle,
                            formatLabel = "HLS Stream",
                            qualityLabel = "HD Adaptive HLS",
                            referer = targetUrl,
                            isDirectDownload = false,
                            cookie = cookie
                        )
                    )
                }

                // 3. Best M4A Audio stream
                val afmts = sd.optJSONArray("adaptiveFormats")
                var bestAudioUrl: String? = null
                var bestAudioBitrate = -1
                if (afmts != null) {
                    for (i in 0 until afmts.length()) {
                        val f = afmts.optJSONObject(i) ?: continue
                        val mime = f.optString("mimeType").lowercase()
                        val u = f.optString("url")
                        val br = f.optInt("bitrate", 0)
                        if (mime.contains("audio/mp4") && isSafeHttpUrl(u) && br > bestAudioBitrate) {
                            bestAudioBitrate = br
                            bestAudioUrl = u
                        }
                    }
                }
                if (bestAudioUrl != null && seen.add(bestAudioUrl)) {
                    val kbps = if (bestAudioBitrate > 0) "${bestAudioBitrate / 1000} kbps" else "Audio"
                    out.add(
                        DetectedStream(
                            url = bestAudioUrl,
                            title = pageTitle,
                            formatLabel = "AUDIO",
                            qualityLabel = kbps,
                            referer = targetUrl,
                            isDirectDownload = true,
                            cookie = cookie
                        )
                    )
                }

                if (out.isNotEmpty()) {
                    return ExtractionOutcome(
                        sourceUrl = targetUrl,
                        pageTitle = pageTitle,
                        embedUrls = emptyList(),
                        streams = out
                    )
                }
            } catch (_: Exception) {
            }
        }

        return null
    }

    private fun httpGetText(url: String, headers: Map<String, String>): String? {
        val (_, text) = httpGetWithFinalUrl(url, headers)
        return text
    }

    private fun httpGetWithFinalUrl(url: String, headers: Map<String, String>): Pair<String, String?> {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 12_000
            readTimeout = 12_000
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        return try {
            val code = conn.responseCode
            val finalUrl = conn.url?.toString() ?: url
            if (code !in 200..299) return finalUrl to null
            val body = conn.inputStream.bufferedReader().use { reader ->
                val maxChars = 1_500_000
                val buf = CharArray(8192)
                val sb = StringBuilder()
                while (sb.length < maxChars) {
                    val count = reader.read(buf)
                    if (count == -1) break
                    sb.append(buf, 0, count)
                }
                sb.toString()
            }
            finalUrl to body
        } finally {
            conn.disconnect()
        }
    }

    private fun httpPostText(url: String, body: String, headers: Map<String, String>): String? {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            instanceFollowRedirects = true
            connectTimeout = 12_000
            readTimeout = 12_000
            headers.forEach { (k, v) -> setRequestProperty(k, v) }
        }
        return try {
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code !in 200..299) return null
            conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun decodeJsonUrl(raw: String): String? {
        val unescaped = raw
            .replace("\\/", "/")
            .replace("\\u002F", "/", ignoreCase = true)
            .replace("\\u0026", "&", ignoreCase = true)
            .replace("\\u0025", "%", ignoreCase = true)
        val cleaned = decodeHtml(unescaped).trim()
        return if (isSafeHttpUrl(cleaned)) cleaned else null
    }

    private fun resolveSafe(raw: String, baseUrl: String): String? {
        return try {
            val cleaned = decodeHtml(raw.trim())
            if (cleaned.isEmpty() || cleaned.startsWith("data:") || cleaned.startsWith("blob:") || cleaned.startsWith("javascript:")) {
                return null
            }
            val resolved = URI(baseUrl).resolve(cleaned).toString()
            if (isSafeHttpUrl(resolved)) resolved else null
        } catch (_: Exception) {
            null
        }
    }

    private fun decodeHtml(input: String): String {
        val withHex = Regex("&#x([0-9a-fA-F]+);").replace(input) { m ->
            val cp = m.groupValues[1].toIntOrNull(16)
            if (cp != null && cp in 1..0x10FFFF) String(Character.toChars(cp)) else m.value
        }
        val withDec = Regex("&#(\\d+);").replace(withHex) { m ->
            val cp = m.groupValues[1].toIntOrNull()
            if (cp != null && cp in 1..0x10FFFF) String(Character.toChars(cp)) else m.value
        }
        return withDec
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace("&apos;", "'", ignoreCase = true)
            .replace("&lt;", "<", ignoreCase = true)
            .replace("&gt;", ">", ignoreCase = true)
    }
}
