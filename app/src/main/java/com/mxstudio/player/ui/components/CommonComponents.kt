package com.mxstudio.player.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Tv
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.mxstudio.player.R
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.model.ActiveTab
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.TranslationStrings
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary

@Composable
fun MediaThumbnail(
    drawableResName: String?,
    imageUrl: String?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    isAudio: Boolean = false
) {
    val resId = remember(drawableResName) {
        when (drawableResName) {
            "img_alpine_frame" -> R.drawable.img_alpine_frame
            "img_tokyo_rain" -> R.drawable.img_tokyo_rain
            "img_dune_horizon" -> R.drawable.img_dune_horizon
            "img_audio_console" -> R.drawable.img_audio_console
            else -> 0
        }
    }
    Box(
        modifier = modifier
            .background(
                Brush.linearGradient(
                    listOf(MxSurface2, Color(0xFF1A2030))
                )
            ),
        contentAlignment = Alignment.Center
    ) {
        when {
            resId != 0 -> {
                Image(
                    painter = painterResource(id = resId),
                    contentDescription = contentDescription,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
            !imageUrl.isNullOrBlank() -> {
                AsyncImage(
                    model = imageUrl,
                    contentDescription = contentDescription,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
            else -> {
                Icon(
                    imageVector = if (isAudio) Icons.Filled.MusicNote else Icons.Filled.Movie,
                    contentDescription = contentDescription,
                    tint = if (isAudio) MxCyan else MxAmber,
                    modifier = Modifier.size(28.dp)
                )
            }
        }
    }
}

private data class NavTabMeta(
    val tab: ActiveTab,
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
    val tag: String
)

private fun buildNavMeta(strings: TranslationStrings): List<NavTabMeta> = listOf(
    NavTabMeta(ActiveTab.FOLDERS, strings.navFolders, Icons.Filled.Folder, Icons.Outlined.Folder, "nav_folders"),
    NavTabMeta(ActiveTab.MUSIC, strings.navMusic, Icons.Filled.MusicNote, Icons.Outlined.MusicNote, "nav_music"),
    NavTabMeta(ActiveTab.LIVE_TV, strings.navLiveTv, Icons.Filled.Tv, Icons.Outlined.Tv, "nav_live_tv"),
    NavTabMeta(ActiveTab.MOVIES, strings.navMovies, Icons.Filled.Movie, Icons.Outlined.Movie, "nav_movies"),
    NavTabMeta(ActiveTab.VAULT, strings.navVault, Icons.Filled.Lock, Icons.Outlined.Lock, "nav_vault"),
    NavTabMeta(ActiveTab.SETTINGS, strings.navSettings, Icons.Filled.Settings, Icons.Outlined.Settings, "nav_settings")
)

@Composable
fun MxBottomBar(
    activeTab: ActiveTab,
    strings: TranslationStrings,
    onSelect: (ActiveTab) -> Unit
) {
    val items = remember(strings) { buildNavMeta(strings) }
    NavigationBar(
        containerColor = MxSurface1,
        contentColor = MxTextPrimary,
        tonalElevation = 0.dp
    ) {
        items.forEach { nav ->
            val selected = activeTab == nav.tab
            NavigationBarItem(
                selected = selected,
                onClick = { onSelect(nav.tab) },
                modifier = Modifier.testTag(nav.tag),
                icon = {
                    Icon(
                        imageVector = if (selected) nav.selectedIcon else nav.unselectedIcon,
                        contentDescription = nav.label
                    )
                },
                label = {
                    Text(
                        text = nav.label,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.labelSmall
                    )
                },
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = MxAmber,
                    selectedTextColor = MxAmber,
                    indicatorColor = MxAmber.copy(alpha = 0.16f),
                    unselectedIconColor = MxTextMuted,
                    unselectedTextColor = MxTextMuted
                )
            )
        }
    }
}

@Composable
fun MxNavigationRail(
    activeTab: ActiveTab,
    strings: TranslationStrings,
    onSelect: (ActiveTab) -> Unit
) {
    val items = remember(strings) { buildNavMeta(strings) }
    NavigationRail(
        containerColor = MxSurface1,
        contentColor = MxTextPrimary
    ) {
        Spacer(Modifier.height(12.dp))
        items.forEach { nav ->
            val selected = activeTab == nav.tab
            NavigationRailItem(
                selected = selected,
                onClick = { onSelect(nav.tab) },
                modifier = Modifier.testTag(nav.tag),
                icon = {
                    Icon(
                        imageVector = if (selected) nav.selectedIcon else nav.unselectedIcon,
                        contentDescription = nav.label
                    )
                },
                label = {
                    Text(
                        text = nav.label,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                colors = NavigationRailItemDefaults.colors(
                    selectedIconColor = MxAmber,
                    selectedTextColor = MxAmber,
                    indicatorColor = MxAmber.copy(alpha = 0.16f),
                    unselectedIconColor = MxTextMuted,
                    unselectedTextColor = MxTextMuted
                )
            )
        }
    }
}

@Composable
fun MiniPlayerBar(
    item: MediaItem,
    isPlaying: Boolean,
    positionMs: Long,
    durationMs: Long,
    onExpand: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onSkipNext: () -> Unit,
    onClose: () -> Unit
) {
    val progress = remember(positionMs, durationMs) {
        if (durationMs > 0L) (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f) else 0f
    }
    Surface(
        color = MxSurface2,
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onExpand)
            .testTag("mini_player_bar")
    ) {
        Column {
            LinearProgressIndicator(
                progress = { progress },
                color = if (item.kind == MediaKind.AUDIO) MxCyan else MxAmber,
                trackColor = Color.White.copy(alpha = 0.08f),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(2.dp)
            )
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp)
            ) {
                MediaThumbnail(
                    drawableResName = item.drawableResName,
                    imageUrl = item.thumbnailUrl,
                    contentDescription = item.title,
                    isAudio = item.kind == MediaKind.AUDIO,
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(10.dp))
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = item.title,
                        color = MxTextPrimary,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = item.artist ?: item.folder,
                        color = MxTextSecondary,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                IconButton(
                    onClick = onTogglePlayPause,
                    modifier = Modifier.testTag("mini_player_play_pause")
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                        contentDescription = if (isPlaying) "Pause" else "Play",
                        tint = MxTextPrimary
                    )
                }
                if (!item.isLiveStream) {
                    IconButton(
                        onClick = onSkipNext,
                        modifier = Modifier.testTag("mini_player_next")
                    ) {
                        Icon(Icons.Filled.SkipNext, contentDescription = "Next track", tint = MxTextSecondary)
                    }
                }
                IconButton(
                    onClick = onClose,
                    modifier = Modifier.testTag("mini_player_close")
                ) {
                    Icon(Icons.Filled.Close, contentDescription = "Close player", tint = MxTextMuted)
                }
            }
        }
    }
}

@Composable
fun StreamUrlDialog(
    recentUrls: List<String>,
    onDismiss: () -> Unit,
    onPlayStream: (String, String?) -> Unit
) {
    var url by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MxSurface1,
        title = { Text("Open Network Stream", color = MxTextPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Paste a direct MP4/MKV/M3U8/MPD link or YouTube URL.",
                    color = MxTextSecondary,
                    style = MaterialTheme.typography.bodySmall
                )
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it },
                    label = { Text("Stream URL (https://...)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("stream_url_input")
                )
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Optional Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                if (recentUrls.isNotEmpty()) {
                    Text("Recent Streams", color = MxTextMuted, style = MaterialTheme.typography.labelSmall)
                    recentUrls.take(3).forEach { prev ->
                        Surface(
                            color = MxSurface2,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { url = prev }
                        ) {
                            Text(
                                text = prev,
                                color = MxCyan,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { if (url.isNotBlank()) onPlayStream(url, title.takeIf { it.isNotBlank() }) },
                enabled = url.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas),
                modifier = Modifier.testTag("stream_url_play_btn")
            ) {
                Text("Play Stream")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = MxTextSecondary) }
        }
    )
}

@Composable
fun MediaInfoDialog(
    item: MediaItem,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MxSurface1,
        title = { Text("Media Details", color = MxTextPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoRow("Title", item.title)
                InfoRow("Filename", item.filename)
                InfoRow("Folder", item.folder)
                InfoRow("Type", item.kind.name)
                InfoRow("Codec", item.codec.ifBlank { "Auto" })
                InfoRow("Resolution", item.resolution.ifBlank { "Unknown" })
                InfoRow("Duration", SubtitleParser.formatDuration(item.durationSec))
                InfoRow("Size", SubtitleParser.formatFileSize(item.sizeBytes))
                if (!item.artist.isNullOrBlank()) InfoRow("Artist", item.artist)
                if (!item.album.isNullOrBlank()) InfoRow("Album", item.album)
                InfoRow("Subtitles", "${item.defaultSubtitles.size + item.subtitleTracks.size} track(s)")
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close", color = MxAmber) }
        }
    )
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.width(12.dp))
        Text(
            text = value,
            color = MxTextPrimary,
            style = MaterialTheme.typography.bodySmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun FileEditDialog(
    item: MediaItem,
    existingFolders: List<String>,
    onDismiss: () -> Unit,
    onSave: (MediaItem) -> Unit
) {
    var title by remember { mutableStateOf(item.title) }
    var folder by remember { mutableStateOf(item.folder) }
    var artist by remember { mutableStateOf(item.artist.orEmpty()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MxSurface1,
        title = { Text("Edit Media Info", color = MxTextPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = folder,
                    onValueChange = { folder = it },
                    label = { Text("Folder") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                if (item.kind == MediaKind.AUDIO) {
                    OutlinedTextField(
                        value = artist,
                        onValueChange = { artist = it },
                        label = { Text("Artist") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
                if (existingFolders.isNotEmpty()) {
                    Text("Quick Folder:", color = MxTextMuted, style = MaterialTheme.typography.labelSmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        existingFolders.take(3).forEach { f ->
                            Surface(
                                color = MxSurface2,
                                shape = CircleShape,
                                modifier = Modifier.clickable { folder = f }
                            ) {
                                Text(
                                    text = f,
                                    color = MxAmber,
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onSave(
                        item.copy(
                            title = title.trim().ifBlank { item.title },
                            folder = folder.trim().ifBlank { item.folder },
                            artist = artist.trim().takeIf { it.isNotBlank() }
                        )
                    )
                },
                colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = MxTextSecondary) }
        }
    )
}
