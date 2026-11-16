package com.mxclone.player.data

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

data class DetectedStream(
    val url: String,
    val title: String,
    val formatLabel: String,
    val qualityLabel: String,
    val referer: String?,
    val isDirectDownload: Boolean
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
            lower.endsWith(".m3u8") ||
            lower.endsWith(".mpd") ||
            lower.endsWith(".mp3") ||
            lower.endsWith(".m4a") ||
            lower.endsWith(".aac") ||
            lower.endsWith(".flac")
    }

    fun inferFormatLabel(url: String, mime: String = ""): Pair<String, Boolean> {
        val clean = url.substringBefore('?').substringBefore('#').lowercase()
        val m = mime.lowercase()
        return when {
            clean.endsWith(".m3u8") || m.contains("mpegurl") -> "HLS Stream" to false
            clean.endsWith(".mpd") || m.contains("dash") -> "DASH Stream" to false
            clean.endsWith(".webm") || m.contains("webm") -> "WEBM" to true
            clean.endsWith(".mkv") || m.contains("matroska") -> "MKV" to true
            clean.endsWith(".mp3") || clean.endsWith(".m4a") || clean.endsWith(".flac") || m.startsWith("audio/") -> "AUDIO" to true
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

    fun extractFromUrl(targetUrl: String, referer: String? = null): ExtractionOutcome {
        val (contentType, finalUrl, bodyText) = fetchUrl(targetUrl, referer ?: targetUrl)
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
                        isDirectDownload = isDirect
                    )
                )
            )
        }

        val parsed = extractFromHtml(bodyText, finalUrl)
        val combinedStreams = parsed.streams.toMutableList()
        val seenUrls = combinedStreams.map { it.url }.toMutableSet()

        // Inspect up to 2 nested iframe pages for direct video sources
        parsed.embedUrls.take(2).forEach { embedUrl ->
            try {
                val (nestedCt, nestedFinal, nestedHtml) = fetchUrl(embedUrl, finalUrl)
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
                                isDirectDownload = direct
                            )
                        )
                    }
                } else {
                    val nestedParsed = extractFromHtml(nestedHtml, nestedFinal)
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

    private fun extractFromHtml(html: String, baseUrl: String): ExtractionOutcome {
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
                    isDirectDownload = isDirect
                )
            )
        }

        val ogVideoRegex = Regex("<meta[^>]+(?:property|name)=[\"'](?:og:video(?::url|:secure_url)?|twitter:player:stream)[\"'][^>]+content=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        ogVideoRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val videoTagRegex = Regex("<(?:video|source)\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
        videoTagRegex.findAll(html).forEach { addCandidate(it.groupValues[1]) }

        val unescaped = html.replace("\\/", "/").replace("\\u002F", "/", ignoreCase = true)
        val rawMediaRegex = Regex("https?://[^\\s\"'<>\\\\`]+?\\.(?:mp4|m4v|webm|mkv|mov|m3u8|mpd|mp3|m4a)(?:\\?[^\\s\"'<>\\\\`]*)?", RegexOption.IGNORE_CASE)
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

    fun downloadDirectStream(
        context: Context,
        stream: DetectedStream,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long) -> Unit
    ): DownloadedMediaResult {
        val conn = (URL(stream.url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 20_000
            readTimeout = 30_000
            setRequestProperty("User-Agent", BROWSER_UA)
            if (!stream.referer.isNullOrBlank()) {
                setRequestProperty("Referer", stream.referer)
            }
        }

        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("Server returned HTTP $code")
            }

            val totalBytes = conn.contentLengthLong.coerceAtLeast(-1L)
            val ext = when (stream.formatLabel) {
                "WEBM" -> "webm"
                "MKV" -> "mkv"
                "AUDIO" -> "m4a"
                else -> "mp4"
            }
            val safeBase = stream.title
                .replace(Regex("[^a-zA-Z0-9._\\-\\s]"), "")
                .trim()
                .replace(Regex("\\s+"), "_")
                .take(48)
                .ifEmpty { "MX_Download_${System.currentTimeMillis()}" }
            val filename = if (safeBase.lowercase().endsWith(".$ext")) safeBase else "$safeBase.$ext"
            val mimeType = when (ext) {
                "webm" -> "video/webm"
                "mkv" -> "video/x-matroska"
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

    private fun fetchUrl(url: String, referer: String): Triple<String, String, String?> {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("User-Agent", BROWSER_UA)
            setRequestProperty("Referer", referer)
            setRequestProperty("Accept", "*/*")
        }
        try {
            val ct = conn.contentType ?: ""
            val finalUrl = conn.url?.toString() ?: url
            val lower = ct.lowercase()
            if (lower.startsWith("video/") || lower.startsWith("audio/") || lower.contains("mpegurl")) {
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
