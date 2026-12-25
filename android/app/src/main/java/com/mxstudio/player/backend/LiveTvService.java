package com.mxstudio.player.backend;

import android.content.Context;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;
import org.json.JSONObject;

public final class LiveTvService {

    public static final String PRESET_MULTI_FHD = "preset://tamil-multi-fhd";
    public static final String PRESET_FHD_ONLY = "preset://tamil-full-hd";
    public static final String PRESET_AMAZEYOURSELF = "preset://amazeyourself-m3u";
    public static final String PRESET_GMAX = "preset://gmax-jiotv";
    public static final String PRESET_REGIONAL = "preset://tamil-regional-cable";

    private static final String LIVE_TV_CACHE_FILE = "live_tv_channels_v2.json";
    private static final Pattern TVG_ID_RE = Pattern.compile("tvg-id=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern TVG_LOGO_RE = Pattern.compile("tvg-logo=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern GROUP_TITLE_RE = Pattern.compile("group-title=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);

    private static final ExecutorService POOL = Executors.newFixedThreadPool(4);

    private static volatile JSONObject proxyConfig = null;

    private LiveTvService() {}

    public static JSONObject getProxyStatus() {
        JSONObject out = new JSONObject();
        try {
            if (proxyConfig != null) {
                return new JSONObject(proxyConfig.toString());
            }
            out.put("configured", false);
            out.put("routeMode", "direct");
            out.put("host", "");
            out.put("source", "none");
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject updateProxyConfig(String bodyJson) {
        try {
            JSONObject req = bodyJson != null && !bodyJson.trim().isEmpty() ? new JSONObject(bodyJson) : new JSONObject();
            String mode = req.optString("routeMode", "direct");
            String url = req.optString("proxyUrl", "");
            JSONObject out = new JSONObject();
            out.put("configured", !url.isEmpty());
            out.put("routeMode", mode);
            out.put("host", url.isEmpty() ? "" : safeHost(url));
            out.put("source", url.isEmpty() ? "none" : "custom");
            proxyConfig = out;
            return out;
        } catch (Exception e) {
            return getProxyStatus();
        }
    }

    public static JSONObject clearProxyConfig() {
        proxyConfig = null;
        return getProxyStatus();
    }

    public static JSONObject getChannels(Context context, String rawPlaylistUrl, boolean forceRefresh) {
        String requested = normalizePlaylistUrl(rawPlaylistUrl != null && !rawPlaylistUrl.trim().isEmpty()
            ? rawPlaylistUrl.trim()
            : PRESET_MULTI_FHD);

        if (!forceRefresh) {
            JSONObject cached = readPresetCache(context, requested);
            if (cached != null) return cached;
        }

        // Live fetch from internet
        try {
            JSONArray fetched = fetchLivePresetOrUrl(requested);
            if (fetched.length() > 0) {
                long now = System.currentTimeMillis();
                JSONObject payload = new JSONObject();
                payload.put("sourceUrl", requested);
                payload.put("fetchedAt", now);
                payload.put("count", fetched.length());
                payload.put("channels", fetched);
                writePresetCache(context, requested, payload);
                return payload;
            }
        } catch (Exception ignored) {}

        // Fallback to cache or seed asset
        JSONObject cached = readPresetCache(context, requested);
        if (cached != null) return cached;

        JSONObject defaultSeed = readPresetCache(context, PRESET_MULTI_FHD);
        if (defaultSeed != null) return defaultSeed;

        JSONObject empty = new JSONObject();
        try {
            empty.put("sourceUrl", requested);
            empty.put("fetchedAt", System.currentTimeMillis());
            empty.put("count", 0);
            empty.put("channels", new JSONArray());
        } catch (Exception ignored) {}
        return empty;
    }

    private static JSONObject readPresetCache(Context context, String requestedUrl) {
        try {
            String dynamic = DiskCache.readCacheText(context, LIVE_TV_CACHE_FILE);
            if (dynamic != null) {
                JSONObject map = new JSONObject(dynamic);
                if (map.has(requestedUrl)) {
                    JSONObject entry = map.getJSONObject(requestedUrl);
                    JSONArray ch = entry.optJSONArray("channels");
                    if (ch != null && ch.length() > 0) {
                        JSONObject resp = new JSONObject();
                        resp.put("sourceUrl", entry.optString("sourceUrl", requestedUrl));
                        resp.put("fetchedAt", entry.optLong("fetchedAt", System.currentTimeMillis()));
                        resp.put("count", ch.length());
                        resp.put("channels", ch);
                        return resp;
                    }
                }
            }
        } catch (Exception ignored) {}

        // Read bundled offline seed (data/live-tv-channels.json format)
        try {
            String seedRaw = DiskCache.readSeedText(context, "live-tv-channels.json");
            if (seedRaw != null) {
                JSONObject root = new JSONObject(seedRaw);
                JSONObject entry = root.optJSONObject(requestedUrl);
                if (entry == null) {
                    entry = root.optJSONObject(PRESET_MULTI_FHD);
                }
                if (entry != null) {
                    JSONObject val = entry.optJSONObject("value");
                    if (val == null) val = entry;
                    JSONArray ch = val.optJSONArray("channels");
                    if (ch != null && ch.length() > 0) {
                        if (PRESET_FHD_ONLY.equals(requestedUrl)) {
                            ch = filterHdChannels(ch);
                        } else if (PRESET_REGIONAL.equals(requestedUrl)) {
                            ch = filterRegionalChannels(ch);
                        }
                        JSONObject resp = new JSONObject();
                        resp.put("sourceUrl", val.optString("sourceUrl", requestedUrl));
                        resp.put("fetchedAt", val.optLong("fetchedAt", System.currentTimeMillis()));
                        resp.put("count", ch.length());
                        resp.put("channels", ch);
                        return resp;
                    }
                }
            }
        } catch (Exception ignored) {}

        return null;
    }

    private static void writePresetCache(Context context, String requestedUrl, JSONObject payload) {
        try {
            String existing = DiskCache.readCacheText(context, LIVE_TV_CACHE_FILE);
            JSONObject map = existing != null ? new JSONObject(existing) : new JSONObject();
            map.put(requestedUrl, payload);
            DiskCache.writeCacheText(context, LIVE_TV_CACHE_FILE, map.toString());
        } catch (Exception ignored) {}
    }

    private static JSONArray fetchLivePresetOrUrl(String requestedUrl) throws Exception {
        if (PRESET_GMAX.equals(requestedUrl)) {
            List<Callable<List<JSONObject>>> tasks = Arrays.asList(
                () -> fetchAndParseJson("https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/Master.json", "Gmax"),
                () -> fetchAndParseM3u("https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/FreeDish.m3u", "India", "Gmax · FreeDish", false),
                () -> fetchAndParseM3u("https://iptv-org.github.io/iptv/languages/tam.m3u", "Tamil", "iptv-org Tamil", false)
            );
            return mergeChannels(runParallel(tasks));
        }

        if (PRESET_MULTI_FHD.equals(requestedUrl) || PRESET_FHD_ONLY.equals(requestedUrl)
            || PRESET_AMAZEYOURSELF.equals(requestedUrl) || PRESET_REGIONAL.equals(requestedUrl)) {
            List<Callable<List<JSONObject>>> tasks = new ArrayList<>();
            tasks.add(() -> fetchAndParseM3u("https://iptv-org.github.io/iptv/languages/tam.m3u", "Tamil", "iptv-org Tamil", false));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u", "India", "Ashoka Digital", PRESET_MULTI_FHD.equals(requestedUrl)));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u", "India", "SmartPlay", PRESET_MULTI_FHD.equals(requestedUrl)));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u", "India", "LiveBox", PRESET_MULTI_FHD.equals(requestedUrl)));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u", "Tamil", "Madurai IPTV", false));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u", "Tamil", "Vinayaga OTT", false));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u", "Tamil", "Jayam OTT", false));
            tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u", "India", "PiShow OTT", PRESET_MULTI_FHD.equals(requestedUrl)));
            if (PRESET_AMAZEYOURSELF.equals(requestedUrl)) {
                tasks.add(() -> fetchAndParseM3u("https://iptv-org.github.io/iptv/countries/in.m3u", "India", "iptv-org India Catalog", false));
                tasks.add(() -> fetchAndParseM3u("https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u", "India", "Samsung TV Plus", false));
            }
            JSONArray merged = mergeChannels(runParallel(tasks));
            if (PRESET_FHD_ONLY.equals(requestedUrl)) {
                return filterHdChannels(merged);
            }
            return merged;
        }

        if (NetClient.isPublicHttpUrl(requestedUrl)) {
            if (requestedUrl.toLowerCase(Locale.US).endsWith(".json")) {
                return mergeChannels(fetchAndParseJson(requestedUrl, "Custom JSON"));
            }
            return mergeChannels(fetchAndParseM3u(requestedUrl, "Tamil", "Custom M3U", false));
        }
        return new JSONArray();
    }

    private static List<JSONObject> runParallel(List<Callable<List<JSONObject>>> tasks) {
        List<JSONObject> all = new ArrayList<>();
        try {
            List<Future<List<JSONObject>>> futures = POOL.invokeAll(tasks, 18, TimeUnit.SECONDS);
            for (Future<List<JSONObject>> f : futures) {
                try {
                    if (f.isDone() && !f.isCancelled()) {
                        List<JSONObject> list = f.get();
                        if (list != null) all.addAll(list);
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
        return all;
    }

    private static List<JSONObject> fetchAndParseM3u(String url, String defaultLang, String sourceLabel, boolean tamilOnlyFilter) {
        try {
            String text = NetClient.getText(url, Collections.emptyMap(), 12_000);
            List<JSONObject> parsed = parseM3uText(text, defaultLang, sourceLabel);
            if (!tamilOnlyFilter) return parsed;
            List<JSONObject> tamil = new ArrayList<>();
            for (JSONObject ch : parsed) {
                String hay = (ch.optString("name") + " " + ch.optString("group") + " " + ch.optString("language")).toLowerCase(Locale.US);
                if (hay.contains("tamil") || hay.contains("sun ") || hay.contains("vijay") || hay.contains("zee tamil")
                    || hay.contains("kalaignar") || hay.contains("jaya") || hay.contains("polimer")
                    || hay.contains("puthiya") || hay.contains("thanthi") || hay.contains("news18 tamil")
                    || hay.contains("madurai") || hay.contains("nellai") || hay.contains("ktv")
                    || hay.contains("adithya") || hay.contains("isai")) {
                    ch.put("language", "Tamil");
                    tamil.add(ch);
                }
            }
            return tamil;
        } catch (Exception ignored) {
            return Collections.emptyList();
        }
    }

    private static List<JSONObject> fetchAndParseJson(String url, String sourcePrefix) {
        List<JSONObject> out = new ArrayList<>();
        try {
            String raw = NetClient.getText(url, Collections.emptyMap(), 15_000).trim();
            JSONArray arr;
            if (raw.startsWith("[")) {
                arr = new JSONArray(raw);
            } else {
                JSONObject obj = new JSONObject(raw);
                arr = obj.optJSONArray("channels");
                if (arr == null) arr = obj.optJSONArray("data");
                if (arr == null) arr = obj.optJSONArray("list");
            }
            if (arr == null) return out;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String name = item.optString("name", item.optString("channel_name", item.optString("title", ""))).trim();
                String streamUrl = item.optString("streamUrl", item.optString("url", item.optString("link", ""))).trim();
                if (name.isEmpty() || !streamUrl.startsWith("http")) continue;
                JSONObject ch = new JSONObject();
                ch.put("id", "livetv-" + Integer.toHexString((name + streamUrl).hashCode()));
                ch.put("name", name);
                ch.put("streamUrl", streamUrl);
                String logo = item.optString("logoUrl", item.optString("logo", ""));
                if (!logo.isEmpty()) ch.put("logoUrl", logo);
                ch.put("group", item.optString("group", item.optString("category", "General")));
                String lang = item.optString("language", item.optString("lang", "India"));
                ch.put("language", lang.isEmpty() ? "India" : lang);
                ch.put("sourceLabel", sourcePrefix);
                ch.put("format", streamUrl.toLowerCase(Locale.US).contains(".mpd") ? "dash" : "hls");
                ch.put("quality", inferQuality(name + " " + streamUrl));
                String kid = item.optString("kid", "");
                String key = item.optString("key", "");
                if (!kid.isEmpty() && !key.isEmpty()) {
                    JSONObject ck = new JSONObject();
                    ck.put("kid", kid);
                    ck.put("key", key);
                    ch.put("clearKey", ck);
                }
                out.add(ch);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> parseM3uText(String text, String defaultLang, String sourceLabel) {
        List<JSONObject> out = new ArrayList<>();
        if (text == null || text.isEmpty()) return out;
        String[] lines = text.split("\\r?\\n");
        String curName = null;
        String curLogo = "";
        String curGroup = "General";
        String curTvgId = "";
        String curReferer = "";
        String curUa = "";
        String curCookie = "";
        String curClearKeyKid = "";
        String curClearKeyKey = "";

        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTINF:")) {
                curName = null;
                curLogo = "";
                curGroup = "General";
                curTvgId = "";
                curReferer = "";
                curUa = "";
                curCookie = "";
                curClearKeyKid = "";
                curClearKeyKey = "";

                Matcher mId = TVG_ID_RE.matcher(line);
                if (mId.find()) curTvgId = mId.group(1);
                Matcher mLogo = TVG_LOGO_RE.matcher(line);
                if (mLogo.find()) curLogo = mLogo.group(1);
                Matcher mGrp = GROUP_TITLE_RE.matcher(line);
                if (mGrp.find() && !mGrp.group(1).trim().isEmpty()) curGroup = mGrp.group(1).trim();

                int comma = line.lastIndexOf(',');
                if (comma >= 0 && comma < line.length() - 1) {
                    curName = line.substring(comma + 1).trim();
                }
            } else if (line.startsWith("#EXTVLCOPT:")) {
                String opt = line.substring("#EXTVLCOPT:".length()).trim();
                int eq = opt.indexOf('=');
                if (eq > 0) {
                    String k = opt.substring(0, eq).toLowerCase(Locale.US);
                    String v = opt.substring(eq + 1).trim();
                    if (k.equals("http-referrer")) curReferer = v;
                    else if (k.equals("http-user-agent")) curUa = v;
                }
            } else if (line.startsWith("#KODIPROP:")) {
                String prop = line.substring("#KODIPROP:".length()).trim();
                if (prop.startsWith("inputstream.adaptive.license_key=")) {
                    String val = prop.substring("inputstream.adaptive.license_key=".length()).trim();
                    int colon = val.indexOf(':');
                    if (colon > 0 && !val.startsWith("http")) {
                        curClearKeyKid = val.substring(0, colon).trim();
                        curClearKeyKey = val.substring(colon + 1).trim();
                    }
                }
            } else if (!line.startsWith("#")) {
                String streamUrl = line;
                String inlineReferer = curReferer;
                String inlineUa = curUa;
                int pipe = line.indexOf('|');
                if (pipe > 0) {
                    streamUrl = line.substring(0, pipe).trim();
                    String tail = line.substring(pipe + 1);
                    for (String kv : tail.split("&")) {
                        int eq = kv.indexOf('=');
                        if (eq > 0) {
                            String pk = kv.substring(0, eq).trim().toLowerCase(Locale.US);
                            String pv = kv.substring(eq + 1).trim();
                            if (pk.equals("referer") || pk.equals("referrer")) inlineReferer = pv;
                            else if (pk.equals("user-agent")) inlineUa = pv;
                            else if (pk.equals("cookie")) curCookie = pv;
                        }
                    }
                }
                if (streamUrl.startsWith("http://") || streamUrl.startsWith("https://")) {
                    String chName = (curName != null && !curName.isEmpty()) ? curName : "Live Channel";
                    try {
                        JSONObject ch = new JSONObject();
                        ch.put("id", "livetv-" + Integer.toHexString((chName + streamUrl).hashCode()));
                        ch.put("name", chName);
                        ch.put("streamUrl", streamUrl);
                        if (!curLogo.isEmpty()) ch.put("logoUrl", curLogo);
                        ch.put("group", curGroup);
                        ch.put("quality", inferQuality(chName + " " + streamUrl));
                        ch.put("language", defaultLang);
                        ch.put("sourceLabel", sourceLabel);
                        ch.put("format", streamUrl.toLowerCase(Locale.US).contains(".mpd") ? "dash" : "hls");
                        if (!curTvgId.isEmpty()) ch.put("tvgId", curTvgId);
                        if (!inlineReferer.isEmpty()) ch.put("referer", inlineReferer);
                        if (!inlineUa.isEmpty()) ch.put("userAgent", inlineUa);
                        if (!curCookie.isEmpty()) ch.put("cookie", curCookie);
                        if (!curClearKeyKid.isEmpty() && !curClearKeyKey.isEmpty()) {
                            JSONObject ck = new JSONObject();
                            ck.put("kid", curClearKeyKid);
                            ck.put("key", curClearKeyKey);
                            ch.put("clearKey", ck);
                        }
                        out.add(ch);
                    } catch (Exception ignored) {}
                }
                curName = null;
            }
        }
        return out;
    }

    private static JSONArray mergeChannels(List<JSONObject> all) {
        Map<String, JSONObject> dedup = new LinkedHashMap<>();
        for (JSONObject ch : all) {
            String key = ch.optString("name", "").toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "")
                + "::" + ch.optString("streamUrl", "");
            if (!dedup.containsKey(key)) {
                dedup.put(key, ch);
            }
        }
        JSONArray arr = new JSONArray();
        for (JSONObject ch : dedup.values()) {
            arr.put(ch);
        }
        return arr;
    }

    private static JSONArray filterHdChannels(JSONArray input) {
        JSONArray out = new JSONArray();
        for (int i = 0; i < input.length(); i++) {
            JSONObject ch = input.optJSONObject(i);
            if (ch == null) continue;
            String q = ch.optString("quality", "").toLowerCase(Locale.US);
            if (q.contains("4k") || q.contains("1080") || q.contains("720") || q.contains("hd")) {
                out.put(ch);
            }
        }
        return out.length() > 0 ? out : input;
    }

    private static JSONArray filterRegionalChannels(JSONArray input) {
        JSONArray out = new JSONArray();
        for (int i = 0; i < input.length(); i++) {
            JSONObject ch = input.optJSONObject(i);
            if (ch == null) continue;
            String hay = (ch.optString("sourceLabel") + " " + ch.optString("name") + " " + ch.optString("group")).toLowerCase(Locale.US);
            if (hay.contains("ashoka") || hay.contains("madurai") || hay.contains("vinayaga") || hay.contains("jayam")
                || hay.contains("livebox") || hay.contains("nellai") || hay.contains("regional") || hay.contains("tamil")) {
                out.put(ch);
            }
        }
        return out.length() > 0 ? out : input;
    }

    private static String inferQuality(String raw) {
        String s = raw.toLowerCase(Locale.US);
        if (s.contains("4k") || s.contains("2160")) return "4K";
        if (s.contains("1080") || s.contains("fhd")) return "1080p";
        if (s.contains("720") || s.contains("hd")) return "720p";
        return "HD";
    }

    private static String normalizePlaylistUrl(String raw) {
        if (raw.matches("^https?://(?:www\\.)?github\\.com/amazeyourself/m3u.*")) return PRESET_AMAZEYOURSELF;
        if (raw.matches("^https?://(?:www\\.)?github\\.com/purupc00-dev/Gmax-JioTV.*")) return PRESET_GMAX;
        return raw;
    }

    private static String safeHost(String url) {
        try {
            return URI.create(url).getHost();
        } catch (Exception e) {
            return "";
        }
    }

    public static JSONObject probeStream(String url, String referer, String ua) {
        JSONObject out = new JSONObject();
        try {
            if (!NetClient.isPublicHttpUrl(url)) {
                out.put("ok", false);
                out.put("error", "Invalid stream URL");
                return out;
            }
            Map<String, String> headers = new HashMap<>();
            if (referer != null && !referer.isEmpty()) headers.put("Referer", referer);
            if (ua != null && !ua.isEmpty()) headers.put("User-Agent", ua);
            headers.put("Range", "bytes=0-1023");
            try (Response resp = NetClient.executeStreamRequest(url, headers, false)) {
                String ct = resp.header("Content-Type", "");
                out.put("ok", resp.isSuccessful() || resp.code() == 206);
                out.put("status", resp.code());
                out.put("contentType", ct);
                out.put("finalUrl", resp.request().url().toString());
                out.put("isHls", ct.toLowerCase(Locale.US).contains("mpegurl") || url.toLowerCase(Locale.US).contains(".m3u8"));
                out.put("isDash", ct.toLowerCase(Locale.US).contains("dash") || url.toLowerCase(Locale.US).contains(".mpd"));
                out.put("hasVideoTrack", true);
                out.put("hasAudioTrack", true);
            }
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", e.getMessage());
            } catch (Exception ignored) {}
        }
        return out;
    }

    public static final class ProxyResult {
        public final int status;
        public final String contentType;
        public final Map<String, String> headers;
        public final byte[] inlineBytes;
        public final Response upstreamResponse;

        public ProxyResult(int status, String contentType, Map<String, String> headers, byte[] inlineBytes, Response upstreamResponse) {
            this.status = status;
            this.contentType = contentType;
            this.headers = headers;
            this.inlineBytes = inlineBytes;
            this.upstreamResponse = upstreamResponse;
        }
    }

    public static ProxyResult proxyStream(String targetUrl, String referer, String ua, String cookie, String origin, String rangeHeader) throws IOException {
        if (!NetClient.isPublicHttpUrl(targetUrl)) {
            return new ProxyResult(400, "application/json", Collections.emptyMap(), "{\"error\":\"Invalid stream URL\"}".getBytes(StandardCharsets.UTF_8), null);
        }
        Map<String, String> reqHeaders = new HashMap<>();
        if (referer != null && !referer.isEmpty()) reqHeaders.put("Referer", referer);
        if (ua != null && !ua.isEmpty()) reqHeaders.put("User-Agent", ua);
        if (cookie != null && !cookie.isEmpty()) reqHeaders.put("Cookie", cookie);
        if (origin != null && !origin.isEmpty()) reqHeaders.put("Origin", origin);
        if (rangeHeader != null && !rangeHeader.isEmpty()) reqHeaders.put("Range", rangeHeader);

        Response resp = NetClient.executeStreamRequest(targetUrl, reqHeaders, false);
        String ct = resp.header("Content-Type", "application/octet-stream");
        String lowerUrl = targetUrl.toLowerCase(Locale.US);
        String lowerCt = ct.toLowerCase(Locale.US);

        boolean isM3u8 = lowerCt.contains("mpegurl") || lowerUrl.contains(".m3u8") || lowerUrl.contains("/m3u8");
        if (isM3u8 && resp.isSuccessful()) {
            try (ResponseBody body = resp.body()) {
                String playlist = body != null ? body.string() : "";
                String finalBase = resp.request().url().toString();
                String rewritten = rewriteM3u8Playlist(playlist, finalBase, referer, ua, cookie, origin);
                byte[] bytes = rewritten.getBytes(StandardCharsets.UTF_8);
                Map<String, String> outH = new HashMap<>();
                outH.put("Cache-Control", "no-store");
                return new ProxyResult(200, "application/vnd.apple.mpegurl; charset=utf-8", outH, bytes, null);
            }
        }

        if ((lowerCt.isEmpty() || lowerCt.contains("octet-stream")) && !isM3u8) {
            if (lowerUrl.matches(".*\\.(mp4|m4v)(?:\\?.*)?$")) ct = "video/mp4";
            else if (lowerUrl.matches(".*\\.webm(?:\\?.*)?$")) ct = "video/webm";
            else if (lowerUrl.matches(".*\\.mov(?:\\?.*)?$")) ct = "video/quicktime";
            else if (lowerUrl.matches(".*\\.mkv(?:\\?.*)?$")) ct = "video/x-matroska";
            else if (lowerUrl.matches(".*\\.mpd(?:\\?.*)?$")) ct = "application/dash+xml";
            else if (lowerUrl.matches(".*\\.mp3(?:\\?.*)?$")) ct = "audio/mpeg";
            else if (lowerUrl.matches(".*\\.(m4a|aac)(?:\\?.*)?$")) ct = "audio/mp4";
        }

        Map<String, String> outH = new HashMap<>();
        String acceptRanges = resp.header("Accept-Ranges");
        if (acceptRanges != null) outH.put("Accept-Ranges", acceptRanges);
        String contentRange = resp.header("Content-Range");
        if (contentRange != null) outH.put("Content-Range", contentRange);
        String contentLength = resp.header("Content-Length");
        if (contentLength != null) outH.put("Content-Length", contentLength);

        return new ProxyResult(resp.code(), ct, outH, null, resp);
    }

    private static String rewriteM3u8Playlist(String content, String baseUrl, String referer, String ua, String cookie, String origin) {
        StringBuilder sb = new StringBuilder();
        URI baseUri;
        try {
            baseUri = URI.create(baseUrl);
        } catch (Exception e) {
            return content;
        }
        String suffix = buildProxySuffix(referer, ua, cookie, origin);
        String[] lines = content.split("\\r?\\n");
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) {
                sb.append('\n');
                continue;
            }
            if (line.startsWith("#")) {
                if (line.contains("URI=\"")) {
                    Pattern uriPat = Pattern.compile("URI=\"([^\"]+)\"");
                    Matcher m = uriPat.matcher(line);
                    StringBuffer buf = new StringBuffer();
                    while (m.find()) {
                        String resolved = resolveUri(baseUri, m.group(1));
                        String proxied = "/api/proxy-stream?url=" + encodeUrl(resolved) + suffix;
                        m.appendReplacement(buf, Matcher.quoteReplacement("URI=\"" + proxied + "\""));
                    }
                    m.appendTail(buf);
                    sb.append(buf).append('\n');
                } else {
                    sb.append(raw).append('\n');
                }
                continue;
            }
            String resolved = resolveUri(baseUri, line);
            sb.append("/api/proxy-stream?url=").append(encodeUrl(resolved)).append(suffix).append('\n');
        }
        return sb.toString();
    }

    private static String resolveUri(URI baseUri, String ref) {
        try {
            return baseUri.resolve(ref).toString();
        } catch (Exception e) {
            return ref;
        }
    }

    private static String buildProxySuffix(String referer, String ua, String cookie, String origin) {
        StringBuilder sb = new StringBuilder();
        if (referer != null && !referer.isEmpty()) sb.append("&referer=").append(encodeUrl(referer));
        if (ua != null && !ua.isEmpty()) sb.append("&ua=").append(encodeUrl(ua));
        if (cookie != null && !cookie.isEmpty()) sb.append("&cookie=").append(encodeUrl(cookie));
        if (origin != null && !origin.isEmpty()) sb.append("&origin=").append(encodeUrl(origin));
        return sb.toString();
    }

    private static String encodeUrl(String val) {
        try {
            return URLEncoder.encode(val, "UTF-8");
        } catch (Exception e) {
            return val;
        }
    }
}
