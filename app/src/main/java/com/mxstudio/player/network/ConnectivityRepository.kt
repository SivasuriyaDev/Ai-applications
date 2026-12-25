package com.mxstudio.player.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.mxstudio.player.model.ConnectionDiagnosticResult
import com.mxstudio.player.model.ConnectivityLogEntry
import com.mxstudio.player.model.ConnectivitySettings
import com.mxstudio.player.model.DnsProtocol
import com.mxstudio.player.model.DnsProviderHealth
import com.mxstudio.player.model.DnsProviderId
import com.mxstudio.player.model.WebsiteHealthRecord
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.ConnectionSpec
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Response
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.IOException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLEncoder
import java.net.UnknownHostException
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLPeerUnverifiedException
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

object ConnectivityRepository {

    const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    const val DESKTOP_BROWSER_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"

    private const val PREFS_NAME = "mx_connectivity_prefs_v2"
    private const val KEY_SETTINGS_JSON = "settings_json"
    private const val MAX_LOG_ENTRIES = 80

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        coerceInputValues = true
    }

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var cachedSettings: ConnectivitySettings = ConnectivitySettings()

    private val logs = CopyOnWriteArrayList<ConnectivityLogEntry>()
    private val healthRecords = ConcurrentHashMap<String, WebsiteHealthRecord>()
    private val dnsCache = ConcurrentHashMap<String, Pair<List<InetAddress>, Long>>()

    private val directTlsClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val customDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            return if (hostname == "127.0.0.1" || hostname.equals("localhost", true) || hostname == "::1") {
                Dns.SYSTEM.lookup(hostname)
            } else {
                resolveForOkHttp(hostname)
            }
        }
    }

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .dns(customDns)
        .followRedirects(true)
        .followSslRedirects(true)
        .connectionSpecs(listOf(ConnectionSpec.MODERN_TLS, ConnectionSpec.COMPATIBLE_TLS, ConnectionSpec.CLEARTEXT))
        .build()

    val manualClient: OkHttpClient = client.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    val streamClient: OkHttpClient = client.newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    fun init(context: Context) {
        appContext = context.applicationContext
        getSettings()
    }

    fun getSettings(): ConnectivitySettings {
        val ctx = appContext ?: return cachedSettings
        val raw = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_SETTINGS_JSON, null)
        if (!raw.isNullOrBlank()) {
            runCatching { json.decodeFromString<ConnectivitySettings>(raw) }
                .onSuccess {
                    cachedSettings = it
                    return it
                }
        }
        return cachedSettings
    }

    fun updateSettings(next: ConnectivitySettings): ConnectivitySettings {
        val sanitized = next.copy(
            dnsTimeoutMs = next.dnsTimeoutMs.coerceIn(1000, 15000),
            connectionTimeoutMs = next.connectionTimeoutMs.coerceIn(2000, 30000),
            retryCount = next.retryCount.coerceIn(0, 5),
            monitoredWebsites = next.monitoredWebsites.filter { isPublicHttpUrl(it) }.take(12)
        )
        cachedSettings = sanitized
        appContext?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            ?.edit()
            ?.putString(KEY_SETTINGS_JSON, json.encodeToString(sanitized))
            ?.apply()
        dnsCache.clear()
        addLog("info", "settings", null, "ok", "DNS=${sanitized.preferredDnsProvider.label} (${sanitized.dnsProtocol.wire.uppercase(Locale.US)})")
        return sanitized
    }

    fun isNetworkAvailable(): Boolean {
        val ctx = appContext ?: return true
        return runCatching {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        }.getOrDefault(true)
    }

    fun isPublicHttpUrl(rawUrl: String?): Boolean {
        if (rawUrl.isNullOrBlank()) return false
        val trimmed = rawUrl.trim().replace(" ", "%20")
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) return false
        return runCatching {
            val uri = URI.create(trimmed)
            if (!uri.userInfo.isNullOrEmpty()) return false
            val host = uri.host?.lowercase(Locale.US) ?: return false
            if (host == "localhost" || host == "127.0.0.1" || host == "0.0.0.0" || host == "::1") return false
            if (host.endsWith(".local") || host.endsWith(".internal")) return false
            if (host.startsWith("10.") || host.startsWith("192.168.") || host.startsWith("169.254.")) return false
            if (Regex("^172\\.(1[6-9]|2\\d|3[0-1])\\..*").matches(host)) return false
            true
        }.getOrDefault(false)
    }

    private fun isPrivateOrReservedInetAddress(addr: InetAddress?): Boolean {
        if (addr == null) return true
        if (addr.isAnyLocalAddress || addr.isLoopbackAddress || addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress || addr.isMulticastAddress
        ) return true
        if (addr is Inet4Address) {
            val b = addr.address
            val a = b[0].toInt() and 0xff
            val c = b[1].toInt() and 0xff
            if (a == 0 || a == 10 || a == 127) return true
            if (a == 169 && c == 254) return true
            if (a == 172 && c in 16..31) return true
            if (a == 192 && c == 168) return true
            if (a == 100 && c in 64..127) return true
        } else if (addr is Inet6Address) {
            val b = addr.address
            val first = b[0].toInt() and 0xff
            if ((first and 0xfe) == 0xfc) return true
            if (first == 0xfe && (b[1].toInt() and 0xc0) == 0x80) return true
        }
        return false
    }

    fun resolveForOkHttp(hostname: String): List<InetAddress> {
        val clean = hostname.trim().lowercase(Locale.US)
        if (clean.isEmpty()) throw UnknownHostException("Empty hostname")
        val settings = getSettings()
        if (!settings.masterEnabled || settings.preferredDnsProvider == DnsProviderId.SYSTEM) {
            return Dns.SYSTEM.lookup(clean)
        }

        dnsCache[clean]?.let { (addrs, exp) ->
            if (exp > System.currentTimeMillis()) return addrs
        }

        val timeoutMs = settings.dnsTimeoutMs
        var resolved: List<InetAddress> = when (settings.dnsProtocol) {
            DnsProtocol.DOT -> queryDot(clean, settings.preferredDnsProvider, timeoutMs)
            DnsProtocol.DOH -> queryDoh(clean, settings.preferredDnsProvider, timeoutMs)
            DnsProtocol.SYSTEM -> emptyList()
        }

        if (resolved.isEmpty()) {
            resolved = runCatching {
                InetAddress.getAllByName(clean).filter { !isPrivateOrReservedInetAddress(it) }
            }.getOrDefault(emptyList())
        }

        if (resolved.isEmpty() && settings.dnsFallbackEnabled) {
            resolved = queryDoh(clean, settings.dnsFallbackProvider, timeoutMs)
            if (resolved.isEmpty() && settings.dnsFallbackProvider != DnsProviderId.CLOUDFLARE) {
                resolved = queryDoh(clean, DnsProviderId.CLOUDFLARE, timeoutMs)
            }
        }

        if (resolved.isEmpty()) {
            throw UnknownHostException("DNS resolution failed for $clean")
        }
        if (dnsCache.size > 200) dnsCache.clear()
        dnsCache[clean] = resolved to (System.currentTimeMillis() + 5 * 60_000L)
        return resolved
    }

    private fun queryDoh(hostname: String, provider: DnsProviderId, timeoutMs: Int): List<InetAddress> {
        val out = mutableListOf<InetAddress>()
        runCatching {
            val encHost = URLEncoder.encode(hostname, "UTF-8")
            val url = when (provider) {
                DnsProviderId.GOOGLE -> "https://8.8.8.8/resolve?name=$encHost&type=A"
                DnsProviderId.QUAD9 -> "https://9.9.9.9:5053/dns-query?name=$encHost&type=A"
                DnsProviderId.ADGUARD -> "https://94.140.14.14/dns-query?name=$encHost&type=A"
                else -> "https://1.1.1.1/dns-query?name=$encHost&type=A"
            }
            val http = directTlsClient.newBuilder()
                .connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
                .build()
            val req = Request.Builder().url(url).header("Accept", "application/dns-json").build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use
                val bodyStr = resp.body?.string() ?: return@use
                val ans = JSONObject(bodyStr).optJSONArray("Answer") ?: return@use
                for (i in 0 until ans.length()) {
                    val rec = ans.optJSONObject(i) ?: continue
                    if (rec.optInt("type") != 1) continue
                    val ip = rec.optString("data", "").trim()
                    if (ip.isNotEmpty()) {
                        val addr = InetAddress.getByName(ip)
                        if (!isPrivateOrReservedInetAddress(addr) && addr !in out) {
                            out.add(addr)
                        }
                    }
                }
            }
        }
        return out
    }

    private fun queryDot(hostname: String, provider: DnsProviderId, timeoutMs: Int): List<InetAddress> {
        val out = mutableListOf<InetAddress>()
        val (dotIp, dotSni) = when (provider) {
            DnsProviderId.GOOGLE -> "8.8.8.8" to "dns.google"
            DnsProviderId.QUAD9 -> "9.9.9.9" to "dns.quad9.net"
            DnsProviderId.ADGUARD -> "94.140.14.14" to "dns.adguard-dns.com"
            else -> "1.1.1.1" to "cloudflare-dns.com"
        }
        runCatching {
            val wire = buildDnsWireQuery(hostname)
            val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
            (factory.createSocket() as SSLSocket).use { sock ->
                sock.connect(InetSocketAddress(dotIp, 853), timeoutMs)
                sock.soTimeout = timeoutMs
                sock.startHandshake()
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(dotSni, sock.session)) {
                    throw SSLPeerUnverifiedException("DoT certificate mismatch for $dotSni")
                }
                val dos = DataOutputStream(sock.getOutputStream())
                dos.writeShort(wire.size)
                dos.write(wire)
                dos.flush()

                val dis = DataInputStream(sock.getInputStream())
                val respLen = dis.readUnsignedShort()
                if (respLen in 13..4096) {
                    val resp = ByteArray(respLen)
                    dis.readFully(resp)
                    for (ip in parseDnsWireARecords(resp)) {
                        val addr = InetAddress.getByName(ip)
                        if (!isPrivateOrReservedInetAddress(addr) && addr !in out) {
                            out.add(addr)
                        }
                    }
                }
            }
        }
        return out
    }

    private fun buildDnsWireQuery(domain: String): ByteArray {
        val baos = ByteArrayOutputStream()
        val dos = DataOutputStream(baos)
        dos.writeShort(0x1337)
        dos.writeShort(0x0100)
        dos.writeShort(1)
        dos.writeShort(0)
        dos.writeShort(0)
        dos.writeShort(0)
        for (label in domain.split('.')) {
            val b = label.toByteArray(StandardCharsets.US_ASCII)
            dos.writeByte(b.size)
            dos.write(b)
        }
        dos.writeByte(0)
        dos.writeShort(1)
        dos.writeShort(1)
        return baos.toByteArray()
    }

    private fun parseDnsWireARecords(pkt: ByteArray): List<String> {
        val ips = mutableListOf<String>()
        if (pkt.size < 12) return ips
        val qd = ((pkt[4].toInt() and 0xff) shl 8) or (pkt[5].toInt() and 0xff)
        val an = ((pkt[6].toInt() and 0xff) shl 8) or (pkt[7].toInt() and 0xff)
        var off = 12
        for (i in 0 until qd) {
            if (off >= pkt.size) break
            while (off < pkt.size) {
                val len = pkt[off].toInt() and 0xff
                if (len == 0) { off++; break }
                if ((len and 0xc0) == 0xc0) { off += 2; break }
                off += 1 + len
            }
            off += 4
        }
        for (a in 0 until an) {
            if (off + 10 > pkt.size) break
            while (off < pkt.size) {
                val len = pkt[off].toInt() and 0xff
                if (len == 0) { off++; break }
                if ((len and 0xc0) == 0xc0) { off += 2; break }
                off += 1 + len
            }
            if (off + 10 > pkt.size) break
            val type = ((pkt[off].toInt() and 0xff) shl 8) or (pkt[off + 1].toInt() and 0xff)
            val rdLen = ((pkt[off + 8].toInt() and 0xff) shl 8) or (pkt[off + 9].toInt() and 0xff)
            off += 10
            if (off + rdLen > pkt.size) break
            if (type == 1 && rdLen == 4) {
                ips.add("${pkt[off].toInt() and 0xff}.${pkt[off + 1].toInt() and 0xff}.${pkt[off + 2].toInt() and 0xff}.${pkt[off + 3].toInt() and 0xff}")
            }
            off += rdLen
        }
        return ips
    }

    suspend fun checkAllDnsProviders(protocol: DnsProtocol): List<DnsProviderHealth> = withContext(Dispatchers.IO) {
        val list = listOf(DnsProviderId.SYSTEM, DnsProviderId.CLOUDFLARE, DnsProviderId.GOOGLE, DnsProviderId.QUAD9, DnsProviderId.ADGUARD)
        list.map { prov ->
            val t0 = System.currentTimeMillis()
            val addrs = when {
                prov == DnsProviderId.SYSTEM -> runCatching {
                    InetAddress.getAllByName("example.com").filter { !isPrivateOrReservedInetAddress(it) }
                }.getOrDefault(emptyList())
                protocol == DnsProtocol.DOT -> queryDot("example.com", prov, 3500)
                else -> queryDoh("example.com", prov, 3500)
            }
            DnsProviderHealth(
                provider = prov,
                reachable = addrs.isNotEmpty(),
                latencyMs = maxOf(1L, System.currentTimeMillis() - t0),
                error = if (addrs.isEmpty()) "No public IP returned" else null
            )
        }
    }

    suspend fun diagnoseUrl(rawUrl: String): ConnectionDiagnosticResult = withContext(Dispatchers.IO) {
        val trimmed = rawUrl.trim()
        val t0 = System.currentTimeMillis()
        if (!isPublicHttpUrl(trimmed)) {
            return@withContext ConnectionDiagnosticResult(trimmed, false, error = "Invalid or non-public URL")
        }
        if (!isNetworkAvailable()) {
            return@withContext ConnectionDiagnosticResult(trimmed, false, error = "No active internet connection")
        }
        val host = runCatching { URI.create(trimmed).host }.getOrNull().orEmpty()
        val addrs = runCatching { resolveForOkHttp(host) }.getOrDefault(emptyList())
        if (addrs.isEmpty()) {
            addLog("warn", "diagnostic", trimmed, "dns_error", "DNS resolution failed for $host")
            return@withContext ConnectionDiagnosticResult(trimmed, false, suspectedIspBlock = true, error = "DNS resolution failed")
        }

        val req = Request.Builder().url(trimmed).head().header("User-Agent", BROWSER_UA).build()
        return@withContext try {
            client.newCall(req).execute().use { resp ->
                val ok = resp.code in 200..399
                val latency = maxOf(1L, System.currentTimeMillis() - t0)
                val settings = getSettings()
                addLog(if (ok) "info" else "warn", "diagnostic", trimmed, if (ok) "ok" else "http_${resp.code}", "HTTP ${resp.code} (${latency}ms)")
                ConnectionDiagnosticResult(
                    url = trimmed,
                    reachable = ok,
                    httpCode = resp.code,
                    latencyMs = latency,
                    resolvedVia = "${settings.preferredDnsProvider.label} (${settings.dnsProtocol.wire.uppercase(Locale.US)})",
                    resolvedIps = addrs.mapNotNull { it.hostAddress },
                    suspectedIspBlock = !ok && resp.code in listOf(403, 451)
                )
            }
        } catch (e: Exception) {
            val msg = e.message ?: "Connection failed"
            addLog("error", "diagnostic", trimmed, "error", msg)
            ConnectionDiagnosticResult(
                url = trimmed,
                reachable = false,
                latencyMs = maxOf(1L, System.currentTimeMillis() - t0),
                resolvedIps = addrs.mapNotNull { it.hostAddress },
                suspectedIspBlock = msg.contains("reset", true) || msg.contains("timed out", true),
                error = msg
            )
        }
    }

    suspend fun runHealthSweep(): List<WebsiteHealthRecord> = withContext(Dispatchers.IO) {
        val targets = getSettings().monitoredWebsites
        targets.map { url ->
            val diag = diagnoseUrl(url)
            val rec = WebsiteHealthRecord(
                url = url,
                status = if (diag.reachable) "healthy" else "down",
                httpCode = diag.httpCode,
                latencyMs = diag.latencyMs,
                checkedAt = System.currentTimeMillis(),
                error = diag.error
            )
            healthRecords[url] = rec
            rec
        }
    }

    fun getHealthRecordsSnapshot(): List<WebsiteHealthRecord> {
        return getSettings().monitoredWebsites.map { url ->
            healthRecords[url] ?: WebsiteHealthRecord(url = url, status = "unknown")
        }
    }

    fun getLogs(): List<ConnectivityLogEntry> = logs.toList()

    fun clearLogs() {
        logs.clear()
    }

    fun addLog(level: String, category: String, target: String?, status: String, message: String) {
        val entry = ConnectivityLogEntry(
            id = System.nanoTime(),
            timestamp = System.currentTimeMillis(),
            level = level,
            category = category,
            target = target,
            status = status,
            message = message
        )
        logs.add(0, entry)
        while (logs.size > MAX_LOG_ENTRIES) {
            logs.removeAt(logs.lastIndex)
        }
    }

    @Throws(IOException::class)
    fun getText(url: String, extraHeaders: Map<String, String> = emptyMap(), timeoutMs: Int = 12_000): String {
        val safeUrl = url.trim().replace(" ", "%20")
        val http = if (timeoutMs > 0 && timeoutMs != 20_000) {
            client.newBuilder()
                .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
                .connectTimeout(minOf(timeoutMs, 12_000).toLong(), TimeUnit.MILLISECONDS)
                .build()
        } else {
            client
        }
        val rb = Request.Builder()
            .url(safeUrl)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
        extraHeaders.forEach { (k, v) ->
            val clean = sanitizeHeaderValue(v)
            if (k.isNotBlank() && clean.isNotEmpty()) rb.header(k.trim(), clean)
        }
        http.newCall(rb.build()).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("HTTP ${resp.code} for $safeUrl")
            return resp.body?.string().orEmpty()
        }
    }

    @Throws(IOException::class)
    fun postJson(url: String, jsonPayload: String, extraHeaders: Map<String, String> = emptyMap(), timeoutMs: Int = 10_000): String {
        val http = client.newBuilder().readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS).build()
        val body = jsonPayload.toRequestBody("application/json; charset=utf-8".toMediaType())
        val rb = Request.Builder()
            .url(url)
            .post(body)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/json, */*")
        extraHeaders.forEach { (k, v) ->
            val clean = sanitizeHeaderValue(v)
            if (k.isNotBlank() && clean.isNotEmpty()) rb.header(k.trim(), clean)
        }
        http.newCall(rb.build()).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("HTTP ${resp.code} for $url")
            return resp.body?.string().orEmpty()
        }
    }

    @Throws(IOException::class)
    fun executeManualRequest(
        method: String,
        url: String,
        headers: Map<String, String> = emptyMap(),
        formBody: String? = null,
        timeoutMs: Int = 9000
    ): Response {
        val safeUrl = url.trim().replace(" ", "%20")
        val http = manualClient.newBuilder()
            .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .connectTimeout(minOf(timeoutMs, 10_000).toLong(), TimeUnit.MILLISECONDS)
            .build()
        val rb = Request.Builder()
            .url(safeUrl)
            .header("User-Agent", DESKTOP_BROWSER_UA)
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,video/*,*/*;q=0.8")
            .header("Accept-Language", "en-US,en;q=0.9")
        when {
            method.equals("POST", true) -> {
                rb.post((formBody ?: "").toRequestBody("application/x-www-form-urlencoded; charset=utf-8".toMediaType()))
            }
            method.equals("HEAD", true) -> rb.head()
            else -> rb.get()
        }
        headers.forEach { (k, v) ->
            val clean = sanitizeHeaderValue(v)
            if (k.isNotBlank() && clean.isNotEmpty()) rb.header(k.trim(), clean)
        }
        return http.newCall(rb.build()).execute()
    }

    fun sanitizeHeaderValue(raw: String?): String {
        if (raw == null) return ""
        return buildString(raw.length) {
            for (c in raw) {
                if ((c.code in 0x20..0x7e) || c == '\t') append(c)
            }
        }.trim()
    }
}
