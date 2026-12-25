package com.mxstudio.player.model

import kotlinx.serialization.Serializable

@Serializable
enum class DnsProviderId(val id: String, val label: String, val dohHost: String, val dohPath: String, val bootstrapIps: List<String>) {
    CLOUDFLARE("cloudflare", "Cloudflare 1.1.1.1", "cloudflare-dns.com", "/dns-query", listOf("1.1.1.1", "1.0.0.1")),
    GOOGLE("google", "Google 8.8.8.8", "dns.google", "/dns-query", listOf("8.8.8.8", "8.8.4.4")),
    QUAD9("quad9", "Quad9 9.9.9.9", "dns.quad9.net", "/dns-query", listOf("9.9.9.9", "149.112.112.112")),
    ADGUARD("adguard", "AdGuard DNS", "dns.adguard-dns.com", "/dns-query", listOf("94.140.14.14", "94.140.15.15")),
    SYSTEM("system", "System Default DNS", "", "", emptyList())
}

@Serializable
enum class DnsProtocol(val wire: String, val label: String) {
    DOH("doh", "DNS over HTTPS (DoH)"),
    DOT("dot", "DNS over TLS (DoT)"),
    SYSTEM("system", "System DNS")
}

@Serializable
data class ConnectivitySettings(
    val masterEnabled: Boolean = true,
    val preferredDnsProvider: DnsProviderId = DnsProviderId.CLOUDFLARE,
    val dnsProtocol: DnsProtocol = DnsProtocol.DOH,
    val dnsFallbackEnabled: Boolean = true,
    val dnsFallbackProvider: DnsProviderId = DnsProviderId.GOOGLE,
    val dnsTimeoutMs: Int = 4000,
    val connectionTimeoutMs: Int = 8000,
    val retryCount: Int = 2,
    val healthMonitorEnabled: Boolean = true,
    val fallbackWebsiteUrl: String = "https://cloudflare-dns.com/",
    val monitoredWebsites: List<String> = listOf(
        "https://cloudflare-dns.com/",
        "https://dns.google/",
        "https://github.com/"
    )
)

data class DnsProviderHealth(
    val provider: DnsProviderId,
    val reachable: Boolean,
    val latencyMs: Long,
    val error: String? = null
)

data class ConnectionDiagnosticResult(
    val url: String,
    val reachable: Boolean,
    val httpCode: Int = 0,
    val latencyMs: Long = 0,
    val resolvedVia: String = "",
    val resolvedIps: List<String> = emptyList(),
    val suspectedIspBlock: Boolean = false,
    val error: String? = null
)

data class WebsiteHealthRecord(
    val url: String,
    val status: String,
    val httpCode: Int = 0,
    val latencyMs: Long = 0,
    val checkedAt: Long = 0L,
    val error: String? = null
)

data class ConnectivityLogEntry(
    val id: Long,
    val timestamp: Long,
    val level: String,
    val category: String,
    val target: String?,
    val status: String,
    val message: String
)
