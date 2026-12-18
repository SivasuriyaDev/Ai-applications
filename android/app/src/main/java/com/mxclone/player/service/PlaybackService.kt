package com.mxclone.player.service

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Virtualizer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import androidx.annotation.OptIn
import androidx.core.app.ServiceCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.DefaultAudioTrackBufferSizeProvider
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider
import androidx.media3.exoplayer.drm.FrameworkMediaDrm
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.exoplayer.video.VideoRendererEventListener
import androidx.media3.extractor.DefaultExtractorsFactory
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegAudioRenderer
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegLibrary
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegVideoRenderer
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.audio.AtmosConfig
import com.mxclone.player.audio.AtmosSpatialAudioProcessor
import com.mxclone.player.audio.DspEngineHolder
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.InternalIntentGuard
import com.mxclone.player.data.StreamClearKeyRegistry
import com.mxclone.player.data.StreamHeadersRegistry
import com.mxclone.player.ui.PlayerActivity

@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    companion object {
        const val EXTRA_IS_AUDIO = "mx_extra_is_audio"
        const val EXTRA_IS_MOVIE_STREAM = "mx_extra_is_movie_stream"
        const val EXTRA_EXTERNAL_AUDIO_URI = "mx_extra_external_audio_uri"

        const val ACTION_APPLY_EQ_PRESET = "mx.action.APPLY_EQ_PRESET"
        const val ARG_EQ_PRESET_INDEX = "eq_preset_index"

        const val ACTION_SET_BOOST = "mx.action.SET_BOOST"
        const val ARG_BOOST_PERCENT = "boost_percent"

        const val ACTION_GET_EQ_PRESETS = "mx.action.GET_EQ_PRESETS"
        const val RES_EQ_PRESETS = "eq_presets"
        const val RES_BOOST_PERCENT = "boost_percent"

        const val ACTION_APPLY_SOUND_ALIVE = "mx.action.APPLY_SOUND_ALIVE"
        const val ARG_SA_PRESET = "sa_preset"
        const val ARG_SA_BASS = "sa_bass"
        const val ARG_SA_DEEP_BASS = "sa_deep_bass"
        const val ARG_SA_VIRTUALIZER = "sa_virtualizer"
        const val ARG_SA_LIMITER = "sa_limiter"

        const val ACTION_APPLY_ATMOS = "mx.action.APPLY_ATMOS"
        const val ARG_ATMOS_ENABLED = "atmos_enabled"
        const val ARG_ATMOS_OUTPUT = "atmos_output"
        const val ARG_ATMOS_MODE = "atmos_mode"
        const val ARG_ATMOS_SURROUND = "atmos_surround"
        const val ARG_ATMOS_HEIGHT = "atmos_height"
        const val ARG_ATMOS_DIALOG = "atmos_dialog"
        const val ARG_ATMOS_VIRTUAL_BASS = "atmos_virtual_bass"
        const val ARG_ATMOS_LEVELER = "atmos_leveler"

        const val ACTION_GET_ATMOS_STATE = "mx.action.GET_ATMOS_STATE"
        const val RES_ATMOS_DETECTED_OUTPUT = "atmos_detected_output"

        const val ACTION_STOP_PLAYBACK = "mx.action.STOP_PLAYBACK"
        const val ACTION_SWITCH_DECODER = "mx.action.SWITCH_DECODER"
        const val ARG_DECODER_MODE = "decoder_mode"
        const val ARG_DISABLE_SUBTITLES = "disable_subtitles"
        const val DECODER_MODE_SW_SAFE = "SW_SAFE"

        private val SOUND_ALIVE_NAMES = arrayOf(
            "Normal",
            "SoundAlive+",
            "Pop",
            "Classic",
            "Jazz",
            "Rock",
            "Bass Boost",
            "Clear Vocal",
            "Concert Hall",
            "Tube Amp Pro",
            "Cinema",
            "Night Mode"
        )

        private const val NOTIFICATION_ID = 1001
        private const val CHANNEL_ID = "mx_studio_playback"
    }

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var virtualizer: Virtualizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private val atmosProcessor = AtmosSpatialAudioProcessor()
    private val safeDownmixProcessor = AtmosSpatialAudioProcessor(downmixOnly = true)
    private var audioManager: AudioManager? = null
    private var audioDeviceCallback: AudioDeviceCallback? = null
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

        audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        syncAtmosConfig()
        val devCallback = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
                syncAtmosConfig()
            }

            override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
                syncAtmosConfig()
            }
        }
        audioDeviceCallback = devCallback
        audioManager?.registerAudioDeviceCallback(devCallback, handler)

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
        val exo = buildExoPlayer(decoderMode)
        player = exo

        val launchIntent = InternalIntentGuard.stamp(Intent(this, PlayerActivity::class.java).apply {
            putExtra(PlayerActivity.EXTRA_RESUME_ACTIVE_SESSION, true)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        })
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

    private fun buildExoPlayer(decoderMode: String): ExoPlayer {
        val isSafeSw = decoderMode == DECODER_MODE_SW_SAFE
        val isSw = decoderMode == "SW" || isSafeSw

        val codecSelector = MediaCodecSelector { mimeType, requiresSecureDecoder, requiresTunnelingDecoder ->
            var all = try {
                MediaCodecSelector.DEFAULT.getDecoderInfos(
                    mimeType,
                    requiresSecureDecoder,
                    requiresTunnelingDecoder
                )
            } catch (_: Throwable) {
                emptyList()
            }
            // Fallback Dolby Vision streams (common in 4K MKV rips) to HEVC on devices without DV hardware
            if (all.isEmpty() && mimeType.equals(MimeTypes.VIDEO_DOLBY_VISION, ignoreCase = true)) {
                all = try {
                    MediaCodecSelector.DEFAULT.getDecoderInfos(
                        MimeTypes.VIDEO_H265,
                        requiresSecureDecoder,
                        requiresTunnelingDecoder
                    )
                } catch (_: Throwable) {
                    emptyList()
                }
            }
            if (isSw && all.isNotEmpty()) {
                // True Software decoding: prioritize c2.android.* / OMX.google.* / softwareOnly codecs
                // so failed hardware decoders (e.g., MTK/Exynos HEVC 10-bit) are bypassed completely.
                val swCodecs = all.filter { info ->
                    info.softwareOnly ||
                        info.name.startsWith("c2.android.", ignoreCase = true) ||
                        info.name.startsWith("OMX.google.", ignoreCase = true) ||
                        !info.hardwareAccelerated
                }
                if (swCodecs.isNotEmpty()) {
                    val remaining = all.filterNot { c -> swCodecs.any { it.name == c.name } }
                    ArrayList<MediaCodecInfo>(swCodecs.size + remaining.size).apply {
                        addAll(swCodecs)
                        addAll(remaining)
                    }
                } else {
                    all
                }
            } else {
                all
            }
        }

        val renderersFactory = object : DefaultRenderersFactory(this@PlaybackService) {
            override fun buildAudioRenderers(
                context: Context,
                extensionRendererMode: Int,
                mediaCodecSelector: MediaCodecSelector,
                enableDecoderFallback: Boolean,
                audioSink: AudioSink,
                eventHandler: Handler,
                eventListener: AudioRendererEventListener,
                out: ArrayList<Renderer>
            ) {
                val insertIdx = out.size
                super.buildAudioRenderers(
                    context,
                    DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF,
                    mediaCodecSelector,
                    enableDecoderFallback,
                    audioSink,
                    eventHandler,
                    eventListener,
                    out
                )
                // HW = Platform audio only
                // HW+ / SW / SW_SAFE = Prefer FFmpeg Audio (DD5.1 AC-3, E-AC-3, DTS, TrueHD, AAC, FLAC, Opus)
                if (decoderMode != "HW") {
                    try {
                        if (FfmpegLibrary.isAvailable()) {
                            out.add(insertIdx, FfmpegAudioRenderer(eventHandler, eventListener, audioSink))
                        }
                    } catch (_: Throwable) {
                    }
                }
            }

            override fun buildVideoRenderers(
                context: Context,
                extensionRendererMode: Int,
                mediaCodecSelector: MediaCodecSelector,
                enableDecoderFallback: Boolean,
                eventHandler: Handler,
                eventListener: VideoRendererEventListener,
                allowedVideoJoiningTimeMs: Long,
                out: ArrayList<Renderer>
            ) {
                val insertIdx = out.size
                super.buildVideoRenderers(
                    context,
                    DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF,
                    mediaCodecSelector,
                    enableDecoderFallback,
                    eventHandler,
                    eventListener,
                    allowedVideoJoiningTimeMs,
                    out
                )
                // HW = Platform hardware video only
                // HW+ = Hardware video first, with native FFmpeg Video (HEVC/x265 10-bit) automatic fallback
                // SW / SW_SAFE = Prefer native FFmpeg Video (libavcodec HEVC/x265 8 & 10-bit, H.264, VP9, MPEG-4)
                if (decoderMode != "HW") {
                    try {
                        if (FfmpegLibrary.isAvailable()) {
                            val ffmpegVideo = FfmpegVideoRenderer(
                                allowedVideoJoiningTimeMs,
                                eventHandler,
                                eventListener,
                                DefaultRenderersFactory.MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY
                            )
                            if (isSw) {
                                out.add(insertIdx, ffmpegVideo)
                            } else {
                                out.add(ffmpegVideo)
                            }
                        }
                    } catch (_: Throwable) {
                    }
                }
            }

            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean
            ): AudioSink {
                val bufferSizeProvider = DefaultAudioTrackBufferSizeProvider.Builder()
                    .setMinPcmBufferDurationUs(120_000)
                    .setMaxPcmBufferDurationUs(500_000)
                    .setPcmBufferMultiplicationFactor(2)
                    .build()
                // In SW_SAFE, bypass C++17 DSP/Atmos effects while preserving ITU-R BS.775 5.1/7.1 -> 2.0 stereo downmix
                val processor: AudioProcessor = if (isSafeSw) safeDownmixProcessor else atmosProcessor
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(false)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioTrackBufferSizeProvider(bufferSizeProvider)
                    .setAudioProcessors(arrayOf(processor))
                    .build()
            }
        }.apply {
            setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)
            setMediaCodecSelector(codecSelector)
            setEnableDecoderFallback(true)
            setAllowedVideoJoiningTimeMs(2_000L)
        }

        val bufferProfile = AppPreferences.getBufferProfile(this)
        val loadControl = if (bufferProfile == "fast") {
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 40_000, 10_000, 10_000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build()
        } else {
            // Smooth 1080p pre-buffering: 12s before playback & rebuffer, 25s-60s continuous cushion
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(25_000, 60_000, 12_000, 12_000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build()
        }

        val extractorsFactory = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
        val httpFactory = DefaultHttpDataSource.Factory()
            .setUserAgent("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(12_000)
            .setReadTimeoutMs(45_000)
        val resolvingDataSourceFactory = ResolvingDataSource.Factory(
            DefaultDataSource.Factory(this, httpFactory)
        ) { dataSpec: DataSpec ->
            val headers = StreamHeadersRegistry.resolve(dataSpec.uri)
            if (headers != null) {
                val extra = HashMap<String, String>(4)
                headers.referer?.let { extra["Referer"] = it }
                headers.userAgent?.let { extra["User-Agent"] = it }
                headers.cookie?.let { extra["Cookie"] = it }
                headers.origin?.let { extra["Origin"] = it }
                if (extra.isNotEmpty()) dataSpec.withAdditionalHeaders(extra) else dataSpec
            } else {
                dataSpec
            }
        }
        val baseFactory = DefaultMediaSourceFactory(resolvingDataSourceFactory, extractorsFactory)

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
                val clearKey = StreamClearKeyRegistry.resolve(mediaItem.localConfiguration?.uri)
                val effectiveFactory = if (clearKey != null) {
                    try {
                        val jsonBytes = StreamClearKeyRegistry.buildClearKeyJson(clearKey)
                            .toByteArray(Charsets.UTF_8)
                        val drmManager = DefaultDrmSessionManager.Builder()
                            .setUuidAndExoMediaDrmProvider(
                                C.CLEARKEY_UUID,
                                FrameworkMediaDrm.DEFAULT_PROVIDER
                            )
                            .build(LocalMediaDrmCallback(jsonBytes))
                        DefaultMediaSourceFactory(resolvingDataSourceFactory, extractorsFactory)
                            .setDrmSessionManagerProvider(DrmSessionManagerProvider { _ -> drmManager })
                    } catch (_: Throwable) {
                        baseFactory
                    }
                } else {
                    baseFactory
                }
                val primary = effectiveFactory.createMediaSource(mediaItem)
                val extAudioStr = mediaItem.mediaMetadata.extras?.getString(EXTRA_EXTERNAL_AUDIO_URI)
                if (!extAudioStr.isNullOrBlank()) {
                    return try {
                        val extSource = baseFactory.createMediaSource(MediaItem.fromUri(Uri.parse(extAudioStr)))
                        MergingMediaSource(primary, extSource)
                    } catch (_: Throwable) {
                        primary
                    }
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

        exo.videoScalingMode = C.VIDEO_SCALING_MODE_SCALE_TO_FIT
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
                    val activeId = exo.currentMediaItem?.mediaId
                    lastTrackedMediaId = activeId
                    val isLiveOrRemote = exo.isCurrentMediaItemLive ||
                        (activeId?.startsWith("http", ignoreCase = true) == true)
                    if (!activeId.isNullOrBlank() && !isLiveOrRemote) {
                        AppPreferences.saveLastPlayedUri(this@PlaybackService, activeId)
                    }
                    handler.postDelayed(resumeSaveRunnable, 2_000L)
                } else {
                    saveCurrentMediaProgress()
                }
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) {
                    saveCurrentMediaProgress(overrideMediaId = lastTrackedMediaId)
                }
                // Reset adaptive spectral memory so each song gets its own fresh frequency curve
                if (DspEngineHolder.engine.isAvailable()) {
                    DspEngineHolder.engine.reset()
                }
                lastTrackedMediaId = mediaItem?.mediaId
                val nextId = mediaItem?.mediaId
                val isRemote = nextId?.startsWith("http", ignoreCase = true) == true
                if (!nextId.isNullOrBlank() && !isRemote && !exo.isCurrentMediaItemLive) {
                    AppPreferences.saveLastPlayedUri(this@PlaybackService, nextId)
                }
                syncAudioContentType(mediaItem)
            }
        })

        return exo
    }

    private fun switchDecoderModeLive(
        newDecoderMode: String,
        disableSubtitles: Boolean = false
    ) {
        val oldExo = player ?: return
        val itemCount = oldExo.mediaItemCount
        val items = ArrayList<MediaItem>(itemCount)
        for (i in 0 until itemCount) {
            items.add(oldExo.getMediaItemAt(i))
        }
        val currentIdx = oldExo.currentMediaItemIndex.coerceIn(0, (itemCount - 1).coerceAtLeast(0))
        val currentPos = oldExo.currentPosition.coerceAtLeast(0L)
        val shouldPlay = true
        val speedParams = oldExo.playbackParameters
        val shuffle = oldExo.shuffleModeEnabled
        val repeat = oldExo.repeatMode
        val oldTrackParams = oldExo.trackSelectionParameters

        // Release old ExoPlayer & detach video surface FIRST so hardware MediaCodec slots and SurfaceView
        // ownership are completely freed before the new decoder prepares!
        oldExo.stop()
        oldExo.clearVideoSurface()
        oldExo.release()

        val newExo = buildExoPlayer(newDecoderMode)
        newExo.playbackParameters = speedParams
        newExo.shuffleModeEnabled = shuffle
        newExo.repeatMode = repeat
        newExo.trackSelectionParameters = if (disableSubtitles) {
            oldTrackParams.buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                .build()
        } else {
            oldTrackParams
        }

        // Attach new player to MediaSession BEFORE prepare() so PlayerView surface binds immediately
        player = newExo
        mediaSession?.player = newExo

        if (items.isNotEmpty()) {
            newExo.setMediaItems(items, currentIdx, currentPos)
            newExo.prepare()
            newExo.playWhenReady = shouldPlay
        }
    }

    private fun syncAudioContentType(item: MediaItem?) {
        val exo = player ?: return
        val extras = item?.mediaMetadata?.extras
        val isAudio = extras?.getBoolean(EXTRA_IS_AUDIO, false)
            ?: (item?.mediaMetadata?.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC)
        val isMovie = extras?.getBoolean(EXTRA_IS_MOVIE_STREAM, false) == true
        val contentType = if (isAudio) C.AUDIO_CONTENT_TYPE_MUSIC else C.AUDIO_CONTENT_TYPE_MOVIE
        exo.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(contentType)
                .build(),
            true
        )
        if (isMovie) {
            exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                .setPreferredAudioLanguages("ta", "tam", "en")
                .build()
        }
    }

    private fun detectHardwareOutput(): String {
        val am = audioManager ?: return "speakers"
        val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        for (device in outputs) {
            when (device.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_USB_DEVICE -> return "headphones"
                else -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                        device.type == AudioDeviceInfo.TYPE_USB_HEADSET
                    ) {
                        return "headphones"
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                        (device.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                            device.type == AudioDeviceInfo.TYPE_BLE_BROADCAST)
                    ) {
                        return "headphones"
                    }
                }
            }
        }
        return "speakers"
    }

    private fun syncAtmosConfig() {
        val detected = detectHardwareOutput()
        val isSpeakers = detected == "speakers"
        DspEngineHolder.updateDetectedOutput(this, isSpeakers)
        atmosProcessor.updateConfig(
            AtmosConfig(
                enabled = AppPreferences.isAtmosEnabled(this),
                outputTarget = AppPreferences.getAtmosOutput(this),
                detectedOutput = detected,
                mode = AppPreferences.getAtmosMode(this),
                surroundPercent = AppPreferences.getAtmosSurround(this),
                heightPercent = AppPreferences.getAtmosHeight(this),
                dialogPercent = AppPreferences.getAtmosDialog(this),
                virtualBassPercent = AppPreferences.getAtmosVirtualBass(this),
                levelerEnabled = AppPreferences.isAtmosLevelerEnabled(this),
                smartLimiterEnabled = AppPreferences.isSmartLimiterEnabled(this)
            )
        )
    }

    private fun attachAudioEffects(sessionId: Int) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return
        // When C++17 native DSP engine is active, bypass Android platform Equalizer/BassBoost/Virtualizer
        // to avoid double-EQ coloration and unpredictable manufacturer headroom capping.
        if (DspEngineHolder.engine.isAvailable()) {
            equalizer?.release(); equalizer = null
            bassBoost?.release(); bassBoost = null
            virtualizer?.release(); virtualizer = null
            loudnessEnhancer?.release(); loudnessEnhancer = null
            DspEngineHolder.updateState(this, DspEngineHolder.getState(this), persist = false)
            return
        }
        try {
            equalizer?.release()
            equalizer = Equalizer(0, sessionId).apply { enabled = true }

            bassBoost?.release()
            bassBoost = try {
                BassBoost(0, sessionId).apply {
                    val strength = effectiveBassStrength()
                    if (strengthSupported) {
                        setStrength(strength)
                    }
                    enabled = strength > 0
                }
            } catch (_: Exception) {
                null
            }

            virtualizer?.release()
            virtualizer = try {
                Virtualizer(0, sessionId).apply {
                    val strength = AppPreferences.getVirtualizerStrength(this@PlaybackService).toShort()
                    if (strengthSupported) {
                        setStrength(strength)
                    }
                    enabled = strength > 0
                }
            } catch (_: Exception) {
                null
            }

            applySavedSoundAliveCurve()

            loudnessEnhancer?.release()
            loudnessEnhancer = LoudnessEnhancer(sessionId).apply {
                val gainMb = computeBoostGainMb(currentBoostPercent)
                setTargetGain(gainMb)
                enabled = currentBoostPercent > 100
            }
        } catch (_: Exception) {
        }
    }

    private fun effectiveBassStrength(): Short {
        val bass = AppPreferences.getBassBoostStrength(this)
        val deep = AppPreferences.getHeadphoneDeepBass(this)
        return maxOf(bass, deep).coerceIn(0, 1000).toShort()
    }

    private fun computeBoostGainMb(boostPercent: Int): Int {
        val extraPct = (boostPercent - 100).coerceIn(0, 100)
        val maxBoostMb = if (AppPreferences.isSmartLimiterEnabled(this)) 1200f else 1500f
        return ((extraPct / 100f) * maxBoostMb).toInt()
    }

    private fun applySavedSoundAliveCurve() {
        val eq = equalizer ?: return
        val presetName = AppPreferences.getSoundAlivePreset(this)
        val deepNorm = AppPreferences.getHeadphoneDeepBass(this) / 1000f
        val bands = eq.numberOfBands.toInt()
        if (bands <= 0) return
        val range = eq.bandLevelRange
        val minLv = range[0].toInt()
        val maxLv = range[1].toInt()
        val curveMb = when (presetName) {
            "SoundAlive+" -> intArrayOf(400, 150, 50, 250, 450)
            "Pop" -> intArrayOf(-150, 200, 400, 150, -150)
            "Classic" -> intArrayOf(350, 150, -100, 250, 350)
            "Jazz" -> intArrayOf(300, 100, 150, 250, 200)
            "Rock" -> intArrayOf(450, 150, -150, 250, 400)
            "Bass Boost" -> intArrayOf(650, 400, 50, -50, 50)
            "Clear Vocal" -> intArrayOf(-200, 50, 450, 550, 250)
            "Concert Hall" -> intArrayOf(300, 150, -50, 250, 400)
            "Tube Amp Pro" -> intArrayOf(350, 250, 100, -100, -150)
            "Cinema" -> intArrayOf(500, 150, 250, 200, 300)
            "Night Mode" -> intArrayOf(-300, 150, 350, 100, -250)
            else -> intArrayOf(0, 0, 0, 0, 0)
        }
        try {
            for (b in 0 until bands) {
                val mappedIdx = ((b * curveMb.size) / bands).coerceIn(0, curveMb.lastIndex)
                val deepSubOffsetMb = when (mappedIdx) {
                    0 -> (deepNorm * 260f).toInt()
                    1 -> (-deepNorm * 70f).toInt()
                    else -> 0
                }
                val clamped = (curveMb[mappedIdx] + deepSubOffsetMb).coerceIn(minLv, maxLv).toShort()
                eq.setBandLevel(b.toShort(), clamped)
            }
        } catch (_: Exception) {
        }
    }

    private fun saveCurrentMediaProgress(overrideMediaId: String? = null) {
        val exo = player ?: return
        val id = overrideMediaId ?: exo.currentMediaItem?.mediaId ?: return
        if (id.isBlank()) return
        if (exo.isCurrentMediaItemLive || id.startsWith("http", ignoreCase = true)) return
        val pos = exo.currentPosition
        val dur = exo.duration
        if (pos > 0L && dur > 0L) {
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
        audioDeviceCallback?.let { audioManager?.unregisterAudioDeviceCallback(it) }
        audioDeviceCallback = null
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
        bassBoost?.release()
        bassBoost = null
        virtualizer?.release()
        virtualizer = null
        loudnessEnhancer?.release()
        loudnessEnhancer = null
        super.onDestroy()
    }

    private inner class ServiceSessionCallback : MediaSession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            val isSameApp = controller.uid == Process.myUid()
            val commandBuilder = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
            if (isSameApp) {
                commandBuilder
                    .add(SessionCommand(ACTION_APPLY_EQ_PRESET, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_APPLY_SOUND_ALIVE, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_APPLY_ATMOS, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_GET_ATMOS_STATE, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_SET_BOOST, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_GET_EQ_PRESETS, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_STOP_PLAYBACK, Bundle.EMPTY))
                    .add(SessionCommand(ACTION_SWITCH_DECODER, Bundle.EMPTY))
            }
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(commandBuilder.build())
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            if (controller.uid != Process.myUid()) {
                return Futures.immediateFuture(SessionResult(SessionResult.RESULT_ERROR_PERMISSION_DENIED))
            }
            return when (customCommand.customAction) {
                ACTION_APPLY_EQ_PRESET -> {
                    val idx = args.getInt(ARG_EQ_PRESET_INDEX, -1)
                    if (idx in SOUND_ALIVE_NAMES.indices) {
                        val presetName = SOUND_ALIVE_NAMES[idx]
                        AppPreferences.setSoundAlivePreset(this@PlaybackService, presetName)
                        val mappedId = DspEngineHolder.getState(this@PlaybackService)
                            .modePresetProfileIdFromLegacyName(presetName)
                        DspEngineHolder.applyProfile(this@PlaybackService, mappedId)
                        applySavedSoundAliveCurve()
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_APPLY_SOUND_ALIVE -> {
                    val presetName = args.getString(ARG_SA_PRESET)
                    if (!presetName.isNullOrBlank()) {
                        AppPreferences.setSoundAlivePreset(this@PlaybackService, presetName)
                        val mappedId = DspEngineHolder.getState(this@PlaybackService)
                            .modePresetProfileIdFromLegacyName(presetName)
                        DspEngineHolder.applyProfile(this@PlaybackService, mappedId)
                    }
                    if (args.containsKey(ARG_SA_BASS)) {
                        val bass = args.getInt(ARG_SA_BASS, 220).coerceIn(0, 1000)
                        AppPreferences.setBassBoostStrength(this@PlaybackService, bass)
                    }
                    if (args.containsKey(ARG_SA_DEEP_BASS)) {
                        val deep = args.getInt(ARG_SA_DEEP_BASS, 320).coerceIn(0, 1000)
                        AppPreferences.setHeadphoneDeepBass(this@PlaybackService, deep)
                    }
                    val curDsp = DspEngineHolder.getState(this@PlaybackService)
                    val updatedDsp = curDsp.copy(
                        bassIntensity = (AppPreferences.getBassBoostStrength(this@PlaybackService) / 1000f).coerceIn(0f, 1f),
                        subBassLevel = (AppPreferences.getHeadphoneDeepBass(this@PlaybackService) / 1000f).coerceIn(0f, 1f),
                        spatialIntensity = if (args.containsKey(ARG_SA_VIRTUALIZER)) {
                            args.getInt(ARG_SA_VIRTUALIZER, 250).coerceIn(0, 1000) / 1000f
                        } else curDsp.spatialIntensity,
                        limiterEnabled = if (args.containsKey(ARG_SA_LIMITER)) {
                            args.getBoolean(ARG_SA_LIMITER, true)
                        } else curDsp.limiterEnabled
                    )
                    DspEngineHolder.updateState(this@PlaybackService, updatedDsp, persist = true)
                    try {
                        val effBass = effectiveBassStrength()
                        bassBoost?.apply {
                            if (strengthSupported) setStrength(effBass)
                            enabled = effBass > 0
                        }
                    } catch (_: Exception) {
                    }
                    applySavedSoundAliveCurve()
                    if (args.containsKey(ARG_SA_VIRTUALIZER)) {
                        val virt = args.getInt(ARG_SA_VIRTUALIZER, 250).coerceIn(0, 1000)
                        AppPreferences.setVirtualizerStrength(this@PlaybackService, virt)
                        try {
                            virtualizer?.apply {
                                if (strengthSupported) setStrength(virt.toShort())
                                enabled = virt > 0
                            }
                        } catch (_: Exception) {
                        }
                    }
                    if (args.containsKey(ARG_SA_LIMITER)) {
                        val limiter = args.getBoolean(ARG_SA_LIMITER, true)
                        AppPreferences.setSmartLimiterEnabled(this@PlaybackService, limiter)
                        syncAtmosConfig()
                        try {
                            loudnessEnhancer?.setTargetGain(computeBoostGainMb(currentBoostPercent))
                        } catch (_: Exception) {
                        }
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_APPLY_ATMOS -> {
                    if (args.containsKey(ARG_ATMOS_ENABLED)) {
                        AppPreferences.setAtmosEnabled(
                            this@PlaybackService,
                            args.getBoolean(ARG_ATMOS_ENABLED, true)
                        )
                    }
                    args.getString(ARG_ATMOS_OUTPUT)?.let { out ->
                        AppPreferences.setAtmosOutput(this@PlaybackService, out)
                    }
                    args.getString(ARG_ATMOS_MODE)?.let { mode ->
                        AppPreferences.setAtmosMode(this@PlaybackService, mode)
                    }
                    if (args.containsKey(ARG_ATMOS_SURROUND)) {
                        AppPreferences.setAtmosSurround(
                            this@PlaybackService,
                            args.getInt(ARG_ATMOS_SURROUND, 68)
                        )
                    }
                    if (args.containsKey(ARG_ATMOS_HEIGHT)) {
                        AppPreferences.setAtmosHeight(
                            this@PlaybackService,
                            args.getInt(ARG_ATMOS_HEIGHT, 62)
                        )
                    }
                    if (args.containsKey(ARG_ATMOS_DIALOG)) {
                        AppPreferences.setAtmosDialog(
                            this@PlaybackService,
                            args.getInt(ARG_ATMOS_DIALOG, 54)
                        )
                    }
                    if (args.containsKey(ARG_ATMOS_VIRTUAL_BASS)) {
                        AppPreferences.setAtmosVirtualBass(
                            this@PlaybackService,
                            args.getInt(ARG_ATMOS_VIRTUAL_BASS, 56)
                        )
                    }
                    if (args.containsKey(ARG_ATMOS_LEVELER)) {
                        AppPreferences.setAtmosLevelerEnabled(
                            this@PlaybackService,
                            args.getBoolean(ARG_ATMOS_LEVELER, true)
                        )
                    }
                    val cur = DspEngineHolder.getState(this@PlaybackService)
                    val enabledAtmos = AppPreferences.isAtmosEnabled(this@PlaybackService)
                    val modeStr = AppPreferences.getAtmosMode(this@PlaybackService)
                    val outTargetInt = when (AppPreferences.getAtmosOutput(this@PlaybackService)) {
                        "headphones" -> 1
                        "speakers" -> 2
                        else -> 0
                    }
                    val updated = cur.copy(
                        spatialEnabled = enabledAtmos && modeStr != "off",
                        outputTarget = outTargetInt,
                        spatialIntensity = AppPreferences.getAtmosSurround(this@PlaybackService) / 100f,
                        heightAir = AppPreferences.getAtmosHeight(this@PlaybackService) / 100f,
                        dialogClarity = AppPreferences.getAtmosDialog(this@PlaybackService) / 100f,
                        subBassLevel = AppPreferences.getAtmosVirtualBass(this@PlaybackService) / 100f,
                        compressorEnabled = AppPreferences.isAtmosLevelerEnabled(this@PlaybackService)
                    )
                    DspEngineHolder.updateState(this@PlaybackService, updated, persist = true)
                    syncAtmosConfig()
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_GET_ATMOS_STATE -> {
                    val detected = detectHardwareOutput()
                    val res = Bundle().apply {
                        putBoolean(ARG_ATMOS_ENABLED, AppPreferences.isAtmosEnabled(this@PlaybackService))
                        putString(ARG_ATMOS_OUTPUT, AppPreferences.getAtmosOutput(this@PlaybackService))
                        putString(ARG_ATMOS_MODE, AppPreferences.getAtmosMode(this@PlaybackService))
                        putInt(ARG_ATMOS_SURROUND, AppPreferences.getAtmosSurround(this@PlaybackService))
                        putInt(ARG_ATMOS_HEIGHT, AppPreferences.getAtmosHeight(this@PlaybackService))
                        putInt(ARG_ATMOS_DIALOG, AppPreferences.getAtmosDialog(this@PlaybackService))
                        putInt(ARG_ATMOS_VIRTUAL_BASS, AppPreferences.getAtmosVirtualBass(this@PlaybackService))
                        putBoolean(ARG_ATMOS_LEVELER, AppPreferences.isAtmosLevelerEnabled(this@PlaybackService))
                        putString(RES_ATMOS_DETECTED_OUTPUT, detected)
                        putInt(RES_BOOST_PERCENT, currentBoostPercent)
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS, res))
                }
                ACTION_SET_BOOST -> {
                    currentBoostPercent = args.getInt(ARG_BOOST_PERCENT, 100).coerceIn(100, 200)
                    val cur = DspEngineHolder.getState(this@PlaybackService)
                    DspEngineHolder.updateState(
                        this@PlaybackService,
                        cur.copy(volumeBoostPercent = currentBoostPercent),
                        persist = true
                    )
                    try {
                        loudnessEnhancer?.apply {
                            setTargetGain(computeBoostGainMb(currentBoostPercent))
                            enabled = currentBoostPercent > 100
                        }
                    } catch (_: Exception) {
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_GET_EQ_PRESETS -> {
                    val res = Bundle().apply {
                        putStringArray(RES_EQ_PRESETS, SOUND_ALIVE_NAMES)
                        putInt(RES_BOOST_PERCENT, currentBoostPercent)
                    }
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS, res))
                }
                ACTION_STOP_PLAYBACK -> {
                    saveCurrentMediaProgress()
                    player?.pause()
                    player?.clearMediaItems()
                    ServiceCompat.stopForeground(this@PlaybackService, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_SWITCH_DECODER -> {
                    val requestedMode = args.getString(ARG_DECODER_MODE) ?: AppPreferences.getDecoderMode(this@PlaybackService)
                    val disableSubs = args.getBoolean(ARG_DISABLE_SUBTITLES, false)
                    if (requestedMode != DECODER_MODE_SW_SAFE) {
                        AppPreferences.setDecoderMode(this@PlaybackService, requestedMode)
                    }
                    switchDecoderModeLive(requestedMode, disableSubtitles = disableSubs)
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                else -> super.onCustomCommand(session, controller, customCommand, args)
            }
        }
    }
}
