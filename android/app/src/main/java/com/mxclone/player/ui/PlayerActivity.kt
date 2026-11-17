package com.mxclone.player.ui

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.media.AudioManager
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Rational
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.widget.SeekBar
import android.widget.Toast
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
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
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.ui.AspectRatioFrameLayout
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.databinding.ActivityPlayerBinding
import com.mxclone.player.model.MediaFormatter
import kotlin.math.abs

@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_MEDIA_URI = "extra_media_uri"
    }

    private lateinit var binding: ActivityPlayerBinding
    private var player: ExoPlayer? = null
    private lateinit var audioManager: AudioManager
    private lateinit var mediaSourceFactory: DefaultMediaSourceFactory

    private var equalizer: Equalizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null

    private var mediaUri: Uri? = null
    private var mediaTitle: String = "MX Studio Player"
    private var subtitleUri: Uri? = null
    private var externalAudioUri: Uri? = null
    private var isLandscapeLocked: Boolean = false
    private var hasAutoRotatedForVideo: Boolean = false
    private var userOverrodeOrientation: Boolean = false

    private var decoderMode: String = "HW+"
    private var seekStepMs: Long = 10_000L
    private var currentSpeed: Float = 1.0f
    private var currentAspectIndex: Int = 0
    private var isLocked: Boolean = false
    private var controlsVisible: Boolean = true

    private enum class DragMode {
        NONE, SEEK, BRIGHTNESS, VOLUME
    }

    private var pointAMs: Long? = null
    private var pointBMs: Long? = null
    private var currentBoostPercent: Int = 100
    private var currentColorGradeIndex: Int = 0
    private var resumeAppliedForCurrentUri: Boolean = false
    private var isHoldBoostActive: Boolean = false
    private var speedBeforeHold: Float = 1.0f

    private val handler = Handler(Looper.getMainLooper())
    private var isSeekingByUser = false
    private var activeDragMode = DragMode.NONE
    private var dragStartX = 0f
    private var dragStartY = 0f
    private var dragStartBrightness = 0.5f
    private var dragStartVolumeFloat = 0f
    private var dragStartPositionMs = 0L
    private var lastAppliedStreamVolume = -1
    private var lastSeekPreviewMs = 0L

    private val hideHudRunnable = Runnable {
        binding.tvGestureHud.visibility = View.GONE
        binding.llBrightnessHud.visibility = View.GONE
        binding.llVolumeHud.visibility = View.GONE
        binding.centerControls.animate().alpha(1f).setDuration(150L).start()
    }

    private val holdSpeedBoostRunnable = Runnable {
        val exo = player ?: return@Runnable
        if (!isLocked && activeDragMode == DragMode.NONE) {
            isHoldBoostActive = true
            speedBeforeHold = currentSpeed
            currentSpeed = 2.0f
            exo.playbackParameters = PlaybackParameters(2.0f)
            binding.btnSpeed.text = "2.0x"
            showHud("2.0x Speed Boost", autoHide = false)
        }
    }

    private val subtitlePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            subtitleUri = uri
            reloadMediaWithTracks()
            Toast.makeText(this, "Subtitle loaded", Toast.LENGTH_SHORT).show()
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
            val exo = player
            if (exo != null && exo.duration > 0) {
                val pos = exo.currentPosition
                val dur = exo.duration

                if (!isSeekingByUser) {
                    binding.seekBar.max = dur.toInt().coerceAtLeast(1)
                    binding.seekBar.progress = pos.toInt().coerceAtLeast(0)
                    binding.tvPosition.text = MediaFormatter.formatDuration(pos)
                    binding.tvDuration.text = MediaFormatter.formatDuration(dur)
                }

                val a = pointAMs
                val b = pointBMs
                if (a != null && b != null && b > a && pos >= b) {
                    exo.seekTo(a)
                }
            }
            handler.postDelayed(this, 250L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
        binding.btnDecoder.text = decoderMode

        mediaUri = intent.getStringExtra(EXTRA_MEDIA_URI)?.let { Uri.parse(it) } ?: intent.data
        mediaTitle = intent.getStringExtra(EXTRA_TITLE)
            ?: mediaUri?.lastPathSegment
            ?: "Media Playback"
        binding.tvVideoTitle.text = mediaTitle

        setupControls()
        setupTouchGestures()
        initPlayer()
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

    private fun initPlayer() {
        if (mediaUri == null) {
            Toast.makeText(this, "No media source provided", Toast.LENGTH_SHORT).show()
            finish()
            return
        }

        // FFmpeg extension renderer enabled in HW+ and SW modes for AC3, EAC3, DTS, FLAC, ALAC, OPUS, WMA, APE, WAV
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

        mediaSourceFactory = DefaultMediaSourceFactory(this, extractorsFactory)

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()

        exo.setAudioAttributes(audioAttributes, true)
        exo.setHandleAudioBecomingNoisy(true)
        exo.setSeekParameters(SeekParameters.CLOSEST_SYNC)

        val preferredAudioLang = AppPreferences.getPreferredAudioLanguage(this)
        exo.trackSelectionParameters = exo.trackSelectionParameters
            .buildUpon()
            .setPreferredAudioLanguage(preferredAudioLang)
            .build()

        player = exo
        binding.playerView.player = exo

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY) {
                    attachAudioEffects(exo.audioSessionId)
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                binding.btnPlayPause.setImageResource(
                    if (isPlaying) R.drawable.ic_pause else R.drawable.ic_play
                )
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
        })

        reloadMediaWithTracks()
        exo.prepare()
        exo.playWhenReady = true
        handler.post(progressRunnable)
    }

    private fun reloadMediaWithTracks() {
        val exo = player ?: return
        val uri = mediaUri ?: return
        val resumePosition = if (!resumeAppliedForCurrentUri) {
            resumeAppliedForCurrentUri = true
            if (AppPreferences.isResumeEnabled(this)) {
                AppPreferences.getResumePosition(this, uri.toString()).coerceAtLeast(0L)
            } else {
                0L
            }
        } else {
            exo.currentPosition.coerceAtLeast(0L)
        }

        val builder = MediaItem.Builder().setUri(uri)
        subtitleUri?.let { sub ->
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

        val primarySource = mediaSourceFactory.createMediaSource(builder.build())
        val extAudio = externalAudioUri
        if (extAudio != null) {
            val extSource = mediaSourceFactory.createMediaSource(MediaItem.fromUri(extAudio))
            exo.setMediaSource(MergingMediaSource(primarySource, extSource), resumePosition)
        } else {
            exo.setMediaSource(primarySource, resumePosition)
        }
        exo.prepare()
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

    private fun setupControls() {
        binding.btnBack.setOnClickListener { finish() }

        binding.btnPlayPause.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            if (exo.isPlaying) exo.pause() else exo.play()
        }

        binding.btnRewind.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            exo.seekTo((exo.currentPosition - seekStepMs).coerceAtLeast(0L))
            showHud("-${seekStepMs / 1000}s")
        }

        binding.btnForward.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            exo.seekTo((exo.currentPosition + seekStepMs).coerceAtMost(exo.duration.coerceAtLeast(0L)))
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
            Toast.makeText(this, "Decoder switched to $decoderMode", Toast.LENGTH_SHORT).show()
        }

        binding.btnColorGrade.setOnClickListener { showColorGradeDialog() }
        binding.btnBookmark.setOnClickListener { showBookmarksDialog() }
        binding.btnAudioTrack.setOnClickListener { showAudioTrackDialog() }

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
        }

        binding.btnAspect.setOnClickListener {
            val modes = listOf(
                AspectRatioFrameLayout.RESIZE_MODE_FIT to "Fit",
                AspectRatioFrameLayout.RESIZE_MODE_FILL to "Stretch",
                AspectRatioFrameLayout.RESIZE_MODE_ZOOM to "Crop"
            )
            currentAspectIndex = (currentAspectIndex + 1) % modes.size
            val (mode, label) = modes[currentAspectIndex]
            binding.playerView.resizeMode = mode
            showHud("Aspect: $label")
        }

        binding.btnAbLoop.setOnClickListener {
            val pos = player?.currentPosition ?: 0L
            when {
                pointAMs == null -> {
                    pointAMs = pos
                    binding.btnAbLoop.setColorFilter(
                        ContextCompat.getColor(this, R.color.mx_primary_light)
                    )
                    showHud("Loop A Set")
                }
                pointBMs == null -> {
                    if (pos > (pointAMs ?: 0L)) {
                        pointBMs = pos
                        binding.btnAbLoop.setColorFilter(
                            ContextCompat.getColor(this, R.color.mx_primary_light)
                        )
                        showHud("A-B Loop Active")
                    }
                }
                else -> {
                    pointAMs = null
                    pointBMs = null
                    binding.btnAbLoop.setColorFilter(
                        ContextCompat.getColor(this, R.color.mx_text_primary)
                    )
                    showHud("A-B Loop Off")
                }
            }
        }

        binding.btnSubtitle.setOnClickListener {
            subtitlePickerLauncher.launch(arrayOf("*/*"))
        }

        binding.btnEqualizer.setOnClickListener { showEqualizerDialog() }

        binding.btnPip.setOnClickListener {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .build()
                enterPictureInPictureMode(params)
            }
        }

        binding.btnLock.setOnClickListener {
            isLocked = true
            binding.topControls.visibility = View.GONE
            binding.centerControls.visibility = View.GONE
            binding.bottomControls.visibility = View.GONE
            binding.btnUnlock.visibility = View.VISIBLE
            setImmersiveSystemBars(hidden = true)
        }

        binding.btnUnlock.setOnClickListener {
            isLocked = false
            controlsVisible = true
            binding.btnUnlock.visibility = View.GONE
            binding.topControls.visibility = View.VISIBLE
            binding.centerControls.visibility = View.VISIBLE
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
        val exo = player ?: return
        val audioGroups = exo.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }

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
                exo.trackSelectionParameters = exo.trackSelectionParameters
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

    private fun showEqualizerDialog() {
        val eq = equalizer
        val presets = if (eq != null) {
            (0 until eq.numberOfPresets).map { idx -> eq.getPresetName(idx.toShort()) }.toTypedArray()
        } else {
            arrayOf("Normal", "Bass Boost", "Cinema", "Vocal")
        }

        AlertDialog.Builder(this)
            .setTitle("Audio Equalizer & Boost")
            .setItems(presets) { _, which ->
                eq?.let {
                    try {
                        it.usePreset(which.toShort())
                    } catch (_: Exception) {
                    }
                }
                Toast.makeText(this, "EQ Preset: ${presets[which]}", Toast.LENGTH_SHORT).show()
            }
            .setNeutralButton("Toggle 150% Boost") { _, _ ->
                currentBoostPercent = if (currentBoostPercent > 100) 100 else 150
                loudnessEnhancer?.apply {
                    setTargetGain(if (currentBoostPercent > 100) 900 else 0)
                    enabled = currentBoostPercent > 100
                }
                Toast.makeText(this, "Volume Boost: $currentBoostPercent%", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showColorGradeDialog() {
        val profiles = arrayOf(
            "Normal (Bypass)",
            "Cinema Warm (Amber Film)",
            "Night Comfort (Low Blue Light)",
            "Silver Noir (Deep Slate)"
        )
        AlertDialog.Builder(this)
            .setTitle("Cinema Color Grading")
            .setSingleChoiceItems(profiles, currentColorGradeIndex) { dialog, which ->
                currentColorGradeIndex = which
                applyColorGradeOverlay(which)
                showHud("Look: ${profiles[which].substringBefore(" (")}")
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun applyColorGradeOverlay(index: Int) {
        when (index) {
            1 -> {
                binding.viewColorGradeOverlay.visibility = View.VISIBLE
                binding.viewColorGradeOverlay.setBackgroundColor(Color.argb(38, 245, 158, 11))
            }
            2 -> {
                binding.viewColorGradeOverlay.visibility = View.VISIBLE
                binding.viewColorGradeOverlay.setBackgroundColor(Color.argb(66, 180, 83, 9))
            }
            3 -> {
                binding.viewColorGradeOverlay.visibility = View.VISIBLE
                binding.viewColorGradeOverlay.setBackgroundColor(Color.argb(68, 15, 23, 42))
            }
            else -> {
                binding.viewColorGradeOverlay.visibility = View.GONE
            }
        }
    }

    private fun showBookmarksDialog() {
        val uriStr = mediaUri?.toString() ?: return
        val exo = player ?: return
        val currentMs = exo.currentPosition.coerceAtLeast(0L)
        val bookmarks = AppPreferences.getBookmarks(this, uriStr)

        if (bookmarks.isEmpty()) {
            AlertDialog.Builder(this)
                .setTitle("Scene Bookmarks")
                .setMessage("No bookmarks saved yet for this video.\nCurrent position: ${MediaFormatter.formatDuration(currentMs)}")
                .setPositiveButton("+ Bookmark ${MediaFormatter.formatDuration(currentMs)}") { _, _ ->
                    AppPreferences.addBookmark(this, uriStr, currentMs, "Scene @ ${MediaFormatter.formatDuration(currentMs)}")
                    Toast.makeText(this, "Scene bookmark saved", Toast.LENGTH_SHORT).show()
                }
                .setNegativeButton("Close", null)
                .show()
            return
        }

        val labels = bookmarks.map {
            "${MediaFormatter.formatDuration(it.positionMs)} · ${it.label}"
        }.toTypedArray()

        AlertDialog.Builder(this)
            .setTitle("Scene Bookmarks (${bookmarks.size})")
            .setItems(labels) { _, which ->
                val target = bookmarks[which]
                exo.seekTo(target.positionMs)
                showHud("Jumped to ${MediaFormatter.formatDuration(target.positionMs)}")
            }
            .setPositiveButton("+ Add ${MediaFormatter.formatDuration(currentMs)}") { _, _ ->
                AppPreferences.addBookmark(this, uriStr, currentMs, "Scene ${bookmarks.size + 1}")
                Toast.makeText(this, "Scene bookmark saved", Toast.LENGTH_SHORT).show()
            }
            .setNeutralButton("Remove One") { _, _ ->
                AlertDialog.Builder(this)
                    .setTitle("Remove Bookmark")
                    .setItems(labels) { _, idx ->
                        AppPreferences.removeBookmark(this, uriStr, bookmarks[idx].id)
                        Toast.makeText(this, "Bookmark removed", Toast.LENGTH_SHORT).show()
                    }
                    .setNegativeButton("Cancel", null)
                    .show()
            }
            .setNegativeButton("Close", null)
            .show()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupTouchGestures() {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop.toFloat().coerceAtLeast(18f)

        val gestureDetector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (!isLocked) {
                    controlsVisible = !controlsVisible
                    val vis = if (controlsVisible) View.VISIBLE else View.GONE
                    binding.topControls.visibility = vis
                    binding.centerControls.visibility = vis
                    binding.bottomControls.visibility = vis
                    setImmersiveSystemBars(hidden = !controlsVisible)
                }
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (isLocked) return true
                val exo = player ?: return true
                val width = binding.playerRoot.width.coerceAtLeast(1)
                when {
                    e.x < width * 0.35f -> {
                        exo.seekTo((exo.currentPosition - seekStepMs).coerceAtLeast(0L))
                        showHud("-${seekStepMs / 1000}s")
                    }
                    e.x > width * 0.65f -> {
                        exo.seekTo((exo.currentPosition + seekStepMs).coerceAtMost(exo.duration.coerceAtLeast(0L)))
                        showHud("+${seekStepMs / 1000}s")
                    }
                    else -> {
                        if (exo.isPlaying) exo.pause() else exo.play()
                        showHud(if (exo.isPlaying) "Playing" else "Paused")
                    }
                }
                return true
            }
        })

        val scaleDetector = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                if (isLocked) return false
                binding.playerView.resizeMode = if (detector.scaleFactor > 1.05f) {
                    AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                } else if (detector.scaleFactor < 0.95f) {
                    AspectRatioFrameLayout.RESIZE_MODE_FIT
                } else {
                    binding.playerView.resizeMode
                }
                return true
            }
        })

        binding.playerView.setOnTouchListener { v, event ->
            scaleDetector.onTouchEvent(event)
            gestureDetector.onTouchEvent(event)

            if (!isLocked) {
                if (event.pointerCount > 1) {
                    handler.removeCallbacks(holdSpeedBoostRunnable)
                    restoreHoldBoostIfNeeded()
                    activeDragMode = DragMode.NONE
                } else {
                    when (event.actionMasked) {
                        MotionEvent.ACTION_DOWN -> {
                            activeDragMode = DragMode.NONE
                            isHoldBoostActive = false
                            dragStartX = event.x
                            dragStartY = event.y
                            dragStartBrightness = resolveCurrentBrightness()
                            val curVol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                            lastAppliedStreamVolume = curVol
                            val maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                            dragStartVolumeFloat = if (decoderMode != "HW" && curVol >= maxVol && currentBoostPercent > 100) {
                                maxVol * (currentBoostPercent / 100f)
                            } else {
                                curVol.toFloat()
                            }
                            dragStartPositionMs = player?.currentPosition ?: 0L
                            handler.removeCallbacks(holdSpeedBoostRunnable)
                            handler.postDelayed(holdSpeedBoostRunnable, 450L)
                        }

                        MotionEvent.ACTION_MOVE -> {
                            val width = binding.playerRoot.width.coerceAtLeast(1).toFloat()
                            val height = binding.playerRoot.height.coerceAtLeast(1).toFloat()
                            val dx = event.x - dragStartX
                            val dy = event.y - dragStartY

                            if (abs(dx) > touchSlop || abs(dy) > touchSlop) {
                                handler.removeCallbacks(holdSpeedBoostRunnable)
                            }

                            if (!isHoldBoostActive && activeDragMode == DragMode.NONE && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
                                activeDragMode = when {
                                    abs(dx) > abs(dy) * 1.45f -> DragMode.SEEK
                                    dragStartX < width * 0.5f -> DragMode.BRIGHTNESS
                                    else -> DragMode.VOLUME
                                }
                                handler.removeCallbacks(hideHudRunnable)
                                if (controlsVisible) {
                                    binding.centerControls.alpha = 0.2f
                                }
                            }

                            when (activeDragMode) {
                                DragMode.BRIGHTNESS -> {
                                    val span = max(220f, height * 0.78f)
                                    val updated = (dragStartBrightness - dy / span).coerceIn(0.02f, 1.0f)
                                    val lp = window.attributes
                                    lp.screenBrightness = updated
                                    window.attributes = lp
                                    showBrightnessHud((updated * 100f).roundToInt())
                                }

                                DragMode.VOLUME -> {
                                    val maxStreamVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
                                    val allowBoost = decoderMode != "HW"
                                    val maxTargetFloat = if (allowBoost) maxStreamVol * 2f else maxStreamVol.toFloat()
                                    val span = max(220f, height * 0.78f)
                                    val deltaUnits = (-dy / span) * maxTargetFloat
                                    val targetFloat = (dragStartVolumeFloat + deltaUnits).coerceIn(0f, maxTargetFloat)

                                    val clampedStreamVol = targetFloat.roundToInt().coerceIn(0, maxStreamVol)
                                    if (clampedStreamVol != lastAppliedStreamVolume) {
                                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, clampedStreamVol, 0)
                                        lastAppliedStreamVolume = clampedStreamVol
                                    }

                                    val displayPct = ((targetFloat / maxStreamVol) * 100f).roundToInt()
                                        .coerceIn(0, if (allowBoost) 200 else 100)
                                    if (allowBoost) {
                                        currentBoostPercent = displayPct.coerceAtLeast(100)
                                        loudnessEnhancer?.apply {
                                            val gainMb = ((currentBoostPercent - 100).coerceAtLeast(0)) * 18
                                            setTargetGain(gainMb)
                                            enabled = currentBoostPercent > 100
                                        }
                                    }
                                    showVolumeHud(displayPct, if (allowBoost) 200 else 100)
                                }

                                DragMode.SEEK -> {
                                    val exo = player
                                    if (exo != null && exo.duration > 0) {
                                        val dur = exo.duration
                                        val seekWindow = min(90_000f, max(25_000f, dur * 0.35f))
                                        val targetMs = (dragStartPositionMs + (dx / width) * seekWindow)
                                            .toLong()
                                            .coerceIn(0L, dur)
                                        val now = System.currentTimeMillis()
                                        if (now - lastSeekPreviewMs > 110L) {
                                            exo.seekTo(targetMs)
                                            lastSeekPreviewMs = now
                                        }
                                        val deltaSec = ((targetMs - dragStartPositionMs) / 1000L).toInt()
                                        val sign = if (deltaSec >= 0) "+" else "-"
                                        showHud(
                                            "${MediaFormatter.formatDuration(targetMs)} ($sign${abs(deltaSec)}s)",
                                            autoHide = false
                                        )
                                    }
                                }

                                DragMode.NONE -> Unit
                            }
                        }

                        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                            handler.removeCallbacks(holdSpeedBoostRunnable)
                            val wasBoost = restoreHoldBoostIfNeeded()
                            if (activeDragMode == DragMode.SEEK) {
                                val width = binding.playerRoot.width.coerceAtLeast(1).toFloat()
                                val dx = event.x - dragStartX
                                val exo = player
                                if (exo != null && exo.duration > 0) {
                                    val dur = exo.duration
                                    val seekWindow = min(90_000f, max(25_000f, dur * 0.35f))
                                    val targetMs = (dragStartPositionMs + (dx / width) * seekWindow)
                                        .toLong()
                                        .coerceIn(0L, dur)
                                    exo.seekTo(targetMs)
                                }
                            }
                            if (activeDragMode != DragMode.NONE || wasBoost) {
                                handler.removeCallbacks(hideHudRunnable)
                                handler.postDelayed(hideHudRunnable, if (wasBoost) 450L else 750L)
                            }
                            activeDragMode = DragMode.NONE
                        }
                    }
                }
            }

            if (event.actionMasked == MotionEvent.ACTION_UP) {
                v.performClick()
            }
            true
        }
    }

    private fun restoreHoldBoostIfNeeded(): Boolean {
        if (!isHoldBoostActive) return false
        isHoldBoostActive = false
        currentSpeed = speedBeforeHold
        player?.playbackParameters = PlaybackParameters(currentSpeed)
        binding.btnSpeed.text = "${currentSpeed}x"
        return true
    }

    private fun resolveCurrentBrightness(): Float {
        val current = window.attributes.screenBrightness
        if (current in 0.01f..1.0f) return current
        return try {
            val sysVal = Settings.System.getInt(contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
            (sysVal / 255f).coerceIn(0.05f, 1.0f)
        } catch (_: Exception) {
            0.5f
        }
    }

    private fun showBrightnessHud(percent: Int) {
        handler.removeCallbacks(hideHudRunnable)
        binding.llVolumeHud.visibility = View.GONE
        binding.tvGestureHud.visibility = View.GONE
        binding.llBrightnessHud.visibility = View.VISIBLE
        binding.tvBrightnessPct.text = "$percent%"
        val trackHeight = binding.brightnessTrack.height.takeIf { it > 0 }
            ?: (96 * resources.displayMetrics.density).toInt()
        val fillLp = binding.viewBrightnessFill.layoutParams
        fillLp.height = ((percent.coerceIn(2, 100) / 100f) * trackHeight).toInt().coerceAtLeast(4)
        binding.viewBrightnessFill.layoutParams = fillLp
    }

    private fun showVolumeHud(percent: Int, maxPercent: Int) {
        handler.removeCallbacks(hideHudRunnable)
        binding.llBrightnessHud.visibility = View.GONE
        binding.tvGestureHud.visibility = View.GONE
        binding.llVolumeHud.visibility = View.VISIBLE
        binding.tvVolumePct.text = "$percent%"
        val trackHeight = binding.volumeTrack.height.takeIf { it > 0 }
            ?: (96 * resources.displayMetrics.density).toInt()
        val ratio = (percent.toFloat() / maxPercent.coerceAtLeast(100)).coerceIn(0f, 1f)
        val fillLp = binding.viewVolumeFill.layoutParams
        fillLp.height = (ratio * trackHeight).toInt().coerceAtLeast(4)
        binding.viewVolumeFill.layoutParams = fillLp
    }

    private fun showHud(text: String, autoHide: Boolean = true) {
        handler.removeCallbacks(hideHudRunnable)
        binding.llBrightnessHud.visibility = View.GONE
        binding.llVolumeHud.visibility = View.GONE
        binding.tvGestureHud.text = text
        binding.tvGestureHud.visibility = View.VISIBLE
        if (autoHide) {
            handler.postDelayed(hideHudRunnable, 850L)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        persistResumePosition()
        setIntent(intent)
        mediaUri = intent.getStringExtra(EXTRA_MEDIA_URI)?.let { Uri.parse(it) } ?: intent.data
        mediaTitle = intent.getStringExtra(EXTRA_TITLE) ?: "Media Playback"
        binding.tvVideoTitle.text = mediaTitle
        externalAudioUri = null
        hasAutoRotatedForVideo = false
        userOverrodeOrientation = false
        resumeAppliedForCurrentUri = false
        reloadMediaWithTracks()
    }

    private fun persistResumePosition() {
        val uriStr = mediaUri?.toString() ?: return
        val exo = player ?: return
        if (!AppPreferences.isResumeEnabled(this)) return
        val pos = exo.currentPosition
        val dur = exo.duration
        if (dur > 0 && pos >= dur - 3_000L) {
            AppPreferences.saveResumePosition(this, uriStr, 0L)
        } else if (pos > 2_000L) {
            AppPreferences.saveResumePosition(this, uriStr, pos)
        }
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(holdSpeedBoostRunnable)
        restoreHoldBoostIfNeeded()
        persistResumePosition()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && player?.isPlaying == true) {
            enterPictureInPictureMode(
                PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build()
            )
        }
    }

    override fun onDestroy() {
        persistResumePosition()
        super.onDestroy()
        handler.removeCallbacks(progressRunnable)
        handler.removeCallbacks(holdSpeedBoostRunnable)
        equalizer?.release()
        loudnessEnhancer?.release()
        player?.release()
        player = null
    }
}
