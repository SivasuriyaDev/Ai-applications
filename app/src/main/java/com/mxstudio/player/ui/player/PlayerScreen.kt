package com.mxstudio.player.ui.player

import android.app.Activity
import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.Bedtime
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BrightnessHigh
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Equalizer
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.FastRewind
import androidx.compose.material.icons.filled.Flip
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.RepeatOne
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.Subtitles
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import com.mxstudio.player.data.DemoMedia
import com.mxstudio.player.data.SafMediaScanner
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.model.AspectMode
import com.mxstudio.player.model.DecoderMode
import com.mxstudio.player.model.LockMode
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.MovieStreamOption
import com.mxstudio.player.model.PlayerLaunchRequest
import com.mxstudio.player.model.RepeatMode
import com.mxstudio.player.model.SubtitleTrack
import com.mxstudio.player.model.VideoColorProfile
import com.mxstudio.player.model.VideoPictureSettings
import com.mxstudio.player.player.EmbeddedAudioTrackInfo
import com.mxstudio.player.player.MxPlayerController
import com.mxstudio.player.player.PlayerPlaybackSnapshot
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxAmberLight
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxEmerald
import com.mxstudio.player.ui.theme.MxRose
import com.mxstudio.player.ui.theme.MxSlateDark
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary
import com.mxstudio.player.ui.theme.MxViolet
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

private enum class PlayerSheetType {
    NONE, SUBTITLES, AUDIO_AND_SOURCES, BOOKMARKS, QUEUE, PICTURE, SLEEP_TIMER
}

@kotlin.OptIn(ExperimentalMaterial3Api::class)
@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(
    request: PlayerLaunchRequest,
    controller: MxPlayerController,
    snapshot: PlayerPlaybackSnapshot,
    queueItems: List<MediaItem>,
    shuffleEnabled: Boolean,
    repeatMode: RepeatMode,
    decoderMode: DecoderMode,
    seekStepSec: Int,
    backgroundPlayEnabled: Boolean,
    onMinimizeToMiniPlayer: () -> Unit,
    onCloseCompletely: () -> Unit,
    onToggleBackgroundPlay: (Boolean) -> Unit,
    onCycleDecoder: () -> Unit,
    onToggleShuffle: () -> Unit,
    onCycleRepeat: () -> Unit,
    onSkipNext: () -> Unit,
    onSkipPrev: () -> Unit,
    onSelectQueueItem: (MediaItem) -> Unit,
    onRemoveFromQueue: (String) -> Unit,
    onSwitchMovieSource: (Int) -> Unit,
    onAddBookmark: (Double, String) -> Unit,
    onDeleteBookmark: (String) -> Unit,
    onImportSubtitleTrack: (SubtitleTrack) -> Unit,
    onOpenAudioStudio: () -> Unit,
    onRequestPip: () -> Unit
) {
    val context = LocalContext.current
    val item = request.item
    val isAudio = item.kind == MediaKind.AUDIO

    var controlsVisible by remember { mutableStateOf(true) }
    var lockMode by remember { mutableStateOf(LockMode.NONE) }
    var aspectMode by remember { mutableStateOf(AspectMode.FIT) }
    var zoomLevel by remember { mutableFloatStateOf(1.0f) }
    var isMirrored by remember { mutableStateOf(false) }
    var volumePercent by remember { mutableIntStateOf(100) }
    var isMuted by remember { mutableStateOf(false) }
    var brightness by remember { mutableFloatStateOf(0.8f) }
    var abPointA by remember { mutableStateOf<Double?>(null) }
    var abPointB by remember { mutableStateOf<Double?>(null) }
    var sleepTimerEndMs by remember { mutableLongStateOf(0L) }
    var activeSheet by remember { mutableStateOf(PlayerSheetType.NONE) }

    var selectedSubtitleTrackIdx by remember { mutableIntStateOf(if (item.defaultSubtitles.isNotEmpty() || item.subtitleTracks.isNotEmpty()) 0 else -1) }
    var subtitleOffsetMs by remember { mutableLongStateOf(0L) }
    var subtitleSizeSp by remember { mutableFloatStateOf(18f) }
    var pictureSettings by remember { mutableStateOf(VideoPictureSettings()) }
    var gestureHudText by remember { mutableStateOf<String?>(null) }
    var isSpeedBoosted by remember { mutableStateOf(false) }
    var preBoostSpeed by remember { mutableFloatStateOf(1.0f) }

    var viewportWidthPx by remember { mutableIntStateOf(1080) }
    var viewportHeightPx by remember { mutableIntStateOf(720) }

    val subtitlePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) {
            val content = SafMediaScanner.readTextFromUri(context, uri)
            if (!content.isNullOrBlank()) {
                val cues = SubtitleParser.parseSubtitles(content)
                if (cues.isNotEmpty()) {
                    onImportSubtitleTrack(SubtitleTrack(lang = "custom", label = "Imported Subtitles", cues = cues))
                    selectedSubtitleTrackIdx = item.subtitleTracks.size
                }
            }
        }
    }

    // Apply window brightness cleanly
    DisposableEffect(brightness) {
        val activity = context as? Activity
        val attrs = activity?.window?.attributes
        if (attrs != null) {
            attrs.screenBrightness = brightness.coerceIn(0.05f, 1.0f)
            activity.window.attributes = attrs
        }
        onDispose { }
    }

    // Apply system media volume alongside DSP loudness enhancer
    LaunchedEffect(volumePercent, isMuted) {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (am != null) {
            val maxSys = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            val targetSys = if (isMuted || volumePercent <= 0) 0 else ((volumePercent.coerceIn(0, 100) / 100f) * maxSys).roundToInt()
            runCatching { am.setStreamVolume(AudioManager.STREAM_MUSIC, targetSys, 0) }
        }
    }

    // Auto-hide controls & sleep timer & A-B loop poll
    LaunchedEffect(snapshot.isPlaying, controlsVisible, lockMode, sleepTimerEndMs, abPointA, abPointB) {
        while (true) {
            controller.syncSnapshot()
            val posSec = controller.snapshot.value.positionMs / 1000.0
            val a = abPointA
            val b = abPointB
            if (a != null && b != null && b > a && posSec >= b) {
                controller.seekToMs((a * 1000.0).toLong())
            }
            if (sleepTimerEndMs > 0L && System.currentTimeMillis() >= sleepTimerEndMs) {
                controller.setPlayWhenReady(false)
                sleepTimerEndMs = 0L
            }
            delay(250)
        }
    }

    LaunchedEffect(gestureHudText) {
        if (gestureHudText != null) {
            delay(1100)
            gestureHudText = null
        }
    }

    BackHandler {
        if (activeSheet != PlayerSheetType.NONE) {
            activeSheet = PlayerSheetType.NONE
        } else if (lockMode != LockMode.NONE) {
            lockMode = LockMode.NONE
        } else if ((isAudio || backgroundPlayEnabled) && snapshot.isPlaying) {
            onMinimizeToMiniPlayer()
        } else {
            onCloseCompletely()
        }
    }

    val colorMatrixFilter = remember(pictureSettings) { buildColorMatrixFilter(pictureSettings) }
    val allSubTracks = remember(item) {
        val list = mutableListOf<SubtitleTrack>()
        if (item.subtitleTracks.isNotEmpty()) {
            list.addAll(item.subtitleTracks)
        } else if (item.defaultSubtitles.isNotEmpty()) {
            list.add(SubtitleTrack("default", "Embedded Subtitles", item.defaultSubtitles))
        }
        list
    }
    val activeCues = allSubTracks.getOrNull(selectedSubtitleTrackIdx)?.cues.orEmpty()
    val currentCue = remember(activeCues, snapshot.positionMs, subtitleOffsetMs) {
        SubtitleParser.findActiveCue(activeCues, snapshot.positionMs, subtitleOffsetMs)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onSizeChanged {
                viewportWidthPx = it.width.coerceAtLeast(320)
                viewportHeightPx = it.height.coerceAtLeast(320)
            }
    ) {
        if (isAudio) {
            MusicNowPlayingStage(
                item = item,
                snapshot = snapshot,
                shuffleEnabled = shuffleEnabled,
                repeatMode = repeatMode,
                onBack = {
                    if (snapshot.isPlaying) onMinimizeToMiniPlayer() else onCloseCompletely()
                },
                onTogglePlayPause = { controller.togglePlayPause() },
                onSeekToMs = { controller.seekToMs(it) },
                onSkipPrev = onSkipPrev,
                onSkipNext = onSkipNext,
                onToggleShuffle = onToggleShuffle,
                onCycleRepeat = onCycleRepeat,
                onOpenQueue = { activeSheet = PlayerSheetType.QUEUE },
                onOpenAudioStudio = onOpenAudioStudio,
                onOpenSleepTimer = { activeSheet = PlayerSheetType.SLEEP_TIMER }
            )
        } else {
            // Video Surface
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        scaleX = zoomLevel * (if (isMirrored) -1f else 1f)
                        scaleY = zoomLevel
                    }
            ) {
                if (snapshot.isDemoVisualMode) {
                    val resId = DemoMedia.drawableForName(item.drawableResName)
                    if (resId != null) {
                        Image(
                            painter = painterResource(resId),
                            contentDescription = item.title,
                            contentScale = when (aspectMode) {
                                AspectMode.FILL, AspectMode.CROP -> ContentScale.Crop
                                else -> ContentScale.Fit
                            },
                            colorFilter = colorMatrixFilter,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                } else {
                    AndroidView(
                        factory = { ctx ->
                            PlayerView(ctx).apply {
                                useController = false
                                layoutParams = FrameLayout.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                                )
                                player = controller.playerOrNull
                            }
                        },
                        update = { view ->
                            if (view.player !== controller.playerOrNull) {
                                view.player = controller.playerOrNull
                            }
                            view.resizeMode = when (aspectMode) {
                                AspectMode.FIT -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                                AspectMode.FILL -> AspectRatioFrameLayout.RESIZE_MODE_FILL
                                AspectMode.CROP -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                                AspectMode.RATIO_16_9, AspectMode.RATIO_4_3 -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                            }
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                }

                // Software color grading / dim overlay for video
                if (pictureSettings.profile != VideoColorProfile.STANDARD || pictureSettings.brightness < 0.99f) {
                    val tint = when (pictureSettings.profile) {
                        VideoColorProfile.CINEMA -> MxAmber.copy(alpha = 0.08f)
                        VideoColorProfile.NIGHT -> Color(0x26FF9800)
                        VideoColorProfile.NOIR -> Color(0x33000000)
                        VideoColorProfile.VIVID -> MxCyan.copy(alpha = 0.05f)
                        VideoColorProfile.STANDARD -> Color.Transparent
                    }
                    val dimAlpha = (1f - pictureSettings.brightness).coerceIn(0f, 0.7f)
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(tint)
                            .background(Color.Black.copy(alpha = dimAlpha))
                    )
                }
            }

            // MX Gesture Overlay
            var dragStartX by remember { mutableFloatStateOf(0f) }
            var dragMode by remember { mutableStateOf("") }
            var startVal by remember { mutableFloatStateOf(0f) }

            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(lockMode, seekStepSec, decoderMode) {
                        detectTapGestures(
                            onTap = {
                                if (lockMode == LockMode.NONE) controlsVisible = !controlsVisible
                            },
                            onDoubleTap = { offset ->
                                if (lockMode != LockMode.NONE) return@detectTapGestures
                                if (offset.x < viewportWidthPx * 0.38f) {
                                    controller.seekBySec(-seekStepSec)
                                    gestureHudText = "Rewind -${seekStepSec}s"
                                } else if (offset.x > viewportWidthPx * 0.62f) {
                                    controller.seekBySec(seekStepSec)
                                    gestureHudText = "Forward +${seekStepSec}s"
                                } else {
                                    controller.togglePlayPause()
                                }
                            },
                            onLongPress = {
                                if (lockMode != LockMode.NONE) return@detectTapGestures
                                preBoostSpeed = snapshot.playbackSpeed
                                isSpeedBoosted = true
                                controller.setSpeed(2.0f)
                                gestureHudText = "2.0x Hold Speed"
                            },
                            onPress = {
                                tryAwaitRelease()
                                if (isSpeedBoosted) {
                                    isSpeedBoosted = false
                                    controller.setSpeed(preBoostSpeed)
                                }
                            }
                        )
                    }
                    .pointerInput(lockMode, decoderMode, brightness, volumePercent, snapshot.positionMs) {
                        if (lockMode != LockMode.NONE) return@pointerInput
                        detectDragGestures(
                            onDragStart = { start ->
                                dragStartX = start.x
                                dragMode = ""
                            },
                            onDrag = { change, dragAmount ->
                                change.consume()
                                if (dragMode.isEmpty()) {
                                    dragMode = if (kotlin.math.abs(dragAmount.x) > kotlin.math.abs(dragAmount.y) * 1.2f) {
                                        startVal = (snapshot.positionMs / 1000f)
                                        "seek"
                                    } else if (dragStartX < viewportWidthPx * 0.5f) {
                                        startVal = brightness
                                        "brightness"
                                    } else {
                                        startVal = volumePercent.toFloat()
                                        "volume"
                                    }
                                }
                                when (dragMode) {
                                    "brightness" -> {
                                        startVal = (startVal - dragAmount.y / (viewportHeightPx * 0.7f)).coerceIn(0.1f, 1.0f)
                                        brightness = startVal
                                        gestureHudText = "Brightness ${(brightness * 100).roundToInt()}%"
                                    }
                                    "volume" -> {
                                        val maxVol = if (decoderMode == DecoderMode.HW) 100f else 200f
                                        startVal = (startVal - (dragAmount.y / (viewportHeightPx * 0.7f)) * maxVol).coerceIn(0f, maxVol)
                                        volumePercent = startVal.roundToInt()
                                        isMuted = volumePercent == 0
                                        gestureHudText = if (volumePercent > 100) "Boost Volume $volumePercent%" else "Volume $volumePercent%"
                                    }
                                    "seek" -> {
                                        val durSec = (snapshot.durationMs / 1000f).coerceAtLeast(30f)
                                        val span = (durSec * 0.4f).coerceIn(30f, 150f)
                                        startVal = (startVal + (dragAmount.x / viewportWidthPx) * span).coerceIn(0f, durSec)
                                        controller.seekToMs((startVal * 1000f).toLong())
                                        gestureHudText = SubtitleParser.formatDuration(startVal.roundToInt())
                                    }
                                }
                            }
                        )
                    }
            )

            // Subtitle Cue Display
            if (currentCue != null) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(horizontal = 24.dp, vertical = if (controlsVisible) 136.dp else 36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color.Black.copy(alpha = 0.72f))
                        .padding(horizontal = 14.dp, vertical = 8.dp)
                ) {
                    Text(
                        text = currentCue.text,
                        color = Color.White,
                        fontSize = subtitleSizeSp.sp,
                        textAlign = TextAlign.Center,
                        style = MaterialTheme.typography.bodyLarge
                    )
                }
            }

            // Buffering & Error State
            if (snapshot.isBuffering) {
                CircularProgressIndicator(
                    color = MxAmber,
                    modifier = Modifier.align(Alignment.Center)
                )
            }
            snapshot.errorMessage?.let { err ->
                Surface(
                    color = MxSurface1.copy(alpha = 0.94f),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier
                        .align(Alignment.Center)
                        .padding(24.dp)
                        .border(1.dp, MxRose.copy(alpha = 0.5f), RoundedCornerShape(18.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text("Stream Interrupted", style = MaterialTheme.typography.titleMedium, color = MxRose)
                        Text(err, style = MaterialTheme.typography.bodySmall, color = MxTextSecondary, textAlign = TextAlign.Center)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (request.candidateStreams.size > 1) {
                                Button(onClick = { activeSheet = PlayerSheetType.AUDIO_AND_SOURCES }) {
                                    Text("Switch Server")
                                }
                            }
                            OutlinedButton(onClick = onCloseCompletely) {
                                Text("Close")
                            }
                        }
                    }
                }
            }

            // Gesture HUD Pill
            AnimatedVisibility(
                visible = gestureHudText != null,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.align(Alignment.Center)
            ) {
                Surface(
                    color = MxCanvas.copy(alpha = 0.85f),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.border(1.dp, MxAmber.copy(alpha = 0.4f), RoundedCornerShape(16.dp))
                ) {
                    Text(
                        text = gestureHudText.orEmpty(),
                        color = MxAmberLight,
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp)
                    )
                }
            }

            // Lock Mode Indicator
            if (lockMode != LockMode.NONE) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .statusBarsPadding()
                        .padding(16.dp)
                ) {
                    IconButton(
                        onClick = { lockMode = LockMode.NONE },
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .clip(CircleShape)
                            .background(MxCanvas.copy(alpha = 0.7f))
                            .testTag("player_unlock_button")
                    ) {
                        Icon(Icons.Default.Lock, contentDescription = "Unlock Screen", tint = MxAmber)
                    }
                }
            }

            // Video Controls Overlay
            AnimatedVisibility(
                visible = controlsVisible && lockMode == LockMode.NONE,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.fillMaxSize()
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(
                                    Color.Black.copy(alpha = 0.72f),
                                    Color.Transparent,
                                    Color.Black.copy(alpha = 0.82f)
                                )
                            )
                        )
                        .statusBarsPadding()
                        .navigationBarsPadding()
                        .padding(12.dp)
                ) {
                    // Top Bar
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .align(Alignment.TopCenter),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(
                            onClick = {
                                if (backgroundPlayEnabled && snapshot.isPlaying) onMinimizeToMiniPlayer()
                                else onCloseCompletely()
                            },
                            modifier = Modifier.testTag("player_back_button")
                        ) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                item.title,
                                color = Color.White,
                                style = MaterialTheme.typography.titleSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                buildString {
                                    append(decoderMode.label)
                                    if (item.resolution.isNotBlank()) append(" · ${item.resolution}")
                                    if (item.isLiveStream) append(" · LIVE")
                                    if (sleepTimerEndMs > 0L) append(" · Sleep On")
                                },
                                color = MxCyan,
                                style = MaterialTheme.typography.labelSmall
                            )
                        }

                        // Quick Top Action Badges
                        Surface(
                            onClick = onCycleDecoder,
                            shape = RoundedCornerShape(10.dp),
                            color = MxSurface2.copy(alpha = 0.8f),
                            modifier = Modifier.testTag("player_decoder_chip")
                        ) {
                            Text(
                                decoderMode.label,
                                color = MxAmberLight,
                                style = MaterialTheme.typography.labelMedium,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp)
                            )
                        }
                        IconButton(onClick = { activeSheet = PlayerSheetType.AUDIO_AND_SOURCES }, modifier = Modifier.testTag("player_audio_tracks_btn")) {
                            Icon(Icons.Default.AudioFile, contentDescription = "Audio Tracks", tint = Color.White)
                        }
                        IconButton(onClick = { activeSheet = PlayerSheetType.SUBTITLES }, modifier = Modifier.testTag("player_subtitles_btn")) {
                            Icon(Icons.Default.Subtitles, contentDescription = "Subtitles", tint = if (selectedSubtitleTrackIdx >= 0) MxAmber else Color.White)
                        }
                        IconButton(onClick = onOpenAudioStudio, modifier = Modifier.testTag("player_dsp_btn")) {
                            Icon(Icons.Default.Equalizer, contentDescription = "Audio DSP Studio", tint = MxCyan)
                        }
                        IconButton(onClick = onRequestPip, modifier = Modifier.testTag("player_pip_btn")) {
                            Icon(Icons.Default.PictureInPictureAlt, contentDescription = "Picture in Picture", tint = Color.White)
                        }
                    }

                    // Center Transport Row
                    Row(
                        modifier = Modifier.align(Alignment.Center),
                        horizontalArrangement = Arrangement.spacedBy(24.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(
                            onClick = { controller.seekBySec(-seekStepSec) },
                            modifier = Modifier
                                .size(56.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.45f))
                                .testTag("player_rewind_btn")
                        ) {
                            Icon(Icons.Default.Replay10, contentDescription = "Rewind", tint = Color.White, modifier = Modifier.size(30.dp))
                        }

                        IconButton(
                            onClick = { controller.togglePlayPause() },
                            modifier = Modifier
                                .size(68.dp)
                                .clip(CircleShape)
                                .background(MxAmber)
                                .testTag("player_play_pause_btn")
                        ) {
                            Icon(
                                if (snapshot.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                contentDescription = if (snapshot.isPlaying) "Pause" else "Play",
                                tint = MxSlateDark,
                                modifier = Modifier.size(36.dp)
                            )
                        }

                        IconButton(
                            onClick = { controller.seekBySec(seekStepSec) },
                            modifier = Modifier
                                .size(56.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.45f))
                                .testTag("player_forward_btn")
                        ) {
                            Icon(Icons.Default.Forward10, contentDescription = "Forward", tint = Color.White, modifier = Modifier.size(30.dp))
                        }
                    }

                    // Bottom Scrubber & Tool Dock
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .align(Alignment.BottomCenter)
                    ) {
                        if (!item.isLiveStream) {
                            val totalMs = snapshot.durationMs.takeIf { it > 0L } ?: (item.durationSec * 1000L).coerceAtLeast(1000L)
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    SubtitleParser.formatDuration((snapshot.positionMs / 1000L).toInt()),
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelMedium
                                )
                                Slider(
                                    value = snapshot.positionMs.coerceIn(0L, totalMs).toFloat(),
                                    onValueChange = { controller.seekToMs(it.toLong()) },
                                    valueRange = 0f..totalMs.toFloat(),
                                    colors = SliderDefaults.colors(
                                        thumbColor = MxAmber,
                                        activeTrackColor = MxAmber,
                                        inactiveTrackColor = Color.White.copy(alpha = 0.25f)
                                    ),
                                    modifier = Modifier
                                        .weight(1f)
                                        .padding(horizontal = 8.dp)
                                        .testTag("player_seek_slider")
                                )
                                Text(
                                    SubtitleParser.formatDuration((totalMs / 1000L).toInt()),
                                    color = MxTextSecondary,
                                    style = MaterialTheme.typography.labelMedium
                                )
                            }
                        }

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            IconButton(onClick = { lockMode = LockMode.STANDARD }, modifier = Modifier.testTag("player_lock_btn")) {
                                Icon(Icons.Default.LockOpen, contentDescription = "Lock Controls", tint = Color.White)
                            }
                            IconButton(onClick = {
                                val order = AspectMode.entries
                                aspectMode = order[(order.indexOf(aspectMode) + 1) % order.size]
                                gestureHudText = "Aspect: ${aspectMode.label}"
                            }, modifier = Modifier.testTag("player_aspect_btn")) {
                                Icon(Icons.Default.AspectRatio, contentDescription = "Cycle Aspect Ratio", tint = Color.White)
                            }
                            IconButton(onClick = {
                                val nextZoom = when {
                                    zoomLevel < 1.2f -> 1.25f
                                    zoomLevel < 1.45f -> 1.5f
                                    zoomLevel < 1.95f -> 2.0f
                                    else -> 1.0f
                                }
                                zoomLevel = nextZoom
                                gestureHudText = "Zoom ${nextZoom}x"
                            }, modifier = Modifier.testTag("player_zoom_btn")) {
                                Icon(Icons.Default.ZoomIn, contentDescription = "Cycle Zoom", tint = if (zoomLevel > 1.01f) MxAmber else Color.White)
                            }
                            IconButton(onClick = {
                                isMirrored = !isMirrored
                                gestureHudText = if (isMirrored) "Mirror Flip ON" else "Mirror Flip OFF"
                            }, modifier = Modifier.testTag("player_mirror_btn")) {
                                Icon(Icons.Default.Flip, contentDescription = "Mirror Flip", tint = if (isMirrored) MxAmber else Color.White)
                            }
                            IconButton(onClick = {
                                val speeds = listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
                                val idx = speeds.indexOfFirst { kotlin.math.abs(it - snapshot.playbackSpeed) < 0.05f }
                                val next = speeds[(idx + 1) % speeds.size]
                                controller.setSpeed(next)
                                gestureHudText = "Speed ${next}x"
                            }, modifier = Modifier.testTag("player_speed_btn")) {
                                Icon(Icons.Default.Speed, contentDescription = "Playback Speed", tint = if (snapshot.playbackSpeed != 1.0f) MxAmber else Color.White)
                            }
                            IconButton(onClick = {
                                val curSec = snapshot.positionMs / 1000.0
                                when {
                                    abPointA == null -> { abPointA = curSec; gestureHudText = "A-B Loop: Point A Set" }
                                    abPointB == null -> { abPointB = curSec; gestureHudText = "A-B Loop Active" }
                                    else -> { abPointA = null; abPointB = null; gestureHudText = "A-B Loop Cleared" }
                                }
                            }, modifier = Modifier.testTag("player_ab_loop_btn")) {
                                Icon(Icons.Default.Repeat, contentDescription = "A-B Repeat", tint = if (abPointA != null) MxCyan else Color.White)
                            }
                            IconButton(onClick = { activeSheet = PlayerSheetType.BOOKMARKS }, modifier = Modifier.testTag("player_bookmarks_btn")) {
                                Icon(Icons.Default.Bookmark, contentDescription = "Scene Bookmarks", tint = if (item.bookmarks.isNotEmpty()) MxAmber else Color.White)
                            }
                            IconButton(onClick = { activeSheet = PlayerSheetType.PICTURE }, modifier = Modifier.testTag("player_picture_btn")) {
                                Icon(Icons.Default.Palette, contentDescription = "Color Grading", tint = if (pictureSettings.profile != VideoColorProfile.STANDARD) MxCyan else Color.White)
                            }
                            IconButton(onClick = { activeSheet = PlayerSheetType.QUEUE }, modifier = Modifier.testTag("player_queue_btn")) {
                                Icon(Icons.AutoMirrored.Filled.QueueMusic, contentDescription = "Up Next Queue", tint = Color.White)
                            }
                            IconButton(onClick = { activeSheet = PlayerSheetType.SLEEP_TIMER }, modifier = Modifier.testTag("player_sleep_btn")) {
                                Icon(Icons.Default.Bedtime, contentDescription = "Sleep Timer", tint = if (sleepTimerEndMs > 0L) MxViolet else Color.White)
                            }
                            IconButton(
                                onClick = {
                                    onToggleBackgroundPlay(!backgroundPlayEnabled)
                                    gestureHudText = if (!backgroundPlayEnabled) "Background Audio ON" else "Background Audio OFF"
                                },
                                modifier = Modifier.testTag("player_bg_play_btn")
                            ) {
                                Icon(Icons.Default.Headphones, contentDescription = "Background Play", tint = if (backgroundPlayEnabled) MxEmerald else Color.White)
                            }
                        }
                    }
                }
            }
        }
    }

    // Sub-Sheets
    if (activeSheet != PlayerSheetType.NONE) {
        ModalBottomSheet(
            onDismissRequest = { activeSheet = PlayerSheetType.NONE },
            containerColor = MxSurface1,
            contentColor = MxTextPrimary
        ) {
            when (activeSheet) {
                PlayerSheetType.SUBTITLES -> SubtitlesSheet(
                    tracks = allSubTracks,
                    selectedIdx = selectedSubtitleTrackIdx,
                    offsetMs = subtitleOffsetMs,
                    fontSizeSp = subtitleSizeSp,
                    onSelectIdx = { selectedSubtitleTrackIdx = it },
                    onChangeOffset = { subtitleOffsetMs = it },
                    onChangeFontSize = { subtitleSizeSp = it },
                    onPickSubtitleFile = { subtitlePicker.launch(arrayOf("*/*")) }
                )

                PlayerSheetType.AUDIO_AND_SOURCES -> AudioAndSourcesSheet(
                    embeddedTracks = snapshot.embeddedAudioTracks,
                    logicalTracks = item.audioTracks,
                    candidateStreams = request.candidateStreams,
                    activeCandidateIdx = request.activeCandidateIndex,
                    onSelectEmbeddedTrack = { g, t -> controller.selectEmbeddedAudioTrack(g, t) },
                    onSelectStream = { idx ->
                        activeSheet = PlayerSheetType.NONE
                        onSwitchMovieSource(idx)
                    }
                )

                PlayerSheetType.BOOKMARKS -> BookmarksSheet(
                    item = item,
                    currentPosSec = snapshot.positionMs / 1000.0,
                    onAdd = { label -> onAddBookmark(snapshot.positionMs / 1000.0, label) },
                    onJump = { sec ->
                        controller.seekToMs((sec * 1000.0).toLong())
                        activeSheet = PlayerSheetType.NONE
                    },
                    onDelete = onDeleteBookmark
                )

                PlayerSheetType.QUEUE -> QueueSheet(
                    queueItems = queueItems,
                    currentId = item.id,
                    onSelectItem = {
                        activeSheet = PlayerSheetType.NONE
                        onSelectQueueItem(it)
                    },
                    onRemove = onRemoveFromQueue
                )

                PlayerSheetType.PICTURE -> PictureSettingsSheet(
                    settings = pictureSettings,
                    onUpdate = { pictureSettings = it }
                )

                PlayerSheetType.SLEEP_TIMER -> SleepTimerSheet(
                    activeEndMs = sleepTimerEndMs,
                    onSetMinutes = { mins ->
                        sleepTimerEndMs = if (mins <= 0) 0L else System.currentTimeMillis() + mins * 60_000L
                        activeSheet = PlayerSheetType.NONE
                    }
                )

                PlayerSheetType.NONE -> Unit
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun MusicNowPlayingStage(
    item: MediaItem,
    snapshot: PlayerPlaybackSnapshot,
    shuffleEnabled: Boolean,
    repeatMode: RepeatMode,
    onBack: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onSeekToMs: (Long) -> Unit,
    onSkipPrev: () -> Unit,
    onSkipNext: () -> Unit,
    onToggleShuffle: () -> Unit,
    onCycleRepeat: () -> Unit,
    onOpenQueue: () -> Unit,
    onOpenAudioStudio: () -> Unit,
    onOpenSleepTimer: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF14101C), MxCanvas, Color(0xFF0A0D14))
                )
            )
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack, modifier = Modifier.testTag("music_stage_back_btn")) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Minimize", tint = MxTextPrimary)
            }
            Column(modifier = Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("NOW PLAYING", style = MaterialTheme.typography.labelSmall, color = MxAmber)
                Text(item.folder, style = MaterialTheme.typography.labelMedium, color = MxTextSecondary, maxLines = 1)
            }
            IconButton(onClick = onOpenAudioStudio, modifier = Modifier.testTag("music_stage_dsp_btn")) {
                Icon(Icons.Default.Equalizer, contentDescription = "DSP Studio", tint = MxCyan)
            }
        }

        Spacer(Modifier.weight(0.6f))

        // Studio Vinyl / Artwork Card
        Box(
            modifier = Modifier
                .fillMaxWidth(0.76f)
                .aspectRatio(1f)
                .clip(RoundedCornerShape(28.dp))
                .background(MxSurface1)
                .border(1.dp, MxBorder, RoundedCornerShape(28.dp)),
            contentAlignment = Alignment.Center
        ) {
            val resId = DemoMedia.drawableForName(item.drawableResName)
            if (resId != null) {
                Image(
                    painter = painterResource(resId),
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else if (!item.thumbnailUrl.isNullOrBlank()) {
                AsyncImage(
                    model = item.thumbnailUrl,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Icon(Icons.Default.MusicNote, contentDescription = null, tint = MxAmber, modifier = Modifier.size(72.dp))
            }
        }

        Spacer(Modifier.height(24.dp))

        Text(
            item.title,
            style = MaterialTheme.typography.headlineSmall,
            color = MxTextPrimary,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center
        )
        Spacer(Modifier.height(4.dp))
        Text(
            listOfNotNull(item.artist, item.album, item.codec.takeIf { it.isNotBlank() }).joinToString(" · "),
            style = MaterialTheme.typography.bodyMedium,
            color = MxTextSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )

        Spacer(Modifier.height(20.dp))

        val totalMs = snapshot.durationMs.takeIf { it > 0L } ?: (item.durationSec * 1000L).coerceAtLeast(1000L)
        Slider(
            value = snapshot.positionMs.coerceIn(0L, totalMs).toFloat(),
            onValueChange = { onSeekToMs(it.toLong()) },
            valueRange = 0f..totalMs.toFloat(),
            colors = SliderDefaults.colors(thumbColor = MxAmber, activeTrackColor = MxAmber),
            modifier = Modifier.fillMaxWidth().testTag("music_stage_slider")
        )
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(SubtitleParser.formatDuration((snapshot.positionMs / 1000L).toInt()), style = MaterialTheme.typography.labelMedium, color = MxTextSecondary)
            Text(SubtitleParser.formatDuration((totalMs / 1000L).toInt()), style = MaterialTheme.typography.labelMedium, color = MxTextSecondary)
        }

        Spacer(Modifier.height(16.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onToggleShuffle, modifier = Modifier.testTag("music_stage_shuffle")) {
                Icon(Icons.Default.Shuffle, contentDescription = "Shuffle", tint = if (shuffleEnabled) MxAmber else MxTextSecondary)
            }
            IconButton(onClick = onSkipPrev, modifier = Modifier.size(52.dp).testTag("music_stage_prev")) {
                Icon(Icons.Default.SkipPrevious, contentDescription = "Previous", tint = MxTextPrimary, modifier = Modifier.size(34.dp))
            }
            IconButton(
                onClick = onTogglePlayPause,
                modifier = Modifier
                    .size(72.dp)
                    .clip(CircleShape)
                    .background(MxAmber)
                    .testTag("music_stage_play_pause")
            ) {
                Icon(
                    if (snapshot.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                    contentDescription = if (snapshot.isPlaying) "Pause" else "Play",
                    tint = MxSlateDark,
                    modifier = Modifier.size(38.dp)
                )
            }
            IconButton(onClick = onSkipNext, modifier = Modifier.size(52.dp).testTag("music_stage_next")) {
                Icon(Icons.Default.SkipNext, contentDescription = "Next", tint = MxTextPrimary, modifier = Modifier.size(34.dp))
            }
            IconButton(onClick = onCycleRepeat, modifier = Modifier.testTag("music_stage_repeat")) {
                Icon(
                    if (repeatMode == RepeatMode.ONE) Icons.Default.RepeatOne else Icons.Default.Repeat,
                    contentDescription = "Repeat",
                    tint = if (repeatMode != RepeatMode.OFF) MxAmber else MxTextSecondary
                )
            }
        }

        Spacer(Modifier.weight(0.5f))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly
        ) {
            TextButton(onClick = onOpenAudioStudio, modifier = Modifier.testTag("music_stage_eq_pill")) {
                Icon(Icons.Default.Tune, contentDescription = null, tint = MxCyan, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("DSP Studio", color = MxCyan)
            }
            TextButton(onClick = onOpenQueue, modifier = Modifier.testTag("music_stage_queue_pill")) {
                Icon(Icons.AutoMirrored.Filled.QueueMusic, contentDescription = null, tint = MxTextPrimary, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Up Next", color = MxTextPrimary)
            }
            TextButton(onClick = onOpenSleepTimer, modifier = Modifier.testTag("music_stage_sleep_pill")) {
                Icon(Icons.Default.Bedtime, contentDescription = null, tint = MxViolet, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Sleep", color = MxViolet)
            }
        }
    }
}

@Composable
private fun SubtitlesSheet(
    tracks: List<SubtitleTrack>,
    selectedIdx: Int,
    offsetMs: Long,
    fontSizeSp: Float,
    onSelectIdx: (Int) -> Unit,
    onChangeOffset: (Long) -> Unit,
    onChangeFontSize: (Float) -> Unit,
    onPickSubtitleFile: () -> Unit
) {
    Column(modifier = Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Subtitles & Sync", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
            FilterChip(
                selected = selectedIdx < 0,
                onClick = { onSelectIdx(-1) },
                label = { Text("Off") }
            )
            tracks.forEachIndexed { idx, track ->
                FilterChip(
                    selected = selectedIdx == idx,
                    onClick = { onSelectIdx(idx) },
                    label = { Text(track.label) }
                )
            }
        }
        Button(onClick = onPickSubtitleFile, modifier = Modifier.fillMaxWidth().testTag("import_sub_btn")) {
            Icon(Icons.Default.Add, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text("Import .SRT / .VTT / .ASS")
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Sync Offset: ${offsetMs / 1000f}s", color = MxTextSecondary)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { onChangeOffset(offsetMs - 500L) }) { Text("-0.5s") }
                OutlinedButton(onClick = { onChangeOffset(0L) }) { Text("Reset") }
                OutlinedButton(onClick = { onChangeOffset(offsetMs + 500L) }) { Text("+0.5s") }
            }
        }
        Text("Text Size: ${fontSizeSp.roundToInt()}sp", color = MxTextSecondary)
        Slider(value = fontSizeSp, onValueChange = onChangeFontSize, valueRange = 13f..28f)
    }
}

@Composable
private fun AudioAndSourcesSheet(
    embeddedTracks: List<EmbeddedAudioTrackInfo>,
    logicalTracks: List<String>,
    candidateStreams: List<MovieStreamOption>,
    activeCandidateIdx: Int,
    onSelectEmbeddedTrack: (Int, Int) -> Unit,
    onSelectStream: (Int) -> Unit
) {
    Column(
        modifier = Modifier
            .padding(horizontal = 20.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text("Audio Tracks", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        if (embeddedTracks.isNotEmpty()) {
            embeddedTracks.forEach { t ->
                Surface(
                    onClick = { onSelectEmbeddedTrack(t.groupIndex, t.trackIndex) },
                    color = if (t.selected) MxAmber.copy(alpha = 0.16f) else MxSurface2,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        t.label,
                        color = if (t.selected) MxAmberLight else MxTextPrimary,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }
        } else {
            logicalTracks.forEach { label ->
                Surface(color = MxSurface2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                    Text(label, color = MxTextPrimary, modifier = Modifier.padding(14.dp))
                }
            }
        }

        if (candidateStreams.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Text("Movie Stream Sources", style = MaterialTheme.typography.titleMedium, color = MxCyan)
            candidateStreams.forEachIndexed { idx, s ->
                val active = idx == activeCandidateIdx
                Surface(
                    onClick = { onSelectStream(idx) },
                    color = if (active) MxCyan.copy(alpha = 0.16f) else MxSurface2,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(s.title, style = MaterialTheme.typography.titleSmall, color = if (active) MxCyan else MxTextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${s.providerName} · ${s.qualityLabel} · ${s.audioLabel}", style = MaterialTheme.typography.labelSmall, color = MxTextSecondary)
                    }
                }
            }
        }
    }
}

@Composable
private fun BookmarksSheet(
    item: MediaItem,
    currentPosSec: Double,
    onAdd: (String) -> Unit,
    onJump: (Double) -> Unit,
    onDelete: (String) -> Unit
) {
    var note by remember { mutableStateOf("") }
    Column(modifier = Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Scene Bookmarks", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                placeholder = { Text("Bookmark at ${SubtitleParser.formatDuration(currentPosSec.roundToInt())}") },
                singleLine = true,
                modifier = Modifier.weight(1f)
            )
            Button(onClick = {
                onAdd(note.ifBlank { "Scene ${item.bookmarks.size + 1}" })
                note = ""
            }) {
                Text("Add")
            }
        }
        item.bookmarks.forEach { bm ->
            Surface(
                onClick = { onJump(bm.timeSec) },
                color = MxSurface2,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(SubtitleParser.formatDuration(bm.timeSec.roundToInt()), color = MxAmber, style = MaterialTheme.typography.labelLarge)
                    Spacer(Modifier.width(12.dp))
                    Text(bm.label, color = MxTextPrimary, modifier = Modifier.weight(1f))
                    IconButton(onClick = { onDelete(bm.id) }) {
                        Icon(Icons.Default.Delete, contentDescription = "Delete Bookmark", tint = MxTextMuted)
                    }
                }
            }
        }
    }
}

@Composable
private fun QueueSheet(
    queueItems: List<MediaItem>,
    currentId: String,
    onSelectItem: (MediaItem) -> Unit,
    onRemove: (String) -> Unit
) {
    Column(modifier = Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Up Next Queue (${queueItems.size})", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        LazyColumn(modifier = Modifier.height(280.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(queueItems, key = { it.id }) { qItem ->
                val active = qItem.id == currentId
                Surface(
                    onClick = { onSelectItem(qItem) },
                    color = if (active) MxAmber.copy(alpha = 0.16f) else MxSurface2,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(qItem.title, color = if (active) MxAmberLight else MxTextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text("${qItem.folder} · ${SubtitleParser.formatDuration(qItem.durationSec)}", style = MaterialTheme.typography.labelSmall, color = MxTextSecondary)
                        }
                        if (!active) {
                            IconButton(onClick = { onRemove(qItem.id) }) {
                                Icon(Icons.Default.Delete, contentDescription = "Remove from queue", tint = MxTextMuted)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PictureSettingsSheet(
    settings: VideoPictureSettings,
    onUpdate: (VideoPictureSettings) -> Unit
) {
    Column(modifier = Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Color Grading & Picture", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            VideoColorProfile.entries.forEach { profile ->
                FilterChip(
                    selected = settings.profile == profile,
                    onClick = { onUpdate(settings.copy(profile = profile)) },
                    label = { Text(profile.label) }
                )
            }
        }
        Text("Software Brightness (${(settings.brightness * 100).roundToInt()}%)", color = MxTextSecondary)
        Slider(
            value = settings.brightness,
            onValueChange = { onUpdate(settings.copy(brightness = it)) },
            valueRange = 0.4f..1.3f
        )
    }
}

@Composable
private fun SleepTimerSheet(
    activeEndMs: Long,
    onSetMinutes: (Int) -> Unit
) {
    Column(modifier = Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Sleep Timer", style = MaterialTheme.typography.titleMedium, color = MxTextPrimary)
        if (activeEndMs > 0L) {
            val minsLeft = ((activeEndMs - System.currentTimeMillis()) / 60_000L).coerceAtLeast(1L)
            Text("Playback will pause automatically in ~$minsLeft min.", color = MxViolet)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
            listOf(0 to "Off", 15 to "15m", 30 to "30m", 45 to "45m", 60 to "60m", 90 to "90m").forEach { (m, label) ->
                Button(
                    onClick = { onSetMinutes(m) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (m == 0) MxSurface2 else MxAmber.copy(alpha = 0.2f),
                        contentColor = if (m == 0) MxTextSecondary else MxAmberLight
                    )
                ) {
                    Text(label)
                }
            }
        }
    }
}

private fun buildColorMatrixFilter(settings: VideoPictureSettings): ColorFilter? {
    val cm = ColorMatrix()
    when (settings.profile) {
        VideoColorProfile.NOIR -> cm.setToSaturation(0f)
        VideoColorProfile.VIVID -> cm.setToSaturation(1.35f)
        VideoColorProfile.CINEMA -> cm.setToSaturation(1.08f)
        VideoColorProfile.NIGHT -> cm.setToSaturation(0.85f)
        VideoColorProfile.STANDARD -> if (settings.brightness == 1.0f) return null
    }
    return ColorFilter.colorMatrix(cm)
}
