package com.mxstudio.app.backend

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import okhttp3.Cache
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.dnsoverhttps.DnsOverHttps
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

object NetClient {

    private data class BrowserProfile(
        val userAgent: String,
        val secChUa: String?,
        val secChUaMobile: String,
        val secChUaPlatform: String
    )

    private val CHROME_PROFILES = listOf(
        BrowserProfile(
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            secChUa = "\"Not(A:Brand\";v=\"99\", \"Google Chrome\";v=\"133\", \"Chromium\";v=\"133\"",
            secChUaMobile = "?0",
            secChUaPlatform = "\"Windows\""
        ),
        BrowserProfile(
            userAgent = "Mozilla/5.0 (Linux; Android 14; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.89 Mobile Safari/537.36",
            secChUa = "\"Not(A:Brand\";v=\"99\", \"Google Chrome\";v=\"133\", \"Chromium\";v=\"133\"",
            secChUaMobile = "?1",
            secChUaPlatform = "\"Android\""
        ),
        BrowserProfile(
            userAgent = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            secChUa = "\"Google Chrome\";v=\"131\", \"Chromium\";v=\"131\", \"Not_A Brand\";v=\"24\"",
            secChUaMobile = "?0",
            secChUaPlatform = "\"Linux\""
        )
    )

    private fun pickBrowserProfile(seed: String = ""): BrowserProfile {
        val normalizedSeed = if (seed.startsWith("http", ignoreCase = true)) {
            runCatching { URI(seed).host?.lowercase(Locale.US)?.removePrefix("www.") }.getOrNull() ?: seed
        } else {
            seed
        }
        val idx = (normalizedSeed.hashCode() and Int.MAX_VALUE) % CHROME_PROFILES.size
        return CHROME_PROFILES[idx]
    }

    fun chromeUserAgent(seed: String = ""): String = pickBrowserProfile(seed).userAgent

    @Volatile
    private var initialized = false

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()
    private val cfSolvedHosts = ConcurrentHashMap<String, Triple<String, String, Long>>()
    private val cfSolveLocks = ConcurrentHashMap<String, Any>()
    private val dnsCache = ConcurrentHashMap<String, Pair<List<InetAddress>, Long>>()
    private val dnsPool = Executors.newCachedThreadPool()

    lateinit var apiClient: OkHttpClient
        private set
    lateinit var playerClient: OkHttpClient
        private set

    fun init(context: Context) {
        if (initialized) return
        synchronized(this) {
            if (initialized) return
            val appCtx = context.applicationContext
            val bootstrapClient = OkHttpClient.Builder()
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(5, TimeUnit.SECONDS)
                .build()

            val cfDoh = buildDoh(
                bootstrapClient,
                "https://cloudflare-dns.com/dns-query",
                listOf("1.1.1.1", "1.0.0.1")
            )
            val quad9Doh = buildDoh(
                bootstrapClient,
                "https://dns.quad9.net/dns-query",
                listOf("9.9.9.9", "149.112.112.112")
            )
            val googleDoh = buildDoh(
                bootstrapClient,
                "https://dns.google/dns-query",
                listOf("8.8.8.8", "8.8.4.4")
            )

            // Race DoH providers + cache results for 10 min so movie loading is fast and ISP-block resistant
            val multiDns = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    val key = hostname.lowercase(Locale.US)
                    if (key == "localhost" || key == "127.0.0.1") {
                        return listOf(InetAddress.getByName("127.0.0.1"))
                    }
                    dnsCache[key]?.let { (cached, ts) ->
                        if (cached.isNotEmpty() && System.currentTimeMillis() - ts < 30 * 60_000L) {
                            return cached
                        }
                    }

                    val providers = listOfNotNull(cfDoh, googleDoh, quad9Doh)
                    if (providers.isNotEmpty()) {
                        val ecs = ExecutorCompletionService<List<InetAddress>>(dnsPool)
                        val submitted = providers.map { provider ->
                            ecs.submit(Callable {
                                runCatching { provider.lookup(hostname) }.getOrNull().orEmpty()
                                    .filter { isPublicInetAddress(it) }
                            })
                        }
                        val deadline = System.currentTimeMillis() + 3_500L
                        try {
                            repeat(submitted.size) {
                                val rem = deadline - System.currentTimeMillis()
                                if (rem <= 0L) return@repeat
                                val f = ecs.poll(rem, TimeUnit.MILLISECONDS) ?: return@repeat
                                val res = runCatching { f.get() }.getOrNull().orEmpty()
                                if (res.isNotEmpty()) {
                                    // Prefer IPv4 first so mobile networks with partial IPv6 routes don't stall on TLS handshakes
                                    val ordered = res.sortedBy { if (it is Inet4Address) 0 else 1 }
                                    dnsCache[key] = ordered to System.currentTimeMillis()
                                    for (s in submitted) {
                                        if (s !== f) s.cancel(true)
                                    }
                                    return ordered
                                }
                            }
                        } catch (_: Throwable) {
                        }
                    }

                    // Do NOT cache Dns.SYSTEM fallback so a transient slow DoH query never poisons ISP-blocked domains
                    return Dns.SYSTEM.lookup(hostname)
                        .sortedBy { if (it is Inet4Address) 0 else 1 }
                }
            }

            val cookieJar = object : CookieJar {
                override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
                    for (c in cookies) {
                        val domainKey = c.domain.lowercase(Locale.US).removePrefix(".").ifBlank {
                            url.host.lowercase(Locale.US)
                        }
                        val list = cookieStore.getOrPut(domainKey) { ArrayList() }
                        synchronized(list) {
                            list.removeAll { it.name == c.name && it.path == c.path }
                            if (c.expiresAt >= System.currentTimeMillis()) {
                                list.add(c)
                            }
                        }
                    }
                }

                override fun loadForRequest(url: HttpUrl): List<Cookie> {
                    val now = System.currentTimeMillis()
                    val matched = ArrayList<Cookie>()
                    for (list in cookieStore.values) {
                        synchronized(list) {
                            val it = list.iterator()
                            while (it.hasNext()) {
                                val c = it.next()
                                if (c.expiresAt < now) {
                                    it.remove()
                                } else if (c.matches(url)) {
                                    matched.add(c)
                                }
                            }
                        }
                    }
                    return matched
                }
            }

            val cacheDir = File(appCtx.cacheDir, "mx_http_cache")
            apiClient = OkHttpClient.Builder()
                .dns(multiDns)
                .cookieJar(cookieJar)
                .cache(Cache(cacheDir, 16L * 1024L * 1024L))
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(18, TimeUnit.SECONDS)
                .writeTimeout(15, TimeUnit.SECONDS)
                .build()

            playerClient = OkHttpClient.Builder()
                .dns(multiDns)
                .cookieJar(cookieJar)
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(45, TimeUnit.SECONDS)
                .build()

            initialized = true
        }
    }

    private fun buildDoh(client: OkHttpClient, url: String, ips: List<String>): Dns? {
        return try {
            val httpUrl = url.toHttpUrlOrNull() ?: return null
            val addrs = ips.map { InetAddress.getByName(it) }
            DnsOverHttps.Builder()
                .client(client)
                .url(httpUrl)
                .bootstrapDnsHosts(addrs)
                .build()
        } catch (_: Throwable) {
            null
        }
    }

    fun isSafePublicHttpUrl(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        return try {
            val uri = URI(rawUrl.trim())
            val scheme = uri.scheme?.lowercase(Locale.US) ?: return false
            if (scheme != "http" && scheme != "https") return false
            val host = uri.host?.lowercase(Locale.US) ?: return false
            if (host == "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
                return false
            }
            if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("169.254.") || host.startsWith("192.168.")) {
                return false
            }
            if (host.startsWith("172.")) {
                val second = host.split('.').getOrNull(1)?.toIntOrNull()
                if (second != null && second in 16..31) return false
            }
            if (host == "::1" || host == "[::1]" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
                return false
            }
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun isPublicInetAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress || addr.isMulticastAddress
        ) {
            return false
        }
        if (addr is Inet4Address) {
            val b = addr.address
            val first = b[0].toInt() and 0xFF
            val second = b[1].toInt() and 0xFF
            if (first == 0 || first == 10 || first == 127) return false
            if (first == 100 && second in 64..127) return false
            if (first == 169 && second == 254) return false
            if (first == 172 && second in 16..31) return false
            if (first == 192 && second == 168) return false
        } else if (addr is Inet6Address) {
            val b = addr.address
            val first = b[0].toInt() and 0xFF
            if ((first and 0xFE) == 0xFC) return false
        }
        return true
    }

    private fun lookupCfSession(host: String): Pair<String, String>? {
        if (host.isBlank()) return null
        val now = System.currentTimeMillis()
        cfSolvedHosts[host]?.let { (cookieStr, ua, ts) ->
            if (now - ts < 20 * 60_000L && cookieStr.isNotBlank()) return cookieStr to ua
        }
        val bare = host.removePrefix("www.")
        cfSolvedHosts[bare]?.let { (cookieStr, ua, ts) ->
            if (now - ts < 20 * 60_000L && cookieStr.isNotBlank()) return cookieStr to ua
        }
        return null
    }

    private fun lookupCfCookie(host: String): String? = lookupCfSession(host)?.first

    private fun saveCfSession(host: String, cookieStr: String, ua: String) {
        if (host.isBlank() || cookieStr.isBlank()) return
        val now = System.currentTimeMillis()
        cfSolvedHosts[host] = Triple(cookieStr, ua, now)
        val bare = host.removePrefix("www.")
        if (bare != host) cfSolvedHosts[bare] = Triple(cookieStr, ua, now)
    }

    data class FetchTextResult(val body: String, val finalUrl: String)

    fun fetchTextWithMeta(
        url: String,
        referer: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Long = 12_000L,
        allowWebViewCfBypass: Boolean = true,
        context: Context? = null,
        requiredMarker: String? = null
    ): FetchTextResult {
        if (!isSafePublicHttpUrl(url)) throw IOException("Unsafe URL")
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val cfSession = lookupCfSession(host)
        val profile = pickBrowserProfile(url)
        val ua = extraHeaders["User-Agent"] ?: cfSession?.second ?: profile.userAgent
        val isJson = extraHeaders["Accept"]?.contains("json", true) == true
        val secFetchSite = if (!referer.isNullOrBlank()) {
            val refHost = runCatching { URI(referer).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
            if (refHost == host) "same-origin" else "cross-site"
        } else {
            "none"
        }
        val reqBuilder = Request.Builder()
            .url(url)
            .header("User-Agent", ua)
            .header(
                "Accept",
                if (isJson) "application/json, text/plain, */*"
                else "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
            )
            .header("Accept-Language", "en-US,en;q=0.9,ta;q=0.8")
            .header("Cache-Control", "no-cache")
            .header("Sec-Fetch-Dest", if (isJson) "empty" else "document")
            .header("Sec-Fetch-Mode", if (isJson) "cors" else "navigate")
            .header("Sec-Fetch-Site", secFetchSite)
        if (!extraHeaders.containsKey("User-Agent") && cfSession == null && profile.secChUa != null) {
            reqBuilder.header("Sec-Ch-Ua", profile.secChUa)
            reqBuilder.header("Sec-Ch-Ua-Mobile", profile.secChUaMobile)
            reqBuilder.header("Sec-Ch-Ua-Platform", profile.secChUaPlatform)
        }
        if (!isJson) {
            reqBuilder.header("Sec-Fetch-User", "?1")
            reqBuilder.header("Upgrade-Insecure-Requests", "1")
        }

        if (!referer.isNullOrBlank()) {
            reqBuilder.header("Referer", referer)
        }
        if (!extraHeaders.containsKey("Cookie")) {
            cfSession?.first?.let { reqBuilder.header("Cookie", it) }
        }
        for ((k, v) in extraHeaders) {
            reqBuilder.header(k, v)
        }

        val client = apiClient.newBuilder()
            .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .build()

        client.newCall(reqBuilder.build()).execute().use { resp ->
            val finalUrl = resp.request.url.toString()
            val bodyStr = resp.body?.string().orEmpty()
            val isCf = looksLikeCloudflareChallenge(bodyStr)
            val markerOk = requiredMarker.isNullOrBlank() || bodyStr.contains(requiredMarker, ignoreCase = true)
            if (resp.isSuccessful && !isCf && markerOk) {
                return FetchTextResult(bodyStr, finalUrl)
            }
            if ((resp.code == 403 || resp.code == 503 || isCf || (!requiredMarker.isNullOrBlank() && !markerOk)) &&
                allowWebViewCfBypass && context != null
            ) {
                val solved = solveCloudflareWithWebView(context, finalUrl, requiredMarker)
                if (solved != null && solved.first.isNotBlank()) {
                    return FetchTextResult(solved.first, solved.second)
                }
            }
            if (!resp.isSuccessful) {
                throw IOException("HTTP ${resp.code} for $url")
            }
            return FetchTextResult(bodyStr, finalUrl)
        }
    }

    fun fetchText(
        url: String,
        referer: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Long = 12_000L,
        allowWebViewCfBypass: Boolean = true,
        context: Context? = null
    ): String = fetchTextWithMeta(
        url = url,
        referer = referer,
        extraHeaders = extraHeaders,
        timeoutMs = timeoutMs,
        allowWebViewCfBypass = allowWebViewCfBypass,
        context = context
    ).body

    fun fetchJson(
        url: String,
        referer: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Long = 10_000L
    ): String {
        val merged = HashMap<String, String>(extraHeaders)
        if (!merged.containsKey("Accept")) {
            merged["Accept"] = "application/json, text/plain, */*"
        }
        return fetchText(
            url = url,
            referer = referer,
            extraHeaders = merged,
            timeoutMs = timeoutMs,
            allowWebViewCfBypass = false
        )
    }

    fun fetchBytes(
        url: String,
        referer: String? = null,
        timeoutMs: Long = 10_000L,
        maxBytes: Int = 2 * 1024 * 1024
    ): ByteArray? {
        if (!isSafePublicHttpUrl(url)) return null
        val client = apiClient.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", chromeUserAgent(url))
            .apply {
                if (!referer.isNullOrBlank()) header("Referer", referer)
            }
            .build()
        return runCatching {
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val bytes = resp.body?.bytes() ?: return@use null
                if (bytes.size > maxBytes) bytes.copyOf(maxBytes) else bytes
            }
        }.getOrNull()
    }

    fun openCall(
        url: String,
        referer: String? = null,
        userAgent: String? = null,
        cookie: String? = null,
        origin: String? = null,
        rangeHeader: String? = null,
        timeoutMs: Long = 20_000L
    ): Response {
        if (!isSafePublicHttpUrl(url)) throw IOException("Blocked non-public URL")
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val cfSession = lookupCfSession(host)
        val resolvedUa = userAgent?.takeIf { it.isNotBlank() } ?: cfSession?.second ?: chromeUserAgent(url)
        val resolvedCookie = cookie?.takeIf { it.isNotBlank() } ?: cfSession?.first
        val reqBuilder = Request.Builder()
            .url(url)
            .header("User-Agent", resolvedUa)
            .header("Accept", "*/*")
            .header("Accept-Language", "en-US,en;q=0.9")
        if (!referer.isNullOrBlank()) reqBuilder.header("Referer", referer)
        if (!origin.isNullOrBlank()) reqBuilder.header("Origin", origin)
        if (!resolvedCookie.isNullOrBlank()) reqBuilder.header("Cookie", resolvedCookie)
        if (!rangeHeader.isNullOrBlank()) reqBuilder.header("Range", rangeHeader)

        val client = playerClient.newBuilder()
            .connectTimeout(timeoutMs.coerceAtMost(15_000L), TimeUnit.MILLISECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .build()
        val first = client.newCall(reqBuilder.build()).execute()
        if ((first.code == 401 || first.code == 403) && (!referer.isNullOrBlank() || !origin.isNullOrBlank())) {
            runCatching { first.close() }
            val retryBuilder = Request.Builder()
                .url(url)
                .header("User-Agent", resolvedUa)
                .header("Accept", "*/*")
                .header("Accept-Language", "en-US,en;q=0.9")
            if (!resolvedCookie.isNullOrBlank()) retryBuilder.header("Cookie", resolvedCookie)
            if (!rangeHeader.isNullOrBlank()) retryBuilder.header("Range", rangeHeader)
            return client.newCall(retryBuilder.build()).execute()
        }
        return first
    }

    private fun looksLikeCloudflareChallenge(html: String): Boolean {
        if (html.length > 260_000) return false
        val lower = html.lowercase(Locale.US)
        return lower.contains("just a moment...") ||
            lower.contains("cf-browser-verification") ||
            lower.contains("_cf_chl_opt") ||
            lower.contains("__cf_chl_") ||
            lower.contains("challenge-platform/h/") ||
            lower.contains("challenges.cloudflare.com") ||
            lower.contains("cf-turnstile") ||
            lower.contains("verify you are human") ||
            lower.contains("enable javascript and cookies") ||
            lower.contains("checking your browser before accessing")
    }

    private fun sanitizeWebViewUa(raw: String?): String {
        val base = raw.orEmpty().trim()
        if (base.isEmpty()) return CHROME_PROFILES[1].userAgent
        return base.replace("; wv", "").replace(Regex("""\s{2,}"""), " ").trim()
    }

    private fun solveCloudflareWithWebView(
        context: Context,
        url: String,
        requiredMarker: String? = null
    ): Pair<String, String>? {
        if (Looper.myLooper() == Looper.getMainLooper()) return null
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val bareHost = host.removePrefix("www.")
        val lock = cfSolveLocks.getOrPut(bareHost.ifBlank { url }) { Any() }
        synchronized(lock) {
            // If another thread just solved Cloudflare for this host, retry via OkHttp cleanly!
            lookupCfSession(host)?.let { (ck, solvedUa) ->
                val directRetry = runCatching {
                    val req = Request.Builder()
                        .url(url)
                        .header("User-Agent", solvedUa)
                        .header("Cookie", ck)
                        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                        .header("Accept-Language", "en-US,en;q=0.9,ta;q=0.8")
                        .build()
                    apiClient.newBuilder().callTimeout(8_000L, TimeUnit.MILLISECONDS).build()
                        .newCall(req).execute().use { resp ->
                            val s = resp.body?.string().orEmpty()
                            val fUrl = resp.request.url.toString()
                            val markerOk = requiredMarker.isNullOrBlank() || s.contains(requiredMarker, ignoreCase = true)
                            if (resp.isSuccessful && !looksLikeCloudflareChallenge(s) && s.length > 500 && markerOk) s to fUrl else null
                        }
                }.getOrNull()
                if (directRetry != null) return directRetry
            }

            val latch = CountDownLatch(1)
            var resultPair: Pair<String, String>? = null
            val mainHandler = Handler(Looper.getMainLooper())
            mainHandler.post {
                var wv: WebView? = null
                try {
                    wv = WebView(context.applicationContext).apply {
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        // Use real Android WebView UA (without '; wv') so Sec-CH-UA-Platform matches Cloudflare Turnstile
                        settings.userAgentString = sanitizeWebViewUa(settings.userAgentString)
                        settings.cacheMode = WebSettings.LOAD_NO_CACHE
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    }
                    val activeWvUa = wv.settings.userAgentString ?: CHROME_PROFILES[1].userAgent
                    CookieManager.getInstance().setAcceptCookie(true)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
                    var attempts = 0
                    val checkScheduled = AtomicBoolean(false)
                    val finished = AtomicBoolean(false)
                    val checkRunnable = object : Runnable {
                        override fun run() {
                            if (finished.get()) return
                            val currentWv = wv ?: return
                            attempts++
                            val currentLoadedUrl = currentWv.url?.takeIf { it.startsWith("http", true) } ?: url
                            currentWv.evaluateJavascript("document.documentElement.outerHTML") { raw ->
                                if (finished.get()) return@evaluateJavascript
                                val unescaped = decodeJsString(raw)
                                val markerOk = requiredMarker.isNullOrBlank() ||
                                    unescaped.contains(requiredMarker, ignoreCase = true)
                                val looksReady = unescaped.length > 1200 &&
                                    !looksLikeCloudflareChallenge(unescaped) &&
                                    markerOk &&
                                    (unescaped.contains("<a ", ignoreCase = true) || unescaped.contains("href=", ignoreCase = true))
                                if (looksReady) {
                                    finished.set(true)
                                    resultPair = unescaped to currentLoadedUrl
                                    val cm = CookieManager.getInstance()
                                    val finalHost = runCatching { URI(currentLoadedUrl).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
                                    val ck = cm.getCookie(currentLoadedUrl)
                                        ?: cm.getCookie(url)
                                        ?: (if (finalHost.isNotEmpty()) cm.getCookie("https://$finalHost") else null)
                                        ?: (if (host.isNotEmpty()) cm.getCookie("https://$host") else null)
                                    if (!ck.isNullOrBlank()) {
                                        if (finalHost.isNotEmpty()) saveCfSession(finalHost, ck, activeWvUa)
                                        if (host.isNotEmpty()) saveCfSession(host, ck, activeWvUa)
                                    }
                                    runCatching { cm.flush() }
                                    runCatching { currentWv.destroy() }
                                    latch.countDown()
                                } else if (attempts >= 16) {
                                    finished.set(true)
                                    runCatching { currentWv.destroy() }
                                    latch.countDown()
                                } else {
                                    mainHandler.postDelayed(this, 800L)
                                }
                            }
                        }
                    }
                    wv.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, loadedUrl: String?) {
                            if (checkScheduled.compareAndSet(false, true)) {
                                mainHandler.postDelayed(checkRunnable, 850L)
                            }
                        }

                        override fun onReceivedError(
                            view: WebView?,
                            request: WebResourceRequest?,
                            error: WebResourceError?
                        ) {
                            if (request?.isForMainFrame == true && checkScheduled.compareAndSet(false, true)) {
                                mainHandler.postDelayed(checkRunnable, 1200L)
                            }
                        }
                    }
                    wv.loadUrl(url)
                } catch (_: Throwable) {
                    runCatching { wv?.destroy() }
                    latch.countDown()
                }
            }
            latch.await(15, TimeUnit.SECONDS)
            return resultPair
        }
    }

    private fun decodeJsString(raw: String?): String {
        if (raw == null || raw == "null") return ""
        return try {
            org.json.JSONTokener(raw).nextValue()?.toString().orEmpty()
        } catch (_: Throwable) {
            raw.trim('"')
        }
    }
}
