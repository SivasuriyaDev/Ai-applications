package com.mxstudio.player.player

import android.content.Context
import android.net.Uri
import android.util.Base64
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager
import androidx.media3.exoplayer.drm.FrameworkMediaDrm
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import com.mxstudio.player.model.BufferProfile
import com.mxstudio.player.model.DecoderMode
import com.mxstudio.player.model.DspEngineState
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.network.ConnectivityRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.sin
import com.mxstudio.player.model.MediaItem as MxMediaItem

data class EmbeddedAudioTrackInfo(
    val groupIndex: Int,
    val trackIndex: Int,
    val label: String,
    val selected: Boolean
)

data class PlayerPlaybackSnapshot(
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val playbackSpeed: Float = 1.0f,
    val errorMessage: String? = null,
    val embeddedAudioTracks: List<EmbeddedAudioTrackInfo> = emptyList(),
    val isDemoVisualMode: Boolean = false
)

@OptIn(UnstableApi::class)
class MxPlayerController(context: Context) {
    private val appContext = context.applicationContext
    val dspEngine = DspAudioEngine()

    private var exoPlayer: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private var onEndedCallback: (() -> Unit)? = null
    private var currentDecoder: DecoderMode = DecoderMode.HW_PLUS
    private var currentBuffer: BufferProfile = BufferProfile.SMOOTH

    private val _snapshot = MutableStateFlow(PlayerPlaybackSnapshot())
    val snapshot: StateFlow<PlayerPlaybackSnapshot> = _snapshot.asStateFlow()

    val playerOrNull: ExoPlayer? get() = exoPlayer

    fun ensurePlayer(
        decoder: DecoderMode = currentDecoder,
        bufferProfile: BufferProfile = currentBuffer
    ): ExoPlayer {
        val existing = exoPlayer
        if (existing != null && decoder == currentDecoder && bufferProfile == currentBuffer) {
            return existing
        }

        val wasPos = existing?.currentPosition ?: 0L
        val prevMedia = existing?.currentMediaItem
        val prevPlay = existing?.playWhenReady ?: false

        releasePlayerOnly()
        currentDecoder = decoder
        currentBuffer = bufferProfile

        val extMode = when (decoder) {
            DecoderMode.HW_PLUS -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
            DecoderMode.HW -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF
            DecoderMode.SW -> DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON
        }

        val renderersFactory = DefaultRenderersFactory(appContext)
            .setExtensionRendererMode(extMode)
            .setEnableDecoderFallback(true)

        val loadControl = when (bufferProfile) {
            BufferProfile.SMOOTH -> DefaultLoadControl.Builder()
                .setBufferDurationsMs(4000, 32000, 1500, 3000)
                .build()
            BufferProfile.FAST -> DefaultLoadControl.Builder()
                .setBufferDurationsMs(1500, 15000, 500, 1000)
                .build()
        }

        val httpFactory = OkHttpDataSource.Factory(ConnectivityRepository.streamClient)
            .setUserAgent(ConnectivityRepository.DESKTOP_BROWSER_UA)
        val dataSourceFactory = DefaultDataSource.Factory(appContext, httpFactory)

        val player = ExoPlayer.Builder(appContext, renderersFactory)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                    .setUsage(C.USAGE_MEDIA)
                    .build(),
                true
            )
            .setHandleAudioBecomingNoisy(true)
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    onEndedCallback?.invoke()
                }
                syncSnapshot()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                syncSnapshot()
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                dspEngine.attachToSession(audioSessionId)
            }

            override fun onTracksChanged(tracks: Tracks) {
                val list = mutableListOf<EmbeddedAudioTrackInfo>()
                tracks.groups.forEachIndexed { gIdx, group ->
                    if (group.type == C.TRACK_TYPE_AUDIO) {
                        for (tIdx in 0 until group.length) {
                            val fmt = group.getTrackFormat(tIdx)
                            val label = listOfNotNull(
                                fmt.label?.takeIf { it.isNotBlank() },
                                fmt.language?.uppercase()?.takeIf { it.isNotBlank() },
                                fmt.codecs?.takeIf { it.isNotBlank() }
                            ).joinToString(" · ").ifBlank { "Track ${list.size + 1}" }
                            list.add(
                                EmbeddedAudioTrackInfo(
                                    groupIndex = gIdx,
                                    trackIndex = tIdx,
                                    label = label,
                                    selected = group.isTrackSelected(tIdx)
                                )
                            )
                        }
                    }
                }
                _snapshot.update { it.copy(embeddedAudioTracks = list) }
            }

            override fun onPlayerError(error: PlaybackException) {
                _snapshot.update {
                    it.copy(
                        isPlaying = false,
                        isBuffering = false,
                        errorMessage = error.localizedMessage ?: "Playback error (${error.errorCodeName})"
                    )
                }
            }
        })

        exoPlayer = player
        mediaSession = MediaSession.Builder(appContext, player).build()

        if (prevMedia != null) {
            player.setMediaItem(prevMedia, wasPos)
            player.prepare()
            player.playWhenReady = prevPlay
        }
        return player
    }

    fun loadMedia(
        item: MxMediaItem,
        decoder: DecoderMode,
        bufferProfile: BufferProfile,
        resumeSec: Double,
        onEnded: () -> Unit
    ) {
        onEndedCallback = onEnded
        val player = ensurePlayer(decoder, bufferProfile)
        val src = item.sourceUrl?.trim().orEmpty()

        val uri: Uri
        val isDemoMode: Boolean
        if (src.isBlank()) {
            // Curated showcase item without an external URL: generate playable studio ambient audio file
            val demoFile = ensureDemoAmbientWav(item)
            uri = Uri.fromFile(demoFile)
            isDemoMode = item.kind == MediaKind.VIDEO
        } else {
            uri = Uri.parse(src)
            isDemoMode = false
        }

        val httpFactory = OkHttpDataSource.Factory(ConnectivityRepository.streamClient)
        val headers = mutableMapOf<String, String>()
        item.streamReferer?.takeIf { it.isNotBlank() }?.let { headers["Referer"] = it }
        item.streamCookie?.takeIf { it.isNotBlank() }?.let { headers["Cookie"] = it }
        item.streamOrigin?.takeIf { it.isNotBlank() }?.let { headers["Origin"] = it }
        if (headers.isNotEmpty()) httpFactory.setDefaultRequestProperties(headers)
        httpFactory.setUserAgent(item.streamUserAgent?.takeIf { it.isNotBlank() } ?: ConnectivityRepository.DESKTOP_BROWSER_UA)

        val sourceFactory = DefaultMediaSourceFactory(DefaultDataSource.Factory(appContext, httpFactory))
        if (!item.clearKeyKid.isNullOrBlank() && !item.clearKeyKey.isNullOrBlank()) {
            runCatching {
                val drmManager = buildClearKeyDrmManager(item.clearKeyKid, item.clearKeyKey)
                sourceFactory.setDrmSessionManagerProvider { drmManager }
            }
        }

        val metadata = MediaMetadata.Builder()
            .setTitle(item.title)
            .setArtist(item.artist ?: item.folder)
            .setAlbumTitle(item.album ?: item.codec)
            .build()

        val mediaItem = MediaItem.Builder()
            .setUri(uri)
            .setMediaId(item.id)
            .setMediaMetadata(metadata)
            .build()

        val mediaSource = sourceFactory.createMediaSource(mediaItem)
        val startMs = if (!item.isLiveStream && resumeSec > 0.5) (resumeSec * 1000.0).toLong() else 0L

        _snapshot.update {
            it.copy(errorMessage = null, isDemoVisualMode = isDemoMode, embeddedAudioTracks = emptyList())
        }

        player.setMediaSource(mediaSource, startMs)
        player.prepare()
        player.playWhenReady = true
        if (player.audioSessionId > 0) {
            dspEngine.attachToSession(player.audioSessionId)
        }
        syncSnapshot()
    }

    fun selectEmbeddedAudioTrack(groupIndex: Int, trackIndex: Int) {
        val player = exoPlayer ?: return
        val group = player.currentTracks.groups.getOrNull(groupIndex) ?: return
        player.trackSelectionParameters = player.trackSelectionParameters
            .buildUpon()
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, trackIndex))
            .build()
    }

    fun setPlayWhenReady(play: Boolean) {
        exoPlayer?.playWhenReady = play
        syncSnapshot()
    }

    fun togglePlayPause() {
        val p = exoPlayer ?: return
        p.playWhenReady = !p.isPlaying
        syncSnapshot()
    }

    fun seekToMs(ms: Long) {
        val p = exoPlayer ?: return
        val clamped = ms.coerceIn(0L, maxOf(0L, p.duration.takeIf { it > 0 } ?: Long.MAX_VALUE))
        p.seekTo(clamped)
        syncSnapshot()
    }

    fun seekBySec(deltaSec: Int) {
        val p = exoPlayer ?: return
        seekToMs(p.currentPosition + deltaSec * 1000L)
    }

    fun setSpeed(speed: Float) {
        val safe = speed.coerceIn(0.25f, 4.0f)
        exoPlayer?.playbackParameters = PlaybackParameters(safe)
        syncSnapshot()
    }

    fun setVolumePercent(volumePercent: Int, muted: Boolean, dspState: DspEngineState) {
        val p = exoPlayer ?: return
        val cap = if (muted || volumePercent <= 0) 0f else (volumePercent.coerceIn(0, 100) / 100f)
        p.volume = cap
        dspEngine.applyState(dspState, if (muted) 0 else volumePercent)
    }

    fun applyDsp(dspState: DspEngineState, volumePercent: Int) {
        dspEngine.applyState(dspState, volumePercent)
    }

    fun syncSnapshot() {
        val p = exoPlayer ?: return
        val dur = p.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: 0L
        _snapshot.update {
            it.copy(
                isPlaying = p.isPlaying,
                isBuffering = p.playbackState == Player.STATE_BUFFERING,
                positionMs = p.currentPosition.coerceAtLeast(0L),
                durationMs = dur,
                playbackSpeed = p.playbackParameters.speed
            )
        }
    }

    fun stopPlayback() {
        exoPlayer?.stop()
        _snapshot.update { it.copy(isPlaying = false, isBuffering = false) }
    }

    private fun buildClearKeyDrmManager(kidHex: String, keyHex: String): DefaultDrmSessionManager {
        val kidB64 = hexToBase64Url(kidHex)
        val keyB64 = hexToBase64Url(keyHex)
        val json = """{"keys":[{"kty":"oct","k":"$keyB64","kid":"$kidB64"}],"type":"temporary"}"""
        return DefaultDrmSessionManager.Builder()
            .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
            .build(LocalMediaDrmCallback(json.toByteArray(Charsets.UTF_8)))
    }

    private fun hexToBase64Url(input: String): String {
        val clean = input.trim().replace("-", "")
        if (clean.length % 2 != 0 || !Regex("^[0-9a-fA-F]+$").matches(clean)) {
            return input.trim()
        }
        val bytes = ByteArray(clean.length / 2) { i ->
            clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun ensureDemoAmbientWav(item: MxMediaItem): File {
        val targetDur = item.durationSec.coerceIn(30, 120)
        val file = File(appContext.cacheDir, "demo_${item.id.hashCode()}_$targetDur.wav")
        if (file.exists() && file.length() > 44) return file

        // Synthesize gentle ambient pad audio (C minor / Lo-Fi harmonics at low level) for showcase reels
        val sampleRate = 11025
        val numSamples = sampleRate * targetDur
        val dataSize = numSamples * 2
        val baseFreq = when {
            "monsoon" in item.id -> 196.0
            "velvet" in item.id -> 220.0
            else -> 174.61
        }
        FileOutputStream(file).use { fos ->
            val hdr = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
            hdr.put("RIFF".toByteArray())
            hdr.putInt(36 + dataSize)
            hdr.put("WAVE".toByteArray())
            hdr.put("fmt ".toByteArray())
            hdr.putInt(16)
            hdr.putShort(1)
            hdr.putShort(1)
            hdr.putInt(sampleRate)
            hdr.putInt(sampleRate * 2)
            hdr.putShort(2)
            hdr.putShort(16)
            hdr.put("data".toByteArray())
            hdr.putInt(dataSize)
            fos.write(hdr.array())

            val chunkSamples = 4096
            val buf = ByteBuffer.allocate(chunkSamples * 2).order(ByteOrder.LITTLE_ENDIAN)
            var idx = 0
            while (idx < numSamples) {
                buf.clear()
                val count = minOf(chunkSamples, numSamples - idx)
                for (i in 0 until count) {
                    val t = (idx + i).toDouble() / sampleRate
                    val wave = if (item.kind == MediaKind.VIDEO) {
                        // Subtle cinema room tone
                        0.0
                    } else {
                        val mod = 0.7 + 0.3 * sin(2.0 * PI * 0.25 * t)
                        (sin(2.0 * PI * baseFreq * t) * 0.08 +
                            sin(2.0 * PI * (baseFreq * 1.5) * t) * 0.05 +
                            sin(2.0 * PI * (baseFreq * 2.0) * t) * 0.03) * mod
                    }
                    buf.putShort((wave.coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort())
                }
                fos.write(buf.array(), 0, count * 2)
                idx += count
            }
        }
        return file
    }

    private fun releasePlayerOnly() {
        mediaSession?.release()
        mediaSession = null
        exoPlayer?.release()
        exoPlayer = null
    }

    fun release() {
        dspEngine.release()
        releasePlayerOnly()
    }
}
