package com.mxstudio.player.ui.screens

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
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.LiveTv
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SettingsInputAntenna
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.mxstudio.player.model.LiveTvChannel
import com.mxstudio.player.model.LiveTvPresets
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxEmerald
import com.mxstudio.player.ui.theme.MxRose
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary

private val TV_CATEGORIES = listOf("All", "Favorites", "Recent", "Entertainment", "Movies", "Music", "News", "Kids", "Sports", "Devotional")
private val TV_QUALITIES = listOf("All", "4K", "1080p", "720p")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveTvScreen(
    uiState: MxUiState,
    onPlayChannel: (LiveTvChannel) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onRefresh: (Boolean, String?) -> Unit
) {
    var searchQuery by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf("All") }
    var selectedQuality by remember { mutableStateOf("All") }
    var tamilOnly by remember { mutableStateOf(true) }
    var showSourceSheet by remember { mutableStateOf(false) }

    val favSet = remember(uiState.persisted.liveTvFavoriteIds) {
        uiState.persisted.liveTvFavoriteIds.toSet()
    }

    val filteredChannels = remember(
        uiState.liveTvChannels,
        uiState.persisted.liveTvRecentChannels,
        favSet,
        searchQuery,
        selectedCategory,
        selectedQuality,
        tamilOnly
    ) {
        val base = when (selectedCategory) {
            "Recent" -> uiState.persisted.liveTvRecentChannels
            "Favorites" -> uiState.liveTvChannels.filter { it.id in favSet }
            else -> uiState.liveTvChannels
        }
        val langFiltered = if (tamilOnly && selectedCategory !in listOf("Recent", "Favorites")) {
            val tamilMatches = base.filter { ch ->
                ch.language.contains("tamil", true) ||
                    ch.group.contains("tamil", true) ||
                    ch.name.contains("tamil", true) ||
                    ch.name.contains("sun ", true) ||
                    ch.name.contains("vijay", true) ||
                    ch.name.contains("ktv", true) ||
                    ch.name.contains("jaya", true)
            }
            tamilMatches.ifEmpty { base }
        } else base

        val q = searchQuery.trim().lowercase()
        langFiltered.filter { ch ->
            val matchCat = selectedCategory in listOf("All", "Recent", "Favorites") ||
                ch.group.contains(selectedCategory, true) ||
                ch.name.contains(selectedCategory, true)
            val matchQual = selectedQuality == "All" ||
                (ch.quality?.contains(selectedQuality, true) == true)
            val matchQuery = q.isEmpty() ||
                ch.name.lowercase().contains(q) ||
                ch.group.lowercase().contains(q) ||
                ch.sourceLabel.orEmpty().lowercase().contains(q)
            matchCat && matchQual && matchQuery
        }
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
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(color = MxRose, shape = CircleShape, modifier = Modifier.size(8.dp)) {}
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Live TV Studio",
                        color = MxTextPrimary,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold
                    )
                }
                Text(
                    text = "${filteredChannels.size} channels live · HLS / ClearKey DASH",
                    color = MxTextMuted,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            IconButton(
                onClick = { showSourceSheet = true },
                modifier = Modifier.testTag("livetv_sources_button")
            ) {
                Icon(Icons.Filled.SettingsInputAntenna, contentDescription = "Playlist sources", tint = MxCyan)
            }
            IconButton(
                onClick = { onRefresh(true, null) },
                modifier = Modifier.testTag("livetv_refresh_button")
            ) {
                Icon(Icons.Filled.Refresh, contentDescription = "Refresh channels", tint = MxAmber)
            }
        }

        if (uiState.liveTvLoading) {
            LinearProgressIndicator(
                color = MxAmber,
                trackColor = MxSurface2,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
            )
        }

        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            placeholder = { Text("Search TV channel, news, sports, cinema...") },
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
                .testTag("livetv_search_input")
        )

        // Language + Quality Filter Row
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            item {
                FilterChip(
                    selected = tamilOnly,
                    onClick = { tamilOnly = true },
                    label = { Text("Tamil") },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                        selectedLabelColor = MxAmber
                    )
                )
            }
            item {
                FilterChip(
                    selected = !tamilOnly,
                    onClick = { tamilOnly = false },
                    label = { Text("All India & Global") },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxCyan.copy(alpha = 0.2f),
                        selectedLabelColor = MxCyan
                    )
                )
            }
            items(TV_QUALITIES) { q ->
                FilterChip(
                    selected = selectedQuality == q,
                    onClick = { selectedQuality = q },
                    label = { Text(if (q == "All") "Any HD" else q) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxEmerald.copy(alpha = 0.18f),
                        selectedLabelColor = MxEmerald
                    )
                )
            }
        }

        // Category Tabs
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(TV_CATEGORIES) { cat ->
                FilterChip(
                    selected = selectedCategory == cat,
                    onClick = { selectedCategory = cat },
                    label = { Text(cat) },
                    colors = FilterChipDefaults.filterChipColors(
                        selectedContainerColor = MxAmber.copy(alpha = 0.22f),
                        selectedLabelColor = MxAmber
                    )
                )
            }
        }

        if (filteredChannels.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Filled.LiveTv, contentDescription = null, tint = MxTextMuted, modifier = Modifier.size(48.dp))
                    Spacer(Modifier.height(8.dp))
                    Text("No channels found for current filters", color = MxTextMuted)
                }
            }
        } else {
            LazyColumn(
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(filteredChannels, key = { it.id }) { ch ->
                    LiveTvChannelRow(
                        channel = ch,
                        isFavorite = ch.id in favSet,
                        onPlay = { onPlayChannel(ch) },
                        onToggleFavorite = { onToggleFavorite(ch.id) }
                    )
                }
            }
        }
    }

    if (showSourceSheet) {
        var customUrl by remember { mutableStateOf("") }
        ModalBottomSheet(
            onDismissRequest = { showSourceSheet = false },
            containerColor = MxSurface1
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp)
            ) {
                Text("IPTV Playlist Sources", color = MxTextPrimary, style = MaterialTheme.typography.titleMedium)
                LiveTvPresets.ALL.forEach { preset ->
                    val active = uiState.persisted.liveTvPlaylistUrl == preset.url
                    Surface(
                        color = if (active) MxAmber.copy(alpha = 0.16f) else MxSurface2,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, if (active) MxAmber else MxBorder),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                showSourceSheet = false
                                onRefresh(true, preset.url)
                            }
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Text(preset.label, color = if (active) MxAmber else MxTextPrimary, style = MaterialTheme.typography.titleSmall)
                            Text(preset.description, color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                OutlinedTextField(
                    value = customUrl,
                    onValueChange = { customUrl = it },
                    label = { Text("Custom M3U / JSON / GitHub URL") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = {
                        if (customUrl.isNotBlank()) {
                            showSourceSheet = false
                            onRefresh(true, customUrl.trim())
                        }
                    },
                    enabled = customUrl.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = MxCyan, contentColor = MxCanvas),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Load Custom Playlist")
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun LiveTvChannelRow(
    channel: LiveTvChannel,
    isFavorite: Boolean,
    onPlay: () -> Unit,
    onToggleFavorite: () -> Unit
) {
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onPlay)
            .testTag("livetv_channel_${channel.id}")
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(54.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MxSurface2),
                contentAlignment = Alignment.Center
            ) {
                if (!channel.logoUrl.isNullOrBlank()) {
                    AsyncImage(
                        model = channel.logoUrl,
                        contentDescription = channel.name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize().padding(6.dp)
                    )
                } else {
                    Icon(Icons.Filled.LiveTv, contentDescription = channel.name, tint = MxAmber)
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = channel.name,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(2.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(color = MxAmber.copy(alpha = 0.14f), shape = RoundedCornerShape(4.dp)) {
                        Text(
                            text = channel.quality ?: "HD",
                            color = MxAmber,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
                        )
                    }
                    Text(
                        text = listOfNotNull(channel.group, channel.sourceLabel).joinToString(" · "),
                        color = MxTextMuted,
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            IconButton(onClick = onToggleFavorite) {
                Icon(
                    imageVector = if (isFavorite) Icons.Filled.Star else Icons.Filled.StarBorder,
                    contentDescription = if (isFavorite) "Remove favorite" else "Add favorite",
                    tint = if (isFavorite) MxAmber else MxTextMuted
                )
            }
            IconButton(onClick = onPlay) {
                Icon(Icons.Filled.PlayArrow, contentDescription = "Watch ${channel.name}", tint = MxCyan)
            }
        }
    }
}
