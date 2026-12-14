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
    val topicPageUrl: String? = null
) {
    val isTorrent: Boolean
        get() = !infoHash.isNullOrBlank() && directUrl.isNullOrBlank()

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
            topicPageUrl = topicPageUrl?.takeIf { it.isNotBlank() }
        )
    }

    fun buildMagnetUri(): String? {
        val hash = infoHash?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (hash.startsWith("magnet:", ignoreCase = true)) {
            return hash
        }
        val dn = URLEncoder.encode(filename ?: displayTitle, "UTF-8")
        val allTrackers = LinkedHashSet<String>().apply {
            sourcesTrackers.forEach { raw ->
                val cleaned = raw.removePrefix("tracker:").trim()
                if (cleaned.startsWith("udp://") ||
                    cleaned.startsWith("http://") ||
                    cleaned.startsWith("https://") ||
                    cleaned.startsWith("wss://")
                ) {
                    add(cleaned)
                }
            }
            addAll(DEFAULT_PUBLIC_TRACKERS)
        }
        val sb = StringBuilder("magnet:?xt=urn:btih:")
            .append(hash)
            .append("&dn=")
            .append(dn)
        for (tr in allTrackers) {
            sb.append("&tr=").append(URLEncoder.encode(tr, "UTF-8"))
        }
        return sb.toString()
    }

    companion object {
        internal val DEFAULT_PUBLIC_TRACKERS = listOf(
            "udp://tracker.opentrackr.org:1337/announce",
            "udp://open.stealth.si:80/announce",
            "udp://tracker.torrent.eu.org:451/announce",
            "udp://exodus.desync.com:6969/announce",
            "udp://tracker.tiny-vps.com:6969/announce",
            "udp://open.demonii.com:1337/announce",
            "udp://tracker.openbittorrent.com:80/announce",
            "http://tracker.openbittorrent.com:80/announce",
            "udp://tracker.moeking.me:6969/announce",
            "udp://explodie.org:6969/announce",
            "udp://tracker1.bt.moack.co.kr:80/announce",
            "udp://tracker.theoks.net:6969/announce",
            "udp://uploads.android.com:6969/announce",
            "udp://tracker.dump.cl:6969/announce",
            "udp://tracker.dler.org:6969/announce",
            "udp://p4p.arenabg.com:1337/announce",
            "udp://9.rarbg.com:2810/announce",
            "udp://tracker.bittor.pw:1337/announce",
            "udp://movies.zsw.ca:6969/announce",
            "udp://tracker.tryhackx.org:6969/announce",
            "https://tracker.tamersunion.org:443/announce",
            "https://tracker.gbitt.info:443/announce",
            "wss://tracker.openwebtorrent.com",
            "wss://tracker.btorrent.xyz"
        )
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
    val resolveOnPlay: Boolean = false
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
        return MovieStreamOption(
            id = id,
            title = filename,
            displayTitle = "$label · $title",
            sourceAddon = "1TamilMV",
            providerName = "1TamilMV Episode",
            qualityLabel = qualityLabel,
            qualityRank = qRank,
            audioLabel = audioLabel,
            audioLanguages = audioLabel.split("+").map { it.trim() }.filter { it.isNotEmpty() },
            isTamilOrDual = true,
            isPureTamil = !audioLabel.contains("+"),
            isMultiAudio = audioLabel.contains("+"),
            sizeLabel = sizeLabel,
            seeders = 25,
            directUrl = null,
            infoHash = infoHash,
            fileIdx = fileIdx,
            filename = filename,
            userAgent = null,
            referer = null,
            sourcesTrackers = sourcesTrackers,
            fastPlayScore = 360,
            isFastRecommended = true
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
    val topicPageUrl: String? = null
) {
    val isPlayable: Boolean
        get() = !directUrl.isNullOrBlank() || !magnetUri.isNullOrBlank() || !infoHash.isNullOrBlank()

    fun shortLabel(): String {
        return buildString {
            append(qualityLabel.ifBlank { "HD" })
            if (audioLabel.isNotBlank()) append(" · $audioLabel")
            if (!sizeLabel.isNullOrBlank()) append(" · $sizeLabel")
            if (directUrl != null) {
                append(" · Direct")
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
                        topicPageUrl = o.optString("topicPageUrl", "").takeIf { it.isNotBlank() }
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

