package com.mxclone.player.movies

import android.content.Context
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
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
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import java.io.File
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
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
            id = "chrome-win-133",
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
            secChUa = "\"Not(A:Brand\";v=\"99\", \"Google Chrome\";v=\"133\", \"Chromium\";v=\"133\"",
            secChUaMobile = "?0",
            secChUaPlatform = "\"Windows\"",
            acceptLanguage = "en-US,en;q=0.9,ta;q=0.8",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        ),
        BrowserProfile(
            id = "chrome-mac-132",
            userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36",
            secChUa = "\"Not A(Brand\";v=\"8\", \"Chromium\";v=\"132\", \"Google Chrome\";v=\"132\"",
            secChUaMobile = "?0",
            secChUaPlatform = "\"macOS\"",
            acceptLanguage = "en-GB,en-US;q=0.9,en;q=0.8",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        ),
        BrowserProfile(
            id = "edge-win-133",
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0",
            secChUa = "\"Not(A:Brand\";v=\"99\", \"Microsoft Edge\";v=\"133\", \"Chromium\";v=\"133\"",
            secChUaMobile = "?0",
            secChUaPlatform = "\"Windows\"",
            acceptLanguage = "en-US,en;q=0.9",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
            acceptJson = "application/json, text/plain, */*"
        ),
        BrowserProfile(
            id = "firefox-win-135",
            userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0",
            secChUa = null,
            secChUaMobile = null,
            secChUaPlatform = null,
            acceptLanguage = "en-US,en;q=0.8",
            acceptHtml = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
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
    private val inFlightGetStrings = ConcurrentHashMap<String, Deferred<String>>()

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
        profile: BrowserProfile? = null
    ): Map<String, String> {
        val parsed = url.toHttpUrlOrNull()
        val activeProfile = profile ?: pickProfile(parsed?.host)
        val out = LinkedHashMap<String, String>(10)
        out["User-Agent"] = activeProfile.userAgent
        out["Accept"] = when (kind) {
            "json" -> activeProfile.acceptJson
            "binary" -> "application/x-bittorrent, application/octet-stream, */*;q=0.8"
            else -> activeProfile.acceptHtml
        }
        out["Accept-Language"] = activeProfile.acceptLanguage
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
        block: (BrowserProfile) -> T
    ): T {
        val host = url.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: "default"
        val isFastCdn = FAST_CDN_HOSTS.contains(host)
        val maxConcurrent = when {
            isFastCdn -> 24
            kind == "json" -> 14
            else -> 10
        }
        val sem = semaphoreForHost(host, maxConcurrent)
        return sem.withPermit {
            val now = System.currentTimeMillis()
            val cooldown = hostCooldownUntil[host] ?: 0L
            if (cooldown > now) {
                delay(minOf(2500L, cooldown - now))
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
    private const val DOH_COOLDOWN_MS = 5L * 60L * 1000L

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

    private val dnsCache = ConcurrentHashMap<String, CachedDnsEntry>()
    @Volatile
    private var dohUnavailableUntilMs: Long = 0L

    private val bootstrapClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(2000, TimeUnit.MILLISECONDS)
            .readTimeout(2500, TimeUnit.MILLISECONDS)
            .writeTimeout(2500, TimeUnit.MILLISECONDS)
            .callTimeout(3000, TimeUnit.MILLISECONDS)
            .retryOnConnectionFailure(false)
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

    private val cloudflareDohDns: Dns by lazy {
        val doh = try {
            DnsOverHttps.Builder()
                .client(bootstrapClient)
                .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
                .bootstrapDnsHosts(
                    InetAddress.getByName("1.1.1.1"),
                    InetAddress.getByName("1.0.0.1"),
                    InetAddress.getByName("2606:4700:4700::1111"),
                    InetAddress.getByName("2606:4700:4700::1001")
                )
                .resolvePrivateAddresses(false)
                .resolvePublicAddresses(true)
                .build()
        } catch (_: Throwable) {
            null
        }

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

                fun tryDoh(): List<InetAddress>? {
                    if (doh == null || System.currentTimeMillis() < dohUnavailableUntilMs) return null
                    return try {
                        val resolved = doh.lookup(normalized)
                        if (resolved.isNotEmpty()) {
                            if (resolved.any { isPrivateOrReservedInetAddress(it) }) {
                                throw UnknownHostException("Blocked private address returned for $normalized")
                            }
                            resolved
                        } else null
                    } catch (uhe: UnknownHostException) {
                        if (uhe.message?.startsWith("Blocked") == true) throw uhe
                        null
                    } catch (_: Throwable) {
                        // Avoid stalling every hostname if DoH is blocked/throttled on mobile networks
                        dohUnavailableUntilMs = System.currentTimeMillis() + DOH_COOLDOWN_MS
                        null
                    }
                }

                fun trySystemDns(): List<InetAddress> {
                    val sys = Dns.SYSTEM.lookup(normalized)
                    if (sys.isEmpty() || sys.any { isPrivateOrReservedInetAddress(it) }) {
                        throw UnknownHostException("Blocked private address in system DNS for $normalized")
                    }
                    return sys
                }

                val resolved = if (isKnownIspBlockedHost(normalized)) {
                    // Known ISP-blocked mirrors: try fast DoH first, fall back immediately to system DNS
                    tryDoh() ?: try {
                        trySystemDns()
                    } catch (uhe: UnknownHostException) {
                        dnsCache[normalized] = CachedDnsEntry(
                            addresses = emptyList(),
                            expiresAtMs = System.currentTimeMillis() + DNS_NEGATIVE_TTL_MS,
                            isError = true
                        )
                        throw uhe
                    }
                } else {
                    // Normal APIs & poster CDNs: instant system DNS first, DoH only if system DNS fails
                    try {
                        trySystemDns()
                    } catch (uhe: UnknownHostException) {
                        if (uhe.message?.startsWith("Blocked") == true) throw uhe
                        tryDoh() ?: run {
                            dnsCache[normalized] = CachedDnsEntry(
                                addresses = emptyList(),
                                expiresAtMs = System.currentTimeMillis() + DNS_NEGATIVE_TTL_MS,
                                isError = true
                            )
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
            .connectTimeout(4500, TimeUnit.MILLISECONDS)
            .readTimeout(7000, TimeUnit.MILLISECONDS)
            .writeTimeout(6000, TimeUnit.MILLISECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .build()
    }

    private val imageOkHttpClient: OkHttpClient by lazy {
        val imgDispatcher = Dispatcher().apply {
            maxRequests = 48
            maxRequestsPerHost = 12
        }
        okHttpClient.newBuilder()
            .dispatcher(imgDispatcher)
            .connectTimeout(4000, TimeUnit.MILLISECONDS)
            .readTimeout(7000, TimeUnit.MILLISECONDS)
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

        val callClient = if (timeoutMs > 0L) {
            okHttpClient.newBuilder()
                .connectTimeout(minOf(timeoutMs, 4500L), TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .callTimeout(timeoutMs + 800L, TimeUnit.MILLISECONDS)
                .build()
        } else {
            okHttpClient
        }
        val retries = maxRetries.coerceIn(0, 2)

        coroutineScope {
            val deferred = async {
                val explicitReferer = (headers["Referer"] ?: headers["referer"])?.let { sanitizeHeaderValue(it) }
                var lastErr: Throwable? = null
                for (attempt in 0..retries) {
                    try {
                        val result = withHostPacing(cleanUrl, kind) { profile ->
                            val activeProfile = if (attempt == 0) profile else pickProfile()
                            val stealth = buildStealthHeaders(
                                url = cleanUrl,
                                referer = explicitReferer,
                                kind = kind,
                                profile = activeProfile
                            )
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
                            callClient.newCall(reqBuilder.build()).execute().use { response ->
                                if (response.code == 429 || response.code == 503 || response.code == 502) {
                                    val waitMs = recordHostRateLimit(cleanUrl, response.header("Retry-After"), response.code)
                                    throw RateLimitBackoffException(response.code, waitMs)
                                }
                                if (!response.isSuccessful) {
                                    throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                                }
                                response.body?.string().orEmpty()
                            }
                        }
                        return@async result
                    } catch (ce: CancellationException) {
                        throw ce
                    } catch (e: RateLimitBackoffException) {
                        lastErr = e
                        if (attempt < retries) delay(minOf(1000L, e.waitMs)) else throw IllegalStateException("HTTP ${e.code} for $cleanUrl", e)
                    } catch (e: IllegalStateException) {
                        lastErr = e
                        val msg = e.message.orEmpty()
                        val nonRetryableHttp = msg.startsWith("HTTP 400 ") ||
                            msg.startsWith("HTTP 401 ") ||
                            msg.startsWith("HTTP 403 ") ||
                            msg.startsWith("HTTP 404 ") ||
                            msg.startsWith("HTTP 410 ")
                        if (nonRetryableHttp || attempt >= retries) throw e
                        delay(150L + Random.nextLong(30L, 100L))
                    } catch (e: Throwable) {
                        lastErr = e
                        val isHardHostFailure = e is UnknownHostException || e is IllegalArgumentException
                        if (isHardHostFailure || attempt >= retries) throw e
                        delay(150L + Random.nextLong(30L, 100L))
                    }
                }
                throw lastErr ?: IllegalStateException("Request failed for $cleanUrl")
            }
            inFlightGetStrings[coalesceKey] = deferred
            try {
                deferred.await()
            } finally {
                inFlightGetStrings.remove(coalesceKey, deferred)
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
        val explicitReferer = (headers["Referer"] ?: headers["referer"])?.let { sanitizeHeaderValue(it) }
        withHostPacing(cleanUrl, "binary") { profile ->
            val stealth = buildStealthHeaders(
                url = cleanUrl,
                referer = explicitReferer,
                kind = "binary",
                profile = profile
            )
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
            okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
                if (!response.isSuccessful) {
                    throw IllegalStateException("HTTP ${response.code} for $cleanUrl")
                }
                response.body?.bytes() ?: ByteArray(0)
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
