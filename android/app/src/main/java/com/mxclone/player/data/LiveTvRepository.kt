package com.mxclone.player.data

import android.content.Context
import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

data class LiveTvClearKey(
    val kid: String,
    val key: String
)

data class LiveTvSourcePreset(
    val id: String,
    val label: String,
    val shortLabel: String,
    val description: String,
    val url: String
)

data class LiveTvChannel(
    val id: String,
    val name: String,
    val streamUrl: String,
    val logoUrl: String?,
    val group: String,
    val quality: String?,
    val referer: String?,
    val userAgent: String?,
    val clearKey: LiveTvClearKey? = null,
    val sourceLabel: String? = null,
    val format: String = "hls",
    val tvgId: String? = null
)

data class LiveTvFetchResult(
    val channels: List<LiveTvChannel>,
    val sourceUrl: String,
    val fromCache: Boolean,
    val errorMessage: String? = null,
    val cachedAtMs: Long = 0L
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

object StreamClearKeyRegistry {
    private val exactMap = ConcurrentHashMap<String, LiveTvClearKey>()

    fun register(url: String, clearKey: LiveTvClearKey?) {
        if (url.isBlank() || clearKey == null) return
        exactMap[url] = clearKey
    }

    fun resolve(uri: Uri?): LiveTvClearKey? {
        if (uri == null) return null
        return exactMap[uri.toString()]
    }

    fun get(url: String): LiveTvClearKey? {
        if (url.isBlank()) return null
        return exactMap[url]
    }

    fun hexToBase64Url(hex: String): String {
        val clean = hex.replace(Regex("[^a-fA-F0-9]"), "")
        val byteCount = clean.length / 2
        val bytes = ByteArray(byteCount)
        for (i in 0 until byteCount) {
            val idx = i * 2
            bytes[i] = clean.substring(idx, idx + 2).toInt(16).toByte()
        }
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    fun buildClearKeyJson(clearKey: LiveTvClearKey): String {
        val k = hexToBase64Url(clearKey.key)
        val kid = hexToBase64Url(clearKey.kid)
        return """{"keys":[{"kty":"oct","k":"$k","kid":"$kid"}],"type":"temporary"}"""
    }
}

object LiveTvRepository {
    const val PRESET_MULTI_FHD_URL = "preset://tamil-multi-fhd"
    const val PRESET_FHD_ONLY_URL = "preset://tamil-full-hd"
    const val PRESET_IPTV_ORG_TAMIL_URL = "https://iptv-org.github.io/iptv/languages/tam.m3u"
    const val PRESET_REGIONAL_URL = "preset://tamil-regional-cable"
    const val DEFAULT_TAMIL_IPTV_URL = PRESET_MULTI_FHD_URL

    val SOURCE_PRESETS: List<LiveTvSourcePreset> = listOf(
        LiveTvSourcePreset(
            id = "tamil-multi-fhd",
            label = "All Tamil + Full HD (Multi-Source)",
            shortLabel = "All Tamil + FHD",
            description = "Aggregated Tamil Live TV from iptv-org, PiShow, TangoTV, YuppTV, Samsung TV Plus & Regional HD feeds",
            url = PRESET_MULTI_FHD_URL
        ),
        LiveTvSourcePreset(
            id = "tamil-full-hd",
            label = "Full HD & HD Only (1080p / 720p)",
            shortLabel = "1080p & HD Source",
            description = "High-bitrate 1080p Full HD, 4K & 720p HD Tamil live streams prioritized first",
            url = PRESET_FHD_ONLY_URL
        ),
        LiveTvSourcePreset(
            id = "iptv-org-tamil",
            label = "iptv-org Tamil (GitHub)",
            shortLabel = "iptv-org",
            description = "Open-source community Tamil live TV channels from iptv-org/iptv",
            url = PRESET_IPTV_ORG_TAMIL_URL
        ),
        LiveTvSourcePreset(
            id = "tamil-regional-cable",
            label = "Tamil Local Cable & OTT",
            shortLabel = "Local & OTT",
            description = "Madurai, Nellai, Chennai & South Tamil regional cable + OTT live feeds",
            url = PRESET_REGIONAL_URL
        )
    )

    private data class SourceFeedSpec(
        val key: String,
        val url: String,
        val label: String,
        val filterTamil: Boolean,
        val defaultQuality: String? = null
    )

    private val MULTI_FHD_FEEDS = listOf(
        SourceFeedSpec(
            key = "tam",
            url = "https://iptv-org.github.io/iptv/languages/tam.m3u",
            label = "iptv-org Tamil",
            filterTamil = false
        ),
        SourceFeedSpec(
            key = "streams_in",
            url = "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/in.m3u",
            label = "iptv-org India",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "countries_in",
            url = "https://iptv-org.github.io/iptv/countries/in.m3u",
            label = "iptv-org Catalog",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "streams_lk",
            url = "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/lk.m3u",
            label = "iptv-org Sri Lanka",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "nelen",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/kodi21/nelen.m3u",
            label = "Tamil Full HD DASH",
            filterTamil = true,
            defaultQuality = "1080p"
        ),
        SourceFeedSpec(
            key = "samsung_in",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u",
            label = "Samsung TV Plus",
            filterTamil = true,
            defaultQuality = "1080p"
        ),
        SourceFeedSpec(
            key = "yupptvfast",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u",
            label = "YuppTV FAST",
            filterTamil = true,
            defaultQuality = "720p"
        ),
        SourceFeedSpec(
            key = "pishow",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u",
            label = "PiShow OTT",
            filterTamil = true,
            defaultQuality = "HD"
        ),
        SourceFeedSpec(
            key = "tangotv",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u",
            label = "TangoTV",
            filterTamil = true,
            defaultQuality = "720p"
        ),
        SourceFeedSpec(
            key = "madurai",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u",
            label = "Madurai IPTV",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "vinayaga",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u",
            label = "Vinayaga OTT",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "jayam",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u",
            label = "Jayam OTT",
            filterTamil = true
        )
    )

    private val REGIONAL_FEEDS = listOf(
        SourceFeedSpec(
            key = "countries_in",
            url = "https://iptv-org.github.io/iptv/countries/in.m3u",
            label = "iptv-org Catalog",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "madurai",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u",
            label = "Madurai IPTV",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "tangotv",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u",
            label = "TangoTV",
            filterTamil = true,
            defaultQuality = "720p"
        ),
        SourceFeedSpec(
            key = "pishow",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u",
            label = "PiShow OTT",
            filterTamil = true,
            defaultQuality = "HD"
        ),
        SourceFeedSpec(
            key = "vinayaga",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u",
            label = "Vinayaga OTT",
            filterTamil = true
        ),
        SourceFeedSpec(
            key = "jayam",
            url = "https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u",
            label = "Jayam OTT",
            filterTamil = true
        )
    )

    private const val CACHE_PREFS = "mx_live_tv_cache_meta_v2"
    private const val CACHE_TTL_MS = 30L * 60L * 1000L

    private val KNOWN_DEAD_LIVE_TV_HOSTS = setOf(
        "rtmphub.in",
        "srvvii.nellaiiptv.com",
        "ipcloud.live"
    )

    private val ATTR_REGEX = Regex("([a-zA-Z0-9_-]+)\\s*=\\s*\"([^\"]*)\"")
    private val QUALITY_REGEX = Regex(
        """\b(2160p|1080p|720p|576p|480p|396p|360p|240p|4K|UHD|FHD|HD|SD)\b""",
        RegexOption.IGNORE_CASE
    )
    private val CLEAN_BRACKET_REGEX = Regex("""\[[^\]]*]""")
    private val CLEAN_PAREN_TAGS_REGEX = Regex(
        """\((?:2160p|1080p|720p|576p|480p|396p|360p|240p|Geo-blocked|Not 24/7|Fastway)\)""",
        RegexOption.IGNORE_CASE
    )
    private val MULTI_SPACE_REGEX = Regex("""\s{2,}""")
    private val LEADING_NUMBER_REGEX = Regex("""^(\d{1,4})\s+(.+)$""")
    private val HEX_KEY_REGEX = Regex("""^[a-fA-F0-9]{16,64}$""")
    private val HDNTS_EXP_REGEX = Regex("""(?:^|~)exp=(\d+)""", RegexOption.IGNORE_CASE)

    private val TAMIL_CHANNEL_PATTERN = Regex(
        """\b(tamil|tamizh|pudhu|puthu\s*yugam|puthiya|thanthi|polimer|sun\s*(?:tv|music|news|life)|ktv|adithya|chutti|chithiram|vijay|kalaignar|seithigal|murasu|sirippoli|isai\s*(?:aruvi|oli)|isaioli|jaya\s*(?:tv|plus|max)|j\s*movies?|raj\s*(?:tv|news|musix|digital)|makkal|captain|sathiyam|malai\s*murasu|velicham|vendhar|vasanth|peppers|mega\s*(?:tv|24|musix)|dd\s*tamil|news\s*18\s*tamil|news18\s*tamil|news\s*7\s*tamil|news7\s*tamil|news\s*tamil|angel\s*tv|sana\s*(?:tv|plus)|aaryaa|moon\s*tv|nh\s*tamil|hosanna|tamilan|madurai|nellai|kumari|eyetv|eye\s*tamil|right\s*tv|annai\s*tamil|thirai\s*tamil|sankara|aathavan|win\s*tv|lotus\s*news|cauvery|imayam|marutam|bhagyam|oli\s*tv|sooriyan|tamilvision|shakthi|ibc\s*tamil|ibc\s*bakthi|thalaa|suriya\s*tv|vaanavil|me24|tunes\s*6|7s\s*music|madhimugam|discovery\s*tamil|kirubai|tamizh\s*tv|acp\s*hd|tamil\s*star)\b""",
        RegexOption.IGNORE_CASE
    )

    private val NON_TAMIL_CHANNEL_PATTERN = Regex(
        """\b(telugu|malayalam|kannada|hindi|bengali|bangla|marathi|gujarati|punjabi|odia|oriya|assamese|urdu|bhojpuri|rajasthan|lokmat|kerala|bihar|jharkhand|gujarat|karnataka|andhra|telangana|sinhala|nepali|arabic|spanish|portuguese|russian|chinese|hebrew|indonesia|indo-china|america|europe|africa|australia|fareast)\b""",
        RegexOption.IGNORE_CASE
    )

    private val NEWS_GROUP_REGEX = Regex(
        """\b(news|seithigal|thanthi|puthiya\s*thalaimurai|polimer\s*news|malai\s*murasu|sathiyam|news18|news\s*7|news\s*tamil|sahana\s*news|lotus\s*news|velicham|tamil\s*janam|madhimugam)\b""",
        RegexOption.IGNORE_CASE
    )
    private val MUSIC_GROUP_REGEX = Regex(
        """\b(music|musix|isai|songs|melody|7s|aaryaa|tunes|murasu|jaya\s*max|isaioli)\b""",
        RegexOption.IGNORE_CASE
    )
    private val MOVIES_GROUP_REGEX = Regex(
        """\b(movie|movies|cinema|thirai|ktv|j\s*movie|megamax|nh\s*tamil\s*gold|takkar)\b""",
        RegexOption.IGNORE_CASE
    )
    private val KIDS_GROUP_REGEX = Regex("""\b(chutti|chithiram|kids|cartoon|pogo)\b""", RegexOption.IGNORE_CASE)
    private val COMEDY_GROUP_REGEX = Regex("""\b(comedy|sirippoli|adithya)\b""", RegexOption.IGNORE_CASE)
    private val DEVOTIONAL_GROUP_REGEX = Regex(
        """\b(angel|aastha|sankara|hosanna|bhakti|bakthi|devotional|sivan|svbc|subin|mahimai|hebron|verbum|ratchagar|joshua|grace|dharsan|mta\d|kirubai)\b""",
        RegexOption.IGNORE_CASE
    )
    private val SPORTS_GROUP_REGEX = Regex("""\b(sports|dd\s*sports)\b""", RegexOption.IGNORE_CASE)
    private val INFOTAINMENT_GROUP_REGEX = Regex(
        """\b(discovery|history|travelxp|infotainment)\b""",
        RegexOption.IGNORE_CASE
    )

    fun isKnownDeadStreamUrl(streamUrl: String): Boolean {
        return try {
            val uri = Uri.parse(streamUrl)
            val host = uri.host?.lowercase() ?: return true
            if (host in KNOWN_DEAD_LIVE_TV_HOSTS || host.endsWith(".proxy.nellaiiptv.com")) {
                return true
            }
            val hdnts = uri.getQueryParameter("hdnts").orEmpty()
            val expMatch = HDNTS_EXP_REGEX.find(hdnts)
            if (expMatch != null) {
                val expSec = expMatch.groupValues[1].toLongOrNull()
                if (expSec != null && expSec > 1_000_000_000L && expSec < (System.currentTimeMillis() / 1000L)) {
                    return true
                }
            }
            false
        } catch (_: Exception) {
            true
        }
    }

    fun findExtInfTitleCommaIndex(metaLine: String): Int {
        var inDoubleQuotes = false
        for (i in metaLine.indices) {
            val ch = metaLine[i]
            if (ch == '"' && (i == 0 || metaLine[i - 1] != '\\')) {
                inDoubleQuotes = !inDoubleQuotes
            } else if (ch == ',' && !inDoubleQuotes) {
                return i
            }
        }
        return metaLine.lastIndexOf(',')
    }

    private fun stripLeadingChannelNumber(rawName: String): String {
        val trimmed = rawName.trim()
        val match = LEADING_NUMBER_REGEX.find(trimmed) ?: return trimmed
        val num = match.groupValues[1].toIntOrNull() ?: 999
        val candidate = match.groupValues[2].trim()
        if (Regex("^(news|tv|music)\\b", RegexOption.IGNORE_CASE).containsMatchIn(candidate) && num < 30) {
            return trimmed
        }
        return if (candidate.length >= 3) candidate else trimmed
    }

    private fun extractDisplayTitleAndQuality(rawName: String): Pair<String, String?> {
        val qualityMatch = QUALITY_REGEX.find(rawName)?.groupValues?.get(1)
        val cleaned = MULTI_SPACE_REGEX.replace(
            CLEAN_PAREN_TAGS_REGEX.replace(
                CLEAN_BRACKET_REGEX.replace(rawName, ""),
                ""
            ),
            " "
        ).trim()

        var quality = when (val upper = qualityMatch?.uppercase()) {
            "2160P" -> "2160p"
            "1080P" -> "1080p"
            "720P" -> "720p"
            "576P" -> "576p"
            "480P" -> "480p"
            "396P" -> "396p"
            "360P" -> "360p"
            "240P" -> "240p"
            "FHD" -> "1080p"
            else -> upper
        }
        if (quality == null && Regex("\\bHD\\b", RegexOption.IGNORE_CASE).containsMatchIn(cleaned)) {
            quality = "HD"
        } else if (quality == null && Regex("\\bFHD\\b", RegexOption.IGNORE_CASE).containsMatchIn(cleaned)) {
            quality = "1080p"
        }

        val displayName = cleaned.ifBlank { rawName.trim() }.ifBlank { "Tamil Live Channel" }
        return displayName to quality
    }

    private fun normalizeGroupTitle(rawGroup: String?): String {
        if (rawGroup.isNullOrBlank()) return "General"
        val primary = rawGroup.split(';', ',')
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?: return "General"
        if (primary.contains("undefined", ignoreCase = true)) return "General"
        val stripped = primary.replace(Regex("^tamil\\s+", RegexOption.IGNORE_CASE), "").trim()
        return when {
            stripped.equals("religious", ignoreCase = true) -> "Devotional"
            stripped.equals("radio", ignoreCase = true) -> "Music"
            stripped.equals("local", ignoreCase = true) -> "Entertainment"
            stripped.isNotEmpty() -> stripped
            else -> primary
        }
    }

    fun inferChannelGroup(name: String, existingGroup: String = "General"): String {
        val normalized = normalizeGroupTitle(existingGroup)
        if (normalized != "General") return normalized
        val lower = name.lowercase()
        return when {
            NEWS_GROUP_REGEX.containsMatchIn(lower) -> "News"
            MUSIC_GROUP_REGEX.containsMatchIn(lower) -> "Music"
            MOVIES_GROUP_REGEX.containsMatchIn(lower) -> "Movies"
            KIDS_GROUP_REGEX.containsMatchIn(lower) -> "Kids"
            COMEDY_GROUP_REGEX.containsMatchIn(lower) -> "Comedy"
            DEVOTIONAL_GROUP_REGEX.containsMatchIn(lower) -> "Devotional"
            SPORTS_GROUP_REGEX.containsMatchIn(lower) -> "Sports"
            INFOTAINMENT_GROUP_REGEX.containsMatchIn(lower) -> "Infotainment"
            else -> "Entertainment"
        }
    }

    fun detectStreamFormat(url: String): String {
        val fullLower = url.lowercase()
        val pathLower = fullLower.substringBefore('?')
        return when {
            pathLower.endsWith(".m3u8") ||
                pathLower.contains(".m3u8") ||
                pathLower.endsWith(".m3u") ||
                fullLower.contains("format=m3u8") -> "hls"
            pathLower.endsWith(".mpd") ||
                pathLower.contains("manifest.mpd") ||
                fullLower.contains("format=mpd") -> "dash"
            else -> "stream"
        }
    }

    private fun parseClearKeyPair(rawVal: String): LiveTvClearKey? {
        val cleaned = rawVal.trim()
        val pipeIdx = cleaned.indexOf('|')
        val pairPart = if (pipeIdx >= 0) cleaned.substring(pipeIdx + 1).trim() else cleaned
        val colonIdx = pairPart.indexOf(':')
        if (colonIdx <= 0) return null
        val kid = pairPart.substring(0, colonIdx).trim()
        val key = pairPart.substring(colonIdx + 1).trim()
        if (!HEX_KEY_REGEX.matches(kid) || !HEX_KEY_REGEX.matches(key)) {
            return null
        }
        return LiveTvClearKey(kid = kid.lowercase(), key = key.lowercase())
    }

    fun qualityRank(quality: String?): Int {
        if (quality.isNullOrBlank()) return 50
        val q = quality.lowercase()
        return when {
            q.contains("2160") || q.contains("4k") || q.contains("uhd") -> 500
            q.contains("1080") || q.contains("fhd") || q.contains("full hd") -> 400
            q.contains("720") -> 300
            q == "hd" -> 280
            q.contains("abr") || q.contains("adaptive") -> 240
            q.contains("576") -> 200
            q.contains("480") -> 150
            q.contains("396") || q.contains("360") || q.contains("240") || q == "sd" -> 100
            else -> 50
        }
    }

    fun isFullHdQuality(quality: String?): Boolean = qualityRank(quality) >= 400

    fun isHdOrBetterQuality(quality: String?): Boolean = qualityRank(quality) >= 280

    fun isLikelyTamilChannel(channel: LiveTvChannel): Boolean {
        val combined = "${channel.name} ${channel.group} ${channel.tvgId.orEmpty()}"
        if (NON_TAMIL_CHANNEL_PATTERN.containsMatchIn(combined)) {
            return false
        }
        return TAMIL_CHANNEL_PATTERN.containsMatchIn(combined)
    }

    fun normalizeChannelComparisonKey(rawName: String): String {
        return rawName.lowercase()
            .replace(Regex("^\\d{1,4}\\s+(?=[a-z\\u0B80-\\u0BFF])"), "")
            .replace(Regex("\\[[^\\]]*]"), "")
            .replace(Regex("\\([^)]*\\)"), "")
            .replace(Regex("\\b(2160p|1080p|720p|576p|480p|396p|360p|4k|uhd|fhd|hd|sd|tv|channel|tamil|live)\\b"), " ")
            .replace(Regex("[^a-z0-9\\u0B80-\\u0BFF]+"), "")
            .trim()
    }

    private fun tagSupplementalQuality(
        channels: List<LiveTvChannel>,
        defaultQuality: String?
    ): List<LiveTvChannel> {
        if (defaultQuality.isNullOrBlank()) return channels
        return channels.map { ch ->
            if (ch.quality == null ||
                ch.quality.equals("SD", ignoreCase = true) ||
                (defaultQuality == "1080p" && ch.quality.equals("HD", ignoreCase = true))
            ) {
                ch.copy(quality = defaultQuality)
            } else {
                ch
            }
        }
    }

    fun parseM3uPlaylist(
        rawText: String,
        sourceLabel: String? = null,
        dropKnownDeadHosts: Boolean = false
    ): List<LiveTvChannel> {
        val lines = rawText
            .removePrefix("\uFEFF")
            .replace("\r\n", "\n")
            .replace('\r', '\n')
            .split('\n')
        val channels = ArrayList<LiveTvChannel>(160)
        val seenUrls = HashSet<String>()

        var pendingExtInf: String? = null
        var pendingReferer: String? = null
        var pendingUserAgent: String? = null
        var pendingClearKey: LiveTvClearKey? = null
        var pendingUnsupportedDrm = false
        var pendingLicenseType: String? = null

        fun resetPending() {
            pendingExtInf = null
            pendingReferer = null
            pendingUserAgent = null
            pendingClearKey = null
            pendingUnsupportedDrm = false
            pendingLicenseType = null
        }

        for (rawLine in lines) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#EXTM3U", ignoreCase = true)) continue

            if (line.startsWith("#EXTINF", ignoreCase = true)) {
                resetPending()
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

            if (line.startsWith("#KODIPROP:", ignoreCase = true)) {
                val prop = line.substringAfter(':', "").trim()
                val lowerProp = prop.lowercase()
                when {
                    lowerProp.startsWith("inputstream.adaptive.drm_legacy=") -> {
                        val value = prop.substringAfter('=', "").trim()
                        if (value.startsWith("org.w3.clearkey|", ignoreCase = true)) {
                            val parsedKey = parseClearKeyPair(value)
                            if (parsedKey != null) {
                                pendingClearKey = parsedKey
                                pendingUnsupportedDrm = false
                            }
                        } else if (value.contains("widevine", ignoreCase = true) ||
                            value.contains("playready", ignoreCase = true)
                        ) {
                            pendingUnsupportedDrm = true
                        }
                    }
                    lowerProp.startsWith("inputstream.adaptive.license_type=") -> {
                        pendingLicenseType = prop.substringAfter('=', "").trim().lowercase()
                        if (pendingLicenseType?.contains("widevine") == true ||
                            pendingLicenseType?.contains("playready") == true
                        ) {
                            pendingUnsupportedDrm = true
                        }
                    }
                    lowerProp.startsWith("inputstream.adaptive.license_key=") -> {
                        val value = prop.substringAfter('=', "").trim()
                        val lt = pendingLicenseType
                        if (lt == null || lt.contains("clearkey")) {
                            val parsedKey = parseClearKeyPair(value)
                            if (parsedKey != null) {
                                pendingClearKey = parsedKey
                                pendingUnsupportedDrm = false
                            }
                        }
                    }
                }
                continue
            }

            if (line.startsWith("#")) continue

            val streamUrl = line
            if (!streamUrl.startsWith("http://", ignoreCase = true) &&
                !streamUrl.startsWith("https://", ignoreCase = true)
            ) {
                resetPending()
                continue
            }

            if (dropKnownDeadHosts && isKnownDeadStreamUrl(streamUrl)) {
                resetPending()
                continue
            }

            if (pendingUnsupportedDrm && pendingClearKey == null) {
                resetPending()
                continue
            }

            if (!seenUrls.add(streamUrl)) {
                resetPending()
                continue
            }

            val attrs = HashMap<String, String>()
            var rawTitle = ""
            val metaLine = pendingExtInf
            if (metaLine != null) {
                val commaIdx = findExtInfTitleCommaIndex(metaLine)
                val headerPart = if (commaIdx >= 0) metaLine.substring(0, commaIdx) else metaLine
                rawTitle = if (commaIdx >= 0) metaLine.substring(commaIdx + 1).trim() else ""
                for (match in ATTR_REGEX.findAll(headerPart)) {
                    val key = match.groupValues[1].lowercase()
                    val value = match.groupValues[2].trim()
                    if (value.isNotEmpty()) {
                        attrs[key] = value
                    }
                }
            }

            val fallbackTitle = rawTitle.ifBlank {
                attrs["tvg-name"] ?: streamUrl.substringAfterLast('/').substringBefore('?')
            }
            val cleanedRawTitle = stripLeadingChannelNumber(fallbackTitle)
            val (cleanName, parsedQuality) = extractDisplayTitleAndQuality(cleanedRawTitle)

            val logoUrl = attrs["tvg-logo"]?.takeIf {
                it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
            }
            val tvgId = attrs["tvg-id"]?.takeIf { it.isNotBlank() }
            val group = inferChannelGroup(cleanName, attrs["group-title"] ?: "General")
            val format = detectStreamFormat(streamUrl)

            val inferredQuality = when {
                pendingClearKey != null && format == "dash" && (parsedQuality == null || parsedQuality == "HD") -> "1080p"
                parsedQuality != null -> parsedQuality
                streamUrl.contains("1080", ignoreCase = true) || streamUrl.contains("fhd", ignoreCase = true) -> "1080p"
                streamUrl.contains("720", ignoreCase = true) -> "720p"
                else -> null
            }

            val channelId = tvgId ?: "ch_${streamUrl.hashCode().toUInt()}"

            StreamHeadersRegistry.register(streamUrl, pendingReferer, pendingUserAgent)
            StreamClearKeyRegistry.register(streamUrl, pendingClearKey)

            channels.add(
                LiveTvChannel(
                    id = channelId,
                    name = cleanName,
                    streamUrl = streamUrl,
                    logoUrl = logoUrl,
                    group = group,
                    quality = inferredQuality,
                    referer = pendingReferer,
                    userAgent = pendingUserAgent,
                    clearKey = pendingClearKey,
                    sourceLabel = sourceLabel,
                    format = format,
                    tvgId = tvgId
                )
            )

            resetPending()
        }

        return channels
    }

    fun mergeAndPrioritizeTamilChannels(
        primaryChannels: List<LiveTvChannel>,
        supplementalChannels: List<LiveTvChannel>,
        catalogReferenceChannels: List<LiveTvChannel> = emptyList(),
        maxMirrorsPerChannel: Int = 3
    ): List<LiveTvChannel> {
        val logoByTvgId = HashMap<String, String>()
        val groupByTvgId = HashMap<String, String>()
        val logoByNameKey = HashMap<String, String>()
        val groupByNameKey = HashMap<String, String>()

        fun indexMetadata(list: List<LiveTvChannel>) {
            for (ch in list) {
                val tvgBase = ch.tvgId?.substringBefore('@')?.lowercase().orEmpty()
                val nameKey = normalizeChannelComparisonKey(ch.name)
                if (!ch.logoUrl.isNullOrBlank()) {
                    if (tvgBase.isNotEmpty() && !logoByTvgId.containsKey(tvgBase)) {
                        logoByTvgId[tvgBase] = ch.logoUrl
                    }
                    if (nameKey.isNotEmpty() && !logoByNameKey.containsKey(nameKey)) {
                        logoByNameKey[nameKey] = ch.logoUrl
                    }
                }
                if (ch.group != "General" && ch.group != "Entertainment") {
                    if (tvgBase.isNotEmpty() && !groupByTvgId.containsKey(tvgBase)) {
                        groupByTvgId[tvgBase] = ch.group
                    }
                    if (nameKey.isNotEmpty() && !groupByNameKey.containsKey(nameKey)) {
                        groupByNameKey[nameKey] = ch.group
                    }
                }
            }
        }

        indexMetadata(primaryChannels)
        indexMetadata(catalogReferenceChannels)
        indexMetadata(supplementalChannels)

        val byUrl = LinkedHashMap<String, LiveTvChannel>()

        fun ingest(ch: LiveTvChannel) {
            if (isKnownDeadStreamUrl(ch.streamUrl)) return
            val normalizedUrl = ch.streamUrl.trim()
            val tvgBase = ch.tvgId?.substringBefore('@')?.lowercase().orEmpty()
            val nameKey = normalizeChannelComparisonKey(ch.name)
            val enrichedLogo = ch.logoUrl
                ?: tvgBase.takeIf { it.isNotEmpty() }?.let { logoByTvgId[it] }
                ?: nameKey.takeIf { it.isNotEmpty() }?.let { logoByNameKey[it] }
            val groupSeed = if (ch.group != "General") {
                ch.group
            } else {
                tvgBase.takeIf { it.isNotEmpty() }?.let { groupByTvgId[it] }
                    ?: nameKey.takeIf { it.isNotEmpty() }?.let { groupByNameKey[it] }
                    ?: ch.group
            }
            val enrichedGroup = inferChannelGroup(ch.name, groupSeed)

            val existing = byUrl[normalizedUrl]
            if (existing == null) {
                byUrl[normalizedUrl] = ch.copy(
                    streamUrl = normalizedUrl,
                    logoUrl = enrichedLogo,
                    group = enrichedGroup
                )
            } else {
                val bestQuality = if (qualityRank(ch.quality) > qualityRank(existing.quality)) {
                    ch.quality
                } else {
                    existing.quality
                }
                byUrl[normalizedUrl] = existing.copy(
                    logoUrl = existing.logoUrl ?: enrichedLogo,
                    group = if (existing.group == "General") enrichedGroup else existing.group,
                    quality = bestQuality,
                    clearKey = existing.clearKey ?: ch.clearKey,
                    referer = existing.referer ?: ch.referer,
                    userAgent = existing.userAgent ?: ch.userAgent
                )
            }
        }

        primaryChannels.forEach(::ingest)
        supplementalChannels.forEach(::ingest)

        val sorted = byUrl.values.sortedWith(
            compareByDescending<LiveTvChannel> { qualityRank(it.quality) }
                .thenByDescending { !it.logoUrl.isNullOrBlank() }
                .thenBy { it.name.lowercase() }
        )

        val mirrorCounts = HashMap<String, Int>()
        val finalList = ArrayList<LiveTvChannel>(sorted.size)
        for (ch in sorted) {
            val key = normalizeChannelComparisonKey(ch.name).ifEmpty { ch.id }
            val count = mirrorCounts[key] ?: 0
            if (count >= maxMirrorsPerChannel) continue
            mirrorCounts[key] = count + 1
            finalList.add(ch)
        }
        return finalList
    }

    private fun resolveTargetSourceUrl(customUrl: String?): String {
        val raw = customUrl?.trim().orEmpty()
        return when {
            raw.isEmpty() -> DEFAULT_TAMIL_IPTV_URL
            raw == PRESET_MULTI_FHD_URL ||
                raw == PRESET_FHD_ONLY_URL ||
                raw == PRESET_REGIONAL_URL -> raw
            raw.startsWith("http://", ignoreCase = true) ||
                raw.startsWith("https://", ignoreCase = true) -> raw
            else -> DEFAULT_TAMIL_IPTV_URL
        }
    }

    private fun registerChannelPlaybackMetadata(channels: List<LiveTvChannel>) {
        for (ch in channels) {
            StreamHeadersRegistry.register(ch.streamUrl, ch.referer, ch.userAgent)
            StreamClearKeyRegistry.register(ch.streamUrl, ch.clearKey)
        }
    }

    private fun serializeChannelsToJson(channels: List<LiveTvChannel>): String {
        val arr = JSONArray()
        for (ch in channels) {
            val o = JSONObject().apply {
                put("id", ch.id)
                put("name", ch.name)
                put("streamUrl", ch.streamUrl)
                put("logoUrl", ch.logoUrl ?: JSONObject.NULL)
                put("group", ch.group)
                put("quality", ch.quality ?: JSONObject.NULL)
                put("referer", ch.referer ?: JSONObject.NULL)
                put("userAgent", ch.userAgent ?: JSONObject.NULL)
                put("sourceLabel", ch.sourceLabel ?: JSONObject.NULL)
                put("format", ch.format)
                put("tvgId", ch.tvgId ?: JSONObject.NULL)
                if (ch.clearKey != null) {
                    put("clearKeyKid", ch.clearKey.kid)
                    put("clearKeyKey", ch.clearKey.key)
                }
            }
            arr.put(o)
        }
        return arr.toString()
    }

    private fun deserializeChannelsFromJson(jsonText: String): List<LiveTvChannel> {
        val arr = JSONArray(jsonText)
        val out = ArrayList<LiveTvChannel>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val streamUrl = o.optString("streamUrl", "")
            if (streamUrl.isBlank()) continue
            val kid = o.optString("clearKeyKid", "")
            val key = o.optString("clearKeyKey", "")
            val clearKey = if (kid.isNotBlank() && key.isNotBlank()) {
                LiveTvClearKey(kid = kid, key = key)
            } else {
                null
            }
            out.add(
                LiveTvChannel(
                    id = o.optString("id", "ch_$i"),
                    name = o.optString("name", "Tamil Live Channel"),
                    streamUrl = streamUrl,
                    logoUrl = o.optString("logoUrl", "").takeIf { it.isNotBlank() && it != "null" },
                    group = o.optString("group", "General").ifBlank { "General" },
                    quality = o.optString("quality", "").takeIf { it.isNotBlank() && it != "null" },
                    referer = o.optString("referer", "").takeIf { it.isNotBlank() && it != "null" },
                    userAgent = o.optString("userAgent", "").takeIf { it.isNotBlank() && it != "null" },
                    clearKey = clearKey,
                    sourceLabel = o.optString("sourceLabel", "").takeIf { it.isNotBlank() && it != "null" },
                    format = o.optString("format", "hls").ifBlank { "hls" },
                    tvgId = o.optString("tvgId", "").takeIf { it.isNotBlank() && it != "null" }
                )
            )
        }
        return out
    }

    fun readCachedTamilChannelsSync(
        context: Context,
        customUrl: String? = null
    ): LiveTvFetchResult? {
        val targetUrl = resolveTargetSourceUrl(customUrl)
        val cacheKey = targetUrl.hashCode().toUInt().toString()
        val cacheFile = File(context.filesDir, "tamil_iptv_cache_v2_$cacheKey.json")
        if (!cacheFile.exists()) return null
        val meta = context.getSharedPreferences(CACHE_PREFS, Context.MODE_PRIVATE)
        val cachedAt = meta.getLong("cached_at_$cacheKey", cacheFile.lastModified())
        return try {
            val cachedChannels = deserializeChannelsFromJson(cacheFile.readText())
            if (cachedChannels.isEmpty()) return null
            registerChannelPlaybackMetadata(cachedChannels)
            LiveTvFetchResult(
                channels = cachedChannels,
                sourceUrl = targetUrl,
                fromCache = true,
                cachedAtMs = cachedAt
            )
        } catch (_: Exception) {
            null
        }
    }

    suspend fun fetchTamilChannels(
        context: Context,
        customUrl: String? = null,
        forceRefresh: Boolean = false
    ): LiveTvFetchResult = withContext(Dispatchers.IO) {
        val targetUrl = resolveTargetSourceUrl(customUrl)
        val cacheKey = targetUrl.hashCode().toUInt().toString()
        val cacheFile = File(context.filesDir, "tamil_iptv_cache_v2_$cacheKey.json")
        val meta = context.getSharedPreferences(CACHE_PREFS, Context.MODE_PRIVATE)
        val cachedAt = meta.getLong("cached_at_$cacheKey", 0L)
        val isCacheFresh = !forceRefresh &&
            cacheFile.exists() &&
            (System.currentTimeMillis() - cachedAt) < CACHE_TTL_MS

        if (isCacheFresh) {
            try {
                val cachedChannels = deserializeChannelsFromJson(cacheFile.readText())
                if (cachedChannels.isNotEmpty()) {
                    registerChannelPlaybackMetadata(cachedChannels)
                    return@withContext LiveTvFetchResult(
                        channels = cachedChannels,
                        sourceUrl = targetUrl,
                        fromCache = true,
                        cachedAtMs = cachedAt
                    )
                }
            } catch (_: Exception) {
            }
        }

        try {
            val isPreset = targetUrl == PRESET_MULTI_FHD_URL ||
                targetUrl == PRESET_FHD_ONLY_URL ||
                targetUrl == PRESET_REGIONAL_URL

            val resolvedChannels: List<LiveTvChannel> = if (isPreset) {
                val feeds = if (targetUrl == PRESET_REGIONAL_URL) REGIONAL_FEEDS else MULTI_FHD_FEEDS
                val settled = coroutineScope {
                    feeds.map { feed ->
                        async<Pair<SourceFeedSpec, List<LiveTvChannel>>>(Dispatchers.IO) {
                            try {
                                val text = downloadTextWithRedirects(feed.url, timeoutMs = 12_000)
                                val parsed = parseM3uPlaylist(
                                    rawText = text,
                                    sourceLabel = feed.label,
                                    dropKnownDeadHosts = true
                                )
                                val filtered = if (feed.filterTamil) {
                                    parsed.filter(::isLikelyTamilChannel)
                                } else {
                                    parsed
                                }
                                feed to tagSupplementalQuality(filtered, feed.defaultQuality)
                            } catch (_: Exception) {
                                feed to emptyList<LiveTvChannel>()
                            }
                        }
                    }.awaitAll()
                }

                var primaryList: List<LiveTvChannel> = emptyList()
                var catalogList: List<LiveTvChannel> = emptyList()
                val supplementalList = ArrayList<LiveTvChannel>(256)

                for ((feed, list) in settled) {
                    when (feed.key) {
                        "tam" -> primaryList = list
                        "countries_in" -> {
                            catalogList = list
                            supplementalList.addAll(list)
                        }
                        else -> supplementalList.addAll(list)
                    }
                }

                val merged = mergeAndPrioritizeTamilChannels(
                    primaryChannels = primaryList,
                    supplementalChannels = supplementalList,
                    catalogReferenceChannels = catalogList,
                    maxMirrorsPerChannel = 3
                )
                if (targetUrl == PRESET_FHD_ONLY_URL) {
                    merged.filter { isHdOrBetterQuality(it.quality) }
                } else {
                    merged
                }
            } else {
                val raw = downloadTextWithRedirects(targetUrl)
                val parsed = parseM3uPlaylist(
                    rawText = raw,
                    sourceLabel = if (targetUrl == PRESET_IPTV_ORG_TAMIL_URL) "iptv-org Tamil" else "Custom M3U",
                    dropKnownDeadHosts = false
                )
                mergeAndPrioritizeTamilChannels(
                    primaryChannels = parsed,
                    supplementalChannels = emptyList(),
                    catalogReferenceChannels = emptyList(),
                    maxMirrorsPerChannel = 4
                )
            }

            if (resolvedChannels.isNotEmpty()) {
                registerChannelPlaybackMetadata(resolvedChannels)
                val now = System.currentTimeMillis()
                try {
                    cacheFile.writeText(serializeChannelsToJson(resolvedChannels))
                    meta.edit()
                        .putLong("cached_at_$cacheKey", now)
                        .apply()
                } catch (_: Exception) {
                }
                return@withContext LiveTvFetchResult(
                    channels = resolvedChannels,
                    sourceUrl = targetUrl,
                    fromCache = false,
                    cachedAtMs = now
                )
            }
            throw IllegalStateException("No playable channels found in playlist")
        } catch (err: Exception) {
            if (cacheFile.exists()) {
                try {
                    val fallbackChannels = deserializeChannelsFromJson(cacheFile.readText())
                    if (fallbackChannels.isNotEmpty()) {
                        registerChannelPlaybackMetadata(fallbackChannels)
                        return@withContext LiveTvFetchResult(
                            channels = fallbackChannels,
                            sourceUrl = targetUrl,
                            fromCache = true,
                            errorMessage = err.message ?: "Using cached channels",
                            cachedAtMs = cachedAt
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

    private fun downloadTextWithRedirects(initialUrl: String, timeoutMs: Int = 15_000): String {
        var currentUrl = initialUrl
        var redirects = 0
        while (redirects < 5) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = timeoutMs.coerceAtMost(12_000)
                readTimeout = timeoutMs
                instanceFollowRedirects = true
                requestMethod = "GET"
                setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                )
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
