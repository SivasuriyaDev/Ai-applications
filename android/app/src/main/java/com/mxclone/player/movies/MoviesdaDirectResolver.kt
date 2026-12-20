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
import java.net.URLDecoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/**
 * Default resolver & episode extractor for Tamil Web Series from https://moviesda37.com/.
 * Handles index crawling, folder traversal, episode parsing, and multi-hop unwrapping
 * through moviespage.xyz -> downloadpage.xyz -> cdn.uptomkv.ch -> direct MP4 streams.
 */
object MoviesdaDirectResolver {
    const val MOVIESDA_BASE_URL = "https://moviesda37.com"
    const val MOVIESDA_SERIES_INDEX_URL = "$MOVIESDA_BASE_URL/tamil-web-series-download/"

    private const val CATALOG_CACHE_TTL_MS = 20L * 60L * 1000L
    private const val EPISODES_CACHE_TTL_MS = 15L * 60L * 1000L
    private const val MAX_HTML_CHARS = 750_000

    private val MOVIESDA_HOST_REGEX =
        Regex("""(?:^|\.)(?:moviesda(?:movies|hd|web|tv|\d*)|moviespage|downloadpage|uptomkv|onestream|fastbytes)\.[a-z0-9-]+$""", RegexOption.IGNORE_CASE)
    private val VIDEO_EXT_REGEX =
        Regex("""\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)""", RegexOption.IGNORE_CASE)
    private val RESOLUTION_REGEX =
        Regex("""\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
    private val SIZE_REGEX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
    private val YEAR_REGEX = Regex("""\b(19\d{2}|20\d{2})\b""")
    private val ANCHOR_REGEX =
        Regex("""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
    private val VIDEO_SRC_REGEX =
        Regex("""<(?:video|source)[^>]+src\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
    private val TAG_REGEX = Regex("""<[^>]+>""")
    private val WHITESPACE_REGEX = Regex("""\s+""")

    private val NAV_SKIP_URL_REGEX = Regex(
        """tamil-web-series-download|tamil-\d{4}-movies|tamil-movies|contact|privacy|dmca|telegram""",
        RegexOption.IGNORE_CASE
    )
    private val NAV_SKIP_TEXT_REGEX = Regex(
        """^(home|next|prev|previous|back|«|»|\d+|tamil web series|updates|latest).*$""",
        RegexOption.IGNORE_CASE
    )

    data class MoviesdaSeriesEntry(
        val id: String,
        val slug: String,
        val url: String,
        val title: String,
        val year: String? = null
    )

    data class MoviesdaEpisodeCandidate(
        val downloadPageUrl: String,
        val sourcePageUrl: String,
        val season: Int,
        val episode: Int,
        val label: String,
        val episodeTitle: String?,
        val qualityLabel: String,
        val sizeLabel: String?,
        val filename: String
    )

    data class MoviesdaSubFolder(
        val url: String,
        val label: String,
        val seasonHint: Int?,
        val qualityScore: Int
    )

    data class MoviesdaParsedPage(
        val episodes: List<MoviesdaEpisodeCandidate>,
        val subFolders: List<MoviesdaSubFolder>,
        val paginationUrls: List<String>
    )

    data class MoviesdaResolveResult(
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
        val finalUrl: String,
        val html: String
    )

    @Volatile
    private var cachedCatalog: Pair<Long, List<MoviesdaSeriesEntry>>? = null
    private val episodesCache = ConcurrentHashMap<String, Pair<Long, SeriesEpisodesResult>>()
    private val cacheLock = Any()

    private val noRedirectClient: OkHttpClient by lazy {
        MoviesNetworkClient.okHttpClient.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }

    private fun encodeSpacesInUrl(rawUrl: String): String =
        rawUrl.trim().replace(" ", "%20")

    fun isMoviesdaRelatedUrl(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        val encoded = encodeSpacesInUrl(rawUrl)
        if (!MoviesNetworkClient.isSafePublicHttpUrl(encoded)) return false
        val host = encoded.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: return false
        return MOVIESDA_HOST_REGEX.containsMatchIn(host)
    }

    private fun stripHtml(raw: String): String {
        return raw.replace(TAG_REGEX, " ")
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&nbsp;", " ", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .replace(WHITESPACE_REGEX, " ")
            .trim()
    }

    private fun decodeEntities(raw: String): String {
        return raw.replace("&amp;", "&", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .trim()
    }

    private fun resolveAbsoluteUrl(baseUrl: String, rawHref: String): String? {
        val cleanHref = encodeSpacesInUrl(decodeEntities(rawHref))
        if (cleanHref.isEmpty() || cleanHref.startsWith("#") ||
            cleanHref.startsWith("javascript:", ignoreCase = true)
        ) {
            return null
        }
        return runCatching {
            val resolved = URI(encodeSpacesInUrl(baseUrl)).resolve(cleanHref).toString()
            encodeSpacesInUrl(resolved)
        }.getOrNull()
    }

    fun normalizeMoviesdaQualityLabel(text: String): String {
        val m = RESOLUTION_REGEX.find(text)?.groupValues?.get(1)?.uppercase(Locale.US)
        if (m == null) {
            return when {
                Regex("""\b1280x\d{3,4}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "720p"
                Regex("""\b1920x\d{3,4}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "1080p"
                Regex("""\b640x\d{3,4}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "360p"
                else -> "HD"
            }
        }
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

    fun parseMoviesdaSeasonEpisode(text: String, fallbackEpisode: Int = 1): Pair<Int, Int> {
        val seasonMatch =
            Regex("""\b(?:season|s)\s*0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
                ?: Regex("""[-_\s]season[-_\s]0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
        val epMatch =
            Regex("""\b(?:episode|epi|ep)\s*0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
                ?: Regex("""\bs0*\d{1,2}\s*[-_.\s]*e0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
                ?: Regex("""(?:[-_\s]|^)e0*(\d{1,3})(?:\b|[-_.])""", RegexOption.IGNORE_CASE).find(text)

        val season = seasonMatch?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it in 1..40 } ?: 1
        val episode = epMatch?.groupValues?.get(1)?.toIntOrNull()?.takeIf { it in 1..999 } ?: fallbackEpisode
        return season to episode
    }

    fun slugifyMoviesdaTitle(rawTitle: String): String {
        val noParens = rawTitle
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\(\s*(?:season|s)\s*\d+\s*\)""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""tamil|web[\s._-]*series|dubbed|movie""", RegexOption.IGNORE_CASE), " ")
        return noParens
            .lowercase(Locale.US)
            .replace(Regex("""['’]"""), "")
            .replace(Regex("""[^a-z0-9]+"""), "-")
            .trim('-')
    }

    private fun normalizeTitleForScore(raw: String): String {
        return raw.lowercase(Locale.US)
            .replace("&", " and ")
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\b(?:tamil|web|series|season|episode|ep|hd|720p|1080p|dvdrip|web-dl)\b"""), " ")
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun scoreSeriesTitleMatch(
        queryTitle: String,
        queryYear: String?,
        candTitle: String,
        candUrl: String
    ): Int {
        val qNorm = normalizeTitleForScore(queryTitle).replace(" ", "")
        val cNorm = normalizeTitleForScore(candTitle).replace(" ", "")
        val slugNorm = normalizeTitleForScore(candUrl).replace(" ", "")
        if (qNorm.length < 2) return -1000

        val qTokens = normalizeTitleForScore(queryTitle).split(" ").filter { it.length >= 2 }
        val cTokens = normalizeTitleForScore(candTitle).split(" ").filter { it.length >= 2 }
        val qYr = queryYear?.let { YEAR_REGEX.find(it)?.groupValues?.get(1)?.toIntOrNull() }
        val cYr = YEAR_REGEX.find("$candTitle $candUrl")?.groupValues?.get(1)?.toIntOrNull()

        var yearBonus = 0
        if (qYr != null && cYr != null) {
            val diff = abs(qYr - cYr)
            yearBonus = when {
                diff == 0 -> 260
                diff == 1 -> 120
                diff <= 2 -> 20
                else -> -220
            }
        }

        if (cNorm == qNorm) return 1100 + yearBonus
        if (slugNorm.contains(qNorm) && qNorm.length >= 4) return 860 + yearBonus

        if (qTokens.isEmpty() || cTokens.isEmpty()) return -1000
        val cSet = cTokens.toHashSet()
        val hits = qTokens.count { t -> cSet.contains(t) || cNorm.contains(t) }
        val recall = hits.toDouble() / qTokens.size.toDouble()
        val precision = hits.toDouble() / cTokens.size.toDouble()

        if (recall == 1.0 && precision >= 0.6) return 900 + yearBonus
        if (recall >= 0.75 && qTokens.size >= 2) return 720 + yearBonus
        if (recall >= 0.5 && precision >= 0.5 && qTokens.size >= 2) return 540 + yearBonus
        return -1000
    }

    fun extractMoviesdaSeriesFromIndexHtml(
        html: String,
        baseUrl: String = MOVIESDA_SERIES_INDEX_URL
    ): List<MoviesdaSeriesEntry> {
        val seen = HashSet<String>()
        val results = ArrayList<MoviesdaSeriesEntry>()

        for (m in ANCHOR_REGEX.findAll(html)) {
            val rawHref = m.groupValues[1].trim()
            val text = stripHtml(m.groupValues[2])
            if (text.length < 2) continue

            val absUrl = resolveAbsoluteUrl(baseUrl, rawHref) ?: continue
            if (!isMoviesdaRelatedUrl(absUrl)) continue
            val parsed = absUrl.toHttpUrlOrNull() ?: continue
            val path = parsed.encodedPath.lowercase(Locale.US)
            if (path == "/" || path.length < 4) continue
            if (!parsed.queryParameter("page").isNullOrEmpty() || !parsed.queryParameter("get-page").isNullOrEmpty()) {
                continue
            }
            if (path.contains("/download/") || path.contains("/stream/")) continue
            if (NAV_SKIP_URL_REGEX.containsMatchIn(path)) continue
            if (NAV_SKIP_TEXT_REGEX.matches(text)) continue

            val slug = path.trim('/')
            if (slug.isEmpty() || !seen.add(slug)) continue

            val yr = YEAR_REGEX.find("$text $slug")?.groupValues?.get(1)
            val cleanTitle = text
                .replace(Regex("""\((?:19|20)\d{2}\)"""), "")
                .replace(Regex("""\(\s*Tamil\s*Web\s*Series\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*Tamil\s*Web\s*Series\s*$""", RegexOption.IGNORE_CASE), "")
                .replace(WHITESPACE_REGEX, " ")
                .trim()
            if (cleanTitle.length < 2) continue

            results.add(
                MoviesdaSeriesEntry(
                    id = "mda:$slug",
                    slug = slug,
                    url = absUrl,
                    title = cleanTitle,
                    year = yr
                )
            )
        }
        return results
    }

    fun extractMoviesdaPageItems(html: String, pageUrl: String): MoviesdaParsedPage {
        val episodes = ArrayList<MoviesdaEpisodeCandidate>()
        val subFolders = ArrayList<MoviesdaSubFolder>()
        val paginationUrls = ArrayList<String>()
        val seenEps = HashSet<String>()
        val seenFolders = HashSet<String>()
        val seenPages = HashSet<String>()
        var fallbackEpIdx = 1

        val curPath = pageUrl.toHttpUrlOrNull()?.encodedPath?.lowercase(Locale.US).orEmpty()

        for (m in ANCHOR_REGEX.findAll(html)) {
            val rawHref = m.groupValues[1].trim()
            val text = stripHtml(m.groupValues[2])
            if (text.length < 2) continue

            val absUrl = resolveAbsoluteUrl(pageUrl, rawHref) ?: continue
            if (!isMoviesdaRelatedUrl(absUrl)) continue
            val parsed = absUrl.toHttpUrlOrNull() ?: continue
            val path = parsed.encodedPath.lowercase(Locale.US)

            val pageQuery = parsed.queryParameter("page") ?: parsed.queryParameter("get-page")
            if (!pageQuery.isNullOrEmpty() && path == curPath && absUrl != pageUrl) {
                if (seenPages.add(absUrl)) paginationUrls.add(absUrl)
                continue
            }

            if (path.contains("/stream/page/")) continue

            val looksLikeEpisode =
                Regex("""\b(?:episode|epi|ep)\s*\d+\b|\bs\d{1,2}\s*e\d{1,3}\b""", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
                    Regex("""-e(?:pi)?-?\d+\b|-ep-?\d+\b""", RegexOption.IGNORE_CASE).containsMatchIn(path)

            if (looksLikeEpisode || path.startsWith("/download/")) {
                if (Regex("""\btrailer\b|\bsample\b|\bpromo\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)) {
                    continue
                }
                if (absUrl == pageUrl) continue

                val (season, episode) = parseMoviesdaSeasonEpisode("$text $path", fallbackEpIdx)
                fallbackEpIdx = maxOf(fallbackEpIdx + 1, episode + 1)

                val epKey = "$season:$episode:${normalizeMoviesdaQualityLabel("$text $path")}"
                if (!seenEps.add(epKey)) continue

                val qualityLabel = normalizeMoviesdaQualityLabel("$text $path")
                val sizeLabel = SIZE_REGEX.find(text)?.groupValues?.get(1)
                    ?.replace(Regex("""([0-9.])([GM])""", RegexOption.IGNORE_CASE), "$1 $2")
                    ?.uppercase(Locale.US)

                val cleanEpName = text
                    .replace(Regex("""^Moviesda\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "")
                    .replace(Regex("""\([\d.]+\s*(?:GB|MB|GiB|MiB)\)""", RegexOption.IGNORE_CASE), "")
                    .replace(WHITESPACE_REGEX, " ")
                    .trim()

                val safeSlugName = path.trim('/').split('/').lastOrNull().orEmpty().ifBlank { "episode-$episode" }
                val cleanFilenameSlug = safeSlugName.replace(Regex("""[^a-zA-Z0-9._-]+"""), "_")
                episodes.add(
                    MoviesdaEpisodeCandidate(
                        downloadPageUrl = absUrl,
                        sourcePageUrl = pageUrl,
                        season = season,
                        episode = episode,
                        label = "Episode $episode",
                        episodeTitle = cleanEpName.ifBlank { "Episode $episode" },
                        qualityLabel = qualityLabel,
                        sizeLabel = sizeLabel,
                        filename = "$cleanFilenameSlug.mp4"
                    )
                )
                continue
            }

            if (path == "/" || path.length < 4 || NAV_SKIP_URL_REGEX.containsMatchIn(path) || NAV_SKIP_TEXT_REGEX.matches(text)) {
                continue
            }

            val looksLikeSubFolder =
                Regex("""season|original|hd|720p|1080p|480p|360p|tamil|series|s\d{1,2}""", RegexOption.IGNORE_CASE)
                    .containsMatchIn("$text $path")
            if (looksLikeSubFolder && absUrl != pageUrl && seenFolders.add(absUrl)) {
                val (sHint, _) = parseMoviesdaSeasonEpisode("$text $path", 1)
                var qScore = 0
                val comb = "$text $path".lowercase(Locale.US)
                if (comb.contains("720p")) qScore += 300
                if (comb.contains("1080p")) qScore += 280
                if (comb.contains("hd")) qScore += 220
                if (comb.contains("original")) qScore += 160
                if (comb.contains("360p")) qScore += 40
                subFolders.add(
                    MoviesdaSubFolder(
                        url = absUrl,
                        label = text,
                        seasonHint = sHint,
                        qualityScore = qScore
                    )
                )
            }
        }

        return MoviesdaParsedPage(
            episodes = episodes,
            subFolders = subFolders,
            paginationUrls = paginationUrls
        )
    }

    suspend fun fetchMoviesdaTamilWebSeriesCatalog(
        maxPages: Int = 4,
        skipCache: Boolean = false
    ): List<MoviesdaSeriesEntry> = withContext(Dispatchers.IO) {
        val current = cachedCatalog
        if (!skipCache && current != null && System.currentTimeMillis() - current.first < CATALOG_CACHE_TTL_MS) {
            return@withContext current.second
        }

        val pageUrls = (1..maxPages.coerceIn(1, 6)).map { p ->
            if (p == 1) MOVIESDA_SERIES_INDEX_URL else "$MOVIESDA_SERIES_INDEX_URL?get-page=$p"
        }

        val pages = coroutineScope {
            pageUrls.map { url ->
                async {
                    val res = fetchHtmlWithGuards(url, "$MOVIESDA_BASE_URL/", 6_500L)
                    if (!res.ok) emptyList() else extractMoviesdaSeriesFromIndexHtml(res.html, res.finalUrl)
                }
            }.awaitAll()
        }

        val merged = LinkedHashMap<String, MoviesdaSeriesEntry>()
        for (list in pages) {
            for (entry in list) {
                if (!merged.containsKey(entry.slug)) {
                    merged[entry.slug] = entry
                }
            }
        }
        val items = merged.values.toList()
        if (items.isNotEmpty()) {
            cachedCatalog = System.currentTimeMillis() to items
        }
        items
    }

    fun moviesdaEntryToCatalogItem(entry: MoviesdaSeriesEntry): MovieCatalogItem {
        return MovieCatalogItem(
            id = entry.id,
            name = entry.title,
            posterUrl = null,
            backgroundUrl = null,
            releaseYear = entry.year,
            description = "Tamil Web Series · Direct Episode MP4 Links (${entry.url})",
            imdbRating = null,
            runtime = null,
            genres = listOf("Web Series", "Tamil"),
            catalogSource = "Moviesda · Tamil Web Series",
            audioBadge = "TAMIL SERIES",
            qualityBadge = "HD",
            isMultiAudio = false,
            hasTamilAudio = true,
            imdbId = null,
            isSeries = true,
            topicUrl = entry.url
        )
    }

    suspend fun searchMoviesdaTamilSeries(
        query: String,
        year: String? = null,
        skipCache: Boolean = false
    ): List<MoviesdaSeriesEntry> = withContext(Dispatchers.IO) {
        val cleanQuery = query.trim()
        if (cleanQuery.length < 2) return@withContext emptyList()

        val catalog = runCatching {
            fetchMoviesdaTamilWebSeriesCatalog(maxPages = 5, skipCache = skipCache)
        }.getOrDefault(emptyList())

        val matched = catalog
            .map { entry -> entry to scoreSeriesTitleMatch(cleanQuery, year, entry.title, entry.url) }
            .filter { it.second >= 520 }
            .sortedByDescending { it.second }
            .map { it.first }

        if (matched.isNotEmpty()) return@withContext matched

        // Fallback direct slug probe on moviesda37.com
        val slug = slugifyMoviesdaTitle(cleanQuery)
        if (slug.length < 2) return@withContext emptyList()
        val yr = year?.let { YEAR_REGEX.find(it)?.groupValues?.get(1) }
        val probeUrls = linkedSetOf<String>().apply {
            if (yr != null) add("$MOVIESDA_BASE_URL/$slug-$yr-tamil-web-series/")
            add("$MOVIESDA_BASE_URL/$slug-tamil-web-series/")
            if (yr != null) add("$MOVIESDA_BASE_URL/$slug-$yr-tamil-movie/")
            add("$MOVIESDA_BASE_URL/$slug-season-01-web-series/")
        }

        coroutineScope {
            probeUrls.map { probeUrl ->
                async {
                    val res = fetchHtmlWithGuards(probeUrl, "$MOVIESDA_BASE_URL/", 4_500L)
                    if (!res.ok) return@async null
                    if (!res.html.contains("/download/") && !res.html.contains("season-")) return@async null
                    val slugPart = res.finalUrl.toHttpUrlOrNull()?.encodedPath?.trim('/')?.ifBlank { slug } ?: slug
                    MoviesdaSeriesEntry(
                        id = "mda:$slugPart",
                        slug = slugPart,
                        url = res.finalUrl,
                        title = cleanQuery,
                        year = yr
                    )
                }
            }.awaitAll().filterNotNull()
        }
    }

    suspend fun fetchMoviesdaSeriesEpisodes(
        seriesId: String,
        url: String? = null,
        title: String? = null,
        year: String? = null,
        requestedQuality: String = "1080p",
        skipCache: Boolean = false
    ): SeriesEpisodesResult? = withContext(Dispatchers.IO) {
        val cacheKey = "${seriesId.lowercase(Locale.US)}|${title.orEmpty().lowercase(Locale.US)}"
        if (!skipCache) {
            episodesCache[cacheKey]?.let { (ts, cachedRes) ->
                if (System.currentTimeMillis() - ts < EPISODES_CACHE_TTL_MS) {
                    return@withContext cachedRes
                }
            }
        }

        var rootUrl = url?.takeIf { isMoviesdaRelatedUrl(it) }.orEmpty()
        if (rootUrl.isEmpty() && seriesId.startsWith("mda:")) {
            val slug = seriesId.removePrefix("mda:").trim('/')
            if (slug.isNotEmpty()) rootUrl = "$MOVIESDA_BASE_URL/$slug/"
        }
        if (rootUrl.isEmpty() && !title.isNullOrBlank() && title.trim().length >= 2) {
            val hits = searchMoviesdaTamilSeries(title, year, skipCache)
            if (hits.isNotEmpty()) rootUrl = hits.first().url
        }
        if (rootUrl.isEmpty()) return@withContext null

        val collected = LinkedHashMap<String, MoviesdaEpisodeCandidate>()
        val visited = HashSet<String>()
        val queue = ArrayDeque<Pair<String, Int>>()
        queue.add(rootUrl to 0)
        var pageBudget = 14

        while (queue.isNotEmpty() && pageBudget > 0) {
            val batch = ArrayList<Pair<String, Int>>(4)
            while (batch.size < 4 && queue.isNotEmpty() && pageBudget > 0) {
                val node = queue.removeFirst()
                if (visited.add(node.first)) {
                    batch.add(node)
                    pageBudget--
                }
            }
            if (batch.isEmpty()) break

            val pages = coroutineScope {
                batch.map { (nodeUrl, depth) ->
                    async {
                        val res = fetchHtmlWithGuards(nodeUrl, "$MOVIESDA_BASE_URL/", 5_500L)
                        if (!res.ok) null else depth to extractMoviesdaPageItems(res.html, res.finalUrl)
                    }
                }.awaitAll()
            }

            for (item in pages) {
                if (item == null) continue
                val (depth, parsed) = item
                for (ep in parsed.episodes) {
                    val key = "${ep.season}:${ep.episode}"
                    if (!collected.containsKey(key)) {
                        collected[key] = ep
                    }
                }
                for (pUrl in parsed.paginationUrls.take(5)) {
                    if (!visited.contains(pUrl)) {
                        queue.addLast(pUrl to depth)
                    }
                }
                if (depth < 2) {
                    val sortedFolders = parsed.subFolders.sortedWith(
                        compareBy<MoviesdaSubFolder> { it.seasonHint ?: 1 }
                            .thenByDescending { it.qualityScore }
                    )
                    for (folder in sortedFolders.take(6)) {
                        if (!visited.contains(folder.url)) {
                            queue.addLast(folder.url to (depth + 1))
                        }
                    }
                }
            }
        }

        if (collected.isEmpty()) return@withContext null

        val sortedEps = collected.values
            .sortedWith(compareBy<MoviesdaEpisodeCandidate> { it.season }.thenBy { it.episode })
            .map { ep ->
                SeriesEpisodeOption(
                    id = "mda_${seriesId}_s${ep.season}_e${ep.episode}",
                    season = ep.season,
                    episode = ep.episode,
                    label = "Episode ${ep.episode}",
                    title = ep.episodeTitle ?: "Episode ${ep.episode}",
                    filename = ep.filename,
                    sizeLabel = ep.sizeLabel,
                    sizeBytes = 0L,
                    qualityLabel = ep.qualityLabel.ifBlank { "720p" },
                    audioLabel = "Tamil",
                    infoHash = "",
                    fileIdx = 0,
                    sourcesTrackers = emptyList(),
                    resolveOnPlay = false,
                    pendingResolveUrl = ep.downloadPageUrl,
                    referer = ep.sourcePageUrl,
                    sourceAddon = "Moviesda Direct"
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
        synchronized(cacheLock) {
            if (episodesCache.size > 120) episodesCache.clear()
            episodesCache[cacheKey] = System.currentTimeMillis() to result
        }
        result
    }

    /**
     * Unwraps Moviesda multi-hop download chain:
     *   moviesda37.com/download/<slug>/
     *     -> download.moviespage.xyz/download/file/<id>
     *     -> movies.downloadpage.xyz/download/page/<id>
     *     -> cdn.uptomkv.ch/download.php?dl=...
     *     -> 302 Location: https://mv1.uptomkv.ch/files/...mp4?h=...&e=...
     */
    suspend fun resolveMoviesdaDownloadUrl(
        initialUrl: String,
        referer: String? = null,
        maxHops: Int = 8,
        timeoutMs: Long = 18_000L
    ): MoviesdaResolveResult = withContext(Dispatchers.IO) {
        val cleanInitial = encodeSpacesInUrl(initialUrl)
        if (!MoviesNetworkClient.isSafePublicHttpUrl(cleanInitial)) {
            return@withContext MoviesdaResolveResult(
                ok = false,
                error = "Unsafe or invalid Moviesda URL."
            )
        }

        val deadline = System.currentTimeMillis() + timeoutMs
        val profile = MoviesNetworkClient.pickProfile(cleanInitial.toHttpUrlOrNull()?.host)
        val userAgent = profile.userAgent

        var currentUrl = cleanInitial
        var currentReferer = referer?.let { encodeSpacesInUrl(it) }?.takeIf { MoviesNetworkClient.isSafePublicHttpUrl(it) }
        val visited = HashSet<String>()
        val hops = ArrayList<String>()
        var detectedFilename: String? = null
        var detectedSizeLabel: String? = null

        for (hop in 0 until maxHops) {
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0L) {
                return@withContext MoviesdaResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Timed out while unwrapping Moviesda direct link."
                )
            }
            if (!MoviesNetworkClient.isSafePublicHttpUrl(currentUrl)) {
                return@withContext MoviesdaResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Blocked unsafe redirect hop from Moviesda."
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
                            return@withContext MoviesdaResolveResult(
                                ok = false,
                                hops = hops,
                                error = "Blocked unsafe redirect destination from Moviesda."
                            )
                        }
                        if (VIDEO_EXT_REGEX.containsMatchIn(nextUrl) ||
                            Regex("""uptomkv\.ch/files/|r2\.cloudflarestorage\.com""", RegexOption.IGNORE_CASE).containsMatchIn(nextUrl)
                        ) {
                            if (!hops.contains("Moviesda CDN Direct")) hops.add("Moviesda CDN Direct")
                            return@withContext MoviesdaResolveResult(
                                ok = true,
                                finalUrl = encodeSpacesInUrl(nextUrl),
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
                    if (res.isSuccessful && (
                            ct.startsWith("video/") ||
                                ct.contains("x-matroska") ||
                                (VIDEO_EXT_REGEX.containsMatchIn(currentUrl) && !ct.contains("text/html"))
                            )
                    ) {
                        val dispName = Regex("""filename\*?=(?:UTF-8''|")?([^";\r\n]+)""", RegexOption.IGNORE_CASE)
                            .find(cd)?.groupValues?.get(1)?.let { raw ->
                                runCatching { URLDecoder.decode(raw.trim('"', '\'', ' '), "UTF-8") }.getOrNull()
                            } ?: detectedFilename
                        return@withContext MoviesdaResolveResult(
                            ok = true,
                            finalUrl = encodeSpacesInUrl(currentUrl),
                            filename = dispName,
                            sizeLabel = detectedSizeLabel,
                            contentType = ct.ifBlank { "video/mp4" },
                            referer = currentReferer,
                            userAgent = userAgent,
                            hops = hops
                        )
                    }

                    if (!res.isSuccessful) {
                        return@withContext MoviesdaResolveResult(
                            ok = false,
                            hops = hops,
                            error = "Moviesda server returned HTTP $code."
                        )
                    }

                    val html = res.body?.string().orEmpty().take(MAX_HTML_CHARS)

                    // Extract metadata from .details div
                    Regex("""class=["'][^"']*details[^"']*["'][^>]*>([\s\S]*?)</div>""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.get(1)?.let { rawDetails ->
                            val detailsText = stripHtml(rawDetails)
                            Regex(
                                """File Name:\s*(.+?)(?=\s*(?:File Size:|Video Size:|Video Resolution:|Format:|Download Format:|Duration:|Added On:|$))""",
                                RegexOption.IGNORE_CASE
                            ).find(detailsText)?.groupValues?.get(1)?.let { rawName ->
                                val clean = rawName.replace(Regex("""^Moviesda\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "").trim()
                                if (clean.length >= 4) detectedFilename = clean
                            }
                            val sMatch = Regex("""File Size:\s*([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE).find(detailsText)
                                ?: SIZE_REGEX.find(detailsText)
                            sMatch?.groupValues?.get(1)?.let { rawSize ->
                                detectedSizeLabel = rawSize
                                    .replace(Regex("""([0-9.])([GM])""", RegexOption.IGNORE_CASE), "$1 $2")
                                    .uppercase(Locale.US)
                            }
                        }

                    // Check inline <video><source src="..."> on player pages
                    val vidSrc = VIDEO_SRC_REGEX.find(html)?.groupValues?.get(1)
                    if (!vidSrc.isNullOrBlank()) {
                        val absVid = resolveAbsoluteUrl(currentUrl, vidSrc)
                        if (!absVid.isNullOrBlank() && MoviesNetworkClient.isSafePublicHttpUrl(absVid)) {
                            return@withContext MoviesdaResolveResult(
                                ok = true,
                                finalUrl = encodeSpacesInUrl(absVid),
                                filename = detectedFilename,
                                sizeLabel = detectedSizeLabel,
                                contentType = "video/mp4",
                                referer = currentReferer,
                                userAgent = userAgent,
                                hops = hops
                            )
                        }
                    }

                    val candidates = ArrayList<Pair<String, Int>>()
                    for (m in ANCHOR_REGEX.findAll(html)) {
                        val rawHref = decodeEntities(m.groupValues[1]).trim()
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
                            Regex("""download\.php\?(?:dl|url)=""", RegexOption.IGNORE_CASE).containsMatchIn(lower) -> 1000
                            VIDEO_EXT_REGEX.containsMatchIn(lower) -> 950
                            Regex("""/download/page/\d+""", RegexOption.IGNORE_CASE).containsMatchIn(lower) -> 900
                            Regex("""/download/file/\d+""", RegexOption.IGNORE_CASE).containsMatchIn(lower) -> 850
                            Regex("""download\s*server""", RegexOption.IGNORE_CASE).containsMatchIn(text) -> 720
                            Regex("""/stream/page/\d+""", RegexOption.IGNORE_CASE).containsMatchIn(lower) -> 600
                            else -> 0
                        }
                        if (score > 0) candidates.add(abs to score)
                    }

                    if (candidates.isEmpty()) {
                        return@withContext MoviesdaResolveResult(
                            ok = false,
                            hops = hops,
                            error = "Could not unwrap a direct MP4 link from Moviesda."
                        )
                    }
                    candidates.sortByDescending { it.second }
                    currentReferer = currentUrl
                    currentUrl = candidates.first().first
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Exception) {
                return@withContext MoviesdaResolveResult(
                    ok = false,
                    hops = hops,
                    error = "Failed to connect to Moviesda download server."
                )
            }
        }

        MoviesdaResolveResult(
            ok = false,
            hops = hops,
            error = "Could not unwrap a direct MP4 link from Moviesda."
        )
    }

    private fun fetchHtmlWithGuards(
        url: String,
        referer: String?,
        timeoutMs: Long
    ): HtmlFetchResult {
        var currentUrl = encodeSpacesInUrl(url)
        var currentReferer = referer?.let { encodeSpacesInUrl(it) }
        val deadline = System.currentTimeMillis() + timeoutMs
        val profile = MoviesNetworkClient.pickProfile(currentUrl.toHttpUrlOrNull()?.host)

        for (hop in 0 until 4) {
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0L) return HtmlFetchResult(false, currentUrl, "")
            if (!MoviesNetworkClient.isSafePublicHttpUrl(currentUrl)) {
                return HtmlFetchResult(false, currentUrl, "")
            }

            val reqBuilder = Request.Builder()
                .url(currentUrl)
                .header("User-Agent", profile.userAgent)
                .header("Accept", profile.acceptHtml)
                .header("Accept-Language", profile.acceptLanguage)
            if (!currentReferer.isNullOrBlank()) {
                reqBuilder.header("Referer", currentReferer)
            }

            val client = noRedirectClient.newBuilder()
                .callTimeout(remaining.coerceIn(1_200L, 6_000L), TimeUnit.MILLISECONDS)
                .build()

            try {
                client.newCall(reqBuilder.build()).execute().use { res ->
                    if (res.code in 300..399) {
                        val loc = res.header("Location")?.trim() ?: return HtmlFetchResult(false, currentUrl, "")
                        val nextUrl = resolveAbsoluteUrl(currentUrl, loc) ?: return HtmlFetchResult(false, currentUrl, "")
                        if (!MoviesNetworkClient.isSafePublicHttpUrl(nextUrl)) {
                            return HtmlFetchResult(false, currentUrl, "")
                        }
                        currentReferer = currentUrl
                        currentUrl = nextUrl
                    } else {
                        if (!res.isSuccessful) {
                            return HtmlFetchResult(false, currentUrl, "")
                        }
                        val ct = res.header("Content-Type").orEmpty().lowercase(Locale.US)
                        if (ct.isNotEmpty() && !ct.contains("html") && !ct.contains("text/plain")) {
                            return HtmlFetchResult(false, currentUrl, "")
                        }
                        val html = res.body?.string().orEmpty().take(MAX_HTML_CHARS)
                        return HtmlFetchResult(true, currentUrl, html)
                    }
                }
            } catch (ce: CancellationException) {
                throw ce
            } catch (_: Exception) {
                return HtmlFetchResult(false, currentUrl, "")
            }
        }
        return HtmlFetchResult(false, currentUrl, "")
    }
}
