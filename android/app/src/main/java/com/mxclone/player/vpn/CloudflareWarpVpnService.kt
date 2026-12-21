package com.mxclone.player.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.IpPrefix
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Process
import androidx.core.app.NotificationCompat
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.ui.MainActivity
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.ConnectionOwner
import io.nekohasekai.libbox.InterfaceUpdateListener
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LocalDNSTransport
import io.nekohasekai.libbox.NetworkInterfaceIterator
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.PlatformInterface
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.StringIterator
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import io.nekohasekai.libbox.WIFIState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean
import io.nekohasekai.libbox.ExchangeContext as LibExchangeContext
import io.nekohasekai.libbox.NetworkInterface as LibNetworkInterface
import io.nekohasekai.libbox.Notification as LibNotification

/**
 * Built-in Android VpnService powered by libbox WireGuard for Cloudflare 1.1.1.1 WARP.
 * Uses VpnService.Builder.addAllowedApplication(packageName) so ONLY this app uses the VPN.
 */
class CloudflareWarpVpnService : VpnService(), PlatformInterface, CommandServerHandler {

    companion object {
        const val ACTION_CONNECT = "com.mxclone.player.vpn.ACTION_CONNECT"
        const val ACTION_RECONNECT = "com.mxclone.player.vpn.ACTION_RECONNECT"
        const val ACTION_DISCONNECT = "com.mxclone.player.vpn.ACTION_DISCONNECT"

        private const val CHANNEL_ID = "mx_cloudflare_warp_vpn"
        private const val NOTIFICATION_ID = 2048
        private val libboxInitialized = AtomicBoolean(false)
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var connectJob: Job? = null
    private var commandServer: CommandServer? = null
    private var tunInterface: ParcelFileDescriptor? = null
    private var defaultNetworkCallback: ConnectivityManager.NetworkCallback? = null
    private var activeEndpointIndex: Int = 0
    private var stoppedExplicitly: Boolean = false

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
        startForegroundSafe("Connecting Cloudflare 1.1.1.1 (App-Only)...")
        initLibboxOnce()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForegroundSafe("Cloudflare 1.1.1.1 WARP · App-Only")

        when (intent?.action) {
            ACTION_DISCONNECT -> {
                stoppedExplicitly = true
                stopTunnelAndSelf()
                return START_NOT_STICKY
            }

            ACTION_RECONNECT -> {
                stoppedExplicitly = false
                if (!AppPreferences.isCloudflareVpnEnabled(this)) {
                    stopTunnelAndSelf()
                    return START_NOT_STICKY
                }
                activeEndpointIndex = (activeEndpointIndex + 1) %
                    CloudflareWarpConfigBuilder.FALLBACK_ENDPOINTS.size
                launchTunnelConnect(forceRefreshProfile = false)
                return START_STICKY
            }

            else -> {
                stoppedExplicitly = false
                if (!AppPreferences.isCloudflareVpnEnabled(this)) {
                    stopTunnelAndSelf()
                    return START_NOT_STICKY
                }
                launchTunnelConnect(forceRefreshProfile = false)
                return START_STICKY
            }
        }
    }

    override fun onRevoke() {
        stoppedExplicitly = true
        CloudflareWarpManager.updateState(
            WarpVpnState.PERMISSION_REQUIRED,
            lastError = "VPN access revoked by system"
        )
        stopTunnelAndSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        connectJob?.cancel()
        closeTunnelResources()
        serviceScope.cancel()
        if (!stoppedExplicitly && AppPreferences.isCloudflareVpnEnabled(this)) {
            CloudflareWarpManager.updateState(WarpVpnState.DISCONNECTED, lastError = null)
        }
        super.onDestroy()
    }

    private fun initLibboxOnce() {
        if (libboxInitialized.compareAndSet(false, true)) {
            runCatching {
                val base = filesDir.absolutePath
                val work = File(filesDir, "singbox").apply { mkdirs() }.absolutePath
                val temp = File(cacheDir, "singbox").apply { mkdirs() }.absolutePath
                val options = SetupOptions().apply {
                    basePath = base
                    workingPath = work
                    tempPath = temp
                    fixAndroidStack = true
                    debug = false
                }
                Libbox.setup(options)
                Libbox.setMemoryLimit(true)
            }.onFailure {
                libboxInitialized.set(false)
            }
        }
    }

    private fun launchTunnelConnect(forceRefreshProfile: Boolean) {
        connectJob?.cancel()
        connectJob = serviceScope.launch {
            CloudflareWarpManager.updateState(WarpVpnState.CONNECTING, lastError = null)
            var attempt = 0
            while (isActive && !stoppedExplicitly && AppPreferences.isCloudflareVpnEnabled(this@CloudflareWarpVpnService)) {
                val consent = runCatching { prepare(this@CloudflareWarpVpnService) }.getOrNull()
                if (consent != null) {
                    CloudflareWarpManager.updateState(
                        WarpVpnState.PERMISSION_REQUIRED,
                        lastError = "Grant VPN permission once to enable built-in Cloudflare 1.1.1.1"
                    )
                    stopTunnelAndSelf()
                    return@launch
                }

                val profile = CloudflareWarpRegistrar.registerOrLoadProfile(
                    this@CloudflareWarpVpnService,
                    forceRefresh = forceRefreshProfile && attempt == 0
                )
                if (profile == null) {
                    CloudflareWarpManager.updateState(
                        WarpVpnState.CONNECTING,
                        lastError = "Waiting for network to initialize Cloudflare WARP..."
                    )
                    delay(minOf(15_000L, 2_500L + attempt * 2_000L))
                    attempt++
                    continue
                }

                val fallbackPair = if (attempt == 0) {
                    profile.endpointIp to profile.endpointPort
                } else {
                    CloudflareWarpConfigBuilder.FALLBACK_ENDPOINTS[
                        (activeEndpointIndex + attempt) % CloudflareWarpConfigBuilder.FALLBACK_ENDPOINTS.size
                    ]
                }

                val configJson = CloudflareWarpConfigBuilder.buildSingBoxConfigJson(
                    profile = profile,
                    appPackageName = applicationContext.packageName,
                    endpointIpOverride = fallbackPair.first,
                    endpointPortOverride = fallbackPair.second
                )

                val startResult = runCatching {
                    initLibboxOnce()
                    startOrReloadLibbox(configJson)
                }

                if (startResult.isSuccess) {
                    val label = "1.1.1.1 WARP · ${fallbackPair.first}:${fallbackPair.second}"
                    CloudflareWarpManager.updateState(
                        WarpVpnState.CONNECTED,
                        endpointLabel = label,
                        lastError = null
                    )
                    startForegroundSafe("$label (App-Only)")
                    return@launch
                }

                val errMsg = startResult.exceptionOrNull()?.message ?: "WARP tunnel startup failed"
                CloudflareWarpManager.updateState(
                    WarpVpnState.ERROR,
                    lastError = errMsg
                )
                delay(minOf(20_000L, 3_000L + attempt * 3_000L))
                attempt++
            }
        }
    }

    @Synchronized
    private fun startOrReloadLibbox(configJson: String) {
        Libbox.checkConfig(configJson)
        var server = commandServer
        if (server == null) {
            server = Libbox.newCommandServer(this, this)
            runCatching { server.start() }.recoverCatching { server.startWithTemporaryPort() }.getOrThrow()
            commandServer = server
        }
        val overrideOptions = OverrideOptions().apply {
            includePackage = listToStringIterator(listOf(applicationContext.packageName))
        }
        server.startOrReloadService(configJson, overrideOptions)
    }

    @Synchronized
    private fun closeTunnelResources() {
        unregisterDefaultCallbackSafe()
        runCatching { commandServer?.closeService() }
        runCatching { commandServer?.close() }
        commandServer = null
        closeTunFdSafe()
    }

    private fun closeTunFdSafe() {
        runCatching { tunInterface?.close() }
        tunInterface = null
    }

    private fun stopTunnelAndSelf() {
        connectJob?.cancel()
        closeTunnelResources()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        }
        stopSelf()
    }

    // ---- CommandServerHandler implementation ----

    override fun getSystemProxyStatus(): SystemProxyStatus {
        return SystemProxyStatus().apply {
            available = false
            enabled = false
        }
    }

    override fun serviceReload() {
        if (!stoppedExplicitly && AppPreferences.isCloudflareVpnEnabled(this)) {
            launchTunnelConnect(forceRefreshProfile = false)
        }
    }

    override fun serviceStop() {
        stoppedExplicitly = true
        CloudflareWarpManager.updateState(WarpVpnState.DISCONNECTED, lastError = null)
        stopTunnelAndSelf()
    }

    override fun setSystemProxyEnabled(isEnabled: Boolean) {
        // Not used on per-app VpnService
    }

    override fun writeDebugMessage(message: String?) {
        // No debug telemetry logging
    }

    // ---- PlatformInterface implementation (exact libbox 2.1.6 signatures) ----

    override fun autoDetectInterfaceControl(fd: Int) {
        protect(fd)
    }

    override fun clearDNSCache() {
        // Managed internally by sing-box independent_cache
    }

    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListener?) {
        unregisterDefaultCallbackSafe()
    }

    override fun findConnectionOwner(
        ipProtocol: Int,
        sourceAddress: String?,
        sourcePort: Int,
        destinationAddress: String?,
        destinationPort: Int
    ): ConnectionOwner {
        return ConnectionOwner().apply {
            userId = Process.myUid()
            androidPackageName = applicationContext.packageName
        }
    }

    override fun getInterfaces(): NetworkInterfaceIterator {
        val list = ArrayList<LibNetworkInterface>()
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        try {
            val netIfaces = java.net.NetworkInterface.getNetworkInterfaces()
            while (netIfaces != null && netIfaces.hasMoreElements()) {
                val iface = netIfaces.nextElement()
                if (iface.isLoopback || !iface.isUp) continue
                val ifName = iface.name.orEmpty()
                if (ifName.startsWith("tun", ignoreCase = true)) continue

                val addrs = ArrayList<String>()
                val ifaceAddrs = iface.interfaceAddresses
                for (ia in ifaceAddrs) {
                    val hostAddr = ia.address?.hostAddress?.substringBefore('%') ?: continue
                    addrs.add("$hostAddr/${ia.networkPrefixLength}")
                }
                if (addrs.isEmpty()) continue

                val mappedType = detectInterfaceType(cm, ifName)
                val libIface = LibNetworkInterface().apply {
                    index = try { iface.index } catch (_: Exception) { 0 }
                    mtu = try { iface.mtu } catch (_: Exception) { 1500 }
                    name = ifName
                    addresses = listToStringIterator(addrs)
                    flags = 1
                    type = mappedType
                    metered = mappedType == Libbox.InterfaceTypeCellular
                }
                list.add(libIface)
            }
        } catch (_: Exception) {
        }
        return object : NetworkInterfaceIterator {
            private var pos = 0
            override fun hasNext(): Boolean = pos < list.size
            override fun next(): LibNetworkInterface = list[pos++]
        }
    }

    override fun includeAllNetworks(): Boolean = false

    override fun localDNSTransport(): LocalDNSTransport {
        return object : LocalDNSTransport {
            override fun raw(): Boolean = false
            override fun exchange(ctx: LibExchangeContext?, message: ByteArray?) {
                ctx?.errnoCode(1)
            }

            override fun lookup(ctx: LibExchangeContext?, network: String?, domain: String?) {
                if (domain.isNullOrBlank()) {
                    ctx?.errnoCode(1)
                    return
                }
                runCatching {
                    val addrs = InetAddress.getAllByName(domain)
                        .mapNotNull { it.hostAddress?.takeIf { h -> h.isNotBlank() } }
                        .joinToString("\n")
                    if (addrs.isBlank()) {
                        ctx?.errnoCode(2)
                    } else {
                        ctx?.success(addrs)
                    }
                }.onFailure {
                    ctx?.errnoCode(2)
                }
            }
        }
    }

    override fun openTun(options: TunOptions?): Int {
        val opts = options ?: throw IllegalStateException("TunOptions is null")
        val builder = Builder()
            .setSession("Cloudflare 1.1.1.1 WARP (App-Only)")

        val mtu = opts.mtu.takeIf { it in 576..9000 } ?: 1280
        builder.setMtu(mtu)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setMetered(false)
        }

        val v4Addrs = opts.inet4Address
        while (v4Addrs.hasNext()) {
            val prefix = v4Addrs.next()
            builder.addAddress(prefix.address(), prefix.prefix())
        }

        val v6Addrs = opts.inet6Address
        while (v6Addrs.hasNext()) {
            val prefix = v6Addrs.next()
            builder.addAddress(prefix.address(), prefix.prefix())
        }

        if (opts.autoRoute) {
            var addedAnyV4Route = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val v4Routes = opts.inet4RouteAddress
                while (v4Routes.hasNext()) {
                    val prefix = v4Routes.next()
                    builder.addRoute(prefix.address(), prefix.prefix())
                    addedAnyV4Route = true
                }
                val v4Excludes = opts.inet4RouteExcludeAddress
                while (v4Excludes.hasNext()) {
                    val prefix = v4Excludes.next()
                    runCatching {
                        builder.excludeRoute(
                            IpPrefix(InetAddress.getByName(prefix.address()), prefix.prefix())
                        )
                    }
                }

                val v6Routes = opts.inet6RouteAddress
                while (v6Routes.hasNext()) {
                    val prefix = v6Routes.next()
                    builder.addRoute(prefix.address(), prefix.prefix())
                }
                val v6Excludes = opts.inet6RouteExcludeAddress
                while (v6Excludes.hasNext()) {
                    val prefix = v6Excludes.next()
                    runCatching {
                        builder.excludeRoute(
                            IpPrefix(InetAddress.getByName(prefix.address()), prefix.prefix())
                        )
                    }
                }
            } else {
                val v4Ranges = opts.inet4RouteRange
                while (v4Ranges.hasNext()) {
                    val prefix = v4Ranges.next()
                    builder.addRoute(prefix.address(), prefix.prefix())
                    addedAnyV4Route = true
                }
                val v6Ranges = opts.inet6RouteRange
                while (v6Ranges.hasNext()) {
                    val prefix = v6Ranges.next()
                    builder.addRoute(prefix.address(), prefix.prefix())
                }
            }
            if (!addedAnyV4Route) {
                builder.addRoute("0.0.0.0", 0)
            }

            val dnsServer = opts.dnsServerAddress?.value?.trim()?.takeIf { it.isNotBlank() } ?: "1.1.1.1"
            runCatching { builder.addDnsServer(dnsServer) }
            if (dnsServer != "1.0.0.1") {
                runCatching { builder.addDnsServer("1.0.0.1") }
            }
        } else {
            builder.addRoute("0.0.0.0", 0)
            runCatching { builder.addDnsServer("1.1.1.1") }
        }

        // Strict per-app split tunnel: ONLY this app routes through built-in Cloudflare WARP.
        try {
            builder.addAllowedApplication(applicationContext.packageName)
        } catch (_: PackageManager.NameNotFoundException) {
        }

        closeTunFdSafe()
        val pfd = builder.establish()
            ?: throw IllegalStateException("VpnService.Builder.establish() returned null")
        tunInterface = pfd
        return pfd.fd
    }

    override fun readWIFIState(): WIFIState? = null

    override fun sendNotification(notification: LibNotification?) {
        // Managed by our own foreground notification
    }

    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListener?) {
        unregisterDefaultCallbackSafe()
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                notifyUnderlyingNetwork(cm, network, listener)
            }

            override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                notifyUnderlyingNetwork(cm, network, listener, linkProperties)
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                if (!networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                    notifyUnderlyingNetwork(cm, network, listener)
                }
            }
        }
        defaultNetworkCallback = callback
        runCatching {
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(request, callback)
        }
        emitInitialUnderlyingNetwork(cm, listener)
    }

    override fun systemCertificates(): StringIterator? = null

    override fun underNetworkExtension(): Boolean = false

    override fun usePlatformAutoDetectInterfaceControl(): Boolean = true

    override fun useProcFS(): Boolean = false

    // ---- Helpers ----

    private fun unregisterDefaultCallbackSafe() {
        val cb = defaultNetworkCallback ?: return
        defaultNetworkCallback = null
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(cb) }
    }

    private fun emitInitialUnderlyingNetwork(
        cm: ConnectivityManager,
        listener: InterfaceUpdateListener?
    ) {
        if (listener == null) return
        @Suppress("DEPRECATION")
        val networks = cm.allNetworks
        for (net in networks) {
            val caps = cm.getNetworkCapabilities(net) ?: continue
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) continue
            notifyUnderlyingNetwork(cm, net, listener)
            return
        }
    }

    private fun notifyUnderlyingNetwork(
        cm: ConnectivityManager,
        network: Network,
        listener: InterfaceUpdateListener?,
        knownLinkProps: LinkProperties? = null
    ) {
        if (listener == null) return
        val caps = cm.getNetworkCapabilities(network) ?: return
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return
        val lp = knownLinkProps ?: cm.getLinkProperties(network) ?: return
        val ifName = lp.interfaceName ?: return
        if (ifName.startsWith("tun", ignoreCase = true)) return
        val ifIndex = runCatching {
            java.net.NetworkInterface.getByName(ifName)?.index ?: 0
        }.getOrDefault(0)
        val isExpensive = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        val isConstrained = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            false
        } else {
            false
        }
        runCatching {
            listener.updateDefaultInterface(ifName, ifIndex, isExpensive, isConstrained)
        }
    }

    private fun detectInterfaceType(cm: ConnectivityManager?, ifName: String): Int {
        if (cm != null) {
            @Suppress("DEPRECATION")
            for (net in cm.allNetworks) {
                val lp = cm.getLinkProperties(net) ?: continue
                if (lp.interfaceName != ifName) continue
                val caps = cm.getNetworkCapabilities(net) ?: continue
                return when {
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> Libbox.InterfaceTypeWIFI
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> Libbox.InterfaceTypeCellular
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> Libbox.InterfaceTypeEthernet
                    else -> Libbox.InterfaceTypeOther
                }
            }
        }
        return when {
            ifName.startsWith("wlan") -> Libbox.InterfaceTypeWIFI
            ifName.startsWith("rmnet") || ifName.startsWith("ccmni") -> Libbox.InterfaceTypeCellular
            ifName.startsWith("eth") -> Libbox.InterfaceTypeEthernet
            else -> Libbox.InterfaceTypeOther
        }
    }

    private fun listToStringIterator(values: List<String>): StringIterator {
        return object : StringIterator {
            private var index = 0
            override fun hasNext(): Boolean = index < values.size
            override fun len(): Int = values.size
            override fun next(): String = values[index++]
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Cloudflare 1.1.1.1 App-Only VPN",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Keeps Cloudflare 1.1.1.1 WARP active strictly for MX Studio app traffic."
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = Intent(this, CloudflareWarpVpnService::class.java).apply {
            action = ACTION_DISCONNECT
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_lock)
            .setContentTitle("Cloudflare 1.1.1.1 WARP · Always On")
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openPending)
            .addAction(R.drawable.ic_close, "Disconnect", stopPending)
            .build()
    }

    private fun startForegroundSafe(statusText: String) {
        val notification = buildNotification(statusText)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }
}
