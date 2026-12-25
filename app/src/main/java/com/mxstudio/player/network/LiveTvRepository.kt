package com.mxstudio.player.network

import android.content.Context
import com.mxstudio.player.model.LiveTvChannel
import com.mxstudio.player.model.LiveTvClearKey
import com.mxstudio.player.model.LiveTvPresets
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.regex.Pattern

object LiveTvRepository {

    private const val LIVE_TV_CACHE_FILE = "live_tv_channels_v2.json"
    private val TVG_ID_RE = Pattern.compile("tvg-id=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE)
    private val TVG_LOGO_RE = Pattern.compile("tvg-logo=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE)
    private val GROUP_TITLE_RE = Pattern.compile("group-title=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE)

    suspend fun getChannels(
        context: Context,
        rawPlaylistUrl: String,
        forceRefresh: Boolean
    ): Pair<List<LiveTvChannel>, Long> = withContext(Dispatchers.IO) {
        val requested = LiveTvPresets.normalizePlaylistUrl(
            rawPlaylistUrl.ifBlank { LiveTvPresets.MULTI_FHD_URL }
        )

        if (!forceRefresh) {
            readPresetCache(context, requested)?.let { return@withContext it }
        }

        val fetched = runCatching { fetchLivePresetOrUrl(requested) }.getOrNull()
        if (!fetched.isNullOrEmpty()) {
            val now = System.currentTimeMillis()
            writePresetCache(context, requested, fetched, now)
            return@withContext fetched to now
        }

        readPresetCache(context, requested)?.let { return@withContext it }
        readPresetCache(context, LiveTvPresets.MULTI_FHD_URL)?.let { return@withContext it }
        emptyList<LiveTvChannel>() to System.currentTimeMillis()
    }

    private suspend fun fetchLivePresetOrUrl(requestedUrl: String): List<LiveTvChannel> = coroutineScope {
        when (requestedUrl) {
            LiveTvPresets.GMAX_URL -> {
                val results = awaitAll(
                    async(Dispatchers.IO) { fetchAndParseJson("https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/Master.json", "Gmax") },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/FreeDish.m3u", "India", "Gmax · FreeDish", false) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://iptv-org.github.io/iptv/languages/tam.m3u", "Tamil", "iptv-org Tamil", false) }
                ).flatten()
                mergeChannels(results)
            }

            LiveTvPresets.MULTI_FHD_URL,
            LiveTvPresets.FHD_ONLY_URL,
            LiveTvPresets.AMAZEYOURSELF_URL,
            LiveTvPresets.REGIONAL_URL -> {
                val tamilFilter = requestedUrl == LiveTvPresets.MULTI_FHD_URL
                val tasks = mutableListOf(
                    async(Dispatchers.IO) { fetchAndParseM3u("https://iptv-org.github.io/iptv/languages/tam.m3u", "Tamil", "iptv-org Tamil", false) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u", "India", "Ashoka Digital", tamilFilter) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u", "India", "SmartPlay", tamilFilter) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u", "India", "LiveBox", tamilFilter) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u", "Tamil", "Madurai IPTV", false) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u", "Tamil", "Vinayaga OTT", false) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u", "Tamil", "Jayam OTT", false) },
                    async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u", "India", "PiShow OTT", tamilFilter) }
                )
                if (requestedUrl == LiveTvPresets.AMAZEYOURSELF_URL) {
                    tasks += async(Dispatchers.IO) { fetchAndParseM3u("https://iptv-org.github.io/iptv/countries/in.m3u", "India", "iptv-org India", false) }
                    tasks += async(Dispatchers.IO) { fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u", "India", "Samsung TV Plus", false) }
                }
                val merged = mergeChannels(tasks.awaitAll().flatten())
                if (requestedUrl == LiveTvPresets.FHD_ONLY_URL) filterHdChannels(merged) else merged
            }

            else -> {
                if (ConnectivityRepository.isPublicHttpUrl(requestedUrl)) {
                    if (requestedUrl.lowercase(Locale.US).endsWith(".json")) {
                        mergeChannels(fetchAndParseJson(requestedUrl, "Custom JSON"))
                    } else {
                        mergeChannels(fetchAndParseM3u(requestedUrl, "Tamil", "Custom M3U", false))
                    }
                } else {
                    emptyList()
                }
            }
        }
    }

    private fun fetchAndParseM3u(
        url: String,
        defaultLang: String,
        sourceLabel: String,
        tamilOnlyFilter: Boolean
    ): List<LiveTvChannel> {
        return runCatching {
            val text = ConnectivityRepository.getText(url, timeoutMs = 12_000)
            val parsed = parseM3uText(text, defaultLang, sourceLabel)
            if (!tamilOnlyFilter) return@runCatching parsed
            parsed.mapNotNull { ch ->
                val hay = "${ch.name} ${ch.group} ${ch.language}".lowercase(Locale.US)
                val isTamil = hay.contains("tamil") || hay.contains("sun ") || hay.contains("vijay") ||
                    hay.contains("zee tamil") || hay.contains("kalaignar") || hay.contains("jaya") ||
                    hay.contains("polimer") || hay.contains("puthiya") || hay.contains("thanthi") ||
                    hay.contains("news18 tamil") || hay.contains("madurai") || hay.contains("nellai") ||
                    hay.contains("ktv") || hay.contains("adithya") || hay.contains("isai")
                if (isTamil) ch.copy(language = "Tamil") else null
            }
        }.getOrDefault(emptyList())
    }

    private fun fetchAndParseJson(url: String, sourcePrefix: String): List<LiveTvChannel> {
        val out = mutableListOf<LiveTvChannel>()
        runCatching {
            val raw = ConnectivityRepository.getText(url, timeoutMs = 15_000).trim()
            val arr = if (raw.startsWith("[")) {
                JSONArray(raw)
            } else {
                val obj = JSONObject(raw)
                obj.optJSONArray("channels") ?: obj.optJSONArray("data") ?: obj.optJSONArray("list")
            } ?: return out

            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                val name = item.optString("name", item.optString("channel_name", item.optString("title", ""))).trim()
                val streamUrl = item.optString("streamUrl", item.optString("url", item.optString("link", ""))).trim()
                if (name.isEmpty() || !streamUrl.startsWith("http")) continue
                val kid = item.optString("kid", "")
                val key = item.optString("key", "")
                val clearKey = if (kid.isNotEmpty() && key.isNotEmpty()) LiveTvClearKey(kid, key) else null
                out.add(
                    LiveTvChannel(
                        id = "livetv-${Integer.toHexString((name + streamUrl).hashCode())}",
                        name = name,
                        streamUrl = streamUrl,
                        logoUrl = item.optString("logoUrl", item.optString("logo", "")).takeIf { it.isNotBlank() },
                        group = item.optString("group", item.optString("category", "General")).ifBlank { "General" },
                        quality = inferQuality("$name $streamUrl"),
                        language = item.optString("language", item.optString("lang", "India")).ifBlank { "India" },
                        clearKey = clearKey,
                        sourceLabel = sourcePrefix,
                        format = if (streamUrl.lowercase(Locale.US).contains(".mpd")) "dash" else "hls"
                    )
                )
            }
        }
        return out
    }

    private fun parseM3uText(text: String, defaultLang: String, sourceLabel: String): List<LiveTvChannel> {
        val out = mutableListOf<LiveTvChannel>()
        if (text.isBlank()) return out

        var curName: String? = null
        var curLogo = ""
        var curGroup = "General"
        var curTvgId = ""
        var curReferer = ""
        var curUa = ""
        var curCookie = ""
        var curCkKid = ""
        var curCkKey = ""

        for (rawLine in text.split(Regex("\\r?\\n"))) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            when {
                line.startsWith("#EXTINF:") -> {
                    curName = null
                    curLogo = ""
                    curGroup = "General"
                    curTvgId = ""
                    curReferer = ""
                    curUa = ""
                    curCookie = ""
                    curCkKid = ""
                    curCkKey = ""

                    TVG_ID_RE.matcher(line).let { if (it.find()) curTvgId = it.group(1).orEmpty() }
                    TVG_LOGO_RE.matcher(line).let { if (it.find()) curLogo = it.group(1).orEmpty() }
                    GROUP_TITLE_RE.matcher(line).let {
                        if (it.find() && !it.group(1).isNullOrBlank()) curGroup = it.group(1)!!.trim()
                    }
                    val comma = line.lastIndexOf(',')
                    if (comma in 0 until line.length - 1) {
                        curName = line.substring(comma + 1).trim()
                    }
                }

                line.startsWith("#EXTVLCOPT:") -> {
                    val opt = line.removePrefix("#EXTVLCOPT:").trim()
                    val eq = opt.indexOf('=')
                    if (eq > 0) {
                        val k = opt.substring(0, eq).lowercase(Locale.US)
                        val v = opt.substring(eq + 1).trim()
                        if (k == "http-referrer") curReferer = v
                        else if (k == "http-user-agent") curUa = v
                    }
                }

                line.startsWith("#KODIPROP:") -> {
                    val prop = line.removePrefix("#KODIPROP:").trim()
                    if (prop.startsWith("inputstream.adaptive.license_key=")) {
                        val valPart = prop.removePrefix("inputstream.adaptive.license_key=").trim()
                        val colon = valPart.indexOf(':')
                        if (colon > 0 && !valPart.startsWith("http")) {
                            curCkKid = valPart.substring(0, colon).trim()
                            curCkKey = valPart.substring(colon + 1).trim()
                        }
                    }
                }

                !line.startsWith("#") -> {
                    var streamUrl = line
                    var inlineRef = curReferer
                    var inlineUa = curUa
                    val pipe = line.indexOf('|')
                    if (pipe > 0) {
                        streamUrl = line.substring(0, pipe).trim()
                        val tail = line.substring(pipe + 1)
                        for (kv in tail.split('&')) {
                            val eq = kv.indexOf('=')
                            if (eq > 0) {
                                val pk = kv.substring(0, eq).trim().lowercase(Locale.US)
                                val pv = kv.substring(eq + 1).trim()
                                when (pk) {
                                    "referer", "referrer" -> inlineRef = pv
                                    "user-agent" -> inlineUa = pv
                                    "cookie" -> curCookie = pv
                                }
                            }
                        }
                    }
                    if (streamUrl.startsWith("http://") || streamUrl.startsWith("https://")) {
                        val chName = curName?.takeIf { it.isNotBlank() } ?: "Live Channel"
                        out.add(
                            LiveTvChannel(
                                id = "livetv-${Integer.toHexString((chName + streamUrl).hashCode())}",
                                name = chName,
                                streamUrl = streamUrl,
                                logoUrl = curLogo.takeIf { it.isNotBlank() },
                                group = curGroup,
                                quality = inferQuality("$chName $streamUrl"),
                                language = defaultLang,
                                referer = inlineRef.takeIf { it.isNotBlank() },
                                userAgent = inlineUa.takeIf { it.isNotBlank() },
                                cookie = curCookie.takeIf { it.isNotBlank() },
                                clearKey = if (curCkKid.isNotBlank() && curCkKey.isNotBlank()) LiveTvClearKey(curCkKid, curCkKey) else null,
                                sourceLabel = sourceLabel,
                                format = if (streamUrl.lowercase(Locale.US).contains(".mpd")) "dash" else "hls",
                                tvgId = curTvgId.takeIf { it.isNotBlank() }
                            )
                        )
                    }
                    curName = null
                }
            }
        }
        return out
    }

    private fun mergeChannels(all: List<LiveTvChannel>): List<LiveTvChannel> {
        val dedup = LinkedHashMap<String, LiveTvChannel>()
        for (ch in all) {
            val cleanName = ch.name.lowercase(Locale.US).replace(Regex("[^a-z0-9]"), "")
            val key = "$cleanName::${ch.streamUrl}"
            if (!dedup.containsKey(key)) dedup[key] = ch
        }
        return dedup.values.toList()
    }

    private fun filterHdChannels(input: List<LiveTvChannel>): List<LiveTvChannel> {
        val out = input.filter { ch ->
            val q = ch.quality.orEmpty().lowercase(Locale.US)
            q.contains("4k") || q.contains("1080") || q.contains("720") || q.contains("hd")
        }
        return out.ifEmpty { input }
    }

    private fun filterRegionalChannels(input: List<LiveTvChannel>): List<LiveTvChannel> {
        val out = input.filter { ch ->
            val hay = "${ch.sourceLabel} ${ch.name} ${ch.group}".lowercase(Locale.US)
            hay.contains("ashoka") || hay.contains("madurai") || hay.contains("vinayaga") ||
                hay.contains("jayam") || hay.contains("livebox") || hay.contains("nellai") ||
                hay.contains("regional") || hay.contains("tamil")
        }
        return out.ifEmpty { input }
    }

    private fun inferQuality(raw: String): String {
        val s = raw.lowercase(Locale.US)
        return when {
            s.contains("4k") || s.contains("2160") -> "4K"
            s.contains("1080") || s.contains("fhd") -> "1080p"
            s.contains("720") || s.contains("hd") -> "720p"
            else -> "HD"
        }
    }

    private fun readPresetCache(context: Context, requestedUrl: String): Pair<List<LiveTvChannel>, Long>? {
        runCatching {
            val cacheFile = File(File(context.filesDir, "mx_cache"), LIVE_TV_CACHE_FILE)
            if (cacheFile.exists()) {
                val map = JSONObject(cacheFile.readText())
                if (map.has(requestedUrl)) {
                    val entry = map.getJSONObject(requestedUrl)
                    val chArr = entry.optJSONArray("channels")
                    val list = parseChannelJsonArray(chArr)
                    if (list.isNotEmpty()) {
                        return list to entry.optLong("fetchedAt", System.currentTimeMillis())
                    }
                }
            }
        }

        return runCatching {
            val seedRaw = context.assets.open("seed/live-tv-channels.json").bufferedReader().use { it.readText() }
            val root = JSONObject(seedRaw)
            val entry = root.optJSONObject(requestedUrl) ?: root.optJSONObject(LiveTvPresets.MULTI_FHD_URL)
            val valObj = entry?.optJSONObject("value") ?: entry
            var list = parseChannelJsonArray(valObj?.optJSONArray("channels"))
            if (requestedUrl == LiveTvPresets.FHD_ONLY_URL) list = filterHdChannels(list)
            else if (requestedUrl == LiveTvPresets.REGIONAL_URL) list = filterRegionalChannels(list)
            if (list.isNotEmpty()) {
                list to (valObj?.optLong("fetchedAt") ?: System.currentTimeMillis())
            } else {
                null
            }
        }.getOrNull()
    }

    private fun writePresetCache(context: Context, requestedUrl: String, channels: List<LiveTvChannel>, fetchedAt: Long) {
        runCatching {
            val dir = File(context.filesDir, "mx_cache").apply { if (!exists()) mkdirs() }
            val file = File(dir, LIVE_TV_CACHE_FILE)
            val map = if (file.exists()) runCatching { JSONObject(file.readText()) }.getOrElse { JSONObject() } else JSONObject()
            val entry = JSONObject().apply {
                put("sourceUrl", requestedUrl)
                put("fetchedAt", fetchedAt)
                val arr = JSONArray()
                channels.forEach { ch ->
                    arr.put(JSONObject().apply {
                        put("id", ch.id)
                        put("name", ch.name)
                        put("streamUrl", ch.streamUrl)
                        ch.logoUrl?.let { put("logoUrl", it) }
                        put("group", ch.group)
                        ch.quality?.let { put("quality", it) }
                        put("language", ch.language)
                        ch.referer?.let { put("referer", it) }
                        ch.userAgent?.let { put("userAgent", it) }
                        ch.cookie?.let { put("cookie", it) }
                        ch.origin?.let { put("origin", it) }
                        ch.sourceLabel?.let { put("sourceLabel", it) }
                        put("format", ch.format)
                        ch.tvgId?.let { put("tvgId", it) }
                        ch.clearKey?.let { ck ->
                            put("clearKey", JSONObject().apply {
                                put("kid", ck.kid)
                                put("key", ck.key)
                            })
                        }
                    })
                }
                put("channels", arr)
            }
            map.put(requestedUrl, entry)
            file.writeText(map.toString())
        }
    }

    private fun parseChannelJsonArray(arr: JSONArray?): List<LiveTvChannel> {
        if (arr == null) return emptyList()
        val out = mutableListOf<LiveTvChannel>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val name = obj.optString("name", "").trim()
            val url = obj.optString("streamUrl", "").trim()
            if (name.isEmpty() || url.isEmpty()) continue
            val ckObj = obj.optJSONObject("clearKey")
            val ck = if (ckObj != null && !ckObj.optString("kid").isNullOrBlank()) {
                LiveTvClearKey(ckObj.optString("kid"), ckObj.optString("key"))
            } else {
                null
            }
            out.add(
                LiveTvChannel(
                    id = obj.optString("id").ifBlank { "livetv-${Integer.toHexString((name + url).hashCode())}" },
                    name = name,
                    streamUrl = url,
                    logoUrl = obj.optString("logoUrl", "").takeIf { it.isNotBlank() },
                    group = obj.optString("group", "General").ifBlank { "General" },
                    quality = obj.optString("quality", "HD").takeIf { it.isNotBlank() },
                    language = obj.optString("language", "Tamil").ifBlank { "Tamil" },
                    referer = obj.optString("referer", "").takeIf { it.isNotBlank() },
                    userAgent = obj.optString("userAgent", "").takeIf { it.isNotBlank() },
                    cookie = obj.optString("cookie", "").takeIf { it.isNotBlank() },
                    origin = obj.optString("origin", "").takeIf { it.isNotBlank() },
                    clearKey = ck,
                    sourceLabel = obj.optString("sourceLabel", "").takeIf { it.isNotBlank() },
                    format = obj.optString("format", "hls").ifBlank { "hls" },
                    tvgId = obj.optString("tvgId", "").takeIf { it.isNotBlank() }
                )
            )
        }
        return out
    }
}
