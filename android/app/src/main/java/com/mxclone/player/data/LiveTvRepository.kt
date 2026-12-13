package com.mxclone.player.data

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

data class LiveTvChannel(
    val id: String,
    val name: String,
    val streamUrl: String,
    val logoUrl: String?,
    val group: String,
    val quality: String?,
    val referer: String?,
    val userAgent: String?
)

data class LiveTvFetchResult(
    val channels: List<LiveTvChannel>,
    val sourceUrl: String,
    val fromCache: Boolean,
    val errorMessage: String? = null
)

data class StreamHttpHeaders(
    val referer: String?,
    val userAgent: String?
)

object StreamHeadersRegistry {
    private val exactMap = ConcurrentHashMap<String, StreamHttpHeaders>()
    private val hostMap = ConcurrentHashMap<String, StreamHttpHeaders>()
    private val VLC_OPT_PREFIX = Regex("^#?EXTVLCOPT:http-(?:user-agent|referrer)=", RegexOption.IGNORE_CASE)

    fun sanitizeHeaderValue(raw: String?): String? {
        if (raw == null) return null
        var cleaned = raw.replace("\r", " ").replace("\n", " ").trim().trim('"', '\'', ' ')
        while (VLC_OPT_PREFIX.containsMatchIn(cleaned)) {
            cleaned = VLC_OPT_PREFIX.replaceFirst(cleaned, "").trim().trim('"', '\'', ' ')
        }
        return cleaned.takeIf { it.isNotEmpty() }
    }

    fun register(url: String, referer: String?, userAgent: String?) {
        if (url.isBlank()) return
        val cleanRef = sanitizeHeaderValue(referer)
        val cleanUa = sanitizeHeaderValue(userAgent)
        if (cleanRef == null && cleanUa == null) return
        val headers = StreamHttpHeaders(referer = cleanRef, userAgent = cleanUa)
        exactMap[url] = headers
        try {
            val host = Uri.parse(url).host?.lowercase()
            if (!host.isNullOrBlank()) {
                hostMap[host] = headers
            }
        } catch (_: Exception) {
        }
    }

    fun resolve(uri: Uri?): StreamHttpHeaders? {
        if (uri == null) return null
        exactMap[uri.toString()]?.let { return it }
        val host = uri.host?.lowercase()
        if (!host.isNullOrBlank()) {
            hostMap[host]?.let { return it }
        }
        return null
    }

    fun get(url: String): StreamHttpHeaders? {
        if (url.isBlank()) return null
        return resolve(Uri.parse(url))
    }
}

object LiveTvRepository {
    const val DEFAULT_TAMIL_IPTV_URL = "https://iptv-org.github.io/iptv/languages/tam.m3u"
    private const val CACHE_FILE_NAME = "tamil_iptv_cache.m3u"
    private const val CACHE_PREFS = "mx_live_tv_cache_meta"
    private const val KEY_CACHED_URL = "cached_url"
    private const val KEY_CACHED_AT_MS = "cached_at_ms"
    private const val CACHE_TTL_MS = 30L * 60L * 1000L

    private val ATTR_REGEX = Regex("""([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"""")
    private val QUALITY_REGEX = Regex("""\b(4K|2160p|1080p|720p|480p|360p|HD|SD)\b""", RegexOption.IGNORE_CASE)

    fun parseM3uPlaylist(rawText: String): List<LiveTvChannel> {
        val lines = rawText.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val channels = ArrayList<LiveTvChannel>(160)
        val seenUrls = HashSet<String>()

        var pendingExtInf: String? = null
        var pendingReferer: String? = null
        var pendingUserAgent: String? = null

        for (rawLine in lines) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue

            if (line.startsWith("#EXTINF", ignoreCase = true)) {
                pendingExtInf = line
                for (match in ATTR_REGEX.findAll(line)) {
                    val key = match.groupValues[1].lowercase()
                    val valClean = StreamHeadersRegistry.sanitizeHeaderValue(match.groupValues[2])
                    if (key == "http-referrer" && valClean != null) {
                        pendingReferer = valClean
                    } else if (key == "http-user-agent" && valClean != null) {
                        pendingUserAgent = valClean
                    }
                }
                continue
            }
            if (line.startsWith("#EXTVLCOPT:", ignoreCase = true)) {
                val opt = line.substringAfter(':', "").trim()
                when {
                    opt.startsWith("http-referrer=", ignoreCase = true) ->
                        pendingReferer = StreamHeadersRegistry.sanitizeHeaderValue(opt.substringAfter('=', "")) ?: pendingReferer
                    opt.startsWith("http-user-agent=", ignoreCase = true) ->
                        pendingUserAgent = StreamHeadersRegistry.sanitizeHeaderValue(opt.substringAfter('=', "")) ?: pendingUserAgent
                }
                continue
            }
            if (line.startsWith("#")) {
                continue
            }

            val streamUrl = line
            if (!streamUrl.startsWith("http://", ignoreCase = true) &&
                !streamUrl.startsWith("https://", ignoreCase = true)
            ) {
                pendingExtInf = null
                pendingReferer = null
                pendingUserAgent = null
                continue
            }

            if (!seenUrls.add(streamUrl)) {
                pendingExtInf = null
                pendingReferer = null
                pendingUserAgent = null
                continue
            }

            val attrs = HashMap<String, String>()
            var rawTitle = ""
            if (pendingExtInf != null) {
                val commaIdx = pendingExtInf.lastIndexOf(',')
                val headerPart = if (commaIdx >= 0) pendingExtInf.substring(0, commaIdx) else pendingExtInf
                rawTitle = if (commaIdx >= 0) pendingExtInf.substring(commaIdx + 1).trim() else ""
                for (match in ATTR_REGEX.findAll(headerPart)) {
                    val key = match.groupValues[1].lowercase()
                    val value = match.groupValues[2].trim()
                    if (value.isNotEmpty()) {
                        attrs[key] = value
                    }
                }
            }

            val cleanName = rawTitle
                .ifBlank { attrs["tvg-name"] ?: streamUrl.substringAfterLast('/').substringBefore('?') }
                .ifBlank { "Tamil Live Channel" }

            val qualityMatch = QUALITY_REGEX.find(cleanName)?.groupValues?.get(1)
            val quality = qualityMatch?.let { q ->
                if (q.equals("hd", ignoreCase = true) || q.equals("sd", ignoreCase = true) || q.equals("4k", ignoreCase = true)) {
                    q.uppercase()
                } else {
                    q.lowercase()
                }
            }

            val rawGroup = attrs["group-title"]
                ?.split(';')
                ?.firstOrNull { it.isNotBlank() }
                ?.trim()
            val group = if (rawGroup.isNullOrBlank() || rawGroup.equals("undefined", ignoreCase = true)) {
                "General"
            } else {
                rawGroup
            }

            val channelId = attrs["tvg-id"]?.takeIf { it.isNotBlank() }
                ?: "ch_${streamUrl.hashCode().toUInt()}"
            val logoUrl = attrs["tvg-logo"]?.takeIf {
                it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
            }

            StreamHeadersRegistry.register(streamUrl, pendingReferer, pendingUserAgent)

            channels.add(
                LiveTvChannel(
                    id = channelId,
                    name = cleanName,
                    streamUrl = streamUrl,
                    logoUrl = logoUrl,
                    group = group,
                    quality = quality,
                    referer = pendingReferer,
                    userAgent = pendingUserAgent
                )
            )

            pendingExtInf = null
            pendingReferer = null
            pendingUserAgent = null
        }

        return channels
    }

    suspend fun fetchTamilChannels(
        context: Context,
        customUrl: String? = null,
        forceRefresh: Boolean = false
    ): LiveTvFetchResult = withContext(Dispatchers.IO) {
        val targetUrl = customUrl?.trim()?.takeIf {
            it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
        } ?: DEFAULT_TAMIL_IPTV_URL

        val cacheFile = File(context.filesDir, CACHE_FILE_NAME)
        val meta = context.getSharedPreferences(CACHE_PREFS, Context.MODE_PRIVATE)
        val cachedUrl = meta.getString(KEY_CACHED_URL, null)
        val cachedAt = meta.getLong(KEY_CACHED_AT_MS, 0L)
        val isCacheFresh = !forceRefresh &&
            cachedUrl == targetUrl &&
            cacheFile.exists() &&
            (System.currentTimeMillis() - cachedAt) < CACHE_TTL_MS

        if (isCacheFresh) {
            try {
                val cachedText = cacheFile.readText()
                val parsed = parseM3uPlaylist(cachedText)
                if (parsed.isNotEmpty()) {
                    return@withContext LiveTvFetchResult(
                        channels = parsed,
                        sourceUrl = targetUrl,
                        fromCache = true
                    )
                }
            } catch (_: Exception) {
            }
        }

        try {
            val raw = downloadTextWithRedirects(targetUrl)
            val parsed = parseM3uPlaylist(raw)
            if (parsed.isNotEmpty()) {
                try {
                    cacheFile.writeText(raw)
                    meta.edit()
                        .putString(KEY_CACHED_URL, targetUrl)
                        .putLong(KEY_CACHED_AT_MS, System.currentTimeMillis())
                        .apply()
                } catch (_: Exception) {
                }
                return@withContext LiveTvFetchResult(
                    channels = parsed,
                    sourceUrl = targetUrl,
                    fromCache = false
                )
            }
            throw IllegalStateException("No playable channels found in playlist")
        } catch (err: Exception) {
            if (cacheFile.exists()) {
                try {
                    val cachedText = cacheFile.readText()
                    val fallbackChannels = parseM3uPlaylist(cachedText)
                    if (fallbackChannels.isNotEmpty()) {
                        return@withContext LiveTvFetchResult(
                            channels = fallbackChannels,
                            sourceUrl = cachedUrl ?: targetUrl,
                            fromCache = true,
                            errorMessage = err.message ?: "Using cached channels"
                        )
                    }
                } catch (_: Exception) {
                }
            }
            LiveTvFetchResult(
                channels = emptyList(),
                sourceUrl = targetUrl,
                fromCache = false,
                errorMessage = err.message ?: "Unable to fetch Live TV playlist"
            )
        }
    }

    private fun downloadTextWithRedirects(initialUrl: String): String {
        var currentUrl = initialUrl
        var redirects = 0
        while (redirects < 5) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 12_000
                readTimeout = 15_000
                instanceFollowRedirects = true
                requestMethod = "GET"
                setRequestProperty("User-Agent", "MXStudioPlayer/1.2")
                setRequestProperty("Accept", "*/*")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location")
                    if (!location.isNullOrBlank()) {
                        currentUrl = URL(URL(currentUrl), location).toString()
                        redirects++
                        continue
                    }
                }
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code while loading channels")
                }
                return conn.inputStream.bufferedReader().use { it.readText() }
            } finally {
                conn.disconnect()
            }
        }
        throw IllegalStateException("Too many redirects while loading playlist")
    }
}
