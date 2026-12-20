package com.mxclone.player.movies

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

data class MovieCatalogDescriptor(
    val id: String,
    val name: String,
    val sourceBaseUrl: String
)

data class MovieCatalogItem(
    val id: String,
    val name: String,
    val posterUrl: String?,
    val backgroundUrl: String?,
    val releaseYear: String?,
    val description: String?,
    val imdbRating: String? = null,
    val genres: List<String> = emptyList(),
    val runtime: String? = null,
    val catalogSource: String = "1TamilMV",
    val imdbId: String? = null,
    val topicUrl: String? = null,
    val qualityBadge: String? = null,
    val audioBadge: String? = null,
    val isMultiAudio: Boolean = false,
    val hasTamilAudio: Boolean = true,
    val isSeries: Boolean = false,
    val progressPercent: Int = 0,
    val resumePositionMs: Long = 0L,
    val durationMs: Long = 0L
)

data class MovieCategorySection(
    val id: String,
    val title: String,
    val subtitle: String? = null,
    val sourceTag: String = "MediaFusion",
    val movies: List<MovieCatalogItem>,
    val isContinueWatching: Boolean = false
)

data class MovieAudioLanguageOption(
    val language: String,
    val detailPath: String,
    val downloadInfoUrl: String,
    val label: String = language
) {
    fun toJsonObject(): JSONObject {
        return JSONObject().apply {
            put("language", language)
            put("detailPath", detailPath)
            put("downloadInfoUrl", downloadInfoUrl)
            put("label", label)
        }
    }

    companion object {
        fun fromJsonArray(arr: JSONArray?): List<MovieAudioLanguageOption> {
            if (arr == null) return emptyList()
            val out = ArrayList<MovieAudioLanguageOption>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val lang = o.optString("language", "").trim()
                val dp = o.optString("detailPath", "").trim()
                val dl = o.optString("downloadInfoUrl", "").trim()
                if (lang.isEmpty() || dl.isEmpty()) continue
                val lbl = o.optString("label", lang).trim().ifEmpty { lang }
                out.add(
                    MovieAudioLanguageOption(
                        language = lang,
                        detailPath = dp,
                        downloadInfoUrl = dl,
                        label = lbl
                    )
                )
            }
            return out
        }
    }
}

data class MovieStreamOption(
    val id: String,
    val title: String,
    val displayTitle: String,
    val sourceAddon: String,
    val providerName: String,
    val qualityLabel: String,
    val qualityRank: Int,
    val audioLabel: String,
    val audioLanguages: List<String> = emptyList(),
    val isTamilOrDual: Boolean,
    val isPureTamil: Boolean = false,
    val isMultiAudio: Boolean = false,
    val sizeLabel: String?,
    val seeders: Int,
    val directUrl: String?,
    val infoHash: String?,
    val fileIdx: Int?,
    val filename: String?,
    val userAgent: String?,
    val referer: String?,
    val sourcesTrackers: List<String> = emptyList(),
    val fastPlayScore: Int = 0,
    val isFastRecommended: Boolean = false,
    val attachmentUrl: String? = null,
    val topicPageUrl: String? = null,
    val pendingResolveUrl: String? = null,
    val needsResolve: Boolean = false,
    val audioTrackOptions: List<MovieAudioLanguageOption> = emptyList()
) {
    val isTorrent: Boolean
        get() = !infoHash.isNullOrBlank() && directUrl.isNullOrBlank() && pendingResolveUrl.isNullOrBlank()

    fun toPlaybackCandidate(): MoviePlaybackCandidate {
        return MoviePlaybackCandidate(
            id = id,
            displayTitle = displayTitle,
            qualityLabel = qualityLabel,
            audioLabel = audioLabel,
            sizeLabel = sizeLabel,
            sourceAddon = sourceAddon,
            seeders = seeders,
            directUrl = directUrl?.takeIf { it.isNotBlank() },
            magnetUri = buildMagnetUri()?.takeIf { it.isNotBlank() },
            infoHash = infoHash?.takeIf { it.isNotBlank() },
            fileIdx = fileIdx ?: -1,
            userAgent = userAgent?.takeIf { it.isNotBlank() },
            referer = referer?.takeIf { it.isNotBlank() },
            attachmentUrl = attachmentUrl?.takeIf { it.isNotBlank() },
            topicPageUrl = topicPageUrl?.takeIf { it.isNotBlank() },
            pendingResolveUrl = pendingResolveUrl?.takeIf { it.isNotBlank() },
            audioTrackOptions = audioTrackOptions
        )
    }

    fun buildMagnetUri(): String? {
        val hash = infoHash?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return TorrentTrackersConfig.injectPublicTrackersIntoMagnet(
            rawMagnetOrHash = hash,
            extraTrackers = sourcesTrackers,
            displayName = filename ?: displayTitle
        )
    }

    companion object {
        internal val DEFAULT_PUBLIC_TRACKERS: List<String>
            get() = TorrentTrackersConfig.PUBLIC_FALLBACK_TRACKERS
    }
}

data class MoviesHomeResult(
    val sections: List<MovieCategorySection>,
    val activeSourceSummary: String,
    val usedFallbackOnly: Boolean = false,
    val tamilmvActiveMirror: String? = null,
    val tamilmvSignature: String? = null,
    val tamilmvSyncedAt: Long = 0L
)

data class TamilMvLiveBundle(
    val tamil: List<MovieCatalogItem>,
    val hollywood: List<MovieCatalogItem>,
    val dubbed: List<MovieCatalogItem>,
    val sections: List<MovieCategorySection>,
    val signature: String,
    val syncedAt: Long,
    val mirrorUsed: String? = null
)

data class MovieTrailerItem(
    val id: String,
    val ytId: String,
    val title: String,
    val thumbnailUrl: String,
    val duration: String? = null,
    val type: String = "Trailer",
    val watchUrl: String,
    val isTamilTagged: Boolean = false
)

data class SeriesEpisodeOption(
    val id: String,
    val season: Int,
    val episode: Int,
    val label: String,
    val title: String,
    val filename: String,
    val sizeLabel: String?,
    val sizeBytes: Long,
    val qualityLabel: String,
    val audioLabel: String,
    val infoHash: String,
    val fileIdx: Int,
    val sourcesTrackers: List<String> = emptyList(),
    val resolveOnPlay: Boolean = false,
    val pendingResolveUrl: String? = null,
    val referer: String? = null,
    val sourceAddon: String? = null,
    val audioTrackOptions: List<MovieAudioLanguageOption> = emptyList()
) {
    fun toStreamOption(): MovieStreamOption {
        val qRank = when (qualityLabel.uppercase()) {
            "4K" -> 500
            "1440P" -> 420
            "1080P" -> 350
            "HD" -> 280
            "720P" -> 220
            "576P" -> 160
            else -> 120
        }
        val effectiveAddon = sourceAddon?.takeIf { it.isNotBlank() } ?: "1TamilMV"
        val effectiveProvider = if (sourceAddon.isNullOrBlank()) "1TamilMV Episode" else effectiveAddon
        val langs = if (audioTrackOptions.isNotEmpty()) {
            audioTrackOptions.map { it.language }.distinct()
        } else {
            audioLabel.split("+", "·").map { it.trim() }.filter { it.isNotEmpty() && !it.equals("Multi", ignoreCase = true) }
        }
        val hasPending = !pendingResolveUrl.isNullOrBlank()
        val score = when {
            effectiveAddon.contains("NetMirror", ignoreCase = true) -> if (hasPending) 8150 else 5900
            effectiveAddon.contains("1TamilMV", ignoreCase = true) -> if (hasPending) 6150 else 360
            hasPending -> 5450
            else -> 360
        }
        return MovieStreamOption(
            id = id,
            title = filename,
            displayTitle = "$label · $title",
            sourceAddon = effectiveAddon,
            providerName = effectiveProvider,
            qualityLabel = qualityLabel,
            qualityRank = qRank,
            audioLabel = audioLabel,
            audioLanguages = langs.ifEmpty { listOf("Tamil") },
            isTamilOrDual = true,
            isPureTamil = langs.size <= 1 && !audioLabel.contains("+") && !audioLabel.contains("Multi", ignoreCase = true),
            isMultiAudio = langs.size > 1 || audioLabel.contains("+") || audioLabel.contains("Multi", ignoreCase = true),
            sizeLabel = sizeLabel,
            seeders = 25,
            directUrl = null,
            infoHash = infoHash.takeIf { it.isNotBlank() },
            fileIdx = fileIdx,
            filename = filename,
            userAgent = null,
            referer = referer,
            sourcesTrackers = sourcesTrackers,
            fastPlayScore = score,
            isFastRecommended = true,
            pendingResolveUrl = pendingResolveUrl,
            needsResolve = hasPending,
            audioTrackOptions = audioTrackOptions
        )
    }
}

data class SeriesEpisodesResult(
    val seriesId: String,
    val requestedQuality: String,
    val selectedQuality: String,
    val usedFallbackQuality: Boolean,
    val fallbackMessage: String? = null,
    val availableQualities: List<String> = emptyList(),
    val seasons: List<Int> = emptyList(),
    val episodes: List<SeriesEpisodeOption> = emptyList()
)

data class MoviePlaybackCandidate(
    val id: String,
    val displayTitle: String,
    val qualityLabel: String = "HD",
    val audioLabel: String = "Tamil",
    val sizeLabel: String? = null,
    val sourceAddon: String = "Stream",
    val seeders: Int = 0,
    val directUrl: String? = null,
    val magnetUri: String? = null,
    val infoHash: String? = null,
    val fileIdx: Int = -1,
    val userAgent: String? = null,
    val referer: String? = null,
    val attachmentUrl: String? = null,
    val topicPageUrl: String? = null,
    val pendingResolveUrl: String? = null,
    val audioTrackOptions: List<MovieAudioLanguageOption> = emptyList()
) {
    val isPlayable: Boolean
        get() = !directUrl.isNullOrBlank() ||
            !pendingResolveUrl.isNullOrBlank() ||
            !magnetUri.isNullOrBlank() ||
            !infoHash.isNullOrBlank()

    fun shortLabel(): String {
        return buildString {
            append(qualityLabel.ifBlank { "HD" })
            if (audioLabel.isNotBlank()) append(" · $audioLabel")
            if (!sizeLabel.isNullOrBlank()) append(" · $sizeLabel")
            if (directUrl != null) {
                append(" · Direct")
            } else if (!pendingResolveUrl.isNullOrBlank()) {
                append(" · Direct MP4")
            } else if (seeders > 0) {
                append(" · $seeders seeds")
            }
            if (sourceAddon.isNotBlank()) append(" · $sourceAddon")
        }
    }

    fun toJsonObject(): JSONObject {
        return JSONObject().apply {
            put("id", id)
            put("displayTitle", displayTitle)
            put("qualityLabel", qualityLabel)
            put("audioLabel", audioLabel)
            if (sizeLabel != null) put("sizeLabel", sizeLabel)
            put("sourceAddon", sourceAddon)
            put("seeders", seeders)
            if (directUrl != null) put("directUrl", directUrl)
            if (magnetUri != null) put("magnetUri", magnetUri)
            if (infoHash != null) put("infoHash", infoHash)
            put("fileIdx", fileIdx)
            if (userAgent != null) put("userAgent", userAgent)
            if (referer != null) put("referer", referer)
            if (attachmentUrl != null) put("attachmentUrl", attachmentUrl)
            if (topicPageUrl != null) put("topicPageUrl", topicPageUrl)
            if (pendingResolveUrl != null) put("pendingResolveUrl", pendingResolveUrl)
            if (audioTrackOptions.isNotEmpty()) {
                val arr = JSONArray()
                for (opt in audioTrackOptions) arr.put(opt.toJsonObject())
                put("audioTrackOptions", arr)
            }
        }
    }

    companion object {
        fun toJsonArrayString(candidates: List<MoviePlaybackCandidate>): String {
            val arr = JSONArray()
            for (c in candidates) {
                if (c.isPlayable) arr.put(c.toJsonObject())
            }
            return arr.toString()
        }

        fun fromJsonArrayString(raw: String?): List<MoviePlaybackCandidate> {
            if (raw.isNullOrBlank()) return emptyList()
            return try {
                val arr = JSONArray(raw)
                val out = ArrayList<MoviePlaybackCandidate>(arr.length())
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val cand = MoviePlaybackCandidate(
                        id = o.optString("id", "src_$i"),
                        displayTitle = o.optString("displayTitle", "Stream #${i + 1}"),
                        qualityLabel = o.optString("qualityLabel", "HD"),
                        audioLabel = o.optString("audioLabel", "Tamil"),
                        sizeLabel = o.optString("sizeLabel", "").takeIf { it.isNotBlank() },
                        sourceAddon = o.optString("sourceAddon", "Stream"),
                        seeders = o.optInt("seeders", 0),
                        directUrl = o.optString("directUrl", "").takeIf { it.isNotBlank() },
                        magnetUri = o.optString("magnetUri", "").takeIf { it.isNotBlank() },
                        infoHash = o.optString("infoHash", "").takeIf { it.isNotBlank() },
                        fileIdx = o.optInt("fileIdx", -1),
                        userAgent = o.optString("userAgent", "").takeIf { it.isNotBlank() },
                        referer = o.optString("referer", "").takeIf { it.isNotBlank() },
                        attachmentUrl = o.optString("attachmentUrl", "").takeIf { it.isNotBlank() },
                        topicPageUrl = o.optString("topicPageUrl", "").takeIf { it.isNotBlank() },
                        pendingResolveUrl = o.optString("pendingResolveUrl", "").takeIf { it.isNotBlank() },
                        audioTrackOptions = MovieAudioLanguageOption.fromJsonArray(o.optJSONArray("audioTrackOptions"))
                    )
                    if (cand.isPlayable) out.add(cand)
                }
                out
            } catch (_: Throwable) {
                emptyList()
            }
        }
    }
}

