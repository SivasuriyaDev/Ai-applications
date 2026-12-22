package com.mxstudio.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.media.MediaMetadata
import android.media.audiofx.LoudnessEnhancer
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.media3.common.AudioAttributes as Media3AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.mxstudio.app.backend.NetClient
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * Dual-mode Android Foreground MediaPlayback Service powered by:
 * 1) Native Media3 ExoPlayer + NextLib FFmpeg decoder (smooth background/lock-screen audio
 *    with zero WebView throttling, WakeLock/WifiLock via C.WAKE_MODE_NETWORK, audio focus,
 *    and becoming-noisy unplug pause).
 * 2) Platform MediaSession + Notification.MediaStyle (zero extra Gradle dependencies,
 *    minSdk 23 -> targetSdk 35) for notification shade & lock screen controls.
 *
 * Uses in-memory payload handoff instead of Intent extras to prevent TransactionTooLargeException
 * when tracks carry large embedded album art.
 */
class MediaPlaybackService : Service() {

    companion object {
        const val CHANNEL_ID = "mxstudio_media_playback"
        const val NOTIFICATION_ID = 4102

        const val ACTION_PLAY_NATIVE = "com.mxstudio.app.action.MEDIA_PLAY_NATIVE"
        const val ACTION_UPDATE = "com.mxstudio.app.action.MEDIA_UPDATE"
        const val ACTION_CONTROL = "com.mxstudio.app.action.MEDIA_CONTROL"
        const val ACTION_CLEAR = "com.mxstudio.app.action.MEDIA_CLEAR"

        const val ACTION_BR_PLAY_PAUSE = "com.mxstudio.app.br.MEDIA_PLAY_PAUSE"
        const val ACTION_BR_PREV = "com.mxstudio.app.br.MEDIA_PREV"
        const val ACTION_BR_NEXT = "com.mxstudio.app.br.MEDIA_NEXT"
        const val ACTION_BR_STOP = "com.mxstudio.app.br.MEDIA_STOP"

        @Volatile
        var isServiceRunning: Boolean = false

        @Volatile
        private var latestPayloadJson: String? = null

        @Volatile
        private var pendingControlAction: String? = null

        @Volatile
        private var pendingControlValue: Double = 0.0

        @Volatile
        var actionHandler: ((action: String, seekSec: Double?) -> Unit)? = null

        @Volatile
        var stateHandler: ((stateJson: String) -> Unit)? = null

        private val companionHandler = Handler(Looper.getMainLooper())
        private var pendingStopRunnable: Runnable? = null

        private fun cancelPendingStop() {
            pendingStopRunnable?.let { companionHandler.removeCallbacks(it) }
            pendingStopRunnable = null
        }

        private fun dispatchStart(context: Context, action: String, useForeground: Boolean) {
            val intent = Intent(context, MediaPlaybackService::class.java).apply {
                this.action = action
            }
            try {
                if (useForeground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Throwable) {
                runCatching { context.startService(intent) }
            }
        }

        fun playNative(context: Context, payloadJson: String) {
            cancelPendingStop()
            latestPayloadJson = payloadJson
            dispatchStart(context, ACTION_PLAY_NATIVE, useForeground = true)
        }

        fun updateMirror(context: Context, payloadJson: String, isPlaying: Boolean) {
            if (!isPlaying && !isServiceRunning) return
            if (isPlaying) cancelPendingStop()
            latestPayloadJson = payloadJson
            dispatchStart(context, ACTION_UPDATE, useForeground = isPlaying)
        }

        fun control(context: Context, action: String, value: Double) {
            if (!isServiceRunning) return
            pendingControlAction = action
            pendingControlValue = value
            dispatchStart(context, ACTION_CONTROL, useForeground = false)
        }

        fun scheduleStop(context: Context, delayMs: Long = 650L) {
            if (!isServiceRunning) return
            cancelPendingStop()
            if (delayMs <= 0L) {
                runCatching {
                    context.stopService(Intent(context, MediaPlaybackService::class.java))
                }
                return
            }
            val appCtx = context.applicationContext
            val r = Runnable {
                pendingStopRunnable = null
                runCatching {
                    appCtx.stopService(Intent(appCtx, MediaPlaybackService::class.java))
                }
            }
            pendingStopRunnable = r
            companionHandler.postDelayed(r, delayMs)
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var mediaSession: MediaSession? = null
    private var notificationManager: NotificationManager? = null
    private var exoPlayer: ExoPlayer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var isNativeMode: Boolean = false
    private var isForeground: Boolean = false
    private var receiverRegistered: Boolean = false

    private val artExecutor = Executors.newSingleThreadExecutor()
    private var currentArtUrl: String = ""
    private var currentArtBitmap: Bitmap? = null
    private var fallbackArtSeed: String = ""
    private var fallbackArtBitmap: Bitmap? = null

    private var currentTrackId: String = ""
    private var currentMediaUrl: String = ""
    private var currentTitle: String = "MX Studio"
    private var currentArtist: String = ""
    private var currentAlbum: String = "MX Studio Music"
    private var isPlaying: Boolean = false
    private var positionSec: Double = 0.0
    private var durationSec: Double = 0.0
    private var playbackSpeed: Float = 1f
    private var volumeGain: Float = 1f
    private var canPrev: Boolean = true
    private var canNext: Boolean = true
    private var initialSeekApplied: Boolean = false
    private var pendingResumeMs: Long = 0L

    private val progressTicker = object : Runnable {
        override fun run() {
            if (!isNativeMode) return
            val p = exoPlayer ?: return
            val posMs = p.currentPosition.coerceAtLeast(0L)
            val durMs = if (p.duration != C.TIME_UNSET && p.duration > 0L) p.duration else (durationSec * 1000.0).toLong()
            positionSec = posMs / 1000.0
            if (durMs > 0L) {
                durationSec = durMs / 1000.0
            }
            val playing = p.isPlaying
            if (playing != isPlaying) {
                isPlaying = playing
                updateSessionMetadataAndState()
                postOrUpdateForegroundNotification()
            } else {
                updatePlaybackStateOnly()
            }
            emitNativeState(ended = false, error = null)
            if (playing) {
                mainHandler.postDelayed(this, 600L)
            }
        }
    }

    private val controlReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                ACTION_BR_PLAY_PAUSE -> handleTransportToggle()
                ACTION_BR_PREV -> actionHandler?.invoke("prev", null)
                ACTION_BR_NEXT -> actionHandler?.invoke("next", null)
                ACTION_BR_STOP -> {
                    actionHandler?.invoke("stop", null)
                    shutdownAndStop()
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ensureNotificationChannel()
        initMediaSession()
        registerControlReceiver()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_NATIVE -> {
                val raw = latestPayloadJson.orEmpty()
                if (raw.isNotBlank()) {
                    startOrUpdateNativeAudio(raw)
                } else {
                    promoteForegroundSafely()
                }
            }
            ACTION_UPDATE -> {
                val raw = latestPayloadJson.orEmpty()
                if (raw.isNotBlank()) {
                    applyMirrorPayload(raw)
                }
            }
            ACTION_CONTROL -> {
                val act = pendingControlAction.orEmpty()
                val valNum = pendingControlValue
                pendingControlAction = null
                if (act.isNotBlank()) {
                    handleDirectControl(act, valNum)
                }
            }
            ACTION_CLEAR -> {
                shutdownAndStop()
                return START_NOT_STICKY
            }
        }
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        actionHandler?.invoke("pause", null)
        shutdownAndStop()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isServiceRunning = false
        mainHandler.removeCallbacks(progressTicker)
        releaseExoPlayer()
        if (receiverRegistered) {
            runCatching { unregisterReceiver(controlReceiver) }
            receiverRegistered = false
        }
        runCatching { artExecutor.shutdownNow() }
        mediaSession?.let {
            it.isActive = false
            it.release()
        }
        mediaSession = null
        currentArtBitmap = null
        fallbackArtBitmap = null
        super.onDestroy()
    }

    private fun registerControlReceiver() {
        if (receiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(ACTION_BR_PLAY_PAUSE)
            addAction(ACTION_BR_PREV)
            addAction(ACTION_BR_NEXT)
            addAction(ACTION_BR_STOP)
        }
        runCatching {
            ContextCompat.registerReceiver(
                this,
                controlReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            receiverRegistered = true
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = notificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Music Playback",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Shows current song status and lock screen controls"
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(channel)
    }

    private fun initMediaSession() {
        val session = MediaSession(this, "MXStudioPlayback")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() {
                if (isNativeMode && exoPlayer != null) {
                    exoPlayer?.play()
                } else {
                    actionHandler?.invoke("play", null)
                }
            }

            override fun onPause() {
                if (isNativeMode && exoPlayer != null) {
                    exoPlayer?.pause()
                } else {
                    actionHandler?.invoke("pause", null)
                }
            }

            override fun onSkipToPrevious() {
                actionHandler?.invoke("prev", null)
            }

            override fun onSkipToNext() {
                actionHandler?.invoke("next", null)
            }

            override fun onSeekTo(pos: Long) {
                val safeMs = pos.coerceAtLeast(0L)
                if (isNativeMode && exoPlayer != null) {
                    exoPlayer?.seekTo(safeMs)
                    positionSec = safeMs / 1000.0
                    updatePlaybackStateOnly()
                    emitNativeState(ended = false, error = null)
                } else {
                    actionHandler?.invoke("seekto", safeMs / 1000.0)
                }
            }

            override fun onStop() {
                actionHandler?.invoke("stop", null)
                shutdownAndStop()
            }
        })
        session.setFlags(
            MediaSession.FLAG_HANDLES_MEDIA_BUTTONS or
                MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
        )
        session.isActive = true
        mediaSession = session
    }

    private fun ensureExoPlayer(): ExoPlayer {
        exoPlayer?.let { return it }

        val renderersFactory = NextRenderersFactory(this).apply {
            setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            setEnableDecoderFallback(true)
        }
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 1_000, 2_500)
            .build()
        val httpFactory = OkHttpDataSource.Factory(NetClient.playerClient)
        val upstreamFactory = DefaultDataSource.Factory(this, httpFactory)
        val mediaSourceFactory = DefaultMediaSourceFactory(this)
            .setDataSourceFactory(upstreamFactory)

        val player = ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setLoadControl(loadControl)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        player.setAudioAttributes(
            Media3AudioAttributes.Builder()
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .setUsage(C.USAGE_MEDIA)
                .build(),
            true
        )
        player.setHandleAudioBecomingNoisy(true)
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                updateSessionMetadataAndState()
                postOrUpdateForegroundNotification()
                emitNativeState(ended = false, error = null)
                mainHandler.removeCallbacks(progressTicker)
                if (playing) {
                    mainHandler.postDelayed(progressTicker, 500L)
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY) {
                    val durMs = player.duration
                    if (durMs != C.TIME_UNSET && durMs > 0L) {
                        durationSec = durMs / 1000.0
                    }
                    if (!initialSeekApplied && pendingResumeMs > 0L) {
                        initialSeekApplied = true
                        val target = if (durMs != C.TIME_UNSET && durMs > 1000L) {
                            pendingResumeMs.coerceIn(0L, durMs - 500L)
                        } else {
                            pendingResumeMs
                        }
                        player.seekTo(target)
                        positionSec = target / 1000.0
                    }
                    updateSessionMetadataAndState()
                    postOrUpdateForegroundNotification()
                    emitNativeState(ended = false, error = null)
                } else if (playbackState == Player.STATE_ENDED) {
                    isPlaying = false
                    val durMs = player.duration
                    if (durMs != C.TIME_UNSET && durMs > 0L) {
                        positionSec = durMs / 1000.0
                        durationSec = durMs / 1000.0
                    }
                    mainHandler.removeCallbacks(progressTicker)
                    updateSessionMetadataAndState()
                    emitNativeState(ended = true, error = null)
                }
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                attachLoudnessEnhancer(audioSessionId)
            }

            override fun onPlayerError(error: PlaybackException) {
                isPlaying = false
                mainHandler.removeCallbacks(progressTicker)
                updateSessionMetadataAndState()
                postOrUpdateForegroundNotification()
                emitNativeState(ended = false, error = error.message ?: "Audio playback error")
            }
        })

        exoPlayer = player
        return player
    }

    private fun attachLoudnessEnhancer(audioSessionId: Int) {
        runCatching { loudnessEnhancer?.release() }
        loudnessEnhancer = null
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId == 0) return
        runCatching {
            loudnessEnhancer = LoudnessEnhancer(audioSessionId).also {
                applyVolumeGain(volumeGain, it)
            }
        }
    }

    private fun applyVolumeGain(linearVol: Float, enhancer: LoudnessEnhancer? = loudnessEnhancer) {
        val clamped = linearVol.coerceIn(0f, 2f)
        volumeGain = clamped
        exoPlayer?.volume = clamped.coerceIn(0f, 1f)
        runCatching {
            if (clamped > 1.02f) {
                // Up to +12dB boost (1200 mB) for 101% - 200% slider range
                val gainMb = ((clamped - 1f) * 1200f).toInt().coerceIn(0, 1200)
                enhancer?.setTargetGain(gainMb)
                enhancer?.enabled = true
            } else {
                enhancer?.setTargetGain(0)
                enhancer?.enabled = false
            }
        }
    }

    private fun releaseExoPlayer() {
        runCatching { loudnessEnhancer?.release() }
        loudnessEnhancer = null
        exoPlayer?.let { p ->
            runCatching {
                p.stop()
                p.release()
            }
        }
        exoPlayer = null
        isNativeMode = false
    }

    private fun startOrUpdateNativeAudio(rawJson: String) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull()
        if (obj == null) {
            promoteForegroundSafely()
            return
        }
        val mediaUrl = obj.optString("url", "").trim()
        if (mediaUrl.isBlank()) {
            promoteForegroundSafely()
            return
        }

        val trackId = obj.optString("id", mediaUrl)
        val wantPlay = obj.optBoolean("isPlaying", true)
        val resumeSec = obj.optDouble("positionSec", 0.0).coerceAtLeast(0.0)
        val durSec = obj.optDouble("durationSec", 0.0).coerceAtLeast(0.0)
        val speed = obj.optDouble("playbackSpeed", 1.0).toFloat().coerceIn(0.25f, 4f)
        val vol = obj.optDouble("volume", 1.0).toFloat().coerceIn(0f, 2f)

        applyMetadataFromJson(obj)
        playbackSpeed = speed
        if (durSec > 0.0) durationSec = durSec
        canPrev = obj.optBoolean("canPrev", true)
        canNext = obj.optBoolean("canNext", true)

        val player = ensureExoPlayer()
        isNativeMode = true

        val isSameTrack = (trackId == currentTrackId && mediaUrl == currentMediaUrl && player.mediaItemCount > 0)
        if (!isSameTrack) {
            currentTrackId = trackId
            currentMediaUrl = mediaUrl
            initialSeekApplied = false
            pendingResumeMs = (resumeSec * 1000.0).toLong()
            positionSec = resumeSec
            val mediaItem = MediaItem.Builder()
                .setMediaId(trackId)
                .setUri(Uri.parse(mediaUrl))
                .build()
            player.setMediaItem(mediaItem)
            player.prepare()
        }

        player.playbackParameters = PlaybackParameters(speed)
        applyVolumeGain(vol)
        player.playWhenReady = wantPlay
        isPlaying = wantPlay

        updateSessionMetadataAndState()
        postOrUpdateForegroundNotification()
        mainHandler.removeCallbacks(progressTicker)
        if (wantPlay) {
            mainHandler.postDelayed(progressTicker, 500L)
        }
    }

    private fun handleDirectControl(action: String, value: Double) {
        val p = exoPlayer ?: return
        when (action) {
            "play", "resume" -> {
                p.play()
            }
            "pause" -> {
                p.pause()
            }
            "seek" -> {
                val targetMs = (value.coerceAtLeast(0.0) * 1000.0).toLong()
                val clampedMs = if (p.duration != C.TIME_UNSET && p.duration > 0L) {
                    targetMs.coerceIn(0L, p.duration)
                } else targetMs
                p.seekTo(clampedMs)
                positionSec = clampedMs / 1000.0
                updatePlaybackStateOnly()
                emitNativeState(ended = false, error = null)
            }
            "volume" -> {
                applyVolumeGain(value.toFloat())
            }
            "speed" -> {
                val spd = value.toFloat().coerceIn(0.25f, 4f)
                playbackSpeed = spd
                p.playbackParameters = PlaybackParameters(spd)
                updatePlaybackStateOnly()
            }
            "stop" -> {
                shutdownAndStop()
            }
        }
    }

    private fun handleTransportToggle() {
        if (isNativeMode && exoPlayer != null) {
            val p = exoPlayer!!
            if (p.isPlaying) p.pause() else p.play()
        } else {
            actionHandler?.invoke(if (isPlaying) "pause" else "play", null)
        }
    }

    private fun applyMirrorPayload(rawJson: String) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
        // Ignore mirror updates while native ExoPlayer owns playback (prevents state fighting)
        if (isNativeMode && exoPlayer != null) return
        applyMetadataFromJson(obj)
        isPlaying = obj.optBoolean("isPlaying", false)
        val newPos = obj.optDouble("positionSec", 0.0).coerceAtLeast(0.0)
        val newDur = obj.optDouble("durationSec", 0.0).coerceAtLeast(0.0)
        positionSec = if (newDur > 0.0) newPos.coerceAtMost(newDur) else newPos
        durationSec = newDur
        playbackSpeed = obj.optDouble("playbackSpeed", 1.0).toFloat().coerceIn(0.25f, 4f)
        canPrev = obj.optBoolean("canPrev", true)
        canNext = obj.optBoolean("canNext", true)

        updateSessionMetadataAndState()
        postOrUpdateForegroundNotification()
    }

    private fun applyMetadataFromJson(obj: JSONObject) {
        currentTitle = obj.optString("title", "").trim().ifBlank { "MX Studio" }
        currentArtist = obj.optString("artist", "").trim()
        currentAlbum = obj.optString("album", "").trim().ifBlank { "MX Studio Music" }
        val newArtUrl = obj.optString("artworkUrl", "").trim()

        val seed = "$currentTitle|$currentArtist"
        if (seed != fallbackArtSeed || fallbackArtBitmap == null) {
            fallbackArtSeed = seed
            fallbackArtBitmap = createFallbackArtworkBitmap(currentTitle, seed)
        }

        if (newArtUrl != currentArtUrl) {
            currentArtUrl = newArtUrl
            currentArtBitmap = null
            if (newArtUrl.isNotBlank() && !newArtUrl.startsWith("data:image/svg", ignoreCase = true)) {
                loadArtworkAsync(newArtUrl)
            }
        }
    }

    private fun loadArtworkAsync(artUrl: String) {
        artExecutor.execute {
            val bmp = runCatching { decodeArtwork(artUrl) }.getOrNull()
            if (bmp != null) {
                mainHandler.post {
                    if (artUrl == currentArtUrl && isServiceRunning) {
                        currentArtBitmap = bmp
                        updateSessionMetadataAndState()
                        postOrUpdateForegroundNotification()
                    }
                }
            }
        }
    }

    private fun decodeArtwork(artUrl: String): Bitmap? {
        val bytes = when {
            artUrl.startsWith("data:image/", ignoreCase = true) -> {
                if (artUrl.startsWith("data:image/svg", ignoreCase = true)) return null
                val comma = artUrl.indexOf(',')
                if (comma < 0) return null
                Base64.decode(artUrl.substring(comma + 1), Base64.DEFAULT)
            }
            artUrl.startsWith("http://", ignoreCase = true) ||
                artUrl.startsWith("https://", ignoreCase = true) -> {
                val conn = (URL(artUrl).openConnection() as? HttpURLConnection) ?: return null
                conn.connectTimeout = 5000
                conn.readTimeout = 5000
                conn.instanceFollowRedirects = true
                try {
                    if (conn.responseCode !in 200..299) return null
                    conn.inputStream.use { it.readBytes() }
                } finally {
                    conn.disconnect()
                }
            }
            else -> return null
        }
        if (bytes.isEmpty() || bytes.size > 6 * 1024 * 1024) return null

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > 512 || bounds.outHeight / sample > 512) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }

    private fun createFallbackArtworkBitmap(title: String, seed: String): Bitmap {
        val size = 256
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val h = abs(seed.hashCode())
        val palettes = arrayOf(
            intArrayOf(Color.parseColor("#0F172A"), Color.parseColor("#059669")),
            intArrayOf(Color.parseColor("#1E1B4B"), Color.parseColor("#0891B2")),
            intArrayOf(Color.parseColor("#271408"), Color.parseColor("#D97706")),
            intArrayOf(Color.parseColor("#1F1124"), Color.parseColor("#DB2777"))
        )
        val pair = palettes[h % palettes.size]
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 0f, size.toFloat(), size.toFloat(), pair[0], pair[1], Shader.TileMode.CLAMP)
        }
        canvas.drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), 28f, 28f, bgPaint)
        val letter = title.trim().firstOrNull { it.isLetterOrDigit() }?.uppercaseChar()?.toString() ?: "♪"
        val txtPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 112f
            textAlign = Paint.Align.CENTER
            isFakeBoldText = true
        }
        val yPos = size / 2f - (txtPaint.descent() + txtPaint.ascent()) / 2f
        canvas.drawText(letter, size / 2f, yPos, txtPaint)
        return bmp
    }

    private fun emitNativeState(ended: Boolean, error: String?) {
        val json = JSONObject().apply {
            put("trackId", currentTrackId)
            put("isPlaying", isPlaying)
            put("positionSec", positionSec)
            put("durationSec", durationSec)
            put("ended", ended)
            if (!error.isNullOrBlank()) put("error", error)
        }
        stateHandler?.invoke(json.toString())
    }

    private fun updatePlaybackStateOnly() {
        val session = mediaSession ?: return
        var actions = PlaybackState.ACTION_PLAY or
            PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_STOP
        if (canPrev) actions = actions or PlaybackState.ACTION_SKIP_TO_PREVIOUS
        if (canNext) actions = actions or PlaybackState.ACTION_SKIP_TO_NEXT
        if (durationSec > 0.0) actions = actions or PlaybackState.ACTION_SEEK_TO

        val state = if (isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
        val pbState = PlaybackState.Builder()
            .setActions(actions)
            .setState(state, (positionSec * 1000.0).toLong(), if (isPlaying) playbackSpeed else 0f)
            .build()
        session.setPlaybackState(pbState)
    }

    private fun updateSessionMetadataAndState() {
        val session = mediaSession ?: return
        val artBmp = currentArtBitmap ?: fallbackArtBitmap
        val metaBuilder = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist.ifBlank { "MX Studio" })
            .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(
                MediaMetadata.METADATA_KEY_DURATION,
                if (durationSec > 0.0) (durationSec * 1000.0).toLong() else -1L
            )
        artBmp?.let { bmp ->
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, bmp)
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, bmp)
        }
        session.setMetadata(metaBuilder.build())
        session.isActive = true
        updatePlaybackStateOnly()
    }

    private fun broadcastPendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(action).setPackage(packageName)
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(this, requestCode, intent, flags)
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val contentIntent = PendingIntent.getActivity(this, 100, openIntent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val mediaStyle = Notification.MediaStyle()
            .setMediaSession(mediaSession?.sessionToken)
            .setShowActionsInCompactView(0, 1, 2)

        val prevAction = Notification.Action.Builder(
            R.drawable.ic_skip_prev,
            "Previous",
            broadcastPendingIntent(ACTION_BR_PREV, 101)
        ).build()

        val playPauseAction = Notification.Action.Builder(
            if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play,
            if (isPlaying) "Pause" else "Play",
            broadcastPendingIntent(ACTION_BR_PLAY_PAUSE, 102)
        ).build()

        val nextAction = Notification.Action.Builder(
            R.drawable.ic_skip_next,
            "Next",
            broadcastPendingIntent(ACTION_BR_NEXT, 103)
        ).build()

        val stopAction = Notification.Action.Builder(
            R.drawable.ic_back,
            "Close",
            broadcastPendingIntent(ACTION_BR_STOP, 104)
        ).build()

        builder
            .setSmallIcon(R.drawable.ic_audiotrack)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.ifBlank { if (isPlaying) "Playing" else "Paused" })
            .setSubText(currentAlbum)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setContentIntent(contentIntent)
            .setDeleteIntent(broadcastPendingIntent(ACTION_BR_STOP, 105))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setStyle(mediaStyle)
            .addAction(prevAction)
            .addAction(playPauseAction)
            .addAction(nextAction)
            .addAction(stopAction)

        (currentArtBitmap ?: fallbackArtBitmap)?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    private fun promoteForegroundSafely() {
        val notif = buildNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notif)
            }
            isForeground = true
        } catch (_: Throwable) {
            runCatching { notificationManager?.notify(NOTIFICATION_ID, notif) }
        }
    }

    private fun postOrUpdateForegroundNotification() {
        if (isPlaying || !isForeground) {
            if (isPlaying) {
                promoteForegroundSafely()
            } else {
                runCatching { notificationManager?.notify(NOTIFICATION_ID, buildNotification()) }
            }
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_DETACH)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(false)
            }
            isForeground = false
            runCatching { notificationManager?.notify(NOTIFICATION_ID, buildNotification()) }
        }
    }

    private fun shutdownAndStop() {
        mainHandler.removeCallbacks(progressTicker)
        releaseExoPlayer()
        isPlaying = false
        if (isForeground) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
            isForeground = false
        }
        runCatching { notificationManager?.cancel(NOTIFICATION_ID) }
        mediaSession?.let {
            it.setPlaybackState(
                PlaybackState.Builder()
                    .setState(PlaybackState.STATE_STOPPED, 0L, 0f)
                    .build()
            )
            it.isActive = false
        }
        stopSelf()
    }
}
