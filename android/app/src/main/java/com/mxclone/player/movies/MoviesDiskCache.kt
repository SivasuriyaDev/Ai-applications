package com.mxclone.player.movies

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

/**
 * Disk-backed JSON cache for Movies Home, Search Results, Movie Streams, and Series Episodes.
 * Prevents repeated network scrapes / rate-limits and lets pages open instantaneously while
 * supporting incremental 1TamilMV updates and manual force-refresh when links expire.
 */
object MoviesDiskCache {

    private const val CACHE_DIR = "mx_movies_cache"
    private const val HOME_FILE = "home_catalog_v3.json"
    private const val SEARCH_FILE = "search_cache_v2.json"
    private const val STREAMS_FILE = "streams_cache_v2.json"
    private const val SERIES_FILE = "series_cache_v2.json"

    private const val HOME_RETENTION_MS = 72L * 60L * 60L * 1000L // 72h instant fallback
    private const val HOME_STALE_MS = 90L * 1000L // 90s background incremental sync
    private const val SEARCH_TTL_MS = 30L * 60L * 1000L // 30m
    private const val STREAMS_TTL_MS = 45L * 60L * 1000L // 45m
    private const val SERIES_TTL_MS = 45L * 60L * 1000L // 45m

    private const val MAX_SEARCH_ENTRIES = 25
    private const val MAX_STREAMS_ENTRIES = 45
    private const val MAX_SERIES_ENTRIES = 30
    private const val MAX_MOVIES_PER_SECTION = 100

    private val lock = Any()

    data class CachedHomePayload(
        val result: MoviesHomeResult,
        val cachedAtMs: Long,
        val isStale: Boolean
    )

    data class CachedSearchPayload(
        val items: List<MovieCatalogItem>,
        val cachedAtMs: Long
    )

    data class CachedStreamsPayload(
        val streams: List<MovieStreamOption>,
        val rawTotal: Int,
        val cachedAtMs: Long
    )

    data class CachedSeriesPayload(
        val result: SeriesEpisodesResult,
        val cachedAtMs: Long
    )

    private fun cacheDir(context: Context): File {
        return File(context.applicationContext.filesDir, CACHE_DIR).apply {
            if (!exists()) mkdirs()
        }
    }

    private fun readJsonObject(context: Context, fileName: String): JSONObject? {
        return synchronized(lock) {
            runCatching {
                val file = File(cacheDir(context), fileName)
                if (!file.exists()) return@runCatching null
                val raw = file.readText(Charsets.UTF_8)
                if (raw.isBlank()) null else JSONObject(raw)
            }.getOrNull()
        }
    }

    private fun writeJsonObject(context: Context, fileName: String, obj: JSONObject) {
        synchronized(lock) {
            runCatching {
                val dir = cacheDir(context)
                val target = File(dir, fileName)
                val tmp = File(dir, "$fileName.tmp")
                tmp.writeText(obj.toString(), Charsets.UTF_8)
                if (!tmp.renameTo(target)) {
                    target.writeText(obj.toString(), Charsets.UTF_8)
                    tmp.delete()
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Home Catalog Cache + Incremental 1TamilMV Merge
    // -------------------------------------------------------------------------

    fun readHomeCacheSync(context: Context): CachedHomePayload? {
        val obj = readJsonObject(context, HOME_FILE) ?: return null
        val cachedAt = obj.optLong("cachedAtMs", 0L)
        if (cachedAt <= 0L) return null
        val age = System.currentTimeMillis() - cachedAt
        if (age > HOME_RETENTION_MS) return null

        val sectionsArr = obj.optJSONArray("sections") ?: return null
        val sections = ArrayList<MovieCategorySection>(sectionsArr.length())
        for (i in 0 until sectionsArr.length()) {
            jsonToSection(sectionsArr.optJSONObject(i))?.let { sections.add(it) }
        }
        if (sections.isEmpty()) return null

        val syncedAt = obj.optLong("tamilmvSyncedAt", cachedAt)
        val hasTmvSections = sections.any { it.id.startsWith("tmv_") }
        val hasNetMirrorSection = sections.any { it.id == "netmirror_tamil" }
        val result = MoviesHomeResult(
            sections = sections,
            activeSourceSummary = obj.optString("activeSourceSummary", "Saved Catalog"),
            usedFallbackOnly = obj.optBoolean("usedFallbackOnly", false),
            tamilmvActiveMirror = optNullableString(obj, "tamilmvActiveMirror"),
            tamilmvSignature = optNullableString(obj, "tamilmvSignature"),
            tamilmvSyncedAt = syncedAt
        )
        return CachedHomePayload(
            result = result,
            cachedAtMs = cachedAt,
            isStale = age >= HOME_STALE_MS || !hasTmvSections || !hasNetMirrorSection || syncedAt <= 0L
        )
    }

    fun writeHomeCache(context: Context, result: MoviesHomeResult) {
        if (result.sections.isEmpty()) return
        val now = System.currentTimeMillis()
        val arr = JSONArray()
        for (sec in result.sections) {
            arr.put(sectionToJson(sec))
        }
        val root = JSONObject().apply {
            put("cachedAtMs", now)
            put("activeSourceSummary", result.activeSourceSummary)
            put("usedFallbackOnly", result.usedFallbackOnly)
            put("tamilmvActiveMirror", result.tamilmvActiveMirror ?: JSONObject.NULL)
            put("tamilmvSignature", result.tamilmvSignature ?: JSONObject.NULL)
            put("tamilmvSyncedAt", result.tamilmvSyncedAt)
            put("sections", arr)
        }
        writeJsonObject(context, HOME_FILE, root)
    }

    /**
     * Merges newly scraped 1TamilMV sections onto previously cached sections without wiping
     * older saved releases when pages rotate or paginate.
     */
    fun mergeTamilMvSectionsIncremental(
        previousSections: List<MovieCategorySection>,
        freshTmvSections: List<MovieCategorySection>
    ): Pair<List<MovieCategorySection>, Int> {
        val prevTmvIds = previousSections
            .filter { it.id.startsWith("tmv_") }
            .flatMap { it.movies }
            .mapTo(HashSet()) { it.id }

        val newCount = freshTmvSections
            .flatMap { it.movies }
            .map { it.id }
            .distinct()
            .count { !prevTmvIds.contains(it) }

        val prevById = previousSections.associateBy { it.id }
        val freshById = freshTmvSections.associateBy { it.id }

        val mergedTmvById = LinkedHashMap<String, MovieCategorySection>()
        val tmvOrder = ArrayList<String>()
        for (sec in freshTmvSections) {
            if (!tmvOrder.contains(sec.id)) tmvOrder.add(sec.id)
        }
        for (sec in previousSections) {
            if (sec.id.startsWith("tmv_") && !tmvOrder.contains(sec.id)) {
                tmvOrder.add(sec.id)
            }
        }

        for (id in tmvOrder) {
            val fresh = freshById[id]
            val prev = prevById[id]
            val combined = when {
                fresh != null && prev != null -> {
                    val seen = HashSet<String>()
                    val items = ArrayList<MovieCatalogItem>(
                        minOf(MAX_MOVIES_PER_SECTION, fresh.movies.size + prev.movies.size)
                    )
                    for (m in fresh.movies) {
                        if (seen.add(m.id)) items.add(m)
                    }
                    for (m in prev.movies) {
                        if (items.size >= MAX_MOVIES_PER_SECTION) break
                        if (seen.add(m.id)) items.add(m)
                    }
                    val suffix = fresh.subtitle?.substringAfter(" ", "").orEmpty().trim()
                    val subtitle = if (suffix.isNotEmpty() && !suffix.all { it.isDigit() }) {
                        "${items.size} $suffix"
                    } else {
                        "${items.size} releases"
                    }
                    fresh.copy(movies = items, subtitle = subtitle)
                }
                fresh != null -> fresh
                else -> prev
            }
            if (combined != null && combined.movies.isNotEmpty()) {
                mergedTmvById[id] = combined
            }
        }

        val topTmvIds = setOf("tmv_tamil", "tmv_hollywood", "tmv_dubbed")
        val netMirrorMiddle = previousSections.filter { it.id == "netmirror_tamil" }
        val nonTmvMiddle = previousSections.filter {
            !it.id.startsWith("tmv_") &&
                it.id != "netmirror_tamil" &&
                (it.id == "moviesda_tamil_series" ||
                    it.id == "isaidub_dubbed_series" ||
                    it.id.startsWith("marvel_") ||
                    it.id.startsWith("genre_"))
        }
        val nonTmvOther = previousSections.filter {
            !it.id.startsWith("tmv_") &&
                it.id != "netmirror_tamil" &&
                it.id != "moviesda_tamil_series" &&
                it.id != "isaidub_dubbed_series" &&
                !it.id.startsWith("marvel_") &&
                !it.id.startsWith("genre_")
        }

        val finalSections = ArrayList<MovieCategorySection>(
            mergedTmvById.size + netMirrorMiddle.size + nonTmvMiddle.size + nonTmvOther.size
        )
        for (sec in mergedTmvById.values) {
            if (topTmvIds.contains(sec.id)) finalSections.add(sec)
        }
        finalSections.addAll(netMirrorMiddle)
        finalSections.addAll(nonTmvMiddle)
        for (sec in mergedTmvById.values) {
            if (!topTmvIds.contains(sec.id)) finalSections.add(sec)
        }
        finalSections.addAll(nonTmvOther)
        return finalSections to newCount
    }

    // -------------------------------------------------------------------------
    // Search Cache
    // -------------------------------------------------------------------------

    fun getSearchCache(context: Context, query: String): CachedSearchPayload? {
        val key = query.trim().lowercase(Locale.US)
        if (key.isEmpty()) return null
        val root = readJsonObject(context, SEARCH_FILE) ?: return null
        val entry = root.optJSONObject(key) ?: return null
        val cachedAt = entry.optLong("cachedAtMs", 0L)
        if (cachedAt <= 0L || System.currentTimeMillis() - cachedAt > SEARCH_TTL_MS) {
            return null
        }
        val arr = entry.optJSONArray("items") ?: return null
        val items = ArrayList<MovieCatalogItem>(arr.length())
        for (i in 0 until arr.length()) {
            jsonToMovie(arr.optJSONObject(i))?.let { items.add(it) }
        }
        return CachedSearchPayload(items = items, cachedAtMs = cachedAt)
    }

    fun putSearchCache(context: Context, query: String, items: List<MovieCatalogItem>) {
        val key = query.trim().lowercase(Locale.US)
        if (key.isEmpty()) return
        val root = readJsonObject(context, SEARCH_FILE) ?: JSONObject()
        val arr = JSONArray()
        items.take(80).forEach { arr.put(movieToJson(it)) }
        root.put(
            key,
            JSONObject().apply {
                put("cachedAtMs", System.currentTimeMillis())
                put("items", arr)
            }
        )
        pruneMapEntries(root, MAX_SEARCH_ENTRIES, SEARCH_TTL_MS)
        writeJsonObject(context, SEARCH_FILE, root)
    }

    // -------------------------------------------------------------------------
    // Movie Streams Cache
    // -------------------------------------------------------------------------

    fun buildStreamsKey(movieId: String, season: Int?, episode: Int?, tamilOnly: Boolean): String {
        return "${movieId.trim()}|${season ?: 0}|${episode ?: 0}|$tamilOnly|hybrid_v8"
    }

    fun getStreamsCache(context: Context, cacheKey: String): CachedStreamsPayload? {
        val root = readJsonObject(context, STREAMS_FILE) ?: return null
        val entry = root.optJSONObject(cacheKey) ?: return null
        val cachedAt = entry.optLong("cachedAtMs", 0L)
        if (cachedAt <= 0L || System.currentTimeMillis() - cachedAt > STREAMS_TTL_MS) {
            return null
        }
        val arr = entry.optJSONArray("streams") ?: return null
        val streams = ArrayList<MovieStreamOption>(arr.length())
        for (i in 0 until arr.length()) {
            jsonToStream(arr.optJSONObject(i))?.let { streams.add(it) }
        }
        if (streams.isEmpty()) return null
        val rawTotal = entry.optInt("rawTotal", streams.size)
        return CachedStreamsPayload(streams = streams, rawTotal = rawTotal, cachedAtMs = cachedAt)
    }

    fun putStreamsCache(
        context: Context,
        cacheKey: String,
        streams: List<MovieStreamOption>,
        rawTotal: Int
    ) {
        if (streams.isEmpty()) return
        val root = readJsonObject(context, STREAMS_FILE) ?: JSONObject()
        val arr = JSONArray()
        streams.take(80).forEach { arr.put(streamToJson(it)) }
        root.put(
            cacheKey,
            JSONObject().apply {
                put("cachedAtMs", System.currentTimeMillis())
                put("rawTotal", rawTotal)
                put("streams", arr)
            }
        )
        pruneMapEntries(root, MAX_STREAMS_ENTRIES, STREAMS_TTL_MS)
        writeJsonObject(context, STREAMS_FILE, root)
    }

    fun invalidateMovieStreams(context: Context, movieId: String) {
        val prefix = "${movieId.trim()}|"
        val root = readJsonObject(context, STREAMS_FILE) ?: return
        val keys = ArrayList<String>()
        val iter = root.keys()
        while (iter.hasNext()) {
            val k = iter.next()
            if (k.startsWith(prefix)) keys.add(k)
        }
        if (keys.isEmpty()) return
        keys.forEach { root.remove(it) }
        writeJsonObject(context, STREAMS_FILE, root)
    }

    // -------------------------------------------------------------------------
    // Series Episodes Cache
    // -------------------------------------------------------------------------

    fun buildSeriesKey(seriesId: String, normQuality: String): String {
        return "${seriesId.trim().lowercase(Locale.US)}|$normQuality|nm_ep_v4"
    }

    fun getSeriesCache(context: Context, cacheKey: String): CachedSeriesPayload? {
        val root = readJsonObject(context, SERIES_FILE) ?: return null
        val entry = root.optJSONObject(cacheKey) ?: return null
        val cachedAt = entry.optLong("cachedAtMs", 0L)
        if (cachedAt <= 0L || System.currentTimeMillis() - cachedAt > SERIES_TTL_MS) {
            return null
        }
        val resObj = entry.optJSONObject("result") ?: return null
        val res = jsonToSeriesResult(resObj) ?: return null
        if (res.episodes.isEmpty()) return null
        return CachedSeriesPayload(result = res, cachedAtMs = cachedAt)
    }

    fun putSeriesCache(context: Context, cacheKey: String, result: SeriesEpisodesResult) {
        if (result.episodes.isEmpty()) return
        val root = readJsonObject(context, SERIES_FILE) ?: JSONObject()
        root.put(
            cacheKey,
            JSONObject().apply {
                put("cachedAtMs", System.currentTimeMillis())
                put("result", seriesResultToJson(result))
            }
        )
        pruneMapEntries(root, MAX_SERIES_ENTRIES, SERIES_TTL_MS)
        writeJsonObject(context, SERIES_FILE, root)
    }

    fun invalidateSeriesCache(context: Context, seriesId: String) {
        val prefix = "${seriesId.trim().lowercase(Locale.US)}|"
        val root = readJsonObject(context, SERIES_FILE) ?: return
        val keys = ArrayList<String>()
        val iter = root.keys()
        while (iter.hasNext()) {
            val k = iter.next()
            if (k.startsWith(prefix)) keys.add(k)
        }
        if (keys.isEmpty()) return
        keys.forEach { root.remove(it) }
        writeJsonObject(context, SERIES_FILE, root)
    }

    // -------------------------------------------------------------------------
    // Helpers & JSON Serialization
    // -------------------------------------------------------------------------

    private fun pruneMapEntries(root: JSONObject, maxEntries: Int, ttlMs: Long) {
        val now = System.currentTimeMillis()
        val entries = ArrayList<Pair<String, Long>>()
        val iter = root.keys()
        while (iter.hasNext()) {
            val k = iter.next()
            val ts = root.optJSONObject(k)?.optLong("cachedAtMs", 0L) ?: 0L
            if (ts <= 0L || now - ts > ttlMs) {
                entries.add(k to -1L)
            } else {
                entries.add(k to ts)
            }
        }
        for ((k, ts) in entries) {
            if (ts < 0L) root.remove(k)
        }
        val alive = entries.filter { it.second >= 0L }.sortedByDescending { it.second }
        if (alive.size > maxEntries) {
            for (i in maxEntries until alive.size) {
                root.remove(alive[i].first)
            }
        }
    }

    private fun optNullableString(obj: JSONObject, key: String): String? {
        if (!obj.has(key) || obj.isNull(key)) return null
        return obj.optString(key, "").takeIf { it.isNotBlank() && it != "null" }
    }

    private fun stringListToJson(list: List<String>): JSONArray {
        val arr = JSONArray()
        list.forEach { arr.put(it) }
        return arr
    }

    private fun jsonToStringList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            arr.optString(i, "").takeIf { it.isNotBlank() }?.let { out.add(it) }
        }
        return out
    }

    private fun movieToJson(m: MovieCatalogItem): JSONObject {
        return JSONObject().apply {
            put("id", m.id)
            put("name", m.name)
            put("posterUrl", m.posterUrl ?: JSONObject.NULL)
            put("backgroundUrl", m.backgroundUrl ?: JSONObject.NULL)
            put("releaseYear", m.releaseYear ?: JSONObject.NULL)
            put("description", m.description ?: JSONObject.NULL)
            put("imdbRating", m.imdbRating ?: JSONObject.NULL)
            put("genres", stringListToJson(m.genres))
            put("runtime", m.runtime ?: JSONObject.NULL)
            put("catalogSource", m.catalogSource)
            put("imdbId", m.imdbId ?: JSONObject.NULL)
            put("topicUrl", m.topicUrl ?: JSONObject.NULL)
            put("qualityBadge", m.qualityBadge ?: JSONObject.NULL)
            put("audioBadge", m.audioBadge ?: JSONObject.NULL)
            put("isMultiAudio", m.isMultiAudio)
            put("hasTamilAudio", m.hasTamilAudio)
            put("isSeries", m.isSeries)
        }
    }

    private fun jsonToMovie(obj: JSONObject?): MovieCatalogItem? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        val name = obj.optString("name", "").trim()
        if (id.isEmpty() || name.isEmpty()) return null
        return MovieCatalogItem(
            id = id,
            name = name,
            posterUrl = optNullableString(obj, "posterUrl"),
            backgroundUrl = optNullableString(obj, "backgroundUrl"),
            releaseYear = optNullableString(obj, "releaseYear"),
            description = optNullableString(obj, "description"),
            imdbRating = optNullableString(obj, "imdbRating"),
            genres = jsonToStringList(obj.optJSONArray("genres")),
            runtime = optNullableString(obj, "runtime"),
            catalogSource = obj.optString("catalogSource", "1TamilMV"),
            imdbId = optNullableString(obj, "imdbId"),
            topicUrl = optNullableString(obj, "topicUrl"),
            qualityBadge = optNullableString(obj, "qualityBadge"),
            audioBadge = optNullableString(obj, "audioBadge"),
            isMultiAudio = obj.optBoolean("isMultiAudio", false),
            hasTamilAudio = obj.optBoolean("hasTamilAudio", true),
            isSeries = obj.optBoolean("isSeries", false)
        )
    }

    private fun sectionToJson(sec: MovieCategorySection): JSONObject {
        val arr = JSONArray()
        sec.movies.take(MAX_MOVIES_PER_SECTION).forEach { arr.put(movieToJson(it)) }
        return JSONObject().apply {
            put("id", sec.id)
            put("title", sec.title)
            put("subtitle", sec.subtitle ?: JSONObject.NULL)
            put("sourceTag", sec.sourceTag)
            put("isContinueWatching", sec.isContinueWatching)
            put("movies", arr)
        }
    }

    private fun jsonToSection(obj: JSONObject?): MovieCategorySection? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        val title = obj.optString("title", "").trim()
        if (id.isEmpty() || title.isEmpty()) return null
        val arr = obj.optJSONArray("movies") ?: return null
        val movies = ArrayList<MovieCatalogItem>(arr.length())
        for (i in 0 until arr.length()) {
            jsonToMovie(arr.optJSONObject(i))?.let { movies.add(it) }
        }
        return MovieCategorySection(
            id = id,
            title = title,
            subtitle = optNullableString(obj, "subtitle"),
            sourceTag = obj.optString("sourceTag", "1TamilMV"),
            movies = movies,
            isContinueWatching = obj.optBoolean("isContinueWatching", false)
        )
    }

    private fun streamToJson(s: MovieStreamOption): JSONObject {
        val audioOptsArr = JSONArray()
        s.audioTrackOptions.forEach { audioOptsArr.put(it.toJsonObject()) }
        return JSONObject().apply {
            put("id", s.id)
            put("title", s.title)
            put("displayTitle", s.displayTitle)
            put("sourceAddon", s.sourceAddon)
            put("providerName", s.providerName)
            put("qualityLabel", s.qualityLabel)
            put("qualityRank", s.qualityRank)
            put("audioLabel", s.audioLabel)
            put("audioLanguages", stringListToJson(s.audioLanguages))
            put("isTamilOrDual", s.isTamilOrDual)
            put("isPureTamil", s.isPureTamil)
            put("isMultiAudio", s.isMultiAudio)
            put("sizeLabel", s.sizeLabel ?: JSONObject.NULL)
            put("seeders", s.seeders)
            put("directUrl", s.directUrl ?: JSONObject.NULL)
            put("infoHash", s.infoHash ?: JSONObject.NULL)
            put("fileIdx", s.fileIdx ?: JSONObject.NULL)
            put("filename", s.filename ?: JSONObject.NULL)
            put("userAgent", s.userAgent ?: JSONObject.NULL)
            put("referer", s.referer ?: JSONObject.NULL)
            put("sourcesTrackers", stringListToJson(s.sourcesTrackers))
            put("fastPlayScore", s.fastPlayScore)
            put("isFastRecommended", s.isFastRecommended)
            put("attachmentUrl", s.attachmentUrl ?: JSONObject.NULL)
            put("topicPageUrl", s.topicPageUrl ?: JSONObject.NULL)
            put("pendingResolveUrl", s.pendingResolveUrl ?: JSONObject.NULL)
            put("needsResolve", s.needsResolve)
            if (s.audioTrackOptions.isNotEmpty()) put("audioTrackOptions", audioOptsArr)
        }
    }

    private fun jsonToStream(obj: JSONObject?): MovieStreamOption? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        val displayTitle = obj.optString("displayTitle", "").trim()
        if (id.isEmpty() || displayTitle.isEmpty()) return null
        val fileIdx = if (obj.has("fileIdx") && !obj.isNull("fileIdx")) obj.optInt("fileIdx") else null
        return MovieStreamOption(
            id = id,
            title = obj.optString("title", displayTitle),
            displayTitle = displayTitle,
            sourceAddon = obj.optString("sourceAddon", "Stream"),
            providerName = obj.optString("providerName", "Stream"),
            qualityLabel = obj.optString("qualityLabel", "HD"),
            qualityRank = obj.optInt("qualityRank", 200),
            audioLabel = obj.optString("audioLabel", "Tamil"),
            audioLanguages = jsonToStringList(obj.optJSONArray("audioLanguages")),
            isTamilOrDual = obj.optBoolean("isTamilOrDual", true),
            isPureTamil = obj.optBoolean("isPureTamil", false),
            isMultiAudio = obj.optBoolean("isMultiAudio", false),
            sizeLabel = optNullableString(obj, "sizeLabel"),
            seeders = obj.optInt("seeders", 0),
            directUrl = optNullableString(obj, "directUrl"),
            infoHash = optNullableString(obj, "infoHash"),
            fileIdx = fileIdx,
            filename = optNullableString(obj, "filename"),
            userAgent = optNullableString(obj, "userAgent"),
            referer = optNullableString(obj, "referer"),
            sourcesTrackers = jsonToStringList(obj.optJSONArray("sourcesTrackers")),
            fastPlayScore = obj.optInt("fastPlayScore", 0),
            isFastRecommended = obj.optBoolean("isFastRecommended", false),
            attachmentUrl = optNullableString(obj, "attachmentUrl"),
            topicPageUrl = optNullableString(obj, "topicPageUrl"),
            pendingResolveUrl = optNullableString(obj, "pendingResolveUrl"),
            needsResolve = obj.optBoolean("needsResolve", false),
            audioTrackOptions = MovieAudioLanguageOption.fromJsonArray(obj.optJSONArray("audioTrackOptions"))
        )
    }

    private fun episodeToJson(ep: SeriesEpisodeOption): JSONObject {
        val audioOptsArr = JSONArray()
        ep.audioTrackOptions.forEach { audioOptsArr.put(it.toJsonObject()) }
        return JSONObject().apply {
            put("id", ep.id)
            put("season", ep.season)
            put("episode", ep.episode)
            put("label", ep.label)
            put("title", ep.title)
            put("filename", ep.filename)
            put("sizeLabel", ep.sizeLabel ?: JSONObject.NULL)
            put("sizeBytes", ep.sizeBytes)
            put("qualityLabel", ep.qualityLabel)
            put("audioLabel", ep.audioLabel)
            put("infoHash", ep.infoHash)
            put("fileIdx", ep.fileIdx)
            put("sourcesTrackers", stringListToJson(ep.sourcesTrackers))
            put("resolveOnPlay", ep.resolveOnPlay)
            put("pendingResolveUrl", ep.pendingResolveUrl ?: JSONObject.NULL)
            put("referer", ep.referer ?: JSONObject.NULL)
            put("sourceAddon", ep.sourceAddon ?: JSONObject.NULL)
            if (ep.audioTrackOptions.isNotEmpty()) put("audioTrackOptions", audioOptsArr)
        }
    }

    private fun jsonToEpisode(obj: JSONObject?): SeriesEpisodeOption? {
        if (obj == null) return null
        val id = obj.optString("id", "").trim()
        if (id.isEmpty()) return null
        return SeriesEpisodeOption(
            id = id,
            season = obj.optInt("season", 1),
            episode = obj.optInt("episode", 1),
            label = obj.optString("label", "Episode 1"),
            title = obj.optString("title", "Episode"),
            filename = obj.optString("filename", "episode.mkv"),
            sizeLabel = optNullableString(obj, "sizeLabel"),
            sizeBytes = obj.optLong("sizeBytes", 0L),
            qualityLabel = obj.optString("qualityLabel", "1080p"),
            audioLabel = obj.optString("audioLabel", "Tamil"),
            infoHash = obj.optString("infoHash", ""),
            fileIdx = obj.optInt("fileIdx", 0),
            sourcesTrackers = jsonToStringList(obj.optJSONArray("sourcesTrackers")),
            resolveOnPlay = obj.optBoolean("resolveOnPlay", false),
            pendingResolveUrl = optNullableString(obj, "pendingResolveUrl"),
            referer = optNullableString(obj, "referer"),
            sourceAddon = optNullableString(obj, "sourceAddon"),
            audioTrackOptions = MovieAudioLanguageOption.fromJsonArray(obj.optJSONArray("audioTrackOptions"))
        )
    }

    private fun seriesResultToJson(res: SeriesEpisodesResult): JSONObject {
        val seasonsArr = JSONArray()
        res.seasons.forEach { seasonsArr.put(it) }
        val epsArr = JSONArray()
        res.episodes.forEach { epsArr.put(episodeToJson(it)) }
        return JSONObject().apply {
            put("seriesId", res.seriesId)
            put("requestedQuality", res.requestedQuality)
            put("selectedQuality", res.selectedQuality)
            put("usedFallbackQuality", res.usedFallbackQuality)
            put("fallbackMessage", res.fallbackMessage ?: JSONObject.NULL)
            put("availableQualities", stringListToJson(res.availableQualities))
            put("seasons", seasonsArr)
            put("episodes", epsArr)
        }
    }

    private fun jsonToSeriesResult(obj: JSONObject): SeriesEpisodesResult? {
        val seriesId = obj.optString("seriesId", "").trim()
        if (seriesId.isEmpty()) return null
        val seasonsArr = obj.optJSONArray("seasons")
        val seasons = ArrayList<Int>()
        if (seasonsArr != null) {
            for (i in 0 until seasonsArr.length()) {
                seasons.add(seasonsArr.optInt(i))
            }
        }
        val epsArr = obj.optJSONArray("episodes") ?: return null
        val episodes = ArrayList<SeriesEpisodeOption>(epsArr.length())
        for (i in 0 until epsArr.length()) {
            jsonToEpisode(epsArr.optJSONObject(i))?.let { episodes.add(it) }
        }
        return SeriesEpisodesResult(
            seriesId = seriesId,
            requestedQuality = obj.optString("requestedQuality", "1080p"),
            selectedQuality = obj.optString("selectedQuality", "1080p"),
            usedFallbackQuality = obj.optBoolean("usedFallbackQuality", false),
            fallbackMessage = optNullableString(obj, "fallbackMessage"),
            availableQualities = jsonToStringList(obj.optJSONArray("availableQualities")),
            seasons = seasons,
            episodes = episodes
        )
    }
}
