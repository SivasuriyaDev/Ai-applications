package com.mxstudio.app.backend

import android.content.Context
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URLEncoder
import java.util.Locale

class LiveTvService(private val context: Context) {

    private val cache = DiskCache(context)

    private val proxyCacheKey = "live_tv_proxy_config_v1"

    fun handleGetProxyConfig(res: LocalWebBridgeServer.HttpResponder) {
        val saved = cache.read(proxyCacheKey, 365L * 24 * 60 * 60_000L)
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
        val mode = saved?.optString("mode").orEmpty().ifBlank { "doh-1.1.1.1" }
        val hasCustomProxy = saved?.optString("upstreamProxy").orEmpty().isNotBlank()
        val json = JSONObject().apply {
            put("ok", true)
            put("enabled", true)
            put("mode", mode)
            put("hasCustomProxy", hasCustomProxy)
            put("label", if (hasCustomProxy) "Custom Proxy Configured ($mode)" else "Cloudflare 1.1.1.1 DoH Active")
        }
        res.sendJson(200, json.toString())
    }

    fun handleSaveProxyConfig(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = req.bodyJson()
        val rawMode = body.optString("mode", "doh-1.1.1.1").trim().lowercase(Locale.US)
        val safeMode = when (rawMode) {
            "off", "auto", "always", "doh-1.1.1.1" -> rawMode
            else -> "doh-1.1.1.1"
        }
        val rawProxy = body.optString("upstreamProxy").trim()
        if (rawProxy.isNotBlank() && !Regex("""^(?:https?|socks5h?)://""", RegexOption.IGNORE_CASE).containsMatchIn(rawProxy)) {
            res.sendJson(400, """{"ok":false,"error":"Proxy URL must start with http://, https://, or socks5://"}""")
            return
        }
        val saved = JSONObject().apply {
            put("mode", safeMode)
            put("upstreamProxy", rawProxy)
            put("updatedAt", System.currentTimeMillis())
        }
        cache.write(proxyCacheKey, saved.toString())
        handleGetProxyConfig(res)
    }

    fun handleDeleteProxyConfig(res: LocalWebBridgeServer.HttpResponder) {
        cache.write(proxyCacheKey, JSONObject().apply {
            put("mode", "doh-1.1.1.1")
            put("upstreamProxy", "")
            put("updatedAt", System.currentTimeMillis())
        }.toString())
        handleGetProxyConfig(res)
    }

    fun handleTestProxy(res: LocalWebBridgeServer.HttpResponder) {
        val start = System.currentTimeMillis()
        val ok = runCatching {
            val txt = NetClient.fetchJson("https://1.1.1.1/dns-query?name=one.one.one.one&type=A", timeoutMs = 4500L)
            txt.isNotBlank()
        }.getOrDefault(false)
        val latency = (System.currentTimeMillis() - start).coerceAtLeast(1L)
        res.sendJson(
            200,
            JSONObject().apply {
                put("ok", ok)
                put("latencyMs", latency)
                put("message", if (ok) "Cloudflare 1.1.1.1 DoH Connected (${latency}ms)" else "Using device system DNS")
            }.toString()
        )
    }

    fun handleGetTamilChannels(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val preset = req.queryParam("preset")?.trim().orEmpty().ifBlank { "default" }
        val forceRefresh = req.queryParam("refresh") == "1"
        val cacheKey = "livetv_$preset"
        if (!forceRefresh) {
            cache.read(cacheKey, 15 * 60_000L)?.let { cached ->
                res.sendJson(200, cached)
                return
            }
        }

        val channels = ArrayList<JSONObject>()
        val seenUrls = HashSet<String>()
        val urlsToFetch = when {
            preset.contains("gmax", true) -> listOf(
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/tamil.m3u",
                "https://iptv-org.github.io/iptv/languages/tam.m3u"
            )
            preset.contains("fhd", true) -> listOf(
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u",
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u",
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u",
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u"
            )
            else -> listOf(
                "https://iptv-org.github.io/iptv/languages/tam.m3u",
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u",
                "https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u"
            )
        }

        for (srcUrl in urlsToFetch) {
            val text = runCatching { NetClient.fetchText(srcUrl, timeoutMs = 8_000L, allowWebViewCfBypass = false) }.getOrNull()
            if (!text.isNullOrBlank()) {
                parseM3uChannels(text, srcUrl, preset.contains("fhd", true) || preset.contains("gmax", true), seenUrls, channels)
            }
            if (channels.size >= 180) break
        }

        if (channels.isEmpty()) {
            addFallbackTamilChannels(channels, seenUrls)
        }

        val arr = JSONArray()
        for (c in channels) arr.put(c)
        val responseJson = JSONObject().apply {
            put("channels", arr)
            put("count", channels.size)
            put("fetchedAt", System.currentTimeMillis())
            put("sourceUrl", urlsToFetch.firstOrNull().orEmpty())
            put("sourceSummary", if (channels.isNotEmpty()) "${channels.size} Tamil channels loaded" else "Offline fallback")
        }.toString()

        if (channels.isNotEmpty()) {
            cache.write(cacheKey, responseJson)
        }
        res.sendJson(200, responseJson)
    }

    private fun parseM3uChannels(
        text: String,
        sourceUrl: String,
        includeIndia: Boolean,
        seenUrls: HashSet<String>,
        out: ArrayList<JSONObject>
    ) {
        val lines = text.split('\n')
        var curName = ""
        var curLogo = ""
        var curGroup = "Tamil Live"
        var curReferer = ""
        var curUa = ""
        var curCookie = ""
        var clearKid = ""
        var clearKey = ""

        for (rawLine in lines) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#EXTINF", ignoreCase = true)) {
                curLogo = Regex("""tvg-logo="([^"]*)"""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.getOrNull(1).orEmpty()
                curGroup = Regex("""group-title="([^"]*)"""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.getOrNull(1).orEmpty().ifBlank { "Tamil Live" }
                curName = line.substringAfterLast(',').trim()
                curReferer = Regex("""http-referrer="([^"]*)"""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.getOrNull(1).orEmpty()
                curUa = Regex("""http-user-agent="([^"]*)"""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.getOrNull(1).orEmpty()
                clearKid = ""
                clearKey = ""
                curCookie = ""
            } else if (line.startsWith("#EXTVLCOPT:", ignoreCase = true)) {
                val opt = line.substringAfter(':')
                if (opt.startsWith("http-referrer=", true)) curReferer = opt.substringAfter('=').trim()
                if (opt.startsWith("http-user-agent=", true)) curUa = opt.substringAfter('=').trim()
            } else if (line.startsWith("#KODIPROP:inputstream.adaptive.license_key=", true)) {
                val lk = line.substringAfter('=').trim()
                if (lk.contains(':')) {
                    clearKid = lk.substringBefore(':').trim()
                    clearKey = lk.substringAfter(':').trim()
                }
            } else if (!line.startsWith("#")) {
                var streamUrl = line
                if (streamUrl.contains("|")) {
                    val tail = streamUrl.substringAfter('|')
                    streamUrl = streamUrl.substringBefore('|').trim()
                    for (seg in tail.split('&')) {
                        val k = seg.substringBefore('=').trim().lowercase(Locale.US)
                        val v = seg.substringAfter('=', "").trim()
                        if (k == "referer" || k == "referrer") curReferer = v
                        if (k == "user-agent") curUa = v
                        if (k == "cookie") curCookie = v
                    }
                }
                if (!NetClient.isSafePublicHttpUrl(streamUrl)) continue
                if (!seenUrls.add(streamUrl)) continue
                val combined = "$curName $curGroup".lowercase(Locale.US)
                if (!includeIndia && !combined.contains("tamil") && !sourceUrl.contains("tam.m3u") && !sourceUrl.contains("madurai") && !sourceUrl.contains("vinayaga")) {
                    continue
                }
                val isDash = streamUrl.contains(".mpd", true) || (clearKid.isNotEmpty() && clearKey.isNotEmpty())
                val item = JSONObject().apply {
                    put("id", "tv_${out.size + 1}_${streamUrl.hashCode().toUInt()}")
                    put("name", curName.ifBlank { "Live Channel ${out.size + 1}" })
                    put("streamUrl", streamUrl)
                    if (curLogo.isNotBlank()) put("logoUrl", curLogo)
                    put("group", curGroup)
                    put("language", "Tamil")
                    put("format", if (isDash) "dash" else "hls")
                    put("quality", if (streamUrl.contains("1080") || combined.contains("fhd") || combined.contains("hd")) "HD" else "SD")
                    if (curReferer.isNotBlank()) put("referer", curReferer)
                    if (curUa.isNotBlank()) put("userAgent", curUa)
                    if (curCookie.isNotBlank()) put("cookie", curCookie)
                    if (clearKid.isNotBlank() && clearKey.isNotBlank()) {
                        put("clearKey", JSONObject().put("kid", clearKid).put("key", clearKey))
                    }
                }
                out.add(item)
                if (out.size >= 220) return
            }
        }
    }

    private fun addFallbackTamilChannels(out: ArrayList<JSONObject>, seen: HashSet<String>) {
        val seeds = listOf(
            Triple("Puthiya Thalaimurai", "News", "https://ptlive.puthiyathalaimurai.com/live/ptlive/index.m3u8"),
            Triple("Polimer News", "News", "https://yuppmedtaorire.akamaized.net/v1/master/611d79b11b77e2f571934fd80ca1413453772ac7/polimernews/index.m3u8"),
            Triple("Sun News", "News", "https://yuppmedtaorire.akamaized.net/v1/master/611d79b11b77e2f571934fd80ca1413453772ac7/sunnews/index.m3u8")
        )
        for ((idx, t) in seeds.withIndex()) {
            if (seen.add(t.third)) {
                out.add(
                    JSONObject().apply {
                        put("id", "fallback_tv_$idx")
                        put("name", t.first)
                        put("streamUrl", t.third)
                        put("group", t.second)
                        put("language", "Tamil")
                        put("format", "hls")
                        put("quality", "HD")
                    }
                )
            }
        }
    }

    fun handleProbe(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawUrl = req.queryParam("url").orEmpty().trim()
        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendJson(400, """{"ok":false,"error":"Invalid stream URL"}""")
            return
        }
        val referer = SafePathUtils.sanitizeHeaderValue(req.queryParam("referer"))
        val ua = SafePathUtils.sanitizeHeaderValue(req.queryParam("ua"))
        val cookie = SafePathUtils.sanitizeHeaderValue(req.queryParam("cookie"))
        val origin = SafePathUtils.sanitizeHeaderValue(req.queryParam("origin"))

        try {
            NetClient.openCall(rawUrl, referer, ua, cookie, origin, timeoutMs = 6_000L).use { resp ->
                val finalUrl = resp.request.url.toString()
                val ct = (resp.header("Content-Type") ?: "").lowercase(Locale.US)
                if (!resp.isSuccessful) {
                    res.sendJson(200, JSONObject().put("ok", false).put("status", resp.code).put("finalUrl", finalUrl).toString())
                    return
                }
                val headBytes = ByteArray(512)
                val stream = resp.body?.byteStream()
                val readLen = stream?.read(headBytes) ?: 0
                val sample = if (readLen > 0) String(headBytes, 0, readLen, Charsets.UTF_8).trimStart('\uFEFF', ' ', '\t', '\r', '\n') else ""
                if (sample.startsWith("<!doctype", true) || sample.startsWith("<html", true)) {
                    res.sendJson(200, JSONObject().put("ok", false).put("status", 415).put("finalUrl", finalUrl).toString())
                    return
                }
                val format = when {
                    ct.contains("mpegurl") || finalUrl.contains(".m3u8", true) || sample.startsWith("#EXTM3U") -> "hls"
                    ct.contains("dash+xml") || finalUrl.contains(".mpd", true) || sample.contains("<MPD", true) -> "dash"
                    ct.contains("video/mp4") || ct.contains("video/webm") -> "native"
                    else -> "remux"
                }
                res.sendJson(
                    200,
                    JSONObject().put("ok", true).put("format", format).put("finalUrl", finalUrl).put("contentType", ct).toString()
                )
            }
        } catch (e: Throwable) {
            res.sendJson(200, JSONObject().put("ok", false).put("status", 502).put("error", e.message ?: "Probe failed").toString())
        }
    }

    fun handleProxyStream(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val rawUrl = req.queryParam("url").orEmpty().trim()
        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendText(400, "text/plain", "Invalid URL")
            return
        }
        val referer = SafePathUtils.sanitizeHeaderValue(req.queryParam("referer"))
        val ua = SafePathUtils.sanitizeHeaderValue(req.queryParam("ua"))
        val cookie = SafePathUtils.sanitizeHeaderValue(req.queryParam("cookie"))
        val origin = SafePathUtils.sanitizeHeaderValue(req.queryParam("origin"))
        val range = req.header("range")

        try {
            NetClient.openCall(rawUrl, referer, ua, cookie, origin, range, timeoutMs = 15_000L).use { resp ->
                val finalUrl = resp.request.url.toString()
                val ct = (resp.header("Content-Type") ?: "application/octet-stream").lowercase(Locale.US)
                if (ct.contains("text/html") || ct.contains("javascript")) {
                    res.sendText(415, "text/plain", "Blocked active MIME")
                    return
                }
                val isHls = ct.contains("mpegurl") || finalUrl.contains(".m3u8", true)
                val isDash = ct.contains("dash+xml") || finalUrl.contains(".mpd", true)

                if (isHls) {
                    val bodyTxt = resp.body?.string().orEmpty()
                    val rewritten = rewriteHls(bodyTxt, finalUrl, referer, ua, cookie, origin)
                    res.sendText(resp.code, "application/vnd.apple.mpegurl; charset=utf-8", rewritten, noStore = true)
                    return
                }
                if (isDash) {
                    val bodyTxt = resp.body?.string().orEmpty()
                    res.sendText(resp.code, "application/dash+xml; charset=utf-8", bodyTxt, noStore = true)
                    return
                }

                val extra = HashMap<String, String>()
                resp.header("Content-Range")?.let { extra["Content-Range"] = it }
                resp.header("Accept-Ranges")?.let { extra["Accept-Ranges"] = it }
                val len = resp.body?.contentLength() ?: -1L
                val inp = resp.body?.byteStream()
                if (inp == null) {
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
            res.sendText(502, "text/plain", "Proxy stream failed")
        }
    }

    fun handleLiveRemux(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        handleProxyStream(req, res)
    }

    fun handleVideoRemux(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        handleProxyStream(req, res)
    }

    private fun rewriteHls(
        manifest: String,
        baseUrl: String,
        referer: String?,
        ua: String?,
        cookie: String?,
        origin: String?
    ): String {
        val baseUri = runCatching { URI(baseUrl) }.getOrNull()
        val lines = manifest.split('\n')
        val out = StringBuilder(manifest.length + 256)
        for (raw in lines) {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) {
                out.append('\n')
                continue
            }
            if (trimmed.startsWith("#")) {
                val uriAttr = Regex("""URI="([^"]+)"""").replace(trimmed) { mr ->
                    val resolved = resolveRelUrl(baseUri, mr.groupValues[1])
                    if (NetClient.isSafePublicHttpUrl(resolved)) {
                        """URI="${buildProxyHref(resolved, referer, ua, cookie, origin)}""""
                    } else {
                        mr.value
                    }
                }
                out.append(uriAttr).append('\n')
            } else {
                val resolved = resolveRelUrl(baseUri, trimmed)
                if (NetClient.isSafePublicHttpUrl(resolved)) {
                    out.append(buildProxyHref(resolved, referer, ua, cookie, origin)).append('\n')
                } else {
                    out.append(trimmed).append('\n')
                }
            }
        }
        return out.toString()
    }

    private fun resolveRelUrl(base: URI?, raw: String): String {
        val t = raw.trim()
        if (t.startsWith("http://", true) || t.startsWith("https://", true)) return t
        return try {
            base?.resolve(t)?.toString() ?: t
        } catch (_: Throwable) {
            t
        }
    }

    private fun buildProxyHref(
        targetUrl: String,
        referer: String?,
        ua: String?,
        cookie: String?,
        origin: String?
    ): String {
        return buildString {
            append("/api/proxy-stream?url=").append(URLEncoder.encode(targetUrl, "UTF-8"))
            if (!referer.isNullOrBlank()) append("&referer=").append(URLEncoder.encode(referer, "UTF-8"))
            if (!ua.isNullOrBlank()) append("&ua=").append(URLEncoder.encode(ua, "UTF-8"))
            if (!cookie.isNullOrBlank()) append("&cookie=").append(URLEncoder.encode(cookie, "UTF-8"))
            if (!origin.isNullOrBlank()) append("&origin=").append(URLEncoder.encode(origin, "UTF-8"))
        }
    }
}
