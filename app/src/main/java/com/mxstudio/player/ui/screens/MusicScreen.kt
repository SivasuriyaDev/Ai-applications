package com.mxstudio.player.ui.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Equalizer
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mxstudio.player.data.LibraryStateUtils
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.components.MediaThumbnail
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary

private enum class MusicTabMode(val label: String) {
    TRACKS("Tracks"),
    FOLDERS("Folders")
}

@Composable
fun MusicScreen(
    uiState: MxUiState,
    onPlayTrack: (MediaItem, List<String>) -> Unit,
    onResumeLastSong: () -> Unit,
    onAddToQueueNext: (MediaItem) -> Unit,
    onImportAudioUris: (List<Uri>) -> Unit,
    onToggleHideShortAudio: () -> Unit,
    onToggleHideTrack: (String) -> Unit,
    onToggleHideFolder: (String) -> Unit,
    onOpenAudioStudio: () -> Unit
) {
    val strings = uiState.strings
    var tabMode by remember { mutableStateOf(MusicTabMode.TRACKS) }
    var searchQuery by remember { mutableStateOf("") }
    var showHiddenDrawer by remember { mutableStateOf(false) }
    var selectedMusicFolder by remember { mutableStateOf<String?>(null) }

    if (selectedMusicFolder != null) {
        BackHandler { selectedMusicFolder = null }
    } else if (showHiddenDrawer) {
        BackHandler { showHiddenDrawer = false }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) onImportAudioUris(uris)
    }

    val (filteredTracks, hiddenCount) = remember(
        uiState.persisted.libraryItems,
        uiState.persisted.hiddenAudioIds,
        uiState.persisted.hiddenAudioFolders,
        uiState.persisted.hideShortAudio,
        showHiddenDrawer
    ) {
        LibraryStateUtils.filterMusicItems(
            items = uiState.persisted.libraryItems,
            hiddenAudioIds = uiState.persisted.hiddenAudioIds.toSet(),
            hiddenAudioFolders = uiState.persisted.hiddenAudioFolders.toSet(),
            hideShortAudio = uiState.persisted.hideShortAudio,
            showHiddenOnly = showHiddenDrawer
        )
    }

    val visibleTracks = remember(filteredTracks, selectedMusicFolder, searchQuery) {
        val foldered = if (selectedMusicFolder != null) {
            filteredTracks.filter { it.folder == selectedMusicFolder }
        } else filteredTracks
        val q = searchQuery.trim().lowercase()
        if (q.isEmpty()) foldered else foldered.filter {
            it.title.lowercase().contains(q) ||
                it.artist.orEmpty().lowercase().contains(q) ||
                it.codec.lowercase().contains(q)
        }
    }

    val audioFolders = remember(filteredTracks) {
        LibraryStateUtils.groupMediaByFolder(filteredTracks)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MxCanvas)
    ) {
        // Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp)
        ) {
            if (selectedMusicFolder != null) {
                IconButton(onClick = { selectedMusicFolder = null }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MxTextPrimary)
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = selectedMusicFolder ?: strings.localMusicTitle,
                    color = MxCyan,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${visibleTracks.size} lossless / hi-fi tracks",
                    color = MxTextMuted,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            IconButton(
                onClick = onOpenAudioStudio,
                modifier = Modifier.testTag("music_open_dsp_button")
            ) {
                Icon(Icons.Filled.Equalizer, contentDescription = "Audio DSP Studio", tint = MxCyan)
            }
            IconButton(
                onClick = { audioPickerLauncher.launch(arrayOf("audio/*")) },
                modifier = Modifier.testTag("music_pick_audio_button")
            ) {
                Icon(Icons.Filled.FolderOpen, contentDescription = "Import audio", tint = MxAmber)
            }
        }

        // Resume & DSP Hero Banner
        if (selectedMusicFolder == null && !showHiddenDrawer) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MxCyan.copy(alpha = 0.25f)),
                color = MxSurface1,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .background(Brush.horizontalGradient(listOf(MxCyan.copy(alpha = 0.14f), MxSurface1)))
                        .padding(14.dp)
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Master Audio Stage", color = MxTextPrimary, style = MaterialTheme.typography.titleSmall)
                        Text(
                            "10-Band EQ · Bass Harmonics · Tube Amp · Spatial",
                            color = MxTextSecondary,
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Button(
                        onClick = onResumeLastSong,
                        colors = ButtonDefaults.buttonColors(containerColor = MxCyan, contentColor = MxCanvas),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.testTag("music_resume_song_btn")
                    ) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Resume")
                    }
                }
            }
        }

        // Search
        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            placeholder = { Text("Search song, artist, FLAC/MP3/Opus...") },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, tint = MxTextMuted) },
            trailingIcon = {
                if (searchQuery.isNotEmpty()) {
                    IconButton(onClick = { searchQuery = "" }) {
                        Icon(Icons.Filled.Close, contentDescription = "Clear", tint = MxTextMuted)
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp)
                .testTag("music_search_input")
        )

        // Filter Chips
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(MusicTabMode.entries) { mode ->
                FilterChip(
                    selected = !showHiddenDrawer && tabMode == mode,
                    onClick = {
                        showHiddenDrawer = false
                        selectedMusicFolder = null
                        tabMode = mode
                    },
                    label = { Text(mode.label) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxCyan.copy(alpha = 0.2f),
                        selectedLabelColor = MxCyan
                    )
                )
            }
            item {
                FilterChip(
                    selected = uiState.persisted.hideShortAudio,
                    onClick = onToggleHideShortAudio,
                    label = { Text("Hide Short (<30s)") },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxAmber.copy(alpha = 0.18f),
                        selectedLabelColor = MxAmber
                    )
                )
            }
            if (hiddenCount > 0 || showHiddenDrawer) {
                item {
                    OutlinedButton(
                        onClick = { showHiddenDrawer = !showHiddenDrawer },
                        shape = CircleShape,
                        border = BorderStroke(1.dp, if (showHiddenDrawer) MxAmber else MxBorder),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Icon(
                            imageVector = if (showHiddenDrawer) Icons.Filled.Visibility else Icons.Filled.VisibilityOff,
                            contentDescription = null,
                            tint = MxAmber,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Hidden ($hiddenCount)", color = MxAmber, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }

        // Content List
        if (!showHiddenDrawer && tabMode == MusicTabMode.FOLDERS && selectedMusicFolder == null) {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(audioFolders, key = { it.name }) { fg ->
                    Surface(
                        color = MxSurface1,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, MxBorder),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { selectedMusicFolder = fg.name }
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(12.dp)
                        ) {
                            Icon(Icons.Filled.Folder, contentDescription = null, tint = MxCyan, modifier = Modifier.size(32.dp))
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(fg.name, color = MxTextPrimary, style = MaterialTheme.typography.titleSmall)
                                Text(
                                    "${fg.audioCount} tracks · ${SubtitleParser.formatDuration(fg.totalDurationSec)}",
                                    color = MxTextMuted,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            }
                            IconButton(onClick = { onToggleHideFolder(fg.name) }) {
                                Icon(Icons.Filled.VisibilityOff, contentDescription = "Hide folder", tint = MxTextMuted)
                            }
                        }
                    }
                }
            }
        } else if (visibleTracks.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    if (showHiddenDrawer) "No hidden audio clips" else "No audio tracks match your filter",
                    color = MxTextMuted
                )
            }
        } else {
            val queueIds = remember(visibleTracks) { visibleTracks.map { it.id } }
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(visibleTracks, key = { it.id }) { track ->
                    AudioTrackRow(
                        track = track,
                        isHiddenView = showHiddenDrawer,
                        onPlay = { onPlayTrack(track, queueIds) },
                        onQueueNext = { onAddToQueueNext(track) },
                        onToggleHide = { onToggleHideTrack(track.id) }
                    )
                }
            }
        }
    }
}

@Composable
private fun AudioTrackRow(
    track: MediaItem,
    isHiddenView: Boolean,
    onPlay: () -> Unit,
    onQueueNext: () -> Unit,
    onToggleHide: () -> Unit
) {
    var menuOpen by remember { mutableStateOf(false) }
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onPlay)
            .testTag("music_track_${track.id}")
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(10.dp)
        ) {
            MediaThumbnail(
                drawableResName = track.drawableResName,
                imageUrl = track.thumbnailUrl,
                contentDescription = track.title,
                isAudio = true,
                modifier = Modifier
                    .size(52.dp)
                    .clip(RoundedCornerShape(10.dp))
            )
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = track.title,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = listOfNotNull(
                        track.artist?.takeIf { it.isNotBlank() },
                        track.codec.takeIf { it.isNotBlank() },
                        SubtitleParser.formatDuration(track.durationSec)
                    ).joinToString(" · "),
                    color = MxTextMuted,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Surface(
                color = MxCyan.copy(alpha = 0.14f),
                shape = RoundedCornerShape(6.dp)
            ) {
                Text(
                    text = track.codec.ifBlank { "AUDIO" },
                    color = MxCyan,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp)
                )
            }
            Box {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(Icons.Filled.MoreVert, contentDescription = "Track options", tint = MxTextSecondary)
                }
                DropdownMenu(
                    expanded = menuOpen,
                    onDismissRequest = { menuOpen = false },
                    containerColor = MxSurface2
                ) {
                    DropdownMenuItem(
                        text = { Text("Add to Up Next", color = MxTextPrimary) },
                        leadingIcon = { Icon(Icons.AutoMirrored.Filled.QueueMusic, contentDescription = null, tint = MxCyan) },
                        onClick = { menuOpen = false; onQueueNext() }
                    )
                    DropdownMenuItem(
                        text = { Text(if (isHiddenView) "Unhide Track" else "Hide from Music", color = MxAmber) },
                        leadingIcon = {
                            Icon(
                                imageVector = if (isHiddenView) Icons.Filled.Visibility else Icons.Filled.VisibilityOff,
                                contentDescription = null,
                                tint = MxAmber
                            )
                        },
                        onClick = { menuOpen = false; onToggleHide() }
                    )
                }
            }
        }
    }
}
