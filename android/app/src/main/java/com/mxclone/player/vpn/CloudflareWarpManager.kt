package com.mxclone.player.vpn

import android.content.Context
import android.content.Intent
import android.net.VpnService
import androidx.core.content.ContextCompat
import com.mxclone.player.data.AppPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class WarpVpnState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED,
    PERMISSION_REQUIRED,
    ERROR
}

data class WarpVpnStatus(
    val state: WarpVpnState = WarpVpnState.DISCONNECTED,
    val endpointLabel: String = "1.1.1.1 WARP",
    val lastError: String? = null,
    val connectedSinceMs: Long = 0L
)

/**
 * Coordinates the built-in per-app Cloudflare 1.1.1.1 WARP VPN lifecycle across activities.
 */
object CloudflareWarpManager {

    private val _status = MutableStateFlow(WarpVpnStatus())
    val status: StateFlow<WarpVpnStatus> = _status.asStateFlow()

    @Volatile
    var isConnected: Boolean = false
        private set

    fun prepareIntent(context: Context): Intent? {
        return runCatching { VpnService.prepare(context.applicationContext) }.getOrNull()
    }

    fun isPermissionGranted(context: Context): Boolean {
        return prepareIntent(context) == null
    }

    fun ensureStarted(context: Context): Boolean {
        val appCtx = context.applicationContext
        if (!AppPreferences.isCloudflareVpnEnabled(appCtx)) {
            updateState(WarpVpnState.DISCONNECTED, lastError = null)
            return false
        }
        val consent = prepareIntent(appCtx)
        if (consent != null) {
            updateState(
                WarpVpnState.PERMISSION_REQUIRED,
                lastError = "Tap to allow built-in Cloudflare 1.1.1.1 VPN (this app only)"
            )
            return false
        }
        val current = _status.value.state
        if (current == WarpVpnState.CONNECTED || current == WarpVpnState.CONNECTING) {
            return true
        }
        return startServiceCommand(appCtx, CloudflareWarpVpnService.ACTION_CONNECT)
    }

    fun reconnect(context: Context): Boolean {
        val appCtx = context.applicationContext
        AppPreferences.setCloudflareVpnEnabled(appCtx, true)
        val consent = prepareIntent(appCtx)
        if (consent != null) {
            updateState(
                WarpVpnState.PERMISSION_REQUIRED,
                lastError = "System VPN permission needed once to activate Cloudflare 1.1.1.1 inside app"
            )
            return false
        }
        return startServiceCommand(appCtx, CloudflareWarpVpnService.ACTION_RECONNECT)
    }

    fun disconnect(context: Context, disablePreference: Boolean = false) {
        val appCtx = context.applicationContext
        if (disablePreference) {
            AppPreferences.setCloudflareVpnEnabled(appCtx, false)
        }
        if (isConnected || _status.value.state == WarpVpnState.CONNECTING) {
            runCatching {
                val intent = Intent(appCtx, CloudflareWarpVpnService::class.java).apply {
                    action = CloudflareWarpVpnService.ACTION_DISCONNECT
                }
                appCtx.startService(intent)
            }
        }
        updateState(WarpVpnState.DISCONNECTED, lastError = null)
    }

    internal fun updateState(
        state: WarpVpnState,
        endpointLabel: String = _status.value.endpointLabel,
        lastError: String? = null
    ) {
        isConnected = (state == WarpVpnState.CONNECTED)
        val since = if (state == WarpVpnState.CONNECTED) {
            _status.value.connectedSinceMs.takeIf { it > 0L } ?: System.currentTimeMillis()
        } else {
            0L
        }
        _status.value = WarpVpnStatus(
            state = state,
            endpointLabel = endpointLabel,
            lastError = lastError,
            connectedSinceMs = since
        )
    }

    private fun startServiceCommand(context: Context, actionName: String): Boolean {
        updateState(WarpVpnState.CONNECTING, lastError = null)
        return runCatching {
            val intent = Intent(context, CloudflareWarpVpnService::class.java).apply {
                action = actionName
            }
            ContextCompat.startForegroundService(context, intent)
            true
        }.getOrElse { err ->
            updateState(WarpVpnState.ERROR, lastError = err.message ?: "Failed to start WARP service")
            false
        }
    }
}
