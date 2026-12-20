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
    private val SIZE_REGEX = Regex("""([\d.]+)\s*(GB|GIB|MB|MIB)""", RegexOption.IGNORE_CASE)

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

    /** Returns true when a stream originates from NetMirror Direct MP4 CDN. */
    fun isNetMirrorStream(stream: MovieStreamOption): Boolean {
        val src = "${stream.sourceAddon} ${stream.providerName}".lowercase(Locale.US)
        if (src.contains("netmirror")) return true
        val urls = "${stream.pendingResolveUrl.orEmpty()} ${stream.directUrl.orEmpty()}".lowercase(Locale.US)
        return urls.contains("netmirror.movie") ||
            urls.contains("aoneroom.com") ||
            urls.contains("hakunaymatata.com")
    }

    /**
     * Scores streams to prioritize NetMirror Direct 1080p first, then NetMirror 720p/other,
     * then other direct sources, then stream-friendly 1080p (<= 3GB, x265/HEVC or compressed WEB-DL/HDRip)
     * over huge 8GB+ raw REMUX files, while keeping 720p as the clean automatic fallback.
     */
    fun computeSmartStreamScore(
        qualityLabel: String,
        sizeLabel: String?,
        seeders: Int,
        isDirect: Boolean,
        titleText: String,
        isNetMirror: Boolean = false
    ): Int {
        val q = qualityLabel.uppercase(Locale.US)
        val directQualityBonus = when (q) {
            "1080P" -> 520
            "720P" -> 320
            "4K", "2160P", "1440P" -> 240
            "HD", "WEB-DL" -> 210
            else -> 120
        }
        if (isDirect && isNetMirror) {
            return 8000 + directQualityBonus
        }
        if (isDirect) {
            return 5000 + directQualityBonus
        }

        val sizeGb = parseStreamSizeGb(sizeLabel)
        val isRemux = REMUX_REGEX.containsMatchIn(titleText)
        val isEfficientHevc = EFFICIENT_CODEC_REGEX.containsMatchIn(titleText)
        val isStreamRip = STREAM_RIP_REGEX.containsMatchIn(titleText)

        var score = when (q) {
            "1080P" -> {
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
            "720P" -> {
                var s = 360
                if (sizeGb <= 2.2 && !isRemux) s += 160
                else if (sizeGb <= 3.5 && !isRemux) s += 80
                if (isEfficientHevc) s += 40
                s
            }
            "HD", "WEB-DL" -> 300 + if (sizeGb <= 3.0 && !isRemux) 120 else 0
            "4K", "2160P", "1440P" -> 170 - if (sizeGb >= 8.0 || isRemux) 320 else 0
            else -> 190
        }

        if (isRemux) score -= 260
        if (sizeGb >= 8.0) score -= minOf(260, ((sizeGb - 7.0) * 28.0).toInt())

        score += minOf(240, maxOf(0, seeders) * 5)
        if (seeders == 0) score -= 180
        return score
    }

    /**
     * Smart default quality selector:
     * 1. NetMirror Direct 1080p (default Play button target), then NetMirror 720p / other NetMirror.
     * 2. Fallback: best stream-friendly 1080p (<=3GB / x265 / direct over 8GB+ remux).
     * 3. Automatic fallback to best 720p when no 1080p stream is present.
     * 4. Highest-scoring stream otherwise.
     */
    fun selectSmartDefaultStream(
        streams: List<MovieStreamOption>,
        preferTamil: Boolean = true
    ): MovieStreamOption? {
        if (streams.isEmpty()) return null
        val tamilMatches = if (preferTamil) streams.filter { it.isTamilOrDual } else emptyList()
        val basePool = if (tamilMatches.isNotEmpty()) tamilMatches else streams
        val healthyPool = basePool.filter { !it.isTorrent || it.seeders > 0 }
        val workingPool = if (healthyPool.isNotEmpty()) healthyPool else basePool

        fun pickBest(pool: List<MovieStreamOption>): MovieStreamOption? =
            pool.maxByOrNull { st ->
                computeSmartStreamScore(
                    qualityLabel = st.qualityLabel,
                    sizeLabel = st.sizeLabel,
                    seeders = st.seeders,
                    isDirect = !st.isTorrent,
                    titleText = "${st.displayTitle} ${st.title} ${st.filename.orEmpty()}",
                    isNetMirror = isNetMirrorStream(st)
                )
            }

        // Tier 0 (Default Play): NetMirror 1080p first, then NetMirror 720p / other NetMirror
        val netMirrorPool = workingPool.filter {
            isNetMirrorStream(it) && (!it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank())
        }
        if (netMirrorPool.isNotEmpty()) {
            val nm1080 = netMirrorPool.filter { it.qualityLabel.equals("1080p", ignoreCase = true) }
            if (nm1080.isNotEmpty()) return pickBest(nm1080)
            val nm720 = netMirrorPool.filter { it.qualityLabel.equals("720p", ignoreCase = true) }
            if (nm720.isNotEmpty()) return pickBest(nm720)
            return pickBest(netMirrorPool)
        }

        val fullHd = workingPool.filter { it.qualityLabel.equals("1080p", ignoreCase = true) }
        if (fullHd.isNotEmpty()) return pickBest(fullHd)

        val hd720 = workingPool.filter { it.qualityLabel.equals("720p", ignoreCase = true) }
        if (hd720.isNotEmpty()) return pickBest(hd720)

        return pickBest(workingPool)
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
