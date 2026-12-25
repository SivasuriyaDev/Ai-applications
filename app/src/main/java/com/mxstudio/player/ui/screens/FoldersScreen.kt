package com.mxstudio.player.ui.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.PlaylistAdd
import androidx.compose.material.icons.automirrored.filled.QueueMusic
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DriveFileMove
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SelectAll
import androidx.compose.material.icons.filled.ViewList
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mxstudio.player.data.LibraryStateUtils
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.model.FolderGroup
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.MediaPlaylist
import com.mxstudio.player.model.SortField
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.components.FileEditDialog
import com.mxstudio.player.ui.components.MediaInfoDialog
import com.mxstudio.player.ui.components.MediaThumbnail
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

private enum class LibraryFilterMode(val label: String) {
    FOLDERS("Folders"),
    ALL_VIDEOS("Videos"),
    PLAYLISTS("Playlists")
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FoldersScreen(
    uiState: MxUiState,
    onConnectSafTree: (Uri) -> Unit,
    onRescanSafTree: () -> Unit,
    onImportPickedUris: (List<Uri>) -> Unit,
    onOpenStreamDialog: () -> Unit,
    onOpenFolder: (String?) -> Unit,
    onSelectPlaylist: (String?) -> Unit,
    onPlayItem: (MediaItem, List<String>?) -> Unit,
    onAddToQueueNext: (MediaItem) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onUpdateItem: (MediaItem) -> Unit,
    onSetPrivate: (Set<String>, Boolean) -> Unit,
    onMoveItemsToFolder: (Set<String>, String) -> Unit,
    onDeleteItems: (Set<String>) -> Unit,
    onRenameFolder: (String, String) -> Unit,
    onDeleteFolder: (String) -> Unit,
    onCreatePlaylist: (String, List<String>) -> Unit,
    onAddToPlaylist: (String, Set<String>) -> Unit,
    onDeletePlaylist: (String) -> Unit
) {
    val strings = uiState.strings
    var searchQuery by remember { mutableStateOf("") }
    var filterMode by remember { mutableStateOf(LibraryFilterMode.FOLDERS) }
    var sortField by remember { mutableStateOf(SortField.DATE) }
    var sortAsc by remember { mutableStateOf(false) }
    var isGridView by remember { mutableStateOf(false) }
    var sortMenuOpen by remember { mutableStateOf(false) }

    var selectedIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var infoItem by remember { mutableStateOf<MediaItem?>(null) }
    var editItem by remember { mutableStateOf<MediaItem?>(null) }
    var renameFolderTarget by remember { mutableStateOf<String?>(null) }
    var showCreatePlaylistDialog by remember { mutableStateOf(false) }
    var moveTargetIds by remember { mutableStateOf<Set<String>?>(null) }
    var playlistAssignIds by remember { mutableStateOf<Set<String>?>(null) }

    val safTreeLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) onConnectSafTree(uri)
    }
    val docPickerLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) onImportPickedUris(uris)
    }
    val photoPickerLauncher = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        if (uris.isNotEmpty()) onImportPickedUris(uris)
    }

    val selectedFolder = uiState.selectedFolderName
    val selectedPlaylist = uiState.persisted.playlists.firstOrNull { it.id == uiState.selectedPlaylistId }

    if (selectedIds.isNotEmpty()) {
        BackHandler { selectedIds = emptySet() }
    } else if (selectedFolder != null) {
        BackHandler { onOpenFolder(null) }
    } else if (selectedPlaylist != null) {
        BackHandler { onSelectPlaylist(null) }
    }

    val folderGroups = remember(uiState.folders, searchQuery, sortField, sortAsc) {
        val q = searchQuery.trim().lowercase()
        val filtered = if (q.isEmpty()) uiState.folders else uiState.folders.filter { fg ->
            fg.name.lowercase().contains(q) || fg.items.any { it.title.lowercase().contains(q) }
        }
        when (sortField) {
            SortField.TITLE -> if (sortAsc) filtered.sortedBy { it.name.lowercase() } else filtered.sortedByDescending { it.name.lowercase() }
            SortField.SIZE -> if (sortAsc) filtered.sortedBy { it.totalSizeBytes } else filtered.sortedByDescending { it.totalSizeBytes }
            SortField.DURATION -> if (sortAsc) filtered.sortedBy { it.totalDurationSec } else filtered.sortedByDescending { it.totalDurationSec }
            SortField.DATE -> filtered
        }
    }

    val activeDetailItems = remember(selectedFolder, selectedPlaylist, uiState.publicItems, searchQuery, sortField, sortAsc, filterMode) {
        val base = when {
            selectedFolder != null -> uiState.publicItems.filter { it.folder == selectedFolder }
            selectedPlaylist != null -> {
                val map = uiState.publicItems.associateBy { it.id }
                selectedPlaylist.itemIds.mapNotNull { map[it] }
            }
            filterMode == LibraryFilterMode.ALL_VIDEOS -> uiState.publicItems.filter { it.kind == MediaKind.VIDEO }
            else -> emptyList()
        }
        val q = searchQuery.trim().lowercase()
        val searched = if (q.isEmpty()) base else base.filter {
            it.title.lowercase().contains(q) || it.filename.lowercase().contains(q) || it.codec.lowercase().contains(q)
        }
        LibraryStateUtils.sortMediaItems(searched, sortField, sortAsc)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MxCanvas)
    ) {
        // Header Bar
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp)
        ) {
            if (selectedFolder != null || selectedPlaylist != null) {
                IconButton(
                    onClick = {
                        selectedIds = emptySet()
                        if (selectedFolder != null) onOpenFolder(null) else onSelectPlaylist(null)
                    },
                    modifier = Modifier.testTag("folder_back_button")
                ) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MxTextPrimary)
                }
                Spacer(Modifier.width(4.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = selectedFolder ?: selectedPlaylist?.name.orEmpty(),
                        color = MxTextPrimary,
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = "${activeDetailItems.size} item(s)",
                        color = MxTextMuted,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
            } else {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = strings.mediaFoldersTitle,
                        color = MxAmber,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "${uiState.publicItems.size} files · ${uiState.folders.size} folders",
                        color = MxTextMuted,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
            }

            Box {
                IconButton(onClick = { sortMenuOpen = true }, modifier = Modifier.testTag("sort_button")) {
                    Icon(Icons.AutoMirrored.Filled.Sort, contentDescription = "Sort media", tint = MxTextSecondary)
                }
                DropdownMenu(
                    expanded = sortMenuOpen,
                    onDismissRequest = { sortMenuOpen = false },
                    containerColor = MxSurface2
                ) {
                    SortField.entries.forEach { field ->
                        DropdownMenuItem(
                            text = {
                                Text(
                                    "${field.label} ${if (sortField == field) (if (sortAsc) "↑" else "↓") else ""}",
                                    color = if (sortField == field) MxAmber else MxTextPrimary
                                )
                            },
                            onClick = {
                                if (sortField == field) sortAsc = !sortAsc else {
                                    sortField = field
                                    sortAsc = true
                                }
                                sortMenuOpen = false
                            }
                        )
                    }
                }
            }
            IconButton(
                onClick = { isGridView = !isGridView },
                modifier = Modifier.testTag("toggle_layout_button")
            ) {
                Icon(
                    imageVector = if (isGridView) Icons.Filled.ViewList else Icons.Filled.GridView,
                    contentDescription = "Toggle grid or list",
                    tint = MxTextSecondary
                )
            }
        }

        // Batch Multi-Select Toolbar
        if (selectedIds.isNotEmpty()) {
            Surface(
                color = MxSurface2,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, MxAmber.copy(alpha = 0.45f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = "${selectedIds.size} selected",
                        color = MxAmber,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(onClick = { selectedIds = activeDetailItems.map { it.id }.toSet() }) {
                        Icon(Icons.Filled.SelectAll, contentDescription = "Select all", tint = MxTextPrimary)
                    }
                    IconButton(onClick = { moveTargetIds = selectedIds }) {
                        Icon(Icons.Filled.DriveFileMove, contentDescription = "Move to folder", tint = MxCyan)
                    }
                    IconButton(onClick = {
                        onSetPrivate(selectedIds, true)
                        selectedIds = emptySet()
                    }) {
                        Icon(Icons.Filled.Lock, contentDescription = "Move to vault", tint = MxAmber)
                    }
                    IconButton(onClick = {
                        onDeleteItems(selectedIds)
                        selectedIds = emptySet()
                    }) {
                        Icon(Icons.Filled.Delete, contentDescription = "Delete selected", tint = MxRose)
                    }
                    IconButton(onClick = { selectedIds = emptySet() }) {
                        Icon(Icons.Filled.Close, contentDescription = "Clear selection", tint = MxTextMuted)
                    }
                }
            }
        }

        // Search Input
        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            placeholder = { Text(strings.searchPlaceholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, tint = MxTextMuted) },
            trailingIcon = {
                if (searchQuery.isNotEmpty()) {
                    IconButton(onClick = { searchQuery = "" }) {
                        Icon(Icons.Filled.Close, contentDescription = "Clear search", tint = MxTextMuted)
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 4.dp)
                .testTag("folders_search_input")
        )

        // Quick Action & Filter Row when on Top Level
        if (selectedFolder == null && selectedPlaylist == null) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(LibraryFilterMode.entries) { mode ->
                    FilterChip(
                        selected = filterMode == mode,
                        onClick = { filterMode = mode },
                        label = { Text(mode.label) },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                            selectedLabelColor = MxAmber
                        )
                    )
                }
                item {
                    OutlinedButton(
                        onClick = { safTreeLauncher.launch(null) },
                        shape = CircleShape,
                        border = BorderStroke(1.dp, MxCyan.copy(alpha = 0.4f)),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.testTag("scan_folder_button")
                    ) {
                        Icon(Icons.Filled.CreateNewFolder, contentDescription = null, tint = MxCyan, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(strings.scanFolderCta, color = MxCyan, style = MaterialTheme.typography.labelMedium)
                    }
                }
                item {
                    OutlinedButton(
                        onClick = { docPickerLauncher.launch(arrayOf("video/*", "audio/*")) },
                        shape = CircleShape,
                        border = BorderStroke(1.dp, MxBorder),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.testTag("pick_media_button")
                    ) {
                        Icon(Icons.Filled.FolderOpen, contentDescription = null, tint = MxTextPrimary, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(strings.openFileBtn, color = MxTextPrimary, style = MaterialTheme.typography.labelMedium)
                    }
                }
                item {
                    OutlinedButton(
                        onClick = {
                            photoPickerLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly))
                        },
                        shape = CircleShape,
                        border = BorderStroke(1.dp, MxBorder),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.testTag("photo_picker_button")
                    ) {
                        Icon(Icons.Filled.PhotoLibrary, contentDescription = null, tint = MxEmerald, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Gallery", color = MxEmerald, style = MaterialTheme.typography.labelMedium)
                    }
                }
                item {
                    OutlinedButton(
                        onClick = onOpenStreamDialog,
                        shape = CircleShape,
                        border = BorderStroke(1.dp, MxAmber.copy(alpha = 0.4f)),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.testTag("stream_url_button")
                    ) {
                        Icon(Icons.Filled.Link, contentDescription = null, tint = MxAmber, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(strings.streamUrlBtn, color = MxAmber, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }

        if (uiState.scanningStorage) {
            LinearProgressIndicator(
                color = MxCyan,
                trackColor = MxSurface2,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            )
            uiState.scanStatusText?.let {
                Text(
                    text = it,
                    color = MxCyan,
                    style = MaterialTheme.typography.labelSmall,
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
            }
        }

        // Main Body
        when {
            selectedFolder != null || selectedPlaylist != null || filterMode == LibraryFilterMode.ALL_VIDEOS -> {
                if (activeDetailItems.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("No media items match this view", color = MxTextMuted)
                    }
                } else if (isGridView) {
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(164.dp),
                        contentPadding = PaddingValues(16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.fillMaxSize()
                    ) {
                        items(activeDetailItems, key = { it.id }) { item ->
                            MediaGridCard(
                                item = item,
                                selected = item.id in selectedIds,
                                onClick = {
                                    if (selectedIds.isNotEmpty()) {
                                        selectedIds = if (item.id in selectedIds) selectedIds - item.id else selectedIds + item.id
                                    } else {
                                        onPlayItem(item, activeDetailItems.map { it.id })
                                    }
                                },
                                onLongClick = {
                                    selectedIds = if (item.id in selectedIds) selectedIds - item.id else selectedIds + item.id
                                },
                                onMoreClick = { infoItem = item }
                            )
                        }
                    }
                } else {
                    LazyColumn(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxSize()
                    ) {
                        items(activeDetailItems, key = { it.id }) { item ->
                            MediaListRow(
                                item = item,
                                selected = item.id in selectedIds,
                                onClick = {
                                    if (selectedIds.isNotEmpty()) {
                                        selectedIds = if (item.id in selectedIds) selectedIds - item.id else selectedIds + item.id
                                    } else {
                                        onPlayItem(item, activeDetailItems.map { it.id })
                                    }
                                },
                                onLongClick = {
                                    selectedIds = if (item.id in selectedIds) selectedIds - item.id else selectedIds + item.id
                                },
                                onQueueNext = { onAddToQueueNext(item) },
                                onToggleFavorite = { onToggleFavorite(item.id) },
                                onShowInfo = { infoItem = item },
                                onEdit = { editItem = item },
                                onMoveToPlaylist = { playlistAssignIds = setOf(item.id) },
                                onMoveToVault = { onSetPrivate(setOf(item.id), true) },
                                onDelete = { onDeleteItems(setOf(item.id)) }
                            )
                        }
                    }
                }
            }

            filterMode == LibraryFilterMode.PLAYLISTS -> {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    item {
                        Button(
                            onClick = { showCreatePlaylistDialog = true },
                            colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas),
                            modifier = Modifier.fillMaxWidth().testTag("create_playlist_btn")
                        ) {
                            Icon(Icons.Filled.Add, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("Create New Playlist")
                        }
                    }
                    if (uiState.persisted.playlists.isEmpty()) {
                        item {
                            Box(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 32.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("No playlists yet. Create one or add items from any folder.", color = MxTextMuted)
                            }
                        }
                    } else {
                        items(uiState.persisted.playlists, key = { it.id }) { pl ->
                            PlaylistRowCard(
                                playlist = pl,
                                onOpen = { onSelectPlaylist(pl.id) },
                                onDelete = { onDeletePlaylist(pl.id) }
                            )
                        }
                    }
                }
            }

            else -> {
                LazyColumn(
                    contentPadding = PaddingValues(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    // Connected Storage Card
                    if (uiState.persisted.connectedTreeUri == null) {
                        item {
                            Surface(
                                color = MxSurface1,
                                shape = RoundedCornerShape(16.dp),
                                border = BorderStroke(1.dp, MxCyan.copy(alpha = 0.25f)),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp)
                            ) {
                                Column(modifier = Modifier.padding(14.dp)) {
                                    Text(strings.storageBannerTitle, color = MxTextPrimary, style = MaterialTheme.typography.titleSmall)
                                    Spacer(Modifier.height(4.dp))
                                    Text(strings.storageBannerDesc, color = MxTextSecondary, style = MaterialTheme.typography.bodySmall)
                                    Spacer(Modifier.height(10.dp))
                                    Button(
                                        onClick = { safTreeLauncher.launch(null) },
                                        colors = ButtonDefaults.buttonColors(containerColor = MxCyan, contentColor = MxCanvas)
                                    ) {
                                        Icon(Icons.Filled.FolderOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                                        Spacer(Modifier.width(8.dp))
                                        Text(strings.connectStorageBtn)
                                    }
                                }
                            }
                        }
                    } else {
                        item {
                            Surface(
                                color = MxSurface1,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, MxBorder),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                ) {
                                    Icon(Icons.Filled.Folder, contentDescription = null, tint = MxEmerald, modifier = Modifier.size(20.dp))
                                    Spacer(Modifier.width(10.dp))
                                    Text(
                                        "Storage Connected",
                                        color = MxTextPrimary,
                                        style = MaterialTheme.typography.bodySmall,
                                        modifier = Modifier.weight(1f)
                                    )
                                    TextButton(onClick = onRescanSafTree) {
                                        Icon(Icons.Filled.Refresh, contentDescription = null, tint = MxCyan, modifier = Modifier.size(16.dp))
                                        Spacer(Modifier.width(4.dp))
                                        Text("Re-Scan", color = MxCyan)
                                    }
                                }
                            }
                        }
                    }

                    // Continue Watching Row
                    if (uiState.continueWatching.isNotEmpty()) {
                        item {
                            Column {
                                Text(
                                    text = strings.continueWatching,
                                    color = MxTextPrimary,
                                    style = MaterialTheme.typography.titleMedium,
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                                )
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 16.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                                ) {
                                    items(uiState.continueWatching, key = { it.id }) { cw ->
                                        ContinueWatchingCard(
                                            item = cw,
                                            onClick = { onPlayItem(cw, null) }
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Folders List
                    items(folderGroups, key = { it.name }) { fg ->
                        FolderCardRow(
                            group = fg,
                            onClick = { onOpenFolder(fg.name) },
                            onRename = { renameFolderTarget = fg.name },
                            onDelete = { onDeleteFolder(fg.name) }
                        )
                    }
                }
            }
        }
    }

    // Dialogs
    infoItem?.let { item ->
        MediaInfoDialog(item = item, onDismiss = { infoItem = null })
    }
    editItem?.let { item ->
        FileEditDialog(
            item = item,
            existingFolders = uiState.folders.map { it.name },
            onDismiss = { editItem = null },
            onSave = { updated ->
                onUpdateItem(updated)
                editItem = null
            }
        )
    }
    renameFolderTarget?.let { oldName ->
        var nextName by remember(oldName) { mutableStateOf(oldName) }
        AlertDialog(
            onDismissRequest = { renameFolderTarget = null },
            containerColor = MxSurface1,
            title = { Text("Rename Folder", color = MxTextPrimary) },
            text = {
                OutlinedTextField(
                    value = nextName,
                    onValueChange = { nextName = it },
                    label = { Text("Folder Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        onRenameFolder(oldName, nextName)
                        renameFolderTarget = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
                ) { Text("Rename") }
            },
            dismissButton = {
                TextButton(onClick = { renameFolderTarget = null }) { Text("Cancel", color = MxTextSecondary) }
            }
        )
    }
    if (showCreatePlaylistDialog) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCreatePlaylistDialog = false },
            containerColor = MxSurface1,
            title = { Text("Create Playlist", color = MxTextPrimary) },
            text = {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Playlist Name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (name.isNotBlank()) {
                            onCreatePlaylist(name, emptyList())
                            showCreatePlaylistDialog = false
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
                ) { Text("Create") }
            },
            dismissButton = {
                TextButton(onClick = { showCreatePlaylistDialog = false }) { Text("Cancel", color = MxTextSecondary) }
            }
        )
    }
    moveTargetIds?.let { ids ->
        var destFolder by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { moveTargetIds = null },
            containerColor = MxSurface1,
            title = { Text("Move ${ids.size} Item(s) to Folder", color = MxTextPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = destFolder,
                        onValueChange = { destFolder = it },
                        label = { Text("Target Folder Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    uiState.folders.take(4).forEach { fg ->
                        Surface(
                            color = MxSurface2,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.fillMaxWidth().clickable { destFolder = fg.name }
                        ) {
                            Text(fg.name, color = MxCyan, modifier = Modifier.padding(10.dp))
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (destFolder.isNotBlank()) {
                            onMoveItemsToFolder(ids, destFolder)
                            selectedIds = emptySet()
                            moveTargetIds = null
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas)
                ) { Text("Move") }
            },
            dismissButton = {
                TextButton(onClick = { moveTargetIds = null }) { Text("Cancel", color = MxTextSecondary) }
            }
        )
    }
    playlistAssignIds?.let { ids ->
        AlertDialog(
            onDismissRequest = { playlistAssignIds = null },
            containerColor = MxSurface1,
            title = { Text("Add to Playlist", color = MxTextPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (uiState.persisted.playlists.isEmpty()) {
                        Text("No playlists created yet.", color = MxTextMuted)
                    } else {
                        uiState.persisted.playlists.forEach { pl ->
                            Surface(
                                color = MxSurface2,
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth().clickable {
                                    onAddToPlaylist(pl.id, ids)
                                    playlistAssignIds = null
                                }
                            ) {
                                Text(pl.name, color = MxTextPrimary, modifier = Modifier.padding(12.dp))
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    playlistAssignIds = null
                    showCreatePlaylistDialog = true
                }) { Text("+ New Playlist", color = MxAmber) }
            },
            dismissButton = {
                TextButton(onClick = { playlistAssignIds = null }) { Text("Close", color = MxTextSecondary) }
            }
        )
    }
}

@Composable
private fun ContinueWatchingCard(item: MediaItem, onClick: () -> Unit) {
    val pct = LibraryStateUtils.computeResumePercent(item.resumeSec, item.durationSec)
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .width(196.dp)
            .clickable(onClick = onClick)
            .testTag("continue_watching_${item.id}")
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(104.dp)
            ) {
                MediaThumbnail(
                    drawableResName = item.drawableResName,
                    imageUrl = item.thumbnailUrl,
                    contentDescription = item.title,
                    isAudio = item.kind == MediaKind.AUDIO,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.65f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MxAmber)
                }
                LinearProgressIndicator(
                    progress = { (pct / 100f).coerceIn(0f, 1f) },
                    color = MxAmber,
                    trackColor = Color.White.copy(alpha = 0.25f),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(3.dp)
                )
            }
            Column(modifier = Modifier.padding(10.dp)) {
                Text(
                    text = item.title,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${SubtitleParser.formatDuration(item.resumeSec.toInt())} / ${SubtitleParser.formatDuration(item.durationSec)}",
                    color = MxTextMuted,
                    style = MaterialTheme.typography.labelSmall
                )
            }
        }
    }
}

@Composable
private fun FolderCardRow(
    group: FolderGroup,
    onClick: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit
) {
    var menuOpen by remember { mutableStateOf(false) }
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .clickable(onClick = onClick)
            .testTag("folder_card_${group.name}")
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(12.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(12.dp)),
                contentAlignment = Alignment.Center
            ) {
                MediaThumbnail(
                    drawableResName = group.previewDrawableResName,
                    imageUrl = group.previewThumbnailUrl,
                    contentDescription = group.name,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black.copy(alpha = 0.35f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Filled.Folder, contentDescription = null, tint = MxAmber)
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = group.name,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(2.dp))
                val breakdown = buildList {
                    if (group.videoCount > 0) add("${group.videoCount} video${if (group.videoCount == 1) "" else "s"}")
                    if (group.audioCount > 0) add("${group.audioCount} audio")
                    add(SubtitleParser.formatFileSize(group.totalSizeBytes))
                }.joinToString(" · ")
                Text(breakdown, color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
            }
            Box {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(Icons.Filled.MoreVert, contentDescription = "Folder options", tint = MxTextSecondary)
                }
                DropdownMenu(
                    expanded = menuOpen,
                    onDismissRequest = { menuOpen = false },
                    containerColor = MxSurface2
                ) {
                    DropdownMenuItem(
                        text = { Text("Rename Folder", color = MxTextPrimary) },
                        leadingIcon = { Icon(Icons.Filled.Edit, contentDescription = null, tint = MxCyan) },
                        onClick = { menuOpen = false; onRename() }
                    )
                    DropdownMenuItem(
                        text = { Text("Delete Folder", color = MxRose) },
                        leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = MxRose) },
                        onClick = { menuOpen = false; onDelete() }
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MediaListRow(
    item: MediaItem,
    selected: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    onQueueNext: () -> Unit,
    onToggleFavorite: () -> Unit,
    onShowInfo: () -> Unit,
    onEdit: () -> Unit,
    onMoveToPlaylist: () -> Unit,
    onMoveToVault: () -> Unit,
    onDelete: () -> Unit
) {
    var menuOpen by remember { mutableStateOf(false) }
    val pct = LibraryStateUtils.computeResumePercent(item.resumeSec, item.durationSec)

    Surface(
        color = if (selected) MxAmber.copy(alpha = 0.14f) else MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, if (selected) MxAmber else MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .testTag("media_row_${item.id}")
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(10.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(width = 88.dp, height = 56.dp)
                    .clip(RoundedCornerShape(10.dp))
            ) {
                MediaThumbnail(
                    drawableResName = item.drawableResName,
                    imageUrl = item.thumbnailUrl,
                    contentDescription = item.title,
                    isAudio = item.kind == MediaKind.AUDIO,
                    modifier = Modifier.fillMaxSize()
                )
                if (selected) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(MxAmber.copy(alpha = 0.5f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Filled.CheckCircle, contentDescription = "Selected", tint = MxCanvas)
                    }
                }
                if (pct > 0) {
                    LinearProgressIndicator(
                        progress = { (pct / 100f).coerceIn(0f, 1f) },
                        color = MxAmber,
                        trackColor = Color.Black.copy(alpha = 0.4f),
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .height(3.dp)
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = item.title,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = listOfNotNull(
                        item.codec.takeIf { it.isNotBlank() },
                        item.resolution.takeIf { it.isNotBlank() },
                        SubtitleParser.formatDuration(item.durationSec).takeIf { item.durationSec > 0 }
                    ).joinToString(" · "),
                    color = MxTextMuted,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            IconButton(onClick = onToggleFavorite) {
                Icon(
                    imageVector = if (item.isFavorite) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                    contentDescription = "Favorite",
                    tint = if (item.isFavorite) MxRose else MxTextMuted
                )
            }
            Box {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(Icons.Filled.MoreVert, contentDescription = "Media options", tint = MxTextSecondary)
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
                        text = { Text("Add to Playlist", color = MxTextPrimary) },
                        leadingIcon = { Icon(Icons.AutoMirrored.Filled.PlaylistAdd, contentDescription = null, tint = MxAmber) },
                        onClick = { menuOpen = false; onMoveToPlaylist() }
                    )
                    DropdownMenuItem(
                        text = { Text("Edit Info", color = MxTextPrimary) },
                        leadingIcon = { Icon(Icons.Filled.Edit, contentDescription = null, tint = MxTextPrimary) },
                        onClick = { menuOpen = false; onEdit() }
                    )
                    DropdownMenuItem(
                        text = { Text("Media Details", color = MxTextPrimary) },
                        leadingIcon = { Icon(Icons.Filled.Info, contentDescription = null, tint = MxTextPrimary) },
                        onClick = { menuOpen = false; onShowInfo() }
                    )
                    DropdownMenuItem(
                        text = { Text("Move to Vault", color = MxAmber) },
                        leadingIcon = { Icon(Icons.Filled.Lock, contentDescription = null, tint = MxAmber) },
                        onClick = { menuOpen = false; onMoveToVault() }
                    )
                    DropdownMenuItem(
                        text = { Text("Remove", color = MxRose) },
                        leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = MxRose) },
                        onClick = { menuOpen = false; onDelete() }
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MediaGridCard(
    item: MediaItem,
    selected: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit,
    onMoreClick: () -> Unit
) {
    Surface(
        color = if (selected) MxAmber.copy(alpha = 0.14f) else MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, if (selected) MxAmber else MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 10f)
            ) {
                MediaThumbnail(
                    drawableResName = item.drawableResName,
                    imageUrl = item.thumbnailUrl,
                    contentDescription = item.title,
                    isAudio = item.kind == MediaKind.AUDIO,
                    modifier = Modifier.fillMaxSize()
                )
                IconButton(
                    onClick = onMoreClick,
                    modifier = Modifier.align(Alignment.TopEnd)
                ) {
                    Icon(Icons.Filled.Info, contentDescription = "Info", tint = Color.White)
                }
            }
            Column(modifier = Modifier.padding(10.dp)) {
                Text(
                    text = item.title,
                    color = MxTextPrimary,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${item.codec} · ${SubtitleParser.formatDuration(item.durationSec)}",
                    color = MxTextMuted,
                    style = MaterialTheme.typography.labelSmall
                )
            }
        }
    }
}

@Composable
private fun PlaylistRowCard(
    playlist: MediaPlaylist,
    onOpen: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, MxBorder),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onOpen)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(12.dp)
        ) {
            Icon(Icons.AutoMirrored.Filled.QueueMusic, contentDescription = null, tint = MxAmber)
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(playlist.name, color = MxTextPrimary, style = MaterialTheme.typography.titleSmall)
                Text("${playlist.itemIds.size} item(s)", color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
            }
            IconButton(onClick = onDelete) {
                Icon(Icons.Filled.Delete, contentDescription = "Delete playlist", tint = MxRose)
            }
        }
    }
}
