package com.mxclone.player.vpn

import android.content.Context
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.movies.MoviesNetworkClient
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * Registers or loads a persistent per-device Cloudflare WARP WireGuard profile.
 * Uses Multi-DoH client from MoviesNetworkClient so ISP DNS tampering cannot block WARP setup.
 */
object CloudflareWarpRegistrar {

    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()

    private data class RegEndpoint(
        val url: String,
        val clientVersion: String,
        val userAgent: String,
        val model: String
    )

    private val REG_ENDPOINTS = listOf(
        RegEndpoint(
            url = "https://api.cloudflareclient.com/v0a2158/reg",
            clientVersion = "a-6.10-2158",
            userAgent = "okhttp/3.12.1",
            model = "Android"
        ),
        RegEndpoint(
            url = "https://api.cloudflareclient.com/v0i1909051800/reg",
            clientVersion = "a-6.3-2104041940.1",
            userAgent = "",
            model = "Custom"
        )
    )

    @Synchronized
    fun getCachedProfile(context: Context): WarpProfile? {
        return WarpProfile.fromJsonString(AppPreferences.getCloudflareWarpProfileJson(context))
    }

    fun registerOrLoadProfile(context: Context, forceRefresh: Boolean = false): WarpProfile? {
        val appCtx = context.applicationContext
        MoviesNetworkClient.init(appCtx)

        if (!forceRefresh) {
            val cached = getCachedProfile(appCtx)
            if (cached != null) return cached
        }

        val keyPair = WarpCrypto.generateKeyPair()
        val tosTimestamp = utcIsoTimestamp()
        val serial = UUID.randomUUID().toString()

        for (ep in REG_ENDPOINTS) {
            val bodyJson = JSONObject().apply {
                put("key", keyPair.publicKeyBase64)
                put("install_id", "")
                put("fcm_token", "")
                put("tos", tosTimestamp)
                put("model", ep.model)
                put("serial_number", serial)
                put("locale", "en_US")
            }.toString()

            val request = Request.Builder()
                .url(ep.url)
                .post(bodyJson.toRequestBody(JSON_MEDIA))
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .header("CF-Client-Version", ep.clientVersion)
                .header("User-Agent", ep.userAgent)
                .build()

            val responseBody = runCatching {
                MoviesNetworkClient.okHttpClient.newCall(request).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    resp.body?.string()
                }
            }.getOrNull()

            if (!responseBody.isNullOrBlank()) {
                val parsed = CloudflareWarpConfigBuilder.parseRegistrationResponse(responseBody, keyPair)
                if (parsed != null) {
                    AppPreferences.setCloudflareWarpProfileJson(appCtx, parsed.toJsonString())
                    return parsed
                }
            }
        }

        return getCachedProfile(appCtx)
    }

    private fun utcIsoTimestamp(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date())
    }
}
