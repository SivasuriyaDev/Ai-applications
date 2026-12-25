package com.mxstudio.player.backend;

import java.io.IOException;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONObject;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;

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
        "(https?://[^\"'\\s<>\\\\]+\\.(?:m3u8|mp4|mkv|webm|mov|m4v|avi|ts|m2ts|mpd)(?:\\?[^\"'\\s<>\\\\]*)?)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern VIDEO_EXT_RE = Pattern.compile(
        "\\.(?:mp4|mkv|webm|mov|m4v|avi|ts|m2ts|mp3|flac|m4a|m3u8|mpd)(?:[?#]|$)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern PIXELDRAIN_RE = Pattern.compile("pixeldrain\\.(?:com|dev)/(?:u|api/file)/([A-Za-z0-9_-]{4,24})", Pattern.CASE_INSENSITIVE);
    private static final Pattern GDRIVE_RE = Pattern.compile("(?:drive|docs)\\.google\\.com/(?:file/d/|uc\\?[^#]*id=|open\\?[^#]*id=)([A-Za-z0-9_-]{15,80})", Pattern.CASE_INSENSITIVE);
    private static final Pattern YT_ID_RE = Pattern.compile("(?:youtube\\.com/watch\\?v=|youtu\\.be/|youtube\\.com/shorts/|youtube\\.com/embed/)([A-Za-z0-9_-]{11})", Pattern.CASE_INSENSITIVE);
    private static final Pattern SIZE_RE = Pattern.compile("([\\d.]+\\s*(?:GB|MB|GiB|MiB))", Pattern.CASE_INSENSITIVE);

    private static final String[] KNOWN_DIRECT_MEDIA_HOSTS = new String[] {
        "drive.google.com", "drive.usercontent.google.com", "docs.google.com",
        "pixeldrain.com", "pixeldrain.dev", "gofile.io", "buzzheavier.com",
        "archive.org", "mediafire.com", "dropbox.com", "dl.dropboxusercontent.com",
        "workers.dev", "r2.dev", "googleusercontent.com"
    };
    private static final String[] KNOWN_WRAPPER_OR_AD_HOSTS = new String[] {
        "gdflix", "gdtot", "driveleech", "driveseed", "hubcloud", "filepress",
        "appdrive", "kolop", "sharer.pw", "filebee", "vcloud", "gdlink",
        "cyberloom", "stackmint", "inkvoyage", "messycloud", "juicybits",
        "ouo.io", "ouo.press", "gplinks", "shrinkme", "droplink", "tnlink",
        "rocklinks", "cuty.io", "streamtape", "dood", "filemoon", "mixdrop",
        "voe.sx", "send.cm", "krakenfiles", "downloadshr", "dlshr.php",
        "downloadkutty", "kuttyload", "moviespage", "downloadpage", "fastbytes", "onestream"
    };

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

    private static final class SimpleCookieJar {
        private final Map<String, Map<String, String>> byHost = new LinkedHashMap<>();

        private String normalizeHost(String urlOrHost) {
            if (urlOrHost == null) return "";
            try {
                String h = URI.create(urlOrHost.trim().replace(" ", "%20")).getHost();
                if (h != null) return h.toLowerCase(Locale.US).replaceAll("^\\.+|\\.+$", "");
            } catch (Exception ignored) {}
            return urlOrHost.toLowerCase(Locale.US).replaceAll("^\\.+|\\.+$", "");
        }

        void ingestFromResponse(Response resp, String requestUrl) {
            if (resp == null) return;
            String reqHost = normalizeHost(requestUrl);
            if (reqHost.isEmpty()) return;
            List<String> setCookies = resp.headers("Set-Cookie");
            for (String raw : setCookies) {
                if (raw == null || raw.isEmpty()) continue;
                String[] parts = raw.split(";");
                if (parts.length == 0) continue;
                String first = parts[0].trim();
                int eq = first.indexOf('=');
                if (eq <= 0) continue;
                String name = first.substring(0, eq).trim();
                String val = first.substring(eq + 1).trim();
                if (name.isEmpty()) continue;

                String domainKey = reqHost;
                for (int i = 1; i < parts.length; i++) {
                    String attr = parts[i].trim();
                    if (attr.toLowerCase(Locale.US).startsWith("domain=")) {
                        String cand = attr.substring(7).trim().toLowerCase(Locale.US).replaceAll("^\\.+|\\.+$", "");
                        if (!cand.isEmpty() && cand.contains(".")
                            && (reqHost.equals(cand) || reqHost.endsWith("." + cand))) {
                            domainKey = cand;
                        }
                    }
                }
                Map<String, String> hostMap = byHost.get(domainKey);
                if (hostMap == null) {
                    hostMap = new LinkedHashMap<>();
                    byHost.put(domainKey, hostMap);
                }
                hostMap.put(name, val);
            }
        }

        String toHeader(String targetUrl) {
            String targetHost = normalizeHost(targetUrl);
            if (targetHost.isEmpty()) return "";
            Map<String, String> matched = new LinkedHashMap<>();
            for (Map.Entry<String, Map<String, String>> entry : byHost.entrySet()) {
                String domain = entry.getKey();
                if (targetHost.equals(domain) || targetHost.endsWith("." + domain)) {
                    matched.putAll(entry.getValue());
                }
            }
            if (matched.isEmpty()) return "";
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> kv : matched.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(kv.getKey()).append('=').append(kv.getValue());
            }
            return sb.toString();
        }
    }

    private static final class InterstitialStep {
        String nextUrl;
        String postUrl;
        String postBody;
        boolean blockedByCaptcha;
    }

    public static JSONObject resolveDirectLink(String rawUrl, String initialReferer) {
        JSONObject out = new JSONObject();
        List<String> hops = new ArrayList<>();
        try {
            if (!NetClient.isPublicHttpUrl(rawUrl)) {
                out.put("ok", false);
                out.put("usedGDrive", false);
                out.put("needsRemux", false);
                out.put("error", "Invalid or unsafe URL.");
                return out;
            }

            SimpleCookieJar jar = new SimpleCookieJar();
            Set<String> visited = new HashSet<>();
            String currentUrl = rawUrl.trim().replace(" ", "%20");
            String currentReferer = (initialReferer != null && NetClient.isPublicHttpUrl(initialReferer))
                ? initialReferer.trim().replace(" ", "%20")
                : "";
            String pendingPostUrl = null;
            String pendingPostBody = null;
            String finalUrl = null;
            String foundFilename = "";
            String foundSizeLabel = "";
            String finalContentType = "";
            long finalContentLength = -1L;
            boolean usedGDrive = false;
            boolean blockedByCaptcha = false;
            int transientRetriesLeft = 2;
            long deadline = System.currentTimeMillis() + 16_000L;

            for (int hop = 0; hop < 11; hop++) {
                if (System.currentTimeMillis() > deadline) {
                    break;
                }
                if (!NetClient.isPublicHttpUrl(currentUrl)) {
                    break;
                }

                String hostLabel = getHostLabel(currentUrl);
                if (hops.isEmpty() || !hops.get(hops.size() - 1).equals(hostLabel)) {
                    hops.add(hostLabel);
                }

                // Fast path 0: unwrap ?url= / ?link= / ?go= / #... or base64 params
                if (pendingPostUrl == null) {
                    String unwrapped = unwrapRedirectUrlParams(currentUrl);
                    if (unwrapped != null && NetClient.isPublicHttpUrl(unwrapped) && !visited.contains("GET:" + unwrapped)) {
                        visited.add("GET:" + currentUrl);
                        currentReferer = currentUrl;
                        currentUrl = unwrapped;
                        continue;
                    }
                }

                // Fast path 1: Pixeldrain /u/<id> -> /api/file/<id>?download (then verify headers in loop)
                Matcher pd = PIXELDRAIN_RE.matcher(currentUrl);
                if (pd.find() && !currentUrl.contains("/api/file/")) {
                    currentReferer = currentUrl;
                    currentUrl = "https://pixeldrain.com/api/file/" + pd.group(1) + "?download";
                    if (!hops.contains("Pixeldrain Direct")) hops.add("Pixeldrain Direct");
                    continue;
                }

                // Fast path 2: Google Drive file URL -> usercontent download endpoint
                Matcher gd = GDRIVE_RE.matcher(currentUrl);
                if (gd.find()) {
                    usedGDrive = true;
                    if (!currentUrl.contains("drive.usercontent.google.com") && !currentUrl.contains("confirm=")) {
                        currentReferer = currentUrl;
                        currentUrl = "https://drive.usercontent.google.com/download?id=" + encodeQuery(gd.group(1)) + "&export=download&confirm=t";
                    }
                }

                String activeTarget = pendingPostUrl != null ? pendingPostUrl : currentUrl;
                String visitKey = pendingPostUrl != null
                    ? ("POST:" + pendingPostUrl + ":" + (pendingPostBody != null ? pendingPostBody : ""))
                    : ("GET:" + currentUrl);
                if (!visited.add(visitKey)) {
                    break;
                }

                Map<String, String> headers = new HashMap<>();
                if (!currentReferer.isEmpty()) headers.put("Referer", currentReferer);
                String cookieHdr = jar.toHeader(activeTarget);
                if (!cookieHdr.isEmpty()) headers.put("Cookie", cookieHdr);

                String reqMethod = pendingPostUrl != null ? "POST" : "GET";
                String reqBody = pendingPostBody;
                String prevPostUrl = pendingPostUrl;
                String prevPostBody = pendingPostBody;
                pendingPostUrl = null;
                pendingPostBody = null;

                int remainingMs = (int) Math.max(2000L, Math.min(9000L, deadline - System.currentTimeMillis()));
                Response resp = null;
                try {
                    resp = NetClient.executeManualRequest(reqMethod, activeTarget, headers, reqBody, remainingMs);
                    jar.ingestFromResponse(resp, activeTarget);

                    int code = resp.code();
                    // Handle 3xx redirects manually so we capture every Set-Cookie and enforce SSRF safety
                    if (code >= 300 && code < 400) {
                        String loc = resp.header("Location");
                        resp.close();
                        resp = null;
                        if (loc == null || loc.trim().isEmpty()) break;
                        String nextRedirect = resolveRelativeUrl(activeTarget, loc.trim());
                        if (nextRedirect == null || !NetClient.isPublicHttpUrl(nextRedirect)) break;
                        currentReferer = activeTarget;
                        currentUrl = nextRedirect;
                        continue;
                    }

                    String ct = resp.header("Content-Type", "");
                    String disp = resp.header("Content-Disposition", "");
                    String lenStr = resp.header("Content-Length", "");
                    long cl = -1L;
                    try {
                        if (!lenStr.isEmpty()) cl = Long.parseLong(lenStr.trim());
                    } catch (Exception ignored) {}

                    if (resp.isSuccessful() && isBinaryMediaContentType(ct, disp, activeTarget)) {
                        finalUrl = activeTarget;
                        finalContentType = ct;
                        finalContentLength = cl;
                        String dispFile = extractFilenameFromDisposition(disp);
                        if (!dispFile.isEmpty()) foundFilename = dispFile;
                        resp.close();
                        resp = null;
                        break;
                    }

                    if (code >= 500 && code <= 503 && transientRetriesLeft > 0 && (deadline - System.currentTimeMillis()) > 1500L) {
                        resp.close();
                        resp = null;
                        transientRetriesLeft--;
                        visited.remove(visitKey);
                        pendingPostUrl = prevPostUrl;
                        pendingPostBody = prevPostBody;
                        try { Thread.sleep(420); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                        hop--;
                        continue;
                    }

                    if (code >= 400) {
                        resp.close();
                        resp = null;
                        break;
                    }

                    String html = resp.body() != null ? resp.body().string() : "";
                    if (html.length() > 750_000) html = html.substring(0, 750_000);
                    resp.close();
                    resp = null;

                    // CyberLoom / StackMint transient DB glitch retry
                    String htmlLower = html.toLowerCase(Locale.US);
                    if (html.length() < 4000
                        && (htmlLower.contains("database connection failed")
                            || htmlLower.contains("too many requests")
                            || htmlLower.contains("temporarily unavailable"))
                        && transientRetriesLeft > 0
                        && (deadline - System.currentTimeMillis()) > 1500L) {
                        transientRetriesLeft--;
                        visited.remove(visitKey);
                        pendingPostUrl = prevPostUrl;
                        pendingPostBody = prevPostBody;
                        try { Thread.sleep(480); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                        hop--;
                        continue;
                    }

                    // Google Drive large-file confirm HTML check
                    if (activeTarget.contains("drive.google.com")
                        || activeTarget.contains("drive.usercontent.google.com")
                        || activeTarget.contains("docs.google.com")) {
                        usedGDrive = true;
                        GDriveConfirmInfo gdInfo = parseGoogleDriveConfirmHtml(html, activeTarget);
                        if (!gdInfo.filename.isEmpty()) foundFilename = gdInfo.filename;
                        if (!gdInfo.sizeLabel.isEmpty()) foundSizeLabel = gdInfo.sizeLabel;
                        if (gdInfo.downloadUrl != null && !visited.contains("GET:" + gdInfo.downloadUrl)) {
                            currentReferer = activeTarget;
                            currentUrl = gdInfo.downloadUrl;
                            if (!hops.contains("Google Drive Direct")) hops.add("Google Drive Direct");
                            continue;
                        }
                    }

                    InterstitialStep step = extractNextStepFromInterstitialHtml(html, activeTarget);
                    if (step.nextUrl != null && !step.nextUrl.equals(activeTarget)) {
                        currentReferer = activeTarget;
                        currentUrl = step.nextUrl;
                        continue;
                    }
                    if (step.postUrl != null) {
                        currentReferer = activeTarget;
                        pendingPostUrl = step.postUrl;
                        pendingPostBody = step.postBody != null ? step.postBody : "";
                        currentUrl = step.postUrl;
                        continue;
                    }
                    if (step.blockedByCaptcha) {
                        blockedByCaptcha = true;
                    }
                    break;
                } catch (IOException ioe) {
                    if (resp != null) resp.close();
                    if (transientRetriesLeft > 0 && (deadline - System.currentTimeMillis()) > 1800L) {
                        transientRetriesLeft--;
                        visited.remove(visitKey);
                        pendingPostUrl = prevPostUrl;
                        pendingPostBody = prevPostBody;
                        try { Thread.sleep(450); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                        hop--;
                        continue;
                    }
                    break;
                }
            }

            if (finalUrl != null) {
                finalUrl = finalUrl.trim().replace(" ", "%20");
            }
            if (finalUrl == null || !NetClient.isPublicHttpUrl(finalUrl)) {
                out.put("ok", false);
                out.put("usedGDrive", usedGDrive);
                out.put("needsRemux", false);
                out.put("blockedByCaptcha", blockedByCaptcha);
                out.put("hops", new JSONArray(hops));
                out.put("fallbackOpenUrl", currentUrl);
                out.put("error", blockedByCaptcha
                    ? "Host requires human CAPTCHA verification. Try another stream link or open externally."
                    : "Could not extract a direct playable video URL from this host.");
                return out;
            }

            if (foundFilename.isEmpty()) {
                foundFilename = inferFilenameFromUrl(finalUrl);
            }
            if (foundSizeLabel.isEmpty() && finalContentLength > 0) {
                foundSizeLabel = finalContentLength >= (1024L * 1024L * 1024L)
                    ? String.format(Locale.US, "%.2f GB", finalContentLength / (1024.0 * 1024.0 * 1024.0))
                    : Math.max(1L, Math.round(finalContentLength / (1024.0 * 1024.0))) + " MB";
            }

            String lowerFinal = (finalUrl + " " + foundFilename + " " + finalContentType).toLowerCase(Locale.US);
            boolean needsRemux = lowerFinal.contains(".mkv") || lowerFinal.contains(".avi")
                || lowerFinal.contains(".ts") || lowerFinal.contains(".m2ts")
                || lowerFinal.contains("matroska") || lowerFinal.contains("video/mp2t")
                || lowerFinal.contains("x265") || lowerFinal.contains("hevc")
                || lowerFinal.contains("10bit") || lowerFinal.contains("10-bit")
                || lowerFinal.contains("ac3") || lowerFinal.contains("eac3") || lowerFinal.contains("dts");

            String finalCookie = jar.toHeader(finalUrl);
            String token = registerSession(
                finalUrl,
                currentReferer,
                NetClient.DESKTOP_BROWSER_UA,
                finalCookie,
                foundFilename,
                needsRemux
            );

            out.put("ok", true);
            out.put("finalUrl", finalUrl);
            out.put("streamUrl", "/api/movies/direct-stream/" + token);
            out.put("token", token);
            if (!foundFilename.isEmpty()) out.put("filename", foundFilename);
            if (!foundSizeLabel.isEmpty()) out.put("sizeLabel", foundSizeLabel);
            if (!finalContentType.isEmpty()) out.put("contentType", finalContentType);
            if (finalContentLength > 0) out.put("contentLength", finalContentLength);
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
                out.put("fallbackOpenUrl", rawUrl);
                out.put("error", e.getMessage() != null ? e.getMessage() : "Resolve failed");
            } catch (Exception ignored) {}
            return out;
        }
    }

    private static final class GDriveConfirmInfo {
        String downloadUrl;
        String filename = "";
        String sizeLabel = "";
    }

    private static GDriveConfirmInfo parseGoogleDriveConfirmHtml(String html, String baseUrl) {
        GDriveConfirmInfo info = new GDriveConfirmInfo();
        try {
            Document doc = Jsoup.parse(html, baseUrl);
            Element nameLink = doc.selectFirst(".uc-name-size a");
            Element nameSpan = doc.selectFirst(".uc-name-size");
            String rawName = nameLink != null ? nameLink.text().trim() : (nameSpan != null ? nameSpan.text().trim() : "");
            if (!rawName.isEmpty()) {
                info.filename = rawName.replaceAll("\\s*\\([^)]+\\)\\s*$", "").trim();
            }
            if (nameSpan != null) {
                String szTxt = nameSpan.text().trim();
                Matcher sm = SIZE_RE.matcher(szTxt);
                if (sm.find()) {
                    info.sizeLabel = sm.group(1).toUpperCase(Locale.US);
                } else {
                    Matcher compact = Pattern.compile("\\(([\\d.]+\\s*[GMK])\\)", Pattern.CASE_INSENSITIVE).matcher(szTxt);
                    if (compact.find()) {
                        info.sizeLabel = compact.group(1).toUpperCase(Locale.US)
                            .replaceFirst("G$", " GB")
                            .replaceFirst("M$", " MB");
                    }
                }
            }

            Element form = doc.selectFirst("#download-form");
            if (form == null) form = doc.selectFirst("form[action*=download]");
            if (form != null) {
                String rawAction = form.attr("action");
                String actionBase = (rawAction != null && !rawAction.trim().isEmpty())
                    ? resolveRelativeUrl(baseUrl, rawAction.trim())
                    : baseUrl;
                if (actionBase != null && NetClient.isPublicHttpUrl(actionBase)) {
                    Map<String, String> q = new LinkedHashMap<>();
                    for (Element inp : form.select("input[name]")) {
                        String n = inp.attr("name");
                        if (n != null && !n.isEmpty()) {
                            q.put(n, inp.attr("value"));
                        }
                    }
                    if (!q.containsKey("confirm")) q.put("confirm", "t");
                    if (!q.containsKey("export")) q.put("export", "download");
                    String built = appendQueryParams(actionBase, q);
                    if (NetClient.isPublicHttpUrl(built)) {
                        info.downloadUrl = built;
                        return info;
                    }
                }
            }

            Element directAnchor = doc.selectFirst("a#uc-download-link");
            if (directAnchor == null) directAnchor = doc.selectFirst("a[href*=confirm=][href*=export=download]");
            if (directAnchor != null) {
                String abs = directAnchor.absUrl("href");
                if (abs == null || abs.isEmpty()) abs = resolveRelativeUrl("https://drive.google.com/", directAnchor.attr("href"));
                if (abs != null && NetClient.isPublicHttpUrl(abs)) {
                    info.downloadUrl = abs.replace(" ", "%20");
                }
            }
        } catch (Exception ignored) {}
        return info;
    }

    private static InterstitialStep extractNextStepFromInterstitialHtml(String html, String baseUrl) {
        InterstitialStep step = new InterstitialStep();
        if (html == null || html.isEmpty()) return step;
        try {
            Document doc = Jsoup.parse(html, baseUrl);

            // 1. Meta refresh
            Element meta = doc.selectFirst("meta[http-equiv=refresh]");
            if (meta != null) {
                String content = meta.attr("content");
                Matcher mm = Pattern.compile("url\\s*=\\s*['\"]?([^'\";\\s]+)", Pattern.CASE_INSENSITIVE).matcher(content);
                if (mm.find()) {
                    String cand = resolveRelativeUrl(baseUrl, mm.group(1).trim());
                    if (cand != null && NetClient.isPublicHttpUrl(cand)) {
                        step.nextUrl = cand;
                        return step;
                    }
                }
            }

            // 2. Direct <video> / <source> / <iframe>
            for (Element media : doc.select("video[src], video source[src], iframe[src]")) {
                String src = media.absUrl("src");
                if (src != null && !src.isEmpty() && NetClient.isPublicHttpUrl(src) && !src.equals(baseUrl)) {
                    String low = src.toLowerCase(Locale.US);
                    if (isDirectMediaExtension(low) || containsAny(low, KNOWN_DIRECT_MEDIA_HOSTS) || containsAny(low, KNOWN_WRAPPER_OR_AD_HOSTS)) {
                        step.nextUrl = src.trim().replace(" ", "%20");
                        return step;
                    }
                }
            }

            // 3. Scored candidate links & download buttons
            String bestUrl = null;
            int bestScore = 0;
            Elements candidates = doc.select("a[href], button[data-href], button[data-url], [data-link]");
            for (Element el : candidates) {
                String raw = el.hasAttr("href") ? el.absUrl("href") : "";
                if (raw.isEmpty() && el.hasAttr("href")) raw = resolveRelativeUrl(baseUrl, el.attr("href"));
                if (raw == null || raw.isEmpty()) {
                    String dataAttr = el.hasAttr("data-href") ? el.attr("data-href")
                        : (el.hasAttr("data-url") ? el.attr("data-url") : el.attr("data-link"));
                    if (dataAttr != null && !dataAttr.isEmpty()) {
                        raw = resolveRelativeUrl(baseUrl, dataAttr.trim());
                    }
                }
                if (raw == null || raw.isEmpty() || raw.startsWith("#") || raw.toLowerCase(Locale.US).startsWith("javascript:")) {
                    continue;
                }
                String abs = raw.trim().replace(" ", "%20");
                if (!NetClient.isPublicHttpUrl(abs) || abs.equals(baseUrl)) continue;

                String lower = abs.toLowerCase(Locale.US);
                String txt = el.text().replaceAll("\\s+", " ").trim().toLowerCase(Locale.US);
                String cls = (el.attr("class") + " " + el.attr("id")).toLowerCase(Locale.US);

                if (txt.equals("copy") || txt.equals("qr") || txt.equals("close") || txt.equals("login")
                    || txt.equals("back to home")
                    || lower.contains("t.me/") || lower.contains("facebook.") || lower.contains("twitter.") || lower.contains("instagram.")
                    || lower.matches(".*/(?:login|register|signup|privacy|terms|contact|dmca)(?:[/?#]|$).*")) {
                    continue;
                }

                int score = 0;
                if (VIDEO_EXT_RE.matcher(lower).find()) score += 900;
                if (GDRIVE_RE.matcher(abs).find()) score += 850;
                if (PIXELDRAIN_RE.matcher(abs).find()) score += 820;
                if (lower.contains("workers.dev") || lower.contains("r2.dev") || lower.contains("googleusercontent.com")) score += 780;
                if (containsAny(lower, KNOWN_DIRECT_MEDIA_HOSTS)) score += 700;
                if (lower.matches(".*\\/(?:instant|zfile|wfile|fserver|ddl|download|out|go|downloadshr|dlshr\\.php)(?:\\/|\\?|$).*")) score += 620;
                if (containsAny(lower, KNOWN_WRAPPER_OR_AD_HOSTS)) score += 500;

                boolean hasBtnText = txt.contains("get link") || txt.contains("continue")
                    || txt.contains("direct download") || txt.contains("direct link")
                    || txt.contains("instant download") || txt.contains("download now")
                    || txt.contains("cloud download") || txt.contains("proceed")
                    || txt.contains("go to link") || txt.contains("unlock link")
                    || txt.contains("click here to download") || txt.contains("click here")
                    || txt.contains("watch online") || txt.contains("server 1")
                    || txt.contains("fast server") || txt.equals("direct") || txt.equals("download")
                    || cls.contains("download-btn") || cls.contains("download-button");
                if (hasBtnText) score += 420;
                if (cls.contains("getlink") || cls.contains("download") || cls.contains("continue") || cls.contains("btn-main")) {
                    score += 240;
                }

                if (score >= 420 && score > bestScore) {
                    bestScore = score;
                    bestUrl = abs;
                }
            }
            if (bestUrl != null) {
                step.nextUrl = bestUrl;
                return step;
            }

            // 4. Inline JS redirect / safelink URL variables / Base64 atob payloads
            String unescaped = html.replace("\\/", "/");
            Pattern[] jsPatterns = new Pattern[] {
                Pattern.compile("(?:window|top|self)?\\.?location(?:\\.href)?\\s*=\\s*[\"'](https?://[^\"']+)[\"']", Pattern.CASE_INSENSITIVE),
                Pattern.compile("location\\.(?:replace|assign)\\(\\s*[\"'](https?://[^\"']+)[\"']\\s*\\)", Pattern.CASE_INSENSITIVE),
                Pattern.compile("(?:var|let|const)\\s+(?:link|url|go_url|redirectUrl|finalUrl|targetUrl|downloadUrl|href)\\s*=\\s*[\"'](https?://[^\"']+)[\"']", Pattern.CASE_INSENSITIVE),
                Pattern.compile("[\"']?(?:redirect_url|download_url|file_url|direct_url)[\"']?\\s*:\\s*[\"'](https?://[^\"']+)[\"']", Pattern.CASE_INSENSITIVE)
            };
            for (Pattern rx : jsPatterns) {
                Matcher m = rx.matcher(unescaped);
                if (m.find()) {
                    String cand = m.group(1).trim().replace(" ", "%20");
                    if (NetClient.isPublicHttpUrl(cand) && !cand.equals(baseUrl)
                        && !cand.toLowerCase(Locale.US).matches(".*\\.(?:js|css|png|jpg|jpeg|svg)(?:[?#]|$).*")) {
                        step.nextUrl = cand;
                        return step;
                    }
                }
            }

            Matcher vm = VIDEO_URL_RE.matcher(unescaped);
            while (vm.find()) {
                String cand = vm.group(1).trim().replace(" ", "%20");
                if (!cand.toLowerCase(Locale.US).contains("favicon") && !cand.toLowerCase(Locale.US).contains("sample") && NetClient.isPublicHttpUrl(cand)) {
                    step.nextUrl = cand;
                    return step;
                }
            }

            Matcher atobM = Pattern.compile("atob\\(\\s*[\"']([A-Za-z0-9+/=_-]{16,1024})[\"']\\s*\\)", Pattern.CASE_INSENSITIVE).matcher(unescaped);
            while (atobM.find()) {
                String decoded = tryDecodeBase64Url(atobM.group(1));
                if (decoded != null && !decoded.equals(baseUrl)) {
                    step.nextUrl = decoded;
                    return step;
                }
            }

            // 5. Hidden-input interstitial GET/POST forms
            for (Element form : doc.select("form")) {
                String rawAction = form.attr("action");
                String actionUrl = (rawAction == null || rawAction.trim().isEmpty())
                    ? baseUrl
                    : resolveRelativeUrl(baseUrl, rawAction.trim());
                if (actionUrl == null || !NetClient.isPublicHttpUrl(actionUrl)) continue;

                String method = "POST".equalsIgnoreCase(form.attr("method")) ? "POST" : "GET";
                Map<String, String> params = new LinkedHashMap<>();
                for (Element inp : form.select("input[name]")) {
                    String n = inp.attr("name");
                    if (n != null && !n.isEmpty()) {
                        params.put(n, inp.attr("value"));
                    }
                }
                String sig = (form.attr("id") + " " + form.attr("class") + " " + actionUrl).toLowerCase(Locale.US);
                boolean looksLikeInterstitial = !params.isEmpty() && (
                    sig.contains("landing") || sig.contains("go") || sig.contains("link")
                    || sig.contains("continue") || sig.contains("safelink") || sig.contains("redirect")
                    || sig.contains("ad_form") || sig.contains("form") || sig.contains("download") || sig.contains("get")
                    || params.containsKey("newwpsafelink") || params.containsKey("ad_form_data")
                    || params.containsKey("token") || params.containsKey("url") || params.containsKey("id")
                );
                if (looksLikeInterstitial) {
                    if ("GET".equals(method)) {
                        String finalGet = appendQueryParams(actionUrl, params);
                        if (NetClient.isPublicHttpUrl(finalGet) && !finalGet.equals(baseUrl)) {
                            step.nextUrl = finalGet;
                            return step;
                        }
                    } else {
                        step.postUrl = actionUrl;
                        step.postBody = buildFormEncoded(params);
                        return step;
                    }
                }
            }

            // 6. CAPTCHA wall check
            String lowHtml = html.toLowerCase(Locale.US);
            step.blockedByCaptcha = lowHtml.contains("g-recaptcha")
                || lowHtml.contains("cf-turnstile")
                || lowHtml.contains("h-captcha")
                || lowHtml.contains("just a moment...")
                || lowHtml.contains("verify you are human");
        } catch (Exception ignored) {}
        return step;
    }

    private static String unwrapRedirectUrlParams(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl.trim().replace(" ", "%20"));
            String query = uri.getRawQuery();
            String[] keys = new String[] {
                "url", "link", "u", "go", "target", "dest", "destination",
                "redirect", "redirect_to", "r", "next", "to", "out", "data", "token"
            };
            if (query != null && !query.isEmpty()) {
                Map<String, String> map = new LinkedHashMap<>();
                for (String pair : query.split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq > 0) {
                        String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8").toLowerCase(Locale.US);
                        String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8").trim();
                        map.put(k, v);
                    }
                }
                for (String key : keys) {
                    String val = map.get(key);
                    if (val == null || val.isEmpty()) continue;
                    if ((val.startsWith("http://") || val.startsWith("https://")) && NetClient.isPublicHttpUrl(val)) {
                        return val.replace(" ", "%20");
                    }
                    String b64 = tryDecodeBase64Url(val);
                    if (b64 != null) return b64;
                }
            }
            String frag = uri.getRawFragment();
            if (frag != null && frag.length() > 5) {
                int eq = frag.indexOf('=');
                String afterEq = eq >= 0 ? frag.substring(eq + 1) : frag;
                if ((afterEq.startsWith("http://") || afterEq.startsWith("https://")) && NetClient.isPublicHttpUrl(afterEq)) {
                    return afterEq.replace(" ", "%20");
                }
                String b64 = tryDecodeBase64Url(afterEq);
                if (b64 != null) return b64;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static String tryDecodeBase64Url(String val) {
        if (val == null) return null;
        String t = val.trim();
        if (t.length() < 12 || t.length() > 4096 || !t.matches("^[A-Za-z0-9+/_=-]+$")) return null;
        try {
            String padded = t.replace('-', '+').replace('_', '/');
            while (padded.length() % 4 != 0) padded += "=";
            byte[] decoded = Base64.getDecoder().decode(padded);
            String str = new String(decoded, StandardCharsets.UTF_8).trim();
            if ((str.startsWith("http://") || str.startsWith("https://")) && NetClient.isPublicHttpUrl(str)) {
                return str.replace(" ", "%20");
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static boolean isBinaryMediaContentType(String contentType, String contentDisposition, String url) {
        String ct = contentType != null ? contentType.toLowerCase(Locale.US) : "";
        String cd = contentDisposition != null ? contentDisposition.toLowerCase(Locale.US) : "";
        if (ct.startsWith("video/") || ct.startsWith("audio/")) return true;
        if (ct.contains("x-matroska") || ct.contains("mpegurl") || ct.contains("dash+xml")) return true;
        if (ct.contains("application/octet-stream") && !ct.contains("text/")) return true;
        if (cd.contains("attachment") && !ct.contains("text/html")) return true;
        if (VIDEO_EXT_RE.matcher(url).find() && !ct.contains("text/html") && !ct.contains("application/xhtml")) return true;
        return false;
    }

    private static boolean containsAny(String haystack, String[] needles) {
        for (String n : needles) {
            if (haystack.contains(n)) return true;
        }
        return false;
    }

    private static String getHostLabel(String url) {
        try {
            String h = URI.create(url).getHost();
            return h != null ? h.replaceFirst("(?i)^www\\.", "") : "link";
        } catch (Exception e) {
            return "link";
        }
    }

    private static String resolveRelativeUrl(String baseUrl, String target) {
        if (target == null || target.isEmpty()) return null;
        try {
            String clean = target.trim().replace(" ", "%20");
            if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
            return URI.create(baseUrl.trim().replace(" ", "%20")).resolve(clean).toString();
        } catch (Exception e) {
            return null;
        }
    }

    private static String appendQueryParams(String baseUrl, Map<String, String> params) {
        StringBuilder sb = new StringBuilder(baseUrl);
        boolean hasQ = baseUrl.contains("?");
        for (Map.Entry<String, String> e : params.entrySet()) {
            sb.append(hasQ ? '&' : '?');
            hasQ = true;
            sb.append(encodeQuery(e.getKey())).append('=').append(encodeQuery(e.getValue() != null ? e.getValue() : ""));
        }
        return sb.toString();
    }

    private static String buildFormEncoded(Map<String, String> params) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : params.entrySet()) {
            if (sb.length() > 0) sb.append('&');
            sb.append(encodeQuery(e.getKey())).append('=').append(encodeQuery(e.getValue() != null ? e.getValue() : ""));
        }
        return sb.toString();
    }

    private static String encodeQuery(String s) {
        try { return URLEncoder.encode(s, "UTF-8"); } catch (Exception e) { return s; }
    }

    private static String inferFilenameFromUrl(String url) {
        try {
            String path = URI.create(url).getPath();
            if (path == null) return "";
            int slash = path.lastIndexOf('/');
            String seg = slash >= 0 ? path.substring(slash + 1) : path;
            String decoded = URLDecoder.decode(seg, "UTF-8");
            return VIDEO_EXT_RE.matcher(decoded).find() ? decoded : "";
        } catch (Exception e) {
            return "";
        }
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
        Matcher star = Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8''|utf-8'')?([^;\\r\\n]+)", Pattern.CASE_INSENSITIVE).matcher(disp);
        if (star.find()) {
            String raw = star.group(1).trim().replaceAll("^[\"']|[\"']$", "");
            try { return URLDecoder.decode(raw, "UTF-8"); } catch (Exception ignored) { return raw; }
        }
        Matcher m = Pattern.compile("filename\\s*=\\s*[\"']?([^\"';\\r\\n]+)[\"']?", Pattern.CASE_INSENSITIVE).matcher(disp);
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
