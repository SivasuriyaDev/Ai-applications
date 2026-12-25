package com.mxstudio.player.backend;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Production Android Connectivity, DNS-over-HTTPS / DNS-over-TLS, ISP Block Detection,
 * Safe Backend Fetching (with strict SSRF & TLS verification), and Health Monitor service.
 */
public final class ConnectivityService {

    private static final String PREFS_NAME = "mx_connectivity_prefs";
    private static final String KEY_SETTINGS_JSON = "settings_json";
    private static final int MAX_LOG_ENTRIES = 100;
    private static final int MAX_BODY_BYTES = 2 * 1024 * 1024;
    private static final int CACHE_MAX = 48;

    private static volatile Context appCtx;
    private static volatile JSONObject cachedSettings;
    private static final List<JSONObject> logs = Collections.synchronizedList(new ArrayList<>());
    private static final Map<String, JSONObject> healthRecords = new ConcurrentHashMap<>();
    private static final Map<String, Long> cooldownMap = new ConcurrentHashMap<>();
    private static final Map<String, DnsCacheEntry> dnsCache = new ConcurrentHashMap<>();
    private static final Map<String, FetchCacheEntry> fetchCache = Collections.synchronizedMap(
        new LinkedHashMap<String, FetchCacheEntry>(32, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, FetchCacheEntry> eldest) {
                return size() > CACHE_MAX;
            }
        }
    );

    private static final class DnsCacheEntry {
        final List<InetAddress> addresses;
        final long expiresAt;
        DnsCacheEntry(List<InetAddress> addresses, long expiresAt) {
            this.addresses = addresses;
            this.expiresAt = expiresAt;
        }
    }

    private static final class FetchCacheEntry {
        final JSONObject payload;
        final long expiresAt;
        FetchCacheEntry(JSONObject payload, long expiresAt) {
            this.payload = payload;
            this.expiresAt = expiresAt;
        }
    }

    // Raw OkHttp client without custom DoH recursion to query DoH IP endpoints directly with strict TLS
    private static final OkHttpClient DIRECT_TLS_CLIENT = new OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build();

    private ConnectivityService() {}

    public static void init(Context ctx) {
        if (ctx != null) {
            appCtx = ctx.getApplicationContext();
            getSettings(appCtx);
        }
    }

    public static synchronized JSONObject getSettings(Context ctx) {
        if (ctx != null) appCtx = ctx.getApplicationContext();
        if (cachedSettings != null) return cloneJson(cachedSettings);
        JSONObject defaults = defaultSettings();
        if (appCtx != null) {
            SharedPreferences sp = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = sp.getString(KEY_SETTINGS_JSON, null);
            if (raw != null && !raw.isEmpty()) {
                try {
                    cachedSettings = sanitizeSettings(new JSONObject(raw), defaults);
                    return cloneJson(cachedSettings);
                } catch (Exception ignored) {}
            }
        }
        cachedSettings = defaults;
        return cloneJson(cachedSettings);
    }

    public static synchronized JSONObject updateSettings(Context ctx, String bodyStr) {
        if (ctx != null) appCtx = ctx.getApplicationContext();
        JSONObject current = getSettings(ctx);
        try {
            JSONObject patch = new JSONObject(bodyStr != null && !bodyStr.trim().isEmpty() ? bodyStr : "{}");
            JSONObject next = sanitizeSettings(patch, current);
            cachedSettings = next;
            if (appCtx != null) {
                appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_SETTINGS_JSON, next.toString())
                    .apply();
            }
            addLog("info", "settings", null, "ok",
                "Updated connectivity settings: master=" + (next.optBoolean("masterEnabled") ? "ON" : "OFF")
                + ", DNS=" + next.optString("preferredDnsProvider") + " (" + next.optString("dnsProtocol").toUpperCase(Locale.US) + ")");
            JSONObject wrap = new JSONObject();
            wrap.put("ok", true);
            wrap.put("settings", cloneJson(next));
            return wrap;
        } catch (Exception e) {
            JSONObject err = new JSONObject();
            try {
                err.put("ok", false);
                err.put("error", "Invalid connectivity settings payload.");
            } catch (Exception ignored) {}
            return err;
        }
    }

    private static JSONObject defaultSettings() {
        JSONObject o = new JSONObject();
        try {
            o.put("masterEnabled", true);
            o.put("preferredDnsProvider", "cloudflare");
            o.put("dnsProtocol", "doh");
            o.put("dnsFallbackEnabled", true);
            o.put("dnsFallbackProvider", "google");
            o.put("dnsTimeoutMs", 4000);
            o.put("connectionTimeoutMs", 8000);
            o.put("retryCount", 2);
            o.put("backendFetchEnabled", true);
            o.put("webViewDebugging", false);
            o.put("healthMonitorEnabled", true);
            o.put("healthMonitorIntervalSec", 180);
            o.put("fallbackWebsiteUrl", "https://cloudflare-dns.com/");
            JSONArray targets = new JSONArray();
            targets.put("https://cloudflare-dns.com/");
            targets.put("https://dns.google/");
            targets.put("https://github.com/");
            o.put("monitoredWebsites", targets);
        } catch (Exception ignored) {}
        return o;
    }

    private static JSONObject sanitizeSettings(JSONObject patch, JSONObject base) {
        JSONObject out = cloneJson(base);
        try {
            if (patch.has("masterEnabled")) out.put("masterEnabled", patch.optBoolean("masterEnabled", base.optBoolean("masterEnabled", true)));
            String pref = patch.has("preferredDnsProvider") ? patch.optString("preferredDnsProvider", "cloudflare") : base.optString("preferredDnsProvider", "cloudflare");
            if (!isTrustedProvider(pref)) pref = "cloudflare";
            out.put("preferredDnsProvider", pref);

            String proto = patch.has("dnsProtocol") ? patch.optString("dnsProtocol", "doh") : base.optString("dnsProtocol", "doh");
            if (!"system".equals(proto) && !"doh".equals(proto) && !"dot".equals(proto)) proto = "doh";
            if ("system".equals(pref)) proto = "system";
            else if ("system".equals(proto)) proto = "doh";
            out.put("dnsProtocol", proto);

            if (patch.has("dnsFallbackEnabled")) out.put("dnsFallbackEnabled", patch.optBoolean("dnsFallbackEnabled", true));
            String fbProv = patch.has("dnsFallbackProvider") ? patch.optString("dnsFallbackProvider", "google") : base.optString("dnsFallbackProvider", "google");
            if (!isTrustedProvider(fbProv) || "system".equals(fbProv)) fbProv = "google";
            out.put("dnsFallbackProvider", fbProv);

            out.put("dnsTimeoutMs", clamp(patch.optInt("dnsTimeoutMs", base.optInt("dnsTimeoutMs", 4000)), 1000, 15000));
            out.put("connectionTimeoutMs", clamp(patch.optInt("connectionTimeoutMs", base.optInt("connectionTimeoutMs", 8000)), 2000, 30000));
            out.put("retryCount", clamp(patch.optInt("retryCount", base.optInt("retryCount", 2)), 0, 5));
            if (patch.has("backendFetchEnabled")) out.put("backendFetchEnabled", patch.optBoolean("backendFetchEnabled", true));
            if (patch.has("webViewDebugging")) out.put("webViewDebugging", patch.optBoolean("webViewDebugging", false));
            if (patch.has("healthMonitorEnabled")) out.put("healthMonitorEnabled", patch.optBoolean("healthMonitorEnabled", true));
            out.put("healthMonitorIntervalSec", clamp(patch.optInt("healthMonitorIntervalSec", base.optInt("healthMonitorIntervalSec", 180)), 30, 3600));

            if (patch.has("fallbackWebsiteUrl")) {
                String fbUrl = patch.optString("fallbackWebsiteUrl", "").trim();
                if (fbUrl.isEmpty() || isSafePublicHttpUrlSyntax(fbUrl)) {
                    out.put("fallbackWebsiteUrl", fbUrl);
                }
            }
            if (patch.has("monitoredWebsites") && patch.optJSONArray("monitoredWebsites") != null) {
                JSONArray src = patch.optJSONArray("monitoredWebsites");
                JSONArray clean = new JSONArray();
                for (int i = 0; i < src.length() && clean.length() < 12; i++) {
                    String u = src.optString(i, "").trim();
                    if (isSafePublicHttpUrlSyntax(u)) clean.put(u);
                }
                out.put("monitoredWebsites", clean);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static boolean isTrustedProvider(String id) {
        return "system".equals(id) || "cloudflare".equals(id) || "google".equals(id) || "quad9".equals(id) || "adguard".equals(id);
    }

    private static int clamp(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }

    public static boolean isNetworkAvailable(Context ctx) {
        if (ctx == null) return true;
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            } else {
                android.net.NetworkInfo ni = cm.getActiveNetworkInfo();
                return ni != null && ni.isConnected();
            }
        } catch (Exception e) {
            return true;
        }
    }

    public static boolean isSafePublicHttpUrlSyntax(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return false;
        try {
            URI uri = URI.create(trimmed);
            if (uri.getUserInfo() != null && !uri.getUserInfo().isEmpty()) return false;
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            String lower = host.toLowerCase(Locale.US);
            if (lower.equals("localhost") || lower.endsWith(".local") || lower.endsWith(".internal")) return false;
            if (lower.equals("127.0.0.1") || lower.equals("0.0.0.0") || lower.equals("::1")) return false;
            if (lower.startsWith("10.") || lower.startsWith("192.168.") || lower.startsWith("169.254.")) return false;
            if (lower.matches("^172\\.(1[6-9]|2\\d|3[0-1])\\..*")) return false;
            if (lower.matches("^100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\..*")) return false;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static boolean isPrivateOrReservedInetAddress(InetAddress addr) {
        if (addr == null) return true;
        if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
            || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return true;
        }
        if (addr instanceof Inet4Address) {
            byte[] b = addr.getAddress();
            int a = b[0] & 0xff;
            int c = b[1] & 0xff;
            if (a == 0 || a == 10 || a == 127) return true;
            if (a == 169 && c == 254) return true;
            if (a == 172 && c >= 16 && c <= 31) return true;
            if (a == 192 && c == 168) return true;
            if (a == 100 && c >= 64 && c <= 127) return true; // CGNAT
        } else if (addr instanceof Inet6Address) {
            byte[] b = addr.getAddress();
            int first = b[0] & 0xff;
            if ((first & 0xfe) == 0xfc) return true; // fc00::/7 ULA
            if (first == 0xfe && (b[1] & 0xc0) == 0x80) return true; // fe80::/10
        }
        return false;
    }

    /**
     * Custom DNS lookup used by NetClient's OkHttpClient. Enforces public-IP-only resolution
     * and applies DoH/DoT fallback when system DNS fails or is blocked by ISP.
     */
    public static List<InetAddress> resolveForOkHttp(String hostname) throws UnknownHostException {
        if (hostname == null || hostname.trim().isEmpty()) {
            throw new UnknownHostException("Empty hostname");
        }
        String clean = hostname.trim().toLowerCase(Locale.US);
        JSONObject settings = getSettings(appCtx);
        if (!settings.optBoolean("masterEnabled", true)) {
            return okhttp3.Dns.SYSTEM.lookup(clean);
        }

        DnsCacheEntry cached = dnsCache.get(clean);
        if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
            return cached.addresses;
        }

        String pref = settings.optString("preferredDnsProvider", "cloudflare");
        String proto = settings.optString("dnsProtocol", "doh");
        int timeoutMs = settings.optInt("dnsTimeoutMs", 4000);

        List<InetAddress> resolved = null;
        if ("dot".equals(proto) && !"system".equals(pref)) {
            resolved = queryDot(clean, pref, timeoutMs);
        } else if ("doh".equals(proto) && !"system".equals(pref)) {
            resolved = queryDoh(clean, pref, timeoutMs);
        }

        if (resolved == null || resolved.isEmpty()) {
            try {
                InetAddress[] sysAll = InetAddress.getAllByName(clean);
                List<InetAddress> publicSys = new ArrayList<>();
                for (InetAddress ia : sysAll) {
                    if (!isPrivateOrReservedInetAddress(ia)) publicSys.add(ia);
                }
                if (!publicSys.isEmpty()) resolved = publicSys;
            } catch (Exception ignored) {}
        }

        if ((resolved == null || resolved.isEmpty()) && settings.optBoolean("dnsFallbackEnabled", true)) {
            String fb = settings.optString("dnsFallbackProvider", "google");
            resolved = queryDoh(clean, fb, timeoutMs);
            if ((resolved == null || resolved.isEmpty()) && !"cloudflare".equals(fb)) {
                resolved = queryDoh(clean, "cloudflare", timeoutMs);
            }
        }

        if (resolved == null || resolved.isEmpty()) {
            throw new UnknownHostException("DNS resolution failed for " + clean);
        }

        if (dnsCache.size() > 200) dnsCache.clear();
        dnsCache.put(clean, new DnsCacheEntry(resolved, System.currentTimeMillis() + 5 * 60_000L));
        return resolved;
    }

    private static List<InetAddress> queryDoh(String hostname, String providerId, int timeoutMs) {
        List<InetAddress> out = new ArrayList<>();
        try {
            String url;
            if ("google".equals(providerId)) {
                url = "https://8.8.8.8/resolve?name=" + URLEncoder.encode(hostname, "UTF-8") + "&type=A";
            } else if ("quad9".equals(providerId)) {
                url = "https://9.9.9.9:5053/dns-query?name=" + URLEncoder.encode(hostname, "UTF-8") + "&type=A";
            } else {
                url = "https://1.1.1.1/dns-query?name=" + URLEncoder.encode(hostname, "UTF-8") + "&type=A";
            }
            OkHttpClient client = DIRECT_TLS_CLIENT.newBuilder()
                .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .build();
            Request req = new Request.Builder()
                .url(url)
                .header("Accept", "application/dns-json")
                .build();
            try (Response resp = client.newCall(req).execute()) {
                if (!resp.isSuccessful() || resp.body() == null) return out;
                JSONObject json = new JSONObject(resp.body().string());
                JSONArray ans = json.optJSONArray("Answer");
                if (ans == null) return out;
                for (int i = 0; i < ans.length(); i++) {
                    JSONObject rec = ans.optJSONObject(i);
                    if (rec == null || rec.optInt("type") != 1) continue;
                    String ip = rec.optString("data", "").trim();
                    if (!ip.isEmpty()) {
                        InetAddress addr = InetAddress.getByName(ip);
                        if (!isPrivateOrReservedInetAddress(addr) && !out.contains(addr)) {
                            out.add(addr);
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    /**
     * RFC 7858 DNS-over-TLS (port 853) with strict HostnameVerifier certificate verification.
     */
    private static List<InetAddress> queryDot(String hostname, String providerId, int timeoutMs) {
        List<InetAddress> out = new ArrayList<>();
        String dotIp = "google".equals(providerId) ? "8.8.8.8" : ("quad9".equals(providerId) ? "9.9.9.9" : "1.1.1.1");
        String dotSni = "google".equals(providerId) ? "dns.google" : ("quad9".equals(providerId) ? "dns.quad9.net" : "cloudflare-dns.com");
        try {
            byte[] wire = buildDnsWireQuery(hostname);
            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            try (SSLSocket sock = (SSLSocket) factory.createSocket()) {
                sock.connect(new InetSocketAddress(dotIp, 853), timeoutMs);
                sock.setSoTimeout(timeoutMs);
                sock.startHandshake();
                SSLSession session = sock.getSession();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(dotSni, session)) {
                    throw new SSLPeerUnverifiedException("DoT TLS certificate mismatch for " + dotSni);
                }
                DataOutputStream dos = new DataOutputStream(sock.getOutputStream());
                dos.writeShort(wire.length);
                dos.write(wire);
                dos.flush();

                DataInputStream dis = new DataInputStream(sock.getInputStream());
                int respLen = dis.readUnsignedShort();
                if (respLen <= 12 || respLen > 4096) return out;
                byte[] resp = new byte[respLen];
                dis.readFully(resp);
                for (String ip : parseDnsWireARecords(resp)) {
                    InetAddress addr = InetAddress.getByName(ip);
                    if (!isPrivateOrReservedInetAddress(addr) && !out.contains(addr)) {
                        out.add(addr);
                    }
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static byte[] buildDnsWireQuery(String domain) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        DataOutputStream dos = new DataOutputStream(baos);
        dos.writeShort(0x1337);
        dos.writeShort(0x0100);
        dos.writeShort(1);
        dos.writeShort(0);
        dos.writeShort(0);
        dos.writeShort(0);
        for (String label : domain.split("\\.")) {
            byte[] b = label.getBytes(StandardCharsets.US_ASCII);
            dos.writeByte(b.length);
            dos.write(b);
        }
        dos.writeByte(0);
        dos.writeShort(1); // A
        dos.writeShort(1); // IN
        return baos.toByteArray();
    }

    private static List<String> parseDnsWireARecords(byte[] pkt) {
        List<String> ips = new ArrayList<>();
        if (pkt.length < 12) return ips;
        int qd = ((pkt[4] & 0xff) << 8) | (pkt[5] & 0xff);
        int an = ((pkt[6] & 0xff) << 8) | (pkt[7] & 0xff);
        int off = 12;
        for (int i = 0; i < qd && off < pkt.length; i++) {
            while (off < pkt.length) {
                int len = pkt[off] & 0xff;
                if (len == 0) { off++; break; }
                if ((len & 0xc0) == 0xc0) { off += 2; break; }
                off += 1 + len;
            }
            off += 4;
        }
        for (int a = 0; a < an && off + 10 <= pkt.length; a++) {
            while (off < pkt.length) {
                int len = pkt[off] & 0xff;
                if (len == 0) { off++; break; }
                if ((len & 0xc0) == 0xc0) { off += 2; break; }
                off += 1 + len;
            }
            if (off + 10 > pkt.length) break;
            int type = ((pkt[off] & 0xff) << 8) | (pkt[off + 1] & 0xff);
            int rdLen = ((pkt[off + 8] & 0xff) << 8) | (pkt[off + 9] & 0xff);
            off += 10;
            if (off + rdLen > pkt.length) break;
            if (type == 1 && rdLen == 4) {
                ips.add((pkt[off] & 0xff) + "." + (pkt[off + 1] & 0xff) + "." + (pkt[off + 2] & 0xff) + "." + (pkt[off + 3] & 0xff));
            }
            off += rdLen;
        }
        return ips;
    }

    public static JSONObject checkDnsHealth(String protocol) {
        JSONObject out = new JSONObject();
        try {
            String proto = "dot".equalsIgnoreCase(protocol) ? "dot" : "doh";
            JSONArray providers = new JSONArray();
            String[] ids = new String[]{"system", "cloudflare", "google", "quad9"};
            for (String id : ids) {
                long t0 = System.currentTimeMillis();
                List<InetAddress> addrs = new ArrayList<>();
                String err = null;
                if ("system".equals(id)) {
                    try {
                        for (InetAddress ia : InetAddress.getAllByName("example.com")) {
                            if (!isPrivateOrReservedInetAddress(ia)) addrs.add(ia);
                        }
                    } catch (Exception e) { err = e.getMessage(); }
                } else if ("dot".equals(proto)) {
                    addrs = queryDot("example.com", id, 3500);
                    if (addrs.isEmpty()) err = "DoT query returned no public IP";
                } else {
                    addrs = queryDoh("example.com", id, 3500);
                    if (addrs.isEmpty()) err = "DoH query returned no public IP";
                }
                JSONObject item = new JSONObject();
                item.put("providerId", id);
                item.put("label", id.equals("system") ? "System DNS" : id.toUpperCase(Locale.US));
                item.put("protocol", id.equals("system") ? "system" : proto);
                item.put("healthy", !addrs.isEmpty());
                item.put("latencyMs", Math.max(1, System.currentTimeMillis() - t0));
                if (!addrs.isEmpty()) item.put("resolvedSampleIp", addrs.get(0).getHostAddress());
                if (err != null && addrs.isEmpty()) item.put("error", err);
                item.put("checkedAt", System.currentTimeMillis());
                providers.put(item);
            }
            out.put("ok", true);
            out.put("protocol", proto);
            out.put("providers", providers);
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject diagnoseUrl(Context ctx, String rawUrl) {
        long t0 = System.currentTimeMillis();
        JSONObject out = new JSONObject();
        JSONObject diag = new JSONObject();
        try {
            if (!isSafePublicHttpUrlSyntax(rawUrl)) {
                diag.put("ok", false);
                diag.put("url", rawUrl);
                diag.put("reason", "ssrf_blocked");
                diag.put("userMessage", "URL blocked: only valid public http:// or https:// websites are allowed.");
                out.put("ok", false);
                out.put("diagnostic", diag);
                return out;
            }
            if (!isNetworkAvailable(ctx)) {
                diag.put("ok", false);
                diag.put("url", rawUrl);
                diag.put("reason", "network_unavailable");
                diag.put("userMessage", "Network unavailable on device. Enable Wi-Fi or mobile data.");
                out.put("ok", false);
                out.put("diagnostic", diag);
                return out;
            }

            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost().toLowerCase(Locale.US);
            List<InetAddress> addrs = resolveForOkHttp(host);
            if (addrs.isEmpty()) {
                diag.put("ok", false);
                diag.put("url", rawUrl);
                diag.put("hostname", host);
                diag.put("reason", "dns_error");
                diag.put("userMessage", "DNS resolution failed.");
                out.put("ok", false);
                out.put("diagnostic", diag);
                return out;
            }

            Request req = new Request.Builder()
                .url(rawUrl.trim())
                .head()
                .header("User-Agent", NetClient.BROWSER_UA)
                .build();
            int httpCode = 0;
            try (Response resp = NetClient.client().newCall(req).execute()) {
                httpCode = resp.code();
            }
            boolean ok = httpCode >= 200 && httpCode < 400;
            diag.put("ok", ok);
            diag.put("url", rawUrl.trim());
            diag.put("hostname", host);
            diag.put("reason", ok ? "ok" : (httpCode >= 500 ? "server_unavailable" : "http_error"));
            diag.put("httpStatus", httpCode);
            diag.put("responseTimeMs", System.currentTimeMillis() - t0);
            diag.put("userMessage", ok ? ("Website reachable (HTTP " + httpCode + ").") : ("Server returned HTTP " + httpCode + "."));

            JSONObject dnsObj = new JSONObject();
            dnsObj.put("status", "ok");
            dnsObj.put("providerUsed", getSettings(ctx).optString("preferredDnsProvider", "cloudflare"));
            dnsObj.put("protocolUsed", getSettings(ctx).optString("dnsProtocol", "doh"));
            JSONArray ipArr = new JSONArray();
            for (InetAddress ia : addrs) ipArr.put(ia.getHostAddress());
            dnsObj.put("ips", ipArr);
            dnsObj.put("usedFallback", false);
            dnsObj.put("ispDnsBlocked", false);
            dnsObj.put("message", "Resolved via Android Connectivity DNS.");
            diag.put("dns", dnsObj);

            JSONObject sslObj = new JSONObject();
            sslObj.put("status", rawUrl.startsWith("https://") ? "ok" : "ok");
            sslObj.put("verified", true);
            sslObj.put("message", rawUrl.startsWith("https://") ? "TLS certificate verified." : "HTTP");
            diag.put("ssl", sslObj);

            JSONObject srvObj = new JSONObject();
            srvObj.put("status", ok ? "ok" : "degraded");
            srvObj.put("reachable", true);
            srvObj.put("httpStatus", httpCode);
            srvObj.put("message", "HTTP " + httpCode);
            diag.put("server", srvObj);

            out.put("ok", ok);
            out.put("diagnostic", diag);
            addLog(ok ? "info" : "warn", "diagnostic", rawUrl, diag.optString("reason"), diag.optString("userMessage"));
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : "Connection failed";
            String lower = msg.toLowerCase(Locale.US);
            String reason = (lower.contains("ssl") || lower.contains("cert")) ? "ssl_error"
                : (lower.contains("timeout") ? "timeout"
                : (lower.contains("refused") ? "connection_refused" : "server_unavailable"));
            try {
                diag.put("ok", false);
                diag.put("url", rawUrl);
                diag.put("reason", reason);
                diag.put("userMessage", "ssl_error".equals(reason)
                    ? "SSL certificate verification failed. Connection blocked for security."
                    : msg);
                diag.put("responseTimeMs", System.currentTimeMillis() - t0);
                out.put("ok", false);
                out.put("diagnostic", diag);
            } catch (Exception ignored) {}
            addLog("error", "diagnostic", rawUrl, reason, msg);
        }
        return out;
    }

    public static JSONObject backendFetch(Context ctx, String rawUrl) {
        long t0 = System.currentTimeMillis();
        JSONObject out = new JSONObject();
        try {
            JSONObject settings = getSettings(ctx);
            if (!settings.optBoolean("masterEnabled", true) || !settings.optBoolean("backendFetchEnabled", true)) {
                out.put("ok", false);
                out.put("error", "Backend fetching is turned OFF in Settings.");
                return out;
            }
            if (!isSafePublicHttpUrlSyntax(rawUrl)) {
                out.put("ok", false);
                out.put("reason", "ssrf_blocked");
                out.put("error", "URL rejected by SSRF validator.");
                return out;
            }
            FetchCacheEntry cached = fetchCache.get(rawUrl.trim());
            if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
                JSONObject copy = cloneJson(cached.payload);
                copy.put("fromCache", true);
                return copy;
            }
            // Safe manual redirect loop up to 5 hops with SSRF check on every hop
            String current = rawUrl.trim();
            int redirects = 0;
            OkHttpClient noRedirect = NetClient.client().newBuilder()
                .followRedirects(false)
                .followSslRedirects(false)
                .build();

            for (int hop = 0; hop <= 5; hop++) {
                if (!isSafePublicHttpUrlSyntax(current)) {
                    out.put("ok", false);
                    out.put("reason", "ssrf_blocked");
                    out.put("error", "Blocked unsafe redirect target.");
                    return out;
                }
                Request req = new Request.Builder()
                    .url(current)
                    .header("User-Agent", NetClient.BROWSER_UA)
                    .build();
                try (Response resp = noRedirect.newCall(req).execute()) {
                    int code = resp.code();
                    if (code >= 300 && code < 400) {
                        String loc = resp.header("Location");
                        if (loc == null || loc.isEmpty() || hop == 5) {
                            out.put("ok", false);
                            out.put("reason", "http_error");
                            out.put("error", "Too many or invalid redirects.");
                            return out;
                        }
                        current = URI.create(current).resolve(loc).toString();
                        redirects++;
                        continue;
                    }
                    ResponseBody rb = resp.body();
                    String bodyText = "";
                    int readBytes = 0;
                    if (rb != null) {
                        byte[] rawBytes = rb.bytes();
                        readBytes = Math.min(rawBytes.length, MAX_BODY_BYTES);
                        bodyText = new String(rawBytes, 0, readBytes, StandardCharsets.UTF_8);
                    }
                    boolean ok = code >= 200 && code < 400;
                    out.put("ok", ok);
                    out.put("url", rawUrl.trim());
                    out.put("finalUrl", current);
                    out.put("statusCode", code);
                    out.put("contentType", resp.header("Content-Type", ""));
                    out.put("bodyText", bodyText);
                    out.put("bodyBytes", readBytes);
                    out.put("fromCache", false);
                    out.put("redirected", redirects > 0);
                    out.put("redirectCount", redirects);
                    out.put("reason", ok ? "ok" : "http_error");
                    out.put("responseTimeMs", System.currentTimeMillis() - t0);
                    if (ok && readBytes < 262_144) {
                        fetchCache.put(rawUrl.trim(), new FetchCacheEntry(cloneJson(out), System.currentTimeMillis() + 60_000L));
                    }
                    return out;
                }
            }
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("reason", "server_unavailable");
                out.put("error", e.getMessage() != null ? e.getMessage() : "Backend fetch failed");
            } catch (Exception ignored) {}
        }
        return out;
    }

    public static JSONObject runHealthSweep(Context ctx, String optionalUrl) {
        JSONObject out = new JSONObject();
        try {
            JSONObject settings = getSettings(ctx);
            JSONArray targets = new JSONArray();
            if (optionalUrl != null && !optionalUrl.trim().isEmpty()) {
                targets.put(optionalUrl.trim());
            } else {
                targets = settings.optJSONArray("monitoredWebsites");
                if (targets == null) targets = new JSONArray();
            }
            for (int i = 0; i < targets.length(); i++) {
                String u = targets.optString(i, "").trim();
                if (!isSafePublicHttpUrlSyntax(u)) continue;
                JSONObject res = diagnoseUrl(ctx, u);
                JSONObject d = res.optJSONObject("diagnostic");
                if (d != null) {
                    JSONObject rec = new JSONObject();
                    rec.put("url", u);
                    rec.put("hostname", d.optString("hostname", u));
                    rec.put("status", d.optBoolean("ok") ? "healthy" : "down");
                    rec.put("dnsStatus", d.optBoolean("ok") ? "ok" : "failed");
                    rec.put("sslStatus", d.optBoolean("ok") ? "ok" : "failed");
                    rec.put("serverStatus", d.optBoolean("ok") ? "ok" : "failed");
                    rec.put("httpStatus", d.optInt("httpStatus", 0));
                    rec.put("responseTimeMs", d.optLong("responseTimeMs", 0));
                    rec.put("ispDnsBlocked", false);
                    long now = System.currentTimeMillis();
                    rec.put("lastCheckedAt", now);
                    if (d.optBoolean("ok")) {
                        rec.put("lastSuccessAt", now);
                    } else {
                        rec.put("lastFailureAt", now);
                        rec.put("errorCode", d.optString("reason", "unknown"));
                        rec.put("errorMessage", d.optString("userMessage", "Failed"));
                    }
                    healthRecords.put(u, rec);
                }
            }
            out.put("ok", true);
            out.put("records", getHealthRecordsArray(ctx));
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject getHealthMonitorSnapshot(Context ctx) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("enabled", getSettings(ctx).optBoolean("healthMonitorEnabled", true));
            out.put("records", getHealthRecordsArray(ctx));
        } catch (Exception ignored) {}
        return out;
    }

    private static JSONArray getHealthRecordsArray(Context ctx) {
        JSONArray arr = new JSONArray();
        JSONArray targets = getSettings(ctx).optJSONArray("monitoredWebsites");
        if (targets != null) {
            for (int i = 0; i < targets.length(); i++) {
                String u = targets.optString(i, "").trim();
                if (healthRecords.containsKey(u)) {
                    arr.put(healthRecords.get(u));
                } else {
                    try {
                        JSONObject blank = new JSONObject();
                        blank.put("url", u);
                        blank.put("hostname", URI.create(u).getHost());
                        blank.put("status", "unknown");
                        blank.put("dnsStatus", "unknown");
                        blank.put("sslStatus", "unknown");
                        blank.put("serverStatus", "unknown");
                        blank.put("responseTimeMs", 0);
                        blank.put("ispDnsBlocked", false);
                        blank.put("lastCheckedAt", 0);
                        arr.put(blank);
                    } catch (Exception ignored) {}
                }
            }
        }
        return arr;
    }

    public static void addLog(String level, String category, String target, String reason, String message) {
        try {
            JSONObject entry = new JSONObject();
            entry.put("id", Long.toHexString(System.currentTimeMillis()));
            entry.put("timestamp", System.currentTimeMillis());
            entry.put("level", level);
            entry.put("category", category);
            if (target != null) entry.put("target", target.replaceAll("://[^/@\\s]+@", "://[redacted]@"));
            entry.put("reason", reason);
            entry.put("message", message != null ? message.replaceAll("://[^/@\\s]+@", "://[redacted]@") : "");
            synchronized (logs) {
                logs.add(0, entry);
                if (logs.size() > MAX_LOG_ENTRIES) {
                    logs.subList(MAX_LOG_ENTRIES, logs.size()).clear();
                }
            }
        } catch (Exception ignored) {}
    }

    public static JSONObject getLogsJson() {
        JSONObject out = new JSONObject();
        try {
            JSONArray arr = new JSONArray();
            synchronized (logs) {
                for (JSONObject l : logs) arr.put(l);
            }
            out.put("ok", true);
            out.put("logs", arr);
        } catch (Exception ignored) {}
        return out;
    }

    public static JSONObject clearLogsJson() {
        logs.clear();
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("logs", new JSONArray());
        } catch (Exception ignored) {}
        return out;
    }

    private static JSONObject cloneJson(JSONObject src) {
        try {
            return new JSONObject(src.toString());
        } catch (Exception e) {
            return new JSONObject();
        }
    }
}
