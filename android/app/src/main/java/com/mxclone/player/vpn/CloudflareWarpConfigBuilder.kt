package com.mxclone.player.vpn

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress

data class WarpProfile(
    val deviceId: String,
    val accessToken: String,
    val privateKey: String,
    val publicKey: String,
    val peerPublicKey: String,
    val endpointIp: String,
    val endpointPort: Int,
    val addressV4: String,
    val addressV6: String?,
    val reservedBytes: List<Int>,
    val createdAtMs: Long
) {
    fun toJsonString(): String {
        return JSONObject().apply {
            put("deviceId", deviceId)
            put("accessToken", accessToken)
            put("privateKey", privateKey)
            put("publicKey", publicKey)
            put("peerPublicKey", peerPublicKey)
            put("endpointIp", endpointIp)
            put("endpointPort", endpointPort)
            put("addressV4", addressV4)
            put("addressV6", addressV6 ?: "")
            put("reservedBytes", JSONArray(reservedBytes))
            put("createdAtMs", createdAtMs)
        }.toString()
    }

    companion object {
        fun fromJsonString(raw: String?): WarpProfile? {
            if (raw.isNullOrBlank()) return null
            return try {
                val obj = JSONObject(raw)
                val privateKey = obj.optString("privateKey", "").trim()
                val publicKey = obj.optString("publicKey", "").trim()
                val peerPublicKey = obj.optString("peerPublicKey", "").trim()
                val endpointIp = obj.optString("endpointIp", "").trim()
                val endpointPort = obj.optInt("endpointPort", 2408)
                val addressV4 = obj.optString("addressV4", "").trim()
                if (privateKey.isBlank() || peerPublicKey.isBlank() || endpointIp.isBlank() || addressV4.isBlank()) {
                    return null
                }
                if (endpointPort !in 1..65535) return null
                val reservedArr = obj.optJSONArray("reservedBytes")
                val reserved = ArrayList<Int>(3)
                if (reservedArr != null) {
                    for (i in 0 until minOf(3, reservedArr.length())) {
                        reserved.add(reservedArr.optInt(i, 0).coerceIn(0, 255))
                    }
                }
                val v6 = obj.optString("addressV6", "").trim().takeIf { it.isNotBlank() }
                WarpProfile(
                    deviceId = obj.optString("deviceId", ""),
                    accessToken = obj.optString("accessToken", ""),
                    privateKey = privateKey,
                    publicKey = publicKey,
                    peerPublicKey = peerPublicKey,
                    endpointIp = endpointIp,
                    endpointPort = endpointPort,
                    addressV4 = addressV4,
                    addressV6 = v6,
                    reservedBytes = if (reserved.size == 3) reserved else listOf(0, 0, 0),
                    createdAtMs = obj.optLong("createdAtMs", 0L)
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

/**
 * Parses Cloudflare WARP client registration responses and builds per-app scoped
 * sing-box/libbox WireGuard configurations restricted strictly to this application.
 */
object CloudflareWarpConfigBuilder {

    const val DEFAULT_ENDPOINT_IP = "162.159.192.1"
    const val DEFAULT_ENDPOINT_PORT = 2408

    val FALLBACK_ENDPOINTS: List<Pair<String, Int>> = listOf(
        "162.159.192.1" to 2408,
        "162.159.193.1" to 2408,
        "162.159.192.1" to 500,
        "162.159.193.1" to 4500,
        "162.159.192.2" to 1701
    )

    fun parseRegistrationResponse(responseJson: String, keyPair: WarpKeyPair): WarpProfile? {
        if (responseJson.isBlank()) return null
        return try {
            val root = JSONObject(responseJson)
            val deviceId = root.optString("id", "").trim()
            val token = root.optString("token", "").trim()
            val clientIdB64 = root.optString("client_id", "").trim()
            val reserved = decodeReservedClientId(clientIdB64)

            val config = root.optJSONObject("config") ?: return null
            val iface = config.optJSONObject("interface") ?: return null
            val addresses = iface.optJSONObject("addresses") ?: return null
            val rawV4 = addresses.optString("v4", "").substringBefore('/').trim()
            val v4 = rawV4.takeIf { isValidIpv4Literal(it) } ?: "172.16.0.2"
            val rawV6 = addresses.optString("v6", "").substringBefore('/').trim()
            val v6 = rawV6.takeIf { isValidIpv6Literal(it) }

            val peers = config.optJSONArray("peers") ?: return null
            if (peers.length() == 0) return null
            val peer = peers.optJSONObject(0) ?: return null
            val peerPublicKey = peer.optString("public_key", "").trim()
            if (peerPublicKey.length < 32) return null

            val endpointObj = peer.optJSONObject("endpoint")
            val rawEndpointV4 = endpointObj?.optString("v4", "")?.trim().orEmpty()
            val rawEndpointHost = endpointObj?.optString("host", "")?.trim().orEmpty()

            val (endpointIp, endpointPort) = extractEndpointHostAndPort(rawEndpointV4, rawEndpointHost)

            WarpProfile(
                deviceId = deviceId,
                accessToken = token,
                privateKey = keyPair.privateKeyBase64,
                publicKey = keyPair.publicKeyBase64,
                peerPublicKey = peerPublicKey,
                endpointIp = endpointIp,
                endpointPort = endpointPort,
                addressV4 = v4,
                addressV6 = v6,
                reservedBytes = reserved,
                createdAtMs = System.currentTimeMillis()
            )
        } catch (_: Exception) {
            null
        }
    }

    fun decodeReservedClientId(clientIdB64: String): List<Int> {
        if (clientIdB64.isBlank()) return listOf(0, 0, 0)
        return try {
            val bytes = Base64.decode(clientIdB64, Base64.DEFAULT)
            if (bytes.size >= 3) {
                listOf(
                    bytes[0].toInt() and 0xFF,
                    bytes[1].toInt() and 0xFF,
                    bytes[2].toInt() and 0xFF
                )
            } else {
                listOf(0, 0, 0)
            }
        } catch (_: Exception) {
            listOf(0, 0, 0)
        }
    }

    fun extractEndpointHostAndPort(rawV4: String, rawHost: String): Pair<String, Int> {
        val candidateIp = rawV4.substringBefore(':').trim()
        val ip = if (isValidPublicIpv4Literal(candidateIp)) candidateIp else DEFAULT_ENDPOINT_IP

        val v4Port = rawV4.substringAfter(':', "").toIntOrNull()
        val hostPort = rawHost.substringAfterLast(':', "").toIntOrNull()
        val port = when {
            v4Port != null && v4Port in 1..65535 -> v4Port
            hostPort != null && hostPort in 1..65535 -> hostPort
            else -> DEFAULT_ENDPOINT_PORT
        }
        return ip to port
    }

    fun buildSingBoxConfigJson(
        profile: WarpProfile,
        appPackageName: String,
        endpointIpOverride: String? = null,
        endpointPortOverride: Int? = null
    ): String {
        val targetIp = endpointIpOverride?.takeIf { isValidPublicIpv4Literal(it) } ?: profile.endpointIp
        val targetPort = endpointPortOverride?.takeIf { it in 1..65535 } ?: profile.endpointPort
        val hasV6 = !profile.addressV6.isNullOrBlank() && isValidIpv6Literal(profile.addressV6)

        val wgAddresses = JSONArray().apply {
            put("${profile.addressV4}/32")
            if (hasV6) put("${profile.addressV6}/128")
        }

        val allowedIps = JSONArray().apply {
            put("0.0.0.0/0")
            if (hasV6) put("::/0")
        }

        val reservedJson = JSONArray().apply {
            val bytes = if (profile.reservedBytes.size == 3) profile.reservedBytes else listOf(0, 0, 0)
            for (b in bytes) put(b.coerceIn(0, 255))
        }

        val peerObj = JSONObject().apply {
            put("address", targetIp)
            put("port", targetPort)
            put("public_key", profile.peerPublicKey)
            put("allowed_ips", allowedIps)
            put("persistent_keepalive_interval", 25)
            put("reserved", reservedJson)
        }

        val wireguardEndpoint = JSONObject().apply {
            put("type", "wireguard")
            put("tag", "warp-out")
            put("system", false)
            put("mtu", 1280)
            put("address", wgAddresses)
            put("private_key", profile.privateKey)
            put("peers", JSONArray().put(peerObj))
        }

        val tunAddresses = JSONArray().apply {
            put("172.19.0.1/30")
            if (hasV6) put("fdfe:dcba:9876::1/126")
        }

        val tunInbound = JSONObject().apply {
            put("type", "tun")
            put("tag", "tun-in")
            put("interface_name", "tun0")
            put("address", tunAddresses)
            put("mtu", 1280)
            put("auto_route", true)
            put("strict_route", false)
            put("stack", "gvisor")
            put("include_package", JSONArray().put(appPackageName))
        }

        val dnsServer = JSONObject().apply {
            put("tag", "cf-dns")
            put("type", "udp")
            put("server", "1.1.1.1")
            put("server_port", 53)
            put("detour", "warp-out")
        }

        val dnsConfig = JSONObject().apply {
            put("servers", JSONArray().put(dnsServer))
            put("final", "cf-dns")
            put("strategy", if (hasV6) "prefer_ipv4" else "ipv4_only")
            put("independent_cache", true)
        }

        val routeRules = JSONArray().apply {
            put(JSONObject().apply { put("action", "sniff") })
            put(JSONObject().apply {
                put("protocol", "dns")
                put("action", "hijack-dns")
            })
        }

        val routeConfig = JSONObject().apply {
            put("rules", routeRules)
            put("final", "warp-out")
            put("auto_detect_interface", true)
            put("default_domain_resolver", "cf-dns")
        }

        return JSONObject().apply {
            put("log", JSONObject().apply {
                put("level", "warn")
                put("timestamp", false)
            })
            put("dns", dnsConfig)
            put("endpoints", JSONArray().put(wireguardEndpoint))
            put("inbounds", JSONArray().put(tunInbound))
            put("outbounds", JSONArray().put(JSONObject().apply {
                put("type", "direct")
                put("tag", "direct")
            }))
            put("route", routeConfig)
        }.toString()
    }

    private fun isValidIpv4Literal(ip: String): Boolean {
        if (!ip.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}$"))) return false
        return try {
            InetAddress.getByName(ip) is Inet4Address
        } catch (_: Exception) {
            false
        }
    }

    private fun isValidPublicIpv4Literal(ip: String): Boolean {
        if (!isValidIpv4Literal(ip)) return false
        return try {
            val addr = InetAddress.getByName(ip)
            !addr.isAnyLocalAddress &&
                !addr.isLoopbackAddress &&
                !addr.isLinkLocalAddress &&
                !addr.isSiteLocalAddress &&
                !addr.isMulticastAddress
        } catch (_: Exception) {
            false
        }
    }

    private fun isValidIpv6Literal(ip: String): Boolean {
        if (!ip.contains(':')) return false
        return try {
            InetAddress.getByName(ip) is Inet6Address
        } catch (_: Exception) {
            false
        }
    }
}
