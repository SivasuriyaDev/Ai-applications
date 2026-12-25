# MX Studio — Website Connectivity & ISP Block Detection System

## Architecture Overview
The Website Connectivity Management & ISP Block Detection System provides resilient website reachability across the Node/Express server backend (`src/connectivity/*`), React Settings UI (`src/components/ConnectivityPanel.tsx`), and native Android runtime (`ConnectivityService.java`, `NetClient.java`, `LocalWebBridgeServer.java`, `MainActivity.java`).

## Core Components

### 1. DNS Management (`src/connectivity/dnsManager.ts` & `ConnectivityService.java`)
- **System DNS**: Native OS/ISP lookup (`dns.promises.lookup` / `InetAddress`).
- **DNS-over-HTTPS (DoH)**: Built-in support for trusted providers:
  - Cloudflare (`1.1.1.1/dns-query`)
  - Google Public DNS (`8.8.8.8/resolve`)
  - Quad9 Security (`9.9.9.9:5053/dns-query`)
  - AdGuard DNS (`dns.adguard-dns.com/dns-query`)
- **DNS-over-TLS (DoT)**: Direct RFC 7858 TCP port `853` binary wire transport (`encodeDnsQueryWire` / `parseDnsResponseWire`) using `tls.connect(..., { rejectUnauthorized: true })` on Node and `SSLSocket` + `HttpsURLConnection.getDefaultHostnameVerifier()` on Android.
- **ISP DNS Block Detection**: Flags DNS failures or ISP sinkhole responses returning private/reserved IP addresses and transparently recovers via the configured fallback resolver when permitted.

### 2. Connection Diagnostics (`src/connectivity/fallbackEngine.ts`)
Detects and surfaces actionable diagnostics for:
- `dns_error` / `isp_dns_failure`
- `timeout` (configurable DNS & connection timeouts)
- `ssl_error` (strictly blocked — never ignored or bypassed)
- `http_error` (4xx/5xx HTTP status reporting)
- `connection_refused` / `server_unavailable`
- `network_unavailable`
- `webview_incompat`
- `ssrf_blocked`

### 3. 7-Step Fallback Connection Engine (`executeFallbackConnection`)
1. Normal connection attempt (bypassing repeated hammering during host cooldown windows).
2. Diagnose DNS resolution (detecting System DNS failure or private sinkhole IP answers).
3. Retry using approved alternative encrypted DNS resolver (DoH/DoT).
4. Check website server availability with strict TLS validation and bounded retries.
5. Execute authorized backend fetch (when master switch & backend fetching are enabled).
6. Fall back to the administrator-configured fallback website URL (validated SSRF-safe).
7. Emit a clear human-readable diagnostic outcome.

### 4. Backend Website Fetching (`src/connectivity/connectivityFetcher.ts`)
- Manual redirect resolution up to 5 hops, re-validating SSRF rules on every redirect target.
- Blocks localhost, loopback (`127.0.0.0/8`, `::1`), RFC1918 private subnets, link-local / cloud metadata (`169.254.169.254`), and CGNAT ranges.
- Enforces `rejectUnauthorized: true` TLS validation, 2 MB response size cap, 64-entry bounded cache, per-host rate limiting, optional scoped `DomainCookieJar`, and credential-redacted logs.

### 5. Android WebView & Native Network Parity
- **`MainActivity.java`**: Enables JavaScript, DOM Storage, database storage, `CookieManager` (+ third-party cookies), Safe Browsing (`API 26+`), `WebChromeClient.onProgressChanged`, and strict `BridgeWebViewClient` error handling (`onReceivedError`, `onReceivedHttpError`, `onRenderProcessGone`, and `onReceivedSslError` which **always calls `handler.cancel()`**).
- **`setWebContentsDebuggingEnabled`**: Activated **only** when the APK has `ApplicationInfo.FLAG_DEBUGGABLE` AND Admin Settings enable `webViewDebugging`.
- **`NetClient.java`**: Wires OkHttp `Dns` resolution through `ConnectivityService.resolveForOkHttp`.

## API Endpoints (`/api/connectivity/*`)
- `GET /api/connectivity/settings` — Read active connectivity configuration.
- `POST /api/connectivity/settings` — Validate & persist admin connectivity settings.
- `GET /api/connectivity/dns/health` — Live health & latency check across System, Cloudflare, Google, and Quad9 resolvers.
- `POST /api/connectivity/diagnose` — Full diagnostics + 7-step fallback trace for a URL.
- `POST /api/connectivity/fetch` — Safe backend website fetch (requires master switch & backend fetch ON).
- `GET /api/connectivity/health-monitor` — View monitored website health records.
- `POST /api/connectivity/health-monitor/check` — Run lightweight staggered health sweep.
- `POST /api/connectivity/health-monitor/targets` — Add or remove monitored website URLs.
- `GET /api/connectivity/logs` & `POST /api/connectivity/logs/clear` — Inspect or clear redacted event logs.
- `POST /api/connectivity/webview-event` — Record WebView error events from Android/Web runtime.

## Admin Settings Reference
All settings are managed in **Settings → Connectivity, DNS & ISP Block Detection** and persisted server-side (`connectivity-settings.json`) and in Android `SharedPreferences` (`mx_connectivity_prefs`):
- Master ON/OFF switch
- Preferred DNS Provider & Transport Mode (`System`, `DoH`, `DoT`)
- DNS Fallback Toggle & Provider
- DNS Timeout (1,000–15,000 ms), Connection Timeout (2,000–30,000 ms), Retry Count (0–5)
- Backend Fetching ON/OFF
- Health Monitor ON/OFF & Interval (30s–3600s)
- WebView Debugging ON/OFF (debug builds only)
- Fallback Website URL
