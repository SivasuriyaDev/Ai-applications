package com.mxstudio.player.backend;

import android.content.Context;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;

public final class MoviesService {

    private static final String DYNAMIC_UPDATES_CACHE = "movies_dynamic_updates_v2.json";
    private static final String HOME_CACHE = "movies_home_v2.json";

    private static final ExecutorService POOL = Executors.newFixedThreadPool(5);
    private static final Object DB_LOCK = new Object();

    private static final Pattern BROKEN_IMG_RE = Pattern.compile("\\[redacted\\]|placeholder|no[-_]?poster|default[-_]?poster", Pattern.CASE_INSENSITIVE);
    private static final Pattern YEAR_RE = Pattern.compile("\\b(19\\d{2}|20\\d{2})\\b");
    private static final Pattern QUALITY_RE = Pattern.compile("\\b(2160p|4K|UHD|1080p|720p|480p|360p)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern INFO_HASH_RE = Pattern.compile("btih:([A-Za-z0-9]{32,40})", Pattern.CASE_INSENSITIVE);
    private static final Pattern YT_VIDEO_ID_RE = Pattern.compile("\"videoId\":\"([A-Za-z0-9_-]{11})\"");
    private static final Pattern SIZE_RE = Pattern.compile("([\\d.]+\\s*(?:GB|MB|GiB|MiB))", Pattern.CASE_INSENSITIVE);
    private static final Pattern SEQUEL_TAIL_RE = Pattern.compile("\\b([2-9])\\s*$");
    private static final Pattern SERIES_MARKER_RE = Pattern.compile(
        "\\b(?:s\\d{1,3}(?:\\s*e(?:p)?\\s*\\d+)?|season[\\s._-]*0?\\d{1,2}|ep(?:isode)?[\\s._-]*\\(?\\d+|all\\s*episodes?|complete\\s*series|web[\\s._-]*series|mini[\\s._-]*series)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static final String[] TAMILMV_TLDS = new String[] {
        "de", "pizza", "fi", "io", "yt", "fans", "nl", "vet", "cz", "wtf",
        "org", "ink", "cfd", "lol", "club", "icu", "biz", "net"
    };
    private static final String[] TAMILBLASTERS_TLDS = new String[] {
        "store", "shop", "love", "art", "dad", "click", "bond", "cam", "lol", "top", "fans", "ink", "org"
    };
    private static final String[] NETMIRROR_TLDS = new String[] {
        "film", "movie", "app", "live", "tv", "cc", "me", "one", "org", "net", "ink"
    };
    private static final String[] KNOWN_DIRECT_HOSTS = new String[] {
        "drive.google.com", "drive.usercontent.google.com", "docs.google.com",
        "pixeldrain.com", "pixeldrain.dev", "gofile.io", "buzzheavier.com",
        "archive.org", "mediafire.com", "dropbox.com", "dl.dropboxusercontent.com",
        "workers.dev", "r2.dev", "googleusercontent.com"
    };
    private static final String[] KNOWN_WRAPPER_HOSTS = new String[] {
        "gdflix", "gdtot", "driveleech", "driveseed", "hubcloud", "filepress",
        "appdrive", "kolop", "sharer.pw", "filebee", "vcloud", "gdlink",
        "ouo.io", "ouo.press", "gplinks", "shrinkme", "shrinkearn", "droplink",
        "tnlink", "rocklinks", "linksly", "cuty.io", "exe.io", "fc.lc", "clk.sh",
        "mdisk", "terabox", "streamtape", "dood", "filemoon", "mixdrop", "voe.sx",
        "uqload", "send.cm", "krakenfiles", "cyberloom", "stackmint", "inkvoyage",
        "messycloud", "juicybits"
    };
    private static final String[] IGNORED_TOPIC_HOSTS = new String[] {
        "1tamilmv.", "tamilmv.", "imdb.com", "youtube.com", "youtu.be", "facebook.com",
        "twitter.com", "x.com", "instagram.com", "imgur.com", "imgbb.com", "ibb.co",
        "postimg.cc", "postimages.org", "pixelbb.", "pixhost.", "imgbox.", "imagebam.",
        "turboimagehost.", "imgchili.", "imagetwist.", "gravatar.com", "wikipedia.org",
        "themoviedb.org", "t.me", "telegram.me", "telegram.dog", "whatsapp.com"
    };

    private static volatile boolean initialized = false;
    private static final Map<String, JSONObject> RECORDS_BY_ID = new LinkedHashMap<>();
    private static final Map<String, String> FAMILY_TITLE_YEAR_INDEX = new HashMap<>();
    private static final List<JSONObject> LINK_INDEX_LIST = new ArrayList<>();
    private static final Map<String, JSONObject> LINK_INDEX_BY_KEY = new HashMap<>();
    private static final String MIRRORS_CACHE = "active_mirrors.json";
    private static final String SCRAPER_CONFIG_CACHE = "scraper_config.json";
    private static final Map<String, String> ACTIVE_MIRRORS = new HashMap<>();
    private static final Map<String, String> DEFAULT_MIRRORS = new HashMap<>();
    private static final Map<String, Long> MIRROR_VERIFIED_AT = new HashMap<>();
    private static final Map<String, Long> MIRROR_LAST_PROBE_AT = new HashMap<>();
    private static final Map<String, String> MIRROR_VIA = new HashMap<>();
    private static final Set<String> CONFIGURED_MIRRORS = new LinkedHashSet<>();
    private static volatile long lastDailySyncAt = 0L;
    private static final List<String> LAST_SOURCES_CHECKED = new ArrayList<>();

    static {
        DEFAULT_MIRRORS.put("tamilmv", "https://www.1tamilmv.de");
        DEFAULT_MIRRORS.put("tamilblasters", "https://www.tamilblasters.store");
        DEFAULT_MIRRORS.put("netmirror", "https://netmirror.film");
        DEFAULT_MIRRORS.put("moviesda", "https://moviesda37.com");
        DEFAULT_MIRRORS.put("isaidub", "https://isaidubmovies.com");
        DEFAULT_MIRRORS.put("kuttymovies", "https://www.kuttymovies.love");
        ACTIVE_MIRRORS.putAll(DEFAULT_MIRRORS);
    }

    private MoviesService() {}

    public static void ensureInitialized(Context context) {
        if (initialized) return;
        synchronized (DB_LOCK) {
            if (initialized) return;
            loadCatalogRecords(context);
            loadMirrors(context);
            loadLinkIndex(context);
            initialized = true;
        }
    }

    private static void loadCatalogRecords(Context context) {
        try {
            String seedRaw = DiskCache.readSeedText(context, "tamilMasterCatalog.json");
            if (seedRaw != null) {
                JSONArray arr = new JSONArray(seedRaw);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject rec = arr.optJSONObject(i);
                    if (rec != null) upsertRecordLocked(rec);
                }
            }
        } catch (Exception ignored) {}

        // Seed updates
        try {
            String updSeed = DiskCache.readSeedText(context, "tamil-master-db-updates.json");
            if (updSeed != null) {
                JSONObject obj = new JSONObject(updSeed);
                lastDailySyncAt = Math.max(lastDailySyncAt, obj.optLong("lastDailySyncAt", 0L));
                JSONArray srcs = obj.optJSONArray("sourcesChecked");
                if (srcs != null) {
                    for (int i = 0; i < srcs.length(); i++) {
                        String s = srcs.optString(i, "");
                        if (!s.isEmpty() && !LAST_SOURCES_CHECKED.contains(s)) LAST_SOURCES_CHECKED.add(s);
                    }
                }
                JSONArray recs = obj.optJSONArray("records");
                if (recs != null) {
                    for (int i = 0; i < recs.length(); i++) {
                        JSONObject rec = recs.optJSONObject(i);
                        if (rec != null) upsertRecordLocked(rec);
                    }
                }
            }
        } catch (Exception ignored) {}

        // Dynamic updates saved on phone
        try {
            String dynRaw = DiskCache.readCacheText(context, DYNAMIC_UPDATES_CACHE);
            if (dynRaw != null) {
                JSONObject obj = new JSONObject(dynRaw);
                lastDailySyncAt = Math.max(lastDailySyncAt, obj.optLong("lastDailySyncAt", 0L));
                JSONArray recs = obj.optJSONArray("records");
                if (recs != null) {
                    for (int i = 0; i < recs.length(); i++) {
                        JSONObject rec = recs.optJSONObject(i);
                        if (rec != null) upsertRecordLocked(rec);
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private static void loadMirrors(Context context) {
        ACTIVE_MIRRORS.clear();
        ACTIVE_MIRRORS.putAll(DEFAULT_MIRRORS);
        CONFIGURED_MIRRORS.clear();
        MIRROR_VERIFIED_AT.clear();
        MIRROR_VIA.clear();
        try {
            String raw = DiskCache.readCacheOrSeed(context, MIRRORS_CACHE, "active-mirrors.json");
            if (raw != null && !raw.trim().isEmpty()) {
                JSONObject obj = new JSONObject(raw);
                JSONObject mirrors = obj.optJSONObject("mirrors");
                if (mirrors == null) mirrors = obj;
                for (String key : Arrays.asList("tamilmv", "tamilblasters", "netmirror", "moviesda", "isaidub", "kuttymovies")) {
                    Object entry = mirrors.opt(key);
                    String val = "";
                    String via = "seed";
                    long verifiedAt = 0L;
                    if (entry instanceof JSONObject) {
                        JSONObject eo = (JSONObject) entry;
                        val = eo.optString("origin", "");
                        via = eo.optString("via", "probe");
                        verifiedAt = eo.optLong("verifiedAt", 0L);
                    } else if (entry instanceof String) {
                        val = (String) entry;
                        via = "manual";
                    }
                    if (val.startsWith("https://")) {
                        ACTIVE_MIRRORS.put(key, val.replaceAll("/+$", ""));
                        MIRROR_VIA.put(key, via);
                        if (verifiedAt > 0L) MIRROR_VERIFIED_AT.put(key, verifiedAt);
                        if ("manual".equalsIgnoreCase(via)) {
                            CONFIGURED_MIRRORS.add(key);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private static void loadLinkIndex(Context context) {
        LINK_INDEX_LIST.clear();
        LINK_INDEX_BY_KEY.clear();
        try {
            String raw = DiskCache.readSeedText(context, "movie-link-index.json");
            if (raw == null || raw.trim().isEmpty()) return;
            JSONObject obj = new JSONObject(raw);
            Object entriesObj = obj.opt("entries");
            if (entriesObj instanceof JSONArray) {
                JSONArray arr = (JSONArray) entriesObj;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject e = arr.optJSONObject(i);
                    if (e != null) indexLinkEntryLocked(e);
                }
            } else if (entriesObj instanceof JSONObject) {
                JSONObject entries = (JSONObject) entriesObj;
                JSONArray names = entries.names();
                if (names != null) {
                    for (int i = 0; i < names.length(); i++) {
                        String k = names.optString(i, "");
                        JSONObject e = entries.optJSONObject(k);
                        if (e != null) {
                            LINK_INDEX_BY_KEY.put(k.toLowerCase(Locale.US), e);
                            indexLinkEntryLocked(e);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
    }

    private static void indexLinkEntryLocked(JSONObject e) {
        LINK_INDEX_LIST.add(e);
        String mid = e.optString("movieId", "").trim();
        String iid = e.optString("imdbId", "").trim();
        String ttl = normalizeTitle(e.optString("title", ""));
        if (!mid.isEmpty()) LINK_INDEX_BY_KEY.put("id:" + mid.toLowerCase(Locale.US), e);
        if (!iid.isEmpty()) LINK_INDEX_BY_KEY.put("id:" + iid.toLowerCase(Locale.US), e);
        if (ttl.length() >= 2) {
            String yr = e.optString("year", "").trim();
            if (!yr.isEmpty()) LINK_INDEX_BY_KEY.put("ty:" + ttl + "::" + yr, e);
            if (!LINK_INDEX_BY_KEY.containsKey("t:" + ttl)) {
                LINK_INDEX_BY_KEY.put("t:" + ttl, e);
            }
        }
    }

    private static boolean upsertRecordLocked(JSONObject raw) {
        try {
            String id = raw.optString("i", "").trim();
            String name = raw.optString("n", "").trim();
            int year = raw.optInt("y", 2025);
            String cat = raw.optString("c", "tm").trim();
            if (id.isEmpty() || name.isEmpty()) return false;

            String family = (cat.equals("ts") || cat.equals("ds")) ? "series" : "movie";
            String normKey = family + "::" + normalizeTitle(name) + "::" + year;

            String targetId = id;
            boolean isNew = true;
            if (RECORDS_BY_ID.containsKey(id)) {
                isNew = false;
            } else if (FAMILY_TITLE_YEAR_INDEX.containsKey(normKey)) {
                targetId = FAMILY_TITLE_YEAR_INDEX.get(normKey);
                isNew = false;
            }

            JSONObject existing = RECORDS_BY_ID.get(targetId);
            if (existing == null) {
                JSONObject clean = new JSONObject(raw.toString());
                clean.put("p", sanitizeImgUrl(clean.optString("p", "")));
                clean.put("b", sanitizeImgUrl(clean.optString("b", "")));
                if (clean.optString("p").isEmpty()) clean.remove("p");
                if (clean.optString("b").isEmpty()) clean.remove("b");
                RECORDS_BY_ID.put(targetId, clean);
                FAMILY_TITLE_YEAR_INDEX.put(normKey, targetId);
                return true;
            }

            // Enrich existing
            if (existing.optString("p").isEmpty()) {
                String p = sanitizeImgUrl(raw.optString("p", ""));
                if (!p.isEmpty()) existing.put("p", p);
            }
            if (existing.optString("b").isEmpty()) {
                String b = sanitizeImgUrl(raw.optString("b", ""));
                if (!b.isEmpty()) existing.put("b", b);
            }
            if (existing.optString("d").isEmpty() && !raw.optString("d").isEmpty()) existing.put("d", raw.optString("d"));
            if (existing.optString("r").isEmpty() && !raw.optString("r").isEmpty()) existing.put("r", raw.optString("r"));
            if (existing.optString("topicUrl").isEmpty() && !raw.optString("topicUrl").isEmpty()) existing.put("topicUrl", raw.optString("topicUrl"));
            if (raw.optLong("addedAt", 0L) > existing.optLong("addedAt", 0L)) existing.put("addedAt", raw.optLong("addedAt"));
            if (raw.optBoolean("daily", false)) existing.put("daily", true);
            return isNew;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static String sanitizeImgUrl(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (!t.startsWith("http")) return "";
        if (BROKEN_IMG_RE.matcher(t).find()) return "";
        return t.replaceFirst("(?i)^https?://live\\.metahub\\.space/", "https://images.metahub.space/");
    }

    private static String normalizeTitle(String s) {
        return s.toLowerCase(Locale.US).replace("&", " and ").replaceAll("[^a-z0-9]", "");
    }

    public static JSONObject toCatalogItem(JSONObject rec) {
        JSONObject item = new JSONObject();
        try {
            String id = rec.optString("i");
            String name = rec.optString("n");
            int year = rec.optInt("y", 2025);
            String cat = rec.optString("c", "tm");
            boolean isImdb = id.startsWith("tt");
            boolean isSeries = cat.equals("ts") || cat.equals("ds");
            boolean isDubbed = cat.equals("dm") || cat.equals("ds");

            String p = sanitizeImgUrl(rec.optString("p", ""));
            if (p.isEmpty() && isImdb) p = "https://images.metahub.space/poster/medium/" + id + "/img";
            String b = sanitizeImgUrl(rec.optString("b", ""));
            if (b.isEmpty() && isImdb) b = "https://images.metahub.space/background/medium/" + id + "/img";
            if (b.isEmpty()) b = p;

            String label;
            String audioBadge;
            String contentCategory;
            switch (cat) {
                case "ts":
                    label = "Tamil Series";
                    audioBadge = "TAMIL";
                    contentCategory = "tamil_series";
                    break;
                case "dm":
                    label = "Tamil Dubbed";
                    audioBadge = "TAMIL DUB";
                    contentCategory = "dubbed_movie";
                    break;
                case "ds":
                    label = "Dubbed Series";
                    audioBadge = "TAMIL DUB";
                    contentCategory = "dubbed_series";
                    break;
                default:
                    label = "Tamil Movies";
                    audioBadge = "TAMIL";
                    contentCategory = "tamil_movie";
                    break;
            }

            item.put("id", id);
            if (isImdb) {
                item.put("imdbId", id);
                item.put("imdbUrl", "https://www.imdb.com/title/" + id + "/");
            }
            if (!rec.optString("topicUrl").isEmpty()) item.put("topicUrl", rec.optString("topicUrl"));
            item.put("name", name);
            if (!p.isEmpty()) item.put("posterUrl", p);
            if (!b.isEmpty()) item.put("backgroundUrl", b);
            item.put("releaseYear", String.valueOf(year));
            String desc = rec.optString("d", "");
            if (desc.isEmpty()) desc = name + " (" + year + ") · " + label;
            item.put("description", desc);
            if (!rec.optString("r").isEmpty()) item.put("imdbRating", rec.optString("r"));
            if (rec.has("g")) item.put("genres", rec.optJSONArray("g"));
            if (!rec.optString("rt").isEmpty()) item.put("runtime", rec.optString("rt"));
            item.put("catalogSource", label);
            item.put("qualityBadge", year >= 2025 ? (year + " NEW") : (year >= 2020 ? "HD" : "CLASSIC"));
            item.put("audioBadge", audioBadge);
            item.put("isMultiAudio", isDubbed);
            item.put("hasTamilAudio", true);
            item.put("isSeries", isSeries);
            item.put("isDubbed", isDubbed);
            item.put("isDailyRelease", rec.optBoolean("daily", false) || year >= 2025);
            item.put("contentCategory", contentCategory);
            if (rec.has("addedAt")) item.put("addedAt", rec.optLong("addedAt"));
        } catch (Exception ignored) {}
        return item;
    }

    public static JSONObject getDatabaseStats() {
        JSONObject stats = new JSONObject();
        int tm = 0, ts = 0, dm = 0, ds = 0, daily = 0;
        int d2020 = 0, d2010 = 0, d2000 = 0, d1990 = 0, d1980 = 0;
        synchronized (DB_LOCK) {
            for (JSONObject rec : RECORDS_BY_ID.values()) {
                String c = rec.optString("c", "tm");
                int y = rec.optInt("y", 2020);
                if (c.equals("ts")) ts++;
                else if (c.equals("dm")) dm++;
                else if (c.equals("ds")) ds++;
                else tm++;
                if (rec.optBoolean("daily", false) || y >= 2025) daily++;
                if (y >= 2020) d2020++;
                else if (y >= 2010) d2010++;
                else if (y >= 2000) d2000++;
                else if (y >= 1990) d1990++;
                else d1980++;
            }
            try {
                stats.put("total", RECORDS_BY_ID.size());
                stats.put("tamilMovies", tm);
                stats.put("tamilSeries", ts);
                stats.put("dubbedMovies", dm);
                stats.put("dubbedSeries", ds);
                stats.put("dailyReleases", daily);
                stats.put("yearMin", 1980);
                stats.put("yearMax", 2026);
                JSONObject dec = new JSONObject();
                dec.put("2020s", d2020);
                dec.put("2010s", d2010);
                dec.put("2000s", d2000);
                dec.put("1990s", d1990);
                dec.put("1980s", d1980);
                stats.put("byDecade", dec);
                stats.put("lastDailySyncAt", lastDailySyncAt > 0 ? lastDailySyncAt : System.currentTimeMillis());
            } catch (Exception ignored) {}
        }
        return stats;
    }

    public static JSONObject getHome(Context context, boolean forceRefresh) {
        ensureInitialized(context);
        if (!forceRefresh) {
            try {
                String cachedHome = DiskCache.readCacheOrSeed(context, HOME_CACHE, "movies-home.json");
                if (cachedHome != null) {
                    JSONObject obj = new JSONObject(cachedHome);
                    if (obj.optJSONArray("sections") != null && obj.optJSONArray("sections").length() > 0) {
                        obj.put("databaseStats", getDatabaseStats());
                        return obj;
                    }
                }
            } catch (Exception ignored) {}
        }

        JSONObject built = buildHomePayload();
        DiskCache.writeCacheText(context, HOME_CACHE, built.toString());
        return built;
    }

    private static JSONObject buildHomePayload() {
        JSONObject home = new JSONObject();
        List<JSONObject> allRecs;
        synchronized (DB_LOCK) {
            allRecs = new ArrayList<>(RECORDS_BY_ID.values());
        }
        allRecs.sort((a, b) -> {
            int yDiff = Integer.compare(b.optInt("y", 2000), a.optInt("y", 2000));
            if (yDiff != 0) return yDiff;
            long aDiff = Long.compare(b.optLong("addedAt", 0L), a.optLong("addedAt", 0L));
            if (aDiff != 0) return (int) aDiff;
            return Double.compare(parseRating(b.optString("r", "0")), parseRating(a.optString("r", "0")));
        });

        JSONArray sections = new JSONArray();
        JSONArray banners = new JSONArray();

        JSONArray dailyArr = new JSONArray();
        JSONArray tmArr = new JSONArray();
        JSONArray tsArr = new JSONArray();
        JSONArray dmArr = new JSONArray();
        JSONArray dsArr = new JSONArray();
        JSONArray topRatedArr = new JSONArray();
        JSONArray marvelArr = new JSONArray();

        for (JSONObject r : allRecs) {
            String c = r.optString("c", "tm");
            int y = r.optInt("y", 2020);
            boolean hasPoster = !sanitizeImgUrl(r.optString("p", "")).isEmpty() || r.optString("i").startsWith("tt");
            JSONObject item = toCatalogItem(r);

            if ((r.optBoolean("daily", false) || y >= 2025) && dailyArr.length() < 36) {
                dailyArr.put(item);
                if (hasPoster && banners.length() < 12) banners.put(item);
            }
            if (c.equals("tm") && tmArr.length() < 36) tmArr.put(item);
            if (c.equals("ts") && tsArr.length() < 30) tsArr.put(item);
            if (c.equals("dm") && dmArr.length() < 36) dmArr.put(item);
            if (c.equals("ds") && dsArr.length() < 30) dsArr.put(item);

            String titleLow = r.optString("n", "").toLowerCase(Locale.US);
            if ((titleLow.contains("avengers") || titleLow.contains("spider-man") || titleLow.contains("iron man")
                || titleLow.contains("deadpool") || titleLow.contains("captain") || titleLow.contains("thor")
                || titleLow.contains("marvel") || titleLow.contains("x-men")) && marvelArr.length() < 24) {
                marvelArr.put(item);
            }
        }

        List<JSONObject> byRating = new ArrayList<>(allRecs);
        byRating.sort((a, b) -> Double.compare(parseRating(b.optString("r", "0")), parseRating(a.optString("r", "0"))));
        for (int i = 0; i < byRating.size() && topRatedArr.length() < 30; i++) {
            if (parseRating(byRating.get(i).optString("r", "0")) >= 7.5) {
                topRatedArr.put(toCatalogItem(byRating.get(i)));
            }
        }

        try {
            if (dailyArr.length() > 0) sections.put(makeSection("db_daily_releases", "Daily Releases & 2025–2026 New Arrivals", "Latest updated Tamil & Dubbed releases with IMDb verification", "Daily Sync", dailyArr));
            if (tmArr.length() > 0) sections.put(makeSection("db_tamil_latest", "Tamil Movies (1980–2026)", "Complete verified Tamil cinema collection", "Master DB", tmArr));
            if (tsArr.length() > 0) sections.put(makeSection("db_tamil_web_series", "Tamil Web Series", "Top Tamil streaming originals & episodic series", "Tamil Series", tsArr));
            if (dmArr.length() > 0) sections.put(makeSection("db_dubbed_movies", "Tamil Dubbed Hollywood & Pan-India", "Dual-audio & Tamil dubbed blockbuster cinema", "Tamil Dubbed", dmArr));
            if (dsArr.length() > 0) sections.put(makeSection("db_dubbed_series", "Tamil Dubbed Web Series", "Global hit shows dubbed in Tamil", "Dubbed Series", dsArr));
            if (marvelArr.length() > 0) sections.put(makeSection("db_marvel_mcu", "Marvel & Superhero Universe (Tamil Dub)", "MCU & Spider-Verse collection in Tamil", "Marvel Hub", marvelArr));
            if (topRatedArr.length() > 0) sections.put(makeSection("db_tamil_top_rated", "IMDb Top Rated Picks", "Highest-rated Tamil & Dubbed titles (1980–2026)", "IMDb Top", topRatedArr));

            home.put("sections", sections);
            home.put("heroBanners", banners);
            home.put("databaseStats", getDatabaseStats());
            home.put("activeSourceSummary", "Master DB (" + allRecs.size() + " Titles · 1980–2026)");
            home.put("usedFallbackOnly", false);
            home.put("tamilmvActiveMirror", ACTIVE_MIRRORS.get("tamilmv"));
            home.put("tamilmvSyncedAt", System.currentTimeMillis());
            home.put("dailySyncedAt", System.currentTimeMillis());
            home.put("tamilmvSignature", "android_" + allRecs.size());
        } catch (Exception ignored) {}
        return home;
    }

    private static JSONObject makeSection(String id, String title, String subtitle, String sourceTag, JSONArray movies) throws Exception {
        JSONObject s = new JSONObject();
        s.put("id", id);
        s.put("title", title);
        s.put("subtitle", subtitle);
        s.put("sourceTag", sourceTag);
        s.put("movies", movies);
        return s;
    }

    public static JSONObject queryDatabase(Context context, String category, String decade, int yearFrom, int yearTo, String genre, double minRating, String sort, String q, int page, int limit) {
        ensureInitialized(context);
        List<JSONObject> all;
        synchronized (DB_LOCK) {
            all = new ArrayList<>(RECORDS_BY_ID.values());
        }
        String qLower = q != null ? q.trim().toLowerCase(Locale.US) : "";
        String genreLower = genre != null ? genre.trim().toLowerCase(Locale.US) : "";
        List<JSONObject> filtered = new ArrayList<>();

        for (JSONObject r : all) {
            String c = r.optString("c", "tm");
            int y = r.optInt("y", 2020);

            if ("tamil_movie".equals(category) && !c.equals("tm")) continue;
            if ("tamil_series".equals(category) && !c.equals("ts")) continue;
            if ("dubbed_movie".equals(category) && !c.equals("dm")) continue;
            if ("dubbed_series".equals(category) && !c.equals("ds")) continue;
            if ("daily".equals(category) && !r.optBoolean("daily", false) && y < 2025) continue;

            if ("2020s".equals(decade) && y < 2020) continue;
            if ("2010s".equals(decade) && (y < 2010 || y > 2019)) continue;
            if ("2000s".equals(decade) && (y < 2000 || y > 2009)) continue;
            if ("1990s".equals(decade) && (y < 1990 || y > 1999)) continue;
            if ("1980s".equals(decade) && (y < 1980 || y > 1989)) continue;

            if (yearFrom > 0 && y < yearFrom) continue;
            if (yearTo > 0 && y > yearTo) continue;
            if (minRating > 0 && parseRating(r.optString("r", "0")) < minRating) continue;

            if (!genreLower.isEmpty() && !"all".equals(genreLower)) {
                JSONArray gs = r.optJSONArray("g");
                boolean matchedGenre = false;
                if (gs != null) {
                    for (int i = 0; i < gs.length(); i++) {
                        if (gs.optString(i, "").toLowerCase(Locale.US).contains(genreLower)) {
                            matchedGenre = true;
                            break;
                        }
                    }
                }
                if (!matchedGenre) continue;
            }

            if (!qLower.isEmpty()) {
                String hay = (r.optString("n") + " " + r.optString("d") + " " + y + " " + r.optString("i")).toLowerCase(Locale.US);
                if (!hay.contains(qLower)) continue;
            }
            filtered.add(r);
        }

        if ("year_asc".equals(sort)) {
            filtered.sort(Comparator.comparingInt(a -> a.optInt("y", 2000)));
        } else if ("rating".equals(sort)) {
            filtered.sort((a, b) -> Double.compare(parseRating(b.optString("r", "0")), parseRating(a.optString("r", "0"))));
        } else if ("az".equals(sort)) {
            filtered.sort(Comparator.comparing(a -> a.optString("n", "")));
        } else {
            filtered.sort((a, b) -> {
                int yDiff = Integer.compare(b.optInt("y", 2000), a.optInt("y", 2000));
                if (yDiff != 0) return yDiff;
                return Long.compare(b.optLong("addedAt", 0L), a.optLong("addedAt", 0L));
            });
        }

        int safeLimit = Math.max(1, Math.min(100, limit));
        int total = filtered.size();
        int totalPages = Math.max(1, (int) Math.ceil(total / (double) safeLimit));
        int safePage = Math.max(1, Math.min(totalPages, page));
        int start = (safePage - 1) * safeLimit;
        int end = Math.min(total, start + safeLimit);

        JSONArray items = new JSONArray();
        for (int i = start; i < end; i++) {
            items.put(toCatalogItem(filtered.get(i)));
        }

        JSONObject resp = new JSONObject();
        try {
            resp.put("items", items);
            resp.put("total", total);
            resp.put("page", safePage);
            resp.put("limit", safeLimit);
            resp.put("totalPages", totalPages);
            resp.put("hasMore", safePage < totalPages);
            resp.put("stats", getDatabaseStats());
        } catch (Exception ignored) {}
        return resp;
    }

    public static JSONObject search(Context context, String query) {
        ensureInitialized(context);
        JSONObject resp = new JSONObject();
        JSONArray metas = new JSONArray();
        try {
            if (query == null || query.trim().isEmpty()) {
                resp.put("metas", metas);
                return resp;
            }
            String qLower = query.trim().toLowerCase(Locale.US);
            List<JSONObject> matches = new ArrayList<>();
            synchronized (DB_LOCK) {
                for (JSONObject r : RECORDS_BY_ID.values()) {
                    String name = r.optString("n", "").toLowerCase(Locale.US);
                    if (name.contains(qLower) || r.optString("i", "").equalsIgnoreCase(qLower)) {
                        matches.add(r);
                    }
                }
            }
            matches.sort((a, b) -> {
                String na = a.optString("n", "").toLowerCase(Locale.US);
                String nb = b.optString("n", "").toLowerCase(Locale.US);
                boolean aExact = na.equals(qLower) || na.startsWith(qLower);
                boolean bExact = nb.equals(qLower) || nb.startsWith(qLower);
                if (aExact != bExact) return aExact ? -1 : 1;
                return Integer.compare(b.optInt("y", 2000), a.optInt("y", 2000));
            });

            Set<String> seenIds = new LinkedHashSet<>();
            for (int i = 0; i < matches.size() && metas.length() < 100; i++) {
                JSONObject item = toCatalogItem(matches.get(i));
                seenIds.add(item.optString("id"));
                metas.put(item);
            }

            // Live IMDb suggestion supplement if needed
            if (metas.length() < 8 && qLower.length() >= 2) {
                List<JSONObject> imdbExtra = queryImdbSuggestions(query.trim());
                for (JSONObject item : imdbExtra) {
                    if (!seenIds.contains(item.optString("id"))) {
                        seenIds.add(item.optString("id"));
                        metas.put(item);
                    }
                }
            }
            resp.put("metas", metas);
            resp.put("fetchedAt", System.currentTimeMillis());
        } catch (Exception ignored) {}
        return resp;
    }

    public static JSONObject syncDaily(Context context) {
        ensureInitialized(context);
        int newlyAdded = 0;
        List<String> sources = new ArrayList<>();

        // 1. Live MediaFusion Tamil
        try {
            String mfRaw = NetClient.getText("https://mediafusion.elfhosted.com/catalog/movie/mediafusion_search_movies.json?extra=genre=Tamil", Collections.emptyMap(), 8000);
            JSONObject mf = new JSONObject(mfRaw);
            JSONArray metas = mf.optJSONArray("metas");
            if (metas != null && metas.length() > 0) {
                sources.add("MediaFusion");
                synchronized (DB_LOCK) {
                    for (int i = 0; i < Math.min(80, metas.length()); i++) {
                        JSONObject m = metas.optJSONObject(i);
                        if (m == null) continue;
                        String id = m.optString("id");
                        String name = m.optString("name");
                        int year = parseYear(m.optString("releaseInfo", "2026"));
                        if (id.startsWith("tt") && !name.isEmpty()) {
                            JSONObject rec = new JSONObject();
                            rec.put("i", id);
                            rec.put("n", name);
                            rec.put("y", year);
                            rec.put("c", "tm");
                            rec.put("p", m.optString("poster", ""));
                            rec.put("b", m.optString("background", ""));
                            rec.put("d", m.optString("description", ""));
                            rec.put("r", m.optString("imdbRating", ""));
                            rec.put("daily", year >= 2025);
                            rec.put("addedAt", System.currentTimeMillis());
                            if (upsertRecordLocked(rec)) newlyAdded++;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}

        // 2. Live 1TamilMV recent RSS/forum topics (with automatic mirror rotation!)
        try {
            String activeBase = discoverAndRotateMirror(context, "tamilmv", false);
            List<String> candidates = getOrderedMirrorCandidates("tamilmv");
            String workingBase = activeBase;
            String html = "";
            for (int i = 0; i < Math.min(6, candidates.size()); i++) {
                String candBase = candidates.get(i);
                try {
                    Map<String, String> hdrs = Collections.singletonMap("Referer", candBase + "/");
                    String attempt = NetClient.getText(candBase + "/index.php", hdrs, 7500);
                    if (isValidMirrorHtml("tamilmv", attempt)) {
                        html = attempt;
                        workingBase = candBase;
                        recordMirrorDiscovered(context, "tamilmv", candBase, "probe");
                        break;
                    }
                } catch (Exception ignored) {}
            }
            if (!html.isEmpty()) {
                Document doc = Jsoup.parse(html, workingBase);
                int scraped = 0;
                for (Element a : doc.select("a[href*=/forums/topic/]")) {
                    String text = a.text().replaceAll("\\s+", " ").trim();
                    String href = a.absUrl("href");
                    if (text.length() < 5 || href.isEmpty()) continue;
                    Matcher ym = YEAR_RE.matcher(text);
                    if (!ym.find()) continue;
                    int year = Integer.parseInt(ym.group(1));
                    if (year < 2024) continue;
                    String cleanTitle = text.substring(0, ym.start()).replaceAll("[\\(\\[\\-–]+$", "").trim();
                    if (cleanTitle.length() < 2) continue;
                    boolean isSeries = SERIES_MARKER_RE.matcher(text).find();
                    boolean isDub = text.toLowerCase(Locale.US).contains("dubbed")
                        || text.toLowerCase(Locale.US).contains("hindi")
                        || text.toLowerCase(Locale.US).contains("telugu");
                    String cat = isSeries ? (isDub ? "ds" : "ts") : (isDub ? "dm" : "tm");
                    String id = "tmv_" + Math.abs(href.hashCode());
                    JSONObject rec = new JSONObject();
                    rec.put("i", id);
                    rec.put("n", cleanTitle);
                    rec.put("y", year);
                    rec.put("c", cat);
                    rec.put("topicUrl", href);
                    rec.put("daily", true);
                    rec.put("addedAt", System.currentTimeMillis());
                    synchronized (DB_LOCK) {
                        if (upsertRecordLocked(rec)) newlyAdded++;
                    }
                    scraped++;
                    if (scraped >= 45) break;
                }
                if (scraped > 0) sources.add("1TamilMV");
            }
        } catch (Exception ignored) {}

        lastDailySyncAt = System.currentTimeMillis();
        for (String s : sources) {
            if (!LAST_SOURCES_CHECKED.contains(s)) LAST_SOURCES_CHECKED.add(s);
        }

        // Persist dynamic updates
        persistDynamicRecords(context);
        JSONObject rebuiltHome = buildHomePayload();
        DiskCache.writeCacheText(context, HOME_CACHE, rebuiltHome.toString());

        JSONObject snap = getDailyUpdatesSnapshot(context, newlyAdded);
        try {
            snap.put("stats", rebuiltHome.optJSONObject("databaseStats"));
            snap.put("sections", rebuiltHome.optJSONArray("sections"));
            snap.put("heroBanners", rebuiltHome.optJSONArray("heroBanners"));
        } catch (Exception ignored) {}
        return snap;
    }

    public static JSONObject getDailyUpdatesSnapshot(Context context, int newlyAdded) {
        ensureInitialized(context);
        List<JSONObject> daily = new ArrayList<>();
        synchronized (DB_LOCK) {
            for (JSONObject r : RECORDS_BY_ID.values()) {
                if (r.optBoolean("daily", false) || r.optInt("y", 2000) >= 2025) {
                    daily.add(r);
                }
            }
        }
        daily.sort((a, b) -> {
            int yDiff = Integer.compare(b.optInt("y", 2000), a.optInt("y", 2000));
            if (yDiff != 0) return yDiff;
            return Long.compare(b.optLong("addedAt", 0L), a.optLong("addedAt", 0L));
        });

        JSONArray items = new JSONArray();
        JSONArray banners = new JSONArray();
        for (int i = 0; i < daily.size() && items.length() < 60; i++) {
            JSONObject item = toCatalogItem(daily.get(i));
            items.put(item);
            if (banners.length() < 12) banners.put(item);
        }
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("syncedAt", lastDailySyncAt > 0 ? lastDailySyncAt : System.currentTimeMillis());
            out.put("newlyAddedCount", newlyAdded);
            out.put("totalDailyCount", daily.size());
            out.put("items", items);
            out.put("banners", banners);
            out.put("sourcesChecked", new JSONArray(LAST_SOURCES_CHECKED));
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject getTamilMvLatest(Context context, boolean forceRefresh) {
        ensureInitialized(context);
        if (forceRefresh) {
            syncDaily(context);
        }
        JSONObject home = getHome(context, false);
        JSONArray secs = home.optJSONArray("sections");
        JSONArray dailyOnly = new JSONArray();
        if (secs != null && secs.length() > 0) {
            dailyOnly.put(secs.optJSONObject(0));
        }
        JSONObject out = new JSONObject();
        try {
            out.put("tamil", new JSONArray());
            out.put("hollywood", new JSONArray());
            out.put("dubbed", new JSONArray());
            out.put("sections", dailyOnly);
            out.put("signature", home.optString("tamilmvSignature", "android_sync"));
            out.put("syncedAt", System.currentTimeMillis());
            out.put("mirrorUsed", ACTIVE_MIRRORS.get("tamilmv"));
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject getMeta(Context context, String id, String imdbParam, String titleParam, String yearParam, boolean isSeries) {
        ensureInitialized(context);
        JSONObject dbRec = null;
        synchronized (DB_LOCK) {
            dbRec = RECORDS_BY_ID.get(id);
            if (dbRec == null && imdbParam != null && !imdbParam.isEmpty()) dbRec = RECORDS_BY_ID.get(imdbParam);
        }
        String targetImdb = id.startsWith("tt") ? id : (imdbParam != null && imdbParam.startsWith("tt") ? imdbParam : "");
        JSONObject item = dbRec != null ? toCatalogItem(dbRec) : new JSONObject();
        String name = item.optString("name", titleParam != null ? titleParam : "");
        String year = item.optString("releaseYear", yearParam != null ? yearParam : "");

        if (!targetImdb.isEmpty()) {
            try {
                String path = isSeries ? "series" : "movie";
                String raw = NetClient.getText("https://v3-cinemeta.strem.io/meta/" + path + "/" + encodeUrl(targetImdb) + ".json", Collections.emptyMap(), 6000);
                JSONObject meta = new JSONObject(raw).optJSONObject("meta");
                if (meta != null) {
                    if (name.isEmpty()) name = meta.optString("name", name);
                    if (!meta.optString("poster").isEmpty()) item.put("posterUrl", sanitizeImgUrl(meta.optString("poster")));
                    if (!meta.optString("background").isEmpty()) item.put("backgroundUrl", sanitizeImgUrl(meta.optString("background")));
                    if (!meta.optString("description").isEmpty()) item.put("description", meta.optString("description"));
                    if (!meta.optString("imdbRating").isEmpty()) item.put("imdbRating", meta.optString("imdbRating"));
                    if (!meta.optString("runtime").isEmpty()) item.put("runtime", meta.optString("runtime"));
                    if (meta.has("genres")) item.put("genres", meta.optJSONArray("genres"));
                }
            } catch (Exception ignored) {}
        }

        JSONArray trailers = fetchYouTubeTrailers(name, year, isSeries);
        try {
            item.put("id", id);
            if (!targetImdb.isEmpty()) item.put("imdbId", targetImdb);
            item.put("name", name);
            item.put("releaseYear", year);
            item.put("trailers", trailers);
            if (trailers.length() > 0) {
                item.put("primaryTrailerYtId", trailers.getJSONObject(0).optString("ytId"));
            }
            JSONObject resp = new JSONObject();
            resp.put("meta", item);
            return resp;
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public static JSONObject getTrailersResponse(String title, String year, boolean isSeries) {
        JSONArray list = fetchYouTubeTrailers(title, year, isSeries);
        JSONObject resp = new JSONObject();
        try {
            resp.put("trailers", list);
            resp.put("count", list.length());
        } catch (Exception ignored) {}
        return resp;
    }

    private static JSONArray fetchYouTubeTrailers(String title, String year, boolean isSeries) {
        JSONArray out = new JSONArray();
        if (title == null || title.trim().isEmpty()) return out;
        String clean = cleanTitleForTrailer(title);
        if (clean.isEmpty()) clean = title.trim();
        Set<String> seen = new LinkedHashSet<>();

        String[] queries = new String[] {
            clean + (year != null && !year.isEmpty() ? " " + year : "") + (isSeries ? " series official trailer" : " official trailer"),
            clean + " tamil trailer"
        };

        for (String q : queries) {
            if (out.length() >= 4) break;
            // 1. Primary: YouTube InnerTube WEB search API (bypasses consent wall)
            try {
                JSONObject req = new JSONObject();
                req.put("query", q);
                JSONObject ctx = new JSONObject();
                JSONObject client = new JSONObject();
                client.put("clientName", "WEB");
                client.put("clientVersion", "2.20241126.01.00");
                client.put("hl", "en");
                client.put("gl", "IN");
                ctx.put("client", client);
                req.put("context", ctx);

                String jsonResp = NetClient.postJson(
                    "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                    req.toString(),
                    Collections.singletonMap("User-Agent", NetClient.BROWSER_UA),
                    7000
                );
                extractYtMatchesFromText(jsonResp, clean, out, seen);
            } catch (Exception ignored) {}

            // 2. Fallback: direct YouTube results HTML scrape
            if (out.length() == 0) {
                try {
                    String html = NetClient.getText(
                        "https://www.youtube.com/results?search_query=" + encodeUrl(q),
                        Collections.emptyMap(),
                        7000
                    );
                    extractYtMatchesFromText(html, clean, out, seen);
                } catch (Exception ignored) {}
            }
        }
        return out;
    }

    private static void extractYtMatchesFromText(String raw, String title, JSONArray out, Set<String> seen) {
        if (raw == null || raw.isEmpty()) return;
        Matcher m = YT_VIDEO_ID_RE.matcher(raw);
        while (m.find() && seen.size() < 5) {
            String ytId = m.group(1);
            if (!seen.add(ytId)) continue;
            try {
                JSONObject tr = new JSONObject();
                tr.put("id", "yt_" + ytId);
                tr.put("ytId", ytId);
                tr.put("title", title + " — Official Trailer");
                tr.put("thumbnailUrl", "https://i.ytimg.com/vi/" + ytId + "/hqdefault.jpg");
                tr.put("type", "Trailer");
                tr.put("embedUrl", "https://www.youtube.com/embed/" + ytId);
                tr.put("watchUrl", "https://www.youtube.com/watch?v=" + ytId);
                out.put(tr);
            } catch (Exception ignored) {}
        }
    }

    private static String cleanTitleForTrailer(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("\\[[^\\]]*\\]|\\([^)]*\\)|\\{[^}]*\\}", " ")
            .replaceAll("(?i)\\b(1080p|720p|480p|2160p|4k|uhd|web-?dl|webrip|hdrip|bluray|hevc|x264|x265|tamil\\s*dubbed|dual\\s*audio|multi\\s*audio)\\b", " ")
            .replaceAll("\\s+", " ")
            .trim();
        return cleaned;
    }

    public static JSONObject getStreams(Context context, String rawId, String imdbHint, String titleHint, String yearHint, String topicUrlHint, String type, int season, int episode, boolean tamilOnly) {
        ensureInitialized(context);
        JSONObject dbRec = null;
        synchronized (DB_LOCK) {
            dbRec = RECORDS_BY_ID.get(rawId);
            if (dbRec == null && imdbHint != null && !imdbHint.isEmpty()) dbRec = RECORDS_BY_ID.get(imdbHint);
        }

        String title = (titleHint != null && !titleHint.isEmpty()) ? titleHint : (dbRec != null ? dbRec.optString("n", "") : "");
        String year = (yearHint != null && !yearHint.isEmpty()) ? yearHint : (dbRec != null ? String.valueOf(dbRec.optInt("y", 0)) : "");
        String imdbId = rawId.startsWith("tt") ? rawId : (imdbHint != null && imdbHint.startsWith("tt") ? imdbHint : (dbRec != null && dbRec.optString("i").startsWith("tt") ? dbRec.optString("i") : ""));
        String topicUrl = (topicUrlHint != null && !topicUrlHint.isEmpty()) ? topicUrlHint : (dbRec != null ? dbRec.optString("topicUrl", "") : "");
        String tamilBlastersTopicUrl = "";

        List<JSONObject> streams = new ArrayList<>();

        // 1. Check bundled movie-link-index.json (supports JSONArray entries & sourceTopics)
        if (season <= 0) {
            JSONObject indexed = findInLinkIndex(rawId, imdbId, title, year);
            if (indexed != null) {
                JSONObject sourceTopics = indexed.optJSONObject("sourceTopics");
                if (sourceTopics != null) {
                    String tmvT = sourceTopics.optString("tamilmv", "");
                    if (!tmvT.isEmpty()) topicUrl = tmvT;
                    tamilBlastersTopicUrl = sourceTopics.optString("tamilblasters", "");
                }
                if (topicUrl.isEmpty()) topicUrl = indexed.optString("topicUrl", "");

                JSONArray idxStreams = indexed.optJSONArray("streams");
                if (idxStreams != null) {
                    for (int i = 0; i < idxStreams.length(); i++) {
                        JSONObject s = idxStreams.optJSONObject(i);
                        if (s == null) continue;
                        try {
                            JSONObject copy = new JSONObject(s.toString());
                            String rawDirect = copy.optString("directUrl", "").trim();
                            if (rawDirect.startsWith("http://") || rawDirect.startsWith("https://")) {
                                String fn = copy.optString("filename", "");
                                String ref = copy.optString("referer", "");
                                boolean remux = copy.optBoolean("needsRemux", false);
                                String tok = ExtractorService.registerSession(rawDirect, ref, NetClient.DESKTOP_BROWSER_UA, "", fn, remux);
                                copy.put("directUrl", "/api/movies/direct-stream/" + tok);
                                copy.put("directStreamToken", tok);
                                copy.put("needsResolve", false);
                            }
                            streams.add(copy);
                        } catch (Exception ignored) {}
                    }
                }
            }
        }

        // 2. Query live addons + direct scrapers in parallel
        final String fImdb = imdbId;
        final String fTitle = title;
        final String fYear = year;
        final String fTopic = !topicUrl.isEmpty() && topicUrl.toLowerCase(Locale.US).contains("1tamilmv")
            ? rewriteUrlToActiveMirror("tamilmv", topicUrl)
            : topicUrl;
        final String fTbTopic = tamilBlastersTopicUrl;
        final boolean isSeries = "series".equalsIgnoreCase(type) || season > 0;
        List<Callable<List<JSONObject>>> tasks = new ArrayList<>();

        if (!fImdb.isEmpty()) {
            String stremioId = isSeries && season > 0 && episode > 0 ? (fImdb + ":" + season + ":" + episode) : fImdb;
            String stremioType = isSeries ? "series" : "movie";
            tasks.add(() -> queryStremioAddon("MediaFusion", "https://mediafusion.elfhosted.com/stream/" + stremioType + "/" + encodeUrl(stremioId) + ".json"));
            tasks.add(() -> queryStremioAddon("Torrentio", "https://torrentio.strem.fun/stream/" + stremioType + "/" + encodeUrl(stremioId) + ".json"));
            tasks.add(() -> queryStremioAddon("TorrentsDB", "https://torrentsdb.com/stream/" + stremioType + "/" + encodeUrl(stremioId) + ".json"));
        }
        if (!fTopic.isEmpty() && (fTopic.contains("1tamilmv") || fTopic.contains("tamilblasters"))) {
            tasks.add(() -> scrapeForumTopicLinks(context, fTopic));
        }
        if (!fTbTopic.isEmpty() && !fTbTopic.equals(fTopic)) {
            tasks.add(() -> scrapeForumTopicLinks(context, fTbTopic));
        }
        if (!fTitle.isEmpty()) {
            tasks.add(() -> searchMoviesdaOrIsaiDub(fTitle, fYear));
            tasks.add(() -> searchKuttyMoviesForTitle(fTitle, fYear));
            if (fTopic.isEmpty() || !fTopic.contains("1tamilmv")) {
                tasks.add(() -> searchTamilMvTopicsForTitle(context, fTitle, fYear, isSeries));
            }
            if (fTbTopic.isEmpty()) {
                tasks.add(() -> searchTamilBlastersForTitle(context, fTitle, fYear));
            }
            tasks.add(() -> searchNetMirrorForTitle(fTitle, fYear));
        }

        try {
            List<Future<List<JSONObject>>> futures = POOL.invokeAll(tasks, 14, TimeUnit.SECONDS);
            for (Future<List<JSONObject>>> f : futures) {
                try {
                    if (f.isDone() && !f.isCancelled()) {
                        List<JSONObject> chunk = f.get();
                        if (chunk != null) streams.addAll(chunk);
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}

        // If indexed topic yielded nothing (or was empty) and we didn't search live yet, do quick live search fallback
        boolean hasTamilMvStream = false;
        for (JSONObject s : streams) {
            if (s.optString("sourceAddon", "").contains("1TamilMV")) {
                hasTamilMvStream = true;
                break;
            }
        }
        if (!hasTamilMvStream && !fTitle.isEmpty() && !fTopic.isEmpty() && fTopic.contains("1tamilmv")) {
            streams.addAll(searchTamilMvTopicsForTitle(context, fTitle, fYear, isSeries));
        }

        // Deduplicate & sort (direct links + Tamil audio + fastPlayScore prioritized!)
        List<JSONObject> deduped = new ArrayList<>();
        Set<String> seenKeys = new LinkedHashSet<>();
        for (JSONObject s : streams) {
            String k = s.optString("pendingResolveUrl", "") + "|" + s.optString("directUrl", "") + "|" + s.optString("infoHash", "") + "|" + s.optString("title", "");
            if (seenKeys.add(k)) deduped.add(s);
        }

        deduped.sort((a, b) -> {
            int fDiff = Integer.compare(b.optInt("fastPlayScore", 0), a.optInt("fastPlayScore", 0));
            if (fDiff != 0) return fDiff;
            boolean aDirect = !a.optString("directUrl").isEmpty() || !a.optString("pendingResolveUrl").isEmpty();
            boolean bDirect = !b.optString("directUrl").isEmpty() || !b.optString("pendingResolveUrl").isEmpty();
            if (aDirect != bDirect) return aDirect ? -1 : 1;
            boolean aTa = a.optBoolean("isTamilOrDual", false);
            boolean bTa = b.optBoolean("isTamilOrDual", false);
            if (aTa != bTa) return aTa ? -1 : 1;
            return Integer.compare(b.optInt("qualityRank", 0), a.optInt("qualityRank", 0));
        });

        JSONArray arr = new JSONArray();
        for (JSONObject s : deduped) {
            if (tamilOnly && deduped.size() > 3 && !s.optBoolean("isTamilOrDual", true)) continue;
            arr.put(s);
        }
        if (arr.length() == 0) {
            for (JSONObject s : deduped) arr.put(s);
        }

        JSONObject resp = new JSONObject();
        try {
            resp.put("streams", arr);
            resp.put("totalBeforeTamilFilter", deduped.size());
            resp.put("fetchedAt", System.currentTimeMillis());
            if (!fTopic.isEmpty()) resp.put("topicUrl", fTopic);
            else if (!topicUrl.isEmpty()) resp.put("topicUrl", topicUrl);
        } catch (Exception ignored) {}
        return resp;
    }

    public static JSONObject getSeriesEpisodes(Context context, String rawId, String imdbHint, String titleHint, String yearHint, String quality) {
        ensureInitialized(context);
        String imdbId = rawId.startsWith("tt") ? rawId : (imdbHint != null && imdbHint.startsWith("tt") ? imdbHint : "");
        JSONObject out = new JSONObject();
        JSONArray episodes = new JSONArray();
        Set<Integer> seasons = new LinkedHashSet<>();

        if (!imdbId.isEmpty()) {
            try {
                String raw = NetClient.getText("https://v3-cinemeta.strem.io/meta/series/" + encodeUrl(imdbId) + ".json", Collections.emptyMap(), 7000);
                JSONObject meta = new JSONObject(raw).optJSONObject("meta");
                JSONArray videos = meta != null ? meta.optJSONArray("videos") : null;
                if (videos != null) {
                    for (int i = 0; i < videos.length(); i++) {
                        JSONObject v = videos.optJSONObject(i);
                        if (v == null) continue;
                        int sNum = v.optInt("season", 1);
                        int eNum = v.optInt("episode", i + 1);
                        if (sNum <= 0) continue;
                        seasons.add(sNum);
                        JSONObject ep = new JSONObject();
                        ep.put("id", imdbId + ":" + sNum + ":" + eNum);
                        ep.put("season", sNum);
                        ep.put("episode", eNum);
                        ep.put("label", "Episode " + eNum + (!v.optString("title").isEmpty() ? " · " + v.optString("title") : ""));
                        ep.put("episodeTitle", v.optString("title", "Episode " + eNum));
                        if (!v.optString("thumbnail").isEmpty()) ep.put("thumbnailUrl", v.optString("thumbnail"));
                        ep.put("qualityLabel", quality != null && !quality.isEmpty() ? quality : "1080p");
                        ep.put("audioLabel", "Tamil / Multi");
                        ep.put("audioLanguages", new JSONArray(Collections.singletonList("Tamil")));
                        ep.put("infoHash", "");
                        ep.put("filename", titleHint + " S" + sNum + "E" + eNum + ".mp4");
                        ep.put("resolveOnPlay", true);
                        ep.put("stream", makeBaseStreamObject(titleHint + " S" + sNum + "E" + eNum, "Direct Resolve", "1080p", "", ""));
                        episodes.put(ep);
                    }
                }
            } catch (Exception ignored) {}
        }

        try {
            out.put("seriesId", rawId);
            out.put("selectedQuality", quality != null ? quality : "1080p");
            out.put("preferredQuality", "1080p");
            out.put("usedFallbackQuality", false);
            out.put("availableQualities", new JSONArray(Arrays.asList("1080p", "720p", "480p")));
            out.put("seasons", new JSONArray(seasons));
            out.put("episodes", episodes);
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> queryStremioAddon(String addonName, String url) {
        List<JSONObject> list = new ArrayList<>();
        try {
            String raw = NetClient.getText(url, Collections.emptyMap(), 6500);
            JSONArray streams = new JSONObject(raw).optJSONArray("streams");
            if (streams == null) return list;
            for (int i = 0; i < streams.length(); i++) {
                JSONObject st = streams.optJSONObject(i);
                if (st == null) continue;
                String title = st.optString("title", st.optString("description", ""));
                String name = st.optString("name", addonName);
                String directUrl = st.optString("url", "");
                String infoHash = st.optString("infoHash", "");
                if (directUrl.isEmpty() && infoHash.isEmpty()) continue;

                String qLabel = extractQuality(title + " " + name);
                boolean isTa = isTamilStream(title + " " + name);
                JSONObject obj = new JSONObject();
                obj.put("id", addonName.toLowerCase(Locale.US) + "_" + i + "_" + Math.abs((title + directUrl + infoHash).hashCode()));
                obj.put("title", !title.isEmpty() ? title : name);
                obj.put("displayTitle", qLabel + " · " + (isTa ? "Tamil / Multi" : "Original"));
                obj.put("sourceAddon", addonName);
                obj.put("providerName", addonName);
                obj.put("qualityLabel", qLabel);
                obj.put("qualityRank", qualityRank(qLabel));
                obj.put("audioLabel", isTa ? "Tamil" : "Original");
                obj.put("audioLanguages", new JSONArray(Collections.singletonList(isTa ? "Tamil" : "English")));
                obj.put("isTamilOrDual", isTa);
                obj.put("isPureTamil", isTa);
                obj.put("isMultiAudio", title.toLowerCase(Locale.US).contains("dual") || title.toLowerCase(Locale.US).contains("multi"));
                obj.put("seeders", 10);
                if (!directUrl.isEmpty()) {
                    if (directUrl.contains(".mp4") || directUrl.contains(".m3u8")) {
                        obj.put("directUrl", directUrl);
                    } else {
                        obj.put("pendingResolveUrl", directUrl);
                        obj.put("needsResolve", true);
                    }
                }
                if (!infoHash.isEmpty()) obj.put("infoHash", infoHash);
                if (st.has("fileIdx")) obj.put("fileIdx", st.optInt("fileIdx"));
                JSONObject bh = st.optJSONObject("behaviorHints");
                if (bh != null && !bh.optString("filename").isEmpty()) {
                    obj.put("filename", bh.optString("filename"));
                }
                JSONArray trackersArr = new JSONArray();
                JSONArray sources = st.optJSONArray("sources");
                if (sources != null) {
                    for (int k = 0; k < sources.length(); k++) {
                        String src = sources.optString(k, "");
                        if (src.startsWith("tracker:")) {
                            trackersArr.put(src.substring("tracker:".length()));
                        } else if (src.startsWith("http") || src.startsWith("udp") || src.startsWith("wss")) {
                            trackersArr.put(src);
                        }
                    }
                }
                obj.put("sourcesTrackers", trackersArr);
                list.add(obj);
            }
        } catch (Exception ignored) {}
        return list;
    }

    private static List<JSONObject> scrapeForumTopicLinks(Context context, String rawTopicUrl) {
        List<JSONObject> out = new ArrayList<>();
        if (rawTopicUrl == null || rawTopicUrl.trim().isEmpty()) return out;
        boolean isTamilMv = rawTopicUrl.toLowerCase(Locale.US).contains("1tamilmv");
        String effectiveUrl = isTamilMv ? rewriteUrlToActiveMirror("tamilmv", rawTopicUrl) : rawTopicUrl;
        String html = "";

        if (isTamilMv) {
            List<String> urlsToTry = new ArrayList<>();
            urlsToTry.add(effectiveUrl);
            if (!effectiveUrl.equals(rawTopicUrl)) urlsToTry.add(rawTopicUrl);
            String pathSuffix = extractPathAndQuery(effectiveUrl);
            for (String cand : getOrderedMirrorCandidates("tamilmv")) {
                if (urlsToTry.size() >= 6) break;
                String candidateTopic = cand + pathSuffix;
                if (!urlsToTry.contains(candidateTopic)) urlsToTry.add(candidateTopic);
            }
            for (String u : urlsToTry) {
                try {
                    String origin = extractOrigin(u);
                    String body = NetClient.getText(u, origin != null ? Collections.singletonMap("Referer", origin + "/") : Collections.emptyMap(), 6500);
                    if (isValidTopicHtml(body)) {
                        html = body;
                        effectiveUrl = u;
                        if (origin != null) recordMirrorDiscovered(context, "tamilmv", origin, "probe");
                        break;
                    }
                } catch (Exception ignored) {}
            }
        } else {
            try {
                html = NetClient.getText(effectiveUrl, Collections.emptyMap(), 8000);
            } catch (Exception ignored) {}
        }

        if (html == null || html.isEmpty()) return out;

        try {
            Document doc = Jsoup.parse(html, effectiveUrl);
            org.jsoup.select.Elements scope = doc.select("article .cPost_contentWrap, div[data-role=commentContent], .ipsType_normal.ipsType_richText");
            if (scope.isEmpty()) scope = doc.select("body");

            String providerBase = isTamilMv ? "1TamilMV" : (effectiveUrl.contains("tamilblasters") ? "1TamilBlasters" : "Direct Forum");
            Set<String> seen = new LinkedHashSet<>();

            for (Element a : scope.select("a[href]")) {
                String rawHref = a.attr("href").trim();
                if (rawHref.isEmpty() || rawHref.startsWith("#") || rawHref.toLowerCase(Locale.US).startsWith("javascript:")) {
                    continue;
                }

                // Magnet links
                if (rawHref.toLowerCase(Locale.US).startsWith("magnet:?")) {
                    Matcher hm = INFO_HASH_RE.matcher(rawHref);
                    if (hm.find()) {
                        String hex = TorrentService.normalizeInfoHashHex(hm.group(1));
                        if (hex == null || !seen.add("magnet:" + hex)) continue;
                        String dn = extractMagnetParam(rawHref, "dn");
                        if (dn.isEmpty()) dn = a.text().trim();
                        dn = dn.replaceFirst("(?i)^(?:www\\.)?1tamilmv\\.[a-z]+\\s*-\\s*", "").trim();
                        if (dn.isEmpty()) dn = providerBase + " Torrent";

                        String q = extractQuality(dn + " " + a.text());
                        List<String> langs = extractAudioLanguagesFromText(dn + " " + a.text());
                        JSONObject st = makeBaseStreamObject(dn, providerBase, q + " [Torrent Link Fallback]", "", effectiveUrl);
                        st.put("displayTitle", dn);
                        st.put("qualityLabel", q + " [Torrent Link Fallback]");
                        st.put("audioLanguages", new JSONArray(langs));
                        st.put("audioLabel", langs.size() > 1 ? String.join(" + ", langs) : langs.get(0));
                        st.put("isMultiAudio", langs.size() > 1);
                        st.put("isPureTamil", langs.size() == 1 && "Tamil".equals(langs.get(0)));
                        st.put("isTamilOrDual", true);
                        st.put("infoHash", hex);
                        st.put("seeders", 25);
                        st.put("fastPlayScore", 1000 + qualityRank(q));
                        Matcher szM = SIZE_RE.matcher(dn);
                        if (szM.find()) st.put("sizeLabel", szM.group(1).toUpperCase(Locale.US));

                        JSONArray trArr = extractMagnetTrackers(rawHref);
                        st.put("sourcesTrackers", trArr);
                        out.add(st);
                    }
                    continue;
                }

                String abs = a.absUrl("href").trim();
                if (abs.isEmpty() || !NetClient.isPublicHttpUrl(abs)) continue;
                String lower = abs.toLowerCase(Locale.US);
                String host = "";
                try {
                    host = java.net.URI.create(abs.replace(" ", "%20")).getHost();
                    if (host == null) continue;
                    host = host.toLowerCase(Locale.US);
                } catch (Exception e) {
                    continue;
                }

                boolean ignoredHost = false;
                for (String ig : IGNORED_TOPIC_HOSTS) {
                    if (host.contains(ig)) {
                        boolean internalRedir = host.contains("tamilmv")
                            && (lower.matches(".*(?:redirect|link|go|out)\\.php.*") || lower.matches(".*[?&](?:url|link|go)=.*"));
                        if (!internalRedir) {
                            ignoredHost = true;
                        }
                        break;
                    }
                }
                if (ignoredHost) continue;
                if (lower.matches(".*\\.(?:jpg|jpeg|png|gif|webp|svg|ico|css|js)(?:[?#]|$).*")) continue;
                if (lower.matches(".*/(?:image|img)/[^/?#]*(?:vlcsnap|\\.[a-z0-9]{4,}).*")) continue;
                if (!seen.add(abs)) continue;

                String anchorText = a.text().replaceAll("\\s+", " ").trim();
                String cls = a.attr("class").toLowerCase(Locale.US);
                boolean isDownloadBtn = cls.contains("download-button") || cls.contains("download-btn");
                if (anchorText.isEmpty() && !a.select("img").isEmpty() && !isDownloadBtn) continue;

                Element block = a.closest("p, div, li, td");
                String blockText = block != null ? block.text().replaceAll("\\s+", " ").trim() : anchorText;
                if (blockText.length() > 420) blockText = blockText.substring(0, 420);

                String prevMagnetDn = "";
                String immediateLine = "";
                if (block != null) {
                    String bHtml = block.html();
                    int pos = bHtml.indexOf(rawHref);
                    if (pos > 0) {
                        String beforeHtml = bHtml.substring(0, pos);
                        Matcher dnM = Pattern.compile("(?:\\?|&amp;|&)dn=([^&\"'<>]+)", Pattern.CASE_INSENSITIVE).matcher(beforeHtml);
                        String lastRawDn = "";
                        while (dnM.find()) lastRawDn = dnM.group(1);
                        if (!lastRawDn.isEmpty()) {
                            try { prevMagnetDn = java.net.URLDecoder.decode(lastRawDn.replace("+", " "), "UTF-8"); } catch (Exception ignored) { prevMagnetDn = lastRawDn; }
                        }
                        int lastBr = Math.max(beforeHtml.lastIndexOf("<br"), Math.max(beforeHtml.lastIndexOf("</a>"), beforeHtml.lastIndexOf("</p>")));
                        String seg = lastBr >= 0 ? beforeHtml.substring(lastBr) : (beforeHtml.length() > 220 ? beforeHtml.substring(beforeHtml.length() - 220) : beforeHtml);
                        immediateLine = Jsoup.parse(seg).text().replaceAll("\\s+", " ").trim();
                    }
                }

                boolean isDirectExt = lower.matches(".*\\.(?:mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$).*");
                boolean isGDrive = host.contains("drive.google.com") || host.contains("drive.usercontent.google.com") || host.contains("docs.google.com");
                boolean isDirectHost = isDirectExt || isGDrive || containsAnyStr(host, KNOWN_DIRECT_HOSTS);
                boolean isWrapper = containsAnyStr(host, KNOWN_WRAPPER_HOSTS);
                String linkSignal = (anchorText + " " + immediateLine + " " + lower).toLowerCase(Locale.US);
                boolean mentionsDirect = isDownloadBtn
                    || linkSignal.matches(".*\\b(?:g[\\s._-]*drive|google[\\s._-]*drive|direct[\\s._-]*link|direct[\\s._-]*download|watch[\\s._-]*online|mirror|stream|download[\\s._-]*link|server\\s*\\d+|fast[\\s._-]*download|download\\s+now)\\b.*");

                if (!isDirectHost && !isWrapper && !mentionsDirect) continue;

                String specCtx = !prevMagnetDn.isEmpty() ? prevMagnetDn : (!immediateLine.isEmpty() ? immediateLine : blockText);
                String q = extractQuality(!anchorText.isEmpty() && QUALITY_RE.matcher(anchorText + " " + lower).find()
                    ? (anchorText + " " + lower)
                    : specCtx);
                List<String> langs = extractAudioLanguagesFromText(anchorText + " " + specCtx);
                String cleanTitle = !prevMagnetDn.isEmpty()
                    ? prevMagnetDn.replaceFirst("(?i)^(?:www\\.)?1tamilmv\\.[a-z]+\\s*-\\s*", "").trim()
                    : (!anchorText.isEmpty() && !"direct link".equalsIgnoreCase(anchorText) ? anchorText : (providerBase + " · " + q + " Direct"));

                String providerLabel = isGDrive ? (providerBase + " · Google Drive")
                    : (isWrapper ? (providerBase + " · Ad-Cross Direct") : (providerBase + " · Direct Link"));

                JSONObject obj = makeBaseStreamObject(cleanTitle, providerLabel, q, abs, effectiveUrl);
                obj.put("sourceAddon", providerBase + " Direct");
                obj.put("isGoogleDrive", isGDrive);
                obj.put("isMultiHopAdLink", !isDirectExt && (isWrapper || !isDirectHost));
                obj.put("audioLanguages", new JSONArray(langs));
                obj.put("audioLabel", langs.size() > 1 ? String.join(" + ", langs) : langs.get(0));
                obj.put("isMultiAudio", langs.size() > 1);
                obj.put("isPureTamil", langs.size() == 1 && "Tamil".equals(langs.get(0)));
                obj.put("seeders", 80);
                Matcher szM = SIZE_RE.matcher(anchorText + " " + specCtx);
                if (szM.find()) obj.put("sizeLabel", szM.group(1).toUpperCase(Locale.US));

                int boost = "1080p".equalsIgnoreCase(q) ? 340 : ("720p".equalsIgnoreCase(q) ? 190 : ("HD".equalsIgnoreCase(q) ? 140 : 70));
                obj.put("fastPlayScore", (isGDrive ? 6100 : 6050) + boost);
                out.add(obj);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> searchTamilMvTopicsForTitle(Context context, String title, String year, boolean isSeries) {
        List<JSONObject> out = new ArrayList<>();
        if (title == null || title.trim().isEmpty()) return out;
        try {
            discoverAndRotateMirror(context, "tamilmv", false);
            List<String> mirrors = getOrderedMirrorCandidates("tamilmv");
            List<String> matchedTopicUrls = new ArrayList<>();
            int bestScore = 0;

            for (int mIdx = 0; mIdx < Math.min(4, mirrors.size()); mIdx++) {
                String base = mirrors.get(mIdx);
                String[] pageUrls = new String[] {
                    base + "/index.php?/search/&q=" + encodeUrl(title) + "&type=forums_topic&search_and_or=and&search_in=titles",
                    base + "/index.php"
                };
                for (String pageUrl : pageUrls) {
                    try {
                        String html = NetClient.getText(pageUrl, Collections.singletonMap("Referer", base + "/"), 7000);
                        if (!html.contains("/forums/topic/")) continue;
                        recordMirrorDiscovered(context, "tamilmv", base, "probe");
                        Document doc = Jsoup.parse(html, base);
                        for (Element a : doc.select("a[href*=/forums/topic/]")) {
                            String href = a.absUrl("href").trim();
                            String text = a.text().replaceAll("\\s+", " ").trim();
                            if (href.isEmpty() || text.length() < 3) continue;
                            int sc = scoreTamilMvTopicMatch(title, year, text, isSeries);
                            if (sc >= 650) {
                                if (!matchedTopicUrls.contains(href)) {
                                    if (sc > bestScore) {
                                        bestScore = sc;
                                        matchedTopicUrls.add(0, href);
                                    } else {
                                        matchedTopicUrls.add(href);
                                    }
                                }
                            }
                        }
                        if (!matchedTopicUrls.isEmpty()) break;
                    } catch (Exception ignored) {}
                }
                if (!matchedTopicUrls.isEmpty()) break;
            }

            int scraped = 0;
            for (String topicUrl : matchedTopicUrls) {
                List<JSONObject> topicStreams = scrapeForumTopicLinks(context, topicUrl);
                if (!topicStreams.isEmpty()) {
                    out.addAll(topicStreams);
                    scraped++;
                    if (scraped >= 2) break;
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> searchTamilBlastersForTitle(Context context, String title, String year) {
        List<JSONObject> out = new ArrayList<>();
        try {
            String base = ACTIVE_MIRRORS.get("tamilblasters");
            if (base == null || base.isEmpty()) return out;
            String searchUrl = base + "/?s=" + encodeUrl(title);
            String html = NetClient.getText(searchUrl, Collections.singletonMap("Referer", base + "/"), 7500);
            Document doc = Jsoup.parse(html, base);
            int hits = 0;
            for (Element a : doc.select("a[href*=/forums/topic/], article h2 a[href], h2 a[href], h3 a[href]")) {
                String href = a.absUrl("href");
                String text = a.text().trim();
                if (text.length() >= 3 && scoreTamilMvTopicMatch(title, year, text, false) >= 650) {
                    out.addAll(scrapeForumTopicLinks(context, href));
                    hits++;
                    if (hits >= 2) break;
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> searchNetMirrorForTitle(String title, String year) {
        List<JSONObject> out = new ArrayList<>();
        try {
            String base = ACTIVE_MIRRORS.get("netmirror");
            if (base == null || base.isEmpty()) return out;
            String searchUrl = base + "/?s=" + encodeUrl(title);
            String html = NetClient.getText(searchUrl, Collections.emptyMap(), 6500);
            Document doc = Jsoup.parse(html, base);
            String normTarget = normalizeTitle(title);
            for (Element a : doc.select("a[href]")) {
                String text = a.text().trim();
                String href = a.absUrl("href");
                if (text.length() >= 3 && normalizeTitle(text).contains(normTarget) && !href.equals(searchUrl)) {
                    out.add(makeBaseStreamObject(text + " · NetMirror", "NetMirror", extractQuality(text), href, searchUrl));
                    if (out.size() >= 4) break;
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static List<JSONObject> searchMoviesdaOrIsaiDub(String title, String year) {
        List<JSONObject> out = new ArrayList<>();
        String[] bases = new String[] { ACTIVE_MIRRORS.get("moviesda"), ACTIVE_MIRRORS.get("isaidub") };
        String normTarget = normalizeTitle(title);
        for (String base : bases) {
            if (base == null || base.isEmpty()) continue;
            String[] urls = new String[] {
                base + "/search/?q=" + encodeUrl(title),
                base + "/?s=" + encodeUrl(title),
                base + "/"
            };
            for (String targetUrl : urls) {
                if (out.size() >= 6) return out;
                try {
                    String html = NetClient.getText(targetUrl, Collections.emptyMap(), 6000);
                    Document doc = Jsoup.parse(html, base);
                    for (Element a : doc.select("a[href]")) {
                        String text = a.text().trim();
                        String href = a.absUrl("href");
                        if (text.length() < 3 || !normalizeTitle(text).contains(normTarget)) continue;
                        String provider = base.contains("isaidub") ? "isaiDub" : "Moviesda";
                        out.add(makeBaseStreamObject(text + " · Direct MP4", provider, "1080p", href, base + "/"));
                        if (out.size() >= 6) return out;
                    }
                } catch (Exception ignored) {}
            }
        }
        return out;
    }

    private static List<JSONObject> searchKuttyMoviesForTitle(String title, String year) {
        List<JSONObject> out = new ArrayList<>();
        String base = ACTIVE_MIRRORS.get("kuttymovies");
        if (base == null || base.isEmpty()) return out;

        String cleanSlug = title.toLowerCase(Locale.US)
            .replaceAll("\\((?:19|20)\\d{2}\\)", " ")
            .replaceAll("[^a-z0-9]+", "_")
            .replaceAll("^_+|_+$", "");
        String cleanYear = (year != null && year.matches("(19|20)\\d{2}")) ? year : "";

        Set<String> candidateMoviePages = new LinkedHashSet<>();
        if (cleanSlug.length() >= 2) {
            if (!cleanYear.isEmpty()) {
                candidateMoviePages.add(base + "/kuttymovies/" + cleanSlug + "_" + cleanYear + ".html");
            }
            candidateMoviePages.add(base + "/kuttymovies/" + cleanSlug + ".html");
        }

        String normTarget = normalizeTitle(title);
        if (candidateMoviePages.isEmpty() || out.isEmpty()) {
            List<String> listingUrls = new ArrayList<>();
            listingUrls.add(base + "/tamil_new_movies");
            listingUrls.add(base + "/tamil_dubbed_new_movies");
            if (!cleanYear.isEmpty()) {
                listingUrls.add(base + "/kuttymovies/tamil_" + cleanYear + "_movies.html");
            }
            for (String listUrl : listingUrls) {
                try {
                    String html = NetClient.getText(listUrl, Collections.emptyMap(), 5500);
                    Document doc = Jsoup.parse(html, base);
                    for (Element a : doc.select("a[href*=/kuttymovies/]")) {
                        String href = a.absUrl("href");
                        String text = a.text().trim();
                        if ("Download Now".equalsIgnoreCase(text) && a.parent() != null) {
                            text = a.parent().text().trim();
                        }
                        if (href.isEmpty() || href.matches(".*/kuttymovies/\\d+\\.html$")) continue;
                        if (normTarget.length() >= 2 && normalizeTitle(text).contains(normTarget)) {
                            candidateMoviePages.add(href);
                            if (candidateMoviePages.size() >= 4) break;
                        }
                    }
                } catch (Exception ignored) {}
            }
        }

        Set<String> visited = new LinkedHashSet<>();
        List<String> queue = new ArrayList<>(candidateMoviePages);
        int budget = 8;
        for (int idx = 0; idx < queue.size() && budget > 0 && out.size() < 6; idx++) {
            String pageUrl = queue.get(idx);
            if (!visited.add(pageUrl)) continue;
            budget--;
            try {
                String html = NetClient.getText(pageUrl, Collections.emptyMap(), 5500);
                Document doc = Jsoup.parse(html, pageUrl);
                for (Element a : doc.select("a[href]")) {
                    String href = a.absUrl("href");
                    String label = a.text().trim();
                    String lower = href.toLowerCase(Locale.US);
                    if (lower.contains("/movies/download/")) {
                        if (label.toLowerCase(Locale.US).contains("trailer") || label.toLowerCase(Locale.US).contains("sample")) {
                            continue;
                        }
                        String q = extractQuality(label + " " + pageUrl);
                        if (label.toLowerCase(Locale.US).contains("640x360")) q = "360p";
                        out.add(makeBaseStreamObject(
                            (label.isEmpty() ? title : label) + " · KuttyMovies",
                            "KuttyMovies",
                            "HD".equals(q) ? "720p" : q,
                            href,
                            pageUrl
                        ));
                        if (out.size() >= 6) break;
                    } else if (lower.matches(".*/kuttymovies/\\d+\\.html$") && !visited.contains(href)) {
                        if (!label.toLowerCase(Locale.US).contains("trailer") && !label.toLowerCase(Locale.US).contains("sample")) {
                            queue.add(href);
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        return out;
    }

    private static JSONObject makeBaseStreamObject(String title, String addon, String qLabel, String pendingUrl, String referer) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("id", addon.toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "") + "_" + Math.abs((title + pendingUrl).hashCode()));
            obj.put("title", title);
            obj.put("displayTitle", qLabel + " · Tamil Direct");
            obj.put("sourceAddon", addon);
            obj.put("providerName", addon);
            obj.put("qualityLabel", qLabel);
            obj.put("qualityRank", qualityRank(qLabel));
            obj.put("audioLabel", "Tamil");
            obj.put("audioLanguages", new JSONArray(Collections.singletonList("Tamil")));
            obj.put("isTamilOrDual", true);
            obj.put("isPureTamil", true);
            obj.put("isMultiAudio", false);
            obj.put("seeders", 0);
            if (!pendingUrl.isEmpty()) {
                obj.put("pendingResolveUrl", pendingUrl);
                obj.put("needsResolve", true);
            }
            if (!referer.isEmpty()) obj.put("referer", referer);
            obj.put("sourcesTrackers", new JSONArray());
        } catch (Exception ignored) {}
        return obj;
    }

    private static JSONObject findInLinkIndex(String rawId, String imdbId, String title, String year) {
        if (LINK_INDEX_LIST.isEmpty()) return null;
        if (rawId != null && !rawId.isEmpty()) {
            JSONObject hit = LINK_INDEX_BY_KEY.get("id:" + rawId.toLowerCase(Locale.US));
            if (hit != null) return hit;
        }
        if (imdbId != null && !imdbId.isEmpty()) {
            JSONObject hit = LINK_INDEX_BY_KEY.get("id:" + imdbId.toLowerCase(Locale.US));
            if (hit != null) return hit;
        }
        String norm = normalizeTitle(title != null ? title : "");
        if (norm.length() < 2) return null;
        String cleanYr = (year != null && year.matches(".*(19\\d{2}|20\\d{2}).*")) ? year.replaceAll(".*?(19\\d{2}|20\\d{2}).*", "$1") : "";
        if (!cleanYr.isEmpty()) {
            JSONObject hit = LINK_INDEX_BY_KEY.get("ty:" + norm + "::" + cleanYr);
            if (hit != null) return hit;
        }
        JSONObject hit = LINK_INDEX_BY_KEY.get("t:" + norm);
        if (hit != null) return hit;
        return null;
    }

    private static List<String> getOrderedMirrorCandidates(String source) {
        List<String> out = new ArrayList<>();
        String cur = ACTIVE_MIRRORS.get(source);
        if (cur != null && cur.startsWith("https://")) out.add(cur);
        if ("tamilmv".equals(source)) {
            for (String tld : TAMILMV_TLDS) {
                String u = "https://www.1tamilmv." + tld;
                if (!out.contains(u)) out.add(u);
            }
        } else if ("tamilblasters".equals(source)) {
            if (!out.contains("https://www.tamilblasters.store")) out.add("https://www.tamilblasters.store");
            for (String tld : TAMILBLASTERS_TLDS) {
                String u = "https://www.1tamilblasters." + tld;
                if (!out.contains(u)) out.add(u);
            }
        } else if ("netmirror".equals(source)) {
            for (String tld : NETMIRROR_TLDS) {
                String u = "https://netmirror." + tld;
                if (!out.contains(u)) out.add(u);
            }
        } else {
            String def = DEFAULT_MIRRORS.get(source);
            if (def != null && !out.contains(def)) out.add(def);
        }
        return out;
    }

    private static String rewriteUrlToActiveMirror(String source, String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return rawUrl;
        String active = ACTIVE_MIRRORS.get(source);
        if (active == null || !active.startsWith("https://")) return rawUrl;
        try {
            java.net.URI u = java.net.URI.create(rawUrl.trim().replace(" ", "%20"));
            String host = u.getHost();
            if (host != null && "tamilmv".equals(source) && host.toLowerCase(Locale.US).contains("tamilmv")) {
                String activeHost = java.net.URI.create(active).getHost();
                if (activeHost != null && !host.equalsIgnoreCase(activeHost)) {
                    String path = u.getRawPath() != null ? u.getRawPath() : "/";
                    String query = u.getRawQuery() != null ? ("?" + u.getRawQuery()) : "";
                    return active + path + query;
                }
            }
        } catch (Exception ignored) {}
        return rawUrl;
    }

    private static boolean isValidMirrorHtml(String source, String html) {
        if (html == null || html.length() < 300) return false;
        String low = html.toLowerCase(Locale.US);
        if (low.contains("<title>just a moment") || low.contains("attention required!")
            || low.contains("buy this domain") || low.contains("this domain is parked")
            || low.contains("domain for sale")) {
            return false;
        }
        if ("tamilmv".equals(source)) {
            return low.contains("/forums/topic/") || low.contains("ctopiclist") || low.contains("ipslayout_content") || low.contains("1tamilmv");
        }
        return true;
    }

    private static boolean isValidTopicHtml(String html) {
        if (html == null || html.length() < 300) return false;
        String low = html.toLowerCase(Locale.US);
        if (low.contains("<title>just a moment") || low.contains("attention required!")) return false;
        return low.contains("magnet:?xt=") || low.contains("cpost_contentwrap") || low.contains("commentcontent")
            || low.contains("drive.google.com") || low.contains("pixeldrain") || low.contains("cyberloom")
            || low.contains("messycloud") || low.contains("stackmint") || low.contains("download-button");
    }

    private static void recordMirrorDiscovered(Context context, String source, String origin, String via) {
        if (source == null || origin == null || !origin.startsWith("https://")) return;
        String clean = origin.replaceAll("/+$", "");
        synchronized (DB_LOCK) {
            if (CONFIGURED_MIRRORS.contains(source)) return;
            String prev = ACTIVE_MIRRORS.get(source);
            ACTIVE_MIRRORS.put(source, clean);
            MIRROR_VERIFIED_AT.put(source, System.currentTimeMillis());
            MIRROR_VIA.put(source, via != null ? via : "probe");
            if (!clean.equals(prev)) {
                persistConfiguredMirrorsLocked(context);
            }
        }
    }

    public static String discoverAndRotateMirror(Context context, String source, boolean forceProbe) {
        ensureInitialized(context);
        String current = ACTIVE_MIRRORS.getOrDefault(source, DEFAULT_MIRRORS.get(source));
        if (CONFIGURED_MIRRORS.contains(source) && !forceProbe) return current;
        long now = System.currentTimeMillis();
        Long lastProbe = MIRROR_LAST_PROBE_AT.get(source);
        Long lastVerified = MIRROR_VERIFIED_AT.get(source);
        if (!forceProbe && lastVerified != null && (now - lastVerified) < 10 * 60_000L && lastProbe != null && (now - lastProbe) < 90_000L) {
            return current;
        }
        MIRROR_LAST_PROBE_AT.put(source, now);
        List<String> cands = getOrderedMirrorCandidates(source);
        for (int i = 0; i < Math.min(6, cands.size()); i++) {
            String cand = cands.get(i);
            try {
                String html = NetClient.getText(cand + "/", Collections.singletonMap("Referer", cand + "/"), 3800);
                if (isValidMirrorHtml(source, html)) {
                    recordMirrorDiscovered(context, source, cand, i == 0 ? "probe" : "probe");
                    return cand;
                }
            } catch (Exception ignored) {}
        }
        return current;
    }

    public static JSONObject refreshAllMirrors(Context context, String onlySource) {
        ensureInitialized(context);
        List<String> targets = (onlySource != null && DEFAULT_MIRRORS.containsKey(onlySource))
            ? Collections.singletonList(onlySource)
            : Arrays.asList("tamilmv", "tamilblasters", "netmirror", "moviesda", "isaidub", "kuttymovies");
        for (String src : targets) {
            discoverAndRotateMirror(context, src, true);
        }
        return getMirrorsJson(context);
    }

    private static String normalizeWordsForMatch(String raw) {
        if (raw == null) return "";
        return raw.toLowerCase(Locale.US)
            .replace("_", " ")
            .replaceAll("\\((?:19|20)\\d{2}\\)", " ")
            .replaceAll("\\[[^\\]]*\\]", " ")
            .replaceAll("(?i)\\bs\\d{1,3}\\s*(?:e(?:p)?\\s*\\(?\\d+(?:\\s*[-–]\\s*\\d+)?\\)?)?", " ")
            .replaceAll("(?i)\\bseason[\\s._-]*0?\\d{1,2}\\b", " ")
            .replaceAll("(?i)\\b(?:tamil|telugu|hindi|malayalam|kannada|english|dubbed|multi[\\s._-]*audio|dual[\\s._-]*audio|true|hq|hd|uhd|hdr10?|dv|dolby|atmos|ddp(?:\\d\\.\\d)?|aac|eac3|ac3|web[\\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|4k|2160p|1080p|720p|576p|480p|360p|esub|msub|x264|x265|hevc|av1|10bit|extended|uncut|remastered|original|web[\\s._-]*series|series|complete|movie|movies)\\b", " ")
            .replaceAll("\\b(?:19|20)\\d{2}\\b", " ")
            .replaceAll("[^a-z0-9\\s]", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    private static int scoreTamilMvTopicMatch(String targetTitle, String targetYear, String candTitle, boolean expectedSeries) {
        String normT = normalizeWordsForMatch(targetTitle);
        String normC = normalizeWordsForMatch(candTitle);
        if (normT.isEmpty() || normC.isEmpty()) return 0;

        boolean candIsSeries = SERIES_MARKER_RE.matcher(candTitle).find();
        if (!expectedSeries && candIsSeries) return 0;

        Matcher ts = SEQUEL_TAIL_RE.matcher(normT);
        Matcher cs = SEQUEL_TAIL_RE.matcher(normC);
        String tSeq = ts.find() ? ts.group(1) : "";
        String cSeq = cs.find() ? cs.group(1) : "";
        if (!tSeq.equals(cSeq)) return 0;

        int score = 0;
        if (normT.equals(normC)) {
            score += 1000;
        } else {
            String[] tToks = normT.split(" ");
            String[] cToks = normC.split(" ");
            if (tToks.length <= 1 || cToks.length <= 1) return 0;
            Set<String> cSet = new LinkedHashSet<>(Arrays.asList(cToks));
            Set<String> tSet = new LinkedHashSet<>(Arrays.asList(tToks));
            int overlap = 0;
            for (String tk : tSet) {
                if (cSet.contains(tk)) overlap++;
            }
            double recall = (double) overlap / tSet.size();
            double precision = (double) overlap / cSet.size();
            if (recall >= 0.99 && precision >= 0.8) score += 880;
            else if (recall >= 0.99 && precision >= 0.72) score += 720;
            else if (recall >= 0.8 && precision >= 0.75) score += 660;
            else return 0;
        }

        Matcher tym = YEAR_RE.matcher(targetYear != null ? targetYear : "");
        Matcher cym = YEAR_RE.matcher(candTitle != null ? candTitle : "");
        if (tym.find() && cym.find()) {
            int diff = Math.abs(Integer.parseInt(tym.group(1)) - Integer.parseInt(cym.group(1)));
            if (diff == 0) score += 320;
            else if (diff == 1) score += 60;
            else score -= 900;
        }
        return score;
    }

    private static boolean containsAnyStr(String hay, String[] needles) {
        for (String n : needles) {
            if (hay.contains(n)) return true;
        }
        return false;
    }

    private static String extractOrigin(String url) {
        try {
            java.net.URI u = java.net.URI.create(url.trim().replace(" ", "%20"));
            if (u.getScheme() != null && u.getHost() != null) {
                return u.getScheme() + "://" + u.getHost();
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static String extractPathAndQuery(String url) {
        try {
            java.net.URI u = java.net.URI.create(url.trim().replace(" ", "%20"));
            String p = u.getRawPath() != null ? u.getRawPath() : "/";
            String q = u.getRawQuery() != null ? ("?" + u.getRawQuery()) : "";
            return p + q;
        } catch (Exception e) {
            return "/";
        }
    }

    private static String extractMagnetParam(String magnet, String key) {
        try {
            Matcher m = Pattern.compile("[?&]" + key + "=([^&]+)", Pattern.CASE_INSENSITIVE).matcher(magnet);
            if (m.find()) {
                return java.net.URLDecoder.decode(m.group(1).replace("+", " "), "UTF-8").trim();
            }
        } catch (Exception ignored) {}
        return "";
    }

    private static JSONArray extractMagnetTrackers(String magnet) {
        JSONArray arr = new JSONArray();
        Set<String> seen = new LinkedHashSet<>();
        Matcher m = Pattern.compile("[?&]tr=([^&]+)", Pattern.CASE_INSENSITIVE).matcher(magnet);
        while (m.find()) {
            try {
                String tr = java.net.URLDecoder.decode(m.group(1), "UTF-8").trim();
                if (!tr.isEmpty() && seen.add(tr)) arr.put(tr);
            } catch (Exception ignored) {}
        }
        return arr;
    }

    private static List<String> extractAudioLanguagesFromText(String text) {
        List<String> langs = new ArrayList<>();
        String low = (text != null ? text : "").toLowerCase(Locale.US);
        if (low.matches(".*\\b(tamil|tam)\\b.*")) langs.add("Tamil");
        if (low.matches(".*\\b(telugu|tel)\\b.*")) langs.add("Telugu");
        if (low.matches(".*\\b(hindi|hin)\\b.*")) langs.add("Hindi");
        if (low.matches(".*\\b(malayalam|mal)\\b.*")) langs.add("Malayalam");
        if (low.matches(".*\\b(kannada|kan)\\b.*")) langs.add("Kannada");
        if (low.matches(".*\\b(english|eng)\\b.*")) langs.add("English");
        if (langs.isEmpty()) langs.add("Tamil");
        return langs;
    }

    private static List<JSONObject> queryImdbSuggestions(String query) {
        List<JSONObject> out = new ArrayList<>();
        try {
            String slug = query.toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "_").replaceAll("^_+|_+$", "");
            if (slug.isEmpty()) return out;
            String first = slug.substring(0, 1);
            String url = "https://v3.sg.media-imdb.com/suggestion/" + first + "/" + encodeUrl(slug) + ".json";
            String raw = NetClient.getText(url, Collections.emptyMap(), 5000);
            JSONArray d = new JSONObject(raw).optJSONArray("d");
            if (d == null) return out;
            for (int i = 0; i < Math.min(8, d.length()); i++) {
                JSONObject row = d.optJSONObject(i);
                if (row == null) continue;
                String id = row.optString("id", "");
                if (!id.startsWith("tt")) continue;
                String title = row.optString("l", "");
                int y = row.optInt("y", 2024);
                String qType = row.optString("qid", "movie");
                String poster = "";
                JSONObject img = row.optJSONObject("i");
                if (img != null) poster = sanitizeImgUrl(img.optString("imageUrl", ""));
                JSONObject rec = new JSONObject();
                rec.put("i", id);
                rec.put("n", title);
                rec.put("y", y > 1950 ? y : 2024);
                rec.put("c", qType.contains("series") ? "ts" : "tm");
                if (!poster.isEmpty()) rec.put("p", poster);
                out.add(toCatalogItem(rec));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static void persistDynamicRecords(Context context) {
        try {
            JSONArray recent = new JSONArray();
            synchronized (DB_LOCK) {
                for (JSONObject r : RECORDS_BY_ID.values()) {
                    if (r.optBoolean("daily", false) || r.optInt("y", 2000) >= 2025) {
                        recent.put(r);
                    }
                }
            }
            JSONObject obj = new JSONObject();
            obj.put("lastDailySyncAt", lastDailySyncAt);
            obj.put("sourcesChecked", new JSONArray(LAST_SOURCES_CHECKED));
            obj.put("records", recent);
            DiskCache.writeCacheText(context, DYNAMIC_UPDATES_CACHE, obj.toString());
        } catch (Exception ignored) {}
    }

    private static JSONArray buildMirrorsStatusArrayLocked() {
        JSONArray list = new JSONArray();
        List<String> order = Arrays.asList("tamilmv", "tamilblasters", "netmirror", "moviesda", "isaidub", "kuttymovies");
        for (String src : order) {
            try {
                boolean configured = CONFIGURED_MIRRORS.contains(src);
                String origin = ACTIVE_MIRRORS.getOrDefault(src, "");
                String defOrigin = DEFAULT_MIRRORS.getOrDefault(src, "");
                long verifiedAt = MIRROR_VERIFIED_AT.getOrDefault(src, 0L);
                String via = MIRROR_VIA.getOrDefault(src, configured ? "manual" : "seed");
                int candCount = "tamilmv".equals(src) ? TAMILMV_TLDS.length
                    : ("tamilblasters".equals(src) ? TAMILBLASTERS_TLDS.length : ("netmirror".equals(src) ? NETMIRROR_TLDS.length : 1));
                JSONObject item = new JSONObject();
                item.put("source", src);
                item.put("origin", origin);
                item.put("defaultOrigin", defOrigin);
                item.put("discoveredAt", verifiedAt);
                item.put("verifiedAt", verifiedAt);
                item.put("via", configured ? "manual" : via);
                item.put("candidatesCount", candCount);
                item.put("configured", configured);
                list.put(item);
            } catch (Exception ignored) {}
        }
        return list;
    }

    private static void persistConfiguredMirrorsLocked(Context context) {
        try {
            JSONObject payload = new JSONObject();
            long now = System.currentTimeMillis();
            for (String src : Arrays.asList("tamilmv", "tamilblasters", "netmirror", "moviesda", "isaidub", "kuttymovies")) {
                String origin = ACTIVE_MIRRORS.get(src);
                if (origin == null || origin.isEmpty()) continue;
                boolean isManual = CONFIGURED_MIRRORS.contains(src);
                if (!isManual && !MIRROR_VERIFIED_AT.containsKey(src)) continue;
                JSONObject rec = new JSONObject();
                rec.put("source", src);
                rec.put("origin", origin);
                long ts = MIRROR_VERIFIED_AT.getOrDefault(src, now);
                rec.put("discoveredAt", ts);
                rec.put("verifiedAt", ts);
                rec.put("via", isManual ? "manual" : MIRROR_VIA.getOrDefault(src, "probe"));
                payload.put(src, rec);
            }
            DiskCache.writeCacheText(context, MIRRORS_CACHE, payload.toString());
        } catch (Exception ignored) {}
    }

    public static JSONObject getMirrorsJson(Context context) {
        ensureInitialized(context);
        return getMirrorsJson();
    }

    public static JSONObject getMirrorsJson() {
        JSONObject out = new JSONObject();
        try {
            synchronized (DB_LOCK) {
                out.put("ok", true);
                out.put("mirrors", buildMirrorsStatusArrayLocked());
            }
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject configureMirror(Context context, String source, String origin, boolean clear) {
        ensureInitialized(context);
        JSONObject out = new JSONObject();
        try {
            if (source == null || !DEFAULT_MIRRORS.containsKey(source)) {
                out.put("ok", false);
                out.put("error", "Invalid scraper source name.");
                return out;
            }
            synchronized (DB_LOCK) {
                if (clear || origin == null || origin.trim().isEmpty()) {
                    CONFIGURED_MIRRORS.remove(source);
                    ACTIVE_MIRRORS.put(source, DEFAULT_MIRRORS.get(source));
                    MIRROR_VERIFIED_AT.remove(source);
                    MIRROR_VIA.put(source, "seed");
                } else {
                    String clean = origin.trim().replaceAll("/+$", "");
                    if (!clean.startsWith("https://")) {
                        out.put("ok", false);
                        out.put("error", "Origin must start with https://");
                        return out;
                    }
                    ACTIVE_MIRRORS.put(source, clean);
                    CONFIGURED_MIRRORS.add(source);
                    MIRROR_VERIFIED_AT.put(source, System.currentTimeMillis());
                    MIRROR_VIA.put(source, "manual");
                    out.put("savedOrigin", clean);
                }
                persistConfiguredMirrorsLocked(context);
                out.put("ok", true);
                out.put("mirrors", buildMirrorsStatusArrayLocked());
            }
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject resetAllMirrors(Context context) {
        ensureInitialized(context);
        JSONObject out = new JSONObject();
        try {
            synchronized (DB_LOCK) {
                CONFIGURED_MIRRORS.clear();
                ACTIVE_MIRRORS.clear();
                ACTIVE_MIRRORS.putAll(DEFAULT_MIRRORS);
                MIRROR_VERIFIED_AT.clear();
                MIRROR_LAST_PROBE_AT.clear();
                MIRROR_VIA.clear();
                DiskCache.writeCacheText(context, MIRRORS_CACHE, "{}");
                out.put("ok", true);
                out.put("mirrors", buildMirrorsStatusArrayLocked());
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static JSONObject defaultScraperConfigObject() {
        JSONObject cfg = new JSONObject();
        try {
            cfg.put("name", "MX Studio Media Scraper");
            cfg.put("timeoutMs", 15000);
            cfg.put("maxRetries", 3);
            cfg.put("userAgent", "");
            cfg.put("defaultReferer", "");
            cfg.put("sources", new JSONArray());
            JSONObject detail = new JSONObject();
            detail.put("qualityLinkSelector", "");
            detail.put("fallbackVideoSelector", "");
            cfg.put("detail", detail);
            JSONObject validation = new JSONObject();
            validation.put("allowedExtensions", new JSONArray(Arrays.asList(".mp4", ".mkv", ".webm", ".mov", ".ts", ".m4v", ".avi", ".m3u8")));
            validation.put("checkContentType", false);
            cfg.put("validation", validation);
        } catch (Exception ignored) {}
        return cfg;
    }

    public static JSONObject getScraperConfigJson(Context context) {
        try {
            String raw = DiskCache.readCacheText(context, SCRAPER_CONFIG_CACHE);
            if (raw != null && !raw.trim().isEmpty()) {
                return new JSONObject(raw);
            }
        } catch (Exception ignored) {}
        return defaultScraperConfigObject();
    }

    public static JSONObject saveScraperConfigJson(Context context, String bodyStr) {
        JSONObject out = new JSONObject();
        try {
            JSONObject next = bodyStr != null && !bodyStr.trim().isEmpty()
                ? new JSONObject(bodyStr)
                : defaultScraperConfigObject();
            DiskCache.writeCacheText(context, SCRAPER_CONFIG_CACHE, next.toString());
            out.put("ok", true);
            out.put("config", next);
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", "Invalid scraper configuration JSON.");
            } catch (Exception ignored) {}
        }
        return out;
    }

    public static JSONObject resetScraperConfigJson(Context context) {
        JSONObject clean = defaultScraperConfigObject();
        DiskCache.writeCacheText(context, SCRAPER_CONFIG_CACHE, clean.toString());
        return clean;
    }

    private static int parseYear(String s) {
        Matcher m = YEAR_RE.matcher(s != null ? s : "");
        return m.find() ? Integer.parseInt(m.group(1)) : 2025;
    }

    private static double parseRating(String s) {
        try {
            return Double.parseDouble(s.trim());
        } catch (Exception e) {
            return 0.0;
        }
    }

    private static String extractQuality(String s) {
        Matcher m = QUALITY_RE.matcher(s != null ? s : "");
        if (m.find()) {
            String q = m.group(1).toUpperCase(Locale.US);
            return q.equals("2160P") || q.equals("UHD") ? "4K" : q;
        }
        return "HD";
    }

    private static int qualityRank(String q) {
        if ("4K".equalsIgnoreCase(q)) return 400;
        if ("1080P".equalsIgnoreCase(q)) return 300;
        if ("720P".equalsIgnoreCase(q)) return 200;
        return 100;
    }

    private static boolean isTamilStream(String raw) {
        String s = raw.toLowerCase(Locale.US);
        return s.contains("tamil") || s.contains("tam ") || s.contains("[tam]")
            || s.contains("dual") || s.contains("multi") || s.contains("1tamil")
            || s.contains("moviesda") || s.contains("isaidub") || s.contains("kuttymovies");
    }

    private static String encodeUrl(String v) {
        try {
            return URLEncoder.encode(v, "UTF-8");
        } catch (Exception e) {
            return v;
        }
    }
}
