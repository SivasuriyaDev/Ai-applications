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
        private const val AONEROOM_DOWNLOAD_API = "https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/download-info"
        private const val NETMIRROR_REFERER = "https://123movienow.cc/"
        private const val NETMIRROR_CA_ORIGIN = "https://123movienow.cc"

        private const val MOVIESDA_BASE = "https://moviesda37.com"
        private const val ISAIDUB_ENTRY = "https://www.isaiidub.net/"
        private const val ISAIDUB_DEFAULT_MIRROR = "https://isaidubmovies.com"

        private val YEAR_RX = Regex("""\b(19\d{2}|20\d{2})\b""")
        private val QUALITY_RX = Regex("""\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
        private val SIZE_RX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
        private val INFOHASH_RX = Regex("""\b([a-fA-F0-9]{40})\b""")
        private val YT_VIDEO_RX = Regex("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"")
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

    private val cache = DiskCache(context)
    private val pool = Executors.newCachedThreadPool()
    private val directSessions = ConcurrentHashMap<String, DirectStreamSession>()

    @Volatile
    private var activeTmvMirror: String = TAMILMV_MIRRORS.first()

    fun handleTamilMvLatest(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        if (!force) {
            cache.read("tamilmv_latest", 8 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }
        val payload = fetchTamilMvHomeBundle()
        val json = payload.toString()
        if ((payload.optJSONArray("sections")?.length() ?: 0) > 0) {
            cache.write("tamilmv_latest", json)
        }
        res.sendJson(200, json)
    }

    fun handleHome(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        if (!force) {
            cache.read("movies_home_v2", 10 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val sections = ArrayList<JSONObject>()
        val sourceNames = ArrayList<String>()

        val deadlineMs = System.currentTimeMillis() + 12_000L
        val tmvFuture = pool.submit(Callable<JSONObject> { fetchTamilMvHomeBundle() })
        val listTasks = listOf<Callable<List<JSONObject>>>(
            Callable { fetchNetMirrorHomeCards() },
            Callable { fetchMoviesdaSeriesCatalog() },
            Callable { fetchIsaiDubLatest() },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/movie/tamil_hdrip.json", "MediaFusion", false) },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/movie/tamil_dubbed.json", "MediaFusion", false) },
            Callable { fetchStremioCatalog("$MEDIAFUSION_BASE/catalog/series/tamil_series.json", "MediaFusion", true) }
        )

        val futures = pool.invokeAll(
            listTasks,
            12_000L,
            TimeUnit.MILLISECONDS
        )

        val remainingMs = (deadlineMs - System.currentTimeMillis()).coerceAtLeast(1_500L)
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
            cache.write("movies_home_v2", respJson)
        }
        res.sendJson(200, respJson)
    }

    fun handleSearch(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawQ = req.queryParam("q").orEmpty().trim()
        if (rawQ.length < 2) {
            res.sendJson(200, """{"metas":[],"fetchedAt":${System.currentTimeMillis()}}""")
            return
        }
        val cacheKey = "search_${rawQ.lowercase(Locale.US)}"
        cache.read(cacheKey, 6 * 60_000L)?.let {
            res.sendJson(200, it)
            return
        }

        val tmvTask = Callable<List<JSONObject>> { searchTamilMv(rawQ) }
        val nmTask = Callable<List<JSONObject>> { searchNetMirror(rawQ) }
        val mdaTask = Callable<List<JSONObject>> { searchMoviesdaSeries(rawQ) }
        val idbTask = Callable<List<JSONObject>> { searchIsaiDubCatalog(rawQ) }
        val cmMovieTask = Callable<List<JSONObject>> { fetchStremioCatalog("$CINEMETA_BASE/catalog/movie/top/search=${URLEncoder.encode(rawQ, "UTF-8")}.json", "Cinemeta", false) }
        val cmSeriesTask = Callable<List<JSONObject>> { fetchStremioCatalog("$CINEMETA_BASE/catalog/series/top/search=${URLEncoder.encode(rawQ, "UTF-8")}.json", "Cinemeta", true) }

        val futures = pool.invokeAll(
            listOf(tmvTask, nmTask, mdaTask, idbTask, cmMovieTask, cmSeriesTask),
            10_000L,
            TimeUnit.MILLISECONDS
        )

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
            if (id.startsWith("nm:")) score += 235
            if (id.startsWith("mda:")) score += 190
            if (id.startsWith("idb:")) score += 185
            if (m.optString("posterUrl").isNotBlank()) score += 40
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
        if (rawTitle.isEmpty() && imdbId.isEmpty()) {
            res.sendJson(400, """{"ok":false,"error":"Title or imdbId required"}""")
            return
        }

        val cacheKey = "trailer_${imdbId}_${rawTitle.lowercase(Locale.US)}_$year"
        cache.read(cacheKey, 24 * 60 * 60_000L)?.let {
            res.sendJson(200, it)
            return
        }

        val trailers = resolveTrailers(rawTitle, year, imdbId, isSeries)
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
        val isSeriesReq = req.queryParam("type")?.equals("series", true) == true
        val targetImdb = when {
            rawId.startsWith("tt") -> rawId
            imdbHint.startsWith("tt") -> imdbHint
            else -> ""
        }
        if (targetImdb.isEmpty()) {
            res.sendJson(200, """{"meta":null}""")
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
            val trailers = resolveTrailers(name, releaseYear, targetImdb, isSeriesReq)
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
            res.sendJson(200, JSONObject().put("meta", metaJson).toString())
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
        val tamilOnly = req.queryParam("tamilOnly") != "false"
        val force = req.queryParam("refresh") == "1"

        val cacheKey = "streams_${rawId}_${titleHint}_${season}_${episode}_$tamilOnly"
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

        val isSeries = mediaType == "series" || (season != null && episode != null) || rawId.startsWith("mda:") || rawId.startsWith("idb:")

        val tasks = ArrayList<Callable<List<JSONObject>>>()

        // 1. 1TamilMV topic scrape if tmv: ID or topicUrlHint present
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

        // 2. NetMirror direct streams
        if (rawId.startsWith("nm:") || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> { findNetMirrorMovieStreams(rawId, titleHint, yearHint, isSeries, season ?: 1, episode ?: 1) })
        }

        // 3. isaiDub direct streams (especially dubbed movies / series)
        if (rawId.startsWith("idb:") || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> { findIsaiDubStreams(rawId, titleHint, yearHint, isSeries) })
        }

        // 4. Stremio addons when IMDb available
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

        if (tasks.isNotEmpty()) {
            val results = pool.invokeAll(tasks, 12_000L, TimeUnit.MILLISECONDS)
            for (f in results) {
                val list = runCatching { f.get() }.getOrNull().orEmpty()
                allStreams.addAll(list)
            }
        }

        // Cross-check IMDb Stremio if TMV gave us an IMDb ID dynamically
        val dynamicImdb = resolvedImdbRef.get()
        if (allStreams.isEmpty() && dynamicImdb.startsWith("tt") && !rawId.startsWith("tt")) {
            allStreams.addAll(fetchStremioStreams("$MEDIAFUSION_BASE/stream/movie/$dynamicImdb.json", "MediaFusion"))
            allStreams.addAll(fetchStremioStreams("$TORRENTSDB_BASE/stream/movie/$dynamicImdb.json", "TorrentsDB"))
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
            val key = s.optString("pendingResolveUrl").ifBlank {
                s.optString("directUrl").ifBlank {
                    "${s.optString("infoHash")}:${s.optInt("fileIdx", -1)}:${s.optString("qualityLabel")}"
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

    fun handleSeriesEpisodes(rawIdParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawId = runCatching { URLDecoder.decode(rawIdParam.substringBefore('?'), "UTF-8") }.getOrDefault(rawIdParam).trim()
        val titleHint = req.queryParam("title").orEmpty().trim()
        val yearHint = req.queryParam("year").orEmpty().trim()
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
            val dubs = nmDetail.optJSONArray("dubs")
            val tamilDub = pickTamilDubFromArray(dubs, subjectId, detailPath)
            val chosenSubId = tamilDub.first
            val chosenPath = tamilDub.second
            val audioLabel = tamilDub.third

            if (seasonsArr != null) {
                for (i in 0 until seasonsArr.length()) {
                    val so = seasonsArr.optJSONObject(i) ?: continue
                    val se = so.optInt("se", 1)
                    seasonsSet.add(se)
                    val targetSeason = seasonParam ?: seasonsArr.optJSONObject(0)?.optInt("se", 1) ?: 1
                    if (se == targetSeason) {
                        val maxEp = so.optInt("maxEp", 0).coerceAtMost(60)
                        for (ep in 1..maxEp) {
                            val resolveUrl = "$AONEROOM_DOWNLOAD_API?subjectId=$chosenSubId&se=$se&ep=$ep&detailPath=$chosenPath"
                            val st = makeStreamObj(
                                id = "nm_ep_${chosenSubId}_${se}_$ep",
                                title = "${nmDetail.optString("title")} S${pad2(se)}E${pad2(ep)}",
                                providerName = "NetMirror Direct",
                                sourceAddon = "NetMirror Direct",
                                qualityLabel = preferredQuality,
                                audioLabel = audioLabel,
                                audioLanguages = listOf("Tamil"),
                                pendingResolveUrl = resolveUrl,
                                needsResolve = true,
                                fastPlayScore = 9500
                            )
                            episodes.add(JSONObject().apply {
                                put("id", "nm_${chosenSubId}_${se}_$ep")
                                put("season", se)
                                put("episode", ep)
                                put("label", "S${pad2(se)} E${pad2(ep)}")
                                put("episodeTitle", "Episode $ep")
                                put("qualityLabel", preferredQuality)
                                put("audioLabel", audioLabel)
                                put("audioLanguages", JSONArray().put("Tamil"))
                                put("infoHash", "")
                                put("filename", "${nmDetail.optString("title")}_S${pad2(se)}E${pad2(ep)}.mp4")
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

        // Moviesda Tamil web series fallback/supplement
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
                resp.header("Accept-Ranges")?.let { extra["Accept-Ranges"] = it }
                extra["Content-Disposition"] = """inline; filename="${session.filename}""""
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

    private fun fetchTamilMvHomeBundle(): JSONObject {
        val candidates = listOf(activeTmvMirror) + TAMILMV_MIRRORS.filter { it != activeTmvMirror }
        for (mirror in candidates) {
            val html = runCatching {
                NetClient.fetchText("$mirror/", referer = "$mirror/", timeoutMs = 9_000L, allowWebViewCfBypass = true, context = context)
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
        val topicRx = Regex("""<a[^>]+href=["'](https?://[^"']*/forums/topic/(\d+)-[^"'#?]+[^"']*)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val tamil = ArrayList<JSONObject>()
        val hollywood = ArrayList<JSONObject>()
        val dubbed = ArrayList<JSONObject>()
        val seenIds = HashSet<String>()

        for (m in topicRx.findAll(html)) {
            val fullUrl = m.groupValues[1].trim()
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
        val targetUrls = if (!topicUrlHint.isNullOrBlank() && topicUrlHint.contains("/forums/topic/")) {
            listOf(topicUrlHint)
        } else {
            listOf("$activeTmvMirror/index.php?/forums/topic/$topicId-/")
        }

        for (url in targetUrls) {
            val html = runCatching {
                NetClient.fetchText(url, referer = "$activeTmvMirror/", timeoutMs = 9500L, allowWebViewCfBypass = true, context = context)
            }.getOrNull() ?: continue

            foundImdb = Regex("""imdb\.com/title/(tt\d{5,12})""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)

            // Magnets
            val magRx = Regex("""href=["'](magnet:\?xt=urn:btih:[^"']+)["']""", RegexOption.IGNORE_CASE)
            var idx = 1
            for (mm in magRx.findAll(html)) {
                val magnet = mm.groupValues[1].replace("&amp;", "&")
                val hash = INFOHASH_RX.find(magnet)?.groupValues?.getOrNull(1)?.lowercase(Locale.US) ?: continue
                val dnRaw = Regex("""[?&]dn=([^&]+)""").find(magnet)?.groupValues?.getOrNull(1).orEmpty()
                val dn = runCatching { URLDecoder.decode(dnRaw, "UTF-8") }.getOrDefault(dnRaw).ifBlank { "1TamilMV Torrent $idx" }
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
                    put("fastPlayScore", if (q == "1080P") 2200 else 1600)
                })
            }

            // Direct host links (Google Drive, Pixeldrain, Userscloud, Filepress)
            val directRx = Regex("""href=["'](https?://(?:drive\.google\.com|pixeldrain\.com|userscloud\.com|filepress\.[^"']+|gdtot\.[^"']+|gdflix\.[^"']+)[^"']+)["']""", RegexOption.IGNORE_CASE)
            for (dm in directRx.findAll(html)) {
                val dlUrl = dm.groupValues[1].replace("&amp;", "&")
                val q = QUALITY_RX.find(dlUrl)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
                out.add(makeStreamObj(
                    id = "tmv_dl_${topicId}_${idx++}",
                    title = "1TamilMV Direct Download ($q)",
                    providerName = "1TamilMV Direct",
                    sourceAddon = "1TamilMV",
                    qualityLabel = q,
                    audioLabel = "Tamil",
                    audioLanguages = listOf("Tamil"),
                    pendingResolveUrl = dlUrl,
                    needsResolve = true,
                    referer = url,
                    fastPlayScore = if (q == "1080P") 7900 else 7200
                ))
            }
            if (out.isNotEmpty()) break
        }
        return out to foundImdb
    }

    private fun searchTamilMv(query: String): List<JSONObject> {
        val cleaned = cleanTitleForSearch(query)
        val encoded = URLEncoder.encode(cleaned, "UTF-8")
        val html = runCatching {
            NetClient.fetchText("$activeTmvMirror/index.php?/search/&q=$encoded&type=forums_topic", referer = "$activeTmvMirror/", timeoutMs = 8_000L, allowWebViewCfBypass = true, context = context)
        }.getOrNull() ?: return emptyList()
        val parsed = parseTamilMvHomepageHtml(html, activeTmvMirror) ?: return emptyList()
        val out = ArrayList<JSONObject>()
        for (key in listOf("tamil", "dubbed", "hollywood")) {
            val arr = parsed.optJSONArray(key) ?: continue
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { out.add(it) }
            }
        }
        return out
    }

    private fun searchTamilMvStreamsByTitle(title: String, year: String): List<JSONObject> {
        val hits = searchTamilMv(title)
        val normTarget = normalizeMatch(title)
        val matched = hits.firstOrNull { h ->
            val n = normalizeMatch(h.optString("name"))
            n.contains(normTarget) || normTarget.contains(n)
        } ?: return emptyList()
        val tid = matched.optString("id").removePrefix("tmv:")
        if (tid.isEmpty()) return emptyList()
        return scrapeTamilMvTopic(tid, matched.optString("topicUrl").ifBlank { null }).first
    }

    private fun fetchNetMirrorHomeCards(): List<JSONObject> {
        val html = runCatching {
            NetClient.fetchText(NETMIRROR_ORIGIN, referer = NETMIRROR_ORIGIN, timeoutMs = 8_000L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        return parseNetMirrorCardsHtml(html)
    }

    private fun searchNetMirror(query: String): List<JSONObject> {
        val enc = URLEncoder.encode(cleanTitleForSearch(query), "UTF-8")
        val html = runCatching {
            NetClient.fetchText("$NETMIRROR_ORIGIN/search/$enc", referer = NETMIRROR_ORIGIN, timeoutMs = 8_000L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        return parseNetMirrorCardsHtml(html)
    }

    private fun parseNetMirrorCardsHtml(html: String): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        val cardRx = Regex("""href=["'](/detail/([a-zA-Z0-9_-]+))["'][^>]*>([\s\S]{0,600}?)</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in cardRx.findAll(html)) {
            val path = m.groupValues[1]
            val dp = m.groupValues[2]
            if (!seen.add(dp)) continue
            val inner = m.groupValues[3]
            val title = Regex("""(?:alt|title)=["']([^"']+)["']""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1)
                ?: stripHtmlTags(inner).trim()
            if (title.length < 2) continue
            val poster = Regex("""(?:data-src|src)=["'](https?://[^"']+)["']""", RegexOption.IGNORE_CASE).find(inner)?.groupValues?.getOrNull(1).orEmpty()
            val isSeries = inner.contains("series", true) || inner.contains("season", true) || path.contains("series", true)
            out.add(JSONObject().apply {
                put("id", "nm:$dp")
                put("name", cleanMovieTitle(title))
                if (poster.isNotBlank()) put("posterUrl", poster)
                put("catalogSource", "NetMirror")
                put("qualityBadge", "1080p")
                put("audioBadge", "Tamil")
                put("hasTamilAudio", true)
                put("isSeries", isSeries)
                put("topicUrl", "$NETMIRROR_ORIGIN$path")
            })
            if (out.size >= 24) break
        }
        return out
    }

    private fun resolveNetMirrorDetailForQuery(rawId: String, titleHint: String, isSeries: Boolean): JSONObject? {
        val detailPath = if (rawId.startsWith("nm:")) rawId.removePrefix("nm:") else {
            val cards = if (titleHint.length >= 2) searchNetMirror(titleHint) else emptyList()
            cards.firstOrNull { !isSeries || it.optBoolean("isSeries") }?.optString("id")?.removePrefix("nm:")
                ?: cards.firstOrNull()?.optString("id")?.removePrefix("nm:")
                ?: ""
        }
        if (detailPath.isBlank()) return null

        val detailHtml = runCatching {
            NetClient.fetchText("$NETMIRROR_ORIGIN/detail/$detailPath", referer = NETMIRROR_ORIGIN, timeoutMs = 7500L, allowWebViewCfBypass = false)
        }.getOrNull().orEmpty()
        val subjectId = Regex("""subjectId["']?\s*[:=]\s*["']?(\d+)""").find(detailHtml)?.groupValues?.getOrNull(1)
            ?: detailPath.substringAfterLast('-').takeIf { it.all(Char::isDigit) }
            ?: ""

        if (subjectId.isBlank()) return null
        val apiJson = runCatching {
            NetClient.fetchJson("$AONEROOM_DETAIL_API?subjectId=$subjectId", referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7000L)
        }.getOrNull() ?: return null
        val data = runCatching { JSONObject(apiJson).optJSONObject("data")?.optJSONObject("subject") ?: JSONObject(apiJson).optJSONObject("data") }.getOrNull()
            ?: return null
        val seasons = data.optJSONArray("seasons") ?: JSONObject(apiJson).optJSONObject("data")?.optJSONObject("resource")?.optJSONArray("seasons")
        val dubs = data.optJSONArray("dubs")
        return JSONObject().apply {
            put("subjectId", subjectId)
            put("detailPath", detailPath)
            put("title", data.optString("title", titleHint))
            if (seasons != null) put("seasons", seasons)
            if (dubs != null) put("dubs", dubs)
        }
    }

    private fun pickTamilDubFromArray(dubs: JSONArray?, fallbackSubId: String, fallbackPath: String): Triple<String, String, String> {
        if (dubs != null) {
            for (i in 0 until dubs.length()) {
                val d = dubs.optJSONObject(i) ?: continue
                val lan = d.optString("lanName").lowercase(Locale.US)
                val code = d.optString("lanCode").lowercase(Locale.US)
                if (lan.contains("tamil") || code == "ta" || code == "tam") {
                    return Triple(
                        d.optString("subjectId").ifBlank { fallbackSubId },
                        d.optString("detailPath").ifBlank { fallbackPath },
                        "Tamil"
                    )
                }
            }
        }
        return Triple(fallbackSubId, fallbackPath, "Tamil / Multi")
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
        val picked = pickTamilDubFromArray(detail.optJSONArray("dubs"), subId, detailPath)
        val se = if (isSeries) season else 0
        val ep = if (isSeries) episode else 0
        val dlUrl = "$AONEROOM_DOWNLOAD_API?subjectId=${picked.first}&se=$se&ep=$ep&detailPath=${picked.second}"
        val rawDl = runCatching { NetClient.fetchJson(dlUrl, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 7000L) }.getOrNull() ?: return emptyList()
        val downloads = runCatching { JSONObject(rawDl).optJSONObject("data")?.optJSONArray("downloads") }.getOrNull()
        val out = ArrayList<JSONObject>()
        if (downloads != null) {
            for (i in 0 until downloads.length()) {
                val entry = downloads.optJSONObject(i) ?: continue
                val resNum = entry.optInt("resolution", 720)
                val qLabel = when {
                    resNum >= 2160 -> "4K"
                    resNum >= 1080 -> "1080p"
                    resNum >= 720 -> "720p"
                    else -> "${resNum}p"
                }
                val direct = entry.optString("url")
                if (!NetClient.isSafePublicHttpUrl(direct)) continue
                val token = registerDirectSession(direct, NETMIRROR_REFERER, NetClient.chromeUserAgent(direct), null, NETMIRROR_CA_ORIGIN, "${detail.optString("title")}_$qLabel.mp4")
                out.add(makeStreamObj(
                    id = "nm_${picked.first}_$qLabel",
                    title = "${detail.optString("title")} ($qLabel)",
                    providerName = "NetMirror Direct",
                    sourceAddon = "NetMirror Direct",
                    qualityLabel = qLabel,
                    audioLabel = picked.third,
                    audioLanguages = listOf("Tamil"),
                    directUrl = "/api/movies/direct-stream/$token",
                    pendingResolveUrl = dlUrl,
                    referer = NETMIRROR_REFERER,
                    directStreamToken = token,
                    fastPlayScore = if (qLabel == "1080p") 9900 else 9500
                ))
            }
        }
        return out
    }

    private fun fetchMoviesdaSeriesCatalog(): List<JSONObject> {
        val html = runCatching {
            NetClient.fetchText("$MOVIESDA_BASE/tamil-web-series-download/", referer = MOVIESDA_BASE, timeoutMs = 7500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["'](https?://[^"']*moviesda[^"']+/[^"']+/)["'][^>]*>([^<]{3,90})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in rx.findAll(html)) {
            val url = m.groupValues[1]
            val title = stripHtmlTags(m.groupValues[2]).trim()
            if (title.length < 3 || !seen.add(url)) continue
            if (title.contains("home", true) || title.contains("disclaimer", true)) continue
            val slug = url.trimEnd('/').substringAfterLast('/')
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
        return fetchMoviesdaSeriesCatalog().filter { normalizeMatch(it.optString("name")).contains(qNorm) }
    }

    private fun fetchMoviesdaEpisodes(rawId: String, titleHint: String): List<JSONObject> {
        val slug = if (rawId.startsWith("mda:")) rawId.removePrefix("mda:") else {
            searchMoviesdaSeries(titleHint).firstOrNull()?.optString("id")?.removePrefix("mda:").orEmpty()
        }
        if (slug.isEmpty()) return emptyList()
        val html = runCatching {
            NetClient.fetchText("$MOVIESDA_BASE/$slug/", referer = MOVIESDA_BASE, timeoutMs = 7500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val epRx = Regex("""href=["'](https?://[^"']+)["'][^>]*>([^<]*(?:epi|episode|s\d+e\d+|part)[^<]*)</a>""", RegexOption.IGNORE_CASE)
        var epIdx = 1
        for (m in epRx.findAll(html)) {
            val href = m.groupValues[1]
            val label = stripHtmlTags(m.groupValues[2]).trim()
            if (!NetClient.isSafePublicHttpUrl(href)) continue
            val q = QUALITY_RX.find(label)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "720p"
            val st = makeStreamObj(
                id = "mda_ep_${slug}_$epIdx",
                title = label,
                providerName = "Moviesda Direct",
                sourceAddon = "Moviesda Direct",
                qualityLabel = q,
                audioLabel = "Tamil",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = href,
                needsResolve = true,
                referer = "$MOVIESDA_BASE/$slug/",
                fastPlayScore = 8200
            )
            out.add(JSONObject().apply {
                put("id", "mda_${slug}_$epIdx")
                put("season", 1)
                put("episode", epIdx++)
                put("label", label)
                put("episodeTitle", label)
                put("qualityLabel", q)
                put("audioLabel", "Tamil")
                put("audioLanguages", JSONArray().put("Tamil"))
                put("infoHash", "")
                put("filename", "${cleanMovieTitle(label)}.mp4")
                put("resolveOnPlay", true)
                put("stream", st)
            })
            if (out.size >= 30) break
        }
        return out
    }

    private fun fetchIsaiDubLatest(): List<JSONObject> {
        val html = runCatching {
            NetClient.fetchText(ISAIDUB_ENTRY, referer = ISAIDUB_ENTRY, timeoutMs = 7500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["'](https?://[^"']+(?:isaidub|isaiidub)[^"']+/[^"']+)["'][^>]*>([^<]{3,80})</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in rx.findAll(html)) {
            val href = m.groupValues[1]
            val title = stripHtmlTags(m.groupValues[2]).trim()
            if (title.length < 4 || !seen.add(href)) continue
            if (title.contains("home", true) || title.contains("tamil dubbed", true) && title.length < 22) continue
            val isSeries = title.contains("series", true) || title.contains("season", true)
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
        return fetchIsaiDubLatest().filter { normalizeMatch(it.optString("name")).contains(qNorm) }
    }

    private fun findIsaiDubStreams(rawId: String, titleHint: String, yearHint: String, isSeries: Boolean): List<JSONObject> {
        val pageUrl = if (rawId.startsWith("idb:")) {
            runCatching { URLDecoder.decode(rawId.removePrefix("idb:"), "UTF-8") }.getOrDefault("")
        } else {
            searchIsaiDubCatalog(titleHint).firstOrNull()?.optString("topicUrl").orEmpty()
        }
        if (!NetClient.isSafePublicHttpUrl(pageUrl)) return emptyList()
        val html = runCatching { NetClient.fetchText(pageUrl, referer = ISAIDUB_DEFAULT_MIRROR, timeoutMs = 7500L, allowWebViewCfBypass = false) }.getOrNull()
            ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["'](https?://[^"']+(?:1080p|720p|480p|hd|download)[^"']*)["'][^>]*>([^<]{3,90})</a>""", RegexOption.IGNORE_CASE)
        var idx = 1
        for (m in rx.findAll(html)) {
            val href = m.groupValues[1]
            val lbl = stripHtmlTags(m.groupValues[2]).trim()
            if (!NetClient.isSafePublicHttpUrl(href)) continue
            val q = QUALITY_RX.find("$lbl $href")?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "720p"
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
                fastPlayScore = if (q == "1080P") 8200 else 7600
            ))
            if (out.size >= 8) break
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

    private fun resolveDirectLinkChain(rawUrl: String, referer: String?, quality: String?): JSONObject {
        val hops = JSONArray().put(rawUrl)
        // NetMirror API endpoint unwrap
        if (rawUrl.contains("aoneroom.com") || rawUrl.contains("netmirror.movie")) {
            val json = runCatching { NetClient.fetchJson(rawUrl, referer = "$NETMIRROR_ORIGIN/", timeoutMs = 8_000L) }.getOrNull()
            val arr = runCatching { JSONObject(json ?: "{}").optJSONObject("data")?.optJSONArray("downloads") }.getOrNull()
            if (arr != null && arr.length() > 0) {
                var pickedUrl = arr.optJSONObject(0)?.optString("url").orEmpty()
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val u = o.optString("url")
                    if (!quality.isNullOrBlank() && quality.contains(o.optInt("resolution", 0).toString())) {
                        pickedUrl = u
                        break
                    }
                }
                if (NetClient.isSafePublicHttpUrl(pickedUrl)) {
                    hops.put(pickedUrl)
                    val token = registerDirectSession(pickedUrl, NETMIRROR_REFERER, NetClient.chromeUserAgent(pickedUrl), null, NETMIRROR_CA_ORIGIN, "netmirror_movie.mp4")
                    return JSONObject().apply {
                        put("ok", true)
                        put("token", token)
                        put("playUrl", "/api/movies/direct-stream/$token")
                        put("directStreamUrl", "/api/movies/direct-stream/$token")
                        put("resolvedUrl", pickedUrl)
                        put("filename", "netmirror_movie.mp4")
                        put("usedGDrive", false)
                        put("needsRemux", false)
                        put("hops", hops)
                    }
                }
            }
        }

        // Google Drive direct download link
        if (rawUrl.contains("drive.google.com", true)) {
            val gdId = Regex("""(?:/d/|id=)([A-Za-z0-9_-]{18,64})""").find(rawUrl)?.groupValues?.getOrNull(1)
            if (gdId != null) {
                val gdDirect = "https://drive.usercontent.google.com/download?id=$gdId&export=download&confirm=t"
                hops.put(gdDirect)
                val token = registerDirectSession(gdDirect, rawUrl, NetClient.chromeUserAgent(gdDirect), null, null, "movie_$gdId.mkv")
                return JSONObject().apply {
                    put("ok", true)
                    put("token", token)
                    put("playUrl", "/api/movies/direct-stream/$token")
                    put("directStreamUrl", "/api/movies/direct-stream/$token")
                    put("resolvedUrl", gdDirect)
                    put("filename", "movie_$gdId.mkv")
                    put("usedGDrive", true)
                    put("needsRemux", false)
                    put("hops", hops)
                }
            }
        }

        // Pixeldrain direct file URL
        if (rawUrl.contains("pixeldrain.com/u/", true)) {
            val pid = rawUrl.substringAfter("/u/").substringBefore('?').substringBefore('/')
            val direct = "https://pixeldrain.com/api/file/$pid?download"
            hops.put(direct)
            val token = registerDirectSession(direct, rawUrl, NetClient.chromeUserAgent(direct), null, null, "movie_$pid.mkv")
            return JSONObject().apply {
                put("ok", true)
                put("token", token)
                put("playUrl", "/api/movies/direct-stream/$token")
                put("directStreamUrl", "/api/movies/direct-stream/$token")
                put("resolvedUrl", direct)
                put("filename", "movie_$pid.mkv")
                put("usedGDrive", false)
                put("needsRemux", false)
                put("hops", hops)
            }
        }

        // Generic multi-hop HTML video/download link unwrapper (Moviesda / isaiDub / file hosts)
        var current = rawUrl
        var prevRef = referer
        for (hop in 0 until 5) {
            var shouldStop = false
            try {
                NetClient.openCall(current, referer = prevRef, timeoutMs = 10_000L).use { resp ->
                    val finalUrl = resp.request.url.toString()
                    val ct = (resp.header("Content-Type") ?: "").lowercase(Locale.US)
                    if (ct.startsWith("video/") || ct.contains("octet-stream") || ct.contains("matroska")) {
                        val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(resp.header("Content-Disposition"), finalUrl, ct)
                        val token = registerDirectSession(finalUrl, prevRef, NetClient.chromeUserAgent(finalUrl), null, null, fn)
                        hops.put(finalUrl)
                        return JSONObject().apply {
                            put("ok", true)
                            put("token", token)
                            put("playUrl", "/api/movies/direct-stream/$token")
                            put("directStreamUrl", "/api/movies/direct-stream/$token")
                            put("resolvedUrl", finalUrl)
                            put("filename", fn)
                            put("usedGDrive", false)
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
                        hops.put(nextMedia)
                        return JSONObject().apply {
                            put("ok", true)
                            put("token", token)
                            put("playUrl", "/api/movies/direct-stream/$token")
                            put("directStreamUrl", "/api/movies/direct-stream/$token")
                            put("resolvedUrl", nextMedia)
                            put("filename", fn)
                            put("usedGDrive", false)
                            put("needsRemux", fn.endsWith(".mkv", true))
                            put("hops", hops)
                        }
                    }
                    val nextLink = Regex("""href=["'](https?://[^"']*(?:download|dls|file|server|mp4|mkv)[^"']*)["']""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.getOrNull(1)?.replace("&amp;", "&")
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
            put("hops", hops)
            put("error", "Could not resolve direct video URL")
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
        val raw = runCatching { NetClient.fetchJson(url, timeoutMs = 4500L) }.getOrNull() ?: return emptyList()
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
                put("fastPlayScore", (if (q == "1080P") 800 else 500) + minOf(200, seeders * 4))
            }
            out.add(obj)
        }
        return out
    }

    private fun resolveTrailers(rawTitle: String, year: String, imdbId: String, isSeries: Boolean): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        val clean = cleanTitleForSearch(rawTitle).ifBlank { imdbId }
        val q = "$clean $year ${if (isSeries) "series" else "movie"} official trailer".trim()
        val html = runCatching {
            NetClient.fetchText("https://www.youtube.com/results?search_query=${URLEncoder.encode(q, "UTF-8")}", timeoutMs = 5500L, allowWebViewCfBypass = false)
        }.getOrNull().orEmpty()
        val seen = HashSet<String>()
        for (m in YT_VIDEO_RX.findAll(html)) {
            val ytId = m.groupValues[1]
            if (!seen.add(ytId)) continue
            out.add(JSONObject().apply {
                put("id", "yt_$ytId")
                put("ytId", ytId)
                put("title", "$clean Official Trailer")
                put("thumbnailUrl", "https://i.ytimg.com/vi/$ytId/hqdefault.jpg")
                put("type", "Trailer")
                put("embedUrl", "https://www.youtube.com/embed/$ytId")
                put("watchUrl", "https://www.youtube.com/watch?v=$ytId")
                put("quality", "HD")
            })
            if (out.size >= 4) break
        }
        return out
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
            put("isTamilOrDual", true)
            put("isPureTamil", !audioLabel.contains("Multi", true) && !audioLabel.contains("Dual", true))
            put("isMultiAudio", audioLabel.contains("Multi", true) || audioLabel.contains("Dual", true))
            put("seeders", 100)
            if (!directUrl.isNullOrBlank()) put("directUrl", directUrl)
            if (!pendingResolveUrl.isNullOrBlank()) put("pendingResolveUrl", pendingResolveUrl)
            if (needsResolve) put("needsResolve", true)
            if (!referer.isNullOrBlank()) put("referer", referer)
            if (!directStreamToken.isNullOrBlank()) put("directStreamToken", directStreamToken)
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

    private fun stripHtmlTags(raw: String): String =
        raw.replace(Regex("""<[^>]+>"""), " ").replace("&amp;", "&").replace(Regex("""\s+"""), " ")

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

    private fun qualityRank(q: String): Int = when (q.uppercase(Locale.US)) {
        "4K", "2160P" -> 5
        "1080P" -> 4
        "720P" -> 3
        "HD", "WEB-DL" -> 2
        else -> 1
    }

    private fun pad2(n: Int): String = if (n < 10) "0$n" else n.toString()
}
