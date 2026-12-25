package com.mxstudio.player.backend;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import okhttp3.ConnectionSpec;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

public final class NetClient {

    public static final String BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    public static final String DESKTOP_BROWSER_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

    private static final MediaType JSON_TYPE = MediaType.get("application/json; charset=utf-8");

    private static final okhttp3.Dns CONNECTIVITY_DNS = hostname -> {
        if ("127.0.0.1".equals(hostname) || "localhost".equalsIgnoreCase(hostname) || "::1".equals(hostname)) {
            return okhttp3.Dns.SYSTEM.lookup(hostname);
        }
        return ConnectivityService.resolveForOkHttp(hostname);
    };

    private static final OkHttpClient CLIENT = new OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .dns(CONNECTIVITY_DNS)
        .followRedirects(true)
        .followSslRedirects(true)
        .connectionSpecs(java.util.Arrays.asList(ConnectionSpec.MODERN_TLS, ConnectionSpec.COMPATIBLE_TLS, ConnectionSpec.CLEARTEXT))
        .build();

    private static final OkHttpClient MANUAL_CLIENT = CLIENT.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build();

    private static final OkHttpClient STREAM_CLIENT = CLIENT.newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build();

    private NetClient() {}

    public static OkHttpClient client() {
        return CLIENT;
    }

    public static OkHttpClient manualClient() {
        return MANUAL_CLIENT;
    }

    public static OkHttpClient streamClient() {
        return STREAM_CLIENT;
    }

    public static boolean isPublicHttpUrl(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim().replace(" ", "%20");
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return false;
        try {
            URI uri = URI.create(trimmed);
            String host = uri.getHost();
            if (host == null || host.isEmpty()) return false;
            String lower = host.toLowerCase();
            if (lower.equals("localhost") || lower.equals("127.0.0.1") || lower.equals("::1") || lower.equals("0.0.0.0")) {
                return false;
            }
            if (lower.endsWith(".local") || lower.endsWith(".internal")) return false;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static String getText(String url, Map<String, String> extraHeaders, int timeoutMs) throws IOException {
        String safeUrl = url != null ? url.trim().replace(" ", "%20") : "";
        OkHttpClient http = timeoutMs > 0 && timeoutMs != 20_000
            ? CLIENT.newBuilder().readTimeout(timeoutMs, TimeUnit.MILLISECONDS).connectTimeout(Math.min(timeoutMs, 12_000), TimeUnit.MILLISECONDS).build()
            : CLIENT;
        Request.Builder rb = new Request.Builder()
            .url(safeUrl)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Upgrade-Insecure-Requests", "1");
        if (extraHeaders != null) {
            for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                String val = sanitizeHeaderValue(entry.getValue());
                if (entry.getKey() != null && !val.isEmpty()) {
                    rb.header(entry.getKey().trim(), val);
                }
            }
        }
        try (Response resp = http.newCall(rb.build()).execute()) {
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " for " + safeUrl);
            }
            ResponseBody body = resp.body();
            return body != null ? body.string() : "";
        }
    }

    public static String getText(String url) throws IOException {
        return getText(url, Collections.emptyMap(), 12_000);
    }

    public static String postJson(String url, String jsonPayload, Map<String, String> extraHeaders, int timeoutMs) throws IOException {
        OkHttpClient http = timeoutMs > 0
            ? CLIENT.newBuilder().readTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
            : CLIENT;
        RequestBody body = RequestBody.create(jsonPayload != null ? jsonPayload : "{}", JSON_TYPE);
        Request.Builder rb = new Request.Builder()
            .url(url)
            .post(body)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/json, */*");
        if (extraHeaders != null) {
            for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                String val = sanitizeHeaderValue(entry.getValue());
                if (entry.getKey() != null && !val.isEmpty()) {
                    rb.header(entry.getKey().trim(), val);
                }
            }
        }
        try (Response resp = http.newCall(rb.build()).execute()) {
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " for " + url);
            }
            ResponseBody rbBody = resp.body();
            return rbBody != null ? rbBody.string() : "";
        }
    }

    public static Response executeStreamRequest(String url, Map<String, String> headers, boolean headOnly) throws IOException {
        String safeUrl = url != null ? url.trim().replace(" ", "%20") : "";
        Request.Builder rb = new Request.Builder()
            .url(safeUrl)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept-Language", "en-US,en;q=0.9");
        if (headOnly) {
            rb.head();
        } else {
            rb.get();
        }
        if (headers != null) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                String val = sanitizeHeaderValue(entry.getValue());
                if (entry.getKey() != null && !val.isEmpty()) {
                    rb.header(entry.getKey().trim(), val);
                }
            }
        }
        return STREAM_CLIENT.newCall(rb.build()).execute();
    }

    public static Response executeManualRequest(
        String method,
        String url,
        Map<String, String> headers,
        String formBody,
        int timeoutMs
    ) throws IOException {
        String safeUrl = url != null ? url.trim().replace(" ", "%20") : "";
        OkHttpClient http = timeoutMs > 0
            ? MANUAL_CLIENT.newBuilder().readTimeout(timeoutMs, TimeUnit.MILLISECONDS).connectTimeout(Math.min(timeoutMs, 10_000), TimeUnit.MILLISECONDS).build()
            : MANUAL_CLIENT;
        Request.Builder rb = new Request.Builder()
            .url(safeUrl)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,video/*,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
            .header("Upgrade-Insecure-Requests", "1");
        if ("POST".equalsIgnoreCase(method)) {
            RequestBody body = RequestBody.create(
                formBody != null ? formBody : "",
                MediaType.get("application/x-www-form-urlencoded; charset=utf-8")
            );
            rb.post(body);
        } else if ("HEAD".equalsIgnoreCase(method)) {
            rb.head();
        } else {
            rb.get();
        }
        if (headers != null) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                String val = sanitizeHeaderValue(entry.getValue());
                if (entry.getKey() != null && !val.isEmpty()) {
                    rb.header(entry.getKey().trim(), val);
                }
            }
        }
        return http.newCall(rb.build()).execute();
    }

    public static boolean isPrivateIpAddress(String host) {
        try {
            InetAddress addr = InetAddress.getByName(host);
            return addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress() || addr.isAnyLocalAddress();
        } catch (Exception ignored) {
            return false;
        }
    }

    public static String sanitizeHeaderValue(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if ((c >= 0x20 && c <= 0x7e) || c == '\t') {
                sb.append(c);
            }
        }
        return sb.toString().trim();
    }

    public static Headers buildHeaders(Map<String, String> map) {
        Headers.Builder b = new Headers.Builder();
        if (map != null) {
            for (Map.Entry<String, String> e : map.entrySet()) {
                String val = sanitizeHeaderValue(e.getValue());
                if (e.getKey() != null && !val.isEmpty()) {
                    b.add(e.getKey().trim(), val);
                }
            }
        }
        return b.build();
    }
}
