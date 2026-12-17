package com.mxclone.player.movies

import android.content.Context
import android.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

object StremioMoviesRepository {
    const val MEDIAFUSION_BASE_URL = "https://mediafusion.elfhosted.com"
    const val CINEMETA_BASE_URL = "https://v3-cinemeta.strem.io"
    const val TORRENTSDB_BASE_URL = "https://torrentsdb.com"
    const val TORRENTIO_BASE_URL = "https://torrentio.strem.fun"
    const val COMET_BASE_URL = "https://comet.elfhosted.com"

    private val TAMILMV_MIRRORS = listOf(
        "https://www.1tamilmv.de",
        "https://www.1tamilmv.pizza",
        "https://www.1tamilmv.fi"
    )
    private val discoveredTamilMvMirrors = ConcurrentHashMap.newKeySet<String>().apply {
        addAll(TAMILMV_MIRRORS)
    }

    private fun registerDiscoveredMirrorsFromHtml(html: String) {
        val rx = Regex("""https?://(?:www\.)?1tamilmv\.[a-z]{2,10}""", RegexOption.IGNORE_CASE)
        for (m in rx.findAll(html)) {
            val url = m.value.lowercase(Locale.US).trimEnd('/')
            if (!url.contains("1tamilmv.pink")) {
                discoveredTamilMvMirrors.add(url.replace("http://", "https://"))
            }
        }
    }

    private fun getOrderedTamilMvMirrors(preferred: String? = null): List<String> {
        val ordered = ArrayList<String>(6)
        if (!preferred.isNullOrBlank()) ordered.add(preferred)
        for (m in TAMILMV_MIRRORS) {
            if (!ordered.contains(m)) ordered.add(m)
        }
        for (m in discoveredTamilMvMirrors) {
            if (!ordered.contains(m)) ordered.add(m)
        }
        return ordered
    }

    private val DEFAULT_TAMIL_CATALOGS = listOf(
        MovieCatalogDescriptor("tamil_hdrip", "MediaFusion · Latest Tamil HD", MEDIAFUSION_BASE_URL),
        MovieCatalogDescriptor("tamil_tcrip", "MediaFusion · Tamil New Releases", MEDIAFUSION_BASE_URL),
        MovieCatalogDescriptor("tamil_dubbed", "MediaFusion · Tamil Dubbed", MEDIAFUSION_BASE_URL),
        MovieCatalogDescriptor("tamil_old", "MediaFusion · Classic Tamil Hits", MEDIAFUSION_BASE_URL)
    )

    private val TAMIL_ONLY_REGEX = Regex("""\b(tamil|tam)\b|தமிழ்""", RegexOption.IGNORE_CASE)
    private val MULTI_AUDIO_REGEX = Regex("""\b(multi[\s._-]*audio|dual[\s._-]*audio)\b|\+""", RegexOption.IGNORE_CASE)
    private val SERIES_EPISODE_REGEX = Regex("""\b(s\d{1,3}\s*ep|ep\s*\(\d+|bigg\s*boss|season\s*\d+)\b""", RegexOption.IGNORE_CASE)
    private val NON_MOVIE_ENTRY_REGEX = Regex(
        """\b(flac|alac|mp3\s*songs?|video\s*song|audio\s*launch|music\s*video\s*album|yt-dl|soundtrack|bgm|teaser|trailer|glimpse|promo)\b""",
        RegexOption.IGNORE_CASE
    )
    private val NON_TAMIL_ONLY_TITLE_REGEX = Regex(
        """\b(telugu|malayalam|hindi|kannada|english|bengali|marathi|punjabi|korean)\b""",
        RegexOption.IGNORE_CASE
    )
    private val RESOLUTION_REGEX = Regex(
        """\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""",
        RegexOption.IGNORE_CASE
    )
    private val SEEDERS_REGEX = Regex("""👤\s*(\d+)""")
    private val SIZE_REGEX = Regex("""💾\s*([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
    private val MAGNET_SIZE_REGEX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
    private val ENGINE_REGEX = Regex("""⚙️\s*([^\n\r]+)""")
    private val IMDB_ID_REGEX = Regex("""imdb\.com/title/(tt\d+)""", RegexOption.IGNORE_CASE)
    private val YEAR_REGEX = Regex("""\((19\d{2}|20\d{2})\)""")

    private val TOPIC_LINK_REGEX = Regex(
        """<a[^>]+href=["']((?:https?://[^"']*?|/[^"']*?)/forums/topic/(\d+)-([^"'/]+)/?[^"']*)["'][^>]*>([\s\S]*?)</a>""",
        RegexOption.IGNORE_CASE
    )
    private val HOME_ROW_REGEX = Regex(
        """<strong[^>]*>((?:(?!</strong>|<a\b)[\s\S]){3,240}?)(?:</strong>\s*(?:<strong>\s*)?)?<a[^>]+href=["']((?:https?://[^"']*?|/[^"']*?)/forums/topic/(\d+)-([^"'/]+)/?)[^"']*["'][^>]*>([\s\S]*?)</a>""",
        RegexOption.IGNORE_CASE
    )
    private val MAGNET_LINK_REGEX = Regex(
        """href=["'](magnet:\?xt=urn:btih:([a-fA-F0-9]{32,40})[^"']*)["']""",
        RegexOption.IGNORE_CASE
    )

    private val HTML_HEADERS = mapOf(
        "Accept" to "text/html,application/xhtml+xml,application/json,*/*"
    )

    private fun parseSizeGb(sizeLabel: String?): Double {
        if (sizeLabel.isNullOrBlank()) return 2.2
        val m = Regex("""([\d.]+)\s*(GB|GIB|MB|MIB)""", RegexOption.IGNORE_CASE).find(sizeLabel) ?: return 2.2
        val n = m.groupValues[1].toDoubleOrNull() ?: return 2.2
        return if (m.groupValues[2].startsWith("M", ignoreCase = true)) n / 1024.0 else n
    }

    private fun computeFastPlayScore(
        qualityLabel: String,
        sizeLabel: String?,
        seeders: Int,
        isDirect: Boolean,
        titleText: String
    ): Int {
        return TorrentTrackersConfig.computeSmartStreamScore(
            qualityLabel = qualityLabel,
            sizeLabel = sizeLabel,
            seeders = seeders,
            isDirect = isDirect,
            titleText = titleText
        )
    }

    private data class PosterLookupMeta(
        val posterUrl: String? = null,
        val backgroundUrl: String? = null,
        val imdbId: String? = null,
        val imdbRating: String? = null,
        val description: String? = null,
        val genres: List<String> = emptyList()
    )

    private data class ImdbMetaRecord(
        val name: String? = null,
        val posterUrl: String? = null,
        val backgroundUrl: String? = null,
        val releaseYear: String? = null,
        val description: String? = null,
        val imdbRating: String? = null,
        val runtime: String? = null,
        val genres: List<String> = emptyList()
    )

    private data class CuratedMarvelSeed(
        val imdbId: String,
        val fallbackName: String,
        val fallbackYear: String,
        val isSeries: Boolean
    )

    private data class TamilMvParsedEntry(
        val topicId: String,
        val topicUrl: String,
        val rawTitle: String,
        val cleanName: String,
        val year: String?,
        val audioLanguages: List<String>,
        val qualityBadge: String
    )

    private val DUBBED_ORIGIN_REGEX = Regex(
        """\b(hindi|hin|telugu|tel|malayalam|mal|kannada|kan|korean|kor|spanish|japanese|dubbed|original\s*audios|multi[\s._-]*audios?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val BROKEN_POSTER_REGEX = Regex(
        """\[redacted\]|placeholder|no[-_]?poster|default[-_]?poster""",
        RegexOption.IGNORE_CASE
    )
    private val MARVEL_MATCH_REGEX = Regex(
        """\b(marvel|avengers|iron man|captain america|thor|spider[-\s]?man|deadpool|wolverine|doctor strange|black panther|guardians of the galaxy|ant[-\s]?man|shang[-\s]?chi|eternals|thunderbolts|fantastic four|venom|x[-\s]?men|loki|wandavision|moon knight|daredevil|hawkeye|ms\.?\s*marvel|she[-\s]?hulk|agatha all along|secret invasion|what if|punisher|falcon and the winter soldier|ironheart|logan)\b""",
        RegexOption.IGNORE_CASE
    )
    private val MARVEL_EXCLUDE_REGEX = Regex(
        """\b(marvelous\s+mrs\.?\s*maisel|marvellous|marvelous\s+mornings|giannis)\b""",
        RegexOption.IGNORE_CASE
    )

    private val CURATED_MARVEL_MOVIES = listOf(
        CuratedMarvelSeed("tt6263850", "Deadpool & Wolverine", "2024", false),
        CuratedMarvelSeed("tt14513804", "Captain America: Brave New World", "2025", false),
        CuratedMarvelSeed("tt20969586", "Thunderbolts*", "2025", false),
        CuratedMarvelSeed("tt10676052", "The Fantastic Four: First Steps", "2025", false),
        CuratedMarvelSeed("tt10872600", "Spider-Man: No Way Home", "2021", false),
        CuratedMarvelSeed("tt4154796", "Avengers: Endgame", "2019", false),
        CuratedMarvelSeed("tt4154756", "Avengers: Infinity War", "2018", false),
        CuratedMarvelSeed("tt0848228", "The Avengers", "2012", false),
        CuratedMarvelSeed("tt2395427", "Avengers: Age of Ultron", "2015", false),
        CuratedMarvelSeed("tt3498820", "Captain America: Civil War", "2016", false),
        CuratedMarvelSeed("tt1843866", "Captain America: The Winter Soldier", "2014", false),
        CuratedMarvelSeed("tt0371746", "Iron Man", "2008", false),
        CuratedMarvelSeed("tt1228705", "Iron Man 2", "2010", false),
        CuratedMarvelSeed("tt1300854", "Iron Man 3", "2013", false),
        CuratedMarvelSeed("tt3501632", "Thor: Ragnarok", "2017", false),
        CuratedMarvelSeed("tt10648342", "Thor: Love and Thunder", "2022", false),
        CuratedMarvelSeed("tt1211837", "Doctor Strange", "2016", false),
        CuratedMarvelSeed("tt9419884", "Doctor Strange in the Multiverse of Madness", "2022", false),
        CuratedMarvelSeed("tt2015381", "Guardians of the Galaxy", "2014", false),
        CuratedMarvelSeed("tt6791350", "Guardians of the Galaxy Vol. 3", "2023", false),
        CuratedMarvelSeed("tt1825683", "Black Panther", "2018", false),
        CuratedMarvelSeed("tt9114286", "Black Panther: Wakanda Forever", "2022", false),
        CuratedMarvelSeed("tt2250912", "Spider-Man: Homecoming", "2017", false),
        CuratedMarvelSeed("tt6320628", "Spider-Man: Far From Home", "2019", false),
        CuratedMarvelSeed("tt9362722", "Spider-Man: Across the Spider-Verse", "2023", false),
        CuratedMarvelSeed("tt0478970", "Ant-Man", "2015", false),
        CuratedMarvelSeed("tt9376612", "Shang-Chi and the Legend of the Ten Rings", "2021", false),
        CuratedMarvelSeed("tt10676048", "The Marvels", "2023", false),
        CuratedMarvelSeed("tt16366836", "Venom: The Last Dance", "2024", false),
        CuratedMarvelSeed("tt3315342", "Logan", "2017", false)
    )

    private val CURATED_MARVEL_SERIES = listOf(
        CuratedMarvelSeed("tt18923754", "Daredevil: Born Again", "2025", true),
        CuratedMarvelSeed("tt9140554", "Loki", "2021", true),
        CuratedMarvelSeed("tt9140560", "WandaVision", "2021", true),
        CuratedMarvelSeed("tt10234724", "Moon Knight", "2022", true),
        CuratedMarvelSeed("tt15571732", "Agatha All Along", "2024", true),
        CuratedMarvelSeed("tt10160804", "Hawkeye", "2021", true),
        CuratedMarvelSeed("tt10857164", "Ms. Marvel", "2022", true),
        CuratedMarvelSeed("tt9208876", "The Falcon and the Winter Soldier", "2021", true),
        CuratedMarvelSeed("tt10168312", "What If...?", "2021", true),
        CuratedMarvelSeed("tt10857160", "She-Hulk: Attorney at Law", "2022", true),
        CuratedMarvelSeed("tt13157618", "Secret Invasion", "2023", true),
        CuratedMarvelSeed("tt13966962", "Echo", "2024", true),
        CuratedMarvelSeed("tt16027074", "Your Friendly Neighborhood Spider-Man", "2025", true),
        CuratedMarvelSeed("tt16026746", "X-Men '97", "2024", true),
        CuratedMarvelSeed("tt3322312", "Marvel's Daredevil", "2015", true),
        CuratedMarvelSeed("tt5675620", "The Punisher", "2017", true),
        CuratedMarvelSeed("tt16027014", "Marvel Zombies", "2025", true)
    )

    private val posterCache = ConcurrentHashMap<String, PosterLookupMeta>()
    private val inFlightPosterLookups = ConcurrentHashMap<String, Deferred<PosterLookupMeta>>()
    private val imdbMetaCache = ConcurrentHashMap<String, ImdbMetaRecord>()
    private val topicHtmlCache = ConcurrentHashMap<String, Pair<String, Long>>()

    @Volatile
    private var cachedTmvBundle: Pair<Long, TamilMvLiveBundle>? = null

    @Volatile
    private var cachedMfSections: Pair<Long, List<MovieCategorySection>>? = null

    @Volatile
    private var cachedMarvelBundle: Triple<Long, List<MovieCatalogItem>, List<MovieCatalogItem>>? = null

    private fun sanitizePosterUrl(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (!trimmed.startsWith("http", ignoreCase = true)) return null
        if (BROKEN_POSTER_REGEX.containsMatchIn(trimmed)) return null
        return trimmed
    }

    private fun normalizeTitleKey(raw: String): String {
        return raw.lowercase(Locale.US)
            .replace("&", " and ")
            .replace(Regex("[^a-z0-9]"), "")
    }

    private fun extractTitleTokens(raw: String): List<String> {
        return raw.lowercase(Locale.US)
            .replace("&", " and ")
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 2 }
    }

    private fun parseStartYear(raw: String?): Int? {
        if (raw.isNullOrBlank()) return null
        return Regex("(19\\d{2}|20\\d{2})").find(raw)?.groupValues?.get(1)?.toIntOrNull()
    }

    private fun scorePosterCandidate(
        queryTitle: String,
        queryYear: String?,
        candTitle: String,
        candYear: String?
    ): Int {
        val qNorm = normalizeTitleKey(queryTitle)
        val cNorm = normalizeTitleKey(candTitle)
        if (qNorm.length < 2 || cNorm.length < 2) return -1000

        val qYear = parseStartYear(queryYear)
        val cYear = parseStartYear(candYear)
        val yearScore = when {
            qYear != null && cYear != null -> {
                val diff = kotlin.math.abs(qYear - cYear)
                when {
                    diff == 0 -> 320
                    diff == 1 -> 200
                    diff == 2 -> 40
                    else -> return -1000
                }
            }
            qYear != null && cYear == null -> -60
            else -> 0
        }

        if (qNorm == cNorm) return 720 + yearScore
        if (qNorm.length <= 3) return -1000

        val qTokens = extractTitleTokens(queryTitle)
        val cTokens = extractTitleTokens(candTitle)
        if (qTokens.isEmpty() || cTokens.isEmpty()) return -1000

        val cSet = cTokens.toHashSet()
        val qSet = qTokens.toHashSet()
        val qRecall = qTokens.count { cSet.contains(it) }.toDouble() / qTokens.size
        val cPrecision = cTokens.count { qSet.contains(it) }.toDouble() / cTokens.size
        val yearClose = qYear == null || cYear == null || kotlin.math.abs(qYear - cYear) <= 1

        if (qRecall == 1.0 && cPrecision >= 0.65 && yearClose) return 600 + yearScore
        if (qRecall >= 0.8 && cPrecision >= 0.75 && qTokens.size >= 2 && yearClose) return 560 + yearScore
        return -1000
    }

    @Volatile
    private var cachedHomeResult: Pair<Long, MoviesHomeResult>? = null

    data class MoviesSearchResult(
        val items: List<MovieCatalogItem>,
        val fromCache: Boolean,
        val cachedAtMs: Long
    )

    data class MovieStreamsFetchResult(
        val streams: List<MovieStreamOption>,
        val rawTotal: Int,
        val fromCache: Boolean,
        val cachedAtMs: Long
    )

    data class SeriesEpisodesFetchResult(
        val result: SeriesEpisodesResult,
        val fromCache: Boolean,
        val cachedAtMs: Long
    )

    fun readCachedHomeSync(context: Context): MoviesDiskCache.CachedHomePayload? {
        return MoviesDiskCache.readHomeCacheSync(context)
    }

    suspend fun loadHomeCatalogs(
        context: Context,
        forceRefresh: Boolean = false
    ): MoviesHomeResult = withContext(Dispatchers.IO) {
        val existingHome = cachedHomeResult
        if (!forceRefresh && existingHome != null && existingHome.first > System.currentTimeMillis()) {
            return@withContext existingHome.second
        }
        val diskPayload = if (!forceRefresh) MoviesDiskCache.readHomeCacheSync(context) else null
        if (!forceRefresh &&
            diskPayload != null &&
            !diskPayload.isStale &&
            diskPayload.result.sections.any { it.id.startsWith("tmv_") }
        ) {
            cachedHomeResult = (diskPayload.cachedAtMs + 90_000L) to diskPayload.result
            return@withContext diskPayload.result
        }
        coroutineScope {
            val tmvDeferred = async {
                withTimeoutOrNull(22_000L) {
                    try {
                        fetchLiveTamilMvBundle(forceRefresh)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        null
                    }
                }
            }
            val mfDeferred = async {
                withTimeoutOrNull(11_000L) {
                    try {
                        loadMediaFusionSections(forceRefresh)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        emptyList()
                    }
                } ?: emptyList()
            }

            val tmvBundle = tmvDeferred.await() ?: TamilMvLiveBundle(
                tamil = emptyList(),
                hollywood = emptyList(),
                dubbed = emptyList(),
                sections = emptyList(),
                signature = "",
                syncedAt = System.currentTimeMillis(),
                mirrorUsed = null
            )
            val mfSections = mfDeferred.await()
            val baseCombined = tmvBundle.sections + mfSections

            if (baseCombined.isNotEmpty()) {
                val enrichedBase = withTimeoutOrNull(5_500L) {
                    batchEnrichSectionsMetadata(baseCombined)
                } ?: baseCombined
                val marvelDef = async {
                    withTimeoutOrNull(5_500L) {
                        buildMarvelSections(enrichedBase)
                    } ?: buildInstantCuratedMarvelSections(enrichedBase)
                }
                val genreSections = buildGenreCategorySections(enrichedBase)
                val (marvelMovies, marvelSeries) = marvelDef.await()

                val ordered = ArrayList<MovieCategorySection>(enrichedBase.size + 10)
                val tmvTopIds = setOf("tmv_tamil", "tmv_hollywood", "tmv_dubbed")
                for (sec in enrichedBase) {
                    if (tmvTopIds.contains(sec.id)) ordered.add(sec)
                }
                if (marvelMovies != null) ordered.add(marvelMovies)
                if (marvelSeries != null) ordered.add(marvelSeries)
                ordered.addAll(genreSections)
                for (sec in enrichedBase) {
                    if (!tmvTopIds.contains(sec.id)) ordered.add(sec)
                }

                val finalSections = deduplicateSharedPosters(ordered)

                val result = MoviesHomeResult(
                    sections = finalSections,
                    activeSourceSummary = if (tmvBundle.mirrorUsed != null) {
                        "1TamilMV + MediaFusion + Marvel + Genres"
                    } else {
                        "MediaFusion + Marvel + Genres"
                    },
                    usedFallbackOnly = false,
                    tamilmvActiveMirror = tmvBundle.mirrorUsed,
                    tamilmvSignature = tmvBundle.signature,
                    tamilmvSyncedAt = tmvBundle.syncedAt
                )
                cachedHomeResult = (System.currentTimeMillis() + 90_000L) to result
                MoviesDiskCache.writeHomeCache(context, result)
                return@coroutineScope result
            }

            // Silent Cinemeta + Curated Marvel fallback
            val marvelFallbackDef = async {
                withTimeoutOrNull(5_000L) {
                    buildMarvelSections(emptyList())
                } ?: buildInstantCuratedMarvelSections(emptyList())
            }
            val fallbackSections = listOf(
                Triple("top", "Popular Movies (Cinemeta)", "Trending worldwide"),
                Triple("year", "New Releases (Cinemeta)", "Latest hits")
            ).map { (id, title, sub) ->
                async {
                    try {
                        val json = withTimeoutOrNull(7_000L) {
                            MoviesNetworkClient.getString("$CINEMETA_BASE_URL/catalog/movie/$id.json")
                        } ?: return@async null
                        val movies = parseMetasStrictTamil(JSONObject(json).optJSONArray("metas"), "Cinemeta", strictTamil = false)
                        if (movies.isNotEmpty()) {
                            MovieCategorySection(
                                id = "cinemeta_$id",
                                title = title,
                                subtitle = sub,
                                sourceTag = "Cinemeta",
                                movies = movies
                            )
                        } else null
                    } catch (_: Exception) {
                        null
                    }
                }
            }.awaitAll().filterNotNull().toMutableList()

            val (fallbackMarvelMovies, fallbackMarvelSeries) = marvelFallbackDef.await()
            if (fallbackMarvelSeries != null) fallbackSections.add(0, fallbackMarvelSeries)
            if (fallbackMarvelMovies != null) fallbackSections.add(0, fallbackMarvelMovies)

            if (fallbackSections.isEmpty()) {
                throw IllegalStateException("Unable to load movie catalogs. Check your internet connection.")
            }

            val fallbackResult = MoviesHomeResult(
                sections = fallbackSections,
                activeSourceSummary = "Marvel + Cinemeta Fallback",
                usedFallbackOnly = true
            )
            MoviesDiskCache.writeHomeCache(context, fallbackResult)
            fallbackResult
        }
    }

    private fun dedupeTamilMvEntries(lists: List<List<TamilMvParsedEntry>>): List<TamilMvParsedEntry> {
        val seen = HashSet<String>()
        val out = ArrayList<TamilMvParsedEntry>()
        for (list in lists) {
            for (item in list) {
                if (seen.add(item.topicId)) {
                    out.add(item)
                }
            }
        }
        return out
    }

    suspend fun fetchLiveTamilMvBundle(
        forceRefresh: Boolean = false
    ): TamilMvLiveBundle = withContext(Dispatchers.IO) {
        val existing = cachedTmvBundle
        if (!forceRefresh && existing != null && existing.first > System.currentTimeMillis()) {
            return@withContext existing.second
        }

        coroutineScope {
            val (mirrorHome, homeEntries) = fetchTamilMvHomeStructuredEntries()
            val webHdDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/11-web-hd-itunes-hd-bluray/", pages = 2, allowSeries = false, preferredMirror = mirrorHome) }
            val hollywoodDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/17-hollywood-movies-in-multi-audios/", pages = 2, allowSeries = false, preferredMirror = mirrorHome) }
            val hdRipsDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/12-hd-rips-dvd-rips-br-rips/", pages = 2, allowSeries = false, preferredMirror = mirrorHome) }
            val preDvdDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/10-predvd-dvdscr-cam-tc/", pages = 2, allowSeries = false, preferredMirror = mirrorHome) }
            val hdtvDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/14-hdtv-sdtv-hdtv-rips/", pages = 1, allowSeries = false, preferredMirror = mirrorHome) }
            val dvd9Def = async { fetchTamilMvForumEntries("/index.php?/forums/forum/13-dvd9-dvd5/", pages = 1, allowSeries = false, preferredMirror = mirrorHome) }
            val seriesDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/19-web-series-tv-shows/", pages = 2, allowSeries = true, preferredMirror = mirrorHome) }
            val engSeriesDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/55-web-series-tv-shows/", pages = 1, allowSeries = true, preferredMirror = mirrorHome) }
            val hinSeriesDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/66-web-series-tv-shows/", pages = 1, allowSeries = true, preferredMirror = mirrorHome) }
            val telSeriesDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/33-web-series-tv-shows/", pages = 1, allowSeries = true, preferredMirror = mirrorHome) }
            val malSeriesDef = async { fetchTamilMvForumEntries("/index.php?/forums/forum/44-web-series-tv-shows/", pages = 1, allowSeries = true, preferredMirror = mirrorHome) }

            val (mirrorWebHd, webHdEntries) = webHdDef.await()
            val (mirrorHollywood, hollywoodEntries) = hollywoodDef.await()
            val (mirrorHdRips, hdRipsEntries) = hdRipsDef.await()
            val (mirrorPreDvd, preDvdEntries) = preDvdDef.await()
            val (mirrorHdtv, hdtvEntries) = hdtvDef.await()
            val (mirrorDvd9, dvd9Entries) = dvd9Def.await()
            val (mirrorSeries, seriesEntries) = seriesDef.await()
            val (_, engSeriesEntries) = engSeriesDef.await()
            val (_, hinSeriesEntries) = hinSeriesDef.await()
            val (_, telSeriesEntries) = telSeriesDef.await()
            val (_, malSeriesEntries) = malSeriesDef.await()

            val hollywoodIds = hollywoodEntries.mapTo(HashSet()) { it.topicId }

            // Category 1: Latest Tamil Movies (expanded p1-p4, excludes Hollywood English releases)
            val rawTamilEntries = dedupeTamilMvEntries(
                listOf(homeEntries, webHdEntries, preDvdEntries, hdRipsEntries)
            ).filter { !hollywoodIds.contains(it.topicId) && !Regex("""\benglish\b""", RegexOption.IGNORE_CASE).containsMatchIn(it.rawTitle) }

            // Category 2: Hollywood Tamil (Forum 17 p1-p4)
            val rawHollywoodEntries = dedupeTamilMvEntries(listOf(hollywoodEntries))

            // Category 3: Tamil Dubbed (Forum 12 + HDTV + Multi-audio dubbed)
            val rawDubbedEntries = dedupeTamilMvEntries(
                listOf(
                    hdRipsEntries.filter {
                        !hollywoodIds.contains(it.topicId) &&
                            (it.audioLanguages.size > 1 || DUBBED_ORIGIN_REGEX.containsMatchIn(it.rawTitle))
                    },
                    hdtvEntries.filter {
                        !hollywoodIds.contains(it.topicId) &&
                            (it.audioLanguages.size > 1 || DUBBED_ORIGIN_REGEX.containsMatchIn(it.rawTitle))
                    },
                    dedupeTamilMvEntries(listOf(webHdEntries, preDvdEntries, homeEntries)).filter {
                        !hollywoodIds.contains(it.topicId) &&
                            (it.audioLanguages.size > 1 || Regex("""\bdubbed\b""", RegexOption.IGNORE_CASE).containsMatchIn(it.rawTitle))
                    }
                )
            )

            // Category 6: HDTV & DVD Classics
            val rawClassicsEntries = dedupeTamilMvEntries(listOf(hdtvEntries, dvd9Entries))

            // Category 8: Tamil Dubbed Web Series (Multi-Audio K-Drama/Hollywood/Hindi/Telugu/Malayalam series)
            val dubbedSeriesRx = Regex(
                """\b(eng|english|kor|korean|jap|japanese|chi|chinese|spanish|hindi|hin|telugu|tel|malayalam|mal|kannada|kan|dubbed|multi[\s._-]*audio)\b""",
                RegexOption.IGNORE_CASE
            )
            val rawDubbedSeriesEntries = dedupeTamilMvEntries(
                listOf(
                    seriesEntries.filter { it.audioLanguages.size > 1 || dubbedSeriesRx.containsMatchIn(it.rawTitle) },
                    engSeriesEntries,
                    hinSeriesEntries,
                    telSeriesEntries,
                    malSeriesEntries
                )
            )

            val tamilDef = async { enrichTamilMvEntries(rawTamilEntries, "1TamilMV · Tamil", 90, 10, "movie") }
            val hollywoodMoviesDef = async { enrichTamilMvEntries(rawHollywoodEntries, "1TamilMV · Hollywood", 80, 8, "movie") }
            val dubbedMoviesDef = async { enrichTamilMvEntries(rawDubbedEntries, "1TamilMV · Dubbed", 80, 8, "movie") }
            val dubbedSeriesDef = async { enrichTamilMvEntries(rawDubbedSeriesEntries, "1TamilMV · Dubbed Series", 90, 8, "series") }
            val webHdMoviesDef = async { enrichTamilMvEntries(webHdEntries, "1TamilMV · WEB-HD", 80, 6, "movie") }
            val preDvdMoviesDef = async { enrichTamilMvEntries(preDvdEntries, "1TamilMV · PreDVD", 60, 6, "movie") }
            val classicsMoviesDef = async { enrichTamilMvEntries(rawClassicsEntries, "1TamilMV · Classics", 60, 4, "movie") }
            val seriesMoviesDef = async { enrichTamilMvEntries(seriesEntries, "1TamilMV · Series", 70, 6, "series") }

            val tamilMovies = tamilDef.await()
            val hollywoodMovies = hollywoodMoviesDef.await()
            val dubbedMovies = dubbedMoviesDef.await()
            val dubbedSeries = dubbedSeriesDef.await()
            val webHdMovies = webHdMoviesDef.await()
            val preDvdMovies = preDvdMoviesDef.await()
            val classicsMovies = classicsMoviesDef.await()
            val seriesMovies = seriesMoviesDef.await()

            val built = ArrayList<MovieCategorySection>(8)
            if (tamilMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_tamil",
                        title = "1TamilMV · Latest Tamil Movies",
                        subtitle = "${tamilMovies.size} Tamil Audio",
                        sourceTag = "1TamilMV",
                        movies = tamilMovies
                    )
                )
            }
            if (hollywoodMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_hollywood",
                        title = "1TamilMV · Hollywood Tamil",
                        subtitle = "${hollywoodMovies.size} Multi-Audio",
                        sourceTag = "1TamilMV",
                        movies = hollywoodMovies
                    )
                )
            }
            if (dubbedMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_dubbed",
                        title = "1TamilMV · Tamil Dubbed",
                        subtitle = "${dubbedMovies.size} Dubbed HD",
                        sourceTag = "1TamilMV",
                        movies = dubbedMovies
                    )
                )
            }
            if (dubbedSeries.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_dubbed_series",
                        title = "1TamilMV · Tamil Dubbed Web Series",
                        subtitle = "${dubbedSeries.size} Dubbed & Multi-Audio",
                        sourceTag = "1TamilMV",
                        movies = dubbedSeries
                    )
                )
            }
            if (webHdMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_webhd",
                        title = "1TamilMV · 4K UHD & WEB-HD Tamil",
                        subtitle = "${webHdMovies.size} HD releases",
                        sourceTag = "1TamilMV",
                        movies = webHdMovies
                    )
                )
            }
            if (preDvdMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_predvd",
                        title = "1TamilMV · Theater / PreDVD",
                        subtitle = "${preDvdMovies.size} releases",
                        sourceTag = "1TamilMV",
                        movies = preDvdMovies
                    )
                )
            }
            if (classicsMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_classics",
                        title = "1TamilMV · HDTV & DVD Classics",
                        subtitle = "${classicsMovies.size} HDTV / DVD",
                        sourceTag = "1TamilMV",
                        movies = classicsMovies
                    )
                )
            }
            if (seriesMovies.isNotEmpty()) {
                built.add(
                    MovieCategorySection(
                        id = "tmv_series",
                        title = "1TamilMV · Tamil Web Series",
                        subtitle = "${seriesMovies.size} Tamil series",
                        sourceTag = "1TamilMV",
                        movies = seriesMovies
                    )
                )
            }

            val mirrorUsed = mirrorHome ?: mirrorHollywood ?: mirrorHdRips ?: mirrorWebHd
                ?: mirrorPreDvd ?: mirrorHdtv ?: mirrorDvd9 ?: mirrorSeries
            val syncedAt = System.currentTimeMillis()
            val signature = built.joinToString("|") { sec ->
                "${sec.id}:${sec.movies.take(15).joinToString(",") { it.id }}"
            }

            val bundle = TamilMvLiveBundle(
                tamil = tamilMovies,
                hollywood = hollywoodMovies,
                dubbed = dubbedMovies,
                sections = built,
                signature = signature,
                syncedAt = syncedAt,
                mirrorUsed = mirrorUsed
            )
            if (built.isNotEmpty()) {
                cachedTmvBundle = (syncedAt + 60_000L) to bundle
            }
            bundle
        }
    }

    private suspend fun fetchMediaFusionPaged(
        mediaType: String,
        catalogId: String,
        skips: List<Int>,
        sourceLabel: String,
        isSeriesCatalog: Boolean
    ): List<MovieCatalogItem> = coroutineScope {
        val lists = skips.map { skip ->
            async<List<MovieCatalogItem>> {
                try {
                    val url = if (skip > 0) {
                        "$MEDIAFUSION_BASE_URL/catalog/$mediaType/$catalogId/skip=$skip.json"
                    } else {
                        "$MEDIAFUSION_BASE_URL/catalog/$mediaType/$catalogId.json"
                    }
                    val json = MoviesNetworkClient.getString(url)
                    parseMetasStrictTamil(
                        JSONObject(json).optJSONArray("metas"),
                        sourceLabel,
                        strictTamil = true,
                        isSeriesCatalog = isSeriesCatalog
                    )
                } catch (_: Exception) {
                    emptyList<MovieCatalogItem>()
                }
            }
        }.awaitAll()
        val seen = HashSet<String>()
        val merged = ArrayList<MovieCatalogItem>()
        for (list in lists) {
            for (item in list) {
                if (seen.add(item.id)) merged.add(item)
            }
        }
        merged
    }

    private suspend fun loadMediaFusionSections(forceRefresh: Boolean = false): List<MovieCategorySection> = coroutineScope {
        val existing = cachedMfSections
        if (!forceRefresh && existing != null && existing.first > System.currentTimeMillis() && existing.second.isNotEmpty()) {
            return@coroutineScope existing.second
        }

        val hdripDef = async { fetchMediaFusionPaged("movie", "tamil_hdrip", listOf(0, 100, 200), "MediaFusion · Latest Tamil HD", false) }
        val tcripDef = async { fetchMediaFusionPaged("movie", "tamil_tcrip", listOf(0, 100), "MediaFusion · Tamil New Releases", false) }
        val dubbedDef = async { fetchMediaFusionPaged("movie", "tamil_dubbed", listOf(0, 100, 200), "MediaFusion · Tamil Dubbed", false) }
        val oldDef = async { fetchMediaFusionPaged("movie", "tamil_old", listOf(0, 100), "MediaFusion · Classic Tamil Hits", false) }
        val seriesDef = async { fetchMediaFusionPaged("series", "tamil_series", listOf(0, 100), "MediaFusion · Tamil Web Series", true) }
        val dubbedSeriesDef = async { fetchMediaFusionPaged("series", "tamil_dubbed", listOf(0), "MediaFusion · Tamil Dubbed Series", true) }
        val hdSeriesDef = async { fetchMediaFusionPaged("series", "tamil_hdrip", listOf(0), "MediaFusion · Tamil HD Series", true) }

        val hdrip = hdripDef.await()
        val tcrip = tcripDef.await()
        val dubbed = dubbedDef.await()
        val old = oldDef.await()
        val tamilSeries = seriesDef.await()
        val dubbedSeriesSeen = HashSet<String>()
        val dubbedSeriesMerged = ArrayList<MovieCatalogItem>()
        for (item in dubbedSeriesDef.await() + hdSeriesDef.await()) {
            if (dubbedSeriesSeen.add(item.id)) dubbedSeriesMerged.add(item)
        }

        val sections = ArrayList<MovieCategorySection>(6)
        if (tamilSeries.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "mf_tamil_series",
                    title = "MediaFusion · Tamil Web Series",
                    subtitle = "${tamilSeries.size} web series",
                    sourceTag = "MediaFusion",
                    movies = tamilSeries
                )
            )
        }
        if (dubbedSeriesMerged.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "mf_dubbed_series",
                    title = "MediaFusion · Tamil Dubbed & HD Series",
                    subtitle = "${dubbedSeriesMerged.size} series",
                    sourceTag = "MediaFusion",
                    movies = dubbedSeriesMerged
                )
            )
        }
        if (hdrip.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "tamil_hdrip",
                    title = "MediaFusion · Latest Tamil HD",
                    subtitle = "${hdrip.size} Tamil movies",
                    sourceTag = "MediaFusion",
                    movies = hdrip
                )
            )
        }
        if (tcrip.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "tamil_tcrip",
                    title = "MediaFusion · Tamil New Releases",
                    subtitle = "${tcrip.size} Tamil movies",
                    sourceTag = "MediaFusion",
                    movies = tcrip
                )
            )
        }
        if (dubbed.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "tamil_dubbed",
                    title = "MediaFusion · Tamil Dubbed",
                    subtitle = "${dubbed.size} Tamil movies",
                    sourceTag = "MediaFusion",
                    movies = dubbed
                )
            )
        }
        if (old.isNotEmpty()) {
            sections.add(
                MovieCategorySection(
                    id = "tamil_old",
                    title = "MediaFusion · Classic Tamil Hits",
                    subtitle = "${old.size} Tamil movies",
                    sourceTag = "MediaFusion",
                    movies = old
                )
            )
        }
        if (sections.isNotEmpty()) {
            cachedMfSections = (System.currentTimeMillis() + 5 * 60_000L) to sections
        }
        sections
    }

    private fun resolveTamilMvTopicUrl(rawHref: String, baseMirror: String): String {
        val clean = rawHref.substringBefore('#').trim()
        return if (clean.startsWith("http://", ignoreCase = true) || clean.startsWith("https://", ignoreCase = true)) {
            clean
        } else {
            val base = baseMirror.trimEnd('/')
            val path = if (clean.startsWith("/")) clean else "/$clean"
            "$base$path"
        }
    }

    private fun parseTopicsFromHtml(
        html: String,
        allowSeries: Boolean = false,
        requireTamil: Boolean = true,
        baseMirror: String = TAMILMV_MIRRORS.first()
    ): List<TamilMvParsedEntry> {
        val out = ArrayList<TamilMvParsedEntry>()
        val seen = HashSet<String>()
        for (m in TOPIC_LINK_REGEX.findAll(html)) {
            val topicUrl = resolveTamilMvTopicUrl(m.groupValues[1], baseMirror)
            val topicId = m.groupValues[2]
            val slug = m.groupValues[3]
            if (topicId == "183" || !seen.add(topicId)) continue

            val innerText = decodeHtmlEntities(m.groupValues[4].replace(Regex("<[^>]+>"), " "))
            if (innerText.length < 12 ||
                Regex("^(go to|page|last|view|reply|started by)", RegexOption.IGNORE_CASE).containsMatchIn(innerText)
            ) continue

            val combined = "$innerText ${slug.replace('-', ' ')}"
            if (NON_MOVIE_ENTRY_REGEX.containsMatchIn(combined)) continue
            if (requireTamil && !TAMIL_ONLY_REGEX.containsMatchIn(combined)) continue

            val (cleanName, year, isSeries) = cleanTamilMvTitle(innerText)
            if (!allowSeries && isSeries) continue
            if (cleanName.length < 2) continue

            val langs = extractAudioLanguages(combined).toMutableList()
            if (requireTamil && !langs.contains("Tamil")) langs.add(0, "Tamil")

            out.add(
                TamilMvParsedEntry(
                    topicId = topicId,
                    topicUrl = topicUrl,
                    rawTitle = innerText,
                    cleanName = cleanName,
                    year = year,
                    audioLanguages = if (langs.isNotEmpty()) langs else listOf("Tamil"),
                    qualityBadge = extractQualityBadge(combined) ?: "HD"
                )
            )
        }
        return out
    }

    private fun parseHomeStructuredHtml(base: String, html: String): List<TamilMvParsedEntry> {
        val out = ArrayList<TamilMvParsedEntry>()
        val seen = HashSet<String>()
        for (m in HOME_ROW_REGEX.findAll(html)) {
            val heading = decodeHtmlEntities(m.groupValues[1].replace(Regex("<[^>]+>"), " "))
            val topicUrl = resolveTamilMvTopicUrl(m.groupValues[2], base)
            val topicId = m.groupValues[3]
            val slug = m.groupValues[4]
            val specText = decodeHtmlEntities(m.groupValues[5].replace(Regex("<[^>]+>"), " "))

            if (topicId == "183" || !seen.add(topicId)) continue
            val combined = "$heading $specText ${slug.replace('-', ' ')}"
            if (NON_MOVIE_ENTRY_REGEX.containsMatchIn(combined)) continue
            if (!TAMIL_ONLY_REGEX.containsMatchIn(combined)) continue

            val (cleanName, year, isSeries) = cleanTamilMvTitle(heading)
            if (isSeries || cleanName.length < 2) continue

            val langs = extractAudioLanguages(combined).toMutableList()
            if (!langs.contains("Tamil")) langs.add(0, "Tamil")

            out.add(
                TamilMvParsedEntry(
                    topicId = topicId,
                    topicUrl = topicUrl,
                    rawTitle = heading,
                    cleanName = cleanName,
                    year = year,
                    audioLanguages = langs,
                    qualityBadge = extractQualityBadge(combined) ?: "HD"
                )
            )
        }
        if (out.isNotEmpty()) return out
        return parseTopicsFromHtml(html, allowSeries = false, requireTamil = true, baseMirror = base)
    }

    private suspend fun fetchTamilMvHomeStructuredEntries(): Pair<String?, List<TamilMvParsedEntry>> = coroutineScope {
        val mirrors = getOrderedTamilMvMirrors()
        val firstWin = kotlinx.coroutines.CompletableDeferred<Pair<String, List<TamilMvParsedEntry>>?>()
        val remaining = java.util.concurrent.atomic.AtomicInteger(mirrors.size)

        val jobs = mirrors.map { base ->
            async {
                try {
                    val html = MoviesNetworkClient.getString("$base/", HTML_HEADERS)
                    if (html.contains("/forums/topic/")) {
                        registerDiscoveredMirrorsFromHtml(html)
                        val entries = parseHomeStructuredHtml(base, html)
                        if (entries.isNotEmpty()) {
                            firstWin.complete(base to entries)
                        }
                    }
                } catch (_: Exception) {
                } finally {
                    if (remaining.decrementAndGet() == 0 && !firstWin.isCompleted) {
                        firstWin.complete(null)
                    }
                }
            }
        }

        val winner = withTimeoutOrNull(10_000L) {
            firstWin.await()
        }
        jobs.forEach { it.cancel() }
        if (winner != null) {
            winner.first to winner.second
        } else {
            null to emptyList()
        }
    }

    private suspend fun fetchTamilMvForumEntries(
        forumPath: String,
        pages: Int = 2,
        allowSeries: Boolean = false,
        preferredMirror: String? = null
    ): Pair<String?, List<TamilMvParsedEntry>> = coroutineScope {
        val cleanBase = if (forumPath.endsWith("/")) forumPath else "$forumPath/"
        val pagePaths = (1..maxOf(1, pages)).map { p ->
            if (p == 1) cleanBase else "${cleanBase}page/$p/"
        }

        val orderedMirrors = getOrderedTamilMvMirrors(preferredMirror)

        for (base in orderedMirrors) {
            try {
                val htmls = withTimeoutOrNull(9_500L) {
                    pagePaths.map { path ->
                        async<String> {
                            try {
                                MoviesNetworkClient.getString(
                                    "$base$path",
                                    HTML_HEADERS + ("Referer" to "$base/")
                                )
                            } catch (_: Exception) {
                                ""
                            }
                        }
                    }.awaitAll()
                }.orEmpty()

                val merged = ArrayList<TamilMvParsedEntry>()
                val seen = HashSet<String>()
                var anyValidForumHtml = false
                for (html in htmls) {
                    if (!html.contains("/forums/topic/")) continue
                    anyValidForumHtml = true
                    registerDiscoveredMirrorsFromHtml(html)
                    for (item in parseTopicsFromHtml(html, allowSeries = allowSeries, requireTamil = true, baseMirror = base)) {
                        if (seen.add(item.topicId)) {
                            merged.add(item)
                        }
                    }
                }
                if (merged.isNotEmpty() || anyValidForumHtml) return@coroutineScope base to merged
            } catch (_: Exception) {
            }
        }
        null to emptyList()
    }

    private suspend fun fetchTamilMvSearchEntries(query: String): List<TamilMvParsedEntry> {
        val q = query.trim()
        if (q.length < 2) return emptyList()
        val encoded = URLEncoder.encode(q, "UTF-8")
        for (base in getOrderedTamilMvMirrors()) {
            try {
                val html = MoviesNetworkClient.getString(
                    "$base/index.php?/search/&q=$encoded&type=forums_topic&sortby=newest",
                    HTML_HEADERS + ("Referer" to "$base/")
                )
                if (!html.contains("/forums/topic/")) continue
                registerDiscoveredMirrorsFromHtml(html)
                val entries = parseTopicsFromHtml(html, allowSeries = true, requireTamil = false, baseMirror = base)
                if (entries.isNotEmpty()) return entries
            } catch (_: Exception) {
            }
        }
        return emptyList()
    }

    private suspend fun enrichTamilMvEntries(
        entries: List<TamilMvParsedEntry>,
        catalogSource: String,
        limit: Int,
        maxPosterLookups: Int = 22,
        mediaType: String = "movie"
    ): List<MovieCatalogItem> = coroutineScope {
        val slice = entries.take(limit)
        val out = ArrayList<MovieCatalogItem>(slice.size)
        val batchSize = 24
        var start = 0
        while (start < slice.size) {
            val end = minOf(start + batchSize, slice.size)
            val batch = slice.subList(start, end)
            val resolved = batch.mapIndexed { offset, entry ->
                async<MovieCatalogItem> {
                    val idx = start + offset
                    val cacheKey = "$mediaType|${entry.cleanName.lowercase(Locale.US)}|${entry.year.orEmpty()}"
                    val meta = posterCache[cacheKey]
                        ?: if (idx < maxPosterLookups) {
                            lookupPosterMetaByTitle(entry.cleanName, entry.year, mediaType)
                        } else {
                            PosterLookupMeta()
                        }
                    val isMulti = entry.audioLanguages.size > 1
                    val audioBadge = if (isMulti) "TAM+${entry.audioLanguages.size - 1}" else "TAMIL"
                    val hasTamil = entry.audioLanguages.contains("Tamil") ||
                        TAMIL_ONLY_REGEX.containsMatchIn(entry.rawTitle)
                    MovieCatalogItem(
                        id = "tmv:${entry.topicId}",
                        name = entry.cleanName,
                        posterUrl = meta.posterUrl,
                        backgroundUrl = meta.backgroundUrl ?: meta.posterUrl,
                        releaseYear = entry.year,
                        description = meta.description ?: "${entry.rawTitle} · Audio: ${entry.audioLanguages.joinToString(" + ")}",
                        imdbRating = meta.imdbRating,
                        genres = meta.genres,
                        catalogSource = catalogSource,
                        imdbId = meta.imdbId,
                        topicUrl = entry.topicUrl,
                        qualityBadge = entry.qualityBadge,
                        audioBadge = audioBadge,
                        isMultiAudio = isMulti,
                        hasTamilAudio = hasTamil,
                        isSeries = mediaType == "series" || SERIES_EPISODE_REGEX.containsMatchIn(entry.rawTitle)
                    )
                }
            }.awaitAll()
            out.addAll(resolved)
            start = end
        }
        out
    }

    private data class SearchTarget(
        val url: String,
        val label: String,
        val strictTamil: Boolean,
        val isSeries: Boolean
    )

    private suspend fun queryCinemetaCatalog(
        type: String,
        cleanTitle: String,
        year: String?
    ): JSONObject? {
        return try {
            val encoded = URLEncoder.encode(cleanTitle, "UTF-8").replace("+", "%20")
            val json = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/catalog/$type/top/search=$encoded.json")
            val metas = JSONObject(json).optJSONArray("metas") ?: return null
            var best: JSONObject? = null
            var bestScore = 599
            for (i in 0 until metas.length()) {
                val obj = metas.optJSONObject(i) ?: continue
                val mName = obj.optString("name", "")
                val mYear = obj.optString("releaseInfo", obj.optString("year", ""))
                val score = scorePosterCandidate(cleanTitle, year, mName, mYear)
                if (score > bestScore) {
                    bestScore = score
                    best = obj
                }
            }
            best
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun lookupImdbSuggestion(
        cleanTitle: String,
        year: String?,
        mediaType: String
    ): Pair<String?, String?> {
        val alpha = cleanTitle.lowercase(Locale.US).replace(Regex("[^a-z0-9]"), "").firstOrNull() ?: return null to null
        return try {
            val slug = cleanTitle.lowercase(Locale.US)
                .replace(Regex("[^a-z0-9\\s]"), " ")
                .trim()
                .replace(Regex("\\s+"), "_")
            if (slug.length < 2) return null to null
            val encoded = URLEncoder.encode(slug, "UTF-8").replace("+", "_")
            val json = MoviesNetworkClient.getString("https://v3.sg.media-imdb.com/suggestion/$alpha/$encoded.json")
            val arr = JSONObject(json).optJSONArray("d") ?: return null to null
            var bestScore = 599
            var bestId: String? = null
            var bestImg: String? = null
            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                val id = item.optString("id", "")
                val l = item.optString("l", "")
                if (!id.startsWith("tt") || l.isBlank()) continue
                val y = if (item.has("y") && !item.isNull("y")) item.optInt("y").toString() else null
                val img = sanitizePosterUrl(item.optJSONObject("i")?.optString("imageUrl", ""))
                val qType = item.optString("q", "").lowercase(Locale.US)
                var score = scorePosterCandidate(cleanTitle, year, l, y)
                if (img != null) score += 20
                if (mediaType == "series" && (qType.contains("series") || qType.contains("mini"))) score += 30
                if (score > bestScore) {
                    bestScore = score
                    bestId = id
                    bestImg = img
                }
            }
            bestId to bestImg
        } catch (_: Exception) {
            null to null
        }
    }

    private suspend fun lookupPosterMetaByTitle(
        cleanTitle: String,
        year: String?,
        mediaType: String = "movie"
    ): PosterLookupMeta = coroutineScope {
        val key = "$mediaType|${cleanTitle.lowercase(Locale.US)}|${year.orEmpty()}"
        posterCache[key]?.let { return@coroutineScope it }
        inFlightPosterLookups[key]?.takeIf { it.isActive }?.let { active ->
            return@coroutineScope try {
                active.await()
            } catch (_: Exception) {
                PosterLookupMeta()
            }
        }

        val job = async {
            val resolved = withTimeoutOrNull(4_500L) {
                val cinemetaDef = async { queryCinemetaCatalog(mediaType, cleanTitle, year) }
                val imdbSugDef = async { lookupImdbSuggestion(cleanTitle, year, mediaType) }

                var best = cinemetaDef.await()
                val (imdbSugId, imdbSugImg) = imdbSugDef.await()
                if (best == null && mediaType == "series" && imdbSugImg == null) {
                    best = queryCinemetaCatalog("movie", cleanTitle, year)
                }

                var posterUrl = sanitizePosterUrl(best?.optString("poster", ""))
                val backgroundUrl = sanitizePosterUrl(best?.optString("background", ""))
                var imdbId = best?.let {
                    val idCandidate = it.optString("id", "").ifBlank { it.optString("imdb_id", "") }
                    idCandidate.takeIf { id -> id.startsWith("tt") }
                }
                val genresList = ArrayList<String>()
                val gArr = best?.optJSONArray("genres") ?: best?.optJSONArray("genre")
                if (gArr != null) {
                    for (i in 0 until gArr.length()) {
                        val g = gArr.optString(i, "").trim()
                        if (g.isNotEmpty()) genresList.add(g)
                    }
                }

                if (imdbId == null && imdbSugId != null) imdbId = imdbSugId
                if (posterUrl == null && imdbSugImg != null) posterUrl = imdbSugImg

                PosterLookupMeta(
                    posterUrl = posterUrl,
                    backgroundUrl = backgroundUrl,
                    imdbId = imdbId,
                    imdbRating = best?.optString("imdbRating", "")?.takeIf { it.isNotBlank() },
                    description = best?.optString("description", "")?.takeIf { it.isNotBlank() },
                    genres = genresList
                )
            } ?: PosterLookupMeta()
            if (resolved.posterUrl != null || resolved.imdbId != null) {
                posterCache[key] = resolved
            }
            resolved
        }
        inFlightPosterLookups[key] = job
        try {
            job.await()
        } finally {
            inFlightPosterLookups.remove(key, job)
        }
    }

    private suspend fun fetchCinemetaImdbMeta(imdbId: String, isSeries: Boolean): ImdbMetaRecord? {
        if (!Regex("^tt\\d{5,12}$").matches(imdbId)) return null
        val cacheKey = "${if (isSeries) "series" else "movie"}:$imdbId"
        imdbMetaCache[cacheKey]?.let { return it }

        val types = if (isSeries) listOf("series", "movie") else listOf("movie", "series")
        for (t in types) {
            try {
                val raw = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/meta/$t/$imdbId.json")
                val m = JSONObject(raw).optJSONObject("meta") ?: continue
                val genres = ArrayList<String>()
                val gArr = m.optJSONArray("genres") ?: m.optJSONArray("genre")
                if (gArr != null) {
                    for (i in 0 until gArr.length()) {
                        val g = gArr.optString(i, "").trim()
                        if (g.isNotEmpty()) genres.add(g)
                    }
                }
                val rec = ImdbMetaRecord(
                    name = m.optString("name", "").takeIf { it.isNotBlank() },
                    posterUrl = sanitizePosterUrl(m.optString("poster", "")),
                    backgroundUrl = sanitizePosterUrl(m.optString("background", "")),
                    releaseYear = m.optString("releaseInfo", "").takeIf { it.isNotBlank() }
                        ?: m.optString("year", "").takeIf { it.isNotBlank() },
                    description = m.optString("description", "").takeIf { it.isNotBlank() },
                    imdbRating = m.optString("imdbRating", "").takeIf { it.isNotBlank() },
                    runtime = m.optString("runtime", "").takeIf { it.isNotBlank() },
                    genres = genres
                )
                imdbMetaCache[cacheKey] = rec
                return rec
            } catch (_: Exception) {
            }
        }
        return null
    }

    private suspend fun batchEnrichSectionsMetadata(sections: List<MovieCategorySection>): List<MovieCategorySection> = coroutineScope {
        val toEnrich = LinkedHashMap<String, Boolean>()
        for (sec in sections) {
            for (m in sec.movies) {
                val imdbId = m.imdbId ?: m.id.takeIf { it.startsWith("tt") } ?: continue
                if (!Regex("^tt\\d{5,12}$").matches(imdbId)) continue
                if (m.posterUrl.isNullOrBlank() || m.genres.isEmpty()) {
                    toEnrich.putIfAbsent(imdbId, m.isSeries)
                }
            }
        }
        val entries = toEnrich.entries.toList().take(32)
        entries.map { (id, isSeries) ->
            async { fetchCinemetaImdbMeta(id, isSeries) }
        }.awaitAll()
        sections.map { sec ->
            sec.copy(
                movies = sec.movies.map { m ->
                    val imdbId = m.imdbId ?: m.id.takeIf { it.startsWith("tt") }
                    val cached = if (imdbId != null) {
                        imdbMetaCache["${if (m.isSeries) "series" else "movie"}:$imdbId"]
                            ?: imdbMetaCache["movie:$imdbId"]
                            ?: imdbMetaCache["series:$imdbId"]
                    } else null
                    if (cached == null) m else m.copy(
                        posterUrl = m.posterUrl ?: cached.posterUrl,
                        backgroundUrl = m.backgroundUrl ?: cached.backgroundUrl ?: m.posterUrl ?: cached.posterUrl,
                        releaseYear = m.releaseYear ?: cached.releaseYear,
                        description = m.description ?: cached.description,
                        imdbRating = m.imdbRating ?: cached.imdbRating,
                        runtime = m.runtime ?: cached.runtime,
                        genres = if (m.genres.isNotEmpty()) m.genres else cached.genres
                    )
                }
            )
        }
    }

    private suspend fun buildMarvelSections(
        baseSections: List<MovieCategorySection>
    ): Pair<MovieCategorySection?, MovieCategorySection?> = coroutineScope {
        suspend fun buildFromSeeds(seeds: List<CuratedMarvelSeed>, isSeries: Boolean): List<MovieCatalogItem> {
            return seeds.map { seed ->
                async {
                    val meta = fetchCinemetaImdbMeta(seed.imdbId, isSeries)
                    val fallbackPoster = "https://images.metahub.space/poster/small/${seed.imdbId}/img"
                    MovieCatalogItem(
                        id = seed.imdbId,
                        name = meta?.name ?: seed.fallbackName,
                        posterUrl = meta?.posterUrl ?: fallbackPoster,
                        backgroundUrl = meta?.backgroundUrl ?: meta?.posterUrl ?: fallbackPoster,
                        releaseYear = meta?.releaseYear ?: seed.fallbackYear,
                        description = meta?.description,
                        imdbRating = meta?.imdbRating,
                        genres = if (meta != null && meta.genres.isNotEmpty()) meta.genres else listOf("Action", "Adventure", "Sci-Fi"),
                        runtime = meta?.runtime,
                        catalogSource = if (isSeries) "Marvel Series · Tamil / Multi" else "Marvel · Tamil / Multi",
                        imdbId = seed.imdbId,
                        audioBadge = if (isSeries) "TAM SERIES" else "TAM / MULTI",
                        isMultiAudio = true,
                        hasTamilAudio = true,
                        isSeries = isSeries
                    )
                }
            }.awaitAll()
        }

        val existing = cachedMarvelBundle
        val (curatedMovies, curatedSeries) = if (existing != null && existing.first > System.currentTimeMillis()) {
            existing.second to existing.third
        } else {
            val mDef = async { buildFromSeeds(CURATED_MARVEL_MOVIES, false) }
            val sDef = async { buildFromSeeds(CURATED_MARVEL_SERIES, true) }
            val mList = mDef.await()
            val sList = sDef.await()
            cachedMarvelBundle = Triple(System.currentTimeMillis() + 6 * 3600_000L, mList, sList)
            mList to sList
        }

        val liveMovies = ArrayList<MovieCatalogItem>()
        val liveSeries = ArrayList<MovieCatalogItem>()
        for (sec in baseSections) {
            for (m in sec.movies) {
                if (!MARVEL_MATCH_REGEX.containsMatchIn(m.name) || MARVEL_EXCLUDE_REGEX.containsMatchIn(m.name)) continue
                if (m.isSeries) liveSeries.add(m) else liveMovies.add(m)
            }
        }

        fun mergeUnique(live: List<MovieCatalogItem>, curated: List<MovieCatalogItem>, forceSeries: Boolean): List<MovieCatalogItem> {
            val seenIds = HashSet<String>()
            val seenNames = HashSet<String>()
            val out = ArrayList<MovieCatalogItem>()
            for (item in live + curated) {
                val idKey = item.imdbId ?: item.id
                val nameKey = normalizeTitleKey(item.name)
                if (!seenIds.add(idKey) || !seenNames.add(nameKey)) continue
                out.add(if (forceSeries) item.copy(isSeries = true) else item)
            }
            return out
        }

        val mergedMovies = mergeUnique(liveMovies, curatedMovies, false)
        val mergedSeries = mergeUnique(liveSeries, curatedSeries, true)

        val moviesSec = if (mergedMovies.isNotEmpty()) {
            MovieCategorySection(
                id = "marvel_movies",
                title = "Marvel Movies",
                subtitle = "${mergedMovies.size} MCU & Marvel Films · Tamil / Multi-Audio",
                sourceTag = "Marvel",
                movies = mergedMovies
            )
        } else null

        val seriesSec = if (mergedSeries.isNotEmpty()) {
            MovieCategorySection(
                id = "marvel_series",
                title = "Marvel Series",
                subtitle = "${mergedSeries.size} Marvel Web Series · Episode-Wise",
                sourceTag = "Marvel",
                movies = mergedSeries
            )
        } else null

        moviesSec to seriesSec
    }

    private fun buildInstantCuratedMarvelSections(
        baseSections: List<MovieCategorySection>
    ): Pair<MovieCategorySection?, MovieCategorySection?> {
        fun fromSeeds(seeds: List<CuratedMarvelSeed>, isSeries: Boolean): List<MovieCatalogItem> {
            return seeds.map { seed ->
                val fallbackPoster = "https://images.metahub.space/poster/small/${seed.imdbId}/img"
                MovieCatalogItem(
                    id = seed.imdbId,
                    name = seed.fallbackName,
                    posterUrl = fallbackPoster,
                    backgroundUrl = fallbackPoster,
                    releaseYear = seed.fallbackYear,
                    description = null,
                    imdbRating = null,
                    genres = listOf("Action", "Adventure", "Sci-Fi"),
                    runtime = null,
                    catalogSource = if (isSeries) "Marvel Series · Tamil / Multi" else "Marvel · Tamil / Multi",
                    imdbId = seed.imdbId,
                    audioBadge = if (isSeries) "TAM SERIES" else "TAM / MULTI",
                    isMultiAudio = true,
                    hasTamilAudio = true,
                    isSeries = isSeries
                )
            }
        }

        val liveMovies = ArrayList<MovieCatalogItem>()
        val liveSeries = ArrayList<MovieCatalogItem>()
        for (sec in baseSections) {
            for (m in sec.movies) {
                if (!MARVEL_MATCH_REGEX.containsMatchIn(m.name) || MARVEL_EXCLUDE_REGEX.containsMatchIn(m.name)) continue
                if (m.isSeries) liveSeries.add(m) else liveMovies.add(m)
            }
        }

        fun mergeUnique(live: List<MovieCatalogItem>, curated: List<MovieCatalogItem>, forceSeries: Boolean): List<MovieCatalogItem> {
            val seenIds = HashSet<String>()
            val seenNames = HashSet<String>()
            val out = ArrayList<MovieCatalogItem>()
            for (item in live + curated) {
                val idKey = item.imdbId ?: item.id
                val nameKey = normalizeTitleKey(item.name)
                if (!seenIds.add(idKey) || !seenNames.add(nameKey)) continue
                out.add(if (forceSeries) item.copy(isSeries = true) else item)
            }
            return out
        }

        val mergedMovies = mergeUnique(liveMovies, fromSeeds(CURATED_MARVEL_MOVIES, false), false)
        val mergedSeries = mergeUnique(liveSeries, fromSeeds(CURATED_MARVEL_SERIES, true), true)

        val moviesSec = if (mergedMovies.isNotEmpty()) {
            MovieCategorySection(
                id = "marvel_movies",
                title = "Marvel Movies",
                subtitle = "${mergedMovies.size} MCU & Marvel Films · Tamil / Multi-Audio",
                sourceTag = "Marvel",
                movies = mergedMovies
            )
        } else null

        val seriesSec = if (mergedSeries.isNotEmpty()) {
            MovieCategorySection(
                id = "marvel_series",
                title = "Marvel Series",
                subtitle = "${mergedSeries.size} Marvel Web Series · Episode-Wise",
                sourceTag = "Marvel",
                movies = mergedSeries
            )
        } else null

        return moviesSec to seriesSec
    }

    private fun buildGenreCategorySections(baseSections: List<MovieCategorySection>): List<MovieCategorySection> {
        val uniqueMovies = ArrayList<MovieCatalogItem>()
        val seen = HashSet<String>()
        for (sec in baseSections) {
            for (m in sec.movies) {
                if (m.isSeries) continue
                val key = m.imdbId ?: normalizeTitleKey(m.name).ifBlank { m.id }
                if (seen.add(key)) uniqueMovies.add(m)
            }
        }

        val configs = listOf(
            Triple("genre_action", "Action Movies", setOf("action")),
            Triple("genre_drama", "Drama Movies", setOf("drama")),
            Triple("genre_comedy", "Comedy Movies", setOf("comedy")),
            Triple("genre_thriller", "Thriller & Crime", setOf("thriller", "crime", "mystery")),
            Triple("genre_scifi", "Sci-Fi & Fantasy", setOf("sci-fi", "fantasy", "adventure")),
            Triple("genre_horror", "Horror Movies", setOf("horror")),
            Triple("genre_romance", "Romance Movies", setOf("romance"))
        )

        val out = ArrayList<MovieCategorySection>(configs.size)
        for ((id, title, matchSet) in configs) {
            val matched = uniqueMovies.filter { m ->
                m.genres.any { matchSet.contains(it.lowercase(Locale.US).trim()) }
            }
            if (matched.isNotEmpty()) {
                out.add(
                    MovieCategorySection(
                        id = id,
                        title = title,
                        subtitle = "${matched.size} Tamil & Dubbed titles",
                        sourceTag = "Genre",
                        movies = matched.take(60)
                    )
                )
            }
        }
        return out
    }

    private fun deduplicateSharedPosters(sections: List<MovieCategorySection>): List<MovieCategorySection> {
        val posterOwner = HashMap<String, String>()
        fun identity(m: MovieCatalogItem) = m.imdbId ?: normalizeTitleKey(m.name)

        return sections.map { sec ->
            sec.copy(
                movies = sec.movies.map { m ->
                    val poster = sanitizePosterUrl(m.posterUrl)
                    if (poster == null) {
                        if (m.posterUrl != null) m.copy(posterUrl = null, backgroundUrl = sanitizePosterUrl(m.backgroundUrl)) else m
                    } else {
                        val id = identity(m)
                        val owner = posterOwner[poster]
                        when {
                            owner == null -> {
                                posterOwner[poster] = id
                                m.copy(posterUrl = poster)
                            }
                            owner == id -> m.copy(posterUrl = poster)
                            else -> {
                                val tt = m.imdbId
                                val fallback = if (tt != null && Regex("^tt\\d{5,12}$").matches(tt)) {
                                    "https://images.metahub.space/poster/small/$tt/img"
                                } else null
                                if (fallback != null && fallback != poster && !posterOwner.containsKey(fallback)) {
                                    posterOwner[fallback] = id
                                    m.copy(posterUrl = fallback, backgroundUrl = sanitizePosterUrl(m.backgroundUrl))
                                } else {
                                    m.copy(posterUrl = null, backgroundUrl = null)
                                }
                            }
                        }
                    }
                }
            )
        }
    }

    suspend fun searchMovies(query: String): List<MovieCatalogItem> {
        return searchMoviesWithCacheStatus(context = null, query = query, forceRefresh = false).items
    }

    suspend fun searchMoviesWithCacheStatus(
        context: Context?,
        query: String,
        forceRefresh: Boolean = false
    ): MoviesSearchResult = withContext(Dispatchers.IO) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) {
            return@withContext MoviesSearchResult(emptyList(), fromCache = false, cachedAtMs = 0L)
        }

        if (!forceRefresh && context != null) {
            MoviesDiskCache.getSearchCache(context, trimmed)?.let { cached ->
                return@withContext MoviesSearchResult(
                    items = cached.items,
                    fromCache = true,
                    cachedAtMs = cached.cachedAtMs
                )
            }
        }

        val qLower = trimmed.lowercase(Locale.US)
        val qTokens = qLower.split(Regex("\\s+")).filter { it.length >= 2 }
        val encoded = URLEncoder.encode(trimmed, "UTF-8").replace("+", "%20")

        val diskHomeSections = if (context != null) {
            MoviesDiskCache.readHomeCacheSync(context)?.result?.sections.orEmpty()
        } else emptyList()

        val cachedLibraryMatches = (
            cachedTmvBundle?.second?.sections.orEmpty() +
                cachedMfSections?.second.orEmpty() +
                diskHomeSections
            )
            .flatMap { it.movies }
            .filter {
                val haystack = "${it.name} ${it.description.orEmpty()} ${it.releaseYear.orEmpty()} ${it.catalogSource}".lowercase(Locale.US)
                haystack.contains(qLower) || (qTokens.isNotEmpty() && qTokens.all { tok -> haystack.contains(tok) })
            }

        val searchTargets = listOf(
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/movie/tamil_hdrip/search=$encoded.json", "Tamil HD", true, false),
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/movie/tamil_tcrip/search=$encoded.json", "New Tamil", true, false),
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/movie/tamil_dubbed/search=$encoded.json", "Tamil Dubbed", true, false),
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/movie/tamil_old/search=$encoded.json", "Classic Tamil", true, false),
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/series/tamil_series/search=$encoded.json", "Tamil Web Series", true, true),
            SearchTarget("$MEDIAFUSION_BASE_URL/catalog/series/tamil_dubbed/search=$encoded.json", "Tamil Dubbed Series", true, true),
            SearchTarget("$CINEMETA_BASE_URL/catalog/movie/top/search=$encoded.json", "Global Search", false, false),
            SearchTarget("$CINEMETA_BASE_URL/catalog/series/top/search=$encoded.json", "Global Series", false, true)
        )

        val (liveTmvMatches, stremioLists) = coroutineScope {
            val liveTmvDef = async<List<MovieCatalogItem>> {
                try {
                    val raw = fetchTamilMvSearchEntries(trimmed)
                    enrichTamilMvEntries(raw, "1TamilMV · Search", 28, 18)
                } catch (_: Exception) {
                    emptyList<MovieCatalogItem>()
                }
            }
            val stremioDef = searchTargets.map { target ->
                async<List<MovieCatalogItem>> {
                    try {
                        val json = MoviesNetworkClient.getString(target.url)
                        parseMetasStrictTamil(
                            JSONObject(json).optJSONArray("metas"),
                            target.label,
                            target.strictTamil,
                            target.isSeries
                        )
                    } catch (_: Exception) {
                        emptyList<MovieCatalogItem>()
                    }
                }
            }
            liveTmvDef.await() to stremioDef.awaitAll()
        }

        val merged = LinkedHashMap<String, MovieCatalogItem>()
        for (m in cachedLibraryMatches) {
            if (!merged.containsKey(m.id)) merged[m.id] = m
        }
        for (m in liveTmvMatches) {
            if (!merged.containsKey(m.id)) merged[m.id] = m
        }
        for (list in stremioLists) {
            for (item in list) {
                val key = item.id.ifBlank { item.name.lowercase(Locale.US) }
                if (!merged.containsKey(key)) {
                    merged[key] = item
                }
            }
        }

        val normQuery = qLower.replace(Regex("[^a-z0-9]"), "")
        fun rankScore(item: MovieCatalogItem): Int {
            val nameLow = item.name.lowercase(Locale.US)
            val normName = nameLow.replace(Regex("[^a-z0-9]"), "")
            var score = 0
            if (normName == normQuery) score += 2000
            else if (normName.startsWith(normQuery)) score += 1200
            else if (nameLow.contains(qLower)) score += 800
            else if (qTokens.isNotEmpty() && qTokens.all { nameLow.contains(it) }) score += 500

            if (item.hasTamilAudio) score += 250
            if (item.id.startsWith("tmv:")) score += 180
            if (!item.posterUrl.isNullOrBlank()) score += 60
            return score
        }

        val sorted = merged.values.sortedByDescending { rankScore(it) }
        val now = System.currentTimeMillis()
        if (context != null && sorted.isNotEmpty()) {
            MoviesDiskCache.putSearchCache(context, trimmed, sorted)
        }
        MoviesSearchResult(items = sorted, fromCache = false, cachedAtMs = now)
    }

    suspend fun fetchMovieDetails(item: MovieCatalogItem): MovieCatalogItem = withContext(Dispatchers.IO) {
        val imdbToFetch = when {
            item.id.startsWith("tt") -> item.id
            !item.imdbId.isNullOrBlank() && item.imdbId.startsWith("tt") -> item.imdbId
            else -> return@withContext item
        }
        try {
            val types = if (item.isSeries) listOf("series", "movie") else listOf("movie", "series")
            var meta: JSONObject? = null
            for (t in types) {
                try {
                    val raw = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/meta/$t/$imdbToFetch.json")
                    val candidate = JSONObject(raw).optJSONObject("meta")
                    if (candidate != null) {
                        meta = candidate
                        break
                    }
                } catch (_: Exception) {
                }
            }
            if (meta == null) return@withContext item
            val genresList = ArrayList<String>()
            val gArr = meta.optJSONArray("genre") ?: meta.optJSONArray("genres")
            if (gArr != null) {
                for (i in 0 until gArr.length()) {
                    val g = gArr.optString(i, "").trim()
                    if (g.isNotEmpty()) genresList.add(g)
                }
            }
            item.copy(
                imdbId = imdbToFetch,
                posterUrl = item.posterUrl ?: meta.optString("poster", "").takeIf { it.startsWith("http") },
                backgroundUrl = meta.optString("background", "").takeIf { it.startsWith("http") }
                    ?: item.backgroundUrl
                    ?: item.posterUrl,
                releaseYear = item.releaseYear
                    ?: meta.optString("releaseInfo", "").takeIf { it.isNotBlank() }
                    ?: meta.optString("year", "").takeIf { it.isNotBlank() },
                description = meta.optString("description", "").takeIf { it.isNotBlank() } ?: item.description,
                imdbRating = meta.optString("imdbRating", "").takeIf { it.isNotBlank() } ?: item.imdbRating,
                runtime = meta.optString("runtime", "").takeIf { it.isNotBlank() },
                genres = if (genresList.isNotEmpty()) genresList else item.genres
            )
        } catch (_: Exception) {
            item
        }
    }

    suspend fun fetchStreamsForMovie(
        context: Context,
        movieId: String,
        topicUrl: String? = null,
        imdbIdHint: String? = null,
        tamilOnly: Boolean = true,
        season: Int? = null,
        episode: Int? = null,
        movieTitleHint: String? = null,
        releaseYearHint: String? = null,
        forceRefresh: Boolean = false
    ): Pair<List<MovieStreamOption>, Int> {
        val res = fetchStreamsWithCacheStatus(
            context = context,
            movieId = movieId,
            topicUrl = topicUrl,
            imdbIdHint = imdbIdHint,
            tamilOnly = tamilOnly,
            season = season,
            episode = episode,
            movieTitleHint = movieTitleHint,
            releaseYearHint = releaseYearHint,
            forceRefresh = forceRefresh
        )
        return res.streams to res.rawTotal
    }

    suspend fun fetchStreamsWithCacheStatus(
        context: Context,
        movieId: String,
        topicUrl: String? = null,
        imdbIdHint: String? = null,
        tamilOnly: Boolean = true,
        season: Int? = null,
        episode: Int? = null,
        movieTitleHint: String? = null,
        releaseYearHint: String? = null,
        forceRefresh: Boolean = false
    ): MovieStreamsFetchResult = withContext(Dispatchers.IO) {
        if (movieId.isBlank()) {
            return@withContext MovieStreamsFetchResult(emptyList(), 0, fromCache = false, cachedAtMs = 0L)
        }

        val streamCacheKey = MoviesDiskCache.buildStreamsKey(movieId, season, episode, tamilOnly)
        if (forceRefresh) {
            MoviesDiskCache.invalidateMovieStreams(context, movieId)
            if (movieId.startsWith("tmv:")) {
                topicHtmlCache.remove(movieId.removePrefix("tmv:"))
            }
        } else {
            MoviesDiskCache.getStreamsCache(context, streamCacheKey)?.let { cached ->
                return@withContext MovieStreamsFetchResult(
                    streams = cached.streams,
                    rawTotal = cached.rawTotal,
                    fromCache = true,
                    cachedAtMs = cached.cachedAtMs
                )
            }
        }

        var resolvedImdbId: String? = when {
            movieId.startsWith("tt") -> movieId
            !imdbIdHint.isNullOrBlank() && imdbIdHint.startsWith("tt") -> imdbIdHint
            else -> null
        }

        var tmvStreams: List<MovieStreamOption> = if (movieId.startsWith("tmv:")) {
            val topicId = movieId.removePrefix("tmv:")
            val (scrapedStreams, scrapedImdb) = fetchTamilMvTopicStreams(topicId, topicUrl, forceRefresh)
            if (resolvedImdbId == null && !scrapedImdb.isNullOrBlank()) {
                resolvedImdbId = scrapedImdb
            }
            scrapedStreams
        } else {
            emptyList<MovieStreamOption>()
        }

        // Cross-source 1TamilMV discovery: for ALL movies (MediaFusion/Cinemeta/Continue Watching,
        // or 1TamilMV topics without direct/GDrive links), find matching 1TamilMV topics and add their
        // direct / Google Drive / multi-hop links into the stream list.
        val hasTmv1080pDirect = tmvStreams.any {
            !it.directUrl.isNullOrBlank() && it.qualityLabel.equals("1080p", ignoreCase = true)
        }
        val primaryTopicId = if (movieId.startsWith("tmv:")) movieId.removePrefix("tmv:") else null
        if (!movieTitleHint.isNullOrBlank() && movieTitleHint.trim().length >= 2 && (!movieId.startsWith("tmv:") || !hasTmv1080pDirect)) {
            try {
                val normalizedQuery = normalizeMatchTitle(movieTitleHint).ifBlank { movieTitleHint.trim() }
                val diskSections = MoviesDiskCache.readHomeCacheSync(context)?.result?.sections.orEmpty()
                val tmvCandidateSections = cachedTmvBundle?.second?.sections
                    ?.takeIf { it.isNotEmpty() }
                    ?: diskSections.filter { it.id.startsWith("tmv_") }
                val cachedCandidates = tmvCandidateSections
                    .flatMap { it.movies }
                    .filter { it.id.startsWith("tmv:") }
                    .mapNotNull { m ->
                        val tid = m.id.removePrefix("tmv:")
                        if (tid == primaryTopicId || tid.isBlank()) null
                        else TamilMvParsedEntry(
                            topicId = tid,
                            topicUrl = m.topicUrl.orEmpty(),
                            rawTitle = m.description ?: m.name,
                            cleanName = m.name,
                            year = m.releaseYear,
                            audioLanguages = emptyList(),
                            qualityBadge = m.qualityBadge ?: "HD"
                        )
                    }
                val liveSearchCandidates = fetchTamilMvSearchEntries(normalizedQuery)
                val prefer1080pRx = Regex("""\b(1080p|web-dl|hdrip)\b""", RegexOption.IGNORE_CASE)
                val scoredMatches = (liveSearchCandidates + cachedCandidates)
                    .filter { it.topicId != primaryTopicId }
                    .map { cand ->
                        val baseScore = scoreTamilMvTopicMatch(
                            targetTitle = movieTitleHint,
                            targetYear = releaseYearHint,
                            candRaw = cand.rawTitle,
                            candClean = cand.cleanName,
                            candYear = cand.year
                        )
                        val boost = if (baseScore >= 480 && prefer1080pRx.containsMatchIn(cand.rawTitle)) 120 else 0
                        cand to (baseScore + boost)
                    }
                    .filter { it.second >= 480 }
                    .distinctBy { it.first.topicId }
                    .sortedByDescending { it.second }
                    .take(3)

                if (scoredMatches.isNotEmpty()) {
                    val extraResults = coroutineScope {
                        scoredMatches.map { (cand, _) ->
                            async {
                                runCatching {
                                    fetchTamilMvTopicStreams(cand.topicId, cand.topicUrl.takeIf { it.isNotBlank() }, forceRefresh)
                                }.getOrElse { emptyList<MovieStreamOption>() to null }
                            }
                        }.awaitAll()
                    }
                    val mergedTmv = ArrayList(tmvStreams)
                    for ((extraList, extraImdb) in extraResults) {
                        mergedTmv.addAll(extraList)
                        if (resolvedImdbId == null && !extraImdb.isNullOrBlank()) {
                            resolvedImdbId = extraImdb
                        }
                    }
                    tmvStreams = mergedTmv
                }
            } catch (_: Exception) {
            }
        }

        // If a 1TamilMV movie didn't include an inline IMDb link, resolve via Cinemeta title search
        // so high-seed backup streams from TorrentsDB / Torrentio / MediaFusion / Comet are also available!
        if (resolvedImdbId == null && !movieTitleHint.isNullOrBlank()) {
            val mediaType = if (season != null && season > 0) "series" else "movie"
            val lookedUp = lookupPosterMetaByTitle(movieTitleHint, releaseYearHint, mediaType)
            if (!lookedUp.imdbId.isNullOrBlank() && lookedUp.imdbId.startsWith("tt")) {
                resolvedImdbId = lookedUp.imdbId
            }
        }

        val hasEpisodeSpec = season != null && season > 0 && episode != null && episode > 0
        val finalImdbId = resolvedImdbId
        val stremioAll: List<MovieStreamOption> = if (!finalImdbId.isNullOrBlank() && finalImdbId.startsWith("tt")) {
            val targetId = if (hasEpisodeSpec) "$finalImdbId:$season:$episode" else finalImdbId
            val encodedId = URLEncoder.encode(targetId, "UTF-8")
            val streamPath = if (hasEpisodeSpec) "series" else "movie"
            val mfToken = MoviesPreferences.getMediaFusionToken(context)

            val endpoints = mutableListOf(
                "TorrentsDB" to "$TORRENTSDB_BASE_URL/stream/$streamPath/$encodedId.json",
                "Torrentio" to "$TORRENTIO_BASE_URL/stream/$streamPath/$encodedId.json",
                "Comet" to "$COMET_BASE_URL/stream/$streamPath/$encodedId.json"
            )
            if (!mfToken.isNullOrBlank()) {
                endpoints.add("MediaFusion" to "$MEDIAFUSION_BASE_URL/$mfToken/stream/$streamPath/$encodedId.json")
            } else {
                endpoints.add("MediaFusion" to "$MEDIAFUSION_BASE_URL/stream/$streamPath/$encodedId.json")
            }

            coroutineScope {
                endpoints.map { (addonName, url) ->
                    async<List<MovieStreamOption>> {
                        try {
                            val raw = MoviesNetworkClient.getString(url)
                            val arr = JSONObject(raw).optJSONArray("streams")
                                ?: return@async emptyList<MovieStreamOption>()
                            parseStreamsArray(arr, addonName)
                        } catch (_: Exception) {
                            emptyList<MovieStreamOption>()
                        }
                    }
                }.awaitAll().flatten()
            }
        } else {
            emptyList<MovieStreamOption>()
        }

        val combined = tmvStreams + stremioAll

        fun deduplicate(list: List<MovieStreamOption>, enforceTamil: Boolean): List<MovieStreamOption> {
            val deduped = LinkedHashMap<String, MovieStreamOption>()
            for (stream in list) {
                if (enforceTamil && !stream.isTamilOrDual) continue

                val key = when {
                    !stream.infoHash.isNullOrBlank() -> "ih:${stream.infoHash.lowercase(Locale.US)}:${stream.fileIdx ?: -1}"
                    !stream.directUrl.isNullOrBlank() -> "url:${stream.directUrl}"
                    else -> continue
                }
                val existing = deduped[key]
                if (existing == null) {
                    deduped[key] = stream
                } else {
                    val combinedSource = if (existing.sourceAddon.contains(stream.sourceAddon)) {
                        existing.sourceAddon
                    } else {
                        "${existing.sourceAddon}+${stream.sourceAddon}"
                    }
                    deduped[key] = existing.copy(
                        sourceAddon = combinedSource,
                        seeders = maxOf(existing.seeders, stream.seeders),
                        audioLanguages = (existing.audioLanguages + stream.audioLanguages).distinct(),
                        isTamilOrDual = existing.isTamilOrDual || stream.isTamilOrDual,
                        isPureTamil = existing.isPureTamil || stream.isPureTamil,
                        isMultiAudio = existing.isMultiAudio || stream.isMultiAudio,
                        fileIdx = existing.fileIdx ?: stream.fileIdx,
                        filename = existing.filename ?: stream.filename,
                        attachmentUrl = existing.attachmentUrl ?: stream.attachmentUrl,
                        topicPageUrl = existing.topicPageUrl ?: stream.topicPageUrl,
                        sourcesTrackers = (existing.sourcesTrackers + stream.sourcesTrackers).distinct()
                    )
                }
            }
            return deduped.values.toList()
        }

        var allDeduped = deduplicate(combined, enforceTamil = tamilOnly)
        // Auto-fallback: if strict Tamil filter hid all streams for a movie, return all playable streams
        // so every movie in the catalog has working sources to play immediately!
        if (allDeduped.isEmpty() && tamilOnly && combined.isNotEmpty()) {
            allDeduped = deduplicate(combined, enforceTamil = false)
        }

        val healthyPool = allDeduped.filter { !it.isTorrent || it.seeders > 0 }
        val activePool = if (healthyPool.size >= 2) healthyPool else allDeduped

        val sortedRaw = activePool.sortedWith(
            compareByDescending<MovieStreamOption> { !it.isTorrent }
                .thenByDescending { it.isTamilOrDual }
                .thenByDescending { it.fastPlayScore }
                .thenByDescending { it.qualityRank }
                .thenByDescending { it.seeders }
        )
        var fastMarks = 0
        val tagged = sortedRaw.map { st ->
            val qualify = fastMarks < 3 && st.fastPlayScore >= 240 && (!st.isTorrent || st.seeders > 0)
            if (qualify) {
                fastMarks++
                st.copy(isFastRecommended = true)
            } else st
        }
        val now = System.currentTimeMillis()
        if (tagged.isNotEmpty()) {
            MoviesDiskCache.putStreamsCache(context, streamCacheKey, tagged, combined.size)
        }
        MovieStreamsFetchResult(
            streams = tagged,
            rawTotal = combined.size,
            fromCache = false,
            cachedAtMs = now
        )
    }

    private fun normalizeMatchTitle(rawTitle: String): String {
        return rawTitle
            .lowercase(Locale.US)
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\[[^\]]*]"""), " ")
            .replace(
                Regex("""\b(tamil|telugu|hindi|malayalam|kannada|english|dubbed|multi[\s._-]*audio|dual[\s._-]*audio|true|hq|web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|uhd|4k|2160p|1080p|720p|480p|esub|hc-esub|x264|x265|hevc)\b""", RegexOption.IGNORE_CASE),
                " "
            )
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun scoreTamilMvTopicMatch(
        targetTitle: String,
        targetYear: String?,
        candRaw: String,
        candClean: String,
        candYear: String?
    ): Int {
        val normTarget = normalizeMatchTitle(targetTitle)
        val normCand = normalizeMatchTitle(candClean.ifBlank { candRaw })
        if (normTarget.isBlank() || normCand.isBlank()) return 0

        var score = 0
        if (normTarget == normCand) {
            score += 1000
        } else {
            val targetTokens = normTarget.split(" ").filter { it.length >= 2 }
            val candTokens = normCand.split(" ").filter { it.length >= 2 }
            if (targetTokens.isEmpty() || candTokens.isEmpty()) {
                if (normCand.contains(normTarget) || normTarget.contains(normCand)) score += 550
            } else {
                val candSet = candTokens.toSet()
                val targetSet = targetTokens.toSet()
                val overlap = targetSet.count { candSet.contains(it) }
                val recall = overlap.toDouble() / targetSet.size.toDouble()
                val precision = overlap.toDouble() / candSet.size.toDouble()
                score += when {
                    recall == 1.0 && precision >= 0.75 -> 850
                    recall >= 0.8 && precision >= 0.5 -> 650
                    normCand.startsWith(normTarget) || normTarget.startsWith(normCand) -> 540
                    recall >= 0.6 -> (recall * 420).toInt()
                    else -> (recall * 180).toInt()
                }
            }
        }

        val cleanTargetYear = Regex("""(19\d{2}|20\d{2})""").find(targetYear.orEmpty())?.groupValues?.get(1)
        val cleanCandYear = Regex("""(19\d{2}|20\d{2})""").find(candYear.orEmpty())?.groupValues?.get(1)
            ?: YEAR_REGEX.find(candRaw)?.groupValues?.get(1)
        if (cleanTargetYear != null && cleanCandYear != null) {
            val diff = kotlin.math.abs(cleanTargetYear.toInt() - cleanCandYear.toInt())
            score += when (diff) {
                0 -> 320
                1 -> 80
                else -> -600
            }
        }
        return score
    }

    private fun extractGoogleDriveId(rawUrl: String): String? {
        return runCatching {
            val u = URI(rawUrl)
            val host = u.host?.lowercase(Locale.US).orEmpty()
            if (!host.contains("google.com")) return@runCatching null
            Regex("""/file/d/([a-zA-Z0-9_-]{15,80})""").find(u.path.orEmpty())?.groupValues?.get(1)
                ?: rawUrl.toHttpUrlOrNull()?.queryParameter("id")?.takeIf { Regex("""^[a-zA-Z0-9_-]{15,80}$""").matches(it) }
        }.getOrNull()
    }

    private fun extractPixeldrainId(rawUrl: String): String? {
        return runCatching {
            val u = URI(rawUrl)
            val host = u.host?.lowercase(Locale.US).orEmpty()
            if (!host.contains("pixeldrain.")) return@runCatching null
            Regex("""/(?:u|api/file)/([a-zA-Z0-9_-]{4,24})""").find(u.path.orEmpty())?.groupValues?.get(1)
        }.getOrNull()
    }

    private fun unwrapRedirectParamUrl(rawUrl: String): String? {
        val httpUrl = rawUrl.toHttpUrlOrNull() ?: return null
        val keys = listOf("url", "link", "u", "go", "target", "dest", "destination", "redirect", "redirect_to", "r", "next", "to", "out", "data")
        for (k in keys) {
            val v = httpUrl.queryParameter(k)?.trim() ?: continue
            if (v.startsWith("http://", ignoreCase = true) || v.startsWith("https://", ignoreCase = true)) {
                return v
            }
            if (v.length in 12..4096 && Regex("""^[A-Za-z0-9+/_=-]+$""").matches(v)) {
                val decoded = runCatching {
                    val padded = v.replace('-', '+').replace('_', '/')
                    String(Base64.decode(padded, Base64.DEFAULT), Charsets.UTF_8).trim()
                }.getOrNull()
                if (!decoded.isNullOrBlank() && (decoded.startsWith("http://", true) || decoded.startsWith("https://", true))) {
                    return decoded
                }
            }
        }
        return null
    }

    private fun isPrivateOrReservedInetAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isSiteLocalAddress || addr.isMulticastAddress) {
            return true
        }
        val bytes = addr.address
        if (addr is Inet4Address && bytes.size == 4) {
            val a = bytes[0].toInt() and 0xff
            val b = bytes[1].toInt() and 0xff
            if (a == 0 || a == 10 || a == 127) return true
            if (a == 169 && b == 254) return true
            if (a == 172 && b in 16..31) return true
            if (a == 192 && b == 168) return true
            if (a == 100 && b in 64..127) return true
            if (a >= 224) return true
        } else if (addr is Inet6Address && bytes.size == 16) {
            val b0 = bytes[0].toInt() and 0xff
            // Unique local fc00::/7 or link-local fe80::/10
            if ((b0 and 0xfe) == 0xfc) return true
            if (b0 == 0xfe && (bytes[1].toInt() and 0xc0) == 0x80) return true
        }
        return false
    }

    private fun isSafeExternalHttpUrlAndroid(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty() || trimmed.length > 4096 || trimmed.any { it == '\r' || it == '\n' || it == '\u0000' }) {
            return false
        }
        val httpUrl = trimmed.toHttpUrlOrNull() ?: return false
        if (httpUrl.scheme != "http" && httpUrl.scheme != "https") return false
        if (httpUrl.username.isNotEmpty() || httpUrl.password.isNotEmpty()) return false
        val host = httpUrl.host.lowercase(Locale.US).trimEnd('.')
        if (host.isEmpty()) return false
        if (host == "localhost" ||
            host == "localhost.localdomain" ||
            host == "ip6-localhost" ||
            host == "ip6-loopback" ||
            host == "metadata.google.internal" ||
            host == "metadata" ||
            host == "instance-data" ||
            host.endsWith(".local") ||
            host.endsWith(".internal") ||
            host.endsWith(".localhost") ||
            host.endsWith(".arpa")
        ) {
            return false
        }
        return runCatching {
            val addrs = InetAddress.getAllByName(host)
            addrs.isNotEmpty() && addrs.all { !isPrivateOrReservedInetAddress(it) }
        }.getOrDefault(false)
    }

    data class ResolvedDirectDownload(
        val finalUrl: String,
        val safeFilename: String,
        val cookieHeader: String?,
        val referer: String?,
        val userAgent: String
    )

    private data class ResolvedDirectTargetInternal(
        val url: String,
        val cookieHeader: String?,
        val referer: String?,
        val suggestedFilename: String?,
        val contentType: String?
    )

    private fun parseFilenameFromContentDispositionAndroid(cd: String): String? {
        val plain = Regex("""filename\s*=\s*["']?([^"';\r\n]+)["']?""", RegexOption.IGNORE_CASE)
            .find(cd)?.groupValues?.get(1)?.trim()
        return plain?.takeIf { it.isNotBlank() }
    }

    private fun sanitizeDownloadFilenameAndroid(
        rawName: String?,
        urlOrMimeHint: String?,
        fallbackTitle: String?
    ): String {
        val candidate = (rawName ?: fallbackTitle ?: "movie").trim()
        val lastSegment = candidate.split('/', '\\').lastOrNull().orEmpty()
        var cleaned = lastSegment
            .replace(Regex("""[\u0000-\u001f\u007f]"""), "")
            .replace(Regex("""\.\.+"""), ".")
            .replace(Regex("""[<>:"/\\|?*;'`]"""), "_")
            .replace(Regex("""\s+"""), " ")
            .trimStart('.')
            .trim()
        if (cleaned.isEmpty() || cleaned == ".") cleaned = "movie"

        val extRx = Regex("""\.(mp4|mkv|webm|mov|avi|m4v)$""", RegexOption.IGNORE_CASE)
        val extMatch = extRx.find(cleaned)
        val hintLower = urlOrMimeHint.orEmpty().lowercase(Locale.US)
        val preferredExt = when {
            hintLower.contains("matroska") || hintLower.contains(".mkv") -> ".mkv"
            hintLower.contains("webm") -> ".webm"
            else -> ".mp4"
        }
        var stem = if (extMatch != null) cleaned.dropLast(extMatch.value.length) else cleaned
        if (extMatch == null) {
            stem = stem.replace(Regex("""\.[a-z0-9]{1,8}$""", RegexOption.IGNORE_CASE), "")
        }
        stem = stem.trim().ifEmpty { "movie" }
        if (stem.length > 110) stem = stem.take(110).trim()
        val ext = extMatch?.value?.lowercase(Locale.US) ?: preferredExt
        return "$stem$ext"
    }

    private fun resolveMultiHopDirectUrlSync(initialUrl: String, referer: String?): String? {
        return resolveMultiHopDirectTargetWithCookiesSync(initialUrl, referer)?.url
    }

    private fun resolveMultiHopDirectTargetWithCookiesSync(
        initialUrl: String,
        referer: String?
    ): ResolvedDirectTargetInternal? {
        if (!isSafeExternalHttpUrlAndroid(initialUrl)) return null
        val sessionProfile = MoviesNetworkClient.pickProfile(initialUrl.toHttpUrlOrNull()?.host)
        val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()
        val hopClient = MoviesNetworkClient.okHttpClient.newBuilder()
            .followRedirects(false)
            .followSslRedirects(false)
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .cookieJar(object : CookieJar {
                override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
                    val list = cookieStore.getOrPut(url.host) { mutableListOf() }
                    list.removeAll { old -> cookies.any { it.name == old.name } }
                    list.addAll(cookies)
                }

                override fun loadForRequest(url: HttpUrl): List<Cookie> {
                    return cookieStore.entries
                        .filter { (host, _) -> url.host == host || url.host.endsWith(".$host") }
                        .flatMap { it.value }
                }
            })
            .build()

        fun scopedCookieHeaderFor(targetUrl: String): String? {
            val httpUrl = targetUrl.toHttpUrlOrNull() ?: return null
            val cookies = cookieStore.entries
                .filter { (host, _) -> httpUrl.host == host || httpUrl.host.endsWith(".$host") }
                .flatMap { it.value }
            if (cookies.isEmpty()) return null
            return cookies.joinToString("; ") { "${it.name}=${it.value}" }
                .replace("\r", "")
                .replace("\n", "")
        }

        var currentUrl = MoviesNetworkClient.stripTrackingParams(initialUrl)
        var currentReferer = referer?.takeIf { isSafeExternalHttpUrlAndroid(it) }
        var pendingPost: Pair<String, FormBody>? = null
        val visited = HashSet<String>()

        for (hop in 0 until 8) {
            if (!isSafeExternalHttpUrlAndroid(currentUrl)) return null

            if (pendingPost == null) {
                val unwrapped = unwrapRedirectParamUrl(currentUrl)
                if (unwrapped != null && isSafeExternalHttpUrlAndroid(unwrapped) && visited.add("GET:$currentUrl")) {
                    currentReferer = currentUrl
                    currentUrl = MoviesNetworkClient.stripTrackingParams(unwrapped)
                    continue
                }
            }

            val pdId = extractPixeldrainId(currentUrl)
            if (pdId != null && !currentUrl.contains("/api/file/")) {
                val pdDirect = "https://pixeldrain.com/api/file/$pdId?download"
                return ResolvedDirectTargetInternal(
                    url = pdDirect,
                    cookieHeader = scopedCookieHeaderFor(pdDirect),
                    referer = currentUrl,
                    suggestedFilename = null,
                    contentType = "video/mp4"
                )
            }

            val gdId = extractGoogleDriveId(currentUrl)
            if (gdId != null && !currentUrl.contains("drive.usercontent.google.com") && !currentUrl.contains("confirm=")) {
                currentReferer = currentUrl
                currentUrl = "https://drive.usercontent.google.com/download?id=$gdId&export=download&confirm=t"
            }

            val visitKey = if (pendingPost != null) "POST:${pendingPost.first}" else "GET:$currentUrl"
            if (!visited.add(visitKey)) break

            val targetForHeaders = pendingPost?.first ?: currentUrl
            val stealthHeaders = MoviesNetworkClient.buildStealthHeaders(
                url = targetForHeaders,
                referer = currentReferer,
                kind = "html",
                profile = sessionProfile
            )
            val reqBuilder = Request.Builder().url(currentUrl)
            for ((k, v) in stealthHeaders) {
                reqBuilder.header(k, v)
            }
            if (pendingPost != null) {
                if (!isSafeExternalHttpUrlAndroid(pendingPost.first)) return null
                reqBuilder.post(pendingPost.second)
                pendingPost = null
            } else {
                reqBuilder.get()
            }

            val resp = runCatching { hopClient.newCall(reqBuilder.build()).execute() }.getOrNull() ?: return null
            resp.use { r ->
                if (r.code in 300..399) {
                    val loc = r.header("Location") ?: return null
                    val next = runCatching { URI(currentUrl).resolve(loc).toString() }.getOrNull() ?: return null
                    if (!isSafeExternalHttpUrlAndroid(next)) return null
                    currentReferer = currentUrl
                    currentUrl = next
                    return@use
                }

                val ct = r.header("Content-Type").orEmpty().lowercase(Locale.US)
                val cd = r.header("Content-Disposition").orEmpty()
                val cdLower = cd.lowercase(Locale.US)
                if (r.isSuccessful && (
                        ct.startsWith("video/") ||
                            ct.startsWith("audio/") ||
                            ct.contains("x-matroska") ||
                            (ct.contains("application/octet-stream") && !ct.contains("text/")) ||
                            (cdLower.contains("attachment") && !ct.contains("text/html") && !ct.contains("svg"))
                        )
                ) {
                    return ResolvedDirectTargetInternal(
                        url = currentUrl,
                        cookieHeader = scopedCookieHeaderFor(currentUrl),
                        referer = currentReferer,
                        suggestedFilename = parseFilenameFromContentDispositionAndroid(cd),
                        contentType = ct
                    )
                }
                if (!r.isSuccessful) return null

                val html = r.body?.string()?.take(500_000).orEmpty()

                if (currentUrl.contains("google.com")) {
                    val formAction = Regex("""<form[^>]+id=["']download-form["'][^>]+action=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.get(1)
                    if (!formAction.isNullOrBlank()) {
                        val actionUri = runCatching { URI(currentUrl).resolve(decodeHtmlEntities(formAction)) }.getOrNull()
                        if (actionUri != null) {
                            val builder = actionUri.toString().toHttpUrlOrNull()?.newBuilder()
                            if (builder != null) {
                                val inpRx = Regex("""<input[^>]+name=["']([^"']+)["'][^>]*value=["']([^"']*)["']""", RegexOption.IGNORE_CASE)
                                for (m in inpRx.findAll(html)) {
                                    builder.setQueryParameter(m.groupValues[1], decodeHtmlEntities(m.groupValues[2]))
                                }
                                val built = builder.build().toString()
                                if (isSafeExternalHttpUrlAndroid(built)) {
                                    currentReferer = currentUrl
                                    currentUrl = built
                                    return@use
                                }
                            }
                        }
                    }
                }

                val metaUrl = Regex("""<meta[^>]+http-equiv=["']refresh["'][^>]+content=["'][^"']*url=([^"';\s]+)""", RegexOption.IGNORE_CASE)
                    .find(html)?.groupValues?.get(1)
                if (!metaUrl.isNullOrBlank()) {
                    val next = runCatching { URI(currentUrl).resolve(decodeHtmlEntities(metaUrl)).toString() }.getOrNull()
                    if (!next.isNullOrBlank() && isSafeExternalHttpUrlAndroid(next)) {
                        currentReferer = currentUrl
                        currentUrl = next
                        return@use
                    }
                }

                val directAnchorRx = Regex("""<a[^>]+href=["'](https?://[^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
                var bestTarget: String? = null
                var bestScore = 0
                for (m in directAnchorRx.findAll(html)) {
                    val href = decodeHtmlEntities(m.groupValues[1])
                    if (!isSafeExternalHttpUrlAndroid(href)) continue
                    val txt = m.groupValues[2].replace(Regex("""<[^>]+>"""), " ").trim().lowercase(Locale.US)
                    val s = when {
                        Regex("""\.(mp4|mkv|webm|m3u8)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(href) -> 900
                        extractGoogleDriveId(href) != null -> 850
                        extractPixeldrainId(href) != null -> 820
                        href.contains("workers.dev", true) || href.contains("r2.dev", true) -> 760
                        Regex("""\b(get\s*link|continue|direct\s*download|instant\s*download|download\s*now|proceed)\b""").containsMatchIn(txt) -> 450
                        else -> 0
                    }
                    if (s > bestScore && href != currentUrl) {
                        bestScore = s
                        bestTarget = href
                    }
                }
                if (bestTarget != null) {
                    currentReferer = currentUrl
                    currentUrl = bestTarget
                    return@use
                }

                val formMatch = Regex("""<form[^>]+action=["']([^"']*)["'][^>]*>([\s\S]*?)</form>""", RegexOption.IGNORE_CASE).find(html)
                if (formMatch != null) {
                    val action = runCatching { URI(currentUrl).resolve(decodeHtmlEntities(formMatch.groupValues[1].ifBlank { currentUrl })).toString() }.getOrNull()
                    val bodyHtml = formMatch.groupValues[2]
                    val fb = FormBody.Builder()
                    var count = 0
                    for (im in Regex("""<input[^>]+name=["']([^"']+)["'][^>]*value=["']([^"']*)["']""", RegexOption.IGNORE_CASE).findAll(bodyHtml)) {
                        fb.add(im.groupValues[1], decodeHtmlEntities(im.groupValues[2]))
                        count++
                    }
                    if (action != null && count > 0 && isSafeExternalHttpUrlAndroid(action)) {
                        currentReferer = currentUrl
                        if (formMatch.value.contains("method=\"post\"", true) || formMatch.value.contains("method='post'", true)) {
                            pendingPost = action to fb.build()
                            currentUrl = action
                        } else {
                            val hb = action.toHttpUrlOrNull()?.newBuilder()
                            if (hb != null) {
                                for (im in Regex("""<input[^>]+name=["']([^"']+)["'][^>]*value=["']([^"']*)["']""", RegexOption.IGNORE_CASE).findAll(bodyHtml)) {
                                    hb.setQueryParameter(im.groupValues[1], decodeHtmlEntities(im.groupValues[2]))
                                }
                                val built = hb.build().toString()
                                if (isSafeExternalHttpUrlAndroid(built)) {
                                    currentUrl = built
                                }
                            }
                        }
                        return@use
                    }
                }

                return null
            }
        }
        return null
    }

    suspend fun resolveDirectDownloadTarget(
        movieTitle: String,
        stream: MovieStreamOption
    ): ResolvedDirectDownload? = withContext(Dispatchers.IO) {
        val rawUrl = stream.directUrl?.trim()?.takeIf { it.isNotBlank() } ?: return@withContext null
        if (!isSafeExternalHttpUrlAndroid(rawUrl)) return@withContext null
        val target = resolveMultiHopDirectTargetWithCookiesSync(rawUrl, stream.referer) ?: return@withContext null
        if (!isSafeExternalHttpUrlAndroid(target.url)) return@withContext null
        val safeName = sanitizeDownloadFilenameAndroid(
            rawName = target.suggestedFilename ?: stream.filename,
            urlOrMimeHint = "${target.contentType.orEmpty()} ${target.url}",
            fallbackTitle = "${movieTitle}_${stream.qualityLabel}"
        )
        ResolvedDirectDownload(
            finalUrl = target.url,
            safeFilename = safeName,
            cookieHeader = target.cookieHeader,
            referer = target.referer?.takeIf { isSafeExternalHttpUrlAndroid(it) },
            userAgent = stream.userAgent?.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }
                ?: "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        )
    }

    private suspend fun fetchTamilMvTopicStreams(
        topicId: String,
        preferredTopicUrl: String?,
        forceRefresh: Boolean = false
    ): Pair<List<MovieStreamOption>, String?> {
        var html: String? = null
        var resolvedTopicUrl: String? = preferredTopicUrl
        val cached = if (!forceRefresh) topicHtmlCache[topicId] else null
        if (cached != null && System.currentTimeMillis() - cached.second < 15 * 60_000L) {
            html = cached.first
        }

        if (html == null) {
            val candidates = ArrayList<String>(4)
            if (!preferredTopicUrl.isNullOrBlank()) candidates.add(preferredTopicUrl)
            for (mirror in getOrderedTamilMvMirrors()) {
                candidates.add("$mirror/index.php?/forums/topic/$topicId-release/")
            }
            for (url in candidates) {
                try {
                    val originRef = url.toHttpUrlOrNull()?.let { "${it.scheme}://${it.host}/" }
                    val hdrs = if (originRef != null) HTML_HEADERS + ("Referer" to originRef) else HTML_HEADERS
                    val fetched = MoviesNetworkClient.getString(url, hdrs)
                    val hasPostContent =
                        fetched.contains("magnet:?xt=") ||
                            fetched.contains("cPost_contentWrap") ||
                            fetched.contains("data-role=\"commentContent\"") ||
                            Regex("""drive\.google\.com|pixeldrain|gofile|gdflix|gdtot|hubcloud|ouo\.|gplinks""", RegexOption.IGNORE_CASE).containsMatchIn(fetched)
                    if (hasPostContent) {
                        html = fetched
                        resolvedTopicUrl = url
                        topicHtmlCache[topicId] = fetched to System.currentTimeMillis()
                        break
                    }
                } catch (_: Exception) {
                }
            }
        }

        if (html == null) return emptyList<MovieStreamOption>() to null

        val imdbId = IMDB_ID_REGEX.find(html)?.groupValues?.get(1)
        val streams = ArrayList<MovieStreamOption>()
        val seenHashes = HashSet<String>()
        var idx = 0

        // 1. Extract Direct, Google Drive, and Multi-Hop Ad-Wrapped links from topic post body
        val postScopeStart = html.indexOf("cPost_contentWrap").takeIf { it >= 0 }
            ?: html.indexOf("commentContent").takeIf { it >= 0 }
            ?: 0
        val postScopeEnd = html.indexOf("ipsComment_controls", postScopeStart).takeIf { it > postScopeStart }
            ?: minOf(html.length, postScopeStart + 65_000)
        val postBody = html.substring(postScopeStart, postScopeEnd)

        data class DirectCandidateInternal(
            val url: String,
            val anchorText: String,
            val lineText: String,
            val qualityLabel: String,
            val score: Int
        )

        val directCandidates = ArrayList<DirectCandidateInternal>()
        val anchorRx = Regex("""<a[^>]+href=["'](https?://[^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val ignoredHosts = listOf(
            "1tamilmv.", "tamilmv.", "imdb.com", "youtube.com", "youtu.be",
            "facebook.com", "fbcdn.net", "twitter.com", "pbs.twimg.com", "twimg.com", "x.com",
            "instagram.com", "cdninstagram.com", "imgur.com", "imgbb.com", "ibb.co",
            "postimg.cc", "postimages.org", "pixelbb.com", "pixhost.to", "imagebam.com",
            "imgbox.com", "fastpic.ru", "freeimage.host", "imgtaxi.com", "imgdrive.net",
            "acidimg.cc", "picstate.com", "lookimg.com", "giphy.com", "tenor.com",
            "t.me", "telegram."
        )
        val directHosts = listOf("drive.google.com", "drive.usercontent.google.com", "pixeldrain.", "gofile.io", "buzzheavier.com", "archive.org", "workers.dev", "r2.dev")
        val wrapperHosts = listOf("gdflix", "gdtot", "driveleech", "driveseed", "hubcloud", "filepress", "appdrive", "ouo.", "gplinks", "shrinkme", "droplink", "tnlink", "rocklinks", "cuty.io", "bit.ly", "tinyurl.com")
        val seenDirectUrls = HashSet<String>()

        for (am in anchorRx.findAll(postBody)) {
            val rawHref = decodeHtmlEntities(am.groupValues[1]).trim()
            if (rawHref.isBlank() || !seenDirectUrls.add(rawHref)) continue
            val lowerHref = rawHref.lowercase(Locale.US)
            if (ignoredHosts.any { lowerHref.contains(it) }) continue
            if (Regex("""\.(jpg|jpeg|png|gif|webp|svg|ico|css|js)(?:[?#]|$)|[?&]format=(?:jpg|jpeg|png|webp|gif)\b|/image/vlcsnap|\bvlcsnap-\d{4}""", RegexOption.IGNORE_CASE).containsMatchIn(lowerHref)) continue

            val text = decodeHtmlEntities(am.groupValues[2].replace(Regex("""<[^>]+>"""), " ")).replace(Regex("""\s+"""), " ").trim()

            // Isolate the exact inline line/clause immediately preceding this <a> inside multi-resolution blocks
            val beforeStart = (am.range.first - 220).coerceAtLeast(0)
            val beforeHtml = postBody.substring(beforeStart, am.range.first)
            val beforeLower = beforeHtml.lowercase(Locale.US)
            val lastBreakIdx = maxOf(
                beforeLower.lastIndexOf("<br"),
                beforeLower.lastIndexOf("</a>"),
                beforeLower.lastIndexOf("</p>"),
                beforeLower.lastIndexOf("</div>"),
                beforeLower.lastIndexOf("</li>")
            )
            val segmentHtml = if (lastBreakIdx >= 0) beforeHtml.substring(lastBreakIdx) else beforeHtml
            val immediateLineText = decodeHtmlEntities(segmentHtml.replace(Regex("""<[^>]+>"""), " "))
                .replace(Regex("""\s+"""), " ")
                .trim()
                .takeLast(180)

            val combined = "$text $immediateLineText $lowerHref"
            val isDirectMediaExt = Regex("""\.(mp4|mkv|webm|mov|m4v|m3u8)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(lowerHref)
            val isGDrive = extractGoogleDriveId(rawHref) != null || lowerHref.contains("drive.google.com")
            val isDirectHost = isDirectMediaExt || isGDrive || directHosts.any { lowerHref.contains(it) }
            val isWrapper = wrapperHosts.any { lowerHref.contains(it) }
            val mentionsDirect = Regex("""\b(g[\s._-]*drive|google[\s._-]*drive|direct[\s._-]*link|direct[\s._-]*download|watch[\s._-]*online|1080p|720p|480p|2160p|4k)\b""", RegexOption.IGNORE_CASE).containsMatchIn(combined)

            if (!isDirectHost && !isWrapper && !mentionsDirect) continue

            val candQuality = extractQualityBadge("$text $rawHref")
                ?: extractQualityBadge(immediateLineText)
                ?: "HD"
            var score = when {
                isDirectMediaExt -> 500
                isGDrive -> 420
                isDirectHost -> 360
                isWrapper -> 280
                else -> 200
            }
            score += when (candQuality) {
                "1080p" -> 240
                "720p" -> 140
                "HD" -> 110
                "4K" -> 80
                "480p" -> 40
                else -> 0
            }
            directCandidates.add(DirectCandidateInternal(rawHref, text, immediateLineText, candQuality, score))
        }

        val sortedCandidates = directCandidates.sortedByDescending { it.score }
        val pickedCandidateUrls = HashSet<String>()
        val topDirects = ArrayList<DirectCandidateInternal>()
        for (targetQ in listOf("1080p", "720p", "4K", "HD")) {
            var addedForQ = 0
            for (cand in sortedCandidates) {
                if (cand.qualityLabel == targetQ && pickedCandidateUrls.add(cand.url)) {
                    topDirects.add(cand)
                    addedForQ++
                    if (addedForQ >= 2) break
                }
            }
        }
        for (cand in sortedCandidates) {
            if (topDirects.size >= 6) break
            if (pickedCandidateUrls.add(cand.url)) {
                topDirects.add(cand)
            }
        }

        val resolvedDirectList = coroutineScope {
            topDirects.map { cand ->
                async {
                    val target = resolveMultiHopDirectTargetWithCookiesSync(cand.url, resolvedTopicUrl)
                    cand to target
                }
            }.awaitAll()
        }

        for ((cand, target) in resolvedDirectList) {
            val playableUrl = target?.url ?: continue
            if (!seenHashes.add(playableUrl)) continue
            val suggestedName = target.suggestedFilename?.takeIf { it.isNotBlank() }
            val qualityLabel = suggestedName?.let { extractQualityBadge(it) }
                ?: cand.qualityLabel.takeIf { it != "HD" }
                ?: extractQualityBadge("${cand.anchorText} ${cand.lineText} ${cand.url} $playableUrl")
                ?: "HD"
            val usedGDrive = extractGoogleDriveId(cand.url) != null || extractGoogleDriveId(playableUrl) != null || playableUrl.contains("googleusercontent.com")
            val audioLangs = extractAudioLanguages("${cand.anchorText} ${cand.lineText} ${cand.url}")
            val finalAudio = if (audioLangs.contains("Tamil")) audioLangs else listOf("Tamil") + audioLangs
            val isMulti = finalAudio.size > 1
            val sizeLabel = (MAGNET_SIZE_REGEX.find(cand.anchorText) ?: MAGNET_SIZE_REGEX.find(cand.lineText))
                ?.groupValues?.get(1)?.uppercase(Locale.US)
            val displayTitle = suggestedName
                ?: cand.anchorText.takeIf { it.length > 3 }
                ?: if (usedGDrive) "Google Drive Direct ($qualityLabel)" else "1TamilMV Direct ($qualityLabel)"

            streams.add(
                MovieStreamOption(
                    id = "1tamilmv_direct_${topicId}_${idx++}",
                    title = displayTitle,
                    displayTitle = displayTitle,
                    sourceAddon = "1TamilMV Direct",
                    providerName = if (usedGDrive) "1TamilMV · GDrive Direct" else "1TamilMV · Direct",
                    qualityLabel = qualityLabel,
                    qualityRank = qualityRankFor(qualityLabel, hasDirectUrl = true),
                    audioLabel = if (isMulti) "${finalAudio.joinToString(" + ")} (Multi)" else "Tamil",
                    audioLanguages = finalAudio,
                    isTamilOrDual = true,
                    isPureTamil = !isMulti,
                    isMultiAudio = isMulti,
                    sizeLabel = sizeLabel,
                    seeders = 99,
                    directUrl = playableUrl,
                    infoHash = null,
                    fileIdx = null,
                    filename = suggestedName ?: "$topicId.mp4",
                    userAgent = "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
                    referer = resolvedTopicUrl,
                    sourcesTrackers = emptyList(),
                    fastPlayScore = TorrentTrackersConfig.computeSmartStreamScore(
                        qualityLabel = qualityLabel,
                        sizeLabel = sizeLabel,
                        seeders = 99,
                        isDirect = true,
                        titleText = displayTitle
                    ),
                    isFastRecommended = true,
                    topicPageUrl = resolvedTopicUrl
                )
            )
        }

        for (m in MAGNET_LINK_REGEX.findAll(html)) {
            val rawMagnet = decodeHtmlEntities(m.groupValues[1])
            val infoHash = m.groupValues[2].lowercase(Locale.US)
            if (!seenHashes.add(infoHash)) continue

            val dnMatch = Regex("""[?&]dn=([^&]+)""", RegexOption.IGNORE_CASE).find(rawMagnet)
            var displayTitle = dnMatch?.groupValues?.get(1)?.let {
                runCatching { URLDecoder.decode(it.replace("+", " "), "UTF-8") }.getOrDefault(it)
            }.orEmpty()
            displayTitle = displayTitle.replace(Regex("""^www\.1TamilMV\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "").trim()
            if (displayTitle.isBlank()) displayTitle = "1TamilMV Stream #${idx + 1}"

            val trackers = Regex("""[?&]tr=([^&]+)""", RegexOption.IGNORE_CASE)
                .findAll(rawMagnet)
                .mapNotNull { tr -> runCatching { URLDecoder.decode(tr.groupValues[1], "UTF-8") }.getOrNull() }
                .toList()

            val windowStart = (m.range.first - 700).coerceAtLeast(0)
            val precedingHtml = html.substring(windowStart, m.range.first)
            val attMatch = ATTACHMENT_HREF_REGEX.findAll(precedingHtml).lastOrNull()
            val attachmentUrl = attMatch?.groupValues?.get(1)?.let { decodeHtmlEntities(it) }

            val audioLangs = extractAudioLanguages(displayTitle).toMutableList()
            if (!audioLangs.contains("Tamil")) audioLangs.add(0, "Tamil")

            val qualityLabel = extractQualityBadge(displayTitle) ?: "HD"
            val qualityRank = qualityRankFor(qualityLabel, hasDirectUrl = false)
            val sizeLabel = MAGNET_SIZE_REGEX.find(displayTitle)?.groupValues?.get(1)?.uppercase(Locale.US)
            val isMulti = audioLangs.size > 1 || MULTI_AUDIO_REGEX.containsMatchIn(displayTitle)

            val fastScore = computeFastPlayScore(
                qualityLabel = qualityLabel,
                sizeLabel = sizeLabel,
                seeders = 25,
                isDirect = false,
                titleText = displayTitle
            )

            streams.add(
                MovieStreamOption(
                    id = "1tamilmv_${infoHash}_$idx",
                    title = displayTitle,
                    displayTitle = displayTitle,
                    sourceAddon = "1TamilMV",
                    providerName = "1TamilMV Live",
                    qualityLabel = qualityLabel,
                    qualityRank = qualityRank,
                    audioLabel = if (isMulti) "${audioLangs.joinToString(" + ")} (Multi)" else "Tamil",
                    audioLanguages = audioLangs,
                    isTamilOrDual = true,
                    isPureTamil = !isMulti && audioLangs.size == 1,
                    isMultiAudio = isMulti,
                    sizeLabel = sizeLabel,
                    seeders = 25,
                    directUrl = null,
                    infoHash = infoHash,
                    fileIdx = null,
                    filename = displayTitle,
                    userAgent = null,
                    referer = null,
                    sourcesTrackers = trackers,
                    fastPlayScore = fastScore,
                    attachmentUrl = attachmentUrl,
                    topicPageUrl = resolvedTopicUrl
                )
            )
            idx++
        }

        return streams to imdbId
    }

    private fun parseMetasStrictTamil(
        arr: JSONArray?,
        catalogSource: String,
        strictTamil: Boolean,
        isSeriesCatalog: Boolean = false
    ): List<MovieCatalogItem> {
        if (arr == null) return emptyList()
        val list = ArrayList<MovieCatalogItem>(arr.length())
        for (i in 0 until arr.length()) {
            val m = arr.optJSONObject(i) ?: continue
            val id = m.optString("id", "").ifBlank { m.optString("imdb_id", "") }
            val name = m.optString("name", "").trim()
            if (id.isBlank() || name.isBlank()) continue
            if (Regex("""rate[\s-]?limit|too many requests|configure\s+mediafusion|elfhosted.*limit""", RegexOption.IGNORE_CASE).containsMatchIn(name)) {
                continue
            }
            val desc = m.optString("description", "").takeIf { it.isNotBlank() }
            val metaLang = m.optString("language", "")
            val textToCheck = "$name ${desc.orEmpty()} $metaLang"

            if (strictTamil && !isSeriesCatalog &&
                NON_TAMIL_ONLY_TITLE_REGEX.containsMatchIn(textToCheck) &&
                !TAMIL_ONLY_REGEX.containsMatchIn(textToCheck)
            ) {
                continue
            }

            val langs = extractAudioLanguages(textToCheck).toMutableList()
            if (langs.isEmpty()) langs.add("Tamil")
            val isMulti = langs.size > 1 || MULTI_AUDIO_REGEX.containsMatchIn(textToCheck)

            val genresList = ArrayList<String>()
            val gArr = m.optJSONArray("genres") ?: m.optJSONArray("genre")
            if (gArr != null) {
                for (i in 0 until gArr.length()) {
                    val g = gArr.optString(i, "").trim()
                    if (g.isNotEmpty()) genresList.add(g)
                }
            }

            list.add(
                MovieCatalogItem(
                    id = id,
                    name = name,
                    posterUrl = sanitizePosterUrl(m.optString("poster", "")),
                    backgroundUrl = sanitizePosterUrl(m.optString("background", "")),
                    releaseYear = m.optString("releaseInfo", "").takeIf { it.isNotBlank() }
                        ?: m.optString("year", "").takeIf { it.isNotBlank() },
                    description = desc,
                    imdbRating = m.optString("imdbRating", "").takeIf { it.isNotBlank() },
                    genres = genresList,
                    catalogSource = catalogSource,
                    imdbId = id.takeIf { it.startsWith("tt") },
                    qualityBadge = extractQualityBadge(textToCheck),
                    audioBadge = when {
                        catalogSource.contains("Dubbed", ignoreCase = true) -> "TAM DUB"
                        isSeriesCatalog -> "TAM SERIES"
                        isMulti -> "TAM+${maxOf(1, langs.size - 1)}"
                        else -> "TAMIL"
                    },
                    isMultiAudio = isMulti,
                    hasTamilAudio = true,
                    isSeries = isSeriesCatalog
                )
            )
        }
        return list
    }

    private fun parseStreamsArray(arr: JSONArray, addonName: String): List<MovieStreamOption> {
        val out = ArrayList<MovieStreamOption>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.optJSONObject(i) ?: continue
            val directUrl = s.optString("url", "").takeIf {
                it.startsWith("http://", ignoreCase = true) || it.startsWith("https://", ignoreCase = true)
            }
            val infoHash = s.optString("infoHash", "").takeIf { it.isNotBlank() }
            if (directUrl == null && infoHash == null) continue

            val rawName = s.optString("name", addonName).trim()
            val rawTitle = s.optString("title", "").ifBlank { s.optString("description", "") }.trim()
            val combined = "$rawName $rawTitle"

            val behaviorHints = s.optJSONObject("behaviorHints")
            val filename = behaviorHints?.optString("filename", "")?.takeIf { it.isNotBlank() }
            val proxyHeaders = behaviorHints?.optJSONObject("proxyHeaders")?.optJSONObject("request")
            val ua = proxyHeaders?.optString("User-Agent", "")?.takeIf { it.isNotBlank() }
            val referer = proxyHeaders?.optString("Referer", "")?.takeIf { it.isNotBlank() }

            val fileIdx = if (s.has("fileIdx") && !s.isNull("fileIdx")) s.optInt("fileIdx") else null
            val trackers = ArrayList<String>()
            val srcArr = s.optJSONArray("sources")
            if (srcArr != null) {
                for (t in 0 until srcArr.length()) {
                    val tr = srcArr.optString(t, "").trim()
                    if (tr.isNotEmpty()) trackers.add(tr)
                }
            }

            val qualityLabel = extractQualityBadge(combined) ?: if (directUrl != null) "HD" else "WEB-DL"
            val qualityRank = qualityRankFor(qualityLabel, directUrl != null)

            val seeders = SEEDERS_REGEX.find(rawTitle)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            val sizeLabel = SIZE_REGEX.find(rawTitle)?.groupValues?.get(1)?.trim()
            val providerName = ENGINE_REGEX.find(rawTitle)?.groupValues?.get(1)?.trim()
                ?: if (directUrl != null) "Direct Stream" else addonName

            val audioLangs = extractAudioLanguages(combined)
            val hasTamil = audioLangs.contains("Tamil") ||
                TAMIL_ONLY_REGEX.containsMatchIn(combined) ||
                combined.contains("🇮🇳")
            val isMulti = audioLangs.size > 1 || MULTI_AUDIO_REGEX.containsMatchIn(combined)
            val isPureTamil = hasTamil && !isMulti && audioLangs.size <= 1

            val audioLabel = when {
                isMulti && audioLangs.isNotEmpty() -> "${audioLangs.joinToString(" + ")} (Multi)"
                hasTamil -> "Tamil"
                audioLangs.isNotEmpty() -> audioLangs.joinToString(" + ")
                directUrl != null -> "Direct"
                else -> "Original"
            }

            val firstLineTitle = rawTitle.lineSequence().firstOrNull()?.trim().orEmpty()
                .ifBlank { filename ?: "$qualityLabel Stream" }
            val fastScore = computeFastPlayScore(
                qualityLabel = qualityLabel,
                sizeLabel = sizeLabel,
                seeders = seeders,
                isDirect = directUrl != null,
                titleText = "$firstLineTitle ${filename.orEmpty()}"
            )

            out.add(
                MovieStreamOption(
                    id = "${addonName}_${infoHash ?: directUrl.hashCode()}_$i",
                    title = rawTitle,
                    displayTitle = firstLineTitle,
                    sourceAddon = addonName,
                    providerName = providerName,
                    qualityLabel = qualityLabel,
                    qualityRank = qualityRank,
                    audioLabel = audioLabel,
                    audioLanguages = if (audioLangs.isNotEmpty()) audioLangs else listOf(audioLabel),
                    isTamilOrDual = hasTamil,
                    isPureTamil = isPureTamil,
                    isMultiAudio = isMulti,
                    sizeLabel = sizeLabel,
                    seeders = seeders,
                    directUrl = directUrl,
                    infoHash = infoHash,
                    fileIdx = fileIdx,
                    filename = filename,
                    userAgent = ua,
                    referer = referer,
                    sourcesTrackers = trackers,
                    fastPlayScore = fastScore
                )
            )
        }
        return out
    }

    private fun extractAudioLanguages(text: String): List<String> {
        val rules = listOf(
            Regex("""\b(tamil|tam)\b|தமிழ்""", RegexOption.IGNORE_CASE) to "Tamil",
            Regex("""\b(telugu|tel)\b""", RegexOption.IGNORE_CASE) to "Telugu",
            Regex("""\b(hindi|hin)\b""", RegexOption.IGNORE_CASE) to "Hindi",
            Regex("""\b(malayalam|mal)\b""", RegexOption.IGNORE_CASE) to "Malayalam",
            Regex("""\b(kannada|kan)\b""", RegexOption.IGNORE_CASE) to "Kannada",
            Regex("""\b(english|eng)\b""", RegexOption.IGNORE_CASE) to "English",
            Regex("""\b(korean|kor)\b""", RegexOption.IGNORE_CASE) to "Korean",
            Regex("""\b(japanese|jap)\b""", RegexOption.IGNORE_CASE) to "Japanese",
            Regex("""\b(chinese|chi)\b""", RegexOption.IGNORE_CASE) to "Chinese",
            Regex("""\b(spanish|spa)\b""", RegexOption.IGNORE_CASE) to "Spanish"
        )
        val found = ArrayList<String>(4)
        for ((rx, label) in rules) {
            if (rx.containsMatchIn(text) && !found.contains(label)) {
                found.add(label)
            }
        }
        return found
    }

    private fun extractQualityBadge(text: String): String? {
        val m = RESOLUTION_REGEX.find(text)?.groupValues?.get(1)?.uppercase(Locale.US) ?: return null
        return when (m) {
            "4K", "2160P" -> "4K"
            "1440P" -> "1440p"
            "1080P" -> "1080p"
            "720P" -> "720p"
            "576P" -> "576p"
            "480P" -> "480p"
            "360P" -> "360p"
            else -> m
        }
    }

    private fun qualityRankFor(qualityLabel: String, hasDirectUrl: Boolean): Int {
        return when (qualityLabel) {
            "4K" -> 500
            "1440p" -> 450
            "1080p" -> 400
            "720p" -> 300
            "HD" -> if (hasDirectUrl) 320 else 280
            "576p" -> 200
            "480p" -> 150
            else -> 100
        }
    }

    private fun cleanTamilMvTitle(rawHeading: String): Triple<String, String?, Boolean> {
        val decoded = decodeHtmlEntities(rawHeading)
            .replace(Regex("""^(?:www\.)?1tamilmv\.[a-z]{2,6}\s*[-–:]\s*""", RegexOption.IGNORE_CASE), "")
            .trim()
        val isSeries = SERIES_EPISODE_REGEX.containsMatchIn(decoded)
        val yearMatch = YEAR_REGEX.find(decoded)
        val year = yearMatch?.groupValues?.get(1)
        var title = if (yearMatch != null) {
            decoded.substring(0, yearMatch.range.first).trim()
                .replace(Regex("""\.-+\."""), " ")
                .replace(Regex("""(?<=\w)\.(?=\w)"""), " ")
                .replace(Regex("""\(\s*S\d+\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\(\s*Season\s*\d+\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\[[^\]]*]"""), " ")
                .replace(Regex("""[-–:\[\]\s]+$"""), "")
                .replace(Regex("""\s+"""), " ")
                .trim()
        } else {
            decoded
                .replace(Regex("""\.-+\."""), " ")
                .replace(Regex("""(?<=\w)\.(?=\w)"""), " ")
                .replace(Regex("""\(\s*S\d+\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\(\s*Season\s*\d+\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(
                    Regex(
                        """\b(Tamil|Telugu|Hindi|Malayalam|Kannada|English|Multi[\s._-]*Audio|TRUE|HQ|WEB-DL|HDRip|PreDVD|UHD|HD|ESub|HC-ESub|Complete\s*Season|Season\s*\d+|S\d+|EP.*)\b.*$""",
                        RegexOption.IGNORE_CASE
                    ),
                    ""
                )
                .replace(Regex("""[-–:\[\]\s]+$"""), "")
                .replace(Regex("""\s+"""), " ")
                .trim()
        }
        if (title.isBlank()) {
            title = decoded.substringBefore('(').trim().ifBlank { decoded }
        }
        return Triple(title, year, isSeries)
    }

    private fun decodeHtmlEntities(input: String): String {
        return input
            .replace("&amp;", "&", ignoreCase = true)
            .replace("&nbsp;", " ", ignoreCase = true)
            .replace("&quot;", "\"", ignoreCase = true)
            .replace(Regex("""&#0*39;|&#x0*27;|&apos;""", RegexOption.IGNORE_CASE), "'")
            .replace("&lt;", "<", ignoreCase = true)
            .replace("&gt;", ">", ignoreCase = true)
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    // -------------------------------------------------------------------------
    // Web Series Episode-Wise Picker (1080p default + auto-fallback)
    // Parses multi-episode .torrent season packs directly via Cloudflare DoH
    // -------------------------------------------------------------------------

    private val seriesEpisodesCache = ConcurrentHashMap<String, Pair<SeriesEpisodesResult, Long>>()
    private val VIDEO_EXT_REGEX = Regex("""\.(mkv|mp4|m4v|webm|mov|avi|ts|m2ts)$""", RegexOption.IGNORE_CASE)
    private val ATTACHMENT_HREF_REGEX = Regex("""href=["']([^"']*attachment\.php\?[^"']+)["']""", RegexOption.IGNORE_CASE)
    private val EPISODE_QUALITY_ORDER = listOf("1080p", "720p", "4K", "1440p", "HD", "576p", "480p", "360p")

    private data class TorrentFileEntry(
        val fileIdx: Int,
        val path: String,
        val name: String,
        val length: Long
    )

    private data class SeriesMagnetCandidate(
        val infoHash: String,
        val displayTitle: String,
        val qualityLabel: String,
        val audioLabel: String,
        val sizeLabel: String?,
        val trackers: List<String>,
        val attachmentUrl: String?
    )

    private fun normalizeQualityChoice(raw: String?): String {
        val cleaned = raw?.trim()?.uppercase(Locale.US).orEmpty()
        return when {
            cleaned.contains("2160") || cleaned == "4K" -> "4K"
            cleaned.contains("1440") -> "1440p"
            cleaned.contains("1080") -> "1080p"
            cleaned.contains("720") -> "720p"
            cleaned.contains("576") -> "576p"
            cleaned.contains("480") -> "480p"
            cleaned.contains("360") -> "360p"
            cleaned == "HD" -> "HD"
            else -> "1080p"
        }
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

    private fun decodeBencodeAt(data: ByteArray, start: Int): Pair<Any?, Int> {
        if (start >= data.size) return null to start
        val marker = data[start].toInt().toChar()
        return when (marker) {
            'i' -> {
                var end = start + 1
                while (end < data.size && data[end].toInt().toChar() != 'e') end++
                val numStr = String(data, start + 1, (end - start - 1).coerceAtLeast(0), Charsets.US_ASCII)
                (numStr.toLongOrNull() ?: 0L) to (end + 1)
            }
            'l' -> {
                val list = ArrayList<Any?>()
                var pos = start + 1
                while (pos < data.size && data[pos].toInt().toChar() != 'e') {
                    val (item, nextPos) = decodeBencodeAt(data, pos)
                    if (nextPos <= pos) break
                    list.add(item)
                    pos = nextPos
                }
                list to (pos + 1)
            }
            'd' -> {
                val map = LinkedHashMap<String, Any?>()
                var pos = start + 1
                while (pos < data.size && data[pos].toInt().toChar() != 'e') {
                    val (rawKey, afterKey) = decodeBencodeAt(data, pos)
                    if (afterKey <= pos) break
                    val key = when (rawKey) {
                        is ByteArray -> String(rawKey, Charsets.UTF_8)
                        else -> rawKey?.toString().orEmpty()
                    }
                    val (value, afterVal) = decodeBencodeAt(data, afterKey)
                    if (afterVal <= afterKey) break
                    map[key] = value
                    pos = afterVal
                }
                map to (pos + 1)
            }
            in '0'..'9' -> {
                var colon = start
                while (colon < data.size && data[colon].toInt().toChar() != ':') colon++
                val lenStr = String(data, start, (colon - start).coerceAtLeast(0), Charsets.US_ASCII)
                val len = lenStr.toIntOrNull() ?: 0
                val contentStart = colon + 1
                val contentEnd = (contentStart + len).coerceAtMost(data.size)
                val slice = data.copyOfRange(contentStart, contentEnd)
                slice to contentEnd
            }
            else -> null to (start + 1)
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun extractVideoFilesFromTorrentBytes(bytes: ByteArray): List<TorrentFileEntry> {
        if (bytes.size < 32 || bytes[0].toInt().toChar() != 'd') return emptyList()
        val (rootObj, _) = runCatching { decodeBencodeAt(bytes, 0) }.getOrDefault(null to 0)
        val root = rootObj as? Map<String, Any?> ?: return emptyList()
        val info = root["info"] as? Map<String, Any?> ?: return emptyList()

        val filesList = info["files"] as? List<Any?>
        if (filesList != null) {
            val out = ArrayList<TorrentFileEntry>()
            for ((idx, rawEntry) in filesList.withIndex()) {
                val entry = rawEntry as? Map<String, Any?> ?: continue
                val length = (entry["length"] as? Long) ?: 0L
                val rawPath = (entry["path.utf-8"] as? List<Any?>) ?: (entry["path"] as? List<Any?>) ?: continue
                val parts = rawPath.mapNotNull { seg ->
                    when (seg) {
                        is ByteArray -> String(seg, Charsets.UTF_8)
                        else -> seg?.toString()
                    }
                }
                if (parts.isEmpty()) continue
                val fullPath = parts.joinToString("/")
                val name = parts.last()
                if (fullPath.contains(".pad", ignoreCase = true)) continue
                if (!VIDEO_EXT_REGEX.containsMatchIn(name)) continue
                if (length < 5L * 1024L * 1024L) continue
                out.add(TorrentFileEntry(fileIdx = idx, path = fullPath, name = name, length = length))
            }
            return out
        }

        val nameBytes = (info["name.utf-8"] as? ByteArray) ?: (info["name"] as? ByteArray)
        val singleName = nameBytes?.let { String(it, Charsets.UTF_8) }.orEmpty()
        val singleLen = (info["length"] as? Long) ?: 0L
        if (singleName.isNotBlank() && VIDEO_EXT_REGEX.containsMatchIn(singleName)) {
            return listOf(TorrentFileEntry(fileIdx = 0, path = singleName, name = singleName, length = singleLen))
        }
        return emptyList()
    }

    private fun parseEpisodeMetaFromFilename(filename: String, fallbackIndex: Int): Triple<Int, Int, String> {
        val cleaned = filename
            .replace(Regex("""^www\.1TamilMV\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""\.[a-z0-9]{2,4}$""", RegexOption.IGNORE_CASE), "")
            .trim()

        var season = 1
        var episode = fallbackIndex

        val sxe = Regex("""S(\d{1,2})\s*[._-]?\s*(?:EP|E)\s*(\d{1,3})""", RegexOption.IGNORE_CASE).find(cleaned)
        if (sxe != null) {
            season = sxe.groupValues[1].toIntOrNull() ?: 1
            episode = sxe.groupValues[2].toIntOrNull() ?: fallbackIndex
        } else {
            val seasonOnly = Regex("""(?:Season|S)\s*0?(\d{1,2})""", RegexOption.IGNORE_CASE).find(cleaned)
            if (seasonOnly != null) {
                season = seasonOnly.groupValues[1].toIntOrNull() ?: 1
            }
            val epOnly = Regex("""\b(?:EP|Episode|E)\s*0?(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(cleaned)
                ?: Regex("""\b(\d{1,2})x(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(cleaned)
            if (epOnly != null) {
                if (epOnly.groupValues.size >= 3 && epOnly.groupValues[2].isNotEmpty()) {
                    season = epOnly.groupValues[1].toIntOrNull() ?: season
                    episode = epOnly.groupValues[2].toIntOrNull() ?: fallbackIndex
                } else {
                    episode = epOnly.groupValues[1].toIntOrNull() ?: fallbackIndex
                }
            }
        }

        val cleanTitle = cleaned
            .replace(Regex("""[._]+"""), " ")
            .replace(Regex("""\b(1080p|720p|480p|2160p|4K|TRUE|WEB-DL|HDRip|HEVC|x264|x265|DDP5\.?1|AAC|ESub|HC-ESub|Multi\s*Audio|Tam|Tel|Hin|Mal|Kan|Eng)\b.*$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""\s+"""), " ")
            .trim()
            .ifBlank { "Episode $episode" }

        return Triple(season, episode, cleanTitle)
    }

    suspend fun prefetchTorrentBytes(
        attachmentUrl: String?,
        infoHash: String,
        refererUrl: String?
    ): ByteArray? = withContext(Dispatchers.IO) {
        fetchTorrentAttachmentBytes(attachmentUrl, infoHash, refererUrl)
    }

    private suspend fun fetchTorrentAttachmentBytes(
        attachmentUrl: String?,
        infoHash: String,
        refererUrl: String?
    ): ByteArray? {
        val urls = ArrayList<Pair<String, Map<String, String>>>(4)
        if (!attachmentUrl.isNullOrBlank()) {
            val headers = LinkedHashMap<String, String>(HTML_HEADERS)
            if (!refererUrl.isNullOrBlank()) headers["Referer"] = refererUrl
            urls.add(attachmentUrl to headers)
        }
        val upperHash = infoHash.uppercase(Locale.US)
        urls.add("https://itorrents.org/torrent/$upperHash.torrent" to emptyMap())
        urls.add("https://torrage.info/torrent.php?h=$upperHash" to emptyMap())
        urls.add("https://btcache.me/torrent/$upperHash" to emptyMap())

        for ((url, hdrs) in urls) {
            try {
                val bytes = MoviesNetworkClient.getBytes(url, hdrs)
                if (bytes.size >= 64 && bytes[0].toInt().toChar() == 'd') {
                    return bytes
                }
            } catch (_: Exception) {
            }
        }
        return null
    }

    suspend fun fetchSeriesEpisodes(
        seriesId: String,
        topicUrl: String? = null,
        requestedQuality: String = "1080p",
        context: Context? = null,
        forceRefresh: Boolean = false
    ): SeriesEpisodesResult {
        return fetchSeriesEpisodesWithCacheStatus(
            context = context,
            seriesId = seriesId,
            topicUrl = topicUrl,
            requestedQuality = requestedQuality,
            forceRefresh = forceRefresh
        ).result
    }

    suspend fun fetchSeriesEpisodesWithCacheStatus(
        context: Context?,
        seriesId: String,
        topicUrl: String? = null,
        requestedQuality: String = "1080p",
        forceRefresh: Boolean = false
    ): SeriesEpisodesFetchResult = withContext(Dispatchers.IO) {
        val normRequested = normalizeQualityChoice(requestedQuality)
        val cacheKey = MoviesDiskCache.buildSeriesKey(seriesId, normRequested)
        if (forceRefresh) {
            seriesEpisodesCache.remove(cacheKey)
            if (seriesId.startsWith("tmv:")) {
                topicHtmlCache.remove(seriesId.removePrefix("tmv:"))
            }
            if (context != null) {
                MoviesDiskCache.invalidateSeriesCache(context, seriesId)
            }
        } else {
            seriesEpisodesCache[cacheKey]?.let { (cachedRes, ts) ->
                if (System.currentTimeMillis() - ts < 15 * 60_000L) {
                    return@withContext SeriesEpisodesFetchResult(cachedRes, fromCache = true, cachedAtMs = ts)
                }
            }
            if (context != null) {
                MoviesDiskCache.getSeriesCache(context, cacheKey)?.let { disk ->
                    seriesEpisodesCache[cacheKey] = disk.result to disk.cachedAtMs
                    return@withContext SeriesEpisodesFetchResult(
                        result = disk.result,
                        fromCache = true,
                        cachedAtMs = disk.cachedAtMs
                    )
                }
            }
        }

        if (seriesId.startsWith("tt")) {
            return@withContext try {
                val raw = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/meta/series/$seriesId.json")
                val metaObj = JSONObject(raw).optJSONObject("meta")
                val videos = metaObj?.optJSONArray("videos")
                val seriesTitle = metaObj?.optString("name", seriesId).orEmpty().ifBlank { seriesId }
                val episodes = ArrayList<SeriesEpisodeOption>()
                val seenEp = HashSet<String>()
                if (videos != null) {
                    for (i in 0 until videos.length()) {
                        val v = videos.optJSONObject(i) ?: continue
                        val sNum = v.optInt("season", 0)
                        val eNum = v.optInt("episode", v.optInt("number", 0))
                        if (sNum <= 0 || eNum <= 0) continue
                        if (!seenEp.add("$sNum:$eNum")) continue
                        val epTitle = v.optString("title", "").ifBlank {
                            v.optString("name", "Episode $eNum")
                        }
                        episodes.add(
                            SeriesEpisodeOption(
                                id = "${seriesId}_s${sNum}_e${eNum}",
                                season = sNum,
                                episode = eNum,
                                label = "Episode $eNum",
                                title = epTitle,
                                filename = "$seriesTitle S${sNum.toString().padStart(2, '0')}E${eNum.toString().padStart(2, '0')}",
                                sizeLabel = null,
                                sizeBytes = 0L,
                                qualityLabel = normRequested,
                                audioLabel = "Tamil · Multi",
                                infoHash = "",
                                fileIdx = -1,
                                sourcesTrackers = emptyList(),
                                resolveOnPlay = true
                            )
                        )
                    }
                }
                val sortedEps = episodes.sortedWith(compareBy<SeriesEpisodeOption> { it.season }.thenBy { it.episode })
                val seasons = sortedEps.map { it.season }.distinct().sorted().ifEmpty { listOf(1) }
                val result = SeriesEpisodesResult(
                    seriesId = seriesId,
                    requestedQuality = normRequested,
                    selectedQuality = normRequested,
                    usedFallbackQuality = false,
                    availableQualities = listOf("1080p", "720p", "480p"),
                    seasons = seasons,
                    episodes = sortedEps
                )
                val now = System.currentTimeMillis()
                if (sortedEps.isNotEmpty()) {
                    seriesEpisodesCache[cacheKey] = result to now
                    if (context != null) {
                        MoviesDiskCache.putSeriesCache(context, cacheKey, result)
                    }
                }
                SeriesEpisodesFetchResult(result, fromCache = false, cachedAtMs = now)
            } catch (_: Exception) {
                SeriesEpisodesFetchResult(
                    result = SeriesEpisodesResult(
                        seriesId = seriesId,
                        requestedQuality = normRequested,
                        selectedQuality = normRequested,
                        usedFallbackQuality = false,
                        fallbackMessage = "Unable to load episode guide right now."
                    ),
                    fromCache = false,
                    cachedAtMs = 0L
                )
            }
        }

        if (!seriesId.startsWith("tmv:")) {
            return@withContext SeriesEpisodesFetchResult(
                result = SeriesEpisodesResult(
                    seriesId = seriesId,
                    requestedQuality = normRequested,
                    selectedQuality = normRequested,
                    usedFallbackQuality = false,
                    fallbackMessage = "Episode pack picker is available for web series."
                ),
                fromCache = false,
                cachedAtMs = 0L
            )
        }

        val topicId = seriesId.removePrefix("tmv:")
        var html: String? = null
        var resolvedTopicUrl: String? = topicUrl
        val cachedHtml = if (!forceRefresh) topicHtmlCache[topicId] else null
        if (cachedHtml != null && System.currentTimeMillis() - cachedHtml.second < 15 * 60_000L) {
            html = cachedHtml.first
        }

        if (html == null) {
            val candidates = ArrayList<String>(3)
            if (!topicUrl.isNullOrBlank()) candidates.add(topicUrl)
            for (mirror in TAMILMV_MIRRORS) {
                candidates.add("$mirror/index.php?/forums/topic/$topicId-release/")
            }
            for (url in candidates) {
                try {
                    val originRef = url.toHttpUrlOrNull()?.let { "${it.scheme}://${it.host}/" }
                    val hdrs = if (originRef != null) HTML_HEADERS + ("Referer" to originRef) else HTML_HEADERS
                    val fetched = MoviesNetworkClient.getString(url, hdrs)
                    if (fetched.contains("magnet:?xt=")) {
                        html = fetched
                        resolvedTopicUrl = url
                        topicHtmlCache[topicId] = fetched to System.currentTimeMillis()
                        break
                    }
                } catch (_: Exception) {
                }
            }
        }

        if (html == null) {
            return@withContext SeriesEpisodesFetchResult(
                result = SeriesEpisodesResult(
                    seriesId = seriesId,
                    requestedQuality = normRequested,
                    selectedQuality = normRequested,
                    usedFallbackQuality = false,
                    fallbackMessage = "Unable to load web series topic from 1TamilMV."
                ),
                fromCache = false,
                cachedAtMs = 0L
            )
        }

        val candidates = ArrayList<SeriesMagnetCandidate>()
        val seenHashes = HashSet<String>()
        for (m in MAGNET_LINK_REGEX.findAll(html)) {
            val rawMagnet = decodeHtmlEntities(m.groupValues[1])
            val infoHash = m.groupValues[2].lowercase(Locale.US)
            if (!seenHashes.add(infoHash)) continue

            val dnMatch = Regex("""[?&]dn=([^&]+)""", RegexOption.IGNORE_CASE).find(rawMagnet)
            var displayTitle = dnMatch?.groupValues?.get(1)?.let {
                runCatching { URLDecoder.decode(it.replace("+", " "), "UTF-8") }.getOrDefault(it)
            }.orEmpty()
            displayTitle = displayTitle.replace(Regex("""^www\.1TamilMV\.[a-z]+\s*-\s*""", RegexOption.IGNORE_CASE), "").trim()
            if (displayTitle.isBlank()) displayTitle = "Web Series Release"

            val trackers = Regex("""[?&]tr=([^&]+)""", RegexOption.IGNORE_CASE)
                .findAll(rawMagnet)
                .mapNotNull { tr -> runCatching { URLDecoder.decode(tr.groupValues[1], "UTF-8") }.getOrNull() }
                .toList()

            val windowStart = (m.range.first - 700).coerceAtLeast(0)
            val precedingHtml = html.substring(windowStart, m.range.first)
            val attMatch = ATTACHMENT_HREF_REGEX.findAll(precedingHtml).lastOrNull()
            val attachmentUrl = attMatch?.groupValues?.get(1)?.let { decodeHtmlEntities(it) }

            val audioLangs = extractAudioLanguages(displayTitle).toMutableList()
            if (!audioLangs.contains("Tamil")) audioLangs.add(0, "Tamil")
            val qualityLabel = extractQualityBadge(displayTitle) ?: "HD"
            val sizeLabel = MAGNET_SIZE_REGEX.find(displayTitle)?.groupValues?.get(1)?.uppercase(Locale.US)

            candidates.add(
                SeriesMagnetCandidate(
                    infoHash = infoHash,
                    displayTitle = displayTitle,
                    qualityLabel = qualityLabel,
                    audioLabel = audioLangs.joinToString(" + "),
                    sizeLabel = sizeLabel,
                    trackers = trackers,
                    attachmentUrl = attachmentUrl
                )
            )
        }

        if (candidates.isEmpty()) {
            return@withContext SeriesEpisodesFetchResult(
                result = SeriesEpisodesResult(
                    seriesId = seriesId,
                    requestedQuality = normRequested,
                    selectedQuality = normRequested,
                    usedFallbackQuality = false,
                    fallbackMessage = "No streams found for this web series."
                ),
                fromCache = false,
                cachedAtMs = 0L
            )
        }

        val availableQualities = candidates
            .map { it.qualityLabel }
            .distinct()
            .sortedBy { q -> EPISODE_QUALITY_ORDER.indexOf(q).let { if (it == -1) 99 else it } }

        val selectedQuality = if (availableQualities.any { it.equals(normRequested, ignoreCase = true) }) {
            availableQualities.first { it.equals(normRequested, ignoreCase = true) }
        } else {
            EPISODE_QUALITY_ORDER.firstOrNull { q -> availableQualities.any { it.equals(q, ignoreCase = true) } }
                ?: availableQualities.first()
        }

        val usedFallback = !selectedQuality.equals(normRequested, ignoreCase = true)
        val fallbackMsg = if (usedFallback) {
            "$normRequested unavailable for this series — showing $selectedQuality episodes."
        } else {
            null
        }

        val matchingCandidates = candidates
            .filter { it.qualityLabel.equals(selectedQuality, ignoreCase = true) }
            .sortedByDescending { c ->
                val t = c.displayTitle.lowercase(Locale.US)
                var score = 0
                if (t.contains("ep") && (t.contains("-") || t.contains("complete") || t.contains("all"))) score += 100
                if (c.attachmentUrl != null) score += 50
                if (t.contains("hevc") || t.contains("x265")) score -= 10
                score
            }

        val episodeMap = LinkedHashMap<String, SeriesEpisodeOption>()
        var sequentialFallbackIdx = 1

        for (cand in matchingCandidates.take(4)) {
            val torrentBytes = fetchTorrentAttachmentBytes(cand.attachmentUrl, cand.infoHash, resolvedTopicUrl)
            val videoFiles: List<TorrentFileEntry> = if (torrentBytes != null) {
                extractVideoFilesFromTorrentBytes(torrentBytes)
            } else {
                emptyList<TorrentFileEntry>()
            }

            if (videoFiles.isNotEmpty()) {
                for ((localIdx, vf) in videoFiles.withIndex()) {
                    val (season, episode, cleanEpTitle) = parseEpisodeMetaFromFilename(vf.name, localIdx + 1)
                    val epKey = "S${season}E${episode}"
                    if (!episodeMap.containsKey(epKey)) {
                        episodeMap[epKey] = SeriesEpisodeOption(
                            id = "${cand.infoHash}_${vf.fileIdx}",
                            season = season,
                            episode = episode,
                            label = "Episode $episode",
                            title = cleanEpTitle,
                            filename = vf.name,
                            sizeLabel = formatByteSize(vf.length) ?: cand.sizeLabel,
                            sizeBytes = vf.length,
                            qualityLabel = cand.qualityLabel,
                            audioLabel = cand.audioLabel,
                            infoHash = cand.infoHash,
                            fileIdx = vf.fileIdx,
                            sourcesTrackers = cand.trackers
                        )
                    }
                }
                if (episodeMap.size >= 2) break
            } else {
                val (season, episode, cleanEpTitle) = parseEpisodeMetaFromFilename(cand.displayTitle, sequentialFallbackIdx)
                val epKey = "S${season}E${episode}"
                if (!episodeMap.containsKey(epKey)) {
                    episodeMap[epKey] = SeriesEpisodeOption(
                        id = "${cand.infoHash}_0",
                        season = season,
                        episode = episode,
                        label = "Episode $episode",
                        title = cleanEpTitle,
                        filename = cand.displayTitle,
                        sizeLabel = cand.sizeLabel,
                        sizeBytes = 0L,
                        qualityLabel = cand.qualityLabel,
                        audioLabel = cand.audioLabel,
                        infoHash = cand.infoHash,
                        fileIdx = 0,
                        sourcesTrackers = cand.trackers
                    )
                    sequentialFallbackIdx++
                }
            }
        }

        val sortedEpisodes = episodeMap.values.sortedWith(
            compareBy<SeriesEpisodeOption> { it.season }
                .thenBy { it.episode }
                .thenBy { it.fileIdx }
        )
        val seasons = sortedEpisodes.map { it.season }.distinct().sorted()

        val result = SeriesEpisodesResult(
            seriesId = seriesId,
            requestedQuality = normRequested,
            selectedQuality = selectedQuality,
            usedFallbackQuality = usedFallback,
            fallbackMessage = fallbackMsg,
            availableQualities = availableQualities,
            seasons = seasons,
            episodes = sortedEpisodes
        )
        val now = System.currentTimeMillis()
        seriesEpisodesCache[cacheKey] = result to now
        if (context != null && sortedEpisodes.isNotEmpty()) {
            MoviesDiskCache.putSeriesCache(context, cacheKey, result)
        }
        SeriesEpisodesFetchResult(result = result, fromCache = false, cachedAtMs = now)
    }
}
