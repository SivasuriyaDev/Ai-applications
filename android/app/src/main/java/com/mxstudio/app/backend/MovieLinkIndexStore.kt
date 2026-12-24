package com.mxstudio.app.backend

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class MovieLinkIndexStore(
    context: Context,
    private val mirrorRewriter: (String) -> String
) {
    companion object {
        private const val SCHEMA_VERSION = 1
        private const val INDEX_FILENAME = "movie_link_index.json"
        private const val DURABLE_TTL_MS = 7L * 24 * 60 * 60 * 1000L
        private const val EPHEMERAL_TTL_MS = 3L * 60 * 60 * 1000L
        private const val NOT_FOUND_TTL_MS = 24L * 60 * 60 * 1000L
        private const val MAX_ENTRIES = 12_000
        private const val MAX_STREAMS_PER_ENTRY = 1
        private const val MAX_STREAM_SIZE_GB = 5.0
        private val YEAR_RX = Regex("""\b(19\d{2}|20\d{2})\b""")
        private val IMDB_RX = Regex("""^tt\d{5,12}$""")
        private val NON_ALNUM_RX = Regex("""[^a-z0-9]+""")
        private val TOPIC_ID_RX = Regex("""/forums/topic/(\d+)-""", RegexOption.IGNORE_CASE)
        private val OTHER_RES_RX = Regex("""^(?:4k|2160p|1440p|720p|576p|480p|360p)$""", RegexOption.IGNORE_CASE)
        private val NON_1080_TEXT_RX = Regex("""\b(?:2160p|4k|1440p|720p|576p|480p|360p)\b""", RegexOption.IGNORE_CASE)
        private val RES_1080_RX = Regex("""\b1080p\b""", RegexOption.IGNORE_CASE)
        private val REMUX_DISC_RX = Regex("""\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b""", RegexOption.IGNORE_CASE)
        private val STREAM_SIZE_RX = Regex("""(\d+(?:\.\d+)?)\s*(GB|GIB|MB|MIB)\b""", RegexOption.IGNORE_CASE)
    }

    data class LookupResult(
        val found: Boolean,
        val isExpired: Boolean,
        val matchedBy: String?,
        val entry: JSONObject?
    )

    private val storeDir = File(context.applicationContext.filesDir, "mx_link_index").apply {
        if (!exists()) mkdirs()
    }
    private val indexFile = File(storeDir, INDEX_FILENAME)
    private val tempFile = File(storeDir, "$INDEX_FILENAME.tmp")
    private val diskLock = Any()
    private val hydrated = AtomicBoolean(false)

    private val byMovieId = ConcurrentHashMap<String, JSONObject>()
    private val byImdbId = ConcurrentHashMap<String, String>()
    private val byTitleYearKind = ConcurrentHashMap<String, String>()

    @Volatile
    private var updatedAtMs: Long = 0L

    private fun normalizeTitle(raw: String): String {
        return raw.lowercase(Locale.US)
            .replace(NON_ALNUM_RX, " ")
            .trim()
            .replace(Regex("""\s+"""), " ")
    }

    private fun makeTitleYearKey(title: String, year: String?, isSeries: Boolean): String {
        val norm = normalizeTitle(title)
        if (norm.isBlank()) return ""
        val yr = year?.let { YEAR_RX.find(it)?.groupValues?.getOrNull(1) }.orEmpty()
        return "$norm|$yr|${if (isSeries) "s" else "m"}"
    }

    private fun ensureHydrated() {
        if (hydrated.get()) return
        synchronized(diskLock) {
            if (hydrated.get()) return
            runCatching {
                if (!indexFile.exists()) return@runCatching
                val raw = indexFile.readText(Charsets.UTF_8)
                if (raw.isBlank()) return@runCatching
                val root = JSONObject(raw)
                updatedAtMs = root.optLong("updatedAt", 0L)
                val entries = root.optJSONArray("entries") ?: return@runCatching
                for (i in 0 until entries.length()) {
                    val obj = entries.optJSONObject(i) ?: continue
                    val id = obj.optString("movieId").trim()
                    if (id.isBlank()) continue
                    val sanitized = sanitizeEntryStreams(obj)
                    byMovieId[id] = sanitized
                    indexRefs(sanitized)
                }
            }
            hydrated.set(true)
        }
    }

    private fun indexRefs(entry: JSONObject) {
        val movieId = entry.optString("movieId").trim()
        if (movieId.isBlank()) return
        val imdbId = entry.optString("imdbId").trim()
        if (IMDB_RX.matches(imdbId)) {
            byImdbId[imdbId] = movieId
        }
        val key = makeTitleYearKey(
            entry.optString("title"),
            entry.optString("year").ifBlank { null },
            entry.optBoolean("isSeries", false)
        )
        if (key.isNotBlank()) {
            byTitleYearKind[key] = movieId
        }
    }

    private fun unindexRefs(entry: JSONObject) {
        val movieId = entry.optString("movieId").trim()
        val imdbId = entry.optString("imdbId").trim()
        if (imdbId.isNotBlank() && byImdbId[imdbId] == movieId) {
            byImdbId.remove(imdbId)
        }
        val key = makeTitleYearKey(
            entry.optString("title"),
            entry.optString("year").ifBlank { null },
            entry.optBoolean("isSeries", false)
        )
        if (key.isNotBlank() && byTitleYearKind[key] == movieId) {
            byTitleYearKind.remove(key)
        }
    }

    private fun classifyTopicUrlSource(rawUrl: String?): String? {
        if (rawUrl.isNullOrBlank()) return null
        val trimmed = rawUrl.trim()
        if (!trimmed.startsWith("http://", true) && !trimmed.startsWith("https://", true)) return null
        val lower = trimmed.lowercase(Locale.US)
        return when {
            lower.contains("1tamilmv.") && Regex("""/forums/topic/\d+""").containsMatchIn(lower) -> "tamilmv"
            lower.contains("1tamilblasters.") || lower.contains("tamilblasters.") -> "tamilblasters"
            lower.contains("netmirror.") || lower.contains("123movienow.") -> "netmirror"
            lower.contains("moviesda") -> "moviesda"
            lower.contains("isaidub") || lower.contains("isaiidub") -> "isaidub"
            else -> null
        }
    }

    private fun isSourceAllowedForCategory(src: String?, category: String?): Boolean {
        if (src.isNullOrBlank()) return false
        return when (category) {
            "ts" -> src == "moviesda"
            "ds" -> src == "isaidub"
            "tm", "dm" -> src == "tamilmv" || src == "tamilblasters" || src == "netmirror"
            else -> true
        }
    }

    private fun classifyStreamSource(st: JSONObject): String? {
        if (st.optString("infoHash").trim().isNotBlank()) return null
        val urls = listOf(
            st.optString("directUrl").trim(),
            st.optString("pendingResolveUrl").trim(),
            st.optString("fallbackOpenUrl").trim()
        ).filter { it.isNotBlank() }
        if (urls.isEmpty()) return null
        if (urls.any { it.startsWith("magnet:", ignoreCase = true) }) return null
        val sourceText = "${st.optString("sourceAddon")} ${st.optString("providerName")}".lowercase(Locale.US)
        if (Regex("""\b(torrentsdb|torrentio|mediafusion|comet|yts|tpb|piratebay|1337x|eztv|kickass|nyaa)\b""").containsMatchIn(sourceText)) {
            return null
        }
        return when {
            sourceText.contains("tamilblasters") || sourceText.contains("1tamilblasters") -> "tamilblasters"
            sourceText.contains("tamilmv") || sourceText.contains("1tamilmv") -> "tamilmv"
            sourceText.contains("netmirror") -> "netmirror"
            sourceText.contains("moviesda") -> "moviesda"
            sourceText.contains("isaidub") || sourceText.contains("isaiidub") -> "isaidub"
            else -> null
        }
    }

    private fun sourceDisplayLabel(key: String): String = when (key) {
        "tamilmv" -> "1TamilMV"
        "netmirror" -> "NetMirror"
        "tamilblasters" -> "1TamilBlasters"
        "moviesda" -> "Moviesda"
        "isaidub" -> "isaiDub"
        else -> key
    }

    private fun extractStreamSizeGb(st: JSONObject): Double? {
        val candidates = listOf(
            st.optString("sizeLabel"),
            st.optString("displayTitle"),
            st.optString("title"),
            st.optString("filename")
        )
        for (raw in candidates) {
            if (raw.isBlank()) continue
            val m = STREAM_SIZE_RX.find(raw) ?: continue
            val num = m.groupValues[1].toDoubleOrNull() ?: continue
            if (num <= 0.0) continue
            return if (m.groupValues[2].startsWith("m", ignoreCase = true)) num / 1024.0 else num
        }
        return null
    }

    private fun isLocked1080pUnder5Gb(st: JSONObject): Boolean {
        val text = "${st.optString("displayTitle")} ${st.optString("title")} ${st.optString("filename")}"
        if (REMUX_DISC_RX.containsMatchIn(text)) return false
        val q = st.optString("qualityLabel").trim()
        if (OTHER_RES_RX.matches(q)) return false
        val has1080p = RES_1080_RX.containsMatchIn(q) ||
            (RES_1080_RX.containsMatchIn(text) && !NON_1080_TEXT_RX.containsMatchIn(text))
        if (!has1080p) return false
        val sizeGb = extractStreamSizeGb(st)
        if (sizeGb != null && (sizeGb <= 0.0 || sizeGb > MAX_STREAM_SIZE_GB)) return false
        return true
    }

    private fun scoreLocked1080pStream(st: JSONObject, srcKey: String): Int {
        var score = 0
        if (st.optString("directUrl").trim().isNotBlank()) score += 2000
        if (st.optBoolean("isGoogleDrive", false)) score += 450
        score += when (srcKey) {
            "netmirror" -> 320
            "tamilmv" -> 280
            "moviesda", "isaidub" -> 260
            "tamilblasters" -> 240
            else -> 0
        }
        if (st.optBoolean("isPureTamil", false)) score += 160
        else if (st.optBoolean("isTamilOrDual", false)) score += 110
        val sizeGb = extractStreamSizeGb(st)
        if (sizeGb != null) {
            if (sizeGb <= 3.5) score += 220 else if (sizeGb <= MAX_STREAM_SIZE_GB) score += 110
        }
        val text = "${st.optString("displayTitle")} ${st.optString("title")} ${st.optString("filename")}"
        if (Regex("""\b(?:x265|hevc|h\.?265|10[\s-]?bit)\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)) score += 70
        if (Regex("""\btrue[\s._-]*web[\s._-]*dl\b""", RegexOption.IGNORE_CASE).containsMatchIn(text)) score += 60
        return score
    }

    private fun sanitizeStreams(rawStreams: JSONArray?, category: String? = null): JSONArray {
        val out = JSONArray()
        if (rawStreams == null) return out
        val seen = HashSet<String>()
        val candidates = ArrayList<Pair<Int, JSONObject>>()
        for (i in 0 until rawStreams.length()) {
            val st = rawStreams.optJSONObject(i) ?: continue
            val src = classifyStreamSource(st) ?: continue
            if (!isSourceAllowedForCategory(src, category)) continue
            if (!isLocked1080pUnder5Gb(st)) continue
            val pending = st.optString("pendingResolveUrl").trim()
            val direct = st.optString("directUrl").trim()
            val fallback = st.optString("fallbackOpenUrl").trim()
            val dedupeKey = when {
                pending.isNotBlank() -> "p:$pending"
                direct.isNotBlank() -> "d:$direct"
                else -> "f:$fallback"
            }
            if (!seen.add(dedupeKey)) continue

            val clean = JSONObject(st.toString())
            // Never persist short-lived tokens or torrent metadata
            clean.remove("directStreamToken")
            clean.remove("infoHash")
            clean.remove("fileIdx")
            if (pending.isNotBlank()) clean.put("pendingResolveUrl", mirrorRewriter(pending))
            if (fallback.isNotBlank()) clean.put("fallbackOpenUrl", mirrorRewriter(fallback))
            val referer = st.optString("referer").trim()
            if (referer.isNotBlank()) clean.put("referer", mirrorRewriter(referer))
            candidates.add(scoreLocked1080pStream(clean, src) to clean)
        }
        candidates.sortByDescending { it.first }
        for ((_, clean) in candidates.take(MAX_STREAMS_PER_ENTRY)) {
            out.put(clean)
        }
        return out
    }

    private fun sanitizeEntryStreams(raw: JSONObject): JSONObject {
        val copy = JSONObject(raw.toString())
        val isSeries = copy.optBoolean("isSeries", false)
        val cat = copy.optString("category").takeIf { it in setOf("tm", "dm", "ts", "ds") }
            ?: if (isSeries) "ts" else "tm"
        copy.put("category", cat)
        val topicUrl = copy.optString("topicUrl").trim()
        val foundKeys = LinkedHashSet<String>()
        if (topicUrl.isNotBlank()) {
            val rewritten = mirrorRewriter(topicUrl)
            val tSrc = classifyTopicUrlSource(rewritten)
            if (tSrc != null && isSourceAllowedForCategory(tSrc, cat)) {
                copy.put("topicUrl", rewritten)
                foundKeys.add(tSrc)
            } else {
                copy.remove("topicUrl")
                copy.remove("topicId")
            }
        }
        val cleanStreams = sanitizeStreams(copy.optJSONArray("streams"), cat)
        for (i in 0 until cleanStreams.length()) {
            val s = cleanStreams.optJSONObject(i) ?: continue
            classifyStreamSource(s)?.let { foundKeys.add(it) }
        }
        copy.put("streams", cleanStreams)
        if (copy.optString("status") == "ready" && foundKeys.isNotEmpty()) {
            val ordered = listOf("tamilmv", "netmirror", "tamilblasters", "moviesda", "isaidub")
                .filter { it in foundKeys }
                .map { sourceDisplayLabel(it) }
            copy.put("source", ordered.joinToString("+"))
        }
        return copy
    }

    private fun computeExpiryMs(streams: JSONArray, topicUrl: String, status: String, now: Long): Long {
        if (status == "not_found") return now + NOT_FOUND_TTL_MS
        if (status == "expired") return now - 1L
        var hasDurable = topicUrl.isNotBlank()
        if (!hasDurable) {
            for (i in 0 until streams.length()) {
                val st = streams.optJSONObject(i) ?: continue
                if (st.optString("pendingResolveUrl").isNotBlank() ||
                    st.optString("infoHash").isNotBlank() ||
                    st.optString("fallbackOpenUrl").isNotBlank()
                ) {
                    hasDurable = true
                    break
                }
            }
        }
        return now + if (hasDurable) DURABLE_TTL_MS else EPHEMERAL_TTL_MS
    }

    private fun mergeSources(prev: String?, incoming: String?): String {
        val parts = LinkedHashSet<String>()
        for (raw in listOf(prev, incoming)) {
            if (raw.isNullOrBlank()) continue
            for (p in raw.split('+')) {
                val t = p.trim()
                if (t.isNotBlank() && t != "Unknown" && t != "Unmatched") {
                    parts.add(t)
                }
            }
        }
        return if (parts.isNotEmpty()) parts.joinToString("+") else incoming?.ifBlank { null } ?: prev?.ifBlank { null } ?: "Unknown"
    }

    fun flushToDiskNow(): Boolean {
        ensureHydrated()
        synchronized(diskLock) {
            if (byMovieId.size > MAX_ENTRIES) {
                val keep = byMovieId.values
                    .sortedByDescending { maxOf(it.optLong("lastHitAt", 0L), it.optLong("verifiedAt", 0L)) }
                    .take(MAX_ENTRIES)
                byMovieId.clear()
                byImdbId.clear()
                byTitleYearKind.clear()
                for (item in keep) {
                    byMovieId[item.optString("movieId")] = item
                    indexRefs(item)
                }
            }
            updatedAtMs = System.currentTimeMillis()
            val arr = JSONArray()
            for (e in byMovieId.values) arr.put(e)
            val payload = JSONObject().apply {
                put("version", SCHEMA_VERSION)
                put("updatedAt", updatedAtMs)
                put("entries", arr)
            }.toString()
            return runCatching {
                tempFile.writeText(payload, Charsets.UTF_8)
                if (indexFile.exists()) indexFile.delete()
                if (!tempFile.renameTo(indexFile)) {
                    indexFile.writeText(payload, Charsets.UTF_8)
                    tempFile.delete()
                }
                true
            }.getOrDefault(false)
        }
    }

    fun lookup(
        movieId: String? = null,
        imdbId: String? = null,
        title: String? = null,
        year: String? = null,
        isSeries: Boolean = false
    ): LookupResult {
        ensureHydrated()
        val now = System.currentTimeMillis()
        val idTrim = movieId?.trim().orEmpty()
        val imdbTrim = imdbId?.trim().orEmpty()
        var matchedBy: String? = null
        var entry: JSONObject? = null

        if (idTrim.isNotBlank() && byMovieId.containsKey(idTrim)) {
            entry = byMovieId[idTrim]
            matchedBy = "movieId"
        } else if (imdbTrim.isNotBlank() && byImdbId.containsKey(imdbTrim)) {
            val mapped = byImdbId[imdbTrim]
            if (mapped != null) {
                entry = byMovieId[mapped]
                matchedBy = "imdbId"
            }
        } else if (!title.isNullOrBlank() && title.trim().length >= 2) {
            val key = makeTitleYearKey(title, year, isSeries)
            val mapped = if (key.isNotBlank()) byTitleYearKind[key] else null
            if (mapped != null) {
                entry = byMovieId[mapped]
                matchedBy = "titleYear"
            }
        }

        if (entry == null) {
            return LookupResult(false, false, null, null)
        }
        val status = entry.optString("status", "ready")
        val expiresAt = entry.optLong("expiresAt", 0L)
        val isExpired = status == "expired" || status == "not_found" || expiresAt <= now
        if (!isExpired) {
            entry.put("lastHitAt", now)
        }
        return LookupResult(true, isExpired, matchedBy, sanitizeEntryStreams(entry))
    }

    fun upsert(
        movieId: String,
        imdbId: String? = null,
        title: String,
        year: String? = null,
        isSeries: Boolean = false,
        topicUrl: String? = null,
        topicId: String? = null,
        source: String = "1TamilMV",
        streams: JSONArray? = null,
        matchScore: Int? = null,
        persist: Boolean = true
    ): JSONObject? {
        ensureHydrated()
        val idTrim = movieId.trim()
        val titleTrim = title.trim()
        if (idTrim.isBlank() || titleTrim.isBlank()) return null

        val prev = byMovieId[idTrim]
        if (prev != null) unindexRefs(prev)

        val now = System.currentTimeMillis()
        val category = prev?.optString("category")?.takeIf { it in setOf("tm", "dm", "ts", "ds") }
            ?: if (isSeries) "ts" else "tm"
        val incomingCleanStreams = sanitizeStreams(streams, category)
        val prevCleanStreams = if (prev != null && prev.optString("status") == "ready" && prev.optLong("expiresAt", 0L) > now) {
            sanitizeStreams(prev.optJSONArray("streams"), category)
        } else {
            JSONArray()
        }
        val mergedStreams = if (prevCleanStreams.length() > 0) prevCleanStreams else incomingCleanStreams

        val rawTopic = topicUrl?.trim()?.ifBlank { null } ?: prev?.optString("topicUrl")?.ifBlank { null }
        val rewrittenTopic = rawTopic?.let { mirrorRewriter(it) }.orEmpty()
        val topicSrc = classifyTopicUrlSource(rewrittenTopic)
        val cleanTopic = if (topicSrc != null && isSourceAllowedForCategory(topicSrc, category)) rewrittenTopic else ""
        val cleanTopicId = if (topicSrc == "tamilmv" && cleanTopic.isNotBlank()) {
            topicId?.trim()?.ifBlank { null }
                ?: prev?.optString("topicId")?.ifBlank { null }
                ?: TOPIC_ID_RX.find(cleanTopic)?.groupValues?.getOrNull(1)
        } else {
            null
        }
        val hasAny = mergedStreams.length() > 0 || cleanTopic.isNotBlank()
        if (!hasAny) return null
        val sourceKeys = LinkedHashSet<String>()
        if (topicSrc != null && cleanTopic.isNotBlank()) sourceKeys.add(topicSrc)
        for (i in 0 until mergedStreams.length()) {
            mergedStreams.optJSONObject(i)?.let { classifyStreamSource(it)?.let { k -> sourceKeys.add(k) } }
        }
        val sourceLabel = listOf("tamilmv", "netmirror", "tamilblasters", "moviesda", "isaidub")
            .filter { it in sourceKeys }
            .joinToString("+") { sourceDisplayLabel(it) }
            .ifBlank { source }

        val status = "ready"
        val resolvedImdb = imdbId?.trim()?.ifBlank { null }
            ?: prev?.optString("imdbId")?.ifBlank { null }
            ?: idTrim.takeIf { IMDB_RX.matches(it) }

        val entry = JSONObject().apply {
            put("movieId", idTrim)
            if (!resolvedImdb.isNullOrBlank()) put("imdbId", resolvedImdb)
            put("title", titleTrim)
            val yr = year?.trim()?.ifBlank { null } ?: prev?.optString("year")?.ifBlank { null }
            if (!yr.isNullOrBlank()) put("year", yr)
            put("isSeries", isSeries)
            put("category", category)
            if (cleanTopic.isNotBlank()) put("topicUrl", cleanTopic)
            if (!cleanTopicId.isNullOrBlank()) put("topicId", cleanTopicId)
            put("source", sourceLabel)
            put("streams", mergedStreams)
            put("indexedAt", prev?.optLong("indexedAt", now) ?: now)
            put("verifiedAt", now)
            put("lastHitAt", prev?.optLong("lastHitAt", now) ?: now)
            put("expiresAt", computeExpiryMs(mergedStreams, cleanTopic, status, now))
            put("status", status)
            if (matchScore != null) put("matchScore", matchScore)
            put("failCount", 0)
        }
        byMovieId[idTrim] = entry
        indexRefs(entry)
        if (persist) flushToDiskNow()
        return entry
    }

    fun markExpired(movieId: String?, title: String? = null, year: String? = null, reason: String = "Link expired"): JSONObject? {
        ensureHydrated()
        val hit = lookup(movieId = movieId, title = title, year = year)
        if (!hit.found || hit.entry == null) return null
        val key = hit.entry.optString("movieId")
        val stored = byMovieId[key] ?: return null
        stored.put("status", "expired")
        stored.put("expiresAt", System.currentTimeMillis() - 1L)
        stored.put("failCount", stored.optInt("failCount", 0) + 1)
        stored.put("lastError", reason.take(180))
        flushToDiskNow()
        return JSONObject(stored.toString())
    }

    fun recordNotFound(movieId: String, title: String, year: String?, isSeries: Boolean, reason: String? = null, persist: Boolean = true) {
        ensureHydrated()
        val prev = byMovieId[movieId]
        if (prev != null && prev.optString("status") == "ready" &&
            ((prev.optJSONArray("streams")?.length() ?: 0) > 0 || prev.optString("topicUrl").isNotBlank())
        ) {
            return
        }
        val now = System.currentTimeMillis()
        val entry = JSONObject().apply {
            put("movieId", movieId)
            if (IMDB_RX.matches(movieId)) put("imdbId", movieId)
            put("title", title)
            if (!year.isNullOrBlank()) put("year", year)
            put("isSeries", isSeries)
            put("source", prev?.optString("source")?.ifBlank { null } ?: "Unmatched")
            put("streams", JSONArray())
            put("indexedAt", prev?.optLong("indexedAt", now) ?: now)
            put("verifiedAt", now)
            put("expiresAt", now + NOT_FOUND_TTL_MS)
            put("status", "not_found")
            put("failCount", (prev?.optInt("failCount", 0) ?: 0) + 1)
            if (!reason.isNullOrBlank()) put("lastError", reason.take(160))
        }
        byMovieId[movieId] = entry
        indexRefs(entry)
        if (persist) flushToDiskNow()
    }

    fun getStatsJson(totalCatalog: Int, runnerJson: JSONObject): JSONObject {
        ensureHydrated()
        val now = System.currentTimeMillis()
        var readyCount = 0
        var readyWithStreams = 0
        var topicOnly = 0
        var tamilMvMatched = 0
        var expiredCount = 0
        var notFoundCount = 0
        for (e in byMovieId.values) {
            val status = e.optString("status")
            val expiresAt = e.optLong("expiresAt", 0L)
            when {
                status == "expired" || (status == "ready" && expiresAt <= now) -> expiredCount++
                status == "not_found" -> notFoundCount++
                status == "ready" -> {
                    readyCount++
                    val sCount = e.optJSONArray("streams")?.length() ?: 0
                    val tUrl = e.optString("topicUrl")
                    if (sCount > 0) readyWithStreams++ else if (tUrl.isNotBlank()) topicOnly++
                    if (e.optString("source").contains("tamilmv", true) ||
                        e.optString("topicId").isNotBlank() ||
                        tUrl.contains("1tamilmv.", true)
                    ) {
                        tamilMvMatched++
                    }
                }
            }
        }
        val indexedTotal = byMovieId.size
        val tried = minOf(totalCatalog, readyCount + expiredCount + notFoundCount)
        return JSONObject().apply {
            put("totalCatalog", totalCatalog)
            put("indexedTotal", indexedTotal)
            put("readyCount", readyCount)
            put("readyWithStreamsCount", readyWithStreams)
            put("topicOnlyCount", topicOnly)
            put("tamilMvMatchedCount", tamilMvMatched)
            put("expiredCount", expiredCount)
            put("notFoundCount", notFoundCount)
            put("pendingCount", maxOf(0, totalCatalog - tried))
            put("runner", runnerJson)
            put("updatedAt", updatedAtMs)
        }
    }

    fun exportSnapshotJson(limit: Int = 500): JSONObject {
        ensureHydrated()
        val safeLimit = limit.coerceIn(1, 5000)
        val sorted = byMovieId.values
            .sortedByDescending { it.optLong("verifiedAt", 0L) }
            .take(safeLimit)
        val arr = JSONArray()
        for (e in sorted) {
            val streams = e.optJSONArray("streams") ?: JSONArray()
            var hasDirect = false
            var hasMagnet = false
            for (i in 0 until streams.length()) {
                val st = streams.optJSONObject(i) ?: continue
                if (st.optString("directUrl").isNotBlank() || st.optString("pendingResolveUrl").isNotBlank()) {
                    hasDirect = true
                }
                if (st.optString("infoHash").isNotBlank()) {
                    hasMagnet = true
                }
            }
            arr.put(JSONObject().apply {
                put("movieId", e.optString("movieId"))
                if (e.optString("imdbId").isNotBlank()) put("imdbId", e.optString("imdbId"))
                put("title", e.optString("title"))
                if (e.optString("year").isNotBlank()) put("year", e.optString("year"))
                put("isSeries", e.optBoolean("isSeries", false))
                put("source", e.optString("source"))
                val tUrl = e.optString("topicUrl")
                if (tUrl.isNotBlank()) put("topicUrl", mirrorRewriter(tUrl))
                if (e.optString("topicId").isNotBlank()) put("topicId", e.optString("topicId"))
                put("streamCount", streams.length())
                put("hasDirect", hasDirect)
                put("hasMagnet", hasMagnet)
                put("status", e.optString("status"))
                put("verifiedAt", e.optLong("verifiedAt", 0L))
                put("expiresAt", e.optLong("expiresAt", 0L))
            })
        }
        return JSONObject().apply {
            put("ok", true)
            put("version", SCHEMA_VERSION)
            put("updatedAt", updatedAtMs)
            put("totalEntries", byMovieId.size)
            put("entries", arr)
        }
    }
}
