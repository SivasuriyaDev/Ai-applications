package com.mxstudio.player.data

import android.content.Context
import com.mxstudio.player.model.DspEngineState
import com.mxstudio.player.model.LiveTvChannel
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaPlaylist
import com.mxstudio.player.model.PlayerSettings
import com.mxstudio.player.model.RepeatMode
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class MovieProgressRecord(
    val movieId: String,
    val title: String,
    val posterUrl: String? = null,
    val releaseYear: String? = null,
    val isSeries: Boolean = false,
    val resumeSec: Double = 0.0,
    val durationSec: Int = 0,
    val progressPercent: Int = 0,
    val updatedAt: Long = 0L
)

@Serializable
data class PersistedAppState(
    val libraryItems: List<MediaItem> = emptyList(),
    val hiddenDemoIds: List<String> = emptyList(),
    val playlists: List<MediaPlaylist> = emptyList(),
    val queueIds: List<String> = emptyList(),
    val shuffleEnabled: Boolean = false,
    val repeatMode: RepeatMode = RepeatMode.OFF,
    val hiddenAudioIds: List<String> = emptyList(),
    val hiddenAudioFolders: List<String> = emptyList(),
    val hideShortAudio: Boolean = true,
    val settings: PlayerSettings = PlayerSettings(),
    val dspState: DspEngineState = DspEngineState(),
    val connectedTreeUri: String? = null,
    val lastPlayedId: String? = null,
    val lastVideoId: String? = null,
    val lastAudioId: String? = null,
    val liveTvFavoriteIds: List<String> = emptyList(),
    val liveTvRecentChannels: List<LiveTvChannel> = emptyList(),
    val liveTvPlaylistUrl: String = com.mxstudio.player.model.LiveTvPresets.MULTI_FHD_URL,
    val movieProgressMap: Map<String, MovieProgressRecord> = emptyMap(),
    val savedStreamUrls: List<String> = emptyList()
)

class LibraryPersistence(context: Context) {
    private val prefs = context.getApplicationContext()
        .getSharedPreferences("mx_studio_app_state_v1", Context.MODE_PRIVATE)

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        coerceInputValues = true
    }

    fun loadState(): PersistedAppState {
        val raw = prefs.getString("state_json", null)
        if (raw.isNullOrBlank()) {
            return PersistedAppState(libraryItems = DemoMedia.ITEMS)
        }
        return runCatching {
            val decoded = json.decodeFromString<PersistedAppState>(raw)
            val hiddenDemo = decoded.hiddenDemoIds.toSet()
            val merged = mergeDemoItems(decoded.libraryItems, hiddenDemo)
            decoded.copy(libraryItems = merged)
        }.getOrElse {
            PersistedAppState(libraryItems = DemoMedia.ITEMS)
        }
    }

    fun saveState(state: PersistedAppState) {
        runCatching {
            val encoded = json.encodeToString(state)
            prefs.edit().putString("state_json", encoded).apply()
        }
    }

    private fun mergeDemoItems(saved: List<MediaItem>, hiddenDemoIds: Set<String>): List<MediaItem> {
        val byId = saved.associateBy { it.id }.toMutableMap()
        val result = saved.toMutableList()
        for (demo in DemoMedia.ITEMS) {
            if (demo.id in hiddenDemoIds) continue
            val existing = byId[demo.id]
            if (existing == null) {
                result.add(demo)
            } else {
                val idx = result.indexOfFirst { it.id == demo.id }
                if (idx >= 0 && existing.drawableResName == null && demo.drawableResName != null) {
                    result[idx] = existing.copy(drawableResName = demo.drawableResName)
                }
            }
        }
        return result
    }
}
