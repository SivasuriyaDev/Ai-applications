package com.mxclone.player.service

import android.app.PendingIntent
import android.content.Intent
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.ui.PlayerActivity

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    companion object {
        const val EXTRA_IS_AUDIO = "mx_extra_is_audio"
        const val EXTRA_EXTERNAL_AUDIO_URI = "mx_extra_external_audio_uri"

        const val ACTION_APPLY_EQ_PRESET = "mx.action.APPLY_EQ_PRESET"
        const val ARG_EQ_PRESET_INDEX = "eq_preset_index"

        const val ACTION_SET_BOOST = "mx.action.SET_BOOST"
        const val ARG_BOOST_PERCENT = "boost_percent"

        const val ACTION_GET_EQ_PRESETS = "mx.action.GET_EQ_PRESETS"
        const val RES_EQ_PRESETS = "eq_presets"
        const val RES_BOOST_PERCENT = "boost_percent"

        const val ACTION_STOP_PLAYBACK = "mx.action.STOP_PLAYBACK"

        private const val NOTIFICATION_ID = 1001
        private const val CHANNEL_ID = "mx_studio_playback"
    }

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private var equalizer: Equalizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentBoostPercent: Int = 100
    private var lastTrackedMediaId: String? = null

    private val handler = Handler(Looper.getMainLooper())
    private val resumeSaveRunnable = object : Runnable {
        override fun run() {
            saveCurrentMediaProgress()
            if (player?.isPlaying == true) {
                handler.postDelayed(this, 2_000L)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()

        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this)
                .setNotificationId(NOTIFICATION_ID)
                .setChannelId(CHANNEL_ID)
                .setChannelName(R.string.notification_channel_playback)
                .build()
                .apply {
                    setSmallIcon(R.drawable.ic_music)
                }
        )

        val decoderMode = AppPreferences.getDecoderMode(this)
        val renderersFactory = DefaultRenderersFactory(this).apply {
            val mode = when (decoderMode) {
                "SW" -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                "HW" -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF
                else -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON
            }
            setExtensionRendererMode(mode)
            setEnableDecoderFallback(true)
        }

        val bufferProfile = AppPreferences.getBufferProfile(this)
        val loadControl = if (bufferProfile == "fast") {
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(4_000, 20_000, 500, 1_500)
                .build()
        } else {
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 50_000, 1_500, 3_000)
                .build()
        }

        val extractorsFactory = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
        val baseFactory = DefaultMediaSourceFactory(this, extractorsFactory)

        val mergingAwareFactory = object : MediaSource.Factory {
            override fun setDrmSessionManagerProvider(
                drmSessionManagerProvider: DrmSessionManagerProvider
            ): MediaSource.Factory {
                baseFactory.setDrmSessionManagerProvider(drmSessionManagerProvider)
                return this
            }

            override fun setLoadErrorHandlingPolicy(
                loadErrorHandlingPolicy: LoadErrorHandlingPolicy
            ): MediaSource.Factory {
                baseFactory.setLoadErrorHandlingPolicy(loadErrorHandlingPolicy)
                return this
            }

            override fun getSupportedTypes(): IntArray = baseFactory.supportedTypes

            override fun createMediaSource(mediaItem: MediaItem): MediaSource {
                val primary = baseFactory.createMediaSource(mediaItem)
                val extAudioStr = mediaItem.mediaMetadata.extras?.getString(EXTRA_EXTERNAL_AUDIO_URI)
                if (!extAudioStr.isNullOrBlank()) {
                    val extSource = baseFactory.createMediaSource(MediaItem.fromUri(Uri.parse(extAudioStr)))
                    return MergingMediaSource(primary, extSource)
                }
                return primary
            }
        }

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mergingAwareFactory)
            .build()

        exo.setAudioAttributes(audioAttributes, true)
        exo.setHandleAudioBecomingNoisy(true)
        exo.setWakeMode(C.WAKE_MODE_LOCAL)
        exo.setSeekParameters(SeekParameters.CLOSEST_SYNC)

        val preferredAudioLang = AppPreferences.getPreferredAudioLanguage(this)
        exo.trackSelectionParameters = exo.trackSelectionParameters
            .buildUpon()
            .setPreferredAudioLanguage(preferredAudioLang)
            .build()

        exo.shuffleModeEnabled = AppPreferences.isShuffleEnabled(this)
        exo.repeatMode = when (AppPreferences.getRepeatMode(this)) {
            "all" -> Player.REPEAT_MODE_ALL
            "one" -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY) {
                    attachAudioEffects(exo.audioSessionId)
                } else if (playbackState == Player.STATE_ENDED) {
                    val finishedId = exo.currentMediaItem?.mediaId ?: lastTrackedMediaId
                    if (!finishedId.isNullOrBlank()) {
                        AppPreferences.saveResumePosition(this@PlaybackService, finishedId, 0L)
                    }
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                handler.removeCallbacks(resumeSaveRunnable)
                if (isPlaying) {
                    lastTrackedMediaId = exo.currentMediaItem?.mediaId
                    handler.postDelayed(resumeSaveRunnable, 2_000L)
                } else {
                    saveCurrentMediaProgress()
                }
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) {
                    saveCurrentMediaProgress(overrideMediaId = lastTrackedMediaId)
                }
                lastTrackedMediaId = mediaItem?.mediaId
                syncAudioContentType(mediaItem)
            }
        })

        player = exo

        val launchIntent = Intent(this, PlayerActivity::class.java).apply {
            putExtra(PlayerActivity.EXTRA_RESUME_ACTIVE_SESSION, true)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val sessionActivityPendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        mediaSession = MediaSession.Builder(this, exo)
            .setSessionActivity(sessionActivityPendingIntent)
            .setCallback(ServiceSessionCallback())
            .build()
    }

    private fun syncAudioContentType(item: MediaItem?) {
        val exo = player ?: return
        val isAudio = item?.mediaMetadata?.extras?.getBoolean(EXTRA_IS_AUDIO, false)
            ?: (item?.mediaMetadata?.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC)
        val contentType = if (isAudio) C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_MOVIE
        exo.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(contentType)
                .build(),
            true
        )
    }

    private fun attachAudioEffects(sessionId: Int) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return
        try {
            equalizer?.release()
            equalizer = Equalizer(0, sessionId).apply { enabled = true }

            loudnessEnhancer?.release()
            loudnessEnhancer = LoudnessEnhancer(sessionId).apply {
                val gainMb = ((currentBoostPercent - 100).coerceAtLeast(0)) * 18
                setTargetGain(gainMb)
                enabled = currentBoostPercent > 100
            }
        } catch (_: Exception) {
        }
    }

    private fun saveCurrentMediaProgress(overrideMediaId: String? = null) {
        val exo = player ?: return
        val id = overrideMediaId ?: exo.currentMediaItem?.mediaId ?: return
        if (id.isBlank()) return
        val pos = exo.currentPosition
        val dur = exo.duration
        if (pos > 0L) {
            AppPreferences.saveResumePosition(this, id, pos, dur)
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

    override fun onTaskRemoved(rootIntent: Intent?) {
        val exo = player
        if (exo == null || !exo.playWhenReady || exo.mediaItemCount == 0) {
            saveCurrentMediaProgress()
            stopSelf()
            return
        }
        val currentItem = exo.currentMediaItem
        val isAudio = currentItem?.mediaMetadata?.extras?.getBoolean(EXTRA_IS_AUDIO, false)
            ?: (currentItem?.mediaMetadata?.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC)
        val allowBg = isAudio || AppPreferences.isVideoBgPlayEnabled(this)
        if (!allowBg) {
            saveCurrentMediaProgress()
            exo.pause()
            stopSelf()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(resumeSaveRunnable)
        saveCurrentMediaProgress()
        mediaSession?.run {
            player.release()
            release()
        }
        mediaSession = null
        player = null
        equalizer?.release()
        equalizer = null
        loudnessEnhancer?.release()
        loudnessEnhancer = null
        super.onDestroy()
    }

    private inner class ServiceSessionCallback : MediaSession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            val sessionCommands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(SessionCommand(ACTION_APPLY_EQ_PRESET, Bundle.EMPTY))
                .add(SessionCommand(ACTION_SET_BOOST, Bundle.EMPTY))
                .add(SessionCommand(ACTION_GET_EQ_PRESETS, Bundle.EMPTY))
                .add(SessionCommand(ACTION_STOP_PLAYBACK, Bundle.EMPTY))
                .build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(sessionCommands)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            return when (customCommand.customAction) {
                ACTION_APPLY_EQ_PRESET -> {
                    val idx = args.getInt(ARG_EQ_PRESET_INDEX, -1)
                    if (idx >= 0) {
                        try {
                            equalizer?.usePreset(idx.toShort())
                        } catch (_: Exception) {
                        }
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_SET_BOOST -> {
                    currentBoostPercent = args.getInt(ARG_BOOST_PERCENT, 100).coerceIn(100, 200)
                    try {
                        loudnessEnhancer?.apply {
                            val gainMb = (currentBoostPercent - 100) * 18
                            setTargetGain(gainMb)
                            enabled = currentBoostPercent > 100
                        }
                    } catch (_: Exception) {
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_GET_EQ_PRESETS -> {
                    val eq = equalizer
                    val names = if (eq != null) {
                        Array(eq.numberOfPresets.toInt()) { i -> eq.getPresetName(i.toShort()) }
                    } else {
                        arrayOf("Normal", "Bass Boost", "Cinema", "Vocal")
                    }
                    val res = Bundle().apply {
                        putStringArray(RES_EQ_PRESETS, names)
                        putInt(RES_BOOST_PERCENT, currentBoostPercent)
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS, res))
                }
                ACTION_STOP_PLAYBACK -> {
                    saveCurrentMediaProgress()
                    player?.pause()
                    player?.clearMediaItems()
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                else -> super.onCustomCommand(session, controller, customCommand, args)
            }
        }
    }
}
