package com.mxclone.player.movies

import android.app.PictureInPictureParams
import android.content.Context
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.View
import android.widget.SeekBar
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.video.VideoRendererEventListener
import com.github.se_bastiaan.torrentstream.StreamStatus
import com.github.se_bastiaan.torrentstream.Torrent
import com.github.se_bastiaan.torrentstream.TorrentOptions
import com.github.se_bastiaan.torrentstream.TorrentStream
import com.github.se_bastiaan.torrentstream.listeners.TorrentListener
import com.mxclone.player.R
import com.mxclone.player.databinding.MoviesActivityPlayerBinding
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegAudioRenderer
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegLibrary
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.FfmpegVideoRenderer
import java.io.File
import java.util.Locale

@OptIn(UnstableApi::class)
class MoviesPlayerActivity : AppCompatActivity(), TorrentListener {

    companion object {
        const val EXTRA_MOVIE_ID = "extra_movie_id"
        const val EXTRA_MOVIE_TITLE = "extra_movie_title"
        const val EXTRA_POSTER_URL = "extra_poster_url"
        const val EXTRA_BACKDROP_URL = "extra_backdrop_url"
        const val EXTRA_YEAR = "extra_year"
        const val EXTRA_DESC = "extra_desc"
        const val EXTRA_STREAM_TITLE = "extra_stream_title"
        const val EXTRA_DIRECT_URL = "extra_direct_url"
        const val EXTRA_MAGNET_URI = "extra_magnet_uri"
        const val EXTRA_FILE_IDX = "extra_file_idx"
        const val EXTRA_USER_AGENT = "extra_user_agent"
        const val EXTRA_REFERER = "extra_referer"
    }

    private lateinit var binding: MoviesActivityPlayerBinding
    private var player: ExoPlayer? = null

    private var torrentStream: TorrentStream? = null
    private var localHttpServer: TorrentLocalHttpServer? = null
    private var torrentSaveDir: File? = null
    private var playbackStarted = false
    private var pendingResumeApplied = false

    private var movieId: String = ""
    private var movieTitle: String = "Movie"
    private var posterUrl: String? = null
    private var backdropUrl: String? = null
    private var releaseYear: String? = null
    private var description: String? = null
    private var streamTitle: String = ""
    private var directUrl: String? = null
    private var magnetUri: String? = null
    private var requestedFileIdx: Int = -1
    private var customUserAgent: String? = null
    private var customReferer: String? = null

    private var overlayVisible = true
    private var isSeekingByUser = false
    private var lastSavedAtMs = 0L

    private val handler = Handler(Looper.getMainLooper())
    private val hideOverlayRunnable = Runnable {
        if (player?.isPlaying == true && overlayVisible) {
            overlayVisible = false
            binding.layoutPlayerOverlay.visibility = View.GONE
        }
    }

    private val progressRunnable = object : Runnable {
        override fun run() {
            val exo = player
            if (exo != null) {
                val pos = exo.currentPosition.coerceAtLeast(0L)
                val dur = exo.duration.coerceAtLeast(0L)
                if (dur > 0L && !isSeekingByUser) {
                    binding.seekBarPlayer.max = dur.toInt().coerceAtLeast(1)
                    binding.seekBarPlayer.progress = pos.toInt().coerceAtLeast(0)
                    binding.tvCurrentTime.text = formatTimeMs(pos)
                    binding.tvTotalTime.text = formatTimeMs(dur)
                }
                val now = System.currentTimeMillis()
                if (exo.isPlaying && pos >= 3_000L && now - lastSavedAtMs >= 3_000L) {
                    lastSavedAtMs = now
                    persistWatchProgress(pos, dur)
                }
            }
            handler.postDelayed(this, 500L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = MoviesActivityPlayerBinding.inflate(layoutInflater)
        setContentView(binding.root)
        enterFullscreen()

        movieId = intent.getStringExtra(EXTRA_MOVIE_ID).orEmpty()
        movieTitle = intent.getStringExtra(EXTRA_MOVIE_TITLE).orEmpty().ifBlank { "Movie" }
        posterUrl = intent.getStringExtra(EXTRA_POSTER_URL)
        backdropUrl = intent.getStringExtra(EXTRA_BACKDROP_URL)
        releaseYear = intent.getStringExtra(EXTRA_YEAR)
        description = intent.getStringExtra(EXTRA_DESC)
        streamTitle = intent.getStringExtra(EXTRA_STREAM_TITLE).orEmpty()
        directUrl = intent.getStringExtra(EXTRA_DIRECT_URL)?.takeIf { it.isNotBlank() }
        magnetUri = intent.getStringExtra(EXTRA_MAGNET_URI)?.takeIf { it.isNotBlank() }
        requestedFileIdx = intent.getIntExtra(EXTRA_FILE_IDX, -1)
        customUserAgent = intent.getStringExtra(EXTRA_USER_AGENT)?.takeIf { it.isNotBlank() }
        customReferer = intent.getStringExtra(EXTRA_REFERER)?.takeIf { it.isNotBlank() }

        binding.tvPlayerTitle.text = movieTitle
        binding.tvPlayerSubtitle.text = streamTitle.ifBlank { "Tamil OTT Stream" }

        setupControls()

        when {
            !directUrl.isNullOrBlank() -> startExoPlayback(directUrl!!)
            !magnetUri.isNullOrBlank() -> startEmbeddedTorrentStream(magnetUri!!)
            else -> {
                Toast.makeText(this, "No playable stream URL or infoHash found.", Toast.LENGTH_LONG).show()
                finish()
            }
        }
    }

    private fun enterFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, binding.root).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun setupControls() {
        binding.btnPlayerBack.setOnClickListener {
            saveProgressSnapshot()
            finish()
        }

        binding.moviesPlayerView.setOnClickListener {
            overlayVisible = !overlayVisible
            binding.layoutPlayerOverlay.visibility = if (overlayVisible) View.VISIBLE else View.GONE
            if (overlayVisible) scheduleOverlayAutoHide()
        }

        binding.btnPlayPause.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            if (exo.isPlaying) {
                exo.pause()
                saveProgressSnapshot()
            } else {
                exo.play()
                scheduleOverlayAutoHide()
            }
            updatePlayPauseIcon()
        }

        binding.btnSeekBack.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            exo.seekTo((exo.currentPosition - 10_000L).coerceAtLeast(0L))
            scheduleOverlayAutoHide()
        }

        binding.btnSeekForward.setOnClickListener {
            val exo = player ?: return@setOnClickListener
            val target = exo.currentPosition + 10_000L
            val maxDur = exo.duration
            exo.seekTo(if (maxDur > 0L) target.coerceAtMost(maxDur) else target)
            scheduleOverlayAutoHide()
        }

        binding.btnAudioTracks.setOnClickListener {
            showTrackSelectorDialog(C.TRACK_TYPE_AUDIO, "Select Audio Track")
        }

        binding.btnSubtitleTracks.setOnClickListener {
            showTrackSelectorDialog(C.TRACK_TYPE_TEXT, "Select Subtitle Track")
        }

        binding.seekBarPlayer.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser) {
                    binding.tvCurrentTime.text = formatTimeMs(progress.toLong())
                }
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) {
                isSeekingByUser = true
                handler.removeCallbacks(hideOverlayRunnable)
            }

            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                isSeekingByUser = false
                player?.seekTo((seekBar?.progress ?: 0).toLong())
                scheduleOverlayAutoHide()
            }
        })
    }

    private fun startEmbeddedTorrentStream(magnet: String) {
        binding.layoutTorrentStatus.visibility = View.VISIBLE
        binding.tvTorrentStatusTitle.text = "Connecting to P2P peers..."
        binding.tvTorrentStats.text = "Starting embedded sequential torrent engine"

        try {
            val dir = File(cacheDir, "movies_torrent_stream")
            if (!dir.exists()) dir.mkdirs()
            torrentSaveDir = dir

            val options = TorrentOptions.Builder()
                .saveLocation(dir)
                .prepareSize(1_500_000L)
                .removeFilesAfterStop(true)
                .maxConnections(300)
                .maxActiveDHT(200)
                .autoDownload(false)
                .build()

            val ts = TorrentStream.init(options)
            torrentStream = ts
            ts.addListener(this)
            ts.startStream(magnet)
        } catch (e: Throwable) {
            showStreamErrorDialog("Torrent engine failed: ${e.message ?: "Unknown error"}")
        }
    }

    override fun onStreamPrepared(torrent: Torrent) {
        try {
            val chosenIdx = resolveBestVideoFileIndex(torrent)
            if (chosenIdx >= 0) {
                torrent.setSelectedFileIndex(chosenIdx)
            } else {
                torrent.setSelectedFileIndex(-1)
            }
            torrent.startDownload()
        } catch (_: Throwable) {
            try {
                torrent.setSelectedFileIndex(-1)
                torrent.startDownload()
            } catch (_: Throwable) {
            }
        }
        runOnUiThread {
            binding.tvTorrentStatusTitle.text = "Buffering movie stream..."
        }
    }

    override fun onStreamStarted(torrent: Torrent) {
        runOnUiThread {
            binding.tvTorrentStatusTitle.text = "Downloading initial video pieces..."
        }
    }

    override fun onStreamProgress(torrent: Torrent, status: StreamStatus) {
        runOnUiThread {
            if (!playbackStarted) {
                val speedKb = (status.downloadSpeed / 1024).coerceAtLeast(0)
                val bufPct = status.bufferProgress.coerceIn(0, 100)
                binding.tvTorrentStats.text =
                    "Buffer $bufPct% · ${status.seeds} seeds · $speedKb KB/s"
            }
        }
    }

    override fun onStreamReady(torrent: Torrent) {
        if (playbackStarted) return
        val videoFile = torrent.videoFile
        val streamUrl = try {
            val server = TorrentLocalHttpServer(torrent, videoFile)
            localHttpServer = server
            server.start()
        } catch (e: Throwable) {
            runOnUiThread {
                showStreamErrorDialog("Local HTTP torrent bridge failed: ${e.message}")
            }
            return
        }

        runOnUiThread {
            binding.layoutTorrentStatus.visibility = View.GONE
            startExoPlayback(streamUrl)
        }
    }

    override fun onStreamError(torrent: Torrent, e: Exception) {
        runOnUiThread {
            binding.layoutTorrentStatus.visibility = View.GONE
            showStreamErrorDialog(
                "Stream failed (${e.message ?: "no peers"}).\nPlease try another stream source."
            )
        }
    }

    override fun onStreamStopped() {
        // Handled cleanly in onDestroy
    }

    private fun resolveBestVideoFileIndex(torrent: Torrent): Int {
        return try {
            val storage = torrent.torrentHandle.torrentFile()?.files() ?: return -1
            val numFiles = storage.numFiles()
            if (requestedFileIdx in 0 until numFiles) {
                return requestedFileIdx
            }
            var bestIdx = -1
            var bestSize = -1L
            val videoExts = setOf("mkv", "mp4", "m4v", "avi", "mov", "webm", "ts")
            for (i in 0 until numFiles) {
                val path = storage.filePath(i).lowercase(Locale.US)
                val ext = path.substringAfterLast('.', "")
                val sz = storage.fileSize(i)
                if (ext in videoExts && sz > bestSize) {
                    bestSize = sz
                    bestIdx = i
                }
            }
            if (bestIdx >= 0) bestIdx else -1
        } catch (_: Throwable) {
            -1
        }
    }

    private fun startExoPlayback(url: String) {
        if (isFinishing || isDestroyed) return
        playbackStarted = true

        val isLocalTorrentBridge = url.startsWith("http://127.0.0.1")
        val okHttpFactory = OkHttpDataSource.Factory(MoviesNetworkClient.okHttpClient).apply {
            val ua = customUserAgent ?: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36"
            setUserAgent(ua)
            if (!isLocalTorrentBridge && !customReferer.isNullOrBlank()) {
                setDefaultRequestProperties(mapOf("Referer" to customReferer!!))
            }
        }
        val dataSourceFactory = DefaultDataSource.Factory(this, okHttpFactory)

        val renderersFactory = object : DefaultRenderersFactory(this) {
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
                    EXTENSION_RENDERER_MODE_OFF,
                    mediaCodecSelector,
                    enableDecoderFallback,
                    audioSink,
                    eventHandler,
                    eventListener,
                    out
                )
                if (FfmpegLibrary.isAvailable()) {
                    try {
                        out.add(insertIdx, FfmpegAudioRenderer(eventHandler, eventListener, audioSink))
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
                super.buildVideoRenderers(
                    context,
                    EXTENSION_RENDERER_MODE_OFF,
                    mediaCodecSelector,
                    enableDecoderFallback,
                    eventHandler,
                    eventListener,
                    allowedVideoJoiningTimeMs,
                    out
                )
                if (FfmpegLibrary.isAvailable()) {
                    try {
                        out.add(
                            FfmpegVideoRenderer(
                                allowedVideoJoiningTimeMs,
                                eventHandler,
                                eventListener,
                                MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY
                            )
                        )
                    } catch (_: Throwable) {
                    }
                }
            }
        }.setEnableDecoderFallback(true)

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 90_000, 600, 1_500)
            .setBackBuffer(15_000, true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(loadControl)
            .build()

        // Prefer Tamil audio by default if multiple tracks exist
        exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
            .setPreferredAudioLanguages("ta", "tam", "en")
            .build()

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> {
                        binding.layoutTorrentStatus.visibility = View.VISIBLE
                        binding.tvTorrentStatusTitle.text = "Buffering stream..."
                        binding.tvTorrentStats.text = if (isLocalTorrentBridge) {
                            "Syncing next P2P video pieces"
                        } else {
                            "Optimizing network buffer"
                        }
                    }
                    Player.STATE_READY -> {
                        binding.layoutTorrentStatus.visibility = View.GONE
                        if (!pendingResumeApplied) {
                            pendingResumeApplied = true
                            val resumePos = MoviesPreferences.getResumePositionMs(this@MoviesPlayerActivity, movieId)
                            val dur = exo.duration
                            if (resumePos >= 5_000L && (dur <= 0L || resumePos < dur - 15_000L)) {
                                exo.seekTo(resumePos)
                                Toast.makeText(
                                    this@MoviesPlayerActivity,
                                    "Resumed at ${formatTimeMs(resumePos)}",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    }
                    Player.STATE_ENDED -> {
                        binding.layoutTorrentStatus.visibility = View.GONE
                        if (movieId.isNotBlank()) {
                            MoviesPreferences.removeContinueWatching(this@MoviesPlayerActivity, movieId)
                        }
                    }
                    else -> {
                        binding.layoutTorrentStatus.visibility = View.GONE
                    }
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                updatePlayPauseIcon()
                if (isPlaying) {
                    binding.layoutTorrentStatus.visibility = View.GONE
                    scheduleOverlayAutoHide()
                }
            }

            override fun onTracksChanged(tracks: Tracks) {
                updateActiveTrackBadges(tracks)
            }

            override fun onPlayerError(error: PlaybackException) {
                binding.layoutTorrentStatus.visibility = View.GONE
                showStreamErrorDialog("Playback error: ${error.errorCodeName}. Try another stream source.")
            }
        })

        player = exo
        binding.moviesPlayerView.player = exo

        val itemBuilder = MediaItem.Builder().setUri(Uri.parse(url))
        if (url.contains(".m3u8", ignoreCase = true)) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
        }
        exo.setMediaItem(itemBuilder.build())
        exo.prepare()
        exo.playWhenReady = true

        handler.post(progressRunnable)
        scheduleOverlayAutoHide()
    }

    private fun updateActiveTrackBadges(tracks: Tracks) {
        val audioGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
        var audioCount = 0
        var selectedLang = "Default"
        for (group in audioGroups) {
            for (i in 0 until group.length) {
                audioCount++
                if (group.isTrackSelected(i)) {
                    val fmt = group.getTrackFormat(i)
                    val code = fmt.language?.trim().orEmpty()
                    selectedLang = if (code.isNotEmpty()) {
                        Locale.forLanguageTag(code).getDisplayLanguage(Locale.ENGLISH)
                            .ifBlank { code.uppercase(Locale.US) }
                    } else {
                        fmt.label?.takeIf { it.isNotBlank() } ?: "Track $audioCount"
                    }
                }
            }
        }
        binding.btnAudioTracks.text = if (audioCount > 1) {
            "Audio: $selectedLang ($audioCount) ▼"
        } else if (audioCount == 1) {
            "Audio: $selectedLang ▼"
        } else {
            "Audio"
        }

        val textGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }
        val textCount = textGroups.sumOf { it.length }
        var activeSub: String? = null
        for (group in textGroups) {
            for (i in 0 until group.length) {
                if (group.isTrackSelected(i)) {
                    val code = group.getTrackFormat(i).language?.trim().orEmpty()
                    activeSub = if (code.isNotEmpty()) {
                        Locale.forLanguageTag(code).getDisplayLanguage(Locale.ENGLISH)
                            .ifBlank { code.uppercase(Locale.US) }
                    } else {
                        "ON"
                    }
                }
            }
        }
        binding.btnSubtitleTracks.text = when {
            activeSub != null -> "Sub: $activeSub"
            textCount > 0 -> "Subtitles ($textCount)"
            else -> "Subtitles"
        }
    }

    private fun showTrackSelectorDialog(trackType: Int, title: String) {
        val exo = player ?: return
        val groups = exo.currentTracks.groups.filter { it.type == trackType }
        val labels = ArrayList<String>()
        val actions = ArrayList<() -> Unit>()
        var checkedIndex = 0

        if (trackType == C.TRACK_TYPE_TEXT) {
            val subsDisabled = exo.trackSelectionParameters.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
            labels.add("Disable Subtitles")
            actions.add {
                exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
            }
            if (subsDisabled) checkedIndex = 0
        }

        groups.forEach { group ->
            for (i in 0 until group.length) {
                val fmt = group.getTrackFormat(i)
                val langCode = fmt.language?.trim().orEmpty()
                val langDisplay = if (langCode.isNotEmpty()) {
                    Locale.forLanguageTag(langCode).getDisplayLanguage(Locale.ENGLISH)
                        .ifBlank { langCode.uppercase(Locale.US) }
                } else {
                    "Track ${labels.size + 1}"
                }
                val chLabel = if (trackType == C.TRACK_TYPE_AUDIO && fmt.channelCount > 0) {
                    if (fmt.channelCount >= 6) "5.1" else "${fmt.channelCount}ch"
                } else null
                val extra = listOfNotNull(
                    fmt.label?.takeIf { it.isNotBlank() && !it.equals(langDisplay, ignoreCase = true) },
                    fmt.sampleMimeType?.substringAfterLast('/')?.uppercase(Locale.US),
                    chLabel
                ).joinToString(" · ")
                val fullLabel = if (extra.isNotBlank()) "$langDisplay ($extra)" else langDisplay

                val idx = labels.size
                labels.add(fullLabel)
                if (group.isTrackSelected(i)) {
                    checkedIndex = idx
                }
                actions.add {
                    exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(trackType, false)
                        .clearOverridesOfType(trackType)
                        .addOverride(TrackSelectionOverride(group.mediaTrackGroup, i))
                        .build()
                    Toast.makeText(
                        this@MoviesPlayerActivity,
                        "Switched to $langDisplay",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        if (labels.isEmpty()) {
            Toast.makeText(
                this,
                if (trackType == C.TRACK_TYPE_AUDIO) "Only one audio track in this stream" else "No subtitle tracks embedded",
                Toast.LENGTH_SHORT
            ).show()
            return
        }

        AlertDialog.Builder(this)
            .setTitle(title)
            .setSingleChoiceItems(labels.toTypedArray(), checkedIndex) { dialog, which ->
                actions.getOrNull(which)?.invoke()
                dialog.dismiss()
            }
            .setNegativeButton("Close", null)
            .show()
    }

    private fun showStreamErrorDialog(message: String) {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this)
            .setTitle("Stream Unavailable")
            .setMessage(message)
            .setPositiveButton("Back to Sources") { _, _ -> finish() }
            .setCancelable(false)
            .show()
    }

    private fun updatePlayPauseIcon() {
        val playing = player?.isPlaying == true
        binding.btnPlayPause.setImageResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
    }

    private fun scheduleOverlayAutoHide() {
        handler.removeCallbacks(hideOverlayRunnable)
        handler.postDelayed(hideOverlayRunnable, 4_000L)
    }

    private fun saveProgressSnapshot() {
        val exo = player ?: return
        val pos = exo.currentPosition.coerceAtLeast(0L)
        val dur = exo.duration.coerceAtLeast(0L)
        persistWatchProgress(pos, dur)
    }

    private fun persistWatchProgress(posMs: Long, durMs: Long) {
        if (movieId.isBlank() || posMs < 3_000L) return
        MoviesPreferences.savePlaybackProgress(
            context = this,
            movieId = movieId,
            name = movieTitle,
            posterUrl = posterUrl,
            backgroundUrl = backdropUrl,
            releaseYear = releaseYear,
            description = description,
            positionMs = posMs,
            durationMs = durMs
        )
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

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && player?.isPlaying == true) {
            try {
                enterPictureInPictureMode(
                    PictureInPictureParams.Builder()
                        .setAspectRatio(Rational(16, 9))
                        .build()
                )
            } catch (_: Throwable) {
            }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            binding.layoutPlayerOverlay.visibility = View.GONE
        }
    }

    override fun onPause() {
        super.onPause()
        saveProgressSnapshot()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N || !isInPictureInPictureMode) {
            player?.pause()
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(progressRunnable)
        handler.removeCallbacks(hideOverlayRunnable)
        saveProgressSnapshot()
        player?.release()
        player = null

        try {
            localHttpServer?.stop()
        } catch (_: Throwable) {
        }
        localHttpServer = null

        try {
            torrentStream?.removeListener(this)
            torrentStream?.stopStream()
        } catch (_: Throwable) {
        }
        torrentStream = null

        try {
            torrentSaveDir?.deleteRecursively()
        } catch (_: Throwable) {
        }
        super.onDestroy()
    }
}
