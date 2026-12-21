package com.mxclone.player.movies

import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale

/**
 * Centralized, easy-to-update configuration for public torrent trackers,
 * balanced upload/peer settings, sequential piece priority ratios,
 * smart 1080p stream selection, and transfer speed formatting.
 */
object TorrentTrackersConfig {

    /** Active public UDP, WSS, and HTTPS fallback trackers (deduplicated on injection). */
    val PUBLIC_FALLBACK_TRACKERS: List<String> = listOf(
        // Public UDP Trackers
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://open.stealth.si:80/announce",
        "udp://tracker.torrent.eu.org:451/announce",
        "udp://exodus.desync.com:6969/announce",
        "udp://open.demonii.com:1337/announce",
        "udp://tracker.openbittorrent.com:80/announce",
        "udp://tracker.tiny-vps.com:6969/announce",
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
        // Public WebSocket (WSS) Trackers
        "wss://tracker.openwebtorrent.com",
        "wss://tracker.btorrent.xyz",
        "wss://tracker.fastcast.nz",
        "wss://tracker.webtorrent.dev",
        // Public HTTP/HTTPS Fallback Trackers
        "https://tracker.tamersunion.org:443/announce",
        "https://tracker.gbitt.info:443/announce",
        "http://tracker.openbittorrent.com:80/announce"
    )

    /** Balanced upload cap (~90 KB/s, within 75-100 KB/s) — never 0 to avoid peer choking. */
    const val MAX_UPLOAD_SPEED_BYTES_PER_SEC: Int = 90 * 1024

    /** Peer discovery & connection tuning. */
    const val MAX_CONNECTIONS: Int = 240
    const val MAX_DHT_PEERS: Int = 200

    /** Highest priority ratios: first 5% (head) + last 2% (tail moov/Cues) of the video file. */
    const val HEAD_PRIORITY_RATIO: Double = 0.05
    const val TAIL_PRIORITY_RATIO: Double = 0.02

    /** Pre-buffer target before starting playback (12s = 10-15s sweet spot for smooth 1080p). */
    const val PREBUFFER_MIN_DURATION_MS: Int = 12_000
    const val PREBUFFER_PREPARE_SIZE_BYTES: Long = 5L * 1024L * 1024L

    private val REMUX_REGEX = Regex(
        """\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b""",
        RegexOption.IGNORE_CASE
    )
    private val EFFICIENT_CODEC_REGEX = Regex(
        """\b(x265|hevc|h\.?265|10[\s-]?bit)\b""",
        RegexOption.IGNORE_CASE
    )
    private val STREAM_RIP_REGEX = Regex(
        """\b(web[\s._-]?dl|webrip|hdrip|dd\+?5\.1|aac|x264|avc)\b""",
        RegexOption.IGNORE_CASE
    )
    private val FULL_HD_1080P_REGEX = Regex("""\b1080p\b""", RegexOption.IGNORE_CASE)
    private val EP1_PACK_REGEX = Regex(
        """(?:s0*\d+\s*[-._ ]?\s*e0*1\b|(?:ep|episode)\s*\(?\s*0*1\b)""",
        RegexOption.IGNORE_CASE
    )
    private val SIZE_REGEX = Regex("""([\d.]+)\s*(GB|GIB|MB|MIB)""", RegexOption.IGNORE_CASE)

    fun is1080pQuality(qualityLabel: String?): Boolean {
        return !qualityLabel.isNullOrBlank() && FULL_HD_1080P_REGEX.containsMatchIn(qualityLabel)
    }

    fun cleanQualityBadge(qualityLabel: String?): String {
        val cleaned = qualityLabel.orEmpty()
            .replace(Regex("""\s*\[Torrent Link Fallback\]\s*""", RegexOption.IGNORE_CASE), "")
            .trim()
        if (is1080pQuality(cleaned)) return "1080p"
        return cleaned.ifBlank { "1080p" }
    }

    private fun isAllowedTrackerScheme(tracker: String): Boolean {
        val lower = tracker.lowercase(Locale.US)
        val validScheme = lower.startsWith("udp://") ||
            lower.startsWith("wss://") ||
            lower.startsWith("https://") ||
            lower.startsWith("http://")
        if (!validScheme) return false
        if (lower.contains("127.0.0.1") || lower.contains("localhost") || lower.contains("169.254.")) {
            return false
        }
        return true
    }

    private fun normalizeTrackerKey(tracker: String): String {
        return tracker.trim().trimEnd('/').lowercase(Locale.US)
    }

    /**
     * Parses any magnet URI or bare infoHash and appends active public UDP/WSS
     * fallback trackers while deduplicating existing trackers.
     */
    fun injectPublicTrackersIntoMagnet(
        rawMagnetOrHash: String,
        extraTrackers: List<String> = emptyList(),
        displayName: String? = null
    ): String {
        val trimmed = rawMagnetOrHash.trim()
        val seenKeys = HashSet<String>()
        val mergedTrackers = ArrayList<String>()

        fun addTracker(raw: String) {
            val cleaned = raw.removePrefix("tracker:").trim()
            if (cleaned.isEmpty() || !isAllowedTrackerScheme(cleaned)) return
            val key = normalizeTrackerKey(cleaned)
            if (seenKeys.add(key)) {
                mergedTrackers.add(cleaned)
            }
        }

        val preservedParams = ArrayList<Pair<String, String>>()
        var resolvedDn = displayName?.trim().orEmpty()

        if (trimmed.startsWith("magnet:?", ignoreCase = true)) {
            val query = trimmed.substringAfter('?', "")
            for (pair in query.split('&')) {
                if (pair.isBlank()) continue
                val eq = pair.indexOf('=')
                val rawKey = if (eq >= 0) pair.substring(0, eq) else pair
                val rawVal = if (eq >= 0) pair.substring(eq + 1) else ""
                val keyLower = rawKey.lowercase(Locale.US)
                val decodedVal = runCatching { URLDecoder.decode(rawVal, "UTF-8") }.getOrDefault(rawVal)
                when (keyLower) {
                    "tr" -> addTracker(decodedVal)
                    "dn" -> if (resolvedDn.isBlank() && decodedVal.isNotBlank()) resolvedDn = decodedVal
                    else -> preservedParams.add(rawKey to decodedVal)
                }
            }
        } else {
            preservedParams.add("xt" to "urn:btih:$trimmed")
        }

        extraTrackers.forEach { addTracker(it) }
        PUBLIC_FALLBACK_TRACKERS.forEach { addTracker(it) }

        val sb = StringBuilder("magnet:?")
        var first = true
        fun appendParam(k: String, v: String, encodeValue: Boolean = true) {
            if (!first) sb.append('&')
            first = false
            sb.append(k).append('=')
            sb.append(if (encodeValue) URLEncoder.encode(v, "UTF-8") else v)
        }

        for ((k, v) in preservedParams) {
            val isBtih = k.equals("xt", ignoreCase = true) && v.startsWith("urn:btih:", ignoreCase = true)
            appendParam(k, v, encodeValue = !isBtih)
        }
        if (resolvedDn.isNotBlank()) {
            appendParam("dn", resolvedDn, encodeValue = true)
        }
        for (tr in mergedTrackers) {
            appendParam("tr", tr, encodeValue = true)
        }
        return sb.toString()
    }

    fun parseStreamSizeGb(sizeLabel: String?): Double {
        if (sizeLabel.isNullOrBlank()) return 2.2
        val m = SIZE_REGEX.find(sizeLabel) ?: return 2.2
        val n = m.groupValues[1].toDoubleOrNull() ?: return 2.2
        return if (m.groupValues[2].startsWith("M", ignoreCase = true)) n / 1024.0 else n
    }

    enum class ContentPriorityCategory {
        MOVIE,
        DUBBED_SERIES,
        TAMIL_SERIES
    }

    /** Returns true when a stream originates from NetMirror Direct MP4 CDN. */
    fun isNetMirrorStream(stream: MovieStreamOption): Boolean {
        val src = "${stream.sourceAddon} ${stream.providerName}".lowercase(Locale.US)
        if (src.contains("netmirror")) return true
        val urls = "${stream.pendingResolveUrl.orEmpty()} ${stream.directUrl.orEmpty()}".lowercase(Locale.US)
        return urls.contains("netmirror.movie") ||
            urls.contains("aoneroom.com") ||
            urls.contains("hakunaymatata.com")
    }

    fun is1TamilMvStream(stream: MovieStreamOption): Boolean {
        val combined = "${stream.sourceAddon} ${stream.providerName} ${stream.pendingResolveUrl.orEmpty()}".lowercase(Locale.US)
        return combined.contains("1tamilmv")
    }

    fun isIsaiDubStream(stream: MovieStreamOption): Boolean {
        val src = "${stream.sourceAddon} ${stream.providerName}".lowercase(Locale.US)
        if (src.contains("isaidub")) return true
        val u = stream.pendingResolveUrl.orEmpty().lowercase(Locale.US)
        return u.contains("isaidub") || u.contains("isaiidub") || u.contains("dubpage") || u.contains("dubmv") || u.contains("uptodub")
    }

    fun isMoviesdaStream(stream: MovieStreamOption): Boolean {
        val src = "${stream.sourceAddon} ${stream.providerName}".lowercase(Locale.US)
        if (src.contains("moviesda")) return true
        val u = stream.pendingResolveUrl.orEmpty().lowercase(Locale.US)
        return u.contains("moviesda") || u.contains("moviespage") || u.contains("downloadpage")
    }

    fun prioritySourceLabel(stream: MovieStreamOption): String {
        return when {
            isNetMirrorStream(stream) -> "NetMirror"
            isIsaiDubStream(stream) -> "isaiDub"
            isMoviesdaStream(stream) -> "Moviesda"
            is1TamilMvStream(stream) -> "1TamilMV"
            else -> stream.providerName.ifBlank { stream.sourceAddon }
        }
    }

    /**
     * Source tier order:
     * - MOVIE: 1. NetMirror (5) -> 2. 1TamilMV Direct (4) -> 3. 1TamilMV Torrent (3) -> 4. isaiDub/Moviesda Direct (2) -> 5. Other Direct (1) -> 6. Torrents (0)
     * - DUBBED_SERIES: 1. NetMirror (6) -> 2. isaiDub Direct (5) -> 3. 1TamilMV Direct (4) -> 4. 1TamilMV Torrent (3) -> 5. isaiDub/Moviesda/Other -> Torrents
     * - TAMIL_SERIES: 1. NetMirror (6) -> 2. Moviesda Direct (5) -> 3. 1TamilMV Direct (4) -> 4. 1TamilMV Torrent (3) -> 5. Moviesda/isaiDub/Other -> Torrents
     */
    fun streamPriorityTier(
        stream: MovieStreamOption,
        category: ContentPriorityCategory = ContentPriorityCategory.MOVIE
    ): Int {
        val hasDirect = !stream.directUrl.isNullOrBlank() || !stream.pendingResolveUrl.isNullOrBlank()
        val isNm = isNetMirrorStream(stream)
        val isTmv = is1TamilMvStream(stream)
        val isIdb = isIsaiDubStream(stream)
        val isMda = isMoviesdaStream(stream)

        return when (category) {
            ContentPriorityCategory.DUBBED_SERIES -> when {
                isNm -> 6
                isIdb && hasDirect -> 5
                isTmv && hasDirect -> 4
                isTmv -> 3
                isIdb -> 2
                hasDirect -> 1
                else -> 0
            }
            ContentPriorityCategory.TAMIL_SERIES -> when {
                isNm -> 6
                isMda && hasDirect -> 5
                isTmv && hasDirect -> 4
                isTmv -> 3
                isMda -> 2
                hasDirect -> 1
                else -> 0
            }
            ContentPriorityCategory.MOVIE -> when {
                isNm -> 5
                isTmv && hasDirect -> 4
                isTmv -> 3
                (isIdb || isMda) && hasDirect -> 2
                hasDirect -> 1
                else -> 0
            }
        }
    }

    /**
     * Scores streams with category-aware source priority while keeping stream-friendly 1080p
     * (<= 3GB, x265/HEVC or compressed WEB-DL/HDRip) ahead of bloated 8GB+ REMUX files.
     */
    fun computeSmartStreamScore(
        qualityLabel: String,
        sizeLabel: String?,
        seeders: Int,
        isDirect: Boolean,
        titleText: String,
        isNetMirror: Boolean = false,
        category: ContentPriorityCategory = ContentPriorityCategory.MOVIE,
        is1TamilMv: Boolean = false,
        isIsaiDub: Boolean = false,
        isMoviesda: Boolean = false
    ): Int {
        val q = qualityLabel.uppercase(Locale.US)
        val is1080p = is1080pQuality(qualityLabel)
        val directQualityBonus = when {
            is1080p -> 520
            q == "720P" -> 320
            q == "4K" || q == "2160P" || q == "1440P" -> 240
            q == "HD" || q == "WEB-DL" -> 210
            else -> 120
        }
        if (isDirect && isNetMirror) {
            return 9500 + directQualityBonus
        }
        if (isDirect && category == ContentPriorityCategory.DUBBED_SERIES && isIsaiDub) {
            return 8200 + directQualityBonus
        }
        if (isDirect && category == ContentPriorityCategory.TAMIL_SERIES && isMoviesda) {
            return 8200 + directQualityBonus
        }
        if (isDirect && category == ContentPriorityCategory.MOVIE && is1TamilMv) {
            return 7600 + directQualityBonus
        }
        if (isDirect) {
            return 5000 + directQualityBonus
        }

        val sizeGb = parseStreamSizeGb(sizeLabel)
        val isRemux = REMUX_REGEX.containsMatchIn(titleText)
        val isEfficientHevc = EFFICIENT_CODEC_REGEX.containsMatchIn(titleText)
        val isStreamRip = STREAM_RIP_REGEX.containsMatchIn(titleText)

        var score = when {
            is1080p -> {
                var s = 520
                if (sizeGb <= 3.0 && !isRemux) {
                    s += 280
                    if (isEfficientHevc) s += 90
                    if (isStreamRip) s += 40
                } else if (sizeGb <= 5.0 && !isRemux) {
                    s += 120
                } else if (sizeGb >= 8.0 || isRemux) {
                    s -= 420
                }
                s
            }
            q == "720P" -> {
                var s = 360
                if (sizeGb <= 2.2 && !isRemux) s += 160
                else if (sizeGb <= 3.5 && !isRemux) s += 80
                if (isEfficientHevc) s += 40
                s
            }
            q == "HD" || q == "WEB-DL" -> 300 + if (sizeGb <= 3.0 && !isRemux) 120 else 0
            q == "4K" || q == "2160P" || q == "1440P" -> 170 - if (sizeGb >= 8.0 || isRemux) 320 else 0
            else -> 190
        }

        if (is1TamilMv) score += 480
        if (isRemux) score -= 260
        if (sizeGb >= 8.0) score -= minOf(260, ((sizeGb - 7.0) * 28.0).toInt())

        score += minOf(240, maxOf(0, seeders) * 5)
        if (seeders == 0) score -= 180
        return score
    }

    /**
     * Smart default stream selector for Play Video:
     * - MOVIE: 1. NetMirror (1080p -> 720p) -> 2. 1TamilMV -> 3. remaining.
     * - DUBBED_SERIES: 1. NetMirror -> 2. isaiDub -> 3. 1TamilMV -> remaining.
     * - TAMIL_SERIES: 1. NetMirror -> 2. Moviesda -> 3. 1TamilMV -> remaining.
     * When [lock1080p] is true, strictly only 1080p streams are eligible (returns null if none exist).
     */
    fun selectSmartDefaultStream(
        streams: List<MovieStreamOption>,
        preferTamil: Boolean = true,
        category: ContentPriorityCategory = ContentPriorityCategory.MOVIE,
        lock1080p: Boolean = false
    ): MovieStreamOption? {
        if (streams.isEmpty()) return null
        val tamilMatches = if (preferTamil) streams.filter { it.isTamilOrDual } else emptyList()
        val basePool = if (tamilMatches.isNotEmpty()) tamilMatches else streams
        val healthyPool = basePool.filter { !it.isTorrent || it.seeders > 0 }
        val rawWorkingPool = if (healthyPool.isNotEmpty()) healthyPool else basePool
        val workingPool = if (lock1080p) {
            rawWorkingPool.filter { is1080pQuality(it.qualityLabel) }
        } else {
            rawWorkingPool
        }
        if (workingPool.isEmpty()) return null

        fun pickBest(pool: List<MovieStreamOption>): MovieStreamOption? =
            pool.maxByOrNull { st ->
                computeSmartStreamScore(
                    qualityLabel = st.qualityLabel,
                    sizeLabel = st.sizeLabel,
                    seeders = st.seeders,
                    isDirect = !st.isTorrent,
                    titleText = "${st.displayTitle} ${st.title} ${st.filename.orEmpty()}",
                    isNetMirror = isNetMirrorStream(st),
                    category = category,
                    is1TamilMv = is1TamilMvStream(st),
                    isIsaiDub = isIsaiDubStream(st),
                    isMoviesda = isMoviesdaStream(st)
                )
            }

        fun pickPreferring1080Then720(pool: List<MovieStreamOption>): MovieStreamOption? {
            if (pool.isEmpty()) return null
            val p1080 = pool.filter { is1080pQuality(it.qualityLabel) }
            if (p1080.isNotEmpty()) return pickBest(p1080)
            if (lock1080p) return null
            val p720 = pool.filter { it.qualityLabel.equals("720p", ignoreCase = true) }
            if (p720.isNotEmpty()) return pickBest(p720)
            return pickBest(pool)
        }

        // #1 across all categories: NetMirror Direct
        val netMirrorPool = workingPool.filter {
            isNetMirrorStream(it) && (!it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank())
        }
        if (netMirrorPool.isNotEmpty()) {
            pickPreferring1080Then720(netMirrorPool)?.let { return it }
        }

        // #2 category-specific source
        when (category) {
            ContentPriorityCategory.DUBBED_SERIES -> {
                val idbPool = workingPool.filter {
                    isIsaiDubStream(it) && (!it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank())
                }
                if (idbPool.isNotEmpty()) pickPreferring1080Then720(idbPool)?.let { return it }
            }
            ContentPriorityCategory.TAMIL_SERIES -> {
                val mdaPool = workingPool.filter {
                    isMoviesdaStream(it) && (!it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank())
                }
                if (mdaPool.isNotEmpty()) pickPreferring1080Then720(mdaPool)?.let { return it }
            }
            ContentPriorityCategory.MOVIE -> Unit
        }

        // #2 for Movies / #3 for Series: 1TamilMV
        val tmvPool = workingPool.filter { is1TamilMvStream(it) }
        if (tmvPool.isNotEmpty()) {
            val tmvDirect = tmvPool.filter { !it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank() }
            if (tmvDirect.isNotEmpty()) pickPreferring1080Then720(tmvDirect)?.let { return it }
            pickPreferring1080Then720(tmvPool)?.let { return it }
        }

        val fullHd = workingPool.filter { is1080pQuality(it.qualityLabel) }
        if (fullHd.isNotEmpty()) return pickBest(fullHd)
        if (lock1080p) return null

        val hd720 = workingPool.filter { it.qualityLabel.equals("720p", ignoreCase = true) }
        if (hd720.isNotEmpty()) return pickBest(hd720)

        return pickBest(workingPool)
    }

    sealed class Strict1080pSeriesTarget {
        data class Episode(val ep: SeriesEpisodeOption) : Strict1080pSeriesTarget()
        data class Stream(val stream: MovieStreamOption) : Strict1080pSeriesTarget()
    }

    /**
     * Resolves a strict 1080p target for Series Play Video:
     * 1) Active season's first episode when it is 1080p.
     * 2) Otherwise a 1080p stream from [streams] (preferring Ep 1 / season packs in priority order).
     * 3) Null if no 1080p option is available.
     */
    fun selectStrict1080pSeriesTarget(
        episodes: List<SeriesEpisodeOption>,
        streams: List<MovieStreamOption>,
        preferTamil: Boolean = true,
        category: ContentPriorityCategory = ContentPriorityCategory.TAMIL_SERIES
    ): Strict1080pSeriesTarget? {
        val firstEp = episodes.firstOrNull()
        if (firstEp != null && is1080pQuality(firstEp.qualityLabel)) {
            return Strict1080pSeriesTarget.Episode(firstEp)
        }

        val strict1080Streams = streams.filter { is1080pQuality(it.qualityLabel) }
        if (strict1080Streams.isNotEmpty()) {
            val targetSeason = firstEp?.season ?: 1
            val ep1PackMatches = strict1080Streams.filter { st ->
                val txt = "${st.displayTitle} ${st.title} ${st.filename.orEmpty()}"
                val hasEp1 = EP1_PACK_REGEX.containsMatchIn(txt)
                val matchesSeason = if (targetSeason == 1) {
                    !Regex("""\bS0*[2-9]\d*\b""", RegexOption.IGNORE_CASE).containsMatchIn(txt)
                } else {
                    Regex("""\bS0*$targetSeason\b""", RegexOption.IGNORE_CASE).containsMatchIn(txt)
                }
                hasEp1 && matchesSeason
            }
            val poolToPick = if (ep1PackMatches.isNotEmpty()) ep1PackMatches else strict1080Streams
            val picked = selectSmartDefaultStream(
                streams = poolToPick,
                preferTamil = preferTamil,
                category = category,
                lock1080p = true
            )
            if (picked != null) {
                return Strict1080pSeriesTarget.Stream(picked)
            }
        }
        return null
    }

    /** Formats bytes/sec into clean KB/s or MB/s text for the buffering overlay. */
    fun formatTransferSpeed(bytesPerSec: Float): String {
        val safe = if (bytesPerSec.isFinite() && bytesPerSec > 0f) bytesPerSec.toDouble() else 0.0
        val mbPerSec = safe / (1024.0 * 1024.0)
        return if (mbPerSec >= 1.0) {
            String.format(Locale.US, "%.2f MB/s", mbPerSec)
        } else {
            "${(safe / 1024.0).toLong()} KB/s"
        }
    }
}
