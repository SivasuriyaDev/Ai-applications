package com.mxclone.player.ui

import android.Manifest
import android.app.PictureInPictureParams
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.SeekBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.widget.ImageViewCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import androidx.media3.ui.AspectRatioFrameLayout
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.databinding.ActivityPlayerBinding
import com.mxclone.player.databinding.DialogAudioStudioBinding
import com.mxclone.player.model.MediaFormatter
import com.mxclone.player.service.PlaybackService
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_MEDIA_URI = "extra_media_uri"
        const val EXTRA_IS_AUDIO = "extra_is_audio"
        const val EXTRA_PLAYLIST_URIS = "extra_playlist_uris"
        const val EXTRA_PLAYLIST_TITLES = "extra_playlist_titles"
        const val EXTRA_PLAYLIST_IS_AUDIO = "extra_playlist_is_audio"
        const val EXTRA_PLAYLIST_INDEX = "extra_playlist_index"
        const val EXTRA_RESUME_ACTIVE_SESSION = "extra_resume_active_session"
    }

    private lateinit var binding: ActivityPlayerBinding
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var player: MediaController? = null
    private lateinit var audioManager: AudioManager

    private var mediaUri: Uri? = null
    private var mediaTitle: String = "MX Studio Player"
    private var currentIsAudio: Boolean = false
    private var playlistUris: List<Uri> = emptyList()
    private var playlistTitles: List<String> = emptyList()
    private var playlistIsAudio: List<Boolean> = emptyList()
    private var currentTrackIndex: Int = 0
    private var resumeActiveSession: Boolean = false
    private var exitingViaBack: Boolean = false

    private var shuffleEnabled: Boolean = false
    private var repeatMode: String = "off" // "off" | "all" | "one"
    private var videoBgPlayEnabled: Boolean = false
    private var currentZoomScale: Float = 1.0f
    private var colorGradeIndex: Int = 0
    private var isInPipMode: Boolean = false

    private var subtitleUri: Uri? = null
    private var subtitlesEnabled: Boolean = true
    private var externalAudioUri: Uri? = null
    private var isLandscapeLocked: Boolean = false
    private var hasAutoRotatedForVideo: Boolean = false
    private var userOverrodeOrientation: Boolean = false

    private var decoderMode: String = "HW+"
    private var autoFallbackAttemptsForTrack: Int = 0
    private var seekStepMs: Long = 10_000L
    private var currentSpeed: Float = 1.0f
    private var currentAspectIndex: Int = 0
    private var isLocked: Boolean = false
    private var controlsVisible: Boolean = true
    private var moreControlsExpanded: Boolean = false

    private var pointAMs: Long? = null
    private var pointBMs: Long? = null
    private var currentBoostPercent: Int = 100

    private val handler = Handler(Looper.getMainLooper())
    private var serviceConnectRetries: Int = 0
    private var isSeekingByUser = false
    private var lastSyncedDurationMs: Long = -1L
    private var lastPositionSec: Long = -1L
    private var lastDurationSec: Long = -1L

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { }

    private val subtitlePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            subtitleUri = uri
            subtitlesEnabled = true
            AppPreferences.setSubtitlesEnabled(this, true)
            reloadMediaWithTracks()
            applySubtitlePreference(showFeedback = false)
            Toast.makeText(this, "Subtitle loaded & enabled", Toast.LENGTH_SHORT).show()
        }
    }

    private val externalAudioPickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            externalAudioUri = uri
            reloadMediaWithTracks()
            Toast.makeText(
                this,
                "Dubbed audio file merged! Open Audio menu to switch tracks.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private val progressRunnable = object : Runnable {
        override fun run() {
            val ctrl = player
            if (ctrl != null && ctrl.duration > 0) {
                val pos = ctrl.currentPosition
                val dur = ctrl.duration

                if (!isSeekingByUser) {
                    if (lastSyncedDurationMs != dur) {
                        lastSyncedDurationMs = dur
                        binding.seekBar.max = dur.toInt().coerceAtLeast(1)
                    }
                    binding.seekBar.progress = pos.toInt().coerceAtLeast(0)
                    val posSec = pos / 1000L
                    if (posSec != lastPositionSec) {
                        lastPositionSec = posSec
                        binding.tvPosition.text = MediaFormatter.formatDuration(pos)
                    }
                    val durSec = dur / 1000L
                    if (durSec != lastDurationSec) {
                        lastDurationSec = durSec
                        binding.tvDuration.text = MediaFormatter.formatDuration(dur)
                    }
                }

                val a = pointAMs
                val b = pointBMs
                if (a != null && b != null && b > a && pos >= b) {
                    ctrl.seekTo(a)
                }
            }
            handler.postDelayed(this, 250L)
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            binding.btnPlayPause.setImageResource(
                if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play
            )
            updatePlaybackThemeAndAudioStage()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val ctrl = player ?: return
            val idx = ctrl.currentMediaItemIndex
            if (idx in playlistUris.indices) {
                currentTrackIndex = idx
                mediaUri = playlistUris[idx]
                mediaTitle = playlistTitles.getOrElse(idx) { mediaUri?.lastPathSegment ?: "Track" }
                currentIsAudio = playlistIsAudio.getOrElse(idx) { currentIsAudio }
            } else if (mediaItem != null) {
                mediaUri = mediaItem.localConfiguration?.uri
                mediaTitle = mediaItem.mediaMetadata.title?.toString()
                    ?: mediaUri?.lastPathSegment
                    ?: "Media Playback"
                currentIsAudio = mediaItem.mediaMetadata.extras
                    ?.getBoolean(PlaybackService.EXTRA_IS_AUDIO, false)
                    ?: (mediaItem.mediaMetadata.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC)
            }
            binding.tvVideoTitle.text = mediaTitle
            mediaUri?.toString()?.let { uriStr ->
                if (currentIsAudio) {
                    AppPreferences.saveLastPlayedAudioUri(this@PlayerActivity, uriStr)
                } else {
                    AppPreferences.saveLastPlayedVideoUri(this@PlayerActivity, uriStr)
                }
            }
            lastSyncedDurationMs = -1L
            lastPositionSec = -1L
            lastDurationSec = -1L
            pointAMs = null
            pointBMs = null
            autoFallbackAttemptsForTrack = 0
            hasAutoRotatedForVideo = false
            applyZoomScale(1.0f, showFeedback = false)
            updateQueueAndModeButtonsUi()
            updateSubtitleButtonUi()
            updatePlaybackThemeAndAudioStage()
        }

        override fun onPlayerError(error: PlaybackException) {
            val errMsg = error.localizedMessage ?: error.message ?: ""
            val isTextOrSubtitleError = errMsg.contains("TextRenderer", ignoreCase = true) ||
                errMsg.contains("Subtitle", ignoreCase = true)

            // If an embedded MKV subtitle track threw a decode error, disable subtitles & resume immediately!
            if (isTextOrSubtitleError && subtitlesEnabled) {
                subtitlesEnabled = false
                applySubtitlePreference(showFeedback = false)
                showHud("Subtitle unsupported — playing without CC")
                player?.prepare()
                player?.playWhenReady = true
                return
            }

            val nextStep: Pair<String, Boolean>? = when {
                autoFallbackAttemptsForTrack == 0 && decoderMode == "HW" -> "HW+" to false
                autoFallbackAttemptsForTrack < 2 && decoderMode != "SW" -> "SW" to false
                autoFallbackAttemptsForTrack < 3 -> PlaybackService.DECODER_MODE_SW_SAFE to true
                else -> null
            }
            if (nextStep != null) {
                val (targetMode, disableSubs) = nextStep
                autoFallbackAttemptsForTrack++
                if (targetMode == PlaybackService.DECODER_MODE_SW_SAFE) {
                    decoderMode = "SW"
                    subtitlesEnabled = false
                    updateSubtitleButtonUi()
                    binding.btnDecoder.text = "SW"
                    sendDecoderSwitchCommand(PlaybackService.DECODER_MODE_SW_SAFE, disableSubtitles = true)
                    showHud("Safe SW mode (FFmpeg Video + Audio)")
                } else {
                    decoderMode = targetMode
                    binding.btnDecoder.text = decoderMode
                    AppPreferences.setDecoderMode(this@PlayerActivity, decoderMode)
                    sendDecoderSwitchCommand(decoderMode, disableSubtitles = disableSubs)
                    val hudLabel = if (decoderMode == "SW") "SW (FFmpeg Video + Audio)" else decoderMode
                    showHud("Auto-switched to $hudLabel")
                }
                updatePlaybackThemeAndAudioStage()
                return
            }

            val reason = when (error.errorCode) {
                PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
                PlaybackException.ERROR_CODE_DECODING_FAILED,
                PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ->
                    "Video/Audio codec failed to decode (${error.errorCodeName}).\n${errMsg.take(140)}"
                PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
                PlaybackException.ERROR_CODE_AUDIO_TRACK_WRITE_FAILED ->
                    "Audio output track could not initialize for this file format."
                PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND,
                PlaybackException.ERROR_CODE_IO_NO_PERMISSION ->
                    "File cannot be read or storage permission was revoked."
                PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
                PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED ->
                    "Video container is unsupported or partially corrupted/incomplete."
                else ->
                    "Playback failed: ${errMsg.ifBlank { error.errorCodeName }}"
            }
            if (!isFinishing && !isDestroyed) {
                AlertDialog.Builder(this@PlayerActivity)
                    .setTitle("Cannot Play This Video")
                    .setMessage("$reason\n\nActive decoder: $decoderMode")
                    .setPositiveButton("Retry Safe SW") { _, _ ->
                        decoderMode = "SW"
                        subtitlesEnabled = false
                        updateSubtitleButtonUi()
                        binding.btnDecoder.text = "SW"
                        autoFallbackAttemptsForTrack = 2
                        sendDecoderSwitchCommand(
                            PlaybackService.DECODER_MODE_SW_SAFE,
                            disableSubtitles = true
                        )
                    }
                    .setNeutralButton("Switch Audio Track") { _, _ ->
                        showAudioTrackDialog()
                    }
                    .setNegativeButton("Close", null)
                    .show()
            }
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width > 0 && videoSize.height > 0 &&
                !hasAutoRotatedForVideo && !userOverrodeOrientation
            ) {
                hasAutoRotatedForVideo = true
                if (videoSize.width >= videoSize.height) {
                    isLandscapeLocked = true
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                } else {
                    isLandscapeLocked = false
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                }
            }
        }
    }

    private fun sendDecoderSwitchCommand(mode: String, disableSubtitles: Boolean = false) {
        val ctrl = player ?: return
        val args = Bundle().apply {
            putString(PlaybackService.ARG_DECODER_MODE, mode)
            putBoolean(PlaybackService.ARG_DISABLE_SUBTITLES, disableSubtitles)
        }
        val future = ctrl.sendCustomCommand(
            SessionCommand(PlaybackService.ACTION_SWITCH_DECODER, Bundle.EMPTY),
            args
        )
        future.addListener({
            if (!isFinishing && !isDestroyed && player === ctrl) {
                binding.playerView.player = null
                binding.playerView.player = ctrl
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun updatePlaybackThemeAndAudioStage() {
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val insetsController = WindowInsetsControllerCompat(window, binding.playerRoot)
        // Video stays pure cinema black (white status icons); Audio daylight uses dark status icons
        insetsController.isAppearanceLightStatusBars = !isNight && currentIsAudio
        insetsController.isAppearanceLightNavigationBars = !isNight && currentIsAudio

        val surfaceBg = ContextCompat.getColor(this, R.color.mx_bg)
        val cinemaBlack = ContextCompat.getColor(this, R.color.black)
        binding.playerRoot.setBackgroundColor(if (currentIsAudio) surfaceBg else cinemaBlack)
        binding.playerView.setShutterBackgroundColor(if (currentIsAudio) surfaceBg else cinemaBlack)

        binding.audioNowPlayingContainer.visibility = if (currentIsAudio) View.VISIBLE else View.GONE
        binding.audioNowPlayingContainer.setBackgroundColor(surfaceBg)
        binding.audioNowPlayingCard.setBackgroundResource(R.drawable.bg_glass_sheet)
        binding.tvAudioNowPlayingTitle.setTextColor(ContextCompat.getColor(this, R.color.mx_text_primary))
        binding.tvAudioNowPlayingMeta.setTextColor(ContextCompat.getColor(this, R.color.mx_text_muted))

        val isVideo = !currentIsAudio
        val density = resources.displayMetrics.density
        val cardBgRes = if (isVideo) {
            R.drawable.bg_player_video_transparent
        } else {
            R.drawable.bg_player_floating_card
        }
        val trayBgRes = if (isVideo) {
            R.drawable.bg_player_video_transparent
        } else {
            R.drawable.bg_glass_sheet
        }
        val btnBgRes = if (isVideo) {
            R.drawable.bg_player_video_btn
        } else {
            R.drawable.bg_icon_btn
        }
        val hudBgRes = if (isVideo) {
            R.drawable.bg_player_video_transparent
        } else {
            R.drawable.bg_hud_pill
        }

        // Video always uses sheer transparent cinema glass (never solid white!); Audio adapts to Porcelain/Obsidian
        binding.topControlsCard.setBackgroundResource(cardBgRes)
        binding.topControlsCard.elevation = if (isVideo) 0f else 8f * density
        binding.bottomControlsCard.setBackgroundResource(cardBgRes)
        binding.bottomControlsCard.elevation = if (isVideo) 0f else 10f * density
        binding.expandableControlsTray.setBackgroundResource(trayBgRes)

        val primaryText = if (isVideo) {
            ContextCompat.getColor(this, R.color.mx_white_fixed)
        } else {
            ContextCompat.getColor(this, R.color.mx_text_primary)
        }
        val mutedText = if (isVideo) {
            Color.parseColor("#CBD5E1")
        } else {
            ContextCompat.getColor(this, R.color.mx_text_muted)
        }
        binding.tvVideoTitle.setTextColor(primaryText)
        binding.tvVideoMeta.setTextColor(mutedText)
        binding.tvPosition.setTextColor(primaryText)
        binding.tvDuration.setTextColor(mutedText)

        // Refresh icon buttons and pills for live theme changes & sheer video transparency
        binding.btnBack.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnBack, ColorStateList.valueOf(primaryText))
        binding.btnPlayerTheme.setBackgroundResource(btnBgRes)
        binding.btnPlayerTheme.setImageResource(if (isNight) R.drawable.ic_sun else R.drawable.ic_moon)
        ImageViewCompat.setImageTintList(
            binding.btnPlayerTheme,
            ColorStateList.valueOf(ContextCompat.getColor(this, R.color.mx_amber))
        )
        binding.btnEqualizer.setBackgroundResource(btnBgRes)
        binding.btnLock.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnLock, ColorStateList.valueOf(primaryText))

        binding.btnPrevTrack.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnPrevTrack, ColorStateList.valueOf(primaryText))
        binding.btnNextTrack.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnNextTrack, ColorStateList.valueOf(primaryText))
        binding.btnShuffle.setBackgroundResource(btnBgRes)
        binding.btnRepeatTrack.setBackgroundResource(btnBgRes)

        binding.btnRewind.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnRewind, ColorStateList.valueOf(primaryText))
        binding.btnForward.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnForward, ColorStateList.valueOf(primaryText))
        binding.btnAbLoop.setBackgroundResource(btnBgRes)
        if (pointAMs == null) {
            ImageViewCompat.setImageTintList(binding.btnAbLoop, ColorStateList.valueOf(primaryText))
        }
        binding.btnZoom.setBackgroundResource(btnBgRes)
        binding.btnRotate.setBackgroundResource(btnBgRes)
        binding.btnPip.setBackgroundResource(btnBgRes)
        ImageViewCompat.setImageTintList(binding.btnPip, ColorStateList.valueOf(primaryText))
        binding.btnBgPlay.setBackgroundResource(btnBgRes)
        binding.btnColorGrade.setBackgroundResource(btnBgRes)
        binding.btnBookmark.setBackgroundResource(btnBgRes)

        // Dynamic Emerald Play/Pause for Music, Amber for Video (matches Web Preview)
        binding.btnPlayPause.setBackgroundResource(
            if (currentIsAudio) R.drawable.bg_play_circle_emerald else R.drawable.bg_play_circle
        )

        binding.btnAudioTrack.setBackgroundResource(btnBgRes)
        binding.btnAudioTrack.setTextColor(primaryText)
        binding.btnAspect.visibility = if (currentIsAudio) View.GONE else View.VISIBLE
        binding.btnAspect.setBackgroundResource(btnBgRes)
        binding.btnAspect.setTextColor(primaryText)
        binding.btnAspect.iconTint = ColorStateList.valueOf(primaryText)
        binding.btnSpeed.setBackgroundResource(btnBgRes)
        binding.btnSpeed.setTextColor(primaryText)
        binding.tvGestureHud.setBackgroundResource(hudBgRes)
        binding.tvGestureHud.setTextColor(primaryText)
        binding.llBrightnessHud.setBackgroundResource(hudBgRes)
        binding.llVolumeHud.setBackgroundResource(hudBgRes)

        binding.tvVideoMeta.text = "$decoderMode · ${currentSpeed}x · ${
            if (currentIsAudio) "Dolby Atmos Audio" else "Cinema Engine"
        }"

        if (currentIsAudio) {
            binding.tvAudioNowPlayingTitle.text = mediaTitle
            val isPlayingNow = player?.isPlaying == true
            binding.tvAudioNowPlayingMeta.text = if (isPlayingNow) {
                "Playing · Dolby Atmos & SoundAlive"
            } else {
                "Paused · SoundAlive Studio Engine"
            }
        }
        updateQueueAndModeButtonsUi()
        updateSubtitleButtonUi()
        updateMoreControlsUi()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        updatePlaybackThemeAndAudioStage()
        updateQueueAndModeButtonsUi()
        updateSubtitleButtonUi()
        updateMoreControlsUi()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
        binding = ActivityPlayerBinding.inflate(layoutInflater)
        setContentView(binding.root)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        applySafeAreaInsetsForFullscreen()
        setImmersiveSystemBars(hidden = false)

        // Allow automatic sensor rotation immediately when video launches
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR

        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        decoderMode = AppPreferences.getDecoderMode(this)
        seekStepMs = AppPreferences.getSeekSeconds(this) * 1000L
        shuffleEnabled = AppPreferences.isShuffleEnabled(this)
        repeatMode = AppPreferences.getRepeatMode(this)
        videoBgPlayEnabled = AppPreferences.isVideoBgPlayEnabled(this)
        subtitlesEnabled = AppPreferences.isSubtitlesEnabled(this)
        binding.btnDecoder.text = decoderMode

        loadIntentTrackAndQueue(intent)

        setupControls()
        updateQueueAndModeButtonsUi()
        updateSubtitleButtonUi()
        updatePlaybackThemeAndAudioStage()
        applyZoomScale(1.0f, showFeedback = false)
        setupTouchGestures()
        ensureNotificationPermissionIfNeeded()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                exitToLibrary()
            }
        })

        connectToPlaybackService()
    }

    private fun ensureNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            (currentIsAudio || videoBgPlayEnabled) &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun loadIntentTrackAndQueue(sourceIntent: Intent) {
        resumeActiveSession = sourceIntent.getBooleanExtra(EXTRA_RESUME_ACTIVE_SESSION, false)
        if (resumeActiveSession && sourceIntent.getStringExtra(EXTRA_MEDIA_URI) == null && sourceIntent.data == null) {
            return
        }

        val rawUri = sourceIntent.getStringExtra(EXTRA_MEDIA_URI)?.let { Uri.parse(it) } ?: sourceIntent.data
        val rawTitle = sourceIntent.getStringExtra(EXTRA_TITLE)
            ?: rawUri?.lastPathSegment
            ?: "Media Playback"
        val rawIsAudio = sourceIntent.getBooleanExtra(EXTRA_IS_AUDIO, false)

        val uriStrings = sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_URIS)
        val titleList = sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_TITLES)
        val audioFlags = sourceIntent.getBooleanArrayExtra(EXTRA_PLAYLIST_IS_AUDIO)

        if (!uriStrings.isNullOrEmpty()) {
            playlistUris = uriStrings.map { Uri.parse(it) }
            playlistTitles = if (titleList != null && titleList.size == uriStrings.size) {
                titleList
            } else {
                playlistUris.map { it.lastPathSegment ?: "Track" }
            }
            playlistIsAudio = if (audioFlags != null && audioFlags.size == uriStrings.size) {
                audioFlags.toList()
            } else {
                List(uriStrings.size) { rawIsAudio }
            }
            currentTrackIndex = sourceIntent.getIntExtra(EXTRA_PLAYLIST_INDEX, 0)
                .coerceIn(0, (playlistUris.size - 1).coerceAtLeast(0))
            mediaUri = playlistUris[currentTrackIndex]
            mediaTitle = playlistTitles[currentTrackIndex]
            currentIsAudio = playlistIsAudio[currentTrackIndex]
        } else {
            mediaUri = rawUri
            mediaTitle = rawTitle
            currentIsAudio = rawIsAudio
            playlistUris = if (rawUri != null) listOf(rawUri) else emptyList()
            playlistTitles = if (rawUri != null) listOf(rawTitle) else emptyList()
            playlistIsAudio = if (rawUri != null) listOf(rawIsAudio) else emptyList()
            currentTrackIndex = 0
        }
        binding.tvVideoTitle.text = mediaTitle
    }

    private fun connectToPlaybackService() {
        val appCtx = applicationContext
        val sessionToken = SessionToken(appCtx, ComponentName(appCtx, PlaybackService::class.java))
        val future = MediaController.Builder(appCtx, sessionToken).buildAsync()
        controllerFuture = future
        future.addListener({
            if (isFinishing || isDestroyed || future.isCancelled || controllerFuture !== future) {
                MediaController.releaseFuture(future)
                return@addListener
            }
            val ctrl = try {
                future.get()
            } catch (_: java.util.concurrent.CancellationException) {
                return@addListener
            } catch (_: Exception) {
                null
            }
            if (ctrl == null) {
                if (serviceConnectRetries < 1 && !isFinishing && !isDestroyed) {
                    serviceConnectRetries++
                    controllerFuture = null
                    handler.postDelayed({
                        if (!isFinishing && !isDestroyed) {
                            connectToPlaybackService()
                        }
                    }, 250L)
                } else {
                    Toast.makeText(this, "Unable to start media playback service", Toast.LENGTH_SHORT).show()
                    finish()
                }
                return@addListener
            }
            serviceConnectRetries = 0
            onControllerReady(ctrl)
        }, ContextCompat.getMainExecutor(this))
    }

    private fun onControllerReady(ctrl: MediaController) {
        player = ctrl
        binding.playerView.player = ctrl
        ctrl.addListener(playerListener)

        if (resumeActiveSession && ctrl.mediaItemCount > 0) {
            syncStateFromActiveController(ctrl)
            handler.post(progressRunnable)
            return
        }

        if (mediaUri == null) {
            if (ctrl.mediaItemCount > 0) {
                syncStateFromActiveController(ctrl)
                handler.post(progressRunnable)
            } else {
                Toast.makeText(this, "No media source provided", Toast.LENGTH_SHORT).show()
                finish()
            }
            return
        }

        loadQueueIntoController(ctrl)
        handler.post(progressRunnable)
    }

    private fun syncStateFromActiveController(ctrl: MediaController) {
        val count = ctrl.mediaItemCount
        if (count > 0) {
            val uris = mutableListOf<Uri>()
            val titles = mutableListOf<String>()
            val audioFlags = mutableListOf<Boolean>()
            for (i in 0 until count) {
                val mi = ctrl.getMediaItemAt(i)
                val uri = mi.localConfiguration?.uri ?: continue
                uris += uri
                titles += (mi.mediaMetadata.title?.toString() ?: uri.lastPathSegment ?: "Track")
                audioFlags += (mi.mediaMetadata.extras?.getBoolean(PlaybackService.EXTRA_IS_AUDIO, false)
                    ?: (mi.mediaMetadata.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC))
            }
            if (uris.isNotEmpty()) {
                playlistUris = uris
                playlistTitles = titles
                playlistIsAudio = audioFlags
                currentTrackIndex = ctrl.currentMediaItemIndex.coerceIn(0, uris.lastIndex)
                mediaUri = uris[currentTrackIndex]
                mediaTitle = titles[currentTrackIndex]
                currentIsAudio = audioFlags[currentTrackIndex]
            }
        }
        binding.tvVideoTitle.text = mediaTitle
        binding.btnPlayPause.setImageResource(
            if (ctrl.isPlaying) R.drawable.ic_pause else R.drawable.ic_play
        )
        currentSpeed = ctrl.playbackParameters.speed
        binding.btnSpeed.text = "${currentSpeed}x"
        shuffleEnabled = ctrl.shuffleModeEnabled
        repeatMode = when (ctrl.repeatMode) {
            Player.REPEAT_MODE_ALL -> "all"
            Player.REPEAT_MODE_ONE -> "one"
            else -> "off"
        }
        updateQueueAndModeButtonsUi()
        updatePlaybackThemeAndAudioStage()
    }

    private fun buildMediaItem(
        uri: Uri,
        title: String,
        isAudio: Boolean,
        subUri: Uri? = null,
        extAudio: Uri? = null,
        probeSidecar: Boolean = false
    ): MediaItem {
        val extras = Bundle().apply {
            putBoolean(PlaybackService.EXTRA_IS_AUDIO, isAudio)
            if (extAudio != null) {
                putString(PlaybackService.EXTRA_EXTERNAL_AUDIO_URI, extAudio.toString())
            }
        }
        val metadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(if (isAudio) "MX Studio Music" else "MX Studio Video")
            .setAlbumTitle("MX Studio")
            .setMediaType(
                if (isAudio) MediaMetadata.MEDIA_TYPE_MUSIC else MediaMetadata.MEDIA_TYPE_VIDEO
            )
            .setIsPlayable(true)
            .setExtras(extras)
            .build()

        val builder = MediaItem.Builder()
            .setMediaId(uri.toString())
            .setUri(uri)
            .setMediaMetadata(metadata)

        val effectiveSubUri = subUri ?: if (probeSidecar && !isAudio) findSidecarSubtitleUri(uri) else null
        effectiveSubUri?.let { sub ->
            val subMime = when {
                sub.toString().endsWith(".vtt", true) -> MimeTypes.TEXT_VTT
                sub.toString().endsWith(".ass", true) || sub.toString().endsWith(".ssa", true) ->
                    MimeTypes.TEXT_SSA
                else -> MimeTypes.APPLICATION_SUBRIP
            }
            val subConfig = MediaItem.SubtitleConfiguration.Builder(sub)
                .setMimeType(subMime)
                .setLanguage("en")
                .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                .build()
            builder.setSubtitleConfigurations(listOf(subConfig))
        }
        return builder.build()
    }

    private fun findSidecarSubtitleUri(videoUri: Uri): Uri? {
        return try {
            val filePath = if (videoUri.scheme == "file") videoUri.path else null
            if (filePath.isNullOrBlank()) return null
            val videoFile = java.io.File(filePath)
            val parent = videoFile.parentFile ?: return null
            val baseName = videoFile.nameWithoutExtension
            val exts = listOf("srt", "vtt", "ass", "ssa")
            for (ext in exts) {
                val direct = java.io.File(parent, "$baseName.$ext")
                if (direct.exists() && direct.isFile) {
                    return Uri.fromFile(direct)
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun loadQueueIntoController(ctrl: MediaController) {
        val uris = if (playlistUris.isNotEmpty()) playlistUris else listOfNotNull(mediaUri)
        if (uris.isEmpty()) return

        val safeIndex = currentTrackIndex.coerceIn(0, uris.lastIndex)
        val items = uris.mapIndexed { idx, uri ->
            val title = playlistTitles.getOrElse(idx) { uri.lastPathSegment ?: "Track" }
            val isAudio = playlistIsAudio.getOrElse(idx) { currentIsAudio }
            buildMediaItem(
                uri = uri,
                title = title,
                isAudio = isAudio,
                subUri = if (idx == safeIndex) subtitleUri else null,
                extAudio = if (idx == safeIndex) externalAudioUri else null,
                probeSidecar = (idx == safeIndex)
            )
        }

        val activeUri = uris[safeIndex]
        val activeIsAudio = playlistIsAudio.getOrElse(safeIndex) { currentIsAudio }
        val resumePos = if (!activeIsAudio) {
            AppPreferences.getClampedResumePosition(this, activeUri.toString())
        } else {
            0L
        }

        ctrl.shuffleModeEnabled = shuffleEnabled
        ctrl.repeatMode = when (repeatMode) {
            "all" -> Player.REPEAT_MODE_ALL
            "one" -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
        ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled)
            .build()

        ctrl.setMediaItems(items, safeIndex, resumePos)
        ctrl.prepare()
        ctrl.playWhenReady = true
        updateSubtitleButtonUi()
    }

    private fun reloadMediaWithTracks() {
        val ctrl = player ?: return
        val uri = mediaUri ?: return
        val resumePosition = ctrl.currentPosition.coerceAtLeast(0L)
        val updatedItem = buildMediaItem(
            uri = uri,
            title = mediaTitle,
            isAudio = currentIsAudio,
            subUri = subtitleUri,
            extAudio = externalAudioUri,
            probeSidecar = true
        )
        val idx = ctrl.currentMediaItemIndex.takeIf { it in 0 until ctrl.mediaItemCount } ?: 0
        ctrl.replaceMediaItem(idx, updatedItem)
        ctrl.seekTo(idx, resumePosition)
        ctrl.prepare()
    }

    private fun applySafeAreaInsetsForFullscreen() {
        val density = resources.displayMetrics.density
        val padH = (16 * density).toInt()
        val padTopBase = (14 * density).toInt()
        val padBottomBase = (14 * density).toInt()
        val unlockMarginBase = (18 * density).toInt()

        ViewCompat.setOnApplyWindowInsetsListener(binding.playerRoot) { _, windowInsets ->
            val sysBars = windowInsets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars())
            val cutout = windowInsets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.displayCutout())
            val safe = Insets.max(sysBars, cutout)

            binding.topControls.setPadding(
                safe.left + padH,
                safe.top + padTopBase,
                safe.right + padH,
                (18 * density).toInt()
            )
            binding.bottomControls.setPadding(
                safe.left + padH,
                (18 * density).toInt(),
                safe.right + padH,
                safe.bottom + padBottomBase
            )
            (binding.btnUnlock.layoutParams as? ViewGroup.MarginLayoutParams)?.let { lp ->
                lp.topMargin = safe.top + unlockMarginBase
                lp.marginStart = safe.left + unlockMarginBase
                binding.btnUnlock.layoutParams = lp
            }
            windowInsets
        }
        ViewCompat.requestApplyInsets(binding.playerRoot)
    }

    private fun setImmersiveSystemBars(hidden: Boolean) {
        val controller = WindowInsetsControllerCompat(window, binding.playerRoot)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (hidden) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun exitToLibrary() {
        val ctrl = player
        mediaUri?.let { uri ->
            if (ctrl != null) {
                AppPreferences.saveResumePosition(
                    this,
                    uri.toString(),
                    ctrl.currentPosition,
                    ctrl.duration
                )
            }
        }
        val keepBg = (currentIsAudio || videoBgPlayEnabled) &&
            (ctrl?.isPlaying == true || ctrl?.playWhenReady == true)
        if (!keepBg) {
            ctrl?.pause()
        }
        exitingViaBack = true
        finish()
    }

    private fun setupControls() {
        binding.btnBack.setOnClickListener { exitToLibrary() }

        binding.btnPlayPause.setOnClickListener {
            val ctrl = player ?: return@setOnClickListener
            if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
        }

        binding.btnRewind.setOnClickListener {
            val ctrl = player ?: return@setOnClickListener
            ctrl.seekTo((ctrl.currentPosition - seekStepMs).coerceAtLeast(0L))
            showHud("-${seekStepMs / 1000}s")
        }

        binding.btnForward.setOnClickListener {
            val ctrl = player ?: return@setOnClickListener
            ctrl.seekTo((ctrl.currentPosition + seekStepMs).coerceAtMost(ctrl.duration.coerceAtLeast(0L)))
            showHud("+${seekStepMs / 1000}s")
        }

        binding.btnDecoder.setOnClickListener {
            decoderMode = when (decoderMode) {
                "HW" -> "HW+"
                "HW+" -> "SW"
                else -> "HW"
            }
            binding.btnDecoder.text = decoderMode
            AppPreferences.setDecoderMode(this, decoderMode)
            autoFallbackAttemptsForTrack = 0
            sendDecoderSwitchCommand(decoderMode)
            val modeLabel = if (decoderMode == "SW") "SW (FFmpeg)" else decoderMode
            showHud("Decoder: $modeLabel")
            Toast.makeText(this, "Decoder switched to $modeLabel", Toast.LENGTH_SHORT).show()
        }

        binding.btnAudioTrack.setOnClickListener { showAudioTrackDialog() }

        binding.btnColorGrade.setOnClickListener {
            val grades = listOf(
                Triple("Standard", Color.TRANSPARENT, false),
                Triple("Cinema Warm", Color.argb(38, 245, 158, 11), true),
                Triple("Vivid Cyan", Color.argb(32, 34, 211, 238), true),
                Triple("Night Amber", Color.argb(60, 217, 119, 6), true),
                Triple("Midnight Blue", Color.argb(45, 15, 23, 42), true)
            )
            colorGradeIndex = (colorGradeIndex + 1) % grades.size
            val (label, tintOverlay, showOverlay) = grades[colorGradeIndex]
            binding.viewColorGradeOverlay.setBackgroundColor(tintOverlay)
            binding.viewColorGradeOverlay.visibility = if (showOverlay) View.VISIBLE else View.GONE
            ImageViewCompat.setImageTintList(
                binding.btnColorGrade,
                ColorStateList.valueOf(
                    ContextCompat.getColor(
                        this,
                        if (showOverlay) R.color.mx_cyan else R.color.mx_amber
                    )
                )
            )
            showHud("Color: $label")
        }

        binding.btnBookmark.setOnClickListener {
            showBookmarksDialog()
        }

        binding.btnRotate.setOnClickListener {
            userOverrodeOrientation = true
            isLandscapeLocked = !isLandscapeLocked
            requestedOrientation = if (isLandscapeLocked) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            }
            showHud(if (isLandscapeLocked) "Landscape" else "Portrait")
        }

        binding.btnSpeed.setOnClickListener {
            val speeds = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f, 3.0f)
            val nextIdx = (speeds.indexOf(currentSpeed) + 1) % speeds.size
            currentSpeed = speeds[nextIdx]
            binding.btnSpeed.text = "${currentSpeed}x"
            player?.playbackParameters = PlaybackParameters(currentSpeed)
            updatePlaybackThemeAndAudioStage()
        }

        binding.btnAspect.setOnClickListener {
            val modes = listOf(
                AspectRatioFrameLayout.RESIZE_MODE_FIT to "FIT",
                AspectRatioFrameLayout.RESIZE_MODE_FILL to "FILL",
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM to "CROP"
            )
            currentAspectIndex = (currentAspectIndex + 1) % modes.size
            val (mode, label) = modes[currentAspectIndex]
            binding.playerView.resizeMode = mode
            binding.btnAspect.text = label
            showHud("Aspect: $label")
        }

        binding.btnPlayerTheme.setOnClickListener {
            val isLightNow = AppPreferences.getThemeMode(this) == "light"
            val nextMode = if (isLightNow) "dark" else "light"
            AppPreferences.setThemeMode(this, nextMode)
            showHud(if (nextMode == "light") "Studio Daylight Theme" else "Obsidian Dark Theme")
        }

        binding.btnAbLoop.setOnClickListener {
            val pos = player?.currentPosition ?: 0L
            when {
                pointAMs == null -> {
                    pointAMs = pos
                    ImageViewCompat.setImageTintList(
                        binding.btnAbLoop,
                        ColorStateList.valueOf(ContextCompat.getColor(this, R.color.mx_primary_light))
                    )
                    showHud("Loop A Set")
                }
                pointBMs == null -> {
                    if (pos > (pointAMs ?: 0L)) {
                        pointBMs = pos
                        ImageViewCompat.setImageTintList(
                            binding.btnAbLoop,
                            ColorStateList.valueOf(ContextCompat.getColor(this, R.color.mx_primary_light))
                        )
                        showHud("A-B Loop Active")
                    }
                }
                else -> {
                    pointAMs = null
                    pointBMs = null
                    ImageViewCompat.setImageTintList(
                        binding.btnAbLoop,
                        ColorStateList.valueOf(ContextCompat.getColor(this, R.color.mx_text_primary))
                    )
                    showHud("A-B Loop Off")
                }
            }
        }

        binding.btnSubtitle.setOnClickListener {
            showSubtitleDialog()
        }

        binding.btnEqualizer.setOnClickListener { showEqualizerDialog() }

        binding.btnShuffle.setOnClickListener {
            shuffleEnabled = !shuffleEnabled
            AppPreferences.setShuffleEnabled(this, shuffleEnabled)
            player?.shuffleModeEnabled = shuffleEnabled
            updateQueueAndModeButtonsUi()
            showHud(if (shuffleEnabled) "Shuffle ON" else "Shuffle OFF")
        }

        binding.btnPrevTrack.setOnClickListener {
            playPrevTrack()
        }

        binding.btnNextTrack.setOnClickListener {
            playNextTrack()
        }

        binding.btnRepeatTrack.setOnClickListener {
            repeatMode = when (repeatMode) {
                "off" -> "all"
                "all" -> "one"
                else -> "off"
            }
            AppPreferences.setRepeatMode(this, repeatMode)
            player?.repeatMode = when (repeatMode) {
                "all" -> Player.REPEAT_MODE_ALL
                "one" -> Player.REPEAT_MODE_ONE
                else -> Player.REPEAT_MODE_OFF
            }
            updateQueueAndModeButtonsUi()
            val label = when (repeatMode) {
                "all" -> "Repeat All"
                "one" -> "Repeat One"
                else -> "Repeat Off"
            }
            showHud(label)
        }

        binding.btnBgPlay.setOnClickListener {
            videoBgPlayEnabled = !videoBgPlayEnabled
            AppPreferences.setVideoBgPlayEnabled(this, videoBgPlayEnabled)
            updateQueueAndModeButtonsUi()
            ensureNotificationPermissionIfNeeded()
            showHud(
                if (videoBgPlayEnabled) "BG Audio ON (Minimize keeps sound)"
                else "PiP Mode ON (Minimize shows mini video)"
            )
        }

        binding.btnZoom.setOnClickListener {
            val presets = listOf(1.0f, 1.25f, 1.5f, 2.0f, 3.0f)
            val next = presets.firstOrNull { it > currentZoomScale + 0.04f } ?: 1.0f
            applyZoomScale(next, showFeedback = true)
        }

        binding.btnPip.setOnClickListener {
            enterPipSafely()
        }

        binding.btnMoreControls.setOnClickListener {
            moreControlsExpanded = !moreControlsExpanded
            updateMoreControlsUi()
        }

        binding.btnLock.setOnClickListener {
            isLocked = true
            moreControlsExpanded = false
            updateMoreControlsUi()
            binding.topControls.visibility = View.GONE
            binding.bottomControls.visibility = View.GONE
            binding.btnUnlock.visibility = View.VISIBLE
            setImmersiveSystemBars(hidden = true)
        }

        binding.btnUnlock.setOnClickListener {
            isLocked = false
            controlsVisible = true
            binding.btnUnlock.visibility = View.GONE
            binding.topControls.visibility = View.VISIBLE
            binding.bottomControls.visibility = View.VISIBLE
            setImmersiveSystemBars(hidden = false)
        }

        binding.seekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) {
                    binding.tvPosition.text = MediaFormatter.formatDuration(progress.toLong())
                }
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) {
                isSeekingByUser = true
            }

            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                isSeekingByUser = false
                player?.seekTo(seekBar?.progress?.toLong() ?: 0L)
            }
        })
    }

    private fun showAudioTrackDialog() {
        val ctrl = player ?: return
        val audioGroups = ctrl.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }

        val labels = mutableListOf<String>()
        val selections = mutableListOf<Pair<androidx.media3.common.TrackGroup, Int>>()

        audioGroups.forEachIndexed { groupIdx, group ->
            for (trackIdx in 0 until group.length) {
                val format = group.getTrackFormat(trackIdx)
                val lang = format.language?.uppercase() ?: "TRACK ${groupIdx + 1}"
                val codec = format.sampleMimeType?.substringAfter('/')?.uppercase() ?: "AUDIO"
                val channels = if (format.channelCount > 0) "${format.channelCount}ch" else ""
                val selectedTag = if (group.isTrackSelected(trackIdx)) " (Active)" else ""
                labels.add("$lang · $codec $channels$selectedTag".trim())
                selections.add(group.mediaTrackGroup to trackIdx)
            }
        }

        AlertDialog.Builder(this)
            .setTitle("Audio Language & External File")
            .setItems(labels.toTypedArray()) { _, which ->
                val (trackGroup, trackIdx) = selections[which]
                ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
                    .buildUpon()
                    .setOverrideForType(TrackSelectionOverride(trackGroup, trackIdx))
                    .build()
                Toast.makeText(this, "Audio: ${labels[which]}", Toast.LENGTH_SHORT).show()
            }
            .setNeutralButton("+ Select Audio File") { _, _ ->
                externalAudioPickerLauncher.launch(arrayOf("audio/*", "*/*"))
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun updateSubtitleButtonUi() {
        binding.btnSubtitle.visibility = if (currentIsAudio) View.GONE else View.VISIBLE
        if (subtitlesEnabled) {
            val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
            binding.btnSubtitle.setBackgroundResource(R.drawable.bg_btn_gradient_amber)
            binding.btnSubtitle.text = "CC On"
            binding.btnSubtitle.setTextColor(inkDark)
            binding.btnSubtitle.iconTint = ColorStateList.valueOf(inkDark)
        } else {
            val isVideo = !currentIsAudio
            val muted = if (isVideo) Color.parseColor("#CBD5E1") else ContextCompat.getColor(this, R.color.mx_text_muted)
            binding.btnSubtitle.setBackgroundResource(
                if (isVideo) R.drawable.bg_player_video_btn else R.drawable.bg_icon_btn
            )
            binding.btnSubtitle.text = "CC Off"
            binding.btnSubtitle.setTextColor(muted)
            binding.btnSubtitle.iconTint = ColorStateList.valueOf(muted)
        }
        binding.btnSubtitle.contentDescription =
            if (subtitlesEnabled) "Subtitles ON" else "Subtitles OFF"
    }

    private fun applySubtitlePreference(showFeedback: Boolean) {
        val ctrl = player
        if (ctrl != null) {
            ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
                .buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled)
                .build()
        }
        AppPreferences.setSubtitlesEnabled(this, subtitlesEnabled)
        updateSubtitleButtonUi()
        if (showFeedback) {
            showHud(if (subtitlesEnabled) "Subtitles ON" else "Subtitles OFF")
        }
    }

    private fun showSubtitleDialog() {
        val ctrl = player ?: return
        val textGroups = ctrl.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }

        val labels = mutableListOf<String>()
        val selections = mutableListOf<Pair<androidx.media3.common.TrackGroup, Int>?>()

        // Option 0: Always offer instant Off / On toggle for video-bundled & sidecar subtitles
        labels.add(if (!subtitlesEnabled) "Subtitles OFF (Active)" else "Turn Subtitles OFF")
        selections.add(null)

        textGroups.forEachIndexed { groupIdx, group ->
            for (trackIdx in 0 until group.length) {
                val format = group.getTrackFormat(trackIdx)
                val lang = format.language?.uppercase()
                    ?: format.label
                    ?: "SUBTITLE ${groupIdx + 1}"
                val mime = format.sampleMimeType?.substringAfter('/')?.uppercase() ?: "TEXT"
                val activeTag = if (subtitlesEnabled && group.isTrackSelected(trackIdx)) " (Active)" else ""
                labels.add("$lang · $mime$activeTag".trim())
                selections.add(group.mediaTrackGroup to trackIdx)
            }
        }

        if (textGroups.isEmpty()) {
            labels.add(
                if (subtitlesEnabled) "Auto-Enable Embedded Subtitles (ON)"
                else "Enable Embedded Subtitles"
            )
            selections.add(null)
        }

        AlertDialog.Builder(this)
            .setTitle("Subtitles (On / Off & Tracks)")
            .setItems(labels.toTypedArray()) { _, which ->
                val choice = selections[which]
                if (which == 0) {
                    subtitlesEnabled = false
                    applySubtitlePreference(showFeedback = true)
                } else if (choice != null) {
                    val (trackGroup, trackIdx) = choice
                    subtitlesEnabled = true
                    AppPreferences.setSubtitlesEnabled(this, true)
                    ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
                        .buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .setOverrideForType(TrackSelectionOverride(trackGroup, trackIdx))
                        .build()
                    updateSubtitleButtonUi()
                    showHud("Subtitles: ${labels[which].removeSuffix(" (Active)")}")
                } else {
                    subtitlesEnabled = true
                    applySubtitlePreference(showFeedback = true)
                }
            }
            .setNeutralButton("+ Load .SRT / .VTT File") { _, _ ->
                subtitlePickerLauncher.launch(arrayOf("*/*"))
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showBookmarksDialog() {
        val uriKey = mediaUri?.toString() ?: return
        val bookmarks = AppPreferences.getBookmarks(this, uriKey)
        val labels = bookmarks.map { bm ->
            "${MediaFormatter.formatDuration(bm.timeMs)}  ·  ${bm.label}"
        }.toTypedArray()

        AlertDialog.Builder(this)
            .setTitle("Scene Bookmarks")
            .apply {
                if (labels.isNotEmpty()) {
                    setItems(labels) { _, which ->
                        val target = bookmarks[which]
                        player?.seekTo(target.timeMs)
                        showHud("Jump ${MediaFormatter.formatDuration(target.timeMs)}")
                    }
                } else {
                    setMessage("No bookmarks saved yet for this media.")
                }
            }
            .setPositiveButton("+ Bookmark Here") { _, _ ->
                val posMs = player?.currentPosition ?: 0L
                val label = "Scene ${MediaFormatter.formatDuration(posMs)}"
                AppPreferences.addBookmark(this, uriKey, posMs, label)
                Toast.makeText(this, "Saved $label", Toast.LENGTH_SHORT).show()
            }
            .apply {
                if (bookmarks.isNotEmpty()) {
                    setNeutralButton("Clear Last") { _, _ ->
                        AppPreferences.removeBookmark(this@PlayerActivity, uriKey, bookmarks.lastIndex)
                        Toast.makeText(this@PlayerActivity, "Removed last bookmark", Toast.LENGTH_SHORT).show()
                    }
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showEqualizerDialog() {
        val ctrl = player ?: return
        val future = ctrl.sendCustomCommand(
            SessionCommand(PlaybackService.ACTION_GET_ATMOS_STATE, Bundle.EMPTY),
            Bundle.EMPTY
        )
        future.addListener({
            val res = (try {
                future.get().extras
            } catch (_: Exception) {
                null
            }) ?: Bundle.EMPTY

            var atmosEnabled = res.getBoolean(PlaybackService.ARG_ATMOS_ENABLED, AppPreferences.isAtmosEnabled(this))
            var atmosOutput = res.getString(PlaybackService.ARG_ATMOS_OUTPUT) ?: AppPreferences.getAtmosOutput(this)
            var atmosMode = res.getString(PlaybackService.ARG_ATMOS_MODE) ?: AppPreferences.getAtmosMode(this)
            var surroundPct = res.getInt(PlaybackService.ARG_ATMOS_SURROUND, AppPreferences.getAtmosSurround(this))
            var heightPct = res.getInt(PlaybackService.ARG_ATMOS_HEIGHT, AppPreferences.getAtmosHeight(this))
            var dialogPct = res.getInt(PlaybackService.ARG_ATMOS_DIALOG, AppPreferences.getAtmosDialog(this))
            var vBassPct = res.getInt(PlaybackService.ARG_ATMOS_VIRTUAL_BASS, AppPreferences.getAtmosVirtualBass(this))
            var levelerOn = res.getBoolean(PlaybackService.ARG_ATMOS_LEVELER, AppPreferences.isAtmosLevelerEnabled(this))
            val detectedOutput = res.getString(PlaybackService.RES_ATMOS_DETECTED_OUTPUT) ?: "speakers"
            currentBoostPercent = res.getInt(PlaybackService.RES_BOOST_PERCENT, currentBoostPercent)

            val sheetBinding = DialogAudioStudioBinding.inflate(layoutInflater)
            val dialog = BottomSheetDialog(this)
            dialog.setContentView(sheetBinding.root)
            dialog.setOnShowListener {
                dialog.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)
                    ?.setBackgroundColor(Color.TRANSPARENT)
            }

            fun pushAtmosToService() {
                val args = Bundle().apply {
                    putBoolean(PlaybackService.ARG_ATMOS_ENABLED, atmosEnabled)
                    putString(PlaybackService.ARG_ATMOS_OUTPUT, atmosOutput)
                    putString(PlaybackService.ARG_ATMOS_MODE, atmosMode)
                    putInt(PlaybackService.ARG_ATMOS_SURROUND, surroundPct)
                    putInt(PlaybackService.ARG_ATMOS_HEIGHT, heightPct)
                    putInt(PlaybackService.ARG_ATMOS_DIALOG, dialogPct)
                    putInt(PlaybackService.ARG_ATMOS_VIRTUAL_BASS, vBassPct)
                    putBoolean(PlaybackService.ARG_ATMOS_LEVELER, levelerOn)
                }
                ctrl.sendCustomCommand(
                    SessionCommand(PlaybackService.ACTION_APPLY_ATMOS, Bundle.EMPTY),
                    args
                )
            }

            fun refreshStudioUi() {
                val resolvedTarget = when (atmosOutput) {
                    "headphones" -> "headphones"
                    "speakers" -> "speakers"
                    else -> detectedOutput
                }
                sheetBinding.tvAtmosLiveRoute.text = if (!atmosEnabled || atmosMode == "off") {
                    "Dolby Atmos Bypassed"
                } else if (resolvedTarget == "speakers") {
                    "${if (atmosOutput == "auto") "Auto -> " else ""}Speakers: Crosstalk + Virtual Bass"
                } else {
                    "${if (atmosOutput == "auto") "Auto -> " else ""}Headphones: HRTF + Height Stage"
                }

                sheetBinding.switchAtmosEnabled.isChecked = atmosEnabled && atmosMode != "off"
                sheetBinding.switchAtmosLeveler.isChecked = levelerOn

                val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
                val primaryText = ContextCompat.getColor(this, R.color.mx_text_primary)
                val mutedText = ContextCompat.getColor(this, R.color.mx_text_muted)

                sheetBinding.btnTargetAuto.setBackgroundResource(
                    if (atmosOutput == "auto") R.drawable.bg_btn_gradient_emerald else R.drawable.bg_icon_btn
                )
                sheetBinding.btnTargetAuto.setTextColor(if (atmosOutput == "auto") inkDark else primaryText)

                sheetBinding.btnTargetHeadphones.setBackgroundResource(
                    if (atmosOutput == "headphones") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
                )
                sheetBinding.btnTargetHeadphones.setTextColor(if (atmosOutput == "headphones") inkDark else primaryText)

                sheetBinding.btnTargetSpeakers.setBackgroundResource(
                    if (atmosOutput == "speakers") R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
                )
                sheetBinding.btnTargetSpeakers.setTextColor(if (atmosOutput == "speakers") inkDark else primaryText)

                val modeViews = listOf(
                    "movie" to sheetBinding.btnModeMovie,
                    "music" to sheetBinding.btnModeMusic,
                    "game" to sheetBinding.btnModeGame,
                    "voice" to sheetBinding.btnModeVoice,
                    "off" to sheetBinding.btnModeOff
                )
                for ((modeId, tv) in modeViews) {
                    val isSelected = if (!atmosEnabled) modeId == "off" else atmosMode == modeId
                    tv.setBackgroundResource(if (isSelected) R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn)
                    tv.setTextColor(
                        when {
                            isSelected -> inkDark
                            modeId == "off" -> mutedText
                            else -> primaryText
                        }
                    )
                }

                sheetBinding.seekSurround.progress = surroundPct
                sheetBinding.tvSurroundVal.text = "${surroundPct}%"
                sheetBinding.seekHeight.progress = heightPct
                sheetBinding.tvHeightVal.text = "${heightPct}%"
                sheetBinding.seekDialog.progress = dialogPct
                sheetBinding.tvDialogVal.text = "${dialogPct}%"
                sheetBinding.seekVirtualBass.progress = vBassPct
                sheetBinding.tvVirtualBassVal.text = "${vBassPct}%"

                sheetBinding.btnSoundAlivePreset.text = AppPreferences.getSoundAlivePreset(this)
                sheetBinding.seekVolumeBoost.progress = (currentBoostPercent - 100).coerceIn(0, 100)
                sheetBinding.tvBoostVal.text = "${currentBoostPercent}%"
            }

            refreshStudioUi()

            sheetBinding.switchAtmosEnabled.setOnCheckedChangeListener { _, isChecked ->
                atmosEnabled = isChecked
                if (isChecked && atmosMode == "off") {
                    atmosMode = "movie"
                }
                pushAtmosToService()
                refreshStudioUi()
            }

            sheetBinding.btnTargetAuto.setOnClickListener {
                atmosOutput = "auto"
                pushAtmosToService()
                refreshStudioUi()
            }
            sheetBinding.btnTargetHeadphones.setOnClickListener {
                atmosOutput = "headphones"
                pushAtmosToService()
                refreshStudioUi()
            }
            sheetBinding.btnTargetSpeakers.setOnClickListener {
                atmosOutput = "speakers"
                pushAtmosToService()
                refreshStudioUi()
            }

            fun selectAtmosMode(mode: String) {
                atmosMode = mode
                if (mode == "off") {
                    atmosEnabled = false
                } else {
                    atmosEnabled = true
                    when (mode) {
                        "movie" -> { surroundPct = 68; heightPct = 62; dialogPct = 54; vBassPct = 56; levelerOn = true }
                        "music" -> { surroundPct = 52; heightPct = 48; dialogPct = 22; vBassPct = 44; levelerOn = false }
                        "game" -> { surroundPct = 84; heightPct = 70; dialogPct = 38; vBassPct = 58; levelerOn = true }
                        "voice" -> { surroundPct = 24; heightPct = 28; dialogPct = 82; vBassPct = 14; levelerOn = true }
                    }
                }
                pushAtmosToService()
                refreshStudioUi()
            }

            sheetBinding.btnModeMovie.setOnClickListener { selectAtmosMode("movie") }
            sheetBinding.btnModeMusic.setOnClickListener { selectAtmosMode("music") }
            sheetBinding.btnModeGame.setOnClickListener { selectAtmosMode("game") }
            sheetBinding.btnModeVoice.setOnClickListener { selectAtmosMode("voice") }
            sheetBinding.btnModeOff.setOnClickListener { selectAtmosMode("off") }

            fun bindAtmosSeekBar(bar: SeekBar, onUpdate: (Int) -> Unit) {
                bar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                        if (!fromUser) return
                        atmosEnabled = true
                        atmosMode = "custom"
                        onUpdate(progress)
                        pushAtmosToService()
                        refreshStudioUi()
                    }
                    override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                    override fun onStopTrackingTouch(seekBar: SeekBar?) {}
                })
            }

            bindAtmosSeekBar(sheetBinding.seekSurround) { surroundPct = it }
            bindAtmosSeekBar(sheetBinding.seekHeight) { heightPct = it }
            bindAtmosSeekBar(sheetBinding.seekDialog) { dialogPct = it }
            bindAtmosSeekBar(sheetBinding.seekVirtualBass) { vBassPct = it }

            sheetBinding.switchAtmosLeveler.setOnCheckedChangeListener { _, isChecked ->
                levelerOn = isChecked
                pushAtmosToService()
                refreshStudioUi()
            }

            sheetBinding.btnSoundAlivePreset.setOnClickListener {
                val saPresets = arrayOf(
                    "Normal", "SoundAlive+", "Pop", "Classic", "Jazz", "Rock",
                    "Bass Boost", "Clear Vocal", "Concert Hall", "Tube Amp Pro", "Cinema", "Night Mode"
                )
                val curIdx = saPresets.indexOf(AppPreferences.getSoundAlivePreset(this)).coerceAtLeast(0)
                AlertDialog.Builder(this)
                    .setTitle("Samsung SoundAlive Preset")
                    .setSingleChoiceItems(saPresets, curIdx) { dlg, which ->
                        val chosen = saPresets[which]
                        val (bassStrength, virtStrength, deepStrength) = when (chosen) {
                            "SoundAlive+" -> Triple(240, 260, 320)
                            "Bass Boost" -> Triple(650, 150, 620)
                            "Concert Hall" -> Triple(300, 700, 340)
                            "Tube Amp Pro" -> Triple(320, 200, 380)
                            "Cinema" -> Triple(420, 500, 520)
                            "Normal" -> Triple(0, 0, 0)
                            else -> Triple(180, 180, 300)
                        }
                        val args = Bundle().apply {
                            putString(PlaybackService.ARG_SA_PRESET, chosen)
                            putInt(PlaybackService.ARG_SA_BASS, bassStrength)
                            putInt(PlaybackService.ARG_SA_DEEP_BASS, deepStrength)
                            putInt(PlaybackService.ARG_SA_VIRTUALIZER, virtStrength)
                            putBoolean(PlaybackService.ARG_SA_LIMITER, true)
                        }
                        ctrl.sendCustomCommand(
                            SessionCommand(PlaybackService.ACTION_APPLY_SOUND_ALIVE, Bundle.EMPTY),
                            args
                        )
                        sheetBinding.btnSoundAlivePreset.text = chosen
                        dlg.dismiss()
                    }
                    .show()
            }

            sheetBinding.seekVolumeBoost.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (!fromUser) return
                    currentBoostPercent = 100 + progress.coerceIn(0, 100)
                    sheetBinding.tvBoostVal.text = "${currentBoostPercent}%"
                    if (currentBoostPercent > 100) {
                        val maxSysVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, maxSysVol, 0)
                        player?.volume = 1f
                    }
                    sendBoostToService(currentBoostPercent)
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                override fun onStopTrackingTouch(seekBar: SeekBar?) {}
            })

            sheetBinding.btnOpenFullAudioStudio.setOnClickListener {
                dialog.dismiss()
                startActivity(Intent(this, AudioStudioActivity::class.java))
            }

            sheetBinding.btnCloseAudioStudio.setOnClickListener {
                dialog.dismiss()
            }

            dialog.show()
        }, ContextCompat.getMainExecutor(this))
    }

    private fun sendBoostToService(boostPct: Int) {
        val args = Bundle().apply { putInt(PlaybackService.ARG_BOOST_PERCENT, boostPct) }
        player?.sendCustomCommand(
            SessionCommand(PlaybackService.ACTION_SET_BOOST, Bundle.EMPTY),
            args
        )
    }

    private enum class GestureAxis {
        NONE, SEEK, BRIGHTNESS, VOLUME
    }

    private val hudHideRunnable = Runnable {
        binding.tvGestureHud.visibility = View.GONE
        binding.llBrightnessHud.visibility = View.GONE
        binding.llVolumeHud.visibility = View.GONE
    }

    private fun updateVerticalHudMeter(isVolume: Boolean, barPercent: Int, labelText: String, isBoost: Boolean = false) {
        if (isInPipMode) return
        val maxTrackPx = (96f * resources.displayMetrics.density).toInt().coerceAtLeast(1)
        val fillPx = ((barPercent.coerceIn(0, 100) / 100f) * maxTrackPx).toInt().coerceAtLeast(0)
        if (isVolume) {
            binding.llVolumeHud.visibility = View.VISIBLE
            binding.llBrightnessHud.visibility = View.GONE
            binding.tvVolumePct.text = labelText
            val accentColor = ContextCompat.getColor(
                this,
                if (isBoost) R.color.mx_amber else R.color.mx_primary_light
            )
            binding.tvVolumePct.setTextColor(accentColor)
            binding.viewVolumeFill.setBackgroundColor(accentColor)
            binding.viewVolumeFill.layoutParams = binding.viewVolumeFill.layoutParams.apply {
                height = fillPx
            }
            binding.viewVolumeFill.requestLayout()
        } else {
            binding.llBrightnessHud.visibility = View.VISIBLE
            binding.llVolumeHud.visibility = View.GONE
            binding.tvBrightnessPct.text = labelText
            binding.viewBrightnessFill.layoutParams = binding.viewBrightnessFill.layoutParams.apply {
                height = fillPx
            }
            binding.viewBrightnessFill.requestLayout()
        }
    }

    private fun setupTouchGestures() {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop.toFloat()
        val edgeGuardPx = (24f * resources.displayMetrics.density)
        var activeAxis = GestureAxis.NONE
        var startBrightness = 0.5f
        var startVirtualVolume = 0.5f
        var seekOriginPosMs = 0L
        var accumX = 0f
        var accumY = 0f
        var gestureIgnoredEdge = false

        val gestureDetector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent): Boolean {
                activeAxis = GestureAxis.NONE
                accumX = 0f
                accumY = 0f
                val height = binding.playerRoot.height.coerceAtLeast(1)
                gestureIgnoredEdge = e.y < edgeGuardPx || e.y > (height - edgeGuardPx)

                val lp = window.attributes
                startBrightness = if (lp.screenBrightness < 0f) 0.5f else lp.screenBrightness.coerceIn(0.01f, 1.0f)

                val maxSysVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                val curSysVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                val finePlayerVol = (player?.volume ?: 1f).coerceIn(0f, 1f)
                val baseFraction = ((curSysVol.toFloat() * finePlayerVol) / maxSysVol.toFloat()).coerceIn(0f, 1f)
                startVirtualVolume = if (currentBoostPercent > 100 && curSysVol >= maxSysVol) {
                    (currentBoostPercent / 100f).coerceIn(1f, 2f)
                } else {
                    baseFraction
                }
                seekOriginPosMs = player?.currentPosition ?: 0L
                return true
            }

            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (!isLocked) {
                    controlsVisible = !controlsVisible
                    if (!controlsVisible) {
                        moreControlsExpanded = false
                        updateMoreControlsUi()
                    }
                    val vis = if (controlsVisible) View.VISIBLE else View.GONE
                    binding.topControls.visibility = vis
                    binding.bottomControls.visibility = vis
                    setImmersiveSystemBars(hidden = !controlsVisible)
                }
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (isLocked) return true
                val ctrl = player ?: return true
                val width = binding.playerRoot.width.coerceAtLeast(1)
                when {
                    e.x < width * 0.35f -> {
                        ctrl.seekTo((ctrl.currentPosition - seekStepMs).coerceAtLeast(0L))
                        showHud("-${seekStepMs / 1000}s")
                    }
                    e.x > width * 0.65f -> {
                        ctrl.seekTo((ctrl.currentPosition + seekStepMs).coerceAtMost(ctrl.duration.coerceAtLeast(0L)))
                        showHud("+${seekStepMs / 1000}s")
                    }
                    else -> {
                        if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
                        showHud(if (ctrl.isPlaying) "Playing" else "Paused")
                    }
                }
                return true
            }

            override fun onScroll(
                e1: MotionEvent?,
                e2: MotionEvent,
                distanceX: Float,
                distanceY: Float
            ): Boolean {
                if (isLocked || gestureIgnoredEdge || e1 == null) return false
                val width = binding.playerRoot.width.coerceAtLeast(1).toFloat()
                val height = binding.playerRoot.height.coerceAtLeast(1).toFloat()

                accumX += -distanceX
                accumY += distanceY

                if (activeAxis == GestureAxis.NONE) {
                    val totalDx = e2.x - e1.x
                    val totalDy = e1.y - e2.y
                    if (abs(totalDx) < touchSlop && abs(totalDy) < touchSlop) {
                        return false
                    }
                    activeAxis = when {
                        abs(totalDx) > abs(totalDy) * 1.35f -> GestureAxis.SEEK
                        e1.x < width * 0.5f -> GestureAxis.BRIGHTNESS
                        else -> GestureAxis.VOLUME
                    }
                }

                val effectiveVertSpan = (height * 0.68f).coerceAtLeast(240f)
                when (activeAxis) {
                    GestureAxis.SEEK -> {
                        val ctrl = player ?: return true
                        val dur = ctrl.duration.coerceAtLeast(0L)
                        val scrubSpanMs = minOf(maxOf(30_000f, dur * 0.45f), 150_000f)
                        val target = (seekOriginPosMs + ((e2.x - e1.x) / width) * scrubSpanMs).toLong().coerceIn(0L, dur)
                        ctrl.seekTo(target)
                        showHud(MediaFormatter.formatDuration(target))
                    }
                    GestureAxis.BRIGHTNESS -> {
                        val deltaB = (e1.y - e2.y) / effectiveVertSpan
                        val updated = (startBrightness + deltaB).coerceIn(0.01f, 1.0f)
                        val lp = window.attributes
                        lp.screenBrightness = updated
                        window.attributes = lp
                        val pct = (updated * 100f).roundToInt()
                        showHud("Brightness $pct%")
                        updateVerticalHudMeter(isVolume = false, barPercent = pct, labelText = "$pct%")
                    }
                    GestureAxis.VOLUME -> {
                        val maxBoostFrac = if (decoderMode == "HW") 1.0f else 2.0f
                        val deltaFrac = ((e1.y - e2.y) / effectiveVertSpan) * maxBoostFrac
                        val targetFrac = (startVirtualVolume + deltaFrac).coerceIn(0f, maxBoostFrac)
                        val maxSysVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                        val pct = (targetFrac * 100f).roundToInt().coerceIn(0, (maxBoostFrac * 100f).toInt())

                        if (targetFrac > 1.0f) {
                            if (audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) != maxSysVol) {
                                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, maxSysVol, 0)
                            }
                            player?.volume = 1.0f
                            currentBoostPercent = pct.coerceIn(100, 200)
                            sendBoostToService(currentBoostPercent)
                            showHud("Boost $pct%")
                            val barPct = ((pct / (maxBoostFrac * 100f)) * 100f).roundToInt()
                            updateVerticalHudMeter(isVolume = true, barPercent = barPct, labelText = "$pct%", isBoost = true)
                        } else {
                            if (currentBoostPercent != 100) {
                                currentBoostPercent = 100
                                sendBoostToService(100)
                            }
                            if (pct <= 0) {
                                if (audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) != 0) {
                                    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
                                }
                                player?.volume = 0f
                            } else {
                                // Fine sub-step interpolation ensures every 1% produces proportional audible change
                                val exactSysPos = (pct / 100f) * maxSysVol
                                val ceilStep = kotlin.math.ceil(exactSysPos.toDouble()).toInt().coerceIn(1, maxSysVol)
                                if (audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) != ceilStep) {
                                    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, ceilStep, 0)
                                }
                                player?.volume = (exactSysPos / ceilStep.toFloat()).coerceIn(0.05f, 1.0f)
                            }
                            showHud("Volume $pct%")
                            val barPct = ((pct / (maxBoostFrac * 100f)) * 100f).roundToInt()
                            updateVerticalHudMeter(isVolume = true, barPercent = barPct, labelText = "$pct%", isBoost = false)
                        }
                    }
                    GestureAxis.NONE -> {}
                }
                return true
            }
        })

        val scaleDetector = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                if (isLocked || isInPipMode) return false
                val nextZoom = (currentZoomScale * detector.scaleFactor).coerceIn(1.0f, 3.0f)
                applyZoomScale(nextZoom, showFeedback = true)
                return true
            }
        })

        binding.playerView.setOnTouchListener { v, event ->
            scaleDetector.onTouchEvent(event)
            if (event.pointerCount <= 1 && !scaleDetector.isInProgress) {
                gestureDetector.onTouchEvent(event)
            }
            if (event.actionMasked == MotionEvent.ACTION_UP) {
                v.performClick()
            }
            if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
                activeAxis = GestureAxis.NONE
                handler.removeCallbacks(hudHideRunnable)
                handler.postDelayed(hudHideRunnable, 750L)
            }
            true
        }
    }

    private fun applyZoomScale(scale: Float, showFeedback: Boolean) {
        currentZoomScale = scale.coerceIn(1.0f, 3.0f)
        val surface = binding.playerView.videoSurfaceView ?: binding.playerView
        surface.scaleX = currentZoomScale
        surface.scaleY = currentZoomScale
        val formatted = String.format(Locale.US, "%.2f", currentZoomScale)
            .trimEnd('0')
            .trimEnd('.') + "x"
        binding.btnZoom.text = formatted
        val tintColor = ContextCompat.getColor(
            this,
            if (currentZoomScale > 1.02f) R.color.mx_amber else R.color.mx_primary_light
        )
        binding.btnZoom.setTextColor(tintColor)
        binding.btnZoom.iconTint = ColorStateList.valueOf(tintColor)
        if (showFeedback) {
            showHud("Zoom ${(currentZoomScale * 100f).roundToInt()}%")
        }
    }

    private fun updateQueueAndModeButtonsUi() {
        val isVideo = !currentIsAudio
        val activeColor = ContextCompat.getColor(this, R.color.mx_amber)
        val emeraldColor = ContextCompat.getColor(this, R.color.mx_emerald)
        val defaultColor = if (isVideo) {
            ContextCompat.getColor(this, R.color.mx_white_fixed)
        } else {
            ContextCompat.getColor(this, R.color.mx_text_primary)
        }
        val mutedColor = if (isVideo) {
            Color.parseColor("#CBD5E1")
        } else {
            ContextCompat.getColor(this, R.color.mx_text_muted)
        }

        ImageViewCompat.setImageTintList(
            binding.btnShuffle,
            ColorStateList.valueOf(if (shuffleEnabled) emeraldColor else mutedColor)
        )

        when (repeatMode) {
            "all" -> {
                ImageViewCompat.setImageTintList(binding.btnRepeatTrack, ColorStateList.valueOf(activeColor))
                binding.tvRepeatOneBadge.visibility = View.GONE
            }
            "one" -> {
                ImageViewCompat.setImageTintList(binding.btnRepeatTrack, ColorStateList.valueOf(activeColor))
                binding.tvRepeatOneBadge.visibility = View.VISIBLE
            }
            else -> {
                ImageViewCompat.setImageTintList(binding.btnRepeatTrack, ColorStateList.valueOf(mutedColor))
                binding.tvRepeatOneBadge.visibility = View.GONE
            }
        }

        val hasQueue = playlistUris.size > 1
        binding.btnPrevTrack.alpha = if (hasQueue) 1.0f else 0.45f
        binding.btnNextTrack.alpha = if (hasQueue) 1.0f else 0.45f

        binding.btnBgPlay.visibility = if (currentIsAudio) View.GONE else View.VISIBLE
        ImageViewCompat.setImageTintList(
            binding.btnBgPlay,
            ColorStateList.valueOf(if (videoBgPlayEnabled) emeraldColor else defaultColor)
        )
    }

    private fun updateMoreControlsUi() {
        val isVideo = !currentIsAudio
        binding.expandableControlsTray.visibility =
            if (moreControlsExpanded) View.VISIBLE else View.GONE
        val inactiveColor = if (isVideo) {
            ContextCompat.getColor(this, R.color.mx_white_fixed)
        } else {
            ContextCompat.getColor(this, R.color.mx_text_primary)
        }
        val color = if (moreControlsExpanded) {
            ContextCompat.getColor(this, R.color.mx_ink_dark)
        } else {
            inactiveColor
        }
        val inactiveBg = if (isVideo) R.drawable.bg_player_video_btn else R.drawable.bg_icon_btn
        binding.btnMoreControls.setBackgroundResource(
            if (moreControlsExpanded) R.drawable.bg_btn_gradient_amber else inactiveBg
        )
        binding.btnMoreControls.setTextColor(color)
        binding.btnMoreControls.iconTint = ColorStateList.valueOf(color)
    }

    private fun playNextTrack() {
        val ctrl = player ?: return
        if (ctrl.mediaItemCount <= 1) {
            ctrl.seekTo(0L)
            ctrl.play()
            return
        }
        if (ctrl.hasNextMediaItem()) {
            ctrl.seekToNextMediaItem()
        } else {
            ctrl.seekTo(0, 0L)
        }
        ctrl.play()
    }

    private fun playPrevTrack() {
        val ctrl = player ?: return
        if (ctrl.mediaItemCount <= 1) {
            ctrl.seekTo(0L)
            ctrl.play()
            return
        }
        if (ctrl.hasPreviousMediaItem()) {
            ctrl.seekToPreviousMediaItem()
        } else {
            ctrl.seekTo(ctrl.mediaItemCount - 1, 0L)
        }
        ctrl.play()
    }

    private fun enterPipSafely() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            Toast.makeText(this, "PiP requires Android 8.0+", Toast.LENGTH_SHORT).show()
            return
        }
        val vs = player?.videoSize
        val aspect = if (vs != null && vs.width > 0 && vs.height > 0) {
            val ratio = vs.width.toFloat() / vs.height.toFloat()
            when {
                ratio < 0.45f -> Rational(1, 2)
                ratio > 2.35f -> Rational(235, 100)
                else -> Rational(vs.width, vs.height)
            }
        } else {
            Rational(16, 9)
        }
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(aspect)
            .build()
        enterPictureInPictureMode(params)
    }

    private fun showHud(text: String) {
        if (isInPipMode) return
        handler.removeCallbacks(hudHideRunnable)
        binding.tvGestureHud.text = text
        binding.tvGestureHud.visibility = View.VISIBLE
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        isInPipMode = isInPictureInPictureMode
        if (isInPictureInPictureMode) {
            moreControlsExpanded = false
            updateMoreControlsUi()
            binding.topControls.visibility = View.GONE
            binding.bottomControls.visibility = View.GONE
            binding.btnUnlock.visibility = View.GONE
            binding.tvGestureHud.visibility = View.GONE
            binding.llBrightnessHud.visibility = View.GONE
            binding.llVolumeHud.visibility = View.GONE
        } else {
            if (isLocked) {
                binding.btnUnlock.visibility = View.VISIBLE
            } else {
                val vis = if (controlsVisible) View.VISIBLE else View.GONE
                binding.topControls.visibility = vis
                binding.bottomControls.visibility = vis
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val isResumeTap = intent.getBooleanExtra(EXTRA_RESUME_ACTIVE_SESSION, false) &&
            intent.getStringExtra(EXTRA_MEDIA_URI) == null &&
            intent.data == null
        if (isResumeTap) {
            player?.let { syncStateFromActiveController(it) }
            return
        }
        loadIntentTrackAndQueue(intent)
        externalAudioUri = null
        subtitleUri = null
        hasAutoRotatedForVideo = false
        userOverrodeOrientation = false
        applyZoomScale(1.0f, showFeedback = false)
        updateQueueAndModeButtonsUi()
        ensureNotificationPermissionIfNeeded()
        player?.let { loadQueueIntoController(it) }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (exitingViaBack || player?.isPlaying != true) return
        // Music always plays in background with notification + lock screen controls;
        // Videos enter PiP unless Video BG Play is enabled.
        if (currentIsAudio || videoBgPlayEnabled) {
            Toast.makeText(this, "Playing in background audio mode", Toast.LENGTH_SHORT).show()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            enterPipSafely()
        }
    }

    override fun onStop() {
        super.onStop()
        val ctrl = player ?: return
        mediaUri?.let { uri ->
            AppPreferences.saveResumePosition(this, uri.toString(), ctrl.currentPosition, ctrl.duration)
        }
        // Only pause when backgrounded if it is a video without Background Play & not in PiP
        if (!exitingViaBack && !isChangingConfigurations && !isInPipMode && !currentIsAudio && !videoBgPlayEnabled) {
            ctrl.pause()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        val ctrl = player
        mediaUri?.let { uri ->
            if (ctrl != null) {
                AppPreferences.saveResumePosition(this, uri.toString(), ctrl.currentPosition, ctrl.duration)
            }
        }
        handler.removeCallbacksAndMessages(null)
        ctrl?.removeListener(playerListener)
        binding.playerView.player = null
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        player = null
    }
}
