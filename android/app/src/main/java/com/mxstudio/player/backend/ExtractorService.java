package com.mxstudio.player.backend;

import java.io.IOException;
import java.net.URI;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONObject;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;

public final class ExtractorService {

    public static final class DirectStreamSession {
        public final String token;
        public final String finalUrl;
        public final String referer;
        public final String userAgent;
        public final String cookie;
        public final String filename;
        public final boolean needsRemux;
        public final long createdAt;

        public DirectStreamSession(String token, String finalUrl, String referer, String userAgent, String cookie, String filename, boolean needsRemux) {
            this.token = token;
            this.finalUrl = finalUrl;
            this.referer = referer;
            this.userAgent = userAgent;
            this.cookie = cookie;
            this.filename = filename;
            this.needsRemux = needsRemux;
            this.createdAt = System.currentTimeMillis();
        }
    }

    private static final ConcurrentHashMap<String, DirectStreamSession> SESSIONS = new ConcurrentHashMap<>();
    private static final SecureRandom RNG = new SecureRandom();
    private static final Pattern VIDEO_URL_RE = Pattern.compile(
        "(https?://[^\"'\\s<>\\\\]+\\.(?:m3u8|mp4|mkv|webm|mpd)(?:\\?[^\"'\\s<>\\\\]*)?)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PIXELDRAIN_RE = Pattern.compile("pixeldrain\\.com/(?:u|api/file)/([A-Za-z0-9_-]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern GDRIVE_RE = Pattern.compile("drive\\.google\\.com/(?:file/d/|uc\\?[^#]*id=|open\\?id=)([A-Za-z0-9_-]{15,})", Pattern.CASE_INSENSITIVE);
    private static final Pattern YT_ID_RE = Pattern.compile("(?:youtube\\.com/watch\\?v=|youtu\\.be/|youtube\\.com/shorts/|youtube\\.com/embed/)([A-Za-z0-9_-]{11})", Pattern.CASE_INSENSITIVE);

    private ExtractorService() {}

    public static String registerSession(String finalUrl, String referer, String ua, String cookie, String filename, boolean needsRemux) {
        cleanupExpired();
        byte[] bytes = new byte[12];
        RNG.nextBytes(bytes);
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        String token = sb.toString();
        SESSIONS.put(token, new DirectStreamSession(token, finalUrl, referer, ua, cookie, filename, needsRemux));
        return token;
    }

    public static DirectStreamSession getSession(String token) {
        if (token == null) return null;
        return SESSIONS.get(token.trim().toLowerCase(Locale.US));
    }

    private static void cleanupExpired() {
        long cutoff = System.currentTimeMillis() - (6L * 3600L * 1000L);
        SESSIONS.entrySet().removeIf(e -> e.getValue().createdAt < cutoff);
    }

    public static JSONObject resolveDirectLink(String rawUrl, String initialReferer) {
        JSONObject out = new JSONObject();
        List<String> hops = new ArrayList<>();
        try {
            if (!NetClient.isPublicHttpUrl(rawUrl)) {
                out.put("ok", false);
                out.put("error", "Invalid or unsafe URL.");
                return out;
            }

            String currentUrl = rawUrl.trim();
            String currentReferer = initialReferer != null ? initialReferer.trim() : "";
            String finalUrl = null;
            String foundFilename = "";
            boolean usedGDrive = false;
            boolean needsRemux = false;

            for (int hop = 0; hop < 8; hop++) {
                hops.add(currentUrl);

                // Direct media URL shortcut
                if (isDirectMediaExtension(currentUrl)) {
                    finalUrl = currentUrl;
                    break;
                }

                // Pixeldrain shortcut
                Matcher pd = PIXELDRAIN_RE.matcher(currentUrl);
                if (pd.find()) {
                    finalUrl = "https://pixeldrain.com/api/file/" + pd.group(1) + "?download";
                    hops.add(finalUrl);
                    break;
                }

                // Google Drive direct download
                Matcher gd = GDRIVE_RE.matcher(currentUrl);
                if (gd.find()) {
                    usedGDrive = true;
                    String gdId = gd.group(1);
                    String ucUrl = "https://drive.usercontent.google.com/download?id=" + gdId + "&export=download&confirm=t";
                    finalUrl = ucUrl;
                    hops.add(ucUrl);
                    break;
                }

                Map<String, String> headers = new HashMap<>();
                if (!currentReferer.isEmpty()) headers.put("Referer", currentReferer);
                headers.put("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");

                try (Response resp = NetClient.executeStreamRequest(currentUrl, headers, false)) {
                    String respUrl = resp.request().url().toString();
                    String ct = resp.header("Content-Type", "").toLowerCase(Locale.US);
                    String disp = resp.header("Content-Disposition", "");

                    if (ct.startsWith("video/") || ct.startsWith("audio/")
                        || ct.contains("octet-stream") || ct.contains("mpegurl") || ct.contains("matroska")) {
                        finalUrl = respUrl;
                        foundFilename = extractFilenameFromDisposition(disp);
                        break;
                    }

                    String html = resp.body() != null ? resp.body().string() : "";
                    String next = extractNextHopFromHtml(html, respUrl);
                    if (next == null || next.equals(currentUrl) || hops.contains(next)) {
                        // Look for direct video regex inside scripts
                        Matcher vm = VIDEO_URL_RE.matcher(html);
                        if (vm.find()) {
                            finalUrl = vm.group(1).replace("\\/", "/");
                            break;
                        }
                        break;
                    }
                    currentReferer = respUrl;
                    currentUrl = next;
                }
            }

            if (finalUrl == null || !NetClient.isPublicHttpUrl(finalUrl)) {
                out.put("ok", false);
                out.put("usedGDrive", usedGDrive);
                out.put("needsRemux", false);
                out.put("hops", new JSONArray(hops));
                out.put("fallbackOpenUrl", rawUrl);
                out.put("error", "Could not extract a direct playable video URL from this host.");
                return out;
            }

            String lowerFinal = (finalUrl + " " + foundFilename).toLowerCase(Locale.US);
            needsRemux = lowerFinal.contains(".mkv") || lowerFinal.contains(".avi");

            String token = registerSession(
                finalUrl,
                currentReferer,
                NetClient.BROWSER_UA,
                "",
                foundFilename,
                needsRemux
            );

            out.put("ok", true);
            out.put("streamUrl", "/api/movies/direct-stream/" + token);
            out.put("token", token);
            if (!foundFilename.isEmpty()) out.put("filename", foundFilename);
            out.put("usedGDrive", usedGDrive);
            out.put("needsRemux", needsRemux);
            out.put("hops", new JSONArray(hops));
            return out;
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("usedGDrive", false);
                out.put("needsRemux", false);
                out.put("hops", new JSONArray(hops));
                out.put("error", e.getMessage() != null ? e.getMessage() : "Resolve failed");
            } catch (Exception ignored) {}
            return out;
        }
    }

    private static String extractNextHopFromHtml(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return null;
        // 1. Direct media matches in HTML/JS first
        Matcher vm = VIDEO_URL_RE.matcher(html);
        while (vm.find()) {
            String cand = vm.group(1).replace("\\/", "/");
            if (!cand.contains("favicon") && !cand.contains("sample")) {
                return cand;
            }
        }
        // 2. HTML <video> / <source> / download buttons
        try {
            Document doc = Jsoup.parse(html, baseUrl);
            for (Element el : doc.select("video[src], video source[src], a[href]")) {
                String attr = el.hasAttr("src") ? el.absUrl("src") : el.absUrl("href");
                if (attr == null || attr.isEmpty() || !attr.startsWith("http")) continue;
                String lower = attr.toLowerCase(Locale.US);
                String text = el.text().toLowerCase(Locale.US);
                if (isDirectMediaExtension(lower)
                    || lower.contains("pixeldrain.com/")
                    || lower.contains("drive.google.com/")
                    || lower.contains("hubcloud")
                    || lower.contains("gdflix")
                    || lower.contains("moviespage")
                    || lower.contains("downloadpage")
                    || lower.contains("fastbytes")
                    || lower.contains("onestream")
                    || text.contains("download")
                    || text.contains("watch online")
                    || text.contains("server 1")
                    || text.contains("fast server")) {
                    if (!lower.contains("t.me/") && !lower.contains("facebook.") && !lower.contains("twitter.")) {
                        return attr;
                    }
                }
            }
            // Meta refresh
            Element meta = doc.selectFirst("meta[http-equiv=refresh]");
            if (meta != null) {
                String content = meta.attr("content");
                int urlIdx = content.toLowerCase(Locale.US).indexOf("url=");
                if (urlIdx >= 0) {
                    String target = content.substring(urlIdx + 4).trim().replace("\"", "").replace("'", "");
                    if (target.startsWith("http")) return target;
                    try {
                        return URI.create(baseUrl).resolve(target).toString();
                    } catch (Exception ignored) {}
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static boolean isDirectMediaExtension(String url) {
        String lower = url.toLowerCase(Locale.US);
        int q = lower.indexOf('?');
        String path = q >= 0 ? lower.substring(0, q) : lower;
        return path.endsWith(".mp4") || path.endsWith(".m3u8") || path.endsWith(".mkv")
            || path.endsWith(".webm") || path.endsWith(".mp3") || path.endsWith(".flac")
            || path.endsWith(".m4a") || path.endsWith(".mpd")
            || lower.contains("pixeldrain.com/api/file/");
    }

    private static String extractFilenameFromDisposition(String disp) {
        if (disp == null || disp.isEmpty()) return "";
        Matcher m = Pattern.compile("filename=\"?([^\";\\r\\n]+)\"?", Pattern.CASE_INSENSITIVE).matcher(disp);
        return m.find() ? m.group(1).trim() : "";
    }

    public static JSONObject extractVideoUrl(String rawUrl) {
        JSONObject out = new JSONObject();
        try {
            if (!NetClient.isPublicHttpUrl(rawUrl)) {
                out.put("ok", false);
                out.put("error", "Enter a valid http(s) URL");
                return out;
            }
            String trimmed = rawUrl.trim();
            if (isDirectMediaExtension(trimmed)) {
                out.put("ok", true);
                out.put("streamUrl", trimmed);
                out.put("title", "Direct Stream");
                out.put("isHls", trimmed.toLowerCase(Locale.US).contains(".m3u8"));
                return out;
            }

            // YouTube fallback using Innertube Android API
            Matcher yt = YT_ID_RE.matcher(trimmed);
            if (yt.find()) {
                String ytId = yt.group(1);
                JSONObject ytRes = extractYouTubeStream(ytId);
                if (ytRes != null) return ytRes;
            }

            // Fallback webpage media scrape
            String html = NetClient.getText(trimmed, Collections.emptyMap(), 12_000);
            Document doc = Jsoup.parse(html, trimmed);
            String title = doc.title();
            Matcher vm = VIDEO_URL_RE.matcher(html);
            if (vm.find()) {
                String found = vm.group(1).replace("\\/", "/");
                out.put("ok", true);
                out.put("streamUrl", found);
                out.put("title", !title.isEmpty() ? title : "Extracted Stream");
                out.put("isHls", found.toLowerCase(Locale.US).contains(".m3u8"));
                return out;
            }

            out.put("ok", false);
            out.put("error", "No direct playable stream found on this page.");
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", e.getMessage() != null ? e.getMessage() : "Extraction failed");
            } catch (Exception ignored) {}
        }
        return out;
    }

    public static JSONObject extractYouTubeTrailerStream(String ytId) {
        JSONObject out = new JSONObject();
        try {
            if (ytId == null || !ytId.trim().matches("^[A-Za-z0-9_-]{11}$")) {
                out.put("ok", false);
                out.put("error", "Valid YouTube video ID is required.");
                return out;
            }
            String safeId = ytId.trim();
            JSONObject resolved = extractYouTubeStream(safeId);
            if (resolved != null && resolved.optBoolean("ok", false)) {
                resolved.put("ytId", safeId);
                if (!resolved.has("mimeType")) {
                    resolved.put("mimeType", resolved.optBoolean("isHls", false) ? "application/x-mpegURL" : "video/mp4");
                }
                return resolved;
            }
            out.put("ok", false);
            out.put("ytId", safeId);
        } catch (Exception ignored) {}
        return out;
    }

    private static JSONObject extractYouTubeStream(String ytId) {
        String[][] clients = new String[][] {
            { "ANDROID", "19.29.37", "com.google.android.youtube/19.29.37 (Linux; U; Android 14)", "34" },
            { "IOS", "19.29.1", "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)", "" }
        };
        for (String[] cSpec : clients) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("videoId", ytId);
                JSONObject ctx = new JSONObject();
                JSONObject client = new JSONObject();
                client.put("clientName", cSpec[0]);
                client.put("clientVersion", cSpec[1]);
                if (!cSpec[3].isEmpty()) {
                    client.put("androidSdkVersion", Integer.parseInt(cSpec[3]));
                }
                ctx.put("client", client);
                payload.put("context", ctx);

                String resp = NetClient.postJson(
                    "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                    payload.toString(),
                    Collections.singletonMap("User-Agent", cSpec[2]),
                    9_000
                );
                JSONObject json = new JSONObject(resp);
                JSONObject streaming = json.optJSONObject("streamingData");
                JSONObject details = json.optJSONObject("videoDetails");
                String title = details != null ? details.optString("title", "Trailer") : "Trailer";
                if (streaming != null) {
                    JSONArray formats = streaming.optJSONArray("formats");
                    if (formats != null && formats.length() > 0) {
                        String bestUrl = null;
                        int bestHeight = 0;
                        String bestMime = "video/mp4";
                        for (int i = 0; i < formats.length(); i++) {
                            JSONObject f = formats.optJSONObject(i);
                            if (f == null) continue;
                            String u = f.optString("url", "");
                            int h = f.optInt("height", 360);
                            if (!u.isEmpty() && h >= bestHeight) {
                                bestHeight = h;
                                bestUrl = u;
                                if (!f.optString("mimeType").isEmpty()) {
                                    bestMime = f.optString("mimeType");
                                }
                            }
                        }
                        if (bestUrl != null) {
                            JSONObject out = new JSONObject();
                            out.put("ok", true);
                            out.put("streamUrl", bestUrl);
                            out.put("title", title);
                            out.put("mimeType", bestMime);
                            out.put("isHls", false);
                            return out;
                        }
                    }
                    String hls = streaming.optString("hlsManifestUrl", "");
                    if (!hls.isEmpty()) {
                        JSONObject out = new JSONObject();
                        out.put("ok", true);
                        out.put("streamUrl", hls);
                        out.put("title", title);
                        out.put("mimeType", "application/x-mpegURL");
                        out.put("isHls", true);
                        return out;
                    }
                }
            } catch (Exception ignored) {}
        }
        return null;
    }
}
