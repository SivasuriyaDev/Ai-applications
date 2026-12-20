package com.mxclone.player.movies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs

/**
 * Direct catalog, multi-audio track, episode-wise & MP4 resolver for https://netmirror.movie/.
 *
 * Priority & Filtering Rules:
 * - Ranked directly after 1TamilMV and strictly ahead of Moviesda / isaiDub fallback.
 * - Links ONLY pure Tamil titles and Multi-Audio titles that include a real Tamil audio track
 *   (dub type == 0 with lanCode == "ta" or "tamil" in lanName; subtitle-only type == 1 ignored).
 * - Multi-audio tracks always place Tamil at index 0 for default Tamil playback and expose
 *   all real audio tracks (Hindi, English, Telugu, Malayalam, Kannada, etc.) for live switching.
 * - Direct MP4 CDN streams (hakunaymatata.com) require Referer = https://123movienow.cc/.
 */
object NetMirrorDirectResolver {
    const val NETMIRROR_ORIGIN = "https://netmirror.movie"
    const val AONEROOM_DETAIL_API = "https://h5-api.aoneroom.com/wefeed-h5api-bff/detail"
    const val NETMIRROR_CDN_REFERER = "https://123movienow.cc/"
    const val NETMIRROR_CDN_ORIGIN = "https://123movienow.cc"

    private const val CATALOG_TTL_MS = 20L * 60L * 1000L
    private const val DETAIL_TTL_MS = 30L * 60L * 1000L
    private const val SEARCH_TTL_MS = 12L * 60L * 1000L
    private const val EPISODES_TTL_MS = 15L * 60L * 1000L
    private const val MAX_HTML_CHARS = 750_000

    private val ALLOWED_HOST_REGEX = Regex(
        """^(?:[a-z0-9-]+\.)*(?:netmirror\.movie|aoneroom\.com|hakunaymatata\.com|123movienow\.cc)$""",
        RegexOption.IGNORE_CASE
    )
    private val CDN_HOST_REGEX = Regex(
        """(?:^|\.)hakunaymatata\.com$""",
        RegexOption.IGNORE_CASE
    )
    private val DETAIL_PATH_REGEX = Regex("""^[A-Za-z0-9_-]{3,160}$""")
    private val CARD_TAG_REGEX = Regex(
        """<a\b([^>]*\bclass\s*=\s*["'][^"']*\bjs-card\b[^"']*["'][^>]*)>([\s\S]*?)</a>""",
        RegexOption.IGNORE_CASE
    )

    data class NetMirrorSearchCard(
        val subjectId: String,
        val detailPath: String,
        val watchUrl: String,
        val title: String,
        val year: String? = null,
        val subjectType: Int = 1, // 1 = movie, 2 = series
        val posterUrl: String? = null,
        val hasAudioBadge: Boolean = false
    )

    data class NetMirrorDubTrack(
        val subjectId: String,
        val detailPath: String,
        val lanCode: String,
        val lanName: String,
        val displayLanguage: String,
        val type: Int
    )

    data class NetMirrorSeasonInfo(
        val season: Int,
        val maxEpisode: Int,
        val resolutions: List<Int>
    )

    data class NetMirrorDetailData(
        val subjectId: String,
        val detailPath: String,
        val title: String,
        val subjectType: Int,
        val year: String? = null,
        val durationSeconds: Int = 0,
        val genres: List<String> = emptyList(),
        val description: String? = null,
        val imdbRating: String? = null,
        val posterUrl: String? = null,
        val backdropUrl: String? = null,
        val dubs: List<NetMirrorDubTrack> = emptyList(),
        val seasons: List<NetMirrorSeasonInfo> = emptyList()
    )

    data class NetMirrorQualityFile(
        val qualityLabel: String,
        val resolution: Int,
        val sizeBytes: Long,
        val sizeLabel: String?,
        val url: String
    )

    data class NetMirrorResolveResult(
        val ok: Boolean,
        val finalUrl: String? = null,
        val filename: String? = null,
        val sizeLabel: String? = null,
        val contentType: String? = null,
        val referer: String? = NETMIRROR_CDN_REFERER,
        val origin: String? = NETMIRROR_CDN_ORIGIN,
        val userAgent: String? = null,
        val error: String? = null
    )

    private var cachedCatalog: Pair<Long, List<MovieCatalogItem>>? = null
    private val detailCache = ConcurrentHashMap<String, Pair<Long, NetMirrorDetailData>>()
    private val searchCache = ConcurrentHashMap<String, Pair<Long, List<MovieCatalogItem>>>()
    private val episodesCache = ConcurrentHashMap<String, Pair<Long, SeriesEpisodesResult>>()
    private val catalogLock = Any()

    fun isNetMirrorRelatedUrl(rawUrl: String?): Boolean {
        val u = rawUrl?.trim()?.toHttpUrlOrNull() ?: return false
        if (u.scheme != "http" && u.scheme != "https") return false
        return ALLOWED_HOST_REGEX.matches(u.host.lowercase(Locale.US))
    }

    fun isNetMirrorCdnUrl(rawUrl: String?): Boolean {
        val u = rawUrl?.trim()?.toHttpUrlOrNull() ?: return false
        if (u.scheme != "http" && u.scheme != "https") return false
        return CDN_HOST_REGEX.containsMatchIn(u.host.lowercase(Locale.US))
    }

    private fun normalizeLanguageName(lanCode: String, lanName: String): String {
        val code = lanCode.trim().lowercase(Locale.US)
        val raw = lanName.trim()
        val lower = raw.lowercase(Locale.US)
        return when {
            code == "ta" || lower.contains("tamil") || lower.contains("தமிழ்") -> "Tamil"
            code == "hi" || lower.contains("hindi") -> "Hindi"
            code == "en" || lower.contains("english") -> "English"
            code == "te" || lower.contains("telugu") -> "Telugu"
            code == "ml" || lower.contains("malayalam") -> "Malayalam"
            code == "kn" || lower.contains("kannada") -> "Kannada"
            code == "ko" || lower.contains("korean") -> "Korean"
            code == "ja" || lower.contains("japanese") -> "Japanese"
            code == "zh" || lower.contains("chinese") || lower.contains("mandarin") -> "Chinese"
            code == "es" || lower.contains("spanish") -> "Spanish"
            code == "fr" || lower.contains("french") -> "French"
            code == "bn" || lower.contains("bengali") -> "Bengali"
            code == "mr" || lower.contains("marathi") -> "Marathi"
            raw.isNotBlank() -> {
                val primary = raw.split('(', '/').firstOrNull()?.trim().orEmpty()
                if (primary.isNotEmpty()) primary else "Tamil"
            }
            else -> "Unknown"
        }
    }

    fun isValidDetailPath(dp: String?): Boolean {
        return !dp.isNullOrBlank() && DETAIL_PATH_REGEX.matches(dp.trim())
    }

    private fun decodeHtmlEntities(input: String): String {
        return input
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace(Regex("""&#0*39;|&#x0*27;|&apos;""", RegexOption.IGNORE_CASE), "'")
            .replace("&lt;", "<", ignoreCase = true)
            .replace("&gt;", ">", ignoreCase = true)
            .replace("&nbsp;", " ", ignoreCase = true)
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun readAttr(attrs: String, name: String): String {
        val dq = Regex("""\b${Regex.escape(name)}\s*=\s*"([^"]*)"""", RegexOption.IGNORE_CASE).find(attrs)
        if (dq != null) return decodeHtmlEntities(dq.groupValues[1])
        val sq = Regex("""\b${Regex.escape(name)}\s*=\s*'([^']*)'""", RegexOption.IGNORE_CASE).find(attrs)
        if (sq != null) return decodeHtmlEntities(sq.groupValues[1])
        return ""
    }

    private fun normalizeTitleForMatch(raw: String): String {
        return raw.lowercase(Locale.US)
            .replace(Regex("""\[[^\]]*]"""), " ")
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\b(tamil|telugu|hindi|malayalam|kannada|english|dubbed|multi\s*audio|dual\s*audio|movie|series|hd|4k|1080p|720p)\b""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun tokenizeTitle(raw: String): List<String> {
        return normalizeTitleForMatch(raw)
            .split(' ')
            .filter { it.length >= 2 }
    }

    private fun parseReleaseYear(raw: String?): Int? {
        if (raw.isNullOrBlank()) return null
        return Regex("""(19\d{2}|20\d{2})""").find(raw)?.groupValues?.get(1)?.toIntOrNull()
    }

    private fun formatByteSize(bytes: Long): String? {
        if (bytes <= 0L) return null
        val gb = bytes.toDouble() / (1024.0 * 1024.0 * 1024.0)
        return if (gb >= 1.0) {
            String.format(Locale.US, "%.2f GB", gb)
        } else {
            val mb = bytes.toDouble() / (1024.0 * 1024.0)
            String.format(Locale.US, "%.0f MB", mb)
        }
    }

    fun buildDownloadInfoUrl(
        subjectId: String,
        detailPath: String,
        season: Int = 0,
        episode: Int = 0,
        subjectType: Int = 1
    ): String {
        val se = if (subjectType == 2 && season > 0) season else 0
        val ep = if (subjectType == 2 && episode > 0) episode else 0
        val encodedId = URLEncoder.encode(subjectId.trim(), "UTF-8")
        val encodedDp = URLEncoder.encode(detailPath.trim(), "UTF-8")
        return "$NETMIRROR_ORIGIN/api/download-info?subjectId=$encodedId&dp=$encodedDp&se=$se&ep=$ep&type=$subjectType"
    }

    fun parseSearchCardsHtml(html: String): List<NetMirrorSearchCard> {
        val out = ArrayList<NetMirrorSearchCard>()
        val seenDp = HashSet<String>()
        val scope = if (html.length > MAX_HTML_CHARS) html.substring(0, MAX_HTML_CHARS) else html

        for (match in CARD_TAG_REGEX.findAll(scope)) {
            val attrs = match.groupValues[1]
            val body = match.groupValues[2]
            val href = readAttr(attrs, "href")
            if (!href.contains("/watch/", ignoreCase = true)) continue

            val fullWatchUrl = when {
                href.startsWith("http", ignoreCase = true) -> href
                href.startsWith("/") -> "$NETMIRROR_ORIGIN$href"
                else -> "$NETMIRROR_ORIGIN/$href"
            }
            val parsedWatch = fullWatchUrl.toHttpUrlOrNull() ?: continue
            val dpFromQuery = parsedWatch.queryParameter("dp")?.trim().orEmpty()
            val dpFromPath = parsedWatch.encodedPath
                .trim('/')
                .substringAfter("watch/", "")
                .substringBefore('/')
                .trim()
            val detailPath = if (isValidDetailPath(dpFromQuery)) dpFromQuery else dpFromPath
            if (!isValidDetailPath(detailPath) || !seenDp.add(detailPath)) continue

            val subjectId = readAttr(attrs, "data-id").trim().takeIf { it.isNotEmpty() } ?: detailPath
            val title = readAttr(attrs, "data-title").trim().ifEmpty {
                Regex("""<h[1-6][^>]*>([\s\S]*?)</h[1-6]>""", RegexOption.IGNORE_CASE)
                    .find(body)?.groupValues?.get(1)
                    ?.replace(Regex("""<[^>]+>"""), " ")
                    ?.let { decodeHtmlEntities(it) }
                    .orEmpty()
            }
            if (title.length < 2) continue

            val year = readAttr(attrs, "data-year").trim().let { y ->
                Regex("""^(19\d{2}|20\d{2})""").find(y)?.groupValues?.get(1)
            }
            val dataType = readAttr(attrs, "data-type").trim().lowercase(Locale.US)
            val subjectType = if (dataType == "tv" || dataType == "series" || dataType == "2") 2 else 1
            val posterUrl = readAttr(attrs, "data-poster").trim().takeIf {
                it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
            }
            val hasAudioBadge = Regex("""Multi|Tamil|Dual|\d+\s*Audio""", RegexOption.IGNORE_CASE)
                .containsMatchIn(body)

            out.add(
                NetMirrorSearchCard(
                    subjectId = subjectId,
                    detailPath = detailPath,
                    watchUrl = fullWatchUrl,
                    title = title,
                    year = year,
                    subjectType = subjectType,
                    posterUrl = posterUrl,
                    hasAudioBadge = hasAudioBadge
                )
            )
        }
        return out
    }

    fun parseDetailJson(rawJson: String, fallbackDp: String): NetMirrorDetailData? {
        val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
        val data = root.optJSONObject("data") ?: root
        val subject = data.optJSONObject("subject") ?: return null
        val resource = data.optJSONObject("resource")

        val subjectId = subject.optString("subjectId", "").trim()
        val detailPath = subject.optString("detailPath", "").trim().ifEmpty { fallbackDp }
        val title = subject.optString("title", "").trim()
        if (subjectId.isEmpty() || !isValidDetailPath(detailPath) || title.isEmpty()) return null

        val subjectType = subject.optInt("subjectType", 1)
        val year = subject.optString("releaseDate", "").let { rd ->
            Regex("""(19\d{2}|20\d{2})""").find(rd)?.groupValues?.get(1)
        }
        val durationSeconds = subject.optInt("duration", 0)
        val genres = subject.optString("genre", "")
            .split(',', '/', '|')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(5)
        val description = subject.optString("description", "").trim().takeIf { it.isNotEmpty() }
        val imdbRating = subject.optString("imdbRatingValue", "").trim().takeIf {
            it.isNotEmpty() && it != "0" && it != "0.0"
        }
        val cover = subject.optJSONObject("cover")
        val posterUrl = cover?.optString("url", "")?.trim()?.takeIf {
            it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
        }

        val dubs = ArrayList<NetMirrorDubTrack>()
        val dubsArr = subject.optJSONArray("dubs")
        if (dubsArr != null) {
            for (i in 0 until dubsArr.length()) {
                val d = dubsArr.optJSONObject(i) ?: continue
                val dId = d.optString("subjectId", "").trim()
                val dDp = d.optString("detailPath", "").trim()
                val lanCode = d.optString("lanCode", "").trim()
                val lanName = d.optString("lanName", "").trim()
                val type = d.optInt("type", -1)
                if (dId.isEmpty() || !isValidDetailPath(dDp)) continue
                dubs.add(
                    NetMirrorDubTrack(
                        subjectId = dId,
                        detailPath = dDp,
                        lanCode = lanCode,
                        lanName = lanName,
                        displayLanguage = normalizeLanguageName(lanCode, lanName),
                        type = type
                    )
                )
            }
        }

        val seasons = ArrayList<NetMirrorSeasonInfo>()
        val seasonsArr = resource?.optJSONArray("seasons")
        if (seasonsArr != null) {
            for (i in 0 until seasonsArr.length()) {
                val s = seasonsArr.optJSONObject(i) ?: continue
                val se = s.optInt("se", 1).let { if (it <= 0) 1 else it }
                val maxEp = s.optInt("maxEp", 0).let { if (it <= 0) 1 else it }
                val resList = ArrayList<Int>()
                val resArr = s.optJSONArray("resolutions")
                if (resArr != null) {
                    for (rIdx in 0 until resArr.length()) {
                        val rObj = resArr.optJSONObject(rIdx)
                        val rVal = rObj?.optInt("resolution", 0) ?: resArr.optInt(rIdx, 0)
                        if (rVal > 0 && !resList.contains(rVal)) resList.add(rVal)
                    }
                }
                seasons.add(NetMirrorSeasonInfo(season = se, maxEpisode = maxEp, resolutions = resList))
            }
        }

        return NetMirrorDetailData(
            subjectId = subjectId,
            detailPath = detailPath,
            title = title,
            subjectType = if (subjectType == 2) 2 else 1,
            year = year,
            durationSeconds = durationSeconds,
            genres = genres,
            description = description,
            imdbRating = imdbRating,
            posterUrl = posterUrl,
            backdropUrl = posterUrl,
            dubs = dubs,
            seasons = seasons
        )
    }

    /**
     * Strict Tamil + Multi-Audio-containing-Tamil qualification:
     * - Ignores subtitle-only tracks (type != 0).
     * - Accepts ONLY when a real Tamil audio track exists (or fallback title indicates Tamil when dubs missing).
     * - Always orders "Tamil" at index 0 so default playback is Tamil, followed by other available audio languages.
     */
    fun extractQualifiedAudioTracks(
        detail: NetMirrorDetailData,
        season: Int = 0,
        episode: Int = 0
    ): List<MovieAudioLanguageOption> {
        val realAudioDubs = detail.dubs.filter { it.type == 0 }
        val dedupByLang = LinkedHashMap<String, MovieAudioLanguageOption>()

        for (d in realAudioDubs) {
            val lang = d.displayLanguage
            if (lang == "Unknown" || dedupByLang.containsKey(lang)) continue
            dedupByLang[lang] = MovieAudioLanguageOption(
                language = lang,
                detailPath = d.detailPath,
                downloadInfoUrl = buildDownloadInfoUrl(
                    subjectId = d.subjectId,
                    detailPath = d.detailPath,
                    season = season,
                    episode = episode,
                    subjectType = detail.subjectType
                ),
                label = if (lang == "Tamil") "Tamil (Default)" else lang
            )
        }

        val hasTamilDub = dedupByLang.containsKey("Tamil")
        if (dedupByLang.isEmpty()) {
            // If API returned zero audio dub entries, allow only if title/description explicitly states Tamil
            val textIndicatesTamil = Regex("""\btamil\b|தமிழ்""", RegexOption.IGNORE_CASE)
                .containsMatchIn("${detail.title} ${detail.description.orEmpty()}")
            if (!textIndicatesTamil) return emptyList()
            return listOf(
                MovieAudioLanguageOption(
                    language = "Tamil",
                    detailPath = detail.detailPath,
                    downloadInfoUrl = buildDownloadInfoUrl(
                        subjectId = detail.subjectId,
                        detailPath = detail.detailPath,
                        season = season,
                        episode = episode,
                        subjectType = detail.subjectType
                    ),
                    label = "Tamil (Default)"
                )
            )
        }

        if (!hasTamilDub) return emptyList()

        val ordered = ArrayList<MovieAudioLanguageOption>(dedupByLang.size)
        dedupByLang["Tamil"]?.let { ordered.add(it) }
        for ((lang, opt) in dedupByLang) {
            if (lang != "Tamil") ordered.add(opt)
        }
        return ordered
    }

    fun detailToCatalogItem(detail: NetMirrorDetailData): MovieCatalogItem? {
        val tracks = extractQualifiedAudioTracks(detail, season = 0, episode = 0)
        if (tracks.isEmpty()) return null
        val langs = tracks.map { it.language }
        val isMulti = langs.size > 1
        val isSeries = detail.subjectType == 2 || detail.seasons.isNotEmpty()
        val maxRes = detail.seasons.flatMap { it.resolutions }.maxOrNull()
        val qualityBadge = when {
            maxRes != null && maxRes >= 2160 -> "4K"
            maxRes != null && maxRes >= 1080 -> "1080p"
            maxRes != null && maxRes >= 720 -> "720p"
            else -> "1080p"
        }
        val audioBadge = if (isMulti) {
            "TAM+${langs.size - 1}"
        } else {
            "TAMIL"
        }
        val runtimeStr = if (detail.durationSeconds > 60) {
            val mins = detail.durationSeconds / 60
            if (mins >= 60) "${mins / 60}h ${mins % 60}m" else "${mins}m"
        } else null

        val descParts = ArrayList<String>(3)
        descParts.add("Audio: ${langs.joinToString(", ")}")
        if (isMulti) descParts.add("Multi-Audio (Tamil Default)")
        detail.description?.let { descParts.add(it) }

        return MovieCatalogItem(
            id = "nm:${detail.detailPath}",
            name = detail.title,
            posterUrl = detail.posterUrl,
            backgroundUrl = detail.backdropUrl ?: detail.posterUrl,
            releaseYear = detail.year,
            description = descParts.joinToString(" · "),
            imdbRating = detail.imdbRating,
            genres = detail.genres,
            runtime = runtimeStr,
            catalogSource = if (isMulti) {
                "NetMirror · Multi-Audio (${langs.joinToString("+")})"
            } else {
                "NetMirror · Tamil"
            },
            topicUrl = "$NETMIRROR_ORIGIN/watch/${detail.detailPath}?dp=${detail.detailPath}",
            qualityBadge = qualityBadge,
            audioBadge = audioBadge,
            isMultiAudio = isMulti,
            hasTamilAudio = true,
            isSeries = isSeries
        )
    }

    fun scoreSearchMatch(
        queryTitle: String,
        queryYear: String?,
        candTitle: String,
        candYear: String?
    ): Int {
        val normTarget = normalizeTitleForMatch(queryTitle)
        val normCand = normalizeTitleForMatch(candTitle)
        if (normTarget.isBlank() || normCand.isBlank()) return -1000

        val qYear = parseReleaseYear(queryYear)
        val cYear = parseReleaseYear(candYear)
        val yearBoost = if (qYear != null && cYear != null) {
            val diff = abs(qYear - cYear)
            when {
                diff == 0 -> 300
                diff == 1 -> 120
                diff <= 2 -> 20
                else -> -900
            }
        } else 0

        if (normTarget == normCand) return 1000 + yearBoost

        val qTokens = tokenizeTitle(queryTitle)
        val cTokens = tokenizeTitle(candTitle)
        if (qTokens.isEmpty() || cTokens.isEmpty()) return -1000

        val cSet = cTokens.toHashSet()
        val qSet = qTokens.toHashSet()
        val overlap = qSet.count { cSet.contains(it) }
        val recall = overlap.toDouble() / qSet.size.toDouble()
        val precision = overlap.toDouble() / cSet.size.toDouble()

        val base = when {
            recall == 1.0 && precision >= 0.65 -> 840
            recall >= 0.85 && precision >= 0.5 -> 680
            (normCand.startsWith(normTarget) || normTarget.startsWith(normCand)) && recall >= 0.7 -> 560
            else -> -1000
        }
        return if (base < 0) -1000 else base + yearBoost
    }

    fun parseDownloadInfoJson(rawJson: String): List<NetMirrorQualityFile> {
        val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return emptyList()
        val arr = root.optJSONArray("qualities")
            ?: root.optJSONObject("data")?.optJSONArray("qualities")
            ?: root.optJSONArray("downloads")
            ?: return emptyList()

        val out = ArrayList<NetMirrorQualityFile>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val rawUrl = o.optString("url", "").trim()
            if (rawUrl.isEmpty() || !MoviesNetworkClient.isSafePublicHttpUrl(rawUrl)) continue
            val resVal = o.optInt("res", o.optInt("resolution", 720))
            val qLabel = when {
                resVal >= 2160 -> "4K"
                resVal >= 1440 -> "1440p"
                resVal >= 1080 -> "1080p"
                resVal >= 720 -> "720p"
                resVal >= 480 -> "480p"
                else -> "${resVal}p"
            }
            val sizeBytes = o.optLong("size", 0L)
            out.add(
                NetMirrorQualityFile(
                    qualityLabel = qLabel,
                    resolution = resVal,
                    sizeBytes = sizeBytes,
                    sizeLabel = formatByteSize(sizeBytes),
                    url = rawUrl
                )
            )
        }
        return out.sortedByDescending { it.resolution }
    }

    suspend fun fetchNetMirrorDetail(
        detailPath: String,
        skipCache: Boolean = false
    ): NetMirrorDetailData? = withContext(Dispatchers.IO) {
        val cleanDp = detailPath.trim()
        if (!isValidDetailPath(cleanDp)) return@withContext null

        if (!skipCache) {
            detailCache[cleanDp]?.let { (ts, data) ->
                if (System.currentTimeMillis() - ts < DETAIL_TTL_MS) return@withContext data
            }
        }

        val url = "$AONEROOM_DETAIL_API?detailPath=${URLEncoder.encode(cleanDp, "UTF-8")}"
        val raw = runCatching {
            MoviesNetworkClient.getString(
                url = url,
                headers = mapOf(
                    "Accept" to "application/json, text/plain, */*",
                    "Referer" to "$NETMIRROR_ORIGIN/"
                ),
                timeoutMs = 4_200L,
                maxRetries = 0
            )
        }.getOrNull() ?: return@withContext null

        val parsed = parseDetailJson(raw, cleanDp) ?: return@withContext null
        detailCache[cleanDp] = System.currentTimeMillis() to parsed
        parsed
    }

    suspend fun fetchNetMirrorSearchCards(queryUrl: String): List<NetMirrorSearchCard> = withContext(Dispatchers.IO) {
        if (!isNetMirrorRelatedUrl(queryUrl) || !MoviesNetworkClient.isSafePublicHttpUrl(queryUrl)) {
            return@withContext emptyList()
        }
        val html = runCatching {
            MoviesNetworkClient.getString(
                url = queryUrl,
                headers = mapOf(
                    "Accept" to "text/html,application/xhtml+xml,*/*",
                    "Referer" to "$NETMIRROR_ORIGIN/"
                ),
                timeoutMs = 4_200L,
                maxRetries = 0
            )
        }.getOrNull() ?: return@withContext emptyList()
        parseSearchCardsHtml(html)
    }

    private suspend fun qualifyCardsToCatalog(
        cards: List<NetMirrorSearchCard>,
        limit: Int = 24,
        skipCache: Boolean = false
    ): List<MovieCatalogItem> = coroutineScope {
        val candidates = cards.distinctBy { it.detailPath }.take(limit + 12)
        val details = candidates.map { card ->
            async {
                try {
                    card to fetchNetMirrorDetail(card.detailPath, skipCache)
                } catch (ce: CancellationException) {
                    throw ce
                } catch (_: Throwable) {
                    card to null
                }
            }
        }.awaitAll()

        val out = ArrayList<MovieCatalogItem>(limit)
        val seenIds = HashSet<String>()
        for ((card, detail) in details) {
            if (out.size >= limit) break
            val item = detail?.let { detailToCatalogItem(it) } ?: continue
            val mergedItem = item.copy(
                posterUrl = item.posterUrl ?: card.posterUrl,
                backgroundUrl = item.backgroundUrl ?: card.posterUrl
            )
            if (seenIds.add(mergedItem.id)) {
                out.add(mergedItem)
            }
        }
        out
    }

    suspend fun fetchNetMirrorTamilCatalog(
        limit: Int = 28,
        skipCache: Boolean = false
    ): List<MovieCatalogItem> = withContext(Dispatchers.IO) {
        if (!skipCache) {
            val existing = synchronized(catalogLock) { cachedCatalog }
            if (existing != null && System.currentTimeMillis() - existing.first < CATALOG_TTL_MS && existing.second.isNotEmpty()) {
                return@withContext existing.second
            }
        }

        coroutineScope {
            val browseDef = async { fetchNetMirrorSearchCards("$NETMIRROR_ORIGIN/browse/tamil-movies/") }
            val tamilSearchDef = async { fetchNetMirrorSearchCards("$NETMIRROR_ORIGIN/search?q=tamil") }
            val mergedCards = ArrayList<NetMirrorSearchCard>()
            val seenDp = HashSet<String>()
            for (c in browseDef.await() + tamilSearchDef.await()) {
                if (seenDp.add(c.detailPath)) mergedCards.add(c)
            }
            val qualified = qualifyCardsToCatalog(mergedCards, limit = limit, skipCache = skipCache)
            if (qualified.isNotEmpty()) {
                synchronized(catalogLock) {
                    cachedCatalog = System.currentTimeMillis() to qualified
                }
            }
            qualified
        }
    }

    suspend fun searchNetMirrorTamilCatalog(
        query: String,
        limit: Int = 14,
        skipCache: Boolean = false
    ): List<MovieCatalogItem> = withContext(Dispatchers.IO) {
        val clean = query.trim()
        if (clean.length < 2) return@withContext emptyList()
        val key = clean.lowercase(Locale.US)
        if (!skipCache) {
            searchCache[key]?.let { (ts, items) ->
                if (System.currentTimeMillis() - ts < SEARCH_TTL_MS) return@withContext items
            }
        }

        val url = "$NETMIRROR_ORIGIN/search?q=${URLEncoder.encode(clean, "UTF-8")}"
        val cards = fetchNetMirrorSearchCards(url)
        if (cards.isEmpty()) return@withContext emptyList()

        val sortedCards = cards
            .map { c -> c to scoreSearchMatch(clean, null, c.title, c.year) }
            .sortedByDescending { it.second }
            .map { it.first }

        val qualified = qualifyCardsToCatalog(sortedCards, limit = limit, skipCache = skipCache)
        if (qualified.isNotEmpty()) {
            searchCache[key] = System.currentTimeMillis() to qualified
        }
        qualified
    }

    suspend fun fetchNetMirrorStreamsForTarget(
        movieId: String,
        title: String?,
        year: String? = null,
        detailPathHint: String? = null,
        season: Int? = null,
        episode: Int? = null,
        forceRefresh: Boolean = false
    ): List<MovieStreamOption> = withContext(Dispatchers.IO) {
        val isSeriesReq = season != null && season > 0 && episode != null && episode > 0
        val explicitDp = when {
            movieId.startsWith("nm:") -> movieId.removePrefix("nm:").trim()
            isValidDetailPath(detailPathHint) -> detailPathHint!!.trim()
            else -> null
        }

        val se = if (isSeriesReq) season!! else 0
        val ep = if (isSeriesReq) episode!! else 0
        var prefetchedDlUrl: String? = null
        var prefetchedDlFiles: List<NetMirrorQualityFile>? = null

        var matchedDetail: NetMirrorDetailData? = null
        if (isValidDetailPath(explicitDp)) {
            matchedDetail = fetchNetMirrorDetail(explicitDp!!, skipCache = forceRefresh)
        }

        if (matchedDetail == null) {
            val cleanTitle = title?.trim().orEmpty()
            if (cleanTitle.length < 2) return@withContext emptyList()

            val searchQuery = normalizeTitleForMatch(cleanTitle).ifBlank { cleanTitle }
            val cards = fetchNetMirrorSearchCards("$NETMIRROR_ORIGIN/search?q=${URLEncoder.encode(searchQuery, "UTF-8")}")
            if (cards.isEmpty()) return@withContext emptyList()

            val scored = cards.mapNotNull { c ->
                val s = scoreSearchMatch(cleanTitle, year, c.title, c.year)
                if (s < 540) null else {
                    val typeBoost = if (isSeriesReq && c.subjectType == 2) 160 else if (!isSeriesReq && c.subjectType == 1) 120 else 0
                    c to (s + typeBoost)
                }
            }.sortedByDescending { it.second }.take(3)

            if (scored.isEmpty()) return@withContext emptyList()
            val topCand = scored.first().first
            val candidatePrefetchUrl = if (topCand.subjectId.isNotBlank()) {
                buildDownloadInfoUrl(
                    subjectId = topCand.subjectId,
                    detailPath = topCand.detailPath,
                    season = se,
                    episode = ep,
                    subjectType = if (isSeriesReq) 2 else 1
                )
            } else null

            val (detailResults, prefetched) = coroutineScope {
                val detDefs = scored.map { (cand, _) ->
                    async {
                        val det = fetchNetMirrorDetail(cand.detailPath, skipCache = forceRefresh) ?: return@async null
                        val qualifiedTracks = extractQualifiedAudioTracks(det)
                        if (qualifiedTracks.isNotEmpty()) det else null
                    }
                }
                val pfDef = async<List<NetMirrorQualityFile>?> {
                    if (candidatePrefetchUrl != null) fetchNetMirrorDownloadInfo(candidatePrefetchUrl) else null
                }
                detDefs.awaitAll() to pfDef.await()
            }
            matchedDetail = detailResults.firstOrNull { it != null }
            if (candidatePrefetchUrl != null && !prefetched.isNullOrEmpty()) {
                prefetchedDlUrl = candidatePrefetchUrl
                prefetchedDlFiles = prefetched
            }
        }

        val detail = matchedDetail ?: return@withContext emptyList()
        val audioTracks = extractQualifiedAudioTracks(detail, season = se, episode = ep)
        if (audioTracks.isEmpty()) return@withContext emptyList()

        // Default audio track at index 0 is ALWAYS Tamil
        val tamilTrack = audioTracks.first()
        val pfFiles = prefetchedDlFiles
        val dlResult = if (prefetchedDlUrl == tamilTrack.downloadInfoUrl && !pfFiles.isNullOrEmpty()) {
            pfFiles
        } else {
            fetchNetMirrorDownloadInfo(tamilTrack.downloadInfoUrl)
        }
        val qualities = dlResult.ifEmpty {
            val fallbackRes = detail.seasons.flatMap { it.resolutions }.ifEmpty { listOf(1080, 720) }.distinct().sortedDescending()
            fallbackRes.map { r ->
                val ql = when {
                    r >= 2160 -> "4K"
                    r >= 1080 -> "1080p"
                    r >= 720 -> "720p"
                    else -> "480p"
                }
                NetMirrorQualityFile(ql, r, 0L, null, tamilTrack.downloadInfoUrl)
            }
        }

        val allLangs = audioTracks.map { it.language }
        val isMulti = allLangs.size > 1
        val audioLabel = if (isMulti) "${allLangs.joinToString(" + ")} (Multi)" else "Tamil"

        val out = ArrayList<MovieStreamOption>(qualities.size)
        for ((idx, q) in qualities.withIndex()) {
            val qRank = when (q.qualityLabel.uppercase(Locale.US)) {
                "4K" -> 500
                "1440P" -> 450
                "1080P" -> 400
                "720P" -> 300
                "480P" -> 180
                else -> 220
            }
            val qBoost = when (q.qualityLabel.lowercase(Locale.US)) {
                "1080p" -> 320
                "4k" -> 290
                "720p" -> 220
                else -> 120
            }
            val isDirectResolved = isNetMirrorCdnUrl(q.url)
            val displayTitle = buildString {
                append(detail.title)
                if (isSeriesReq) append(" · S${se.toString().padStart(2, '0')}E${ep.toString().padStart(2, '0')}")
                append(" · ${q.qualityLabel}")
                if (isMulti) append(" · Multi-Audio (${allLangs.joinToString(", ")})")
            }

            out.add(
                MovieStreamOption(
                    id = "nm_${detail.subjectId}_${se}_${ep}_${q.qualityLabel}_$idx",
                    title = displayTitle,
                    displayTitle = displayTitle,
                    sourceAddon = "NetMirror Direct",
                    providerName = if (isMulti) "NetMirror · Multi-Audio" else "NetMirror · Tamil",
                    qualityLabel = q.qualityLabel,
                    qualityRank = qRank,
                    audioLabel = audioLabel,
                    audioLanguages = allLangs,
                    isTamilOrDual = true,
                    isPureTamil = !isMulti,
                    isMultiAudio = isMulti,
                    sizeLabel = q.sizeLabel,
                    seeders = 98,
                    directUrl = if (isDirectResolved) q.url else null,
                    infoHash = null,
                    fileIdx = null,
                    filename = "${detail.title} (${q.qualityLabel}).mp4",
                    userAgent = null,
                    referer = NETMIRROR_CDN_REFERER,
                    sourcesTrackers = emptyList(),
                    fastPlayScore = 5800 + qBoost,
                    isFastRecommended = idx == 0,
                    pendingResolveUrl = tamilTrack.downloadInfoUrl,
                    needsResolve = !isDirectResolved,
                    audioTrackOptions = audioTracks
                )
            )
        }
        out
    }

    suspend fun fetchNetMirrorSeriesEpisodes(
        seriesId: String,
        title: String? = null,
        year: String? = null,
        detailPathHint: String? = null,
        requestedQuality: String = "1080p",
        skipCache: Boolean = false
    ): SeriesEpisodesResult? = withContext(Dispatchers.IO) {
        val cacheKey = "${seriesId.lowercase(Locale.US)}|${requestedQuality.lowercase(Locale.US)}|nm"
        if (!skipCache) {
            episodesCache[cacheKey]?.let { (ts, res) ->
                if (System.currentTimeMillis() - ts < EPISODES_TTL_MS) return@withContext res
            }
        }

        val explicitDp = when {
            seriesId.startsWith("nm:") -> seriesId.removePrefix("nm:").trim()
            isValidDetailPath(detailPathHint) -> detailPathHint!!.trim()
            else -> null
        }

        var detail: NetMirrorDetailData? = if (isValidDetailPath(explicitDp)) {
            fetchNetMirrorDetail(explicitDp!!, skipCache = skipCache)
        } else null

        if (detail == null) {
            val cleanTitle = title?.trim().orEmpty()
            if (cleanTitle.length < 2) return@withContext null
            val q = normalizeTitleForMatch(cleanTitle).ifBlank { cleanTitle }
            val cards = fetchNetMirrorSearchCards("$NETMIRROR_ORIGIN/search?q=${URLEncoder.encode(q, "UTF-8")}")
            val scored = cards.mapNotNull { c ->
                val s = scoreSearchMatch(cleanTitle, year, c.title, c.year)
                if (s < 540) null else c to (s + if (c.subjectType == 2) 180 else -120)
            }.sortedByDescending { it.second }.take(3)

            for ((cand, _) in scored) {
                val d = fetchNetMirrorDetail(cand.detailPath, skipCache = skipCache) ?: continue
                if (d.seasons.isNotEmpty() && extractQualifiedAudioTracks(d).isNotEmpty()) {
                    detail = d
                    break
                }
            }
        }

        val targetDetail = detail ?: return@withContext null
        if (targetDetail.seasons.isEmpty()) return@withContext null
        if (extractQualifiedAudioTracks(targetDetail).isEmpty()) return@withContext null

        val allRes = targetDetail.seasons.flatMap { it.resolutions }.distinct().sortedDescending()
        val availableQualities = allRes.mapNotNull { r ->
            when {
                r >= 2160 -> "4K"
                r >= 1080 -> "1080p"
                r >= 720 -> "720p"
                r >= 480 -> "480p"
                else -> null
            }
        }.distinct().ifEmpty { listOf("1080p", "720p") }

        val selectedQuality = availableQualities.firstOrNull {
            it.equals(requestedQuality, ignoreCase = true)
        } ?: availableQualities.first()

        val episodes = ArrayList<SeriesEpisodeOption>()
        val seasonsList = ArrayList<Int>()
        for (sInfo in targetDetail.seasons.sortedBy { it.season }) {
            seasonsList.add(sInfo.season)
            val maxEp = sInfo.maxEpisode.coerceIn(1, 200)
            for (epNum in 1..maxEp) {
                val epTracks = extractQualifiedAudioTracks(targetDetail, season = sInfo.season, episode = epNum)
                if (epTracks.isEmpty()) continue
                val tamilTrack = epTracks.first()
                val langs = epTracks.map { it.language }
                val audioLabel = if (langs.size > 1) "${langs.joinToString(" + ")} (Multi)" else "Tamil"
                episodes.add(
                    SeriesEpisodeOption(
                        id = "${targetDetail.detailPath}_s${sInfo.season}_e$epNum",
                        season = sInfo.season,
                        episode = epNum,
                        label = "Episode $epNum",
                        title = "",
                        filename = "${targetDetail.title}.S${sInfo.season.toString().padStart(2, '0')}E${epNum.toString().padStart(2, '0')}.$selectedQuality.mp4",
                        sizeLabel = null,
                        sizeBytes = 0L,
                        qualityLabel = selectedQuality,
                        audioLabel = audioLabel,
                        infoHash = "",
                        fileIdx = epNum,
                        sourcesTrackers = emptyList(),
                        resolveOnPlay = false,
                        pendingResolveUrl = tamilTrack.downloadInfoUrl,
                        referer = NETMIRROR_CDN_REFERER,
                        sourceAddon = "NetMirror Direct",
                        audioTrackOptions = epTracks
                    )
                )
            }
        }

        if (episodes.isEmpty()) return@withContext null

        val result = SeriesEpisodesResult(
            seriesId = seriesId,
            requestedQuality = requestedQuality,
            selectedQuality = selectedQuality,
            usedFallbackQuality = !selectedQuality.equals(requestedQuality, ignoreCase = true),
            fallbackMessage = if (!selectedQuality.equals(requestedQuality, ignoreCase = true)) {
                "Showing $selectedQuality episodes from NetMirror"
            } else null,
            availableQualities = availableQualities,
            seasons = seasonsList.distinct().sorted(),
            episodes = episodes
        )
        episodesCache[cacheKey] = System.currentTimeMillis() to result
        result
    }

    suspend fun fetchNetMirrorDownloadInfo(downloadInfoUrl: String): List<NetMirrorQualityFile> = withContext(Dispatchers.IO) {
        if (!isNetMirrorRelatedUrl(downloadInfoUrl) || !MoviesNetworkClient.isSafePublicHttpUrl(downloadInfoUrl)) {
            return@withContext emptyList()
        }
        val raw = runCatching {
            MoviesNetworkClient.getString(
                url = downloadInfoUrl,
                headers = mapOf(
                    "Accept" to "application/json, text/plain, */*",
                    "Referer" to "$NETMIRROR_ORIGIN/"
                ),
                timeoutMs = 4_200L,
                maxRetries = 0
            )
        }.getOrNull() ?: return@withContext emptyList()
        parseDownloadInfoJson(raw)
    }

    suspend fun resolveNetMirrorDownloadUrl(
        initialUrl: String,
        preferredQuality: String? = null
    ): NetMirrorResolveResult = withContext(Dispatchers.IO) {
        val clean = initialUrl.trim()
        if (!isNetMirrorRelatedUrl(clean) || !MoviesNetworkClient.isSafePublicHttpUrl(clean)) {
            return@withContext NetMirrorResolveResult(ok = false, error = "Blocked non-NetMirror URL")
        }

        if (isNetMirrorCdnUrl(clean)) {
            return@withContext NetMirrorResolveResult(
                ok = true,
                finalUrl = clean,
                contentType = "video/mp4",
                referer = NETMIRROR_CDN_REFERER,
                origin = NETMIRROR_CDN_ORIGIN,
                userAgent = MoviesNetworkClient.pickProfile("123movienow.cc").userAgent
            )
        }

        val files = fetchNetMirrorDownloadInfo(clean)
        if (files.isEmpty()) {
            return@withContext NetMirrorResolveResult(
                ok = false,
                error = "NetMirror did not return any playable MP4 qualities."
            )
        }

        val targetRes = when (preferredQuality?.trim()?.uppercase(Locale.US)) {
            "4K", "2160P" -> 2160
            "1440P" -> 1440
            "1080P" -> 1080
            "720P" -> 720
            "480P" -> 480
            else -> 1080
        }
        val chosen = files.firstOrNull { it.resolution == targetRes }
            ?: files.firstOrNull { it.resolution <= targetRes }
            ?: files.first()

        NetMirrorResolveResult(
            ok = true,
            finalUrl = chosen.url,
            sizeLabel = chosen.sizeLabel,
            contentType = "video/mp4",
            referer = NETMIRROR_CDN_REFERER,
            origin = NETMIRROR_CDN_ORIGIN,
            userAgent = MoviesNetworkClient.pickProfile("123movienow.cc").userAgent
        )
    }
}
