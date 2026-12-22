package com.mxstudio.app

import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Rational
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider
import androidx.media3.exoplayer.drm.ExoMediaDrm
import androidx.media3.exoplayer.drm.FrameworkMediaDrm
import androidx.media3.exoplayer.drm.MediaDrmCallback
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.mxstudio.app.backend.NetClient
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import kotlin.math.abs

@OptIn(UnstableApi::class)
class NativePlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_ID = "extra_id"
        const val EXTRA_URL = "extra_url"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_SUBTITLE = "extra_subtitle"
        const val EXTRA_REFERER = "extra_referer"
        const val EXTRA_USER_AGENT = "extra_user_agent"
        const val EXTRA_COOKIE = "extra_cookie"
        const val EXTRA_ORIGIN = "extra_origin"
        const val EXTRA_CLEARKEY_KID = "extra_clearkey_kid"
        const val EXTRA_CLEARKEY_KEY = "extra_clearkey_key"
        const val EXTRA_RESUME_SEC = "extra_resume_sec"
        const val EXTRA_DURATION_SEC = "extra_duration_sec"
        const val EXTRA_IS_LIVE = "extra_is_live"
        const val EXTRA_PREFER_SW = "extra_prefer_sw"
        const val EXTRA_AUDIO_TRACK_INDEX = "extra_audio_track_index"
        const val EXTRA_SUBTITLES_JSON = "extra_subtitles_json"

        const val EXTRA_RESULT_ID = "result_id"
        const val EXTRA_RESULT_RESUME_SEC = "result_resume_sec"
        const val EXTRA_RESULT_DURATION_SEC = "result_duration_sec"
    }

    private var mediaId: String = ""
    private var mediaUrl: String = ""
    private var mediaTitle: String = "MX Studio"
    private var mediaSubtitle: String = ""
    private var headerReferer: String = ""
    private var headerUserAgent: String = ""
    private var headerCookie: String = ""
    private var headerOrigin: String = ""
    private var clearKeyKid: String = ""
    private var clearKeyKey: String = ""
    private var initialResumeSec: Double = 0.0
    private var knownDurationSec: Double = 0.0
    private var isLiveStream: Boolean = false
    private var useSwDecoder: Boolean = false
    private var preferredAudioIndex: Int = -1
    private var subtitlesJson: String = "[]"

    private var exoPlayer: ExoPlayer? = null
    private lateinit var playerView: PlayerView
    private lateinit var controlsOverlay: FrameLayout
    private lateinit var topBar: LinearLayout
    private lateinit var bottomBar: LinearLayout
    private lateinit var centerRow: LinearLayout
    private lateinit var loadingSpinner: ProgressBar
    private lateinit var titleText: TextView
    private lateinit var subtitleText: TextView
    private lateinit var decoderBadge: TextView
    private lateinit var speedBadge: TextView
    private lateinit var gestureHud: TextView
    private lateinit var playPauseBtn: ImageButton
    private lateinit var lockBtn: ImageButton
    private lateinit var seekBar: SeekBar
    private lateinit var currentTimeText: TextView
    private lateinit var durationTimeText: TextView

    private val handler = Handler(Looper.getMainLooper())
    private var controlsVisible = true
    private var isLocked = false
    private var isDraggingSeek = false
    private var currentSpeed = 1.0f
    private var speedBeforeHold = 1.0f
    private var isLongPressSpeedActive = false
    private var resizeModeIdx = 0
    private var autoSwFallbackUsed = false
    private var initialSeekApplied = false
    private var appliedInitialAudioTrack = false
    private var userChangedOrientation = false
    private var autoAppliedVideoOrientation = false
    private var lastReportedPosSec = 0.0
    private var lastReportedDurSec = 0.0

    private val hideControlsRunnable = Runnable {
        if (!isDraggingSeek && !isLocked && exoPlayer?.isPlaying == true) {
            setControlsVisible(false)
        }
    }

    private val progressUpdateRunnable = object : Runnable {
        override fun run() {
            updateProgressUi()
            handler.postDelayed(this, 500L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        readIntentExtras(intent)
        if (mediaUrl.isBlank()) {
            finish()
            return
        }

        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE

        buildPlayerUi()
        hideSystemBars()
        initExoPlayer(resumeFromMs = (initialResumeSec * 1000.0).toLong().coerceAtLeast(0L))
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemBars()
        }
    }

    private fun readIntentExtras(intent: Intent?) {
        if (intent == null) return
        mediaId = intent.getStringExtra(EXTRA_ID).orEmpty()
        mediaUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
        mediaTitle = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "MX Studio" }
        mediaSubtitle = intent.getStringExtra(EXTRA_SUBTITLE).orEmpty()
        headerReferer = intent.getStringExtra(EXTRA_REFERER).orEmpty()
        headerUserAgent = intent.getStringExtra(EXTRA_USER_AGENT).orEmpty()
        headerCookie = intent.getStringExtra(EXTRA_COOKIE).orEmpty()
        headerOrigin = intent.getStringExtra(EXTRA_ORIGIN).orEmpty()
        clearKeyKid = intent.getStringExtra(EXTRA_CLEARKEY_KID).orEmpty()
        clearKeyKey = intent.getStringExtra(EXTRA_CLEARKEY_KEY).orEmpty()
        initialResumeSec = intent.getDoubleExtra(EXTRA_RESUME_SEC, 0.0)
        knownDurationSec = intent.getDoubleExtra(EXTRA_DURATION_SEC, 0.0)
        isLiveStream = intent.getBooleanExtra(EXTRA_IS_LIVE, false)
        useSwDecoder = intent.getBooleanExtra(EXTRA_PREFER_SW, false)
        preferredAudioIndex = intent.getIntExtra(EXTRA_AUDIO_TRACK_INDEX, -1)
        subtitlesJson = intent.getStringExtra(EXTRA_SUBTITLES_JSON).orEmpty().ifBlank { "[]" }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun buildPlayerUi() {
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        playerView = PlayerView(this).apply {
            useController = false
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
            setBackgroundColor(Color.BLACK)
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }
        root.addView(playerView)

        loadingSpinner = ProgressBar(this).apply {
            isIndeterminate = true
            visibility = View.VISIBLE
            layoutParams = FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER)
        }
        root.addView(loadingSpinner)

        gestureHud = TextView(this).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            setBackgroundColor(Color.parseColor("#B30B0D13"))
            setPadding(dp(16), dp(8), dp(16), dp(8))
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ).apply { bottomMargin = dp(84) }
        }
        root.addView(gestureHud)

        controlsOverlay = FrameLayout(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        // Top Bar
        topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#99050608"))
            setPadding(dp(12), dp(14), dp(12), dp(12))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        }

        val backBtn = makeIconBtn(R.drawable.ic_back, "Back") {
            finishWithResult()
        }
        topBar.addView(backBtn)

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, FrameLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(8)
                marginEnd = dp(8)
            }
        }
        titleText = TextView(this).apply {
            text = mediaTitle
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
        }
        subtitleText = TextView(this).apply {
            text = mediaSubtitle
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 1
            visibility = if (mediaSubtitle.isBlank()) View.GONE else View.VISIBLE
        }
        titleCol.addView(titleText)
        titleCol.addView(subtitleText)
        topBar.addView(titleCol)

        decoderBadge = makePillText(if (useSwDecoder) "SW" else "HW") {
            toggleDecoderEngine()
        }
        speedBadge = makePillText("1.0x") {
            cyclePlaybackSpeed()
        }
        topBar.addView(decoderBadge)
        topBar.addView(speedBadge)
        topBar.addView(makeIconBtn(R.drawable.ic_audiotrack, "Audio Tracks") { showAudioTrackDialog() })
        topBar.addView(makeIconBtn(R.drawable.ic_subtitles, "Subtitles") { showSubtitleDialog() })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            topBar.addView(makeIconBtn(R.drawable.ic_pip, "PiP") { enterPip() })
        }
        controlsOverlay.addView(topBar)

        // Center Controls
        centerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            )
        }
        centerRow.addView(makeIconBtn(R.drawable.ic_replay_10, "Rewind 10s", dp(52)) {
            seekByMs(-10_000L)
        })
        playPauseBtn = makeIconBtn(R.drawable.ic_pause, "Play/Pause", dp(64)) {
            togglePlayPause()
        }.apply {
            val lp = layoutParams as LinearLayout.LayoutParams
            lp.marginStart = dp(24)
            lp.marginEnd = dp(24)
        }
        centerRow.addView(playPauseBtn)
        centerRow.addView(makeIconBtn(R.drawable.ic_forward_10, "Forward 10s", dp(52)) {
            seekByMs(10_000L)
        })
        controlsOverlay.addView(centerRow)

        // Bottom Controls
        bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#99050608"))
            setPadding(dp(12), dp(8), dp(12), dp(14))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        }

        val timeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        currentTimeText = TextView(this).apply {
            text = "00:00"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
        }
        seekBar = SeekBar(this).apply {
            max = 1000
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(8)
                marginEnd = dp(8)
            }
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser) {
                        val dur = exoPlayer?.duration?.takeIf { it > 0 } ?: 0L
                        val target = (dur * progress) / 1000L
                        currentTimeText.text = formatTimeMs(target)
                    }
                }

                override fun onStartTrackingTouch(sb: SeekBar?) {
                    isDraggingSeek = true
                    handler.removeCallbacks(hideControlsRunnable)
                }

                override fun onStopTrackingTouch(sb: SeekBar?) {
                    isDraggingSeek = false
                    val dur = exoPlayer?.duration?.takeIf { it > 0 } ?: 0L
                    if (dur > 0L && sb != null) {
                        val target = (dur * sb.progress) / 1000L
                        exoPlayer?.seekTo(target)
                    }
                    scheduleAutoHide()
                }
            })
        }
        durationTimeText = TextView(this).apply {
            text = if (isLiveStream) "LIVE" else "00:00"
            setTextColor(Color.parseColor("#CBD5E1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
        }
        timeRow.addView(currentTimeText)
        timeRow.addView(seekBar)
        timeRow.addView(durationTimeText)
        bottomBar.addView(timeRow)

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(4), 0, 0)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        lockBtn = makeIconBtn(R.drawable.ic_lock_open, "Lock Screen") { toggleLock() }
        actionRow.addView(lockBtn)
        actionRow.addView(makeIconBtn(R.drawable.ic_aspect, "Aspect Ratio") { cycleAspectRatio() })
        actionRow.addView(makePillText("Rotate") { toggleOrientation() })
        bottomBar.addView(actionRow)

        controlsOverlay.addView(bottomBar)
        ViewCompat.setOnApplyWindowInsetsListener(controlsOverlay) { _, insets ->
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            topBar.setPadding(
                dp(12) + cutout.left,
                dp(14) + cutout.top,
                dp(12) + cutout.right,
                dp(12)
            )
            bottomBar.setPadding(
                dp(12) + cutout.left,
                dp(8),
                dp(12) + cutout.right,
                dp(14) + cutout.bottom
            )
            insets
        }
        root.addView(controlsOverlay)

        // Floating unlock button when locked
        val gestureListener = setupTouchGestures(root)
        root.setOnTouchListener(gestureListener)

        setContentView(root)
        scheduleAutoHide()
    }

    private fun makeIconBtn(resId: Int, desc: String, sizePx: Int = dp(42), onClick: () -> Unit): ImageButton {
        return ImageButton(this).apply {
            setImageResource(resId)
            contentDescription = desc
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(dp(8), dp(8), dp(8), dp(8))
            layoutParams = LinearLayout.LayoutParams(sizePx, sizePx)
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun makePillText(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            setBackgroundColor(Color.parseColor("#33FFFFFF"))
            setPadding(dp(10), dp(5), dp(10), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginStart = dp(6)
            }
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun initExoPlayer(resumeFromMs: Long) {
        releasePlayerOnly()
        initialSeekApplied = false
        appliedInitialAudioTrack = false
        loadingSpinner.visibility = View.VISIBLE

        val renderersFactory = NextRenderersFactory(this).apply {
            setExtensionRendererMode(
                if (useSwDecoder) {
                    DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                } else {
                    DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON
                }
            )
            setEnableDecoderFallback(true)
        }

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 1_500, 3_500)
            .build()

        val httpFactory = OkHttpDataSource.Factory(NetClient.playerClient)
        val headersMap = HashMap<String, String>()
        if (headerUserAgent.isNotBlank()) headersMap["User-Agent"] = headerUserAgent
        if (headerReferer.isNotBlank()) headersMap["Referer"] = headerReferer
        if (headerOrigin.isNotBlank()) headersMap["Origin"] = headerOrigin
        if (headerCookie.isNotBlank()) headersMap["Cookie"] = headerCookie
        if (headersMap.isNotEmpty()) {
            httpFactory.setDefaultRequestProperties(headersMap)
        }

        val upstreamFactory = DefaultDataSource.Factory(this, httpFactory)
        val resolvingFactory = ResolvingDataSource.Factory(upstreamFactory) { dataSpec ->
            dataSpec.withAdditionalHeaders(headersMap)
        }

        val mediaSourceFactory = DefaultMediaSourceFactory(this)
            .setDataSourceFactory(resolvingFactory)

        if (clearKeyKid.isNotBlank() && clearKeyKey.isNotBlank()) {
            val callback = LocalClearKeyCallback(clearKeyKid, clearKeyKey)
            val drmManager = DefaultDrmSessionManager.Builder()
                .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
                .build(callback)
            mediaSourceFactory.setDrmSessionManagerProvider(DrmSessionManagerProvider { _ -> drmManager })
        }

        val player = ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setLoadControl(loadControl)
            .build()

        player.setAudioAttributes(
            AudioAttributes.Builder()
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .setUsage(C.USAGE_MEDIA)
                .build(),
            true
        )
        player.setHandleAudioBecomingNoisy(true)
        player.playbackParameters = PlaybackParameters(currentSpeed)

        val itemBuilder = MediaItem.Builder().setUri(Uri.parse(mediaUrl))
        val subtitles = parseSubtitleConfigurations()
        if (subtitles.isNotEmpty()) {
            itemBuilder.setSubtitleConfigurations(subtitles)
        }
        if (isLiveStream || mediaUrl.contains(".m3u8", ignoreCase = true)) {
            if (mediaUrl.contains(".m3u8", ignoreCase = true)) {
                itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
            }
        }
        if (mediaUrl.contains(".mpd", ignoreCase = true) || (clearKeyKid.isNotBlank() && clearKeyKey.isNotBlank())) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_MPD)
        }

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> loadingSpinner.visibility = View.VISIBLE
                    Player.STATE_READY -> {
                        loadingSpinner.visibility = View.GONE
                        if (!initialSeekApplied && !isLiveStream && resumeFromMs > 1000L) {
                            initialSeekApplied = true
                            val dur = player.duration
                            if (dur <= 0 || resumeFromMs < dur - 5000L) {
                                player.seekTo(resumeFromMs)
                            }
                        }
                        updatePlayPauseIcon()
                    }
                    Player.STATE_ENDED -> {
                        loadingSpinner.visibility = View.GONE
                        updatePlayPauseIcon()
                    }
                    else -> Unit
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                updatePlayPauseIcon()
                if (isPlaying) scheduleAutoHide()
            }

            override fun onTracksChanged(tracks: Tracks) {
                if (!appliedInitialAudioTrack && preferredAudioIndex >= 0) {
                    appliedInitialAudioTrack = true
                    selectAudioTrackByOrder(preferredAudioIndex)
                }
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                if (!userChangedOrientation && !autoAppliedVideoOrientation && videoSize.width > 0 && videoSize.height > 0) {
                    autoAppliedVideoOrientation = true
                    if (videoSize.height > videoSize.width) {
                        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                    }
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                loadingSpinner.visibility = View.GONE
                if (!useSwDecoder && !autoSwFallbackUsed) {
                    autoSwFallbackUsed = true
                    useSwDecoder = true
                    decoderBadge.text = "SW"
                    val pos = player.currentPosition.coerceAtLeast(resumeFromMs)
                    showHud("Switching to FFmpeg SW Decoder...")
                    handler.post { initExoPlayer(pos) }
                    return
                }
                Toast.makeText(
                    this@NativePlayerActivity,
                    "Playback error: ${error.localizedMessage ?: "Unsupported stream"}",
                    Toast.LENGTH_LONG
                ).show()
            }
        })

        playerView.player = player
        player.setMediaItem(itemBuilder.build())
        player.prepare()
        player.playWhenReady = true
        exoPlayer = player

        decoderBadge.text = if (useSwDecoder) "SW" else "HW"
        handler.removeCallbacks(progressUpdateRunnable)
        handler.post(progressUpdateRunnable)
    }

    private fun parseSubtitleConfigurations(): List<MediaItem.SubtitleConfiguration> {
        val list = ArrayList<MediaItem.SubtitleConfiguration>()
        try {
            val arr = JSONArray(subtitlesJson)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val url = o.optString("url", "").trim()
                if (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("content://")) {
                    continue
                }
                val label = o.optString("label", "Subtitle ${i + 1}")
                val lang = o.optString("lang", "en")
                val mime = when {
                    url.contains(".vtt", ignoreCase = true) -> MimeTypes.TEXT_VTT
                    url.contains(".ass", ignoreCase = true) || url.contains(".ssa", ignoreCase = true) -> MimeTypes.TEXT_SSA
                    else -> MimeTypes.APPLICATION_SUBRIP
                }
                list.add(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(url))
                        .setMimeType(mime)
                        .setLanguage(lang)
                        .setLabel(label)
                        .build()
                )
            }
        } catch (_: Throwable) {
        }
        return list
    }

    private fun toggleDecoderEngine() {
        val pos = exoPlayer?.currentPosition ?: 0L
        useSwDecoder = !useSwDecoder
        showHud(if (useSwDecoder) "Decoder: SW (FFmpeg)" else "Decoder: HW (MediaCodec)")
        initExoPlayer(pos)
    }

    private fun cyclePlaybackSpeed() {
        currentSpeed = when {
            currentSpeed < 1.2f -> 1.25f
            currentSpeed < 1.45f -> 1.5f
            currentSpeed < 1.9f -> 2.0f
            else -> 1.0f
        }
        exoPlayer?.playbackParameters = PlaybackParameters(currentSpeed)
        speedBadge.text = "${currentSpeed}x"
        showHud("Speed ${currentSpeed}x")
    }

    private fun cycleAspectRatio() {
        resizeModeIdx = (resizeModeIdx + 1) % 3
        val (mode, label) = when (resizeModeIdx) {
            1 -> AspectRatioFrameLayout.RESIZE_MODE_FILL to "Stretch Fill"
            2 -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM to "Zoom Crop"
            else -> AspectRatioFrameLayout.RESIZE_MODE_FIT to "Best Fit"
        }
        playerView.resizeMode = mode
        showHud(label)
    }

    private fun toggleOrientation() {
        userChangedOrientation = true
        requestedOrientation = if (resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        } else {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
    }

    private fun toggleLock() {
        isLocked = !isLocked
        lockBtn.setImageResource(if (isLocked) R.drawable.ic_lock else R.drawable.ic_lock_open)
        topBar.visibility = if (isLocked) View.GONE else View.VISIBLE
        centerRow.visibility = if (isLocked) View.GONE else View.VISIBLE
        seekBar.visibility = if (isLocked) View.INVISIBLE else View.VISIBLE
        currentTimeText.visibility = if (isLocked) View.INVISIBLE else View.VISIBLE
        durationTimeText.visibility = if (isLocked) View.INVISIBLE else View.VISIBLE
        showHud(if (isLocked) "Controls Locked" else "Controls Unlocked")
    }

    private fun togglePlayPause() {
        val p = exoPlayer ?: return
        if (p.isPlaying) {
            p.pause()
        } else {
            if (p.playbackState == Player.STATE_ENDED) p.seekTo(0L)
            p.play()
        }
        updatePlayPauseIcon()
    }

    private fun updatePlayPauseIcon() {
        val playing = exoPlayer?.isPlaying == true
        playPauseBtn.setImageResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
    }

    private fun seekByMs(deltaMs: Long) {
        val p = exoPlayer ?: return
        if (isLiveStream) return
        val dur = p.duration.takeIf { it > 0L } ?: Long.MAX_VALUE
        val target = (p.currentPosition + deltaMs).coerceIn(0L, dur)
        p.seekTo(target)
        showHud(if (deltaMs > 0) "+${deltaMs / 1000}s" else "${deltaMs / 1000}s")
    }

    private fun selectAudioTrackByOrder(orderIdx: Int) {
        val p = exoPlayer ?: return
        val audioGroups = p.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        if (orderIdx in audioGroups.indices) {
            val g = audioGroups[orderIdx]
            p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0))
                .build()
        }
    }

    private fun showAudioTrackDialog() {
        val p = exoPlayer ?: return
        val groups = p.currentTracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        if (groups.isEmpty()) {
            Toast.makeText(this, "No alternate audio tracks detected", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = ArrayList<String>()
        var checked = 0
        for (i in groups.indices) {
            val g = groups[i]
            val fmt = g.getTrackFormat(0)
            val lang = fmt.language?.uppercase(Locale.US) ?: "UND"
            val label = fmt.label?.takeIf { it.isNotBlank() } ?: "Track ${i + 1} ($lang)"
            labels.add(label)
            if (g.isSelected) checked = i
        }
        AlertDialog.Builder(this)
            .setTitle("Audio Track")
            .setSingleChoiceItems(labels.toTypedArray(), checked) { dlg, which ->
                val g = groups[which]
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                    .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0))
                    .build()
                dlg.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showSubtitleDialog() {
        val p = exoPlayer ?: return
        val groups = p.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }
        val labels = ArrayList<String>()
        labels.add("Off (Disabled)")
        var checked = 0
        for (i in groups.indices) {
            val g = groups[i]
            val fmt = g.getTrackFormat(0)
            val lang = fmt.language?.uppercase(Locale.US) ?: "SUB"
            val label = fmt.label?.takeIf { it.isNotBlank() } ?: "Subtitle ${i + 1} ($lang)"
            labels.add(label)
            if (g.isSelected) checked = i + 1
        }
        AlertDialog.Builder(this)
            .setTitle("Subtitles")
            .setSingleChoiceItems(labels.toTypedArray(), checked) { dlg, which ->
                if (which == 0) {
                    p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                        .build()
                } else {
                    val g = groups[which - 1]
                    p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, 0))
                        .build()
                }
                dlg.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun setupTouchGestures(root: View): View.OnTouchListener {
        var mode = 0 // 0=none, 1=brightness, 2=volume, 3=seek
        var startX = 0f
        var startY = 0f
        var startBrightness = 0.5f
        var startVolume = 0
        var startPosMs = 0L
        val audioMgr = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        val maxVol = audioMgr?.getStreamMaxVolume(AudioManager.STREAM_MUSIC) ?: 15

        val detector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (isLocked) {
                    setControlsVisible(!controlsVisible)
                    if (controlsVisible) scheduleAutoHide()
                    return true
                }
                setControlsVisible(!controlsVisible)
                if (controlsVisible) scheduleAutoHide()
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                if (isLocked) return true
                val width = root.width.coerceAtLeast(1)
                if (e.x < width * 0.35f) {
                    seekByMs(-10_000L)
                } else if (e.x > width * 0.65f) {
                    seekByMs(10_000L)
                } else {
                    togglePlayPause()
                }
                return true
            }

            override fun onLongPress(e: MotionEvent) {
                if (isLocked) return
                isLongPressSpeedActive = true
                speedBeforeHold = currentSpeed
                exoPlayer?.playbackParameters = PlaybackParameters(2.0f)
                showHud("2.0x Hold Speed")
            }
        })

        return View.OnTouchListener { v, event ->
            detector.onTouchEvent(event)
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    mode = 0
                    startX = event.x
                    startY = event.y
                    val lpBright = window.attributes.screenBrightness
                    startBrightness = if (lpBright >= 0f) lpBright else 0.5f
                    startVolume = audioMgr?.getStreamVolume(AudioManager.STREAM_MUSIC) ?: 5
                    startPosMs = exoPlayer?.currentPosition ?: 0L
                }
                MotionEvent.ACTION_MOVE -> {
                    if (isLocked || isLongPressSpeedActive) return@OnTouchListener true
                    val dx = event.x - startX
                    val dy = startY - event.y
                    if (mode == 0) {
                        val slop = dp(18).toFloat()
                        if (abs(dx) > slop && abs(dx) > abs(dy)) {
                            mode = 3
                        } else if (abs(dy) > slop) {
                            mode = if (startX < v.width / 2f) 1 else 2
                        }
                    }
                    when (mode) {
                        1 -> {
                            val delta = dy / v.height.coerceAtLeast(1)
                            val nextBright = (startBrightness + delta * 1.4f).coerceIn(0.05f, 1.0f)
                            val lp = window.attributes
                            lp.screenBrightness = nextBright
                            window.attributes = lp
                            showHud("Brightness ${(nextBright * 100).toInt()}%")
                        }
                        2 -> {
                            val delta = dy / v.height.coerceAtLeast(1)
                            val nextVol = (startVolume + (delta * maxVol * 1.4f).toInt()).coerceIn(0, maxVol)
                            audioMgr?.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0)
                            val pct = if (maxVol > 0) (nextVol * 100) / maxVol else 0
                            showHud("Volume $pct%")
                        }
                        3 -> {
                            if (!isLiveStream) {
                                val p = exoPlayer ?: return@OnTouchListener true
                                val dur = p.duration.takeIf { it > 0 } ?: return@OnTouchListener true
                                val deltaMs = ((dx / v.width.coerceAtLeast(1)) * 90_000f).toLong()
                                val target = (startPosMs + deltaMs).coerceIn(0L, dur)
                                showHud("${formatTimeMs(target)} / ${formatTimeMs(dur)}")
                            }
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (isLongPressSpeedActive) {
                        isLongPressSpeedActive = false
                        exoPlayer?.playbackParameters = PlaybackParameters(speedBeforeHold)
                    } else if (mode == 3 && !isLiveStream) {
                        val p = exoPlayer
                        val dur = p?.duration ?: 0L
                        if (p != null && dur > 0L) {
                            val dx = event.x - startX
                            val deltaMs = ((dx / v.width.coerceAtLeast(1)) * 90_000f).toLong()
                            p.seekTo((startPosMs + deltaMs).coerceIn(0L, dur))
                        }
                    }
                    mode = 0
                }
            }
            true
        }
    }

    private fun setControlsVisible(show: Boolean) {
        controlsVisible = show
        controlsOverlay.visibility = if (show) View.VISIBLE else View.GONE
        hideSystemBars()
    }

    private fun scheduleAutoHide() {
        handler.removeCallbacks(hideControlsRunnable)
        handler.postDelayed(hideControlsRunnable, 3500L)
    }

    private fun showHud(msg: String) {
        gestureHud.text = msg
        gestureHud.visibility = View.VISIBLE
        handler.removeCallbacks(hideHudRunnable)
        handler.postDelayed(hideHudRunnable, 1200L)
    }

    private val hideHudRunnable = Runnable {
        gestureHud.visibility = View.GONE
    }

    private fun updateProgressUi() {
        val p = exoPlayer ?: return
        val pos = p.currentPosition.coerceAtLeast(0L)
        val dur = p.duration.takeIf { it > 0L } ?: (knownDurationSec * 1000.0).toLong().coerceAtLeast(0L)
        if (!isLiveStream && pos > 0L) {
            lastReportedPosSec = pos / 1000.0
            lastReportedDurSec = dur / 1000.0
        }
        if (!isDraggingSeek) {
            currentTimeText.text = formatTimeMs(pos)
            durationTimeText.text = if (isLiveStream) "LIVE" else formatTimeMs(dur)
            if (dur > 0L && !isLiveStream) {
                seekBar.progress = ((pos * 1000L) / dur).toInt().coerceIn(0, 1000)
            }
        }
    }

    private fun formatTimeMs(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val h = totalSec / 3600L
        val m = (totalSec % 3600L) / 60L
        val s = totalSec % 60L
        return if (h > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        } else {
            String.format(Locale.US, "%02d:%02d", m, s)
        }
    }

    private fun enterPip() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                setControlsVisible(false)
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .build()
                enterPictureInPictureMode(params)
            } catch (_: Throwable) {
            }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        controlsOverlay.visibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
            }
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_FULLSCREEN
            )
    }

    private fun finishWithResult() {
        val p = exoPlayer
        if (!isLiveStream && p != null) {
            lastReportedPosSec = (p.currentPosition / 1000.0).coerceAtLeast(0.0)
            if (p.duration > 0L) lastReportedDurSec = p.duration / 1000.0
        }
        val out = Intent().apply {
            putExtra(EXTRA_RESULT_ID, mediaId)
            putExtra(EXTRA_RESULT_RESUME_SEC, lastReportedPosSec)
            putExtra(EXTRA_RESULT_DURATION_SEC, lastReportedDurSec)
        }
        setResult(RESULT_OK, out)
        finish()
    }

    override fun onBackPressed() {
        finishWithResult()
    }

    private fun releasePlayerOnly() {
        handler.removeCallbacks(progressUpdateRunnable)
        handler.removeCallbacks(hideControlsRunnable)
        handler.removeCallbacks(hideHudRunnable)
        exoPlayer?.let {
            playerView.player = null
            it.release()
        }
        exoPlayer = null
    }

    override fun onDestroy() {
        releasePlayerOnly()
        super.onDestroy()
    }

    private class LocalClearKeyCallback(
        private val rawKid: String,
        private val rawKey: String
    ) : MediaDrmCallback {

        private fun hexToBase64Url(hex: String): String {
            val cleaned = hex.replace("-", "").trim()
            if (cleaned.length % 2 != 0 || cleaned.isEmpty()) return cleaned
            val bytes = ByteArray(cleaned.length / 2)
            for (i in bytes.indices) {
                bytes[i] = cleaned.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
            return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        }

        override fun executeProvisionRequest(
            uuid: UUID,
            request: ExoMediaDrm.ProvisionRequest
        ): ByteArray = ByteArray(0)

        override fun executeKeyRequest(
            uuid: UUID,
            request: ExoMediaDrm.KeyRequest
        ): ByteArray {
            val kidB64 = if (rawKid.matches(Regex("[0-9a-fA-F-]{32,36}"))) hexToBase64Url(rawKid) else rawKid
            val keyB64 = if (rawKey.matches(Regex("[0-9a-fA-F-]{32,36}"))) hexToBase64Url(rawKey) else rawKey
            val payload = JSONObject().apply {
                put("keys", JSONArray().put(JSONObject().apply {
                    put("kty", "oct")
                    put("kid", kidB64)
                    put("k", keyB64)
                }))
                put("type", "temporary")
            }
            return payload.toString().toByteArray(Charsets.UTF_8)
        }
    }
}
