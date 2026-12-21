package com.mxstudio.app.backend

import android.content.Context
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

class MoviesService(private val context: Context) {

    companion object {
        private val TAMILMV_MIRRORS = listOf(
            "https://www.1tamilmv.de",
            "https://www.1tamilmv.pizza",
            "https://www.1tamilmv.fi",
            "https://www.1tamilmv.io",
            "https://www.1tamilmv.win",
            "https://www.1tamilmv.pink"
        )
        private const val CINEMETA_BASE = "https://v3-cinemeta.strem.io"
        private const val MEDIAFUSION_BASE = "https://mediafusion.elfhosted.com"
        private const val TORRENTSDB_BASE = "https://torrentsdb.com"
        private const val TORRENTIO_BASE = "https://torrentio.strem.fun"
        private const val COMET_BASE = "https://comet.elfhosted.com"

        private const val NETMIRROR_ORIGIN = "https://netmirror.movie"
        private const val AONEROOM_DETAIL_API = "https://h5-api.aoneroom.com/wefeed-h5api-bff/detail"
        private const val NETMIRROR_REFERER = "https://123movienow.cc/"
        private const val NETMIRROR_CA_ORIGIN = "https://123movienow.cc"

        private const val MOVIESDA_BASE = "https://moviesda37.com"
        private const val ISAIDUB_ENTRY = "https://www.isaiidub.net/"
        private const val ISAIDUB_DEFAULT_MIRROR = "https://isaidubmovies.com"

        private val YEAR_RX = Regex("""\b(19\d{2}|20\d{2})\b""")
        private val QUALITY_RX = Regex("""\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
        private val SIZE_RX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
        private val INFOHASH_RX = Regex("""\b([a-fA-F0-9]{32,40}|[A-Za-z2-7]{32})\b""")
        private val YT_VIDEO_RX = Regex("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"")

        private val NON_TRAILER_TITLE_RX = Regex(
            """\b(?:review|reviews|reaction|reacts|reacted|breakdown|explained|decoding|decoded|hidden\s+details|easter\s+eggs?|analysis|critique|verdict|rating|fdfs|first\s+day\s+first\s+show|public\s+(?:response|talk|opinion|review)|theatre\s+(?:response|reaction)|audience\s+(?:response|reaction)|fans?\s+(?:reaction|celebration)|roast|troll|meme|spoof|parody|making\s+(?:video|of)|behind\s+the\s+scenes|\bbts\b|interview|press\s+meet|audio\s+launch|jukebox|full\s+song|video\s+song|lyric(?:al)?\s*(?:video)?|\bbgm\b|\bost\b|mashup|whatsapp\s+status|\bstatus\b|fan[\s-]*made|concept\s+(?:trailer|teaser)|fake\s+trailer|ai\s+(?:trailer|teaser)|full\s+movie|climax\s+scene|comedy\s+scene|box\s+office|collection|leaked|gossip)\b|#shorts\b""",
            RegexOption.IGNORE_CASE
        )
        private val REQUIRED_PROMO_RX = Regex(
            """\b(?:official\s+trailer|theatrical\s+trailer|trailer|official\s+teaser|teaser|glimpse|first\s+look|sneak\s+peek|promo)\b""",
            RegexOption.IGNORE_CASE
        )
        private val OTHER_LANG_DUB_RX = Regex(
            """\b(?:telugu|hindi|malayalam|kannada|marathi|bengali|punjabi|bhojpuri|gujarati|spanish|french|german|japanese|korean|russian|arabic|portuguese|italian|indonesian|thai|vietnamese|turkish)\b""",
            RegexOption.IGNORE_CASE
        )
        private val TAMIL_SIGNAL_RX = Regex(
            """\btamil\b|[\u0B80-\u0BFF]|\b(?:sun\s*pictures|sun\s*tv|sun\s*nxt|studio\s*green|lyca|red\s*giant|rajkamal|think\s*music|sony\s*music\s*south|saregama\s*tamil|t-series\s*tamil|wunderbar|ags\s*entertainment|7\s*screen|seven\s*screen|sathya\s*jyothi|dream\s*warrior|madras\s*talkies|stone\s*bench|2d\s*entertainment)\b""",
            RegexOption.IGNORE_CASE
        )
        private val DIRECT_HOST_RX = Regex(
            """href=["'](https?://(?:[^"']*(?:drive\.google\.com|drive\.usercontent\.google\.com|pixeldrain\.(?:com|dev)|gofile\.io|buzzheavier\.com|archive\.org|mediafire\.com|workers\.dev|r2\.dev|userscloud\.com|filepress\.|gdtot\.|gdflix\.|hubcloud\.|driveseed\.|driveleech\.|appdrive\.))[^"']*)["']""",
            RegexOption.IGNORE_CASE
        )
    }

    private data class DirectStreamSession(
        val url: String,
        val referer: String?,
        val userAgent: String?,
        val cookie: String?,
        val origin: String?,
        val filename: String,
        val createdAt: Long = System.currentTimeMillis()
    )

    private data class NetMirrorCard(
        val subjectId: String,
        val detailPath: String,
        val title: String,
        val year: String,
        val isSeries: Boolean,
        val posterUrl: String
    )

    private data class NetMirrorDub(
        val language: String,
        val lanCode: String,
        val subjectId: String,
        val detailPath: String,
        val isOriginal: Boolean
    )

    private val cache = DiskCache(context)
    private val pool = Executors.newCachedThreadPool()
    private val directSessions = ConcurrentHashMap<String, DirectStreamSession>()

    @Volatile
    private var activeTmvMirror: String = TAMILMV_MIRRORS.first()

    @Volatile
    private var cachedIsaiDubMirror: Pair<String, Long>? = null

    fun handleTamilMvLatest(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        if (!force) {
            cache.read("tamilmv_latest_v2", 8 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }
        val payload = fetchTamilMvHomeBundle()
        val json = payload.toString()
        if ((payload.optJSONArray("sections")?.length() ?: 0) > 0) {
            cache.write("tamilmv_latest_v2", json)
        }
        res.sendJson(200, json)
    }

    fun handleHome(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        if (!force) {
            cache.read("movies_home_v3", 10 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val sections = ArrayList<JSONObject>()
        val sourceNames = ArrayList<String>()

        val deadlineMs = System.currentTimeMillis() + 18_000L
        val tmvFuture = pool.submit(Callable<JSONObject> { fetchTamilMvHomeBundle() })
        val listTasks = listOf<Callable<List<JSONObject>>>(
            Callable { fetchNetMirrorHomeCards() },
            Callable { fetchMoviesdaSeriesCatalog() },
            Callable { fetchIsaiDubLatest() },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/movie/tamil_hdrip.json", "MediaFusion", false) },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/movie/tamil_dubbed.json", "MediaFusion", false) },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/series/tamil_series.json", "MediaFusion", true) }
        )

        val futures = pool.invokeAll(listTasks, 16_000L, TimeUnit.MILLISECONDS)

        val remainingMs = (deadlineMs - System.currentTimeMillis()).coerceAtLeast(2_500L)
        val tmvBundle: JSONObject? = runCatching { tmvFuture.get(remainingMs, TimeUnit.MILLISECONDS) }.getOrNull()
        val nmCards: List<JSONObject> = runCatching { futures[0].get() }.getOrNull().orEmpty()
        val mdaItems: List<JSONObject> = runCatching { futures[1].get() }.getOrNull().orEmpty()
        val idbItems: List<JSONObject> = runCatching { futures[2].get() }.getOrNull().orEmpty()
        val mfTamil: List<JSONObject> = runCatching { futures[3].get() }.getOrNull().orEmpty()
        val mfDub: List<JSONObject> = runCatching { futures[4].get() }.getOrNull().orEmpty()
        val mfSeries: List<JSONObject> = runCatching { futures[5].get() }.getOrNull().orEmpty()

        var tmvSig = ""
        var tmvSyncedAt = System.currentTimeMillis()
        if (tmvBundle != null) {
            val tmvSecs = tmvBundle.optJSONArray("sections")
            if (tmvSecs != null && tmvSecs.length() > 0) {
                sourceNames.add("1TamilMV")
                tmvSig = tmvBundle.optString("signature", "")
                tmvSyncedAt = tmvBundle.optLong("syncedAt", tmvSyncedAt)
                for (i in 0 until tmvSecs.length()) {
                    tmvSecs.optJSONObject(i)?.let { sections.add(it) }
                }
            }
        }

        if (nmCards.isNotEmpty()) {
            sourceNames.add("NetMirror")
            sections.add(makeSection("netmirror_direct", "NetMirror Tamil & Dubbed Direct", "1080p MP4 Fast Stream", "NetMirror", nmCards))
        }
        if (mdaItems.isNotEmpty()) {
            sourceNames.add("Moviesda")
            sections.add(makeSection("moviesda_series", "Tamil Web Series (Moviesda)", "Direct Episode Streaming", "Moviesda", mdaItems))
        }
        if (idbItems.isNotEmpty()) {
            sourceNames.add("isaiDub")
            sections.add(makeSection("isaidub_latest", "Tamil Dubbed Movies & Series (isaiDub)", "Direct Download & Play", "isaiDub", idbItems))
        }
        if (mfTamil.isNotEmpty()) {
            sourceNames.add("MediaFusion")
            sections.add(makeSection("mf_tamil", "Tamil HD Releases (MediaFusion)", "1080p / 720p Catalog", "MediaFusion", mfTamil))
        }
        if (mfDub.isNotEmpty()) {
            sections.add(makeSection("mf_dubbed", "Tamil Dubbed & Dual Audio", "Multi-Audio Releases", "MediaFusion", mfDub))
        }
        if (mfSeries.isNotEmpty()) {
            sections.add(makeSection("mf_series", "Tamil & Dubbed Series", "Full Seasons & Episodes", "MediaFusion", mfSeries))
        }

        if (sections.isEmpty()) {
            val topMovies = fetchStremioCatalog("$CINEMETA_BASE/catalog/movie/top.json", "Cinemeta", false)
            if (topMovies.isNotEmpty()) {
                sections.add(makeSection("cinemeta_top", "Popular Movies", "Fallback Catalog", "Cinemeta", topMovies))
            }
        }

        val secArr = JSONArray()
        for (s in sections) secArr.put(s)

        val respJson = JSONObject().apply {
            put("sections", secArr)
            put("activeSourceSummary", if (sourceNames.isNotEmpty()) sourceNames.joinToString(" · ") else "Catalog Ready")
            put("usedFallbackOnly", sourceNames.isEmpty())
            put("tamilmvActiveMirror", activeTmvMirror)
            put("tamilmvSignature", tmvSig)
            put("tamilmvSyncedAt", tmvSyncedAt)
        }.toString()

        if (sections.isNotEmpty()) {
            cache.write("movies_home_v3", respJson)
        }
        res.sendJson(200, respJson)
    }

    fun handleSearch(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawQ = req.queryParam("q").orEmpty().trim()
        val force = req.queryParam("refresh") == "1"
        if (rawQ.length < 2) {
            res.sendJson(200, """{"metas":[],"fetchedAt":${System.currentTimeMillis()}}""")
            return
        }
        val cacheKey = "search_v2_${rawQ.lowercase(Locale.US)}"
        if (!force) {
            cache.read(cacheKey, 6 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val tasks = listOf<Callable<List<JSONObject>>>(
            Callable { searchTamilMv(rawQ) },
            Callable { searchNetMirror(rawQ) },
            Callable { searchMoviesdaSeries(rawQ) },
            Callable { searchIsaiDubCatalog(rawQ) },
            Callable { fetchStremioCatalog("$CINEMETA_BASE/catalog/movie/top/search=${URLEncoder.encode(rawQ, "UTF-8")}.json", "Cinemeta", false) },
            Callable { fetchStremioCatalog("$CINEMETA_BASE/catalog/series/top/search=${URLEncoder.encode(rawQ, "UTF-8")}.json", "Cinemeta", true) }
        )

        val futures = pool.invokeAll(tasks, 12_000L, TimeUnit.MILLISECONDS)

        val merged = LinkedHashMap<String, JSONObject>()
        for (f in futures) {
            val list = runCatching { f.get() }.getOrNull().orEmpty()
            for (item in list) {
                val id = item.optString("id")
                if (id.isNotBlank() && !merged.containsKey(id)) {
                    merged[id] = item
                }
            }
        }

        val qLower = rawQ.lowercase(Locale.US)
        val sorted = merged.values.sortedByDescending { m ->
            val name = m.optString("name").lowercase(Locale.US)
            val id = m.optString("id")
            var score = 0
            if (name == qLower) score += 1000
            else if (name.startsWith(qLower)) score += 600
            else if (name.contains(qLower)) score += 300
            if (id.startsWith("tmv:")) score += 260
            if (id.startsWith("nm:")) score += 245
            if (id.startsWith("mda:")) score += 190
            if (id.startsWith("idb:")) score += 185
            if (m.optString("posterUrl").isNotBlank()) score += 50
            score
        }

        val arr = JSONArray()
        for (item in sorted) arr.put(item)
        val respJson = JSONObject().put("metas", arr).put("fetchedAt", System.currentTimeMillis()).toString()
        if (sorted.isNotEmpty()) cache.write(cacheKey, respJson)
        res.sendJson(200, respJson)
    }

    fun handleTrailer(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawTitle = req.queryParam("title").orEmpty().trim()
        val year = req.queryParam("year").orEmpty().trim()
        val imdbId = req.queryParam("imdbId").orEmpty().trim()
        val isSeries = req.queryParam("type") == "series" || req.queryParam("isSeries") == "true"
        val hasTamilAudio = req.queryParam("hasTamilAudio") != "false"
        val force = req.queryParam("refresh") == "1"
        if (rawTitle.isEmpty() && imdbId.isEmpty()) {
            res.sendJson(400, """{"ok":false,"error":"Title or imdbId required"}""")
            return
        }

        val cacheKey = "trailer_v2_${imdbId}_${rawTitle.lowercase(Locale.US)}_${year}_${isSeries}_$hasTamilAudio"
        if (!force) {
            cache.read(cacheKey, 24 * 60 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val trailers = resolveTrailers(rawTitle, year, imdbId, isSeries, hasTamilAudio)
        val arr = JSONArray()
        for (t in trailers) arr.put(t)
        val firstYt = trailers.firstOrNull()?.optString("ytId")?.takeIf { it.isNotBlank() }
        val json = JSONObject().apply {
            put("ok", true)
            put("queryTitle", cleanTitleForSearch(rawTitle))
            put("count", arr.length())
            put("primaryTrailerYtId", firstYt ?: JSONObject.NULL)
            put("trailers", arr)
        }.toString()
        if (arr.length() > 0) cache.write(cacheKey, json)
        res.sendJson(200, json)
    }

    fun handleMeta(rawIdParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawId = runCatching { URLDecoder.decode(rawIdParam.substringBefore('?'), "UTF-8") }.getOrDefault(rawIdParam).trim()
        val imdbHint = req.queryParam("imdbId").orEmpty().trim()
        val titleHint = req.queryParam("title").orEmpty().trim()
        val yearHint = req.queryParam("year").orEmpty().trim()
        val isSeriesReq = req.queryParam("type")?.equals("series", true) == true
        var targetImdb = when {
            rawId.startsWith("tt") -> rawId
            imdbHint.startsWith("tt") -> imdbHint
            else -> ""
        }
        if (targetImdb.isEmpty() && titleHint.length >= 2) {
            targetImdb = resolveImdbIdFromCinemeta(cleanTitleForSearch(titleHint), isSeriesReq, yearHint).orEmpty()
        }
        if (targetImdb.isEmpty()) {
            res.sendJson(200, """{"meta":null}""")
            return
        }

        val cacheKey = "meta_v2_${targetImdb}_${isSeriesReq}"
        cache.read(cacheKey, 12 * 60 * 60_000L)?.let {
            res.sendJson(200, it)
            return
        }

        val types = if (isSeriesReq) listOf("series", "movie") else listOf("movie", "series")
        for (t in types) {
            val raw = runCatching {
                NetClient.fetchJson("$CINEMETA_BASE/meta/$t/${URLEncoder.encode(targetImdb, "UTF-8")}.json", timeoutMs = 6500L)
            }.getOrNull() ?: continue
            val obj = runCatching { JSONObject(raw) }.getOrNull() ?: continue
            val m = obj.optJSONObject("meta") ?: continue
            val name = m.optString("name")
            val releaseYear = m.optString("releaseInfo").ifBlank { m.optString("year") }
            val trailers = resolveTrailers(name, releaseYear, targetImdb, t == "series", true)
            val trArr = JSONArray()
            for (tr in trailers) trArr.put(tr)
            val metaJson = JSONObject().apply {
                put("id", rawId)
                put("imdbId", targetImdb)
                put("name", name)
                put("posterUrl", m.optString("poster"))
                put("backgroundUrl", m.optString("background").ifBlank { m.optString("poster") })
                put("releaseYear", releaseYear)
                put("description", m.optString("description"))
                put("imdbRating", m.optString("imdbRating"))
                put("runtime", m.optString("runtime"))
                put("genres", m.optJSONArray("genres") ?: m.optJSONArray("genre") ?: JSONArray())
                put("trailers", trArr)
                put("primaryTrailerYtId", trailers.firstOrNull()?.optString("ytId") ?: JSONObject.NULL)
            }
            val payload = JSONObject().put("meta", metaJson).toString()
            cache.write(cacheKey, payload)
            res.sendJson(200, payload)
            return
        }
        res.sendJson(200, """{"meta":null}""")
    }

    fun handleStreams(rawIdParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawId = runCatching { URLDecoder.decode(rawIdParam.substringBefore('?'), "UTF-8") }.getOrDefault(rawIdParam).trim()
        val titleHint = req.queryParam("title").orEmpty().trim()
        val yearHint = req.queryParam("year").orEmpty().trim()
        val imdbHint = req.queryParam("imdbId").orEmpty().trim()
        val mediaType = req.queryParam("type").orEmpty().trim().lowercase(Locale.US)
        val season = req.queryParam("season")?.toIntOrNull()
        val episode = req.queryParam("episode")?.toIntOrNull()
        val topicUrlHint = req.queryParam("topicUrl").orEmpty().trim()
        val tamilOnlyRaw = req.queryParam("tamilOnly")
        val tamilOnly = tamilOnlyRaw != "0" && tamilOnlyRaw != "false"
        val force = req.queryParam("refresh") == "1"

        val cacheKey = "streams_v2_${rawId}_${titleHint}_${yearHint}_${imdbHint}_${mediaType}_${season}_${episode}_$tamilOnly"
        if (!force) {
            cache.read(cacheKey, 10 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val allStreams = ArrayList<JSONObject>()
        val resolvedImdbRef = AtomicReference(
            when {
                rawId.startsWith("tt") -> rawId
                imdbHint.startsWith("tt") -> imdbHint
                else -> ""
            }
        )

        val isSeries = mediaType == "series" || (season != null && episode != null) || rawId.startsWith("mda:")
        val tasks = ArrayList<Callable<List<JSONObject>>>()

        // 1. 1TamilMV topic scrape if tmv: ID or topicUrlHint present, else search by title across mirrors
        if (rawId.startsWith("tmv:") || topicUrlHint.contains("1tamilmv", true)) {
            val tid = rawId.removePrefix("tmv:")
            tasks.add(Callable<List<JSONObject>> {
                val resPair = scrapeTamilMvTopic(tid, topicUrlHint.ifBlank { null })
                val foundImdb = resPair.second
                if (!foundImdb.isNullOrBlank()) {
                    resolvedImdbRef.compareAndSet("", foundImdb)
                }
                resPair.first
            })
        } else if (titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> { searchTamilMvStreamsByTitle(titleHint, yearHint) })
        }

        // 2. NetMirror direct MP4 streams (using real /search?q= + /browse + /api/download-info APIs!)
        if (rawId.startsWith("nm:") || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                findNetMirrorMovieStreams(rawId, titleHint, yearHint, isSeries, season ?: 1, episode ?: 1)
            })
        }

        // 3. isaiDub direct streams
        if (rawId.startsWith("idb:") || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                findIsaiDubStreams(rawId, titleHint, yearHint, isSeries)
            })
        }

        // 4. Moviesda direct streams (movies & web series)
        if (rawId.startsWith("mda:") || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                findMoviesdaStreams(rawId, titleHint, isSeries)
            })
        }

        // 5. Resolve IMDb ID early when absent so ALL 4 Stremio addons contribute links!
        if (resolvedImdbRef.get().isBlank() && titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                val foundImdb = resolveImdbIdFromCinemeta(cleanTitleForSearch(titleHint), isSeries, yearHint)
                if (!foundImdb.isNullOrBlank()) {
                    resolvedImdbRef.compareAndSet("", foundImdb)
                    fetchAllStremioStreams(foundImdb, season, episode)
                } else {
                    emptyList()
                }
            })
        } else {
            val initialImdb = resolvedImdbRef.get()
            if (initialImdb.startsWith("tt")) {
                val stremioTarget = if (season != null && episode != null) "$initialImdb:$season:$episode" else initialImdb
                val streamPath = if (season != null && episode != null) "series" else "movie"
                val epUrls = listOf(
                    "TorrentsDB" to "$TORRENTSDB_BASE/stream/$streamPath/${URLEncoder.encode(stremioTarget, "UTF-8")}.json",
                    "Torrentio" to "$TORRENTIO_BASE/stream/$streamPath/${URLEncoder.encode(stremioTarget, "UTF-8")}.json",
                    "MediaFusion" to "$MEDIAFUSION_BASE/stream/$streamPath/${URLEncoder.encode(stremioTarget, "UTF-8")}.json",
                    "Comet" to "$COMET_BASE/stream/$streamPath/${URLEncoder.encode(stremioTarget, "UTF-8")}.json"
                )
                for ((addon, url) in epUrls) {
                    tasks.add(Callable<List<JSONObject>> { fetchStremioStreams(url, addon) })
                }
            }
        }

        if (tasks.isNotEmpty()) {
            val results = pool.invokeAll(tasks, 16_000L, TimeUnit.MILLISECONDS)
            for (f in results) {
                if (f.isDone && !f.isCancelled) {
                    val list = runCatching { f.get() }.getOrNull().orEmpty()
                    allStreams.addAll(list)
                }
            }
        }

        // Extra fallback: if 1TamilMV topic gave us an IMDb ID dynamically and we got 0 streams, query Stremio now
        val dynamicImdb = resolvedImdbRef.get()
        if (allStreams.isEmpty() && dynamicImdb.startsWith("tt")) {
            allStreams.addAll(fetchAllStremioStreams(dynamicImdb, season, episode))
        }

        val totalBefore = allStreams.size
        val filtered = if (tamilOnly) {
            val tamilHits = allStreams.filter { it.optBoolean("isTamilOrDual", true) }
            if (tamilHits.isNotEmpty()) tamilHits else allStreams
        } else {
            allStreams
        }

        val deduped = LinkedHashMap<String, JSONObject>()
        for (s in filtered) {
            val key = s.optString("directUrl").ifBlank {
                s.optString("pendingResolveUrl").ifBlank {
                    "${s.optString("infoHash")}:${s.optInt("fileIdx", -1)}:${s.optString("qualityLabel")}:${s.optString("sourceAddon")}"
                }
            }
            if (!deduped.containsKey(key)) {
                deduped[key] = s
            }
        }

        val ranked = deduped.values.sortedByDescending { it.optInt("fastPlayScore", 0) }
        val outArr = JSONArray()
        for (item in ranked) outArr.put(item)
        val respJson = JSONObject().apply {
            put("streams", outArr)
            put("totalBeforeTamilFilter", totalBefore)
            put("fetchedAt", System.currentTimeMillis())
        }.toString()

        if (outArr.length() > 0) cache.write(cacheKey, respJson)
        res.sendJson(200, respJson)
    }

    private fun fetchAllStremioStreams(imdbId: String, season: Int?, episode: Int?): List<JSONObject> {
        val stremioTarget = if (season != null && episode != null) "$imdbId:$season:$episode" else imdbId
        val streamPath = if (season != null && episode != null) "series" else "movie"
        val enc = URLEncoder.encode(stremioTarget, "UTF-8")
        val epUrls = listOf(
            "TorrentsDB" to "$TORRENTSDB_BASE/stream/$streamPath/$enc.json",
            "Torrentio" to "$TORRENTIO_BASE/stream/$streamPath/$enc.json",
            "MediaFusion" to "$MEDIAFUSION_BASE/stream/$streamPath/$enc.json",
            "Comet" to "$COMET_BASE/stream/$streamPath/$enc.json"
        )
        val subTasks = epUrls.map { (addon, url) ->
            Callable { fetchStremioStreams(url, addon) }
        }
        val out = ArrayList<JSONObject>()
        runCatching {
            val res = pool.invokeAll(subTasks, 6_500L, TimeUnit.MILLISECONDS)
            for (f in res) {
                if (f.isDone && !f.isCancelled) {
                    out.addAll(runCatching { f.get() }.getOrNull().orEmpty())
                }
            }
        }
        return out
    }

    fun handleSeriesEpisodes(rawIdParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawId = runCatching { URLDecoder.decode(rawIdParam.substringBefore('?'), "UTF-8") }.getOrDefault(rawIdParam).trim()
        val titleHint = req.queryParam("title").orEmpty().trim()
        val preferredQuality = req.queryParam("quality").orEmpty().trim().ifBlank { "1080p" }
        val seasonParam = req.queryParam("season")?.toIntOrNull()

        val episodes = ArrayList<JSONObject>()
        val seasonsSet = LinkedHashSet<Int>()
        val qualitiesSet = LinkedHashSet<String>()

        // Try NetMirror first for series
        val nmDetail = resolveNetMirrorDetailForQuery(rawId, titleHint, isSeries = true)
        if (nmDetail != null) {
            val seasonsArr = nmDetail.optJSONArray("seasons")
            val subjectId = nmDetail.optString("subjectId")
            val detailPath = nmDetail.optString("detailPath")
            val title = nmDetail.optString("title", titleHint)
            val dubs = nmDetail.optJSONArray("dubs")
            val audioTracks = extractQualifiedNetMirrorDubs(dubs, subjectId, detailPath, title)
            val picked = audioTracks.firstOrNull() ?: NetMirrorDub("Tamil / Multi", "ta", subjectId, detailPath, true)

            if (seasonsArr != null && seasonsArr.length() > 0) {
                val targetSeason = seasonParam ?: seasonsArr.optJSONObject(0)?.optInt("se", 1) ?: 1
                for (i in 0 until seasonsArr.length()) {
                    val so = seasonsArr.optJSONObject(i) ?: continue
                    val se = so.optInt("se", 1)
                    seasonsSet.add(se)
                    if (se == targetSeason) {
                        val maxEp = so.optInt("maxEp", 0).coerceAtMost(80)
                        for (ep in 1..maxEp) {
                            val dlInfoUrl = buildNetMirrorDownloadInfoUrl(picked.subjectId, picked.detailPath, 2, se, ep, preferredQuality)
                            val st = makeStreamObj(
                                id = "nm_ep_${picked.subjectId}_${se}_$ep",
                                title = "$title S${pad2(se)}E${pad2(ep)}",
                                providerName = "NetMirror Direct",
                                sourceAddon = "NetMirror Direct",
                                qualityLabel = preferredQuality,
                                audioLabel = if (audioTracks.size > 1) audioTracks.take(3).joinToString(" + ") { it.language } else picked.language,
                                audioLanguages = if (audioTracks.isNotEmpty()) audioTracks.map { it.language } else listOf("Tamil"),
                                pendingResolveUrl = dlInfoUrl,
                                needsResolve = true,
                                referer = "$NETMIRROR_ORIGIN/",
                                fallbackOpenUrl = "$NETMIRROR_ORIGIN/watch/$detailPath?dp=${URLEncoder.encode(detailPath, "UTF-8")}",
                                fastPlayScore = 9500
                            )
                            episodes.add(JSONObject().apply {
                                put("id", "nm_${picked.subjectId}_${se}_$ep")
                                put("season", se)
                                put("episode", ep)
                                put("label", "S${pad2(se)} E${pad2(ep)}")
                                put("episodeTitle", "Episode $ep")
                                put("qualityLabel", preferredQuality)
                                put("audioLabel", picked.language)
                                put("audioLanguages", JSONArray().put(picked.language))
                                put("infoHash", "")
                                put("filename", "${cleanTitleForSearch(title)}_S${pad2(se)}E${pad2(ep)}.mp4")
                                put("resolveOnPlay", true)
                                put("stream", st)
                            })
                        }
                        qualitiesSet.add("1080p")
                        qualitiesSet.add("720p")
                    }
                }
            }
        }

        // Moviesda Tamil web series fallback
        if (episodes.isEmpty() && (rawId.startsWith("mda:") || titleHint.length >= 2)) {
            val mdaEps = fetchMoviesdaEpisodes(rawId, titleHint)
            for (ep in mdaEps) {
                seasonsSet.add(ep.optInt("season", 1))
                qualitiesSet.add(ep.optString("qualityLabel", "HD"))
                episodes.add(ep)
            }
        }

        // isaiDub Tamil dubbed series fallback
        if (episodes.isEmpty() && (rawId.startsWith("idb:") || titleHint.length >= 2)) {
            val idbEps = fetchIsaiDubEpisodes(rawId, titleHint)
            for (ep in idbEps) {
                seasonsSet.add(ep.optInt("season", 1))
                qualitiesSet.add(ep.optString("qualityLabel", "HD"))
                episodes.add(ep)
            }
        }

        if (seasonsSet.isEmpty()) seasonsSet.add(1)
        if (qualitiesSet.isEmpty()) {
            qualitiesSet.add("1080p")
            qualitiesSet.add("720p")
        }

        val epArr = JSONArray()
        for (e in episodes) epArr.put(e)
        val qArr = JSONArray()
        for (q in qualitiesSet) qArr.put(q)
        val sArr = JSONArray()
        for (s in seasonsSet.sorted()) sArr.put(s)

        val out = JSONObject().apply {
            put("seriesId", rawId)
            put("selectedQuality", preferredQuality)
            put("preferredQuality", preferredQuality)
            put("usedFallbackQuality", false)
            put("availableQualities", qArr)
            put("seasons", sArr)
            put("episodes", epArr)
        }
        res.sendJson(200, out.toString())
    }

    fun handleResolveDirect(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = if (req.method == "POST") req.bodyJson() else JSONObject()
        val rawUrl = body.optString("url").ifBlank { req.queryParam("url").orEmpty() }.trim()
        val rawReferer = body.optString("referer").ifBlank { req.queryParam("referer").orEmpty() }.trim()
        val rawQuality = body.optString("quality").ifBlank { req.queryParam("quality").orEmpty() }.trim()

        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendJson(400, """{"ok":false,"error":"Invalid direct URL"}""")
            return
        }

        val result = resolveDirectLinkChain(rawUrl, rawReferer.ifBlank { null }, rawQuality.ifBlank { null })
        res.sendJson(if (result.optBoolean("ok", false)) 200 else 422, result.toString())
    }

    fun handleDirectStream(tokenParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val token = tokenParam.substringBefore('?').trim()
        val session = directSessions[token]
        if (session == null) {
            res.sendJson(404, """{"error":"Direct stream session expired"}""")
            return
        }
        val isDownload = req.queryParam("download") == "1"
        val titleHint = req.queryParam("title").orEmpty().trim()
        val outFilename = if (titleHint.isNotBlank()) {
            val ext = session.filename.substringAfterLast('.', "mp4")
            SafePathUtils.sanitizeDownloadFilename("$titleHint.$ext", session.filename)
        } else {
            session.filename
        }
        val disposition = if (isDownload) "attachment" else "inline"
        val range = req.header("range")
        try {
            NetClient.openCall(
                url = session.url,
                referer = session.referer,
                userAgent = session.userAgent,
                cookie = session.cookie,
                origin = session.origin,
                rangeHeader = range,
                timeoutMs = 20_000L
            ).use { resp ->
                val ct = resp.header("Content-Type") ?: "video/mp4"
                val extra = HashMap<String, String>()
                resp.header("Content-Range")?.let { extra["Content-Range"] = it }
                extra["Accept-Ranges"] = resp.header("Accept-Ranges") ?: "bytes"
                extra["Content-Disposition"] = """$disposition; filename="$outFilename""""
                val len = resp.body?.contentLength() ?: -1L
                val inp = resp.body?.byteStream() ?: run {
                    res.sendBytes(resp.code, ct, ByteArray(0), extra)
                    return
                }
                if (len >= 0L) {
                    res.sendStream(resp.code, ct, len, inp, extra, noStore = true)
                } else {
                    val out = res.beginChunked(resp.code, ct, extra, noStore = true) ?: return
                    val buf = ByteArray(64 * 1024)
                    var n = inp.read(buf)
                    while (n != -1) {
                        out.write(buf, 0, n)
                        n = inp.read(buf)
                    }
                    out.flush()
                }
            }
        } catch (_: Throwable) {
            res.sendJson(502, """{"error":"Direct stream connection interrupted"}""")
        }
    }

    fun extractYoutubePlayable(ytId: String): Pair<String, String>? {
        val html = runCatching {
            NetClient.fetchText("https://www.youtube.com/watch?v=$ytId", timeoutMs = 6000L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return null
        val title = Regex("""<title>([^<]+)</title>""").find(html)?.groupValues?.getOrNull(1)
            ?.replace(" - YouTube", "")?.trim().orEmpty().ifBlank { "Trailer" }
        val urlMatch = Regex(""""url":"(https://[^"]*googlevideo\.com/videoplayback[^"]+)"""").find(html)?.groupValues?.getOrNull(1)
            ?.replace("\\u0026", "&")
        return if (!urlMatch.isNullOrBlank() && NetClient.isSafePublicHttpUrl(urlMatch)) {
            urlMatch to title
        } else {
            null
        }
    }

    // ==================== 1TAMILMV ====================

    private fun fetchTamilMvHomeBundle(): JSONObject {
        val candidates = listOf(activeTmvMirror) + TAMILMV_MIRRORS.filter { it != activeTmvMirror }
        for (mirror in candidates) {
            val html = runCatching {
                NetClient.fetchText("$mirror/", referer = "$mirror/", timeoutMs = 10_000L, allowWebViewCfBypass = true, context = context)
            }.getOrNull()
            if (html.isNullOrBlank()) continue
            val parsed = parseTamilMvHomepageHtml(html, mirror)
            if (parsed != null) {
                activeTmvMirror = mirror
                return parsed
            }
        }
        return JSONObject()
            .put("tamil", JSONArray())
            .put("hollywood", JSONArray())
            .put("dubbed", JSONArray())
            .put("sections", JSONArray())
            .put("signature", "")
            .put("syncedAt", System.currentTimeMillis())
            .put("mirrorUsed", activeTmvMirror)
    }

    private fun parseTamilMvHomepageHtml(html: String, baseOrigin: String): JSONObject? {
        val topicRx = Regex("""<a[^>]+href=["']([^"']*/forums/topic/(\d+)-[^"'#?]+[^"']*)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val tamil = ArrayList<JSONObject>()
        val hollywood = ArrayList<JSONObject>()
        val dubbed = ArrayList<JSONObject>()
        val seenIds = HashSet<String>()

        for (m in topicRx.findAll(html)) {
            val rawHref = m.groupValues[1].trim().replace("&amp;", "&")
            val fullUrl = resolveUrl(baseOrigin, rawHref) ?: continue
            val tid = m.groupValues[2].trim()
            val rawText = stripHtmlTags(m.groupValues[3]).trim()
            if (tid.isEmpty() || rawText.length < 4 || !seenIds.add(tid)) continue
            val lower = rawText.lowercase(Locale.US)
            if (lower.contains("trailer") || lower.contains("teaser") || lower.contains("mp3") || lower.contains("flac")) {
                continue
            }

            val cleanName = cleanMovieTitle(rawText)
            val year = YEAR_RX.find(rawText)?.groupValues?.getOrNull(1).orEmpty()
            val quality = QUALITY_RX.find(rawText)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
            val isDual = lower.contains("dual") || lower.contains("multi")
            val isSeries = lower.contains("s0") || lower.contains("season") || lower.contains("ep(") || lower.contains("series")
            val item = JSONObject().apply {
                put("id", "tmv:$tid")
                put("topicUrl", fullUrl)
                put("name", cleanName)
                if (year.isNotBlank()) put("releaseYear", year)
                put("description", rawText)
                put("catalogSource", "1TamilMV Live")
                put("qualityBadge", quality)
                put("audioBadge", if (isDual) "Multi Audio" else "Tamil")
                put("isMultiAudio", isDual)
                put("hasTamilAudio", true)
                put("isSeries", isSeries)
            }

            when {
                lower.contains("dubbed") || lower.contains("tamil dubbed") -> if (dubbed.size < 25) dubbed.add(item)
                lower.contains("english") || lower.contains("hollywood") -> if (hollywood.size < 25) hollywood.add(item)
                else -> if (tamil.size < 30) tamil.add(item)
            }
        }

        if (tamil.isEmpty() && dubbed.isEmpty() && hollywood.isEmpty()) return null

        val sections = JSONArray()
        if (tamil.isNotEmpty()) sections.put(makeSection("tmv_latest_tamil", "1TamilMV Latest Tamil", "Live Sync (${baseOrigin.removePrefix("https://")})", "1TamilMV", tamil))
        if (dubbed.isNotEmpty()) sections.put(makeSection("tmv_latest_dubbed", "1TamilMV Tamil Dubbed", "Hollywood & Multi-Language Dubs", "1TamilMV", dubbed))
        if (hollywood.isNotEmpty()) sections.put(makeSection("tmv_latest_hollywood", "1TamilMV Dual Audio / English", "Original + Tamil Dual Audio", "1TamilMV", hollywood))

        return JSONObject().apply {
            put("tamil", toJsonArray(tamil))
            put("hollywood", toJsonArray(hollywood))
            put("dubbed", toJsonArray(dubbed))
            put("sections", sections)
            put("signature", "tmv-${tamil.size}-${dubbed.size}-${baseOrigin.hashCode()}")
            put("syncedAt", System.currentTimeMillis())
            put("mirrorUsed", baseOrigin)
        }
    }

    private fun scrapeTamilMvTopic(topicId: String, topicUrlHint: String?): Pair<List<JSONObject>, String?> {
        val out = ArrayList<JSONObject>()
        var foundImdb: String? = null
        val targetUrls = LinkedHashSet<String>()
        if (!topicUrlHint.isNullOrBlank() && topicUrlHint.contains("/forums/topic/")) {
            targetUrls.add(topicUrlHint)
        }
        val mirrorOrder = listOf(activeTmvMirror) + TAMILMV_MIRRORS.filter { it != activeTmvMirror }.take(2)
        for (m in mirrorOrder) {
            targetUrls.add("$m/index.php?/forums/topic/$topicId-release/")
            targetUrls.add("$m/index.php?/forums/topic/$topicId-/")
        }

        for (url in targetUrls.take(4)) {
            val origin = runCatching {
                val u = URI(url)
                "${u.scheme}://${u.host}"
            }.getOrDefault(activeTmvMirror)
            val html = runCatching {
                NetClient.fetchText(url, referer = "$origin/", timeoutMs = 10_000L, allowWebViewCfBypass = true, context = context)
            }.getOrNull() ?: continue

            if (foundImdb == null) {
                foundImdb = Regex("""imdb\.com/title/(tt\d{5,12})""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            }

            // Magnets (supports 40-char hex and 32-char base32 infohashes)
            val magRx = Regex("""href=["'](magnet:\?xt=urn:btih:[^"']+)["']""", RegexOption.IGNORE_CASE)
            var idx = 1
            for (mm in magRx.findAll(html)) {
                val magnet = mm.groupValues[1].replace("&amp;", "&")
                val hashRaw = Regex("""urn:btih:([a-fA-F0-9]{32,40}|[A-Za-z2-7]{32})""", RegexOption.IGNORE_CASE)
                    .find(magnet)?.groupValues?.getOrNull(1)
                    ?: INFOHASH_RX.find(magnet)?.groupValues?.getOrNull(1)
                    ?: continue
                val hash = hashRaw.lowercase(Locale.US)
                val dnRaw = Regex("""[?&]dn=([^&]+)""").find(magnet)?.groupValues?.getOrNull(1).orEmpty()
                val dn = runCatching { URLDecoder.decode(dnRaw, "UTF-8") }.getOrDefault(dnRaw).ifBlank { "1TamilMV Release $idx" }
                val q = QUALITY_RX.find(dn)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
                val sz = SIZE_RX.find(dn)?.groupValues?.getOrNull(1)
                val trackers = ArrayList<String>()
                for (tr in Regex("""[?&]tr=([^&]+)""").findAll(magnet)) {
                    runCatching { URLDecoder.decode(tr.groupValues[1], "UTF-8") }.getOrNull()?.let { trackers.add(it) }
                }
                val trackersArr = JSONArray()
                for (t in trackers) trackersArr.put(t)
                out.add(JSONObject().apply {
                    put("id", "tmv_mag_${topicId}_${idx++}")
                    put("title", dn)
                    put("displayTitle", "$dn [1TamilMV]")
                    put("sourceAddon", "1TamilMV")
                    put("providerName", "1TamilMV")
                    put("qualityLabel", q)
                    put("qualityRank", qualityRank(q))
                    put("audioLabel", inferAudioLabel(dn))
                    put("audioLanguages", JSONArray().put("Tamil"))
                    put("isTamilOrDual", true)
                    put("isPureTamil", !dn.contains("dual", true) && !dn.contains("multi", true))
                    put("isMultiAudio", dn.contains("dual", true) || dn.contains("multi", true))
                    if (sz != null) put("sizeLabel", sz)
                    put("seeders", 35)
                    put("infoHash", hash)
                    put("filename", dn)
                    put("referer", url)
                    put("sourcesTrackers", trackersArr)
                    put("fastPlayScore", if (q == "1080P") 2400 else 1700)
                })
            }

            // Direct & wrapper host links (GDrive, Pixeldrain, GoFile, Buzzheavier, Archive, Mediafire, HubCloud, GDFlix, GDTot, etc.)
            val seenDl = HashSet<String>()
            for (dm in DIRECT_HOST_RX.findAll(html)) {
                val dlUrl = dm.groupValues[1].replace("&amp;", "&").trim()
                if (!NetClient.isSafePublicHttpUrl(dlUrl) || !seenDl.add(dlUrl)) continue
                val q = QUALITY_RX.find(dlUrl)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
                val isGd = dlUrl.contains("drive.google.com", true) || dlUrl.contains("drive.usercontent.google.com", true)
                out.add(makeStreamObj(
                    id = "tmv_dl_${topicId}_${idx++}",
                    title = if (isGd) "1TamilMV GDrive Direct ($q)" else "1TamilMV Direct Download ($q)",
                    providerName = if (isGd) "1TamilMV GDrive" else "1TamilMV Direct",
                    sourceAddon = "1TamilMV",
                    qualityLabel = q,
                    audioLabel = "Tamil",
                    audioLanguages = listOf("Tamil"),
                    pendingResolveUrl = dlUrl,
                    needsResolve = true,
                    referer = url,
                    fallbackOpenUrl = dlUrl,
                    isGoogleDrive = isGd,
                    fastPlayScore = if (isGd) 8600 else if (q == "1080P") 8000 else 7300
                ))
            }
            if (out.isNotEmpty()) {
                activeTmvMirror = origin
                break
            }
        }
        return out to foundImdb
    }

    private fun searchTamilMv(query: String): List<JSONObject> {
        val cleaned = cleanTitleForSearch(query)
        if (cleaned.length < 2) return emptyList()
        val encoded = URLEncoder.encode(cleaned, "UTF-8")
        val mirrors = listOf(activeTmvMirror) + TAMILMV_MIRRORS.filter { it != activeTmvMirror }.take(2)
        for (mirror in mirrors) {
            val html = runCatching {
                NetClient.fetchText(
                    "$mirror/index.php?/search/&q=$encoded&type=forums_topic&sortby=newest",
                    referer = "$mirror/",
                    timeoutMs = 8_500L,
                    allowWebViewCfBypass = true,
                    context = context
                )
            }.getOrNull() ?: continue
            val parsed = parseTamilMvHomepageHtml(html, mirror) ?: continue
            activeTmvMirror = mirror
            val out = ArrayList<JSONObject>()
            for (key in listOf("tamil", "dubbed", "hollywood")) {
                val arr = parsed.optJSONArray(key) ?: continue
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { out.add(it) }
                }
            }
            if (out.isNotEmpty()) return out
        }
        return emptyList()
    }

    private fun searchTamilMvStreamsByTitle(title: String, year: String): List<JSONObject> {
        val hits = searchTamilMv(title)
        if (hits.isEmpty()) return emptyList()
        val normTarget = normalizeMatch(title)
        val matched = hits.firstOrNull { h ->
            val n = normalizeMatch(h.optString("name"))
            val yrOk = year.isBlank() || h.optString("releaseYear").isBlank() || h.optString("releaseYear") == year
            yrOk && (n.contains(normTarget) || normTarget.contains(n))
        } ?: hits.firstOrNull { h ->
            val n = normalizeMatch(h.optString("name"))
            n.contains(normTarget) || normTarget.contains(n)
        } ?: return emptyList()
        val tid = matched.optString("id").removePrefix("tmv:")
        if (tid.isEmpty()) return emptyList()
        return scrapeTamilMvTopic(tid, matched.optString("topicUrl").ifBlank { null }).first
    }

    // ==================== NETMIRROR (MATCHES WEB RESOLVER ENDPOINTS) ====================

    private fun fetchNetMirrorHomeCards(): List<JSONObject> {
        val urls = listOf(
            "$NETMIRROR_ORIGIN/browse/tamil-movies/",
            "$NETMIRROR_ORIGIN/browse/tamil-movies/?page=2"
        )
        val out = ArrayList<JSONObject>()
        val seen = HashSet<String>()
        for (url in urls) {
            val html = runCatching {
                NetClient.fetchText(url, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 9_000L, allowWebViewCfBypass = false)
            }.getOrNull() ?: continue
            for (card in parseNetMirrorCardsHtml(html)) {
                if (!seen.add(card.detailPath)) continue
                out.add(netMirrorCardToCatalogItem(card))
                if (out.size >= 30) break
            }
            if (out.size >= 30) break
        }
        return out
    }

    private fun searchNetMirror(query: String): List<JSONObject> {
        val cleaned = cleanTitleForSearch(query)
        if (cleaned.length < 2) return emptyList()
        val enc = URLEncoder.encode(cleaned, "UTF-8")
        val html = runCatching {
            NetClient.fetchText("$NETMIRROR_ORIGIN/search?q=$enc", referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        return parseNetMirrorCardsHtml(html).take(20).map { netMirrorCardToCatalogItem(it) }
    }

    private fun netMirrorCardToCatalogItem(c: NetMirrorCard): JSONObject {
        return JSONObject().apply {
            put("id", "nm:${c.detailPath}")
            put("name", c.title)
            if (c.year.isNotBlank()) put("releaseYear", c.year)
            if (c.posterUrl.isNotBlank()) {
                put("posterUrl", c.posterUrl)
                put("backgroundUrl", c.posterUrl)
            }
            put("catalogSource", "NetMirror")
            put("qualityBadge", "1080p")
            put("audioBadge", "Tamil")
            put("hasTamilAudio", true)
            put("isSeries", c.isSeries)
            put("topicUrl", "$NETMIRROR_ORIGIN/watch/${c.detailPath}?dp=${URLEncoder.encode(c.detailPath, "UTF-8")}")
        }
    }

    private fun parseNetMirrorCardsHtml(html: String): List<NetMirrorCard> {
        val out = ArrayList<NetMirrorCard>()
        val seen = HashSet<String>()

        // Primary selector matching web resolver: <a href="/watch/..." data-id="..." data-title="..." data-poster="...">
        val anchorRx = Regex("""<a\b([^>]*href=["'][^"']*/watch/[^"']*["'][^>]*)>([\s\S]{0,800}?)</a>""", RegexOption.IGNORE_CASE)
        for (m in anchorRx.findAll(html)) {
            val attrs = m.groupValues[1]
            val inner = m.groupValues[2]
            val href = extractAttr(attrs, "href")?.replace("&amp;", "&").orEmpty()
            if (href.isBlank()) continue
            val dp = extractNetMirrorDpFromHref(href) ?: continue
            if (!seen.add(dp)) continue
            val subjectId = extractAttr(attrs, "data-id").orEmpty()
            val rawTitle = extractAttr(attrs, "data-title")
                ?: Regex("""<h[23][^>]*>([\s\S]*?)</h[23]>""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1)?.let { stripHtmlTags(it) }
                ?: stripHtmlTags(inner)
            val title = cleanMovieTitle(decodeHtmlEntities(rawTitle).trim())
            if (title.length < 2) continue
            val rawYear = extractAttr(attrs, "data-year").orEmpty()
            val year = YEAR_RX.find(rawYear)?.groupValues?.getOrNull(1)
                ?: YEAR_RX.find(title)?.groupValues?.getOrNull(1).orEmpty()
            val rawType = extractAttr(attrs, "data-type").orEmpty().lowercase(Locale.US)
            val isSeries = rawType == "tv" || rawType == "series" || dp.contains("season", true)
            val rawPoster = extractAttr(attrs, "data-poster")
                ?: Regex("""(?:data-src|src)=["'](https?://[^"']+)["']""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1)
                ?: ""
            val poster = if (NetClient.isSafePublicHttpUrl(rawPoster)) rawPoster else ""
            out.add(NetMirrorCard(subjectId, dp, title, year, isSeries, poster))
            if (out.size >= 30) break
        }

        // Fallback selector in case NetMirror changes to /detail/<dp>
        if (out.isEmpty()) {
            val fallbackRx = Regex("""href=["'](/detail/([a-zA-Z0-9_-]+))["'][^>]*>([\s\S]{0,600}?)</a>""", RegexOption.IGNORE_CASE)
            for (m in fallbackRx.findAll(html)) {
                val dp = m.groupValues[2]
                if (!seen.add(dp)) continue
                val inner = m.groupValues[3]
                val rawTitle = Regex("""(?:alt|title)=["']([^"']+)["']""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1)
                    ?: stripHtmlTags(inner).trim()
                val title = cleanMovieTitle(decodeHtmlEntities(rawTitle))
                if (title.length < 2) continue
                val poster = Regex("""(?:data-src|src)=["'](https?://[^"']+)["']""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1).orEmpty()
                val isSeries = inner.contains("series", true) || inner.contains("season", true)
                out.add(NetMirrorCard("", dp, title, YEAR_RX.find(title)?.groupValues?.getOrNull(1).orEmpty(), isSeries, poster))
                if (out.size >= 24) break
            }
        }
        return out
    }

    private fun extractAttr(attrs: String, name: String): String? {
        val rx = Regex("""\b$name=["']([^"']*)["']""", RegexOption.IGNORE_CASE)
        return rx.find(attrs)?.groupValues?.getOrNull(1)?.let { decodeHtmlEntities(it).trim() }?.takeIf { it.isNotEmpty() }
    }

    private fun extractNetMirrorDpFromHref(href: String): String? {
        return try {
            val full = if (href.startsWith("http", true)) href else "$NETMIRROR_ORIGIN/${href.trimStart('/')}"
            val uri = URI(full)
            val query = uri.rawQuery.orEmpty()
            val dpParam = Regex("""(?:^|&)dp=([^&]+)""").find(query)?.groupValues?.getOrNull(1)
            if (!dpParam.isNullOrBlank()) {
                return URLDecoder.decode(dpParam, "UTF-8").trim()
            }
            val p = uri.path.orEmpty().replace(Regex("""^/watch/""", RegexOption.IGNORE_CASE), "").trim('/')
            p.takeIf { it.isNotBlank() }
        } catch (_: Throwable) {
            null
        }
    }

    private fun fetchNetMirrorDetail(detailPath: String): JSONObject? {
        val cleanDp = detailPath.trim()
        if (cleanDp.isBlank()) return null
        val url = "$AONEROOM_DETAIL_API?detailPath=${URLEncoder.encode(cleanDp, "UTF-8")}"
        val raw = runCatching {
            NetClient.fetchJson(url, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7_000L)
        }.getOrNull() ?: return null
        val root = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val data = root.optJSONObject("data") ?: root
        val subject = data.optJSONObject("subject") ?: return null
        val subjectId = subject.optString("subjectId").trim()
        val resolvedDp = subject.optString("detailPath").ifBlank { cleanDp }.trim()
        if (subjectId.isBlank() || resolvedDp.isBlank()) return null
        val seasons = data.optJSONObject("resource")?.optJSONArray("seasons") ?: subject.optJSONArray("seasons")
        val dubs = subject.optJSONArray("dubs")
        return JSONObject().apply {
            put("subjectId", subjectId)
            put("detailPath", resolvedDp)
            put("title", subject.optString("title"))
            put("subjectType", subject.optInt("subjectType", 1))
            if (seasons != null) put("seasons", seasons)
            if (dubs != null) put("dubs", dubs)
        }
    }

    private fun resolveNetMirrorDetailForQuery(rawId: String, titleHint: String, isSeries: Boolean): JSONObject? {
        if (rawId.startsWith("nm:")) {
            val dp = rawId.removePrefix("nm:")
            fetchNetMirrorDetail(dp)?.let { return it }
        }
        if (titleHint.length < 2) return null
        val enc = URLEncoder.encode(cleanTitleForSearch(titleHint), "UTF-8")
        val html = runCatching {
            NetClient.fetchText("$NETMIRROR_ORIGIN/search?q=$enc", referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return null
        val cards = parseNetMirrorCardsHtml(html)
        if (cards.isEmpty()) return null
        val targetNorm = normalizeMatch(titleHint)
        val sorted = cards.sortedByDescending { c ->
            val cn = normalizeMatch(c.title)
            var s = 0
            if (cn == targetNorm) s += 1000
            else if (cn.contains(targetNorm) || targetNorm.contains(cn)) s += 500
            if (c.isSeries == isSeries) s += 150
            if (c.title.contains("tamil", true) || c.detailPath.contains("tamil", true)) s += 100
            s
        }
        for (c in sorted.take(3)) {
            fetchNetMirrorDetail(c.detailPath)?.let { return it }
        }
        return null
    }

    private fun extractQualifiedNetMirrorDubs(
        dubs: JSONArray?,
        fallbackSubId: String,
        fallbackPath: String,
        title: String
    ): List<NetMirrorDub> {
        val out = ArrayList<NetMirrorDub>()
        val seenLang = HashSet<String>()
        if (dubs != null) {
            for (i in 0 until dubs.length()) {
                val d = dubs.optJSONObject(i) ?: continue
                if (d.optInt("type", 0) != 0) continue // Skip subtitle-only entries
                val rawName = d.optString("lanName").trim()
                if (rawName.contains("sub", true)) continue
                val subId = d.optString("subjectId").ifBlank { fallbackSubId }.trim()
                val dp = d.optString("detailPath").ifBlank { fallbackPath }.trim()
                val code = d.optString("lanCode").trim().lowercase(Locale.US)
                val lang = when {
                    code == "ta" || code == "tam" || rawName.contains("tamil", true) -> "Tamil"
                    code == "en" || code == "eng" || rawName.contains("english", true) -> "English"
                    code == "hi" || code == "hin" || rawName.contains("hindi", true) -> "Hindi"
                    code == "te" || code == "tel" || rawName.contains("telugu", true) -> "Telugu"
                    code == "ml" || code == "mal" || rawName.contains("malayalam", true) -> "Malayalam"
                    code == "kn" || code == "kan" || rawName.contains("kannada", true) -> "Kannada"
                    rawName.isNotBlank() -> rawName.replace(Regex("""\bdub\b""", RegexOption.IGNORE_CASE), "").trim()
                    else -> code.uppercase(Locale.US).ifBlank { "Original" }
                }
                if (seenLang.add(lang.lowercase(Locale.US))) {
                    out.add(NetMirrorDub(lang, code.ifBlank { "ta" }, subId, dp, d.optBoolean("original", false)))
                }
            }
        }
        if (out.isEmpty()) {
            out.add(NetMirrorDub(if (title.contains("tamil", true)) "Tamil" else "Original", "ta", fallbackSubId, fallbackPath, true))
        }
        return out.sortedByDescending { if (it.language == "Tamil") 100 else if (it.isOriginal) 10 else 0 }
    }

    private fun buildNetMirrorDownloadInfoUrl(
        subjectId: String,
        detailPath: String,
        typeNum: Int,
        season: Int,
        episode: Int,
        preferredQuality: String? = null
    ): String {
        val sb = StringBuilder("$NETMIRROR_ORIGIN/api/download-info?")
        sb.append("subjectId=").append(URLEncoder.encode(subjectId, "UTF-8"))
        sb.append("&dp=").append(URLEncoder.encode(detailPath, "UTF-8"))
        sb.append("&se=").append(season)
        sb.append("&ep=").append(episode)
        sb.append("&type=").append(typeNum)
        if (!preferredQuality.isNullOrBlank()) {
            sb.append("&q=").append(URLEncoder.encode(preferredQuality, "UTF-8"))
        }
        return sb.toString()
    }

    private fun findNetMirrorMovieStreams(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        season: Int,
        episode: Int
    ): List<JSONObject> {
        val detail = resolveNetMirrorDetailForQuery(rawId, titleHint, isSeries) ?: return emptyList()
        val subId = detail.optString("subjectId")
        val detailPath = detail.optString("detailPath")
        val title = detail.optString("title", titleHint)
        val typeNum = if (isSeries || detail.optInt("subjectType", 1) == 2) 2 else 1
        val dubs = extractQualifiedNetMirrorDubs(detail.optJSONArray("dubs"), subId, detailPath, title)
        val primary = dubs.first()
        val se = if (typeNum == 2) season else 0
        val ep = if (typeNum == 2) episode else 0

        val dlInfoUrl = buildNetMirrorDownloadInfoUrl(primary.subjectId, primary.detailPath, typeNum, se, ep)
        val rawDl = runCatching {
            NetClient.fetchJson(dlInfoUrl, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7_500L)
        }.getOrNull() ?: return emptyList()

        val root = runCatching { JSONObject(rawDl) }.getOrNull() ?: return emptyList()
        val qualitiesArr = root.optJSONArray("qualities")
            ?: root.optJSONObject("data")?.optJSONArray("downloads")
            ?: return emptyList()

        val audioOptions = JSONArray()
        for (d in dubs) {
            audioOptions.put(JSONObject().apply {
                put("language", d.language)
                put("lanCode", d.lanCode)
                put("subjectId", d.subjectId)
                put("detailPath", d.detailPath)
                put("isOriginal", d.isOriginal)
                put("downloadInfoUrl", buildNetMirrorDownloadInfoUrl(d.subjectId, d.detailPath, typeNum, se, ep))
            })
        }
        val audioLabel = if (dubs.size > 1) {
            dubs.take(3).joinToString(" + ") { it.language } + if (dubs.size > 3) " +${dubs.size - 3} more" else ""
        } else {
            primary.language
        }
        val langs = dubs.map { it.language }
        val isTamil = dubs.any { it.language.equals("Tamil", true) }

        val out = ArrayList<JSONObject>()
        for (i in 0 until qualitiesArr.length()) {
            val entry = qualitiesArr.optJSONObject(i) ?: continue
            val resNum = entry.optInt("res", entry.optInt("resolution", 720))
            val qLabel = when {
                resNum >= 2160 -> "4K"
                resNum >= 1440 -> "1440p"
                resNum >= 1080 -> "1080p"
                resNum >= 720 -> "720p"
                resNum > 0 -> "${resNum}p"
                else -> "HD"
            }
            val direct = entry.optString("url").trim()
            if (!NetClient.isSafePublicHttpUrl(direct)) continue
            val sizeBytes = entry.optLong("size", 0L)
            val sizeLabel = formatByteSize(sizeBytes)
            val fn = "${cleanTitleForSearch(title)}_$qLabel.mp4"
            val token = registerDirectSession(direct, NETMIRROR_REFERER, NetClient.chromeUserAgent(direct), null, NETMIRROR_CA_ORIGIN, fn)
            val stObj = makeStreamObj(
                id = "nm_direct_${primary.subjectId}_${se}_${ep}_${qLabel.lowercase(Locale.US)}",
                title = "$title ($qLabel)",
                providerName = "NetMirror Direct",
                sourceAddon = "NetMirror Direct",
                qualityLabel = qLabel,
                audioLabel = audioLabel,
                audioLanguages = langs,
                directUrl = "/api/movies/direct-stream/$token",
                pendingResolveUrl = buildNetMirrorDownloadInfoUrl(primary.subjectId, primary.detailPath, typeNum, se, ep, qLabel),
                referer = NETMIRROR_REFERER,
                directStreamToken = token,
                fallbackOpenUrl = "$NETMIRROR_ORIGIN/watch/$detailPath?dp=${URLEncoder.encode(detailPath, "UTF-8")}",
                isTamilOrDual = isTamil,
                sizeLabel = sizeLabel,
                fastPlayScore = when (qLabel) {
                    "1080p" -> 9950
                    "720p" -> 9650
                    "4K" -> 9400
                    else -> 9200
                }
            )
            stObj.put("audioTrackOptions", audioOptions)
            stObj.put("filename", fn)
            out.add(stObj)
        }
        return out
    }

    // ==================== MOVIESDA ====================

    private fun fetchMoviesdaSeriesCatalog(): List<JSONObject> {
        val html = runCatching {
            NetClient.fetchText("$MOVIESDA_BASE/tamil-web-series-download/", referer = MOVIESDA_BASE, timeoutMs = 8_000L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([^<]{3,90})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in rx.findAll(html)) {
            val url = resolveUrl(MOVIESDA_BASE, m.groupValues[1]) ?: continue
            if (!url.contains("moviesda", true)) continue
            val title = stripHtmlTags(m.groupValues[2]).trim()
            if (title.length < 3 || !seen.add(url)) continue
            val lower = title.lowercase(Locale.US)
            if (lower.contains("home") || lower.contains("disclaimer") || lower.contains("moviesda") || lower.contains("dmca") || lower.contains("privacy")) continue
            val slug = url.trimEnd('/').substringAfterLast('/')
            if (slug.isBlank() || slug.contains("web-series-download", true)) continue
            out.add(JSONObject().apply {
                put("id", "mda:$slug")
                put("topicUrl", url)
                put("name", cleanMovieTitle(title))
                put("catalogSource", "Moviesda")
                put("qualityBadge", "720p")
                put("audioBadge", "Tamil")
                put("hasTamilAudio", true)
                put("isSeries", true)
            })
            if (out.size >= 24) break
        }
        return out
    }

    private fun searchMoviesdaSeries(query: String): List<JSONObject> {
        val qNorm = normalizeMatch(query)
        if (qNorm.length < 2) return emptyList()
        return fetchMoviesdaSeriesCatalog().filter { normalizeMatch(it.optString("name")).contains(qNorm) }
    }

    private fun findMoviesdaStreams(rawId: String, titleHint: String, isSeries: Boolean): List<JSONObject> {
        val slug = if (rawId.startsWith("mda:")) rawId.removePrefix("mda:") else {
            searchMoviesdaSeries(titleHint).firstOrNull()?.optString("id")?.removePrefix("mda:").orEmpty()
        }
        if (slug.isEmpty()) return emptyList()
        val pageUrl = "$MOVIESDA_BASE/$slug/"
        val html = runCatching {
            NetClient.fetchText(pageUrl, referer = MOVIESDA_BASE, timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([^<]{3,100})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        var idx = 1
        for (m in rx.findAll(html)) {
            val href = resolveUrl(pageUrl, m.groupValues[1]) ?: continue
            val label = stripHtmlTags(m.groupValues[2]).trim()
            if (label.length < 3 || !seen.add(href)) continue
            if (!href.contains(slug, true) && !href.contains("download", true) && !label.contains("1080p", true) && !label.contains("720p", true) && !label.contains("epi", true)) continue
            if (label.contains("trailer", true) || label.contains("sample", true) || label.contains("home", true)) continue
            val q = QUALITY_RX.find("$label $href")?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "720p"
            out.add(makeStreamObj(
                id = "mda_st_${slug}_${idx++}",
                title = label,
                providerName = "Moviesda Direct",
                sourceAddon = "Moviesda Direct",
                qualityLabel = q,
                audioLabel = "Tamil",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = href,
                needsResolve = true,
                referer = pageUrl,
                fallbackOpenUrl = href,
                fastPlayScore = if (q == "1080P") 8250 else 7800
            ))
            if (out.size >= (if (isSeries) 16 else 8)) break
        }
        return out
    }

    private fun fetchMoviesdaEpisodes(rawId: String, titleHint: String): List<JSONObject> {
        val streams = findMoviesdaStreams(rawId, titleHint, true)
        val out = ArrayList<JSONObject>()
        for ((idx, st) in streams.withIndex()) {
            val label = st.optString("title")
            out.add(JSONObject().apply {
                put("id", "mda_ep_${idx + 1}")
                put("season", 1)
                put("episode", idx + 1)
                put("label", label)
                put("episodeTitle", label)
                put("qualityLabel", st.optString("qualityLabel", "720p"))
                put("audioLabel", "Tamil")
                put("audioLanguages", JSONArray().put("Tamil"))
                put("infoHash", "")
                put("filename", "${cleanMovieTitle(label)}.mp4")
                put("resolveOnPlay", true)
                put("stream", st)
            })
        }
        return out
    }

    // ==================== ISAIDUB ====================

    private fun discoverIsaiDubMirror(): String {
        cachedIsaiDubMirror?.let { (origin, ts) ->
            if (System.currentTimeMillis() - ts < 30 * 60_000L) return origin
        }
        val html = runCatching {
            NetClient.fetchText(ISAIDUB_ENTRY, referer = ISAIDUB_ENTRY, timeoutMs = 5_000L, allowWebViewCfBypass = false)
        }.getOrNull().orEmpty()
        val found = Regex("""https?://(?:www\.)?(?:isaiidub|isaidub)[a-z0-9-]*\.[a-z]{2,8}""", RegexOption.IGNORE_CASE)
            .findAll(html)
            .map { it.value.trimEnd('/') }
            .firstOrNull { !it.contains("isaiidub.net", true) }
        val resolved = found ?: ISAIDUB_DEFAULT_MIRROR
        cachedIsaiDubMirror = resolved to System.currentTimeMillis()
        return resolved
    }

    private fun fetchIsaiDubLatest(): List<JSONObject> {
        val mirror = discoverIsaiDubMirror()
        val html = runCatching {
            NetClient.fetchText("$mirror/recent-updates/", referer = "$mirror/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: runCatching {
            NetClient.fetchText(ISAIDUB_ENTRY, referer = ISAIDUB_ENTRY, timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()

        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([^<]{4,90})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in rx.findAll(html)) {
            val href = resolveUrl(mirror, m.groupValues[1]) ?: continue
            if (!href.contains("isaidub", true) && !href.contains("isaiidub", true)) continue
            val title = stripHtmlTags(m.groupValues[2]).trim()
            if (title.length < 4 || !seen.add(href)) continue
            val lower = title.lowercase(Locale.US)
            if (lower.contains("home") || lower.contains("disclaimer") || lower.contains("dmca") || (lower.contains("tamil dubbed") && title.length < 24)) continue
            val isSeries = lower.contains("series") || lower.contains("season")
            val encId = URLEncoder.encode(href, "UTF-8")
            out.add(JSONObject().apply {
                put("id", "idb:$encId")
                put("topicUrl", href)
                put("name", cleanMovieTitle(title))
                put("catalogSource", "isaiDub")
                put("qualityBadge", "720p")
                put("audioBadge", "Tamil Dubbed")
                put("hasTamilAudio", true)
                put("isSeries", isSeries)
            })
            if (out.size >= 24) break
        }
        return out
    }

    private fun searchIsaiDubCatalog(query: String): List<JSONObject> {
        val qNorm = normalizeMatch(query)
        if (qNorm.length < 2) return emptyList()
        return fetchIsaiDubLatest().filter { normalizeMatch(it.optString("name")).contains(qNorm) }
    }

    private fun findIsaiDubStreams(rawId: String, titleHint: String, yearHint: String, isSeries: Boolean): List<JSONObject> {
        val mirror = discoverIsaiDubMirror()
        val pageUrl = if (rawId.startsWith("idb:")) {
            runCatching { URLDecoder.decode(rawId.removePrefix("idb:"), "UTF-8") }.getOrDefault("")
        } else {
            searchIsaiDubCatalog(titleHint).firstOrNull()?.optString("topicUrl").orEmpty().ifBlank {
                val slug = cleanTitleForSearch(titleHint).lowercase(Locale.US).replace(Regex("""\s+"""), "-")
                val yr = if (yearHint.matches(Regex("""\d{4}"""))) "-$yearHint" else ""
                "$mirror/$slug$yr-tamil-dubbed-movie/"
            }
        }
        if (!NetClient.isSafePublicHttpUrl(pageUrl)) return emptyList()
        val html = runCatching { NetClient.fetchText(pageUrl, referer = "$mirror/", timeoutMs = 7_500L, allowWebViewCfBypass = false) }.getOrNull()
            ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([^<]{3,90})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        var idx = 1
        for (m in rx.findAll(html)) {
            val href = resolveUrl(pageUrl, m.groupValues[1]) ?: continue
            val lbl = stripHtmlTags(m.groupValues[2]).trim()
            if (!NetClient.isSafePublicHttpUrl(href) || !seen.add(href)) continue
            val combined = "$lbl $href".lowercase(Locale.US)
            if (!combined.contains("1080p") && !combined.contains("720p") && !combined.contains("480p") && !combined.contains("/download/") && !combined.contains("hd")) continue
            if (combined.contains("home") || combined.contains("disclaimer") || combined.contains("trailer")) continue
            val q = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "720p"
            out.add(makeStreamObj(
                id = "idb_st_${idx++}",
                title = lbl,
                providerName = "isaiDub Direct",
                sourceAddon = "isaiDub Direct",
                qualityLabel = q,
                audioLabel = "Tamil Dubbed",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = href,
                needsResolve = true,
                referer = pageUrl,
                fallbackOpenUrl = href,
                fastPlayScore = if (q == "1080P") 8200 else 7600
            ))
            if (out.size >= (if (isSeries) 16 else 8)) break
        }
        return out
    }

    private fun fetchIsaiDubEpisodes(rawId: String, titleHint: String): List<JSONObject> {
        val streams = findIsaiDubStreams(rawId, titleHint, "", true)
        val out = ArrayList<JSONObject>()
        for ((idx, st) in streams.withIndex()) {
            out.add(JSONObject().apply {
                put("id", "idb_ep_${idx + 1}")
                put("season", 1)
                put("episode", idx + 1)
                put("label", st.optString("title"))
                put("episodeTitle", st.optString("title"))
                put("qualityLabel", st.optString("qualityLabel"))
                put("audioLabel", "Tamil Dubbed")
                put("audioLanguages", JSONArray().put("Tamil"))
                put("infoHash", "")
                put("filename", "Episode_${idx + 1}.mp4")
                put("resolveOnPlay", true)
                put("stream", st)
            })
        }
        return out
    }

    // ==================== DIRECT LINK UNWRAPPER ====================

    private fun resolveDirectLinkChain(rawUrl: String, referer: String?, quality: String?): JSONObject {
        val hops = JSONArray().put(rawUrl)

        // 1. NetMirror real API (/api/download-info -> { qualities: [...] }) AND legacy aoneroom format
        if (rawUrl.contains("netmirror.movie", true) || rawUrl.contains("aoneroom.com", true)) {
            val json = runCatching { NetClient.fetchJson(rawUrl, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 8_500L) }.getOrNull()
            val root = runCatching { JSONObject(json ?: "{}") }.getOrNull()
            val arr = root?.optJSONArray("qualities")
                ?: root?.optJSONObject("data")?.optJSONArray("downloads")
            if (arr != null && arr.length() > 0) {
                var pickedUrl = ""
                var pickedSize = 0L
                val desiredRes = quality?.let { Regex("""\d{3,4}""").find(it)?.value?.toIntOrNull() }
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val u = o.optString("url").trim()
                    if (!NetClient.isSafePublicHttpUrl(u)) continue
                    val res = o.optInt("res", o.optInt("resolution", 0))
                    if (pickedUrl.isBlank()) {
                        pickedUrl = u
                        pickedSize = o.optLong("size", 0L)
                    }
                    if (desiredRes != null && res == desiredRes) {
                        pickedUrl = u
                        pickedSize = o.optLong("size", 0L)
                        break
                    }
                }
                if (NetClient.isSafePublicHttpUrl(pickedUrl)) {
                    hops.put(pickedUrl)
                    val fn = "netmirror_movie.mp4"
                    val token = registerDirectSession(pickedUrl, NETMIRROR_REFERER, NetClient.chromeUserAgent(pickedUrl), null, NETMIRROR_CA_ORIGIN, fn)
                    val playPath = "/api/movies/direct-stream/$token"
                    return JSONObject().apply {
                        put("ok", true)
                        put("token", token)
                        put("streamUrl", playPath)
                        put("playUrl", playPath)
                        put("directStreamUrl", playPath)
                        put("resolvedUrl", pickedUrl)
                        put("filename", fn)
                        formatByteSize(pickedSize)?.let { put("sizeLabel", it) }
                        put("usedGDrive", false)
                        put("needsRemux", false)
                        put("hops", hops)
                    }
                }
            }
        }

        // 2. Google Drive direct download link
        if (rawUrl.contains("drive.google.com", true) || rawUrl.contains("drive.usercontent.google.com", true)) {
            val gdId = Regex("""(?:/d/|id=)([A-Za-z0-9_-]{18,64})""").find(rawUrl)?.groupValues?.getOrNull(1)
            if (gdId != null) {
                val gdDirect = "https://drive.usercontent.google.com/download?id=$gdId&export=download&confirm=t"
                hops.put(gdDirect)
                val fn = "movie_$gdId.mkv"
                val token = registerDirectSession(gdDirect, rawUrl, NetClient.chromeUserAgent(gdDirect), null, null, fn)
                val playPath = "/api/movies/direct-stream/$token"
                return JSONObject().apply {
                    put("ok", true)
                    put("token", token)
                    put("streamUrl", playPath)
                    put("playUrl", playPath)
                    put("directStreamUrl", playPath)
                    put("resolvedUrl", gdDirect)
                    put("filename", fn)
                    put("usedGDrive", true)
                    put("needsRemux", false)
                    put("hops", hops)
                }
            }
        }

        // 3. Pixeldrain direct file URL
        if (rawUrl.contains("pixeldrain.com/u/", true) || rawUrl.contains("pixeldrain.dev/u/", true)) {
            val host = if (rawUrl.contains("pixeldrain.dev", true)) "pixeldrain.dev" else "pixeldrain.com"
            val pid = rawUrl.substringAfter("/u/").substringBefore('?').substringBefore('/')
            val direct = "https://$host/api/file/$pid?download"
            hops.put(direct)
            val fn = "movie_$pid.mkv"
            val token = registerDirectSession(direct, rawUrl, NetClient.chromeUserAgent(direct), null, null, fn)
            val playPath = "/api/movies/direct-stream/$token"
            return JSONObject().apply {
                put("ok", true)
                put("token", token)
                put("streamUrl", playPath)
                put("playUrl", playPath)
                put("directStreamUrl", playPath)
                put("resolvedUrl", direct)
                put("filename", fn)
                put("usedGDrive", false)
                put("needsRemux", false)
                put("hops", hops)
            }
        }

        // 4. Direct media URL already ending in video extension
        if (Regex("""\.(mp4|mkv|m4v|webm|mov|m3u8|mpd)(\?|$)""", RegexOption.IGNORE_CASE).containsMatchIn(rawUrl)) {
            val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(null, rawUrl, null)
            val token = registerDirectSession(rawUrl, referer, NetClient.chromeUserAgent(rawUrl), null, null, fn)
            val playPath = "/api/movies/direct-stream/$token"
            return JSONObject().apply {
                put("ok", true)
                put("token", token)
                put("streamUrl", playPath)
                put("playUrl", playPath)
                put("directStreamUrl", playPath)
                put("resolvedUrl", rawUrl)
                put("filename", fn)
                put("usedGDrive", false)
                put("needsRemux", fn.endsWith(".mkv", true))
                put("hops", hops)
            }
        }

        // 5. Generic multi-hop HTML video/download link unwrapper (Moviesda / isaiDub / file hosts)
        var current = rawUrl
        var prevRef = referer
        for (hop in 0 until 6) {
            var shouldStop = false
            try {
                NetClient.openCall(current, referer = prevRef, timeoutMs = 10_000L).use { resp ->
                    val finalUrl = resp.request.url.toString()
                    val ct = (resp.header("Content-Type") ?: "").lowercase(Locale.US)
                    if (ct.startsWith("video/") || ct.contains("octet-stream") || ct.contains("matroska")) {
                        val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(resp.header("Content-Disposition"), finalUrl, ct)
                        val token = registerDirectSession(finalUrl, prevRef, NetClient.chromeUserAgent(finalUrl), null, null, fn)
                        val playPath = "/api/movies/direct-stream/$token"
                        hops.put(finalUrl)
                        return JSONObject().apply {
                            put("ok", true)
                            put("token", token)
                            put("streamUrl", playPath)
                            put("playUrl", playPath)
                            put("directStreamUrl", playPath)
                            put("resolvedUrl", finalUrl)
                            put("filename", fn)
                            put("usedGDrive", finalUrl.contains("drive.usercontent.google.com", true))
                            put("needsRemux", fn.endsWith(".mkv", true))
                            put("hops", hops)
                        }
                    }
                    val html = resp.body?.string().orEmpty()
                    val nextMedia = Regex("""https?://[^\s"'<>\\]+\.(?:mp4|mkv|m4v|webm)(?:\?[^\s"'<>\\]*)?""", RegexOption.IGNORE_CASE)
                        .find(html)?.value?.replace("&amp;", "&")
                    if (!nextMedia.isNullOrBlank() && NetClient.isSafePublicHttpUrl(nextMedia)) {
                        val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(null, nextMedia, null)
                        val token = registerDirectSession(nextMedia, finalUrl, NetClient.chromeUserAgent(nextMedia), null, null, fn)
                        val playPath = "/api/movies/direct-stream/$token"
                        hops.put(nextMedia)
                        return JSONObject().apply {
                            put("ok", true)
                            put("token", token)
                            put("streamUrl", playPath)
                            put("playUrl", playPath)
                            put("directStreamUrl", playPath)
                            put("resolvedUrl", nextMedia)
                            put("filename", fn)
                            put("usedGDrive", false)
                            put("needsRemux", fn.endsWith(".mkv", true))
                            put("hops", hops)
                        }
                    }
                    val nextLinkRaw = Regex("""href=["']([^"']*(?:download|dls|file|server|mp4|mkv|drive\.google|pixeldrain)[^"']*)["']""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.getOrNull(1)?.replace("&amp;", "&")
                    val nextLink = nextLinkRaw?.let { resolveUrl(finalUrl, it) }
                    if (!nextLink.isNullOrBlank() && nextLink != current && NetClient.isSafePublicHttpUrl(nextLink)) {
                        prevRef = finalUrl
                        current = nextLink
                        hops.put(current)
                    } else {
                        shouldStop = true
                    }
                }
            } catch (_: Throwable) {
                shouldStop = true
            }
            if (shouldStop) break
        }

        return JSONObject().apply {
            put("ok", false)
            put("usedGDrive", false)
            put("needsRemux", false)
            put("fallbackOpenUrl", rawUrl)
            put("hops", hops)
            put("error", "Could not resolve direct video URL from this host.")
        }
    }

    private fun registerDirectSession(
        url: String,
        referer: String?,
        userAgent: String?,
        cookie: String?,
        origin: String?,
        filename: String
    ): String {
        val token = UUID.randomUUID().toString().replace("-", "").take(20)
        directSessions[token] = DirectStreamSession(url, referer, userAgent, cookie, origin, filename)
        return token
    }

    // ==================== CINEMETA / STREMIO ====================

    private fun resolveImdbIdFromCinemeta(cleanTitle: String, isSeries: Boolean, year: String?): String? {
        if (cleanTitle.length < 2) return null
        val type = if (isSeries) "series" else "movie"
        val raw = runCatching {
            NetClient.fetchJson("$CINEMETA_BASE/catalog/$type/top/search=${URLEncoder.encode(cleanTitle, "UTF-8")}.json", timeoutMs = 4_500L)
        }.getOrNull() ?: return null
        val metas = runCatching { JSONObject(raw).optJSONArray("metas") }.getOrNull() ?: return null
        val targetAlpha = normalizeMatch(cleanTitle)
        var bestId: String? = null
        var bestScore = -1
        for (i in 0 until minOf(metas.length(), 8)) {
            val m = metas.optJSONObject(i) ?: continue
            val imdb = m.optString("imdb_id").ifBlank { m.optString("id") }.trim()
            if (!imdb.startsWith("tt")) continue
            val candAlpha = normalizeMatch(m.optString("name"))
            if (candAlpha.isEmpty()) continue
            var score = when {
                candAlpha == targetAlpha -> 50
                candAlpha.contains(targetAlpha) || targetAlpha.contains(candAlpha) -> 25
                else -> continue
            }
            val rel = "${m.optString("releaseInfo")} ${m.optString("year")}"
            if (!year.isNullOrBlank() && year.matches(Regex("""\d{4}"""))) {
                if (rel.contains(year)) score += 20
                else if (Regex("""\d{4}""").containsMatchIn(rel)) score -= 10
            }
            if (score > bestScore) {
                bestScore = score
                bestId = imdb
            }
        }
        return if (bestScore >= 25) bestId else null
    }

    private fun fetchStremioCatalog(url: String, sourceLabel: String, isSeries: Boolean): List<JSONObject> {
        val raw = runCatching { NetClient.fetchJson(url, timeoutMs = 6500L) }.getOrNull() ?: return emptyList()
        val metas = runCatching { JSONObject(raw).optJSONArray("metas") }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        for (i in 0 until minOf(metas.length(), 30)) {
            val m = metas.optJSONObject(i) ?: continue
            val id = m.optString("id")
            val name = m.optString("name")
            if (id.isBlank() || name.isBlank()) continue
            out.add(JSONObject().apply {
                put("id", id)
                if (id.startsWith("tt")) put("imdbId", id)
                put("name", name)
                if (m.has("poster")) put("posterUrl", m.optString("poster"))
                if (m.has("background")) put("backgroundUrl", m.optString("background"))
                if (m.has("releaseInfo")) put("releaseYear", m.optString("releaseInfo"))
                if (m.has("description")) put("description", m.optString("description"))
                put("catalogSource", sourceLabel)
                put("qualityBadge", "1080p")
                put("audioBadge", "Tamil")
                put("hasTamilAudio", true)
                put("isSeries", isSeries || m.optString("type") == "series")
            })
        }
        return out
    }

    private fun fetchStremioStreams(url: String, addon: String): List<JSONObject> {
        val raw = runCatching { NetClient.fetchJson(url, timeoutMs = 5_000L) }.getOrNull() ?: return emptyList()
        val arr = runCatching { JSONObject(raw).optJSONArray("streams") }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        for (i in 0 until minOf(arr.length(), 30)) {
            val st = arr.optJSONObject(i) ?: continue
            val hash = st.optString("infoHash").trim().lowercase(Locale.US)
            val directUrl = st.optString("url").trim()
            if (hash.isBlank() && directUrl.isBlank()) continue
            val title = st.optString("title").ifBlank { st.optString("name", addon) }
            val lower = title.lowercase(Locale.US)
            val q = QUALITY_RX.find(title)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
            val sz = SIZE_RX.find(title)?.groupValues?.getOrNull(1)
            val isTamilOrDual = lower.contains("tamil") || lower.contains("tam") || lower.contains("multi") || lower.contains("dual")
            val seeders = Regex("""👤\s*(\d+)""").find(title)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 12
            val obj = JSONObject().apply {
                put("id", "${addon.lowercase(Locale.US)}_$i")
                put("title", title)
                put("displayTitle", "$title [$addon]")
                put("sourceAddon", addon)
                put("providerName", addon)
                put("qualityLabel", q)
                put("qualityRank", qualityRank(q))
                put("audioLabel", inferAudioLabel(title))
                put("audioLanguages", JSONArray().put(if (isTamilOrDual) "Tamil" else "Original"))
                put("isTamilOrDual", isTamilOrDual)
                put("isPureTamil", isTamilOrDual && !lower.contains("dual") && !lower.contains("multi"))
                put("isMultiAudio", lower.contains("dual") || lower.contains("multi"))
                if (sz != null) put("sizeLabel", sz)
                put("seeders", seeders)
                if (hash.isNotBlank()) put("infoHash", hash)
                if (st.has("fileIdx")) put("fileIdx", st.optInt("fileIdx"))
                if (directUrl.isNotBlank()) put("directUrl", directUrl)
                put("sourcesTrackers", st.optJSONArray("sources") ?: JSONArray())
                put("fastPlayScore", (if (q == "1080P") 850 else 550) + minOf(250, seeders * 4))
            }
            out.add(obj)
        }
        return out
    }

    // ==================== TRAILERS (CINEMETA + STRICT YOUTUBE SEARCH) ====================

    private fun resolveTrailers(
        rawTitle: String,
        year: String,
        imdbId: String,
        isSeries: Boolean,
        hasTamilAudio: Boolean
    ): List<JSONObject> {
        val clean = cleanTitleForSearch(rawTitle).ifBlank { imdbId }
        val candidates = ArrayList<Pair<JSONObject, Boolean>>()
        val seenIds = HashSet<String>()

        fun addTrailer(ytId: String, title: String, duration: String?, type: String, isTamilTagged: Boolean) {
            val safeId = ytId.trim()
            if (!safeId.matches(Regex("""^[A-Za-z0-9_-]{11}$""")) || !seenIds.add(safeId)) return
            val obj = JSONObject().apply {
                put("id", safeId)
                put("ytId", safeId)
                put("title", decodeHtmlEntities(title))
                put("thumbnailUrl", "https://i.ytimg.com/vi/$safeId/hqdefault.jpg")
                if (!duration.isNullOrBlank()) put("duration", duration)
                put("type", type)
                put("embedUrl", "https://www.youtube.com/embed/$safeId?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1")
                put("watchUrl", "https://www.youtube.com/watch?v=$safeId")
                put("quality", "1080p HD")
            }
            candidates.add(obj to isTamilTagged)
        }

        // Tier 1: Official Cinemeta curated trailers (zero YouTube scraping required!)
        runCatching {
            val targetImdb = imdbId.takeIf { it.startsWith("tt") }
                ?: resolveImdbIdFromCinemeta(clean, isSeries, year)
            if (!targetImdb.isNullOrBlank()) {
                val type = if (isSeries) "series" else "movie"
                val raw = NetClient.fetchJson("$CINEMETA_BASE/meta/$type/${URLEncoder.encode(targetImdb, "UTF-8")}.json", timeoutMs = 5_000L)
                val meta = JSONObject(raw).optJSONObject("meta")
                if (meta != null) {
                    val baseName = meta.optString("name", clean)
                    val isTaOrig = meta.optString("language").contains("tamil", true)
                    val ts = meta.optJSONArray("trailerStreams")
                    if (ts != null) {
                        for (i in 0 until ts.length()) {
                            val o = ts.optJSONObject(i) ?: continue
                            val ytId = o.optString("ytId").trim()
                            val lbl = o.optString("title").ifBlank { "$baseName — Official Trailer" }
                            addTrailer(ytId, lbl, null, "Trailer", isTaOrig || TAMIL_SIGNAL_RX.containsMatchIn(lbl))
                        }
                    }
                    val trs = meta.optJSONArray("trailers")
                    if (trs != null) {
                        for (i in 0 until trs.length()) {
                            val o = trs.optJSONObject(i) ?: continue
                            val src = o.optString("source").trim()
                            val t = o.optString("type").ifBlank { "Trailer" }
                            val lbl = "$baseName — Official $t"
                            addTrailer(src, lbl, null, t, isTaOrig || TAMIL_SIGNAL_RX.containsMatchIn(lbl))
                        }
                    }
                }
            }
        }

        // Tier 2: Strict YouTube search parsing ytInitialData videoRenderer items
        val tamilCount = candidates.count { it.second }
        if ((hasTamilAudio && tamilCount < 2) || candidates.isEmpty()) {
            val yr = if (year.matches(Regex("""\d{4}"""))) year else ""
            val query = listOf(clean, yr, if (isSeries) "series" else "", "official trailer", if (hasTamilAudio) "tamil" else "")
                .filter { it.isNotBlank() }
                .joinToString(" ")
            val html = runCatching {
                NetClient.fetchText(
                    "https://www.youtube.com/results?search_query=${URLEncoder.encode(query, "UTF-8")}",
                    timeoutMs = 6_000L,
                    allowWebViewCfBypass = false
                )
            }.getOrNull().orEmpty()

            val ytScored = parseYouTubeSearchResults(html, clean, yr, hasTamilAudio)
            for ((obj, isTa) in ytScored) {
                val ytId = obj.optString("ytId")
                if (seenIds.add(ytId)) {
                    candidates.add(obj to isTa)
                }
            }
        }

        val finalList = if (hasTamilAudio && candidates.any { it.second }) {
            candidates.filter { it.second }
        } else {
            candidates
        }
        return finalList.take(6).map { it.first }
    }

    private fun parseYouTubeSearchResults(
        html: String,
        cleanTitle: String,
        year: String,
        requireTamil: Boolean
    ): List<Pair<JSONObject, Boolean>> {
        val scored = ArrayList<Triple<JSONObject, Boolean, Int>>()
        val jsonStr = Regex("""var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*</script>""").find(html)?.groupValues?.getOrNull(1)
        if (!jsonStr.isNullOrBlank()) {
            runCatching {
                val root = JSONObject(jsonStr)
                val renderers = ArrayList<JSONObject>()
                collectVideoRenderers(root, renderers, 0)
                for (vr in renderers.take(25)) {
                    val vid = vr.optString("videoId").trim()
                    if (!vid.matches(Regex("""^[A-Za-z0-9_-]{11}$"""))) continue
                    val title = vr.optJSONObject("title")?.optJSONArray("runs")?.optJSONObject(0)?.optString("text")
                        ?: vr.optJSONObject("title")?.optString("simpleText").orEmpty()
                    if (title.isBlank()) continue
                    val channel = vr.optJSONObject("ownerText")?.optJSONArray("runs")?.optJSONObject(0)?.optString("text").orEmpty()
                    val durText = vr.optJSONObject("lengthText")?.optString("simpleText").orEmpty()
                    val durSec = parseDurationSeconds(durText)
                    if (durSec != null && (durSec < 20 || durSec > 280)) continue
                    if (!REQUIRED_PROMO_RX.containsMatchIn(title)) continue
                    if (NON_TRAILER_TITLE_RX.containsMatchIn(title)) continue
                    if (requireTamil && !title.contains("tamil", true) && OTHER_LANG_DUB_RX.containsMatchIn(title)) continue

                    val cleanNorm = normalizeMatch(cleanTitle)
                    val titleNorm = normalizeMatch(title)
                    if (cleanNorm.length >= 2 && !titleNorm.contains(cleanNorm)) {
                        val tokens = cleanTitle.lowercase(Locale.US).split(' ').filter { it.length >= 2 }
                        if (tokens.none { title.lowercase(Locale.US).contains(it) }) continue
                    }

                    val lower = title.lowercase(Locale.US)
                    var score = when {
                        lower.contains("official trailer") || lower.contains("theatrical trailer") -> 48
                        lower.contains("trailer") -> 34
                        lower.contains("official teaser") || lower.contains("teaser") -> 22
                        else -> 12
                    }
                    if (cleanNorm.length >= 2 && titleNorm.contains(cleanNorm)) score += 30
                    if (year.isNotBlank() && lower.contains(year)) score += 8
                    val isTa = TAMIL_SIGNAL_RX.containsMatchIn("$title $channel")
                    if (requireTamil && isTa) score += 28
                    val type = when {
                        lower.contains("glimpse") -> "Glimpse"
                        lower.contains("teaser") -> "Teaser"
                        lower.contains("promo") -> "Promo"
                        else -> "Trailer"
                    }
                    val obj = JSONObject().apply {
                        put("id", vid)
                        put("ytId", vid)
                        put("title", decodeHtmlEntities(title))
                        put("thumbnailUrl", "https://i.ytimg.com/vi/$vid/hqdefault.jpg")
                        if (durText.isNotBlank()) put("duration", durText)
                        put("type", type)
                        put("embedUrl", "https://www.youtube.com/embed/$vid?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1")
                        put("watchUrl", "https://www.youtube.com/watch?v=$vid")
                        put("quality", "1080p HD")
                    }
                    scored.add(Triple(obj, isTa, score))
                }
            }
        }

        // Last-resort fallback only if ytInitialData yielded nothing
        if (scored.isEmpty()) {
            val seen = HashSet<String>()
            for (m in YT_VIDEO_RX.findAll(html)) {
                val ytId = m.groupValues[1]
                if (!seen.add(ytId)) continue
                val obj = JSONObject().apply {
                    put("id", ytId)
                    put("ytId", ytId)
                    put("title", "$cleanTitle Official Trailer")
                    put("thumbnailUrl", "https://i.ytimg.com/vi/$ytId/hqdefault.jpg")
                    put("type", "Trailer")
                    put("embedUrl", "https://www.youtube.com/embed/$ytId?autoplay=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1")
                    put("watchUrl", "https://www.youtube.com/watch?v=$ytId")
                    put("quality", "HD")
                }
                scored.add(Triple(obj, false, 1))
                if (scored.size >= 4) break
            }
        }

        return scored.sortedByDescending { it.third }.map { it.first to it.second }
    }

    private fun collectVideoRenderers(node: Any?, out: MutableList<JSONObject>, depth: Int) {
        if (node == null || depth > 14 || out.size >= 30) return
        when (node) {
            is JSONObject -> {
                val vr = node.optJSONObject("videoRenderer")
                if (vr != null) {
                    out.add(vr)
                }
                val keys = node.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k == "videoRenderer") continue
                    collectVideoRenderers(node.opt(k), out, depth + 1)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    collectVideoRenderers(node.opt(i), out, depth + 1)
                }
            }
        }
    }

    private fun parseDurationSeconds(durText: String): Int? {
        if (durText.isBlank()) return null
        val parts = durText.trim().split(':').map { it.toIntOrNull() ?: return null }
        return when (parts.size) {
            2 -> parts[0] * 60 + parts[1]
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            else -> null
        }
    }

    // ==================== HELPERS ====================

    private fun resolveUrl(baseUrl: String, relativeOrAbs: String): String? {
        val raw = relativeOrAbs.trim().replace("&amp;", "&")
        if (raw.isBlank() || raw.startsWith("#") || raw.startsWith("javascript:", true)) return null
        return try {
            val resolved = URI(baseUrl).resolve(raw).toString()
            if (NetClient.isSafePublicHttpUrl(resolved)) resolved else null
        } catch (_: Throwable) {
            null
        }
    }

    private fun makeSection(id: String, title: String, subtitle: String, sourceTag: String, movies: List<JSONObject>): JSONObject {
        return JSONObject().apply {
            put("id", id)
            put("title", title)
            put("subtitle", subtitle)
            put("sourceTag", sourceTag)
            put("movies", toJsonArray(movies))
        }
    }

    private fun makeStreamObj(
        id: String,
        title: String,
        providerName: String,
        sourceAddon: String,
        qualityLabel: String,
        audioLabel: String,
        audioLanguages: List<String>,
        directUrl: String? = null,
        pendingResolveUrl: String? = null,
        needsResolve: Boolean = false,
        referer: String? = null,
        directStreamToken: String? = null,
        fallbackOpenUrl: String? = null,
        isGoogleDrive: Boolean = false,
        isTamilOrDual: Boolean = true,
        sizeLabel: String? = null,
        fastPlayScore: Int = 5000
    ): JSONObject {
        val langs = JSONArray()
        for (l in audioLanguages) langs.put(l)
        return JSONObject().apply {
            put("id", id)
            put("title", title)
            put("displayTitle", "$title [$providerName]")
            put("sourceAddon", sourceAddon)
            put("providerName", providerName)
            put("qualityLabel", qualityLabel)
            put("qualityRank", qualityRank(qualityLabel))
            put("audioLabel", audioLabel)
            put("audioLanguages", langs)
            put("isTamilOrDual", isTamilOrDual)
            put("isPureTamil", isTamilOrDual && !audioLabel.contains("Multi", true) && !audioLabel.contains("Dual", true) && !audioLabel.contains("+"))
            put("isMultiAudio", audioLabel.contains("Multi", true) || audioLabel.contains("Dual", true) || audioLabel.contains("+"))
            if (!sizeLabel.isNullOrBlank()) put("sizeLabel", sizeLabel)
            put("seeders", 100)
            if (!directUrl.isNullOrBlank()) put("directUrl", directUrl)
            if (!pendingResolveUrl.isNullOrBlank()) put("pendingResolveUrl", pendingResolveUrl)
            if (needsResolve) put("needsResolve", true)
            if (isGoogleDrive) put("isGoogleDrive", true)
            if (!referer.isNullOrBlank()) put("referer", referer)
            if (!directStreamToken.isNullOrBlank()) put("directStreamToken", directStreamToken)
            if (!fallbackOpenUrl.isNullOrBlank()) put("fallbackOpenUrl", fallbackOpenUrl)
            put("sourcesTrackers", JSONArray())
            put("fastPlayScore", fastPlayScore)
            put("isFastRecommended", fastPlayScore >= 9000)
        }
    }

    private fun toJsonArray(items: List<JSONObject>): JSONArray {
        val arr = JSONArray()
        for (item in items) arr.put(item)
        return arr
    }

    private fun decodeHtmlEntities(raw: String): String {
        return raw
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&#x27;", "'")
            .replace("&apos;", "'")
            .replace("&nbsp;", " ")
    }

    private fun stripHtmlTags(raw: String): String =
        decodeHtmlEntities(raw.replace(Regex("""<[^>]+>"""), " ")).replace(Regex("""\s+"""), " ")

    private fun cleanMovieTitle(raw: String): String {
        var s = raw.replace(Regex("""^(?:www\.)?1tamilmv\.[a-z]{2,6}\s*[-–:]\s*""", RegexOption.IGNORE_CASE), "")
        s = s.split(Regex("""\s*(?:\(\d{4}\)|\[(?:1080p|720p|4K|WEB|HD|HDRip)|TRUE\s*WEB)""", RegexOption.IGNORE_CASE)).firstOrNull()?.trim() ?: s
        return s.take(90).ifBlank { raw.take(60) }
    }

    private fun cleanTitleForSearch(raw: String): String =
        cleanMovieTitle(raw).replace(Regex("""[^a-zA-Z0-9\s]"""), " ").replace(Regex("""\s+"""), " ").trim()

    private fun normalizeMatch(raw: String): String =
        raw.lowercase(Locale.US).replace(Regex("""[^a-z0-9]"""), "")

    private fun inferAudioLabel(txt: String): String {
        val lower = txt.lowercase(Locale.US)
        return when {
            lower.contains("multi") -> "Multi Audio (Tamil)"
            lower.contains("dual") -> "Dual Audio (Tamil)"
            lower.contains("tamil") || lower.contains("tam") -> "Tamil"
            else -> "Original"
        }
    }

    private fun formatByteSize(bytes: Long): String? {
        if (bytes <= 0L) return null
        val gb = bytes / (1024.0 * 1024.0 * 1024.0)
        if (gb >= 1.0) return String.format(Locale.US, "%.2f GB", gb)
        val mb = (bytes / (1024.0 * 1024.0)).toInt().coerceAtLeast(1)
        return "$mb MB"
    }

    private fun qualityRank(q: String): Int = when (q.uppercase(Locale.US)) {
        "4K", "2160P" -> 5
        "1440P" -> 4
        "1080P" -> 4
        "720P" -> 3
        "HD", "WEB-DL" -> 2
        else -> 1
    }

    private fun pad2(n: Int): String = if (n < 10) "0$n" else n.toString()
}
