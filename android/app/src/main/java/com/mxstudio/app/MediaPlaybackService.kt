package com.mxstudio.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Foreground MediaPlayback Service powered purely by platform Android MediaSession +
 * Notification.MediaStyle (zero extra Gradle dependencies, minSdk 23 -> targetSdk 35).
 *
 * Keeps CPU & Wi-Fi awake while background audio plays in WebView and displays live
 * song metadata, playback state, progress scrubber, and Prev/Play-Pause/Next controls
 * on both the notification shade and lock screen.
 */
class MediaPlaybackService : Service() {

    companion object {
        const val CHANNEL_ID = "mxstudio_media_playback"
        const val NOTIFICATION_ID = 4102

        const val ACTION_UPDATE = "com.mxstudio.app.action.MEDIA_UPDATE"
        const val ACTION_CLEAR = "com.mxstudio.app.action.MEDIA_CLEAR"
        const val ACTION_PLAY_PAUSE = "com.mxstudio.app.action.MEDIA_PLAY_PAUSE"
        const val ACTION_PREV = "com.mxstudio.app.action.MEDIA_PREV"
        const val ACTION_NEXT = "com.mxstudio.app.action.MEDIA_NEXT"
        const val ACTION_STOP = "com.mxstudio.app.action.MEDIA_STOP"

        const val EXTRA_PAYLOAD_JSON = "payload_json"

        @Volatile
        var isServiceRunning: Boolean = false

        @Volatile
        var actionHandler: ((action: String, seekSec: Double?) -> Unit)? = null

        fun update(context: Context, payloadJson: String, isPlaying: Boolean) {
            if (!isPlaying && !isServiceRunning) return
            val intent = Intent(context, MediaPlaybackService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_PAYLOAD_JSON, payloadJson)
            }
            try {
                if (isPlaying && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Throwable) {
                runCatching { context.startService(intent) }
            }
        }

        fun stop(context: Context) {
            if (!isServiceRunning) return
            runCatching {
                context.stopService(Intent(context, MediaPlaybackService::class.java))
            }
        }
    }

    private var mediaSession: MediaSession? = null
    private var notificationManager: NotificationManager? = null
    private var audioManager: AudioManager? = null
    private var focusRequest: AudioFocusRequest? = null
    private var hasAudioFocus = false
    private var resumeOnFocusGain = false

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    private val artExecutor = Executors.newSingleThreadExecutor()
    private var currentArtUrl: String = ""
    private var currentArtBitmap: Bitmap? = null

    private var currentTitle: String = "MX Studio"
    private var currentArtist: String = ""
    private var currentAlbum: String = "MX Studio Music"
    private var isPlaying: Boolean = false
    private var positionSec: Double = 0.0
    private var durationSec: Double = 0.0
    private var playbackSpeed: Float = 1f
    private var canPrev: Boolean = true
    private var canNext: Boolean = true
    private var isForeground: Boolean = false

    private val legacyFocusListener = AudioManager.OnAudioFocusChangeListener { change ->
        handleAudioFocusChange(change)
    }

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        ensureNotificationChannel()
        initMediaSession()
        initLocks()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_UPDATE -> {
                val raw = intent.getStringExtra(EXTRA_PAYLOAD_JSON).orEmpty()
                if (raw.isNotBlank()) {
                    applyPayload(raw)
                }
            }
            ACTION_PLAY_PAUSE -> {
                actionHandler?.invoke(if (isPlaying) "pause" else "play", null)
            }
            ACTION_PREV -> {
                actionHandler?.invoke("prev", null)
            }
            ACTION_NEXT -> {
                actionHandler?.invoke("next", null)
            }
            ACTION_STOP, ACTION_CLEAR -> {
                if (intent.action == ACTION_STOP) {
                    actionHandler?.invoke("stop", null)
                }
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
        releaseLocks()
        abandonAudioFocus()
        runCatching { artExecutor.shutdownNow() }
        mediaSession?.let {
            it.isActive = false
            it.release()
        }
        mediaSession = null
        currentArtBitmap = null
        super.onDestroy()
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
                actionHandler?.invoke("play", null)
            }

            override fun onPause() {
                actionHandler?.invoke("pause", null)
            }

            override fun onSkipToPrevious() {
                actionHandler?.invoke("prev", null)
            }

            override fun onSkipToNext() {
                actionHandler?.invoke("next", null)
            }

            override fun onSeekTo(pos: Long) {
                actionHandler?.invoke("seekto", (pos.coerceAtLeast(0L) / 1000.0))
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

    private fun initLocks() {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MXStudio:AudioWakeLock")?.apply {
            setReferenceCounted(false)
        }
        val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val wifiMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
            @Suppress("DEPRECATION")
            WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wm?.createWifiLock(wifiMode, "MXStudio:AudioWifiLock")?.apply {
            setReferenceCounted(false)
        }
    }

    private fun acquireLocks() {
        runCatching {
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(4L * 60L * 60L * 1000L) // 4h safety cap
            }
        }
        runCatching {
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        }
    }

    private fun releaseLocks() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        runCatching {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        }
    }

    private fun requestAudioFocus() {
        if (hasAudioFocus) return
        val am = audioManager ?: return
        val result = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(legacyFocusListener)
                .build()
            focusRequest = req
            am.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            am.requestAudioFocus(
                legacyFocusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            )
        }
        hasAudioFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    }

    private fun abandonAudioFocus() {
        val am = audioManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { am.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            am.abandonAudioFocus(legacyFocusListener)
        }
        hasAudioFocus = false
        resumeOnFocusGain = false
    }

    private fun handleAudioFocusChange(focusChange: Int) {
        when (focusChange) {
            AudioManager.AUDIOFOCUS_LOSS -> {
                resumeOnFocusGain = false
                if (isPlaying) actionHandler?.invoke("pause", null)
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                if (isPlaying) {
                    resumeOnFocusGain = true
                    actionHandler?.invoke("pause", null)
                }
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                if (resumeOnFocusGain) {
                    resumeOnFocusGain = false
                    actionHandler?.invoke("play", null)
                }
            }
        }
    }

    private fun applyPayload(rawJson: String) {
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
        val newTitle = obj.optString("title", "").trim().ifBlank { "MX Studio" }
        val newArtist = obj.optString("artist", "").trim()
        val newAlbum = obj.optString("album", "").trim().ifBlank { "MX Studio Music" }
        val newArtUrl = obj.optString("artworkUrl", "").trim()
        val newPlaying = obj.optBoolean("isPlaying", false)
        val newPos = obj.optDouble("positionSec", 0.0).coerceAtLeast(0.0)
        val newDur = obj.optDouble("durationSec", 0.0).coerceAtLeast(0.0)
        val newSpeed = obj.optDouble("playbackSpeed", 1.0).toFloat().coerceIn(0.25f, 4f)

        currentTitle = newTitle
        currentArtist = newArtist
        currentAlbum = newAlbum
        isPlaying = newPlaying
        positionSec = if (newDur > 0.0) newPos.coerceAtMost(newDur) else newPos
        durationSec = newDur
        playbackSpeed = newSpeed
        canPrev = obj.optBoolean("canPrev", true)
        canNext = obj.optBoolean("canNext", true)

        if (isPlaying) {
            requestAudioFocus()
            acquireLocks()
        } else {
            releaseLocks()
        }

        if (newArtUrl != currentArtUrl) {
            currentArtUrl = newArtUrl
            currentArtBitmap = null
            if (newArtUrl.isNotBlank()) {
                loadArtworkAsync(newArtUrl)
            }
        }

        updateSessionMetadataAndState()
        postOrUpdateForegroundNotification()
    }

    private fun loadArtworkAsync(artUrl: String) {
        artExecutor.execute {
            val bmp = runCatching { decodeArtwork(artUrl) }.getOrNull()
            if (bmp != null && artUrl == currentArtUrl) {
                currentArtBitmap = bmp
                updateSessionMetadataAndState()
                postOrUpdateForegroundNotification()
            }
        }
    }

    private fun decodeArtwork(artUrl: String): Bitmap? {
        val bytes = when {
            artUrl.startsWith("data:image/", ignoreCase = true) -> {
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
        if (bytes.isEmpty() || bytes.size > 8 * 1024 * 1024) return null

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (bounds.outWidth / sample > 512 || bounds.outHeight / sample > 512) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }

    private fun updateSessionMetadataAndState() {
        val session = mediaSession ?: return
        val metaBuilder = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist.ifBlank { "MX Studio" })
            .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(
                MediaMetadata.METADATA_KEY_DURATION,
                if (durationSec > 0.0) (durationSec * 1000.0).toLong() else -1L
            )
        currentArtBitmap?.let { bmp ->
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, bmp)
            metaBuilder.putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, bmp)
        }
        session.setMetadata(metaBuilder.build())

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

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, MediaPlaybackService::class.java).apply {
            this.action = action
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getService(this, requestCode, intent, flags)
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
            servicePendingIntent(ACTION_PREV, 101)
        ).build()

        val playPauseAction = Notification.Action.Builder(
            if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play,
            if (isPlaying) "Pause" else "Play",
            servicePendingIntent(ACTION_PLAY_PAUSE, 102)
        ).build()

        val nextAction = Notification.Action.Builder(
            R.drawable.ic_skip_next,
            "Next",
            servicePendingIntent(ACTION_NEXT, 103)
        ).build()

        val stopAction = Notification.Action.Builder(
            R.drawable.ic_back,
            "Close",
            servicePendingIntent(ACTION_STOP, 104)
        ).build()

        builder
            .setSmallIcon(R.drawable.ic_audiotrack)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.ifBlank { if (isPlaying) "Playing" else "Paused" })
            .setSubText(currentAlbum)
            .setContentIntent(contentIntent)
            .setDeleteIntent(servicePendingIntent(ACTION_STOP, 105))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setStyle(mediaStyle)
            .addAction(prevAction)
            .addAction(playPauseAction)
            .addAction(nextAction)
            .addAction(stopAction)

        currentArtBitmap?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    private fun postOrUpdateForegroundNotification() {
        val notif = buildNotification()
        if (isPlaying) {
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
        } else {
            if (isForeground) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_DETACH)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(false)
                }
                isForeground = false
            }
            runCatching { notificationManager?.notify(NOTIFICATION_ID, notif) }
        }
    }

    private fun shutdownAndStop() {
        releaseLocks()
        abandonAudioFocus()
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
