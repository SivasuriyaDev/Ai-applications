package com.mxclone.player.movies

import android.content.Context
import coil.ImageLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

object MoviesNetworkClient {
    private const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    private val bootstrapClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .build()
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
                if (hostname == "127.0.0.1" || hostname.equals("localhost", ignoreCase = true)) {
                    return Dns.SYSTEM.lookup(hostname)
                }
                if (doh != null) {
                    try {
                        val resolved = doh.lookup(hostname)
                        if (resolved.isNotEmpty()) return resolved
                    } catch (_: UnknownHostException) {
                    } catch (_: Throwable) {
                    }
                }
                return Dns.SYSTEM.lookup(hostname)
            }
        }
    }

    val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(cloudflareDohDns)
            .connectionPool(ConnectionPool(8, 2, TimeUnit.MINUTES))
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(22, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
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
            coilLoader ?: ImageLoader.Builder(context.applicationContext)
                .okHttpClient(okHttpClient)
                .crossfade(true)
                .build()
                .also { coilLoader = it }
        }
    }

    suspend fun getString(
        url: String,
        headers: Map<String, String> = emptyMap()
    ): String = withContext(Dispatchers.IO) {
        val reqBuilder = Request.Builder()
            .url(url)
            .get()
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/json, */*")
        for ((k, v) in headers) {
            if (k.isNotBlank() && v.isNotBlank()) {
                reqBuilder.header(k, v)
            }
        }
        okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("HTTP ${response.code} for $url")
            }
            response.body?.string().orEmpty()
        }
    }

    suspend fun getBytes(
        url: String,
        headers: Map<String, String> = emptyMap()
    ): ByteArray = withContext(Dispatchers.IO) {
        val reqBuilder = Request.Builder()
            .url(url)
            .get()
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/x-bittorrent, application/octet-stream, */*")
        for ((k, v) in headers) {
            if (k.isNotBlank() && v.isNotBlank()) {
                reqBuilder.header(k, v)
            }
        }
        okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("HTTP ${response.code} for $url")
            }
            response.body?.bytes() ?: ByteArray(0)
        }
    }

    suspend fun postJson(url: String, jsonBody: String): String = withContext(Dispatchers.IO) {
        val body = jsonBody.toRequestBody("application/json; charset=utf-8".toMediaType())
        val req = Request.Builder()
            .url(url)
            .post(body)
            .header("User-Agent", BROWSER_UA)
            .header("Accept", "application/json")
            .build()
        okHttpClient.newCall(req).execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("HTTP ${response.code} for $url")
            }
            response.body?.string().orEmpty()
        }
    }
}
