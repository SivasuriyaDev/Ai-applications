package com.mxclone.player.movies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URI
import java.net.URL
import java.net.URLDecoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

object IsaiDubDirectResolver {
    const val ISAIDUB_ENTRY_URL = "https://www.isaiidub.net/"
    const val DEFAULT_ISAIDUB_MIRROR = "https://isaidubmovies.com"

    private const val MIRROR_CACHE_TTL_MS = 30L * 60L * 1000L
    private const val SEARCH_CACHE_TTL_MS = 10L * 60L * 1000L
    private const val MAX_HTML_CHARS = 750_000

    private val ISAIDUB_HOST_REGEX =
        Regex("""(?:^|\.)(?:isaiidub(?:movies|hd|web|tv|app|mirror\d*|\d*)|isaidub(?:movies|hd|web|tv|app|mirror\d*|\d*)|dubpage|dubmv|dubshare|uptodub)\.[a-z0-9-]+$""", RegexOption.IGNORE_CASE)
    private val VIDEO_EXT_REGEX =
        Regex("""\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)""", RegexOption.IGNORE_CASE)
    private val RESOLUTION_REGEX =
        Regex("""\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
    private val DIMENSION_REGEX = Regex("""\b\d{3,4}x(\d{3,4})\b""", RegexOption.IGNORE_CASE)
    private val SIZE_REGEX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
    private val ANCHOR_REGEX =
        Regex("""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
    private val TAG_REGEX = Regex("""<[^>]+>""")
    private val WHITESPACE_REGEX = Regex("""\s+""")
    private val YEAR_REGEX = Regex("""\b(19\d{2}|20\d{2})\b""")
    private val INDEX_YEAR_REGEX = Regex("""\b(201[89]|202[0-9])\b""")
    private val DOWNLOAD_PAGE_REGEX = Regex("""/download/page/(\d+)""", RegexOption.IGNORE_CASE)
    private val DOWNLOAD_FILE_REGEX = Regex("""/download/file/\d+""", RegexOption.IGNORE_CASE)
    private val DOWNLOAD_VIEW_REGEX = Regex("""/download/view/\d+""", RegexOption.IGNORE_CASE)
    private val DOWNLOAD_PHP_REGEX = Regex("""download\.php\?url=""", RegexOption.IGNORE_CASE)
    private val R2_OR_DUBSHARE_REGEX = Regex("""r2\.cloudflarestorage\.com|dubshare\.one""", RegexOption.IGNORE_CASE)
    private val IGNORED_COLLECTION_REGEX =
        Regex("""tamil-dubbed-movies-(?:collections|download)|hollywood-movies-in-english""", RegexOption.IGNORE_CASE)
    private val NAV_SKIP_LABEL_REGEX =
        Regex("""^(home|contact us|dmca|dmca policy|telegram update page)$""", RegexOption.IGNORE_CASE)
    private val SEASON_LINK_REGEX = Regex("""\b(?:season|s)\s*0*\d{1,2}\b""", RegexOption.IGNORE_CASE)
    private val EPISODE_LINK_REGEX = Regex("""\b(?:episode|epi|ep)\s*0*\d{1,3}\b""", RegexOption.IGNORE_CASE)
    private val QUALITY_LINK_REGEX =
        Regex("""\b(original|hd|hdrip|web-dl|bluray|dvdrip)\b""", RegexOption.IGNORE_CASE)
    private val SERIES_HINT_REGEX = Regex("""web[\s._-]*series""", RegexOption.IGNORE_CASE)
    private val SEASON_HINT_REGEX = Regex("""\bseason[\s._-]*0?\d{1,2}\b""", RegexOption.IGNORE_CASE)
    private val SAMPLE_REGEX = Regex("""\bsample\b""", RegexOption.IGNORE_CASE)
    private val ORIGINAL_REGEX = Regex("""\boriginal\b""", RegexOption.IGNORE_CASE)
    private val DOWNLOAD_SERVER_REGEX = Regex("""download\s*server""", RegexOption.IGNORE_CASE)

    private val ALLOWED_SOURCE_OR_HINT_REGEX =
        Regex("""\b(hollywood|dubbed|marvel|multi[\s._-]*audio|dual[\s._-]*audio|isaidub)\b""", RegexOption.IGNORE_CASE)
    private val FOREIGN_OR_REGIONAL_LANG_REGEX = Regex(
        """\b(english|eng|hindi|hin|telugu|tel|malayalam|mal|kannada|kan|korean|kor|japanese|jap|spanish|french|chinese|mandarin|german|italian|russian|turkish|thai|indonesian|arabic|persian|usa|united states|uk|united kingdom|south korea|japan|france|spain|germany|china)\b""",
        RegexOption.IGNORE_CASE
    )
    private val NATIVE_TAMIL_SOURCE_REGEX = Regex(
        """^(?:moviesda(?:\s*·\s*tamil\s*web\s*series)?|1tamilmv\s*·\s*(?:tamil|predvd|tamil\s*web\s*series)|tamil\s*hd|new\s*tamil|classic\s*tamil|tamil\s*web\s*series|mediafusion\s*·\s*(?:latest\s*tamil\s*hd|tamil\s*new\s*releases|classic\s*tamil\s*hits|tamil\s*web\s*series))$""",
        RegexOption.IGNORE_CASE
    )

    fun isEligibleForIsaiDub(
        isSeries: Boolean,
        movieId: String = "",
        catalogSource: String = "",
        title: String = "",
        description: String = "",
        language: String = "",
        country: String = ""
    ): Boolean {
        val idClean = movieId.trim()
        if (idClean.startsWith("mda:")) return false
        if (idClean.startsWith("idb:")) return true

        val src = catalogSource.trim()
        val ttl = title.trim()
        val dsc = description.trim()
        val lng = language.trim()
        val cty = country.trim()

        if (NATIVE_TAMIL_SOURCE_REGEX.containsMatchIn(src)) {
            return false
        }
        if (ALLOWED_SOURCE_OR_HINT_REGEX.containsMatchIn(src) ||
            ALLOWED_SOURCE_OR_HINT_REGEX.containsMatchIn(ttl) ||
            ALLOWED_SOURCE_OR_HINT_REGEX.containsMatchIn(dsc)
        ) {
            return true
        }
        if (FOREIGN_OR_REGIONAL_LANG_REGEX.containsMatchIn(lng) ||
            FOREIGN_OR_REGIONAL_LANG_REGEX.containsMatchIn(cty) ||
            FOREIGN_OR_REGIONAL_LANG_REGEX.containsMatchIn(ttl) ||
            FOREIGN_OR_REGIONAL_LANG_REGEX.containsMatchIn(dsc)
        ) {
            return true
        }
        if (Regex("""\btamil\b""", RegexOption.IGNORE_CASE).containsMatchIn(lng)) {
            return false
        }
        if (src.contains("global", ignoreCase = true)) {
            return true
        }
        return false
    }

    data class IsaiDubListingItem(
        val url: String,
        val title: String,
        val year: String?,
        val isSeries: Boolean
    )

    data class IsaiDubDirectLinkCandidate(
        val downloadPageUrl: String,
        val title: String,
        val qualityLabel: String,
        val sizeLabel: String?,
        val season: Int?,
        val episode: Int?,
        val sourcePageUrl: String,
        val isSeries: Boolean,
        val priorityScore: Int
    )

    data class IsaiDubChildPage(
        val url: String,
        val label: String,
        val qualityLabel: String?,
        val season: Int?,
        val episode: Int?,
        val priorityScore: Int
    )

    data class IsaiDubDetailPageLinks(
        val downloadLinks: List<IsaiDubDirectLinkCandidate>,
        val childPages: List<IsaiDubChildPage>
    )

    data class IsaiDubResolveResult(
        val ok: Boolean,
        val finalUrl: String? = null,
        val filename: String? = null,
        val sizeLabel: String? = null,
        val contentType: String? = null,
        val referer: String? = null,
        val userAgent: String? = null,
        val hops: List<String> = emptyList(),
        val error: String? = null
    )

    private data class HtmlFetchResult(
        val ok: Boolean,
        val status: Int,
        val finalUrl: String,
        val html: String
    )

    data class IsaiDubSeriesEntry(
        val id: String,
        val slug: String,
        val url: String,
        val title: String,
        val year: String? = null
    )

    private const val SERIES_CATALOG_CACHE_TTL_MS = 20L * 60L * 1000L
    private const val SERIES_EPISODES_CACHE_TTL_MS = 15L * 60L * 1000L

    @Volatile
    private var cachedMirrorOrigin: Pair<String, Long>? = null
    @Volatile
    private var cachedSeriesCatalog: Pair<List<IsaiDubSeriesEntry>, Long>? = null
    private val searchCache = ConcurrentHashMap<String, Pair<List<IsaiDubDirectLinkCandidate>, Long>>()
    private val seriesEpisodesCache = ConcurrentHashMap<String, Pair<SeriesEpisodesResult, Long>>()

    private val noRedirectClient: OkHttpClient by lazy {
        MoviesNetworkClient.okHttpClient.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .writeTimeout(6, TimeUnit.SECONDS)
            .build()
    }

    fun isIsaiDubRelatedUrl(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        return try {
            val uri = URI(rawUrl.trim())
            val scheme = uri.scheme?.lowercase(Locale.US)
            if (scheme != "http" && scheme != "https") return false
            val host = uri.host?.lowercase(Locale.US) ?: return false
            ISAIDUB_HOST_REGEX.containsMatchIn(host)
        } catch (_: Exception) {
            false
        }
    }

    fun normalizeQualityLabel(text: String): String {
        if (Regex("""\b(?:1920x1080|full[\s._-]*hd|fhd)\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)) return "1080p"
        if (Regex("""\b1280x720\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)) return "720p"
        val m = RESOLUTION_REGEX.find(text)?.groupValues?.get(1)?.uppercase(Locale.US) ?: return "HD"
        return when (m) {
            "2160P", "4K" -> "4K"
            "1440P" -> "1440p"
            "1080P" -> "1080p"
            "720P" -> "720p"
            "576P" -> "576p"
            "480P" -> "480p"
            "360P" -> "360p"
            else -> "HD"
        }
    }

    private fun qualityRankForCompare(q: String): Int {
        return when (q.lowercase(Locale.US)) {
            "1080p" -> 5
            "4k", "1440p" -> 4
            "720p" -> 3
            "hd" -> 2
            "576p", "480p" -> 1
            else -> 0
        }
    }

    fun shouldReplaceIsaiDubEpisode(
        prev: IsaiDubDirectLinkCandidate?,
        candidate: IsaiDubDirectLinkCandidate,
        requestedQuality: String = "1080p"
    ): Boolean {
        if (prev == null) return true
        val prevIsReq = prev.qualityLabel.equals(requestedQuality, ignoreCase = true)
        val nextIsReq = candidate.qualityLabel.equals(requestedQuality, ignoreCase = true)
        if (nextIsReq != prevIsReq) return nextIsReq

        val prevRank = qualityRankForCompare(prev.qualityLabel)
        val nextRank = qualityRankForCompare(candidate.qualityLabel)
        if (nextRank != prevRank) return nextRank > prevRank

        return candidate.priorityScore > prev.priorityScore
    }

    private fun qualityScore(q: String): Int {
        return when (q) {
            "1080p" -> 340
            "720p" -> 240
            "HD" -> 160
            "4K" -> 130
            "480p" -> 100
            "360p" -> 70
            else -> 120
        }
    }

    fun parseSeasonEpisodeFromText(text: String): Pair<Int?, Int?> {
        val seasonMatch =
            Regex("""\b(?:season|s)\s*0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
                ?: Regex("""[-_\s]season[-_\s]0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
        val epMatch =
            Regex("""\b(?:episode|epi|ep|e)\s*0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
                ?: Regex("""\bs0*\d{1,2}\s*e0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
        val season = seasonMatch?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it > 0 }
        val episode = epMatch?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it > 0 }
        return season to episode
    }

    private fun normalizeTitleForMatch(rawTitle: String): String {
        return rawTitle.lowercase(Locale.US)
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\[(?:[^\]]*)\]"""), " ")
            .replace(Regex("""\b(?:tamil|telugu|hindi|malayalam|kannada|english|dubbed|movie|web|series|hd|hdrip|dvdrip|bluray|original|1080p|720p|480p|360p|4k|2160p)\b"""), " ")
            .replace(Regex("""['’]"""), "")
            .replace(Regex("""[^a-z0-9]+"""), " ")
            .trim()
            .replace(WHITESPACE_REGEX, " ")
    }

    fun slugifyIsaiDubTitle(rawTitle: String): String {
        val cleaned = normalizeTitleForMatch(rawTitle)
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .trim()
            .replace(WHITESPACE_REGEX, "-")
            .trim('-')
        if (cleaned.isNotEmpty()) return cleaned
        return rawTitle.lowercase(Locale.US)
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""[^a-z0-9]+"""), "-")
            .trim('-')
    }

    fun buildIsaiDubSlugCandidates(
        origin: String,
        title: String,
        year: String? = null,
        isSeries: Boolean = false,
        season: Int? = null
    ): List<String> {
        val baseOrigin = origin.removeSuffix("/")
        val slug = slugifyIsaiDubTitle(title)
        if (slug.length < 2) return emptyList()
        val altSlug = title.lowercase(Locale.US)
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""['’]"""), "-")
            .replace(Regex("""[^a-z0-9]+"""), "-")
            .trim('-')

        val slugs = listOf(slug, altSlug).filter { it.length >= 2 }.distinct()
        val cleanYear = year?.let { YEAR_REGEX.find(it)?.groupValues?.get(1) }
        val validSeason = season?.takeIf { it > 0 }
        val seasonTags = if (validSeason != null) {
            listOf(validSeason.toString().padStart(2, '0'), validSeason.toString()).distinct()
        } else {
            emptyList()
        }

        val out = LinkedHashSet<String>()
        for (s in slugs) {
            val seasonSuffixes = ArrayList<String>()
            if (isSeries && seasonTags.isNotEmpty()) {
                for (st in seasonTags) {
                    seasonSuffixes.add("$s-season-$st-tamil-dubbed-movie")
                    if (cleanYear != null) {
                        seasonSuffixes.add("$s-$cleanYear-season-$st-tamil-dubbed-movie")
                    }
                    seasonSuffixes.add("$s-season-$st-tamil-dubbed-web-series")
                    if (cleanYear != null) {
                        seasonSuffixes.add("$s-$cleanYear-season-$st-tamil-dubbed-web-series")
                    }
                }
            }
            val suffixes = if (isSeries) {
                buildList {
                    if (cleanYear != null) add("$s-$cleanYear-tamil-dubbed-web-series")
                    addAll(seasonSuffixes)
                    add("$s-tamil-dubbed-web-series")
                    if (cleanYear != null) add("$s-$cleanYear-tamil-dubbed-movie")
                    add("$s-tamil-dubbed-movie")
                }
            } else {
                buildList {
                    if (cleanYear != null) add("$s-$cleanYear-tamil-dubbed-movie")
                    add("$s-tamil-dubbed-movie")
                    if (cleanYear != null) add("$s-$cleanYear-tamil-dubbed-web-series")
                    add("$s-tamil-dubbed-web-series")
                    if (cleanYear != null) add("$s-$cleanYear-english-movie")
                }
            }
            for (suf in suffixes) {
                out.add("$baseOrigin/movie/$suf/")
            }
        }
        return out.toList()
    }

    fun scoreIsaiDubTitleMatch(
        targetTitle: String,
        targetYear: String?,
        candidateTitle: String,
        candidateUrl: String,
        isSeries: Boolean? = null
    ): Int {
        val normTarget = normalizeTitleForMatch(targetTitle)
        val urlSlug = candidateUrl
            .replace(Regex(""".*/movie/""", RegexOption.IGNORE_CASE), "")
            .removeSuffix("/")
            .replace(Regex("""-tamil-dubbed-(?:movie|web-series)$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""-english-movie$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""-season-0?\d{1,2}$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""-(?:19|20)\d{2}$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""-season-0?\d{1,2}$""", RegexOption.IGNORE_CASE), "")
            .replace('-', ' ')
        val cleanedCandTitle = candidateTitle
            .replace(Regex("""\(\s*season\s*0*\d{1,2}\s*\)""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""\bseason\s*0*\d{1,2}\b""", RegexOption.IGNORE_CASE), " ")
        val normCandTitle = normalizeTitleForMatch(cleanedCandTitle)
        val normCandSlug = normalizeTitleForMatch(urlSlug)
        val normCand = normCandTitle.ifEmpty { normCandSlug }
        if (normTarget.isEmpty() || normCand.isEmpty()) return 0

        var score = 0
        if (normTarget == normCandTitle || normTarget == normCandSlug) {
            score += 1000
        } else {
            val targetTokens = normTarget.split(' ').filter { it.length >= 2 }
            val candTokens = normCand.split(' ').filter { it.length >= 2 }
            if (targetTokens.isEmpty() || candTokens.isEmpty()) {
                if (normCand.contains(normTarget) || normTarget.contains(normCand)) {
                    score += 560
                }
            } else {
                val uniqueTarget = targetTokens.toSet()
                val uniqueCand = candTokens.toSet()
                val overlap = uniqueTarget.count { uniqueCand.contains(it) }
                val recall = overlap.toDouble() / uniqueTarget.size.toDouble()
                val precision = overlap.toDouble() / uniqueCand.size.toDouble()
                score += when {
                    recall == 1.0 && precision >= 0.75 -> 880
                    recall == 1.0 && precision >= 0.5 -> 700
                    recall >= 0.8 && precision >= 0.6 -> 620
                    normCand.startsWith(normTarget) && precision >= 0.5 -> 540
                    else -> kotlin.math.round(recall * 280.0).toInt()
                }
            }
        }

        val candIsSeries =
            SERIES_HINT_REGEX.containsMatchIn(candidateUrl) ||
                SERIES_HINT_REGEX.containsMatchIn(candidateTitle) ||
                SEASON_HINT_REGEX.containsMatchIn("$candidateUrl $candidateTitle")

        val targetYr = targetYear?.let { YEAR_REGEX.find(it)?.groupValues?.get(1)?.toIntOrNull() }
        val candYr =
            Regex("""\((19\d{2}|20\d{2})\)""").find(candidateTitle)?.groupValues?.get(1)?.toIntOrNull()
                ?: Regex("""-(19\d{2}|20\d{2})-""").find(candidateUrl)?.groupValues?.get(1)?.toIntOrNull()
        if (targetYr != null && candYr != null) {
            val diff = kotlin.math.abs(targetYr - candYr)
            score += when {
                diff == 0 -> 320
                diff == 1 -> 80
                isSeries == true || candIsSeries -> -40
                else -> -500
            }
        }

        if (isSeries != null) {
            score += if (isSeries == candIsSeries) 90 else -120
        }
        return score
    }

    fun extractIsaiDubMirrorOriginFromHtml(html: String, entryUrl: String = ISAIDUB_ENTRY_URL): String {
        val counts = HashMap<String, Int>()
        for (m in ANCHOR_REGEX.findAll(html)) {
            val rawHref = decodeHtmlEntities(m.groupValues[1]).trim()
            if (!rawHref.startsWith("http://", ignoreCase = true) &&
                !rawHref.startsWith("https://", ignoreCase = true)
            ) continue
            val parsed = rawHref.toHttpUrlOrNull() ?: continue
            if (!MoviesNetworkClient.isSafePublicHttpUrl(rawHref)) continue
            val host = parsed.host.lowercase(Locale.US)
            if (!host.contains("isaidub") && !host.contains("isaiidub")) continue
            val pathLower = parsed.encodedPath.lowercase(Locale.US)
            if (
                pathLower.contains("recent-updates") ||
                pathLower.contains("tamil-atoz-dubbed-movies") ||
                pathLower.contains("tamil-dubbed-web-series") ||
                Regex("""tamil-20\d{2}-dubbed-movies""").containsMatchIn(pathLower) ||
                pathLower.contains("tamil-dubbed-hollywood-movies")
            ) {
                val origin = buildOrigin(parsed)
                counts[origin] = (counts[origin] ?: 0) + 1
            }
        }
        if (counts.isNotEmpty()) {
            return counts.entries.maxByOrNull { it.value }?.key ?: DEFAULT_ISAIDUB_MIRROR
        }
        return entryUrl.toHttpUrlOrNull()?.let { buildOrigin(it) } ?: DEFAULT_ISAIDUB_MIRROR
    }

    fun extractIsaiDubListingItemsFromHtml(html: String, baseUrl: String): List<IsaiDubListingItem> {
        val seen = HashSet<String>()
        val out = ArrayList<IsaiDubListingItem>()
        for (m in ANCHOR_REGEX.findAll(html)) {
            val rawHref = decodeHtmlEntities(m.groupValues[1]).trim()
            if (rawHref.isEmpty() || rawHref.startsWith("#") ||
                rawHref.startsWith("javascript:", ignoreCase = true)
            ) continue
            val absUrl = resolveAbsoluteUrl(baseUrl, rawHref) ?: continue
            if (!MoviesNetworkClient.isSafePublicHttpUrl(absUrl)) continue
            val lowerUrl = absUrl.lowercase(Locale.US)
            if (!lowerUrl.contains("/movie/")) continue
            if (IGNORED_COLLECTION_REGEX.containsMatchIn(lowerUrl)) continue
            if (!seen.add(absUrl)) continue

            val rawText = stripHtml(m.groupValues[2])
            if (rawText.length < 2) continue
            val cleanedTitle = rawText
                .replace(Regex("""\s*\[(?:Download|Watch|360p|720p|1080p)[^\]]*\]""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*\(Original HD\).*$""", RegexOption.IGNORE_CASE), "")
                .trim()
                .ifEmpty { rawText }
            val yr = YEAR_REGEX.find(cleanedTitle)?.groupValues?.get(1)
                ?: Regex("""-(19\d{2}|20\d{2})-""").find(lowerUrl)?.groupValues?.get(1)
            val isSeries = SERIES_HINT_REGEX.containsMatchIn(lowerUrl) ||
                SERIES_HINT_REGEX.containsMatchIn(rawText) ||
                SEASON_HINT_REGEX.containsMatchIn(cleanedTitle)
            out.add(
                IsaiDubListingItem(
                    url = absUrl,
                    title = cleanedTitle,
                    year = yr,
                    isSeries = isSeries
                )
            )
        }
        return out
    }

    fun parseIsaiDubDetailPageLinks(
        html: String,
        pageUrl: String,
        isSeries: Boolean = false,
        targetSeason: Int? = null,
        targetEpisode: Int? = null
    ): IsaiDubDetailPageLinks {
        val downloadLinks = ArrayList<IsaiDubDirectLinkCandidate>()
        val childPages = ArrayList<IsaiDubChildPage>()
        val seenDownloads = HashSet<String>()
        val seenChildren = HashSet<String>()
        val pageLower = pageUrl.lowercase(Locale.US)
        val pageQuality = if (RESOLUTION_REGEX.containsMatchIn(pageLower)) {
            normalizeQualityLabel(pageLower)
        } else {
            null
        }
        val (pageSeason, pageEpisode) = parseSeasonEpisodeFromText(pageLower)

        for (m in ANCHOR_REGEX.findAll(html)) {
            val rawHref = decodeHtmlEntities(m.groupValues[1]).trim()
            if (rawHref.isEmpty() || rawHref.startsWith("#") ||
                rawHref.startsWith("javascript:", ignoreCase = true)
            ) continue
            val absUrl = resolveAbsoluteUrl(pageUrl, rawHref) ?: continue
            if (absUrl == pageUrl || !MoviesNetworkClient.isSafePublicHttpUrl(absUrl)) continue
            val lowerAbs = absUrl.lowercase(Locale.US)
            val label = stripHtml(m.groupValues[2])
            if (label.isEmpty() || NAV_SKIP_LABEL_REGEX.matches(label)) continue

            if (DOWNLOAD_PAGE_REGEX.containsMatchIn(lowerAbs)) {
                if (!seenDownloads.add(absUrl)) continue
                val combined = "$label $pageUrl"
                val q = when {
                    RESOLUTION_REGEX.containsMatchIn(label) -> normalizeQualityLabel(label)
                    pageQuality != null -> pageQuality
                    else -> normalizeQualityLabel(combined)
                }
                val sizeLabel = SIZE_REGEX.find(label)?.groupValues?.get(1)?.uppercase(Locale.US)
                val (parsedS, parsedE) = parseSeasonEpisodeFromText(combined)
                val season = parsedS ?: pageSeason
                val episode = parsedE ?: pageEpisode

                var priorityScore = qualityScore(q)
                if (SAMPLE_REGEX.containsMatchIn(label)) priorityScore -= 400
                if (targetSeason != null) {
                    if (season == targetSeason) priorityScore += 220
                    else if (season != null && season != targetSeason) priorityScore -= 500
                }
                if (targetEpisode != null) {
                    if (episode == targetEpisode) priorityScore += 380
                    else if (episode != null && episode != targetEpisode) priorityScore -= 500
                }

                val cleanLabel = label.replace(Regex("""^isaiDub\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "").trim()
                    .ifEmpty { label }
                downloadLinks.add(
                    IsaiDubDirectLinkCandidate(
                        downloadPageUrl = absUrl,
                        title = cleanLabel,
                        qualityLabel = q,
                        sizeLabel = sizeLabel,
                        season = season,
                        episode = episode,
                        sourcePageUrl = pageUrl,
                        isSeries = isSeries || season != null || episode != null || pageLower.contains("web-series"),
                        priorityScore = priorityScore
                    )
                )
                continue
            }

            val isPagination = Regex("""[?&](?:get-page|page)=\d+""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAbs)
            if (lowerAbs.contains("/movie/") || isPagination) {
                if (IGNORED_COLLECTION_REGEX.containsMatchIn(lowerAbs)) continue
                if (!seenChildren.add(absUrl)) continue
                val combined = "$label $lowerAbs"
                val isSeasonLink = SEASON_LINK_REGEX.containsMatchIn(combined)
                val isEpisodeLink = EPISODE_LINK_REGEX.containsMatchIn(combined)
                val isDimensionLink = DIMENSION_REGEX.containsMatchIn(combined)
                val isQualityLink =
                    RESOLUTION_REGEX.containsMatchIn(combined) ||
                        Regex("""\b(?:1920x1080|full[\s._-]*hd|fhd)\b""", RegexOption.IGNORE_CASE).containsMatchIn(combined) ||
                        isDimensionLink ||
                        QUALITY_LINK_REGEX.containsMatchIn(combined)
                if (!isPagination && !isSeasonLink && !isEpisodeLink && !isQualityLink) continue

                val dimHeight = DIMENSION_REGEX.find(combined)?.groupValues?.get(1)
                val q = when {
                    RESOLUTION_REGEX.containsMatchIn(combined) ||
                        Regex("""\b(?:1920x1080|full[\s._-]*hd|fhd)\b""", RegexOption.IGNORE_CASE).containsMatchIn(combined) ->
                        normalizeQualityLabel(combined)
                    dimHeight != null -> normalizeQualityLabel("${dimHeight}p")
                    else -> pageQuality
                }
                val parsedSe = parseSeasonEpisodeFromText(combined)
                val season = parsedSe.first ?: pageSeason
                val episode = parsedSe.second ?: pageEpisode

                var priorityScore = if (isPagination) 380 else 100
                if (q != null) priorityScore += qualityScore(q)
                if (q == "1080p") priorityScore += 320
                if (ORIGINAL_REGEX.containsMatchIn(combined)) priorityScore += 280
                if (isSeasonLink) {
                    priorityScore += when {
                        targetSeason != null && season == targetSeason -> 420
                        targetSeason != null && season != null && season != targetSeason -> -600
                        else -> 240
                    }
                }
                if (isEpisodeLink) {
                    priorityScore += when {
                        targetEpisode != null && episode == targetEpisode -> 500
                        targetEpisode != null && episode != null && episode != targetEpisode -> -600
                        else -> 180
                    }
                }
                childPages.add(
                    IsaiDubChildPage(
                        url = absUrl,
                        label = label,
                        qualityLabel = q,
                        season = season,
                        episode = episode,
                        priorityScore = priorityScore
                    )
                )
            }
        }

        downloadLinks.sortByDescending { it.priorityScore }
        childPages.sortByDescending { it.priorityScore }
        return IsaiDubDetailPageLinks(downloadLinks = downloadLinks, childPages = childPages)
    }

    suspend fun discoverIsaiDubMirrorOrigin(
        timeoutMs: Long = 5_500L,
        skipCache: Boolean = false
    ): String = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        if (!skipCache) {
            cachedMirrorOrigin?.let { (origin, at) ->
                if (now - at < MIRROR_CACHE_TTL_MS) return@withContext origin
            }
        }
        val entryRes = fetchHtmlWithGuards(ISAIDUB_ENTRY_URL, referer = null, timeoutMs = timeoutMs)
        if (entryRes.ok && entryRes.html.isNotEmpty()) {
            val discovered = extractIsaiDubMirrorOriginFromHtml(entryRes.html, entryRes.finalUrl)
            if (MoviesNetworkClient.isSafePublicHttpUrl(discovered)) {
                cachedMirrorOrigin = discovered to System.currentTimeMillis()
                return@withContext discovered
            }
        }
        DEFAULT_ISAIDUB_MIRROR
    }

    suspend fun searchIsaiDubDirectLinks(
        title: String,
        year: String? = null,
        isSeries: Boolean = false,
        season: Int? = null,
        episode: Int? = null,
        maxResults: Int = 10,
        timeoutMs: Long = 9_000L,
        skipCache: Boolean = false
    ): List<IsaiDubDirectLinkCandidate> = withContext(Dispatchers.IO) {
        val rawTitle = title.trim()
        if (rawTitle.length < 2) return@withContext emptyList()

        val cacheKey = "${normalizeTitleForMatch(rawTitle)}|${year.orEmpty()}|${if (isSeries) "s" else "m"}|${season ?: ""}|${episode ?: ""}"
        if (!skipCache) {
            searchCache[cacheKey]?.let { (items, at) ->
                if (System.currentTimeMillis() - at < SEARCH_CACHE_TTL_MS) {
                    return@withContext items
                }
            }
        }

        val deadline = System.currentTimeMillis() + timeoutMs
        val mirrorOrigin = discoverIsaiDubMirrorOrigin(
            timeoutMs = (deadline - System.currentTimeMillis()).coerceIn(1_500L, 3_500L),
            skipCache = skipCache
        )

        val slugUrls = buildIsaiDubSlugCandidates(
            origin = mirrorOrigin,
            title = rawTitle,
            year = year,
            isSeries = isSeries,
            season = season
        )

        val indexUrls = LinkedHashSet<String>()
        indexUrls.add("$mirrorOrigin/recent-updates/")
        if (isSeries) {
            indexUrls.add("$mirrorOrigin/tamil-dubbed-web-series/")
            indexUrls.add("$mirrorOrigin/tamil-dubbed-web-series/?get-page=2")
            indexUrls.add("$mirrorOrigin/tamil-dubbed-web-series/?get-page=3")
        }
        year?.let { INDEX_YEAR_REGEX.find(it)?.groupValues?.get(1) }?.let { cleanYr ->
            indexUrls.add("$mirrorOrigin/tamil-$cleanYr-dubbed-movies/")
        }
        val firstLetter = normalizeTitleForMatch(rawTitle).firstOrNull()
        if (firstLetter != null && firstLetter in 'a'..'z') {
            indexUrls.add("$mirrorOrigin/tamil-atoz-dubbed-movies/$firstLetter")
        }

        data class MatchedPage(
            val url: String,
            val html: String?,
            val score: Int,
            val isSeries: Boolean
        )

        val matchedPages = ConcurrentHashMap<String, MatchedPage>()
        val probeLimit = if (isSeries) 12 else 6
        val probeTargets = slugUrls.take(probeLimit)

        coroutineScope {
            val probeJobs = probeTargets.map { targetUrl ->
                async {
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 600L) return@async
                    val res = fetchHtmlWithGuards(
                        url = targetUrl,
                        referer = "$mirrorOrigin/",
                        timeoutMs = remaining.coerceAtMost(3_800L)
                    )
                    if (res.ok && (res.html.contains("/movie/") || res.html.contains("/download/page/"))) {
                        val score = scoreIsaiDubTitleMatch(
                            targetTitle = rawTitle,
                            targetYear = year,
                            candidateTitle = rawTitle,
                            candidateUrl = res.finalUrl,
                            isSeries = isSeries
                        ).coerceAtLeast(900)
                        matchedPages[res.finalUrl] = MatchedPage(
                            url = res.finalUrl,
                            html = res.html,
                            score = score,
                            isSeries = isSeries || SERIES_HINT_REGEX.containsMatchIn(res.finalUrl)
                        )
                    }
                }
            }

            val indexJobs = indexUrls.map { idxUrl ->
                async {
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 600L) return@async
                    val res = fetchHtmlWithGuards(
                        url = idxUrl,
                        referer = "$mirrorOrigin/",
                        timeoutMs = remaining.coerceAtMost(3_800L)
                    )
                    if (!res.ok || res.html.isEmpty()) return@async
                    val listings = extractIsaiDubListingItemsFromHtml(res.html, res.finalUrl)
                    for (item in listings) {
                        val score = scoreIsaiDubTitleMatch(
                            targetTitle = rawTitle,
                            targetYear = year,
                            candidateTitle = item.title,
                            candidateUrl = item.url,
                            isSeries = isSeries
                        )
                        if (score >= 520) {
                            synchronized(matchedPages) {
                                val prev = matchedPages[item.url]
                                if (prev == null || score > prev.score) {
                                    matchedPages[item.url] = MatchedPage(item.url, prev?.html, score, item.isSeries)
                                }
                            }
                        }
                    }
                }
            }

            (probeJobs + indexJobs).awaitAll()
        }

        val topPages = matchedPages.values
            .sortedByDescending { it.score }
            .take(2)
        if (topPages.isEmpty()) return@withContext emptyList()

        val collected = LinkedHashMap<String, IsaiDubDirectLinkCandidate>()
        val visited = HashSet<String>()
        val fullSeriesCrawl = isSeries && episode == null
        var pageBudget = when {
            fullSeriesCrawl -> 56
            isSeries -> 20
            else -> 10
        }

        for (root in topPages) {
            data class Node(val url: String, val html: String?, val depth: Int, val seasonHint: Int? = null, val priority: Int = 1000)
            val queue = ArrayList<Node>()
            queue.add(Node(root.url, root.html, 0, null, 1000))
            val maxDepth = if (root.isSeries) 5 else 3

            while (queue.isNotEmpty() && pageBudget > 0 && System.currentTimeMillis() < deadline - 400L) {
                queue.sortByDescending { it.priority }
                val node = queue.removeAt(0)
                if (!visited.add(node.url)) continue

                val pageHtml = if (node.html != null) {
                    node.html
                } else {
                    pageBudget--
                    val remaining = (deadline - System.currentTimeMillis()).coerceIn(800L, 3_500L)
                    val res = fetchHtmlWithGuards(
                        url = node.url,
                        referer = "$mirrorOrigin/",
                        timeoutMs = remaining
                    )
                    if (!res.ok || res.html.isEmpty()) continue
                    res.html
                }

                val parsed = parseIsaiDubDetailPageLinks(
                    html = pageHtml,
                    pageUrl = node.url,
                    isSeries = root.isSeries,
                    targetSeason = season,
                    targetEpisode = episode
                )

                for (dl in parsed.downloadLinks) {
                    val effSeason = dl.season ?: node.seasonHint
                    val normalizedDl = if (effSeason != null && dl.season != effSeason) {
                        dl.copy(season = effSeason)
                    } else dl
                    if (season != null && normalizedDl.season != null && normalizedDl.season != season) continue
                    if (episode != null && normalizedDl.episode != null && normalizedDl.episode != episode) continue
                    if (!collected.containsKey(normalizedDl.downloadPageUrl)) {
                        collected[normalizedDl.downloadPageUrl] = normalizedDl
                    }
                }

                if (node.depth < maxDepth) {
                    val maxChildren = if (fullSeriesCrawl) 36 else if (root.isSeries) 8 else 4
                    val nextChildren = parsed.childPages
                        .filter { child ->
                            val effSeason = child.season ?: node.seasonHint
                            if (season != null && effSeason != null && effSeason != season) return@filter false
                            if (episode != null && child.episode != null && child.episode != episode) return@filter false
                            !visited.contains(child.url)
                        }
                        .take(maxChildren)
                    for (child in nextChildren) {
                        queue.add(Node(child.url, null, node.depth + 1, child.season ?: node.seasonHint, child.priorityScore))
                    }
                }
            }
        }

        val finalResults = collected.values
            .sortedByDescending { it.priorityScore }
            .take(maxResults)

        if (finalResults.isNotEmpty()) {
            if (searchCache.size > 200) searchCache.clear()
            searchCache[cacheKey] = finalResults to System.currentTimeMillis()
        }
        finalResults
    }

    /**
     * Unwraps an isaiDub download chain:
     *   isaidub.green/download/page/<id>/
     *     -> dubpage.xyz/download/view/<id>
     *     -> dubmv.xyz/download/file/<id>
     *     -> dub.uptodub.ch / download.isaidub.dad/download.php?url=...
     *     -> 302 Location: https://<bucket>.r2.cloudflarestorage.com/...mp4?X-Amz-...
     * Preserves ALL query parameters (including AWS4 R2 signatures).
     */
    suspend fun resolveIsaiDubDownloadUrl(
        initialUrl: String,
        referer: String? = null,
        maxHops: Int = 8,
        timeoutMs: Long = 18_000L
    ): IsaiDubResolveResult = withContext(Dispatchers.IO) {
        if (!MoviesNetworkClient.isSafePublicHttpUrl(initialUrl)) {
            return@withContext IsaiDubResolveResult(
                ok = false,
                error = "Unsafe or invalid isaiDub URL."
            )
        }

        val deadline = System.currentTimeMillis() + timeoutMs
        val profile = MoviesNetworkClient.pickProfile(initialUrl.toHttpUrlOrNull()?.host)
        val userAgent = profile.userAgent

        var currentUrl = initialUrl.trim()
        var currentReferer = referer?.takeIf { MoviesNetworkClient.isSafePublicHttpUrl(it) }
        val visited = HashSet<String>()
        val hops = ArrayList<String>()
        var detectedFilename: String? = null
        var detectedSizeLabel: String? = null

        for (hop in 0 until maxHops) {
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0L) {
                return@withContext IsaiDubResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Timed out while unwrapping isaiDub direct link."
                )
            }
            if (!MoviesNetworkClient.isSafePublicHttpUrl(currentUrl)) {
                return@withContext IsaiDubResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Blocked unsafe redirect hop from isaiDub."
                )
            }
            if (!visited.add(currentUrl)) break

            currentUrl.toHttpUrlOrNull()?.host?.removePrefix("www.")?.let { host ->
                if (hops.lastOrNull() != host) hops.add(host)
            }

            val reqBuilder = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", userAgent)
                .header("Accept", profile.acceptHtml)
                .header("Accept-Language", profile.acceptLanguage)
            if (!currentReferer.isNullOrBlank()) {
                reqBuilder.header("Referer", currentReferer)
            }

            val callTimeout = remaining.coerceIn(2_000L, 8_000L)
            val client = noRedirectClient.newBuilder()
                .callTimeout(callTimeout, TimeUnit.MILLISECONDS)
                .build()

            try {
                client.newCall(reqBuilder.build()).execute().use { res ->
                    val code = res.code
                    if (code in 300..399) {
                        val loc = res.header("Location")?.trim() ?: return@use
                        val nextUrl = resolveAbsoluteUrl(currentUrl, loc) ?: return@use
                        if (!MoviesNetworkClient.isSafePublicHttpUrl(nextUrl)) {
                            return@withContext IsaiDubResolveResult(
                                ok = false,
                                hops = hops,
                                error = "Blocked unsafe redirect destination from isaiDub."
                            )
                        }
                        if (VIDEO_EXT_REGEX.containsMatchIn(nextUrl) ||
                            R2_OR_DUBSHARE_REGEX.containsMatchIn(nextUrl)
                        ) {
                            if (!hops.contains("isaiDub R2 Direct")) hops.add("isaiDub R2 Direct")
                            return@withContext IsaiDubResolveResult(
                                ok = true,
                                finalUrl = nextUrl,
                                filename = detectedFilename,
                                sizeLabel = detectedSizeLabel,
                                contentType = "video/mp4",
                                referer = currentReferer,
                                userAgent = userAgent,
                                hops = hops
                            )
                        }
                        currentReferer = currentUrl
                        currentUrl = nextUrl
                        return@use
                    }

                    val ct = res.header("Content-Type").orEmpty().lowercase(Locale.US)
                    val cd = res.header("Content-Disposition").orEmpty()
                    if (res.isSuccessful &&
                        (ct.startsWith("video/") ||
                            ct.contains("x-matroska") ||
                            (VIDEO_EXT_REGEX.containsMatchIn(currentUrl) && !ct.contains("text/html")))
                    ) {
                        val dispName = parseContentDispositionFilename(cd) ?: detectedFilename
                        return@withContext IsaiDubResolveResult(
                            ok = true,
                            finalUrl = currentUrl,
                            filename = dispName,
                            sizeLabel = detectedSizeLabel,
                            contentType = ct.ifBlank { "video/mp4" },
                            referer = currentReferer,
                            userAgent = userAgent,
                            hops = hops
                        )
                    }

                    if (!res.isSuccessful) {
                        return@withContext IsaiDubResolveResult(
                            ok = false,
                            hops = hops,
                            error = "isaiDub server returned HTTP $code."
                        )
                    }

                    val html = res.body?.string().orEmpty().take(MAX_HTML_CHARS)

                    // Extract filename & size from dubmv/uptodub details section
                    val detailsMatch =
                        Regex("""class=["'][^"']*details[^"']*["'][^>]*>([\s\S]*?)</div>""", RegexOption.IGNORE_CASE)
                            .find(html)
                    if (detailsMatch != null) {
                        val detailsText = stripHtml(detailsMatch.groupValues[1])
                        Regex(
                            """File Name:\s*(.+?)(?=\s*(?:File Size:|Video Size:|Format:|Duration:|Added On:|$))""",
                            RegexOption.IGNORE_CASE
                        ).find(detailsText)?.groupValues?.get(1)?.let { rawName ->
                            val clean = rawName
                                .replace(Regex("""^isaiDub\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "")
                                .replace(Regex("""\s*\([\d.]+\s*(?:GB|MB)\)\s*(?=\.[a-z0-9]+$|$)""", RegexOption.IGNORE_CASE), "")
                                .trim()
                            if (clean.length >= 4) detectedFilename = clean
                        }
                        val sizeMatch =
                            Regex("""File Size:\s*([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE).find(detailsText)
                                ?: SIZE_REGEX.find(detailsText)
                        sizeMatch?.groupValues?.get(1)?.let { rawSize ->
                            detectedSizeLabel = rawSize
                                .replace(Regex("""([0-9.])([GM])""", RegexOption.IGNORE_CASE), "$1 $2")
                                .uppercase(Locale.US)
                        }
                    }

                    val candidates = ArrayList<Pair<String, Int>>()
                    for (m in ANCHOR_REGEX.findAll(html)) {
                        val rawHref = decodeHtmlEntities(m.groupValues[1]).trim()
                        if (rawHref.isEmpty() || rawHref.startsWith("#") ||
                            rawHref.startsWith("javascript:", ignoreCase = true)
                        ) continue
                        val abs = resolveAbsoluteUrl(currentUrl, rawHref) ?: continue
                        if (abs == currentUrl || visited.contains(abs) ||
                            !MoviesNetworkClient.isSafePublicHttpUrl(abs)
                        ) continue
                        val lower = abs.lowercase(Locale.US)
                        val text = stripHtml(m.groupValues[2]).lowercase(Locale.US)

                        val score = when {
                            DOWNLOAD_PHP_REGEX.containsMatchIn(lower) -> 1000
                            VIDEO_EXT_REGEX.containsMatchIn(lower) -> 950
                            DOWNLOAD_FILE_REGEX.containsMatchIn(lower) -> 900
                            DOWNLOAD_VIEW_REGEX.containsMatchIn(lower) -> 850
                            DOWNLOAD_PAGE_REGEX.containsMatchIn(lower) -> 800
                            DOWNLOAD_SERVER_REGEX.containsMatchIn(text) -> 700
                            else -> 0
                        }
                        if (score > 0) candidates.add(abs to score)
                    }

                    if (candidates.isEmpty()) {
                        return@withContext IsaiDubResolveResult(
                            ok = false,
                            hops = hops,
                            error = "Could not unwrap a direct MP4 link from isaiDub."
                        )
                    }
                    candidates.sortByDescending { it.second }
                    currentReferer = currentUrl
                    currentUrl = candidates.first().first
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Exception) {
                return@withContext IsaiDubResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Failed to connect to isaiDub download server (${hops.lastOrNull() ?: "unknown"})."
                )
            }
        }

        IsaiDubResolveResult(
            ok = false,
            hops = hops,
            error = "Could not unwrap a direct MP4 link from isaiDub."
        )
    }

    private fun fetchHtmlWithGuards(
        url: String,
        referer: String?,
        timeoutMs: Long
    ): HtmlFetchResult {
        var currentUrl = url
        var currentReferer = referer
        val deadline = System.currentTimeMillis() + timeoutMs
        val profile = MoviesNetworkClient.pickProfile(url.toHttpUrlOrNull()?.host)

        for (hop in 0 until 4) {
            if (!MoviesNetworkClient.isSafePublicHttpUrl(currentUrl)) {
                return HtmlFetchResult(false, 403, currentUrl, "")
            }
            val remaining = (deadline - System.currentTimeMillis()).coerceIn(800L, 4_000L)
            val reqBuilder = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", profile.userAgent)
                .header("Accept", profile.acceptHtml)
                .header("Accept-Language", profile.acceptLanguage)
            if (!currentReferer.isNullOrBlank()) {
                reqBuilder.header("Referer", currentReferer)
            }
            val client = noRedirectClient.newBuilder()
                .callTimeout(remaining, TimeUnit.MILLISECONDS)
                .build()

            try {
                client.newCall(reqBuilder.build()).execute().use { res ->
                    if (res.code in 300..399) {
                        val loc = res.header("Location")?.trim()
                            ?: return HtmlFetchResult(false, res.code, currentUrl, "")
                        val nextUrl = resolveAbsoluteUrl(currentUrl, loc)
                            ?: return HtmlFetchResult(false, res.code, currentUrl, "")
                        currentReferer = currentUrl
                        currentUrl = nextUrl
                        return@use
                    }
                    if (!res.isSuccessful) {
                        return HtmlFetchResult(false, res.code, currentUrl, "")
                    }
                    val ct = res.header("Content-Type").orEmpty().lowercase(Locale.US)
                    if (ct.isNotEmpty() && !ct.contains("text/html") && !ct.contains("application/xhtml")) {
                        return HtmlFetchResult(false, res.code, currentUrl, "")
                    }
                    val html = res.body?.string().orEmpty().take(MAX_HTML_CHARS)
                    return HtmlFetchResult(true, res.code, currentUrl, html)
                }
            } catch (_: Exception) {
                return HtmlFetchResult(false, 0, currentUrl, "")
            }
        }
        return HtmlFetchResult(false, 0, currentUrl, "")
    }

    private fun buildOrigin(httpUrl: okhttp3.HttpUrl): String {
        val defaultPort = if (httpUrl.isHttps) 443 else 80
        return if (httpUrl.port == defaultPort) {
            "${httpUrl.scheme}://${httpUrl.host}"
        } else {
            "${httpUrl.scheme}://${httpUrl.host}:${httpUrl.port}"
        }
    }

    private fun resolveAbsoluteUrl(baseUrl: String, relativeOrAbsolute: String): String? {
        return try {
            URL(URL(baseUrl), relativeOrAbsolute).toString()
        } catch (_: Exception) {
            null
        }
    }

    private fun parseContentDispositionFilename(cd: String): String? {
        val match = Regex("""filename\*?=(?:UTF-8''|")?([^";\r\n]+)""", RegexOption.IGNORE_CASE).find(cd)
            ?: return null
        val raw = match.groupValues[1].trim().trim('"', '\'')
        if (raw.isEmpty()) return null
        return try {
            URLDecoder.decode(raw, "UTF-8").trim().takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            raw
        }
    }

    private fun stripHtml(raw: String): String {
        return decodeHtmlEntities(raw.replace(TAG_REGEX, " "))
            .replace(WHITESPACE_REGEX, " ")
            .trim()
    }

    private fun decodeHtmlEntities(input: String): String {
        if (!input.contains('&')) return input
        var s = input
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&#039;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&nbsp;", " ")
        s = Regex("""&#(\d+);""").replace(s) { m ->
            m.groupValues[1].toIntOrNull()?.toChar()?.toString() ?: m.value
        }
        s = Regex("""&#x([0-9a-fA-F]+);""").replace(s) { m ->
            m.groupValues[1].toIntOrNull(16)?.toChar()?.toString() ?: m.value
        }
        return s
    }

    suspend fun fetchIsaiDubTamilWebSeriesCatalog(
        maxPages: Int = 3,
        skipCache: Boolean = false
    ): List<IsaiDubSeriesEntry> = withContext(Dispatchers.IO) {
        if (!skipCache) {
            cachedSeriesCatalog?.let { (items, at) ->
                if (System.currentTimeMillis() - at < SERIES_CATALOG_CACHE_TTL_MS) {
                    return@withContext items
                }
            }
        }

        val mirrorOrigin = discoverIsaiDubMirrorOrigin(timeoutMs = 4_500L, skipCache = skipCache)
        val count = maxPages.coerceIn(1, 5)
        val pageUrls = (1..count).map { p ->
            if (p == 1) "$mirrorOrigin/tamil-dubbed-web-series/"
            else "$mirrorOrigin/tamil-dubbed-web-series/?get-page=$p"
        }

        val pages = coroutineScope {
            pageUrls.map { url ->
                async {
                    val res = fetchHtmlWithGuards(url, "$mirrorOrigin/", 6_500L)
                    if (!res.ok || res.html.isEmpty()) emptyList()
                    else extractIsaiDubListingItemsFromHtml(res.html, res.finalUrl)
                }
            }.awaitAll()
        }

        val merged = LinkedHashMap<String, IsaiDubSeriesEntry>()
        for (list in pages) {
            for (item in list) {
                val rawPath = runCatching { URI(item.url).path.orEmpty().trim('/') }.getOrDefault("")
                val slug = rawPath.removePrefix("movie/").trim('/')
                if (slug.isEmpty() || merged.containsKey(slug)) continue
                val cleanTitle = item.title
                    .replace(Regex("""\(\s*(?:19|20)\d{2}\s*\)"""), "")
                    .replace(Regex("""\(\s*Tamil\s*Dubbed\s*(?:Web\s*Series|Series)?\s*\)""", RegexOption.IGNORE_CASE), "")
                    .replace(Regex("""\s*(?:Tamil\s*Dubbed\s*)?Web\s*Series\s*$""", RegexOption.IGNORE_CASE), "")
                    .replace(WHITESPACE_REGEX, " ")
                    .trim()
                merged[slug] = IsaiDubSeriesEntry(
                    id = "idb:$slug",
                    slug = slug,
                    url = item.url,
                    title = cleanTitle.ifBlank { item.title },
                    year = item.year
                )
            }
        }

        val items = merged.values.toList()
        if (items.isNotEmpty()) {
            cachedSeriesCatalog = items to System.currentTimeMillis()
        }
        items
    }

    fun isaiDubSeriesEntryToCatalogItem(entry: IsaiDubSeriesEntry): MovieCatalogItem {
        return MovieCatalogItem(
            id = entry.id,
            name = entry.title,
            posterUrl = null,
            backgroundUrl = null,
            releaseYear = entry.year,
            description = "Tamil Dubbed Web Series · Episode-Wise Direct MP4 (${entry.url})",
            imdbRating = null,
            genres = listOf("Web Series", "Tamil Dubbed"),
            runtime = null,
            catalogSource = "isaiDub · Tamil Dubbed Web Series",
            imdbId = null,
            audioBadge = "TAM DUBBED SERIES",
            qualityBadge = "HD",
            isMultiAudio = false,
            hasTamilAudio = true,
            topicUrl = entry.url,
            isSeries = true
        )
    }

    suspend fun searchIsaiDubTamilSeries(
        query: String,
        year: String? = null,
        skipCache: Boolean = false
    ): List<IsaiDubSeriesEntry> = withContext(Dispatchers.IO) {
        val cleanQuery = query.trim()
        if (cleanQuery.length < 2) return@withContext emptyList()

        val catalog = runCatching {
            fetchIsaiDubTamilWebSeriesCatalog(maxPages = 3, skipCache = skipCache)
        }.getOrDefault(emptyList())

        val matched = catalog
            .map { entry -> entry to scoreIsaiDubTitleMatch(cleanQuery, year, entry.title, entry.url, true) }
            .filter { it.second >= 520 }
            .sortedByDescending { it.second }
            .map { it.first }

        if (matched.isNotEmpty()) return@withContext matched

        val mirrorOrigin = discoverIsaiDubMirrorOrigin(timeoutMs = 4_000L, skipCache = skipCache)
        val slugUrls = buildIsaiDubSlugCandidates(mirrorOrigin, cleanQuery, year, isSeries = true).take(6)
        coroutineScope {
            slugUrls.map { u ->
                async {
                    val res = fetchHtmlWithGuards(u, "$mirrorOrigin/", 4_000L)
                    if (!res.ok || res.html.isEmpty()) return@async null
                    if (!res.html.contains("/movie/") && !res.html.contains("/download/page/")) return@async null
                    val rawPath = runCatching { URI(res.finalUrl).path.orEmpty().trim('/') }.getOrDefault("")
                    val slug = rawPath.removePrefix("movie/").trim('/')
                    if (slug.isEmpty()) return@async null
                    IsaiDubSeriesEntry(
                        id = "idb:$slug",
                        slug = slug,
                        url = res.finalUrl,
                        title = cleanQuery,
                        year = year
                    )
                }
            }.awaitAll().filterNotNull()
        }
    }

    suspend fun fetchIsaiDubSeriesEpisodes(
        seriesId: String,
        url: String? = null,
        title: String? = null,
        year: String? = null,
        requestedQuality: String = "1080p",
        skipCache: Boolean = false
    ): SeriesEpisodesResult? = withContext(Dispatchers.IO) {
        val cacheKey = "${seriesId.lowercase(Locale.US)}|${title.orEmpty().lowercase(Locale.US)}|${requestedQuality.lowercase(Locale.US)}"
        if (!skipCache) {
            seriesEpisodesCache[cacheKey]?.let { (cached, at) ->
                if (System.currentTimeMillis() - at < SERIES_EPISODES_CACHE_TTL_MS) {
                    return@withContext cached
                }
            }
        }

        val mirrorOrigin = discoverIsaiDubMirrorOrigin(timeoutMs = 4_000L, skipCache = skipCache)
        val collected = LinkedHashMap<String, IsaiDubDirectLinkCandidate>()

        val directRootUrl = when {
            !url.isNullOrBlank() && isIsaiDubRelatedUrl(url) -> url
            seriesId.startsWith("idb:") -> {
                val slug = seriesId.removePrefix("idb:").trim('/')
                if (slug.isNotEmpty()) "$mirrorOrigin/movie/$slug/" else ""
            }
            else -> ""
        }

        if (directRootUrl.isNotEmpty()) {
            data class Node(val url: String, val depth: Int, val seasonHint: Int?, val episodeHint: Int?, val priority: Int)
            val visited = HashSet<String>()
            val queue = ArrayList<Node>()
            queue.add(Node(directRootUrl, 0, null, null, 1000))
            var budget = 56
            val deadline = System.currentTimeMillis() + 16_000L

            while (queue.isNotEmpty() && budget > 0 && System.currentTimeMillis() < deadline) {
                queue.sortByDescending { it.priority }
                val batch = ArrayList<Node>(5)
                while (batch.size < 5 && queue.isNotEmpty() && budget > 0) {
                    val n = queue.removeAt(0)
                    if (visited.add(n.url)) {
                        batch.add(n)
                        budget--
                    }
                }
                if (batch.isEmpty()) break

                val pages = coroutineScope {
                    batch.map { node ->
                        async {
                            val res = fetchHtmlWithGuards(node.url, "$mirrorOrigin/", 5_000L)
                            if (!res.ok || res.html.isEmpty()) null
                            else node to parseIsaiDubDetailPageLinks(res.html, res.finalUrl, isSeries = true)
                        }
                    }.awaitAll()
                }

                for (item in pages) {
                    if (item == null) continue
                    val (node, parsed) = item
                    for (dl in parsed.downloadLinks) {
                        val effSeason = dl.season ?: node.seasonHint ?: 1
                        val effEpisode = dl.episode ?: node.episodeHint ?: continue
                        val enriched = dl.copy(season = effSeason, episode = effEpisode, isSeries = true)
                        val key = "$effSeason:$effEpisode"
                        if (shouldReplaceIsaiDubEpisode(collected[key], enriched, requestedQuality)) {
                            collected[key] = enriched
                        }
                    }
                    if (node.depth < 5) {
                        for (child in parsed.childPages.take(36)) {
                            if (!visited.contains(child.url)) {
                                queue.add(
                                    Node(
                                        url = child.url,
                                        depth = node.depth + 1,
                                        seasonHint = child.season ?: node.seasonHint,
                                        episodeHint = child.episode ?: node.episodeHint,
                                        priority = child.priorityScore
                                    )
                                )
                            }
                        }
                    }
                }
            }
        }

        val currentVals = collected.values.toList()
        val currentSeasons = currentVals.map { it.season ?: 1 }.toSet()
        val minEpFound = currentVals.minOfOrNull { it.episode ?: 999 } ?: 999
        val needsSupplementSearch = collected.isEmpty() ||
            (currentSeasons.size == 1 && !currentSeasons.contains(1)) ||
            (currentVals.isNotEmpty() && minEpFound > 1) ||
            currentVals.none { it.qualityLabel.equals(requestedQuality, ignoreCase = true) }

        if (needsSupplementSearch && !title.isNullOrBlank() && title.trim().length >= 2) {
            val candidates = runCatching {
                searchIsaiDubDirectLinks(
                    title = title,
                    year = year,
                    isSeries = true,
                    maxResults = 120,
                    timeoutMs = 13_000L,
                    skipCache = skipCache
                )
            }.getOrDefault(emptyList())

            var fallbackEpIdx = 1
            for (dl in candidates) {
                if (SAMPLE_REGEX.containsMatchIn(dl.title)) continue
                val effSeason = dl.season ?: 1
                val effEpisode = dl.episode ?: if (dl.isSeries) fallbackEpIdx++ else continue
                val key = "$effSeason:$effEpisode"
                val enriched = dl.copy(season = effSeason, episode = effEpisode, isSeries = true)
                if (shouldReplaceIsaiDubEpisode(collected[key], enriched, requestedQuality)) {
                    collected[key] = enriched
                }
            }
        }

        if (collected.isEmpty()) return@withContext null

        val sortedEps = collected.values
            .sortedWith(compareBy<IsaiDubDirectLinkCandidate> { it.season ?: 1 }.thenBy { it.episode ?: 1 })
            .map { ep ->
                val sNum = ep.season ?: 1
                val eNum = ep.episode ?: 1
                val qLabel = ep.qualityLabel.ifBlank { "720p" }
                val cleanTitle = ep.title.ifBlank { "Episode $eNum" }
                SeriesEpisodeOption(
                    id = "idb_${seriesId}_s${sNum}_e${eNum}",
                    season = sNum,
                    episode = eNum,
                    label = "Episode $eNum",
                    title = cleanTitle,
                    filename = "$cleanTitle.mp4",
                    sizeLabel = ep.sizeLabel,
                    sizeBytes = 0L,
                    qualityLabel = qLabel,
                    audioLabel = "Tamil Dubbed",
                    infoHash = "",
                    fileIdx = 0,
                    sourcesTrackers = emptyList(),
                    resolveOnPlay = false,
                    pendingResolveUrl = ep.downloadPageUrl,
                    referer = ep.sourcePageUrl,
                    sourceAddon = "isaiDub Direct"
                )
            }

        val seasons = sortedEps.map { it.season }.distinct().sorted().ifEmpty { listOf(1) }
        val availQualities = sortedEps.map { it.qualityLabel }.distinct().ifEmpty { listOf("720p") }
        val selectedQuality = if (availQualities.any { it.equals(requestedQuality, ignoreCase = true) }) {
            availQualities.first { it.equals(requestedQuality, ignoreCase = true) }
        } else {
            availQualities.first()
        }

        val result = SeriesEpisodesResult(
            seriesId = seriesId,
            requestedQuality = requestedQuality,
            selectedQuality = selectedQuality,
            usedFallbackQuality = false,
            availableQualities = availQualities,
            seasons = seasons,
            episodes = sortedEps
        )
        if (seriesEpisodesCache.size > 120) seriesEpisodesCache.clear()
        seriesEpisodesCache[cacheKey] = result to System.currentTimeMillis()
        result
    }
}
