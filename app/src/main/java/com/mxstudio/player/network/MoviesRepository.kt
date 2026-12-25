package com.mxstudio.player.network

import android.content.Context
import com.mxstudio.player.model.DatabaseStats
import com.mxstudio.player.model.MirrorStatusItem
import com.mxstudio.player.model.MovieCatalogItem
import com.mxstudio.player.model.MovieCategorySection
import com.mxstudio.player.model.MovieStreamOption
import com.mxstudio.player.model.MovieTrailerItem
import com.mxstudio.player.model.ScraperConfigPayload
import com.mxstudio.player.model.SeriesEpisodeOption
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject
import org.jsoup.Jsoup
import java.io.File
import java.net.URI
import java.net.URLEncoder
import java.util.Locale
import java.util.regex.Pattern

data class MoviesHomeResult(
    val sections: List<MovieCategorySection>,
    val heroBanners: List<MovieCatalogItem>,
    val stats: DatabaseStats,
    val activeSourceSummary: String
)

data class DatabaseQueryResult(
    val items: List<MovieCatalogItem>,
    val total: Int,
    val page: Int,
    val totalPages: Int,
    val hasMore: Boolean,
    val stats: DatabaseStats
)

object MoviesRepository {

    private const val DYNAMIC_UPDATES_CACHE = "movies_dynamic_updates_v2.json"
    private const val HOME_CACHE = "movies_home_v2.json"
    private const val MIRRORS_CACHE = "active_mirrors.json"
    private const val SCRAPER_CONFIG_CACHE = "scraper_config.json"

    private val jsonCodec = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        coerceInputValues = true
    }

    private val BROKEN_IMG_RE = Pattern.compile("\\[redacted\\]|placeholder|no[-_]?poster|default[-_]?poster", Pattern.CASE_INSENSITIVE)
    private val YEAR_RE = Pattern.compile("\\b(19\\d{2}|20\\d{2})\\b")
    private val QUALITY_RE = Pattern.compile("\\b(2160p|4K|UHD|1080p|720p|480p|360p)\\b", Pattern.CASE_INSENSITIVE)
    private val YT_VIDEO_ID_RE = Pattern.compile("\"videoId\":\"([A-Za-z0-9_-]{11})\"")
    private val SIZE_RE = Pattern.compile("([\\d.]+\\s*(?:GB|MB|GiB|MiB))", Pattern.CASE_INSENSITIVE)
    private val SERIES_MARKER_RE = Pattern.compile(
        "\\b(?:s\\d{1,3}(?:\\s*e(?:p)?\\s*\\d+)?|season[\\s._-]*0?\\d{1,2}|ep(?:isode)?[\\s._-]*\\(?\\d+|all\\s*episodes?|complete\\s*series|web[\\s._-]*series|mini[\\s._-]*series)\\b",
        Pattern.CASE_INSENSITIVE
    )

    private val TAMILMV_TLDS = listOf("de", "pizza", "fi", "io", "yt", "fans", "nl", "vet", "cz", "wtf", "org", "ink", "cfd", "lol")
    private val TAMILBLASTERS_TLDS = listOf("store", "shop", "love", "art", "dad", "click", "bond", "cam", "lol", "top", "fans", "ink")
    private val NETMIRROR_TLDS = listOf("film", "movie", "app", "live", "tv", "cc", "me", "one", "org")

    private val DEFAULT_MIRRORS = linkedMapOf(
        "tamilmv" to "https://www.1tamilmv.de",
        "tamilblasters" to "https://www.tamilblasters.store",
        "netmirror" to "https://netmirror.film",
        "moviesda" to "https://moviesda37.com",
        "isaidub" to "https://isaidubmovies.com",
        "kuttymovies" to "https://www.kuttymovies.love"
    )

    private val MIRROR_LABELS = mapOf(
        "tamilmv" to ("1TamilMV" to "Primary Tamil / Multi-Audio Forum"),
        "tamilblasters" to ("1TamilBlasters" to "Tamil & Dubbed Forum Mirror"),
        "netmirror" to ("NetMirror" to "OTT Direct Mirror"),
        "moviesda" to ("Moviesda" to "Tamil MP4 Direct Index"),
        "isaidub" to ("isaiDub" to "Tamil Dubbed Direct Index"),
        "kuttymovies" to ("KuttyMovies" to "Tamil Mobile & HD Direct")
    )

    private val IGNORED_TOPIC_HOSTS = listOf(
        "1tamilmv.", "tamilmv.", "imdb.com", "youtube.com", "youtu.be", "facebook.com",
        "twitter.com", "x.com", "instagram.com", "imgur.com", "imgbb.com", "ibb.co",
        "postimg.cc", "postimages.org", "pixelbb.", "pixhost.", "imgbox.", "t.me", "telegram."
    )

    private val KNOWN_DIRECT_HOSTS = listOf(
        "drive.google.com", "drive.usercontent.google.com", "docs.google.com",
        "pixeldrain.com", "pixeldrain.dev", "gofile.io", "buzzheavier.com",
        "archive.org", "mediafire.com", "dropbox.com", "workers.dev", "r2.dev", "googleusercontent.com"
    )

    private val KNOWN_WRAPPER_HOSTS = listOf(
        "gdflix", "gdtot", "driveleech", "driveseed", "hubcloud", "filepress", "appdrive",
        "kolop", "sharer.pw", "filebee", "vcloud", "gdlink", "ouo.io", "gplinks",
        "streamtape", "dood", "filemoon", "mixdrop", "voe.sx", "send.cm", "cyberloom", "stackmint"
    )

    @Volatile
    private var initialized = false
    private val dbLock = Any()
    private val recordsById = LinkedHashMap<String, JSONObject>()
    private val familyTitleYearIndex = HashMap<String, String>()
    private val linkIndexByKey = HashMap<String, JSONObject>()
    private val activeMirrors = LinkedHashMap(DEFAULT_MIRRORS)
    private val configuredMirrors = LinkedHashSet<String>()
    private val mirrorVerifiedAt = HashMap<String, Long>()
    private val mirrorVia = HashMap<String, String>()
    @Volatile
    private var lastDailySyncAt = 0L

    fun ensureInitialized(context: Context) {
        if (initialized) return
        synchronized(dbLock) {
            if (initialized) return
            loadCatalogRecords(context)
            loadMirrors(context)
            loadLinkIndex(context)
            initialized = true
        }
    }

    private fun readAssetSeed(context: Context, name: String): String? =
        runCatching { context.assets.open("seed/$name").bufferedReader().use { it.readText() } }.getOrNull()

    private fun readCache(context: Context, name: String): String? {
        val file = File(File(context.filesDir, "mx_cache"), name)
        return if (file.exists()) runCatching { file.readText() }.getOrNull() else null
    }

    private fun writeCache(context: Context, name: String, content: String) {
        runCatching {
            val dir = File(context.filesDir, "mx_cache").apply { if (!exists()) mkdirs() }
            File(dir, name).writeText(content)
        }
    }

    private fun loadCatalogRecords(context: Context) {
        readAssetSeed(context, "tamilMasterCatalog.json")?.let { raw ->
            runCatching {
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { upsertRecordLocked(it) }
                }
            }
        }
        readAssetSeed(context, "tamil-master-db-updates.json")?.let { raw ->
            runCatching {
                val obj = JSONObject(raw)
                lastDailySyncAt = maxOf(lastDailySyncAt, obj.optLong("lastDailySyncAt", 0L))
                val recs = obj.optJSONArray("records") ?: return@runCatching
                for (i in 0 until recs.length()) {
                    recs.optJSONObject(i)?.let { upsertRecordLocked(it) }
                }
            }
        }
        readCache(context, DYNAMIC_UPDATES_CACHE)?.let { raw ->
            runCatching {
                val obj = JSONObject(raw)
                lastDailySyncAt = maxOf(lastDailySyncAt, obj.optLong("lastDailySyncAt", 0L))
                val recs = obj.optJSONArray("records") ?: return@runCatching
                for (i in 0 until recs.length()) {
                    recs.optJSONObject(i)?.let { upsertRecordLocked(it) }
                }
            }
        }
    }

    private fun loadMirrors(context: Context) {
        activeMirrors.clear()
        activeMirrors.putAll(DEFAULT_MIRRORS)
        val raw = readCache(context, MIRRORS_CACHE) ?: readAssetSeed(context, "active-mirrors.json") ?: return
        runCatching {
            val obj = JSONObject(raw)
            val mirrors = obj.optJSONObject("mirrors") ?: obj
            for (key in DEFAULT_MIRRORS.keys) {
                val entry = mirrors.opt(key)
                var origin = ""
                var via = "seed"
                var verified = 0L
                if (entry is JSONObject) {
                    origin = entry.optString("origin", "")
                    via = entry.optString("via", "probe")
                    verified = entry.optLong("verifiedAt", 0L)
                } else if (entry is String) {
                    origin = entry
                    via = "manual"
                }
                if (origin.startsWith("https://")) {
                    activeMirrors[key] = origin.trimEnd('/')
                    mirrorVia[key] = via
                    if (verified > 0) mirrorVerifiedAt[key] = verified
                    if (via.equals("manual", true)) configuredMirrors.add(key)
                }
            }
        }
    }

    private fun loadLinkIndex(context: Context) {
        linkIndexByKey.clear()
        val raw = readAssetSeed(context, "movie-link-index.json") ?: return
        runCatching {
            val obj = JSONObject(raw)
            val entries = obj.opt("entries")
            if (entries is JSONArray) {
                for (i in 0 until entries.length()) {
                    entries.optJSONObject(i)?.let { indexLinkEntryLocked(it) }
                }
            } else if (entries is JSONObject) {
                val names = entries.names() ?: return@runCatching
                for (i in 0 until names.length()) {
                    val k = names.optString(i, "")
                    entries.optJSONObject(k)?.let { e ->
                        linkIndexByKey[k.lowercase(Locale.US)] = e
                        indexLinkEntryLocked(e)
                    }
                }
            }
        }
    }

    private fun indexLinkEntryLocked(e: JSONObject) {
        val mid = e.optString("movieId", "").trim()
        val iid = e.optString("imdbId", "").trim()
        val ttl = normalizeTitle(e.optString("title", ""))
        if (mid.isNotEmpty()) linkIndexByKey["id:${mid.lowercase(Locale.US)}"] = e
        if (iid.isNotEmpty()) linkIndexByKey["id:${iid.lowercase(Locale.US)}"] = e
        if (ttl.length >= 2) {
            val yr = e.optString("year", "").trim()
            if (yr.isNotEmpty()) linkIndexByKey["ty:$ttl::$yr"] = e
            linkIndexByKey.putIfAbsent("t:$ttl", e)
        }
    }

    private fun upsertRecordLocked(raw: JSONObject): Boolean {
        val id = raw.optString("i", "").trim()
        val name = raw.optString("n", "").trim()
        val year = raw.optInt("y", 2025)
        val cat = raw.optString("c", "tm").trim()
        if (id.isEmpty() || name.isEmpty()) return false
        val family = if (cat == "ts" || cat == "ds") "series" else "movie"
        val normKey = "$family::${normalizeTitle(name)}::$year"
        val targetId = if (recordsById.containsKey(id)) id else familyTitleYearIndex[normKey] ?: id
        val existing = recordsById[targetId]
        if (existing == null) {
            val clean = JSONObject(raw.toString())
            recordsById[targetId] = clean
            familyTitleYearIndex[normKey] = targetId
            return true
        }
        if (existing.optString("p").isEmpty() && raw.optString("p").isNotEmpty()) existing.put("p", raw.optString("p"))
        if (existing.optString("b").isEmpty() && raw.optString("b").isNotEmpty()) existing.put("b", raw.optString("b"))
        if (existing.optString("topicUrl").isEmpty() && raw.optString("topicUrl").isNotEmpty()) existing.put("topicUrl", raw.optString("topicUrl"))
        if (raw.optBoolean("daily", false)) existing.put("daily", true)
        return false
    }

    private fun toCatalogItem(rec: JSONObject): MovieCatalogItem {
        val id = rec.optString("i")
        val name = rec.optString("n")
        val year = rec.optInt("y", 2025)
        val cat = rec.optString("c", "tm")
        val isImdb = id.startsWith("tt")
        val isSeries = cat == "ts" || cat == "ds"
        val isDubbed = cat == "dm" || cat == "ds"
        var p = sanitizeImgUrl(rec.optString("p", ""))
        if (p.isEmpty() && isImdb) p = "https://images.metahub.space/poster/medium/$id/img"
        var b = sanitizeImgUrl(rec.optString("b", ""))
        if (b.isEmpty() && isImdb) b = "https://images.metahub.space/background/medium/$id/img"
        if (b.isEmpty()) b = p

        val (label, audioBadge, contentCat) = when (cat) {
            "ts" -> Triple("Tamil Series", "TAMIL", "tamil_series")
            "dm" -> Triple("Tamil Dubbed", "TAMIL DUB", "dubbed_movie")
            "ds" -> Triple("Dubbed Series", "TAMIL DUB", "dubbed_series")
            else -> Triple("Tamil Movies", "TAMIL", "tamil_movie")
        }
        val genres = mutableListOf<String>()
        rec.optJSONArray("g")?.let { arr ->
            for (i in 0 until arr.length()) {
                arr.optString(i, "").takeIf { it.isNotBlank() }?.let { genres.add(it) }
            }
        }
        return MovieCatalogItem(
            id = id,
            imdbId = id.takeIf { isImdb },
            imdbUrl = if (isImdb) "https://www.imdb.com/title/$id/" else null,
            topicUrl = rec.optString("topicUrl", "").takeIf { it.isNotBlank() },
            name = name,
            posterUrl = p.takeIf { it.isNotBlank() },
            backgroundUrl = b.takeIf { it.isNotBlank() },
            releaseYear = year.toString(),
            description = rec.optString("d", "").ifBlank { "$name ($year) · $label" },
            imdbRating = rec.optString("r", "").takeIf { it.isNotBlank() },
            genres = genres,
            runtime = rec.optString("rt", "").takeIf { it.isNotBlank() },
            catalogSource = label,
            qualityBadge = when {
                year >= 2025 -> "$year NEW"
                year >= 2020 -> "HD"
                else -> "CLASSIC"
            },
            audioBadge = audioBadge,
            isMultiAudio = isDubbed,
            hasTamilAudio = true,
            isSeries = isSeries,
            isDubbed = isDubbed,
            isDailyRelease = rec.optBoolean("daily", false) || year >= 2025,
            contentCategory = contentCat,
            addedAt = rec.optLong("addedAt", 0L)
        )
    }

    fun getDatabaseStats(): DatabaseStats {
        var tm = 0; var ts = 0; var dm = 0; var ds = 0; var daily = 0
        synchronized(dbLock) {
            for (rec in recordsById.values) {
                when (rec.optString("c", "tm")) {
                    "ts" -> ts++
                    "dm" -> dm++
                    "ds" -> ds++
                    else -> tm++
                }
                if (rec.optBoolean("daily", false) || rec.optInt("y", 2020) >= 2025) daily++
            }
            return DatabaseStats(
                total = recordsById.size,
                tamilMovies = tm,
                tamilSeries = ts,
                dubbedMovies = dm,
                dubbedSeries = ds,
                dailyReleases = daily,
                lastDailySyncAt = if (lastDailySyncAt > 0) lastDailySyncAt else System.currentTimeMillis()
            )
        }
    }

    suspend fun getHome(context: Context, forceRefresh: Boolean = false): MoviesHomeResult = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        if (forceRefresh) {
            syncDaily(context)
        }
        buildHomeResult()
    }

    private fun buildHomeResult(): MoviesHomeResult {
        val allRecs = synchronized(dbLock) { recordsById.values.toList() }
            .sortedWith(
                compareByDescending<JSONObject> { it.optInt("y", 2000) }
                    .thenByDescending { it.optLong("addedAt", 0L) }
                    .thenByDescending { it.optString("r", "0").toDoubleOrNull() ?: 0.0 }
            )

        val daily = mutableListOf<MovieCatalogItem>()
        val banners = mutableListOf<MovieCatalogItem>()
        val tm = mutableListOf<MovieCatalogItem>()
        val ts = mutableListOf<MovieCatalogItem>()
        val dm = mutableListOf<MovieCatalogItem>()
        val ds = mutableListOf<MovieCatalogItem>()
        val marvel = mutableListOf<MovieCatalogItem>()

        for (r in allRecs) {
            val c = r.optString("c", "tm")
            val y = r.optInt("y", 2020)
            val item = toCatalogItem(r)
            if ((r.optBoolean("daily", false) || y >= 2025) && daily.size < 36) {
                daily.add(item)
                if (!item.posterUrl.isNullOrBlank() && banners.size < 10) banners.add(item)
            }
            if (c == "tm" && tm.size < 36) tm.add(item)
            if (c == "ts" && ts.size < 30) ts.add(item)
            if (c == "dm" && dm.size < 36) dm.add(item)
            if (c == "ds" && ds.size < 30) ds.add(item)
            val tl = item.name.lowercase(Locale.US)
            if (("avengers" in tl || "spider-man" in tl || "iron man" in tl || "deadpool" in tl ||
                    "captain" in tl || "thor" in tl || "marvel" in tl) && marvel.size < 24
            ) {
                marvel.add(item)
            }
        }

        val topRated = allRecs
            .sortedByDescending { it.optString("r", "0").toDoubleOrNull() ?: 0.0 }
            .filter { (it.optString("r", "0").toDoubleOrNull() ?: 0.0) >= 7.5 }
            .take(30)
            .map { toCatalogItem(it) }

        val sections = mutableListOf<MovieCategorySection>()
        if (daily.isNotEmpty()) sections.add(MovieCategorySection("db_daily", "Daily Releases & 2025–2026 New Arrivals", "Latest Tamil & Dubbed releases", "Daily Sync", daily))
        if (tm.isNotEmpty()) sections.add(MovieCategorySection("db_tamil", "Tamil Movies (1980–2026)", "Verified Tamil cinema collection", "Master DB", tm))
        if (ts.isNotEmpty()) sections.add(MovieCategorySection("db_series", "Tamil Web Series", "Top Tamil streaming originals", "Tamil Series", ts))
        if (dm.isNotEmpty()) sections.add(MovieCategorySection("db_dubbed", "Tamil Dubbed Hollywood & Pan-India", "Dual-audio & Tamil dubbed cinema", "Tamil Dubbed", dm))
        if (ds.isNotEmpty()) sections.add(MovieCategorySection("db_dubbed_series", "Tamil Dubbed Web Series", "Global series dubbed in Tamil", "Dubbed Series", ds))
        if (marvel.isNotEmpty()) sections.add(MovieCategorySection("db_marvel", "Marvel & Superhero Universe (Tamil Dub)", "MCU & Spider-Verse in Tamil", "Marvel Hub", marvel))
        if (topRated.isNotEmpty()) sections.add(MovieCategorySection("db_top_rated", "IMDb Top Rated Picks", "Highest-rated titles (1980–2026)", "IMDb Top", topRated))

        return MoviesHomeResult(
            sections = sections,
            heroBanners = banners.ifEmpty { tm.take(8) },
            stats = getDatabaseStats(),
            activeSourceSummary = "Master DB (${allRecs.size} Titles · 1980–2026)"
        )
    }

    suspend fun syncDaily(context: Context): Int = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        var newlyAdded = 0
        runCatching {
            val mfRaw = ConnectivityRepository.getText(
                "https://mediafusion.elfhosted.com/catalog/movie/mediafusion_search_movies.json?extra=genre=Tamil",
                timeoutMs = 8000
            )
            val metas = JSONObject(mfRaw).optJSONArray("metas")
            if (metas != null) {
                synchronized(dbLock) {
                    for (i in 0 until minOf(80, metas.length())) {
                        val m = metas.optJSONObject(i) ?: continue
                        val id = m.optString("id")
                        val name = m.optString("name")
                        val yr = parseYear(m.optString("releaseInfo", "2026"))
                        if (id.startsWith("tt") && name.isNotBlank()) {
                            val rec = JSONObject().apply {
                                put("i", id); put("n", name); put("y", yr); put("c", "tm")
                                put("p", m.optString("poster", "")); put("b", m.optString("background", ""))
                                put("d", m.optString("description", "")); put("r", m.optString("imdbRating", ""))
                                put("daily", yr >= 2025); put("addedAt", System.currentTimeMillis())
                            }
                            if (upsertRecordLocked(rec)) newlyAdded++
                        }
                    }
                }
            }
        }
        lastDailySyncAt = System.currentTimeMillis()
        persistDynamicRecords(context)
        newlyAdded
    }

    suspend fun queryDatabase(
        context: Context,
        category: String = "all",
        decade: String = "all",
        genre: String = "all",
        minRating: Double = 0.0,
        sort: String = "year_desc",
        query: String = "",
        page: Int = 1,
        limit: Int = 40
    ): DatabaseQueryResult = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        val all = synchronized(dbLock) { recordsById.values.toList() }
        val qLow = query.trim().lowercase(Locale.US)
        val gLow = genre.trim().lowercase(Locale.US)

        val filtered = all.filter { r ->
            val c = r.optString("c", "tm")
            val y = r.optInt("y", 2020)
            val catOk = when (category) {
                "tamil_movie" -> c == "tm"
                "tamil_series" -> c == "ts"
                "dubbed_movie" -> c == "dm"
                "dubbed_series" -> c == "ds"
                "daily" -> r.optBoolean("daily", false) || y >= 2025
                else -> true
            }
            val decOk = when (decade) {
                "2020s" -> y >= 2020
                "2010s" -> y in 2010..2019
                "2000s" -> y in 2000..2009
                "1990s" -> y in 1990..1999
                "1980s" -> y in 1980..1989
                else -> true
            }
            val ratingOk = minRating <= 0.0 || (r.optString("r", "0").toDoubleOrNull() ?: 0.0) >= minRating
            val genreOk = gLow.isEmpty() || gLow == "all" || run {
                val arr = r.optJSONArray("g") ?: return@run false
                (0 until arr.length()).any { arr.optString(it, "").lowercase(Locale.US).contains(gLow) }
            }
            val qOk = qLow.isEmpty() || "${r.optString("n")} ${r.optString("d")} $y ${r.optString("i")}".lowercase(Locale.US).contains(qLow)
            catOk && decOk && ratingOk && genreOk && qOk
        }.let { list ->
            when (sort) {
                "year_asc" -> list.sortedBy { it.optInt("y", 2000) }
                "rating" -> list.sortedByDescending { it.optString("r", "0").toDoubleOrNull() ?: 0.0 }
                "az" -> list.sortedBy { it.optString("n", "") }
                else -> list.sortedWith(compareByDescending<JSONObject> { it.optInt("y", 2000) }.thenByDescending { it.optLong("addedAt", 0L) })
            }
        }

        val total = filtered.size
        val totalPages = maxOf(1, (total + limit - 1) / limit)
        val safePage = page.coerceIn(1, totalPages)
        val start = (safePage - 1) * limit
        val end = minOf(total, start + limit)
        val items = if (start < end) filtered.subList(start, end).map { toCatalogItem(it) } else emptyList()

        DatabaseQueryResult(
            items = items,
            total = total,
            page = safePage,
            totalPages = totalPages,
            hasMore = safePage < totalPages,
            stats = getDatabaseStats()
        )
    }

    suspend fun search(context: Context, query: String): List<MovieCatalogItem> = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        val qLow = query.trim().lowercase(Locale.US)
        if (qLow.isEmpty()) return@withContext emptyList()
        val matches = synchronized(dbLock) {
            recordsById.values.filter {
                it.optString("n", "").lowercase(Locale.US).contains(qLow) || it.optString("i", "").equals(qLow, true)
            }
        }.sortedWith(
            compareByDescending<JSONObject> {
                val n = it.optString("n", "").lowercase(Locale.US)
                n == qLow || n.startsWith(qLow)
            }.thenByDescending { it.optInt("y", 2000) }
        )

        val out = matches.take(80).map { toCatalogItem(it) }.toMutableList()
        val seenIds = out.map { it.id }.toHashSet()
        if (out.size < 8 && qLow.length >= 2) {
            queryImdbSuggestions(query.trim()).forEach { extra ->
                if (seenIds.add(extra.id)) out.add(extra)
            }
        }
        out
    }

    suspend fun getTrailers(title: String, year: String?, isSeries: Boolean): List<MovieTrailerItem> = withContext(Dispatchers.IO) {
        val clean = title.replace(Regex("\\[[^\\]]*]|\\([^)]*\\)|\\{[^}]*\\}"), " ")
            .replace(Regex("(?i)\\b(1080p|720p|480p|2160p|4k|uhd|web-?dl|webrip|hdrip|bluray|hevc|x264|x265|tamil\\s*dubbed|dual\\s*audio)\\b"), " ")
            .replace(Regex("\\s+"), " ").trim().ifBlank { title.trim() }
        if (clean.isEmpty()) return@withContext emptyList()
        val out = mutableListOf<MovieTrailerItem>()
        val seen = LinkedHashSet<String>()
        val queries = listOf(
            "$clean ${year.orEmpty()} ${if (isSeries) "series official trailer" else "official trailer"}".trim(),
            "$clean tamil trailer"
        )
        for (q in queries) {
            if (out.size >= 4) break
            runCatching {
                val req = JSONObject().apply {
                    put("query", q)
                    put("context", JSONObject().put("client", JSONObject().apply {
                        put("clientName", "WEB")
                        put("clientVersion", "2.20241126.01.00")
                        put("hl", "en")
                        put("gl", "IN")
                    }))
                }
                val resp = ConnectivityRepository.postJson(
                    "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                    req.toString(),
                    mapOf("User-Agent" to ConnectivityRepository.BROWSER_UA),
                    7000
                )
                val m = YT_VIDEO_ID_RE.matcher(resp)
                while (m.find() && seen.size < 4) {
                    val ytId = m.group(1) ?: continue
                    if (!seen.add(ytId)) continue
                    out.add(
                        MovieTrailerItem(
                            id = "yt_$ytId",
                            ytId = ytId,
                            title = "$clean — Official Trailer",
                            thumbnailUrl = "https://i.ytimg.com/vi/$ytId/hqdefault.jpg",
                            embedUrl = "https://www.youtube.com/embed/$ytId",
                            watchUrl = "https://www.youtube.com/watch?v=$ytId"
                        )
                    )
                }
            }
        }
        out
    }

    suspend fun getSeriesEpisodes(movie: MovieCatalogItem): Pair<List<Int>, List<SeriesEpisodeOption>> = withContext(Dispatchers.IO) {
        val imdbId = movie.imdbId ?: movie.id.takeIf { it.startsWith("tt") } ?: return@withContext emptyList<Int>() to emptyList()
        val seasons = LinkedHashSet<Int>()
        val episodes = mutableListOf<SeriesEpisodeOption>()
        runCatching {
            val raw = ConnectivityRepository.getText("https://v3-cinemeta.strem.io/meta/series/${encodeUrl(imdbId)}.json", timeoutMs = 7000)
            val videos = JSONObject(raw).optJSONObject("meta")?.optJSONArray("videos") ?: return@runCatching
            for (i in 0 until videos.length()) {
                val v = videos.optJSONObject(i) ?: continue
                val sNum = v.optInt("season", 1)
                val eNum = v.optInt("episode", i + 1)
                if (sNum <= 0) continue
                seasons.add(sNum)
                val epTitle = v.optString("title", "Episode $eNum")
                val label = "Episode $eNum" + if (epTitle.isNotBlank()) " · $epTitle" else ""
                episodes.add(
                    SeriesEpisodeOption(
                        id = "$imdbId:$sNum:$eNum",
                        season = sNum,
                        episode = eNum,
                        label = label,
                        episodeTitle = epTitle,
                        qualityLabel = "1080p",
                        audioLabel = "Tamil / Multi",
                        stream = MovieStreamOption(
                            id = "ep_${imdbId}_${sNum}_$eNum",
                            title = "${movie.name} S${sNum}E$eNum",
                            displayTitle = "1080p · Tamil / Multi",
                            sourceAddon = "Series Index",
                            providerName = "Series Index",
                            qualityLabel = "1080p",
                            qualityRank = 300
                        )
                    )
                )
            }
        }
        seasons.toList().sorted() to episodes
    }

    suspend fun getStreams(
        context: Context,
        movie: MovieCatalogItem,
        season: Int = 0,
        episode: Int = 0
    ): List<MovieStreamOption> = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        val streams = mutableListOf<MovieStreamOption>()
        val imdbId = movie.imdbId ?: movie.id.takeIf { it.startsWith("tt") }.orEmpty()
        var topicUrl = movie.topicUrl.orEmpty()
        var tbTopicUrl = ""

        if (season <= 0) {
            findInLinkIndex(movie.id, imdbId, movie.name, movie.releaseYear)?.let { indexed ->
                indexed.optJSONObject("sourceTopics")?.let { st ->
                    st.optString("tamilmv", "").takeIf { it.isNotBlank() }?.let { topicUrl = it }
                    tbTopicUrl = st.optString("tamilblasters", "")
                }
                if (topicUrl.isEmpty()) topicUrl = indexed.optString("topicUrl", "")
                indexed.optJSONArray("streams")?.let { arr ->
                    for (i in 0 until arr.length()) {
                        val s = arr.optJSONObject(i) ?: continue
                        val direct = s.optString("directUrl", "").trim()
                        val pending = s.optString("pendingResolveUrl", "").trim()
                        val q = s.optString("qualityLabel", extractQuality(s.optString("title")))
                        streams.add(
                            MovieStreamOption(
                                id = s.optString("id", "idx_$i"),
                                title = s.optString("title", "${movie.name} Direct"),
                                displayTitle = s.optString("displayTitle", "$q · Tamil"),
                                sourceAddon = s.optString("sourceAddon", "Master Index"),
                                providerName = s.optString("providerName", "Master Index"),
                                qualityLabel = q,
                                qualityRank = qualityRank(q),
                                audioLabel = s.optString("audioLabel", "Tamil"),
                                sizeLabel = s.optString("sizeLabel", "").takeIf { it.isNotBlank() },
                                directUrl = direct.takeIf { it.startsWith("http") },
                                pendingResolveUrl = pending.takeIf { it.isNotBlank() },
                                needsResolve = direct.isBlank() && pending.isNotBlank(),
                                referer = s.optString("referer", "").takeIf { it.isNotBlank() },
                                infoHash = s.optString("infoHash", "").takeIf { it.isNotBlank() },
                                filename = s.optString("filename", "").takeIf { it.isNotBlank() }
                            )
                        )
                    }
                }
            }
        }

        val liveChunks = coroutineScope {
            val tasks = mutableListOf<kotlinx.coroutines.Deferred<List<MovieStreamOption>>>()
            if (imdbId.isNotEmpty()) {
                val stremioId = if (movie.isSeries && season > 0 && episode > 0) "$imdbId:$season:$episode" else imdbId
                val stremioType = if (movie.isSeries || season > 0) "series" else "movie"
                tasks += async { queryStremioAddon("MediaFusion", "https://mediafusion.elfhosted.com/stream/$stremioType/${encodeUrl(stremioId)}.json") }
                tasks += async { queryStremioAddon("Torrentio", "https://torrentio.strem.fun/stream/$stremioType/${encodeUrl(stremioId)}.json") }
            }
            if (topicUrl.contains("1tamilmv") || topicUrl.contains("tamilblasters")) {
                tasks += async { scrapeForumTopicLinks(topicUrl) }
            }
            if (tbTopicUrl.isNotBlank() && tbTopicUrl != topicUrl) {
                tasks += async { scrapeForumTopicLinks(tbTopicUrl) }
            }
            tasks += async { searchKuttyMoviesForTitle(movie.name, movie.releaseYear) }
            tasks += async { searchMoviesdaOrIsaiDub(movie.name) }
            tasks.awaitAll().flatten()
        }
        streams.addAll(liveChunks)

        val seen = HashSet<String>()
        streams.filter { seen.add("${it.directUrl}|${it.pendingResolveUrl}|${it.infoHash}|${it.title}") }
            .sortedWith(
                compareByDescending<MovieStreamOption> { !it.directUrl.isNullOrBlank() || !it.pendingResolveUrl.isNullOrBlank() }
                    .thenByDescending { it.isTamilOrDual }
                    .thenByDescending { it.qualityRank }
            )
    }

    private fun queryStremioAddon(addonName: String, url: String): List<MovieStreamOption> {
        val out = mutableListOf<MovieStreamOption>()
        runCatching {
            val raw = ConnectivityRepository.getText(url, timeoutMs = 6500)
            val arr = JSONObject(raw).optJSONArray("streams") ?: return out
            for (i in 0 until arr.length()) {
                val st = arr.optJSONObject(i) ?: continue
                val title = st.optString("title", st.optString("description", ""))
                val name = st.optString("name", addonName)
                val direct = st.optString("url", "")
                val hash = st.optString("infoHash", "")
                if (direct.isEmpty() && hash.isEmpty()) continue
                val q = extractQuality("$title $name")
                val isTa = isTamilStream("$title $name")
                val isPlayableDirect = direct.contains(".mp4") || direct.contains(".m3u8")
                out.add(
                    MovieStreamOption(
                        id = "${addonName.lowercase(Locale.US)}_${i}_${Math.abs((title + direct + hash).hashCode())}",
                        title = title.ifBlank { name },
                        displayTitle = "$q · ${if (isTa) "Tamil / Multi" else "Original"}",
                        sourceAddon = addonName,
                        providerName = addonName,
                        qualityLabel = q,
                        qualityRank = qualityRank(q),
                        audioLabel = if (isTa) "Tamil" else "Original",
                        isTamilOrDual = isTa,
                        isPureTamil = isTa,
                        isMultiAudio = "dual" in title.lowercase(Locale.US) || "multi" in title.lowercase(Locale.US),
                        directUrl = if (isPlayableDirect) direct else null,
                        pendingResolveUrl = if (!isPlayableDirect && direct.isNotEmpty()) direct else null,
                        needsResolve = !isPlayableDirect && direct.isNotEmpty(),
                        infoHash = hash.takeIf { it.isNotEmpty() },
                        fileIdx = if (st.has("fileIdx")) st.optInt("fileIdx") else null
                    )
                )
            }
        }
        return out
    }

    private fun scrapeForumTopicLinks(rawTopicUrl: String): List<MovieStreamOption> {
        val out = mutableListOf<MovieStreamOption>()
        val effectiveUrl = rewriteUrlToActiveMirror("tamilmv", rawTopicUrl)
        val html = runCatching {
            val origin = extractOrigin(effectiveUrl)
            ConnectivityRepository.getText(
                effectiveUrl,
                if (origin != null) mapOf("Referer" to "$origin/") else emptyMap(),
                6500
            )
        }.getOrNull().orEmpty()
        if (html.length < 300) return out

        runCatching {
            val doc = Jsoup.parse(html, effectiveUrl)
            val scope = doc.select("article .cPost_contentWrap, div[data-role=commentContent]").ifEmpty { doc.select("body") }
            val provider = if ("tamilblasters" in effectiveUrl) "1TamilBlasters" else "1TamilMV"
            val seen = LinkedHashSet<String>()
            for (a in scope.select("a[href]")) {
                val abs = a.absUrl("href").trim()
                if (abs.isEmpty() || !ConnectivityRepository.isPublicHttpUrl(abs)) continue
                val lower = abs.lowercase(Locale.US)
                val host = runCatching { URI.create(abs).host?.lowercase(Locale.US) }.getOrNull() ?: continue
                if (IGNORED_TOPIC_HOSTS.any { it in host }) continue
                if (Regex(".*\\.(jpg|jpeg|png|gif|webp|svg|ico|css|js)(?:[?#]|$).*").matches(lower)) continue
                if (!seen.add(abs)) continue

                val anchorText = a.text().replace(Regex("\\s+"), " ").trim()
                val isGDrive = "drive.google.com" in host || "drive.usercontent.google.com" in host
                val isDirectHost = isGDrive || KNOWN_DIRECT_HOSTS.any { it in host }
                val isWrapper = KNOWN_WRAPPER_HOSTS.any { it in host }
                val signal = "$anchorText $lower".lowercase(Locale.US)
                val mentionsDirect = "drive" in signal || "direct" in signal || "download" in signal || "watch" in signal
                if (!isDirectHost && !isWrapper && !mentionsDirect) continue

                val q = extractQuality("$anchorText $lower")
                val sz = SIZE_RE.matcher(anchorText).let { if (it.find()) it.group(1)?.uppercase(Locale.US) else null }
                out.add(
                    MovieStreamOption(
                        id = "${provider.lowercase(Locale.US)}_${Math.abs(abs.hashCode())}",
                        title = anchorText.ifBlank { "$provider · $q Direct" },
                        displayTitle = "$q · Tamil Direct",
                        sourceAddon = "$provider Direct",
                        providerName = if (isGDrive) "$provider · Google Drive" else "$provider · Direct",
                        qualityLabel = q,
                        qualityRank = qualityRank(q),
                        sizeLabel = sz,
                        pendingResolveUrl = abs,
                        needsResolve = true,
                        isGoogleDrive = isGDrive,
                        isMultiHopAdLink = isWrapper,
                        referer = effectiveUrl
                    )
                )
            }
        }
        return out
    }

    private fun searchKuttyMoviesForTitle(title: String, year: String?): List<MovieStreamOption> {
        val out = mutableListOf<MovieStreamOption>()
        val base = activeMirrors["kuttymovies"] ?: return out
        val slug = title.lowercase(Locale.US).replace(Regex("\\((?:19|20)\\d{2}\\)"), " ")
            .replace(Regex("[^a-z0-9]+"), "_").trim('_')
        if (slug.length < 2) return out
        val cleanYr = year?.takeIf { Regex("(19|20)\\d{2}").matches(it) }.orEmpty()
        val pages = listOfNotNull(
            if (cleanYr.isNotEmpty()) "$base/kuttymovies/${slug}_$cleanYr.html" else null,
            "$base/kuttymovies/$slug.html"
        )
        for (pageUrl in pages) {
            runCatching {
                val html = ConnectivityRepository.getText(pageUrl, timeoutMs = 5000)
                val doc = Jsoup.parse(html, pageUrl)
                for (a in doc.select("a[href]")) {
                    val href = a.absUrl("href")
                    val label = a.text().trim()
                    if ("/movies/download/" in href.lowercase(Locale.US) &&
                        "trailer" !in label.lowercase(Locale.US) &&
                        "sample" !in label.lowercase(Locale.US)
                    ) {
                        val q = extractQuality("$label $pageUrl")
                        out.add(
                            MovieStreamOption(
                                id = "kutty_${Math.abs(href.hashCode())}",
                                title = (label.ifBlank { title }) + " · KuttyMovies",
                                displayTitle = "$q · Tamil Direct",
                                sourceAddon = "KuttyMovies",
                                providerName = "KuttyMovies",
                                qualityLabel = if (q == "HD") "720p" else q,
                                qualityRank = qualityRank(q),
                                pendingResolveUrl = href,
                                needsResolve = true,
                                referer = pageUrl
                            )
                        )
                        if (out.size >= 4) return out
                    }
                }
            }
        }
        return out
    }

    private fun searchMoviesdaOrIsaiDub(title: String): List<MovieStreamOption> {
        val out = mutableListOf<MovieStreamOption>()
        val normTarget = normalizeTitle(title)
        if (normTarget.length < 2) return out
        val bases = listOfNotNull(activeMirrors["moviesda"], activeMirrors["isaidub"])
        for (base in bases) {
            val provider = if ("isaidub" in base) "isaiDub" else "Moviesda"
            runCatching {
                val html = ConnectivityRepository.getText("$base/search/?q=${encodeUrl(title)}", timeoutMs = 5500)
                val doc = Jsoup.parse(html, base)
                for (a in doc.select("a[href]")) {
                    val text = a.text().trim()
                    val href = a.absUrl("href")
                    if (text.length >= 3 && normalizeTitle(text).contains(normTarget)) {
                        out.add(
                            MovieStreamOption(
                                id = "${provider.lowercase(Locale.US)}_${Math.abs(href.hashCode())}",
                                title = "$text · Direct MP4",
                                displayTitle = "1080p · $provider",
                                sourceAddon = provider,
                                providerName = provider,
                                qualityLabel = "1080p",
                                qualityRank = 300,
                                pendingResolveUrl = href,
                                needsResolve = true,
                                referer = "$base/"
                            )
                        )
                        if (out.size >= 4) return out
                    }
                }
            }
        }
        return out
    }

    fun getMirrorsStatus(context: Context): List<MirrorStatusItem> {
        ensureInitialized(context)
        return DEFAULT_MIRRORS.keys.map { key ->
            val (label, role) = MIRROR_LABELS[key] ?: (key to "Mirror")
            MirrorStatusItem(
                source = key,
                label = label,
                role = role,
                origin = activeMirrors[key].orEmpty(),
                defaultOrigin = DEFAULT_MIRRORS[key].orEmpty(),
                via = mirrorVia[key] ?: "seed",
                verifiedAt = mirrorVerifiedAt[key] ?: 0L,
                configured = key in configuredMirrors
            )
        }
    }

    suspend fun refreshAllMirrors(context: Context, onlySource: String? = null): List<MirrorStatusItem> = withContext(Dispatchers.IO) {
        ensureInitialized(context)
        val targets = if (onlySource != null && onlySource in DEFAULT_MIRRORS) listOf(onlySource) else DEFAULT_MIRRORS.keys.toList()
        for (src in targets) {
            val cands = mutableListOf<String>()
            activeMirrors[src]?.let { cands.add(it) }
            when (src) {
                "tamilmv" -> TAMILMV_TLDS.forEach { cands.add("https://www.1tamilmv.$it") }
                "tamilblasters" -> TAMILBLASTERS_TLDS.forEach { cands.add("https://www.1tamilblasters.$it") }
                "netmirror" -> NETMIRROR_TLDS.forEach { cands.add("https://netmirror.$it") }
                else -> DEFAULT_MIRRORS[src]?.let { cands.add(it) }
            }
            for (cand in cands.distinct().take(5)) {
                val ok = runCatching {
                    val html = ConnectivityRepository.getText("$cand/", mapOf("Referer" to "$cand/"), 3500)
                    html.length > 300 && "domain for sale" !in html.lowercase(Locale.US)
                }.getOrDefault(false)
                if (ok) {
                    activeMirrors[src] = cand
                    mirrorVerifiedAt[src] = System.currentTimeMillis()
                    mirrorVia[src] = "probe"
                    break
                }
            }
        }
        persistMirrors(context)
        getMirrorsStatus(context)
    }

    fun configureMirror(context: Context, source: String, origin: String?, clear: Boolean): List<MirrorStatusItem> {
        ensureInitialized(context)
        if (clear || origin.isNullOrBlank()) {
            configuredMirrors.remove(source)
            activeMirrors[source] = DEFAULT_MIRRORS[source].orEmpty()
            mirrorVia[source] = "seed"
            mirrorVerifiedAt.remove(source)
        } else if (origin.trim().startsWith("https://")) {
            val clean = origin.trim().trimEnd('/')
            activeMirrors[source] = clean
            configuredMirrors.add(source)
            mirrorVia[source] = "manual"
            mirrorVerifiedAt[source] = System.currentTimeMillis()
        }
        persistMirrors(context)
        return getMirrorsStatus(context)
    }

    private fun persistMirrors(context: Context) {
        val obj = JSONObject()
        for (src in DEFAULT_MIRRORS.keys) {
            val origin = activeMirrors[src] ?: continue
            obj.put(src, JSONObject().apply {
                put("source", src)
                put("origin", origin)
                put("via", if (src in configuredMirrors) "manual" else mirrorVia[src] ?: "seed")
                put("verifiedAt", mirrorVerifiedAt[src] ?: 0L)
            })
        }
        writeCache(context, MIRRORS_CACHE, obj.toString())
    }

    fun getScraperConfig(context: Context): ScraperConfigPayload {
        val raw = readCache(context, SCRAPER_CONFIG_CACHE) ?: return ScraperConfigPayload()
        return runCatching { jsonCodec.decodeFromString<ScraperConfigPayload>(raw) }.getOrElse { ScraperConfigPayload() }
    }

    fun saveScraperConfig(context: Context, config: ScraperConfigPayload): ScraperConfigPayload {
        writeCache(context, SCRAPER_CONFIG_CACHE, jsonCodec.encodeToString(config))
        return config
    }

    private fun findInLinkIndex(rawId: String, imdbId: String, title: String, year: String?): JSONObject? {
        if (rawId.isNotEmpty()) linkIndexByKey["id:${rawId.lowercase(Locale.US)}"]?.let { return it }
        if (imdbId.isNotEmpty()) linkIndexByKey["id:${imdbId.lowercase(Locale.US)}"]?.let { return it }
        val norm = normalizeTitle(title)
        if (norm.length < 2) return null
        val cleanYr = year?.takeIf { Regex("(19|20)\\d{2}").matches(it) }.orEmpty()
        if (cleanYr.isNotEmpty()) linkIndexByKey["ty:$norm::$cleanYr"]?.let { return it }
        return linkIndexByKey["t:$norm"]
    }

    private fun queryImdbSuggestions(query: String): List<MovieCatalogItem> {
        val out = mutableListOf<MovieCatalogItem>()
        runCatching {
            val slug = query.lowercase(Locale.US).replace(Regex("[^a-z0-9]"), "_").trim('_')
            if (slug.isEmpty()) return out
            val url = "https://v3.sg.media-imdb.com/suggestion/${slug[0]}/${encodeUrl(slug)}.json"
            val d = JSONObject(ConnectivityRepository.getText(url, timeoutMs = 5000)).optJSONArray("d") ?: return out
            for (i in 0 until minOf(8, d.length())) {
                val row = d.optJSONObject(i) ?: continue
                val id = row.optString("id", "")
                if (!id.startsWith("tt")) continue
                val rec = JSONObject().apply {
                    put("i", id)
                    put("n", row.optString("l", ""))
                    put("y", row.optInt("y", 2024).takeIf { it > 1950 } ?: 2024)
                    put("c", if ("series" in row.optString("qid", "")) "ts" else "tm")
                    row.optJSONObject("i")?.optString("imageUrl", "")?.let { if (it.isNotEmpty()) put("p", it) }
                }
                out.add(toCatalogItem(rec))
            }
        }
        return out
    }

    private fun persistDynamicRecords(context: Context) {
        runCatching {
            val recent = JSONArray()
            synchronized(dbLock) {
                for (r in recordsById.values) {
                    if (r.optBoolean("daily", false) || r.optInt("y", 2000) >= 2025) recent.put(r)
                }
            }
            val obj = JSONObject().apply {
                put("lastDailySyncAt", lastDailySyncAt)
                put("records", recent)
            }
            writeCache(context, DYNAMIC_UPDATES_CACHE, obj.toString())
        }
    }

    private fun rewriteUrlToActiveMirror(source: String, rawUrl: String): String {
        val active = activeMirrors[source] ?: return rawUrl
        return runCatching {
            val u = URI.create(rawUrl.trim().replace(" ", "%20"))
            val host = u.host?.lowercase(Locale.US).orEmpty()
            if (source == "tamilmv" && "tamilmv" in host) {
                val path = u.rawPath ?: "/"
                val query = u.rawQuery?.let { "?$it" }.orEmpty()
                "$active$path$query"
            } else rawUrl
        }.getOrDefault(rawUrl)
    }

    private fun extractOrigin(url: String): String? = runCatching {
        val u = URI.create(url.trim().replace(" ", "%20"))
        if (u.scheme != null && u.host != null) "${u.scheme}://${u.host}" else null
    }.getOrNull()

    private fun sanitizeImgUrl(raw: String?): String {
        val t = raw?.trim().orEmpty()
        if (!t.startsWith("http") || BROKEN_IMG_RE.matcher(t).find()) return ""
        return t.replaceFirst(Regex("(?i)^https?://live\\.metahub\\.space/"), "https://images.metahub.space/")
    }

    private fun normalizeTitle(s: String): String =
        s.lowercase(Locale.US).replace("&", " and ").replace(Regex("[^a-z0-9]"), "")

    private fun parseYear(s: String): Int =
        YEAR_RE.matcher(s).let { if (it.find()) it.group(1)?.toIntOrNull() ?: 2025 else 2025 }

    private fun extractQuality(s: String): String {
        val m = QUALITY_RE.matcher(s)
        return if (m.find()) {
            val q = m.group(1).orEmpty().uppercase(Locale.US)
            if (q == "2160P" || q == "UHD") "4K" else q
        } else "HD"
    }

    private fun qualityRank(q: String): Int = when (q.uppercase(Locale.US)) {
        "4K" -> 400
        "1080P" -> 300
        "720P" -> 200
        else -> 100
    }

    private fun isTamilStream(raw: String): Boolean {
        val s = raw.lowercase(Locale.US)
        return "tamil" in s || "tam " in s || "[tam]" in s || "dual" in s || "multi" in s ||
            "1tamil" in s || "moviesda" in s || "isaidub" in s || "kuttymovies" in s
    }

    private fun encodeUrl(v: String): String = runCatching { URLEncoder.encode(v, "UTF-8") }.getOrDefault(v)
}
