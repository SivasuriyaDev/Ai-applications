package com.mxclone.player.movies

import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

object MovieTrailersRepository {

    private const val CINEMETA_BASE_URL = StremioMoviesRepository.CINEMETA_BASE_URL
    private const val YOUTUBE_INNERTUBE_SEARCH_URL = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false"
    private const val YOUTUBE_WEB_SEARCH_URL = "https://www.youtube.com/results?search_query="

    private const val TRAILER_CACHE_TTL_MS = 24L * 60L * 60L * 1000L // 24 hours
    private const val EMPTY_CACHE_TTL_MS = 5L * 60L * 1000L // 5 minutes

    private const val MIN_TRAILER_DURATION_SEC = 20
    private const val MAX_TRAILER_DURATION_SEC = 260

    private val YOUTUBE_ID_REGEX = Regex("^[A-Za-z0-9_-]{11}$")

    private val NOISE_DETECT_REGEX = Regex(
        """[\[\(\{].*[\]\)\}]|\b(?:1080p|720p|480p|2160p|4k|uhd|web-?dl|webrip|hdrip|bluray|blu-ray|hevc|x264|x265|esubs?|msubs?|multi\s*audio|dual\s*audio|\d+(?:\.\d+)?\s*(?:gb|mb))\b""",
        RegexOption.IGNORE_CASE
    )
    private val BRACKETED_METADATA_REGEX = Regex("""[\[\(\{][^\]\)\(\[\{\}]*[\]\)\}]""")
    private val UNCLOSED_BRACKET_TAIL_REGEX = Regex("""[\[\(\{].*$""")
    private val QUALITY_NOISE_REGEX = Regex(
        """\b(?:1080p|720p|480p|360p|2160p|4k|uhd|fhd|hd|hq|hevc|x264|x265|h\.?264|h\.?265|avc|10bit|8bit|imax)\b""",
        RegexOption.IGNORE_CASE
    )
    private val SOURCE_NOISE_REGEX = Regex(
        """\b(?:(?:true|org|original)\s+)?(?:web-?dl|webrip|hdrip|bluray|blu-ray|brrip|bdrip|dvdrip|dvdscr|predvd|camrip|hdcam|hdtv|remux)\b""",
        RegexOption.IGNORE_CASE
    )
    private val AUDIO_CODEC_NOISE_REGEX = Regex(
        """\b(?:ddp?5\.1|dd5\.1|ac3|eac3|aac|atmos|dts(?:-hd)?|mp3|flac|truehd|\d+(?:\.\d+)?\s*(?:gb|mb|kbps))\b""",
        RegexOption.IGNORE_CASE
    )
    private val SUB_AUDIO_TAG_NOISE_REGEX = Regex(
        """\b(?:esubs?|msubs?|multi\s*audio|dual\s*audio|clean\s*audio|tamil\s*dubbed|telugu\s*dubbed|hindi\s*dubbed|all\s*episodes?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val EDITION_NOISE_REGEX = Regex(
        """\b(?:uncut|extended\s*cut|extended|proper|repack|director'?s\s*cut|theatrical)\b""",
        RegexOption.IGNORE_CASE
    )
    private val TRAILING_LANG_SEP_REGEX = Regex(
        """\s+[-–—]\s+(?:tamil|telugu|hindi|malayalam|kannada|english)\b.*$""",
        RegexOption.IGNORE_CASE
    )
    private val SEASON_EP_NOISE_REGEX = Regex(
        """\b(?:season\s*\d+|s\d{1,2}\s*(?:ep?\s*\d+(?:-\d+)?)?|ep\s*\d+(?:-\d+)?)\b""",
        RegexOption.IGNORE_CASE
    )
    private val TRAILING_LANG_NOISE_REGEX = Regex(
        """\s+(?:tamil|telugu|hindi|malayalam|kannada|english)(?:\s+(?:orig(?:inal)?|audio|dubbed))?$""",
        RegexOption.IGNORE_CASE
    )

    private val NON_TRAILER_TITLE_REGEX = Regex(
        """\b(?:review|reviews|reaction|reacts|reacted|breakdown|explained|decoding|decoded|hidden\s+details|easter\s+eggs?|analysis|critique|verdict|rating|fdfs|first\s+day\s+first\s+show|public\s+(?:response|talk|opinion|review)|theatre\s+(?:response|reaction)|audience\s+(?:response|reaction)|fans?\s+(?:reaction|celebration)|celebrity\s+review|blue\s*sattai|tamil\s*talkies|it'?s\s*prashanth|filmi\s*craft|roast|troll|meme|spoof|parody|making\s+(?:video|of)|behind\s+the\s+scenes|\bbts\b|shoot(?:ing)?\s+spot|deleted\s+scene|backstory|title\s+card|interview|press\s+meet|pre[\s-]*release|success\s+meet|audio\s+launch|trailer\s+launch|teaser\s+launch|jukebox|full\s+song|video\s+song|lyric(?:al)?\s*(?:video)?|\bbgm\b|\bost\b|mashup|whatsapp\s+status|\bstatus\b|fan[\s-]*made|concept\s+(?:trailer|teaser)|fake\s+trailer|ai\s+(?:trailer|teaser)|full\s+movie|climax\s+scene|comedy\s+scene|box\s+office|collection|leaked|gossip)\b|#shorts\b""",
        RegexOption.IGNORE_CASE
    )

    private val NON_TRAILER_CHANNEL_REGEX = Regex(
        """\b(?:reviews?|talkies|troll|roast|reactions?|blue\s*sattai|filmi\s*craft|tried\s*&?\s*refused|pj\s*explained|bnftv|comicverse|film\s*companion|public\s*review)\b""",
        RegexOption.IGNORE_CASE
    )

    private val REQUIRED_PROMO_KEYWORD_REGEX = Regex(
        """\b(?:official\s+trailer|theatrical\s+trailer|trailer|official\s+teaser|teaser|glimpse|first\s+look|sneak\s+peek|promo)\b""",
        RegexOption.IGNORE_CASE
    )

    private val OFFICIAL_CHANNEL_BOOST_REGEX = Regex(
        """\b(?:official|netflix|prime\s*video|amazon\s*prime|hotstar|disney|sony|t-series|sun\s*tv|sun\s*nxt|sun\s*pictures|zee|red\s*giant|lyca|think\s*music|saregama|aditya\s*music|mythri|hombale|yrf|dharma|marvel|warner|universal|paramount|20th\s*century|lionsgate|a24|studio\s*green|rajkamal|ags|wunderbar|zee5|aha|sonyliv|geetha\s*arts|sri\s*thenandal)\b""",
        RegexOption.IGNORE_CASE
    )

    private val OTHER_LANGUAGE_DUB_REGEX = Regex(
        """\b(?:telugu|hindi|malayalam|kannada|marathi|bengali|punjabi|bhojpuri|gujarati|odia|oriya|assamese|spanish|español|french|français|german|deutsch|japanese|korean|russian|arabic|portuguese|italian|indonesian|thai|vietnamese|turkish)\b""",
        RegexOption.IGNORE_CASE
    )

    private val TAMIL_SIGNAL_REGEX = Regex(
        """\btamil\b|[\u0B80-\u0BFF]|\b(?:sun\s*pictures|sun\s*tv|sun\s*nxt|studio\s*green|lyca\s*productions|red\s*giant|rajkamal|think\s*music|sony\s*music\s*south|saregama\s*tamil|t-series\s*tamil|wunderbar|ags\s*entertainment|sri\s*thenandal|7\s*screen|seven\s*screen|sathya\s*jyothi|prince\s*pictures|ahimsa|vel\s*films|dream\s*warrior|madras\s*talkies|stone\s*bench|2d\s*entertainment|ayngaran)\b""",
        RegexOption.IGNORE_CASE
    )

    private val EXPLICIT_TAMIL_REGEX = Regex("""\btamil\b|[\u0B80-\u0BFF]""", RegexOption.IGNORE_CASE)
    private val YEAR_4DIGIT_REGEX = Regex("""^\d{4}$""")
    private val ANY_4DIGIT_REGEX = Regex("""\d{4}""")

    private data class CachedTrailerEntry(
        val trailers: List<MovieTrailerItem>,
        val expiresAt: Long
    )

    private data class TaggedTrailerCandidate(
        val item: MovieTrailerItem,
        var isTamilTagged: Boolean
    )

    private data class ParsedVideoRenderer(
        val videoId: String,
        val title: String,
        val durationText: String?,
        val channelName: String,
        val isVerified: Boolean
    )

    private val trailerCache = ConcurrentHashMap<String, CachedTrailerEntry>()
    private val inFlightJobs = ConcurrentHashMap<String, Deferred<List<MovieTrailerItem>>>()

    private fun decodeHtmlEntities(input: String): String {
        return input
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
    }

    fun cleanMovieTitleForTrailer(raw: String): String {
        if (raw.isBlank()) return ""
        var cleaned = raw
        val hadReleaseNoise = NOISE_DETECT_REGEX.containsMatchIn(raw)

        for (i in 0 until 4) {
            val next = cleaned.replace(BRACKETED_METADATA_REGEX, " ")
            if (next == cleaned) break
            cleaned = next
        }
        cleaned = cleaned.replace(UNCLOSED_BRACKET_TAIL_REGEX, " ")
        cleaned = cleaned.replace(QUALITY_NOISE_REGEX, " ")
        cleaned = cleaned.replace(SOURCE_NOISE_REGEX, " ")
        cleaned = cleaned.replace(AUDIO_CODEC_NOISE_REGEX, " ")
        cleaned = cleaned.replace(SUB_AUDIO_TAG_NOISE_REGEX, " ")
        cleaned = cleaned.replace(EDITION_NOISE_REGEX, " ")
        cleaned = cleaned.replace(TRAILING_LANG_SEP_REGEX, " ")
        cleaned = cleaned.replace(SEASON_EP_NOISE_REGEX, " ")

        cleaned = cleaned.replace(Regex("""[_–—]+"""), " ")
        cleaned = cleaned.replace(Regex("""\s+-\s+"""), " ")
        cleaned = cleaned.replace(Regex("""^[\s\-:]+|[\s\-:]+$"""), "")
        cleaned = cleaned.replace(Regex("""\s+"""), " ").trim()

        if (hadReleaseNoise) {
            cleaned = cleaned.replace(TRAILING_LANG_NOISE_REGEX, "").trim()
        }
        return cleaned
    }

    fun classifyTrailerType(title: String): String {
        val lower = title.lowercase(Locale.US)
        return when {
            lower.contains("glimpse") -> "Glimpse"
            lower.contains("teaser") -> "Teaser"
            lower.contains("promo") -> "Promo"
            lower.contains("clip") || lower.contains("scene") -> "Clip"
            else -> "Trailer"
        }
    }

    private fun parseDurationSeconds(durText: String?): Int? {
        if (durText.isNullOrBlank()) return null
        val parts = durText.trim().split(":").mapNotNull { it.toIntOrNull() }
        if (parts.isEmpty()) return null
        return when (parts.size) {
            2 -> parts[0] * 60 + parts[1]
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            else -> null
        }
    }

    private fun normalizeAlphaNum(value: String): String {
        return value.lowercase(Locale.US).replace(Regex("[^a-z0-9]"), "")
    }

    fun isTamilPreferredTrailer(videoTitle: String, channelName: String? = null): Boolean {
        val combined = "$videoTitle ${channelName.orEmpty()}"
        return TAMIL_SIGNAL_REGEX.containsMatchIn(combined)
    }

    fun isStrictTrailerCandidate(
        videoTitle: String,
        cleanMovieTitle: String,
        channelName: String? = null,
        durationSec: Int? = null,
        requireTamilOnly: Boolean = false
    ): Boolean {
        val trimmedTitle = videoTitle.trim()
        if (trimmedTitle.isEmpty()) return false

        if (durationSec != null && (durationSec < MIN_TRAILER_DURATION_SEC || durationSec > MAX_TRAILER_DURATION_SEC)) {
            return false
        }

        if (!REQUIRED_PROMO_KEYWORD_REGEX.containsMatchIn(trimmedTitle)) {
            return false
        }

        if (!channelName.isNullOrBlank() && NON_TRAILER_CHANNEL_REGEX.containsMatchIn(channelName)) {
            return false
        }

        val cleanLower = cleanMovieTitle.lowercase(Locale.US).trim()
        val titleRemainder = if (cleanLower.isNotEmpty()) {
            trimmedTitle.lowercase(Locale.US)
                .replace(Regex(Regex.escape(cleanLower), RegexOption.IGNORE_CASE), " ")
        } else {
            trimmedTitle.lowercase(Locale.US)
        }

        if (NON_TRAILER_TITLE_REGEX.containsMatchIn(titleRemainder)) {
            return false
        }

        if (requireTamilOnly) {
            val hasExplicitTamilInTitle = EXPLICIT_TAMIL_REGEX.containsMatchIn(titleRemainder)
            if (!hasExplicitTamilInTitle && OTHER_LANGUAGE_DUB_REGEX.containsMatchIn(titleRemainder)) {
                return false
            }
            if (!hasExplicitTamilInTitle && !channelName.isNullOrBlank() && OTHER_LANGUAGE_DUB_REGEX.containsMatchIn(channelName)) {
                return false
            }
        }

        val cleanAlpha = normalizeAlphaNum(cleanMovieTitle)
        val videoAlpha = normalizeAlphaNum(trimmedTitle)
        if (cleanAlpha.length >= 2) {
            val tokens = cleanLower.split(Regex("""\s+""")).filter { it.length >= 2 }
            val hasAlphaMatch = videoAlpha.contains(cleanAlpha)
            val hasTokenMatch = tokens.any { trimmedTitle.lowercase(Locale.US).contains(it) }
            if (!hasAlphaMatch && !hasTokenMatch) {
                return false
            }
        }

        return true
    }

    private fun scoreTrailerCandidate(
        title: String,
        cleanMovieTitle: String,
        isTamilQuery: Boolean,
        year: String?,
        channelName: String?,
        isVerifiedChannel: Boolean
    ): Int {
        val lower = title.lowercase(Locale.US)
        var score = 0

        score += when {
            lower.contains("official trailer") || lower.contains("theatrical trailer") -> 48
            lower.contains("trailer") -> 34
            lower.contains("official teaser") || lower.contains("teaser") -> 22
            lower.contains("glimpse") || lower.contains("first look") || lower.contains("sneak peek") -> 16
            lower.contains("promo") -> 10
            else -> 0
        }

        val cleanLower = cleanMovieTitle.lowercase(Locale.US).trim()
        val cleanAlpha = normalizeAlphaNum(cleanMovieTitle)
        val titleAlpha = normalizeAlphaNum(title)

        if (cleanLower.length >= 2 && lower.contains(cleanLower)) {
            score += 30
        } else if (cleanAlpha.length >= 2 && titleAlpha.contains(cleanAlpha)) {
            score += 24
        }

        val tokens = cleanLower.split(Regex("""\s+""")).filter { it.length >= 2 }
        var matchedTokens = 0
        for (tok in tokens) {
            if (lower.contains(tok)) {
                score += 12
                matchedTokens += 1
            }
        }
        if (tokens.isNotEmpty() && matchedTokens == tokens.size) {
            score += 14
        }

        val cleanYear = year?.trim()?.take(4)
        if (!cleanYear.isNullOrBlank() && YEAR_4DIGIT_REGEX.matches(cleanYear) && lower.contains(cleanYear)) {
            score += 6
        }

        if (isTamilQuery) {
            if (lower.contains("tamil")) score += 28
            if (!channelName.isNullOrBlank() && TAMIL_SIGNAL_REGEX.containsMatchIn(channelName)) {
                score += 22
            }
        }

        if (isVerifiedChannel) score += 16
        if (!channelName.isNullOrBlank() && OFFICIAL_CHANNEL_BOOST_REGEX.containsMatchIn(channelName)) {
            score += 18
        }
        return score
    }

    private fun buildTrailerItem(
        ytId: String,
        title: String,
        duration: String? = null,
        explicitType: String? = null,
        isTamilTagged: Boolean = false
    ): MovieTrailerItem? {
        val safeId = ytId.trim()
        if (!YOUTUBE_ID_REGEX.matches(safeId)) return null
        val cleanTitle = decodeHtmlEntities(title.trim())
        val type = explicitType ?: classifyTrailerType(cleanTitle)
        return MovieTrailerItem(
            id = safeId,
            ytId = safeId,
            title = cleanTitle,
            thumbnailUrl = "https://i.ytimg.com/vi/$safeId/hqdefault.jpg",
            duration = duration?.takeIf { it.isNotBlank() },
            type = type,
            watchUrl = "https://www.youtube.com/watch?v=$safeId",
            isTamilTagged = isTamilTagged
        )
    }

    private suspend fun resolveImdbIdFromCinemeta(
        cleanTitle: String,
        isSeries: Boolean,
        year: String?
    ): String? {
        if (cleanTitle.length < 2) return null
        val type = if (isSeries) "series" else "movie"
        return try {
            val encoded = URLEncoder.encode(cleanTitle, "UTF-8").replace("+", "%20")
            val raw = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/catalog/$type/top/search=$encoded.json")
            val metas = JSONObject(raw).optJSONArray("metas") ?: return null
            val targetAlpha = normalizeAlphaNum(cleanTitle)
            var bestId: String? = null
            var bestScore = -1
            val cleanYear = year?.trim()?.take(4)

            for (i in 0 until minOf(metas.length(), 8)) {
                val m = metas.optJSONObject(i) ?: continue
                val imdb = m.optString("imdb_id", "").ifBlank { m.optString("id", "") }.trim()
                if (!imdb.startsWith("tt")) continue
                val candName = m.optString("name", "").trim()
                val candAlpha = normalizeAlphaNum(candName)
                if (candAlpha.isEmpty()) continue

                var score = when {
                    candAlpha == targetAlpha -> 50
                    candAlpha.contains(targetAlpha) || targetAlpha.contains(candAlpha) -> 25
                    else -> continue
                }

                val releaseText = "${m.optString("releaseInfo", "")} ${m.optString("year", "")}"
                if (!cleanYear.isNullOrBlank() && YEAR_4DIGIT_REGEX.matches(cleanYear)) {
                    if (releaseText.contains(cleanYear)) score += 20
                    else if (ANY_4DIGIT_REGEX.containsMatchIn(releaseText)) score -= 10
                }
                if (score > bestScore) {
                    bestScore = score
                    bestId = imdb
                }
            }
            if (bestScore >= 25) bestId else null
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun fetchCinemetaTrailers(
        imdbId: String?,
        isSeries: Boolean,
        movieTitle: String,
        year: String?
    ): List<TaggedTrailerCandidate> {
        return try {
            var targetImdb = imdbId?.takeIf { it.startsWith("tt") }
            if (targetImdb == null && movieTitle.isNotBlank()) {
                targetImdb = resolveImdbIdFromCinemeta(movieTitle, isSeries, year)
            }
            if (targetImdb == null) return emptyList()

            val type = if (isSeries) "series" else "movie"
            val encodedImdb = URLEncoder.encode(targetImdb, "UTF-8")
            val raw = MoviesNetworkClient.getString("$CINEMETA_BASE_URL/meta/$type/$encodedImdb.json")
            val meta = JSONObject(raw).optJSONObject("meta") ?: return emptyList()

            val baseName = meta.optString("name", movieTitle).ifBlank { movieTitle }
            val isTamilOriginalMeta = Regex("""\btamil\b""", RegexOption.IGNORE_CASE)
                .containsMatchIn(meta.optString("language", ""))

            val out = ArrayList<TaggedTrailerCandidate>()
            val seen = HashSet<String>()

            val streamArr = meta.optJSONArray("trailerStreams")
            if (streamArr != null) {
                for (i in 0 until streamArr.length()) {
                    val t = streamArr.optJSONObject(i) ?: continue
                    val ytId = t.optString("ytId", "").trim()
                    if (ytId.isEmpty() || !seen.add(ytId)) continue
                    val rawLabel = t.optString("title", "").trim()
                    val formattedTitle = if (rawLabel.isEmpty() || rawLabel.equals(baseName, ignoreCase = true)) {
                        "$baseName — Official Trailer${if (i > 0) " #${i + 1}" else ""}"
                    } else {
                        rawLabel
                    }
                    val isTa = isTamilOriginalMeta || isTamilPreferredTrailer(formattedTitle)
                    buildTrailerItem(
                        ytId = ytId,
                        title = formattedTitle,
                        duration = null,
                        explicitType = "Trailer",
                        isTamilTagged = isTa
                    )?.let { item ->
                        out.add(TaggedTrailerCandidate(item, isTa))
                    }
                }
            }

            val trailerArr = meta.optJSONArray("trailers")
            if (trailerArr != null) {
                for (i in 0 until trailerArr.length()) {
                    val t = trailerArr.optJSONObject(i) ?: continue
                    val source = t.optString("source", "").trim()
                    if (source.isEmpty() || !seen.add(source)) continue
                    val labelType = t.optString("type", "Trailer").ifBlank { "Trailer" }
                    val formattedTitle = "$baseName — Official $labelType${if (i > 0) " #${i + 1}" else ""}"
                    val isTa = isTamilOriginalMeta || isTamilPreferredTrailer(formattedTitle)
                    buildTrailerItem(
                        ytId = source,
                        title = formattedTitle,
                        duration = null,
                        explicitType = classifyTrailerType(labelType),
                        isTamilTagged = isTa
                    )?.let { item ->
                        out.add(TaggedTrailerCandidate(item, isTa))
                    }
                }
            }

            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun extractTextFromYouTubeField(obj: JSONObject?): String {
        if (obj == null) return ""
        val simple = obj.optString("simpleText", "").trim()
        if (simple.isNotEmpty()) return simple
        val runs = obj.optJSONArray("runs") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until runs.length()) {
            sb.append(runs.optJSONObject(i)?.optString("text", "").orEmpty())
        }
        return sb.toString().trim()
    }

    private fun collectVideoRenderers(node: Any?, out: MutableList<ParsedVideoRenderer>) {
        if (out.size >= 25 || node == null) return
        when (node) {
            is JSONObject -> {
                val vr = node.optJSONObject("videoRenderer")
                if (vr != null) {
                    val vid = vr.optString("videoId", "").trim()
                    val title = extractTextFromYouTubeField(vr.optJSONObject("title"))
                    if (YOUTUBE_ID_REGEX.matches(vid) && title.isNotEmpty()) {
                        val dur = extractTextFromYouTubeField(vr.optJSONObject("lengthText"))
                            .ifBlank { null }
                        val channel = extractTextFromYouTubeField(vr.optJSONObject("ownerText"))
                            .ifBlank { extractTextFromYouTubeField(vr.optJSONObject("longBylineText")) }
                        var verified = false
                        val badges = vr.optJSONArray("ownerBadges")
                        if (badges != null) {
                            for (i in 0 until badges.length()) {
                                val style = badges.optJSONObject(i)
                                    ?.optJSONObject("metadataBadgeRenderer")
                                    ?.optString("style", "")
                                    .orEmpty()
                                if (style.contains("VERIFIED", ignoreCase = true) ||
                                    style.contains("OFFICIAL", ignoreCase = true)
                                ) {
                                    verified = true
                                    break
                                }
                            }
                        }
                        out.add(
                            ParsedVideoRenderer(
                                videoId = vid,
                                title = title,
                                durationText = dur,
                                channelName = channel,
                                isVerified = verified
                            )
                        )
                    }
                    return
                }
                val keys = node.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    collectVideoRenderers(node.opt(k), out)
                    if (out.size >= 25) break
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    collectVideoRenderers(node.opt(i), out)
                    if (out.size >= 25) break
                }
            }
        }
    }

    private fun extractYtInitialDataJson(html: String): JSONObject? {
        val marker = "var ytInitialData = "
        val altMarker = "ytInitialData\"]:"
        val startIdx = html.indexOf(marker).takeIf { it >= 0 }?.plus(marker.length)
            ?: run {
                val m = Regex("""ytInitialData\s*=\s*\{""").find(html) ?: return null
                m.range.last
            }
        var depth = 0
        var inString = false
        var escaped = false
        for (i in startIdx until minOf(html.length, startIdx + 900_000)) {
            val ch = html[i]
            if (escaped) {
                escaped = false
                continue
            }
            if (ch == '\\' && inString) {
                escaped = true
                continue
            }
            if (ch == '"') {
                inString = !inString
                continue
            }
            if (!inString) {
                if (ch == '{') depth++
                else if (ch == '}') {
                    depth--
                    if (depth == 0) {
                        val jsonStr = html.substring(startIdx, i + 1)
                        return runCatching { JSONObject(jsonStr) }.getOrNull()
                    }
                }
            }
        }
        return null
    }

    private suspend fun fetchYouTubeSearchRenderers(query: String): List<ParsedVideoRenderer> {
        val out = ArrayList<ParsedVideoRenderer>()

        // Primary: YouTube InnerTube WEB search endpoint
        try {
            val payload = JSONObject().apply {
                put(
                    "context",
                    JSONObject().apply {
                        put(
                            "client",
                            JSONObject().apply {
                                put("clientName", "WEB")
                                put("clientVersion", "2.20241126.01.00")
                                put("hl", "en")
                                put("gl", "IN")
                            }
                        )
                    }
                )
                put("query", query)
            }.toString()
            val rawJson = MoviesNetworkClient.postJson(YOUTUBE_INNERTUBE_SEARCH_URL, payload)
            if (rawJson.isNotBlank()) {
                collectVideoRenderers(JSONObject(rawJson), out)
                if (out.isNotEmpty()) return out
            }
        } catch (_: Exception) {
        }

        // Secondary: YouTube Search HTML ytInitialData extraction
        try {
            val encoded = URLEncoder.encode(query, "UTF-8")
            val html = MoviesNetworkClient.getString(
                url = "$YOUTUBE_WEB_SEARCH_URL$encoded",
                headers = mapOf(
                    "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Accept-Language" to "en-IN,en-US;q=0.9,ta;q=0.8"
                )
            )
            val initialData = extractYtInitialDataJson(html)
            if (initialData != null) {
                collectVideoRenderers(initialData, out)
            }
        } catch (_: Exception) {
        }

        return out
    }

    private suspend fun runYouTubeTrailerQuery(
        query: String,
        cleanTitle: String,
        isTamilQuery: Boolean,
        seen: MutableSet<String>,
        year: String?
    ): List<Pair<TaggedTrailerCandidate, Int>> {
        val renderers = fetchYouTubeSearchRenderers(query)
        val scored = ArrayList<Pair<TaggedTrailerCandidate, Int>>()
        for (v in renderers.take(18)) {
            if (seen.contains(v.videoId)) continue
            val durSec = parseDurationSeconds(v.durationText)
            if (!isStrictTrailerCandidate(
                    videoTitle = v.title,
                    cleanMovieTitle = cleanTitle,
                    channelName = v.channelName,
                    durationSec = durSec,
                    requireTamilOnly = isTamilQuery
                )
            ) {
                continue
            }

            val isTa = isTamilPreferredTrailer(v.title, v.channelName)
            val item = buildTrailerItem(
                ytId = v.videoId,
                title = v.title,
                duration = v.durationText,
                isTamilTagged = isTa
            ) ?: continue

            seen.add(v.videoId)
            val score = scoreTrailerCandidate(
                title = v.title,
                cleanMovieTitle = cleanTitle,
                isTamilQuery = isTamilQuery,
                year = year,
                channelName = v.channelName,
                isVerifiedChannel = v.isVerified
            )
            scored.add(TaggedTrailerCandidate(item, isTa) to score)
        }
        return scored
    }

    private suspend fun searchYouTubeTrailersFallback(
        cleanTitle: String,
        year: String?,
        isTamil: Boolean,
        isSeries: Boolean
    ): List<TaggedTrailerCandidate> {
        if (cleanTitle.isBlank()) return emptyList()
        val yearStr = year?.trim()?.take(4)?.takeIf { YEAR_4DIGIT_REGEX.matches(it) }.orEmpty()
        val seriesMarker = if (isSeries) "series" else ""
        val langMarker = if (isTamil) "tamil" else ""
        val seen = HashSet<String>()

        val primaryQuery = "$cleanTitle $yearStr $seriesMarker official trailer $langMarker"
            .replace(Regex("""\s+"""), " ")
            .trim()
        val scored = ArrayList(
            runYouTubeTrailerQuery(primaryQuery, cleanTitle, isTamil, seen, yearStr)
        )

        if (isTamil) {
            val tamilMatches = scored.count { it.first.isTamilTagged }
            if (tamilMatches < 2) {
                val teaserQuery = "$cleanTitle $yearStr $seriesMarker tamil trailer teaser"
                    .replace(Regex("""\s+"""), " ")
                    .trim()
                scored.addAll(runYouTubeTrailerQuery(teaserQuery, cleanTitle, true, seen, yearStr))
            }

            val hasAnyTamil = scored.any { it.first.isTamilTagged }
            if (!hasAnyTamil && scored.size < 2) {
                val generalQuery = "$cleanTitle $yearStr $seriesMarker official trailer"
                    .replace(Regex("""\s+"""), " ")
                    .trim()
                scored.addAll(runYouTubeTrailerQuery(generalQuery, cleanTitle, true, seen, yearStr))
            }
        } else if (scored.size < 2) {
            val teaserQuery = "$cleanTitle $yearStr teaser glimpse"
                .replace(Regex("""\s+"""), " ")
                .trim()
            scored.addAll(runYouTubeTrailerQuery(teaserQuery, cleanTitle, false, seen, yearStr))
        }

        scored.sortByDescending { it.second }
        return scored.take(6).map { it.first }
    }

    suspend fun resolveTrailersForMovie(
        movie: MovieCatalogItem,
        requireTamilOnly: Boolean = movie.hasTamilAudio
    ): List<MovieTrailerItem> = withContext(Dispatchers.IO) {
        val cleanTitle = cleanMovieTitleForTrailer(movie.name)
        val yearStr = movie.releaseYear?.trim()?.take(4)
        val isSeries = movie.isSeries
        val cacheKey = "${movie.imdbId ?: cleanTitle.lowercase(Locale.US)}_${yearStr.orEmpty()}_${if (isSeries) "s" else "m"}_${if (requireTamilOnly) "ta" else "all"}"

        val now = System.currentTimeMillis()
        trailerCache[cacheKey]?.takeIf { it.expiresAt > now }?.let {
            return@withContext it.trailers
        }

        val existing = inFlightJobs[cacheKey]
        if (existing != null && existing.isActive) {
            return@withContext existing.await()
        }

        coroutineScope {
            val job = async {
                val candidates = ArrayList<TaggedTrailerCandidate>()
                val seenYtIds = HashSet<String>()

                fun appendUnique(entries: List<TaggedTrailerCandidate>) {
                    for (entry in entries) {
                        if (seenYtIds.add(entry.item.ytId)) {
                            candidates.add(entry)
                        } else if (entry.isTamilTagged) {
                            candidates.firstOrNull { it.item.ytId == entry.item.ytId }?.let {
                                it.isTamilTagged = true
                            }
                        }
                    }
                }

                // Tier 1: Official Cinemeta metadata (zero key required)
                val cmTrailers = fetchCinemetaTrailers(
                    imdbId = movie.imdbId ?: movie.id.takeIf { it.startsWith("tt") },
                    isSeries = isSeries,
                    movieTitle = cleanTitle,
                    year = yearStr
                )
                appendUnique(cmTrailers)

                val tamilCountAfterOfficial = if (requireTamilOnly) {
                    candidates.count { it.isTamilTagged }
                } else {
                    candidates.size
                }

                // Tier 2: YouTube InnerTube + Web Search fallback with strict trailer-only & Tamil-only filters
                if (tamilCountAfterOfficial < 2) {
                    val ytFallback = searchYouTubeTrailersFallback(
                        cleanTitle = cleanTitle,
                        year = yearStr,
                        isTamil = requireTamilOnly,
                        isSeries = isSeries
                    )
                    appendUnique(ytFallback)
                }

                var finalCandidates: List<TaggedTrailerCandidate> = candidates
                if (requireTamilOnly) {
                    val tamilOnly = candidates.filter { it.isTamilTagged }
                    if (tamilOnly.isNotEmpty()) {
                        finalCandidates = tamilOnly
                    }
                }

                val rankMap = mapOf(
                    "Trailer" to 1,
                    "Promo" to 2,
                    "Teaser" to 3,
                    "Glimpse" to 4,
                    "Clip" to 5
                )
                val sorted = finalCandidates
                    .sortedBy { rankMap[it.item.type] ?: 9 }
                    .take(6)
                    .map { it.item.copy(isTamilTagged = it.isTamilTagged) }

                if (trailerCache.size > 500) trailerCache.clear()
                trailerCache[cacheKey] = CachedTrailerEntry(
                    trailers = sorted,
                    expiresAt = System.currentTimeMillis() + if (sorted.isNotEmpty()) TRAILER_CACHE_TTL_MS else EMPTY_CACHE_TTL_MS
                )
                sorted
            }
            inFlightJobs[cacheKey] = job
            try {
                job.await()
            } finally {
                inFlightJobs.remove(cacheKey, job)
            }
        }
    }
}
