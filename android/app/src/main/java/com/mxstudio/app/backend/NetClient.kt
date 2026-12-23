package com.mxstudio.app.backend

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import okhttp3.Cache
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.dnsoverhttps.DnsOverHttps
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketAddress
import java.net.URI
import javax.net.SocketFactory
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.LinkedHashMap
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Callable
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.min
import kotlin.math.pow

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
        // Always match the real Android device OS/platform so Cloudflare UA/TLS checks don't flag Windows/Linux mismatches
        return CHROME_PROFILES[1]
    }

    fun chromeUserAgent(seed: String = ""): String = pickBrowserProfile(seed).userAgent

    @Volatile
    private var initialized = false

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()
    private val cfSolvedHosts = ConcurrentHashMap<String, Triple<String, String, Long>>()
    private val cfSolveLocks = ConcurrentHashMap<String, Any>()
    private val dnsCache = ConcurrentHashMap<String, Pair<List<InetAddress>, Long>>()
    private val dnsPool = Executors.newCachedThreadPool()
    private val sniRelayPool = Executors.newCachedThreadPool()

    enum class SniBypassMode { TCP_SPLIT, TLS_RECORD }

    private const val SNI_MODE_TTL_MS = 30 * 60_000L
    private val sniBypassHostModes = ConcurrentHashMap<String, Pair<SniBypassMode, Long>>()

    private val MOVIE_SOURCE_HOST_HINT_RX = Regex(
        """(?:^|\.)(?:1tamilmv|1tamilblasters|netmirror|moviesda\d*|moviesdamovies|moviesdahd|moviesdaweb|isaiidub|isaidub[a-z0-9-]*|dubpage|dubmv|dubshare|uptodub|moviespage|downloadpage|uptomkv|fastbytes|onestream|aoneroom|hakunaymatata|123movienow|tamilrockers|tamilprint)\.[a-z0-9-]+$""",
        RegexOption.IGNORE_CASE
    )

    private fun isMovieSourceHostForSni(host: String): Boolean {
        return host.isNotBlank() && MOVIE_SOURCE_HOST_HINT_RX.containsMatchIn(host.lowercase(Locale.US))
    }

    private fun rememberSniMode(host: String, mode: SniBypassMode) {
        if (host.isBlank()) return
        sniBypassHostModes[host.lowercase(Locale.US)] = mode to System.currentTimeMillis()
    }

    private fun lookupRememberedSniMode(host: String): SniBypassMode? {
        if (host.isBlank()) return null
        val key = host.lowercase(Locale.US)
        val entry = sniBypassHostModes[key] ?: return null
        if (System.currentTimeMillis() - entry.second > SNI_MODE_TTL_MS) {
            sniBypassHostModes.remove(key)
            return null
        }
        return entry.first
    }

    private class SniSplitSocket(private val mode: SniBypassMode) : Socket() {
        private val upstream = Socket()

        @Volatile
        private var relayServer: ServerSocket? = null

        @Volatile
        private var localPeer: Socket? = null

        private val closedFlag = AtomicBoolean(false)

        override fun connect(endpoint: SocketAddress?) {
            connect(endpoint, 0)
        }

        override fun connect(endpoint: SocketAddress?, timeout: Int) {
            if (endpoint !is InetSocketAddress || endpoint.address?.isLoopbackAddress == true) {
                super.connect(endpoint, timeout)
                return
            }
            val connectTimeoutMs = if (timeout > 0) timeout else 12_000
            upstream.tcpNoDelay = true
            upstream.connect(endpoint, connectTimeoutMs)

            val loopback = InetAddress.getByName("127.0.0.1")
            val srv = ServerSocket(0, 1, loopback).apply { soTimeout = 5_000 }
            relayServer = srv

            sniRelayPool.execute {
                try {
                    val peer = srv.accept().apply { tcpNoDelay = true }
                    localPeer = peer
                    runCatching { srv.close() }
                    relayServer = null

                    // Downstream pump: remote -> local
                    sniRelayPool.execute {
                        try {
                            val uIn = upstream.getInputStream()
                            val pOut = peer.getOutputStream()
                            val buf = ByteArray(8192)
                            while (!closedFlag.get()) {
                                val n = uIn.read(buf)
                                if (n < 0) break
                                pOut.write(buf, 0, n)
                                pOut.flush()
                            }
                            runCatching { peer.shutdownOutput() }
                        } catch (_: Throwable) {
                        } finally {
                            closeQuietly()
                        }
                    }

                    // Upstream pump: local -> remote (fragments first TLS ClientHello packet)
                    try {
                        val pIn = peer.getInputStream()
                        val uOut = upstream.getOutputStream()
                        val buf = ByteArray(8192)
                        var firstChunk = true
                        while (!closedFlag.get()) {
                            val n = pIn.read(buf)
                            if (n < 0) break
                            if (firstChunk) {
                                firstChunk = false
                                writeFirstChunkMaybeSniSplit(uOut, buf, n, mode)
                            } else {
                                uOut.write(buf, 0, n)
                                uOut.flush()
                            }
                        }
                        runCatching { upstream.shutdownOutput() }
                    } catch (_: Throwable) {
                    } finally {
                        closeQuietly()
                    }
                } catch (_: Throwable) {
                    closeQuietly()
                }
            }

            try {
                super.connect(InetSocketAddress(loopback, srv.localPort), connectTimeoutMs.coerceAtMost(5_000))
            } catch (t: Throwable) {
                closeQuietly()
                throw t
            }
        }

        private fun writeFirstChunkMaybeSniSplit(
            out: java.io.OutputStream,
            buf: ByteArray,
            len: Int,
            mode: SniBypassMode
        ) {
            val isClientHello = len >= 9 &&
                buf[0] == 0x16.toByte() &&
                buf[1] == 0x03.toByte() &&
                (buf[2].toInt() and 0xFF) <= 4 &&
                buf[5] == 0x01.toByte()

            if (!isClientHello) {
                out.write(buf, 0, len)
                out.flush()
                return
            }

            val declaredLen = ((buf[3].toInt() and 0xFF) shl 8) or (buf[4].toInt() and 0xFF)
            if (mode == SniBypassMode.TLS_RECORD && len >= 40 && 5 + declaredLen == len) {
                val verMajor = buf[1]
                val verMinor = buf[2]
                val step = 28
                var offset = 5
                var splits = 0
                while (offset < len) {
                    val sliceLen = minOf(step, len - offset)
                    val record = ByteArray(5 + sliceLen)
                    record[0] = 0x16.toByte()
                    record[1] = verMajor
                    record[2] = verMinor
                    record[3] = ((sliceLen ushr 8) and 0xFF).toByte()
                    record[4] = (sliceLen and 0xFF).toByte()
                    System.arraycopy(buf, offset, record, 5, sliceLen)
                    out.write(record)
                    out.flush()
                    offset += sliceLen
                    splits++
                    if (offset < len && splits <= 4) {
                        runCatching { Thread.sleep(1L) }
                    }
                }
                return
            }

            // Default TCP_SPLIT: fracture TLS ClientHello into small TCP segments across the SNI extension
            val chunkSizes = intArrayOf(5, 16, 24, 32)
            var offset = 0
            var idx = 0
            while (offset < len && idx < chunkSizes.size) {
                val sliceLen = minOf(chunkSizes[idx], len - offset)
                out.write(buf, offset, sliceLen)
                out.flush()
                offset += sliceLen
                idx++
                if (offset < len) {
                    runCatching { Thread.sleep(1L) }
                }
            }
            if (offset < len) {
                out.write(buf, offset, len - offset)
                out.flush()
            }
        }

        private fun closeQuietly() {
            closedFlag.set(true)
            runCatching { localPeer?.close() }
            runCatching { upstream.close() }
            runCatching { relayServer?.close() }
            runCatching { super.close() }
        }

        override fun close() {
            closeQuietly()
        }
    }

    private class SniBypassSocketFactory(private val mode: SniBypassMode) : SocketFactory() {
        override fun createSocket(): Socket = SniSplitSocket(mode)

        override fun createSocket(host: String?, port: Int): Socket =
            SniSplitSocket(mode).apply { connect(InetSocketAddress(host, port), 12_000) }

        override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket =
            SniSplitSocket(mode).apply { connect(InetSocketAddress(host, port), 12_000) }

        override fun createSocket(host: InetAddress?, port: Int): Socket =
            SniSplitSocket(mode).apply { connect(InetSocketAddress(host, port), 12_000) }

        override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
            SniSplitSocket(mode).apply { connect(InetSocketAddress(address, port), 12_000) }
    }

    private class HostRateState(maxConcurrent: Int) {
        val semaphore = Semaphore(maxConcurrent, true)
        val lastRequestAtMs = AtomicLong(0L)
        val cooldownUntilMs = AtomicLong(0L)
        val consecutiveRateLimits = AtomicInteger(0)
        val paceLock = Any()
    }

    private data class CachedTextEntry(val result: FetchTextResult, val expiresAtMs: Long)

    private val FAST_CDN_HOSTS = setOf(
        "v3-cinemeta.strem.io",
        "v3.sg.media-imdb.com",
        "images.metahub.space",
        "mediafusion.elfhosted.com",
        "torrentsdb.com",
        "torrentio.strem.fun",
        "comet.elfhosted.com"
    )
    private val hostRateStates = ConcurrentHashMap<String, HostRateState>()
    private val inFlightTextFetches = ConcurrentHashMap<String, CompletableFuture<FetchTextResult>>()
    private val textResponseCache: MutableMap<String, CachedTextEntry> =
        Collections.synchronizedMap(object : LinkedHashMap<String, CachedTextEntry>(100, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, CachedTextEntry>?): Boolean {
                return size > 80
            }
        })

    private fun parseRetryAfterMs(headerVal: String?, statusCode: Int, consecutiveHits: Int): Long {
        val minMs = 2_000L
        val maxMs = 120_000L
        if (!headerVal.isNullOrBlank()) {
            val trimmed = headerVal.trim()
            val sec = trimmed.toLongOrNull()
            if (sec != null && sec > 0L) {
                return (sec * 1_000L).coerceIn(minMs, maxMs)
            }
            val parsedMs = runCatching {
                val fmt = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US)
                fmt.timeZone = TimeZone.getTimeZone("GMT")
                fmt.parse(trimmed)?.time
            }.getOrNull()
            if (parsedMs != null) {
                val delta = parsedMs - System.currentTimeMillis()
                if (delta > 0L) return delta.coerceIn(minMs, maxMs)
            }
        }
        val exp = (consecutiveHits - 1).coerceIn(0, 5)
        val base = when (statusCode) {
            429 -> 5_000L
            503 -> 3_000L
            else -> 1_500L
        }
        return min(maxMs, (base * 2.0.pow(exp.toDouble())).toLong())
    }

    private fun getHostRateState(host: String, isFastCdn: Boolean, isJson: Boolean): HostRateState {
        val key = host.lowercase(Locale.US)
        val maxConcurrent = when {
            isFastCdn -> 10
            isJson -> 4
            else -> 2
        }
        return hostRateStates.computeIfAbsent(key) { HostRateState(maxConcurrent) }
    }

    private fun checkHostCooldown(host: String): Long {
        val state = hostRateStates[host.lowercase(Locale.US)] ?: return 0L
        val rem = state.cooldownUntilMs.get() - System.currentTimeMillis()
        return if (rem > 0L) rem else 0L
    }

    private fun recordHostRateLimit(host: String, retryAfter: String?, statusCode: Int): Long {
        val state = getHostRateState(host, FAST_CDN_HOSTS.contains(host.lowercase(Locale.US)), false)
        val hits = state.consecutiveRateLimits.incrementAndGet().coerceAtMost(8)
        val backoffMs = parseRetryAfterMs(retryAfter, statusCode, hits)
        val targetUntil = System.currentTimeMillis() + backoffMs
        state.cooldownUntilMs.accumulateAndGet(targetUntil) { prev, next -> maxOf(prev, next) }
        return backoffMs
    }

    private fun recordHostSuccess(host: String) {
        hostRateStates[host.lowercase(Locale.US)]?.consecutiveRateLimits?.set(0)
    }

    private fun <T> withHostRateLimit(
        host: String,
        isJson: Boolean,
        timeoutMs: Long,
        block: () -> T
    ): T {
        val lowerHost = host.lowercase(Locale.US)
        val isFastCdn = FAST_CDN_HOSTS.contains(lowerHost)
        val remBefore = checkHostCooldown(lowerHost)
        if (remBefore > 2_500L) {
            val secs = ((remBefore + 999L) / 1000L).coerceAtLeast(1L)
            throw IOException("HTTP 429 cooldown active for $lowerHost (retry in ${secs}s)")
        }
        val state = getHostRateState(lowerHost, isFastCdn, isJson)
        val acquireTimeout = timeoutMs.coerceIn(1_500L, 12_000L)
        if (!state.semaphore.tryAcquire(acquireTimeout, TimeUnit.MILLISECONDS)) {
            throw IOException("Rate limit queue timeout for $lowerHost")
        }
        try {
            val remAfter = checkHostCooldown(lowerHost)
            if (remAfter > 2_500L) {
                val secs = ((remAfter + 999L) / 1000L).coerceAtLeast(1L)
                throw IOException("HTTP 429 cooldown active for $lowerHost (retry in ${secs}s)")
            }
            if (remAfter > 0L) {
                Thread.sleep(remAfter)
            }
            val minSpacingMs = when {
                isFastCdn -> 0L
                isJson -> 150L
                else -> 350L
            }
            if (minSpacingMs > 0L) {
                synchronized(state.paceLock) {
                    val now = System.currentTimeMillis()
                    val elapsed = now - state.lastRequestAtMs.get()
                    if (elapsed < minSpacingMs) {
                        Thread.sleep(minSpacingMs - elapsed)
                    }
                    state.lastRequestAtMs.set(System.currentTimeMillis())
                }
            }
            return block()
        } finally {
            state.semaphore.release()
        }
    }

    @Volatile
    private var webViewHostRef: WeakReference<ViewGroup>? = null

    fun attachWebViewHost(container: ViewGroup?) {
        webViewHostRef = if (container != null) WeakReference(container) else null
    }

    fun detachWebViewHost(container: ViewGroup?) {
        val current = webViewHostRef?.get()
        if (container == null || current === container) {
            webViewHostRef = null
        }
    }

    lateinit var apiClient: OkHttpClient
        private set
    lateinit var http1Client: OkHttpClient
        private set
    lateinit var sniTcpClient: OkHttpClient
        private set
    lateinit var sniRecordClient: OkHttpClient
        private set
    lateinit var playerClient: OkHttpClient
        private set
    lateinit var sniPlayerClient: OkHttpClient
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

            // Race DoH providers + cache results for 30 min so movie scraping is fast and ISP-block resistant
            val multiDns = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    val key = hostname.lowercase(Locale.US)
                    if (key == "localhost" || key == "127.0.0.1") {
                        return listOf(InetAddress.getByName("127.0.0.1"))
                    }
                    val cachedEntry = dnsCache[key]
                    if (cachedEntry != null && cachedEntry.first.isNotEmpty() &&
                        System.currentTimeMillis() - cachedEntry.second < 30 * 60_000L
                    ) {
                        return cachedEntry.first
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
                        val deadline = System.currentTimeMillis() + 5_500L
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
                        for (s in submitted) s.cancel(true)
                    }

                    // Fallback to Cloudflare 1.1.1.1 JSON DoH directly by IP before ever touching poisoned system DNS
                    val jsonDoh = resolveViaCloudflareJsonDoh(bootstrapClient, hostname)
                    if (jsonDoh.isNotEmpty()) {
                        val ordered = jsonDoh.sortedBy { if (it is Inet4Address) 0 else 1 }
                        dnsCache[key] = ordered to System.currentTimeMillis()
                        return ordered
                    }

                    // Prefer stale DoH IP over ISP-poisoned Dns.SYSTEM when mobile data briefly slows down
                    if (cachedEntry != null && cachedEntry.first.isNotEmpty()) {
                        return cachedEntry.first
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

            // Separate HTTP/1.1 client for mobile carrier networks where HTTP/2 ALPN or multiplexed streams stall/reset
            http1Client = apiClient.newBuilder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .build()

            // SNI ClientHello fragmentation clients (TCP segment split + TLS record split) for ISP DPI bypass
            sniTcpClient = apiClient.newBuilder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .socketFactory(SniBypassSocketFactory(SniBypassMode.TCP_SPLIT))
                .build()

            sniRecordClient = apiClient.newBuilder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .socketFactory(SniBypassSocketFactory(SniBypassMode.TLS_RECORD))
                .build()

            playerClient = OkHttpClient.Builder()
                .dns(multiDns)
                .cookieJar(cookieJar)
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(45, TimeUnit.SECONDS)
                .build()

            sniPlayerClient = playerClient.newBuilder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .socketFactory(SniBypassSocketFactory(SniBypassMode.TCP_SPLIT))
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

    private fun resolveViaCloudflareJsonDoh(client: OkHttpClient, hostname: String): List<InetAddress> {
        return try {
            val reqUrl = "https://1.1.1.1/dns-query".toHttpUrlOrNull()
                ?.newBuilder()
                ?.addQueryParameter("name", hostname)
                ?.addQueryParameter("type", "A")
                ?.build() ?: return emptyList()
            val req = Request.Builder()
                .url(reqUrl)
                .header("Accept", "application/dns-json")
                .build()
            client.newBuilder().callTimeout(4_000L, TimeUnit.MILLISECONDS).build()
                .newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return emptyList()
                    val body = resp.body?.string().orEmpty()
                    if (body.isBlank()) return emptyList()
                    val answers = org.json.JSONObject(body).optJSONArray("Answer") ?: return emptyList()
                    val out = ArrayList<InetAddress>()
                    for (i in 0 until answers.length()) {
                        val ans = answers.optJSONObject(i) ?: continue
                        if (ans.optInt("type", 0) != 1) continue
                        val data = ans.optString("data").trim()
                        if (!Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(data)) continue
                        val addr = runCatching { InetAddress.getByName(data) }.getOrNull() ?: continue
                        if (isPublicInetAddress(addr)) out.add(addr)
                    }
                    out
                }
        } catch (_: Throwable) {
            emptyList()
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

    private fun clearCfSession(host: String) {
        if (host.isBlank()) return
        cfSolvedHosts.remove(host)
        val bare = host.removePrefix("www.")
        if (bare != host) cfSolvedHosts.remove(bare)
    }

    private fun mergeCookieHeaders(vararg headers: String?): String? {
        val ordered = LinkedHashMap<String, String>()
        for (raw in headers) {
            if (raw.isNullOrBlank()) continue
            for (part in raw.split(';')) {
                val trimmed = part.trim()
                val eq = trimmed.indexOf('=')
                if (eq <= 0) continue
                val name = trimmed.substring(0, eq).trim()
                val value = trimmed.substring(eq + 1).trim()
                if (name.isNotEmpty() && value.isNotEmpty()) {
                    ordered[name] = value
                }
            }
        }
        if (ordered.isEmpty()) return null
        return ordered.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    private fun cookiesFromStoreForUrl(url: String): String? {
        val httpUrl = url.toHttpUrlOrNull() ?: return null
        val jarCookies = runCatching { apiClient.cookieJar.loadForRequest(httpUrl) }.getOrNull().orEmpty()
        if (jarCookies.isEmpty()) return null
        return jarCookies.joinToString("; ") { "${it.name}=${it.value}" }
    }

    data class FetchTextResult(val body: String, val finalUrl: String)

    fun fetchTextWithMeta(
        url: String,
        referer: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Long = 12_000L,
        allowWebViewCfBypass: Boolean = true,
        context: Context? = null,
        requiredMarker: String? = null,
        webViewTimeoutMs: Long = 10_000L,
        skipOkHttp: Boolean = false
    ): FetchTextResult {
        if (!isSafePublicHttpUrl(url)) throw IOException("Unsafe URL")
        if (skipOkHttp && allowWebViewCfBypass && context != null) {
            val solved = solveCloudflareWithWebView(
                context = context,
                url = url,
                requiredMarker = requiredMarker,
                timeoutMs = webViewTimeoutMs,
                skipCookieRetry = true
            )
            if (solved != null && solved.first.isNotBlank()) {
                return FetchTextResult(solved.first, solved.second)
            }
            throw IOException("WebView fetch failed for $url")
        }
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val isJson = extraHeaders["Accept"]?.contains("json", true) == true
        val canUseCache = !extraHeaders.containsKey("Cookie") &&
            !extraHeaders.containsKey("Authorization") &&
            requiredMarker.isNullOrBlank()
        val cacheKey = if (canUseCache) "${if (isJson) "json" else "html"}:$url" else ""

        if (canUseCache) {
            val cached = textResponseCache[cacheKey]
            if (cached != null && cached.expiresAtMs > System.currentTimeMillis()) {
                return cached.result
            } else if (cached != null) {
                textResponseCache.remove(cacheKey)
            }
            val existingFuture = inFlightTextFetches[cacheKey]
            if (existingFuture != null) {
                return runCatching { existingFuture.get(timeoutMs + 2_000L, TimeUnit.MILLISECONDS) }
                    .getOrElse { throw (it.cause as? IOException) ?: IOException(it.message ?: "Fetch failed") }
            }
        }

        val createdFuture = if (canUseCache) CompletableFuture<FetchTextResult>() else null
        if (createdFuture != null) {
            val racer = inFlightTextFetches.putIfAbsent(cacheKey, createdFuture)
            if (racer != null) {
                return runCatching { racer.get(timeoutMs + 2_000L, TimeUnit.MILLISECONDS) }
                    .getOrElse { throw (it.cause as? IOException) ?: IOException(it.message ?: "Fetch failed") }
            }
        }

        try {
            val result = withHostRateLimit(host, isJson, timeoutMs) {
                val cfSession = lookupCfSession(host)
                val profile = pickBrowserProfile(url)
                val ua = extraHeaders["User-Agent"] ?: cfSession?.second ?: profile.userAgent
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
                val usedCfCookie = !extraHeaders.containsKey("Cookie") && cfSession != null
                if (!extraHeaders.containsKey("Cookie")) {
                    val jarCk = cookiesFromStoreForUrl(url)
                    val webCk = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()
                    val mergedCk = mergeCookieHeaders(cfSession?.first, jarCk, webCk)
                    if (!mergedCk.isNullOrBlank()) {
                        reqBuilder.header("Cookie", mergedCk)
                    }
                }
                for ((k, v) in extraHeaders) {
                    reqBuilder.header(k, v)
                }

                val req = reqBuilder.build()
                val deadline = System.currentTimeMillis() + timeoutMs
                var lastErr: IOException? = null
                val rememberedSni = lookupRememberedSniMode(host)
                val clients = when {
                    rememberedSni == SniBypassMode.TLS_RECORD ->
                        listOf(sniRecordClient to SniBypassMode.TLS_RECORD, sniTcpClient to SniBypassMode.TCP_SPLIT)
                    rememberedSni == SniBypassMode.TCP_SPLIT || isMovieSourceHostForSni(host) ->
                        listOf(sniTcpClient to SniBypassMode.TCP_SPLIT, sniRecordClient to SniBypassMode.TLS_RECORD)
                    timeoutMs >= 4_500L && !isJson ->
                        listOf(apiClient to null, http1Client to null, sniTcpClient to SniBypassMode.TCP_SPLIT, sniRecordClient to SniBypassMode.TLS_RECORD)
                    else ->
                        listOf(apiClient to null, sniTcpClient to SniBypassMode.TCP_SPLIT)
                }

                for ((attemptIdx, clientEntry) in clients.withIndex()) {
                    val (baseClient, usedSniMode) = clientEntry
                    val remMs = (deadline - System.currentTimeMillis()).coerceAtLeast(2_000L)
                    if (attemptIdx > 0 && deadline - System.currentTimeMillis() < 2_000L) break
                    val client = baseClient.newBuilder()
                        .callTimeout(remMs, TimeUnit.MILLISECONDS)
                        .build()
                    try {
                        client.newCall(req).execute().use { resp ->
                            val finalUrl = resp.request.url.toString()
                            val finalHost = runCatching { URI(finalUrl).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
                            val bodyStr = resp.body?.string().orEmpty()
                            if (usedSniMode != null && !looksLikeIspBlockPage(bodyStr)) {
                                rememberSniMode(host, usedSniMode)
                                if (finalHost.isNotEmpty() && finalHost != host) rememberSniMode(finalHost, usedSniMode)
                            }
                            if (usedSniMode == null && looksLikeIspBlockPage(bodyStr)) {
                                throw IOException("ISP block page detected for $host")
                            }
                            val isCf = looksLikeCloudflareChallenge(bodyStr)
                            val markerOk = requiredMarker.isNullOrBlank() || bodyStr.contains(requiredMarker, ignoreCase = true)

                            // Never retry or fall through to WebView on HTTP 429: honor Retry-After cooldown cleanly.
                            if (resp.code == 429) {
                                val backoffMs = recordHostRateLimit(
                                    finalHost.ifBlank { host },
                                    resp.header("Retry-After"),
                                    429
                                )
                                val secs = ((backoffMs + 999L) / 1000L).coerceAtLeast(1L)
                                throw IOException("HTTP 429 for $url (cooldown ${secs}s)")
                            }

                            if (resp.isSuccessful && !isCf && markerOk) {
                                recordHostSuccess(finalHost.ifBlank { host })
                                return@withHostRateLimit FetchTextResult(bodyStr, finalUrl)
                            }
                            if (resp.code == 503 && !isCf) {
                                recordHostRateLimit(
                                    finalHost.ifBlank { host },
                                    resp.header("Retry-After"),
                                    503
                                )
                            }
                            val needsWebView = resp.code == 403 || (resp.code == 503 && isCf) || isCf ||
                                (!requiredMarker.isNullOrBlank() && !markerOk)
                            if (needsWebView && usedCfCookie && (resp.code == 403 || resp.code == 503 || isCf)) {
                                clearCfSession(host)
                                if (finalHost.isNotEmpty() && finalHost != host) clearCfSession(finalHost)
                            }
                            if (needsWebView && allowWebViewCfBypass && context != null) {
                                val solved = solveCloudflareWithWebView(
                                    context = context,
                                    url = finalUrl,
                                    requiredMarker = requiredMarker,
                                    timeoutMs = webViewTimeoutMs,
                                    skipCookieRetry = usedCfCookie
                                )
                                if (solved != null && solved.first.isNotBlank()) {
                                    recordHostSuccess(finalHost.ifBlank { host })
                                    return@withHostRateLimit FetchTextResult(solved.first, solved.second)
                                }
                            }
                            if (!resp.isSuccessful) {
                                throw IOException("HTTP ${resp.code} for $url")
                            }
                            return@withHostRateLimit FetchTextResult(bodyStr, finalUrl)
                        }
                    } catch (io: IOException) {
                        lastErr = io
                        val msg = io.message.orEmpty()
                        val looksLikeHttpOrUnsafe = msg.startsWith("HTTP ") || msg == "Unsafe URL"
                        if (looksLikeHttpOrUnsafe) {
                            throw io
                        }
                        if (attemptIdx + 1 < clients.size) {
                            Log.w("MXNet", "Fetch attempt #$attemptIdx failed for $host ($msg), escalating SNI/transport")
                        }
                    }
                }

                // Last resort on network/TLS/SNI reset: try Chromium WebView stack directly when allowed
                if (allowWebViewCfBypass && context != null) {
                    Log.w("MXNet", "OkHttp failed for $host (${lastErr?.message}), trying WebView fallback")
                    val solved = solveCloudflareWithWebView(
                        context = context,
                        url = url,
                        requiredMarker = requiredMarker,
                        timeoutMs = webViewTimeoutMs,
                        skipCookieRetry = true
                    )
                    if (solved != null && solved.first.isNotBlank()) {
                        recordHostSuccess(host)
                        return@withHostRateLimit FetchTextResult(solved.first, solved.second)
                    }
                }
                throw lastErr ?: IOException("Network fetch failed for $url")
            }

            if (canUseCache && result.body.isNotEmpty() && result.body.length <= 1_500_000) {
                val ttlMs = if (isJson) 60_000L else 90_000L
                textResponseCache[cacheKey] = CachedTextEntry(result, System.currentTimeMillis() + ttlMs)
            }
            createdFuture?.complete(result)
            return result
        } catch (t: Throwable) {
            createdFuture?.completeExceptionally(t)
            throw if (t is IOException) t else IOException(t.message ?: "Fetch failed", t)
        } finally {
            if (createdFuture != null) {
                inFlightTextFetches.remove(cacheKey, createdFuture)
            }
        }
    }

    fun fetchText(
        url: String,
        referer: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        timeoutMs: Long = 12_000L,
        allowWebViewCfBypass: Boolean = true,
        context: Context? = null,
        webViewTimeoutMs: Long = 10_000L
    ): String = fetchTextWithMeta(
        url = url,
        referer = referer,
        extraHeaders = extraHeaders,
        timeoutMs = timeoutMs,
        allowWebViewCfBypass = allowWebViewCfBypass,
        context = context,
        webViewTimeoutMs = webViewTimeoutMs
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
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val preferSni = lookupRememberedSniMode(host) != null || isMovieSourceHostForSni(host)
        val candidateClients = if (preferSni) {
            listOf(sniTcpClient, sniRecordClient, apiClient)
        } else {
            listOf(apiClient, sniTcpClient)
        }
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", chromeUserAgent(url))
            .apply {
                if (!referer.isNullOrBlank()) header("Referer", referer)
            }
            .build()
        for (baseClient in candidateClients) {
            val client = baseClient.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build()
            val bytes = runCatching {
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val raw = resp.body?.bytes() ?: return@use null
                    if (raw.size > maxBytes) raw.copyOf(maxBytes) else raw
                }
            }.getOrNull()
            if (bytes != null && bytes.isNotEmpty()) {
                if (baseClient === sniTcpClient) rememberSniMode(host, SniBypassMode.TCP_SPLIT)
                else if (baseClient === sniRecordClient) rememberSniMode(host, SniBypassMode.TLS_RECORD)
                return bytes
            }
        }
        return null
    }

    fun openCall(
        url: String,
        referer: String? = null,
        userAgent: String? = null,
        cookie: String? = null,
        origin: String? = null,
        rangeHeader: String? = null,
        timeoutMs: Long = 20_000L,
        htmlNavigate: Boolean = false
    ): Response {
        if (!isSafePublicHttpUrl(url)) throw IOException("Blocked non-public URL")
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val cfSession = lookupCfSession(host)
        val profile = pickBrowserProfile(url)
        val resolvedUa = userAgent?.takeIf { it.isNotBlank() } ?: cfSession?.second ?: profile.userAgent
        val jarCk = cookiesFromStoreForUrl(url)
        val webCk = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()
        val resolvedCookie = mergeCookieHeaders(cookie, cfSession?.first, jarCk, webCk)

        fun buildReq(includeRefAndOrigin: Boolean): Request {
            val rb = Request.Builder()
                .url(url)
                .header("User-Agent", resolvedUa)
                .header(
                    "Accept",
                    if (htmlNavigate) "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
                    else "*/*"
                )
                .header("Accept-Language", "en-US,en;q=0.9,ta;q=0.8")
            if (htmlNavigate) {
                val refHost = if (includeRefAndOrigin && !referer.isNullOrBlank()) {
                    runCatching { URI(referer).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
                } else ""
                val site = when {
                    refHost.isBlank() -> "none"
                    refHost == host -> "same-origin"
                    else -> "cross-site"
                }
                rb.header("Sec-Fetch-Dest", "document")
                    .header("Sec-Fetch-Mode", "navigate")
                    .header("Sec-Fetch-Site", site)
                    .header("Sec-Fetch-User", "?1")
                    .header("Upgrade-Insecure-Requests", "1")
            }
            if (includeRefAndOrigin) {
                if (!referer.isNullOrBlank()) rb.header("Referer", referer)
                if (!origin.isNullOrBlank()) rb.header("Origin", origin)
            }
            if (!resolvedCookie.isNullOrBlank()) rb.header("Cookie", resolvedCookie)
            if (!rangeHeader.isNullOrBlank()) rb.header("Range", rangeHeader)
            return rb.build()
        }

        val h2Client = playerClient.newBuilder()
            .connectTimeout(timeoutMs.coerceAtMost(15_000L), TimeUnit.MILLISECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .build()
        val h1Client = h2Client.newBuilder()
            .protocols(listOf(Protocol.HTTP_1_1))
            .build()
        val sniCallClient = sniPlayerClient.newBuilder()
            .connectTimeout(timeoutMs.coerceAtMost(15_000L), TimeUnit.MILLISECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .build()

        val preferSni = lookupRememberedSniMode(host) != null || isMovieSourceHostForSni(host)
        val first = if (preferSni) {
            try {
                sniCallClient.newCall(buildReq(true)).execute().also {
                    rememberSniMode(host, SniBypassMode.TCP_SPLIT)
                }
            } catch (io: IOException) {
                Log.w("MXNet", "openCall SNI failed for $host (${io.message}), retrying HTTP/1.1")
                h1Client.newCall(buildReq(true)).execute()
            }
        } else {
            try {
                h2Client.newCall(buildReq(true)).execute()
            } catch (io: IOException) {
                Log.w("MXNet", "openCall HTTP/2 failed for $host (${io.message}), retrying SNI bypass")
                try {
                    sniCallClient.newCall(buildReq(true)).execute().also {
                        rememberSniMode(host, SniBypassMode.TCP_SPLIT)
                    }
                } catch (_: IOException) {
                    h1Client.newCall(buildReq(true)).execute()
                }
            }
        }
        if ((first.code == 401 || first.code == 403) && (!referer.isNullOrBlank() || !origin.isNullOrBlank())) {
            runCatching { first.close() }
            val fallbackClient = if (preferSni) sniCallClient else h2Client
            return try {
                fallbackClient.newCall(buildReq(false)).execute()
            } catch (_: IOException) {
                sniCallClient.newCall(buildReq(false)).execute()
            }
        }
        return first
    }

    fun looksLikeCloudflareChallenge(html: String): Boolean {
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

    private fun looksLikeIspBlockPage(html: String): Boolean {
        if (html.length > 25_000) return false
        val lower = html.lowercase(Locale.US)
        return lower.contains("blocked as per instructions") ||
            lower.contains("department of telecommunications") ||
            lower.contains("this site has been blocked") ||
            lower.contains("access to this site has been restricted") ||
            lower.contains("has been blocked on this network") ||
            lower.contains("blocked by government") ||
            lower.contains("high court order")
    }

    private fun sanitizeWebViewUa(raw: String?): String {
        val base = raw.orEmpty().trim()
        if (base.isEmpty()) return CHROME_PROFILES[1].userAgent
        return base.replace("; wv", "").replace(Regex("""\s{2,}"""), " ").trim()
    }

    private fun solveCloudflareWithWebView(
        context: Context,
        url: String,
        requiredMarker: String? = null,
        timeoutMs: Long = 10_000L,
        skipCookieRetry: Boolean = false
    ): Pair<String, String>? {
        if (Looper.myLooper() == Looper.getMainLooper()) return null
        val safeTimeout = timeoutMs.coerceIn(4_000L, 16_000L)
        val host = runCatching { URI(url).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
        val bareHost = host.removePrefix("www.")
        val lock = cfSolveLocks.getOrPut(bareHost.ifBlank { url }) { Any() }
        synchronized(lock) {
            // If another thread just solved Cloudflare for this host, retry via OkHttp cleanly!
            if (!skipCookieRetry) {
                lookupCfSession(host)?.let { (ck, solvedUa) ->
                    val directRetry = runCatching {
                        val req = Request.Builder()
                            .url(url)
                            .header("User-Agent", solvedUa)
                            .header("Cookie", ck)
                            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                            .header("Accept-Language", "en-US,en;q=0.9,ta;q=0.8")
                            .build()
                        apiClient.newBuilder().callTimeout(5_500L, TimeUnit.MILLISECONDS).build()
                            .newCall(req).execute().use { resp ->
                                val s = resp.body?.string().orEmpty()
                                val fUrl = resp.request.url.toString()
                                val markerOk = requiredMarker.isNullOrBlank() || s.contains(requiredMarker, ignoreCase = true)
                                if (resp.isSuccessful && !looksLikeCloudflareChallenge(s) && s.length > 500 && markerOk) s to fUrl else null
                            }
                    }.getOrNull()
                    if (directRetry != null) return directRetry
                }
            }

            val latch = CountDownLatch(1)
            var resultPair: Pair<String, String>? = null
            val mainHandler = Handler(Looper.getMainLooper())
            val deadlineMs = System.currentTimeMillis() + safeTimeout - 400L
            val finished = AtomicBoolean(false)
            var cleanupRef: (() -> Unit)? = null

            mainHandler.post {
                var wv: WebView? = null
                var hostView: ViewGroup? = null
                var solverContainer: FrameLayout? = null
                var fatalMainFrameError = false

                fun cleanup() {
                    val activeWv = wv
                    wv = null
                    if (activeWv != null) {
                        runCatching {
                            activeWv.stopLoading()
                            activeWv.loadUrl("about:blank")
                        }
                        runCatching {
                            solverContainer?.removeView(activeWv)
                        }
                        runCatching {
                            if (solverContainer != null && hostView != null) {
                                hostView?.removeView(solverContainer)
                            }
                        }
                        runCatching { activeWv.destroy() }
                    }
                    solverContainer = null
                    hostView = null
                }
                cleanupRef = ::cleanup

                if (finished.get()) {
                    latch.countDown()
                    return@post
                }

                try {
                    val attachedHost = webViewHostRef?.get()?.takeIf { it.isAttachedToWindow }
                    val wvContext = attachedHost?.context ?: context.applicationContext
                    val createdWv = WebView(wvContext).apply {
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.databaseEnabled = true
                        settings.useWideViewPort = true
                        settings.loadWithOverviewMode = true
                        // Use real Android WebView UA (without '; wv') so Sec-CH-UA-Platform matches Cloudflare Turnstile
                        settings.userAgentString = sanitizeWebViewUa(settings.userAgentString)
                        settings.cacheMode = WebSettings.LOAD_NO_CACHE
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    }
                    wv = createdWv

                    // Attach behind the main app WebView with real dimensions so Turnstile/CF JS checks execute properly
                    if (attachedHost != null) {
                        hostView = attachedHost
                        val w = attachedHost.width.takeIf { it > 0 } ?: 1080
                        val h = attachedHost.height.takeIf { it > 0 } ?: 1920
                        val container = FrameLayout(wvContext).apply {
                            alpha = 0.01f
                            translationX = 0f
                            isClickable = false
                            isFocusable = false
                            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                            layoutParams = FrameLayout.LayoutParams(w, h)
                            addView(
                                createdWv,
                                FrameLayout.LayoutParams(
                                    FrameLayout.LayoutParams.MATCH_PARENT,
                                    FrameLayout.LayoutParams.MATCH_PARENT
                                )
                            )
                        }
                        solverContainer = container
                        attachedHost.addView(container, 0)
                    } else {
                        val widthSpec = View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY)
                        val heightSpec = View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY)
                        createdWv.measure(widthSpec, heightSpec)
                        createdWv.layout(0, 0, 1080, 1920)
                    }

                    val activeWvUa = createdWv.settings.userAgentString ?: CHROME_PROFILES[1].userAgent
                    CookieManager.getInstance().setAcceptCookie(true)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(createdWv, true)

                    var attempts = 0
                    val checkScheduled = AtomicBoolean(false)
                    val checkRunnable = object : Runnable {
                        override fun run() {
                            if (finished.get()) return
                            val currentWv = wv ?: return
                            attempts++
                            val currentLoadedUrl = currentWv.url?.takeIf { it.startsWith("http", true) } ?: url
                            currentWv.evaluateJavascript("document.documentElement ? document.documentElement.outerHTML : ''") { raw ->
                                if (finished.get()) return@evaluateJavascript
                                val unescaped = decodeJsString(raw)
                                val markerOk = requiredMarker.isNullOrBlank() ||
                                    unescaped.contains(requiredMarker, ignoreCase = true)
                                val isCf = looksLikeCloudflareChallenge(unescaped)
                                val isIspBlocked = !markerOk && !isCf && unescaped.length > 80 && looksLikeIspBlockPage(unescaped)
                                val minLen = if (!requiredMarker.isNullOrBlank()) 600 else 1200
                                val looksReady = unescaped.length > minLen &&
                                    !isCf &&
                                    markerOk &&
                                    (unescaped.contains("<a ", ignoreCase = true) || unescaped.contains("href=", ignoreCase = true))

                                if (looksReady) {
                                    if (finished.compareAndSet(false, true)) {
                                        resultPair = unescaped to currentLoadedUrl
                                        val cm = CookieManager.getInstance()
                                        val finalHost = runCatching { URI(currentLoadedUrl).host?.lowercase(Locale.US) }.getOrNull().orEmpty()
                                        val finalBare = finalHost.removePrefix("www.")
                                        val ck = mergeCookieHeaders(
                                            cm.getCookie(currentLoadedUrl),
                                            cm.getCookie(url),
                                            if (finalHost.isNotEmpty()) cm.getCookie("https://$finalHost") else null,
                                            if (finalBare.isNotEmpty()) cm.getCookie("https://$finalBare") else null,
                                            if (host.isNotEmpty()) cm.getCookie("https://$host") else null,
                                            if (bareHost.isNotEmpty()) cm.getCookie("https://$bareHost") else null
                                        )
                                        if (!ck.isNullOrBlank()) {
                                            if (finalHost.isNotEmpty()) saveCfSession(finalHost, ck, activeWvUa)
                                            if (host.isNotEmpty()) saveCfSession(host, ck, activeWvUa)
                                        }
                                        runCatching { cm.flush() }
                                        cleanup()
                                        latch.countDown()
                                    }
                                } else if (isIspBlocked || (fatalMainFrameError && attempts >= 2) || System.currentTimeMillis() >= deadlineMs) {
                                    if (finished.compareAndSet(false, true)) {
                                        if (isIspBlocked) {
                                            Log.w("MXNet", "ISP block page detected on $host")
                                        }
                                        cleanup()
                                        latch.countDown()
                                    }
                                } else {
                                    mainHandler.postDelayed(this, 500L)
                                }
                            }
                        }
                    }

                    // Safety poll if onPageFinished never fires (e.g. stalled JS challenge or slow mobile subresource)
                    mainHandler.postDelayed({
                        if (!finished.get() && checkScheduled.compareAndSet(false, true)) {
                            mainHandler.post(checkRunnable)
                        }
                    }, 1_800L)

                    createdWv.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, loadedUrl: String?) {
                            if (loadedUrl.isNullOrBlank() || loadedUrl == "about:blank") return
                            if (checkScheduled.compareAndSet(false, true)) {
                                mainHandler.postDelayed(checkRunnable, 450L)
                            }
                        }

                        override fun onReceivedError(
                            view: WebView?,
                            request: WebResourceRequest?,
                            error: WebResourceError?
                        ) {
                            if (request?.isForMainFrame == true) {
                                val code = error?.errorCode ?: 0
                                if (code == WebViewClient.ERROR_HOST_LOOKUP ||
                                    code == WebViewClient.ERROR_CONNECT ||
                                    code == WebViewClient.ERROR_FAILED_SSL_HANDSHAKE ||
                                    code == WebViewClient.ERROR_TIMEOUT
                                ) {
                                    fatalMainFrameError = true
                                }
                                if (checkScheduled.compareAndSet(false, true)) {
                                    mainHandler.postDelayed(checkRunnable, 600L)
                                }
                            }
                        }
                    }
                    createdWv.loadUrl(url)
                } catch (e: Throwable) {
                    Log.w("MXNet", "WebView CF solver failed for $host: ${e.message}")
                    if (finished.compareAndSet(false, true)) {
                        cleanup()
                        latch.countDown()
                    }
                }
            }

            val completed = runCatching { latch.await(safeTimeout, TimeUnit.MILLISECONDS) }.getOrDefault(false)
            if (!completed) {
                mainHandler.post {
                    if (finished.compareAndSet(false, true)) {
                        cleanupRef?.invoke()
                    }
                    latch.countDown()
                }
            }
            return resultPair
        }
    }

    private fun decodeJsString(raw: String?): String {
        if (raw.isNullOrEmpty() || raw == "null") return ""
        return try {
            org.json.JSONArray("[$raw]").optString(0, "")
        } catch (_: Throwable) {
            try {
                org.json.JSONTokener(raw).nextValue()?.toString().orEmpty()
            } catch (_: Throwable) {
                raw.trim('"')
                    .replace("\\u003C", "<")
                    .replace("\\u003c", "<")
                    .replace("\\u003E", ">")
                    .replace("\\u003e", ">")
                    .replace("\\u0026", "&")
                    .replace("\\\"", "\"")
                    .replace("\\/", "/")
                    .replace("\\n", "\n")
                    .replace("\\r", "\r")
                    .replace("\\t", "\t")
                    .replace("\\\\", "\\")
            }
        }
    }
}
