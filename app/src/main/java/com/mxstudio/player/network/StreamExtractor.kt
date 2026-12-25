package com.mxstudio.player.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.jsoup.Jsoup
import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Base64
import java.util.Locale
import java.util.regex.Pattern

data class ResolvedStreamResult(
    val ok: Boolean,
    val finalUrl: String? = null,
    val filename: String? = null,
    val sizeLabel: String? = null,
    val cookie: String? = null,
    val referer: String? = null,
    val usedGDrive: Boolean = false,
    val blockedByCaptcha: Boolean = false,
    val hops: List<String> = emptyList(),
    val fallbackOpenUrl: String? = null,
    val error: String? = null
)

object StreamExtractor {

    private val VIDEO_URL_RE = Pattern.compile(
        "(https?://[^\"'\\s<>\\\\]+\\.(?:m3u8|mp4|mkv|webm|mov|m4v|avi|ts|m2ts|mpd)(?:\\?[^\"'\\s<>\\\\]*)?)",
        Pattern.CASE_INSENSITIVE
    )
    private val VIDEO_EXT_RE = Pattern.compile(
        "\\.(?:mp4|mkv|webm|mov|m4v|avi|ts|m2ts|mp3|flac|m4a|m3u8|mpd)(?:[?#]|$)",
        Pattern.CASE_INSENSITIVE
    )
    private val PIXELDRAIN_RE = Pattern.compile("pixeldrain\\.(?:com|dev)/(?:u|api/file)/([A-Za-z0-9_-]{4,24})", Pattern.CASE_INSENSITIVE)
    private val GDRIVE_RE = Pattern.compile("(?:drive|docs)\\.google\\.com/(?:file/d/|uc\\?[^#]*id=|open\\?[^#]*id=)([A-Za-z0-9_-]{15,80})", Pattern.CASE_INSENSITIVE)
    private val YT_ID_RE = Pattern.compile("(?:youtube\\.com/watch\\?v=|youtu\\.be/|youtube\\.com/shorts/|youtube\\.com/embed/)([A-Za-z0-9_-]{11})", Pattern.CASE_INSENSITIVE)
    private val SIZE_RE = Pattern.compile("([\\d.]+\\s*(?:GB|MB|GiB|MiB))", Pattern.CASE_INSENSITIVE)

    private val KNOWN_DIRECT_HOSTS = listOf(
        "drive.google.com", "drive.usercontent.google.com", "docs.google.com",
        "pixeldrain.com", "pixeldrain.dev", "gofile.io", "buzzheavier.com",
        "archive.org", "mediafire.com", "dropbox.com", "dl.dropboxusercontent.com",
        "workers.dev", "r2.dev", "googleusercontent.com"
    )
    private val KNOWN_WRAPPER_HOSTS = listOf(
        "gdflix", "gdtot", "driveleech", "driveseed", "hubcloud", "filepress",
        "appdrive", "kolop", "sharer.pw", "filebee", "vcloud", "gdlink",
        "cyberloom", "stackmint", "inkvoyage", "messycloud", "juicybits",
        "ouo.io", "ouo.press", "gplinks", "shrinkme", "droplink", "tnlink",
        "rocklinks", "cuty.io", "streamtape", "dood", "filemoon", "mixdrop",
        "voe.sx", "send.cm", "krakenfiles", "downloadshr", "dlshr.php",
        "downloadkutty", "kuttyload", "moviespage", "downloadpage", "fastbytes", "onestream"
    )

    private class SimpleCookieJar {
        private val byHost = LinkedHashMap<String, MutableMap<String, String>>()

        private fun normalizeHost(urlOrHost: String?): String {
            if (urlOrHost.isNullOrBlank()) return ""
            return runCatching {
                URI.create(urlOrHost.trim().replace(" ", "%20")).host
            }.getOrNull()?.lowercase(Locale.US)?.trim('.') ?: urlOrHost.lowercase(Locale.US).trim('.')
        }

        fun ingest(headers: okhttp3.Headers, requestUrl: String) {
            val reqHost = normalizeHost(requestUrl)
            if (reqHost.isEmpty()) return
            for (raw in headers.values("Set-Cookie")) {
                val parts = raw.split(';')
                if (parts.isEmpty()) continue
                val first = parts[0].trim()
                val eq = first.indexOf('=')
                if (eq <= 0) continue
                val name = first.substring(0, eq).trim()
                val valPart = first.substring(eq + 1).trim()
                if (name.isEmpty()) continue

                var domainKey = reqHost
                for (i in 1 until parts.size) {
                    val attr = parts[i].trim()
                    if (attr.lowercase(Locale.US).startsWith("domain=")) {
                        val cand = attr.substring(7).trim().lowercase(Locale.US).trim('.')
                        if (cand.contains(".") && (reqHost == cand || reqHost.endsWith(".$cand"))) {
                            domainKey = cand
                        }
                    }
                }
                byHost.getOrPut(domainKey) { LinkedHashMap() }[name] = valPart
            }
        }

        fun toHeader(targetUrl: String): String {
            val targetHost = normalizeHost(targetUrl)
            if (targetHost.isEmpty()) return ""
            val matched = LinkedHashMap<String, String>()
            for ((domain, map) in byHost) {
                if (targetHost == domain || targetHost.endsWith(".$domain")) {
                    matched.putAll(map)
                }
            }
            return matched.entries.joinToString("; ") { "${it.key}=${it.value}" }
        }
    }

    private data class InterstitialStep(
        val nextUrl: String? = null,
        val postUrl: String? = null,
        val postBody: String? = null,
        val blockedByCaptcha: Boolean = false
    )

    suspend fun resolveDirectLink(rawUrl: String, initialReferer: String? = null): ResolvedStreamResult =
        withContext(Dispatchers.IO) {
            val hops = mutableListOf<String>()
            if (!ConnectivityRepository.isPublicHttpUrl(rawUrl)) {
                return@withContext ResolvedStreamResult(ok = false, error = "Invalid or unsafe URL.")
            }
            val jar = SimpleCookieJar()
            val visited = HashSet<String>()
            var currentUrl = rawUrl.trim().replace(" ", "%20")
            var currentReferer = if (!initialReferer.isNullOrBlank() && ConnectivityRepository.isPublicHttpUrl(initialReferer)) {
                initialReferer.trim().replace(" ", "%20")
            } else ""
            var pendingPostUrl: String? = null
            var pendingPostBody: String? = null
            var finalUrl: String? = null
            var foundFilename = ""
            var foundSizeLabel = ""
            var usedGDrive = false
            var blockedByCaptcha = false
            var retriesLeft = 2
            val deadline = System.currentTimeMillis() + 16_000L

            var hop = 0
            while (hop < 11) {
                hop++
                if (System.currentTimeMillis() > deadline) break
                if (!ConnectivityRepository.isPublicHttpUrl(currentUrl)) break

                val hostLabel = getHostLabel(currentUrl)
                if (hops.lastOrNull() != hostLabel) hops.add(hostLabel)

                if (pendingPostUrl == null) {
                    val unwrapped = unwrapRedirectUrlParams(currentUrl)
                    if (unwrapped != null && ConnectivityRepository.isPublicHttpUrl(unwrapped) && !visited.contains("GET:$unwrapped")) {
                        visited.add("GET:$currentUrl")
                        currentReferer = currentUrl
                        currentUrl = unwrapped
                        continue
                    }
                }

                val pd = PIXELDRAIN_RE.matcher(currentUrl)
                if (pd.find() && !currentUrl.contains("/api/file/")) {
                    currentReferer = currentUrl
                    currentUrl = "https://pixeldrain.com/api/file/${pd.group(1)}?download"
                    if ("Pixeldrain Direct" !in hops) hops.add("Pixeldrain Direct")
                    continue
                }

                val gd = GDRIVE_RE.matcher(currentUrl)
                if (gd.find()) {
                    usedGDrive = true
                    if (!currentUrl.contains("drive.usercontent.google.com") && !currentUrl.contains("confirm=")) {
                        currentReferer = currentUrl
                        currentUrl = "https://drive.usercontent.google.com/download?id=${encodeQuery(gd.group(1).orEmpty())}&export=download&confirm=t"
                    }
                }

                val activeTarget = pendingPostUrl ?: currentUrl
                val visitKey = if (pendingPostUrl != null) "POST:$pendingPostUrl:${pendingPostBody.orEmpty()}" else "GET:$currentUrl"
                if (!visited.add(visitKey)) break

                val headers = LinkedHashMap<String, String>()
                if (currentReferer.isNotEmpty()) headers["Referer"] = currentReferer
                val cookieHdr = jar.toHeader(activeTarget)
                if (cookieHdr.isNotEmpty()) headers["Cookie"] = cookieHdr

                val reqMethod = if (pendingPostUrl != null) "POST" else "GET"
                val reqBody = pendingPostBody
                val prevPostUrl = pendingPostUrl
                val prevPostBody = pendingPostBody
                pendingPostUrl = null
                pendingPostBody = null

                val remainingMs = (deadline - System.currentTimeMillis()).coerceIn(2000L, 9000L).toInt()
                try {
                    ConnectivityRepository.executeManualRequest(reqMethod, activeTarget, headers, reqBody, remainingMs).use { resp ->
                        jar.ingest(resp.headers, activeTarget)
                        val code = resp.code
                        if (code in 300..399) {
                            val loc = resp.header("Location")?.trim()
                            if (loc.isNullOrEmpty()) return@withContext ResolvedStreamResult(false, hops = hops, fallbackOpenUrl = currentUrl, error = "Broken redirect")
                            val nextRedirect = resolveRelativeUrl(activeTarget, loc)
                            if (nextRedirect == null || !ConnectivityRepository.isPublicHttpUrl(nextRedirect)) {
                                return@withContext ResolvedStreamResult(false, hops = hops, fallbackOpenUrl = currentUrl, error = "Unsafe redirect")
                            }
                            currentReferer = activeTarget
                            currentUrl = nextRedirect
                            return@use
                        }

                        val ct = resp.header("Content-Type").orEmpty()
                        val disp = resp.header("Content-Disposition").orEmpty()
                        val cl = resp.header("Content-Length")?.trim()?.toLongOrNull() ?: -1L

                        if (resp.isSuccessful && isBinaryMediaContentType(ct, disp, activeTarget)) {
                            finalUrl = activeTarget
                            val dispFile = extractFilenameFromDisposition(disp)
                            if (dispFile.isNotEmpty()) foundFilename = dispFile
                            if (foundSizeLabel.isEmpty() && cl > 0L) {
                                foundSizeLabel = if (cl >= 1024L * 1024L * 1024L) {
                                    String.format(Locale.US, "%.2f GB", cl / (1024.0 * 1024.0 * 1024.0))
                                } else {
                                    "${maxOf(1L, cl / (1024L * 1024L))} MB"
                                }
                            }
                            return@use
                        }

                        if (code in 500..503 && retriesLeft > 0 && (deadline - System.currentTimeMillis()) > 1500L) {
                            retriesLeft--
                            visited.remove(visitKey)
                            pendingPostUrl = prevPostUrl
                            pendingPostBody = prevPostBody
                            hop--
                            return@use
                        }

                        if (code >= 400) {
                            hop = 99
                            return@use
                        }

                        val html = resp.body?.string().orEmpty().take(750_000)
                        if (activeTarget.contains("drive.google.com") ||
                            activeTarget.contains("drive.usercontent.google.com") ||
                            activeTarget.contains("docs.google.com")
                        ) {
                            usedGDrive = true
                            val (dl, fn, sz) = parseGoogleDriveConfirmHtml(html, activeTarget)
                            if (fn.isNotEmpty()) foundFilename = fn
                            if (sz.isNotEmpty()) foundSizeLabel = sz
                            if (dl != null && !visited.contains("GET:$dl")) {
                                currentReferer = activeTarget
                                currentUrl = dl
                                if ("Google Drive Direct" !in hops) hops.add("Google Drive Direct")
                                return@use
                            }
                        }

                        val step = extractNextStep(html, activeTarget)
                        when {
                            step.nextUrl != null && step.nextUrl != activeTarget -> {
                                currentReferer = activeTarget
                                currentUrl = step.nextUrl
                            }
                            step.postUrl != null -> {
                                currentReferer = activeTarget
                                pendingPostUrl = step.postUrl
                                pendingPostBody = step.postBody.orEmpty()
                                currentUrl = step.postUrl
                            }
                            step.blockedByCaptcha -> {
                                blockedByCaptcha = true
                                hop = 99
                            }
                            else -> hop = 99
                        }
                    }
                } catch (_: IOException) {
                    if (retriesLeft > 0 && (deadline - System.currentTimeMillis()) > 1800L) {
                        retriesLeft--
                        visited.remove(visitKey)
                        pendingPostUrl = prevPostUrl
                        pendingPostBody = prevPostBody
                        hop--
                    } else {
                        break
                    }
                }
                if (finalUrl != null) break
            }

            val resolvedUrl = finalUrl?.trim()?.replace(" ", "%20")
            if (resolvedUrl.isNullOrBlank() || !ConnectivityRepository.isPublicHttpUrl(resolvedUrl)) {
                return@withContext ResolvedStreamResult(
                    ok = false,
                    usedGDrive = usedGDrive,
                    blockedByCaptcha = blockedByCaptcha,
                    hops = hops,
                    fallbackOpenUrl = currentUrl,
                    error = if (blockedByCaptcha) {
                        "Host requires human CAPTCHA verification. Try another stream link or open externally."
                    } else {
                        "Could not extract a direct playable video URL from this host."
                    }
                )
            }

            val cookie = jar.toHeader(resolvedUrl).takeIf { it.isNotEmpty() }
            ResolvedStreamResult(
                ok = true,
                finalUrl = resolvedUrl,
                filename = foundFilename.ifBlank { inferFilenameFromUrl(resolvedUrl) }.takeIf { it.isNotEmpty() },
                sizeLabel = foundSizeLabel.takeIf { it.isNotEmpty() },
                cookie = cookie,
                referer = currentReferer.takeIf { it.isNotEmpty() },
                usedGDrive = usedGDrive,
                hops = hops
            )
        }

    suspend fun extractWebOrYouTubeStream(rawUrl: String): Pair<String?, String?> = withContext(Dispatchers.IO) {
        val trimmed = rawUrl.trim()
        if (!ConnectivityRepository.isPublicHttpUrl(trimmed)) return@withContext null to null
        if (isDirectMediaExtension(trimmed)) return@withContext trimmed to "Direct Stream"

        val yt = YT_ID_RE.matcher(trimmed)
        if (yt.find()) {
            val ytId = yt.group(1)
            if (!ytId.isNullOrBlank()) {
                extractYouTubeTrailerStream(ytId)?.let { return@withContext it }
            }
        }

        runCatching {
            val html = ConnectivityRepository.getText(trimmed, timeoutMs = 12_000)
            val doc = Jsoup.parse(html, trimmed)
            val vm = VIDEO_URL_RE.matcher(html)
            if (vm.find()) {
                val found = vm.group(1)?.replace("\\/", "/")
                return@withContext found to doc.title().ifBlank { "Extracted Stream" }
            }
        }
        null to null
    }

    suspend fun extractYouTubeTrailerStream(ytId: String): Pair<String, String>? = withContext(Dispatchers.IO) {
        if (!Regex("^[A-Za-z0-9_-]{11}$").matches(ytId.trim())) return@withContext null
        val specs = listOf(
            arrayOf("ANDROID", "19.29.37", "com.google.android.youtube/19.29.37 (Linux; U; Android 14)", "34"),
            arrayOf("IOS", "19.29.1", "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)", "")
        )
        for (spec in specs) {
            runCatching {
                val payload = JSONObject().apply {
                    put("videoId", ytId.trim())
                    put("context", JSONObject().put("client", JSONObject().apply {
                        put("clientName", spec[0])
                        put("clientVersion", spec[1])
                        if (spec[3].isNotEmpty()) put("androidSdkVersion", spec[3].toInt())
                    }))
                }
                val resp = ConnectivityRepository.postJson(
                    "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                    payload.toString(),
                    mapOf("User-Agent" to spec[2]),
                    9000
                )
                val json = JSONObject(resp)
                val title = json.optJSONObject("videoDetails")?.optString("title", "Trailer") ?: "Trailer"
                val streaming = json.optJSONObject("streamingData") ?: return@runCatching
                val formats = streaming.optJSONArray("formats")
                if (formats != null) {
                    var bestUrl: String? = null
                    var bestHeight = 0
                    for (i in 0 until formats.length()) {
                        val f = formats.optJSONObject(i) ?: continue
                        val u = f.optString("url", "")
                        val h = f.optInt("height", 360)
                        if (u.isNotEmpty() && h >= bestHeight) {
                            bestHeight = h
                            bestUrl = u
                        }
                    }
                    if (!bestUrl.isNullOrBlank()) return@withContext bestUrl to title
                }
                val hls = streaming.optString("hlsManifestUrl", "")
                if (hls.isNotBlank()) return@withContext hls to title
            }
        }
        null
    }

    private fun parseGoogleDriveConfirmHtml(html: String, baseUrl: String): Triple<String?, String, String> {
        var downloadUrl: String? = null
        var filename = ""
        var sizeLabel = ""
        runCatching {
            val doc = Jsoup.parse(html, baseUrl)
            val nameSpan = doc.selectFirst(".uc-name-size")
            val rawName = doc.selectFirst(".uc-name-size a")?.text()?.trim() ?: nameSpan?.text()?.trim().orEmpty()
            if (rawName.isNotEmpty()) filename = rawName.replace(Regex("\\s*\\([^)]+\\)\\s*$"), "").trim()
            nameSpan?.text()?.trim()?.let { szTxt ->
                val sm = SIZE_RE.matcher(szTxt)
                if (sm.find()) sizeLabel = sm.group(1).orEmpty().uppercase(Locale.US)
            }
            val form = doc.selectFirst("#download-form") ?: doc.selectFirst("form[action*=download]")
            if (form != null) {
                val rawAction = form.attr("action").trim()
                val actionBase = if (rawAction.isNotEmpty()) resolveRelativeUrl(baseUrl, rawAction) else baseUrl
                if (actionBase != null && ConnectivityRepository.isPublicHttpUrl(actionBase)) {
                    val q = LinkedHashMap<String, String>()
                    for (inp in form.select("input[name]")) {
                        val n = inp.attr("name")
                        if (n.isNotEmpty()) q[n] = inp.attr("value")
                    }
                    q.putIfAbsent("confirm", "t")
                    q.putIfAbsent("export", "download")
                    val built = appendQueryParams(actionBase, q)
                    if (ConnectivityRepository.isPublicHttpUrl(built)) downloadUrl = built
                }
            }
            if (downloadUrl == null) {
                val anchor = doc.selectFirst("a#uc-download-link") ?: doc.selectFirst("a[href*=confirm=][href*=export=download]")
                val abs = anchor?.absUrl("href")?.takeIf { it.isNotEmpty() }
                    ?: anchor?.attr("href")?.let { resolveRelativeUrl("https://drive.google.com/", it) }
                if (abs != null && ConnectivityRepository.isPublicHttpUrl(abs)) {
                    downloadUrl = abs.replace(" ", "%20")
                }
            }
        }
        return Triple(downloadUrl, filename, sizeLabel)
    }

    private fun extractNextStep(html: String, baseUrl: String): InterstitialStep {
        if (html.isEmpty()) return InterstitialStep()
        runCatching {
            val doc = Jsoup.parse(html, baseUrl)
            doc.selectFirst("meta[http-equiv=refresh]")?.let { meta ->
                val m = Pattern.compile("url\\s*=\\s*['\"]?([^'\";\\s]+)", Pattern.CASE_INSENSITIVE).matcher(meta.attr("content"))
                if (m.find()) {
                    val cand = resolveRelativeUrl(baseUrl, m.group(1)?.trim().orEmpty())
                    if (cand != null && ConnectivityRepository.isPublicHttpUrl(cand)) {
                        return InterstitialStep(nextUrl = cand)
                    }
                }
            }

            for (media in doc.select("video[src], video source[src], iframe[src]")) {
                val src = media.absUrl("src")
                if (src.isNotEmpty() && ConnectivityRepository.isPublicHttpUrl(src) && src != baseUrl) {
                    val low = src.lowercase(Locale.US)
                    if (isDirectMediaExtension(low) || KNOWN_DIRECT_HOSTS.any { it in low } || KNOWN_WRAPPER_HOSTS.any { it in low }) {
                        return InterstitialStep(nextUrl = src.trim().replace(" ", "%20"))
                    }
                }
            }

            var bestUrl: String? = null
            var bestScore = 0
            for (el in doc.select("a[href], button[data-href], button[data-url], [data-link]")) {
                var raw = if (el.hasAttr("href")) el.absUrl("href") else ""
                if (raw.isEmpty() && el.hasAttr("href")) raw = resolveRelativeUrl(baseUrl, el.attr("href")).orEmpty()
                if (raw.isEmpty()) {
                    val d = el.attr("data-href").ifEmpty { el.attr("data-url").ifEmpty { el.attr("data-link") } }
                    if (d.isNotEmpty()) raw = resolveRelativeUrl(baseUrl, d.trim()).orEmpty()
                }
                if (raw.isEmpty() || raw.startsWith("#") || raw.lowercase(Locale.US).startsWith("javascript:")) continue
                val abs = raw.trim().replace(" ", "%20")
                if (!ConnectivityRepository.isPublicHttpUrl(abs) || abs == baseUrl) continue
                val lower = abs.lowercase(Locale.US)
                val txt = el.text().replace(Regex("\\s+"), " ").trim().lowercase(Locale.US)
                val cls = "${el.attr("class")} ${el.attr("id")}".lowercase(Locale.US)
                if (txt in setOf("copy", "qr", "close", "login", "back to home") ||
                    "t.me/" in lower || "facebook." in lower || "twitter." in lower || "instagram." in lower
                ) continue

                var score = 0
                if (VIDEO_EXT_RE.matcher(lower).find()) score += 900
                if (GDRIVE_RE.matcher(abs).find()) score += 850
                if (PIXELDRAIN_RE.matcher(abs).find()) score += 820
                if ("workers.dev" in lower || "r2.dev" in lower || "googleusercontent.com" in lower) score += 780
                if (KNOWN_DIRECT_HOSTS.any { it in lower }) score += 700
                if (KNOWN_WRAPPER_HOSTS.any { it in lower }) score += 500
                if (txt.contains("get link") || txt.contains("continue") || txt.contains("direct download") ||
                    txt.contains("direct link") || txt.contains("instant download") || txt.contains("download now") ||
                    txt.contains("click here") || txt == "download" || "download-btn" in cls || "download-button" in cls
                ) score += 420
                if (score >= 420 && score > bestScore) {
                    bestScore = score
                    bestUrl = abs
                }
            }
            if (bestUrl != null) return InterstitialStep(nextUrl = bestUrl)

            val unescaped = html.replace("\\/", "/")
            val jsPatterns = listOf(
                Pattern.compile("(?:window|top|self)?\\.?location(?:\\.href)?\\s*=\\s*[\"'](https?://[^\"']+)[\"']", Pattern.CASE_INSENSITIVE),
                Pattern.compile("location\\.(?:replace|assign)\\(\\s*[\"'](https?://[^\"']+)[\"']\\s*\\)", Pattern.CASE_INSENSITIVE),
                Pattern.compile("(?:var|let|const)\\s+(?:link|url|go_url|redirectUrl|finalUrl|targetUrl|downloadUrl|href)\\s*=\\s*[\"'](https?://[^\"']+)[\"']", Pattern.CASE_INSENSITIVE)
            )
            for (rx in jsPatterns) {
                val m = rx.matcher(unescaped)
                if (m.find()) {
                    val cand = m.group(1)?.trim()?.replace(" ", "%20").orEmpty()
                    if (ConnectivityRepository.isPublicHttpUrl(cand) && cand != baseUrl) {
                        return InterstitialStep(nextUrl = cand)
                    }
                }
            }
            val vm = VIDEO_URL_RE.matcher(unescaped)
            if (vm.find()) {
                val cand = vm.group(1)?.trim()?.replace(" ", "%20").orEmpty()
                if (!cand.lowercase(Locale.US).contains("favicon") && ConnectivityRepository.isPublicHttpUrl(cand)) {
                    return InterstitialStep(nextUrl = cand)
                }
            }

            for (form in doc.select("form")) {
                val rawAction = form.attr("action").trim()
                val actionUrl = if (rawAction.isEmpty()) baseUrl else resolveRelativeUrl(baseUrl, rawAction)
                if (actionUrl == null || !ConnectivityRepository.isPublicHttpUrl(actionUrl)) continue
                val method = if (form.attr("method").equals("POST", true)) "POST" else "GET"
                val params = LinkedHashMap<String, String>()
                for (inp in form.select("input[name]")) {
                    val n = inp.attr("name")
                    if (n.isNotEmpty()) params[n] = inp.attr("value")
                }
                if (params.isNotEmpty()) {
                    if (method == "GET") {
                        val finalGet = appendQueryParams(actionUrl, params)
                        if (ConnectivityRepository.isPublicHttpUrl(finalGet) && finalGet != baseUrl) {
                            return InterstitialStep(nextUrl = finalGet)
                        }
                    } else {
                        return InterstitialStep(postUrl = actionUrl, postBody = buildFormEncoded(params))
                    }
                }
            }

            val lowHtml = html.lowercase(Locale.US)
            val blocked = "g-recaptcha" in lowHtml || "cf-turnstile" in lowHtml || "h-captcha" in lowHtml || "verify you are human" in lowHtml
            if (blocked) return InterstitialStep(blockedByCaptcha = true)
        }
        return InterstitialStep()
    }

    private fun unwrapRedirectUrlParams(rawUrl: String): String? {
        runCatching {
            val uri = URI.create(rawUrl.trim().replace(" ", "%20"))
            val query = uri.rawQuery
            val keys = listOf("url", "link", "u", "go", "target", "dest", "destination", "redirect", "redirect_to", "r", "next", "to", "out", "data", "token")
            if (!query.isNullOrEmpty()) {
                val map = LinkedHashMap<String, String>()
                for (pair in query.split('&')) {
                    val eq = pair.indexOf('=')
                    if (eq > 0) {
                        val k = URLDecoder.decode(pair.substring(0, eq), "UTF-8").lowercase(Locale.US)
                        val v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8").trim()
                        map[k] = v
                    }
                }
                for (key in keys) {
                    val v = map[key] ?: continue
                    if ((v.startsWith("http://") || v.startsWith("https://")) && ConnectivityRepository.isPublicHttpUrl(v)) {
                        return v.replace(" ", "%20")
                    }
                    tryDecodeBase64Url(v)?.let { return it }
                }
            }
        }
        return null
    }

    private fun tryDecodeBase64Url(raw: String): String? {
        val t = raw.trim()
        if (t.length !in 12..4096 || !Regex("^[A-Za-z0-9+/_=-]+$").matches(t)) return null
        return runCatching {
            var padded = t.replace('-', '+').replace('_', '/')
            while (padded.length % 4 != 0) padded += "="
            val str = String(Base64.getDecoder().decode(padded), StandardCharsets.UTF_8).trim()
            if ((str.startsWith("http://") || str.startsWith("https://")) && ConnectivityRepository.isPublicHttpUrl(str)) {
                str.replace(" ", "%20")
            } else null
        }.getOrNull()
    }

    private fun isBinaryMediaContentType(ct: String, disp: String, url: String): Boolean {
        val ctL = ct.lowercase(Locale.US)
        val cdL = disp.lowercase(Locale.US)
        return ctL.startsWith("video/") || ctL.startsWith("audio/") ||
            "x-matroska" in ctL || "mpegurl" in ctL || "dash+xml" in ctL ||
            ("application/octet-stream" in ctL && "text/" !in ctL) ||
            ("attachment" in cdL && "text/html" !in ctL) ||
            (VIDEO_EXT_RE.matcher(url).find() && "text/html" !in ctL && "xhtml" !in ctL)
    }

    private fun isDirectMediaExtension(url: String): Boolean {
        val path = url.lowercase(Locale.US).substringBefore('?')
        return path.endsWith(".mp4") || path.endsWith(".m3u8") || path.endsWith(".mkv") ||
            path.endsWith(".webm") || path.endsWith(".mp3") || path.endsWith(".flac") ||
            path.endsWith(".m4a") || path.endsWith(".mpd") || "pixeldrain.com/api/file/" in url.lowercase(Locale.US)
    }

    private fun getHostLabel(url: String): String =
        runCatching { URI.create(url).host?.replaceFirst(Regex("(?i)^www\\."), "") }.getOrNull() ?: "link"

    private fun resolveRelativeUrl(baseUrl: String, target: String): String? = runCatching {
        val clean = target.trim().replace(" ", "%20")
        if (clean.startsWith("http://") || clean.startsWith("https://")) clean
        else URI.create(baseUrl.trim().replace(" ", "%20")).resolve(clean).toString()
    }.getOrNull()

    private fun appendQueryParams(baseUrl: String, params: Map<String, String>): String {
        val sb = StringBuilder(baseUrl)
        var hasQ = '?' in baseUrl
        for ((k, v) in params) {
            sb.append(if (hasQ) '&' else '?')
            hasQ = true
            sb.append(encodeQuery(k)).append('=').append(encodeQuery(v))
        }
        return sb.toString()
    }

    private fun buildFormEncoded(params: Map<String, String>): String =
        params.entries.joinToString("&") { "${encodeQuery(it.key)}=${encodeQuery(it.value)}" }

    private fun encodeQuery(s: String): String = runCatching { URLEncoder.encode(s, "UTF-8") }.getOrDefault(s)

    private fun inferFilenameFromUrl(url: String): String = runCatching {
        val seg = URI.create(url).path?.substringAfterLast('/').orEmpty()
        val dec = URLDecoder.decode(seg, "UTF-8")
        if (VIDEO_EXT_RE.matcher(dec).find()) dec else ""
    }.getOrDefault("")

    private fun extractFilenameFromDisposition(disp: String): String {
        if (disp.isBlank()) return ""
        val m = Pattern.compile("filename\\s*=\\s*[\"']?([^\"';\\r\\n]+)[\"']?", Pattern.CASE_INSENSITIVE).matcher(disp)
        return if (m.find()) m.group(1)?.trim().orEmpty() else ""
    }
}
