package com.mxstudio.app.backend

import android.content.Context
import android.util.Log
import com.mxstudio.app.LocalWebBridgeServer
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class MoviesService(private val context: Context) {

    companion object {
        private val TAMILMV_MIRRORS = listOf(
            "https://www.1tamilmv.de",
            "https://www.1tamilmv.pizza",
            "https://www.1tamilmv.fi",
            "https://www.1tamilmv.io",
            "https://www.1tamilmv.yt",
            "https://www.1tamilmv.fans",
            "https://www.1tamilmv.nl",
            "https://www.1tamilmv.vet",
            "https://www.1tamilmv.cz",
            "https://www.1tamilmv.wtf",
            "https://www.1tamilmv.org",
            "https://1tamilmv.de"
        )
        private val TAMILBLASTERS_MIRRORS = listOf(
            "https://www.1tamilblasters.shop",
            "https://www.1tamilblasters.love",
            "https://www.1tamilblasters.art",
            "https://www.1tamilblasters.dad",
            "https://www.1tamilblasters.click",
            "https://www.1tamilblasters.bond",
            "https://www.1tamilblasters.lol",
            "https://www.1tamilblasters.top"
        )
        private const val TAMILBLASTERS_BASE = "https://www.1tamilblasters.shop"
        private const val CINEMETA_BASE = "https://v3-cinemeta.strem.io"
        private const val MEDIAFUSION_BASE = "https://mediafusion.elfhosted.com"
        private const val TORRENTSDB_BASE = "https://torrentsdb.com"
        private const val TORRENTIO_BASE = "https://torrentio.strem.fun"
        private const val COMET_BASE = "https://comet.elfhosted.com"

        private val NETMIRROR_MIRRORS = listOf(
            "https://netmirror.film",
            "https://netmirror.movie",
            "https://netmirror.app",
            "https://netmirror.live",
            "https://netmirror.tv",
            "https://netmirror.cc",
            "https://netmirror.me"
        )
        private const val NETMIRROR_ORIGIN = "https://netmirror.film"
        private const val AONEROOM_DETAIL_API = "https://h5-api.aoneroom.com/wefeed-h5api-bff/detail"
        private const val NETMIRROR_REFERER = "https://123movienow.cc/"
        private const val NETMIRROR_CA_ORIGIN = "https://123movienow.cc"

        private val MOVIESDA_MIRRORS = (37..43).map { "https://moviesda$it.com" } + listOf(
            "https://moviesda.com",
            "https://moviesda.net",
            "https://moviesda.org",
            "https://moviesdamovies.com"
        )
        private const val MOVIESDA_BASE = "https://moviesda37.com"
        private const val ISAIDUB_ENTRY = "https://www.isaiidub.net/"
        private const val ISAIDUB_DEFAULT_MIRROR = "https://isaidubmovies.com"

        private val YEAR_RX = Regex("""\b(19\d{2}|20\d{2})\b""")
        private val QUALITY_RX = Regex("""\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
        private val SIZE_RX = Regex("""([\d.]+\s*(?:GB|MB|GiB|MiB))""", RegexOption.IGNORE_CASE)
        private val INFOHASH_RX = Regex("""\b([a-fA-F0-9]{32,40}|[A-Za-z2-7]{32})\b""")
        private val YT_VIDEO_RX = Regex("\"videoId\"\\s*:\\s*\"([A-Za-z0-9_-]{11})\"")

        private val NON_MOVIE_ENTRY_RX = Regex(
            """\b(?:flac|alac|mp3\s*songs?|video\s*song|audio\s*launch|music\s*video\s*album|yt-dl|soundtrack|bgm|teaser|trailer|glimpse|promo)\b""",
            RegexOption.IGNORE_CASE
        )
        private val TAMIL_ONLY_RX = Regex("""\b(?:tamil|tam)\b|[\u0B80-\u0BFF]""", RegexOption.IGNORE_CASE)
        private val NON_TAMIL_ONLY_TITLE_RX = Regex(
            """\b(?:telugu|malayalam|hindi|kannada|english|bengali|marathi|punjabi|korean)\b""",
            RegexOption.IGNORE_CASE
        )
        private val DUBBED_ORIGIN_RX = Regex(
            """\b(?:english|telugu|malayalam|hindi|kannada|korean|japanese|chinese|spanish|french|german|italian|russian|dubbed|hollywood)\b""",
            RegexOption.IGNORE_CASE
        )
        private val SERIES_EPISODE_RX = Regex(
            """\b(?:s\d{1,3}\s*ep|ep\s*\(\d+|bigg\s*boss|season\s*\d+)\b""",
            RegexOption.IGNORE_CASE
        )
        private val DUBBED_SERIES_RX = Regex(
            """\b(?:eng|english|kor|korean|jap|japanese|chi|chinese|spanish|hindi|hin|telugu|tel|malayalam|mal|kannada|kan|dubbed|multi[\s._-]*audio)\b""",
            RegexOption.IGNORE_CASE
        )
        private val MARVEL_MATCH_RX = Regex(
            """\b(?:marvel|avengers|iron man|captain america|thor|spider[-\s]?man|deadpool|wolverine|doctor strange|black panther|guardians of the galaxy|ant[-\s]?man|shang[-\s]?chi|eternals|thunderbolts|fantastic four|venom|x[-\s]?men|loki|wandavision|moon knight|daredevil|hawkeye|ms\.?\s*marvel|she[-\s]?hulk|agatha all along|secret invasion|what if|punisher|falcon and the winter soldier|ironheart|logan)\b""",
            RegexOption.IGNORE_CASE
        )
        private val MARVEL_EXCLUDE_RX = Regex(
            """\b(?:marvelous\s+mrs\.?\s*maisel|marvellous|marvelous\s+mornings|giannis)\b""",
            RegexOption.IGNORE_CASE
        )
        private val BROKEN_POSTER_RX = Regex(
            """\[redacted\]|placeholder|no[-_]?poster|default[-_]?poster""",
            RegexOption.IGNORE_CASE
        )

        private data class CuratedMarvelSeed(
            val imdbId: String,
            val fallbackName: String,
            val fallbackYear: String,
            val isSeries: Boolean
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
            """(?:drive\.google\.com|drive\.usercontent\.google\.com|pixeldrain\.(?:com|dev)|gofile\.io|buzzheavier\.com|archive\.org|mediafire\.com|workers\.dev|r2\.dev|userscloud\.com|filepress\.|gdtot\.|gdflix\.|hubcloud\.|driveseed\.|driveleech\.|appdrive\.|cyberloom\.|stackmint\.|inkvoyage\.|messycloud\.|juicybits\.)""",
            RegexOption.IGNORE_CASE
        )
        private val IGNORED_DIRECT_HOST_RX = Regex(
            """(?:1tamilmv\.|tamilmv\.|imdb\.com|youtube\.com|youtu\.be|facebook\.com|twitter\.com|x\.com|instagram\.com|imgur\.com|imgbb\.com|ibb\.co|postimg\.cc|postimages\.org|pixelbb\.|pixhost\.|imgbox\.|imagebam\.|turboimagehost\.|imgchili\.|imagetwist\.|picstate\.|imgdrive\.|imagevenue\.|lookpic\.|pimpandhost\.|freeimage\.|gravatar\.com|wikipedia\.org|themoviedb\.org|t\.me|telegram\.|whatsapp\.com)""",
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

    private data class TamilMvEntry(
        val topicId: String,
        val topicUrl: String,
        val rawTitle: String,
        val cleanName: String,
        val year: String,
        val audioLanguages: List<String>,
        val qualityBadge: String,
        val isSeries: Boolean
    )

    private val cache = DiskCache(context)
    private val masterDb = TamilMasterDbBridge(context)
    private val pool = Executors.newCachedThreadPool()
    private val directSessions = ConcurrentHashMap<String, DirectStreamSession>()
    private val linkIndex = MovieLinkIndexStore(context) { rawUrl -> rewriteUrlToActiveMirror(rawUrl) }
    private val indexerRunning = AtomicBoolean(false)
    private val indexerCancel = AtomicBoolean(false)
    private val indexerProcessed = AtomicInteger(0)
    private val indexerTargetTotal = AtomicInteger(0)
    private val indexerNewlyIndexed = AtomicInteger(0)
    @Volatile private var indexerMode: String? = null
    @Volatile private var indexerLastTitle: String = ""
    @Volatile private var indexerLastError: String = ""
    @Volatile private var indexerStartedAt: Long = 0L
    @Volatile private var indexerFinishedAt: Long = 0L
    private val indexerExecutor = Executors.newSingleThreadExecutor()

    @Volatile
    private var activeTmvMirror: String = TAMILMV_MIRRORS.first()

    @Volatile
    private var activeTbMirror: String = TAMILBLASTERS_BASE

    @Volatile
    private var activeNmMirror: String = NETMIRROR_ORIGIN

    @Volatile
    private var activeMoviesdaMirror: String = MOVIESDA_BASE

    @Volatile
    private var cachedIsaiDubMirror: Pair<String, Long>? = null

    private fun getActiveMirrorFor(source: String): String {
        val mem = when (source) {
            "tamilblasters" -> activeTbMirror
            "netmirror" -> activeNmMirror
            "moviesda" -> activeMoviesdaMirror
            else -> activeTmvMirror
        }
        val persisted = cache.read("active_mirror_$source", 24 * 60 * 60_000L)
        if (!persisted.isNullOrBlank() && NetClient.isSafePublicHttpUrl(persisted)) {
            when (source) {
                "tamilblasters" -> activeTbMirror = persisted
                "netmirror" -> activeNmMirror = persisted
                "moviesda" -> activeMoviesdaMirror = persisted
                else -> activeTmvMirror = persisted
            }
            return persisted
        }
        return mem
    }

    private fun rotateMirrorFor(source: String, failedOrigin: String): String {
        val (candidates, probePath, marker) = when (source) {
            "tamilblasters" -> Triple(TAMILBLASTERS_MIRRORS, "/", "<article")
            "netmirror" -> Triple(NETMIRROR_MIRRORS, "/browse/tamil-movies/", "/watch/")
            "moviesda" -> Triple(MOVIESDA_MIRRORS, "/tamil-web-series-download/", "tamil-")
            else -> Triple(TAMILMV_MIRRORS, "/", "/forums/topic/")
        }
        for (cand in candidates) {
            if (cand.equals(failedOrigin, ignoreCase = true)) continue
            val html = runCatching {
                NetClient.fetchText("$cand$probePath", referer = "$cand/", timeoutMs = 4_000L, allowWebViewCfBypass = false)
            }.getOrNull() ?: continue
            if (html.contains(marker, ignoreCase = true)) {
                cache.write("active_mirror_$source", cand)
                when (source) {
                    "tamilblasters" -> activeTbMirror = cand
                    "netmirror" -> activeNmMirror = cand
                    "moviesda" -> activeMoviesdaMirror = cand
                    else -> activeTmvMirror = cand
                }
                return cand
            }
        }
        return failedOrigin
    }

    private val tmvSingleflightLock = Any()

    @Volatile
    private var tmvInFlight: Future<JSONObject>? = null

    @Volatile
    private var lastGoodTmvBundle: JSONObject? = null

    @Volatile
    private var lastBackgroundScraperIngestAt = 0L

    private fun hasLegacyExternalSections(sections: JSONArray?): Boolean {
        if (sections == null) return false
        for (i in 0 until sections.length()) {
            val id = sections.optJSONObject(i)?.optString("id").orEmpty()
            if (id.startsWith("tmv_") ||
                id.startsWith("mf_") ||
                id == "netmirror_tamil" ||
                id == "moviesda_tamil_series" ||
                id == "isaidub_dubbed_series" ||
                id == "cinemeta_top" ||
                id.startsWith("tamil_")
            ) {
                return true
            }
        }
        return false
    }

    private fun syncLiveScrapersIntoMasterDb(force: Boolean = false): Int {
        val now = System.currentTimeMillis()
        if (!force && now - lastBackgroundScraperIngestAt < 12 * 60_000L) return 0
        lastBackgroundScraperIngestAt = now

        val tmvFut = pool.submit(Callable { runCatching { fetchTamilMvHomeBundle(force) }.getOrNull() })
        val mfFut = pool.submit(Callable { runCatching { fetchMediaFusionDeepSections(force) }.getOrDefault(emptyList()) })
        val nmFut = pool.submit(Callable { runCatching { fetchNetMirrorHomeCards(force) }.getOrDefault(emptyList()) })
        val mdaFut = pool.submit(Callable { runCatching { fetchMoviesdaSeriesCatalog(force) }.getOrDefault(emptyList()) })
        val idbFut = pool.submit(Callable { runCatching { fetchIsaiDubSeriesCatalog(force) }.getOrDefault(emptyList()) })

        var added = 0
        val nmCards = runCatching { nmFut.get(9_000L, TimeUnit.MILLISECONDS) }.getOrDefault(emptyList())
        if (nmCards.isNotEmpty()) added += masterDb.ingestCatalogItems(nmCards, "tm")

        val mdaItems = runCatching { mdaFut.get(9_000L, TimeUnit.MILLISECONDS) }.getOrDefault(emptyList())
        if (mdaItems.isNotEmpty()) added += masterDb.ingestCatalogItems(mdaItems, "ts")

        val idbItems = runCatching { idbFut.get(9_000L, TimeUnit.MILLISECONDS) }.getOrDefault(emptyList())
        if (idbItems.isNotEmpty()) added += masterDb.ingestCatalogItems(idbItems, "ds")

        val tmvBundle = runCatching { tmvFut.get(28_000L, TimeUnit.MILLISECONDS) }.getOrNull()
        tmvBundle?.optJSONArray("sections")?.let { arr ->
            for (i in 0 until arr.length()) {
                val sec = arr.optJSONObject(i) ?: continue
                val secId = sec.optString("id")
                val fallback = if (secId == "tmv_dubbed" || secId == "tmv_hollywood") "dm" else "tm"
                val moviesArr = sec.optJSONArray("movies") ?: continue
                val list = (0 until moviesArr.length()).mapNotNull { moviesArr.optJSONObject(it) }
                added += masterDb.ingestCatalogItems(list, fallback)
            }
        }

        val mfSecs = runCatching { mfFut.get(12_000L, TimeUnit.MILLISECONDS) }.getOrDefault(emptyList())
        for (sec in mfSecs) {
            val secId = sec.optString("id")
            val moviesArr = sec.optJSONArray("movies") ?: continue
            val list = (0 until moviesArr.length()).mapNotNull { moviesArr.optJSONObject(it) }
            val fallback = if (secId.contains("dubbed", true)) {
                if (list.firstOrNull()?.optBoolean("isSeries") == true) "ds" else "dm"
            } else {
                if (list.firstOrNull()?.optBoolean("isSeries") == true) "ts" else "tm"
            }
            added += masterDb.ingestCatalogItems(list, fallback)
        }

        if (added > 0) masterDb.persistDynamicUpdates()
        return added
    }

    fun handleTamilMvLatest(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        val sinceSig = req.queryParam("sinceSignature").orEmpty().trim()
        val payload = fetchTamilMvHomeBundle(forceRefresh = force || sinceSig.isNotEmpty())
        val sig = payload.optString("signature", "")
        if (sinceSig.isNotEmpty() && sig.isNotEmpty() && sig == sinceSig && !force) {
            val unchangedObj = JSONObject().apply {
                put("unchanged", true)
                put("signature", sig)
                put("syncedAt", payload.optLong("syncedAt", System.currentTimeMillis()))
                put("mirrorUsed", payload.optString("mirrorUsed", activeTmvMirror))
                put("tamil", JSONArray())
                put("hollywood", JSONArray())
                put("dubbed", JSONArray())
                put("sections", JSONArray())
            }
            res.sendJson(200, unchangedObj.toString())
            return
        }
        var added = 0
        payload.optJSONArray("sections")?.let { arr ->
            for (i in 0 until arr.length()) {
                val sec = arr.optJSONObject(i) ?: continue
                val secId = sec.optString("id")
                val fallback = if (secId == "tmv_dubbed" || secId == "tmv_hollywood") "dm" else "tm"
                val moviesArr = sec.optJSONArray("movies") ?: continue
                val list = (0 until moviesArr.length()).mapNotNull { moviesArr.optJSONObject(it) }
                added += masterDb.ingestCatalogItems(list, fallback)
            }
        }
        if (added > 0) masterDb.persistDynamicUpdates()
        val dailySec = masterDb.getStructuredHomeSections().firstOrNull { it.optString("id") == "db_daily_releases" }
        val outSections = JSONArray().apply {
            if (dailySec != null) put(dailySec)
        }
        val resp = JSONObject().apply {
            put("tamil", JSONArray())
            put("hollywood", JSONArray())
            put("dubbed", JSONArray())
            put("sections", outSections)
            put("signature", sig)
            put("syncedAt", payload.optLong("syncedAt", System.currentTimeMillis()))
            put("mirrorUsed", payload.optString("mirrorUsed", activeTmvMirror))
        }.toString()
        res.sendJson(200, resp)
    }

    fun handleDatabase(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        masterDb.handleDatabaseQuery(req, res)
    }

    fun handleDailyUpdates(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val refresh = req.queryParam("refresh") == "1"
        val payload = if (refresh) masterDb.syncDailyRealtime(true) else masterDb.buildDailyUpdatesSnapshot(0)
        res.sendJson(200, payload.toString())
    }

    fun handleSyncDaily(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val payload = masterDb.syncDailyRealtime(true)
        res.sendJson(200, payload.toString())
    }

    fun handleHome(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val force = req.queryParam("refresh") == "1"
        if (!force) {
            cache.read("movies_home_v7", 15 * 60_000L)?.let { cachedStr ->
                val cachedObj = runCatching { JSONObject(cachedStr) }.getOrNull()
                val arr = cachedObj?.optJSONArray("sections")
                val hasDb = arr != null && (0 until arr.length()).any { idx -> arr.optJSONObject(idx)?.optString("id") == "db_daily_releases" }
                val hasGenre = arr != null && (0 until arr.length()).any { idx -> arr.optJSONObject(idx)?.optString("id") == "genre_action" }
                val dbTotal = cachedObj?.optJSONObject("databaseStats")?.optInt("total", 0) ?: 0
                if (hasDb && hasGenre && dbTotal >= 5000 && !hasLegacyExternalSections(arr)) {
                    res.sendJson(200, cachedStr)
                    return
                }
            }
        }
        masterDb.ensureInitialized()
        if (force) {
            pool.execute { runCatching { masterDb.syncDailyRealtime(true) } }
            pool.execute { runCatching { syncLiveScrapersIntoMasterDb(true) } }
        } else {
            pool.execute { runCatching { syncLiveScrapersIntoMasterDb(false) } }
        }

        val dbSections = masterDb.getStructuredHomeSections()
        val (marvelMovies, marvelSeries) = buildMarvelSections()
        val genreSections = masterDb.getGenreSections()

        val finalOrdered = ArrayList<JSONObject>().apply {
            val addedIds = HashSet<String>()
            fun addUnique(sec: JSONObject?) {
                if (sec == null) return
                val id = sec.optString("id")
                if (id.isNotBlank() && addedIds.add(id)) add(sec)
            }
            for (sec in dbSections) {
                if (!sec.optString("id").startsWith("db_decade_")) addUnique(sec)
            }
            addUnique(marvelMovies)
            addUnique(marvelSeries)
            for (sec in genreSections) addUnique(sec)
            for (sec in dbSections) {
                if (sec.optString("id").startsWith("db_decade_")) addUnique(sec)
            }
        }

        val secArr = JSONArray()
        for (s in finalOrdered) secArr.put(s)

        val statsJson = masterDb.getStatsJson()
        val bannersArr = masterDb.getHeroBanners(16, "all")
        val summary = "Master DB (${statsJson.optInt("total")}) · Scrapers Connected"

        val respJson = JSONObject().apply {
            put("sections", secArr)
            put("heroBanners", bannersArr)
            put("databaseStats", statsJson)
            put("dailySyncedAt", statsJson.optLong("lastDailySyncAt", System.currentTimeMillis()))
            put("activeSourceSummary", summary)
            put("usedFallbackOnly", false)
            put("tamilmvActiveMirror", activeTmvMirror)
            put("tamilmvSignature", "")
            put("tamilmvSyncedAt", System.currentTimeMillis())
        }.toString()

        if (statsJson.optInt("total", 0) >= 5000 && secArr.length() >= 8) {
            cache.write("movies_home_v7", respJson)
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
        val cacheKey = "search_v4_${rawQ.lowercase(Locale.US)}"
        if (!force) {
            cache.read(cacheKey, 10 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val matches = masterDb.searchRecords(rawQ, 150)
        val arr = JSONArray()
        for (item in matches) arr.put(item)
        val respJson = JSONObject().put("metas", arr).put("fetchedAt", System.currentTimeMillis()).toString()
        if (matches.isNotEmpty()) cache.write(cacheKey, respJson)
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
                put("imdbUrl", "https://www.imdb.com/title/$targetImdb/")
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
        val dbFallback = masterDb.getRecordById(targetImdb)
        if (dbFallback != null) {
            val payload = JSONObject().put("meta", dbFallback).toString()
            res.sendJson(200, payload)
            return
        }
        res.sendJson(200, """{"meta":null}""")
    }

    fun handleStreams(rawIdParam: String, req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawId = runCatching { URLDecoder.decode(rawIdParam.substringBefore('?'), "UTF-8") }.getOrDefault(rawIdParam).trim()
        val reqImdbHint = req.queryParam("imdbId").orEmpty().trim()
        val dbRecord = masterDb.getRecordById(rawId)
            ?: if (reqImdbHint.startsWith("tt")) masterDb.getRecordById(reqImdbHint) else null

        val titleHint = req.queryParam("title").orEmpty().trim().ifBlank { dbRecord?.optString("name").orEmpty() }
        val yearHint = req.queryParam("year").orEmpty().trim().ifBlank { dbRecord?.optString("releaseYear").orEmpty() }
        val imdbHint = reqImdbHint.ifBlank { dbRecord?.optString("imdbId").orEmpty() }
        val mediaType = req.queryParam("type").orEmpty().trim().lowercase(Locale.US)
            .ifBlank { if (dbRecord?.optBoolean("isSeries", false) == true) "series" else "" }
        val season = req.queryParam("season")?.toIntOrNull()
        val episode = req.queryParam("episode")?.toIntOrNull()
        val topicUrlHint = req.queryParam("topicUrl").orEmpty().trim()
        val catalogSourceHint = req.queryParam("catalogSource").orEmpty().trim()
            .ifBlank { dbRecord?.optString("catalogSource").orEmpty() }
        val tamilOnlyRaw = req.queryParam("tamilOnly")
        val tamilOnly = tamilOnlyRaw != "0" && tamilOnlyRaw != "false"
        val force = req.queryParam("refresh") == "1"

        val isSeriesHint = mediaType == "series" || (season != null && episode != null) || rawId.startsWith("mda:") || rawId.startsWith("idb:") || (dbRecord?.optBoolean("isSeries", false) == true)
        var indexedTopicUrl = ""
        if (!force && season == null && episode == null) {
            val hit = linkIndex.lookup(
                movieId = rawId,
                imdbId = imdbHint.ifBlank { null },
                title = titleHint.ifBlank { null },
                year = yearHint.ifBlank { null },
                isSeries = isSeriesHint
            )
            if (hit.found && !hit.isExpired && hit.entry != null) {
                val savedStreams = hit.entry.optJSONArray("streams")
                if (savedStreams != null && savedStreams.length() > 0) {
                    val resp = JSONObject().apply {
                        put("streams", savedStreams)
                        put("totalBeforeTamilFilter", savedStreams.length())
                        put("fetchedAt", hit.entry.optLong("verifiedAt", System.currentTimeMillis()))
                        put("fromLinkIndex", true)
                        put("indexSource", hit.entry.optString("source"))
                        val tUrl = hit.entry.optString("topicUrl")
                        if (tUrl.isNotBlank()) put("topicUrl", tUrl)
                    }.toString()
                    res.sendJson(200, resp)
                    return
                }
                indexedTopicUrl = hit.entry.optString("topicUrl")
            }
        }

        val cacheKey = "streams_v4_${rawId}_${titleHint}_${yearHint}_${imdbHint}_${mediaType}_${season}_${episode}_$tamilOnly"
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

        val isSeries = mediaType == "series" || (season != null && episode != null) || rawId.startsWith("mda:") || rawId.startsWith("idb:") || (dbRecord?.optBoolean("isSeries", false) == true)
        val tasks = ArrayList<Callable<List<JSONObject>>>()

        // 1. 1TamilMV / 1TamilBlasters topic scrape if explicit ID or topicUrlHint present, else search by title across mirrors
        if (rawId.startsWith("tb:") || topicUrlHint.contains("1tamilblasters", true)) {
            if (topicUrlHint.isNotBlank()) {
                tasks.add(Callable<List<JSONObject>> { scrapeTamilBlastersTopic(topicUrlHint) })
            }
            if (titleHint.length >= 2) {
                tasks.add(Callable<List<JSONObject>> {
                    val resPair = searchTamilMvStreamsByTitleWithImdb(titleHint, yearHint, isSeries)
                    val foundImdb = resPair.second
                    if (!foundImdb.isNullOrBlank()) {
                        resolvedImdbRef.compareAndSet("", foundImdb)
                    }
                    resPair.first
                })
            }
        } else if (rawId.startsWith("tmv:") || topicUrlHint.contains("1tamilmv", true) || indexedTopicUrl.contains("1tamilmv", true)) {
            val effectiveTopic = topicUrlHint.ifBlank { indexedTopicUrl }
            val tid = if (rawId.startsWith("tmv:")) {
                rawId.removePrefix("tmv:")
            } else {
                Regex("""/forums/topic/(\d+)-""", RegexOption.IGNORE_CASE).find(effectiveTopic)?.groupValues?.getOrNull(1).orEmpty()
            }
            if (tid.isNotBlank()) {
                tasks.add(Callable<List<JSONObject>> {
                    val resPair = scrapeTamilMvTopic(tid, effectiveTopic.ifBlank { null })
                    val foundImdb = resPair.second
                    if (!foundImdb.isNullOrBlank()) {
                        resolvedImdbRef.compareAndSet("", foundImdb)
                    }
                    resPair.first
                })
            } else if (titleHint.length >= 2) {
                tasks.add(Callable<List<JSONObject>> {
                    val resPair = searchTamilMvStreamsByTitleWithImdb(titleHint, yearHint, isSeries)
                    val foundImdb = resPair.second
                    if (!foundImdb.isNullOrBlank()) {
                        resolvedImdbRef.compareAndSet("", foundImdb)
                    }
                    resPair.first
                })
            }
        } else if (titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                val resPair = searchTamilMvStreamsByTitleWithImdb(titleHint, yearHint, isSeries)
                val foundImdb = resPair.second
                if (!foundImdb.isNullOrBlank()) {
                    resolvedImdbRef.compareAndSet("", foundImdb)
                }
                resPair.first
            })
        }

        // 2. NetMirror direct MP4 streams (using real /search?q= + /browse + /api/download-info APIs!)
        if (rawId.startsWith("nm:") || topicUrlHint.contains("netmirror", true) || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                findNetMirrorMovieStreams(rawId, titleHint, yearHint, isSeries, season ?: 1, episode ?: 1, topicUrlHint)
            })
        }

        // 3. isaiDub direct streams (slug reconstruction + multi-level folder crawl)
        if (rawId.startsWith("idb:") || topicUrlHint.contains("isaiidub", true) || topicUrlHint.contains("isaidub", true) ||
            (titleHint.length >= 2 && isEligibleForIsaiDub(rawId, titleHint, catalogSourceHint))
        ) {
            tasks.add(Callable<List<JSONObject>> {
                findIsaiDubStreams(rawId, titleHint, yearHint, isSeries, topicUrlHint, season, episode)
            })
        }

        // 4. Moviesda direct streams (movies & web series multi-level crawl)
        if (rawId.startsWith("mda:") || topicUrlHint.contains("moviesda", true) || titleHint.length >= 2) {
            tasks.add(Callable<List<JSONObject>> {
                findMoviesdaStreams(rawId, titleHint, yearHint, isSeries, topicUrlHint, season, episode)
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
            val results = pool.invokeAll(tasks, 28_000L, TimeUnit.MILLISECONDS)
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
        val verifiedStreams = if (titleHint.length >= 2) {
            allStreams.filter { matchesRequestedStreamFilename(it, titleHint, yearHint, isSeries) }
        } else {
            allStreams
        }
        val filtered = if (tamilOnly) {
            val tamilHits = verifiedStreams.filter { it.optBoolean("isTamilOrDual", true) }
            if (tamilHits.isNotEmpty()) tamilHits else verifiedStreams
        } else {
            verifiedStreams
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

        if (outArr.length() > 0) {
            cache.write(cacheKey, respJson)
            if (season == null && episode == null) {
                val detectedTopic = topicUrlHint.ifBlank { indexedTopicUrl }.ifBlank { null }
                val usedSources = ranked.map { it.optString("sourceAddon") }
                    .filter { it.isNotBlank() }
                    .distinct()
                    .take(3)
                    .joinToString("+")
                    .ifBlank { "1TamilMV" }
                runCatching {
                    linkIndex.upsert(
                        movieId = rawId,
                        imdbId = resolvedImdbRef.get().ifBlank { null },
                        title = titleHint.ifBlank { rawId },
                        year = yearHint.ifBlank { null },
                        isSeries = isSeries,
                        topicUrl = detectedTopic,
                        source = usedSources,
                        streams = outArr,
                        persist = true
                    )
                }
            }
        }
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
        val reqImdbHint = req.queryParam("imdbId").orEmpty().trim()
        val dbRecord = masterDb.getRecordById(rawId)
            ?: if (reqImdbHint.startsWith("tt")) masterDb.getRecordById(reqImdbHint) else null

        val titleHint = req.queryParam("title").orEmpty().trim().ifBlank { dbRecord?.optString("name").orEmpty() }
        val yearHint = req.queryParam("year").orEmpty().trim().ifBlank { dbRecord?.optString("releaseYear").orEmpty() }
        val topicUrlHint = req.queryParam("topicUrl").orEmpty().trim()
        val catalogSourceHint = req.queryParam("catalogSource").orEmpty().trim()
            .ifBlank { dbRecord?.optString("catalogSource").orEmpty() }
        val preferredQuality = req.queryParam("quality").orEmpty().trim().ifBlank { "1080p" }
        val force = req.queryParam("refresh") == "1"

        val cacheKey = "series_v4_${rawId}_${titleHint}_${yearHint}_${preferredQuality}"
        if (!force) {
            cache.read(cacheKey, 10 * 60_000L)?.let {
                res.sendJson(200, it)
                return
            }
        }

        val isExplicitMda = rawId.startsWith("mda:") || topicUrlHint.contains("moviesda", true)
        val isExplicitIdb = rawId.startsWith("idb:") || topicUrlHint.contains("isaiidub", true) || topicUrlHint.contains("isaidub", true)
        val isEligibleIdb = isExplicitIdb || isEligibleForIsaiDub(rawId, titleHint, catalogSourceHint)
        val isExplicitDubbedSeries = isExplicitIdb || (catalogSourceHint.contains("dubbed", true) && !catalogSourceHint.contains("Tamil Movies", true))

        val parallelTasks = ArrayList<Pair<String, Callable<SeriesBundle?>>>()
        if (rawId.startsWith("nm:") || topicUrlHint.contains("netmirror", true) || titleHint.length >= 2) {
            parallelTasks.add("nm" to Callable { fetchNetMirrorSeriesEpisodes(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
        }
        if (rawId.startsWith("tmv:") || topicUrlHint.contains("1tamilmv", true) || titleHint.length >= 2) {
            parallelTasks.add("tmv" to Callable { fetch1TamilMvSeriesEpisodes(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
        }
        if (isExplicitMda || (!isExplicitDubbedSeries && titleHint.length >= 2)) {
            parallelTasks.add("mda" to Callable { fetchMoviesdaSeriesBundle(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
        }
        if (isExplicitIdb || (isEligibleIdb && titleHint.length >= 2)) {
            parallelTasks.add("idb" to Callable { fetchIsaiDubSeriesBundle(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
        }

        val bundles = ArrayList<SeriesBundle>()
        val ranSources = HashSet<String>()
        if (parallelTasks.isNotEmpty()) {
            val futures = runCatching {
                pool.invokeAll(parallelTasks.map { it.second }, 14_500L, TimeUnit.MILLISECONDS)
            }.getOrNull().orEmpty()
            for (i in futures.indices) {
                val tag = parallelTasks[i].first
                ranSources.add(tag)
                val f = futures[i]
                if (f.isDone && !f.isCancelled) {
                    runCatching { f.get() }.getOrNull()?.takeIf { it.episodes.isNotEmpty() }?.let {
                        bundles.add(it)
                    }
                }
            }
        }

        val foundAll = bundles.flatMap { it.episodes }
        val has1080p = foundAll.any { it.optString("qualityLabel").equals("1080p", true) }
        val minEpFound = foundAll.minOfOrNull { it.optInt("episode", 999) } ?: 999
        val needsSecondaryFallback = bundles.isEmpty() ||
            (preferredQuality.equals("1080p", true) && !has1080p) ||
            (foundAll.isNotEmpty() && minEpFound > 1)

        if (needsSecondaryFallback && titleHint.length >= 2) {
            val fallbackTasks = ArrayList<Callable<SeriesBundle?>>()
            if (!ranSources.contains("mda")) {
                fallbackTasks.add(Callable { fetchMoviesdaSeriesBundle(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
            }
            if (!ranSources.contains("idb")) {
                fallbackTasks.add(Callable { fetchIsaiDubSeriesBundle(rawId, titleHint, yearHint, topicUrlHint, preferredQuality) })
            }
            if (fallbackTasks.isNotEmpty()) {
                val fbFutures = runCatching { pool.invokeAll(fallbackTasks, 10_000L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
                for (f in fbFutures) {
                    if (f.isDone && !f.isCancelled) {
                        runCatching { f.get() }.getOrNull()?.takeIf { it.episodes.isNotEmpty() }?.let {
                            bundles.add(it)
                        }
                    }
                }
            }
        }

        val epMap = LinkedHashMap<String, JSONObject>()
        val seasonsSet = LinkedHashSet<Int>()
        val qSet = LinkedHashSet<String>()

        fun epSelectionScore(epObj: JSONObject): Int {
            val q = epObj.optString("qualityLabel", "HD")
            val exactBonus = if (q.equals(preferredQuality, true)) 2000 else 0
            val qScore = when (q.uppercase(Locale.US)) {
                "1080P" -> 500
                "4K", "2160P" -> 420
                "1440P" -> 400
                "720P" -> 300
                "HD" -> 220
                "576P", "480P" -> 120
                else -> 80
            }
            val addon = epObj.optJSONObject("stream")?.optString("sourceAddon").orEmpty()
            val srcScore = when {
                addon.contains("1TamilMV", true) -> 50
                addon.contains("NetMirror", true) -> 45
                addon.contains("Moviesda", true) -> 25
                addon.contains("isaiDub", true) -> 20
                else -> 10
            }
            return exactBonus + qScore + srcScore
        }

        for (b in bundles) {
            for (q in b.availableQualities) {
                if (q.isNotBlank()) qSet.add(q)
            }
            for (s in b.seasons) {
                if (s > 0) seasonsSet.add(s)
            }
            for (epObj in b.episodes) {
                val se = epObj.optInt("season", 1).coerceAtLeast(1)
                val ep = epObj.optInt("episode", 1).coerceAtLeast(1)
                seasonsSet.add(se)
                val qLbl = epObj.optString("qualityLabel", "HD")
                if (qLbl.isNotBlank()) qSet.add(qLbl)
                val key = "$se:$ep"
                val prev = epMap[key]
                if (prev == null || epSelectionScore(epObj) > epSelectionScore(prev)) {
                    epMap[key] = epObj
                }
            }
        }

        val sortedEpisodes = epMap.values.sortedWith(
            compareBy<JSONObject>({ it.optInt("season", 1) }, { it.optInt("episode", 1) })
        )

        val qualityPriority = listOf("1080p", "720p", "4K", "1440p", "HD", "576p", "480p", "360p")
        val availableQualities = ArrayList<String>()
        for (qp in qualityPriority) {
            qSet.firstOrNull { it.equals(qp, true) }?.let { availableQualities.add(it) }
        }
        for (q in qSet) {
            if (availableQualities.none { it.equals(q, true) }) availableQualities.add(q)
        }
        if (availableQualities.isEmpty()) {
            availableQualities.add("1080p")
            availableQualities.add("720p")
        }

        val finalSelectedQuality = availableQualities.firstOrNull { it.equals(preferredQuality, true) }
            ?: availableQualities.first()
        val usedFallbackQuality = !finalSelectedQuality.equals(preferredQuality, true) && sortedEpisodes.isNotEmpty()

        if (seasonsSet.isEmpty()) seasonsSet.add(1)

        val epArr = JSONArray()
        for (e in sortedEpisodes) epArr.put(e)
        val qArr = JSONArray()
        for (q in availableQualities) qArr.put(q)
        val sArr = JSONArray()
        for (s in seasonsSet.sorted()) sArr.put(s)

        val out = JSONObject().apply {
            put("seriesId", rawId)
            put("selectedQuality", finalSelectedQuality)
            put("preferredQuality", preferredQuality)
            put("usedFallbackQuality", usedFallbackQuality)
            if (usedFallbackQuality) {
                put("fallbackMessage", "$preferredQuality not available — showing $finalSelectedQuality episodes")
            }
            put("availableQualities", qArr)
            put("seasons", sArr)
            put("episodes", epArr)
        }.toString()

        if (sortedEpisodes.isNotEmpty()) {
            cache.write(cacheKey, out)
        }
        res.sendJson(200, out)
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

        val movieIdHint = body.optString("movieId").ifBlank { req.queryParam("movieId").orEmpty() }.trim()
        val result = resolveDirectLinkChain(rawUrl, rawReferer.ifBlank { null }, rawQuality.ifBlank { null })
        val ok = result.optBoolean("ok", false)
        if (!ok && movieIdHint.isNotBlank()) {
            val errMsg = result.optString("error")
            if (Regex("""404|410|403|expired|not found|dead|deleted""", RegexOption.IGNORE_CASE).containsMatchIn(errMsg)) {
                runCatching { linkIndex.markExpired(movieIdHint, reason = errMsg.ifBlank { "Link expired" }) }
            }
        }
        res.sendJson(if (ok) 200 else 422, result.toString())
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

    private val trailerDirectStreamCache = ConcurrentHashMap<String, Triple<String, String, Long>>()

    fun extractYoutubePlayable(ytId: String): Pair<String, String>? {
        val safeId = ytId.trim()
        if (!safeId.matches(Regex("""^[A-Za-z0-9_-]{11}$"""))) return null
        val now = System.currentTimeMillis()
        trailerDirectStreamCache[safeId]?.let { (url, title, ts) ->
            if (now - ts < 15 * 60_000L && NetClient.isSafePublicHttpUrl(url)) {
                return url to title
            }
        }

        // 1. Fast YouTube InnerTube client fallback chain (returns progressive MP4 with audio+video or HLS)
        val innerTubeClients = listOf(
            Triple("ANDROID_VR", "1.57.29", "com.google.android.apps.youtube.vr.oculus/1.57.29 (Linux; U; Android 13) gzip"),
            Triple("IOS", "20.10.4", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"),
            Triple("ANDROID", "20.10.38", "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip")
        )
        for ((cName, cVer, cUa) in innerTubeClients) {
            val innertube = runCatching {
                val payload = JSONObject().apply {
                    put("videoId", safeId)
                    put("context", JSONObject().apply {
                        put("client", JSONObject().apply {
                            put("clientName", cName)
                            put("clientVersion", cVer)
                            if (cName.startsWith("ANDROID")) put("androidSdkVersion", 34)
                            put("hl", "en")
                            put("gl", "US")
                        })
                    })
                    put("contentCheckOk", true)
                    put("racyCheckOk", true)
                }.toString()
                val client = NetClient.apiClient.newBuilder()
                    .callTimeout(5_000L, TimeUnit.MILLISECONDS)
                    .build()
                val req = Request.Builder()
                    .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                    .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .header("User-Agent", cUa)
                    .header("Accept", "application/json")
                    .header("Origin", "https://www.youtube.com")
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@runCatching null
                    val body = resp.body?.string().orEmpty()
                    if (body.isBlank()) return@runCatching null
                    val root = JSONObject(body)
                    val title = root.optJSONObject("videoDetails")?.optString("title").orEmpty().ifBlank { "Official Trailer" }
                    val streamingData = root.optJSONObject("streamingData") ?: return@runCatching null
                    val formats = streamingData.optJSONArray("formats")
                    var bestUrl: String? = null
                    var bestScore = -1
                    if (formats != null) {
                        for (i in 0 until formats.length()) {
                            val fmt = formats.optJSONObject(i) ?: continue
                            val u = fmt.optString("url").trim()
                            if (!NetClient.isSafePublicHttpUrl(u)) continue
                            val mime = fmt.optString("mimeType").lowercase(Locale.US)
                            val height = fmt.optInt("height", 360)
                            val score = (if (mime.contains("video/mp4")) 1000 else 0) + height
                            if (score > bestScore) {
                                bestScore = score
                                bestUrl = u
                            }
                        }
                    }
                    if (bestUrl == null) {
                        val hls = streamingData.optString("hlsManifestUrl").trim()
                        if (NetClient.isSafePublicHttpUrl(hls)) {
                            bestUrl = hls
                        }
                    }
                    bestUrl?.let { it to title }
                }
            }.getOrNull()

            if (innertube != null) {
                trailerDirectStreamCache[safeId] = Triple(innertube.first, innertube.second, now)
                return innertube
            }
        }

        // 2. Fallback: watch HTML regex scan
        val html = runCatching {
            NetClient.fetchText("https://www.youtube.com/watch?v=$safeId", timeoutMs = 6000L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return null
        val title = Regex("""<title>([^<]+)</title>""").find(html)?.groupValues?.getOrNull(1)
            ?.replace(" - YouTube", "")?.trim().orEmpty().ifBlank { "Trailer" }
        val urlMatch = Regex(""""url":"(https://[^"]*googlevideo\.com/videoplayback[^"]+)"""").find(html)?.groupValues?.getOrNull(1)
            ?.replace("\\u0026", "&")
        return if (!urlMatch.isNullOrBlank() && NetClient.isSafePublicHttpUrl(urlMatch)) {
            trailerDirectStreamCache[safeId] = Triple(urlMatch, title, now)
            urlMatch to title
        } else {
            null
        }
    }

    fun handleTrailerStream(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val ytId = req.queryParam("ytId").orEmpty().trim()
        if (!ytId.matches(Regex("""^[A-Za-z0-9_-]{11}$"""))) {
            res.sendJson(400, """{"ok":false,"error":"Invalid YouTube video ID"}""")
            return
        }
        val resolved = extractYoutubePlayable(ytId)
        if (resolved == null) {
            res.sendJson(404, """{"ok":false,"ytId":"$ytId","error":"Unable to resolve direct trailer stream"}""")
            return
        }
        val payload = JSONObject().apply {
            put("ok", true)
            put("ytId", ytId)
            put("streamUrl", resolved.first)
            put("mimeType", if (resolved.first.contains(".m3u8", true)) "application/x-mpegURL" else "video/mp4")
            put("title", resolved.second)
        }.toString()
        res.sendJson(200, payload)
    }

    // ==================== 1TAMILMV (MULTI-FORUM + 8 SECTIONS) ====================

    private fun canonicalOrigin(rawUrl: String, fallback: String): String = runCatching {
        val u = URI(rawUrl)
        val scheme = u.scheme?.lowercase(Locale.US) ?: "https"
        val host = u.host ?: return@runCatching fallback
        "$scheme://$host"
    }.getOrDefault(fallback)

    private fun emptyTmvBundle(): JSONObject = JSONObject()
        .put("tamil", JSONArray())
        .put("hollywood", JSONArray())
        .put("dubbed", JSONArray())
        .put("sections", JSONArray())
        .put("signature", "")
        .put("syncedAt", System.currentTimeMillis())
        .put("mirrorUsed", "")

    private fun readCachedTmvBundle(maxAgeMs: Long): JSONObject? {
        lastGoodTmvBundle?.takeIf {
            !it.optBoolean("isFallback", false) &&
                (it.optJSONArray("sections")?.length() ?: 0) > 0
        }?.let { mem ->
            val age = System.currentTimeMillis() - mem.optLong("syncedAt", 0L)
            if (age in 0L..maxAgeMs) return mem
        }
        val cachedStr = cache.read("tmv_bundle_v5", maxAgeMs) ?: return null
        val obj = runCatching { JSONObject(cachedStr) }.getOrNull() ?: return null
        if (obj.optBoolean("isFallback", false)) return null
        val mirrorUsed = obj.optString("mirrorUsed").lowercase(Locale.US)
        if (mirrorUsed.contains("1tamilblasters")) return null
        return if ((obj.optJSONArray("sections")?.length() ?: 0) > 0) {
            lastGoodTmvBundle = obj
            obj
        } else {
            null
        }
    }

    private fun resolveActiveTamilMvMirrorAndHome(): Pair<String, String>? {
        val candidates = (listOf(activeTmvMirror) + TAMILMV_MIRRORS).distinct()
        // 1. Fast CompletionService race without WebView CF bypass: return immediately on first valid hit
        val ecs = ExecutorCompletionService<Pair<String, String>?>(pool)
        val submitted = candidates.map { mirror ->
            ecs.submit(Callable<Pair<String, String>?> {
                val res = runCatching {
                    NetClient.fetchTextWithMeta(
                        url = "$mirror/",
                        referer = "$mirror/",
                        timeoutMs = 8_500L,
                        allowWebViewCfBypass = false,
                        requiredMarker = "/forums/topic/"
                    )
                }.getOrNull() ?: return@Callable null
                if (res.body.contains("/forums/topic/", true)) {
                    canonicalOrigin(res.finalUrl, mirror) to res.body
                } else {
                    null
                }
            })
        }
        val raceDeadline = System.currentTimeMillis() + 9_200L
        repeat(submitted.size) {
            val remMs = raceDeadline - System.currentTimeMillis()
            if (remMs <= 0L) return@repeat
            val done = runCatching { ecs.poll(remMs, TimeUnit.MILLISECONDS) }.getOrNull() ?: return@repeat
            val hit = runCatching { done.get() }.getOrNull()
            if (hit != null) {
                activeTmvMirror = hit.first
                for (s in submitted) {
                    if (s !== done) s.cancel(true)
                }
                return hit
            }
        }
        for (s in submitted) s.cancel(true)

        // 2. Fallback: WebView CF bypass across unique mirrors within a bounded budget
        val wvDeadline = System.currentTimeMillis() + 24_000L
        for (mirror in candidates) {
            val remBudget = wvDeadline - System.currentTimeMillis()
            if (remBudget < 4_500L) break
            val perMirrorWvTimeout = remBudget.coerceAtMost(11_000L)
            val res = runCatching {
                NetClient.fetchTextWithMeta(
                    url = "$mirror/",
                    referer = "$mirror/",
                    timeoutMs = 6_000L,
                    allowWebViewCfBypass = true,
                    context = context,
                    requiredMarker = "/forums/topic/",
                    webViewTimeoutMs = perMirrorWvTimeout
                )
            }.onFailure { err ->
                Log.w("MXTamilMV", "Mirror $mirror failed: ${err.message}")
            }.getOrNull()
            if (res != null && res.body.contains("/forums/topic/", true)) {
                val origin = canonicalOrigin(res.finalUrl, mirror)
                activeTmvMirror = origin
                return origin to res.body
            }
        }
        Log.w("MXTamilMV", "All ${candidates.size} 1TamilMV mirrors failed or were blocked")
        return null
    }

    private fun fetchTamilMvForumEntries(
        baseOrigin: String,
        forumPath: String,
        pages: Int,
        allowSeries: Boolean,
        retryPage1WithWebView: Boolean = false
    ): List<TamilMvEntry> {
        val cleanBase = if (forumPath.endsWith("/")) forumPath else "$forumPath/"
        val pageUrls = (1..pages.coerceAtLeast(1)).map { p ->
            if (p == 1) "$baseOrigin$cleanBase" else "${baseOrigin}${cleanBase}page/$p/"
        }
        val pageTasks = pageUrls.map { u ->
            Callable<List<TamilMvEntry>> {
                val html = runCatching {
                    NetClient.fetchText(
                        url = u,
                        referer = "$baseOrigin/",
                        timeoutMs = 8_000L,
                        allowWebViewCfBypass = false,
                        context = null
                    )
                }.getOrNull().orEmpty()
                if (html.contains("/forums/topic/", true)) {
                    parseTamilMvTopicsFromHtml(html, baseOrigin, allowSeries = allowSeries, requireTamil = true)
                } else {
                    emptyList()
                }
            }
        }
        val out = ArrayList<TamilMvEntry>()
        val seen = HashSet<String>()
        val futures = runCatching { pool.invokeAll(pageTasks, 9_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                for (item in runCatching { f.get() }.getOrNull().orEmpty()) {
                    if (seen.add(item.topicId)) out.add(item)
                }
            }
        }
        if (out.isEmpty() && retryPage1WithWebView && pageUrls.isNotEmpty()) {
            val wvRes = runCatching {
                NetClient.fetchTextWithMeta(
                    url = pageUrls.first(),
                    referer = "$baseOrigin/",
                    timeoutMs = 5_500L,
                    allowWebViewCfBypass = true,
                    context = context,
                    requiredMarker = "/forums/topic/",
                    webViewTimeoutMs = 9_500L
                )
            }.getOrNull()
            if (wvRes != null && wvRes.body.contains("/forums/topic/", true)) {
                val resolvedOrigin = canonicalOrigin(wvRes.finalUrl, baseOrigin)
                for (item in parseTamilMvTopicsFromHtml(wvRes.body, resolvedOrigin, allowSeries = allowSeries, requireTamil = true)) {
                    if (seen.add(item.topicId)) out.add(item)
                }
            }
        }
        return out
    }

    private fun fetchTamilMvHomeBundle(forceRefresh: Boolean = false): JSONObject {
        if (!forceRefresh) {
            readCachedTmvBundle(6 * 60_000L)?.let { return it }
        }

        // Singleflight deduplication so /home and /tamilmv-latest never run colliding crawls
        val holder = AtomicReference<Future<JSONObject>?>(null)
        val future: Future<JSONObject> = synchronized(tmvSingleflightLock) {
            val existing = tmvInFlight
            if (existing != null && !existing.isDone) {
                existing
            } else {
                val created = pool.submit(Callable<JSONObject> {
                    try {
                        fetchTamilMvHomeBundleLive()
                    } finally {
                        val self = holder.get()
                        synchronized(tmvSingleflightLock) {
                            if (self != null && tmvInFlight === self) {
                                tmvInFlight = null
                            }
                        }
                    }
                })
                holder.set(created)
                tmvInFlight = created
                created
            }
        }

        return runCatching { future.get(36_000L, TimeUnit.MILLISECONDS) }.getOrNull()
            ?: readCachedTmvBundle(24 * 60 * 60_000L)
            ?: emptyTmvBundle()
    }

    private fun fetchTamilMvHomeBundleLive(): JSONObject {
        val resolved = resolveActiveTamilMvMirrorAndHome()
        if (resolved == null) {
            readCachedTmvBundle(24 * 60 * 60_000L)?.let { staleReal ->
                Log.w("MXTamilMV", "Using stale real 1TamilMV cache instead of fallback")
                return staleReal
            }
            fetchTamilBlastersCatalogBundle(maxPages = 3)?.let { tb ->
                Log.w("MXTamilMV", "Using 1TamilBlasters fallback catalog (not overwriting 1TamilMV cache)")
                tb.put("isFallback", true)
                cache.write("tb_fallback_bundle_v1", tb.toString())
                return tb
            }
            return emptyTmvBundle()
        }

        val baseOrigin = resolved.first
        val homeHtml = resolved.second

        // Immediately parse homepage as a fast fallback so even if sub-forums stall or timeout, releases are ready
        val homeFallback = parseTamilMvHomepageHtml(homeHtml, baseOrigin)?.also { fb ->
            if ((fb.optJSONArray("sections")?.length() ?: 0) > 0) {
                val fbSigParts = ArrayList<String>()
                for (key in listOf("tamil", "hollywood", "dubbed")) {
                    val arr = fb.optJSONArray(key) ?: continue
                    val cap = minOf(10, arr.length())
                    for (i in 0 until cap) {
                        val id = arr.optJSONObject(i)?.optString("id").orEmpty()
                        if (id.isNotBlank()) fbSigParts.add(id)
                    }
                }
                fb.put("signature", fbSigParts.joinToString(","))
                fb.put("syncedAt", System.currentTimeMillis())
                fb.put("mirrorUsed", baseOrigin)
                if ((lastGoodTmvBundle?.optJSONArray("sections")?.length() ?: 0) == 0) {
                    lastGoodTmvBundle = fb
                }
            }
        }

        val homeEntries = parseTamilMvHomeStructuredHtml(homeHtml, baseOrigin, allowSeries = false, requireTamil = true)
            .ifEmpty { parseTamilMvTopicsFromHtml(homeHtml, baseOrigin, allowSeries = false, requireTamil = true) }

        val forumSpecs = listOf(
            Triple("/index.php?/forums/forum/11-web-hd-itunes-hd-bluray/", 2, false),
            Triple("/index.php?/forums/forum/17-hollywood-movies-in-multi-audios/", 2, false),
            Triple("/index.php?/forums/forum/12-hd-rips-dvd-rips-br-rips/", 2, false),
            Triple("/index.php?/forums/forum/10-predvd-dvdscr-cam-tc/", 2, false),
            Triple("/index.php?/forums/forum/14-hdtv-sdtv-hdtv-rips/", 1, false),
            Triple("/index.php?/forums/forum/13-dvd9-dvd5/", 1, false),
            Triple("/index.php?/forums/forum/19-web-series-tv-shows/", 2, true),
            Triple("/index.php?/forums/forum/55-web-series-tv-shows/", 2, true),
            Triple("/index.php?/forums/forum/66-web-series-tv-shows/", 1, true),
            Triple("/index.php?/forums/forum/33-web-series-tv-shows/", 1, true),
            Triple("/index.php?/forums/forum/44-web-series-tv-shows/", 1, true)
        )

        val forumTasks = forumSpecs.map { (path, pages, allowSeries) ->
            Callable<List<TamilMvEntry>> { fetchTamilMvForumEntries(baseOrigin, path, pages, allowSeries) }
        }
        val futures = runCatching { pool.invokeAll(forumTasks, 11_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        fun resAt(i: Int): List<TamilMvEntry> =
            if (i < futures.size && futures[i].isDone && !futures[i].isCancelled) {
                runCatching { futures[i].get() }.getOrNull().orEmpty()
            } else {
                emptyList()
            }

        var webHdEntries = resAt(0)
        var hollywoodEntries = resAt(1)
        var hdRipsEntries = resAt(2)
        val preDvdEntries = resAt(3)
        val hdtvEntries = resAt(4)
        val dvd9Entries = resAt(5)
        val seriesEntries = resAt(6)
        val engSeriesEntries = resAt(7)
        val hinSeriesEntries = resAt(8)
        val telSeriesEntries = resAt(9)
        val malSeriesEntries = resAt(10)

        // If OkHttp hit 403/JA3 mismatch on core sub-forums after WebView solved homepage, retry core page 1 via WebView
        if (webHdEntries.isEmpty() && hollywoodEntries.isEmpty() && hdRipsEntries.isEmpty() && preDvdEntries.isEmpty()) {
            Log.w("MXTamilMV", "Sub-forums returned empty on $baseOrigin, retrying core forums via WebView")
            webHdEntries = fetchTamilMvForumEntries(baseOrigin, forumSpecs[0].first, 1, false, retryPage1WithWebView = true)
            hollywoodEntries = fetchTamilMvForumEntries(baseOrigin, forumSpecs[1].first, 1, false, retryPage1WithWebView = true)
            hdRipsEntries = fetchTamilMvForumEntries(baseOrigin, forumSpecs[2].first, 1, false, retryPage1WithWebView = true)
        }

        val hollywoodIds = hollywoodEntries.map { it.topicId }.toHashSet()

        val rawTamil = dedupeTamilMvEntries(listOf(homeEntries, webHdEntries, preDvdEntries, hdRipsEntries))
            .filter { it.topicId !in hollywoodIds && !Regex("""\benglish\b""", RegexOption.IGNORE_CASE).containsMatchIn(it.rawTitle) }
        val rawHollywood = dedupeTamilMvEntries(listOf(hollywoodEntries))
        val rawDubbed = dedupeTamilMvEntries(
            listOf(
                hdRipsEntries.filter {
                    it.topicId !in hollywoodIds &&
                        (it.audioLanguages.size > 1 || DUBBED_ORIGIN_RX.containsMatchIn(it.rawTitle))
                },
                dedupeTamilMvEntries(listOf(webHdEntries, preDvdEntries, homeEntries)).filter {
                    it.topicId !in hollywoodIds &&
                        (it.audioLanguages.size > 1 || it.rawTitle.contains("dubbed", true))
                }
            )
        )
        val rawClassics = dedupeTamilMvEntries(listOf(hdtvEntries, dvd9Entries))
            .filter { it.topicId !in hollywoodIds }
        val rawDubbedSeries = dedupeTamilMvEntries(
            listOf(
                seriesEntries.filter { it.audioLanguages.size > 1 || DUBBED_SERIES_RX.containsMatchIn(it.rawTitle) },
                engSeriesEntries,
                hinSeriesEntries,
                telSeriesEntries,
                malSeriesEntries
            )
        )

        // Enrich all 8 sections in parallel with bounded mobile-friendly poster lookups
        val enrichTasks = listOf(
            Callable { entriesToMovies(rawTamil, "1TamilMV · Tamil", limit = 90, posterLookups = 6, isSeries = false) },
            Callable { entriesToMovies(rawHollywood, "1TamilMV · Hollywood", limit = 80, posterLookups = 6, isSeries = false) },
            Callable { entriesToMovies(rawDubbed, "1TamilMV · Dubbed", limit = 80, posterLookups = 6, isSeries = false) },
            Callable { entriesToMovies(webHdEntries, "1TamilMV · WEB-HD", limit = 80, posterLookups = 4, isSeries = false) },
            Callable { entriesToMovies(preDvdEntries, "1TamilMV · PreDVD", limit = 60, posterLookups = 4, isSeries = false) },
            Callable { entriesToMovies(rawClassics, "1TamilMV · HDTV & DVD", limit = 60, posterLookups = 4, isSeries = false) },
            Callable { entriesToMovies(rawDubbedSeries, "1TamilMV · Dubbed Series", limit = 90, posterLookups = 6, isSeries = true) },
            Callable { entriesToMovies(seriesEntries, "1TamilMV · Series", limit = 70, posterLookups = 6, isSeries = true) }
        )
        val enrichFutures = runCatching { pool.invokeAll(enrichTasks, 4_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        fun enrichedAt(i: Int, fallbackRaw: List<TamilMvEntry>, src: String, lim: Int, isSer: Boolean): List<JSONObject> {
            val done = if (i < enrichFutures.size && enrichFutures[i].isDone && !enrichFutures[i].isCancelled) {
                runCatching { enrichFutures[i].get() }.getOrNull()
            } else {
                null
            }
            return done ?: entriesToMovies(fallbackRaw, src, limit = lim, posterLookups = 0, isSeries = isSer)
        }

        var tamilItems = enrichedAt(0, rawTamil, "1TamilMV · Tamil", 90, false)
        var hollywoodItems = enrichedAt(1, rawHollywood, "1TamilMV · Hollywood", 80, false)
        var dubbedItems = enrichedAt(2, rawDubbed, "1TamilMV · Dubbed", 80, false)
        val webHdItems = enrichedAt(3, webHdEntries, "1TamilMV · WEB-HD", 80, false)
        val preDvdItems = enrichedAt(4, preDvdEntries, "1TamilMV · PreDVD", 60, false)
        val classicsItems = enrichedAt(5, rawClassics, "1TamilMV · HDTV & DVD", 60, false)
        val dubbedSeriesItems = enrichedAt(6, rawDubbedSeries, "1TamilMV · Dubbed Series", 90, true)
        val seriesItems = enrichedAt(7, seriesEntries, "1TamilMV · Series", 70, true)

        val sections = JSONArray()
        val presentSectionIds = HashSet<String>()
        if (tamilItems.isNotEmpty()) {
            sections.put(makeSection("tmv_tamil", "1TamilMV · Latest Tamil Movies", "${tamilItems.size} Tamil Audio", "1TamilMV", tamilItems))
            presentSectionIds.add("tmv_tamil")
        }
        if (hollywoodItems.isNotEmpty()) {
            sections.put(makeSection("tmv_hollywood", "1TamilMV · Hollywood Tamil", "${hollywoodItems.size} Multi-Audio", "1TamilMV", hollywoodItems))
            presentSectionIds.add("tmv_hollywood")
        }
        if (dubbedItems.isNotEmpty()) {
            sections.put(makeSection("tmv_dubbed", "1TamilMV · Tamil Dubbed", "${dubbedItems.size} Dubbed HD", "1TamilMV", dubbedItems))
            presentSectionIds.add("tmv_dubbed")
        }
        if (dubbedSeriesItems.isNotEmpty()) {
            sections.put(makeSection("tmv_dubbed_series", "1TamilMV · Tamil Dubbed Web Series", "${dubbedSeriesItems.size} Dubbed & Multi-Audio Shows", "1TamilMV", dubbedSeriesItems))
            presentSectionIds.add("tmv_dubbed_series")
        }
        if (webHdItems.isNotEmpty()) {
            sections.put(makeSection("tmv_webhd", "1TamilMV · 4K UHD & WEB-HD Tamil", "${webHdItems.size} HD releases", "1TamilMV", webHdItems))
            presentSectionIds.add("tmv_webhd")
        }
        if (preDvdItems.isNotEmpty()) {
            sections.put(makeSection("tmv_predvd", "1TamilMV · Theater / PreDVD", "${preDvdItems.size} releases", "1TamilMV", preDvdItems))
            presentSectionIds.add("tmv_predvd")
        }
        if (classicsItems.isNotEmpty()) {
            sections.put(makeSection("tmv_classics", "1TamilMV · HDTV & DVD Classics", "${classicsItems.size} hits", "1TamilMV", classicsItems))
            presentSectionIds.add("tmv_classics")
        }
        if (seriesItems.isNotEmpty()) {
            sections.put(makeSection("tmv_series", "1TamilMV · Tamil Web Series", "${seriesItems.size} shows", "1TamilMV", seriesItems))
            presentSectionIds.add("tmv_series")
        }

        // Fill any missing core section directly from the already-fetched homepage HTML
        if (homeFallback != null) {
            homeFallback.optJSONArray("sections")?.let { fbSecs ->
                for (i in 0 until fbSecs.length()) {
                    val fbSec = fbSecs.optJSONObject(i) ?: continue
                    val fbId = fbSec.optString("id")
                    if (fbId.isNotBlank() && presentSectionIds.add(fbId)) {
                        sections.put(fbSec)
                    }
                }
            }
            if (tamilItems.isEmpty()) {
                val arr = homeFallback.optJSONArray("tamil")
                if (arr != null) tamilItems = List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
            }
            if (hollywoodItems.isEmpty()) {
                val arr = homeFallback.optJSONArray("hollywood")
                if (arr != null) hollywoodItems = List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
            }
            if (dubbedItems.isEmpty()) {
                val arr = homeFallback.optJSONArray("dubbed")
                if (arr != null) dubbedItems = List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
            }
        }

        if (sections.length() == 0) {
            readCachedTmvBundle(24 * 60 * 60_000L)?.let { return it }
            fetchTamilBlastersCatalogBundle(maxPages = 3)?.let { tb ->
                Log.w("MXTamilMV", "1TamilMV yielded 0 sections; using 1TamilBlasters fallback catalog (not overwriting 1TamilMV cache)")
                tb.put("isFallback", true)
                cache.write("tb_fallback_bundle_v1", tb.toString())
                return tb
            }
            return emptyTmvBundle()
        }

        val sigParts = ArrayList<String>()
        for (m in tamilItems.take(10)) sigParts.add(m.optString("id"))
        for (m in hollywoodItems.take(10)) sigParts.add(m.optString("id"))
        for (m in dubbedItems.take(10)) sigParts.add(m.optString("id"))

        val bundle = JSONObject().apply {
            put("tamil", toJsonArray(tamilItems))
            put("hollywood", toJsonArray(hollywoodItems))
            put("dubbed", toJsonArray(dubbedItems))
            put("sections", sections)
            put("signature", sigParts.joinToString(","))
            put("syncedAt", System.currentTimeMillis())
            put("mirrorUsed", baseOrigin)
        }
        lastGoodTmvBundle = bundle
        cache.write("tmv_bundle_v5", bundle.toString())
        return bundle
    }

    private fun parseTamilMvHomeStructuredHtml(
        html: String,
        baseOrigin: String,
        allowSeries: Boolean,
        requireTamil: Boolean
    ): List<TamilMvEntry> {
        val rowRx = Regex(
            """<strong[^>]*>([\s\S]{3,180}?)</strong>\s*(?:<strong>\s*)?<a[^>]+href=["']([^"']*/forums/topic/(\d+)-([^"'#?/]+)[^"']*)["'][^>]*>([\s\S]*?)</a>""",
            RegexOption.IGNORE_CASE
        )
        val entries = ArrayList<TamilMvEntry>()
        val seenIds = HashSet<String>()
        for (m in rowRx.findAll(html)) {
            val heading = stripHtmlTags(m.groupValues[1]).trim()
            val rawHref = m.groupValues[2].trim().replace("&amp;", "&").substringBefore('#')
            val fullUrl = resolveUrl(baseOrigin, rawHref) ?: continue
            val tid = m.groupValues[3].trim()
            val slug = m.groupValues[4].trim()
            val specText = stripHtmlTags(m.groupValues[5]).trim()
            if (tid.isEmpty() || tid == "183" || !seenIds.add(tid)) continue
            if (heading.length < 3) continue
            val combined = "$heading $specText ${slug.replace('-', ' ')}"
            if (NON_MOVIE_ENTRY_RX.containsMatchIn(combined)) continue
            if (requireTamil && !TAMIL_ONLY_RX.containsMatchIn(combined)) continue

            val isSeries = SERIES_EPISODE_RX.containsMatchIn(combined)
            if (!allowSeries && isSeries) continue

            val cleanName = cleanMovieTitle(heading)
            if (cleanName.length < 2) continue
            val year = YEAR_RX.find(combined)?.groupValues?.getOrNull(1).orEmpty()
            val quality = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)?.let {
                if (it == "2160P" || it == "4K") "4K" else it.lowercase(Locale.US)
            } ?: "HD"
            val langs = extractAudioLanguages(combined).toMutableList()
            if (requireTamil && !langs.contains("Tamil")) langs.add(0, "Tamil")
            if (langs.isEmpty()) langs.add("Tamil")

            entries.add(TamilMvEntry(tid, fullUrl, "$heading $specText".trim(), cleanName, year, langs, quality, isSeries))
        }
        return entries
    }

    private fun titleFromTopicSlug(slug: String): String {
        val cleaned = slug.replace('-', ' ')
            .replace(Regex("""\b(?:19\d{2}|20\d{2})\b.*$"""), "")
            .replace(Regex("""\s+"""), " ")
            .trim()
        return cleaned.split(' ').filter { it.isNotBlank() }.joinToString(" ") { w ->
            w.replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.US) else it.toString() }
        }
    }

    private fun parseTamilMvTopicsFromHtml(
        html: String,
        baseOrigin: String,
        allowSeries: Boolean,
        requireTamil: Boolean
    ): List<TamilMvEntry> {
        val topicRx = Regex("""<a[^>]+href=["']([^"']*/forums/topic/(\d+)-([^"'#?/]+)[^"']*)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val entries = ArrayList<TamilMvEntry>()
        val seenIds = HashSet<String>()

        for (m in topicRx.findAll(html)) {
            val rawHref = m.groupValues[1].trim()
                .replace("&amp;", "&")
                .substringBefore('#')
                .replace(Regex("""&do=findComment(?:&comment=\d+)?""", RegexOption.IGNORE_CASE), "")
            val fullUrl = resolveUrl(baseOrigin, rawHref) ?: continue
            val tid = m.groupValues[2].trim()
            val slug = m.groupValues[3].trim()
            if (tid.isEmpty() || tid == "183" || !seenIds.add(tid)) continue
            val rawText = stripHtmlTags(m.groupValues[4]).trim()
            if (rawText.length < 10 || Regex("""^(?:go to|page|last|view|reply|started by)""", RegexOption.IGNORE_CASE).containsMatchIn(rawText)) {
                continue
            }
            val combined = "$rawText ${slug.replace('-', ' ')}"
            if (NON_MOVIE_ENTRY_RX.containsMatchIn(combined)) continue
            if (requireTamil && !TAMIL_ONLY_RX.containsMatchIn(combined)) continue

            val isSeries = SERIES_EPISODE_RX.containsMatchIn(combined)
            if (!allowSeries && isSeries) continue

            val cleanName = if (rawText.trimStart().startsWith("[")) {
                titleFromTopicSlug(slug)
            } else {
                cleanMovieTitle(rawText)
            }
            if (cleanName.length < 2) continue
            val year = YEAR_RX.find(combined)?.groupValues?.getOrNull(1).orEmpty()
            val quality = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)?.let {
                if (it == "2160P" || it == "4K") "4K" else it.lowercase(Locale.US)
            } ?: "HD"
            val langs = extractAudioLanguages(combined).toMutableList()
            if (requireTamil && !langs.contains("Tamil")) langs.add(0, "Tamil")
            if (langs.isEmpty()) langs.add("Tamil")

            entries.add(TamilMvEntry(tid, fullUrl, rawText, cleanName, year, langs, quality, isSeries))
        }
        return entries
    }

    private fun dedupeTamilMvEntries(lists: List<List<TamilMvEntry>>): List<TamilMvEntry> {
        val seen = HashSet<String>()
        val out = ArrayList<TamilMvEntry>()
        for (list in lists) {
            for (e in list) {
                if (seen.add(e.topicId)) out.add(e)
            }
        }
        return out
    }

    private fun entriesToMovies(
        entries: List<TamilMvEntry>,
        catalogSource: String,
        limit: Int,
        posterLookups: Int,
        isSeries: Boolean
    ): List<JSONObject> {
        val slice = entries.take(limit)
        if (slice.isEmpty()) return emptyList()
        val headCount = minOf(posterLookups, slice.size)
        val metaMap = ConcurrentHashMap<Int, JSONObject>()
        if (headCount > 0) {
            val lookupTasks = (0 until headCount).map { idx ->
                Callable<Unit> {
                    val e = slice[idx]
                    lookupPosterMetaByTitle(e.cleanName, e.year, isSeries)?.let { metaMap[idx] = it }
                }
            }
            runCatching { pool.invokeAll(lookupTasks, 4_200L, TimeUnit.MILLISECONDS) }
        }

        val out = ArrayList<JSONObject>(slice.size)
        val seenNormTitles = HashSet<String>()
        for ((idx, e) in slice.withIndex()) {
            val normKey = "${normalizeMatch(e.cleanName)}|${e.year}"
            if (normKey.length > 2 && !seenNormTitles.add(normKey)) continue
            val meta = metaMap[idx]
            val isMulti = e.audioLanguages.size > 1
            val badge = if (isMulti) "TAM+${e.audioLanguages.size - 1}" else "TAMIL"
            val item = JSONObject().apply {
                put("id", "tmv:${e.topicId}")
                meta?.optString("imdbId")?.takeIf { it.startsWith("tt") }?.let { put("imdbId", it) }
                put("topicUrl", e.topicUrl)
                put("name", e.cleanName)
                meta?.optString("posterUrl")?.takeIf { it.isNotBlank() }?.let { put("posterUrl", it) }
                val bg = meta?.optString("backgroundUrl")?.takeIf { it.isNotBlank() } ?: meta?.optString("posterUrl")
                if (!bg.isNullOrBlank()) put("backgroundUrl", bg)
                if (e.year.isNotBlank()) put("releaseYear", e.year)
                val desc = meta?.optString("description")?.takeIf { it.isNotBlank() }
                    ?: "${e.rawTitle} · Audio: ${e.audioLanguages.joinToString(" + ")}"
                put("description", desc)
                meta?.optString("imdbRating")?.takeIf { it.isNotBlank() }?.let { put("imdbRating", it) }
                meta?.optJSONArray("genres")?.takeIf { it.length() > 0 }?.let { put("genres", it) }
                put("catalogSource", catalogSource)
                put("qualityBadge", e.qualityBadge)
                put("audioBadge", badge)
                put("isMultiAudio", isMulti)
                put("hasTamilAudio", e.audioLanguages.contains("Tamil") || TAMIL_ONLY_RX.containsMatchIn(e.rawTitle))
                put("isSeries", isSeries || e.isSeries)
            }
            out.add(item)
        }
        return out
    }

    private fun parseTamilMvHomepageHtml(html: String, baseOrigin: String): JSONObject? {
        val allEntries = parseTamilMvHomeStructuredHtml(html, baseOrigin, allowSeries = true, requireTamil = false)
            .ifEmpty { parseTamilMvTopicsFromHtml(html, baseOrigin, allowSeries = true, requireTamil = false) }
        if (allEntries.isEmpty()) return null
        val tamil = entriesToMovies(
            allEntries.filter { !it.isSeries && !it.rawTitle.contains("dubbed", true) && !it.rawTitle.contains("english", true) && (it.audioLanguages.contains("Tamil") || TAMIL_ONLY_RX.containsMatchIn(it.rawTitle)) },
            "1TamilMV Live", limit = 60, posterLookups = 0, isSeries = false
        )
        val dubbed = entriesToMovies(
            allEntries.filter { !it.isSeries && (it.rawTitle.contains("dubbed", true) || (it.audioLanguages.contains("Tamil") && it.audioLanguages.size > 1)) },
            "1TamilMV · Dubbed", limit = 40, posterLookups = 0, isSeries = false
        )
        val hollywood = entriesToMovies(
            allEntries.filter { !it.isSeries && (it.rawTitle.contains("english", true) || it.rawTitle.contains("hollywood", true)) },
            "1TamilMV · Hollywood", limit = 40, posterLookups = 0, isSeries = false
        )
        val series = entriesToMovies(
            allEntries.filter { it.isSeries },
            "1TamilMV · Series", limit = 40, posterLookups = 0, isSeries = true
        )
        val sections = JSONArray()
        if (tamil.isNotEmpty()) sections.put(makeSection("tmv_tamil", "1TamilMV · Latest Tamil Movies", "${tamil.size} Tamil Audio", "1TamilMV", tamil))
        if (hollywood.isNotEmpty()) sections.put(makeSection("tmv_hollywood", "1TamilMV · Hollywood Tamil", "${hollywood.size} Multi-Audio", "1TamilMV", hollywood))
        if (dubbed.isNotEmpty()) sections.put(makeSection("tmv_dubbed", "1TamilMV · Tamil Dubbed", "${dubbed.size} Dubbed HD", "1TamilMV", dubbed))
        if (series.isNotEmpty()) sections.put(makeSection("tmv_series", "1TamilMV · Tamil Web Series", "${series.size} shows", "1TamilMV", series))
        return JSONObject().apply {
            put("tamil", toJsonArray(tamil))
            put("hollywood", toJsonArray(hollywood))
            put("dubbed", toJsonArray(dubbed))
            put("sections", sections)
        }
    }

    private fun scrapeTamilMvTopic(topicId: String, topicUrlHint: String?): Pair<List<JSONObject>, String?> {
        val out = ArrayList<JSONObject>()
        var foundImdb: String? = null
        val mirrorOrder = (listOf(activeTmvMirror) + TAMILMV_MIRRORS).distinct()
        var hintPathAndQuery: String? = null
        val cleanHint = topicUrlHint
            ?.replace("&amp;", "&")
            ?.substringBefore('#')
            ?.replace(Regex("""&do=findComment(?:&comment=\d+)?""", RegexOption.IGNORE_CASE), "")
            ?.takeIf { it.contains("/forums/topic/") }
        if (!cleanHint.isNullOrBlank()) {
            hintPathAndQuery = runCatching {
                val u = URI(cleanHint)
                val p = u.rawPath.orEmpty()
                val q = u.rawQuery?.let { "?$it" }.orEmpty()
                if (p.isNotBlank()) "$p$q" else null
            }.getOrNull()
        }

        // Build one canonical candidate URL per distinct mirror for fast parallel racing
        val raceUrls = LinkedHashSet<String>()
        if (!cleanHint.isNullOrBlank()) raceUrls.add(cleanHint)
        if (!hintPathAndQuery.isNullOrBlank()) {
            for (m in mirrorOrder) raceUrls.add("$m$hintPathAndQuery")
        } else {
            for (m in mirrorOrder) raceUrls.add("$m/index.php?/forums/topic/$topicId-release/")
        }

        val fetchedPages = ArrayList<Pair<String, String>>()
        // Phase 1: fast parallel race without WebView CF bypass
        val ecs = ExecutorCompletionService<Pair<String, String>?>(pool)
        val submitted = raceUrls.take(5).map { candidateUrl ->
            ecs.submit(Callable<Pair<String, String>?> {
                val origin = canonicalOrigin(candidateUrl, activeTmvMirror)
                val res = runCatching {
                    NetClient.fetchTextWithMeta(
                        url = candidateUrl,
                        referer = "$origin/",
                        timeoutMs = 4_500L,
                        allowWebViewCfBypass = false,
                        requiredMarker = "cPost_contentWrap"
                    )
                }.getOrNull() ?: return@Callable null
                if (res.body.contains("magnet:", true) ||
                    res.body.contains("download-button", true) ||
                    res.body.contains("download-btn", true) ||
                    res.body.contains("cPost_contentWrap", true)
                ) {
                    canonicalOrigin(res.finalUrl, origin) to res.body
                } else {
                    null
                }
            })
        }
        val raceDeadline = System.currentTimeMillis() + 5_000L
        for (i in submitted.indices) {
            val remMs = raceDeadline - System.currentTimeMillis()
            if (remMs <= 0L) break
            val done = runCatching { ecs.poll(remMs, TimeUnit.MILLISECONDS) }.getOrNull() ?: break
            val hit = runCatching { done.get() }.getOrNull()
            if (hit != null) {
                fetchedPages.add(hit)
                activeTmvMirror = hit.first
                for (s in submitted) {
                    if (s !== done) s.cancel(true)
                }
                break
            }
        }
        for (s in submitted) s.cancel(true)

        // Phase 2: fallback directly to Chromium WebView on top 2 distinct mirrors (no wasted OkHttp retry)
        if (fetchedPages.isEmpty()) {
            val fallbackTargets = LinkedHashSet<String>()
            if (!cleanHint.isNullOrBlank()) fallbackTargets.add(cleanHint)
            if (!hintPathAndQuery.isNullOrBlank()) {
                for (m in mirrorOrder) fallbackTargets.add("$m$hintPathAndQuery")
            }
            for (m in mirrorOrder) {
                fallbackTargets.add("$m/index.php?/forums/topic/$topicId-release/")
            }
            val wvDeadline = System.currentTimeMillis() + 16_000L
            for (url in fallbackTargets.take(2)) {
                val remBudget = wvDeadline - System.currentTimeMillis()
                if (remBudget < 4_200L) break
                val origin = canonicalOrigin(url, activeTmvMirror)
                val res = runCatching {
                    NetClient.fetchTextWithMeta(
                        url = url,
                        referer = "$origin/",
                        timeoutMs = 11_000L,
                        allowWebViewCfBypass = true,
                        context = context,
                        requiredMarker = "cPost_contentWrap",
                        webViewTimeoutMs = remBudget.coerceAtMost(11_000L),
                        skipOkHttp = true
                    )
                }.getOrNull() ?: continue
                if (res.body.isNotBlank()) {
                    val resolvedOrigin = canonicalOrigin(res.finalUrl, origin)
                    fetchedPages.add(resolvedOrigin to res.body)
                    activeTmvMirror = resolvedOrigin
                    break
                }
            }
        }

        for ((origin, html) in fetchedPages) {
            val url = cleanHint ?: "$origin/index.php?/forums/topic/$topicId-release/"
            if (foundImdb == null) {
                foundImdb = Regex("""imdb\.com/title/(tt\d{5,12})""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            }

            // Magnets (supports 40-char hex and 32-char base32 infohashes)
            val magRx = Regex("""href=["'](magnet:\?xt=urn:btih:[^"']+)["']""", RegexOption.IGNORE_CASE)
            var idx = 1
            val seenMagHashes = HashSet<String>()
            for (mm in magRx.findAll(html)) {
                val magnet = mm.groupValues[1].replace("&amp;", "&")
                val hashRaw = Regex("""urn:btih:([a-fA-F0-9]{32,40}|[A-Za-z2-7]{32})""", RegexOption.IGNORE_CASE)
                    .find(magnet)?.groupValues?.getOrNull(1)
                    ?: INFOHASH_RX.find(magnet)?.groupValues?.getOrNull(1)
                    ?: continue
                val hash = hashRaw.lowercase(Locale.US)
                if (!seenMagHashes.add(hash)) continue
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
                val langs = extractAudioLanguages(dn).ifEmpty { listOf("Tamil") }
                val langsArr = JSONArray()
                for (l in langs) langsArr.put(l)
                val isMulti = langs.size > 1 || dn.contains("dual", true) || dn.contains("multi", true)
                out.add(JSONObject().apply {
                    put("id", "tmv_mag_${topicId}_${idx++}")
                    put("title", dn)
                    put("displayTitle", "$dn [1TamilMV]")
                    put("sourceAddon", "1TamilMV")
                    put("providerName", "1TamilMV")
                    put("qualityLabel", q)
                    put("qualityRank", qualityRank(q))
                    put("audioLabel", if (isMulti) inferAudioLabel(dn) else langs.first())
                    put("audioLanguages", langsArr)
                    put("isTamilOrDual", true)
                    put("isPureTamil", !isMulti)
                    put("isMultiAudio", isMulti)
                    if (sz != null) put("sizeLabel", sz)
                    put("seeders", 35)
                    put("infoHash", hash)
                    put("filename", dn)
                    put("referer", url)
                    put("sourcesTrackers", trackersArr)
                    put("fastPlayScore", when (q.uppercase(Locale.US)) {
                        "1080P" -> 2600
                        "720P" -> 1950
                        else -> 1800
                    })
                })
            }

            // Direct & wrapper host links (cyberloom, stackmint, messycloud, juicybits, GDrive, Pixeldrain, GoFile, download-button, etc.)
            val seenDl = HashSet<String>()
            val postScopeStart = html.indexOf("cPost_contentWrap").takeIf { it >= 0 }
                ?: html.indexOf("""data-role="commentContent"""").takeIf { it >= 0 }
                ?: 0
            val postHtml = html.substring(postScopeStart)
            val anchorDlRx = Regex("""<a\b([^>]*href=["'](https?://[^"']+)["'][^>]*)>([\s\S]{0,1800}?)</a>""", RegexOption.IGNORE_CASE)
            for (dm in anchorDlRx.findAll(postHtml)) {
                val attrs = dm.groupValues[1]
                val dlUrl = dm.groupValues[2].replace("&amp;", "&").trim()
                val innerHtml = dm.groupValues[3]
                if (!NetClient.isSafePublicHttpUrl(dlUrl) || !seenDl.add(dlUrl)) continue
                val lowerUrl = dlUrl.lowercase(Locale.US)
                val hostOnly = runCatching { URI(dlUrl).host?.lowercase(Locale.US).orEmpty() }.getOrDefault("")
                if (hostOnly.isBlank() || IGNORED_DIRECT_HOST_RX.containsMatchIn(hostOnly)) continue
                if (Regex("""\.(?:jpg|jpeg|png|gif|webp|svg|ico|css|js)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(lowerUrl)) continue
                if (Regex("""/(?:image|img)/[^/?#]*(?:vlcsnap|\.[a-z0-9]{4,})""", RegexOption.IGNORE_CASE).containsMatchIn(lowerUrl)) continue

                val anchorText = stripHtmlTags(innerHtml.replace(Regex("""<svg[\s\S]*?</svg>""", RegexOption.IGNORE_CASE), " ")).trim()
                val isDownloadBtn = attrs.contains("download-button", true) || attrs.contains("download-btn", true)
                if (anchorText.isEmpty() && innerHtml.contains("<img", true) && !isDownloadBtn) continue

                val isKnownDirectOrWrapper = DIRECT_HOST_RX.containsMatchIn(hostOnly) ||
                    Regex("""\.(?:mp4|mkv|webm|m4v|avi|mov)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(lowerUrl)
                val mentionsDirectLabel = isDownloadBtn || Regex(
                    """\b(direct\s*link|direct\s*download|g[\s._-]*drive|google[\s._-]*drive|download\s*now|fast\s*download|watch\s*online|mirror|server\s*\d+)\b""",
                    RegexOption.IGNORE_CASE
                ).containsMatchIn(anchorText)
                if (!isKnownDirectOrWrapper && !mentionsDirectLabel) continue

                // Pair each DIRECT LINK button with the immediately preceding magnet:?xt=...&dn=... metadata
                val beforeSlice = postHtml.substring((dm.range.first - 2200).coerceAtLeast(0), dm.range.first)
                val prevDnRaw = Regex("""(?:\?|&amp;|&)dn=([^&"'<>]+)""", RegexOption.IGNORE_CASE)
                    .findAll(beforeSlice).lastOrNull()?.groupValues?.getOrNull(1).orEmpty()
                val prevDn = if (prevDnRaw.isNotBlank()) {
                    runCatching { URLDecoder.decode(prevDnRaw.replace("+", " "), "UTF-8") }.getOrDefault(prevDnRaw)
                } else ""
                val metaText = "$anchorText $prevDn $dlUrl"
                val sz = SIZE_RX.find(prevDn)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)
                    ?: SIZE_RX.find(anchorText)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)
                val q = QUALITY_RX.find(metaText)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)?.let {
                    if (it == "2160P" || it == "4K") "4K" else it.lowercase(Locale.US)
                } ?: run {
                    val mbVal = Regex("""^([\d.]+)\s*MB$""", RegexOption.IGNORE_CASE)
                        .find(sz.orEmpty())?.groupValues?.getOrNull(1)?.toDoubleOrNull()
                    when {
                        mbVal != null && mbVal > 0 && mbVal <= 320.0 -> "360p"
                        mbVal != null && mbVal > 0 && mbVal <= 950.0 -> "480p"
                        prevDn.isNotBlank() -> "HD"
                        else -> "1080p"
                    }
                }
                val langs = extractAudioLanguages(metaText).ifEmpty { listOf("Tamil") }
                val isGd = dlUrl.contains("drive.google.com", true) || dlUrl.contains("drive.usercontent.google.com", true)
                val isWrapper = !Regex("""\.(?:mp4|mkv|webm|m4v|avi|mov)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(lowerUrl) && !isGd
                val providerLabel = when {
                    isGd -> "1TamilMV · Google Drive"
                    isWrapper -> "1TamilMV · Ad-Cross Direct"
                    else -> "1TamilMV · Direct Link"
                }
                val titleText = when {
                    prevDn.isNotBlank() -> "$q${if (!sz.isNullOrBlank()) " · $sz" else ""} · ${anchorText.ifBlank { "DIRECT LINK" }}"
                    anchorText.length > 3 -> "$anchorText ($q)"
                    isGd -> "1TamilMV GDrive Direct ($q)"
                    else -> "1TamilMV Direct Download ($q)"
                }
                val qBoost = when (q) {
                    "1080p" -> 340
                    "720p" -> 190
                    "4K" -> 70
                    else -> 100
                }
                out.add(makeStreamObj(
                    id = "tmv_dl_${topicId}_${idx++}",
                    title = titleText,
                    providerName = providerLabel,
                    sourceAddon = "1TamilMV Direct",
                    qualityLabel = q,
                    audioLabel = if (langs.size > 1) langs.joinToString(" + ") else "Tamil",
                    audioLanguages = langs,
                    pendingResolveUrl = dlUrl,
                    needsResolve = true,
                    referer = url,
                    fallbackOpenUrl = dlUrl,
                    isGoogleDrive = isGd,
                    sizeLabel = sz,
                    fastPlayScore = (if (isGd) 9650 else 9250) + qBoost
                ).apply {
                    if (isWrapper) put("isMultiHopAdLink", true)
                    if (prevDn.isNotBlank()) put("filename", prevDn)
                })
            }
            if (out.isNotEmpty()) {
                activeTmvMirror = origin
                break
            }
        }
        return out to foundImdb
    }

    private fun tamilMvEntriesToSearchJson(entries: List<TamilMvEntry>): List<JSONObject> {
        return entries.map { e ->
            val isMulti = e.audioLanguages.size > 1
            val badge = if (isMulti) "TAM+${e.audioLanguages.size - 1}" else "TAMIL"
            JSONObject().apply {
                put("id", "tmv:${e.topicId}")
                put("topicUrl", e.topicUrl)
                put("rawTitle", e.rawTitle)
                put("name", e.cleanName)
                if (e.year.isNotBlank()) put("releaseYear", e.year)
                put("catalogSource", "1TamilMV Search")
                put("qualityBadge", e.qualityBadge)
                put("audioBadge", badge)
                put("isMultiAudio", isMulti)
                put("hasTamilAudio", e.audioLanguages.contains("Tamil") || TAMIL_ONLY_RX.containsMatchIn(e.rawTitle))
                put("isSeries", e.isSeries)
            }
        }
    }

    private fun searchTamilMv(query: String): List<JSONObject> {
        val cleaned = cleanTitleForSearch(query)
        if (cleaned.length < 2) return emptyList()
        val encoded = URLEncoder.encode(cleaned, "UTF-8")
        val mirrors = (listOf(activeTmvMirror) + TAMILMV_MIRRORS).distinct()

        // 1. Fast parallel race across mirrors without WebView CF bypass
        val ecs = ExecutorCompletionService<Pair<String, List<TamilMvEntry>>?>(pool)
        val submitted = mirrors.map { mirror ->
            ecs.submit(Callable<Pair<String, List<TamilMvEntry>>?> {
                val res = runCatching {
                    NetClient.fetchTextWithMeta(
                        url = "$mirror/index.php?/search/&q=$encoded&type=forums_topic&sortby=newest",
                        referer = "$mirror/",
                        timeoutMs = 4_500L,
                        allowWebViewCfBypass = false,
                        requiredMarker = "/forums/topic/"
                    )
                }.getOrNull() ?: return@Callable null
                if (!res.body.contains("/forums/topic/", true)) return@Callable null
                val resolvedOrigin = canonicalOrigin(res.finalUrl, mirror)
                val entries = parseTamilMvTopicsFromHtml(res.body, resolvedOrigin, allowSeries = true, requireTamil = false)
                if (entries.isNotEmpty()) resolvedOrigin to entries else null
            })
        }
        val deadline = System.currentTimeMillis() + 5_000L
        repeat(submitted.size) {
            val remMs = deadline - System.currentTimeMillis()
            if (remMs <= 0L) return@repeat
            val done = runCatching { ecs.poll(remMs, TimeUnit.MILLISECONDS) }.getOrNull() ?: return@repeat
            val hit = runCatching { done.get() }.getOrNull()
            if (hit != null) {
                activeTmvMirror = hit.first
                for (s in submitted) {
                    if (s !== done) s.cancel(true)
                }
                return tamilMvEntriesToSearchJson(hit.second)
            }
        }
        for (s in submitted) s.cancel(true)

        // 2. Fallback: jump directly to Chromium WebView across top 3 unique mirrors (no wasted OkHttp retry)
        val wvDeadline = System.currentTimeMillis() + 15_000L
        for (mirror in mirrors.take(3)) {
            val remBudget = wvDeadline - System.currentTimeMillis()
            if (remBudget < 4_200L) break
            val res = runCatching {
                NetClient.fetchTextWithMeta(
                    url = "$mirror/index.php?/search/&q=$encoded&type=forums_topic&sortby=newest",
                    referer = "$mirror/",
                    timeoutMs = 10_500L,
                    allowWebViewCfBypass = true,
                    context = context,
                    requiredMarker = "/forums/topic/",
                    webViewTimeoutMs = remBudget.coerceAtMost(10_500L),
                    skipOkHttp = true
                )
            }.getOrNull() ?: continue
            val resolvedOrigin = canonicalOrigin(res.finalUrl, mirror)
            val entries = parseTamilMvTopicsFromHtml(res.body, resolvedOrigin, allowSeries = true, requireTamil = false)
            if (entries.isNotEmpty()) {
                activeTmvMirror = resolvedOrigin
                return tamilMvEntriesToSearchJson(entries)
            }
        }
        return emptyList()
    }

    // ==================== 1TAMILBLASTERS FALLBACK (PARITY WITH NODE SERVER) ====================

    private fun sha1Short(input: String): String {
        return runCatching {
            val bytes = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
            bytes.joinToString("") { "%02x".format(it) }.take(10)
        }.getOrElse { Integer.toHexString(input.hashCode()).take(10) }
    }

    private fun isTamilBlastersWrapperUrl(rawUrl: String): Boolean {
        val lower = rawUrl.lowercase(Locale.US)
        return lower.contains("/files/") && lower.contains("1tamilblasters")
    }

    private fun fetchTamilBlastersCatalogBundle(maxPages: Int = 3): JSONObject? {
        val safePages = maxPages.coerceIn(1, 3)
        var base = getActiveMirrorFor("tamilblasters")
        fun loadFromBase(origin: String): List<TamilMvEntry> {
            val pageUrls = (1..safePages).map { p ->
                if (p == 1) "$origin/" else "$origin/page/$p/"
            }
            val htmlTasks = pageUrls.map { u ->
                Callable<String> {
                    runCatching {
                        NetClient.fetchText(
                            url = u,
                            referer = "$origin/",
                            timeoutMs = 6_500L,
                            allowWebViewCfBypass = true,
                            context = context,
                            webViewTimeoutMs = 7_500L
                        )
                    }.getOrDefault("")
                }
            }
            val futures = runCatching { pool.invokeAll(htmlTasks, 10_000L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
            val list = ArrayList<TamilMvEntry>()
            val seenSlugs = HashSet<String>()
            for (f in futures) {
                if (!f.isDone || f.isCancelled) continue
                val html = runCatching { f.get() }.getOrDefault("")
                if (!html.contains("<article", ignoreCase = true)) continue
                for (e in parseTamilBlastersCatalogHtml(html)) {
                    if (seenSlugs.add(e.topicId)) list.add(e)
                }
            }
            return list
        }

        var entries = loadFromBase(base)
        if (entries.isEmpty()) {
            val rotated = rotateMirrorFor("tamilblasters", base)
            if (rotated != base) {
                base = rotated
                entries = loadFromBase(base)
            }
        }
        if (entries.isEmpty()) return null

        val tamilItems = entries.filter { !it.isSeries && !it.rawTitle.contains("english", true) }
            .map { tbEntryToJson(it, "1TamilBlasters · Tamil") }
        val hollywoodItems = entries.filter { !it.isSeries && it.audioLanguages.contains("English") }
            .map { tbEntryToJson(it, "1TamilBlasters · Hollywood") }
        val dubbedItems = entries.filter { !it.isSeries && it.audioLanguages.size > 1 }
            .map { tbEntryToJson(it, "1TamilBlasters · Dubbed") }
        val dubbedSeriesItems = entries.filter { it.isSeries && it.audioLanguages.size > 1 }
            .map { tbEntryToJson(it, "1TamilBlasters · Dubbed Series") }
        val seriesItems = entries.filter { it.isSeries }
            .map { tbEntryToJson(it, "1TamilBlasters · Series") }

        val sections = JSONArray()
        if (tamilItems.isNotEmpty()) sections.put(makeSection("tmv_tamil", "1TamilBlasters · Latest Tamil Movies", "${tamilItems.size} Tamil Audio (Fallback)", "1TamilBlasters", tamilItems))
        if (hollywoodItems.isNotEmpty()) sections.put(makeSection("tmv_hollywood", "1TamilBlasters · Hollywood Tamil", "${hollywoodItems.size} Multi-Audio (Fallback)", "1TamilBlasters", hollywoodItems))
        if (dubbedItems.isNotEmpty()) sections.put(makeSection("tmv_dubbed", "1TamilBlasters · Tamil Dubbed", "${dubbedItems.size} Dubbed HD (Fallback)", "1TamilBlasters", dubbedItems))
        if (dubbedSeriesItems.isNotEmpty()) sections.put(makeSection("tmv_dubbed_series", "1TamilBlasters · Tamil Dubbed Web Series", "${dubbedSeriesItems.size} Shows (Fallback)", "1TamilBlasters", dubbedSeriesItems))
        if (seriesItems.isNotEmpty()) sections.put(makeSection("tmv_series", "1TamilBlasters · Tamil Web Series", "${seriesItems.size} Shows (Fallback)", "1TamilBlasters", seriesItems))
        if (sections.length() == 0) return null

        val sigParts = ArrayList<String>()
        for (m in tamilItems.take(10)) sigParts.add(m.optString("id"))
        for (m in hollywoodItems.take(8)) sigParts.add(m.optString("id"))
        for (m in dubbedItems.take(8)) sigParts.add(m.optString("id"))
        return JSONObject().apply {
            put("tamil", toJsonArray(tamilItems))
            put("hollywood", toJsonArray(hollywoodItems))
            put("dubbed", toJsonArray(dubbedItems))
            put("sections", sections)
            put("signature", sigParts.joinToString(","))
            put("syncedAt", System.currentTimeMillis())
            put("mirrorUsed", base)
        }
    }

    private val tbPosterMap = ConcurrentHashMap<String, String>()

    private fun parseTamilBlastersCatalogHtml(html: String): List<TamilMvEntry> {
        val articleRx = Regex("""<article\b[^>]*>([\s\S]*?)</article>""", RegexOption.IGNORE_CASE)
        val headingAnchorRx = Regex("""<h[23][^>]*>[\s\S]*?<a[^>]+href=["'](https?://[^"']*1tamilblasters\.[a-z]{2,10}/[^"']+)["'][^>]*>([\s\S]*?)</a>""", RegexOption.IGNORE_CASE)
        val imgAnchorRx = Regex("""<a[^>]+class=["'][^"']*post-card-image[^"']*["'][^>]+href=["'](https?://[^"']*1tamilblasters\.[a-z]{2,10}/[^"']+)["'][^>]*>""", RegexOption.IGNORE_CASE)
        val imgSrcRx = Regex("""<img[^>]+(?:data-src|src)=["'](https://[^"']+)["']""", RegexOption.IGNORE_CASE)

        val out = ArrayList<TamilMvEntry>()
        val seen = HashSet<String>()
        for (am in articleRx.findAll(html)) {
            val block = am.groupValues[1]
            val ha = headingAnchorRx.find(block)
            val topicUrl = (ha?.groupValues?.getOrNull(1) ?: imgAnchorRx.find(block)?.groupValues?.getOrNull(1))
                ?.trim()?.replace("&amp;", "&") ?: continue
            if (!NetClient.isSafePublicHttpUrl(topicUrl)) continue
            val path = runCatching { URI(topicUrl).path.orEmpty().trim('/') }.getOrDefault("")
            if (path.isBlank() || path.startsWith("page/", true)) continue
            val slug = path.lowercase(Locale.US).replace(Regex("""[^a-z0-9_-]+"""), "-").take(96)
            if (slug.isBlank() || !seen.add(slug)) continue

            val rawTitle = ha?.groupValues?.getOrNull(2)?.let { stripHtmlTags(it).trim() }.orEmpty()
                .ifBlank { slug.replace('-', ' ') }
            if (rawTitle.length < 3) continue
            val combined = "$rawTitle ${slug.replace('-', ' ')}"
            val langs = extractAudioLanguages(combined).toMutableList()
            if (!langs.contains("Tamil")) continue

            val imgUrl = imgSrcRx.find(block)?.groupValues?.getOrNull(1)?.trim()
            if (!imgUrl.isNullOrBlank() && NetClient.isSafePublicHttpUrl(imgUrl)) {
                tbPosterMap[slug] = imgUrl
            }

            val isSeries = SERIES_EPISODE_RX.containsMatchIn(combined)
            val year = YEAR_RX.find(combined)?.groupValues?.getOrNull(1).orEmpty()
            val cleanName = cleanMovieTitle(rawTitle)
            if (cleanName.length < 2) continue
            val quality = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)?.let {
                if (it == "2160P" || it == "4K") "4K" else it.lowercase(Locale.US)
            } ?: "HD"
            out.add(TamilMvEntry(slug, topicUrl, rawTitle, cleanName, year, langs, quality, isSeries))
        }
        return out
    }

    private fun tbEntryToJson(e: TamilMvEntry, catalogSource: String): JSONObject {
        val isMulti = e.audioLanguages.size > 1
        val badge = if (isMulti) "TAM+${e.audioLanguages.size - 1}" else "TAMIL"
        val poster = tbPosterMap[e.topicId]
        return JSONObject().apply {
            put("id", "tb:${sha1Short(e.topicId)}")
            put("topicUrl", e.topicUrl)
            put("name", e.cleanName)
            if (!poster.isNullOrBlank()) {
                put("posterUrl", poster)
                put("backgroundUrl", poster)
            }
            if (e.year.isNotBlank()) put("releaseYear", e.year)
            put("description", "${e.rawTitle} · Audio: ${e.audioLanguages.joinToString(" + ")}")
            put("catalogSource", catalogSource)
            put("qualityBadge", e.qualityBadge)
            put("audioBadge", badge)
            put("isMultiAudio", isMulti)
            put("hasTamilAudio", true)
            put("isSeries", e.isSeries)
        }
    }

    private fun scrapeTamilBlastersTopic(pageUrl: String): List<JSONObject> {
        val tbHostRx = Regex("""^https?://(?:www\.)?1tamilblasters\.[a-z]{2,10}/""", RegexOption.IGNORE_CASE)
        if (!NetClient.isSafePublicHttpUrl(pageUrl) || !tbHostRx.containsMatchIn(pageUrl)) {
            return emptyList()
        }
        val activeTb = getActiveMirrorFor("tamilblasters")
        val html = runCatching {
            NetClient.fetchText(
                url = pageUrl,
                referer = "$activeTb/",
                timeoutMs = 8_500L,
                allowWebViewCfBypass = true,
                context = context,
                webViewTimeoutMs = 8_000L
            )
        }.getOrNull() ?: return emptyList()

        val out = ArrayList<JSONObject>()
        val seen = HashSet<String>()
        var idx = 1
        val videoHrefRx = Regex("""href=["'](https?://[^"']+\.(?:mkv|mp4|webm|m4v|avi|mov)(?:[?#][^"']*)?)["'][^>]*>([\s\S]{0,180}?)</a>""", RegexOption.IGNORE_CASE)
        for (m in videoHrefRx.findAll(html)) {
            val href = m.groupValues[1].replace("&amp;", "&").trim()
            if (!NetClient.isSafePublicHttpUrl(href) || !seen.add(href)) continue
            val lbl = stripHtmlTags(m.groupValues[2]).trim()
            val combined = "$lbl $href"
            val q = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)?.let {
                if (it == "2160P" || it == "4K") "4K" else it
            } ?: "1080p"
            val sz = SIZE_RX.find(combined)?.groupValues?.getOrNull(1)
            val isWrapper = isTamilBlastersWrapperUrl(href)
            out.add(makeStreamObj(
                id = "tb_dl_${sha1Short(href)}_${idx++}",
                title = lbl.ifBlank { "1TamilBlasters Direct ($q)" },
                providerName = "1TamilBlasters",
                sourceAddon = "1TamilBlasters Direct",
                qualityLabel = q,
                audioLabel = inferAudioLabel(combined),
                audioLanguages = extractAudioLanguages(combined).ifEmpty { listOf("Tamil") },
                directUrl = if (isWrapper) null else href,
                pendingResolveUrl = if (isWrapper) href else null,
                needsResolve = isWrapper,
                referer = pageUrl,
                fallbackOpenUrl = href,
                sizeLabel = sz,
                fastPlayScore = if (q == "1080P") 5750 else if (q == "720P") 5550 else 5380
            ))
        }
        val magRx = Regex("""href=["'](magnet:\?xt=urn:btih:[^"']+)["']""", RegexOption.IGNORE_CASE)
        for (mm in magRx.findAll(html)) {
            val magnet = mm.groupValues[1].replace("&amp;", "&")
            val hash = Regex("""urn:btih:([a-fA-F0-9]{32,40}|[A-Za-z2-7]{32})""", RegexOption.IGNORE_CASE)
                .find(magnet)?.groupValues?.getOrNull(1)?.lowercase(Locale.US) ?: continue
            if (!seen.add(hash)) continue
            val dnRaw = Regex("""[?&]dn=([^&]+)""").find(magnet)?.groupValues?.getOrNull(1).orEmpty()
            val dn = runCatching { URLDecoder.decode(dnRaw, "UTF-8") }.getOrDefault(dnRaw).ifBlank { "1TamilBlasters Release $idx" }
            val q = QUALITY_RX.find(dn)?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "1080p"
            val sz = SIZE_RX.find(dn)?.groupValues?.getOrNull(1)
            val trackersArr = JSONArray()
            for (tr in Regex("""[?&]tr=([^&]+)""").findAll(magnet)) {
                runCatching { URLDecoder.decode(tr.groupValues[1], "UTF-8") }.getOrNull()?.let { trackersArr.put(it) }
            }
            out.add(JSONObject().apply {
                put("id", "tb_mag_${sha1Short(hash)}_${idx++}")
                put("title", dn)
                put("displayTitle", "$dn [1TamilBlasters]")
                put("sourceAddon", "1TamilBlasters")
                put("providerName", "1TamilBlasters")
                put("qualityLabel", q)
                put("qualityRank", qualityRank(q))
                put("audioLabel", inferAudioLabel(dn))
                put("audioLanguages", JSONArray().put("Tamil"))
                put("isTamilOrDual", true)
                put("isPureTamil", !dn.contains("dual", true) && !dn.contains("multi", true))
                put("isMultiAudio", dn.contains("dual", true) || dn.contains("multi", true))
                if (sz != null) put("sizeLabel", sz)
                put("seeders", 40)
                put("infoHash", hash)
                put("filename", dn)
                put("referer", pageUrl)
                put("sourcesTrackers", trackersArr)
                put("fastPlayScore", if (q == "1080P") 2350 else 1650)
            })
        }
        return out
    }

    private val romanSequelMap = mapOf(
        "ii" to "2",
        "iii" to "3",
        "iv" to "4",
        "v" to "5",
        "vi" to "6"
    )
    private val seriesTitleMarkerRx = Regex(
        """\b(?:s\d{1,3}(?:\s*e(?:p)?\s*\d+)?|season[\s._-]*0?\d{1,2}|ep(?:isode)?[\s._-]*\(?\d+|all\s*episodes?|complete\s*series|web[\s._-]*series|mini[\s._-]*series)\b""",
        RegexOption.IGNORE_CASE
    )
    private val releaseFilenameMarkerRx = Regex(
        """\b(?:2160p|1080p|720p|576p|480p|360p|4k|web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|s\d{1,3}e\d{1,3}|season[\s._-]*0?\d{1,2})\b""",
        RegexOption.IGNORE_CASE
    )
    private val videoFileExtRx = Regex("""\.(?:mkv|mp4|avi|mov|wmv|webm|ts|m4v)(?:$|\s|\]|\))""", RegexOption.IGNORE_CASE)
    private val sitePrefixRx = Regex("""^\s*(?:www\.[a-z0-9-]+\.[a-z]{2,12}\s*[-–—|:]\s*|\[[^\]]{2,40}\]\s*)+""", RegexOption.IGNORE_CASE)
    private val leadingTitleCutRx = Regex(
        """(?:\(\s*(?:19|20)\d{2}\s*\)|\[\s*(?:19|20)\d{2}\s*\]|\b(?:19|20)\d{2}\b|\b(?:2160p|1080p|720p|576p|480p|360p|4k)\b|\b(?:s\d{1,3}(?:\s*e(?:p)?\s*\d+)?|season[\s._-]*0?\d{1,2}|ep(?:isode)?[\s._-]*\(?\d+)\b|\b(?:web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|true|hq|uhd|hdr10?|x264|x265|hevc|ddp(?:\d\.\d)?|aac|esub|msub|tamil|telugu|hindi|malayalam|kannada|english|multi[\s._-]*audio|dual[\s._-]*audio)\b)""",
        RegexOption.IGNORE_CASE
    )
    private val genericLabelTokens = setOf(
        "download", "gdrive", "google", "drive", "direct", "mirror", "link", "links",
        "fast", "stream", "server", "file", "video", "play", "watch", "full",
        "original", "raw", "mp4", "mkv", "avi", "part", "hd", "hq", "open", "get"
    )

    private fun isSeriesReleaseTitle(rawTitle: String): Boolean =
        seriesTitleMarkerRx.containsMatchIn(rawTitle)

    private fun extractSequelNumber(normTitle: String): String? {
        if (normTitle.isBlank()) return null
        return Regex("""\b([2-9])\s*$""").find(normTitle.trim())?.groupValues?.getOrNull(1)
    }

    private fun matchesRequestedStreamFilename(
        streamObj: JSONObject,
        targetTitle: String,
        targetYear: String,
        expectedIsSeries: Boolean
    ): Boolean {
        val rawInput = streamObj.optString("filename").ifBlank { streamObj.optString("title") }.trim()
        val normTarget = normalizeMovieTitleForMatch(targetTitle)
        if (rawInput.isEmpty() || normTarget.length < 2) return true

        val candidateLine = rawInput.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .take(3)
            .firstOrNull { line ->
                val c = line.replace(sitePrefixRx, "").trim()
                val sc = c.count { it == '.' || it == '_' }
                videoFileExtRx.containsMatchIn(c) ||
                    releaseFilenameMarkerRx.containsMatchIn(c) ||
                    (c.length >= 18 && sc >= 2)
            } ?: return true

        val cleaned = candidateLine.replace(sitePrefixRx, "").trim()
        if (cleaned.isEmpty()) return true

        if (!expectedIsSeries && isSeriesReleaseTitle(cleaned)) return false

        val cutMatch = leadingTitleCutRx.find(cleaned)
        val leadingSeg = when {
            cutMatch == null -> cleaned
            cutMatch.range.first > 0 -> cleaned.substring(0, cutMatch.range.first)
            else -> ""
        }.replace(Regex("""\.[a-z0-9]{2,4}$""", RegexOption.IGNORE_CASE), "").trim()
        val leadingNorm = normalizeMovieTitleForMatch(leadingSeg)
        if (leadingNorm.isEmpty()) return true

        val leadingTokens = leadingNorm.split(' ').filter { it.isNotEmpty() }
        if (leadingTokens.all { it in genericLabelTokens }) return true

        val fnYear = Regex("""(?:^|[\s._\-\(\[])(19\d{2}|20\d{2})(?:$|[\s._\-\)\]])""")
            .findAll(cleaned)
            .mapNotNull { it.groupValues.getOrNull(1) }
            .firstOrNull { it != targetTitle.trim() }
            .orEmpty()

        val targetSeq = extractSequelNumber(normTarget)
        val candSeq = extractSequelNumber(leadingNorm)
        if (targetSeq != candSeq) return false

        val sc = scoreTamilMvTopicMatch(
            targetTitle = targetTitle,
            targetYear = targetYear,
            candidateRawTitle = cleaned,
            candidateCleanTitle = leadingNorm,
            candidateYear = fnYear,
            expectedIsSeries = if (expectedIsSeries) null else false
        )
        if (sc <= 0) return false
        val tYr = YEAR_RX.find(targetYear)?.groupValues?.getOrNull(1)
        if (tYr != null && fnYear.isNotBlank() && kotlin.math.abs(tYr.toInt() - fnYear.toInt()) >= 2) {
            return false
        }
        return sc >= 650
    }

    private fun normalizeMovieTitleForMatch(rawTitle: String): String {
        var s = rawTitle.lowercase(Locale.US)
            .replace(Regex("""\((?:19|20)\d{2}\)"""), " ")
            .replace(Regex("""\[[^\]]*]"""), " ")
            .replace(Regex("""\bs\d{1,3}\s*(?:e(?:p)?\s*\(?\d+(?:\s*[-–]\s*\d+)?\)?)?"""), " ")
            .replace(Regex("""\bseason[\s._-]*0?\d{1,2}\b"""), " ")
            .replace(Regex("""\bep(?:isode)?[\s._-]*\(?\d+(?:\s*[-–]\s*\d+)?\)?"""), " ")
        s = Regex("""\b(?:part|chapter|vol(?:ume)?)\s*([0-9]+|ii|iii|iv|v|vi)\b""").replace(s) { m ->
            val k = m.groupValues[1].lowercase(Locale.US)
            " ${romanSequelMap[k] ?: k} "
        }
        s = Regex("""\b(ii|iii|iv|v|vi)\b""").replace(s) { m ->
            romanSequelMap[m.groupValues[1].lowercase(Locale.US)] ?: m.value
        }
        return s
            .replace(
                Regex("""\b(?:tamil|telugu|hindi|malayalam|kannada|english|dubbed|multi[\s._-]*audio|dual[\s._-]*audio|true|hq|hd|uhd|hdr10?|dv|dolby|atmos|ddp(?:\d\.\d)?|aac|eac3|ac3|web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|4k|2160p|1080p|720p|576p|480p|360p|esub|msub|hc-esub|x264|x265|hevc|av1|10bit|extended|uncut|remastered|unrated|re[\s._-]*release|original|web[\s._-]*series|series|complete|movie|movies)\b"""),
                " "
            )
            .replace(Regex("""\b(?:19|20)\d{2}\b"""), " ")
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun scoreTamilMvTopicMatch(
        targetTitle: String,
        targetYear: String,
        candidateRawTitle: String,
        candidateCleanTitle: String,
        candidateYear: String,
        expectedIsSeries: Boolean? = null
    ): Int {
        val normTarget = normalizeMovieTitleForMatch(targetTitle)
        val normCand = normalizeMovieTitleForMatch(candidateCleanTitle.ifBlank { candidateRawTitle })
        if (normTarget.isEmpty() || normCand.isEmpty()) return 0

        // 1. Strict media-type guard (never mix web series links into movies)
        val candIsSeries = isSeriesReleaseTitle(candidateRawTitle) || isSeriesReleaseTitle(candidateCleanTitle)
        if (expectedIsSeries == false && candIsSeries) return 0

        // 2. Strict sequel number guard ("Indian" vs "Indian 2", "Pushpa" vs "Pushpa 2")
        val targetSeq = extractSequelNumber(normTarget)
        val candSeq = extractSequelNumber(normCand)
        if (targetSeq != candSeq) return 0

        var score = 0
        if (normTarget == normCand) {
            score += 1000
        } else {
            val targetTokens = normTarget.split(' ').filter { it.isNotEmpty() }
            val candTokens = normCand.split(' ').filter { it.isNotEmpty() }
            // Single-word titles MUST match the exact normalized title (no prefix/extra-word false matches)
            if (targetTokens.size <= 1 || candTokens.size <= 1) {
                return 0
            }
            val candSet = candTokens.toHashSet()
            val targetSet = targetTokens.toHashSet()
            val overlap = targetSet.count { it in candSet }
            val recall = overlap.toDouble() / targetSet.size
            val precision = overlap.toDouble() / candSet.size
            score += when {
                recall == 1.0 && precision >= 0.8 -> 880
                recall == 1.0 && precision >= 0.75 -> 720
                recall >= 0.8 && precision >= 0.75 -> 660
                else -> return 0
            }
        }

        if (expectedIsSeries == true && !candIsSeries) {
            score -= 700
        }

        val cleanTargetYear = YEAR_RX.find(targetYear)?.groupValues?.getOrNull(1)
        val cleanCandYear = YEAR_RX.find(candidateYear)?.groupValues?.getOrNull(1)
            ?: Regex("""\((19\d{2}|20\d{2})\)""").find(candidateRawTitle)?.groupValues?.getOrNull(1)
        if (cleanTargetYear != null && cleanCandYear != null) {
            val diff = kotlin.math.abs(cleanTargetYear.toInt() - cleanCandYear.toInt())
            score += when {
                diff == 0 -> 320
                diff == 1 -> 60
                else -> -900
            }
        }

        val lowerRaw = candidateRawTitle.lowercase(Locale.US)
        val hasTamil = TAMIL_ONLY_RX.containsMatchIn(candidateRawTitle)
        if (hasTamil || lowerRaw.contains("multi") || lowerRaw.contains("dual")) {
            score += 120
        } else if (NON_TAMIL_ONLY_TITLE_RX.containsMatchIn(candidateRawTitle)) {
            score -= 450
        }
        if (lowerRaw.contains("collection") || lowerRaw.contains("all languages") || lowerRaw.contains("movies pack")) {
            score -= 600
        }
        if (lowerRaw.contains("untouched") || lowerRaw.contains("remux")) {
            score -= 40
        }
        return score
    }

    private fun searchTamilMvStreamsByTitleWithImdb(
        title: String,
        year: String,
        expectedIsSeries: Boolean? = null
    ): Pair<List<JSONObject>, String?> {
        val normQuery = normalizeMovieTitleForMatch(title)
        val liveHits = ArrayList<JSONObject>()
        liveHits.addAll(searchTamilMv(title))
        if (liveHits.isEmpty() && normQuery.length >= 2 && !normQuery.equals(cleanTitleForSearch(title), ignoreCase = true)) {
            liveHits.addAll(searchTamilMv(normQuery))
        }

        // Also search cached live 1TamilMV bundle (parity with Node server's savedTmvBundle lookup)
        val cachedCandidates = ArrayList<JSONObject>()
        readCachedTmvBundle(24 * 60 * 60_000L)?.optJSONArray("sections")?.let { secs ->
            for (i in 0 until secs.length()) {
                val moviesArr = secs.optJSONObject(i)?.optJSONArray("movies") ?: continue
                for (j in 0 until moviesArr.length()) {
                    val m = moviesArr.optJSONObject(j) ?: continue
                    val id = m.optString("id")
                    if (!id.startsWith("tmv:")) continue
                    cachedCandidates.add(JSONObject().apply {
                        put("id", id)
                        put("topicUrl", m.optString("topicUrl"))
                        put("rawTitle", m.optString("description").ifBlank { m.optString("name") })
                        put("name", m.optString("name"))
                        put("releaseYear", m.optString("releaseYear"))
                    })
                }
            }
        }

        val bestByTopic = LinkedHashMap<String, Triple<String, String?, Int>>()
        val allCandidates = liveHits + cachedCandidates
        for (h in allCandidates) {
            val tid = h.optString("id").removePrefix("tmv:").trim()
            if (tid.isEmpty()) continue
            val raw = h.optString("rawTitle").ifBlank { h.optString("name") }
            val clean = h.optString("name")
            val candYear = h.optString("releaseYear")
            var sc = scoreTamilMvTopicMatch(title, year, raw, clean, candYear, expectedIsSeries)
            if (sc >= 680) {
                val lowerRaw = raw.lowercase(Locale.US)
                if (lowerRaw.contains("1080p") || lowerRaw.contains("web-dl") || lowerRaw.contains("webdl") || lowerRaw.contains("hdrip")) {
                    sc += 120
                }
                val prev = bestByTopic[tid]
                if (prev == null || sc > prev.third) {
                    val tUrl = h.optString("topicUrl").ifBlank { prev?.second.orEmpty() }.ifBlank { null }
                    bestByTopic[tid] = Triple(tid, tUrl, sc)
                }
            }
        }

        val rankedTopics = bestByTopic.values.sortedByDescending { it.third }.take(3)
        if (rankedTopics.isEmpty()) return emptyList<JSONObject>() to null

        val tasks = rankedTopics.map { (tid, tUrl, _) ->
            Callable<Pair<List<JSONObject>, String?>> { scrapeTamilMvTopic(tid, tUrl) }
        }
        val futures = runCatching { pool.invokeAll(tasks, 12_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        val merged = ArrayList<JSONObject>()
        val seenKeys = HashSet<String>()
        var foundImdb: String? = null
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                val pair = runCatching { f.get() }.getOrNull() ?: continue
                if (foundImdb.isNullOrBlank() && !pair.second.isNullOrBlank()) {
                    foundImdb = pair.second
                }
                for (st in pair.first) {
                    val key = st.optString("pendingResolveUrl").ifBlank {
                        st.optString("infoHash").ifBlank { st.optString("id") }
                    }
                    if (key.isNotBlank() && seenKeys.add(key)) {
                        merged.add(st)
                    }
                }
            }
        }
        return merged to foundImdb
    }

    private fun searchTamilMvStreamsByTitle(
        title: String,
        year: String,
        expectedIsSeries: Boolean? = null
    ): List<JSONObject> =
        searchTamilMvStreamsByTitleWithImdb(title, year, expectedIsSeries).first

    private fun fetch1TamilMvSeriesEpisodes(
        rawId: String,
        titleHint: String,
        yearHint: String,
        topicUrlHint: String,
        preferredQuality: String
    ): SeriesBundle? {
        val candidateTopics = LinkedHashMap<String, String?>()
        if (rawId.startsWith("tmv:")) {
            val tid = rawId.removePrefix("tmv:").trim()
            if (tid.isNotBlank()) candidateTopics[tid] = topicUrlHint.ifBlank { null }
        }
        if (candidateTopics.isEmpty() && titleHint.length >= 2) {
            val hits = searchTamilMv(titleHint)
            val scored = hits.mapNotNull { h ->
                val tid = h.optString("id").removePrefix("tmv:").trim()
                if (tid.isBlank()) return@mapNotNull null
                val raw = h.optString("rawTitle").ifBlank { h.optString("name") }
                val sc = scoreTamilMvTopicMatch(
                    targetTitle = titleHint,
                    targetYear = yearHint,
                    candidateRawTitle = raw,
                    candidateCleanTitle = h.optString("name"),
                    candidateYear = h.optString("releaseYear"),
                    expectedIsSeries = true
                )
                if (sc >= 650) Triple(tid, h.optString("topicUrl").ifBlank { null }, sc) else null
            }.sortedByDescending { it.third }.take(4)
            for ((tid, tUrl, _) in scored) {
                candidateTopics.putIfAbsent(tid, tUrl)
            }
        }
        if (candidateTopics.isEmpty()) return null

        val allStreams = ArrayList<JSONObject>()
        val tasks = candidateTopics.entries.map { (tid, tUrl) ->
            Callable { scrapeTamilMvTopic(tid, tUrl).first }
        }
        val futures = runCatching { pool.invokeAll(tasks, 10_000L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                allStreams.addAll(runCatching { f.get() }.getOrNull().orEmpty())
            }
        }
        if (allStreams.isEmpty()) return null

        val multiRangeRx = Regex("""\b(?:ep|episode|e)[\s._(-]*\d{1,3}\s*[-–to]+\s*(?:ep|episode|e)?\s*\d{1,3}\b""", RegexOption.IGNORE_CASE)
        val batchRx = Regex("""\b(?:complete|all[\s._-]*episodes|full[\s._-]*season|batch|pack)\b""", RegexOption.IGNORE_CASE)
        val epMap = LinkedHashMap<String, JSONObject>()
        val seasonsSet = LinkedHashSet<Int>()
        val qualSet = LinkedHashSet<String>()

        for (st in allStreams) {
            val infoHash = st.optString("infoHash").trim()
            if (infoHash.isBlank()) continue
            val name = st.optString("filename").ifBlank { st.optString("title") }
            if (multiRangeRx.containsMatchIn(name) || batchRx.containsMatchIn(name)) continue
            val sePair = parseSeasonEpisodeFromText(name, defaultSeason = 1) ?: continue
            val se = sePair.first
            val ep = sePair.second
            val q = st.optString("qualityLabel", "1080p")
            seasonsSet.add(se)
            qualSet.add(q)
            val key = "$se:$ep"
            val epObj = JSONObject().apply {
                put("id", "tmv_${infoHash}_s${se}_e$ep")
                put("season", se)
                put("episode", ep)
                put("label", "Episode $ep")
                put("episodeTitle", "Episode $ep")
                put("qualityLabel", q)
                put("audioLabel", st.optString("audioLabel", "Tamil"))
                put("audioLanguages", st.optJSONArray("audioLanguages") ?: JSONArray().put("Tamil"))
                put("infoHash", infoHash)
                put("filename", name)
                put("resolveOnPlay", false)
                put("stream", st)
            }
            val prev = epMap[key]
            val prevQ = prev?.optString("qualityLabel", "HD") ?: ""
            if (prev == null || shouldReplaceSeriesEpisode(prevQ, q, preferredQuality)) {
                epMap[key] = epObj
            }
        }
        if (epMap.isEmpty()) return null
        return SeriesBundle(
            seasons = seasonsSet.toList(),
            availableQualities = qualSet.toList(),
            episodes = epMap.values.toList()
        )
    }

    // ==================== NETMIRROR (MATCHES WEB RESOLVER ENDPOINTS) ====================

    private fun fetchNetMirrorHomeCards(forceRefresh: Boolean = false): List<JSONObject> {
        if (!forceRefresh) {
            cache.read("netmirror_cat_v2", 15 * 60_000L)?.let { cached ->
                val arr = runCatching { JSONArray(cached) }.getOrNull()
                if (arr != null && arr.length() > 0) {
                    return List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
                }
            }
        }
        var nmOrigin = getActiveMirrorFor("netmirror")
        fun fetchNmCatalogFrom(origin: String): List<JSONObject> {
            val urls = listOf(
                "$origin/browse/tamil-movies/",
                "$origin/browse/tamil-movies/?page=2"
            )
            val tasks = urls.map { url ->
                Callable<List<NetMirrorCard>> {
                    val html = runCatching {
                        NetClient.fetchText(url, referer = "$origin/", timeoutMs = 8_500L, allowWebViewCfBypass = false)
                    }.getOrNull() ?: return@Callable emptyList()
                    parseNetMirrorCardsHtml(html)
                }
            }
            val list = ArrayList<JSONObject>()
            val seen = HashSet<String>()
            val futures = runCatching { pool.invokeAll(tasks, 9_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
            for (f in futures) {
                if (f.isDone && !f.isCancelled) {
                    for (card in runCatching { f.get() }.getOrNull().orEmpty()) {
                        if (!seen.add(card.detailPath)) continue
                        list.add(netMirrorCardToCatalogItem(card))
                    }
                }
            }
            return list
        }
        var out = fetchNmCatalogFrom(nmOrigin)
        if (out.isEmpty()) {
            val rotated = rotateMirrorFor("netmirror", nmOrigin)
            if (rotated != nmOrigin) {
                nmOrigin = rotated
                out = fetchNmCatalogFrom(nmOrigin)
            }
        }
        if (out.isNotEmpty()) {
            cache.write("netmirror_cat_v2", toJsonArray(out).toString())
        }
        return out
    }

    private fun searchNetMirror(query: String): List<JSONObject> {
        val cleaned = cleanTitleForSearch(query)
        if (cleaned.length < 2) return emptyList()
        val enc = URLEncoder.encode(cleaned, "UTF-8")
        var nmOrigin = getActiveMirrorFor("netmirror")
        var html = runCatching {
            NetClient.fetchText("$nmOrigin/search?q=$enc", referer = "$nmOrigin/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull()
        if (html.isNullOrBlank()) {
            val rotated = rotateMirrorFor("netmirror", nmOrigin)
            if (rotated != nmOrigin) {
                nmOrigin = rotated
                html = runCatching {
                    NetClient.fetchText("$nmOrigin/search?q=$enc", referer = "$nmOrigin/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
                }.getOrNull()
            }
        }
        if (html.isNullOrBlank()) return emptyList()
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
            val nmOrigin = getActiveMirrorFor("netmirror")
            put("topicUrl", "$nmOrigin/watch/${c.detailPath}?dp=${URLEncoder.encode(c.detailPath, "UTF-8")}")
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
            val nmOrigin = getActiveMirrorFor("netmirror")
            val full = if (href.startsWith("http", true)) href else "$nmOrigin/${href.trimStart('/')}"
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
        val nmOrigin = getActiveMirrorFor("netmirror")
        val url = "$AONEROOM_DETAIL_API?detailPath=${URLEncoder.encode(cleanDp, "UTF-8")}"
        val raw = runCatching {
            NetClient.fetchJson(url, referer = "$nmOrigin/", timeoutMs = 7_000L)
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

    private data class SeriesBundle(
        val seasons: List<Int>,
        val availableQualities: List<String>,
        val episodes: List<JSONObject>
    )

    private fun resolveNetMirrorDetailForQuery(
        rawId: String,
        titleHint: String,
        isSeries: Boolean,
        yearHint: String = "",
        topicUrlHint: String = ""
    ): JSONObject? {
        val hintedDp = when {
            rawId.startsWith("nm:") -> rawId.removePrefix("nm:").trim()
            topicUrlHint.contains("netmirror", true) -> extractNetMirrorDpFromHref(topicUrlHint).orEmpty()
            else -> ""
        }
        if (hintedDp.isNotBlank()) {
            fetchNetMirrorDetail(hintedDp)?.let { d ->
                val hasSeasons = (d.optJSONArray("seasons")?.length() ?: 0) > 0
                if (!isSeries || hasSeasons || d.optInt("subjectType", 1) == 2) {
                    return d
                }
            }
        }
        val cleanQuery = cleanTitleForSearch(titleHint)
        if (cleanQuery.length < 2) return null
        val enc = URLEncoder.encode(cleanQuery, "UTF-8")
        var nmOrigin = getActiveMirrorFor("netmirror")
        var html = runCatching {
            NetClient.fetchText("$nmOrigin/search?q=$enc", referer = "$nmOrigin/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull()
        if (html.isNullOrBlank()) {
            val rotated = rotateMirrorFor("netmirror", nmOrigin)
            if (rotated != nmOrigin) {
                nmOrigin = rotated
                html = runCatching {
                    NetClient.fetchText("$nmOrigin/search?q=$enc", referer = "$nmOrigin/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
                }.getOrNull()
            }
        }
        if (html.isNullOrBlank()) return null
        val cards = parseNetMirrorCardsHtml(html)
        if (cards.isEmpty()) return null
        val targetNorm = normalizeMovieTitleForMatch(cleanQuery)
        val targetSeq = extractSequelNumber(targetNorm)
        val targetTokens = targetNorm.split(' ').filter { it.isNotEmpty() }
        val ranked = cards.mapNotNull { c ->
            if (c.isSeries != isSeries) return@mapNotNull null
            val cn = normalizeMovieTitleForMatch(c.title)
            if (cn.isEmpty() || targetNorm.isEmpty()) return@mapNotNull null
            if (extractSequelNumber(cn) != targetSeq) return@mapNotNull null
            var s = 0
            if (cn == targetNorm) {
                s += 1000
            } else {
                val candTokens = cn.split(' ').filter { it.isNotEmpty() }
                if (targetTokens.size <= 1 || candTokens.size <= 1) return@mapNotNull null
                val candSet = candTokens.toHashSet()
                val targetSet = targetTokens.toHashSet()
                val overlap = targetSet.count { it in candSet }
                val recall = overlap.toDouble() / targetSet.size
                val precision = overlap.toDouble() / candSet.size
                if (recall >= 0.8 && precision >= 0.75) {
                    s += if (recall == 1.0) 840 else 680
                } else {
                    return@mapNotNull null
                }
            }
            val tYr = YEAR_RX.find(yearHint)?.groupValues?.getOrNull(1)
            val cYr = YEAR_RX.find(c.year)?.groupValues?.getOrNull(1)
            if (tYr != null && cYr != null) {
                val diff = kotlin.math.abs(tYr.toInt() - cYr.toInt())
                s += when {
                    diff == 0 -> 240
                    diff == 1 -> 60
                    else -> -900
                }
            }
            if (c.title.contains("tamil", true) || c.detailPath.contains("tamil", true)) s += 80
            if (s < 680) null else c to s
        }.sortedByDescending { it.second }

        for ((c, _) in ranked.take(3)) {
            val d = fetchNetMirrorDetail(c.detailPath) ?: continue
            val hasSeasons = (d.optJSONArray("seasons")?.length() ?: 0) > 0
            if (isSeries && !hasSeasons && d.optInt("subjectType", 1) != 2) continue
            return d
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
                    out.add(NetMirrorDub(lang, code.ifBlank { "en" }, subId, dp, d.optBoolean("original", false)))
                }
            }
        }
        if (out.isEmpty()) {
            val looksTa = title.contains("tamil", true)
            out.add(NetMirrorDub(if (looksTa) "Tamil" else "Original", if (looksTa) "ta" else "en", fallbackSubId, fallbackPath, true))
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
        val nmOrigin = getActiveMirrorFor("netmirror")
        val sb = StringBuilder("$nmOrigin/api/download-info?")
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

    private fun stripNetMirrorQueryFlagQ(rawUrl: String): String {
        return try {
            val uri = URI(rawUrl)
            val rawQ = uri.rawQuery ?: return rawUrl
            val kept = rawQ.split('&').filter { pair ->
                pair.isNotBlank() && !pair.substringBefore('=').equals("q", ignoreCase = true)
            }
            val base = "${uri.scheme}://${uri.authority}${uri.rawPath.orEmpty()}"
            if (kept.isNotEmpty()) "$base?${kept.joinToString("&")}" else base
        } catch (_: Throwable) {
            rawUrl.replace(Regex("""([?&])q=[^&]*&?"""), "$1").trimEnd('&', '?')
        }
    }

    private fun parseNetMirrorResInt(entry: JSONObject): Int {
        val n = entry.optInt("res", entry.optInt("resolution", 0))
        if (n > 0) return n
        val str = entry.optString("res").ifBlank {
            entry.optString("resolution").ifBlank { entry.optString("quality") }
        }
        if (str.contains("4k", true)) return 2160
        return Regex("""\d{3,4}""").find(str)?.value?.toIntOrNull() ?: 720
    }

    private fun netMirrorQualityLabel(resNum: Int): String = when {
        resNum >= 2160 -> "4K"
        resNum >= 1440 -> "1440p"
        resNum >= 1080 -> "1080p"
        resNum >= 720 -> "720p"
        resNum > 0 -> "${resNum}p"
        else -> "HD"
    }

    private fun extractNetMirrorQualitiesArray(root: JSONObject?): JSONArray? {
        if (root == null) return null
        return root.optJSONArray("qualities")
            ?: root.optJSONObject("data")?.optJSONArray("downloads")
            ?: root.optJSONObject("data")?.optJSONArray("list")
            ?: root.optJSONArray("list")
    }

    private fun findNetMirrorMovieStreams(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        season: Int,
        episode: Int,
        topicUrlHint: String = ""
    ): List<JSONObject> {
        val detail = resolveNetMirrorDetailForQuery(rawId, titleHint, isSeries, yearHint, topicUrlHint) ?: return emptyList()
        val seasonsArr = detail.optJSONArray("seasons")
        if (isSeries && detail.optInt("subjectType", 1) != 2 && (seasonsArr?.length() ?: 0) == 0) {
            return emptyList()
        }
        val subId = detail.optString("subjectId")
        val detailPath = detail.optString("detailPath")
        val title = detail.optString("title", titleHint)
        val typeNum = if (isSeries || detail.optInt("subjectType", 1) == 2 || (seasonsArr?.length() ?: 0) > 0) 2 else 1
        val dubs = extractQualifiedNetMirrorDubs(detail.optJSONArray("dubs"), subId, detailPath, title)
        val primary = dubs.first()
        val se = if (typeNum == 2) season else 0
        val ep = if (typeNum == 2) episode else 0

        var activeDub = primary
        var qualitiesArr: JSONArray? = null
        val trackAttempts = (listOf(primary) + dubs.drop(1)).distinctBy { "${it.subjectId}:${it.detailPath}" }
        val nmOrigin = getActiveMirrorFor("netmirror")
        for (candidateTrack in trackAttempts.take(2)) {
            val cleanDlInfoUrl = buildNetMirrorDownloadInfoUrl(candidateTrack.subjectId, candidateTrack.detailPath, typeNum, se, ep, null)
            val rawDl = runCatching {
                NetClient.fetchJson(cleanDlInfoUrl, referer = "$nmOrigin/", timeoutMs = 7_500L)
            }.getOrNull() ?: continue
            val root = runCatching { JSONObject(rawDl) }.getOrNull()
            val arr = extractNetMirrorQualitiesArray(root)
            if (arr != null && arr.length() > 0) {
                activeDub = candidateTrack
                qualitiesArr = arr
                break
            }
        }
        if (qualitiesArr == null || qualitiesArr.length() == 0) return emptyList()

        val audioOptions = JSONArray()
        for (d in dubs) {
            audioOptions.put(JSONObject().apply {
                put("language", d.language)
                put("lanCode", d.lanCode)
                put("subjectId", d.subjectId)
                put("detailPath", d.detailPath)
                put("isOriginal", d.isOriginal)
                put("downloadInfoUrl", buildNetMirrorDownloadInfoUrl(d.subjectId, d.detailPath, typeNum, se, ep, null))
            })
        }
        val audioLabel = if (dubs.size > 1) {
            dubs.take(3).joinToString(" + ") { it.language } + if (dubs.size > 3) " +${dubs.size - 3} more" else ""
        } else {
            activeDub.language
        }
        val langs = dubs.map { it.language }
        val isTamil = dubs.any { it.language.equals("Tamil", true) }

        val out = ArrayList<JSONObject>()
        val seenQualities = HashSet<String>()
        for (i in 0 until qualitiesArr.length()) {
            val entry = qualitiesArr.optJSONObject(i) ?: continue
            val resNum = parseNetMirrorResInt(entry)
            val qLabel = netMirrorQualityLabel(resNum)
            if (!seenQualities.add(qLabel.lowercase(Locale.US))) continue
            val direct = entry.optString("url").trim().replace(" ", "%20")
            if (!NetClient.isSafePublicHttpUrl(direct)) continue
            val sizeBytes = entry.optLong("size", 0L)
            val sizeLabel = formatByteSize(sizeBytes)
            val fn = "${cleanTitleForSearch(title)}_$qLabel.mp4"
            // Match web resolver: keep pendingResolveUrl + needsResolve=true so expired CDN URLs are refreshed on every Play tap!
            val stObj = makeStreamObj(
                id = "nm_direct_${activeDub.subjectId}_${se}_${ep}_${qLabel.lowercase(Locale.US)}",
                title = "$title ($qLabel)",
                providerName = if (dubs.size > 1) "NetMirror · Multi-Audio" else "NetMirror Direct",
                sourceAddon = "NetMirror Direct",
                qualityLabel = qLabel,
                audioLabel = audioLabel,
                audioLanguages = langs,
                directUrl = null,
                pendingResolveUrl = buildNetMirrorDownloadInfoUrl(activeDub.subjectId, activeDub.detailPath, typeNum, se, ep, qLabel),
                needsResolve = true,
                referer = NETMIRROR_REFERER,
                directStreamToken = null,
                fallbackOpenUrl = "$nmOrigin/watch/$detailPath?dp=${URLEncoder.encode(detailPath, "UTF-8")}",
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

    private fun fetchNetMirrorSeriesEpisodes(
        rawId: String,
        titleHint: String,
        yearHint: String,
        topicUrlHint: String,
        preferredQuality: String
    ): SeriesBundle? {
        val nmDetail = resolveNetMirrorDetailForQuery(rawId, titleHint, isSeries = true, yearHint = yearHint, topicUrlHint = topicUrlHint)
            ?: return null
        val seasonsArr = nmDetail.optJSONArray("seasons") ?: return null
        if (seasonsArr.length() == 0) return null
        val subjectId = nmDetail.optString("subjectId")
        val detailPath = nmDetail.optString("detailPath")
        val title = nmDetail.optString("title", titleHint).ifBlank { titleHint }
        val dubs = extractQualifiedNetMirrorDubs(nmDetail.optJSONArray("dubs"), subjectId, detailPath, title)
        val picked = dubs.firstOrNull() ?: NetMirrorDub("Tamil", "ta", subjectId, detailPath, true)
        val audioLabel = if (dubs.size > 1) dubs.take(3).joinToString(" + ") { it.language } else picked.language
        val langsList = if (dubs.isNotEmpty()) dubs.map { it.language } else listOf("Tamil")
        val langsArr = JSONArray().apply { for (l in langsList) put(l) }

        val availQualSet = LinkedHashSet<String>()
        for (i in 0 until seasonsArr.length()) {
            val so = seasonsArr.optJSONObject(i) ?: continue
            val resArr = so.optJSONArray("resolutions") ?: continue
            for (rIdx in 0 until resArr.length()) {
                val ro = resArr.optJSONObject(rIdx) ?: continue
                val resNum = parseNetMirrorResInt(ro)
                if (resNum > 0) availQualSet.add(netMirrorQualityLabel(resNum))
            }
        }
        if (availQualSet.isEmpty()) {
            availQualSet.add("1080p")
            availQualSet.add("720p")
            availQualSet.add("480p")
        }
        val effectiveQuality = availQualSet.firstOrNull { it.equals(preferredQuality, true) }
            ?: availQualSet.firstOrNull { it.equals("1080p", true) }
            ?: availQualSet.first()

        val episodes = ArrayList<JSONObject>()
        val seasonsList = ArrayList<Int>()
        val nmOrigin = getActiveMirrorFor("netmirror")
        for (i in 0 until seasonsArr.length()) {
            val so = seasonsArr.optJSONObject(i) ?: continue
            val se = so.optInt("se", 1).coerceAtLeast(1)
            seasonsList.add(se)
            val maxEp = so.optInt("maxEp", 0).coerceAtMost(150)
            for (ep in 1..maxEp) {
                val audioOptions = JSONArray()
                for (d in dubs) {
                    audioOptions.put(JSONObject().apply {
                        put("language", d.language)
                        put("lanCode", d.lanCode)
                        put("subjectId", d.subjectId)
                        put("detailPath", d.detailPath)
                        put("isOriginal", d.isOriginal)
                        put("downloadInfoUrl", buildNetMirrorDownloadInfoUrl(d.subjectId, d.detailPath, 2, se, ep, null))
                    })
                }
                val dlInfoUrl = buildNetMirrorDownloadInfoUrl(picked.subjectId, picked.detailPath, 2, se, ep, effectiveQuality)
                val fn = "${cleanTitleForSearch(title)}_S${pad2(se)}E${pad2(ep)}.mp4"
                val st = makeStreamObj(
                    id = "nm_ep_${picked.subjectId}_${se}_$ep",
                    title = "$title S${pad2(se)}E${pad2(ep)} ($effectiveQuality)",
                    providerName = if (dubs.size > 1) "NetMirror · Multi-Audio" else "NetMirror Direct",
                    sourceAddon = "NetMirror Direct",
                    qualityLabel = effectiveQuality,
                    audioLabel = audioLabel,
                    audioLanguages = langsList,
                    pendingResolveUrl = dlInfoUrl,
                    needsResolve = true,
                    referer = NETMIRROR_REFERER,
                    fallbackOpenUrl = "$nmOrigin/watch/$detailPath?dp=${URLEncoder.encode(detailPath, "UTF-8")}",
                    isTamilOrDual = dubs.any { it.language.equals("Tamil", true) },
                    fastPlayScore = 9500
                )
                st.put("audioTrackOptions", audioOptions)
                st.put("filename", fn)

                episodes.add(JSONObject().apply {
                    put("id", "nm_${picked.subjectId}_s${se}_e$ep")
                    put("season", se)
                    put("episode", ep)
                    put("label", "Episode $ep")
                    put("episodeTitle", "Episode $ep")
                    put("qualityLabel", effectiveQuality)
                    put("audioLabel", audioLabel)
                    put("audioLanguages", langsArr)
                    put("infoHash", "")
                    put("filename", fn)
                    put("resolveOnPlay", false)
                    put("stream", st)
                })
            }
        }
        if (episodes.isEmpty()) return null
        return SeriesBundle(seasonsList.distinct().sorted(), availQualSet.toList(), episodes)
    }

    // ==================== SERIES EPISODE & QUALITY SHARED HELPERS ====================

    private fun parseSeasonEpisodeFromText(text: String, defaultSeason: Int = 1): Pair<Int, Int>? {
        val seMatch = Regex("""\bS0*(\d{1,2})\s*[-._\s]*E(?:P|PI|PISODE)?0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
        if (seMatch != null) {
            val s = seMatch.groupValues[1].toIntOrNull()?.coerceAtLeast(1) ?: defaultSeason
            val e = seMatch.groupValues[2].toIntOrNull()
            if (e != null && e > 0) return s to e
        }
        val seasonMatch = Regex("""\b(?:Season|Seas|S)[\s._-]*0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
        val parsedSeason = seasonMatch?.groupValues?.getOrNull(1)?.toIntOrNull()?.coerceAtLeast(1) ?: defaultSeason
        val epMatch = Regex("""\b(?:Episode|Epi|Ep|Part|Pt)[\s._-]*0*(\d{1,3})\b""", RegexOption.IGNORE_CASE).find(text)
        if (epMatch != null) {
            val ep = epMatch.groupValues[1].toIntOrNull()
            if (ep != null && ep > 0 && ep <= 300) return parsedSeason to ep
        }
        return null
    }

    private fun parseSeasonHintFromText(text: String): Int? {
        val m = Regex("""\b(?:Season|Seas|S)[\s._-]*0*(\d{1,2})\b""", RegexOption.IGNORE_CASE).find(text)
            ?: return null
        return m.groupValues[1].toIntOrNull()?.coerceIn(1, 50)
    }

    private fun isEligibleForIsaiDub(rawId: String, title: String, catalogSource: String): Boolean {
        if (rawId.startsWith("idb:")) return true
        val csLower = catalogSource.lowercase(Locale.US)
        if (csLower.contains("isaidub") || csLower.contains("dubbed") || csLower.contains("hollywood") || csLower.contains("marvel")) {
            return true
        }
        if (csLower.contains("moviesda") || csLower.contains("tamil web series") || csLower.contains("tamil movies") || csLower.contains("tamil hd")) {
            return false
        }
        if (DUBBED_SERIES_RX.containsMatchIn(title) || MARVEL_MATCH_RX.containsMatchIn(title)) {
            return true
        }
        return !rawId.startsWith("mda:")
    }

    private fun shouldReplaceSeriesEpisode(prevQ: String, newQ: String, preferredQuality: String): Boolean {
        val pref = preferredQuality.lowercase(Locale.US)
        val pExact = prevQ.lowercase(Locale.US) == pref
        val nExact = newQ.lowercase(Locale.US) == pref
        if (nExact && !pExact) return true
        if (pExact && !nExact) return false
        return qualityRank(newQ) > qualityRank(prevQ)
    }

    // ==================== MOVIESDA (MULTI-LEVEL SERIES & MOVIE RESOLVER) ====================

    private fun fetchMoviesdaSeriesCatalog(forceRefresh: Boolean = false): List<JSONObject> {
        if (!forceRefresh) {
            cache.read("moviesda_cat_v2", 20 * 60_000L)?.let { cached ->
                val arr = runCatching { JSONArray(cached) }.getOrNull()
                if (arr != null && arr.length() > 0) {
                    return List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
                }
            }
        }
        val activeMda = getActiveMirrorFor("moviesda")
        val pageUrls = listOf(
            "$activeMda/tamil-web-series-download/",
            "$activeMda/tamil-web-series-download/?get-page=2",
            "$activeMda/tamil-web-series-download/?get-page=3",
            "$activeMda/tamil-web-series-download/?get-page=4"
        )
        val tasks = pageUrls.map { url ->
            Callable<List<JSONObject>> {
                val html = runCatching {
                    NetClient.fetchText(url, referer = "$activeMda/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
                }.getOrNull() ?: return@Callable emptyList()
                val pageItems = ArrayList<JSONObject>()
                val rx = Regex("""href=["']([^"']+)["'][^>]*>([\s\S]{2,260}?)</a>""", RegexOption.IGNORE_CASE)
                for (m in rx.findAll(html)) {
                    val absUrl = resolveUrl(url, m.groupValues[1]) ?: continue
                    val parsedUri = runCatching { URI(absUrl) }.getOrNull() ?: continue
                    val host = parsedUri.host?.lowercase(Locale.US).orEmpty()
                    if (!host.contains("moviesda") && !host.contains("moviespage")) continue
                    val pathLower = parsedUri.path.orEmpty().lowercase(Locale.US)
                    val query = parsedUri.rawQuery.orEmpty().lowercase(Locale.US)
                    if (pathLower == "/" ||
                        pathLower.contains("/tamil-web-series-download") ||
                        pathLower.contains("/tamil-movies/") ||
                        pathLower.contains("/tamil-atoz-movies") ||
                        pathLower.contains("/tamil-dubbed-movies") ||
                        pathLower.contains("/page/") ||
                        pathLower.contains("/download/") ||
                        query.contains("get-page=")
                    ) {
                        continue
                    }
                    val slug = pathLower.trim('/')
                    if (slug.isBlank() || slug.contains('/')) continue
                    val title = stripHtmlTags(m.groupValues[2]).trim()
                    if (title.length < 2) continue
                    val lower = title.lowercase(Locale.US)
                    if (lower.contains("home") || lower.contains("disclaimer") || lower.contains("dmca") || lower.contains("privacy") || lower.contains("contact") || lower.contains("telegram")) continue
                    val year = YEAR_RX.find(title)?.groupValues?.getOrNull(1)
                        ?: Regex("""-((?:19|20)\d{2})-""").find(slug)?.groupValues?.getOrNull(1).orEmpty()
                    val clean = cleanMovieTitle(
                        title.replace(Regex("""\(\s*Tamil\s*Web\s*Series\s*\)""", RegexOption.IGNORE_CASE), "")
                            .replace(Regex("""\s*(?:Tamil\s*)?Web\s*Series\s*$""", RegexOption.IGNORE_CASE), "")
                            .trim()
                    )
                    pageItems.add(JSONObject().apply {
                        put("id", "mda:$slug")
                        put("topicUrl", absUrl)
                        put("name", clean.ifBlank { title })
                        if (year.isNotBlank()) put("releaseYear", year)
                        put("description", "$clean · Tamil Web Series (Moviesda Direct MP4 Episodes)")
                        put("genres", JSONArray().put("Web Series").put("Tamil"))
                        put("catalogSource", "Moviesda · Tamil Web Series")
                        put("qualityBadge", "720p")
                        put("audioBadge", "TAMIL SERIES")
                        put("isMultiAudio", false)
                        put("hasTamilAudio", true)
                        put("isSeries", true)
                    })
                }
                pageItems
            }
        }

        val out = ArrayList<JSONObject>()
        val seen = HashSet<String>()
        val futures = runCatching { pool.invokeAll(tasks, 8_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                for (item in runCatching { f.get() }.getOrNull().orEmpty()) {
                    val id = item.optString("id")
                    if (id.isNotBlank() && seen.add(id)) out.add(item)
                }
            }
        }
        if (out.isNotEmpty()) {
            enrichCatalogHeadPosters(out, headLimit = 14, isSeries = true)
            cache.write("moviesda_cat_v2", toJsonArray(out).toString())
        }
        return out
    }

    private fun searchMoviesdaSeries(query: String, yearHint: String = ""): List<JSONObject> {
        if (normalizeMovieTitleForMatch(query).length < 2) return emptyList()
        return fetchMoviesdaSeriesCatalog()
            .mapNotNull { item ->
                val raw = item.optString("name")
                val sc = scoreTamilMvTopicMatch(
                    targetTitle = query,
                    targetYear = yearHint,
                    candidateRawTitle = "$raw ${item.optString("topicUrl")}",
                    candidateCleanTitle = raw,
                    candidateYear = item.optString("releaseYear"),
                    expectedIsSeries = true
                )
                if (sc >= 650) item to sc else null
            }
            .sortedByDescending { it.second }
            .map { it.first }
    }

    private data class CrawlCandidate(
        val url: String,
        val label: String,
        val season: Int,
        val episode: Int?,
        val qualityLabel: String,
        val sizeLabel: String?,
        val sourcePageUrl: String,
        val priority: Int
    )

    private fun resolveMoviesdaRootUrls(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        topicUrlHint: String
    ): List<String> {
        val activeMoviesdaBase = getActiveMirrorFor("moviesda")
        val roots = LinkedHashSet<String>()
        if (topicUrlHint.contains("moviesda", true) && NetClient.isSafePublicHttpUrl(topicUrlHint)) {
            val rewrittenTopic = runCatching {
                val u = URI(topicUrlHint)
                val activeUri = URI(activeMoviesdaBase)
                if (!u.host.equals(activeUri.host, true)) {
                    "$activeMoviesdaBase${u.rawPath ?: "/"}${if (!u.rawQuery.isNullOrBlank()) "?${u.rawQuery}" else ""}"
                } else {
                    topicUrlHint
                }
            }.getOrDefault(topicUrlHint)
            roots.add(rewrittenTopic)
        }
        if (rawId.startsWith("mda:")) {
            val slug = runCatching { URLDecoder.decode(rawId.removePrefix("mda:"), "UTF-8") }.getOrDefault("").trim('/')
            if (slug.startsWith("http", true)) {
                roots.add(slug)
            } else if (slug.isNotBlank()) {
                roots.add("$activeMoviesdaBase/$slug/")
            }
        }
        if (roots.isEmpty() && titleHint.length >= 2) {
            if (isSeries) {
                for (hit in searchMoviesdaSeries(titleHint, yearHint).take(3)) {
                    hit.optString("topicUrl").takeIf { NetClient.isSafePublicHttpUrl(it) }?.let { roots.add(it) }
                }
            }
            val latestMoviesdaBase = getActiveMirrorFor("moviesda")
            val cleanSlug = cleanTitleForSearch(titleHint).lowercase(Locale.US)
                .replace(Regex("""[^a-z0-9]+"""), "-").trim('-')
            val yr = if (yearHint.matches(Regex("""\d{4}"""))) "-$yearHint" else ""
            if (cleanSlug.isNotBlank()) {
                if (isSeries) {
                    if (yr.isNotBlank()) {
                        roots.add("$latestMoviesdaBase/$cleanSlug$yr-tamil-web-series/")
                    }
                    roots.add("$latestMoviesdaBase/$cleanSlug-tamil-web-series/")
                    roots.add("$latestMoviesdaBase/$cleanSlug-web-series/")
                } else {
                    if (yr.isNotBlank()) {
                        roots.add("$latestMoviesdaBase/$cleanSlug$yr-tamil-movie/")
                        roots.add("$latestMoviesdaBase/$cleanSlug$yr-movie-download/")
                        roots.add("$latestMoviesdaBase/$cleanSlug-$yearHint/")
                    }
                    roots.add("$latestMoviesdaBase/$cleanSlug-tamil-movie/")
                    roots.add("$latestMoviesdaBase/$cleanSlug-movie-download/")
                }
            }
        }
        return roots.toList()
    }

    private fun crawlMoviesdaDownloadCandidates(
        rootUrls: List<String>,
        isSeries: Boolean,
        targetSeason: Int? = null,
        targetEpisode: Int? = null
    ): List<CrawlCandidate> {
        if (rootUrls.isEmpty()) return emptyList()
        data class Node(val url: String, val depth: Int, val seasonHint: Int, val priority: Int)
        val queue = ArrayList<Node>()
        for ((idx, u) in rootUrls.take(3).withIndex()) {
            queue.add(Node(u, 0, targetSeason ?: 1, 1000 - idx * 50))
        }
        val visited = HashSet<String>()
        val leaves = ArrayList<CrawlCandidate>()
        val seenLeaves = HashSet<String>()
        val deadline = System.currentTimeMillis() + 11_000L
        var budget = if (isSeries) 24 else 10
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([\s\S]{1,240}?)</a>""", RegexOption.IGNORE_CASE)

        val moviesdaReferer = "${getActiveMirrorFor("moviesda")}/"
        while (queue.isNotEmpty() && budget > 0 && System.currentTimeMillis() < deadline) {
            queue.sortByDescending { it.priority }
            val node = queue.removeAt(0)
            if (!visited.add(node.url)) continue
            budget--
            val html = runCatching {
                NetClient.fetchText(node.url, referer = moviesdaReferer, timeoutMs = 5_500L, allowWebViewCfBypass = false)
            }.getOrNull() ?: continue

            for (m in rx.findAll(html)) {
                val href = resolveUrl(node.url, m.groupValues[1]) ?: continue
                val label = stripHtmlTags(m.groupValues[2]).trim()
                if (label.length < 2) continue
                val lowerHref = href.lowercase(Locale.US)
                val lowerLbl = label.lowercase(Locale.US)
                if (lowerLbl.contains("home") || lowerLbl.contains("disclaimer") || lowerLbl.contains("dmca") ||
                    lowerLbl.contains("privacy") || lowerLbl.contains("contact") || lowerLbl.contains("trailer") ||
                    lowerLbl.contains("sample") || lowerLbl.contains("telegram") ||
                    lowerHref.contains("/tamil-web-series-download") && !lowerHref.contains("get-page=") && !lowerHref.contains("page=") ||
                    lowerHref.contains("/tamil-movies/") || lowerHref.contains("/tamil-dubbed-movies/")
                ) {
                    continue
                }
                val parsedUri = runCatching { URI(href) }.getOrNull() ?: continue
                val host = parsedUri.host?.lowercase(Locale.US).orEmpty()
                if (!host.contains("moviesda") && !host.contains("moviespage") && !host.contains("downloadpage") &&
                    !host.contains("uptomkv") && !host.contains("onestream") && !host.contains("fastbytes")
                ) {
                    continue
                }

                val combined = "$label $href"
                val qLabel = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.let {
                    if (it.equals("2160p", true) || it.equals("4k", true)) "4K" else it.lowercase(Locale.US)
                } ?: "720p"
                val sz = SIZE_RX.find(label)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)
                val sePair = parseSeasonEpisodeFromText(combined, node.seasonHint)
                val childSeason = sePair?.first ?: parseSeasonHintFromText(combined) ?: node.seasonHint

                val isDownloadLeaf = lowerHref.contains("/download/") ||
                    lowerHref.contains("/download/file/") ||
                    lowerHref.contains("/download/page/") ||
                    lowerHref.contains("download.php")

                if (isDownloadLeaf) {
                    if (targetSeason != null && sePair != null && sePair.first != targetSeason) continue
                    if (targetEpisode != null && sePair != null && sePair.second != targetEpisode) continue
                    if (seenLeaves.add(href)) {
                        val prio = (if (qLabel == "1080p") 400 else if (qLabel == "720p") 250 else 100) +
                            if (lowerLbl.contains("original")) 120 else 0
                        leaves.add(CrawlCandidate(href, label, childSeason, sePair?.second, qLabel, sz, node.url, prio))
                    }
                    continue
                }

                if (node.depth < 2 && !visited.contains(href)) {
                    val looksRelevantFolder = lowerLbl.contains("season") || lowerLbl.contains("original") ||
                        lowerLbl.contains("1080p") || lowerLbl.contains("720p") || lowerLbl.contains("hd") ||
                        lowerLbl.contains("epi") || lowerLbl.contains("part") ||
                        lowerHref.contains("get-page=") || lowerHref.contains("?page=") ||
                        sePair != null || lowerHref.contains("moviesda")
                    if (looksRelevantFolder) {
                        var prio = 200
                        if (lowerLbl.contains("original")) prio += 300
                        if (lowerLbl.contains("1080p")) prio += 280
                        if (lowerLbl.contains("720p")) prio += 180
                        if (sePair != null || lowerLbl.contains("epi")) prio += 240
                        if (targetSeason != null && childSeason == targetSeason) prio += 250
                        if (targetEpisode != null && sePair?.second == targetEpisode) prio += 400
                        queue.add(Node(href, node.depth + 1, childSeason, prio))
                    }
                }
            }
        }
        return leaves.sortedByDescending { it.priority }
    }

    private fun findMoviesdaStreams(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        topicUrlHint: String = "",
        season: Int? = null,
        episode: Int? = null
    ): List<JSONObject> {
        val roots = resolveMoviesdaRootUrls(rawId, titleHint, yearHint, isSeries, topicUrlHint)
        val leaves = crawlMoviesdaDownloadCandidates(roots, isSeries, season, episode)
        val out = ArrayList<JSONObject>()
        for ((idx, c) in leaves.take(if (isSeries) 16 else 8).withIndex()) {
            val qDisp = if (c.qualityLabel.equals("4K", true)) "4K" else c.qualityLabel
            out.add(makeStreamObj(
                id = "mda_st_${idx + 1}",
                title = c.label,
                providerName = "Moviesda Direct",
                sourceAddon = "Moviesda Direct",
                qualityLabel = qDisp,
                audioLabel = "Tamil",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = c.url,
                needsResolve = true,
                referer = c.sourcePageUrl,
                fallbackOpenUrl = c.url,
                sizeLabel = c.sizeLabel,
                fastPlayScore = if (qDisp.equals("1080p", true)) 8250 else 7800
            ))
        }
        return out
    }

    private fun fetchMoviesdaSeriesBundle(
        rawId: String,
        titleHint: String,
        yearHint: String,
        topicUrlHint: String,
        preferredQuality: String
    ): SeriesBundle? {
        val roots = resolveMoviesdaRootUrls(rawId, titleHint, yearHint, isSeries = true, topicUrlHint = topicUrlHint)
        val leaves = crawlMoviesdaDownloadCandidates(roots, isSeries = true)
        if (leaves.isEmpty()) return null
        val epMap = LinkedHashMap<String, JSONObject>()
        val seasonsSet = LinkedHashSet<Int>()
        val qualSet = LinkedHashSet<String>()
        var seqFallbackEp = 1

        for (c in leaves) {
            val se = c.season.coerceAtLeast(1)
            val epNum = c.episode ?: seqFallbackEp++
            seasonsSet.add(se)
            val q = c.qualityLabel
            qualSet.add(q)
            val epPad = "S${pad2(se)}E${pad2(epNum)}"
            val fn = "${cleanTitleForSearch(titleHint).ifBlank { "Series" }}_${epPad}_$q.mp4"
            val st = makeStreamObj(
                id = "mda_st_s${se}_e$epNum",
                title = c.label,
                providerName = "Moviesda Direct",
                sourceAddon = "Moviesda Direct",
                qualityLabel = q,
                audioLabel = "Tamil",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = c.url,
                needsResolve = true,
                referer = c.sourcePageUrl,
                fallbackOpenUrl = c.url,
                sizeLabel = c.sizeLabel,
                fastPlayScore = if (q.equals("1080p", true)) 8250 else 7800
            )
            st.put("filename", fn)
            val epObj = JSONObject().apply {
                put("id", "mda_${se}_$epNum")
                put("season", se)
                put("episode", epNum)
                put("label", "Episode $epNum")
                put("episodeTitle", c.label)
                put("qualityLabel", q)
                if (!c.sizeLabel.isNullOrBlank()) put("sizeLabel", c.sizeLabel)
                put("audioLabel", "Tamil")
                put("audioLanguages", JSONArray().put("Tamil"))
                put("infoHash", "")
                put("filename", fn)
                put("resolveOnPlay", false)
                put("stream", st)
            }
            val key = "$se:$epNum"
            val prev = epMap[key]
            val prevQ = prev?.optString("qualityLabel", "HD") ?: ""
            if (prev == null || shouldReplaceSeriesEpisode(prevQ, q, preferredQuality)) {
                epMap[key] = epObj
            }
        }
        if (epMap.isEmpty()) return null
        return SeriesBundle(seasonsSet.toList().sorted(), qualSet.toList(), epMap.values.toList())
    }

    // ==================== ISAIDUB (FIXED SLUG RECONSTRUCTION + MULTI-LEVEL CRAWLER) ====================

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
        if (!found.isNullOrBlank()) {
            cache.write("active_mirror_isaidub", found)
            cachedIsaiDubMirror = found to System.currentTimeMillis()
            return found
        }
        val diskSaved = cache.read("active_mirror_isaidub", 24 * 60 * 60_000L)
        if (!diskSaved.isNullOrBlank() && NetClient.isSafePublicHttpUrl(diskSaved)) {
            cachedIsaiDubMirror = diskSaved to System.currentTimeMillis()
            return diskSaved
        }
        for (cand in listOf(
            ISAIDUB_DEFAULT_MIRROR,
            "https://isaidub.cool",
            "https://isaidub.net",
            "https://isaidub.org",
            "https://isaidub.love",
            "https://isaidubhd.com"
        )) {
            val probe = runCatching {
                NetClient.fetchText("$cand/tamil-dubbed-web-series/", referer = "$cand/", timeoutMs = 4_000L, allowWebViewCfBypass = false)
            }.getOrNull().orEmpty()
            if (probe.contains("tamil-dubbed-web-series", true) || probe.contains("/movie/", true)) {
                cache.write("active_mirror_isaidub", cand)
                cachedIsaiDubMirror = cand to System.currentTimeMillis()
                return cand
            }
        }
        val resolved = ISAIDUB_DEFAULT_MIRROR
        cachedIsaiDubMirror = resolved to System.currentTimeMillis()
        return resolved
    }

    private fun fetchIsaiDubSeriesCatalog(forceRefresh: Boolean = false): List<JSONObject> {
        if (!forceRefresh) {
            cache.read("isaidub_cat_v2", 20 * 60_000L)?.let { cached ->
                val arr = runCatching { JSONArray(cached) }.getOrNull()
                if (arr != null && arr.length() > 0) {
                    return List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
                }
            }
        }
        val mirror = discoverIsaiDubMirror()
        val pageUrls = listOf(
            "$mirror/tamil-dubbed-web-series/",
            "$mirror/tamil-dubbed-web-series/?get-page=2",
            "$mirror/tamil-dubbed-web-series/?get-page=3"
        )
        val tasks = pageUrls.map { url ->
            Callable<List<JSONObject>> {
                val html = runCatching {
                    NetClient.fetchText(url, referer = "$mirror/", timeoutMs = 7_000L, allowWebViewCfBypass = false)
                }.getOrNull() ?: return@Callable emptyList()
                parseIsaiDubListingHtml(html, mirror, url, forceSeries = true)
            }
        }
        val out = ArrayList<JSONObject>()
        val seen = HashSet<String>()
        val futures = runCatching { pool.invokeAll(tasks, 8_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                for (item in runCatching { f.get() }.getOrNull().orEmpty()) {
                    val id = item.optString("id")
                    if (id.isNotBlank() && seen.add(id)) out.add(item)
                }
            }
        }
        if (out.isNotEmpty()) {
            enrichCatalogHeadPosters(out, headLimit = 14, isSeries = true)
            cache.write("isaidub_cat_v2", toJsonArray(out).toString())
        }
        return out
    }

    private fun parseIsaiDubListingHtml(
        html: String,
        mirror: String,
        pageUrl: String,
        forceSeries: Boolean
    ): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([\s\S]{2,260}?)</a>""", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        for (m in rx.findAll(html)) {
            val href = resolveUrl(pageUrl, m.groupValues[1]) ?: continue
            val lowerUrl = href.lowercase(Locale.US)
            if (!lowerUrl.contains("/movie/") && !lowerUrl.contains("isaidub", true) && !lowerUrl.contains("isaiidub", true)) continue
            if (Regex("""tamil-dubbed-movies-(?:collections|download)|hollywood-movies-in-english""").containsMatchIn(lowerUrl)) continue
            if (!seen.add(href)) continue
            val rawText = stripHtmlTags(m.groupValues[2]).trim()
            if (rawText.length < 3) continue
            val lower = rawText.lowercase(Locale.US)
            if (lower.contains("home") || lower.contains("disclaimer") || lower.contains("dmca") || (lower.contains("tamil dubbed") && rawText.length < 24)) continue
            val slug = runCatching { URI(href).path.trim('/').removePrefix("movie/").trim() }.getOrDefault("")
            if (slug.isBlank()) continue
            val cleanTitle = rawText
                .replace(Regex("""\s*\[(?:Download|Watch|360p|720p|1080p)[^\]]*\]""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*\(Original HD\).*$""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*NEW\b.*$""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\(\s*(?:19|20)\d{2}\s*\)"""), "")
                .replace(Regex("""\(\s*Tamil\s*Dubbed\s*(?:Web\s*Series|Series)?\s*\)""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s*(?:Tamil\s*Dubbed\s*)?Web\s*Series\s*$""", RegexOption.IGNORE_CASE), "")
                .replace(Regex("""\s+"""), " ")
                .trim()
                .ifBlank { rawText }
            val year = YEAR_RX.find(rawText)?.groupValues?.getOrNull(1)
                ?: Regex("""-((?:19|20)\d{2})-""").find(lowerUrl)?.groupValues?.getOrNull(1).orEmpty()
            val isSeries = forceSeries || lower.contains("series") || lower.contains("season") || lowerUrl.contains("web-series")
            out.add(JSONObject().apply {
                put("id", "idb:$slug")
                put("topicUrl", href)
                put("name", cleanTitle)
                if (year.isNotBlank()) put("releaseYear", year)
                put("description", "Tamil Dubbed Web Series · Episode-Wise Direct MP4 ($href)")
                put("genres", JSONArray().put("Web Series").put("Tamil Dubbed"))
                put("catalogSource", "isaiDub · Tamil Dubbed Web Series")
                put("qualityBadge", "HD")
                put("audioBadge", "TAM DUBBED SERIES")
                put("isMultiAudio", false)
                put("hasTamilAudio", true)
                put("isSeries", isSeries)
            })
        }
        return out
    }

    private fun fetchIsaiDubLatest(): List<JSONObject> {
        val mirror = discoverIsaiDubMirror()
        val html = runCatching {
            NetClient.fetchText("$mirror/recent-updates/", referer = "$mirror/", timeoutMs = 7_500L, allowWebViewCfBypass = false)
        }.getOrNull() ?: return emptyList()
        return parseIsaiDubListingHtml(html, mirror, "$mirror/recent-updates/", forceSeries = false)
    }

    private fun searchIsaiDubCatalog(
        query: String,
        yearHint: String = "",
        isSeries: Boolean? = null
    ): List<JSONObject> {
        if (normalizeMovieTitleForMatch(query).length < 2) return emptyList()
        val combined = fetchIsaiDubSeriesCatalog() + fetchIsaiDubLatest()
        val seen = HashSet<String>()
        return combined
            .mapNotNull { item ->
                val id = item.optString("id")
                val candIsSeries = item.optBoolean("isSeries", false)
                if (isSeries != null && candIsSeries != isSeries) return@mapNotNull null
                val raw = item.optString("name")
                val sc = scoreTamilMvTopicMatch(
                    targetTitle = query,
                    targetYear = yearHint,
                    candidateRawTitle = "$raw ${item.optString("topicUrl")}",
                    candidateCleanTitle = raw,
                    candidateYear = item.optString("releaseYear"),
                    expectedIsSeries = isSeries
                )
                if (sc >= 650 && seen.add(id)) item to sc else null
            }
            .sortedByDescending { it.second }
            .map { it.first }
    }

    private fun buildIsaiDubSlugCandidates(titleHint: String, yearHint: String, mirror: String, isSeries: Boolean): List<String> {
        val clean = cleanTitleForSearch(titleHint).lowercase(Locale.US)
            .replace(Regex("""\bseason\s*0*\d+\b"""), " ")
            .replace(Regex("""[^a-z0-9]+"""), "-")
            .trim('-')
        if (clean.isBlank()) return emptyList()
        val yr = if (yearHint.matches(Regex("""\d{4}"""))) "-$yearHint" else ""
        val urls = LinkedHashSet<String>()
        if (isSeries) {
            if (yr.isNotBlank()) {
                urls.add("$mirror/movie/$clean$yr-tamil-dubbed-web-series/")
                urls.add("$mirror/movie/$clean$yr-tamil-dubbed-series/")
            }
            urls.add("$mirror/movie/$clean-tamil-dubbed-web-series/")
            urls.add("$mirror/movie/$clean-tamil-dubbed-series/")
            urls.add("$mirror/movie/$clean-season-01-tamil-dubbed-web-series/")
            urls.add("$mirror/movie/$clean-season-1-tamil-dubbed-web-series/")
        } else {
            if (yr.isNotBlank()) {
                urls.add("$mirror/movie/$clean$yr-tamil-dubbed-movie/")
                urls.add("$mirror/movie/$clean$yr/")
            }
            urls.add("$mirror/movie/$clean-tamil-dubbed-movie/")
            urls.add("$mirror/movie/$clean-tamil-dubbed/")
        }
        return urls.toList()
    }

    private fun resolveIsaiDubRootUrls(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        topicUrlHint: String,
        mirror: String
    ): List<String> {
        val roots = LinkedHashSet<String>()
        if ((topicUrlHint.contains("isaiidub", true) || topicUrlHint.contains("isaidub", true)) &&
            NetClient.isSafePublicHttpUrl(topicUrlHint)
        ) {
            roots.add(topicUrlHint)
        }
        // FIX: parseIsaiDubListingHtml stores "idb:$slug" (bare slug, NOT a full URL).
        // Reconstruct "$mirror/movie/$slug/" cleanly instead of passing a bare slug into isSafePublicHttpUrl!
        if (rawId.startsWith("idb:")) {
            val decoded = runCatching { URLDecoder.decode(rawId.removePrefix("idb:"), "UTF-8") }.getOrDefault("").trim('/')
            if (decoded.startsWith("http", true)) {
                roots.add(decoded)
            } else if (decoded.isNotBlank()) {
                val cleanSlug = decoded.removePrefix("movie/").trim('/')
                roots.add("$mirror/movie/$cleanSlug/")
            }
        }
        if (titleHint.length >= 2) {
            for (hit in searchIsaiDubCatalog(titleHint, yearHint, isSeries).take(3)) {
                hit.optString("topicUrl").takeIf { NetClient.isSafePublicHttpUrl(it) }?.let { roots.add(it) }
            }
            if (roots.isEmpty()) {
                val probeCandidates = buildIsaiDubSlugCandidates(titleHint, yearHint, mirror, isSeries)
                val probeTasks = probeCandidates.take(6).map { url ->
                    Callable<String?> {
                        val res = runCatching {
                            NetClient.fetchTextWithMeta(url, referer = "$mirror/", timeoutMs = 4_500L, allowWebViewCfBypass = false)
                        }.getOrNull() ?: return@Callable null
                        if (res.body.contains("/movie/", true) || res.body.contains("/download/page/", true)) {
                            res.finalUrl
                        } else {
                            null
                        }
                    }
                }
                val futures = runCatching { pool.invokeAll(probeTasks, 5_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
                for (f in futures) {
                    if (f.isDone && !f.isCancelled) {
                        runCatching { f.get() }.getOrNull()?.let { roots.add(it) }
                    }
                }
            }
        }
        return roots.toList()
    }

    private fun crawlIsaiDubDownloadCandidates(
        rootUrls: List<String>,
        mirror: String,
        isSeries: Boolean,
        targetSeason: Int? = null,
        targetEpisode: Int? = null
    ): List<CrawlCandidate> {
        if (rootUrls.isEmpty()) return emptyList()
        data class Node(val url: String, val depth: Int, val seasonHint: Int, val episodeHint: Int?, val priority: Int)
        val queue = ArrayList<Node>()
        for ((idx, u) in rootUrls.take(3).withIndex()) {
            queue.add(Node(u, 0, targetSeason ?: 1, targetEpisode, 1000 - idx * 50))
        }
        val visited = HashSet<String>()
        val leaves = ArrayList<CrawlCandidate>()
        val seenLeaves = HashSet<String>()
        val maxDepth = if (isSeries) 5 else 3
        var budget = if (isSeries) 36 else 12
        val deadline = System.currentTimeMillis() + 12_000L
        val rx = Regex("""href=["']([^"']+)["'][^>]*>([\s\S]{1,240}?)</a>""", RegexOption.IGNORE_CASE)

        while (queue.isNotEmpty() && budget > 0 && System.currentTimeMillis() < deadline) {
            queue.sortByDescending { it.priority }
            val node = queue.removeAt(0)
            if (!visited.add(node.url)) continue
            budget--
            val html = runCatching {
                NetClient.fetchText(node.url, referer = "$mirror/", timeoutMs = 5_000L, allowWebViewCfBypass = false)
            }.getOrNull() ?: continue

            for (m in rx.findAll(html)) {
                val href = resolveUrl(node.url, m.groupValues[1]) ?: continue
                val lbl = stripHtmlTags(m.groupValues[2]).trim()
                if (lbl.length < 2) continue
                val lowerHref = href.lowercase(Locale.US)
                val lowerLbl = lbl.lowercase(Locale.US)
                if (lowerLbl.contains("home") || lowerLbl.contains("disclaimer") || lowerLbl.contains("dmca") ||
                    lowerLbl.contains("privacy") || lowerLbl.contains("contact") || lowerLbl.contains("trailer") ||
                    lowerLbl.contains("sample") || lowerLbl.contains("telegram") ||
                    Regex("""tamil-dubbed-movies-(?:collections|download)|recent-updates|hollywood-movies-in-english""").containsMatchIn(lowerHref)
                ) {
                    continue
                }
                val combined = "$lbl $href"
                val qLabel = QUALITY_RX.find(combined)?.groupValues?.getOrNull(1)?.let {
                    if (it.equals("2160p", true) || it.equals("4k", true)) "4K" else it.lowercase(Locale.US)
                } ?: "720p"
                val sz = SIZE_RX.find(lbl)?.groupValues?.getOrNull(1)?.uppercase(Locale.US)
                val sePair = parseSeasonEpisodeFromText(combined, node.seasonHint)
                val childSeason = sePair?.first ?: parseSeasonHintFromText(combined) ?: node.seasonHint
                val childEp = sePair?.second ?: node.episodeHint

                val isDownloadLeaf = Regex("""/download/(?:page|file|view)/\d+|download\.php\?(?:dl|url)=""", RegexOption.IGNORE_CASE).containsMatchIn(lowerHref)
                if (isDownloadLeaf) {
                    if (targetSeason != null && childSeason != targetSeason) continue
                    if (targetEpisode != null && childEp != null && childEp != targetEpisode) continue
                    if (seenLeaves.add(href)) {
                        var prio = when (qLabel) {
                            "1080p" -> 420
                            "720p" -> 280
                            "4K" -> 350
                            else -> 120
                        }
                        if (lowerLbl.contains("original")) prio += 140
                        leaves.add(CrawlCandidate(href, lbl, childSeason, childEp, qLabel, sz, node.url, prio))
                    }
                    continue
                }

                if (node.depth < maxDepth && !visited.contains(href)) {
                    val isSiteFolder = lowerHref.contains("/movie/") || lowerHref.contains("get-page=") || lowerHref.contains("?page=")
                    if (!isSiteFolder) continue
                    var prio = 150
                    if (lowerLbl.contains("original")) prio += 400
                    if (lowerLbl.contains("1080p")) prio += 350
                    if (lowerLbl.contains("season")) prio += 250
                    if (lowerLbl.contains("720p")) prio += 220
                    if (sePair != null || lowerLbl.contains("epi")) prio += 200
                    if (lowerHref.contains("get-page=") || lowerHref.contains("?page=")) prio += 120
                    if (targetSeason != null && childSeason == targetSeason) prio += 260
                    if (targetEpisode != null && childEp == targetEpisode) prio += 420
                    queue.add(Node(href, node.depth + 1, childSeason, childEp, prio))
                }
            }
        }
        return leaves.sortedByDescending { it.priority }
    }

    private fun findIsaiDubStreams(
        rawId: String,
        titleHint: String,
        yearHint: String,
        isSeries: Boolean,
        topicUrlHint: String = "",
        season: Int? = null,
        episode: Int? = null
    ): List<JSONObject> {
        val mirror = discoverIsaiDubMirror()
        val roots = resolveIsaiDubRootUrls(rawId, titleHint, yearHint, isSeries, topicUrlHint, mirror)
        val leaves = crawlIsaiDubDownloadCandidates(roots, mirror, isSeries, season, episode)
        val out = ArrayList<JSONObject>()
        for ((idx, c) in leaves.take(if (isSeries) 16 else 8).withIndex()) {
            val qDisp = if (c.qualityLabel.equals("4K", true)) "4K" else c.qualityLabel
            out.add(makeStreamObj(
                id = "idb_st_${idx + 1}",
                title = c.label,
                providerName = "isaiDub Direct",
                sourceAddon = "isaiDub Direct",
                qualityLabel = qDisp,
                audioLabel = "Tamil Dubbed",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = c.url,
                needsResolve = true,
                referer = c.sourcePageUrl,
                fallbackOpenUrl = c.url,
                sizeLabel = c.sizeLabel,
                fastPlayScore = if (qDisp.equals("1080p", true)) 8200 else 7600
            ))
        }
        return out
    }

    private fun fetchIsaiDubSeriesBundle(
        rawId: String,
        titleHint: String,
        yearHint: String,
        topicUrlHint: String,
        preferredQuality: String
    ): SeriesBundle? {
        val mirror = discoverIsaiDubMirror()
        val roots = resolveIsaiDubRootUrls(rawId, titleHint, yearHint, true, topicUrlHint, mirror)
        val leaves = crawlIsaiDubDownloadCandidates(roots, mirror, isSeries = true)
        if (leaves.isEmpty()) return null
        val epMap = LinkedHashMap<String, JSONObject>()
        val seasonsSet = LinkedHashSet<Int>()
        val qualSet = LinkedHashSet<String>()
        var seqFallbackEp = 1

        for (c in leaves) {
            val se = c.season.coerceAtLeast(1)
            val epNum = c.episode ?: seqFallbackEp++
            seasonsSet.add(se)
            val q = c.qualityLabel
            qualSet.add(q)
            val epPad = "S${pad2(se)}E${pad2(epNum)}"
            val fn = "${cleanTitleForSearch(titleHint).ifBlank { "Series" }}_${epPad}_$q.mp4"
            val st = makeStreamObj(
                id = "idb_st_s${se}_e$epNum",
                title = c.label,
                providerName = "isaiDub Direct",
                sourceAddon = "isaiDub Direct",
                qualityLabel = q,
                audioLabel = "Tamil Dubbed",
                audioLanguages = listOf("Tamil"),
                pendingResolveUrl = c.url,
                needsResolve = true,
                referer = c.sourcePageUrl,
                fallbackOpenUrl = c.url,
                sizeLabel = c.sizeLabel,
                fastPlayScore = if (q.equals("1080p", true)) 8200 else 7600
            )
            st.put("filename", fn)
            val epObj = JSONObject().apply {
                put("id", "idb_${se}_$epNum")
                put("season", se)
                put("episode", epNum)
                put("label", "Episode $epNum")
                put("episodeTitle", c.label)
                put("qualityLabel", q)
                if (!c.sizeLabel.isNullOrBlank()) put("sizeLabel", c.sizeLabel)
                put("audioLabel", "Tamil Dubbed")
                put("audioLanguages", JSONArray().put("Tamil"))
                put("infoHash", "")
                put("filename", fn)
                put("resolveOnPlay", false)
                put("stream", st)
            }
            val key = "$se:$epNum"
            val prev = epMap[key]
            val prevQ = prev?.optString("qualityLabel", "HD") ?: ""
            if (prev == null || shouldReplaceSeriesEpisode(prevQ, q, preferredQuality)) {
                epMap[key] = epObj
            }
        }
        if (epMap.isEmpty()) return null
        return SeriesBundle(seasonsSet.toList().sorted(), qualSet.toList(), epMap.values.toList())
    }

    // ==================== DIRECT LINK UNWRAPPER ====================

    private fun resolveDirectLinkChain(rawUrl: String, referer: String?, quality: String?): JSONObject {
        val cleanInitialUrl = rawUrl.trim().replace(" ", "%20")
        val hops = JSONArray().put(cleanInitialUrl)

        // 1. NetMirror API (/api/download-info -> { qualities: [...] }), stripping &q= and dropping Origin on CDN GET
        if (Regex("""netmirror\.[a-z]{2,10}""", RegexOption.IGNORE_CASE).containsMatchIn(cleanInitialUrl) ||
            cleanInitialUrl.contains("aoneroom.com", true) ||
            cleanInitialUrl.contains("hakunaymatata.com", true)
        ) {
            val nmOrigin = getActiveMirrorFor("netmirror")
            val qFromUrl = Regex("""[?&]q=([^&]+)""", RegexOption.IGNORE_CASE)
                .find(cleanInitialUrl)?.groupValues?.getOrNull(1)
                ?.let { runCatching { URLDecoder.decode(it, "UTF-8") }.getOrNull() }
            val effectiveQuality = quality?.takeIf { it.isNotBlank() } ?: qFromUrl
            val apiUrl = stripNetMirrorQueryFlagQ(cleanInitialUrl)

            var arr = extractNetMirrorQualitiesArray(
                runCatching { JSONObject(NetClient.fetchJson(apiUrl, referer = "$nmOrigin/", timeoutMs = 9_500L)) }.getOrNull()
            )

            // Fallback: if this track returned empty qualities, query detail API and probe alternate tracks / root subjectId
            if (arr == null || arr.length() == 0) {
                val dpParam = Regex("""[?&]dp=([^&]+)""").find(apiUrl)?.groupValues?.getOrNull(1)
                    ?.let { runCatching { URLDecoder.decode(it, "UTF-8") }.getOrNull() }.orEmpty()
                val curSubId = Regex("""[?&]subjectId=([^&]+)""").find(apiUrl)?.groupValues?.getOrNull(1).orEmpty()
                val typeNum = Regex("""[?&]type=(\d+)""").find(apiUrl)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 1
                val seNum = Regex("""[?&]se=(\d+)""").find(apiUrl)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
                val epNum = Regex("""[?&]ep=(\d+)""").find(apiUrl)?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
                if (dpParam.isNotBlank()) {
                    val det = fetchNetMirrorDetail(dpParam)
                    if (det != null) {
                        val rootSub = det.optString("subjectId")
                        val rootDp = det.optString("detailPath", dpParam)
                        val dubs = extractQualifiedNetMirrorDubs(det.optJSONArray("dubs"), rootSub, rootDp, det.optString("title"))
                        val candidates = (dubs.map { it.subjectId to it.detailPath } + listOf(rootSub to rootDp))
                            .distinct()
                            .filter { (sid, _) -> sid.isNotBlank() && sid != curSubId }
                        for ((altSub, altDp) in candidates.take(3)) {
                            val altUrl = buildNetMirrorDownloadInfoUrl(altSub, altDp, typeNum, seNum, epNum, null)
                            val altArr = extractNetMirrorQualitiesArray(
                                runCatching { JSONObject(NetClient.fetchJson(altUrl, referer = "$nmOrigin/", timeoutMs = 8_000L)) }.getOrNull()
                            )
                            if (altArr != null && altArr.length() > 0) {
                                arr = altArr
                                hops.put(altUrl)
                                break
                            }
                        }
                    }
                }
            }

            if (arr != null && arr.length() > 0) {
                var pickedUrl = ""
                var pickedSize = 0L
                var bestRes = -1
                val desiredRes = effectiveQuality?.let { Regex("""\d{3,4}""").find(it)?.value?.toIntOrNull() }
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val u = o.optString("url").trim().replace(" ", "%20")
                    if (!NetClient.isSafePublicHttpUrl(u)) continue
                    val res = parseNetMirrorResInt(o)
                    if (desiredRes != null && res == desiredRes) {
                        pickedUrl = u
                        pickedSize = o.optLong("size", 0L)
                        bestRes = res
                        break
                    }
                    // Otherwise prefer highest resolution <= 1080p, or first available
                    val scoreCurr = if (res in 1..1080) res else if (res > 1080) 100 else 0
                    val scoreBest = if (bestRes in 1..1080) bestRes else if (bestRes > 1080) 100 else -1
                    if (pickedUrl.isBlank() || scoreCurr > scoreBest) {
                        pickedUrl = u
                        pickedSize = o.optLong("size", 0L)
                        bestRes = res
                    }
                }
                if (NetClient.isSafePublicHttpUrl(pickedUrl)) {
                    hops.put(pickedUrl)
                    val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(null, pickedUrl, "video/mp4")
                    val token = registerDirectSession(pickedUrl, NETMIRROR_REFERER, NetClient.chromeUserAgent(pickedUrl), null, null, fn)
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
            return JSONObject().apply {
                put("ok", false)
                put("usedGDrive", false)
                put("needsRemux", false)
                put("fallbackOpenUrl", rawUrl)
                put("hops", hops)
                put("error", "NetMirror stream is temporarily unavailable on this track.")
            }
        }

        // 2. Google Drive direct download link
        if (cleanInitialUrl.contains("drive.google.com", true) || cleanInitialUrl.contains("drive.usercontent.google.com", true)) {
            val gdId = Regex("""(?:/d/|id=)([A-Za-z0-9_-]{18,64})""").find(cleanInitialUrl)?.groupValues?.getOrNull(1)
            if (gdId != null) {
                val gdDirect = "https://drive.usercontent.google.com/download?id=$gdId&export=download&confirm=t"
                hops.put(gdDirect)
                val fn = "movie_$gdId.mkv"
                val token = registerDirectSession(gdDirect, cleanInitialUrl, NetClient.chromeUserAgent(gdDirect), null, null, fn)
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
        if (cleanInitialUrl.contains("pixeldrain.com/u/", true) || cleanInitialUrl.contains("pixeldrain.dev/u/", true)) {
            val host = if (cleanInitialUrl.contains("pixeldrain.dev", true)) "pixeldrain.dev" else "pixeldrain.com"
            val pid = cleanInitialUrl.substringAfter("/u/").substringBefore('?').substringBefore('/')
            val direct = "https://$host/api/file/$pid?download"
            hops.put(direct)
            val fn = "movie_$pid.mkv"
            val token = registerDirectSession(direct, cleanInitialUrl, NetClient.chromeUserAgent(direct), null, null, fn)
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

        // 4. Direct media URL already ending in video extension (skip HTML wrapper URLs like Swissupload /files/...1tamilblasters...)
        if (!isTamilBlastersWrapperUrl(cleanInitialUrl) &&
            Regex("""\.(mp4|mkv|m4v|webm|mov|m3u8|mpd)(\?|$)""", RegexOption.IGNORE_CASE).containsMatchIn(cleanInitialUrl)
        ) {
            val fn = SafePathUtils.inferFilenameFromDispositionOrUrl(null, cleanInitialUrl, null)
            val token = registerDirectSession(cleanInitialUrl, referer, NetClient.chromeUserAgent(cleanInitialUrl), null, null, fn)
            val playPath = "/api/movies/direct-stream/$token"
            return JSONObject().apply {
                put("ok", true)
                put("token", token)
                put("streamUrl", playPath)
                put("playUrl", playPath)
                put("directStreamUrl", playPath)
                put("resolvedUrl", cleanInitialUrl)
                put("filename", fn)
                put("usedGDrive", false)
                put("needsRemux", fn.endsWith(".mkv", true))
                put("hops", hops)
            }
        }

        // 5. Ranked multi-hop HTML video/download link unwrapper (1TamilMV cyberloom / Moviesda / isaiDub / file hosts)
        var current = cleanInitialUrl
        var prevRef = referer
        val visitedHops = HashSet<String>()
        var detectedFilename: String? = null
        val anchorRx = Regex("""<a\b([^>]*href=["']([^"']+)["'][^>]*)>([\s\S]{0,1800}?)</a>""", RegexOption.IGNORE_CASE)
        val dataAttrRx = Regex("""data-(?:href|url|link)=["'](https?://[^"']+)["']""", RegexOption.IGNORE_CASE)
        val videoExtRx = Regex("""\.(?:mp4|mkv|m4v|webm|mov)(?:[?#]|$)""", RegexOption.IGNORE_CASE)

        for (hop in 0 until 10) {
            if (!visitedHops.add(current)) break
            var shouldStop = false
            try {
                val probeRange = if (current.lowercase(Locale.US).contains("/files/") || videoExtRx.containsMatchIn(current)) {
                    "bytes=0-1023"
                } else null
                var html = ""
                var finalUrl = current
                var resolvedDirectly = false
                var directJson: JSONObject? = null
                var needWebViewFallback = false

                NetClient.openCall(
                    current,
                    referer = prevRef,
                    rangeHeader = probeRange,
                    timeoutMs = 10_000L,
                    htmlNavigate = probeRange == null
                ).use { resp ->
                    finalUrl = resp.request.url.toString()
                    val ct = (resp.header("Content-Type") ?: "").lowercase(Locale.US)
                    val cd = (resp.header("Content-Disposition") ?: "")
                    val isMedia = ct.startsWith("video/") || ct.contains("octet-stream") || ct.contains("matroska") ||
                        (videoExtRx.containsMatchIn(finalUrl) && !ct.contains("text/html") && !ct.contains("application/xhtml"))
                    if (resp.isSuccessful && isMedia) {
                        val contentRange = resp.header("Content-Range").orEmpty()
                        val totalBytes = Regex("""/(\d+)$""").find(contentRange)?.groupValues?.getOrNull(1)?.toLongOrNull()
                            ?: resp.header("Content-Length")?.toLongOrNull()?.takeIf { it > 0L }
                            ?: 0L
                        val fn = detectedFilename ?: SafePathUtils.inferFilenameFromDispositionOrUrl(cd.ifBlank { null }, finalUrl, ct)
                        val token = registerDirectSession(finalUrl, prevRef, NetClient.chromeUserAgent(finalUrl), null, null, fn)
                        val playPath = "/api/movies/direct-stream/$token"
                        hops.put(finalUrl)
                        resolvedDirectly = true
                        directJson = JSONObject().apply {
                            put("ok", true)
                            put("token", token)
                            put("streamUrl", playPath)
                            put("playUrl", playPath)
                            put("directStreamUrl", playPath)
                            put("resolvedUrl", finalUrl)
                            put("filename", fn)
                            formatByteSize(totalBytes)?.let { put("sizeLabel", it) }
                            put("usedGDrive", finalUrl.contains("drive.usercontent.google.com", true))
                            put("needsRemux", fn.endsWith(".mkv", true))
                            put("hops", hops)
                        }
                    } else if (resp.code == 403 || resp.code == 503) {
                        needWebViewFallback = true
                    } else {
                        html = runCatching { resp.peekBody(512L * 1024L).string() }.getOrDefault("")
                        if (NetClient.looksLikeCloudflareChallenge(html)) {
                            needWebViewFallback = true
                        }
                    }
                }
                if (resolvedDirectly && directJson != null) {
                    return directJson!!
                }
                if (needWebViewFallback) {
                    val wvRes = runCatching {
                        NetClient.fetchTextWithMeta(
                            url = finalUrl,
                            referer = prevRef,
                            timeoutMs = 5_000L,
                            allowWebViewCfBypass = true,
                            context = context,
                            webViewTimeoutMs = 8_000L
                        )
                    }.getOrNull()
                    if (wvRes != null && wvRes.body.isNotBlank()) {
                        html = wvRes.body
                        finalUrl = wvRes.finalUrl
                    } else {
                        shouldStop = true
                    }
                }
                if (shouldStop || html.isBlank()) break

                if (detectedFilename == null) {
                    val fnMatch = Regex("""File(?:\s*Name)?\s*[:\-]\s*([^<\n]+\.(?:mp4|mkv|m4v|webm))""", RegexOption.IGNORE_CASE).find(html)
                    if (fnMatch != null) {
                        detectedFilename = stripHtmlTags(fnMatch.groupValues[1]).trim()
                    }
                }

                // 5a. Check explicit <source> tags or <a href> video file links first
                val directAnchorVideo = anchorRx.findAll(html).firstNotNullOfOrNull { m ->
                    val candidate = resolveUrl(finalUrl, m.groupValues[2]) ?: return@firstNotNullOfOrNull null
                    if (videoExtRx.containsMatchIn(candidate) && NetClient.isSafePublicHttpUrl(candidate)) candidate else null
                }
                val sourceVideo = directAnchorVideo
                    ?: Regex("""<source[^>]+src=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.getOrNull(1)?.let { resolveUrl(finalUrl, it) }
                if (!sourceVideo.isNullOrBlank() && NetClient.isSafePublicHttpUrl(sourceVideo) && !isTamilBlastersWrapperUrl(sourceVideo)) {
                    val fn = detectedFilename ?: SafePathUtils.inferFilenameFromDispositionOrUrl(null, sourceVideo, null)
                    val token = registerDirectSession(sourceVideo, finalUrl, NetClient.chromeUserAgent(sourceVideo), null, null, fn)
                    val playPath = "/api/movies/direct-stream/$token"
                    hops.put(sourceVideo)
                    return JSONObject().apply {
                        put("ok", true)
                        put("token", token)
                        put("streamUrl", playPath)
                        put("playUrl", playPath)
                        put("directStreamUrl", playPath)
                        put("resolvedUrl", sourceVideo)
                        put("filename", fn)
                        put("usedGDrive", false)
                        put("needsRemux", fn.endsWith(".mkv", true))
                        put("hops", hops)
                    }
                }

                // 5b. Meta refresh redirect
                val metaRefresh = Regex("""http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'\s>]+)""", RegexOption.IGNORE_CASE)
                    .find(html)?.groupValues?.getOrNull(1)?.let { resolveUrl(finalUrl, it) }
                if (!metaRefresh.isNullOrBlank() && !visitedHops.contains(metaRefresh)) {
                    prevRef = finalUrl
                    current = metaRefresh
                    hops.put(current)
                    continue
                }

                // 5c. Ranked anchor scoring (1TamilMV cyberloom/stackmint/messycloud + Moviesda / isaiDub / file hosts)
                var bestHref: String? = null
                var bestScore = Int.MIN_VALUE
                for (m in anchorRx.findAll(html)) {
                    val candHref = resolveUrl(finalUrl, m.groupValues[2]) ?: continue
                    if (visitedHops.contains(candHref)) continue
                    val candLbl = stripHtmlTags(m.groupValues[3].replace(Regex("""<svg[\s\S]*?</svg>""", RegexOption.IGNORE_CASE), " ")).trim().lowercase(Locale.US)
                    val lowerHref = candHref.lowercase(Locale.US)
                    if (lowerHref.contains("/disclaimer") || lowerHref.contains("/dmca") ||
                        lowerHref.contains("recent-updates") || lowerHref.contains("/collections") ||
                        lowerHref.contains("/tamil-dubbed-movies") || lowerHref.contains("/tamil-web-series-download") ||
                        candLbl == "home" || candLbl.contains("dmca") || candLbl.contains("telegram") ||
                        candLbl.contains("trailer")
                    ) {
                        continue
                    }
                    var score = 0
                    if (videoExtRx.containsMatchIn(lowerHref)) score = 1000
                    else if (lowerHref.contains("download.php?") || lowerHref.contains("uptomkv") || lowerHref.contains("dubshare") || lowerHref.contains("r2.cloudflarestorage.com")) score = 980
                    else if (lowerHref.contains("/download-now/")) score = 960
                    else if (lowerHref.contains("drive.google.com") || lowerHref.contains("pixeldrain")) score = 940
                    else if (Regex("""/(?:out|go)(?:\?|/|$)""", RegexOption.IGNORE_CASE).containsMatchIn(lowerHref)) score = 920
                    else if (Regex("""/download/file/\d+""").containsMatchIn(lowerHref)) score = 900
                    else if (Regex("""/download/view/\d+""").containsMatchIn(lowerHref)) score = 850
                    else if (Regex("""/download/page/\d+""").containsMatchIn(lowerHref)) score = 800
                    else if (DIRECT_HOST_RX.containsMatchIn(lowerHref)) score = 780
                    else if (lowerHref.contains("/download/")) score = 750
                    else if (candLbl.contains("continue to destination") || Regex("""\[m\d+\]\s*direct""").containsMatchIn(candLbl)) score = 740
                    else if (candLbl.contains("download server") || candLbl.contains("fast download") || candLbl.contains("direct download") || candLbl.contains("download now") || candLbl == "continue" || candLbl.contains("get link") || candLbl.contains("proceed")) score = 720
                    else if (Regex("""/stream/page/\d+""").containsMatchIn(lowerHref)) score = 600
                    else if (lowerHref.contains("download") || lowerHref.contains("dls") || lowerHref.contains("file") || candLbl.contains("download") || candLbl.contains("server") || candLbl.contains("direct")) score = 500
                    if (score > 0 && (m.groupValues[1].contains("id=\"cta\"", true) || m.groupValues[1].contains("download-btn", true))) {
                        score += 100
                    }
                    if (score > bestScore) {
                        bestScore = score
                        bestHref = candHref
                    }
                }

                // 5d. Fallback data-href / data-url / data-link or inline JS redirect
                if (bestHref == null || bestScore < 500) {
                    val fallbackAttr = dataAttrRx.find(html)?.groupValues?.getOrNull(1)?.let { resolveUrl(finalUrl, it) }
                        ?.takeIf { !visitedHops.contains(it) && NetClient.isSafePublicHttpUrl(it) }
                    val jsRedir = Regex("""(?:location(?:\.href)?\s*=\s*|location\.(?:replace|assign)\(\s*)["'](https?://[^"']+)["']""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.getOrNull(1)?.replace("\\/", "/")
                        ?.takeIf { !visitedHops.contains(it) && NetClient.isSafePublicHttpUrl(it) && !Regex("""\.(?:js|css|png|jpg|svg)(?:[?#]|$)""", RegexOption.IGNORE_CASE).containsMatchIn(it) }
                    bestHref = fallbackAttr ?: jsRedir
                    if (bestHref != null) bestScore = 500
                }

                if (!bestHref.isNullOrBlank() && bestScore >= 500) {
                    prevRef = finalUrl
                    current = bestHref
                    hops.put(current)
                } else {
                    shouldStop = true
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
        val cleanUrl = url.trim().replace(" ", "%20")
        val token = UUID.randomUUID().toString().replace("-", "").take(20)
        directSessions[token] = DirectStreamSession(cleanUrl, referer, userAgent, cookie, origin, filename)
        return token
    }

    // ==================== CINEMETA / MEDIAFUSION / MARVEL / GENRES ====================

    private fun fetchMediaFusionPagedCatalog(
        mediaType: String,
        catalogId: String,
        skips: List<Int>,
        sourceLabel: String,
        isSeriesCatalog: Boolean
    ): List<JSONObject> {
        val tasks = skips.map { skip ->
            Callable<List<JSONObject>> {
                val url = if (skip > 0) {
                    "$MEDIAFUSION_BASE/catalog/$mediaType/$catalogId/skip=$skip.json"
                } else {
                    "$MEDIAFUSION_BASE/catalog/$mediaType/$catalogId.json"
                }
                fetchStremioCatalog(url, sourceLabel, isSeriesCatalog, requireTamilStrict = true, maxItems = 150, timeoutMs = 8_500L)
            }
        }
        val futures = runCatching { pool.invokeAll(tasks, 9_500L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        val seen = HashSet<String>()
        val merged = ArrayList<JSONObject>()
        for (f in futures) {
            if (f.isDone && !f.isCancelled) {
                for (item in runCatching { f.get() }.getOrNull().orEmpty()) {
                    val id = item.optString("id")
                    if (id.isNotBlank() && seen.add(id)) merged.add(item)
                }
            }
        }
        return merged
    }

    private fun fetchMediaFusionDeepSections(forceRefresh: Boolean = false): List<JSONObject> {
        if (!forceRefresh) {
            cache.read("mf_sections_v4", 20 * 60_000L)?.let { cached ->
                val arr = runCatching { JSONArray(cached) }.getOrNull()
                if (arr != null && arr.length() > 0) {
                    return List(arr.length()) { idx -> arr.optJSONObject(idx) }.filterNotNull()
                }
            }
        }

        val tasks = listOf(
            Callable { fetchMediaFusionPagedCatalog("movie", "tamil_hdrip", listOf(0, 100, 200), "MediaFusion · Latest Tamil HD", false) },
            Callable { fetchMediaFusionPagedCatalog("movie", "tamil_tcrip", listOf(0, 100), "MediaFusion · Tamil New Releases", false) },
            Callable { fetchMediaFusionPagedCatalog("movie", "tamil_dubbed", listOf(0, 100, 200), "MediaFusion · Tamil Dubbed", false) },
            Callable { fetchMediaFusionPagedCatalog("movie", "tamil_old", listOf(0, 100), "MediaFusion · Classic Tamil Hits", false) },
            Callable { fetchMediaFusionPagedCatalog("series", "tamil_series", listOf(0, 100), "MediaFusion · Tamil Web Series", true) },
            Callable { fetchMediaFusionPagedCatalog("series", "tamil_dubbed", listOf(0), "MediaFusion · Tamil Dubbed Series", true) },
            Callable { fetchMediaFusionPagedCatalog("series", "tamil_hdrip", listOf(0), "MediaFusion · Tamil HD Series", true) }
        )

        val futures = runCatching { pool.invokeAll(tasks, 14_000L, TimeUnit.MILLISECONDS) }.getOrNull().orEmpty()
        fun getList(idx: Int): List<JSONObject> =
            if (idx < futures.size && futures[idx].isDone && !futures[idx].isCancelled) {
                runCatching { futures[idx].get() }.getOrNull().orEmpty()
            } else {
                emptyList()
            }

        val hdripMovies = getList(0)
        val tcripMovies = getList(1)
        val dubbedMovies = getList(2)
        val oldMovies = getList(3)
        val tamilSeries = getList(4)
        val dubbedSeriesRaw = getList(5)
        val hdSeriesRaw = getList(6)

        val dubbedSeriesSeen = HashSet<String>()
        val dubbedAndHdSeries = ArrayList<JSONObject>()
        for (item in dubbedSeriesRaw + hdSeriesRaw) {
            val id = item.optString("id")
            if (id.isNotBlank() && dubbedSeriesSeen.add(id)) dubbedAndHdSeries.add(item)
        }

        val sections = ArrayList<JSONObject>()
        if (tamilSeries.isNotEmpty()) {
            sections.add(makeSection("mf_tamil_series", "MediaFusion · Tamil Web Series", "${tamilSeries.size} web series · Episode-wise streaming", "MediaFusion", tamilSeries))
        }
        if (dubbedAndHdSeries.isNotEmpty()) {
            sections.add(makeSection("mf_dubbed_series", "MediaFusion · Tamil Dubbed & HD Series", "${dubbedAndHdSeries.size} series · Multi-Audio Tamil", "MediaFusion", dubbedAndHdSeries))
        }
        if (hdripMovies.isNotEmpty()) {
            sections.add(makeSection("tamil_hdrip", "MediaFusion · Latest Tamil HD", "${hdripMovies.size} movies · MediaFusion Deep Library", "MediaFusion", hdripMovies))
        }
        if (tcripMovies.isNotEmpty()) {
            sections.add(makeSection("tamil_tcrip", "MediaFusion · Tamil New Releases", "${tcripMovies.size} movies · MediaFusion", "MediaFusion", tcripMovies))
        }
        if (dubbedMovies.isNotEmpty()) {
            sections.add(makeSection("tamil_dubbed", "MediaFusion · Tamil Dubbed", "${dubbedMovies.size} movies · MediaFusion Deep Library", "MediaFusion", dubbedMovies))
        }
        if (oldMovies.isNotEmpty()) {
            sections.add(makeSection("tamil_old", "MediaFusion · Classic Tamil Hits", "${oldMovies.size} movies · MediaFusion", "MediaFusion", oldMovies))
        }

        if (sections.isNotEmpty()) {
            cache.write("mf_sections_v4", toJsonArray(sections).toString())
        }
        return sections
    }

    private fun fetchCinemetaQuickMeta(imdbId: String, isSeries: Boolean): JSONObject? {
        if (!imdbId.matches(Regex("""^tt\d{5,12}$"""))) return null
        val type = if (isSeries) "series" else "movie"
        val cacheKey = "imdb_meta_v1_${type}_$imdbId"
        cache.read(cacheKey, 7 * 24 * 60 * 60_000L)?.let { cached ->
            if (cached == "{}") return null
            return runCatching { JSONObject(cached) }.getOrNull()
        }
        val types = if (isSeries) listOf("series", "movie") else listOf("movie", "series")
        for (t in types) {
            val raw = runCatching {
                NetClient.fetchJson("$CINEMETA_BASE/meta/$t/${URLEncoder.encode(imdbId, "UTF-8")}.json", timeoutMs = 4_200L)
            }.getOrNull() ?: continue
            val m = runCatching { JSONObject(raw).optJSONObject("meta") }.getOrNull() ?: continue
            val parsed = JSONObject().apply {
                val p = sanitizePosterUrl(m.optString("poster"))
                val bg = sanitizePosterUrl(m.optString("background")).ifBlank { p }
                if (p.isNotBlank()) put("posterUrl", p)
                if (bg.isNotBlank()) put("backgroundUrl", bg)
                val ry = m.optString("releaseInfo").ifBlank { m.optString("year") }.trim()
                if (ry.isNotBlank()) put("releaseYear", ry)
                m.optString("description").trim().takeIf { it.isNotBlank() }?.let { put("description", it) }
                m.optString("imdbRating").trim().takeIf { it.isNotBlank() }?.let { put("imdbRating", it) }
                m.optString("runtime").trim().takeIf { it.isNotBlank() }?.let { put("runtime", it) }
                val g = m.optJSONArray("genres") ?: m.optJSONArray("genre")
                if (g != null && g.length() > 0) put("genres", g)
            }
            cache.write(cacheKey, parsed.toString())
            return parsed
        }
        cache.write(cacheKey, "{}")
        return null
    }

    private fun batchEnrichSectionsMetadata(sections: List<JSONObject>): List<JSONObject> {
        val toEnrich = LinkedHashMap<String, Boolean>()
        for (sec in sections) {
            val arr = sec.optJSONArray("movies") ?: continue
            for (i in 0 until arr.length()) {
                val m = arr.optJSONObject(i) ?: continue
                val imdbId = m.optString("imdbId").ifBlank {
                    val id = m.optString("id")
                    if (id.startsWith("tt")) id else ""
                }.trim()
                if (!imdbId.matches(Regex("""^tt\d{5,12}$"""))) continue
                val hasPoster = m.optString("posterUrl").isNotBlank()
                val hasGenres = (m.optJSONArray("genres")?.length() ?: 0) > 0
                if ((!hasPoster || !hasGenres) && !toEnrich.containsKey(imdbId)) {
                    toEnrich[imdbId] = m.optBoolean("isSeries", false)
                    if (toEnrich.size >= 45) break
                }
            }
            if (toEnrich.size >= 45) break
        }
        if (toEnrich.isEmpty()) return sections

        val metaMap = ConcurrentHashMap<String, JSONObject>()
        val tasks = toEnrich.entries.map { (imdbId, isSeries) ->
            Callable<Unit> {
                fetchCinemetaQuickMeta(imdbId, isSeries)?.let { metaMap[imdbId] = it }
            }
        }
        runCatching { pool.invokeAll(tasks, 4_800L, TimeUnit.MILLISECONDS) }

        for (sec in sections) {
            val arr = sec.optJSONArray("movies") ?: continue
            for (i in 0 until arr.length()) {
                val m = arr.optJSONObject(i) ?: continue
                val imdbId = m.optString("imdbId").ifBlank {
                    val id = m.optString("id")
                    if (id.startsWith("tt")) id else ""
                }.trim()
                if (imdbId.isBlank()) continue
                val meta = metaMap[imdbId] ?: continue
                if (m.optString("posterUrl").isBlank()) {
                    meta.optString("posterUrl").takeIf { it.isNotBlank() }?.let { m.put("posterUrl", it) }
                }
                if (m.optString("backgroundUrl").isBlank()) {
                    meta.optString("backgroundUrl").takeIf { it.isNotBlank() }?.let { m.put("backgroundUrl", it) }
                }
                if (m.optString("releaseYear").isBlank()) {
                    meta.optString("releaseYear").takeIf { it.isNotBlank() }?.let { m.put("releaseYear", it) }
                }
                if (m.optString("description").isBlank()) {
                    meta.optString("description").takeIf { it.isNotBlank() }?.let { m.put("description", it) }
                }
                if (m.optString("imdbRating").isBlank()) {
                    meta.optString("imdbRating").takeIf { it.isNotBlank() }?.let { m.put("imdbRating", it) }
                }
                if (m.optString("runtime").isBlank()) {
                    meta.optString("runtime").takeIf { it.isNotBlank() }?.let { m.put("runtime", it) }
                }
                if ((m.optJSONArray("genres")?.length() ?: 0) == 0) {
                    meta.optJSONArray("genres")?.takeIf { it.length() > 0 }?.let { m.put("genres", it) }
                }
            }
        }
        return sections
    }

    private fun buildMarvelSections(): Pair<JSONObject?, JSONObject?> {
        fun buildCurated(seeds: List<CuratedMarvelSeed>, isSeries: Boolean): List<JSONObject> =
            seeds.map { seed ->
                masterDb.getRecordById(seed.imdbId) ?: JSONObject().apply {
                    put("id", seed.imdbId)
                    put("imdbId", seed.imdbId)
                    put("name", seed.fallbackName)
                    put("posterUrl", "https://images.metahub.space/poster/small/${seed.imdbId}/img")
                    put("backgroundUrl", "https://images.metahub.space/poster/small/${seed.imdbId}/img")
                    put("releaseYear", seed.fallbackYear)
                    put("genres", JSONArray().put("Action").put("Adventure").put("Sci-Fi"))
                    put("catalogSource", if (isSeries) "Marvel Series · Tamil / Multi" else "Marvel · Tamil / Multi")
                    put("audioBadge", if (isSeries) "TAM SERIES" else "TAM / MULTI")
                    put("isMultiAudio", true)
                    put("hasTamilAudio", true)
                    put("isSeries", isSeries)
                }
            }

        val dbMarvelItems = masterDb.filterRecords(120) { rec ->
            MARVEL_MATCH_RX.containsMatchIn(rec.name) && !MARVEL_EXCLUDE_RX.containsMatchIn(rec.name)
        }
        val dbMarvelMovies = dbMarvelItems.filter { !it.optBoolean("isSeries", false) }
        val dbMarvelSeries = dbMarvelItems.filter { it.optBoolean("isSeries", false) }

        fun mergeUnique(dbHits: List<JSONObject>, curated: List<JSONObject>, forceSeries: Boolean): List<JSONObject> {
            val seenIds = HashSet<String>()
            val seenNames = HashSet<String>()
            val out = ArrayList<JSONObject>()
            for (item in dbHits + curated) {
                val idKey = item.optString("imdbId").ifBlank { item.optString("id") }
                val nameKey = normalizeMatch(item.optString("name"))
                if (idKey.isBlank() || nameKey.isBlank()) continue
                if (!seenIds.add(idKey) || !seenNames.add(nameKey)) continue
                val copy = JSONObject(item.toString())
                if (forceSeries) copy.put("isSeries", true)
                out.add(copy)
            }
            return out
        }

        val mergedMovies = mergeUnique(dbMarvelMovies, buildCurated(CURATED_MARVEL_MOVIES, false), false)
        val mergedSeries = mergeUnique(dbMarvelSeries, buildCurated(CURATED_MARVEL_SERIES, true), true)

        val moviesSec = if (mergedMovies.isNotEmpty()) {
            makeSection("marvel_movies", "Marvel Movies", "${mergedMovies.size} MCU & Marvel Films · Tamil / Multi-Audio", "Marvel", mergedMovies)
        } else null
        val seriesSec = if (mergedSeries.isNotEmpty()) {
            makeSection("marvel_series", "Marvel Series", "${mergedSeries.size} Marvel Web Series · Episode-Wise", "Marvel", mergedSeries)
        } else null
        return moviesSec to seriesSec
    }

    private fun countUniqueMovies(sections: List<JSONObject>): Int {
        val seen = HashSet<String>()
        for (sec in sections) {
            val arr = sec.optJSONArray("movies") ?: continue
            for (i in 0 until arr.length()) {
                val id = arr.optJSONObject(i)?.optString("id")
                if (!id.isNullOrBlank()) seen.add(id)
            }
        }
        return seen.size
    }

    private fun sanitizePosterUrl(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (!NetClient.isSafePublicHttpUrl(trimmed)) return ""
        if (BROKEN_POSTER_RX.containsMatchIn(trimmed)) return ""
        return trimmed
    }

    private fun lookupPosterMetaByTitle(cleanTitle: String, year: String?, isSeries: Boolean): JSONObject? {
        if (cleanTitle.length < 2) return null
        val cacheKey = "poster_meta_v1_${if (isSeries) "series" else "movie"}_${normalizeMatch(cleanTitle)}_${year.orEmpty()}"
        cache.read(cacheKey, 7 * 24 * 60 * 60_000L)?.let { cached ->
            if (cached == "{}") return null
            return runCatching { JSONObject(cached) }.getOrNull()
        }

        val firstAlpha = cleanTitle.lowercase(Locale.US).firstOrNull { it in 'a'..'z' || it in '0'..'9' }
        val slug = cleanTitle.lowercase(Locale.US).replace(Regex("""[^a-z0-9\s]"""), " ").trim().replace(Regex("""\s+"""), "_")
        var result: JSONObject? = null

        if (firstAlpha != null && slug.length >= 2) {
            val imdbRaw = runCatching {
                NetClient.fetchJson("https://v3.sg.media-imdb.com/suggestion/$firstAlpha/${URLEncoder.encode(slug, "UTF-8")}.json", timeoutMs = 3_200L)
            }.getOrNull()
            val arr = runCatching { JSONObject(imdbRaw ?: "{}").optJSONArray("d") }.getOrNull()
            if (arr != null) {
                val targetAlpha = normalizeMatch(cleanTitle)
                for (i in 0 until minOf(arr.length(), 8)) {
                    val item = arr.optJSONObject(i) ?: continue
                    val id = item.optString("id")
                    val label = item.optString("l")
                    if (!id.startsWith("tt") || label.isBlank()) continue
                    val candAlpha = normalizeMatch(label)
                    if (candAlpha != targetAlpha && !candAlpha.contains(targetAlpha) && !targetAlpha.contains(candAlpha)) continue
                    val candYr = item.optInt("y", 0)
                    val targetYr = YEAR_RX.find(year.orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull()
                    if (targetYr != null && candYr > 0 && kotlin.math.abs(targetYr - candYr) > 2) continue
                    val img = sanitizePosterUrl(item.optJSONObject("i")?.optString("imageUrl"))
                    result = JSONObject().apply {
                        put("imdbId", id)
                        if (img.isNotBlank()) {
                            put("posterUrl", img)
                            put("backgroundUrl", img)
                        } else {
                            put("posterUrl", "https://images.metahub.space/poster/small/$id/img")
                            put("backgroundUrl", "https://images.metahub.space/poster/small/$id/img")
                        }
                    }
                    break
                }
            }
        }

        cache.write(cacheKey, result?.toString() ?: "{}")
        return result
    }

    private fun enrichCatalogHeadPosters(items: List<JSONObject>, headLimit: Int, isSeries: Boolean) {
        val count = minOf(headLimit, items.size)
        if (count <= 0) return
        val tasks = (0 until count).map { idx ->
            Callable<Unit> {
                val item = items[idx]
                if (item.optString("posterUrl").isNotBlank()) return@Callable
                val meta = lookupPosterMetaByTitle(item.optString("name"), item.optString("releaseYear"), isSeries) ?: return@Callable
                meta.optString("posterUrl").takeIf { it.isNotBlank() }?.let {
                    item.put("posterUrl", it)
                    if (item.optString("backgroundUrl").isBlank()) item.put("backgroundUrl", it)
                }
                meta.optString("imdbId").takeIf { it.startsWith("tt") }?.let {
                    if (item.optString("imdbId").isBlank()) item.put("imdbId", it)
                }
            }
        }
        runCatching { pool.invokeAll(tasks, 4_500L, TimeUnit.MILLISECONDS) }
    }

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

    private fun fetchStremioCatalog(
        url: String,
        sourceLabel: String,
        isSeries: Boolean,
        requireTamilStrict: Boolean = false,
        maxItems: Int = 150,
        timeoutMs: Long = 9_500L
    ): List<JSONObject> {
        val raw = runCatching { NetClient.fetchJson(url, timeoutMs = timeoutMs) }.getOrNull() ?: return emptyList()
        val metas = runCatching { JSONObject(raw).optJSONArray("metas") }.getOrNull() ?: return emptyList()
        val out = ArrayList<JSONObject>()
        val cap = minOf(metas.length(), maxItems)
        for (i in 0 until cap) {
            val m = metas.optJSONObject(i) ?: continue
            val id = m.optString("imdb_id").ifBlank { m.optString("id") }.trim()
            val rawId = m.optString("id").ifBlank { id }.trim()
            val name = m.optString("name").trim()
            if (rawId.isBlank() || name.isBlank()) continue
            if (Regex("""rate[\s-]?limit|too many requests|configure\s+mediafusion|elfhosted.*limit""", RegexOption.IGNORE_CASE).containsMatchIn(name)) {
                continue
            }
            val desc = m.optString("description").trim()
            val lang = m.optString("language").trim()
            val combined = "$name $desc $lang"
            if (requireTamilStrict && !isSeries) {
                if (NON_TAMIL_ONLY_TITLE_RX.containsMatchIn(combined) && !TAMIL_ONLY_RX.containsMatchIn(combined)) {
                    continue
                }
            }
            val poster = sanitizePosterUrl(m.optString("poster"))
            val bg = sanitizePosterUrl(m.optString("background")).ifBlank { poster }
            val releaseYear = m.optString("releaseInfo").ifBlank { m.optString("year") }.trim()
            val rating = m.optString("imdbRating").trim()
            val genresArr = m.optJSONArray("genres") ?: m.optJSONArray("genre")
            val runtime = m.optString("runtime").trim()
            val audioBadge = when {
                sourceLabel.contains("dubbed", true) -> "TAM DUB"
                isSeries || m.optString("type") == "series" -> "TAM SERIES"
                else -> "TAMIL"
            }

            out.add(JSONObject().apply {
                put("id", rawId)
                if (rawId.startsWith("tt")) put("imdbId", rawId)
                else if (id.startsWith("tt")) put("imdbId", id)
                put("name", name)
                if (poster.isNotBlank()) put("posterUrl", poster)
                if (bg.isNotBlank()) put("backgroundUrl", bg)
                if (releaseYear.isNotBlank()) put("releaseYear", releaseYear)
                if (desc.isNotBlank()) put("description", desc)
                if (rating.isNotBlank()) put("imdbRating", rating)
                if (runtime.isNotBlank()) put("runtime", runtime)
                if (genresArr != null && genresArr.length() > 0) put("genres", genresArr)
                put("catalogSource", sourceLabel)
                put("qualityBadge", "1080p")
                put("audioBadge", audioBadge)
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
                put("embedUrl", "https://www.youtube.com/embed/$safeId?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1")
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
                        put("embedUrl", "https://www.youtube.com/embed/$vid?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1")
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
                    put("embedUrl", "https://www.youtube.com/embed/$ytId?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1")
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
        val raw = relativeOrAbs.trim().replace("&amp;", "&").replace(" ", "%20")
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
        s = s.split(Regex("""\s*(?:\((?:19|20)\d{2}\)|\[(?:1080p|720p|4K|WEB|HD|HDRip)|TRUE\s*WEB)""", RegexOption.IGNORE_CASE)).firstOrNull()?.trim() ?: s
        s = s.replace(Regex("""[-–:\[\]\s]+$"""), "").trim()
        return s.take(90).ifBlank { raw.take(60) }
    }

    private fun cleanTitleForSearch(raw: String): String =
        cleanMovieTitle(raw).replace(Regex("""[^a-zA-Z0-9\s]"""), " ").replace(Regex("""\s+"""), " ").trim()

    private fun normalizeMatch(raw: String): String =
        raw.lowercase(Locale.US).replace(Regex("""[^a-z0-9]"""), "")

    private fun extractAudioLanguages(text: String): List<String> {
        val rules = listOf(
            Regex("""\b(?:tamil|tam)\b|[\u0B80-\u0BFF]""", RegexOption.IGNORE_CASE) to "Tamil",
            Regex("""\b(?:telugu|tel)\b""", RegexOption.IGNORE_CASE) to "Telugu",
            Regex("""\b(?:hindi|hin)\b""", RegexOption.IGNORE_CASE) to "Hindi",
            Regex("""\b(?:malayalam|mal)\b""", RegexOption.IGNORE_CASE) to "Malayalam",
            Regex("""\b(?:kannada|kan)\b""", RegexOption.IGNORE_CASE) to "Kannada",
            Regex("""\b(?:english|eng)\b""", RegexOption.IGNORE_CASE) to "English",
            Regex("""\b(?:korean|kor)\b""", RegexOption.IGNORE_CASE) to "Korean",
            Regex("""\b(?:japanese|jap)\b""", RegexOption.IGNORE_CASE) to "Japanese",
            Regex("""\b(?:chinese|chi)\b""", RegexOption.IGNORE_CASE) to "Chinese",
            Regex("""\b(?:spanish|spa)\b""", RegexOption.IGNORE_CASE) to "Spanish"
        )
        val out = ArrayList<String>()
        for ((rx, label) in rules) {
            if (rx.containsMatchIn(text) && !out.contains(label)) {
                out.add(label)
            }
        }
        return out
    }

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

    // --- Web Parity: Dynamic Mirror Auto-Discovery, Persistent Movie Link Index & Modular Scraper ---

    private fun mirrorSourceForUrl(rawUrl: String): String? {
        val lower = rawUrl.lowercase(Locale.US)
        return when {
            lower.contains("1tamilmv.") -> "tamilmv"
            lower.contains("1tamilblasters.") -> "tamilblasters"
            lower.contains("netmirror.") -> "netmirror"
            lower.contains("moviesda") -> "moviesda"
            lower.contains("isaidub") || lower.contains("isaiidub") -> "isaidub"
            else -> null
        }
    }

    private fun rewriteUrlToActiveMirror(rawUrl: String): String {
        if (rawUrl.isBlank()) return rawUrl
        val src = mirrorSourceForUrl(rawUrl) ?: return rawUrl
        val active = when (src) {
            "isaidub" -> cachedIsaiDubMirror?.first ?: ISAIDUB_DEFAULT_MIRROR
            else -> getActiveMirrorFor(src)
        }
        return runCatching {
            val orig = URI(rawUrl)
            val target = URI(active)
            val pathAndQuery = buildString {
                append(orig.rawPath.orEmpty())
                if (!orig.rawQuery.isNullOrBlank()) append("?${orig.rawQuery}")
                if (!orig.rawFragment.isNullOrBlank()) append("#${orig.rawFragment}")
            }
            "${target.scheme}://${target.host}${if (target.port != -1) ":${target.port}" else ""}$pathAndQuery"
        }.getOrDefault(rawUrl)
    }

    private fun buildMirrorsSnapshotJson(forceRefresh: Boolean): JSONObject {
        val sources = listOf("tamilmv", "tamilblasters", "netmirror", "moviesda", "isaidub")
        val mirrorsObj = JSONObject()
        for (src in sources) {
            var activeOrigin = when (src) {
                "isaidub" -> cachedIsaiDubMirror?.first ?: ISAIDUB_DEFAULT_MIRROR
                else -> getActiveMirrorFor(src)
            }
            if (forceRefresh && src != "isaidub") {
                val refreshed = runCatching { rotateMirrorFor(src, "") }.getOrNull()
                if (!refreshed.isNullOrBlank()) activeOrigin = refreshed
            }
            mirrorsObj.put(src, JSONObject().apply {
                put("source", src)
                put("activeOrigin", activeOrigin)
                put("healthy", activeOrigin.isNotBlank())
                put("checkedAt", System.currentTimeMillis())
            })
        }
        return JSONObject().apply {
            put("ok", true)
            put("mirrors", mirrorsObj)
        }
    }

    fun handleGetMirrors(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val refresh = req.queryParam("refresh") == "1" || req.queryParam("refresh").equals("true", true)
        res.sendJson(200, buildMirrorsSnapshotJson(refresh).toString())
    }

    fun handleRefreshMirrors(res: LocalWebBridgeServer.HttpResponder) {
        res.sendJson(200, buildMirrorsSnapshotJson(true).toString())
    }

    private fun buildRunnerStateJson(): JSONObject = JSONObject().apply {
        val status = when {
            indexerRunning.get() -> "running"
            indexerCancel.get() && indexerProcessed.get() > 0 -> "paused"
            else -> "idle"
        }
        put("status", status)
        put("mode", indexerMode ?: JSONObject.NULL)
        put("processed", indexerProcessed.get())
        put("targetTotal", indexerTargetTotal.get())
        put("newlyIndexed", indexerNewlyIndexed.get())
        put("forumMatchesAdded", 0)
        put("rateLimitPauses", 0)
        put("lastTitle", indexerLastTitle)
        put("lastError", indexerLastError)
        put("startedAt", indexerStartedAt)
        put("finishedAt", indexerFinishedAt)
    }

    fun handleLinkIndexStats(res: LocalWebBridgeServer.HttpResponder) {
        val stats = linkIndex.getStatsJson(masterDb.getTotalCount(), buildRunnerStateJson())
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("stats", stats)
        }.toString())
    }

    fun handleLinkIndexLookup(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val movieId = req.queryParam("id").orEmpty().ifBlank { req.queryParam("movieId").orEmpty() }.trim()
        val imdbId = req.queryParam("imdbId").orEmpty().trim()
        val title = req.queryParam("title").orEmpty().trim()
        val year = req.queryParam("year").orEmpty().trim().ifBlank { null }
        val isSeries = req.queryParam("type").equals("series", true)
        val hit = linkIndex.lookup(
            movieId = movieId.ifBlank { null },
            imdbId = imdbId.ifBlank { null },
            title = title.ifBlank { null },
            year = year,
            isSeries = isSeries
        )
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("found", hit.found)
            put("isExpired", hit.isExpired)
            if (hit.matchedBy != null) put("matchedBy", hit.matchedBy)
            put("entry", hit.entry ?: JSONObject.NULL)
        }.toString())
    }

    private fun refreshSingleCatalogRecord(rec: TamilMasterDbBridge.MasterRec): JSONObject? {
        val isSeries = rec.cat == "ts" || rec.cat == "ds"
        val yearStr = if (rec.year > 0) rec.year.toString() else ""
        val existing = linkIndex.lookup(movieId = rec.id, title = rec.name, year = yearStr.ifBlank { null }, isSeries = isSeries)
        val knownTopicUrl = existing.entry?.optString("topicUrl").orEmpty()
        val knownTopicId = existing.entry?.optString("topicId").orEmpty().ifBlank {
            Regex("""/forums/topic/(\d+)-""", RegexOption.IGNORE_CASE).find(knownTopicUrl)?.groupValues?.getOrNull(1).orEmpty()
        }

        val pair = if (knownTopicId.isNotBlank()) {
            scrapeTamilMvTopic(knownTopicId, knownTopicUrl.ifBlank { null })
        } else {
            searchTamilMvStreamsByTitleWithImdb(rec.name, yearStr, isSeries)
        }
        val streams = ArrayList(pair.first)
        var usedSource = "1TamilMV"
        if (streams.isEmpty() && rec.id.startsWith("tt")) {
            val stStreams = fetchAllStremioStreams(rec.id, null, null)
                .filter { matchesRequestedStreamFilename(it, rec.name, yearStr, isSeries) }
            if (stStreams.isNotEmpty()) {
                streams.addAll(stStreams.take(20))
                usedSource = if (knownTopicUrl.isNotBlank()) "1TamilMV+TorrentsDB" else "TorrentsDB"
            }
        }
        if (streams.isEmpty() && knownTopicUrl.isBlank()) {
            linkIndex.recordNotFound(rec.id, rec.name, yearStr.ifBlank { null }, isSeries, "No playable links found", persist = false)
            return null
        }
        val arr = JSONArray()
        for (st in streams.take(24)) arr.put(st)
        return linkIndex.upsert(
            movieId = rec.id,
            imdbId = rec.id.takeIf { it.startsWith("tt") } ?: pair.second,
            title = rec.name,
            year = yearStr.ifBlank { null },
            isSeries = isSeries,
            topicUrl = knownTopicUrl.ifBlank { null },
            topicId = knownTopicId.ifBlank { null },
            source = usedSource,
            streams = arr,
            persist = false
        )
    }

    fun handleLinkIndexStart(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        if (indexerRunning.get()) {
            handleLinkIndexStats(res)
            return
        }
        val body = req.bodyJson()
        val mode = body.optString("mode", "search").trim().ifBlank { "search" }
        val maxMovies = body.optInt("maxMovies", 40).coerceIn(1, 2000)
        val delayMs = body.optLong("delayMs", 1500L).coerceIn(200L, 15_000L)
        val yearFrom = body.optInt("yearFrom", 1980)
        val moviesOnly = body.optBoolean("moviesOnly", false)
        val includeExpired = body.optBoolean("includeExpired", true)

        indexerCancel.set(false)
        indexerRunning.set(true)
        indexerMode = mode
        indexerProcessed.set(0)
        indexerNewlyIndexed.set(0)
        indexerLastTitle = ""
        indexerLastError = ""
        indexerStartedAt = System.currentTimeMillis()
        indexerFinishedAt = 0L

        val queue = masterDb.getAllCompactRecords()
            .filter { it.year >= yearFrom }
            .filter { if (moviesOnly) it.cat == "tm" || it.cat == "dm" else true }
            .filter { rec ->
                val hit = linkIndex.lookup(movieId = rec.id)
                val entry = hit.entry
                when {
                    !hit.found || entry == null -> true
                    entry.optString("status") == "ready" &&
                        (entry.optJSONArray("streams")?.length() ?: 0) > 0 &&
                        !hit.isExpired -> false
                    entry.optString("status") == "expired" -> includeExpired
                    else -> hit.isExpired
                }
            }
            .sortedWith(compareByDescending<TamilMasterDbBridge.MasterRec> { it.daily }
                .thenByDescending { it.year }
                .thenByDescending { it.rating?.toFloatOrNull() ?: 0f })
            .take(maxMovies)

        indexerTargetTotal.set(queue.size)
        indexerExecutor.execute {
            try {
                for (i in queue.indices) {
                    if (indexerCancel.get()) break
                    val rec = queue[i]
                    indexerLastTitle = "${rec.name} (${rec.year})"
                    val updated = runCatching { refreshSingleCatalogRecord(rec) }
                        .onFailure { indexerLastError = (it.message ?: "Index error").take(140) }
                        .getOrNull()
                    val count = indexerProcessed.incrementAndGet()
                    if (updated != null) indexerNewlyIndexed.incrementAndGet()
                    if (count % 15 == 0) linkIndex.flushToDiskNow()
                    if (i + 1 < queue.size && !indexerCancel.get()) {
                        runCatching { Thread.sleep(delayMs) }
                    }
                }
                linkIndex.flushToDiskNow()
            } finally {
                indexerFinishedAt = System.currentTimeMillis()
                indexerRunning.set(false)
            }
        }
        handleLinkIndexStats(res)
    }

    fun handleLinkIndexPause(res: LocalWebBridgeServer.HttpResponder) {
        indexerCancel.set(true)
        linkIndex.flushToDiskNow()
        handleLinkIndexStats(res)
    }

    fun handleLinkIndexExpire(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = req.bodyJson()
        val movieId = body.optString("movieId").ifBlank { body.optString("id") }.trim()
        val title = body.optString("title").trim()
        val year = body.optString("year").trim().ifBlank { null }
        val reason = body.optString("reason", "Marked expired by client").trim()
        if (movieId.isBlank() && title.isBlank()) {
            res.sendJson(400, """{"ok":false,"error":"movieId or title is required"}""")
            return
        }
        val updated = linkIndex.markExpired(movieId.ifBlank { null }, title.ifBlank { null }, year, reason)
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("updated", updated != null)
            put("entry", updated ?: JSONObject.NULL)
        }.toString())
    }

    fun handleLinkIndexRefreshOne(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = req.bodyJson()
        val movieId = body.optString("movieId").ifBlank { body.optString("id") }.trim()
        if (movieId.isBlank()) {
            res.sendJson(400, """{"ok":false,"error":"movieId is required"}""")
            return
        }
        val rec = masterDb.getAllCompactRecords().firstOrNull { it.id == movieId }
        if (rec == null) {
            res.sendJson(404, """{"ok":false,"error":"Movie not found in catalog"}""")
            return
        }
        linkIndex.markExpired(movieId, reason = "Manual single-movie refresh")
        val updated = runCatching { refreshSingleCatalogRecord(rec) }.getOrNull()
        linkIndex.flushToDiskNow()
        res.sendJson(200, JSONObject().apply {
            put("ok", updated != null)
            put("entry", updated ?: JSONObject.NULL)
            if (updated == null) put("error", "No fresh links found for this movie")
        }.toString())
    }

    fun handleLinkIndexExport(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val limit = req.queryParam("limit")?.toIntOrNull() ?: 500
        res.sendJson(200, linkIndex.exportSnapshotJson(limit).toString())
    }

    fun handleScraperConfig(res: LocalWebBridgeServer.HttpResponder) {
        val sources = JSONArray()
        for ((key, label) in listOf(
            "tamilmv" to "1TamilMV",
            "tamilblasters" to "1TamilBlasters",
            "moviesda" to "Moviesda",
            "isaidub" to "IsaiDub"
        )) {
            val baseUrl = when (key) {
                "isaidub" -> cachedIsaiDubMirror?.first ?: ISAIDUB_DEFAULT_MIRROR
                else -> getActiveMirrorFor(key)
            }
            sources.put(JSONObject().apply {
                put("id", key)
                put("label", label)
                put("baseUrl", baseUrl)
                put("enabled", true)
            })
        }
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("sources", sources)
        }.toString())
    }

    fun handleScraperList(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val source = req.queryParam("source").orEmpty().trim().lowercase(Locale.US).ifBlank { "tamilmv" }
        val baseUrl = when (source) {
            "isaidub" -> cachedIsaiDubMirror?.first ?: ISAIDUB_DEFAULT_MIRROR
            "tamilblasters", "moviesda", "tamilmv" -> getActiveMirrorFor(source)
            else -> {
                res.sendJson(400, """{"ok":false,"error":"Unsupported scraper source"}""")
                return
            }
        }
        val html = runCatching {
            NetClient.fetchText("$baseUrl/", referer = "$baseUrl/", timeoutMs = 8_000L, allowWebViewCfBypass = true)
        }.getOrNull().orEmpty()
        val linkRx = Regex("""<a[^>]+href="([^"]+)"[^>]*>([^<]{4,140})</a>""", RegexOption.IGNORE_CASE)
        val items = JSONArray()
        val seen = HashSet<String>()
        for (m in linkRx.findAll(html)) {
            val href = m.groupValues[1].trim()
            val title = m.groupValues[2].replace(Regex("""\s+"""), " ").trim()
            if (href.startsWith("#") || href.startsWith("javascript:", true)) continue
            val abs = runCatching { URI(baseUrl).resolve(href).toString() }.getOrNull() ?: continue
            if (!NetClient.isSafePublicHttpUrl(abs) || !seen.add(abs)) continue
            val looksUseful = abs.contains("/forums/topic/", true) ||
                abs.contains("-tamil", true) ||
                abs.contains("download", true)
            if (!looksUseful) continue
            items.put(JSONObject().apply {
                put("title", title)
                put("url", abs)
                put("source", source)
            })
            if (items.length() >= 40) break
        }
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("source", source)
            put("baseUrl", baseUrl)
            put("items", items)
        }.toString())
    }

    fun handleScraperDetail(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawUrl = req.queryParam("url").orEmpty().trim()
        val source = req.queryParam("source").orEmpty().trim().lowercase(Locale.US)
        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendJson(400, """{"ok":false,"error":"Invalid URL"}""")
            return
        }
        val streams = when {
            source == "tamilblasters" || rawUrl.contains("1tamilblasters", true) -> scrapeTamilBlastersTopic(rawUrl)
            source == "tamilmv" || rawUrl.contains("1tamilmv", true) -> {
                val tid = Regex("""/forums/topic/(\d+)-""", RegexOption.IGNORE_CASE).find(rawUrl)?.groupValues?.getOrNull(1).orEmpty()
                if (tid.isNotBlank()) scrapeTamilMvTopic(tid, rawUrl).first else emptyList()
            }
            else -> emptyList()
        }
        val arr = JSONArray()
        for (st in streams) arr.put(st)
        res.sendJson(200, JSONObject().apply {
            put("ok", true)
            put("url", rawUrl)
            put("streams", arr)
        }.toString())
    }

    fun handleScraperResolve(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawUrl = req.queryParam("url").orEmpty().trim()
        val referer = req.queryParam("referer").orEmpty().trim()
        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendJson(400, """{"ok":false,"error":"Invalid URL"}""")
            return
        }
        val resolved = resolveDirectLinkChain(rawUrl, referer.ifBlank { null }, null)
        res.sendJson(if (resolved.optBoolean("ok", false)) 200 else 422, resolved.toString())
    }
}
