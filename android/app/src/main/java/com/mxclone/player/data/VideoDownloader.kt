package com.mxclone.player.data

import android.content.ContentValues
import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.ByteBuffer

data class DetectedStream(
    val url: String,
    val title: String,
    val formatLabel: String,
    val qualityLabel: String,
    val referer: String?,
    val isDirectDownload: Boolean,
    val cookie: String? = null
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

    private const val BROWSER_UA =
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

    fun extractYouTubeVideoId(rawUrl: String): String? {
        return try {
            val uri = URI(rawUrl.trim())
            val host = (uri.host ?: "").lowercase().removePrefix("www.").removePrefix("m.")
            if (host == "youtu.be") {
                val id = uri.path?.trim('/')?.substringBefore('/') ?: return null
                return if (id.matches(Regex("[a-zA-Z0-9_-]{11}"))) id else null
            }
            if (host == "youtube.com" || host == "music.youtube.com" || host == "youtube-nocookie.com") {
                val queryPairs = (uri.rawQuery ?: "").split('&')
                for (pair in queryPairs) {
                    val eq = pair.indexOf('=')
                    if (eq > 0 && pair.substring(0, eq) == "v") {
                        val v = pair.substring(eq + 1).substringBefore('#')
                        if (v.matches(Regex("[a-zA-Z0-9_-]{11}"))) return v
                    }
                }
                val segments = (uri.path ?: "").split('/').filter { it.isNotBlank() }
                if (segments.size >= 2 && segments[0] in listOf("shorts", "embed", "live", "v")) {
                    val id = segments[1]
                    if (id.matches(Regex("[a-zA-Z0-9_-]{11}"))) return id
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    fun parseInputTarget(rawInput: String): Pair<String?, Boolean> {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return null to false

        val srcRegex = Regex("<(?:iframe|video|source)\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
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

    fun looksLikeVideoOrAudioUrl(url: String): Boolean {
        val lower = url.substringBefore('?').substringBefore('#').lowercase()
        return lower.endsWith(".mp4") ||
            lower.endsWith(".m4v") ||
            lower.endsWith(".webm") ||
            lower.endsWith(".mkv") ||
            lower.endsWith(".mov") ||
            lower.endsWith(".ts") ||
            lower.endsWith(".flv") ||
            lower.endsWith(".avi") ||
            lower.endsWith(".m3u8") ||
            lower.endsWith(".mpd") ||
            lower.endsWith(".mp3") ||
            lower.endsWith(".m4a") ||
            lower.endsWith(".aac") ||
            lower.endsWith(".opus") ||
            lower.endsWith(".flac") ||
            lower.contains("googlevideo.com/videoplayback")
    }

    fun inferFormatLabel(url: String, mime: String = ""): Pair<String, Boolean> {
        val clean = url.substringBefore('?').substringBefore('#').lowercase()
        val m = mime.lowercase()
        return when {
            clean.endsWith(".m3u8") || m.contains("mpegurl") -> "HLS Stream" to true
            clean.endsWith(".mpd") || m.contains("dash") -> "DASH Stream" to false
            clean.endsWith(".webm") || m.contains("webm") -> "WEBM" to true
            clean.endsWith(".mkv") || m.contains("matroska") -> "MKV" to true
            clean.endsWith(".ts") -> "TS Video" to true
            clean.endsWith(".mp3") || clean.endsWith(".m4a") || clean.endsWith(".flac") ||
                clean.endsWith(".opus") || clean.endsWith(".aac") || m.startsWith("audio/") -> "AUDIO" to true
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

    fun extractFromUrl(targetUrl: String, referer: String? = null, cookie: String? = null): ExtractionOutcome {
        val ytVideoId = extractYouTubeVideoId(targetUrl)
        if (ytVideoId != null) {
            val ytOutcome = extractYouTubeStreams(ytVideoId, targetUrl, cookie)
            if (ytOutcome.streams.isNotEmpty()) {
                return ytOutcome
            }
        }

        val (contentType, finalUrl, bodyText) = fetchUrl(targetUrl, referer ?: targetUrl, cookie)
        val lowerCt = contentType.lowercase()
        val isDirectBinary = lowerCt.startsWith("video/") ||
            lowerCt.startsWith("audio/") ||
            lowerCt.contains("mpegurl") ||
            bodyText == null

        if (isDirectBinary) {
            val fileTitle = URI(finalUrl).path.substringAfterLast('/').ifEmpty { "MX_Video" }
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
                        cookie = cookie
                    )
                )
            )
        }

        val parsed = extractFromHtml(bodyText, finalUrl, cookie)
        val combinedStreams = parsed.streams.toMutableList()
        val seenUrls = combinedStreams.map { it.url }.toMutableSet()

        parsed.embedUrls.take(2).forEach { embedUrl ->
            try {
                val (nestedCt, nestedFinal, nestedHtml) = fetchUrl(embedUrl, finalUrl, cookie)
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
                                cookie = cookie
                            )
                        )
                    }
                } else {
                    val nestedParsed = extractFromHtml(nestedHtml, nestedFinal, cookie)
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

    private fun extractYouTubeStreams(videoId: String, pageUrl: String, cookie: String?): ExtractionOutcome {
        val clients = listOf(
            Triple("ANDROID_VR", "1.60.19", "Mozilla/5.0 (Linux; Android 13; Quest 3) AppleWebKit/537.36"),
            Triple("IOS", "19.45.4", "com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X)"),
            Triple("ANDROID", "19.44.38", "com.google.android.youtube/19.44.38 (Linux; U; Android 13; SM-M325F)")
        )

        var resolvedTitle = "YouTube_$videoId"
        val streams = mutableListOf<DetectedStream>()
        val seen = mutableSetOf<String>()

        for ((clientName, clientVer, ua) in clients) {
            try {
                val payload = JSONObject().apply {
                    put("videoId", videoId)
                    put("contentCheckOk", true)
                    put("racyCheckOk", true)
                    put("context", JSONObject().apply {
                        put("client", JSONObject().apply {
                            put("clientName", clientName)
                            put("clientVersion", clientVer)
                            put("hl", "en")
                            put("gl", "US")
                        })
                    })
                }
                val conn = (URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 15_000
                    readTimeout = 15_000
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("User-Agent", ua)
                    if (!cookie.isNullOrBlank()) {
                        setRequestProperty("Cookie", cookie)
                    }
                }
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }

                val code = conn.responseCode
                val respText = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.use { it.readText() } ?: "{}"
                conn.disconnect()

                if (code !in 200..299) continue
                val root = JSONObject(respText)
                val status = root.optJSONObject("playabilityStatus")?.optString("status") ?: ""
                if (status != "OK") continue

                resolvedTitle = root.optJSONObject("videoDetails")?.optString("title")
                    ?.takeIf { it.isNotBlank() } ?: resolvedTitle
                val streamingData = root.optJSONObject("streamingData") ?: continue

                fun collectFormats(arr: JSONArray?, audioOnlyAllowed: Boolean) {
                    if (arr == null) return
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val url = obj.optString("url")
                        if (url.isNullOrBlank() || !isSafeHttpUrl(url)) continue
                        val mime = obj.optString("mimeType", "")
                        val isAudio = mime.startsWith("audio/")
                        if (!audioOnlyAllowed && isAudio) continue
                        if (!seen.add(url)) continue

                        val quality = obj.optString("qualityLabel").takeIf { it.isNotBlank() }
                            ?: if (isAudio) "${obj.optInt("bitrate", 128000) / 1000} kbps" else "Source"

                        streams.add(
                            DetectedStream(
                                url = url,
                                title = resolvedTitle,
                                formatLabel = if (isAudio) "AUDIO" else "MP4",
                                qualityLabel = quality,
                                referer = pageUrl,
                                isDirectDownload = true,
                                cookie = cookie
                            )
                        )
                    }
                }

                collectFormats(streamingData.optJSONArray("formats"), audioOnlyAllowed = false)
                collectFormats(streamingData.optJSONArray("adaptiveFormats"), audioOnlyAllowed = true)

                val hlsUrl = streamingData.optString("hlsManifestUrl")
                if (!hlsUrl.isNullOrBlank() && isSafeHttpUrl(hlsUrl) && seen.add(hlsUrl)) {
                    streams.add(
                        DetectedStream(
                            url = hlsUrl,
                            title = resolvedTitle,
                            formatLabel = "HLS Stream",
                            qualityLabel = "Adaptive HD",
                            referer = pageUrl,
                            isDirectDownload = true,
                            cookie = cookie
                        )
                    )
                }

                if (streams.isNotEmpty()) break
            } catch (_: Exception) {
            }
        }

        return ExtractionOutcome(
            sourceUrl = pageUrl,
            pageTitle = resolvedTitle,
            embedUrls = listOf("https://www.youtube.com/embed/$videoId"),
            streams = streams
        )
    }

    private fun extractFromHtml(html: String, baseUrl: String, cookie: String?): ExtractionOutcome {
        val ogTitle = Regex("<meta[^>]+property=[\"']og:title[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
        val htmlTitle = Regex("<title[^>]*>([^<]+)</title>", RegexOption.IGNORE_CASE)
            .find(html)?.groupValues?.getOrNull(1)
        val pageTitle = decodeHtml((ogTitle ?: htmlTitle ?: "Extracted Video").trim())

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
                    cookie = cookie
                )
            )
        }

        val ogVideoRegex = Regex("<meta[^>]+(?:property|name)=[\"'](?:og:video(?::url|:secure_url)?|twitter:player:stream)[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        ogVideoRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val videoTagRegex = Regex("<(?:video|source)\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        videoTagRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val unescaped = html.replace("\\/", "/").replace("\\u002F", "/", ignoreCase = true)
        val rawMediaRegex = Regex("https?://[^\\s\"'<>\\\\`]+?\\.(?:mp4|m4v|webm|mkv|mov|ts|flv|avi|m3u8|mpd|mp3|m4a|opus|aac|flac)(?:\\?[^\\s\"'<>\\\\`]*)?", RegexOption.IGNORE_CASE)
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

    fun downloadStream(
        context: Context,
        stream: DetectedStream,
        audioOnly: Boolean = false,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): DownloadedMediaResult {
        if (stream.formatLabel.startsWith("HLS") || stream.url.substringBefore('?').endsWith(".m3u8", ignoreCase = true)) {
            return downloadHlsStream(context, stream, audioOnly, onProgress)
        }

        if (audioOnly && stream.formatLabel != "AUDIO") {
            return downloadAndExtractAudioToM4a(context, stream, onProgress)
        }

        val ext = when {
            audioOnly || stream.formatLabel == "AUDIO" -> "m4a"
            stream.formatLabel == "WEBM" -> "webm"
            stream.formatLabel == "MKV" -> "mkv"
            stream.formatLabel == "TS Video" -> "ts"
            else -> "mp4"
        }
        val filename = buildSafeFilename(stream.title, ext)
        val mimeType = when (ext) {
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            "m4a" -> "audio/mp4"
            "ts" -> "video/mp2t"
            else -> "video/mp4"
        }

        return saveToMediaStoreOrDownloads(context, filename, mimeType) { output ->
            val conn = openConnection(stream.url, stream.referer, stream.cookie)
            try {
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("Server returned HTTP $code")
                }
                val totalBytes = conn.contentLengthLong.coerceAtLeast(-1L)
                val buffer = ByteArray(16 * 1024)
                var downloaded = 0L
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
                onProgress(100, downloaded, downloaded)
                downloaded
            } finally {
                conn.disconnect()
            }
        }
    }

    private fun downloadHlsStream(
        context: Context,
        stream: DetectedStream,
        audioOnly: Boolean,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): DownloadedMediaResult {
        var playlistUrl = stream.url
        var (_, resolvedUrl, manifestText) = fetchUrl(playlistUrl, stream.referer ?: playlistUrl, stream.cookie)
        if (manifestText == null) {
            throw IllegalStateException("Unable to read HLS playlist")
        }

        if (manifestText.contains("#EXT-X-KEY") && !manifestText.contains("METHOD=NONE")) {
            throw IllegalStateException("Encrypted HLS/DRM stream cannot be decrypted offline")
        }

        // Follow highest-bandwidth variant if this is a Master playlist
        if (manifestText.contains("#EXT-X-STREAM-INF")) {
            val lines = manifestText.lines()
            var bestBw = -1L
            var bestVariant: String? = null
            var i = 0
            while (i < lines.size) {
                val line = lines[i].trim()
                if (line.startsWith("#EXT-X-STREAM-INF")) {
                    val bw = Regex("BANDWIDTH=(\\d+)").find(line)?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L
                    val nextLine = lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") }?.trim()
                    if (nextLine != null && bw >= bestBw) {
                        bestBw = bw
                        bestVariant = URI(resolvedUrl).resolve(nextLine).toString()
                    }
                }
                i++
            }
            if (bestVariant != null && isSafeHttpUrl(bestVariant)) {
                playlistUrl = bestVariant
                val nextFetch = fetchUrl(playlistUrl, resolvedUrl, stream.cookie)
                resolvedUrl = nextFetch.second
                manifestText = nextFetch.third ?: throw IllegalStateException("Unable to read HLS variant")
            }
        }

        val segmentUrls = manifestText.lines()
            .map { it.trim() }
            .filter { it.isNotBlank() && !it.startsWith("#") }
            .mapNotNull { seg -> resolveSafe(seg, resolvedUrl) }

        if (segmentUrls.isEmpty()) {
            throw IllegalStateException("HLS playlist contained no downloadable segments")
        }

        val firstClean = segmentUrls.first().substringBefore('?').lowercase()
        val isFmp4 = firstClean.endsWith(".m4s") || firstClean.endsWith(".mp4")
        val ext = if (isFmp4) "mp4" else "ts"
        val mime = if (isFmp4) "video/mp4" else "video/mp2t"

        if (audioOnly) {
            val tempVideo = File.createTempFile("mx_hls_", ".$ext", context.cacheDir)
            return try {
                FileOutputStream(tempVideo).use { out ->
                    var downloaded = 0L
                    segmentUrls.forEachIndexed { idx, segUrl ->
                        downloaded += copyUrlIntoStream(segUrl, stream.referer ?: resolvedUrl, stream.cookie, out)
                        val pct = (((idx + 1) * 85) / segmentUrls.size).coerceIn(1, 85)
                        onProgress(pct, downloaded, -1L)
                    }
                }
                val filename = buildSafeFilename(stream.title, "m4a")
                saveToMediaStoreOrDownloads(context, filename, "audio/mp4") { out ->
                    muxAudioTrackToM4a(tempVideo.absolutePath, out, context)
                }.also { onProgress(100, it.bytesSaved, it.bytesSaved) }
            } finally {
                tempVideo.delete()
            }
        }

        val filename = buildSafeFilename(stream.title, ext)
        return saveToMediaStoreOrDownloads(context, filename, mime) { output ->
            var downloaded = 0L
            segmentUrls.forEachIndexed { idx, segUrl ->
                downloaded += copyUrlIntoStream(segUrl, stream.referer ?: resolvedUrl, stream.cookie, output)
                val pct = (((idx + 1) * 100) / segmentUrls.size).coerceIn(1, 99)
                onProgress(pct, downloaded, -1L)
            }
            onProgress(100, downloaded, downloaded)
            downloaded
        }
    }

    private fun downloadAndExtractAudioToM4a(
        context: Context,
        stream: DetectedStream,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): DownloadedMediaResult {
        val tempFile = File.createTempFile("mx_vid_", ".mp4", context.cacheDir)
        return try {
            val conn = openConnection(stream.url, stream.referer, stream.cookie)
            try {
                val code = conn.responseCode
                if (code !in 200..299) throw IllegalStateException("Server returned HTTP $code")
                val totalBytes = conn.contentLengthLong.coerceAtLeast(-1L)
                val buf = ByteArray(16 * 1024)
                var downloaded = 0L
                FileOutputStream(tempFile).use { fos ->
                    conn.inputStream.use { input ->
                        while (true) {
                            val r = input.read(buf)
                            if (r == -1) break
                            fos.write(buf, 0, r)
                            downloaded += r
                            val pct = if (totalBytes > 0) ((downloaded * 85) / totalBytes).toInt().coerceIn(0, 85) else -1
                            onProgress(pct, downloaded, totalBytes)
                        }
                    }
                }
            } finally {
                conn.disconnect()
            }

            val filename = buildSafeFilename(stream.title, "m4a")
            saveToMediaStoreOrDownloads(context, filename, "audio/mp4") { output ->
                muxAudioTrackToM4a(tempFile.absolutePath, output, context)
            }.also {
                onProgress(100, it.bytesSaved, it.bytesSaved)
            }
        } finally {
            tempFile.delete()
        }
    }

    private fun muxAudioTrackToM4a(sourcePath: String, output: OutputStream, context: Context): Long {
        val tempOut = File.createTempFile("mx_audio_", ".m4a", context.cacheDir)
        val extractor = MediaExtractor()
        var muxer: MediaMuxer? = null
        try {
            extractor.setDataSource(sourcePath)
            var audioTrackIndex = -1
            var audioFormat: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    audioTrackIndex = i
                    audioFormat = fmt
                    break
                }
            }
            if (audioTrackIndex == -1 || audioFormat == null) {
                throw IllegalStateException("No audio track found in media")
            }

            extractor.selectTrack(audioTrackIndex)
            muxer = MediaMuxer(tempOut.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val muxTrackIdx = muxer.addTrack(audioFormat)
            muxer.start()

            val buffer = ByteBuffer.allocate(256 * 1024)
            val info = android.media.MediaCodec.BufferInfo()
            while (true) {
                val sampleSize = extractor.readSampleData(buffer, 0)
                if (sampleSize < 0) break
                info.offset = 0
                info.size = sampleSize
                info.presentationTimeUs = extractor.sampleTime
                info.flags = extractor.sampleFlags
                muxer.writeSampleData(muxTrackIdx, buffer, info)
                extractor.advance()
            }
            muxer.stop()
            muxer.release()
            muxer = null

            tempOut.inputStream().use { input ->
                val buf = ByteArray(16 * 1024)
                var copied = 0L
                while (true) {
                    val read = input.read(buf)
                    if (read == -1) break
                    output.write(buf, 0, read)
                    copied += read
                }
                return copied
            }
        } finally {
            try { extractor.release() } catch (_: Exception) {}
            try { muxer?.release() } catch (_: Exception) {}
            tempOut.delete()
        }
    }

    private fun copyUrlIntoStream(
        url: String,
        referer: String?,
        cookie: String?,
        out: OutputStream
    ): Long {
        val conn = openConnection(url, referer, cookie)
        return try {
            if (conn.responseCode !in 200..299) {
                throw IllegalStateException("Segment returned HTTP ${conn.responseCode}")
            }
            val buf = ByteArray(16 * 1024)
            var bytes = 0L
            conn.inputStream.use { input ->
                while (true) {
                    val r = input.read(buf)
                    if (r == -1) break
                    out.write(buf, 0, r)
                    bytes += r
                }
            }
            bytes
        } finally {
            conn.disconnect()
        }
    }

    private fun saveToMediaStoreOrDownloads(
        context: Context,
        filename: String,
        mimeType: String,
        writer: (OutputStream) -> Long
    ): DownloadedMediaResult {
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

            return try {
                val bytes = resolver.openOutputStream(destUri)?.use { output ->
                    writer(output)
                } ?: throw IllegalStateException("Unable to write to Downloads")

                val doneValues = ContentValues().apply {
                    put(MediaStore.Downloads.IS_PENDING, 0)
                }
                resolver.update(destUri, doneValues, null, null)
                DownloadedMediaResult(destUri, filename, bytes)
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
            val bytes = FileOutputStream(outFile).use { output -> writer(output) }
            MediaScannerConnection.scanFile(context, arrayOf(outFile.absolutePath), arrayOf(mimeType), null)
            return DownloadedMediaResult(Uri.fromFile(outFile), filename, bytes)
        }
    }

    private fun buildSafeFilename(title: String, ext: String): String {
        val clean = title
            .replace(Regex("\\.(mp4|mkv|webm|mp3|m4a|flv|ts|mov|avi)$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[^a-zA-Z0-9._\\-\\s]"), "")
            .trim()
            .replace(Regex("\\s+"), "_")
            .take(48)
            .ifEmpty { "MX_Download_${System.currentTimeMillis()}" }
        return "$clean.$ext"
    }

    private fun openConnection(url: String, referer: String?, cookie: String?): HttpURLConnection {
        return (URL(url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 20_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", BROWSER_UA)
            if (!referer.isNullOrBlank()) {
                setRequestProperty("Referer", referer)
            }
            if (!cookie.isNullOrBlank()) {
                setRequestProperty("Cookie", cookie)
            }
        }
    }

    private fun fetchUrl(url: String, referer: String, cookie: String?): Triple<String, String, String?> {
        val conn = openConnection(url, referer, cookie).apply {
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("Accept", "*/*")
        }
        try {
            val ct = conn.contentType ?: ""
            val finalUrl = conn.url?.toString() ?: url
            val lower = ct.lowercase()
            if (lower.startsWith("video/") || lower.startsWith("audio/")) {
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
        return input
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace("&#39;", "'")
            .replace("&lt;", "<", ignoreCase = true)
            .replace("&gt;", ">", ignoreCase = true)
    }
}
