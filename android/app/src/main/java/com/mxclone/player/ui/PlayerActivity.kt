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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.media.MediaMetadataRetriever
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
import android.view.ViewOutlineProvider
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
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
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.InternalIntentGuard
import com.mxclone.player.data.LiveTvClearKey
import com.mxclone.player.data.StreamClearKeyRegistry
import com.mxclone.player.data.StreamHeadersRegistry
import com.mxclone.player.databinding.ActivityPlayerBinding
import com.mxclone.player.databinding.BottomSheetMusicQueueBinding
import com.mxclone.player.databinding.DialogAudioStudioBinding
import com.mxclone.player.databinding.ItemQueueTrackBinding
import com.mxclone.player.model.MediaFormatter
import androidx.lifecycle.lifecycleScope
import com.mxclone.player.movies.IsaiDubDirectResolver
import com.mxclone.player.movies.MoviesdaDirectResolver
import com.mxclone.player.movies.NetMirrorDirectResolver
import com.mxclone.player.movies.MoviePlaybackCandidate
import com.mxclone.player.movies.MovieTorrentBridge
import com.mxclone.player.movies.MoviesNetworkClient
import com.mxclone.player.movies.MoviesPreferences
import com.mxclone.player.movies.StremioMoviesRepository
import com.mxclone.player.service.PlaybackService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.roundToInt

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_MEDIA_URI = "extra_media_uri"
        const val EXTRA_IS_AUDIO = "extra_is_audio"
        const val EXTRA_IS_LIVE_TV = "extra_is_live_tv"
        const val EXTRA_PLAYLIST_URIS = "extra_playlist_uris"
        const val EXTRA_PLAYLIST_TITLES = "extra_playlist_titles"
        const val EXTRA_PLAYLIST_IS_AUDIO = "extra_playlist_is_audio"
        const val EXTRA_PLAYLIST_REFERERS = "extra_playlist_referers"
        const val EXTRA_PLAYLIST_USER_AGENTS = "extra_playlist_user_agents"
        const val EXTRA_PLAYLIST_COOKIES = "extra_playlist_cookies"
        const val EXTRA_PLAYLIST_ORIGINS = "extra_playlist_origins"
        const val EXTRA_PLAYLIST_CLEAR_KEY_KIDS = "extra_playlist_clearkey_kids"
        const val EXTRA_PLAYLIST_CLEAR_KEY_KEYS = "extra_playlist_clearkey_keys"
        const val EXTRA_PLAYLIST_INDEX = "extra_playlist_index"
        const val EXTRA_RESUME_ACTIVE_SESSION = "extra_resume_active_session"

        const val EXTRA_IS_MOVIE_MODE = "extra_is_movie_mode"
        const val EXTRA_MOVIE_ID = "extra_movie_id"
        const val EXTRA_MOVIE_POSTER_URL = "extra_movie_poster_url"
        const val EXTRA_MOVIE_BACKDROP_URL = "extra_movie_backdrop_url"
        const val EXTRA_MOVIE_YEAR = "extra_movie_year"
        const val EXTRA_MOVIE_DESC = "extra_movie_desc"
        const val EXTRA_MOVIE_STREAM_TITLE = "extra_movie_stream_title"
        const val EXTRA_MOVIE_CANDIDATES_JSON = "extra_movie_candidates_json"
    }

    private lateinit var binding: ActivityPlayerBinding
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var player: MediaController? = null
    private lateinit var audioManager: AudioManager

    private var mediaUri: Uri? = null
    private var mediaTitle: String = "MX Studio Player"
    private var currentIsAudio: Boolean = false
    private var isLiveTvMode: Boolean = false
    private var isMovieMode: Boolean = false
    private var movieId: String = ""
    private var moviePosterUrl: String? = null
    private var movieBackdropUrl: String? = null
    private var movieYear: String? = null
    private var movieDesc: String? = null
    private var movieCandidates: List<MoviePlaybackCandidate> = emptyList()
    private var activeMovieCandidateIdx: Int = 0
    private var activeNetMirrorAudioIdx: Int = 0
    private var movieTorrentBridge: MovieTorrentBridge? = null
    private var movieResumeApplied: Boolean = false
    private var movieFirstFrameReady: Boolean = false
    private var movieFailoverCount: Int = 0
    private var directMovieWatchdog: Runnable? = null
    private var playlistUris: List<Uri> = emptyList()
    private var playlistTitles: List<String> = emptyList()
    private var playlistIsAudio: List<Boolean> = emptyList()
    private var currentTrackIndex: Int = 0
    private var resumeActiveSession: Boolean = false
    private var exitingViaBack: Boolean = false
    private val albumArtExecutor = Executors.newSingleThreadExecutor()
    private var loadedArtUri: Uri? = null
    private var musicAmbientRgb: Triple<Int, Int, Int>? = null
    private var musicArtistName: String = ""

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
    private var liveTvMimeRetryAttemptForTrack: Int = 0
    private var liveTvDecoderRetryAttemptForTrack: Int = 0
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

    private fun isCurrentStreamLive(ctrl: MediaController?): Boolean {
        if (isMovieMode) return false
        if (isLiveTvMode) return true
        if (ctrl != null && ctrl.isCurrentMediaItemLive) return true
        val scheme = mediaUri?.scheme
        val isHttp = scheme.equals("http", ignoreCase = true) || scheme.equals("https", ignoreCase = true)
        return isHttp && (ctrl == null || ctrl.duration <= 0L)
    }

    private val progressRunnable = object : Runnable {
        override fun run() {
            val ctrl = player
            if (ctrl != null) {
                val live = isCurrentStreamLive(ctrl)
                if (live) {
                    binding.seekBar.isEnabled = false
                    binding.seekBar.max = 100
                    binding.seekBar.progress = 100
                    if (lastPositionSec != -99L) {
                        lastPositionSec = -99L
                        binding.tvPosition.text = "LIVE"
                        binding.tvDuration.text = "STREAM"
                    }
                } else if (ctrl.duration > 0) {
                    binding.seekBar.isEnabled = true
                    val pos = ctrl.currentPosition
                    val dur = ctrl.duration

                    if (!isSeekingByUser) {
                        if (lastSyncedDurationMs != dur) {
                            lastSyncedDurationMs = dur
                            val maxInt = dur.toInt().coerceAtLeast(1)
                            binding.seekBar.max = maxInt
                            binding.musicSeekBar.max = maxInt
                        }
                        val posInt = pos.toInt().coerceAtLeast(0)
                        binding.seekBar.progress = posInt
                        binding.musicSeekBar.progress = posInt
                        val posSec = pos / 1000L
                        if (posSec != lastPositionSec) {
                            lastPositionSec = posSec
                            binding.tvPosition.text = MediaFormatter.formatDuration(pos)
                            binding.tvMusicPosition.text = formatCompactMusicMs(pos)
                        }
                        val durSec = dur / 1000L
                        if (durSec != lastDurationSec) {
                            lastDurationSec = durSec
                            binding.tvDuration.text = MediaFormatter.formatDuration(dur)
                            binding.tvMusicDuration.text = formatCompactMusicMs(dur)
                        }
                    }

                    val a = pointAMs
                    val b = pointBMs
                    if (a != null && b != null && b > a && pos >= b) {
                        ctrl.seekTo(a)
                    }
                }
            }
            handler.postDelayed(this, 250L)
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            if (!isMovieMode) return
            val ctrl = player
            when (playbackState) {
                Player.STATE_BUFFERING -> {
                    val cand = movieCandidates.getOrNull(activeMovieCandidateIdx)
                    val telemetry = movieTorrentBridge?.getLiveTelemetrySummary()
                    val detailLine = when {
                        telemetry != null && cand != null -> "$telemetry · ${cand.sourceAddon}"
                        telemetry != null -> telemetry
                        else -> cand?.shortLabel() ?: "Preparing 12s buffer..."
                    }
                    showMovieBufferOverlay(
                        title = if (!movieFirstFrameReady) {
                            "Pre-buffering ${cand?.qualityLabel ?: "1080p"}..."
                        } else {
                            "Buffering ${cand?.qualityLabel ?: "1080p"}..."
                        },
                        detail = detailLine
                    )
                }
                Player.STATE_READY -> {
                    cancelDirectMovieWatchdog()
                    movieFirstFrameReady = true
                    hideMovieBufferOverlay()
                    if (!movieResumeApplied && ctrl != null && movieId.isNotBlank()) {
                        movieResumeApplied = true
                        val resumePos = MoviesPreferences.getResumePositionMs(this@PlayerActivity, movieId)
                        val dur = ctrl.duration
                        if (resumePos >= 5_000L && (dur <= 0L || resumePos < dur - 15_000L)) {
                            ctrl.seekTo(resumePos)
                            showHud("Resumed at ${MediaFormatter.formatDuration(resumePos)}")
                        }
                    }
                }
                Player.STATE_ENDED -> {
                    cancelDirectMovieWatchdog()
                    hideMovieBufferOverlay()
                    if (movieId.isNotBlank()) {
                        MoviesPreferences.removeContinueWatching(this@PlayerActivity, movieId)
                    }
                }
                else -> {}
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            val iconRes = if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play
            binding.btnPlayPause.setImageResource(iconRes)
            binding.btnMusicPlayPause.setImageResource(iconRes)
            if (isMovieMode && isPlaying) {
                cancelDirectMovieWatchdog()
                movieFirstFrameReady = true
                hideMovieBufferOverlay()
            } else if (isMovieMode && !isPlaying) {
                saveMoviePlaybackProgress()
            }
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
            if (!isMovieMode && !isCurrentStreamLive(ctrl)) {
                mediaUri?.toString()?.let { uriStr ->
                    if (currentIsAudio) {
                        AppPreferences.saveLastPlayedAudioUri(this@PlayerActivity, uriStr)
                    } else {
                        AppPreferences.saveLastPlayedVideoUri(this@PlayerActivity, uriStr)
                    }
                }
            }
            lastSyncedDurationMs = -1L
            lastPositionSec = -1L
            lastDurationSec = -1L
            pointAMs = null
            pointBMs = null
            autoFallbackAttemptsForTrack = 0
            liveTvMimeRetryAttemptForTrack = 0
            liveTvDecoderRetryAttemptForTrack = 0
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

            if (isMovieMode) {
                cancelDirectMovieWatchdog()
                val isCodecErr =
                    error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED
                if (isCodecErr && autoFallbackAttemptsForTrack == 0 && decoderMode != "SW") {
                    autoFallbackAttemptsForTrack++
                    decoderMode = "SW"
                    binding.btnDecoder.text = "SW"
                    AppPreferences.setDecoderMode(this@PlayerActivity, "SW")
                    sendDecoderSwitchCommand("SW", disableSubtitles = false)
                    showHud("Switched to SW (FFmpeg) decoder")
                    updatePlaybackThemeAndAudioStage()
                    return
                }
                val reason = errMsg.ifBlank { error.errorCodeName }
                if (!tryNextMovieCandidate("Source error ($reason) — trying next source")) {
                    hideMovieBufferOverlay()
                    showMovieAllSourcesFailedDialog(reason)
                }
                return
            }

            if (isLiveTvMode) {
                val isContainerOrManifestErr =
                    error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED ||
                        error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED ||
                        error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED ||
                        error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED

                val currentUri = mediaUri
                val ctrl = player
                if (isContainerOrManifestErr && currentUri != null && ctrl != null) {
                    val pathLower = currentUri.toString().substringBefore('?').lowercase(Locale.US)
                    val isExplicitHls = pathLower.endsWith(".m3u8") || pathLower.endsWith(".m3u")
                    val isExplicitDash = pathLower.endsWith(".mpd")
                    val forcedMime: String? = when {
                        liveTvMimeRetryAttemptForTrack == 0 && !isExplicitHls && !isExplicitDash ->
                            MimeTypes.APPLICATION_M3U8
                        liveTvMimeRetryAttemptForTrack <= 1 && !isExplicitDash ->
                            MimeTypes.APPLICATION_MPD
                        else -> null
                    }
                    if (forcedMime != null) {
                        liveTvMimeRetryAttemptForTrack++
                        val idx = ctrl.currentMediaItemIndex.takeIf { it in 0 until ctrl.mediaItemCount } ?: 0
                        val rebuilt = buildMediaItem(
                            uri = currentUri,
                            title = mediaTitle,
                            isAudio = currentIsAudio,
                            subUri = subtitleUri,
                            extAudio = externalAudioUri,
                            probeSidecar = false,
                            mimeTypeOverride = forcedMime
                        )
                        ctrl.replaceMediaItem(idx, rebuilt)
                        ctrl.prepare()
                        ctrl.playWhenReady = true
                        showHud(
                            if (forcedMime == MimeTypes.APPLICATION_M3U8) "Retrying stream as HLS..."
                            else "Retrying stream as DASH..."
                        )
                        return
                    }
                }

                val isCodecOrDecoderErr =
                    error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED

                if (isCodecOrDecoderErr && liveTvDecoderRetryAttemptForTrack == 0 && decoderMode != "SW") {
                    liveTvDecoderRetryAttemptForTrack++
                    decoderMode = "SW"
                    binding.btnDecoder.text = "SW"
                    AppPreferences.setDecoderMode(this@PlayerActivity, "SW")
                    sendDecoderSwitchCommand("SW", disableSubtitles = false)
                    showHud("Switched to FFmpeg SW decoder")
                    updatePlaybackThemeAndAudioStage()
                    return
                }

                if (!isFinishing && !isDestroyed) {
                    val isGeoOrDenied = errMsg.contains("451") ||
                        errMsg.contains("403") ||
                        errMsg.contains("geo", ignoreCase = true)
                    val detailText = if (isGeoOrDenied) {
                        "This stream is geo-restricted or blocked by the broadcaster (HTTP 403/451).\n" +
                            "Tip: Try a different mirror/source preset (Gmax-JioTV / amazeyourself) or connect via an Indian IP/VPN."
                    } else {
                        "This Live TV channel is offline, geo-blocked, or uses an unreachable broadcast stream."
                    }
                    val dialog = AlertDialog.Builder(this@PlayerActivity)
                        .setTitle("Channel Stream Unavailable")
                        .setMessage("$detailText\n\n(${error.errorCodeName})")
                        .setPositiveButton("Next Channel") { _, _ ->
                            playNextTrack()
                        }
                        .setNegativeButton("Close", null)
                    if (decoderMode != "SW") {
                        dialog.setNeutralButton("Try SW Decoder") { _, _ ->
                            decoderMode = "SW"
                            binding.btnDecoder.text = "SW"
                            AppPreferences.setDecoderMode(this@PlayerActivity, "SW")
                            sendDecoderSwitchCommand("SW", disableSubtitles = false)
                        }
                    }
                    dialog.show()
                }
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

    private fun formatCompactMusicMs(durationMs: Long): String {
        val totalSec = (durationMs.coerceAtLeast(0L) / 1000L)
        val hours = totalSec / 3600L
        val mins = (totalSec % 3600L) / 60L
        val secs = totalSec % 60L
        return if (hours > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", hours, mins, secs)
        } else {
            String.format(Locale.US, "%d:%02d", mins, secs)
        }
    }

    private fun cleanMusicDisplayTitle(raw: String): String {
        return raw.replace(
            Regex("\\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|aiff|alac)$", RegexOption.IGNORE_CASE),
            ""
        ).trim().ifBlank { "Studio Audio Track" }
    }

    private fun fallbackAmbientRgbForSeed(seed: String): Triple<Int, Int, Int> {
        val presets = listOf(
            Triple(54, 124, 48),  // Samsung olive-emerald
            Triple(46, 104, 132), // Sapphire teal
            Triple(134, 82, 46),  // Warm bronze
            Triple(92, 64, 134),  // Velvet indigo
            Triple(124, 56, 74),  // Rose burgundy
            Triple(42, 116, 96)   // Forest jade
        )
        var hash = 0
        for (ch in seed) {
            hash = hash * 31 + ch.code
        }
        val idx = (hash and 0x7FFFFFFF) % presets.size
        return presets[idx]
    }

    private fun extractDominantRgb(bitmap: Bitmap): Triple<Int, Int, Int>? {
        val w = bitmap.width
        val h = bitmap.height
        if (w <= 0 || h <= 0) return null
        val stepX = (w / 16).coerceAtLeast(1)
        val stepY = (h / 16).coerceAtLeast(1)
        var rSum = 0.0
        var gSum = 0.0
        var bSum = 0.0
        var wSum = 0.0
        var y = 0
        while (y < h) {
            var x = 0
            while (x < w) {
                val pixel = bitmap.getPixel(x, y)
                val r = Color.red(pixel)
                val g = Color.green(pixel)
                val b = Color.blue(pixel)
                val maxC = maxOf(r, g, b)
                val minC = minOf(r, g, b)
                val chroma = maxC - minC
                val luma = 0.299 * r + 0.587 * g + 0.114 * b
                if (luma in 18.0..242.0) {
                    val weight = 1.0 + chroma / 48.0
                    rSum += r * weight
                    gSum += g * weight
                    bSum += b * weight
                    wSum += weight
                }
                x += stepX
            }
            y += stepY
        }
        if (wSum <= 0.0) return null
        return Triple(
            (rSum / wSum).roundToInt().coerceIn(0, 255),
            (gSum / wSum).roundToInt().coerceIn(0, 255),
            (bSum / wSum).roundToInt().coerceIn(0, 255)
        )
    }

    private fun mixColorRgb(base: Triple<Int, Int, Int>, tint: Triple<Int, Int, Int>, ratio: Float): Int {
        val t = ratio.coerceIn(0f, 1f)
        val r = (base.first + (tint.first - base.first) * t).roundToInt().coerceIn(0, 255)
        val g = (base.second + (tint.second - base.second) * t).roundToInt().coerceIn(0, 255)
        val b = (base.third + (tint.third - base.third) * t).roundToInt().coerceIn(0, 255)
        return Color.rgb(r, g, b)
    }

    private fun buildAmbientMusicBackground(isNight: Boolean): GradientDrawable {
        val raw = musicAmbientRgb ?: fallbackAmbientRgbForSeed(mediaTitle)
        val avg = (raw.first + raw.second + raw.third) / 3f
        val boosted = Triple(
            (avg + (raw.first - avg) * 1.25f).roundToInt().coerceIn(0, 255),
            (avg + (raw.second - avg) * 1.25f).roundToInt().coerceIn(0, 255),
            (avg + (raw.third - avg) * 1.25f).roundToInt().coerceIn(0, 255)
        )
        val colors = if (isNight) {
            intArrayOf(
                mixColorRgb(Triple(5, 7, 6), boosted, 0.04f),
                mixColorRgb(Triple(7, 10, 8), boosted, 0.12f),
                mixColorRgb(Triple(11, 15, 12), boosted, 0.28f),
                mixColorRgb(Triple(10, 13, 11), boosted, 0.17f)
            )
        } else {
            intArrayOf(
                mixColorRgb(Triple(249, 251, 253), boosted, 0.06f),
                mixColorRgb(Triple(245, 248, 251), boosted, 0.12f),
                mixColorRgb(Triple(240, 245, 249), boosted, 0.22f),
                mixColorRgb(Triple(232, 238, 244), boosted, 0.16f)
            )
        }
        return GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, colors)
    }

    private fun loadMusicMetadataAndArt(uri: Uri?) {
        if (uri == null) {
            loadedArtUri = null
            musicAmbientRgb = fallbackAmbientRgbForSeed(mediaTitle)
            musicArtistName = ""
            binding.ivMusicAlbumArt.setImageDrawable(null)
            binding.ivMusicAlbumPlaceholder.visibility = View.VISIBLE
            return
        }
        if (loadedArtUri == uri) return
        loadedArtUri = uri
        val fallbackRgb = fallbackAmbientRgbForSeed(mediaTitle)
        musicAmbientRgb = fallbackRgb
        binding.ivMusicAlbumArt.setImageDrawable(null)
        binding.ivMusicAlbumPlaceholder.visibility = View.VISIBLE

        albumArtExecutor.execute {
            var decodedBitmap: Bitmap? = null
            var extractedArtist: String? = null
            var extractedAlbum: String? = null
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(this@PlayerActivity, uri)
                extractedArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
                    ?.takeIf { it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true) }
                    ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST)
                        ?.takeIf { it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true) }
                extractedAlbum = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)
                    ?.takeIf { it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true) }

                val artBytes = retriever.embeddedPicture
                if (artBytes != null && artBytes.isNotEmpty()) {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(artBytes, 0, artBytes.size, bounds)
                    var sampleSize = 1
                    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
                    while (maxDim / sampleSize > 900) {
                        sampleSize *= 2
                    }
                    val opts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
                    decodedBitmap = BitmapFactory.decodeByteArray(artBytes, 0, artBytes.size, opts)
                }
            } catch (_: Exception) {
                // Gracefully keep clean fallback artwork and metadata
            } finally {
                try {
                    retriever.release()
                } catch (_: Exception) {
                }
            }

            val sampledRgb = decodedBitmap?.let { extractDominantRgb(it) } ?: fallbackRgb
            val finalArtist = extractedArtist ?: extractedAlbum ?: ""

            runOnUiThread {
                if (isFinishing || isDestroyed || loadedArtUri != uri) return@runOnUiThread
                musicAmbientRgb = sampledRgb
                musicArtistName = finalArtist
                if (decodedBitmap != null) {
                    binding.ivMusicAlbumArt.setImageBitmap(decodedBitmap)
                    binding.ivMusicAlbumPlaceholder.visibility = View.GONE
                } else {
                    binding.ivMusicAlbumArt.setImageDrawable(null)
                    binding.ivMusicAlbumPlaceholder.visibility = View.VISIBLE
                }
                if (currentIsAudio) {
                    applyMusicStageVisuals()
                }
            }
        }
    }

    private fun applyMusicStageVisuals() {
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val density = resources.displayMetrics.density

        binding.musicPlayerStage.background = buildAmbientMusicBackground(isNight)

        // Size square album art proportionally to screen width (Samsung Music hero cover proportion)
        val screenW = resources.displayMetrics.widthPixels
        val screenH = resources.displayMetrics.heightPixels
        val targetArtPx = minOf(
            (screenW - (52f * density).toInt()).coerceAtLeast((210f * density).toInt()),
            (screenH * 0.40f).toInt().coerceAtLeast((210f * density).toInt()),
            (340f * density).toInt()
        )
        val artLp = binding.musicAlbumArtContainer.layoutParams
        if (artLp.width != targetArtPx || artLp.height != targetArtPx) {
            artLp.width = targetArtPx
            artLp.height = targetArtPx
            binding.musicAlbumArtContainer.layoutParams = artLp
        }
        val cornerRadiusPx = 24f * density
        binding.musicAlbumArtContainer.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, cornerRadiusPx)
            }
        }
        binding.musicAlbumArtContainer.clipToOutline = true
        binding.musicAlbumArtContainer.setBackgroundColor(
            if (isNight) Color.parseColor("#162218") else Color.parseColor("#DDE6E2")
        )

        val primaryInk = if (isNight) Color.WHITE else Color.parseColor("#0F172A")
        val secondaryInk = if (isNight) Color.parseColor("#B8FFFFFF") else Color.parseColor("#475569")
        val seekTrackBg = if (isNight) Color.parseColor("#40FFFFFF") else Color.parseColor("#2E0F172A")
        val inkTint = ColorStateList.valueOf(primaryInk)

        binding.btnMusicTheme.setImageResource(if (isNight) R.drawable.ic_sun else R.drawable.ic_moon)
        ImageViewCompat.setImageTintList(binding.btnMusicMinimize, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicTheme, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicVolume, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicEq, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicMore, inkTint)
        ImageViewCompat.setImageTintList(binding.ivMusicAlbumPlaceholder, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicQueue, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicAdd, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicPrev, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicPlayPause, inkTint)
        ImageViewCompat.setImageTintList(binding.btnMusicNext, inkTint)

        val isPlayingNow = player?.isPlaying == true
        binding.btnMusicPlayPause.setImageResource(
            if (isPlayingNow) R.drawable.ic_pause else R.drawable.ic_play
        )

        val cleanTitle = cleanMusicDisplayTitle(mediaTitle)
        if (binding.tvMusicTitle.text?.toString() != cleanTitle) {
            binding.tvMusicTitle.text = cleanTitle
        }
        binding.tvMusicTitle.isSelected = true
        binding.tvMusicTitle.setTextColor(primaryInk)

        val artistLabel = musicArtistName.ifBlank {
            if (isPlayingNow) "Dolby Atmos · SoundAlive" else "Paused · SoundAlive"
        }
        binding.tvMusicArtist.text = artistLabel
        binding.tvMusicArtist.setTextColor(secondaryInk)

        binding.tvMusicPosition.setTextColor(secondaryInk)
        binding.tvMusicDuration.setTextColor(secondaryInk)
        binding.tvMusicRepeatOneBadge.setTextColor(primaryInk)

        // Update seekbar thumb & progress tint dynamically for Light & Dark themes
        binding.musicSeekBar.thumbTintList = inkTint
        binding.musicSeekBar.progressTintList = inkTint
        binding.musicSeekBar.progressBackgroundTintList = ColorStateList.valueOf(seekTrackBg)

        updateMusicFavoriteUi(primaryInk)
    }

    private fun updateMusicFavoriteUi(defaultInk: Int? = null) {
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val fallbackInk = defaultInk ?: if (isNight) Color.WHITE else Color.parseColor("#0F172A")
        val uriKey = mediaUri?.toString()
        val isFav = uriKey != null && AppPreferences.isFavorite(this, uriKey)
        if (isFav) {
            binding.btnMusicFavorite.setImageResource(R.drawable.ic_heart_filled)
            ImageViewCompat.setImageTintList(
                binding.btnMusicFavorite,
                ColorStateList.valueOf(Color.parseColor("#F43F5E"))
            )
        } else {
            binding.btnMusicFavorite.setImageResource(R.drawable.ic_heart)
            ImageViewCompat.setImageTintList(
                binding.btnMusicFavorite,
                ColorStateList.valueOf(fallbackInk)
            )
        }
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

        if (currentIsAudio) {
            binding.musicPlayerStage.visibility = View.VISIBLE
            binding.topControls.visibility = View.GONE
            binding.bottomControls.visibility = View.GONE
            binding.expandableControlsTray.visibility = View.GONE
            setImmersiveSystemBars(hidden = false)
            loadMusicMetadataAndArt(mediaUri)
            applyMusicStageVisuals()
            updateQueueAndModeButtonsUi()
            return
        }

        // Video Playback Mode: hide Samsung Music stage & preserve transparent floating cinema glass!
        binding.musicPlayerStage.visibility = View.GONE
        if (!isInPipMode && !isLocked) {
            val vis = if (controlsVisible) View.VISIBLE else View.GONE
            binding.topControls.visibility = vis
            binding.bottomControls.visibility = vis
        }

        val cardBgRes = R.drawable.bg_player_video_transparent
        val trayBgRes = R.drawable.bg_player_video_transparent
        val btnBgRes = R.drawable.bg_player_video_btn
        val hudBgRes = R.drawable.bg_player_video_transparent

        // Video always uses sheer transparent cinema glass (never solid white!)
        binding.topControlsCard.setBackgroundResource(cardBgRes)
        binding.topControlsCard.elevation = 0f
        binding.bottomControlsCard.setBackgroundResource(cardBgRes)
        binding.bottomControlsCard.elevation = 0f
        binding.expandableControlsTray.setBackgroundResource(trayBgRes)

        val primaryText = ContextCompat.getColor(this, R.color.mx_white_fixed)
        val mutedText = Color.parseColor("#CBD5E1")
        binding.tvVideoTitle.setTextColor(primaryText)
        binding.tvVideoMeta.setTextColor(mutedText)
        binding.tvPosition.setTextColor(primaryText)
        binding.tvDuration.setTextColor(mutedText)

        // Refresh icon buttons and pills for sheer video transparency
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

        binding.btnPlayPause.setBackgroundResource(R.drawable.bg_play_circle)

        binding.btnAudioTrack.setBackgroundResource(btnBgRes)
        binding.btnAudioTrack.setTextColor(primaryText)
        binding.btnAspect.visibility = View.VISIBLE
        binding.btnAspect.setBackgroundResource(btnBgRes)
        binding.btnAspect.setTextColor(primaryText)
        binding.btnAspect.iconTint = ColorStateList.valueOf(primaryText)
        binding.btnSpeed.setBackgroundResource(btnBgRes)
        binding.btnSpeed.setTextColor(primaryText)
        binding.tvGestureHud.setBackgroundResource(hudBgRes)
        binding.tvGestureHud.setTextColor(primaryText)
        binding.llBrightnessHud.setBackgroundResource(hudBgRes)
        binding.llVolumeHud.setBackgroundResource(hudBgRes)

        binding.tvVideoMeta.text = when {
            isMovieMode -> {
                val cand = movieCandidates.getOrNull(activeMovieCandidateIdx)
                val q = cand?.qualityLabel?.takeIf { it.isNotBlank() } ?: "HD"
                val aud = cand?.audioLabel?.takeIf { it.isNotBlank() } ?: "Tamil"
                "$q · $aud · $decoderMode · ${currentSpeed}x"
            }
            isCurrentStreamLive(player) -> {
                val uriLower = mediaUri?.toString()?.lowercase(Locale.US).orEmpty()
                val pathLower = uriLower.substringBefore('?')
                val isDash = pathLower.endsWith(".mpd") || pathLower.contains("manifest.mpd") || uriLower.contains("format=mpd")
                val isClearKey = StreamClearKeyRegistry.resolve(mediaUri) != null
                val streamKindLabel = when {
                    isDash && isClearKey -> "DASH ClearKey"
                    isDash -> "DASH Stream"
                    else -> "HLS Stream"
                }
                "LIVE TV · $decoderMode · $streamKindLabel"
            }
            else -> "$decoderMode · ${currentSpeed}x · Cinema Engine"
        }

        updateMovieSourceButtonUi()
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

    private fun isSafePlayableUri(uri: Uri?): Boolean {
        if (uri == null) return false
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return false
        if (scheme !in setOf("content", "http", "https", "file", "rtsp", "rtmp")) {
            return false
        }
        if (scheme == "file") {
            val rawPath = uri.path ?: return false
            val canonical = try {
                java.io.File(rawPath).canonicalPath
            } catch (_: Throwable) {
                return false
            }
            val pkg = packageName
            val blockedPrefixes = listOfNotNull(
                "/data/data/$pkg",
                "/data/user/",
                "/proc/",
                "/sys/",
                applicationInfo?.dataDir
            )
            if (blockedPrefixes.any { prefix -> prefix.isNotBlank() && canonical.startsWith(prefix) }) {
                return false
            }
        }
        return true
    }

    private fun loadIntentTrackAndQueue(sourceIntent: Intent) {
        val isInternalCaller = InternalIntentGuard.verify(sourceIntent)

        resumeActiveSession = if (isInternalCaller) {
            sourceIntent.getBooleanExtra(EXTRA_RESUME_ACTIVE_SESSION, false)
        } else {
            false
        }
        if (resumeActiveSession && sourceIntent.getStringExtra(EXTRA_MEDIA_URI) == null && sourceIntent.data == null) {
            return
        }

        isMovieMode = isInternalCaller && sourceIntent.getBooleanExtra(EXTRA_IS_MOVIE_MODE, false)
        if (isMovieMode) {
            isLiveTvMode = false
            currentIsAudio = false
            movieId = sourceIntent.getStringExtra(EXTRA_MOVIE_ID).orEmpty()
            moviePosterUrl = sourceIntent.getStringExtra(EXTRA_MOVIE_POSTER_URL)
            movieBackdropUrl = sourceIntent.getStringExtra(EXTRA_MOVIE_BACKDROP_URL)
            movieYear = sourceIntent.getStringExtra(EXTRA_MOVIE_YEAR)
            movieDesc = sourceIntent.getStringExtra(EXTRA_MOVIE_DESC)
            mediaTitle = sourceIntent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Movie Playback"
            val parsedCandidates = MoviePlaybackCandidate.fromJsonArrayString(
                sourceIntent.getStringExtra(EXTRA_MOVIE_CANDIDATES_JSON)
            )
            movieCandidates = parsedCandidates
            activeMovieCandidateIdx = 0
            movieResumeApplied = false
            movieFirstFrameReady = false
            movieFailoverCount = 0
            mediaUri = null
            playlistUris = emptyList()
            playlistTitles = emptyList()
            playlistIsAudio = emptyList()
            currentTrackIndex = 0
            binding.tvVideoTitle.text = mediaTitle
            updateMovieSourceButtonUi()
            return
        }

        movieCandidates = emptyList()
        activeMovieCandidateIdx = 0
        movieTorrentBridge?.stop()
        hideMovieBufferOverlay()
        updateMovieSourceButtonUi()

        isLiveTvMode = isInternalCaller && sourceIntent.getBooleanExtra(EXTRA_IS_LIVE_TV, false)
        val candidateUri = if (isInternalCaller) {
            sourceIntent.getStringExtra(EXTRA_MEDIA_URI)?.let { Uri.parse(it) } ?: sourceIntent.data
        } else {
            sourceIntent.data ?: sourceIntent.getStringExtra(EXTRA_MEDIA_URI)?.let { Uri.parse(it) }
        }
        val rawUri = if (isSafePlayableUri(candidateUri)) candidateUri else null
        if (candidateUri != null && rawUri == null) {
            Toast.makeText(this, "Blocked unsupported or restricted media path.", Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        if (!isInternalCaller && rawUri == null) {
            Toast.makeText(this, "No playable media URI provided.", Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        val rawTitle = sourceIntent.getStringExtra(EXTRA_TITLE)
            ?.takeIf { isInternalCaller }
            ?: rawUri?.lastPathSegment
            ?: "Media Playback"
        val rawIsAudio = isInternalCaller && sourceIntent.getBooleanExtra(EXTRA_IS_AUDIO, false)

        val uriStrings = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_URIS) else null
        val titleList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_TITLES) else null
        val audioFlags = if (isInternalCaller) sourceIntent.getBooleanArrayExtra(EXTRA_PLAYLIST_IS_AUDIO) else null
        val refererList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_REFERERS) else null
        val userAgentList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_USER_AGENTS) else null
        val cookieList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_COOKIES) else null
        val originList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_ORIGINS) else null
        val clearKeyKidList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_CLEAR_KEY_KIDS) else null
        val clearKeyKeyList = if (isInternalCaller) sourceIntent.getStringArrayListExtra(EXTRA_PLAYLIST_CLEAR_KEY_KEYS) else null

        if (!uriStrings.isNullOrEmpty()) {
            val safeIndices = uriStrings.indices.filter { idx ->
                isSafePlayableUri(Uri.parse(uriStrings[idx]))
            }
            if (safeIndices.isEmpty()) {
                Toast.makeText(this, "No playable media URIs found.", Toast.LENGTH_SHORT).show()
                finish()
                return
            }
            safeIndices.forEach { idx ->
                val uriStr = uriStrings[idx]
                val ref = refererList?.getOrNull(idx)
                val ua = userAgentList?.getOrNull(idx)
                val cookie = cookieList?.getOrNull(idx)
                val origin = originList?.getOrNull(idx)
                StreamHeadersRegistry.register(uriStr, ref, ua, cookie, origin)
                val kid = clearKeyKidList?.getOrNull(idx).orEmpty()
                val key = clearKeyKeyList?.getOrNull(idx).orEmpty()
                if (kid.isNotBlank() && key.isNotBlank()) {
                    StreamClearKeyRegistry.register(uriStr, LiveTvClearKey(kid = kid, key = key))
                }
            }
            playlistUris = safeIndices.map { Uri.parse(uriStrings[it]) }
            playlistTitles = safeIndices.map { idx ->
                titleList?.getOrNull(idx) ?: Uri.parse(uriStrings[idx]).lastPathSegment ?: "Track"
            }
            playlistIsAudio = safeIndices.map { idx ->
                audioFlags?.getOrNull(idx) ?: rawIsAudio
            }
            val requestedIndex = sourceIntent.getIntExtra(EXTRA_PLAYLIST_INDEX, 0)
            val mappedIdx = safeIndices.indexOf(requestedIndex).takeIf { it >= 0 } ?: 0
            currentTrackIndex = mappedIdx.coerceIn(0, (playlistUris.size - 1).coerceAtLeast(0))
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

        if (isMovieMode) {
            if (movieCandidates.isEmpty()) {
                showMovieAllSourcesFailedDialog("No playable movie sources were provided.")
            } else {
                startMovieCandidate(activeMovieCandidateIdx)
            }
            handler.post(progressRunnable)
            return
        }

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

    private fun inferLiveMimeType(uri: Uri): String? {
        val fullLower = uri.toString().lowercase(Locale.US)
        val cleanPath = fullLower.substringBefore('?').substringBefore('#')
        return when {
            cleanPath.endsWith(".m3u8") || cleanPath.contains(".m3u8") ||
                cleanPath.endsWith(".m3u") || fullLower.contains("format=m3u8") ->
                MimeTypes.APPLICATION_M3U8
            cleanPath.endsWith(".mpd") || cleanPath.contains("manifest.mpd") ||
                fullLower.contains("format=mpd") ->
                MimeTypes.APPLICATION_MPD
            cleanPath.endsWith(".ism") || cleanPath.endsWith(".isml") ->
                MimeTypes.APPLICATION_SS
            else -> null
        }
    }

    private fun buildMediaItem(
        uri: Uri,
        title: String,
        isAudio: Boolean,
        subUri: Uri? = null,
        extAudio: Uri? = null,
        probeSidecar: Boolean = false,
        mimeTypeOverride: String? = null
    ): MediaItem {
        val extras = Bundle().apply {
            putBoolean(PlaybackService.EXTRA_IS_AUDIO, isAudio)
            if (isMovieMode) {
                putBoolean(PlaybackService.EXTRA_IS_MOVIE_STREAM, true)
            }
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

        val resolvedMimeType = mimeTypeOverride ?: if (isLiveTvMode) inferLiveMimeType(uri) else null
        if (resolvedMimeType != null) {
            builder.setMimeType(resolvedMimeType)
        }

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
        val isHttpStream = activeUri.scheme.equals("http", ignoreCase = true) ||
            activeUri.scheme.equals("https", ignoreCase = true)
        val resumePos = if (!activeIsAudio && !isLiveTvMode && !isHttpStream) {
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
            binding.musicPlayerStage.setPadding(
                safe.left + (20 * density).toInt(),
                safe.top + (10 * density).toInt(),
                safe.right + (20 * density).toInt(),
                safe.bottom + (22 * density).toInt()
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
        if (isMovieMode) {
            saveMoviePlaybackProgress()
            cancelDirectMovieWatchdog()
            movieTorrentBridge?.stop()
        } else {
            mediaUri?.let { uri ->
                if (ctrl != null && !isCurrentStreamLive(ctrl)) {
                    AppPreferences.saveResumePosition(
                        this,
                        uri.toString(),
                        ctrl.currentPosition,
                        ctrl.duration
                    )
                }
            }
        }
        val keepBg = !isMovieMode && (currentIsAudio || videoBgPlayEnabled) &&
            (ctrl?.isPlaying == true || ctrl?.playWhenReady == true)
        if (!keepBg) {
            ctrl?.pause()
            if (isMovieMode) {
                ctrl?.stop()
            }
        }
        exitingViaBack = true
        finish()
    }

    private fun setupControls() {
        binding.btnBack.setOnClickListener { exitToLibrary() }

        binding.btnMovieSource.setOnClickListener {
            showMovieSourcePickerDialog()
        }

        binding.btnMovieBufferSwitchSource.setOnClickListener {
            if (!tryNextMovieCandidate("Switching to next source...")) {
                showMovieSourcePickerDialog()
            }
        }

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

        // Samsung Music Now Playing Stage Controls
        binding.btnMusicMinimize.setOnClickListener { exitToLibrary() }

        binding.btnMusicTheme.setOnClickListener {
            val isLightNow = AppPreferences.getThemeMode(this) == "light"
            val nextMode = if (isLightNow) "dark" else "light"
            AppPreferences.setThemeMode(this, nextMode)
            showHud(if (nextMode == "light") "Studio Daylight Theme" else "Obsidian Dark Theme")
        }

        binding.btnMusicVolume.setOnClickListener { showMusicVolumeDialog() }
        binding.btnMusicEq.setOnClickListener { showEqualizerDialog() }
        binding.btnMusicMore.setOnClickListener { showMusicMoreDialog() }
        binding.btnMusicQueue.setOnClickListener { showMusicQueueDialog() }

        binding.btnMusicFavorite.setOnClickListener {
            val uriStr = mediaUri?.toString() ?: return@setOnClickListener
            val nowFav = AppPreferences.toggleFavorite(this, uriStr)
            updateMusicFavoriteUi()
            showHud(if (nowFav) "Saved to Favorites" else "Removed from Favorites")
        }

        binding.btnMusicAdd.setOnClickListener { showBookmarksDialog() }

        binding.btnMusicShuffle.setOnClickListener {
            binding.btnShuffle.performClick()
        }

        binding.btnMusicPrev.setOnClickListener { playPrevTrack() }

        binding.btnMusicPlayPause.setOnClickListener {
            val ctrl = player ?: return@setOnClickListener
            if (ctrl.isPlaying) ctrl.pause() else ctrl.play()
        }

        binding.btnMusicNext.setOnClickListener { playNextTrack() }

        binding.btnMusicRepeat.setOnClickListener {
            binding.btnRepeatTrack.performClick()
        }

        binding.musicSeekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) {
                    binding.tvMusicPosition.text = formatCompactMusicMs(progress.toLong())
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

    private fun showMusicVolumeDialog() {
        val density = resources.displayMetrics.density
        val pad = (22 * density).toInt()
        val maxSysVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val curSysVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
        val initialPct = if (currentBoostPercent > 100 && curSysVol >= maxSysVol) {
            currentBoostPercent
        } else {
            ((curSysVol.toFloat() / maxSysVol.toFloat()) * 100f).roundToInt().coerceIn(0, 100)
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, (14 * density).toInt(), pad, (8 * density).toInt())
        }
        val readout = TextView(this).apply {
            text = if (initialPct > 100) "Volume Boost: $initialPct%" else "Volume: $initialPct%"
            textSize = 15f
            setPadding(0, 0, 0, (12 * density).toInt())
        }
        val slider = SeekBar(this).apply {
            max = 200
            progress = initialPct
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, value: Int, fromUser: Boolean) {
                    readout.text = if (value > 100) "Volume Boost: $value%" else "Volume: $value%"
                    if (!fromUser) return
                    if (value > 100) {
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, maxSysVol, 0)
                        player?.volume = 1.0f
                        currentBoostPercent = value
                        sendBoostToService(currentBoostPercent)
                    } else {
                        if (currentBoostPercent != 100) {
                            currentBoostPercent = 100
                            sendBoostToService(100)
                        }
                        val targetStep = ((value / 100f) * maxSysVol).roundToInt().coerceIn(0, maxSysVol)
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, targetStep, 0)
                        player?.volume = if (value == 0) 0f else 1.0f
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
        }
        container.addView(readout)
        container.addView(slider)

        AlertDialog.Builder(this)
            .setTitle("Volume & 200% Boost")
            .setView(container)
            .setPositiveButton("Done", null)
            .show()
    }

    private fun showMusicQueueDialog() {
        val ctrl = player
        if (playlistTitles.isEmpty()) {
            Toast.makeText(this, "Single track in queue", Toast.LENGTH_SHORT).show()
            return
        }

        val sheetBinding = BottomSheetMusicQueueBinding.inflate(layoutInflater)
        val dialog = BottomSheetDialog(this)
        dialog.setContentView(sheetBinding.root)
        dialog.setOnShowListener {
            val bottomSheet = dialog.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)
            bottomSheet?.setBackgroundColor(Color.TRANSPARENT)
            if (bottomSheet != null) {
                BottomSheetBehavior.from(bottomSheet).state = BottomSheetBehavior.STATE_EXPANDED
            }
        }

        val emerald = ContextCompat.getColor(this, R.color.mx_emerald)
        val cyan = ContextCompat.getColor(this, R.color.mx_cyan)
        val amber = ContextCompat.getColor(this, R.color.mx_amber)
        val muted = ContextCompat.getColor(this, R.color.mx_text_muted)
        val primary = ContextCompat.getColor(this, R.color.mx_text_primary)
        val activeAccent = if (isLiveTvMode) cyan else emerald

        fun refreshSheetHeader() {
            val unitWord = if (isLiveTvMode) {
                if (playlistTitles.size == 1) "channel" else "channels"
            } else {
                if (playlistTitles.size == 1) "track" else "tracks"
            }
            sheetBinding.tvQueueSheetTitle.text = if (isLiveTvMode) "Live TV Channels" else "Up Next Queue"
            sheetBinding.tvQueueCountBadge.text = "${playlistTitles.size} $unitWord"
            val nowRaw = playlistTitles.getOrElse(currentTrackIndex) { mediaTitle }
            sheetBinding.tvQueueNowTitle.text = cleanMusicDisplayTitle(nowRaw)
            val statusStr = if (ctrl?.isPlaying == true) "Playing" else "Paused"
            sheetBinding.tvQueueNowMeta.text = "$statusStr · #${currentTrackIndex + 1} of ${playlistTitles.size}"
            sheetBinding.tvQueueNowLabel.setTextColor(activeAccent)
            ImageViewCompat.setImageTintList(sheetBinding.ivQueueNowIcon, ColorStateList.valueOf(activeAccent))

            ImageViewCompat.setImageTintList(
                sheetBinding.btnQueueShuffle,
                ColorStateList.valueOf(if (shuffleEnabled) activeAccent else muted)
            )
            ImageViewCompat.setImageTintList(
                sheetBinding.btnQueueRepeat,
                ColorStateList.valueOf(if (repeatMode != "off") amber else muted)
            )
        }

        class QueueTrackAdapter(
            private val onPlayAt: (Int) -> Unit,
            private val onRemoveAt: (Int) -> Unit
        ) : RecyclerView.Adapter<QueueTrackAdapter.VH>() {

            inner class VH(val itemBinding: ItemQueueTrackBinding) :
                RecyclerView.ViewHolder(itemBinding.root)

            override fun onCreateViewHolder(parent: android.view.ViewGroup, viewType: Int): VH {
                val b = ItemQueueTrackBinding.inflate(layoutInflater, parent, false)
                return VH(b)
            }

            override fun getItemCount(): Int = playlistTitles.size

            override fun onBindViewHolder(holder: VH, position: Int) {
                val b = holder.itemBinding
                val rawTitle = playlistTitles[position]
                val isCurrent = position == currentTrackIndex
                val isTrackAudio = playlistIsAudio.getOrElse(position) { currentIsAudio }

                b.tvQueueTrackTitle.text = cleanMusicDisplayTitle(rawTitle)
                b.tvQueueTrackTitle.setTextColor(if (isCurrent) activeAccent else primary)
                b.tvQueueTrackSub.text = when {
                    isCurrent -> "Now Playing"
                    isLiveTvMode -> "Live Channel #${position + 1}"
                    isTrackAudio -> "Up Next · Audio Track #${position + 1}"
                    else -> "Up Next · Video #${position + 1}"
                }

                if (isCurrent) {
                    b.tvQueueIndex.visibility = View.GONE
                    b.ivQueuePlayingBars.visibility = View.VISIBLE
                    ImageViewCompat.setImageTintList(b.ivQueuePlayingBars, ColorStateList.valueOf(activeAccent))
                    b.tvQueuePlayingBadge.visibility = View.VISIBLE
                    b.tvQueuePlayingBadge.setTextColor(activeAccent)
                } else {
                    b.tvQueueIndex.visibility = View.VISIBLE
                    b.tvQueueIndex.text = "${position + 1}"
                    b.ivQueuePlayingBars.visibility = View.GONE
                    b.tvQueuePlayingBadge.visibility = View.GONE
                }

                b.btnQueueRemove.visibility =
                    if (!isCurrent && playlistTitles.size > 1) View.VISIBLE else View.GONE

                b.queueItemRoot.setOnClickListener {
                    val adapterPos = holder.bindingAdapterPosition
                    if (adapterPos != RecyclerView.NO_POSITION) {
                        onPlayAt(adapterPos)
                    }
                }
                b.btnQueueRemove.setOnClickListener {
                    val adapterPos = holder.bindingAdapterPosition
                    if (adapterPos != RecyclerView.NO_POSITION) {
                        onRemoveAt(adapterPos)
                    }
                }
            }
        }

        lateinit var queueAdapter: QueueTrackAdapter
        queueAdapter = QueueTrackAdapter(
            onPlayAt = { targetIdx ->
                val activeCtrl = player
                if (activeCtrl != null && targetIdx in 0 until activeCtrl.mediaItemCount) {
                    activeCtrl.seekTo(targetIdx, 0L)
                    activeCtrl.play()
                    currentTrackIndex = targetIdx
                    mediaUri = playlistUris.getOrNull(targetIdx)
                    mediaTitle = playlistTitles.getOrElse(targetIdx) { mediaTitle }
                    refreshSheetHeader()
                    queueAdapter.notifyDataSetChanged()
                }
                dialog.dismiss()
            },
            onRemoveAt = { removeIdx ->
                if (removeIdx !in playlistTitles.indices || removeIdx == currentTrackIndex || playlistTitles.size <= 1) {
                    return@QueueTrackAdapter
                }
                val activeCtrl = player
                if (activeCtrl != null && removeIdx in 0 until activeCtrl.mediaItemCount) {
                    activeCtrl.removeMediaItem(removeIdx)
                }
                val mutableUris = playlistUris.toMutableList()
                val mutableTitles = playlistTitles.toMutableList()
                val mutableAudio = playlistIsAudio.toMutableList()
                if (removeIdx < mutableUris.size) mutableUris.removeAt(removeIdx)
                if (removeIdx < mutableTitles.size) mutableTitles.removeAt(removeIdx)
                if (removeIdx < mutableAudio.size) mutableAudio.removeAt(removeIdx)
                playlistUris = mutableUris
                playlistTitles = mutableTitles
                playlistIsAudio = mutableAudio
                if (removeIdx < currentTrackIndex) {
                    currentTrackIndex = (currentTrackIndex - 1).coerceAtLeast(0)
                }
                updateQueueAndModeButtonsUi()
                refreshSheetHeader()
                queueAdapter.notifyDataSetChanged()
            }
        )

        sheetBinding.rvMusicQueue.layoutManager = LinearLayoutManager(this)
        sheetBinding.rvMusicQueue.adapter = queueAdapter
        if (currentTrackIndex in playlistTitles.indices) {
            sheetBinding.rvMusicQueue.scrollToPosition(currentTrackIndex)
        }

        sheetBinding.btnQueueShuffle.setOnClickListener {
            binding.btnShuffle.performClick()
            refreshSheetHeader()
        }
        sheetBinding.btnQueueRepeat.setOnClickListener {
            binding.btnRepeatTrack.performClick()
            refreshSheetHeader()
        }
        sheetBinding.btnQueueClose.setOnClickListener {
            dialog.dismiss()
        }

        refreshSheetHeader()
        dialog.show()
    }

    private fun showMusicMoreDialog() {
        val abLabel = when {
            pointAMs != null && pointBMs != null -> "A-B Loop: Active (Tap to Clear)"
            pointAMs != null -> "A-B Loop: Set Point B"
            else -> "A-B Loop: Set Point A"
        }
        val options = arrayOf(
            "Playback Speed (${currentSpeed}x)",
            "SoundAlive & Dolby Atmos Studio",
            "Scene Bookmarks",
            abLabel,
            "Audio Track / External File"
        )
        AlertDialog.Builder(this)
            .setTitle(cleanMusicDisplayTitle(mediaTitle))
            .setItems(options) { _, which ->
                when (which) {
                    0 -> {
                        val speeds = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
                        val speedLabels = speeds.map { "${it}x" }.toTypedArray()
                        AlertDialog.Builder(this)
                            .setTitle("Playback Speed")
                            .setItems(speedLabels) { _, idx ->
                                currentSpeed = speeds[idx]
                                binding.btnSpeed.text = "${currentSpeed}x"
                                player?.playbackParameters = PlaybackParameters(currentSpeed)
                                showHud("Speed ${currentSpeed}x")
                            }
                            .show()
                    }
                    1 -> showEqualizerDialog()
                    2 -> showBookmarksDialog()
                    3 -> binding.btnAbLoop.performClick()
                    4 -> showAudioTrackDialog()
                }
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showAudioTrackDialog() {
        val ctrl = player ?: return
        val audioGroups = ctrl.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        val activeCand = if (isMovieMode) movieCandidates.getOrNull(activeMovieCandidateIdx) else null
        val multiAudioOpts = activeCand?.audioTrackOptions.orEmpty()

        val labels = mutableListOf<String>()
        val actions = mutableListOf<() -> Unit>()

        if (multiAudioOpts.size > 1) {
            multiAudioOpts.forEachIndexed { idx, opt ->
                val activeTag = if (idx == activeNetMirrorAudioIdx) " (Active)" else " · Switch Audio"
                labels.add("🔊 ${opt.language}$activeTag")
                actions.add {
                    if (idx == activeNetMirrorAudioIdx) {
                        Toast.makeText(this, "Already playing ${opt.language}", Toast.LENGTH_SHORT).show()
                    } else {
                        val resumePosMs = ctrl.currentPosition.coerceAtLeast(0L)
                        val candIdxSnapshot = activeMovieCandidateIdx
                        movieFirstFrameReady = false
                        movieResumeApplied = true
                        cancelDirectMovieWatchdog()
                        showMovieBufferOverlay(
                            "Switching audio to ${opt.language}...",
                            "${activeCand?.qualityLabel ?: "HD"} · Resuming playback"
                        )
                        lifecycleScope.launch {
                            val res = try {
                                withContext(Dispatchers.IO) {
                                    NetMirrorDirectResolver.resolveNetMirrorDownloadUrl(
                                        initialUrl = opt.downloadInfoUrl,
                                        preferredQuality = activeCand?.qualityLabel
                                    )
                                }
                            } catch (e: Exception) {
                                com.mxclone.player.movies.NetMirrorDirectResolver.NetMirrorResolveResult(
                                    ok = false,
                                    error = e.message
                                )
                            }
                            if (isFinishing || isDestroyed || !isMovieMode || activeMovieCandidateIdx != candIdxSnapshot) {
                                return@launch
                            }
                            val finalUrl = res.finalUrl?.takeIf {
                                res.ok && MoviesNetworkClient.isSafePublicHttpUrl(it)
                            }
                            if (finalUrl == null) {
                                hideMovieBufferOverlay()
                                Toast.makeText(
                                    this@PlayerActivity,
                                    res.error ?: "Could not switch audio to ${opt.language}",
                                    Toast.LENGTH_SHORT
                                ).show()
                                return@launch
                            }
                            val ref = res.referer ?: NetMirrorDirectResolver.NETMIRROR_CDN_REFERER
                            val orig = res.origin ?: NetMirrorDirectResolver.NETMIRROR_CDN_ORIGIN
                            StreamHeadersRegistry.register(finalUrl, ref, res.userAgent, origin = orig)
                            activeNetMirrorAudioIdx = idx
                            val watchdog = Runnable {
                                if (isMovieMode && !movieFirstFrameReady && activeMovieCandidateIdx == candIdxSnapshot && !isFinishing && !isDestroyed) {
                                    hideMovieBufferOverlay()
                                    Toast.makeText(
                                        this@PlayerActivity,
                                        "Audio switch timed out",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            }
                            directMovieWatchdog = watchdog
                            handler.postDelayed(watchdog, 14_000L)
                            val updatedCand = activeCand!!.copy(
                                directUrl = finalUrl,
                                referer = ref,
                                userAgent = res.userAgent,
                                audioLabel = opt.language
                            )
                            playResolvedMovieUrl(finalUrl, updatedCand, startPositionMs = resumePosMs)
                            showHud("Audio: ${opt.language}")
                        }
                    }
                }
            }
        }

        audioGroups.forEachIndexed { groupIdx, group ->
            for (trackIdx in 0 until group.length) {
                val format = group.getTrackFormat(trackIdx)
                val lang = format.language?.uppercase() ?: "TRACK ${groupIdx + 1}"
                val codec = format.sampleMimeType?.substringAfter('/')?.uppercase() ?: "AUDIO"
                val channels = if (format.channelCount > 0) "${format.channelCount}ch" else ""
                val selectedTag = if (group.isTrackSelected(trackIdx)) " (Active)" else ""
                val label = "$lang · $codec $channels$selectedTag".trim()
                labels.add(label)
                actions.add {
                    ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
                        .buildUpon()
                        .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, trackIdx))
                        .build()
                    Toast.makeText(this, "Audio: $label", Toast.LENGTH_SHORT).show()
                }
            }
        }

        if (labels.isEmpty()) {
            labels.add("Default Audio Track (Active)")
            actions.add {}
        }

        AlertDialog.Builder(this)
            .setTitle(
                if (multiAudioOpts.size > 1) {
                    "Audio Track (Tamil Default · ${multiAudioOpts.size} Languages)"
                } else {
                    "Audio Language & External File"
                }
            )
            .setItems(labels.toTypedArray()) { _, which ->
                actions.getOrNull(which)?.invoke()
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
                if (currentIsAudio) return true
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

        // Sync Samsung Music Now Playing transport indicators
        val isNight = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val musicInk = if (isNight) Color.WHITE else Color.parseColor("#0F172A")
        val musicInkTint = ColorStateList.valueOf(musicInk)
        ImageViewCompat.setImageTintList(binding.btnMusicShuffle, musicInkTint)
        binding.btnMusicShuffle.alpha = if (shuffleEnabled) 1.0f else 0.45f

        ImageViewCompat.setImageTintList(binding.btnMusicRepeat, musicInkTint)
        binding.btnMusicRepeat.alpha = if (repeatMode != "off") 1.0f else 0.45f
        binding.tvMusicRepeatOneBadge.visibility = if (repeatMode == "one") View.VISIBLE else View.GONE

        binding.btnMusicPrev.alpha = if (hasQueue) 1.0f else 0.55f
        binding.btnMusicNext.alpha = if (hasQueue) 1.0f else 0.55f
        updateMusicFavoriteUi(musicInk)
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
            binding.layoutMovieBufferOverlay.visibility = View.GONE
        } else {
            if (currentIsAudio) {
                binding.musicPlayerStage.visibility = View.VISIBLE
                binding.topControls.visibility = View.GONE
                binding.bottomControls.visibility = View.GONE
            } else if (isLocked) {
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
            !intent.getBooleanExtra(EXTRA_IS_MOVIE_MODE, false) &&
            intent.getStringExtra(EXTRA_MEDIA_URI) == null &&
            intent.data == null
        if (isResumeTap) {
            player?.let { syncStateFromActiveController(it) }
            return
        }
        cancelDirectMovieWatchdog()
        movieTorrentBridge?.stop()
        loadIntentTrackAndQueue(intent)
        externalAudioUri = null
        subtitleUri = null
        hasAutoRotatedForVideo = false
        userOverrodeOrientation = false
        applyZoomScale(1.0f, showFeedback = false)
        updateQueueAndModeButtonsUi()
        updatePlaybackThemeAndAudioStage()
        ensureNotificationPermissionIfNeeded()
        if (isMovieMode) {
            if (player != null) {
                startMovieCandidate(activeMovieCandidateIdx)
            }
        } else {
            player?.let { loadQueueIntoController(it) }
        }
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
        if (isMovieMode) {
            saveMoviePlaybackProgress()
        } else {
            mediaUri?.let { uri ->
                if (!isCurrentStreamLive(ctrl)) {
                    AppPreferences.saveResumePosition(this, uri.toString(), ctrl.currentPosition, ctrl.duration)
                }
            }
        }
        // Only pause when backgrounded if it is a video without Background Play & not in PiP
        if (!exitingViaBack && !isChangingConfigurations && !isInPipMode && !currentIsAudio && !videoBgPlayEnabled) {
            ctrl.pause()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        val ctrl = player
        if (isMovieMode) {
            saveMoviePlaybackProgress()
        } else {
            mediaUri?.let { uri ->
                if (ctrl != null && !isCurrentStreamLive(ctrl)) {
                    AppPreferences.saveResumePosition(this, uri.toString(), ctrl.currentPosition, ctrl.duration)
                }
            }
        }
        cancelDirectMovieWatchdog()
        movieTorrentBridge?.release()
        movieTorrentBridge = null
        handler.removeCallbacksAndMessages(null)
        albumArtExecutor.shutdownNow()
        ctrl?.removeListener(playerListener)
        binding.playerView.player = null
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        player = null
    }

    // -------------------------------------------------------------------------
    // Unified Movie Mode (uses exact normal PlayerActivity controls + gestures)
    // -------------------------------------------------------------------------

    private fun updateMovieSourceButtonUi() {
        if (!isMovieMode || movieCandidates.isEmpty()) {
            binding.btnMovieSource.visibility = View.GONE
            return
        }
        binding.btnMovieSource.visibility = View.VISIBLE
        val cand = movieCandidates.getOrNull(activeMovieCandidateIdx)
        binding.btnMovieSource.text = if (movieCandidates.size > 1) {
            "${cand?.qualityLabel ?: "HD"} (${activeMovieCandidateIdx + 1}/${movieCandidates.size})"
        } else {
            cand?.qualityLabel ?: "HD"
        }
    }

    private fun showMovieBufferOverlay(title: String, detail: String) {
        if (isInPipMode || isFinishing || isDestroyed) return
        binding.tvMovieBufferTitle.text = title
        binding.tvMovieBufferStats.text = detail
        binding.btnMovieBufferSwitchSource.visibility =
            if (movieCandidates.size > 1) View.VISIBLE else View.GONE
        binding.layoutMovieBufferOverlay.visibility = View.VISIBLE
    }

    private fun hideMovieBufferOverlay() {
        binding.layoutMovieBufferOverlay.visibility = View.GONE
    }

    private fun cancelDirectMovieWatchdog() {
        directMovieWatchdog?.let { handler.removeCallbacks(it) }
        directMovieWatchdog = null
    }

    private fun startMovieCandidate(index: Int) {
        if (isFinishing || isDestroyed) return
        val candidate = movieCandidates.getOrNull(index)
        if (candidate == null) {
            hideMovieBufferOverlay()
            showMovieAllSourcesFailedDialog("No more playable sources left for this title.")
            return
        }
        activeMovieCandidateIdx = index
        activeNetMirrorAudioIdx = 0
        autoFallbackAttemptsForTrack = 0
        movieFirstFrameReady = false
        cancelDirectMovieWatchdog()
        updateMovieSourceButtonUi()
        updatePlaybackThemeAndAudioStage()

        val sourceBanner = "Source ${index + 1}/${movieCandidates.size} · ${candidate.shortLabel()}"
        showMovieBufferOverlay("Loading ${candidate.qualityLabel}...", sourceBanner)

        val direct = candidate.directUrl?.takeIf { it.isNotBlank() }
        if (direct != null) {
            movieTorrentBridge?.stop()
            val isNmCdn = NetMirrorDirectResolver.isNetMirrorCdnUrl(direct) ||
                candidate.sourceAddon.contains("NetMirror", ignoreCase = true)
            StreamHeadersRegistry.register(
                url = direct,
                referer = if (isNmCdn) (candidate.referer ?: NetMirrorDirectResolver.NETMIRROR_CDN_REFERER) else candidate.referer,
                userAgent = candidate.userAgent,
                origin = if (isNmCdn) NetMirrorDirectResolver.NETMIRROR_CDN_ORIGIN else null
            )
            val watchdog = Runnable {
                if (isMovieMode && !movieFirstFrameReady && activeMovieCandidateIdx == index && !isFinishing && !isDestroyed) {
                    if (!tryNextMovieCandidate("Direct stream timed out — switching source")) {
                        hideMovieBufferOverlay()
                        showMovieAllSourcesFailedDialog("Direct stream timed out.")
                    }
                }
            }
            directMovieWatchdog = watchdog
            handler.postDelayed(watchdog, 14_000L)
            playResolvedMovieUrl(direct, candidate)
            return
        }

        val pendingResolve = candidate.pendingResolveUrl?.takeIf { it.isNotBlank() }
        if (pendingResolve != null) {
            movieTorrentBridge?.stop()
            val isNetMirror = candidate.sourceAddon.contains("NetMirror", ignoreCase = true) ||
                NetMirrorDirectResolver.isNetMirrorRelatedUrl(pendingResolve)
            val isIsaiDub = !isNetMirror && (
                candidate.sourceAddon.contains("isaiDub", ignoreCase = true) ||
                    IsaiDubDirectResolver.isIsaiDubRelatedUrl(pendingResolve)
                )
            val isMoviesda = !isNetMirror && (
                candidate.sourceAddon.contains("Moviesda", ignoreCase = true) ||
                    MoviesdaDirectResolver.isMoviesdaRelatedUrl(pendingResolve)
                )
            showMovieBufferOverlay(
                if (isNetMirror || isIsaiDub || isMoviesda) "Fetching direct MP4 link..." else "Unwrapping direct link...",
                when {
                    isNetMirror -> "NetMirror Direct (${candidate.qualityLabel} · Tamil)"
                    isMoviesda -> "Moviesda Direct (${candidate.qualityLabel})"
                    isIsaiDub -> "isaiDub Direct (${candidate.qualityLabel})"
                    else -> sourceBanner
                }
            )
            lifecycleScope.launch {
                var unwrapErrorDetail: String? = null
                var resolvedOrigin: String? = null
                val resolved: Triple<String, String?, String?>? = try {
                    withContext(Dispatchers.IO) {
                        if (isNetMirror) {
                            val r = NetMirrorDirectResolver.resolveNetMirrorDownloadUrl(
                                initialUrl = pendingResolve,
                                preferredQuality = candidate.qualityLabel
                            )
                            val finalUrl = r.finalUrl?.takeIf {
                                r.ok && MoviesNetworkClient.isSafePublicHttpUrl(it)
                            }
                            if (finalUrl != null) {
                                resolvedOrigin = r.origin
                                Triple(finalUrl, r.referer, r.userAgent)
                            } else {
                                unwrapErrorDetail = r.error
                                null
                            }
                        } else if (isMoviesda) {
                            val r = MoviesdaDirectResolver.resolveMoviesdaDownloadUrl(
                                initialUrl = pendingResolve,
                                referer = candidate.referer,
                                maxHops = 8,
                                timeoutMs = 18_000L
                            )
                            val finalUrl = r.finalUrl?.takeIf {
                                r.ok && MoviesNetworkClient.isSafePublicHttpUrl(it)
                            }
                            if (finalUrl != null) {
                                Triple(finalUrl, r.referer, r.userAgent)
                            } else {
                                unwrapErrorDetail = r.error
                                null
                            }
                        } else if (isIsaiDub) {
                            val r = IsaiDubDirectResolver.resolveIsaiDubDownloadUrl(
                                initialUrl = pendingResolve,
                                referer = candidate.referer,
                                maxHops = 8,
                                timeoutMs = 18_000L
                            )
                            val finalUrl = r.finalUrl?.takeIf {
                                r.ok && MoviesNetworkClient.isSafePublicHttpUrl(it)
                            }
                            if (finalUrl != null) {
                                Triple(finalUrl, r.referer, r.userAgent)
                            } else {
                                unwrapErrorDetail = r.error
                                null
                            }
                        } else {
                            val tempStream = com.mxclone.player.movies.MovieStreamOption(
                                id = candidate.id,
                                title = candidate.displayTitle,
                                displayTitle = candidate.displayTitle,
                                sourceAddon = candidate.sourceAddon,
                                providerName = candidate.sourceAddon,
                                qualityLabel = candidate.qualityLabel,
                                qualityRank = 0,
                                audioLabel = candidate.audioLabel,
                                isTamilOrDual = true,
                                sizeLabel = candidate.sizeLabel,
                                seeders = candidate.seeders,
                                directUrl = pendingResolve,
                                infoHash = null,
                                fileIdx = null,
                                filename = null,
                                userAgent = candidate.userAgent,
                                referer = candidate.referer
                            )
                            val target = StremioMoviesRepository.resolveDirectDownloadTarget(
                                mediaTitle,
                                tempStream
                            )
                            target?.let { Triple(it.finalUrl, it.referer, it.userAgent) }
                        }
                    }
                } catch (e: Exception) {
                    unwrapErrorDetail = e.message?.takeIf { it.isNotBlank() }
                    null
                }
                if (isFinishing || isDestroyed || !isMovieMode || activeMovieCandidateIdx != index) {
                    return@launch
                }
                if (resolved == null) {
                    if (!tryNextMovieCandidate("Direct link unavailable — switching source")) {
                        hideMovieBufferOverlay()
                        showMovieAllSourcesFailedDialog(
                            unwrapErrorDetail
                                ?: "Could not unwrap a direct MP4 link from ${candidate.sourceAddon}."
                        )
                    }
                    return@launch
                }
                val (resolvedUrl, resolvedReferer, resolvedUa) = resolved
                StreamHeadersRegistry.register(
                    url = resolvedUrl,
                    referer = resolvedReferer,
                    userAgent = resolvedUa,
                    origin = resolvedOrigin
                )
                val watchdog = Runnable {
                    if (isMovieMode && !movieFirstFrameReady && activeMovieCandidateIdx == index && !isFinishing && !isDestroyed) {
                        if (!tryNextMovieCandidate("Direct stream timed out — switching source")) {
                            hideMovieBufferOverlay()
                            showMovieAllSourcesFailedDialog("Direct stream timed out.")
                        }
                    }
                }
                directMovieWatchdog = watchdog
                handler.postDelayed(watchdog, 14_000L)
                playResolvedMovieUrl(
                    resolvedUrl,
                    candidate.copy(
                        directUrl = resolvedUrl,
                        referer = resolvedReferer,
                        userAgent = resolvedUa
                    )
                )
            }
            return
        }

        val bridge = movieTorrentBridge ?: MovieTorrentBridge(
            context = this,
            callback = object : MovieTorrentBridge.Callback {
                override fun onStatusUpdate(title: String, detail: String) {
                    if (!isMovieMode || isFinishing || isDestroyed || movieFirstFrameReady) return
                    showMovieBufferOverlay(title, detail)
                }

                override fun onStreamReady(localHttpUrl: String) {
                    if (!isMovieMode || isFinishing || isDestroyed) return
                    val active = movieCandidates.getOrNull(activeMovieCandidateIdx) ?: return
                    playResolvedMovieUrl(localHttpUrl, active)
                }

                override fun onStreamFailed(reason: String) {
                    if (!isMovieMode || isFinishing || isDestroyed) return
                    if (!tryNextMovieCandidate(reason)) {
                        hideMovieBufferOverlay()
                        showMovieAllSourcesFailedDialog(reason)
                    }
                }
            }
        ).also { movieTorrentBridge = it }

        bridge.startCandidate(candidate)
    }

    private fun playResolvedMovieUrl(
        url: String,
        candidate: MoviePlaybackCandidate,
        startPositionMs: Long = 0L
    ) {
        val ctrl = player ?: return
        val uri = Uri.parse(url)
        mediaUri = uri
        playlistUris = listOf(uri)
        playlistTitles = listOf(mediaTitle)
        playlistIsAudio = listOf(false)
        currentTrackIndex = 0
        currentIsAudio = false

        val inferredMime = inferLiveMimeType(uri)
        val item = buildMediaItem(
            uri = uri,
            title = mediaTitle,
            isAudio = false,
            subUri = subtitleUri,
            extAudio = externalAudioUri,
            probeSidecar = false,
            mimeTypeOverride = inferredMime
        )
        val safeStartMs = startPositionMs.coerceAtLeast(0L)
        if (safeStartMs > 0L) movieResumeApplied = true
        ctrl.setMediaItems(listOf(item), 0, safeStartMs)
        ctrl.trackSelectionParameters = ctrl.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !subtitlesEnabled)
            .setPreferredAudioLanguages("ta", "tam", "en")
            .build()
        ctrl.prepare()
        ctrl.playWhenReady = true
        updatePlaybackThemeAndAudioStage()
        showHud("Playing ${candidate.qualityLabel} (${activeMovieCandidateIdx + 1}/${movieCandidates.size})")
    }

    private fun tryNextMovieCandidate(reason: String): Boolean {
        if (!isMovieMode || movieCandidates.size <= 1) return false
        if (movieFailoverCount >= movieCandidates.size - 1) return false
        val nextIdx = (activeMovieCandidateIdx + 1) % movieCandidates.size
        movieFailoverCount++
        showHud("Switching to source ${nextIdx + 1}/${movieCandidates.size}...")
        startMovieCandidate(nextIdx)
        return true
    }

    private fun showMovieSourcePickerDialog() {
        if (isFinishing || isDestroyed || movieCandidates.isEmpty()) return
        val labels = movieCandidates.mapIndexed { idx, c ->
            val mark = if (idx == activeMovieCandidateIdx) "✓ " else ""
            "$mark#${idx + 1} · ${c.shortLabel()}"
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Switch Movie Source (${movieCandidates.size})")
            .setItems(labels) { _, which ->
                if (which in movieCandidates.indices) {
                    movieFailoverCount = 0
                    player?.stop()
                    startMovieCandidate(which)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showMovieAllSourcesFailedDialog(reason: String) {
        if (isFinishing || isDestroyed) return
        val builder = AlertDialog.Builder(this)
            .setTitle("Unable to Start Movie Stream")
            .setMessage("Tried ${activeMovieCandidateIdx + 1} of ${movieCandidates.size} source(s).\n$reason\n\nTap Switch Source to try another link or Retry.")
            .setPositiveButton("Retry") { _, _ ->
                movieFailoverCount = 0
                startMovieCandidate(activeMovieCandidateIdx)
            }
            .setNegativeButton("Back to Movies") { _, _ ->
                exitToLibrary()
            }
        if (movieCandidates.size > 1) {
            builder.setNeutralButton("Pick Source") { _, _ ->
                showMovieSourcePickerDialog()
            }
        }
        runCatching { builder.show() }
    }

    private fun saveMoviePlaybackProgress() {
        if (!isMovieMode || movieId.isBlank()) return
        val ctrl = player ?: return
        val pos = ctrl.currentPosition
        val dur = ctrl.duration.coerceAtLeast(0L)
        if (pos >= 3_000L) {
            MoviesPreferences.savePlaybackProgress(
                context = this,
                movieId = movieId,
                name = mediaTitle,
                posterUrl = moviePosterUrl,
                backgroundUrl = movieBackdropUrl,
                releaseYear = movieYear,
                description = movieDesc,
                positionMs = pos,
                durationMs = dur
            )
        }
    }
}
