package com.mxstudio.player.data

import com.mxstudio.player.R
import com.mxstudio.player.model.MediaBookmark
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.SubtitleCue
import com.mxstudio.player.model.SubtitleTrack

object DemoMedia {

    fun drawableForName(name: String?): Int? = when (name) {
        "img_alpine_frame" -> R.drawable.img_alpine_frame
        "img_tokyo_rain" -> R.drawable.img_tokyo_rain
        "img_dune_horizon" -> R.drawable.img_dune_horizon
        "img_audio_console" -> R.drawable.img_audio_console
        else -> null
    }

    val ITEMS: List<MediaItem> = listOf(
        MediaItem(
            id = "studio-alpine-observatory",
            title = "Alpine Observatory — Blue Hour 4K Master",
            filename = "Alpine_Observatory_4K_HDR.mkv",
            folder = "Cinema Reels",
            kind = MediaKind.VIDEO,
            durationSec = 428,
            resumeSec = 164.0,
            lastPlayedAt = 1794904400000L,
            sizeBytes = 2_380_000_000L,
            resolution = "3840x2160",
            codec = "HEVC 10-bit",
            dateAdded = "2026-11-16",
            drawableResName = "img_alpine_frame",
            isNew = true,
            isPrivate = false,
            isFavorite = true,
            bookmarks = listOf(
                MediaBookmark(
                    id = "bm-alpine-1",
                    timeSec = 48.0,
                    label = "Ridge Golden Spill",
                    createdAt = "2026-11-16T10:00:00Z"
                ),
                MediaBookmark(
                    id = "bm-alpine-2",
                    timeSec = 215.0,
                    label = "Telemetry Room",
                    createdAt = "2026-11-16T10:03:00Z"
                )
            ),
            audioTracks = listOf("English Dolby Atmos", "Tamil 5.1 AC3", "Director Commentary"),
            defaultSubtitles = listOf(
                SubtitleCue(1, 0L, 4200L, "Station Four opens shutters ahead of the winter solstice sweep."),
                SubtitleCue(2, 162000L, 168500L, "Telemetry locked. Notice the tungsten glow against the snowfield."),
                SubtitleCue(3, 213000L, 219000L, "Barometric drop recorded across the northern ridge.")
            ),
            subtitleTracks = listOf(
                SubtitleTrack(
                    lang = "en",
                    label = "English",
                    cues = listOf(
                        SubtitleCue(1, 0L, 4200L, "Station Four opens shutters ahead of the winter solstice sweep."),
                        SubtitleCue(2, 162000L, 168500L, "Telemetry locked. Notice the tungsten glow against the snowfield.")
                    )
                ),
                SubtitleTrack(
                    lang = "ta",
                    label = "Tamil (தமிழ்)",
                    cues = listOf(
                        SubtitleCue(1, 0L, 4200L, "குளிர்கால ஆய்வகத்தின் கதவுகள் திறக்கப்படுகின்றன."),
                        SubtitleCue(2, 162000L, 168500L, "பனிமலையில் ஒளிரும் ஆய்வக விளக்குகள்.")
                    )
                )
            )
        ),
        MediaItem(
            id = "studio-tokyo-rain",
            title = "Shinjuku Nocturne — Anamorphic Rain Study",
            filename = "Shinjuku_Nocturne_Anamorphic.mp4",
            folder = "Cinema Reels",
            kind = MediaKind.VIDEO,
            durationSec = 312,
            resumeSec = 86.0,
            lastPlayedAt = 1794800000000L,
            sizeBytes = 1_140_000_000L,
            resolution = "2560x1080",
            codec = "H.264 High",
            dateAdded = "2026-11-15",
            drawableResName = "img_tokyo_rain",
            isPrivate = false,
            isFavorite = false,
            bookmarks = listOf(
                MediaBookmark(
                    id = "bm-tokyo-1",
                    timeSec = 84.0,
                    label = "Crosswalk Reflections",
                    createdAt = "2026-11-15T20:00:00Z"
                )
            ),
            audioTracks = listOf("Japanese TrueHD", "English 2.0 Stereo"),
            defaultSubtitles = listOf(
                SubtitleCue(1, 82000L, 89000L, "Mid-block lanterns reflect cleanly off the soaked asphalt.")
            )
        ),
        MediaItem(
            id = "studio-dune-eclipse",
            title = "Obsidian Horizon — Solar Eclipse 60fps",
            filename = "Obsidian_Horizon_60fps.mkv",
            folder = "Reference Clips",
            kind = MediaKind.VIDEO,
            durationSec = 540,
            resumeSec = 0.0,
            sizeBytes = 3_050_000_000L,
            resolution = "3840x2160",
            codec = "AV1 10-bit",
            dateAdded = "2026-11-14",
            drawableResName = "img_dune_horizon",
            isPrivate = false,
            isFavorite = true,
            audioTracks = listOf("Instrumental Atmos", "Tamil Narrative", "English Narrative")
        ),
        MediaItem(
            id = "studio-analog-console",
            title = "Studio A — Late Night Tube Mastering",
            artist = "MX Analog Lab",
            album = "Console Sessions Vol. II",
            filename = "Studio_A_Tube_Mastering_24bit.flac",
            folder = "Hi-Res Sessions",
            kind = MediaKind.AUDIO,
            durationSec = 268,
            resumeSec = 0.0,
            sizeBytes = 142_000_000L,
            resolution = "96kHz / 24-bit",
            codec = "FLAC",
            dateAdded = "2026-11-16",
            drawableResName = "img_audio_console",
            isNew = true,
            isPrivate = false,
            isFavorite = true,
            audioTracks = listOf("96kHz FLAC Master")
        ),
        MediaItem(
            id = "studio-monsoon-lofi",
            title = "Monsoon Echoes — Tamil Lo-Fi Session",
            artist = "Kaveri Synth Collective",
            album = "Chennai Rain Tape",
            filename = "Monsoon_Echoes_Tamil_LoFi.mp3",
            folder = "Hi-Res Sessions",
            kind = MediaKind.AUDIO,
            durationSec = 214,
            resumeSec = 0.0,
            sizeBytes = 9_800_000L,
            resolution = "320 kbps MP3",
            codec = "MP3",
            dateAdded = "2026-11-16",
            drawableResName = "img_audio_console",
            isPrivate = false,
            isFavorite = false,
            audioTracks = listOf("Tamil Stereo Master")
        ),
        MediaItem(
            id = "studio-velvet-horizon",
            title = "Velvet Horizon — Unplugged Strings",
            artist = "Aravind Ensemble",
            album = "Acoustic Chamber",
            filename = "Velvet_Horizon_Unplugged.opus",
            folder = "Hi-Res Sessions",
            kind = MediaKind.AUDIO,
            durationSec = 245,
            resumeSec = 0.0,
            sizeBytes = 18_400_000L,
            resolution = "48kHz Opus",
            codec = "OPUS",
            dateAdded = "2026-11-15",
            drawableResName = "img_audio_console",
            isPrivate = false,
            isFavorite = false,
            audioTracks = listOf("Hi-Res Opus")
        )
    )
}
