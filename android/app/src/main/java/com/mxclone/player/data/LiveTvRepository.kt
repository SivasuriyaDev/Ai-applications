package com.mxclone.player.data

import android.content.Context
import android.net.Uri
import android.util.Base64
import com.mxclone.player.movies.MoviesNetworkClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder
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
    val tvgId: String? = null,
    val language: String = "Tamil",
    val cookie: String? = null,
    val origin: String? = null
)

data class LiveTvFetchResult(
    val channels: List<LiveTvChannel>,
    val sourceUrl: String,
    val fromCache: Boolean,
    val errorMessage: String? = null
)

data class StreamHttpHeaders(
    val referer: String?,
    val userAgent: String?,
    val cookie: String? = null,
    val origin: String? = null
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

    fun register(
        url: String,
        referer: String?,
        userAgent: String?,
        cookie: String? = null,
        origin: String? = null
    ) {
        if (url.isBlank()) return
        val cleanRef = sanitizeHeaderValue(referer)
        val cleanUa = sanitizeHeaderValue(userAgent)
        val cleanCookie = sanitizeHeaderValue(cookie)
        val cleanOrigin = sanitizeHeaderValue(origin)?.takeIf {
            it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
        }
        if (cleanRef == null && cleanUa == null && cleanCookie == null && cleanOrigin == null) return
        val headers = StreamHttpHeaders(
            referer = cleanRef,
            userAgent = cleanUa,
            cookie = cleanCookie,
            origin = cleanOrigin
        )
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
    const val PRESET_GMAX_URL = "preset://gmax-jiotv"
    const val PRESET_AMAZEYOURSELF_URL = "preset://amazeyourself-m3u"
    const val PRESET_FHD_ONLY_URL = "preset://tamil-full-hd"
    const val PRESET_IPTV_ORG_TAMIL_URL = "https://iptv-org.github.io/iptv/languages/tam.m3u"
    const val PRESET_REGIONAL_URL = "preset://tamil-regional-cable"
    const val DEFAULT_TAMIL_IPTV_URL = PRESET_MULTI_FHD_URL

    private const val GMAX_MASTER_JSON_URL =
        "https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Master.json"
    private const val GMAX_FREEDISH_M3U_URL =
        "https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/FreeDish.m3u"

    val SOURCE_PRESETS: List<LiveTvSourcePreset> = listOf(
        LiveTvSourcePreset(
            id = "tamil-multi-fhd",
            label = "All Tamil + Full HD (Multi-Source)",
            shortLabel = "All Tamil + FHD",
            description = "Aggregated Tamil Live TV from Sun Network, Zee Network, Vijay TV, Ashoka Digital, SmartPlay, LiveBox, iptv-org, PiShow, TangoTV, YuppTV & Samsung TV Plus",
            url = PRESET_MULTI_FHD_URL
        ),
        LiveTvSourcePreset(
            id = "gmax-jiotv",
            label = "Gmax-JioTV (Full Hub)",
            shortLabel = "Gmax-JioTV",
            description = "Zero-login live TV catalog from Gmax-JioTV (JioTV ClearKey DASH, Pocket TV, FreeDish, Sports & Live Events)",
            url = PRESET_GMAX_URL
        ),
        LiveTvSourcePreset(
            id = "amazeyourself-m3u",
            label = "amazeyourself/m3u (Full Repo)",
            shortLabel = "amazeyourself/m3u",
            description = "All working playlists from amazeyourself/m3u (Ashoka, MaxOTT, SmartPlay, EKTV, NeoTV, Madurai, PiShow, Samsung TV Plus & LiveBox)",
            url = PRESET_AMAZEYOURSELF_URL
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
            description = "Ashoka Digital, Madurai, Nellai, Vinayaga, Jayam, Joshua, LiveBox & South Tamil regional cable feeds",
            url = PRESET_REGIONAL_URL
        )
    )

    private val AMAZEYOURSELF_REPO_REGEX = Regex(
        """^https?://(?:www\.)?github\.com/amazeyourself/m3u(?:/(?:tree/main)?)?/?$""",
        RegexOption.IGNORE_CASE
    )
    private val GMAX_REPO_REGEX = Regex(
        """^https?://(?:www\.)?github\.com/purupc00-dev/Gmax-JioTV(?:/(?:tree/main)?)?/?$""",
        RegexOption.IGNORE_CASE
    )
    private val GITHUB_BLOB_REGEX = Regex(
        """^https?://(?:www\.)?github\.com/([^/]+)/([^/]+)/blob/([^/]+)/(.+)$""",
        RegexOption.IGNORE_CASE
    )

    fun normalizeLiveTvPlaylistUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return trimmed
        if (AMAZEYOURSELF_REPO_REGEX.matches(trimmed)) {
            return PRESET_AMAZEYOURSELF_URL
        }
        if (GMAX_REPO_REGEX.matches(trimmed)) {
            return PRESET_GMAX_URL
        }
        val blobMatch = GITHUB_BLOB_REGEX.find(trimmed)
        if (blobMatch != null) {
            val (owner, repo, branch, filePath) = blobMatch.destructured
            return "https://raw.githubusercontent.com/$owner/$repo/$branch/$filePath"
        }
        return trimmed
    }

    private val BUILT_IN_VIJAY_CHANNELS: List<LiveTvChannel> = listOf(
        LiveTvChannel(
            id = "livetv-star-vijay-hd",
            name = "Star Vijay",
            streamUrl = "https://da86m1sqpm3o0.cloudfront.net/28072023/smil:starvijayuk.smil/playlist.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Star_Vijay_HD.png",
            group = "Entertainment",
            quality = "1080p",
            referer = "https://www.hotstar.com/",
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
            sourceLabel = "Vijay Network (CloudFront)",
            format = "hls",
            tvgId = "StarVijay.in@UK",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-vijay-takkar-hd",
            name = "Vijay Takkar HD",
            streamUrl = "https://tglmp01.akamaized.net/out/v1/c1071012b73f4f189b202e1529e8f802/manifest.mpd",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Vijay_Takkar.png",
            group = "Movies",
            quality = "1080p",
            referer = "https://www.hotstar.com/",
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
            sourceLabel = "Vijay Network (Akamai DASH)",
            format = "dash",
            tvgId = "VijayTakkar.in@APAC",
            language = "Tamil"
        )
    )

    private val BUILT_IN_SUN_ZEE_CHANNELS: List<LiveTvChannel> = listOf(
        LiveTvChannel(
            id = "livetv-sun-smart-tv",
            name = "Sun Smart TV HD",
            streamUrl = "https://live3.onecloudlive.in/sunsmart/sunsmarttvhd/index.m3u8",
            logoUrl = "https://raw.githubusercontent.com/amazeyourself/tamil-local-iptv/main/logos/SunSmartTV.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Sun Network (OneCloud)",
            format = "hls",
            tvgId = "SunSmartTV.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-colors-tamil-hd",
            name = "Colors Tamil HD",
            streamUrl = "https://da86m1sqpm3o0.cloudfront.net/28072023/smil:colorstamilhd11.smil/playlist.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Colors_Tamil_HD.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Viacom18 (CloudFront)",
            format = "hls",
            tvgId = "ColorsTamil.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-kalaignar-tv",
            name = "Kalaignar TV",
            streamUrl = "https://segment.yuppcdn.net/240122/kalaignartv/playlist.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Kalaignar_TV.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "YuppTV FAST",
            format = "hls",
            tvgId = "KalaignarTV.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-kalaignar-sirippoli",
            name = "Kalaignar Sirippoli",
            streamUrl = "https://segment.yuppcdn.net/240122/siripoli/playlist.m3u8",
            logoUrl = "https://dtil.tmsimg.com/assets/s143791_ld_h9_aa.png?lock=720x540",
            group = "Comedy",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "YuppTV FAST",
            format = "hls",
            tvgId = "SirippoliTV.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-kalaignar-murasu",
            name = "Kalaignar Murasu",
            streamUrl = "https://yuppmedtaorire.akamaized.net/v1/master/a0d007312bfd99c47f76b77ae26b1ccdaae76cb1/murasu_nim_https/050522/murasu/playlist.m3u8",
            logoUrl = "https://dtil.tmsimg.com/assets/s143561_ld_h15_aa.png?lock=720x540",
            group = "Movies",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "YuppTV Akamai",
            format = "hls",
            tvgId = "KalaignarMurasu.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-kalaignar-seithigal",
            name = "Kalaignar Seithigal",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/KalaignarSeithigal.m3u8",
            logoUrl = "https://dtil.tmsimg.com/assets/s143769_ld_h15_aa.png?lock=720x540",
            group = "News",
            quality = "720p",
            referer = null,
            userAgent = null,
            sourceLabel = "Adaptive Streams",
            format = "hls",
            tvgId = "KalaignarSeithigal.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-polimer-tv",
            name = "Polimer TV",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PolimerTV.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Polimer_TV.png",
            group = "Entertainment",
            quality = "720p",
            referer = null,
            userAgent = null,
            sourceLabel = "Adaptive Streams",
            format = "hls",
            tvgId = "PolimerTV.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-polimer-news",
            name = "Polimer News",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PolimerNews.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Polimer_News.png",
            group = "News",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Adaptive Streams",
            format = "hls",
            tvgId = "PolimerNews.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-puthu-yugam",
            name = "Puthu Yugam",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PuthuyugamTV.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Puthu_Yugam.png",
            group = "Entertainment",
            quality = "720p",
            referer = null,
            userAgent = null,
            sourceLabel = "Adaptive Streams",
            format = "hls",
            tvgId = "PuthuYugam.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-vendhar-tv",
            name = "Vendhar TV",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/VendharTV.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Vendhar_TV.png",
            group = "Entertainment",
            quality = "720p",
            referer = null,
            userAgent = null,
            sourceLabel = "Adaptive Streams",
            format = "hls",
            tvgId = "VendharTV.in@SD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-raj-tv-hd",
            name = "Raj TV HD",
            streamUrl = "https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/RAJTV/master_1.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_TV.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Raj TV Official",
            format = "hls",
            tvgId = "RajTV.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-raj-digital-plus",
            name = "Raj Digital Plus HD",
            streamUrl = "https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/RajTV_Digital_plus/master_1.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_Digital_Plus.png",
            group = "Movies",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Raj TV Official",
            format = "hls",
            tvgId = "RajDigital.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-raj-musix",
            name = "Raj Musix Tamil HD",
            streamUrl = "https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/Raj_Musix/master_1.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_Musix.png",
            group = "Music",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Raj TV Official",
            format = "hls",
            tvgId = "RajMusix.in@HD",
            language = "Tamil"
        ),
        LiveTvChannel(
            id = "livetv-zee-news",
            name = "Zee News",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/ZMCL/ZeeNews.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_News.png",
            group = "News",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Zee Network",
            format = "hls",
            tvgId = "ZeeNews.in@HD",
            language = "Hindi"
        ),
        LiveTvChannel(
            id = "livetv-zee-bangla-hd",
            name = "Zee Bangla HD",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/ZeeBanglaHD.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_Bangla_HD.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Zee Network",
            format = "hls",
            tvgId = "ZeeBangla.in@HD",
            language = "Bengali"
        ),
        LiveTvChannel(
            id = "livetv-zee-marathi-hd",
            name = "Zee Marathi HD",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/ZeeMarathiHD.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_Marathi_HD.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Zee Network",
            format = "hls",
            tvgId = "ZeeMarathi.in@HD",
            language = "Marathi"
        ),
        LiveTvChannel(
            id = "livetv-utsav-plus",
            name = "Utsav Plus",
            streamUrl = "https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/gb/YuppTV/UtsavPlus.m3u8",
            logoUrl = "https://jiotv.catchup.cdn.jio.com/dare_images/images/Star_Plus_HD.png",
            group = "Entertainment",
            quality = "1080p",
            referer = null,
            userAgent = null,
            sourceLabel = "Star Network",
            format = "hls",
            tvgId = "UtsavPlus.uk@HD",
            language = "Hindi"
        )
    )

    private data class SourceFeedSpec(
        val key: String,
        val url: String,
        val label: String,
        val filterTamil: Boolean,
        val parseLanguage: String = "Tamil",
        val defaultQuality: String? = null,
        val excludeRawGroupPattern: Regex? = null
    )

    private val AMAZEYOURSELF_FEEDS = listOf(
        SourceFeedSpec("tam", "https://iptv-org.github.io/iptv/languages/tam.m3u", "iptv-org Tamil", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("countries_in", "https://iptv-org.github.io/iptv/countries/in.m3u", "iptv-org India Catalog", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("ashoka", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u", "Ashoka Digital", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("maxott", "https://raw.githubusercontent.com/amazeyourself/m3u/main/maxdigitaltv.m3u", "MaxOTT", filterTamil = false, parseLanguage = "India", excludeRawGroupPattern = Regex("nepali", RegexOption.IGNORE_CASE)),
        SourceFeedSpec("smartplay", "https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u", "SmartPlay", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("ektv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u", "EKTV", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("neotv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/neotv.m3u", "NeoTV", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("livebox", "https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u", "LiveBox", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("nelen", "https://raw.githubusercontent.com/amazeyourself/m3u/main/kodi21/nelen.m3u", "Nelen ClearKey DASH", filterTamil = false, parseLanguage = "India", defaultQuality = "1080p"),
        SourceFeedSpec("samsung_in", "https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u", "Samsung TV Plus", filterTamil = false, parseLanguage = "India", defaultQuality = "1080p"),
        SourceFeedSpec("yupptvfast", "https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u", "YuppTV FAST", filterTamil = false, parseLanguage = "India", defaultQuality = "720p"),
        SourceFeedSpec("pishow", "https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u", "PiShow OTT", filterTamil = false, parseLanguage = "India", defaultQuality = "HD"),
        SourceFeedSpec("tangotv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u", "TangoTV", filterTamil = false, parseLanguage = "India", defaultQuality = "720p"),
        SourceFeedSpec("madurai", "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u", "Madurai IPTV", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("vinayaga", "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u", "Vinayaga OTT", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("jayam", "https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u", "Jayam OTT", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("joshua", "https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u", "Joshua OTT", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("ekamra", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ekamraott.m3u", "Ekamra OTT", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("amigofx", "https://raw.githubusercontent.com/amazeyourself/m3u/main/amigofx.m3u", "AmigoFX", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("vvsolutions", "https://raw.githubusercontent.com/amazeyourself/m3u/main/vvsolutions.m3u", "VV Solutions", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("streambridge", "https://raw.githubusercontent.com/amazeyourself/m3u/main/streambridge.m3u", "StreamBridge", filterTamil = false, parseLanguage = "India"),
        SourceFeedSpec("webchnl", "https://raw.githubusercontent.com/amazeyourself/m3u/main/webchnl.m3u", "WebChnl", filterTamil = false, parseLanguage = "India")
    )

    private val MULTI_FHD_FEEDS = listOf(
        SourceFeedSpec("tam", "https://iptv-org.github.io/iptv/languages/tam.m3u", "iptv-org Tamil", filterTamil = false, parseLanguage = "Tamil"),
        SourceFeedSpec("streams_in", "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/in.m3u", "iptv-org India", filterTamil = true),
        SourceFeedSpec("countries_in", "https://iptv-org.github.io/iptv/countries/in.m3u", "iptv-org Catalog", filterTamil = true),
        SourceFeedSpec("streams_lk", "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/lk.m3u", "iptv-org Sri Lanka", filterTamil = true),
        SourceFeedSpec("ashoka", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u", "Ashoka Digital", filterTamil = true),
        SourceFeedSpec("smartplay", "https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u", "SmartPlay", filterTamil = true),
        SourceFeedSpec("livebox", "https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u", "LiveBox", filterTamil = true),
        SourceFeedSpec("ektv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u", "EKTV", filterTamil = true),
        SourceFeedSpec("nelen", "https://raw.githubusercontent.com/amazeyourself/m3u/main/kodi21/nelen.m3u", "Tamil Full HD DASH", filterTamil = true, defaultQuality = "1080p"),
        SourceFeedSpec("samsung_in", "https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u", "Samsung TV Plus", filterTamil = true, defaultQuality = "1080p"),
        SourceFeedSpec("yupptvfast", "https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u", "YuppTV FAST", filterTamil = true, defaultQuality = "720p"),
        SourceFeedSpec("pishow", "https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u", "PiShow OTT", filterTamil = true, defaultQuality = "HD"),
        SourceFeedSpec("tangotv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u", "TangoTV", filterTamil = true, defaultQuality = "720p"),
        SourceFeedSpec("madurai", "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u", "Madurai IPTV", filterTamil = true),
        SourceFeedSpec("vinayaga", "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u", "Vinayaga OTT", filterTamil = true),
        SourceFeedSpec("jayam", "https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u", "Jayam OTT", filterTamil = true),
        SourceFeedSpec("joshua", "https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u", "Joshua OTT", filterTamil = true)
    )

    private val REGIONAL_FEEDS = listOf(
        SourceFeedSpec("countries_in", "https://iptv-org.github.io/iptv/countries/in.m3u", "iptv-org Catalog", filterTamil = true),
        SourceFeedSpec("ashoka", "https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u", "Ashoka Digital", filterTamil = true),
        SourceFeedSpec("madurai", "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u", "Madurai IPTV", filterTamil = true),
        SourceFeedSpec("livebox", "https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u", "LiveBox", filterTamil = true),
        SourceFeedSpec("smartplay", "https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u", "SmartPlay", filterTamil = true),
        SourceFeedSpec("tangotv", "https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u", "TangoTV", filterTamil = true, defaultQuality = "720p"),
        SourceFeedSpec("pishow", "https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u", "PiShow OTT", filterTamil = true, defaultQuality = "HD"),
        SourceFeedSpec("vinayaga", "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u", "Vinayaga OTT", filterTamil = true),
        SourceFeedSpec("jayam", "https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u", "Jayam OTT", filterTamil = true),
        SourceFeedSpec("joshua", "https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u", "Joshua OTT", filterTamil = true)
    )

    private const val CACHE_PREFS = "mx_live_tv_cache_meta_v3"
    private const val CACHE_TTL_MS = 30L * 60L * 1000L

    private val KNOWN_DEAD_LIVE_TV_HOSTS = setOf(
        "rtmphub.in",
        "srvvii.nellaiiptv.com",
        "ipcloud.live",
        "d2px1d6ssc60fw.cloudfront.net",
        "z5ams.akamaized.net",
        "185.63.254.79",
        "livestream10.sunnxt.com",
        "deltatesttatasky.akamaized.net"
    )
    private val DEAD_SMIL_REGEX = Regex(
        """smil:zeetamil1\.smil|smil:zeethirai1\.smil|smil:zeecinemaapachd\.smil|smil:zeetelugu\.smil""",
        RegexOption.IGNORE_CASE
    )
    private val REGIONAL_GEO_CDN_REGEX = Regex(
        """(?:jiotv(?:mb|pl|be)?live\.cdn\.jio\.com|sunnxt\.com|zee5\.com|sonyliv\.com|hotstar\.com)""",
        RegexOption.IGNORE_CASE
    )
    private val JIOTV_SOURCE_TAG_REGEX = Regex("""jio\s*tv_s\d+""", RegexOption.IGNORE_CASE)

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
        """\b(tamil|tamizh|pudhu|puthu\s*yugam|puthiya|thanthi|polimer|sun\s*(?:tv|music|news|life|nxt|direct)|ktv|adithya|chutti|chithiram|vijay|kalaignar|seithigal|murasu|sirippoli|isai\s*(?:aruvi|oli)|isaioli|jaya\s*(?:tv|plus|max)|j\s*movies?|raj\s*(?:tv|news|musix|digital)|makkal|captain|sathiyam|malai\s*murasu|velicham|vendhar|vasanth|peppers|mega\s*(?:tv|24|musix)|dd\s*tamil|news\s*18\s*tamil|news18\s*tamil|news\s*7\s*tamil|news7\s*tamil|news\s*tamil|angel\s*tv|sana\s*(?:tv|plus)|aaryaa|moon\s*tv|nh\s*tamil|hosanna|tamilan|madurai|nellai|kumari|eyetv|eye\s*tamil|right\s*tv|annai\s*tamil|thirai\s*tamil|sankara|aathavan|win\s*tv|lotus\s*news|cauvery|imayam|marutam|bhagyam|oli\s*tv|sooriyan|tamilvision|shakthi|ibc\s*tamil|ibc\s*bakthi|thalaa|suriya\s*tv|vaanavil|me24|tunes\s*6|7s\s*music|madhimugam|discovery\s*tamil|kirubai|tamizh\s*tv|acp\s*hd|tamil\s*star|zee\s*(?:tamil|tamizh|thirai))\b""",
        RegexOption.IGNORE_CASE
    )

    private val NON_TAMIL_CHANNEL_PATTERN = Regex(
        """\b(telugu|malayalam|kannada|hindi|bengali|bangla|marathi|gujarati|punjabi|odia|oriya|assamese|urdu|bhojpuri|rajasthan|lokmat|kerala|bihar|jharkhand|gujarat|karnataka|andhra|telangana|sinhala|nepali|arabic|spanish|portuguese|russian|chinese|hebrew|indonesia|indo-china|america|europe|africa|australia|fareast)\b""",
        RegexOption.IGNORE_CASE
    )

    private val NEWS_GROUP_REGEX = Regex(
        """\b(news|seithigal|thanthi|puthiya|polimer\s*news|malai\s*murasu|sathiyam|news18|news\s*7|news\s*tamil|sahana\s*news|lotus\s*news|velicham|tamil\s*janam|madhimugam|aaj\s*tak|ndtv|republic|wion|cnbc|zee\s*news|dd\s*news|al\s*jazeera|cnn|bbc\s*news|india\s*tv|abp)\b""",
        RegexOption.IGNORE_CASE
    )
    private val MUSIC_GROUP_REGEX = Regex(
        """\b(music|musix|isai|songs|melody|7s|aaryaa|tunes|murasu|jaya\s*max|isaioli|mtv|9xm|mastiii|zoom|zing|vh1|b4u\s*music)\b""",
        RegexOption.IGNORE_CASE
    )
    private val MOVIES_GROUP_REGEX = Regex(
        """\b(movie|movies|cinema|thirai|ktv|j\s*movie|megamax|nh\s*tamil\s*gold|takkar|sony\s*max|sony\s*pix|colors\s*cineplex|star\s*gold|zee\s*cinema|b4u\s*movies|and\s*pictures|&pictures)\b""",
        RegexOption.IGNORE_CASE
    )
    private val KIDS_GROUP_REGEX = Regex(
        """\b(chutti|chithiram|kids|cartoon|pogo|nick|nickelodeon|sonic|hungama|disney|sony\s*yay)\b""",
        RegexOption.IGNORE_CASE
    )
    private val COMEDY_GROUP_REGEX = Regex("""\b(comedy|sirippoli|adithya)\b""", RegexOption.IGNORE_CASE)
    private val DEVOTIONAL_GROUP_REGEX = Regex(
        """\b(angel|aastha|sankara|hosanna|bhakti|bakthi|devotional|sivan|svbc|subin|mahimai|hebron|verbum|ratchagar|joshua|grace|dharsan|mta\d|kirubai|sanskar|darshan)\b""",
        RegexOption.IGNORE_CASE
    )
    private val SPORTS_GROUP_REGEX = Regex(
        """\b(sports?|dd\s*sports|sony\s*(?:sports?|ten)|star\s*sports|eurosport|ptv\s*sports|a\s*sports|tennis|cricket|fancode|ucl|premier\s*league|nba|ufc)\b""",
        RegexOption.IGNORE_CASE
    )
    private val INFOTAINMENT_GROUP_REGEX = Regex(
        """\b(discovery|history|travelxp|infotainment|sony\s*bbc\s*earth|animal\s*planet|nat\s*geo|national\s*geographic|epic\s*tv)\b""",
        RegexOption.IGNORE_CASE
    )

    private data class SplitPipeHeaders(
        val url: String,
        val cookie: String? = null,
        val referer: String? = null,
        val origin: String? = null,
        val userAgent: String? = null
    )

    private fun splitStreamPipeHeaders(rawUrl: String): SplitPipeHeaders {
        val trimmed = rawUrl.trim()
        val pipeIdx = trimmed.indexOf('|')
        if (pipeIdx < 0) return SplitPipeHeaders(url = trimmed)
        val baseUrl = trimmed.substring(0, pipeIdx).trim().replace(Regex("[?&]+$"), "")
        val headerSegment = trimmed.substring(pipeIdx + 1).trim()
        var cookie: String? = null
        var referer: String? = null
        var origin: String? = null
        var userAgent: String? = null

        for (pair in headerSegment.split('&')) {
            val eq = pair.indexOf('=')
            if (eq <= 0) continue
            var key = pair.substring(0, eq).trim()
            var value = pair.substring(eq + 1).trim()
            try {
                key = URLDecoder.decode(key, Charsets.UTF_8.name()).lowercase()
                value = URLDecoder.decode(value, Charsets.UTF_8.name())
            } catch (_: Exception) {
                key = key.lowercase()
            }
            val cleanVal = StreamHeadersRegistry.sanitizeHeaderValue(value) ?: continue
            when (key) {
                "cookie", "http-cookie" -> cookie = cleanVal
                "user-agent", "ua", "http-user-agent" -> userAgent = cleanVal
                "referer", "referrer", "http-referrer" -> referer = cleanVal
                "origin" -> origin = cleanVal
            }
        }
        return SplitPipeHeaders(url = baseUrl, cookie = cookie, referer = referer, origin = origin, userAgent = userAgent)
    }

    fun isKnownDeadStreamUrl(streamUrl: String): Boolean {
        return try {
            val uri = Uri.parse(streamUrl)
            val host = uri.host?.lowercase() ?: return true
            val path = uri.path?.lowercase().orEmpty()
            if (host in KNOWN_DEAD_LIVE_TV_HOSTS ||
                host.endsWith(".proxy.nellaiiptv.com") ||
                DEAD_SMIL_REGEX.containsMatchIn(path)
            ) {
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
        var primary = rawGroup.split(';', ',')
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?: return "General"
        primary = primary
            .replace(Regex("^jiotv\\+\\s*(?:▶\\s*)?\\|\\s*", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s*\\|\\s*streamx$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s+by\\s+premium\\s+plugx$", RegexOption.IGNORE_CASE), "")
            .trim()
        if (primary.isEmpty() || Regex(
                """^(?:undefined|unknown|channels?|local\s*channels?|others?|extras?|overseas|astro|newly\s*launched|premium\s*24/7|izzigo|jiotv\+?|jiotvstb\+?|jiohotstar|zee5\s*worldwide|zee5\s*india|sonyliv(?:\s*events)?|prime\s*video\s*events|dangal\s*play|fancode|vzy|wow\s*kidz|24/7\s*kids\+goldmines\s*pack|dd\s*channels?|sunnxt|live\s*sports|join\s*telegram|message\s*from)$""",
                RegexOption.IGNORE_CASE
            ).matches(primary)
        ) {
            if (Regex("fancode|live\\s*sports|ucl|liga\\s*ing", RegexOption.IGNORE_CASE).containsMatchIn(rawGroup)) return "Sports"
            if (Regex("wow\\s*kidz|24/7\\s*kids", RegexOption.IGNORE_CASE).containsMatchIn(rawGroup)) return "Kids"
            return "General"
        }
        if (Regex(
                """^(?:tamil|hindi|telugu|kannada|english|malayalam|malyalam|bengali|punjabi|marathi|gujarati|odia|urdu|bhojpuri|assamese|nepali|french|tamil\s*nadu|karnataka|andhra\s*pradesh(?:\s*and\s*telangana)?|delhi|sri\s*lanka|regional|all\s*channels?)(?:\s*channels?)?$""",
                RegexOption.IGNORE_CASE
            ).matches(primary)
        ) {
            return "General"
        }
        val stripped = primary.replace(
            Regex("^(?:tamil|hindi|telugu|kannada|english|malayalam|malyalam|bengali|punjabi|marathi|gujarati|odia)\\s+", RegexOption.IGNORE_CASE),
            ""
        ).trim()
        return when {
            stripped.equals("religious", ignoreCase = true) ||
                Regex("devotional|darshan|bakthi|bhakti|christian\\s*tv|spiritual|culture", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "Devotional"
            Regex("fm\\s*radio|^radio$", RegexOption.IGNORE_CASE).containsMatchIn(stripped) ||
                Regex("fm\\s*radio", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "Radio"
            Regex("^music\\s*channels?$", RegexOption.IGNORE_CASE).matches(primary) -> "Music"
            stripped.equals("local", ignoreCase = true) -> "General"
            stripped.startsWith("kids", ignoreCase = true) -> "Kids"
            Regex("sports?\\s*world|football|cricket|boxing|ufc|mma|motorsport|baseball|^ucl$|liga\\s*ing|^sports$", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "Sports"
            Regex("wild\\s*animals|infotainment|knowledge|documentary", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "Infotainment"
            Regex("^educational?$", RegexOption.IGNORE_CASE).matches(stripped) -> "Education"
            Regex("business\\s*news", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "News"
            stripped.equals("food", ignoreCase = true) || Regex("travel|shopping", RegexOption.IGNORE_CASE).containsMatchIn(primary) -> "Lifestyle"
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

    fun isTamilLiveChannel(channel: LiveTvChannel): Boolean {
        val lang = channel.language.trim().lowercase()
        if (lang == "tamil") return true
        if (lang.isNotEmpty() && lang != "india") return false
        return isLikelyTamilChannel(channel)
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

    private fun resolveChannelLanguage(
        defaultLanguage: String,
        tvgLang: String,
        rawGroup: String,
        name: String,
        tvgId: String?
    ): String {
        if (!defaultLanguage.equals("India", ignoreCase = true)) {
            return defaultLanguage
        }
        val lowerLang = tvgLang.trim().lowercase()
        val hintText = "$rawGroup $name ${tvgId.orEmpty()}"
        return when {
            lowerLang == "ta" || lowerLang.contains("tamil") -> "Tamil"
            lowerLang == "hi" || lowerLang.contains("hindi") -> "Hindi"
            lowerLang == "en" || lowerLang.contains("english") -> "English"
            lowerLang == "te" || lowerLang.contains("telugu") -> "Telugu"
            lowerLang == "kn" || lowerLang.contains("kannada") -> "Kannada"
            lowerLang == "ml" || lowerLang.contains("malayalam") -> "Malayalam"
            isLikelyTamilChannel(
                LiveTvChannel(id = "", name = name, streamUrl = "", logoUrl = null, group = rawGroup, quality = null, referer = null, userAgent = null, tvgId = tvgId)
            ) || (Regex("\\b(?:tamil\\s*nadu|sri\\s*lanka)\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawGroup) &&
                !NON_TAMIL_CHANNEL_PATTERN.containsMatchIn("$name ${tvgId.orEmpty()}")) -> "Tamil"
            Regex("\\b(?:karnataka|kannada)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Kannada"
            Regex("\\b(?:andhra|telangana|telugu|eenadu)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Telugu"
            Regex("\\b(?:malayalam|kerala)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Malayalam"
            Regex("\\b(?:hindi|delhi|dangal|b4u|goldmines|aaj\\s*tak)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Hindi"
            Regex("\\b(?:english|bbc|cnn|al\\s*jazeera|euronews|bloomberg)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "English"
            Regex("\\bpunjabi\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Punjabi"
            Regex("\\b(?:bengali|bangla)\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Bengali"
            Regex("\\bmarathi\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Marathi"
            Regex("\\bgujarati\\b", RegexOption.IGNORE_CASE).containsMatchIn(hintText) -> "Gujarati"
            else -> "India"
        }
    }

    fun parseM3uPlaylist(
        rawText: String,
        sourceLabel: String? = null,
        dropKnownDeadHosts: Boolean = false,
        language: String = "Tamil",
        excludeRawGroupPattern: Regex? = null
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
        var pendingCookie: String? = null
        var pendingOrigin: String? = null
        var pendingClearKey: LiveTvClearKey? = null
        var pendingUnsupportedDrm = false
        var pendingLicenseType: String? = null

        fun resetPending() {
            pendingExtInf = null
            pendingReferer = null
            pendingUserAgent = null
            pendingCookie = null
            pendingOrigin = null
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

            if (line.startsWith("#EXTHTTP:", ignoreCase = true)) {
                val jsonRaw = line.substringAfter(':', "").trim()
                try {
                    val obj = JSONObject(jsonRaw)
                    StreamHeadersRegistry.sanitizeHeaderValue(obj.optString("cookie", ""))?.let { pendingCookie = it }
                    StreamHeadersRegistry.sanitizeHeaderValue(obj.optString("user-agent", ""))?.let { pendingUserAgent = it }
                    StreamHeadersRegistry.sanitizeHeaderValue(obj.optString("referer", ""))?.let { pendingReferer = it }
                    StreamHeadersRegistry.sanitizeHeaderValue(obj.optString("origin", ""))?.let { pendingOrigin = it }
                } catch (_: Exception) {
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

            val splitPipe = splitStreamPipeHeaders(line)
            val streamUrl = splitPipe.url.replace('\\', '/')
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

            val rawGroupTitle = attrs["group-title"] ?: "General"
            if (excludeRawGroupPattern != null && excludeRawGroupPattern.containsMatchIn(rawGroupTitle)) {
                resetPending()
                continue
            }

            if (!seenUrls.add(streamUrl)) {
                resetPending()
                continue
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
            val group = inferChannelGroup(cleanName, rawGroupTitle)
            val format = detectStreamFormat(streamUrl)

            val inferredQuality = when {
                pendingClearKey != null && format == "dash" && (parsedQuality == null || parsedQuality == "HD") -> "1080p"
                parsedQuality != null -> parsedQuality
                streamUrl.contains("1080", ignoreCase = true) || streamUrl.contains("fhd", ignoreCase = true) -> "1080p"
                streamUrl.contains("720", ignoreCase = true) -> "720p"
                else -> null
            }

            val resolvedRef = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.referer ?: pendingReferer)
            val resolvedUa = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.userAgent ?: pendingUserAgent)
            val resolvedCookie = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.cookie ?: pendingCookie)
            val resolvedOrigin = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.origin ?: pendingOrigin)
            val resolvedLang = resolveChannelLanguage(
                defaultLanguage = language,
                tvgLang = attrs["tvg-language"].orEmpty(),
                rawGroup = rawGroupTitle,
                name = cleanName,
                tvgId = tvgId
            )

            val channelId = tvgId ?: "ch_${streamUrl.hashCode().toUInt()}"
            StreamHeadersRegistry.register(streamUrl, resolvedRef, resolvedUa, resolvedCookie, resolvedOrigin)
            StreamClearKeyRegistry.register(streamUrl, pendingClearKey)

            channels.add(
                LiveTvChannel(
                    id = channelId,
                    name = cleanName,
                    streamUrl = streamUrl,
                    logoUrl = logoUrl,
                    group = group,
                    quality = inferredQuality,
                    referer = resolvedRef,
                    userAgent = resolvedUa,
                    clearKey = pendingClearKey,
                    sourceLabel = sourceLabel,
                    format = format,
                    tvgId = tvgId,
                    language = resolvedLang,
                    cookie = resolvedCookie,
                    origin = resolvedOrigin
                )
            )

            resetPending()
        }

        return channels
    }

    fun parseGmaxJioTvMasterJson(
        rawJson: String,
        sourcePrefix: String = "Gmax",
        dropKnownDeadHosts: Boolean = true
    ): List<LiveTvChannel> {
        val rawArray: JSONArray = try {
            val trimmed = rawJson.trimStart()
            if (trimmed.startsWith("[")) {
                JSONArray(trimmed)
            } else {
                JSONObject(trimmed).optJSONArray("channels") ?: JSONArray()
            }
        } catch (_: Exception) {
            return emptyList()
        }

        val seenUrls = HashSet<String>()
        val scored = ArrayList<Pair<Int, LiveTvChannel>>(rawArray.length())

        for (i in 0 until rawArray.length()) {
            val obj = rawArray.optJSONObject(i) ?: continue
            val rawEntryUrl = obj.optString("url", "").trim()
            if (rawEntryUrl.isEmpty()) continue
            val splitPipe = splitStreamPipeHeaders(rawEntryUrl)
            val cleanUrl = splitPipe.url.replace('\\', '/')
            if (!cleanUrl.startsWith("http://", ignoreCase = true) &&
                !cleanUrl.startsWith("https://", ignoreCase = true)
            ) {
                continue
            }
            if (dropKnownDeadHosts && isKnownDeadStreamUrl(cleanUrl)) continue
            if (!seenUrls.add(cleanUrl)) continue

            val rawName = obj.optString("name", "Live Channel")
                .replace(Regex("\\s*\\|\\s*Gmax\\s*$", RegexOption.IGNORE_CASE), "")
                .trim()
            val rawGroup = obj.optString("group", "General").ifBlank { "General" }
            if (Regex(
                    "join\\s+telegram|temporarily\\s+stopped|message\\s+from|@streamstartv|little\\s+codr",
                    RegexOption.IGNORE_CASE
                ).containsMatchIn("$rawName $rawGroup")
            ) {
                continue
            }

            val cleanedTitle = stripLeadingChannelNumber(rawName.ifBlank { "Live Channel" })
            val (cleanName, parsedQuality) = extractDisplayTitleAndQuality(cleanedTitle)
            val licenseRaw = obj.optString("licenseKey", "").trim()
            val clearKey = if (licenseRaw.isNotEmpty()) parseClearKeyPair(licenseRaw) else null
            val streamType = obj.optString("streamType", "").lowercase()
            val format = when (streamType) {
                "mpd", "dash" -> "dash"
                "hls", "m3u8" -> "hls"
                else -> detectStreamFormat(cleanUrl)
            }
            val group = inferChannelGroup(cleanName, rawGroup)
            val tvgId = obj.optString("tvgId", "").ifBlank { obj.optString("id", "") }.takeIf { it.isNotBlank() }
            val rawLang = obj.optString("language", "").trim()
            val resolvedLanguage = when {
                isLikelyTamilChannel(
                    LiveTvChannel(id = "", name = cleanName, streamUrl = cleanUrl, logoUrl = null, group = rawGroup, quality = null, referer = null, userAgent = null, tvgId = tvgId)
                ) || ((Regex("tamil", RegexOption.IGNORE_CASE).containsMatchIn(rawLang) ||
                    Regex("tamil", RegexOption.IGNORE_CASE).containsMatchIn(rawGroup)) &&
                    !NON_TAMIL_CHANNEL_PATTERN.containsMatchIn("$cleanName ${tvgId.orEmpty()}")) -> "Tamil"
                rawLang.isNotEmpty() &&
                    !Regex("^(other|multi|unknown|india)$", RegexOption.IGNORE_CASE).matches(rawLang) &&
                    !(rawLang.equals("tamil", ignoreCase = true) && NON_TAMIL_CHANNEL_PATTERN.containsMatchIn(cleanName)) -> rawLang
                else -> resolveChannelLanguage("India", "", rawGroup, cleanName, tvgId)
            }
            val isPrimary = obj.optBoolean("isPrimary", false)
            val quality = parsedQuality ?: when {
                cleanUrl.contains("1080", ignoreCase = true) || cleanUrl.contains("fhd", ignoreCase = true) -> "1080p"
                format == "dash" && clearKey != null && isPrimary -> "1080p"
                Regex("\\bhd\\b", RegexOption.IGNORE_CASE).containsMatchIn(cleanName) || isPrimary -> "HD"
                else -> null
            }

            val ref = StreamHeadersRegistry.sanitizeHeaderValue(
                splitPipe.referer ?: obj.optString("referrer", "").takeIf { it.isNotBlank() } ?: obj.optString("referer", "")
            )
            val origin = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.origin ?: obj.optString("origin", ""))
            val cookie = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.cookie ?: obj.optString("cookie", ""))
            val ua = StreamHeadersRegistry.sanitizeHeaderValue(splitPipe.userAgent ?: obj.optString("userAgent", ""))
            val logoUrl = obj.optString("logo", "").takeIf {
                it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
            }
            val sourceTag = obj.optString("source", "Hub").ifBlank { "Hub" }
            val sourceLabel = "$sourcePrefix · $sourceTag"

            val isDirectFree = Regex("freedish|tnt|liveevent", RegexOption.IGNORE_CASE).containsMatchIn(sourceTag)
            val isGeoCdn = REGIONAL_GEO_CDN_REGEX.containsMatchIn(cleanUrl)
            val isWorker = cleanUrl.contains(".workers.dev", ignoreCase = true)
            val score = (if (isDirectFree) 60 else 0) +
                (if (format == "hls" && !isGeoCdn && !isWorker) 45 else if (format == "hls") 15 else 0) +
                (if (isPrimary && !isGeoCdn) 15 else 0) +
                (if (!isGeoCdn) 25 else 0) +
                (if (!isWorker) 10 else 0) +
                (if (logoUrl != null) 4 else 0)

            StreamHeadersRegistry.register(cleanUrl, ref, ua, cookie, origin)
            StreamClearKeyRegistry.register(cleanUrl, clearKey)

            scored.add(
                score to LiveTvChannel(
                    id = "gmax_${(sourceTag + cleanName + cleanUrl).hashCode().toUInt()}",
                    name = cleanName,
                    streamUrl = cleanUrl,
                    logoUrl = logoUrl,
                    group = group,
                    quality = quality,
                    referer = ref,
                    userAgent = ua,
                    clearKey = clearKey,
                    sourceLabel = sourceLabel,
                    format = format,
                    tvgId = tvgId,
                    language = resolvedLanguage,
                    cookie = cookie,
                    origin = origin
                )
            )
        }

        scored.sortByDescending { it.first }
        return scored.map { it.second }
    }

    private fun streamPlayabilityRank(ch: LiveTvChannel): Int {
        val url = ch.streamUrl.lowercase()
        val label = ch.sourceLabel.orEmpty().lowercase()
        val isGeoCdn = REGIONAL_GEO_CDN_REGEX.containsMatchIn(url) || JIOTV_SOURCE_TAG_REGEX.containsMatchIn(label)
        val isWorker = url.contains(".workers.dev")
        val isEncryptedDash = ch.format == "dash" && ch.clearKey != null
        return when {
            isGeoCdn -> 1
            isWorker || isEncryptedDash -> 2
            else -> 3
        }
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
                    userAgent = existing.userAgent ?: ch.userAgent,
                    cookie = existing.cookie ?: ch.cookie,
                    origin = existing.origin ?: ch.origin
                )
            }
        }

        primaryChannels.forEach(::ingest)
        supplementalChannels.forEach(::ingest)

        val sorted = byUrl.values.sortedWith(
            compareByDescending<LiveTvChannel> { qualityRank(it.quality) + streamPlayabilityRank(it) * 180 }
                .thenByDescending { !it.logoUrl.isNullOrBlank() }
                .thenBy { it.name.lowercase() }
        )

        val mirrorCounts = HashMap<String, Int>()
        val finalList = ArrayList<LiveTvChannel>(sorted.size)
        for (ch in sorted) {
            val baseKey = normalizeChannelComparisonKey(ch.name).ifEmpty { ch.id }
            val key = "${ch.language.lowercase()}::$baseKey"
            val count = mirrorCounts[key] ?: 0
            if (count >= maxMirrorsPerChannel) continue
            mirrorCounts[key] = count + 1
            finalList.add(ch)
        }
        return finalList
    }

    private fun resolveTargetSourceUrl(customUrl: String?): String {
        val raw = normalizeLiveTvPlaylistUrl(customUrl?.trim().orEmpty())
        return when {
            raw.isEmpty() -> DEFAULT_TAMIL_IPTV_URL
            raw == PRESET_MULTI_FHD_URL ||
                raw == PRESET_GMAX_URL ||
                raw == PRESET_AMAZEYOURSELF_URL ||
                raw == PRESET_FHD_ONLY_URL ||
                raw == PRESET_REGIONAL_URL -> raw
            (raw.startsWith("http://", ignoreCase = true) ||
                raw.startsWith("https://", ignoreCase = true)) &&
                MoviesNetworkClient.isSafePublicHttpUrl(raw) -> raw
            else -> DEFAULT_TAMIL_IPTV_URL
        }
    }

    private fun registerChannelPlaybackMetadata(channels: List<LiveTvChannel>) {
        for (ch in channels) {
            StreamHeadersRegistry.register(ch.streamUrl, ch.referer, ch.userAgent, ch.cookie, ch.origin)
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
                put("cookie", ch.cookie ?: JSONObject.NULL)
                put("origin", ch.origin ?: JSONObject.NULL)
                put("sourceLabel", ch.sourceLabel ?: JSONObject.NULL)
                put("format", ch.format)
                put("tvgId", ch.tvgId ?: JSONObject.NULL)
                put("language", ch.language)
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
                    tvgId = o.optString("tvgId", "").takeIf { it.isNotBlank() && it != "null" },
                    language = o.optString("language", "Tamil").ifBlank { "Tamil" },
                    cookie = o.optString("cookie", "").takeIf { it.isNotBlank() && it != "null" },
                    origin = o.optString("origin", "").takeIf { it.isNotBlank() && it != "null" }
                )
            )
        }
        return out
    }

    suspend fun fetchTamilChannels(
        context: Context,
        customUrl: String? = null,
        forceRefresh: Boolean = false
    ): LiveTvFetchResult = withContext(Dispatchers.IO) {
        val targetUrl = resolveTargetSourceUrl(customUrl)
        val cacheKey = targetUrl.hashCode().toUInt().toString()
        val cacheFile = File(context.filesDir, "tamil_iptv_cache_v3_$cacheKey.json")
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
                        fromCache = true
                    )
                }
            } catch (_: Exception) {
            }
        }

        try {
            val isGmaxHub = targetUrl == PRESET_GMAX_URL
            val isAmazeRepo = targetUrl == PRESET_AMAZEYOURSELF_URL
            val isPreset = targetUrl == PRESET_MULTI_FHD_URL ||
                targetUrl == PRESET_FHD_ONLY_URL ||
                targetUrl == PRESET_REGIONAL_URL ||
                isAmazeRepo

            val resolvedChannels: List<LiveTvChannel> = if (isGmaxHub) {
                coroutineScope {
                    val masterDef = async(Dispatchers.IO) {
                        runCatching { downloadTextWithRedirects(GMAX_MASTER_JSON_URL, timeoutMs = 15_000) }.getOrNull()
                    }
                    val freeDishDef = async(Dispatchers.IO) {
                        runCatching { downloadTextWithRedirects(GMAX_FREEDISH_M3U_URL, timeoutMs = 12_000) }.getOrNull()
                    }
                    val tamDef = async(Dispatchers.IO) {
                        runCatching { downloadTextWithRedirects(PRESET_IPTV_ORG_TAMIL_URL, timeoutMs = 12_000) }.getOrNull()
                    }
                    val inCatalogDef = async(Dispatchers.IO) {
                        runCatching { downloadTextWithRedirects("https://iptv-org.github.io/iptv/countries/in.m3u", timeoutMs = 12_000) }.getOrNull()
                    }

                    val gmaxChannels = masterDef.await()?.let {
                        parseGmaxJioTvMasterJson(it, sourcePrefix = "Gmax", dropKnownDeadHosts = true)
                    } ?: emptyList()
                    val freeDishChannels = freeDishDef.await()?.let {
                        parseM3uPlaylist(it, sourceLabel = "Gmax · FreeDish", dropKnownDeadHosts = true, language = "India")
                    } ?: emptyList()
                    val tamChannels = tamDef.await()?.let {
                        parseM3uPlaylist(it, sourceLabel = "iptv-org Tamil", dropKnownDeadHosts = true, language = "Tamil")
                    } ?: emptyList()
                    val catalogList = inCatalogDef.await()?.let {
                        parseM3uPlaylist(it, sourceLabel = "iptv-org India Catalog", dropKnownDeadHosts = true, language = "India")
                    } ?: emptyList()

                    val primary = BUILT_IN_VIJAY_CHANNELS + BUILT_IN_SUN_ZEE_CHANNELS + freeDishChannels + tamChannels
                    mergeAndPrioritizeTamilChannels(
                        primaryChannels = if (primary.isNotEmpty()) primary else gmaxChannels,
                        supplementalChannels = if (primary.isNotEmpty()) gmaxChannels else emptyList(),
                        catalogReferenceChannels = catalogList,
                        maxMirrorsPerChannel = 2
                    )
                }
            } else if (isPreset) {
                val feeds = when {
                    isAmazeRepo -> AMAZEYOURSELF_FEEDS
                    targetUrl == PRESET_REGIONAL_URL -> REGIONAL_FEEDS
                    else -> MULTI_FHD_FEEDS
                }
                val settled = coroutineScope {
                    feeds.map { feed ->
                        async<Pair<SourceFeedSpec, List<LiveTvChannel>>>(Dispatchers.IO) {
                            try {
                                val text = downloadTextWithRedirects(feed.url, timeoutMs = 12_000)
                                val parsed = parseM3uPlaylist(
                                    rawText = text,
                                    sourceLabel = feed.label,
                                    dropKnownDeadHosts = true,
                                    language = feed.parseLanguage,
                                    excludeRawGroupPattern = feed.excludeRawGroupPattern
                                )
                                val filtered = if (feed.filterTamil) {
                                    parsed.filter(::isLikelyTamilChannel)
                                } else {
                                    parsed
                                }
                                feed to tagSupplementalQuality(filtered, feed.defaultQuality)
                            } catch (_: Exception) {
                                feed to emptyList()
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
                            if (!isAmazeRepo) {
                                supplementalList.addAll(list)
                            }
                        }
                        else -> supplementalList.addAll(list)
                    }
                }

                val merged = mergeAndPrioritizeTamilChannels(
                    primaryChannels = BUILT_IN_VIJAY_CHANNELS + BUILT_IN_SUN_ZEE_CHANNELS + primaryList,
                    supplementalChannels = supplementalList,
                    catalogReferenceChannels = catalogList,
                    maxMirrorsPerChannel = if (isAmazeRepo) 2 else 3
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
                    dropKnownDeadHosts = false,
                    language = if (targetUrl == PRESET_IPTV_ORG_TAMIL_URL) "Tamil" else "India"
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
                try {
                    cacheFile.writeText(serializeChannelsToJson(resolvedChannels))
                    meta.edit()
                        .putLong("cached_at_$cacheKey", System.currentTimeMillis())
                        .apply()
                } catch (_: Exception) {
                }
                return@withContext LiveTvFetchResult(
                    channels = resolvedChannels,
                    sourceUrl = targetUrl,
                    fromCache = false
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

    private fun downloadTextWithRedirects(initialUrl: String, timeoutMs: Int = 15_000): String {
        val maxPlaylistBytes = 16 * 1024 * 1024
        var currentUrl = initialUrl
        var redirects = 0
        while (redirects < 5) {
            if (!MoviesNetworkClient.isSafePublicHttpUrl(currentUrl)) {
                throw IllegalArgumentException("Blocked unsafe playlist URL")
            }
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = timeoutMs.coerceAtMost(12_000)
                readTimeout = timeoutMs
                instanceFollowRedirects = false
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
                        val nextUrl = URL(URL(currentUrl), location).toString()
                        if (!MoviesNetworkClient.isSafePublicHttpUrl(nextUrl)) {
                            throw IllegalArgumentException("Blocked unsafe redirect target")
                        }
                        currentUrl = nextUrl
                        redirects++
                        continue
                    }
                }
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code while loading channels")
                }
                val stream = conn.inputStream
                val baos = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var total = 0
                while (true) {
                    val n = stream.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > maxPlaylistBytes) {
                        throw IllegalStateException("Playlist response exceeded 16 MB limit")
                    }
                    baos.write(buf, 0, n)
                }
                return baos.toString(Charsets.UTF_8.name())
            } finally {
                conn.disconnect()
            }
        }
        throw IllegalStateException("Too many redirects while loading playlist")
    }
}
