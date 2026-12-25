package com.mxstudio.player.model

import kotlinx.serialization.Serializable

@Serializable
data class MovieTrailerItem(
    val id: String,
    val ytId: String,
    val title: String,
    val thumbnailUrl: String,
    val duration: String? = null,
    val type: String = "Trailer",
    val embedUrl: String = "",
    val watchUrl: String = "",
    val quality: String? = null
)

@Serializable
enum class MovieContentCategory(val wireValue: String, val label: String) {
    TAMIL_MOVIE("tamil_movie", "Tamil Movies"),
    TAMIL_SERIES("tamil_series", "Tamil Series"),
    DUBBED_MOVIE("dubbed_movie", "Dubbed Movies"),
    DUBBED_SERIES("dubbed_series", "Dubbed Series");

    companion object {
        fun fromWire(v: String?): MovieContentCategory? = when (v?.lowercase()) {
            "tamil_movie", "tm" -> TAMIL_MOVIE
            "tamil_series", "ts" -> TAMIL_SERIES
            "dubbed_movie", "dm" -> DUBBED_MOVIE
            "dubbed_series", "ds" -> DUBBED_SERIES
            else -> null
        }
    }
}

@Serializable
data class MovieCatalogItem(
    val id: String,
    val imdbId: String? = null,
    val imdbUrl: String? = null,
    val topicUrl: String? = null,
    val name: String,
    val posterUrl: String? = null,
    val backgroundUrl: String? = null,
    val releaseYear: String? = null,
    val description: String? = null,
    val imdbRating: String? = null,
    val genres: List<String> = emptyList(),
    val runtime: String? = null,
    val catalogSource: String = "Tamil Movies",
    val qualityBadge: String? = null,
    val audioBadge: String? = null,
    val isMultiAudio: Boolean = false,
    val hasTamilAudio: Boolean = true,
    val isSeries: Boolean = false,
    val isDubbed: Boolean = false,
    val isDailyRelease: Boolean = false,
    val contentCategory: String? = null,
    val addedAt: Long = 0L,
    val progressPercent: Int = 0,
    val resumeSec: Double = 0.0,
    val durationSec: Int = 0,
    val primaryTrailerYtId: String? = null
)

data class MovieCategorySection(
    val id: String,
    val title: String,
    val subtitle: String? = null,
    val sourceTag: String? = null,
    val movies: List<MovieCatalogItem>,
    val isContinueWatching: Boolean = false
)

data class DatabaseStats(
    val total: Int = 0,
    val tamilMovies: Int = 0,
    val tamilSeries: Int = 0,
    val dubbedMovies: Int = 0,
    val dubbedSeries: Int = 0,
    val dailyReleases: Int = 0,
    val yearMin: Int = 1980,
    val yearMax: Int = 2026,
    val lastDailySyncAt: Long = 0L
)

@Serializable
data class MovieStreamOption(
    val id: String,
    val title: String,
    val displayTitle: String,
    val sourceAddon: String,
    val providerName: String,
    val qualityLabel: String = "HD",
    val qualityRank: Int = 720,
    val audioLabel: String = "Tamil",
    val audioLanguages: List<String> = listOf("Tamil"),
    val isTamilOrDual: Boolean = true,
    val isPureTamil: Boolean = true,
    val isMultiAudio: Boolean = false,
    val sizeLabel: String? = null,
    val seeders: Int = 0,
    val directUrl: String? = null,
    val infoHash: String? = null,
    val fileIdx: Int? = null,
    val filename: String? = null,
    val userAgent: String? = null,
    val referer: String? = null,
    val pendingResolveUrl: String? = null,
    val needsResolve: Boolean = false,
    val isGoogleDrive: Boolean = false,
    val isMultiHopAdLink: Boolean = false,
    val sourceHops: List<String> = emptyList(),
    val blockedByCaptcha: Boolean = false,
    val fallbackOpenUrl: String? = null
)

data class SeriesEpisodeOption(
    val id: String,
    val season: Int,
    val episode: Int,
    val label: String,
    val episodeTitle: String? = null,
    val sizeLabel: String? = null,
    val qualityLabel: String,
    val audioLabel: String,
    val stream: MovieStreamOption
)

data class MirrorStatusItem(
    val source: String,
    val label: String,
    val role: String,
    val origin: String,
    val defaultOrigin: String,
    val via: String,
    val verifiedAt: Long,
    val configured: Boolean
)

@Serializable
data class ScraperSourceEntry(
    val name: String = "",
    val url: String = "",
    val itemSelector: String = "",
    val titleSelector: String = "",
    val linkSelector: String = "",
    val thumbnailSelector: String = ""
)

@Serializable
data class ScraperConfigPayload(
    val name: String = "MX Studio Media Scraper",
    val timeoutMs: Int = 15000,
    val maxRetries: Int = 3,
    val userAgent: String = "",
    val defaultReferer: String = "",
    val sources: List<ScraperSourceEntry> = emptyList(),
    val qualityLinkSelector: String = "",
    val fallbackVideoSelector: String = "",
    val allowedExtensions: List<String> = listOf(".mp4", ".mkv", ".webm", ".mov", ".ts", ".m4v", ".avi", ".m3u8")
)
