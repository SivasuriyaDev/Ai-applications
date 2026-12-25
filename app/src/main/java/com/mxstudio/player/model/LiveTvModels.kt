package com.mxstudio.player.model

import kotlinx.serialization.Serializable

@Serializable
data class LiveTvClearKey(
    val kid: String,
    val key: String
)

@Serializable
data class LiveTvChannel(
    val id: String,
    val name: String,
    val streamUrl: String,
    val logoUrl: String? = null,
    val group: String = "General",
    val quality: String? = null,
    val language: String = "Tamil",
    val referer: String? = null,
    val userAgent: String? = null,
    val cookie: String? = null,
    val origin: String? = null,
    val clearKey: LiveTvClearKey? = null,
    val sourceLabel: String? = null,
    val format: String = "hls",
    val tvgId: String? = null
)

data class LiveTvSourcePreset(
    val id: String,
    val label: String,
    val description: String,
    val url: String
)

object LiveTvPresets {
    const val MULTI_FHD_URL = "preset://tamil-multi-fhd"
    const val FHD_ONLY_URL = "preset://tamil-full-hd"
    const val AMAZEYOURSELF_URL = "preset://amazeyourself-m3u"
    const val GMAX_URL = "preset://gmax-jiotv"
    const val REGIONAL_URL = "preset://tamil-regional-cable"

    val ALL = listOf(
        LiveTvSourcePreset(
            id = "tamil-multi-fhd",
            label = "All Tamil + Full HD (Multi-Source)",
            description = "Aggregated Tamil Live TV from Sun Network, Zee Network, Vijay TV, Ashoka Digital, SmartPlay, LiveBox, iptv-org, PiShow & Samsung TV Plus",
            url = MULTI_FHD_URL
        ),
        LiveTvSourcePreset(
            id = "gmax-jiotv",
            label = "Gmax-JioTV (Full Hub)",
            description = "Zero-login Live TV catalog (JioTV ClearKey DASH, FreeDish, Sports & Live Events) with Tamil & Other channels split",
            url = GMAX_URL
        ),
        LiveTvSourcePreset(
            id = "amazeyourself-m3u",
            label = "amazeyourself/m3u (Full Repo)",
            description = "Playlists from amazeyourself/m3u (Ashoka Digital, SmartPlay, Madurai IPTV, PiShow, Samsung TV Plus & LiveBox)",
            url = AMAZEYOURSELF_URL
        ),
        LiveTvSourcePreset(
            id = "tamil-full-hd",
            label = "Full HD & HD Only (1080p / 720p)",
            description = "High-bitrate 1080p Full HD, 4K & 720p HD Tamil live streams prioritized first",
            url = FHD_ONLY_URL
        ),
        LiveTvSourcePreset(
            id = "iptv-org-tamil",
            label = "iptv-org Tamil (GitHub)",
            description = "Open-source community Tamil live TV channels from iptv-org/iptv",
            url = "https://iptv-org.github.io/iptv/languages/tam.m3u"
        ),
        LiveTvSourcePreset(
            id = "tamil-regional-cable",
            label = "Tamil Local Cable & OTT",
            description = "Ashoka Digital, Madurai, Vinayaga, Jayam, LiveBox & South Tamil regional cable feeds",
            url = REGIONAL_URL
        )
    )

    fun normalizePlaylistUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return trimmed
        if (Regex("^https?://(?:www\\.)?github\\.com/amazeyourself/m3u(?:/(?:tree/main)?)?/?$", RegexOption.IGNORE_CASE).matches(trimmed)) {
            return AMAZEYOURSELF_URL
        }
        if (Regex("^https?://(?:www\\.)?github\\.com/purupc00-dev/Gmax-JioTV(?:/(?:tree/main)?)?/?$", RegexOption.IGNORE_CASE).matches(trimmed)) {
            return GMAX_URL
        }
        val blobMatch = Regex("^https?://(?:www\\.)?github\\.com/([^/]+)/([^/]+)/blob/([^/]+)/(.+)$", RegexOption.IGNORE_CASE)
            .matchEntire(trimmed)
        if (blobMatch != null) {
            val (_, owner, repo, branch, filePath) = blobMatch.groupValues
            return "https://raw.githubusercontent.com/$owner/$repo/$branch/$filePath"
        }
        return trimmed
    }
}
