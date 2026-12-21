package com.mxstudio.app.backend

import android.content.Context
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.Locale

class ExtractorService(
    private val context: Context,
    private val moviesService: MoviesService
) {

    fun handleExtractVideo(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = req.bodyJson()
        val rawInput = body.optString("input", "").trim()
        val cookieHeader = SafePathUtils.sanitizeHeaderValue(body.optString("cookieHeader", ""))
        val authHeader = SafePathUtils.sanitizeHeaderValue(body.optString("authHeader", ""))

        val targetUrl = extractUrlFromInput(rawInput)
        if (targetUrl.isNullOrBlank() || !NetClient.isSafePublicHttpUrl(targetUrl)) {
            res.sendJson(400, """{"error":"Enter a valid http(s) video link, webpage URL, or iframe embed code."}""")
            return
        }

        val ytId = extractYoutubeId(targetUrl)
        if (ytId != null) {
            val ytResult = moviesService.extractYoutubePlayable(ytId)
            val streamsArr = JSONArray()
            if (ytResult != null) {
                streamsArr.put(JSONObject().apply {
                    put("id", "yt-stream-1")
                    put("url", ytResult.first)
                    put("title", ytResult.second)
                    put("formatLabel", "MP4")
                    put("kind", "video")
                    put("qualityLabel", "720p")
                    put("isDirectDownload", true)
                })
            }
            res.sendJson(
                200,
                JSONObject().apply {
                    put("sourceUrl", targetUrl)
                    put("pageTitle", ytResult?.second ?: "YouTube Video ($ytId)")
                    put("embedUrls", JSONArray().put("https://www.youtube.com/embed/$ytId"))
                    put("streams", streamsArr)
                }.toString()
            )
            return
        }

        try {
            val extra = HashMap<String, String>()
            if (!cookieHeader.isNullOrBlank()) extra["Cookie"] = cookieHeader
            if (!authHeader.isNullOrBlank()) extra["Authorization"] = authHeader
            val html = NetClient.fetchText(targetUrl, referer = targetUrl, extraHeaders = extra, timeoutMs = 12_000L, context = context)
            val pageTitle = Regex("""<title[^>]*>([^<]+)</title>""", RegexOption.IGNORE_CASE)
                .find(html)?.groupValues?.getOrNull(1)?.trim().orEmpty().ifBlank { "Extracted Video" }

            val foundUrls = LinkedHashSet<String>()
            val mediaRx = Regex("""https?://[^\s"'<>\\]+\.(?:mp4|m4v|mkv|webm|m3u8|mpd|mp3|m4a)(?:\?[^\s"'<>\\]*)?""", RegexOption.IGNORE_CASE)
            for (m in mediaRx.findAll(html)) {
                val u = m.value.replace("&amp;", "&")
                if (NetClient.isSafePublicHttpUrl(u)) foundUrls.add(u)
            }
            val streams = JSONArray()
            var idx = 1
            for (u in foundUrls) {
                val lower = u.lowercase(Locale.US)
                val isAudio = lower.contains(".mp3") || lower.contains(".m4a")
                streams.put(JSONObject().apply {
                    put("id", "stream-${idx++}")
                    put("url", u)
                    put("title", pageTitle)
                    put("formatLabel", when {
                        lower.contains(".m3u8") -> "HLS"
                        lower.contains(".mpd") -> "DASH"
                        lower.contains(".mkv") -> "MKV"
                        isAudio -> "AUDIO"
                        else -> "MP4"
                    })
                    put("kind", if (isAudio) "audio" else "video")
                    put("qualityLabel", inferQuality(u))
                    put("referer", targetUrl)
                    put("isDirectDownload", !lower.contains(".m3u8") && !lower.contains(".mpd"))
                })
                if (streams.length() >= 15) break
            }
            res.sendJson(
                200,
                JSONObject().apply {
                    put("sourceUrl", targetUrl)
                    put("pageTitle", pageTitle)
                    put("embedUrls", JSONArray())
                    put("streams", streams)
                }.toString()
            )
        } catch (e: Throwable) {
            res.sendJson(502, JSONObject().put("error", e.message ?: "Extraction failed").toString())
        }
    }

    fun handleDownloadVideo(req: LocalWebBridgeServer.HttpRequest, res: LocalWebBridgeServer.HttpResponder) {
        val body = if (req.method == "POST") req.bodyJson() else JSONObject()
        val rawUrl = (body.optString("url").ifBlank { req.queryParam("url").orEmpty() }).trim()
        val rawTitle = body.optString("title").ifBlank { req.queryParam("title").orEmpty() }.ifBlank { "mx_studio_video" }
        val referer = SafePathUtils.sanitizeHeaderValue(body.optString("referer").ifBlank { req.queryParam("referer") })
        val cookie = SafePathUtils.sanitizeHeaderValue(body.optString("cookieHeader"))
        if (!NetClient.isSafePublicHttpUrl(rawUrl)) {
            res.sendJson(400, """{"error":"Invalid media download URL"}""")
            return
        }

        val filename = SafePathUtils.sanitizeDownloadFilename(rawTitle, "mx_studio_video")
        try {
            NetClient.openCall(rawUrl, referer = referer, cookie = cookie, rangeHeader = req.header("range"), timeoutMs = 20_000L).use { resp ->
                val ct = resp.header("Content-Type") ?: "application/octet-stream"
                val extra = HashMap<String, String>()
                extra["Content-Disposition"] = """attachment; filename="$filename""""
                extra["X-Content-Type-Options"] = "nosniff"
                resp.header("Content-Range")?.let { extra["Content-Range"] = it }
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
        } catch (e: Throwable) {
            res.sendJson(502, JSONObject().put("error", e.message ?: "Download failed").toString())
        }
    }

    private fun extractUrlFromInput(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        if (trimmed.startsWith("<iframe", true)) {
            val m = Regex("""src=["']([^"']+)["']""", RegexOption.IGNORE_CASE).find(trimmed)
            return m?.groupValues?.getOrNull(1)?.trim()
        }
        return trimmed.split(Regex("""\s+""")).firstOrNull {
            it.startsWith("http://", true) || it.startsWith("https://", true)
        }
    }

    private fun extractYoutubeId(rawUrl: String): String? {
        return try {
            val u = URI(rawUrl)
            val host = u.host.orEmpty().lowercase(Locale.US)
            when {
                host == "youtu.be" -> u.path.trim('/').takeIf { it.length == 11 }
                host.contains("youtube.com") -> {
                    val v = Regex("""(?:[?&]v=|/shorts/|/embed/)([A-Za-z0-9_-]{11})""").find(rawUrl)?.groupValues?.getOrNull(1)
                    v
                }
                else -> null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun inferQuality(url: String): String {
        val m = Regex("""(2160p|4k|1080p|720p|480p|360p)""", RegexOption.IGNORE_CASE).find(url)
        return m?.groupValues?.getOrNull(1)?.uppercase(Locale.US) ?: "HD"
    }
}
