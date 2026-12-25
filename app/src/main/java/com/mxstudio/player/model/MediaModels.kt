package com.mxstudio.player.model

import kotlinx.serialization.Serializable

enum class ActiveTab {
    FOLDERS, MUSIC, LIVE_TV, MOVIES, VAULT, SETTINGS
}

@Serializable
enum class MediaKind {
    VIDEO, AUDIO
}

@Serializable
enum class DecoderMode(val label: String) {
    HW_PLUS("HW+"),
    HW("HW"),
    SW("SW")
}

@Serializable
enum class AspectMode(val label: String) {
    FIT("FIT"),
    FILL("FILL"),
    CROP("CROP"),
    RATIO_16_9("16:9"),
    RATIO_4_3("4:3")
}

enum class LockMode {
    NONE, STANDARD, KIDS
}

@Serializable
enum class SortField(val label: String) {
    DATE("Recent"),
    TITLE("Name"),
    DURATION("Length"),
    SIZE("Size")
}

@Serializable
enum class RepeatMode {
    OFF, ALL, ONE
}

@Serializable
enum class AppLanguage(val code: String, val nativeLabel: String, val englishLabel: String) {
    EN("en", "English", "English"),
    TA("ta", "தமிழ்", "Tamil"),
    HI("hi", "हिन्दी", "Hindi"),
    ES("es", "Español", "Spanish"),
    JA("ja", "日本語", "Japanese")
}

@Serializable
enum class BufferProfile(val label: String) {
    SMOOTH("Smooth Cinema (Zero-Lag)"),
    FAST("Instant Start (Low Latency)")
}

@Serializable
enum class VideoColorProfile(val label: String) {
    STANDARD("Standard"),
    CINEMA("Cinema"),
    VIVID("Vivid"),
    NIGHT("Night"),
    NOIR("Noir")
}

@Serializable
data class VideoPictureSettings(
    val profile: VideoColorProfile = VideoColorProfile.STANDARD,
    val brightness: Float = 1.0f,
    val contrast: Float = 1.0f,
    val saturation: Float = 1.0f
)

@Serializable
data class SubtitleCue(
    val id: Int,
    val startMs: Long,
    val endMs: Long,
    val text: String
)

@Serializable
data class SubtitleTrack(
    val lang: String,
    val label: String,
    val cues: List<SubtitleCue>
)

@Serializable
data class MediaBookmark(
    val id: String,
    val timeSec: Double,
    val label: String,
    val createdAt: String
)

@Serializable
data class MediaPlaylist(
    val id: String,
    val name: String,
    val itemIds: List<String> = emptyList(),
    val createdAt: String = ""
)

@Serializable
data class PlayerSettings(
    val language: AppLanguage = AppLanguage.EN,
    val defaultDecoder: DecoderMode = DecoderMode.HW_PLUS,
    val bufferProfile: BufferProfile = BufferProfile.SMOOTH,
    val seekStepSec: Int = 10,
    val autoScanStorage: Boolean = true,
    val resumePlayback: Boolean = true,
    val preferredAudioLanguage: String = "Tamil"
)

@Serializable
data class MediaItem(
    val id: String,
    val title: String,
    val artist: String? = null,
    val album: String? = null,
    val filename: String,
    val folder: String,
    val kind: MediaKind,
    val durationSec: Int = 0,
    val resumeSec: Double = 0.0,
    val forceResumeSec: Double? = null,
    val lastPlayedAt: Long? = null,
    val sizeBytes: Long = 0L,
    val resolution: String = "",
    val codec: String = "",
    val dateAdded: String = "",
    val thumbnailUrl: String? = null,
    val drawableResName: String? = null,
    val sourceUrl: String? = null,
    val isLocalImport: Boolean = false,
    val isNew: Boolean = false,
    val isPrivate: Boolean = false,
    val isFavorite: Boolean = false,
    val isLiveStream: Boolean = false,
    val streamReferer: String? = null,
    val streamUserAgent: String? = null,
    val streamCookie: String? = null,
    val streamOrigin: String? = null,
    val clearKeyKid: String? = null,
    val clearKeyKey: String? = null,
    val bookmarks: List<MediaBookmark> = emptyList(),
    val audioTracks: List<String> = emptyList(),
    val defaultSubtitles: List<SubtitleCue> = emptyList(),
    val subtitleTracks: List<SubtitleTrack> = emptyList()
)

data class FolderGroup(
    val name: String,
    val itemCount: Int,
    val videoCount: Int,
    val audioCount: Int,
    val totalSizeBytes: Long,
    val totalDurationSec: Int,
    val previewThumbnailUrl: String? = null,
    val previewDrawableResName: String? = null,
    val items: List<MediaItem>
)

@Serializable
data class PlayerLaunchRequest(
    val item: MediaItem,
    val activeAudioTrackIndex: Int = 0,
    val movieMeta: MovieCatalogItem? = null,
    val candidateStreams: List<MovieStreamOption> = emptyList(),
    val activeCandidateIndex: Int = 0
)
