package com.mxclone.player.movies

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.ConnectionPool
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import org.json.JSONObject
import java.io.File
import java.io.FilterOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.Socket
import java.net.SocketAddress
import java.net.UnknownHostException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import kotlin.random.Random

object MoviesNetworkClient {
    data class BrowserProfile(
        val id: String,
        val userAgent: String,
        val secChUa: String? = null,
        val secChUaMobile: String? = null,
        val secChUaPlatform: String? = null,
        val acceptLanguage: String,
        val acceptHtml: String,
        val acceptJson: String
    )

    private val PROFILES = listOf(
        BrowserProfile(
            id = "chrome-android-133",
            userAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.89 Mobile Safari/537.36",
            secChUa = "\"Not(A:Brand\";v=\"99\", \"Google Chrome\";v=\"133\", \"Chromium\";v=\"133\"",
            secChUaMobile = "?1",
            secChUaPlatform = "\"Android\"",
            acceptLanguage = "en-IN,en-US;q=0.9,en;q=0.8,ta;q=0.7",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        ),
        BrowserProfile(
            id = "chrome-android-131-samsung",
            userAgent = "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36",
            secChUa = "\"Google Chrome\";v=\"131\", \"Chromium\";v=\"131\", \"Not_A Brand\";v=\"24\"",
            secChUaMobile = "?1",
            secChUaPlatform = "\"Android\"",
            acceptLanguage = "en-IN,en-GB;q=0.9,en-US;q=0.8,en;q=0.7,ta;q=0.6",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        ),
        BrowserProfile(
            id = "chrome-android-134",
            userAgent = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.135 Mobile Safari/537.36",
            secChUa = "\"Chromium\";v=\"134\", \"Not:A-Brand\";v=\"24\", \"Google Chrome\";v=\"134\"",
            secChUaMobile = "?1",
            secChUaPlatform = "\"Android\"",
            acceptLanguage = "en-IN,en-US;q=0.9,en;q=0.8",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        )
    )

    private val TRACKING_QUERY_PARAMS = setOf(
        "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
        "fbclid", "gclid", "dclid", "yclid", "mc_cid", "mc_eid", "_ga", "_gl", "igshid"
    )

    private val hostProfileCache = ConcurrentHashMap<String, Pair<BrowserProfile, Long>>()
    private val hostSemaphores = ConcurrentHashMap<String, Semaphore>()
    private val hostLastRequestAt = ConcurrentHashMap<String, Long>()
    private val hostCooldownUntil = ConcurrentHashMap<String, Long>()
    private val hostLastError = ConcurrentHashMap<String, String>()
    private val sniSplitPreferredHosts = ConcurrentHashMap.newKeySet<String>()
    private val inFlightGetStrings = ConcurrentHashMap<String, Deferred<String>>()
    private val networkScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var webViewPreferredUserAgent: String? = null

    fun init(context: Context) {
        if (appContext == null) {
            appContext = context.applicationContext
        }
    }

    fun isVpnTransportActive(): Boolean {
        val ctx = appContext ?: return false
        return runCatching {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val net = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(net) ?: return false
                caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            } else {
                false
            }
        }.getOrDefault(false)
    }

    fun getLastHostError(hostOrUrl: String): String? {
        val parsed = hostOrUrl.toHttpUrlOrNull()?.host?.lowercase(Locale.US)
            ?: hostOrUrl.trim().lowercase(Locale.US)
        return hostLastError[parsed]
    }

    fun resetBypassCaches() {
        dnsCache.clear()
        hostCooldownUntil.clear()
        hostLastError.clear()
        sniSplitPreferredHosts.clear()
        for (slot in dohProviders) {
            slot.cooldownUntilMs = 0L
        }
    }

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()

    private val sharedCookieJar = object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            if (cookies.isEmpty()) return
            if (cookieStore.size > 200) cookieStore.clear()
            val list = cookieStore.getOrPut(url.host.lowercase(Locale.US)) { mutableListOf() }
            synchronized(list) {
                for (c in cookies) {
                    list.removeAll { it.name == c.name && it.domain == c.domain }
                    if (c.expiresAt > System.currentTimeMillis() && c.value.isNotEmpty()) {
                        list.add(c)
                    }
                }
            }
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val now = System.currentTimeMillis()
            val host = url.host.lowercase(Locale.US)
            val matched = ArrayList<Cookie>()
            for ((domain, list) in cookieStore.entries) {
                if (host == domain || host.endsWith(".$domain")) {
                    synchronized(list) {
                        list.removeAll { it.expiresAt <= now }
                        for (c in list) {
                            if (c.matches(url)) matched.add(c)
                        }
                    }
                }
            }
            return matched
        }
    }

    fun stripTrackingParams(rawUrl: String): String {
        val httpUrl = rawUrl.toHttpUrlOrNull() ?: return rawUrl
        var hasTracking = false
        for (name in httpUrl.queryParameterNames) {
            val lower = name.lowercase(Locale.US)
            if (TRACKING_QUERY_PARAMS.contains(lower) || lower.startsWith("utm_")) {
                hasTracking = true
                break
            }
        }
        if (!hasTracking) return rawUrl
        val builder = httpUrl.newBuilder()
        for (name in httpUrl.queryParameterNames) {
            val lower = name.lowercase(Locale.US)
            if (TRACKING_QUERY_PARAMS.contains(lower) || lower.startsWith("utm_")) {
                builder.removeAllQueryParameters(name)
            }
        }
        return builder.build().toString()
    }

    fun pickProfile(hostHint: String? = null): BrowserProfile {
        if (hostHint.isNullOrBlank()) {
            return PROFILES[Random.nextInt(PROFILES.size)]
        }
        val host = hostHint.lowercase(Locale.US)
        val now = System.currentTimeMillis()
        val cached = hostProfileCache[host]
        if (cached != null && cached.second > now) {
            return cached.first
        }
        if (hostProfileCache.size > 250) hostProfileCache.clear()
        val chosen = PROFILES[Random.nextInt(PROFILES.size)]
        val ttlMs = (12L + Random.nextInt(9)) * 60_000L
        hostProfileCache[host] = chosen to (now + ttlMs)
        return chosen
    }

    fun buildStealthHeaders(
        url: String,
        referer: String? = null,
        kind: String = "html",
        profile: BrowserProfile? = null,
        minimalHeaders: Boolean = false
    ): Map<String, String> {
        val parsed = url.toHttpUrlOrNull()
        val activeProfile = profile ?: pickProfile(parsed?.host)
        val out = LinkedHashMap<String, String>(10)
        val parsedHost = parsed?.host?.lowercase(Locale.US)
        val hasWvCookiesForHost = !parsedHost.isNullOrBlank() && cookieStore.entries.any { (domain, list) ->
            (parsedHost == domain || parsedHost.endsWith(".$domain")) && list.isNotEmpty()
        }
        val effectiveUa = if ((minimalHeaders || hasWvCookiesForHost) && !webViewPreferredUserAgent.isNullOrBlank()) {
            webViewPreferredUserAgent!!
        } else {
            activeProfile.userAgent
        }
        out["User-Agent"] = effectiveUa
        out["Accept"] = when (kind) {
            "json" -> activeProfile.acceptJson
            "binary" -> "application/x-bittorrent, application/octet-stream, */*;q=0.8"
            else -> activeProfile.acceptHtml
        }
        out["Accept-Language"] = activeProfile.acceptLanguage

        if (!minimalHeaders) {
            out["Cache-Control"] = "no-cache"
            if (!activeProfile.secChUa.isNullOrBlank()) {
                out["Sec-Ch-Ua"] = activeProfile.secChUa
                out["Sec-Ch-Ua-Mobile"] = activeProfile.secChUaMobile ?: "?0"
                out["Sec-Ch-Ua-Platform"] = activeProfile.secChUaPlatform ?: "\"Android\""
            }

            val refUrl = referer?.toHttpUrlOrNull()
            val secFetchSite = when {
                refUrl == null || parsed == null -> "none"
                refUrl.scheme == parsed.scheme && refUrl.host.equals(parsed.host, ignoreCase = true) -> "same-origin"
                else -> "cross-site"
            }

            if (kind == "html") {
                out["Sec-Fetch-Dest"] = "document"
                out["Sec-Fetch-Mode"] = "navigate"
                out["Sec-Fetch-Site"] = secFetchSite
                out["Sec-Fetch-User"] = "?1"
                out["Upgrade-Insecure-Requests"] = "1"
            } else {
                out["Sec-Fetch-Dest"] = "empty"
                out["Sec-Fetch-Mode"] = "cors"
                out["Sec-Fetch-Site"] = secFetchSite
            }
        }

        if (!referer.isNullOrBlank()) {
            out["Referer"] = referer
        }
        return out
    }

    private fun semaphoreForHost(host: String, maxConcurrent: Int): Semaphore {
        if (hostSemaphores.size > 300) hostSemaphores.clear()
        return hostSemaphores.getOrPut(host.lowercase(Locale.US)) { Semaphore(maxConcurrent) }
    }

    private val FAST_CDN_HOSTS = setOf(
        "v3-cinemeta.strem.io",
        "v3.sg.media-imdb.com",
        "images.metahub.space",
        "mediafusion.elfhosted.com",
        "torrentsdb.com",
        "torrentio.strem.fun",
        "comet.elfhosted.com"
    )

    private suspend fun <T> withHostPacing(
        url: String,
        kind: String,
        block: suspend (BrowserProfile) -> T
    ): T {
        val host = url.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: "default"
        val isFastCdn = FAST_CDN_HOSTS.contains(host)
        val isIspBlocked = isKnownIspBlockedHost(host)
        val maxConcurrent = when {
            isFastCdn -> 24
            isIspBlocked -> 4
            kind == "json" -> 12
            else -> 8
        }
        val sem = semaphoreForHost(host, maxConcurrent)
        return sem.withPermit {
            val now = System.currentTimeMillis()
            val cooldown = hostCooldownUntil[host] ?: 0L
            if (cooldown > now) {
                delay(minOf(2500L, cooldown - now))
            }
            if (isIspBlocked) {
                val lastAt = hostLastRequestAt[host] ?: 0L
                val minGap = 45L + Random.nextLong(20L, 65L)
                val elapsed = System.currentTimeMillis() - lastAt
                if (elapsed in 0 until minGap) {
                    delay(minGap - elapsed)
                }
                hostLastRequestAt[host] = System.currentTimeMillis()
            }
            val profile = pickProfile(host)
            block(profile)
        }
    }

    private fun recordHostRateLimit(url: String, retryAfter: String?, code: Int): Long {
        val host = url.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: return 0L
        val parsedSec = retryAfter?.trim()?.toLongOrNull()
        val waitMs = if (parsedSec != null && parsedSec > 0) {
            minOf(8000L, parsedSec * 1000L)
        } else if (code == 429) {
            1600L + Random.nextLong(200L, 800L)
        } else {
            850L + Random.nextLong(150L, 500L)
        }
        val until = System.currentTimeMillis() + waitMs
        val prev = hostCooldownUntil[host] ?: 0L
        if (until > prev) hostCooldownUntil[host] = until
        return waitMs
    }

    private const val DNS_POSITIVE_TTL_MS = 10L * 60L * 1000L
    private const val DNS_NEGATIVE_TTL_MS = 20L * 1000L
    private const val DOH_PROVIDER_COOLDOWN_MS = 45L * 1000L

    private val LITERAL_IPV4_REGEX = Regex("""^\d{1,3}(?:\.\d{1,3}){3}$""")
    private val LITERAL_IPV6_REGEX = Regex("""^[0-9a-fA-F:]+(?:%[A-Za-z0-9._-]+)?$""")
    private val ISP_BLOCKED_HOST_REGEX = Regex(
        """(?:^|\.)(?:1tamilmv|tamilmv|moviesda\d*|isaidub\d*|netmirror\.movie)(?:\.|$)""",
        RegexOption.IGNORE_CASE
    )

    private fun isKnownIspBlockedHost(host: String): Boolean {
        return ISP_BLOCKED_HOST_REGEX.containsMatchIn(host)
    }

    private data class CachedDnsEntry(
        val addresses: List<InetAddress>,
        val expiresAtMs: Long,
        val isError: Boolean = false
    )

    private data class DohProviderSlot(
        val name: String,
        val dns: DnsOverHttps,
        @Volatile var cooldownUntilMs: Long = 0L
    )

    private val dnsCache = ConcurrentHashMap<String, CachedDnsEntry>()

    private val bootstrapClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(1800, TimeUnit.MILLISECONDS)
            .readTimeout(2200, TimeUnit.MILLISECONDS)
            .writeTimeout(2000, TimeUnit.MILLISECONDS)
            .callTimeout(2800, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    fun isPrivateOrReservedInetAddress(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress ||
            addr.isLoopbackAddress ||
            addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress ||
            addr.isMulticastAddress
        ) {
            return true
        }
        val bytes = addr.address
        if (addr is Inet4Address && bytes.size == 4) {
            val a = bytes[0].toInt() and 0xff
            val b = bytes[1].toInt() and 0xff
            if (a == 0 || a == 10 || a == 127) return true
            if (a == 169 && b == 254) return true
            if (a == 172 && b in 16..31) return true
            if (a == 192 && b == 168) return true
            if (a == 100 && b in 64..127) return true
            if (a >= 224) return true
        } else if (addr is Inet6Address && bytes.size == 16) {
            val b0 = bytes[0].toInt() and 0xff
            // Unique local fc00::/7 or link-local fe80::/10
            if ((b0 and 0xfe) == 0xfc) return true
            if (b0 == 0xfe && (bytes[1].toInt() and 0xc0) == 0x80) return true
            // Unwrap IPv4-mapped IPv6 ::ffff:a.b.c.d
            val isMappedV4 = (0..9).all { bytes[it].toInt() == 0 } &&
                (bytes[10].toInt() and 0xff) == 0xff &&
                (bytes[11].toInt() and 0xff) == 0xff
            if (isMappedV4) {
                val a = bytes[12].toInt() and 0xff
                val b = bytes[13].toInt() and 0xff
                if (a == 0 || a == 10 || a == 127) return true
                if (a == 169 && b == 254) return true
                if (a == 172 && b in 16..31) return true
                if (a == 192 && b == 168) return true
                if (a == 100 && b in 64..127) return true
                if (a >= 224) return true
            }
        }
        return false
    }

    private fun isBlockedHostName(host: String): Boolean {
        val h = host.lowercase(Locale.US).trimEnd('.')
        return h.isEmpty() ||
            h == "localhost" ||
            h == "localhost.localdomain" ||
            h == "ip6-localhost" ||
            h == "ip6-loopback" ||
            h == "metadata.google.internal" ||
            h == "metadata" ||
            h == "instance-data" ||
            h.endsWith(".local") ||
            h.endsWith(".internal") ||
            h.endsWith(".localhost") ||
            h.endsWith(".arpa")
    }

    fun isSafePublicHttpUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty() || trimmed.length > 4096) return false
        if (trimmed.any { it == '\r' || it == '\n' || it == '\u0000' }) return false
        val parsed = trimmed.toHttpUrlOrNull() ?: return false
        if (parsed.scheme != "http" && parsed.scheme != "https") return false
        if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) return false
        val host = parsed.host
        if (isBlockedHostName(host)) return false
        return runCatching {
            val resolved = cloudflareDohDns.lookup(host)
            resolved.isNotEmpty() && resolved.all { !isPrivateOrReservedInetAddress(it) }
        }.getOrDefault(false)
    }

    private fun sanitizeHeaderName(raw: String): String? {
        val cleaned = raw.trim()
        if (cleaned.isEmpty() || !Regex("^[A-Za-z0-9-]+$").matches(cleaned)) return null
        return cleaned
    }

    private fun sanitizeHeaderValue(raw: String): String? {
        if (raw.any { it == '\r' || it == '\n' || it == '\u0000' }) return null
        return raw.trim().takeIf { it.isNotEmpty() }
    }

    private fun buildDohProvider(name: String, url: String, vararg bootstrapIps: String): DohProviderSlot? {
        return try {
            val dns = DnsOverHttps.Builder()
                .client(bootstrapClient)
                .url(url.toHttpUrl())
                .bootstrapDnsHosts(bootstrapIps.map { InetAddress.getByName(it) })
                .includeIPv6(false)
                .resolvePrivateAddresses(false)
                .resolvePublicAddresses(true)
                .build()
            DohProviderSlot(name = name, dns = dns)
        } catch (_: Throwable) {
            null
        }
    }

    private val dohRaceExecutor by lazy {
        java.util.concurrent.Executors.newCachedThreadPool { r ->
            Thread(r, "MoviesDohRace").apply { isDaemon = true }
        }
    }

    private val dohProviders: List<DohProviderSlot> by lazy {
        listOfNotNull(
            buildDohProvider("cloudflare-ip", "https://1.1.1.1/dns-query", "1.1.1.1", "1.0.0.1"),
            buildDohProvider("google", "https://dns.google/dns-query", "8.8.8.8", "8.8.4.4"),
            buildDohProvider("quad9", "https://dns.quad9.net/dns-query", "9.9.9.9", "149.112.112.112"),
            buildDohProvider("cloudflare", "https://cloudflare-dns.com/dns-query", "1.1.1.1", "1.0.0.1"),
            buildDohProvider("adguard", "https://dns.adguard-dns.com/dns-query", "94.140.14.14", "94.140.15.15")
        )
    }

    private fun tryJsonDohLookup(hostname: String): List<InetAddress>? {
        val endpoints = listOf(
            "https://8.8.8.8/resolve?name=$hostname&type=A",
            "https://1.1.1.1/dns-query?name=$hostname&type=A"
        )
        for (url in endpoints) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("Accept", "application/dns-json")
                    .get()
                    .build()
                val resolved = bootstrapClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val body = resp.body?.string().orEmpty()
                    val answers = JSONObject(body).optJSONArray("Answer") ?: return@use null
                    val out = ArrayList<InetAddress>()
                    for (i in 0 until answers.length()) {
                        val item = answers.optJSONObject(i) ?: continue
                        if (item.optInt("type", -1) != 1) continue
                        val data = item.optString("data", "").trim()
                        if (!LITERAL_IPV4_REGEX.matches(data)) continue
                        val addr = InetAddress.getByName(data)
                        if (isPrivateOrReservedInetAddress(addr)) {
                            throw UnknownHostException("Blocked private address returned in JSON DoH for $hostname")
                        }
                        out.add(addr)
                    }
                    out.takeIf { it.isNotEmpty() }
                }
                if (!resolved.isNullOrEmpty()) return resolved
            } catch (uhe: UnknownHostException) {
                if (uhe.message?.startsWith("Blocked") == true) throw uhe
            } catch (_: Throwable) {
            }
        }
        return null
    }

    private fun preferIpv4First(addrs: List<InetAddress>): List<InetAddress> {
        val v4 = addrs.filterIsInstance<Inet4Address>()
        val v6 = addrs.filterIsInstance<Inet6Address>()
        return if (v4.isNotEmpty()) v4 + v6 else addrs
    }

    private val cloudflareDohDns: Dns by lazy {
        object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                val normalized = hostname.trim().trimStart('[').trimEnd(']').trimEnd('.').lowercase(Locale.US)
                if (isBlockedHostName(normalized)) {
                    throw UnknownHostException("Blocked internal host: $normalized")
                }

                // Fast-path literal IPv4 / IPv6 addresses without DoH round-trip
                if (LITERAL_IPV4_REGEX.matches(normalized) ||
                    (normalized.contains(':') && LITERAL_IPV6_REGEX.matches(normalized))
                ) {
                    val literal = InetAddress.getByName(normalized)
                    if (isPrivateOrReservedInetAddress(literal)) {
                        throw UnknownHostException("Blocked private address: $normalized")
                    }
                    return listOf(literal)
                }

                val now = System.currentTimeMillis()
                dnsCache[normalized]?.let { entry ->
                    if (entry.expiresAtMs > now) {
                        if (entry.isError) {
                            throw UnknownHostException("Cached DNS failure for $normalized")
                        }
                        return entry.addresses
                    }
                }

                if (dnsCache.size > 400) {
                    dnsCache.entries.removeAll { it.value.expiresAtMs <= now }
                    if (dnsCache.size > 400) dnsCache.clear()
                }

                fun tryDohChain(): List<InetAddress>? {
                    val currentMs = System.currentTimeMillis()
                    // Race the top 3 healthy DoH providers concurrently so a carrier-throttled DNS IP cannot stall 14s
                    val ordered = dohProviders.sortedBy { if (it.cooldownUntilMs <= currentMs) 0 else 1 }
                    val fastRace = ordered.take(3)
                    if (fastRace.isNotEmpty()) {
                        val winnerRef = java.util.concurrent.atomic.AtomicReference<List<InetAddress>?>(null)
                        val blockedRef = java.util.concurrent.atomic.AtomicReference<UnknownHostException?>(null)
                        val latch = java.util.concurrent.CountDownLatch(fastRace.size)
                        for (slot in fastRace) {
                            dohRaceExecutor.execute {
                                try {
                                    val resolved = slot.dns.lookup(normalized)
                                    if (resolved.isNotEmpty()) {
                                        if (resolved.any { isPrivateOrReservedInetAddress(it) }) {
                                            blockedRef.compareAndSet(
                                                null,
                                                UnknownHostException("Blocked private address returned for $normalized")
                                            )
                                        } else {
                                            slot.cooldownUntilMs = 0L
                                            winnerRef.compareAndSet(null, preferIpv4First(resolved))
                                        }
                                    }
                                } catch (uhe: UnknownHostException) {
                                    if (uhe.message?.startsWith("Blocked") == true) {
                                        blockedRef.compareAndSet(null, uhe)
                                    }
                                } catch (_: Throwable) {
                                    slot.cooldownUntilMs = System.currentTimeMillis() + DOH_PROVIDER_COOLDOWN_MS
                                } finally {
                                    latch.countDown()
                                }
                            }
                        }
                        val deadlineNs = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(3000L)
                        while (winnerRef.get() == null && blockedRef.get() == null && latch.count > 0) {
                            val remMs = TimeUnit.NANOSECONDS.toMillis(deadlineNs - System.nanoTime())
                            if (remMs <= 0L) break
                            runCatching { latch.await(minOf(120L, remMs), TimeUnit.MILLISECONDS) }
                        }
                        blockedRef.get()?.let { throw it }
                        winnerRef.get()?.let { return it }
                    }

                    for (slot in ordered.drop(3)) {
                        try {
                            val resolved = slot.dns.lookup(normalized)
                            if (resolved.isNotEmpty()) {
                                if (resolved.any { isPrivateOrReservedInetAddress(it) }) {
                                    throw UnknownHostException("Blocked private address returned for $normalized")
                                }
                                slot.cooldownUntilMs = 0L
                                return preferIpv4First(resolved)
                            }
                        } catch (uhe: UnknownHostException) {
                            if (uhe.message?.startsWith("Blocked") == true) throw uhe
                        } catch (_: Throwable) {
                            slot.cooldownUntilMs = System.currentTimeMillis() + DOH_PROVIDER_COOLDOWN_MS
                        }
                    }
                    return tryJsonDohLookup(normalized)
                }

                fun trySystemDns(): List<InetAddress> {
                    val sys = Dns.SYSTEM.lookup(normalized)
                    if (sys.isEmpty() || sys.any { isPrivateOrReservedInetAddress(it) }) {
                        throw UnknownHostException("Blocked private address in system DNS for $normalized")
                    }
                    return preferIpv4First(sys)
                }

                val isIspBlocked = isKnownIspBlockedHost(normalized)
                val vpnActive = isVpnTransportActive()
                val resolved = if (isIspBlocked && !vpnActive) {
                    // Without an active VPN (like 1.1.1.1 WARP), bypass ISP DNS via Multi-DoH first
                    tryDohChain() ?: try {
                        trySystemDns()
                    } catch (uhe: UnknownHostException) {
                        throw uhe
                    }
                } else {
                    // Active VPN or normal CDN: try system/VPN DNS first, Multi-DoH if system DNS fails
                    try {
                        trySystemDns()
                    } catch (uhe: UnknownHostException) {
                        if (uhe.message?.startsWith("Blocked") == true) throw uhe
                        tryDohChain() ?: run {
                            if (!isIspBlocked) {
                                dnsCache[normalized] = CachedDnsEntry(
                                    addresses = emptyList(),
                                    expiresAtMs = System.currentTimeMillis() + DNS_NEGATIVE_TTL_MS,
                                    isError = true
                                )
                            }
                            throw uhe
                        }
                    }
                }

                dnsCache[normalized] = CachedDnsEntry(
                    addresses = resolved,
                    expiresAtMs = System.currentTimeMillis() + DNS_POSITIVE_TTL_MS
                )
                return resolved
            }
        }
    }

    /**
     * Locates ASCII domain runs inside a TLS ClientHello payload (e.g. SNI "www.1tamilmv.de")
     * and returns TCP segment cut indices every 2 bytes across the hostname plus record/mid cuts.
     * Ensures no single TCP segment carries the intact hostname for stateless ISP DPI boxes.
     */
    private fun computeClientHelloSplitIndices(b: ByteArray, off: Int, len: Int): List<Int> {
        val end = off + len
        val cuts = ArrayList<Int>(24)
        if (len > 2) cuts.add(off + 2)
        if (len > 5) cuts.add(off + 5)

        var i = off + 5
        var foundDomain = false
        while (i < end) {
            val ch = b[i].toInt() and 0xff
            val isDomChar = (ch in 'a'.code..'z'.code) ||
                (ch in '0'.code..'9'.code) ||
                ch == '.'.code ||
                ch == '-'.code
            if (!isDomChar) {
                i++
                continue
            }
            var j = i
            var hasDot = false
            while (j < end) {
                val c = b[j].toInt() and 0xff
                val ok = (c in 'a'.code..'z'.code) ||
                    (c in '0'.code..'9'.code) ||
                    c == '.'.code ||
                    c == '-'.code
                if (!ok) break
                if (c == '.'.code) hasDot = true
                j++
            }
            val runLen = j - i
            if (hasDot && runLen >= 7 && runLen <= 96) {
                foundDomain = true
                var p = i + 2
                while (p < j) {
                    cuts.add(p)
                    p += 2
                }
                if (j < end) cuts.add(j)
            }
            i = j
        }

        if (!foundDomain) {
            var p = off + 24
            while (p < end && cuts.size < 20) {
                cuts.add(p)
                p += 24
            }
        }
        return cuts.distinct().sorted()
    }

    /**
     * Custom SocketFactory that slices only the initial outbound TLS ClientHello (especially around the SNI hostname)
     * into tiny TCP segments with TCP_NODELAY enabled. Preserves 100% standard TLS certificate
     * verification while bypassing stateless SNI DPI middleboxes on Indian mobile ISPs.
     */
    private class SniFragmentingSocket(private val delegate: Socket) : Socket() {
        @Volatile
        private var handshakeSplitDone = false

        @Volatile
        private var handshakeBytesRemaining = 2400

        override fun connect(endpoint: SocketAddress) = delegate.connect(endpoint)
        override fun connect(endpoint: SocketAddress, timeout: Int) = delegate.connect(endpoint, timeout)
        override fun bind(bindpoint: SocketAddress?) = delegate.bind(bindpoint)
        override fun getInetAddress(): InetAddress? = delegate.inetAddress
        override fun getLocalAddress(): InetAddress = delegate.localAddress
        override fun getPort(): Int = delegate.port
        override fun getLocalPort(): Int = delegate.localPort
        override fun getRemoteSocketAddress(): SocketAddress? = delegate.remoteSocketAddress
        override fun getLocalSocketAddress(): SocketAddress? = delegate.localSocketAddress
        override fun getInputStream(): InputStream = delegate.getInputStream()

        override fun getOutputStream(): OutputStream {
            val rawOut = delegate.getOutputStream()
            return object : FilterOutputStream(rawOut) {
                override fun write(b: Int) {
                    out.write(b)
                }

                override fun write(b: ByteArray, off: Int, len: Int) {
                    if (len <= 0) return
                    if (b[off] == 0x17.toByte()) {
                        handshakeSplitDone = true
                        handshakeBytesRemaining = 0
                        out.write(b, off, len)
                        return
                    }
                    val isClientHelloHeader = len > 24 && b[off] == 0x16.toByte()
                    if (!handshakeSplitDone && (isClientHelloHeader || handshakeBytesRemaining > 0)) {
                        if (isClientHelloHeader) {
                            handshakeSplitDone = true
                        }
                        runCatching { delegate.tcpNoDelay = true }
                        val end = off + len
                        var pos = off
                        val splitPoints = computeClientHelloSplitIndices(b, off, len)
                        for (cut in splitPoints) {
                            if (cut > pos && cut <= end) {
                                out.write(b, pos, cut - pos)
                                out.flush()
                                pos = cut
                                try {
                                    Thread.sleep(2L)
                                } catch (_: InterruptedException) {
                                }
                            }
                        }
                        if (pos < end) {
                            out.write(b, pos, end - pos)
                            out.flush()
                        }
                        handshakeBytesRemaining = (handshakeBytesRemaining - len).coerceAtLeast(0)
                        return
                    }
                    out.write(b, off, len)
                }
            }
        }

        override fun setTcpNoDelay(on: Boolean) { delegate.tcpNoDelay = on }
        override fun getTcpNoDelay(): Boolean = delegate.tcpNoDelay
        override fun setSoLinger(on: Boolean, linger: Int) = delegate.setSoLinger(on, linger)
        override fun getSoLinger(): Int = delegate.getSoLinger()
        override fun sendUrgentData(data: Int) = delegate.sendUrgentData(data)
        override fun setOOBInline(on: Boolean) { delegate.oobInline = on }
        override fun getOOBInline(): Boolean = delegate.oobInline
        override fun setSoTimeout(timeout: Int) { delegate.soTimeout = timeout }
        override fun getSoTimeout(): Int = delegate.soTimeout
        override fun setSendBufferSize(size: Int) { delegate.sendBufferSize = size }
        override fun getSendBufferSize(): Int = delegate.sendBufferSize
        override fun setReceiveBufferSize(size: Int) { delegate.receiveBufferSize = size }
        override fun getReceiveBufferSize(): Int = delegate.receiveBufferSize
        override fun setKeepAlive(on: Boolean) { delegate.keepAlive = on }
        override fun getKeepAlive(): Boolean = delegate.keepAlive
        override fun setTrafficClass(tc: Int) { delegate.trafficClass = tc }
        override fun getTrafficClass(): Int = delegate.trafficClass
        override fun setReuseAddress(on: Boolean) { delegate.reuseAddress = on }
        override fun getReuseAddress(): Boolean = delegate.reuseAddress
        override fun close() = delegate.close()
        override fun shutdownInput() = delegate.shutdownInput()
        override fun shutdownOutput() = delegate.shutdownOutput()
        override fun isConnected(): Boolean = delegate.isConnected
        override fun isBound(): Boolean = delegate.isBound
        override fun isClosed(): Boolean = delegate.isClosed
        override fun isInputShutdown(): Boolean = delegate.isInputShutdown
        override fun isOutputShutdown(): Boolean = delegate.isOutputShutdown
        override fun setPerformancePreferences(connectionTime: Int, latency: Int, bandwidth: Int) =
            delegate.setPerformancePreferences(connectionTime, latency, bandwidth)
    }

    private val sniFragmentSocketFactory: SocketFactory by lazy {
        val base = SocketFactory.getDefault()
        object : SocketFactory() {
            override fun createSocket(): Socket = SniFragmentingSocket(base.createSocket())
            override fun createSocket(host: String, port: Int): Socket =
                SniFragmentingSocket(base.createSocket(host, port))
            override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
                SniFragmentingSocket(base.createSocket(host, port, localHost, localPort))
            override fun createSocket(host: InetAddress, port: Int): Socket =
                SniFragmentingSocket(base.createSocket(host, port))
            override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
                SniFragmentingSocket(base.createSocket(address, port, localAddress, localPort))
        }
    }

    val okHttpClient: OkHttpClient by lazy {
        val dispatcher = Dispatcher().apply {
            maxRequests = 64
            maxRequestsPerHost = 16
        }
        OkHttpClient.Builder()
            .dispatcher(dispatcher)
            .dns(cloudflareDohDns)
            .cookieJar(sharedCookieJar)
            .connectionPool(ConnectionPool(20, 4, TimeUnit.MINUTES))
            .connectTimeout(7000, TimeUnit.MILLISECONDS)
            .readTimeout(12000, TimeUnit.MILLISECONDS)
            .writeTimeout(8000, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    private val sniFragmentOkHttpClient: OkHttpClient by lazy {
        okHttpClient.newBuilder()
            .socketFactory(sniFragmentSocketFactory)
            .protocols(listOf(Protocol.HTTP_2, Protocol.HTTP_1_1))
            .connectTimeout(7500, TimeUnit.MILLISECONDS)
            .readTimeout(13000, TimeUnit.MILLISECONDS)
            .build()
    }

    private val imageOkHttpClient: OkHttpClient by lazy {
        val imgDispatcher = Dispatcher().apply {
            maxRequests = 48
            maxRequestsPerHost = 12
        }
        okHttpClient.newBuilder()
            .dispatcher(imgDispatcher)
            .connectTimeout(5000, TimeUnit.MILLISECONDS)
            .readTimeout(8500, TimeUnit.MILLISECONDS)
            .writeTimeout(5000, TimeUnit.MILLISECONDS)
            .build()
    }

    val localBridgeOkHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(Dns.SYSTEM)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    @Volatile
    private var coilLoader: ImageLoader? = null

    fun imageLoader(context: Context): ImageLoader {
        init(context)
        val existing = coilLoader
        if (existing != null) return existing
        return synchronized(this) {
            coilLoader ?: run {
                val appCtx = context.applicationContext
                ImageLoader.Builder(appCtx)
                    .okHttpClient(imageOkHttpClient)
                    .memoryCache {
                        MemoryCache.Builder(appCtx)
                            .maxSizePercent(0.20)
                            .build()
                    }
                    .diskCache {
                        DiskCache.Builder()
                            .directory(File(appCtx.cacheDir, "movies_image_cache"))
                            .maxSizeBytes(64L * 1024L * 1024L)
                            .build()
                    }
                    .respectCacheHeaders(false)
                    .crossfade(true)
                    .build()
            }.also { coilLoader = it }
        }
    }

    suspend fun getString(
        url: String,
        headers: Map<String, String> = emptyMap(),
        timeoutMs: Long = 0L,
        maxRetries: Int = 1
    ): String = withContext(Dispatchers.IO) {
        val cleanUrl = stripTrackingParams(url)
        val parsed = if (cleanUrl.length in 1..4096 && cleanUrl.none { it == '\r' || it == '\n' || it == '\u0000' }) {
            cleanUrl.toHttpUrlOrNull()
        } else null
        if (parsed == null ||
            (parsed.scheme != "http" && parsed.scheme != "https") ||
            parsed.username.isNotEmpty() ||
            parsed.password.isNotEmpty() ||
            parsed.host.isBlank() ||
            isBlockedHostName(parsed.host)
        ) {
            throw IllegalArgumentException("Blocked unsafe URL")
        }
        val acceptHdr = headers["Accept"] ?: ""
        val kind = if (acceptHdr.contains("text/html")) "html" else "json"
        val coalesceKey = "$kind:$cleanUrl"

        val existing = inFlightGetStrings[coalesceKey]
        if (existing != null && existing.isActive) {
            return@withContext existing.await()
        }

        val hostKey = parsed.host.lowercase(Locale.US)
        val isIspBlocked = isKnownIspBlockedHost(hostKey)
        fun clientForAttempt(useSniSplit: Boolean): OkHttpClient {
            val base = if (useSniSplit) sniFragmentOkHttpClient else okHttpClient
            return if (timeoutMs > 0L) {
                base.newBuilder()
                    .connectTimeout(minOf(timeoutMs, 6500L), TimeUnit.MILLISECONDS)
                    .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                    .callTimeout(timeoutMs + 9000L, TimeUnit.MILLISECONDS)
                    .build()
            } else {
                base
            }
        }
        val retries = maxRetries.coerceIn(0, 2)

        val deferred = inFlightGetStrings[coalesceKey]?.takeIf { it.isActive } ?: networkScope.async {
            val explicitReferer = (headers["Referer"] ?: headers["referer"])?.let { sanitizeHeaderValue(it) }
            var lastErr: Throwable? = null
            // Without an active VPN, start ISP-blocked hosts directly on SNI-fragmenting socket to avoid 7-11s blackhole wait
            var useSniSplit = isIspBlocked && (!isVpnTransportActive() || sniSplitPreferredHosts.contains(hostKey))
            for (attempt in 0..retries) {
                try {
                    val result = withHostPacing(cleanUrl, kind) { profile ->
                        val activeProfile = if (attempt == 0) profile else pickProfile()
                        val stealth = buildStealthHeaders(
                            url = cleanUrl,
                            referer = explicitReferer,
                            kind = kind,
                            profile = activeProfile,
                            minimalHeaders = isIspBlocked && attempt > 0
                        )
                        fun buildReq(): Request {
                            val reqBuilder = Request.Builder().url(cleanUrl).get()
                            for ((k, v) in stealth) {
                                val sk = sanitizeHeaderName(k)
                                val sv = sanitizeHeaderValue(v)
                                if (sk != null && sv != null) {
                                    reqBuilder.header(sk, sv)
                                }
                            }
                            for ((k, v) in headers) {
                                val sk = sanitizeHeaderName(k)
                                val sv = sanitizeHeaderValue(v)
                                if (sk != null && sv != null) {
                                    reqBuilder.header(sk, sv)
                                }
                            }
                            return reqBuilder.build()
                        }

                        fun executeWithClient(client: OkHttpClient): String {
                            client.newCall(buildReq()).execute().use { response ->
                                if (response.code == 429 || response.code == 503 || response.code == 502) {
                                    val waitMs = recordHostRateLimit(cleanUrl, response.header("Retry-After"), response.code)
                                    throw RateLimitBackoffException(response.code, waitMs)
                                }
                                if (!response.isSuccessful) {
                                    throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                                }
                                return response.body?.string().orEmpty()
                            }
                        }

                        try {
                            executeWithClient(clientForAttempt(useSniSplit))
                        } catch (ioe: IOException) {
                            if (isIspBlocked && ioe !is IllegalArgumentException) {
                                val altSniSplit = !useSniSplit
                                val res = executeWithClient(clientForAttempt(altSniSplit))
                                useSniSplit = altSniSplit
                                if (altSniSplit) sniSplitPreferredHosts.add(hostKey) else sniSplitPreferredHosts.remove(hostKey)
                                res
                            } else {
                                throw ioe
                            }
                        } catch (ise: IllegalStateException) {
                            val isChallenge = ise.message?.startsWith("HTTP 403 ") == true ||
                                ise.message?.startsWith("HTTP 503 ") == true
                            if (isIspBlocked && isChallenge) {
                                val altSniSplit = !useSniSplit
                                useSniSplit = altSniSplit
                            }
                            throw ise
                        }
                    }
                    hostLastError.remove(hostKey)
                    return@async result
                } catch (ce: CancellationException) {
                    throw ce
                } catch (e: RateLimitBackoffException) {
                    lastErr = e
                    hostLastError[hostKey] = "HTTP ${e.code} (Rate limit/CF)"
                    if (attempt < retries) delay(minOf(1000L, e.waitMs)) else throw IllegalStateException("HTTP ${e.code} for $cleanUrl", e)
                } catch (e: IllegalStateException) {
                    lastErr = e
                    val msg = e.message.orEmpty()
                    hostLastError[hostKey] = msg.substringBefore(" for ").take(64)
                    val nonRetryableHttp = msg.startsWith("HTTP 400 ") ||
                        msg.startsWith("HTTP 401 ") ||
                        msg.startsWith("HTTP 404 ") ||
                        msg.startsWith("HTTP 410 ")
                    if (nonRetryableHttp || attempt >= retries) throw e
                    delay(150L + Random.nextLong(30L, 100L))
                } catch (e: Throwable) {
                    lastErr = e
                    hostLastError[hostKey] = "${e.javaClass.simpleName}: ${e.message.orEmpty().take(50)}"
                    val isHardHostFailure = e is IllegalArgumentException
                    if (isHardHostFailure || attempt >= retries) throw e
                    delay(180L + Random.nextLong(40L, 120L))
                }
            }
            throw lastErr ?: IllegalStateException("Request failed for $cleanUrl")
        }
        inFlightGetStrings[coalesceKey] = deferred
        try {
            deferred.await()
        } finally {
            if (deferred.isCompleted || deferred.isCancelled) {
                inFlightGetStrings.remove(coalesceKey, deferred)
            }
        }
    }

    private fun ingestWebViewCookies(url: String, cookieHeader: String?) {
        val parsed = url.toHttpUrlOrNull() ?: return
        val raw = cookieHeader?.trim().orEmpty()
        if (raw.isEmpty()) return
        val cookies = ArrayList<Cookie>()
        val cookieDomain = parsed.host.lowercase(Locale.US).removePrefix("www.")
        for (part in raw.split(';')) {
            val trimmed = part.trim()
            val eqIdx = trimmed.indexOf('=')
            if (eqIdx <= 0) continue
            val name = trimmed.substring(0, eqIdx).trim()
            val value = trimmed.substring(eqIdx + 1).trim()
            if (name.isEmpty() || value.isEmpty()) continue
            runCatching {
                Cookie.Builder()
                    .domain(cookieDomain)
                    .path("/")
                    .name(name)
                    .value(value)
                    .secure()
                    .expiresAt(System.currentTimeMillis() + 30L * 60_000L)
                    .build()
            }.getOrNull()?.let { cookies.add(it) }
        }
        if (cookies.isNotEmpty()) {
            sharedCookieJar.saveFromResponse(parsed, cookies)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    suspend fun fetchHtmlViaWebView(
        url: String,
        requiredMarker: String = "/forums/topic/",
        timeoutMs: Long = 9500L
    ): String? {
        val ctx = appContext ?: return null
        val parsed = url.toHttpUrlOrNull() ?: return null
        if (parsed.scheme != "https" || isBlockedHostName(parsed.host)) return null

        return withContext(Dispatchers.Main) {
            val result = CompletableDeferred<String?>()
            var webView: WebView? = null
            try {
                val wv = WebView(ctx)
                webView = wv
                wv.settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    allowFileAccess = false
                    allowContentAccess = false
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    val cleanedUa = userAgentString
                        .replace("; wv)", ")")
                        .replace("; wv", "")
                        .trim()
                    if (cleanedUa.isNotBlank()) {
                        userAgentString = cleanedUa
                        webViewPreferredUserAgent = cleanedUa
                    }
                }
                CookieManager.getInstance().setAcceptCookie(true)
                CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

                fun checkDomAndComplete() {
                    if (result.isCompleted) return
                    wv.evaluateJavascript("(function(){return document.documentElement ? document.documentElement.outerHTML : '';})()") { raw ->
                        if (result.isCompleted) return@evaluateJavascript
                        val decoded = runCatching {
                            if (raw != null && raw != "null") JSONObject("{\"h\":$raw}").optString("h", "") else ""
                        }.getOrDefault("")
                        if (decoded.contains(requiredMarker)) {
                            runCatching {
                                ingestWebViewCookies(url, CookieManager.getInstance().getCookie(url))
                            }
                            result.complete(decoded)
                        }
                    }
                }

                wv.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, finishedUrl: String?) {
                        checkDomAndComplete()
                    }

                    override fun onReceivedError(
                        view: WebView?,
                        request: WebResourceRequest?,
                        error: WebResourceError?
                    ) {
                        if (request?.isForMainFrame == true && !result.isCompleted) {
                            hostLastError[parsed.host.lowercase(Locale.US)] =
                                "WebView ${error?.description ?: error?.errorCode}"
                            result.complete(null)
                        }
                    }
                }
                wv.loadUrl(url)

                val poller = launch {
                    for (waitStep in longArrayOf(1100L, 1200L, 1300L, 1500L, 1600L, 1800L)) {
                        delay(waitStep)
                        if (result.isCompleted) break
                        checkDomAndComplete()
                    }
                }
                val html = withTimeoutOrNull(timeoutMs) { result.await() }
                poller.cancel()
                html
            } catch (_: Throwable) {
                null
            } finally {
                runCatching {
                    webView?.apply {
                        stopLoading()
                        loadUrl("about:blank")
                        destroy()
                    }
                }
            }
        }
    }

    private class RateLimitBackoffException(val code: Int, val waitMs: Long) :
        IllegalStateException("HTTP $code")

    suspend fun getBytes(
        url: String,
        headers: Map<String, String> = emptyMap()
    ): ByteArray = withContext(Dispatchers.IO) {
        val cleanUrl = stripTrackingParams(url)
        if (!isSafePublicHttpUrl(cleanUrl)) {
            throw IllegalArgumentException("Blocked unsafe URL")
        }
        val hostKey = cleanUrl.toHttpUrlOrNull()?.host?.lowercase(Locale.US).orEmpty()
        val isIspBlocked = isKnownIspBlockedHost(hostKey)
        val explicitReferer = (headers["Referer"] ?: headers["referer"])?.let { sanitizeHeaderValue(it) }
        withHostPacing(cleanUrl, "binary") { profile ->
            val stealth = buildStealthHeaders(
                url = cleanUrl,
                referer = explicitReferer,
                kind = "binary",
                profile = profile
            )
            fun buildReq(): Request {
                val reqBuilder = Request.Builder().url(cleanUrl).get()
                for ((k, v) in stealth) {
                    val sk = sanitizeHeaderName(k)
                    val sv = sanitizeHeaderValue(v)
                    if (sk != null && sv != null) {
                        reqBuilder.header(sk, sv)
                    }
                }
                for ((k, v) in headers) {
                    val sk = sanitizeHeaderName(k)
                    val sv = sanitizeHeaderValue(v)
                    if (sk != null && sv != null) {
                        reqBuilder.header(sk, sv)
                    }
                }
                return reqBuilder.build()
            }

            val preferSni = isIspBlocked && sniSplitPreferredHosts.contains(hostKey)
            val primaryClient = if (preferSni) sniFragmentOkHttpClient else okHttpClient
            try {
                primaryClient.newCall(buildReq()).execute().use { response ->
                    if (!response.isSuccessful) {
                        throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                    }
                    response.body?.bytes() ?: ByteArray(0)
                }
            } catch (ioe: IOException) {
                if (isIspBlocked && !preferSni) {
                    sniFragmentOkHttpClient.newCall(buildReq()).execute().use { response ->
                        if (!response.isSuccessful) {
                            throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                        }
                        sniSplitPreferredHosts.add(hostKey)
                        response.body?.bytes() ?: ByteArray(0)
                    }
                } else {
                    throw ioe
                }
            }
        }
    }

    suspend fun postJson(url: String, jsonBody: String): String = withContext(Dispatchers.IO) {
        val cleanUrl = stripTrackingParams(url)
        if (!isSafePublicHttpUrl(cleanUrl)) {
            throw IllegalArgumentException("Blocked unsafe URL")
        }
        val body = jsonBody.toRequestBody("application/json; charset=utf-8".toMediaType())
        withHostPacing(cleanUrl, "json") { profile ->
            val stealth = buildStealthHeaders(url = cleanUrl, kind = "json", profile = profile)
            val reqBuilder = Request.Builder().url(cleanUrl).post(body)
            for ((k, v) in stealth) {
                val sk = sanitizeHeaderName(k)
                val sv = sanitizeHeaderValue(v)
                if (sk != null && sv != null) {
                    reqBuilder.header(sk, sv)
                }
            }
            okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                }
                response.body?.string().orEmpty()
            }
        }
    }
}
