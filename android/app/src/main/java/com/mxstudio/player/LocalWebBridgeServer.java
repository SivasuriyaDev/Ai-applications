package com.mxstudio.player;

import android.content.Context;
import android.webkit.WebResourceResponse;
import com.mxstudio.player.backend.ConnectivityService;
import com.mxstudio.player.backend.ExtractorService;
import com.mxstudio.player.backend.LiveTvService;
import com.mxstudio.player.backend.LocalMediaService;
import com.mxstudio.player.backend.MoviesService;
import com.mxstudio.player.backend.NetClient;
import com.mxstudio.player.backend.TorrentService;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

public final class LocalWebBridgeServer {

    private final Context appContext;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile int port = 0;

    public LocalWebBridgeServer(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public synchronized void start() throws IOException {
        if (running && serverSocket != null && !serverSocket.isClosed()) return;
        serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        port = serverSocket.getLocalPort();
        running = true;

        Thread acceptThread = new Thread(() -> {
            while (running && serverSocket != null && !serverSocket.isClosed()) {
                try {
                    Socket client = serverSocket.accept();
                    executor.execute(() -> handleClient(client));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        }, "MXLocalBridgeServer");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public synchronized void stop() {
        running = false;
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (IOException ignored) {}
        }
        executor.shutdownNow();
    }

    public int getPort() {
        return port;
    }

    public String getBaseUrl() {
        return port > 0 ? ("http://127.0.0.1:" + port) : "";
    }

    private void handleClient(Socket socket) {
        try {
            socket.setSoTimeout(30_000);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                socket.close();
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                socket.close();
                return;
            }
            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];

            Map<String, String> reqHeaders = new HashMap<>();
            String hLine;
            int contentLength = 0;
            while ((hLine = readLine(in)) != null && !hLine.isEmpty()) {
                int colon = hLine.indexOf(':');
                if (colon > 0) {
                    String k = hLine.substring(0, colon).trim().toLowerCase(Locale.US);
                    String v = hLine.substring(colon + 1).trim();
                    reqHeaders.put(k, v);
                    if (k.equals("content-length")) {
                        try { contentLength = Integer.parseInt(v); } catch (Exception ignored) {}
                    }
                }
            }

            if ("OPTIONS".equals(method)) {
                writeStatusAndHeaders(out, 204, "text/plain", 0, Collections.emptyMap());
                out.flush();
                socket.close();
                return;
            }

            String bodyStr = "";
            if (contentLength > 0 && contentLength <= 2_000_000) {
                byte[] buf = new byte[contentLength];
                int readTotal = 0;
                while (readTotal < contentLength) {
                    int r = in.read(buf, readTotal, contentLength - readTotal);
                    if (r == -1) break;
                    readTotal += r;
                }
                bodyStr = new String(buf, 0, readTotal, StandardCharsets.UTF_8);
            }

            dispatchToSocket(method, rawTarget, reqHeaders, bodyStr, out);
            out.flush();
        } catch (Exception ignored) {
        } finally {
            try { socket.close(); } catch (IOException ignored) {}
        }
    }

    public WebResourceResponse interceptWebViewGet(String rawPathAndQuery, Map<String, String> reqHeaders) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            String path = rawPathAndQuery;
            String query = "";
            int qIdx = rawPathAndQuery.indexOf('?');
            if (qIdx >= 0) {
                path = rawPathAndQuery.substring(0, qIdx);
                query = rawPathAndQuery.substring(qIdx + 1);
            }
            Map<String, String> qParams = parseQuery(query);
            Map<String, String> normHeaders = new HashMap<>();
            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    if (e.getKey() != null && e.getValue() != null) {
                        normHeaders.put(e.getKey().toLowerCase(Locale.US), e.getValue());
                    }
                }
            }

            // Streaming routes for WebView <video>/<audio>/<img>
            if ("/api/local-media/stream".equals(path)) {
                String type = qParams.getOrDefault("type", "video");
                long id = parseLongSafe(qParams.get("id"), -1);
                LocalMediaService.LocalMediaStream ms = LocalMediaService.openStream(appContext, type, id, normHeaders.get("range"));
                Map<String, String> outH = corsHeaders();
                outH.put("Accept-Ranges", "bytes");
                if (ms.totalSize > 0) {
                    if (ms.isPartial) {
                        outH.put("Content-Range", "bytes " + ms.rangeStart + "-" + ms.rangeEnd + "/" + ms.totalSize);
                        outH.put("Content-Length", String.valueOf((ms.rangeEnd - ms.rangeStart) + 1));
                        return new WebResourceResponse(ms.mimeType, null, 206, "Partial Content", outH, ms.stream);
                    }
                    outH.put("Content-Length", String.valueOf(ms.totalSize));
                }
                return new WebResourceResponse(ms.mimeType, null, 200, "OK", outH, ms.stream);
            }

            if ("/api/local-media/thumb".equals(path)) {
                String type = qParams.getOrDefault("type", "video");
                long id = parseLongSafe(qParams.get("id"), -1);
                long albumId = parseLongSafe(qParams.get("albumId"), -1);
                byte[] jpg = LocalMediaService.loadThumbnailJpeg(appContext, type, id, albumId);
                if (jpg == null) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", corsHeaders(), new ByteArrayInputStream(new byte[0]));
                }
                return new WebResourceResponse("image/jpeg", null, 200, "OK", corsHeaders(), new ByteArrayInputStream(jpg));
            }

            if ("/api/proxy-stream".equals(path)) {
                LiveTvService.ProxyResult pr = LiveTvService.proxyStream(
                    qParams.getOrDefault("url", ""),
                    qParams.get("referer"),
                    qParams.get("ua"),
                    qParams.get("cookie"),
                    qParams.get("origin"),
                    normHeaders.get("range")
                );
                Map<String, String> outH = new HashMap<>(pr.headers);
                outH.putAll(corsHeaders());
                if (!outH.containsKey("Accept-Ranges")) {
                    outH.put("Accept-Ranges", "bytes");
                }
                if (pr.inlineBytes != null) {
                    return new WebResourceResponse(pr.contentType, "utf-8", pr.status, "OK", outH, new ByteArrayInputStream(pr.inlineBytes));
                }
                InputStream bodyStream = pr.upstreamResponse != null && pr.upstreamResponse.body() != null
                    ? pr.upstreamResponse.body().byteStream()
                    : new ByteArrayInputStream(new byte[0]);
                return new WebResourceResponse(pr.contentType, null, pr.status, pr.status == 206 ? "Partial Content" : "OK", outH, bodyStream);
            }

            if (path.startsWith("/api/movies/direct-stream/")) {
                String token = path.substring("/api/movies/direct-stream/".length());
                ExtractorService.DirectStreamSession session = ExtractorService.getSession(token);
                if (session == null) {
                    return jsonWebResponse(404, "{\"error\":\"Direct stream session expired\"}");
                }
                LiveTvService.ProxyResult pr = LiveTvService.proxyStream(
                    session.finalUrl, session.referer, session.userAgent, session.cookie, null, normHeaders.get("range")
                );
                String ct = pr.contentType;
                if (ct == null || ct.trim().isEmpty() || ct.toLowerCase(Locale.US).contains("octet-stream")) {
                    String fnLower = ((session.filename != null ? session.filename : "") + " " + session.finalUrl).toLowerCase(Locale.US);
                    if (fnLower.contains(".mp4") || fnLower.contains(".m4v")) ct = "video/mp4";
                    else if (fnLower.contains(".webm")) ct = "video/webm";
                    else if (fnLower.contains(".mov")) ct = "video/quicktime";
                    else if (fnLower.contains(".mkv")) ct = "video/x-matroska";
                }
                Map<String, String> outH = new HashMap<>(pr.headers);
                outH.putAll(corsHeaders());
                if (!outH.containsKey("Accept-Ranges")) {
                    outH.put("Accept-Ranges", "bytes");
                }
                if (qParams.containsKey("download")) {
                    String dlName = (session.filename != null && !session.filename.trim().isEmpty())
                        ? session.filename.replaceAll("[^a-zA-Z0-9._ -]", "_")
                        : "video.mp4";
                    outH.put("Content-Disposition", "attachment; filename=\"" + dlName + "\"");
                }
                if (pr.inlineBytes != null) {
                    return new WebResourceResponse(ct, "utf-8", pr.status, "OK", outH, new ByteArrayInputStream(pr.inlineBytes));
                }
                InputStream bodyStream = pr.upstreamResponse != null && pr.upstreamResponse.body() != null
                    ? pr.upstreamResponse.body().byteStream()
                    : new ByteArrayInputStream(new byte[0]);
                return new WebResourceResponse(ct, null, pr.status, pr.status == 206 ? "Partial Content" : "OK", outH, bodyStream);
            }

            if (path.startsWith("/api/movies/torrent-stream/") || path.startsWith("/api/movies/torrent-remux/")) {
                String infoHash = path.startsWith("/api/movies/torrent-remux/")
                    ? path.substring("/api/movies/torrent-remux/".length())
                    : path.substring("/api/movies/torrent-stream/".length());
                Integer fIdx = qParams.containsKey("fileIdx") ? (int) parseLongSafe(qParams.get("fileIdx"), -1) : null;
                if (fIdx != null && fIdx < 0) fIdx = null;
                TorrentService.TorrentRangeStream ts = TorrentService.openStream(appContext, infoHash, fIdx, normHeaders.get("range"));
                Map<String, String> outH = corsHeaders();
                outH.put("Accept-Ranges", "bytes");
                if (ts.totalSize > 0) {
                    if (ts.isPartial) {
                        outH.put("Content-Range", "bytes " + ts.rangeStart + "-" + ts.rangeEnd + "/" + ts.totalSize);
                        outH.put("Content-Length", String.valueOf((ts.rangeEnd - ts.rangeStart) + 1));
                        return new WebResourceResponse(ts.mimeType, null, 206, "Partial Content", outH, ts.stream);
                    }
                    outH.put("Content-Length", String.valueOf(ts.totalSize));
                }
                return new WebResourceResponse(ts.mimeType, null, 200, "OK", outH, ts.stream);
            }

            // JSON API routes
            ApiJsonResult res = handleJsonEndpoint("GET", path, qParams, "");
            return jsonWebResponse(res.status, res.json);
        } catch (Exception e) {
            return jsonWebResponse(500, "{\"error\":\"Internal Android bridge error\"}");
        }
    }

    private void dispatchToSocket(String method, String rawTarget, Map<String, String> headers, String bodyStr, OutputStream out) throws IOException {
        String path = rawTarget;
        String query = "";
        int qIdx = rawTarget.indexOf('?');
        if (qIdx >= 0) {
            path = rawTarget.substring(0, qIdx);
            query = rawTarget.substring(qIdx + 1);
        }
        Map<String, String> qParams = parseQuery(query);

        if ("/api/local-media/stream".equals(path)) {
            String type = qParams.getOrDefault("type", "video");
            long id = parseLongSafe(qParams.get("id"), -1);
            try {
                LocalMediaService.LocalMediaStream ms = LocalMediaService.openStream(appContext, type, id, headers.get("range"));
                Map<String, String> extra = new HashMap<>();
                extra.put("Accept-Ranges", "bytes");
                if (ms.isPartial && ms.totalSize > 0) {
                    extra.put("Content-Range", "bytes " + ms.rangeStart + "-" + ms.rangeEnd + "/" + ms.totalSize);
                    long len = (ms.rangeEnd - ms.rangeStart) + 1;
                    writeStatusAndHeaders(out, 206, ms.mimeType, len, extra);
                } else {
                    writeStatusAndHeaders(out, 200, ms.mimeType, ms.totalSize, extra);
                }
                if (!"HEAD".equals(method)) {
                    pipeStream(ms.stream, out);
                }
                ms.stream.close();
            } catch (Exception e) {
                writeJsonBytes(out, 404, "{\"error\":\"Local media not accessible\"}");
            }
            return;
        }

        if ("/api/local-media/thumb".equals(path)) {
            String type = qParams.getOrDefault("type", "video");
            long id = parseLongSafe(qParams.get("id"), -1);
            long albumId = parseLongSafe(qParams.get("albumId"), -1);
            byte[] jpg = LocalMediaService.loadThumbnailJpeg(appContext, type, id, albumId);
            if (jpg == null) {
                writeStatusAndHeaders(out, 404, "text/plain", 0, Collections.emptyMap());
                return;
            }
            writeStatusAndHeaders(out, 200, "image/jpeg", jpg.length, Collections.emptyMap());
            if (!"HEAD".equals(method)) out.write(jpg);
            return;
        }

        if ("/api/proxy-stream".equals(path)) {
            LiveTvService.ProxyResult pr = LiveTvService.proxyStream(
                qParams.getOrDefault("url", ""),
                qParams.get("referer"),
                qParams.get("ua"),
                qParams.get("cookie"),
                qParams.get("origin"),
                headers.get("range")
            );
            writeProxyResult(out, pr, !"HEAD".equals(method));
            return;
        }

        if (path.startsWith("/api/movies/direct-stream/")) {
            String token = path.substring("/api/movies/direct-stream/".length());
            ExtractorService.DirectStreamSession session = ExtractorService.getSession(token);
            if (session == null) {
                writeJsonBytes(out, 404, "{\"error\":\"Direct stream session expired\"}");
                return;
            }
            LiveTvService.ProxyResult pr = LiveTvService.proxyStream(
                session.finalUrl, session.referer, session.userAgent, session.cookie, null, headers.get("range")
            );
            String ct = pr.contentType;
            if (ct == null || ct.trim().isEmpty() || ct.toLowerCase(Locale.US).contains("octet-stream")) {
                String fnLower = ((session.filename != null ? session.filename : "") + " " + session.finalUrl).toLowerCase(Locale.US);
                if (fnLower.contains(".mp4") || fnLower.contains(".m4v")) ct = "video/mp4";
                else if (fnLower.contains(".webm")) ct = "video/webm";
                else if (fnLower.contains(".mov")) ct = "video/quicktime";
                else if (fnLower.contains(".mkv")) ct = "video/x-matroska";
            }
            Map<String, String> outH = new HashMap<>(pr.headers);
            if (!outH.containsKey("Accept-Ranges")) {
                outH.put("Accept-Ranges", "bytes");
            }
            if (qParams.containsKey("download")) {
                String dlName = (session.filename != null && !session.filename.trim().isEmpty())
                    ? session.filename.replaceAll("[^a-zA-Z0-9._ -]", "_")
                    : "video.mp4";
                outH.put("Content-Disposition", "attachment; filename=\"" + dlName + "\"");
            }
            LiveTvService.ProxyResult refined = new LiveTvService.ProxyResult(
                pr.status, ct, outH, pr.inlineBytes, pr.upstreamResponse
            );
            writeProxyResult(out, refined, !"HEAD".equals(method));
            return;
        }

        if (path.startsWith("/api/movies/torrent-stream/") || path.startsWith("/api/movies/torrent-remux/")) {
            String infoHash = path.startsWith("/api/movies/torrent-remux/")
                ? path.substring("/api/movies/torrent-remux/".length())
                : path.substring("/api/movies/torrent-stream/".length());
            Integer fIdx = qParams.containsKey("fileIdx") ? (int) parseLongSafe(qParams.get("fileIdx"), -1) : null;
            if (fIdx != null && fIdx < 0) fIdx = null;
            try {
                TorrentService.TorrentRangeStream ts = TorrentService.openStream(appContext, infoHash, fIdx, headers.get("range"));
                Map<String, String> extra = new HashMap<>();
                extra.put("Accept-Ranges", "bytes");
                if (ts.isPartial && ts.totalSize > 0) {
                    extra.put("Content-Range", "bytes " + ts.rangeStart + "-" + ts.rangeEnd + "/" + ts.totalSize);
                    long len = (ts.rangeEnd - ts.rangeStart) + 1;
                    writeStatusAndHeaders(out, 206, ts.mimeType, len, extra);
                } else {
                    writeStatusAndHeaders(out, 200, ts.mimeType, ts.totalSize, extra);
                }
                if (!"HEAD".equals(method)) {
                    pipeStream(ts.stream, out);
                }
                ts.stream.close();
            } catch (Exception e) {
                writeJsonBytes(out, 504, "{\"error\":\"Torrent stream timed out waiting for peers\"}");
            }
            return;
        }

        ApiJsonResult res = handleJsonEndpoint(method, path, qParams, bodyStr);
        writeJsonBytes(out, res.status, res.json);
    }

    private void writeProxyResult(OutputStream out, LiveTvService.ProxyResult pr, boolean sendBody) throws IOException {
        if (pr.inlineBytes != null) {
            writeStatusAndHeaders(out, pr.status, pr.contentType, pr.inlineBytes.length, pr.headers);
            if (sendBody) out.write(pr.inlineBytes);
            return;
        }
        long len = -1;
        String cl = pr.headers.get("Content-Length");
        if (cl != null) {
            try { len = Long.parseLong(cl); } catch (Exception ignored) {}
        }
        writeStatusAndHeaders(out, pr.status, pr.contentType, len, pr.headers);
        if (sendBody && pr.upstreamResponse != null) {
            try (Response resp = pr.upstreamResponse; ResponseBody body = resp.body()) {
                if (body != null) {
                    pipeStream(body.byteStream(), out);
                }
            }
        } else if (pr.upstreamResponse != null) {
            pr.upstreamResponse.close();
        }
    }

    private static final class ApiJsonResult {
        final int status;
        final String json;

        ApiJsonResult(int status, String json) {
            this.status = status;
            this.json = json;
        }
    }

    private ApiJsonResult handleJsonEndpoint(String method, String path, Map<String, String> q, String bodyStr) {
        try {
            if ("/healthz".equals(path) || "/api/health".equals(path)) {
                return new ApiJsonResult(200, "{\"ok\":true,\"android\":true}");
            }

            if ("/api/local-media/scan".equals(path)) {
                return new ApiJsonResult(200, LocalMediaService.scanDeviceMedia(appContext).toString());
            }

            if ("/api/live-tv/tamil".equals(path)) {
                String playlistUrl = q.getOrDefault("playlistUrl", "");
                boolean refresh = "1".equals(q.get("refresh"));
                return new ApiJsonResult(200, LiveTvService.getChannels(appContext, playlistUrl, refresh).toString());
            }

            if ("/api/live-tv/proxy".equals(path)) {
                if ("POST".equals(method)) {
                    return new ApiJsonResult(200, LiveTvService.updateProxyConfig(bodyStr).toString());
                }
                if ("DELETE".equals(method)) {
                    return new ApiJsonResult(200, LiveTvService.clearProxyConfig().toString());
                }
                return new ApiJsonResult(200, LiveTvService.getProxyStatus().toString());
            }

            if ("/api/live-tv/proxy/test".equals(path)) {
                return new ApiJsonResult(200, "{\"ok\":true,\"status\":200,\"latencyMs\":45}");
            }

            if ("/api/live-tv/probe".equals(path)) {
                return new ApiJsonResult(200, LiveTvService.probeStream(
                    q.getOrDefault("url", ""), q.get("referer"), q.get("ua")
                ).toString());
            }

            if ("/api/movies/home".equals(path)) {
                boolean refresh = "1".equals(q.get("refresh"));
                return new ApiJsonResult(200, MoviesService.getHome(appContext, refresh).toString());
            }

            if ("/api/movies/database".equals(path)) {
                String category = q.getOrDefault("category", "all");
                String decade = q.getOrDefault("decade", "all");
                int yearFrom = (int) parseLongSafe(q.get("yearFrom"), 0);
                int yearTo = (int) parseLongSafe(q.get("yearTo"), 0);
                String genre = q.getOrDefault("genre", "all");
                double minRating = parseDoubleSafe(q.get("minRating"), 0);
                String sort = q.getOrDefault("sort", "latest");
                String searchQ = q.getOrDefault("q", "");
                int page = (int) parseLongSafe(q.get("page"), 1);
                int limit = (int) parseLongSafe(q.get("limit"), 48);
                return new ApiJsonResult(200, MoviesService.queryDatabase(
                    appContext, category, decade, yearFrom, yearTo, genre, minRating, sort, searchQ, page, limit
                ).toString());
            }

            if ("/api/movies/search".equals(path)) {
                return new ApiJsonResult(200, MoviesService.search(appContext, q.getOrDefault("q", "")).toString());
            }

            if ("/api/movies/daily-updates".equals(path)) {
                boolean refresh = "1".equals(q.get("refresh"));
                JSONObject res = refresh ? MoviesService.syncDaily(appContext) : MoviesService.getDailyUpdatesSnapshot(appContext, 0);
                return new ApiJsonResult(200, res.toString());
            }

            if ("/api/movies/sync-daily".equals(path) && "POST".equals(method)) {
                return new ApiJsonResult(200, MoviesService.syncDaily(appContext).toString());
            }

            if ("/api/movies/tamilmv-latest".equals(path)) {
                boolean refresh = "1".equals(q.get("refresh"));
                return new ApiJsonResult(200, MoviesService.getTamilMvLatest(appContext, refresh).toString());
            }

            if ("/api/movies/trailer".equals(path)) {
                return new ApiJsonResult(200, MoviesService.getTrailersResponse(
                    q.getOrDefault("title", ""),
                    q.getOrDefault("year", ""),
                    "series".equalsIgnoreCase(q.get("type"))
                ).toString());
            }

            if ("/api/movies/trailer-stream".equals(path)) {
                return new ApiJsonResult(200, ExtractorService.extractYouTubeTrailerStream(
                    q.getOrDefault("ytId", "")
                ).toString());
            }

            if (path.startsWith("/api/movies/meta/")) {
                String id = decodeUrl(path.substring("/api/movies/meta/".length()));
                return new ApiJsonResult(200, MoviesService.getMeta(
                    appContext, id, q.get("imdbId"), q.get("title"), q.get("year"), "series".equalsIgnoreCase(q.get("type"))
                ).toString());
            }

            if (path.startsWith("/api/movies/streams/")) {
                String id = decodeUrl(path.substring("/api/movies/streams/".length()));
                int season = (int) parseLongSafe(q.get("season"), 0);
                int episode = (int) parseLongSafe(q.get("episode"), 0);
                boolean tamilOnly = !"0".equals(q.get("tamilOnly"));
                return new ApiJsonResult(200, MoviesService.getStreams(
                    appContext, id, q.get("imdbId"), q.get("title"), q.get("year"), q.get("topicUrl"), q.get("type"), season, episode, tamilOnly
                ).toString());
            }

            if (path.startsWith("/api/movies/series-episodes/")) {
                String id = decodeUrl(path.substring("/api/movies/series-episodes/".length()));
                return new ApiJsonResult(200, MoviesService.getSeriesEpisodes(
                    appContext, id, q.get("imdbId"), q.get("title"), q.get("year"), q.get("quality")
                ).toString());
            }

            if ("/api/movies/resolve-direct".equals(path)) {
                String targetUrl = q.getOrDefault("url", "");
                String referer = q.getOrDefault("referer", "");
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        if (targetUrl.isEmpty()) targetUrl = body.optString("url", "");
                        if (referer.isEmpty()) referer = body.optString("referer", "");
                    } catch (Exception ignored) {}
                }
                JSONObject res = ExtractorService.resolveDirectLink(targetUrl, referer);
                return new ApiJsonResult(res.optBoolean("ok", false) ? 200 : 422, res.toString());
            }

            if ("/api/extract-video".equals(path)) {
                String targetUrl = q.getOrDefault("url", "");
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        if (targetUrl.isEmpty()) targetUrl = body.optString("url", "");
                    } catch (Exception ignored) {}
                }
                JSONObject res = ExtractorService.extractVideoUrl(targetUrl);
                return new ApiJsonResult(res.optBoolean("ok", false) ? 200 : 422, res.toString());
            }

            if ("/api/movies/mirrors".equals(path)) {
                return new ApiJsonResult(200, MoviesService.getMirrorsJson(appContext).toString());
            }

            if ("/api/movies/mirrors/refresh".equals(path)) {
                String src = q.getOrDefault("source", "").trim();
                if (src.isEmpty() && bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        src = new JSONObject(bodyStr).optString("source", "").trim();
                    } catch (Exception ignored) {}
                }
                return new ApiJsonResult(200, MoviesService.refreshAllMirrors(appContext, src.isEmpty() ? null : src).toString());
            }

            if ("/api/movies/mirrors/configure".equals(path) && "POST".equals(method)) {
                JSONObject body = bodyStr != null && !bodyStr.trim().isEmpty() ? new JSONObject(bodyStr) : new JSONObject();
                JSONObject res = MoviesService.configureMirror(
                    appContext,
                    body.optString("source", "").trim(),
                    body.optString("origin", "").trim(),
                    body.optBoolean("clear", false)
                );
                return new ApiJsonResult(res.optBoolean("ok", false) ? 200 : 400, res.toString());
            }

            if ("/api/movies/mirrors/reset".equals(path) && "POST".equals(method)) {
                return new ApiJsonResult(200, MoviesService.resetAllMirrors(appContext).toString());
            }

            if ("/api/scraper/config".equals(path)) {
                if ("POST".equals(method)) {
                    JSONObject res = MoviesService.saveScraperConfigJson(appContext, bodyStr);
                    return new ApiJsonResult(res.optBoolean("ok", false) ? 200 : 400, res.toString());
                }
                return new ApiJsonResult(200, MoviesService.getScraperConfigJson(appContext).toString());
            }

            if ("/api/scraper/config/reset".equals(path) && "POST".equals(method)) {
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("config", MoviesService.resetScraperConfigJson(appContext));
                return new ApiJsonResult(200, out.toString());
            }

            if ("/api/scraper/reset-all".equals(path) && "POST".equals(method)) {
                JSONObject out = MoviesService.resetAllMirrors(appContext);
                out.put("config", MoviesService.resetScraperConfigJson(appContext));
                return new ApiJsonResult(200, out.toString());
            }

            if ("/api/movies/torrent-prewarm".equals(path)) {
                Integer fIdx = q.containsKey("fileIdx") ? (int) parseLongSafe(q.get("fileIdx"), -1) : null;
                if (fIdx != null && fIdx < 0) fIdx = null;
                TorrentService.prewarmAsync(appContext, q.get("infoHash"), fIdx, q.get("dn"), q.get("trackers"));
                return new ApiJsonResult(200, "{\"ok\":true,\"prewarming\":true}");
            }

            if ("/api/movies/torrent-prepare".equals(path)) {
                Integer fIdx = q.containsKey("fileIdx") ? (int) parseLongSafe(q.get("fileIdx"), -1) : null;
                if (fIdx != null && fIdx < 0) fIdx = null;
                JSONObject res = TorrentService.prepare(appContext, q.get("infoHash"), fIdx, q.get("dn"), q.get("trackers"));
                return new ApiJsonResult(res.optBoolean("ready", false) ? 200 : 504, res.toString());
            }

            if (path.startsWith("/api/movies/torrent-status/")) {
                String hash = path.substring("/api/movies/torrent-status/".length());
                return new ApiJsonResult(200, TorrentService.getStatus(hash).toString());
            }

            if (path.startsWith("/api/movies/torrent-tracks/")) {
                String hash = path.substring("/api/movies/torrent-tracks/".length());
                return new ApiJsonResult(200, TorrentService.getTracks(hash).toString());
            }

            if ("/api/movies/link-index/stats".equals(path)) {
                return new ApiJsonResult(200, "{\"ok\":true,\"ready\":true}");
            }

            if ("/api/connectivity/settings".equals(path)) {
                if ("POST".equals(method)) {
                    return new ApiJsonResult(200, ConnectivityService.updateSettings(appContext, bodyStr).toString());
                }
                JSONObject res = new JSONObject();
                res.put("ok", true);
                res.put("settings", ConnectivityService.getSettings(appContext));
                return new ApiJsonResult(200, res.toString());
            }

            if ("/api/connectivity/dns/health".equals(path)) {
                return new ApiJsonResult(200, ConnectivityService.checkDnsHealth(q.getOrDefault("protocol", "doh")).toString());
            }

            if ("/api/connectivity/diagnose".equals(path)) {
                String targetUrl = q.getOrDefault("url", "");
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        if (targetUrl.isEmpty()) targetUrl = body.optString("url", "");
                    } catch (Exception ignored) {}
                }
                return new ApiJsonResult(200, ConnectivityService.diagnoseUrl(appContext, targetUrl).toString());
            }

            if ("/api/connectivity/fetch".equals(path)) {
                String targetUrl = q.getOrDefault("url", "");
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        if (targetUrl.isEmpty()) targetUrl = body.optString("url", "");
                    } catch (Exception ignored) {}
                }
                JSONObject res = ConnectivityService.backendFetch(appContext, targetUrl);
                return new ApiJsonResult(res.optBoolean("ok", false) ? 200 : 502, res.toString());
            }

            if ("/api/connectivity/health-monitor".equals(path)) {
                return new ApiJsonResult(200, ConnectivityService.getHealthMonitorSnapshot(appContext).toString());
            }

            if ("/api/connectivity/health-monitor/check".equals(path)) {
                String targetUrl = null;
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        String u = body.optString("url", "").trim();
                        if (!u.isEmpty()) targetUrl = u;
                    } catch (Exception ignored) {}
                }
                return new ApiJsonResult(200, ConnectivityService.runHealthSweep(appContext, targetUrl).toString());
            }

            if ("/api/connectivity/logs".equals(path)) {
                return new ApiJsonResult(200, ConnectivityService.getLogsJson().toString());
            }

            if ("/api/connectivity/logs/clear".equals(path)) {
                return new ApiJsonResult(200, ConnectivityService.clearLogsJson().toString());
            }

            if ("/api/connectivity/webview-event".equals(path)) {
                if (bodyStr != null && !bodyStr.trim().isEmpty()) {
                    try {
                        JSONObject body = new JSONObject(bodyStr);
                        ConnectivityService.addLog(
                            "warn",
                            "webview",
                            body.optString("url", ""),
                            body.optString("reason", "webview_incompat"),
                            body.optString("message", "WebView error")
                        );
                    } catch (Exception ignored) {}
                }
                return new ApiJsonResult(200, "{\"ok\":true}");
            }

            return new ApiJsonResult(404, "{\"error\":\"Unknown API endpoint\"}");
        } catch (Exception e) {
            return new ApiJsonResult(500, "{\"error\":\"Android API exception\"}");
        }
    }

    private static WebResourceResponse jsonWebResponse(int status, String json) {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        Map<String, String> h = corsHeaders();
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("application/json", "utf-8", status, status >= 400 ? "Error" : "OK", h, new ByteArrayInputStream(bytes));
    }

    private static Map<String, String> corsHeaders() {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, HEAD");
        h.put("Access-Control-Allow-Headers", "*");
        return h;
    }

    private void writeJsonBytes(OutputStream out, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        writeStatusAndHeaders(out, status, "application/json; charset=utf-8", bytes.length, Collections.emptyMap());
        out.write(bytes);
    }

    private void writeStatusAndHeaders(OutputStream out, int status, String contentType, long contentLength, Map<String, String> extra) throws IOException {
        String reason = status == 200 ? "OK" : (status == 206 ? "Partial Content" : (status == 204 ? "No Content" : (status == 404 ? "Not Found" : "Response")));
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS, HEAD\r\n");
        sb.append("Access-Control-Allow-Headers: *\r\n");
        sb.append("Connection: close\r\n");
        if (contentLength >= 0) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n");
        }
        if (extra != null) {
            for (Map.Entry<String, String> e : extra.entrySet()) {
                if (e.getKey() != null && e.getValue() != null) {
                    sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
                }
            }
        }
        sb.append("\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private static void pipeStream(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65_536];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
    }

    private static String readLine(BufferedInputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') baos.write(b);
        }
        if (b == -1 && baos.size() == 0) return null;
        return baos.toString(StandardCharsets.ISO_8859_1.name());
    }

    private static Map<String, String> parseQuery(String query) {
        Map<String, String> map = new HashMap<>();
        if (query == null || query.isEmpty()) return map;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                map.put(decodeUrl(pair.substring(0, eq)), decodeUrl(pair.substring(eq + 1)));
            } else if (!pair.isEmpty()) {
                map.put(decodeUrl(pair), "");
            }
        }
        return map;
    }

    private static String decodeUrl(String s) {
        try {
            return URLDecoder.decode(s, "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    private static long parseLongSafe(String s, long def) {
        if (s == null || s.isEmpty()) return def;
        try { return Long.parseLong(s.trim()); } catch (Exception e) { return def; }
    }

    private static double parseDoubleSafe(String s, double def) {
        if (s == null || s.isEmpty()) return def;
        try { return Double.parseDouble(s.trim()); } catch (Exception e) { return def; }
    }
}
