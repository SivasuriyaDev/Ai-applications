package com.mxstudio.app.backend

import android.content.Context
import android.util.Log
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class TamilMasterDbBridge(private val context: Context) {

    data class MasterRec(
        val id: String,
        val name: String,
        val year: Int,
        val cat: String, // tm, ts, dm, ds
        val genres: List<String>,
        val rating: String?,
        val posterUrl: String?,
        val backgroundUrl: String?,
        val description: String?,
        val runtime: String?,
        val daily: Boolean,
        val addedAt: Long
    )

    companion object {
        private const val YEAR_MIN = 1980
        private const val YEAR_MAX = 2026
        private const val MEDIAFUSION_BASE = "https://mediafusion.elfhosted.com"
        private const val UPDATES_CACHE_KEY = "tamil_master_db_updates_v1"
        private val YEAR_RX = Regex("""\b(19\d{2}|20\d{2})\b""")
        private val IMDB_RX = Regex("""^tt\d{5,12}$""")
        private val CANONICAL_GENRE_RULES: List<Pair<Regex, String>> = listOf(
            Regex("""\b(?:action|martial\s*arts|superhero|spy|war|swashbuckler|wuxia)\b""", RegexOption.IGNORE_CASE) to "Action",
            Regex("""\b(?:thriller|suspense|neo-noir|noir)\b""", RegexOption.IGNORE_CASE) to "Thriller",
            Regex("""\b(?:crime|gangster|heist|mafia|detective|police)\b""", RegexOption.IGNORE_CASE) to "Crime",
            Regex("""\b(?:mystery|whodunit)\b""", RegexOption.IGNORE_CASE) to "Mystery",
            Regex("""\b(?:drama|melodrama|social|tragedy)\b""", RegexOption.IGNORE_CASE) to "Drama",
            Regex("""\b(?:comedy|slapstick|satire|parody|humor|rom-com|romcom)\b""", RegexOption.IGNORE_CASE) to "Comedy",
            Regex("""\b(?:romance|romantic|love\s*story)\b""", RegexOption.IGNORE_CASE) to "Romance",
            Regex("""\b(?:horror|supernatural|slasher|ghost|zombie|vampire|occult)\b""", RegexOption.IGNORE_CASE) to "Horror",
            Regex("""\b(?:sci-fi|science\s*fiction|cyberpunk|space|time\s*travel|dystopian)\b""", RegexOption.IGNORE_CASE) to "Sci-Fi",
            Regex("""\b(?:fantasy|mytholog\w*|magic|fairy)\b""", RegexOption.IGNORE_CASE) to "Fantasy",
            Regex("""\b(?:adventure|survival)\b""", RegexOption.IGNORE_CASE) to "Adventure",
            Regex("""\b(?:family|children|kids|coming[\s-]of[\s-]age|teen)\b""", RegexOption.IGNORE_CASE) to "Family",
            Regex("""\b(?:animat\w*|anime|cartoon)\b""", RegexOption.IGNORE_CASE) to "Animation",
            Regex("""\b(?:biograph\w*|biopic)\b""", RegexOption.IGNORE_CASE) to "Biography",
            Regex("""\b(?:history|historical|period)\b""", RegexOption.IGNORE_CASE) to "History",
            Regex("""\b(?:sport|sports|cricket|football|boxing)\b""", RegexOption.IGNORE_CASE) to "Sports",
            Regex("""\b(?:music|musical)\b""", RegexOption.IGNORE_CASE) to "Musical",
            Regex("""\b(?:documentary|docu)\b""", RegexOption.IGNORE_CASE) to "Documentary"
        )
    }

    private val cache = DiskCache(context)
    private val map = ConcurrentHashMap<String, MasterRec>()
    private val titleIndex = ConcurrentHashMap<String, String>()
    private val initLock = Any()
    private val pool = Executors.newCachedThreadPool()

    @Volatile
    private var initialized = false

    @Volatile
    private var lastDailySyncAt = 0L

    @Volatile
    private var sourcesChecked = listOf("Built-In Catalog", "IMDb")

    fun ensureInitialized() {
        if (initialized) return
        synchronized(initLock) {
            if (initialized) return
            var loadedCatalog = false
            val assetCandidates = listOf("tamilMasterCatalog.json", "web/tamilMasterCatalog.json")
            for (assetPath in assetCandidates) {
                try {
                    context.assets.open(assetPath).use { input ->
                        val jsonStr = input.bufferedReader(Charsets.UTF_8).readText()
                        val arr = JSONArray(jsonStr)
                        for (i in 0 until arr.length()) {
                            arr.optJSONObject(i)?.let { upsertObj(it, preferIncoming = false) }
                        }
                    }
                    loadedCatalog = map.isNotEmpty()
                    Log.i("MXMasterDb", "Loaded ${map.size} records from asset $assetPath")
                    break
                } catch (e: Throwable) {
                    Log.w("MXMasterDb", "Catalog asset $assetPath unavailable: ${e.message}")
                }
            }
            if (!loadedCatalog) {
                Log.e("MXMasterDb", "Built-in tamilMasterCatalog.json failed to load from APK assets!")
            }
            runCatching {
                cache.read(UPDATES_CACHE_KEY, 30L * 24 * 60 * 60_000L)?.let { saved ->
                    val obj = JSONObject(saved)
                    lastDailySyncAt = obj.optLong("lastDailySyncAt", 0L)
                    obj.optJSONArray("sources")?.let { sArr ->
                        val list = (0 until sArr.length()).mapNotNull { sArr.optString(it).takeIf { v -> v.isNotBlank() } }
                        if (list.isNotEmpty()) sourcesChecked = list
                    }
                    obj.optJSONArray("records")?.let { rArr ->
                        for (i in 0 until rArr.length()) {
                            rArr.optJSONObject(i)?.let { upsertObj(it, preferIncoming = true) }
                        }
                    }
                }
            }
            if (loadedCatalog || map.isNotEmpty()) {
                initialized = true
            }
        }
    }

    private fun clampYear(raw: Any?): Int? {
        val y = when (raw) {
            is Number -> raw.toInt()
            else -> YEAR_RX.find(raw?.toString().orEmpty())?.groupValues?.getOrNull(1)?.toIntOrNull()
        }
        return if (y != null && y in YEAR_MIN..YEAR_MAX) y else null
    }

    private fun normKey(title: String): String {
        return title.lowercase(Locale.US)
            .replace(Regex("""\b(tamil|telugu|hindi|malayalam|kannada|english|dubbed|movie|web\s*series)\b""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""[^a-z0-9\s]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun normalizeGenreTags(rawGenres: List<String>): List<String> {
        if (rawGenres.isEmpty()) return emptyList()
        val out = ArrayList<String>()
        for (raw in rawGenres) {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) continue
            var matched = false
            for ((rx, label) in CANONICAL_GENRE_RULES) {
                if (rx.containsMatchIn(trimmed)) {
                    if (!out.contains(label)) out.add(label)
                    matched = true
                }
            }
            if (!matched && trimmed.length <= 24) {
                val cleaned = trimmed.replace(Regex("""\s*\bfilm\b\s*$""", RegexOption.IGNORE_CASE), "")
                    .split(Regex("""\s+"""))
                    .filter { it.isNotBlank() }
                    .joinToString(" ") { w -> w.replaceFirstChar { c -> c.titlecase(Locale.US) } }
                if (cleaned.isNotEmpty() && !out.contains(cleaned)) out.add(cleaned)
            }
            if (out.size >= 5) break
        }
        return out
    }

    private fun upsertObj(o: JSONObject, preferIncoming: Boolean): Boolean {
        val id = o.optString("i").trim()
        val name = o.optString("n").trim()
        val year = clampYear(o.opt("y")) ?: return false
        if (id.isEmpty() || name.isEmpty()) return false
        val cat = o.optString("c", "tm").takeIf { it in listOf("tm", "ts", "dm", "ds") } ?: "tm"
        val rawGenres = ArrayList<String>()
        o.optJSONArray("g")?.let { gArr ->
            for (k in 0 until gArr.length()) {
                gArr.optString(k).trim().takeIf { it.isNotEmpty() }?.let { rawGenres.add(it) }
            }
        }
        val genres = normalizeGenreTags(rawGenres)
        val r = o.optString("r").trim().takeIf { it.isNotEmpty() && it != "0" && it != "0.0" }
        val p = o.optString("p").trim().takeIf { it.startsWith("http") }
        val b = o.optString("b").trim().takeIf { it.startsWith("http") }
        val d = o.optString("d").trim().takeIf { it.isNotEmpty() }?.take(280)
        val rt = o.optString("rt").trim().takeIf { it.isNotEmpty() }
        val daily = o.optInt("daily", 0) == 1 || year >= 2025
        val addedAt = o.optLong("addedAt", 0L)

        val tKey = "${normKey(name)}|$year|$cat"
        val existingId = titleIndex[tKey]
        val existing = map[id] ?: existingId?.let { map[it] }
        if (existing != null) {
            val mergedGenres = if (genres.isNotEmpty()) {
                (genres + existing.genres).distinct().take(5)
            } else {
                existing.genres
            }
            val merged = MasterRec(
                id = existing.id,
                name = if (preferIncoming && name.length >= 2) name else existing.name,
                year = existing.year,
                cat = if (cat in listOf("dm", "ds", "ts")) cat else existing.cat,
                genres = mergedGenres,
                rating = if (r != null && (preferIncoming || existing.rating == null)) r else existing.rating,
                posterUrl = if (p != null && (preferIncoming || existing.posterUrl == null)) p else existing.posterUrl,
                backgroundUrl = if (b != null && (preferIncoming || existing.backgroundUrl == null)) b else existing.backgroundUrl,
                description = if (d != null && (preferIncoming || existing.description == null)) d else existing.description,
                runtime = if (rt != null && (preferIncoming || existing.runtime == null)) rt else existing.runtime,
                daily = existing.daily || daily,
                addedAt = if (existing.addedAt > 0L) existing.addedAt else addedAt
            )
            map[existing.id] = merged
            titleIndex[tKey] = existing.id
            return false
        }

        val rec = MasterRec(id, name, year, cat, genres, r, p, b, d, rt, daily, addedAt)
        map[id] = rec
        titleIndex[tKey] = id
        return true
    }

    private fun recToJson(rec: MasterRec): JSONObject {
        val hasImdb = IMDB_RX.matches(rec.id)
        val (contentCat, label, audioBadge, isSeries, isDubbed) = when (rec.cat) {
            "ts" -> Tuple5("tamil_series", "Tamil Web Series", "TAM SERIES", true, false)
            "dm" -> Tuple5("dubbed_movie", "Tamil Dubbed Movies", "TAM DUB", false, true)
            "ds" -> Tuple5("dubbed_series", "Tamil Dubbed Series", "DUB SERIES", true, true)
            else -> Tuple5("tamil_movie", "Tamil Movies", "TAMIL", false, false)
        }
        val poster = rec.posterUrl ?: if (hasImdb) "https://images.metahub.space/poster/medium/${rec.id}/img" else null
        val bg = rec.backgroundUrl ?: if (hasImdb) "https://images.metahub.space/background/medium/${rec.id}/img" else poster

        return JSONObject().apply {
            put("id", rec.id)
            if (hasImdb) {
                put("imdbId", rec.id)
                put("imdbUrl", "https://www.imdb.com/title/${rec.id}/")
            }
            put("name", rec.name)
            if (poster != null) put("posterUrl", poster)
            if (bg != null) put("backgroundUrl", bg)
            put("releaseYear", rec.year.toString())
            put("description", rec.description ?: "${rec.name} (${rec.year}) · $label${if (rec.genres.isNotEmpty()) " · ${rec.genres.joinToString(", ")}" else ""}")
            if (rec.rating != null) put("imdbRating", rec.rating)
            if (rec.runtime != null) put("runtime", rec.runtime)
            if (rec.genres.isNotEmpty()) {
                val ga = JSONArray()
                for (g in rec.genres) ga.put(g)
                put("genres", ga)
            }
            put("catalogSource", label)
            put("qualityBadge", if (rec.year >= 2025) "${rec.year} NEW" else if (rec.year >= 2020) "HD" else "CLASSIC")
            put("audioBadge", audioBadge)
            put("isMultiAudio", isDubbed)
            put("hasTamilAudio", true)
            put("isSeries", isSeries)
            put("isDubbed", isDubbed)
            put("isDailyRelease", rec.daily || rec.year >= 2025)
            put("contentCategory", contentCat)
            if (rec.addedAt > 0L) put("addedAt", rec.addedAt)
        }
    }

    private data class Tuple5<A, B, C, D, E>(val a: A, val b: B, val c: C, val d: D, val e: E)

    fun getStatsJson(): JSONObject {
        ensureInitialized()
        var tm = 0
        var ts = 0
        var dm = 0
        var ds = 0
        var daily = 0
        val decCounts = linkedMapOf("2020s" to 0, "2010s" to 0, "2000s" to 0, "1990s" to 0, "1980s" to 0)
        for (rec in map.values) {
            when (rec.cat) {
                "tm" -> tm++
                "ts" -> ts++
                "dm" -> dm++
                "ds" -> ds++
            }
            if (rec.daily || rec.year >= 2025) daily++
            val dec = "${(rec.year / 10) * 10}s"
            if (decCounts.containsKey(dec)) decCounts[dec] = (decCounts[dec] ?: 0) + 1
        }
        return JSONObject().apply {
            put("total", map.size)
            put("tamilMovies", tm)
            put("tamilSeries", ts)
            put("dubbedMovies", dm)
            put("dubbedSeries", ds)
            put("dailyReleases", daily)
            put("yearMin", YEAR_MIN)
            put("yearMax", YEAR_MAX)
            put("byDecade", JSONObject().apply {
                for ((k, v) in decCounts) put(k, v)
            })
            put("lastDailySyncAt", if (lastDailySyncAt > 0L) lastDailySyncAt else System.currentTimeMillis())
        }
    }

    fun getHeroBanners(limit: Int = 14, category: String = "all"): JSONArray {
        ensureInitialized()
        val list = map.values.filter { rec ->
            if (!IMDB_RX.matches(rec.id)) return@filter false
            if (category != "all") {
                when (category) {
                    "daily" -> if (!rec.daily && rec.year < 2025) return@filter false
                    "tamil_movie" -> if (rec.cat != "tm") return@filter false
                    "tamil_series" -> if (rec.cat != "ts") return@filter false
                    "dubbed_movie" -> if (rec.cat != "dm") return@filter false
                    "dubbed_series" -> if (rec.cat != "ds") return@filter false
                }
            }
            rec.backgroundUrl != null || rec.posterUrl != null || rec.year >= 2022 || rec.rating != null
        }.sortedWith(compareByDescending<MasterRec> { rec ->
            (if (rec.backgroundUrl != null) 60 else 0) +
                (if (rec.posterUrl != null) 30 else 0) +
                (if (rec.daily) 45 else 0) +
                (if (rec.year >= 2025) 40 else if (rec.year >= 2022) 20 else 0) +
                ((rec.rating?.toFloatOrNull() ?: 0f) * 4).toInt()
        }.thenByDescending { it.year }.thenBy { it.name })

        val arr = JSONArray()
        for (r in list.take(limit.coerceAtLeast(1))) {
            arr.put(recToJson(r))
        }
        return arr
    }

    private fun queryInternal(
        category: String = "all",
        decade: String = "all",
        yearFrom: Int? = null,
        yearTo: Int? = null,
        genre: String = "",
        minRating: Float = 0f,
        sort: String = "latest",
        q: String = "",
        page: Int = 1,
        limit: Int = 48
    ): Pair<List<MasterRec>, Int> {
        ensureInitialized()
        val (dMin, dMax) = when (decade) {
            "2020s" -> 2020 to 2026
            "2010s" -> 2010 to 2019
            "2000s" -> 2000 to 2009
            "1990s" -> 1990 to 1999
            "1980s" -> 1980 to 1989
            else -> YEAR_MIN to YEAR_MAX
        }
        val yFrom = (yearFrom ?: dMin).coerceIn(YEAR_MIN, YEAR_MAX)
        val yTo = (yearTo ?: dMax).coerceIn(yFrom, YEAR_MAX)
        val gNeedle = genre.trim().lowercase(Locale.US)
        val qLower = q.trim().lowercase(Locale.US)
        val qNorm = normKey(qLower)
        val qCompact = qLower.replace(Regex("""[^a-z0-9]"""), "")
        val qCollapsed = qCompact.replace(Regex("""(.)\1+"""), "$1")
        val tokens = qLower.split(Regex("""\s+""")).filter { it.length >= 2 }
        val normTokens = qNorm.split(Regex("""\s+""")).filter { it.length >= 2 }

        val filtered = ArrayList<MasterRec>()
        for (rec in map.values) {
            if (rec.year < yFrom || rec.year > yTo) continue
            if (category != "all") {
                val ok = when (category) {
                    "daily" -> rec.daily || rec.year >= 2025
                    "tamil_movie" -> rec.cat == "tm"
                    "tamil_series" -> rec.cat == "ts"
                    "dubbed_movie" -> rec.cat == "dm"
                    "dubbed_series" -> rec.cat == "ds"
                    else -> true
                }
                if (!ok) continue
            }
            if (minRating > 0f) {
                val rNum = rec.rating?.toFloatOrNull() ?: 0f
                if (rNum < minRating) continue
            }
            if (gNeedle.isNotEmpty() && gNeedle != "all") {
                if (rec.genres.none { it.lowercase(Locale.US).contains(gNeedle) }) continue
            }
            if (qLower.isNotEmpty()) {
                val nameLower = rec.name.lowercase(Locale.US)
                val nameNorm = normKey(rec.name)
                val nameCompact = nameLower.replace(Regex("""[^a-z0-9]"""), "")
                val nameCollapsed = nameCompact.replace(Regex("""(.)\1+"""), "$1")
                val hay = "${rec.name} ${rec.year} ${rec.id} ${rec.genres.joinToString(" ")} ${rec.description.orEmpty()}".lowercase(Locale.US)
                val match = hay.contains(qLower) ||
                    (qNorm.length >= 2 && "$nameNorm ${rec.year}".contains(qNorm)) ||
                    (qCompact.length >= 3 && nameCompact.contains(qCompact)) ||
                    (qCollapsed.length >= 4 && nameCollapsed.contains(qCollapsed)) ||
                    (tokens.size > 1 && tokens.all { hay.contains(it) }) ||
                    (normTokens.size > 1 && normTokens.all { "$nameNorm ${rec.year}".contains(it) })
                if (!match) continue
            }
            filtered.add(rec)
        }

        filtered.sortWith { a, b ->
            if (qLower.isNotEmpty()) {
                val aN = a.name.lowercase(Locale.US)
                val bN = b.name.lowercase(Locale.US)
                val aNorm = normKey(a.name)
                val bNorm = normKey(b.name)
                val aE = when {
                    aN == qLower || (qNorm.isNotEmpty() && aNorm == qNorm) -> 3
                    aN.startsWith(qLower) || (qNorm.isNotEmpty() && aNorm.startsWith(qNorm)) -> 2
                    aN.contains(qLower) || (qNorm.isNotEmpty() && aNorm.contains(qNorm)) -> 1
                    else -> 0
                }
                val bE = when {
                    bN == qLower || (qNorm.isNotEmpty() && bNorm == qNorm) -> 3
                    bN.startsWith(qLower) || (qNorm.isNotEmpty() && bNorm.startsWith(qNorm)) -> 2
                    bN.contains(qLower) || (qNorm.isNotEmpty() && bNorm.contains(qNorm)) -> 1
                    else -> 0
                }
                if (aE != bE) return@sortWith bE - aE
            }
            when (sort) {
                "year_asc" -> if (a.year != b.year) a.year - b.year else a.name.compareTo(b.name)
                "year_desc" -> {
                    if (b.year != a.year) b.year - a.year
                    else ((b.rating?.toFloatOrNull() ?: 0f) - (a.rating?.toFloatOrNull() ?: 0f)).compareTo(0f).let { if (it != 0) it else a.name.compareTo(b.name) }
                }
                "rating" -> {
                    val rDiff = (b.rating?.toFloatOrNull() ?: 0f).compareTo(a.rating?.toFloatOrNull() ?: 0f)
                    if (rDiff != 0) rDiff else if (b.year != a.year) b.year - a.year else a.name.compareTo(b.name)
                }
                "az" -> a.name.compareTo(b.name)
                else -> {
                    if (b.year != a.year) b.year - a.year
                    else {
                        val rDiff = (b.rating?.toFloatOrNull() ?: 0f).compareTo(a.rating?.toFloatOrNull() ?: 0f)
                        if (rDiff != 0) rDiff else a.name.compareTo(b.name)
                    }
                }
            }
        }

        val total = filtered.size
        val safeLimit = limit.coerceIn(1, 200)
        val totalPages = ((total + safeLimit - 1) / safeLimit).coerceAtLeast(1)
        val safePage = page.coerceIn(1, totalPages)
        val start = (safePage - 1) * safeLimit
        val slice = if (start < total) filtered.subList(start, minOf(total, start + safeLimit)) else emptyList()
        return slice to total
    }

    fun handleDatabaseQuery(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val category = req.queryParam("category").orEmpty().ifBlank { "all" }
        val decade = req.queryParam("decade").orEmpty().ifBlank { "all" }
        val yearFrom = req.queryParam("yearFrom")?.toIntOrNull()
        val yearTo = req.queryParam("yearTo")?.toIntOrNull()
        val genre = req.queryParam("genre").orEmpty()
        val minRating = req.queryParam("minRating")?.toFloatOrNull() ?: 0f
        val sort = req.queryParam("sort").orEmpty().ifBlank { "latest" }
        val q = req.queryParam("q").orEmpty()
        val limit = (req.queryParam("limit")?.toIntOrNull() ?: 48).coerceIn(1, 200)
        val page = (req.queryParam("page")?.toIntOrNull() ?: 1).coerceAtLeast(1)

        val (items, total) = queryInternal(category, decade, yearFrom, yearTo, genre, minRating, sort, q, page, limit)
        val totalPages = ((total + limit - 1) / limit).coerceAtLeast(1)
        val itemsArr = JSONArray()
        for (r in items) itemsArr.put(recToJson(r))

        val payload = JSONObject().apply {
            put("items", itemsArr)
            put("total", total)
            put("page", page.coerceAtMost(totalPages))
            put("limit", limit)
            put("totalPages", totalPages)
            put("hasMore", page < totalPages)
            put("stats", getStatsJson())
            if (page == 1) put("banners", getHeroBanners(12, category))
        }
        res.sendJson(200, payload.toString())
    }

    fun searchRecords(query: String, limit: Int = 150): List<JSONObject> {
        val (items, _) = queryInternal(q = query, sort = "latest", page = 1, limit = limit)
        return items.map { recToJson(it) }
    }

    fun filterRecords(limit: Int = 120, predicate: (MasterRec) -> Boolean): List<JSONObject> {
        ensureInitialized()
        return map.values.filter(predicate)
            .sortedWith(compareByDescending<MasterRec> { it.year }.thenByDescending { it.rating?.toFloatOrNull() ?: 0f }.thenBy { it.name })
            .take(limit.coerceAtLeast(1))
            .map { recToJson(it) }
    }

    fun getRecordById(id: String): JSONObject? {
        ensureInitialized()
        return map[id.trim()]?.let { recToJson(it) }
    }

    fun getTotalCount(): Int {
        ensureInitialized()
        return map.size
    }

    fun getAllCompactRecords(): List<MasterRec> {
        ensureInitialized()
        return map.values.toList()
    }

    fun ingestCatalogItems(items: List<JSONObject>, fallbackCat: String = "tm"): Int {
        ensureInitialized()
        var added = 0
        for (item in items) {
            val id = item.optString("imdbId").ifBlank { item.optString("id") }.trim()
            val name = item.optString("name").trim()
            val yr = clampYear(item.optString("releaseYear")) ?: continue
            if (!IMDB_RX.matches(id) || name.isBlank()) continue
            val isSeries = item.optBoolean("isSeries", false)
            val isDubbed = item.optBoolean("isDubbed", false) ||
                item.optString("catalogSource").contains("dubbed", true) ||
                item.optString("catalogSource").contains("hollywood", true) ||
                item.optString("catalogSource").contains("isaidub", true)
            val cat = when {
                isSeries && isDubbed -> "ds"
                isSeries -> "ts"
                isDubbed -> "dm"
                else -> fallbackCat.takeIf { it in listOf("tm", "ts", "dm", "ds") } ?: "tm"
            }
            val obj = JSONObject().apply {
                put("i", id)
                put("n", name)
                put("y", yr)
                put("c", cat)
                item.optJSONArray("genres")?.let { put("g", it) }
                item.optString("imdbRating").takeIf { it.isNotBlank() && it != "0" }?.let { put("r", it) }
                item.optString("posterUrl").takeIf { it.startsWith("http") }?.let { put("p", it) }
                item.optString("backgroundUrl").takeIf { it.startsWith("http") }?.let { put("b", it) }
                item.optString("description").takeIf { it.isNotBlank() }?.let { put("d", it.take(260)) }
                item.optString("runtime").takeIf { it.isNotBlank() }?.let { put("rt", it) }
                put("daily", if (item.optBoolean("isDailyRelease", false) || yr >= 2025) 1 else 0)
                put("addedAt", System.currentTimeMillis())
            }
            if (upsertObj(obj, preferIncoming = false)) added++
        }
        return added
    }

    fun persistDynamicUpdates() {
        val dynamicArr = JSONArray()
        val recent = map.values.filter { it.daily || it.year >= 2025 }.sortedByDescending { it.addedAt }.take(1200)
        for (r in recent) {
            dynamicArr.put(JSONObject().apply {
                put("i", r.id)
                put("n", r.name)
                put("y", r.year)
                put("c", r.cat)
                if (r.genres.isNotEmpty()) put("g", JSONArray(r.genres))
                if (r.rating != null) put("r", r.rating)
                if (r.posterUrl != null) put("p", r.posterUrl)
                if (r.backgroundUrl != null) put("b", r.backgroundUrl)
                if (r.description != null) put("d", r.description)
                if (r.daily) put("daily", 1)
                if (r.addedAt > 0L) put("addedAt", r.addedAt)
            })
        }
        val persist = JSONObject().apply {
            put("lastDailySyncAt", if (lastDailySyncAt > 0L) lastDailySyncAt else System.currentTimeMillis())
            put("sources", JSONArray(sourcesChecked))
            put("records", dynamicArr)
        }
        cache.write(UPDATES_CACHE_KEY, persist.toString())
    }

    fun getStructuredHomeSections(): List<JSONObject> {
        ensureInitialized()
        val stats = getStatsJson()
        val out = ArrayList<JSONObject>()
        fun addSec(id: String, title: String, subtitle: String, tag: String, recs: List<MasterRec>) {
            if (recs.isEmpty()) return
            val arr = JSONArray()
            for (r in recs) arr.put(recToJson(r))
            out.add(JSONObject().apply {
                put("id", id)
                put("title", title)
                put("subtitle", subtitle)
                put("sourceTag", tag)
                put("movies", arr)
            })
        }
        addSec("db_daily_releases", "Daily Releases & 2025–2026 New Arrivals", "${stats.optInt("dailyReleases")} real-time updated releases with IMDb & Banners", "Daily Sync", queryInternal(category = "daily", sort = "latest", limit = 36).first)
        addSec("db_tamil_latest", "Tamil Movies · 2020–2026 Hits", "${stats.optInt("tamilMovies")} total Tamil films indexed (1980–2026)", "Tamil DB", queryInternal(category = "tamil_movie", yearFrom = 2020, yearTo = 2026, sort = "year_desc", limit = 36).first)
        addSec("db_tamil_series", "Tamil Web Series · Originals", "${stats.optInt("tamilSeries")} Tamil web series with IMDb episode guides", "Tamil Series DB", queryInternal(category = "tamil_series", sort = "year_desc", limit = 36).first)
        addSec("db_dubbed_movies", "Tamil Dubbed Movies · Hollywood & Pan-India", "${stats.optInt("dubbedMovies")} Tamil dubbed blockbusters (1980–2026)", "Dubbed DB", queryInternal(category = "dubbed_movie", sort = "year_desc", limit = 36).first)
        addSec("db_dubbed_series", "Tamil Dubbed Web Series", "${stats.optInt("dubbedSeries")} global & Indian web series in Tamil", "Dubbed Series DB", queryInternal(category = "dubbed_series", sort = "year_desc", limit = 36).first)
        addSec("db_top_imdb", "IMDb Top Rated · ★ 7.4+ Masterpieces", "Highest IMDb rated Tamil & Tamil-dubbed cinema", "IMDb Top", queryInternal(minRating = 7.4f, sort = "rating", limit = 36).first)
        addSec("db_decade_2010s", "2010s Tamil Blockbusters (2010–2019)", "Tamil cinema archive from 2010–2019", "2010s Archive", queryInternal(category = "tamil_movie", decade = "2010s", sort = "rating", limit = 32).first)
        addSec("db_decade_2000s", "2000s Golden Hits (2000–2009)", "Tamil classics from 2000–2009", "2000s Archive", queryInternal(category = "tamil_movie", decade = "2000s", sort = "rating", limit = 32).first)
        addSec("db_decade_1990s", "1990s Evergreen Classics (1990–1999)", "Tamil classics from 1990–1999", "1990s Archive", queryInternal(category = "tamil_movie", decade = "1990s", sort = "rating", limit = 32).first)
        addSec("db_decade_1980s", "1980s Retro Legends (1980–1989)", "Tamil classics from 1980–1989", "1980s Archive", queryInternal(category = "tamil_movie", decade = "1980s", sort = "rating", limit = 32).first)
        return out
    }

    fun getGenreSections(): List<JSONObject> {
        ensureInitialized()
        val configs = listOf(
            Triple("genre_action", "Action & Masala Movies", setOf("action")),
            Triple("genre_thriller", "Thriller & Crime", setOf("thriller", "crime", "mystery")),
            Triple("genre_drama", "Drama Movies", setOf("drama")),
            Triple("genre_comedy", "Comedy Movies", setOf("comedy")),
            Triple("genre_romance", "Romance Movies", setOf("romance")),
            Triple("genre_scifi", "Sci-Fi & Fantasy", setOf("sci-fi", "fantasy", "adventure")),
            Triple("genre_horror", "Horror Movies", setOf("horror")),
            Triple("genre_family", "Family & Emotions", setOf("family")),
            Triple("genre_animation", "Animation & Kids", setOf("animation"))
        )
        val out = ArrayList<JSONObject>()
        for ((id, title, keys) in configs) {
            val matched = map.values.filter { rec ->
                rec.genres.any { it.lowercase(Locale.US).trim() in keys }
            }
            if (matched.isEmpty()) continue
            val sorted = matched.sortedWith { a, b ->
                val ra = a.rating?.toFloatOrNull() ?: 0f
                val rb = b.rating?.toFloatOrNull() ?: 0f
                val rDiff = rb - ra
                if (kotlin.math.abs(rDiff) >= 0.4f) rb.compareTo(ra)
                else if (b.year != a.year) b.year - a.year
                else if (rb != ra) rb.compareTo(ra)
                else a.name.compareTo(b.name)
            }
            val arr = JSONArray()
            for (r in sorted.take(48)) arr.put(recToJson(r))
            out.add(JSONObject().apply {
                put("id", id)
                put("title", title)
                put("subtitle", "${matched.size} Tamil & Dubbed titles (1980–2026)")
                put("sourceTag", "Genre DB")
                put("movies", arr)
            })
        }
        return out
    }

    fun buildDailyUpdatesSnapshot(newlyAddedCount: Int = 0): JSONObject {
        val (items, total) = queryInternal(category = "daily", sort = "latest", page = 1, limit = 60)
        val arr = JSONArray()
        for (r in items) arr.put(recToJson(r))
        val sArr = JSONArray()
        for (s in sourcesChecked) sArr.put(s)
        return JSONObject().apply {
            put("ok", true)
            put("syncedAt", if (lastDailySyncAt > 0L) lastDailySyncAt else System.currentTimeMillis())
            put("newlyAddedCount", newlyAddedCount)
            put("totalDailyCount", total)
            put("items", arr)
            put("banners", getHeroBanners(14, "daily"))
            put("sourcesChecked", sArr)
        }
    }

    fun syncDailyRealtime(force: Boolean = false): JSONObject {
        ensureInitialized()
        if (!force && lastDailySyncAt > 0L && System.currentTimeMillis() - lastDailySyncAt < 10 * 60_000L) {
            return buildDailyUpdatesSnapshot(0)
        }
        val feeds = listOf(
            Triple("movie", "tamil_tcrip", "tm"),
            Triple("movie", "tamil_hdrip", "tm"),
            Triple("movie", "tamil_dubbed", "dm"),
            Triple("series", "tamil_series", "ts"),
            Triple("series", "tamil_dubbed", "ds")
        )
        var added = 0
        var mfOk = false
        val futures = feeds.map { (type, feed, cat) ->
            pool.submit<List<JSONObject>> {
                val raw = runCatching {
                    NetClient.fetchJson("$MEDIAFUSION_BASE/catalog/$type/$feed.json", timeoutMs = 6_500L)
                }.getOrNull() ?: return@submit emptyList()
                val metas = runCatching { JSONObject(raw).optJSONArray("metas") }.getOrNull() ?: return@submit emptyList()
                val parsed = ArrayList<JSONObject>()
                for (i in 0 until metas.length()) {
                    val m = metas.optJSONObject(i) ?: continue
                    val imdb = m.optString("imdb_id").ifBlank { m.optString("id") }.trim()
                    val name = m.optString("name").trim()
                    val yr = clampYear(m.optString("releaseInfo").ifBlank { m.optString("year") }) ?: continue
                    if (!IMDB_RX.matches(imdb) || name.isBlank()) continue
                    parsed.add(JSONObject().apply {
                        put("i", imdb)
                        put("n", name)
                        put("y", yr)
                        put("c", cat)
                        m.optString("imdbRating").takeIf { it.isNotBlank() && it != "0" }?.let { put("r", it) }
                        m.optString("poster").takeIf { it.startsWith("http") }?.let { put("p", it) }
                        m.optString("background").takeIf { it.startsWith("http") }?.let { put("b", it) }
                        m.optString("description").takeIf { it.isNotBlank() }?.let { put("d", it.take(260)) }
                        put("daily", if (feed == "tamil_tcrip" || yr >= 2025) 1 else 0)
                        put("addedAt", System.currentTimeMillis())
                    })
                }
                parsed
            }
        }
        for (f in futures) {
            val recs = runCatching { f.get() }.getOrNull().orEmpty()
            if (recs.isNotEmpty()) {
                mfOk = true
                for (o in recs) {
                    if (upsertObj(o, preferIncoming = true)) added++
                }
            }
        }
        lastDailySyncAt = System.currentTimeMillis()
        sourcesChecked = if (mfOk) listOf("Built-In Catalog", "MediaFusion", "IMDb") else listOf("Built-In Catalog", "IMDb")

        val dynamicArr = JSONArray()
        val recent = map.values.filter { it.daily || it.year >= 2025 }.sortedByDescending { it.addedAt }.take(800)
        for (r in recent) {
            dynamicArr.put(JSONObject().apply {
                put("i", r.id)
                put("n", r.name)
                put("y", r.year)
                put("c", r.cat)
                if (r.rating != null) put("r", r.rating)
                if (r.posterUrl != null) put("p", r.posterUrl)
                if (r.backgroundUrl != null) put("b", r.backgroundUrl)
                if (r.description != null) put("d", r.description)
                if (r.daily) put("daily", 1)
                if (r.addedAt > 0L) put("addedAt", r.addedAt)
            })
        }
        val persist = JSONObject().apply {
            put("lastDailySyncAt", lastDailySyncAt)
            put("sources", JSONArray(sourcesChecked))
            put("records", dynamicArr)
        }
        cache.write(UPDATES_CACHE_KEY, persist.toString())
        return buildDailyUpdatesSnapshot(added)
    }
}
