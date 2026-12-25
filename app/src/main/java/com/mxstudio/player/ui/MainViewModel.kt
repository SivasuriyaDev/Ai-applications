package com.mxstudio.player.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.mxstudio.player.data.LibraryPersistence
import com.mxstudio.player.data.LibraryStateUtils
import com.mxstudio.player.data.MovieProgressRecord
import com.mxstudio.player.data.PersistedAppState
import com.mxstudio.player.data.SafMediaScanner
import com.mxstudio.player.data.SubtitleParser
import com.mxstudio.player.data.VaultLockoutState
import com.mxstudio.player.data.VaultSecurity
import com.mxstudio.player.model.ActiveTab
import com.mxstudio.player.model.AppLanguage
import com.mxstudio.player.model.ConnectionDiagnosticResult
import com.mxstudio.player.model.ConnectivityLogEntry
import com.mxstudio.player.model.ConnectivitySettings
import com.mxstudio.player.model.DecoderMode
import com.mxstudio.player.model.DnsProtocol
import com.mxstudio.player.model.DnsProviderHealth
import com.mxstudio.player.model.DspEngineState
import com.mxstudio.player.model.FolderGroup
import com.mxstudio.player.model.LiveTvChannel
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.MediaPlaylist
import com.mxstudio.player.model.MirrorStatusItem
import com.mxstudio.player.model.MovieCatalogItem
import com.mxstudio.player.model.MovieStreamOption
import com.mxstudio.player.model.MovieTrailerItem
import com.mxstudio.player.model.PlayerLaunchRequest
import com.mxstudio.player.model.PlayerSettings
import com.mxstudio.player.model.RepeatMode
import com.mxstudio.player.model.ScraperConfigPayload
import com.mxstudio.player.model.SeriesEpisodeOption
import com.mxstudio.player.model.SortField
import com.mxstudio.player.model.SubtitleTrack
import com.mxstudio.player.model.TestSignalType
import com.mxstudio.player.model.TranslationStrings
import com.mxstudio.player.model.Translations
import com.mxstudio.player.model.WebsiteHealthRecord
import com.mxstudio.player.network.ConnectivityRepository
import com.mxstudio.player.network.DatabaseQueryResult
import com.mxstudio.player.network.LiveTvRepository
import com.mxstudio.player.network.MoviesHomeResult
import com.mxstudio.player.network.MoviesRepository
import com.mxstudio.player.network.StreamExtractor
import com.mxstudio.player.player.MxPlayerController
import com.mxstudio.player.player.PlayerPlaybackSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

data class MxUiState(
    val activeTab: ActiveTab = ActiveTab.FOLDERS,
    val persisted: PersistedAppState = PersistedAppState(),
    val selectedFolderName: String? = null,
    val selectedPlaylistId: String? = null,
    val activePlayerRequest: PlayerLaunchRequest? = null,
    val isMiniPlayer: Boolean = false,
    val backgroundPlayEnabled: Boolean = true,
    val showAudioStudio: Boolean = false,
    val activeTestSignal: TestSignalType? = null,
    val showStreamUrlDialog: Boolean = false,
    val scanningStorage: Boolean = false,
    val scanStatusText: String? = null,
    // Vault
    val vaultUnlocked: Boolean = false,
    val vaultLockout: VaultLockoutState = VaultLockoutState(),
    val isDefaultVaultPin: Boolean = true,
    val vaultRemainingAttempts: Int = 5,
    val vaultError: String? = null,
    // Live TV
    val liveTvChannels: List<LiveTvChannel> = emptyList(),
    val liveTvLoading: Boolean = false,
    val liveTvLastUpdatedAt: Long = 0L,
    // Movies OTT
    val moviesHome: MoviesHomeResult? = null,
    val moviesLoading: Boolean = false,
    val moviesSyncing: Boolean = false,
    val selectedMovie: MovieCatalogItem? = null,
    val movieTrailers: List<MovieTrailerItem> = emptyList(),
    val movieSeasons: List<Int> = emptyList(),
    val movieEpisodes: List<SeriesEpisodeOption> = emptyList(),
    val movieStreams: List<MovieStreamOption> = emptyList(),
    val movieDetailLoading: Boolean = false,
    val resolvingStreamId: String? = null,
    val dbQueryResult: DatabaseQueryResult? = null,
    val dbQueryLoading: Boolean = false,
    val movieSearchQuery: String = "",
    val movieSearchResults: List<MovieCatalogItem> = emptyList(),
    val movieSearching: Boolean = false,
    // Connectivity & Mirrors & Scraper
    val connectivitySettings: ConnectivitySettings = ConnectivitySettings(),
    val dnsHealthList: List<DnsProviderHealth> = emptyList(),
    val diagnosticResult: ConnectionDiagnosticResult? = null,
    val diagnosticRunning: Boolean = false,
    val healthRecords: List<WebsiteHealthRecord> = emptyList(),
    val connectivityLogs: List<ConnectivityLogEntry> = emptyList(),
    val mirrorsStatus: List<MirrorStatusItem> = emptyList(),
    val mirrorsRefreshing: Boolean = false,
    val scraperConfig: ScraperConfigPayload = ScraperConfigPayload(),
    // Feedback
    val toastMessage: String? = null
) {
    val strings: TranslationStrings get() = Translations.get(persisted.settings.language)
    val publicItems: List<MediaItem> get() = persisted.libraryItems.filter { !it.isPrivate }
    val privateItems: List<MediaItem> get() = persisted.libraryItems.filter { it.isPrivate }
    val folders: List<FolderGroup> get() = LibraryStateUtils.groupMediaByFolder(publicItems)
    val continueWatching: List<MediaItem> get() = LibraryStateUtils.getContinueWatching(persisted.libraryItems, 8)
    val queueItems: List<MediaItem>
        get() {
            val map = persisted.libraryItems.associateBy { it.id }
            return persisted.queueIds.mapNotNull { map[it] }
        }
}

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val appContext = application.applicationContext
    private val persistence = LibraryPersistence(appContext)
    val playerController = MxPlayerController(appContext)

    private var storedPinHash: String = ""
    private var progressTickJob: Job? = null

    private val _uiState = MutableStateFlow(MxUiState())
    val uiState: StateFlow<MxUiState> = _uiState.asStateFlow()
    val playbackSnapshot: StateFlow<PlayerPlaybackSnapshot> = playerController.snapshot

    init {
        ConnectivityRepository.init(appContext)
        MoviesRepository.ensureInitialized(appContext)

        val loaded = persistence.loadState()
        val (pinHash, isDefPin) = VaultSecurity.loadOrInitPinHash(appContext)
        storedPinHash = pinHash
        val lockout = VaultSecurity.readLockoutState(appContext)

        _uiState.value = MxUiState(
            persisted = loaded,
            isDefaultVaultPin = isDefPin,
            vaultLockout = lockout,
            connectivitySettings = ConnectivityRepository.getSettings(),
            healthRecords = ConnectivityRepository.getHealthRecordsSnapshot(),
            connectivityLogs = ConnectivityRepository.getLogs(),
            mirrorsStatus = MoviesRepository.getMirrorsStatus(appContext),
            scraperConfig = MoviesRepository.getScraperConfig(appContext)
        )

        playerController.applyDsp(loaded.dspState, 100)
        startProgressTicker()
        loadLiveTv(forceRefresh = false)
        loadMoviesHome(forceRefresh = false)
    }

    private fun startProgressTicker() {
        progressTickJob?.cancel()
        progressTickJob = viewModelScope.launch {
            while (true) {
                delay(1000L)
                playerController.syncSnapshot()
                val snap = playerController.snapshot.value
                val req = _uiState.value.activePlayerRequest
                if (req != null && snap.positionMs > 1500L && !req.item.isLiveStream) {
                    val posSec = snap.positionMs / 1000.0
                    val durSec = (snap.durationMs / 1000.0).toInt().takeIf { it > 0 } ?: req.item.durationSec
                    val clamped = LibraryStateUtils.clampResumePosition(posSec, durSec)
                    if (req.item.id.startsWith("movie-")) {
                        val movieId = req.movieMeta?.id ?: req.item.id.removePrefix("movie-").substringBefore("-ep-")
                        val meta = req.movieMeta
                        val pct = LibraryStateUtils.computeResumePercent(clamped, durSec)
                        updatePersisted { st ->
                            val nextProgress = st.movieProgressMap.toMutableMap()
                            nextProgress[movieId] = MovieProgressRecord(
                                movieId = movieId,
                                title = meta?.name ?: req.item.title,
                                posterUrl = meta?.posterUrl ?: req.item.thumbnailUrl,
                                releaseYear = meta?.releaseYear,
                                isSeries = meta?.isSeries ?: false,
                                resumeSec = clamped,
                                durationSec = durSec,
                                progressPercent = pct,
                                updatedAt = System.currentTimeMillis()
                            )
                            st.copy(movieProgressMap = nextProgress)
                        }
                    } else if (!req.item.id.startsWith("trailer-") && !req.item.id.startsWith("stream-")) {
                        updatePersisted(saveNow = false) { st ->
                            st.copy(
                                libraryItems = st.libraryItems.map { m ->
                                    if (m.id == req.item.id) {
                                        m.copy(
                                            resumeSec = clamped,
                                            durationSec = maxOf(m.durationSec, durSec),
                                            lastPlayedAt = System.currentTimeMillis()
                                        )
                                    } else m
                                }
                            )
                        }
                    }
                }
            }
        }
    }

    private fun updatePersisted(saveNow: Boolean = true, transform: (PersistedAppState) -> PersistedAppState) {
        _uiState.update { cur ->
            val next = transform(cur.persisted)
            if (saveNow) persistence.saveState(next)
            cur.copy(persisted = next)
        }
    }

    fun clearToast() {
        _uiState.update { it.copy(toastMessage = null) }
    }

    fun showToast(msg: String) {
        _uiState.update { it.copy(toastMessage = msg) }
    }

    fun selectTab(tab: ActiveTab) {
        _uiState.update {
            it.copy(
                activeTab = tab,
                selectedFolderName = if (tab != ActiveTab.FOLDERS) null else it.selectedFolderName
            )
        }
    }

    fun openFolder(folderName: String?) {
        _uiState.update { it.copy(selectedFolderName = folderName, selectedPlaylistId = null) }
    }

    fun selectPlaylist(playlistId: String?) {
        _uiState.update { it.copy(selectedPlaylistId = playlistId, selectedFolderName = null) }
    }

    fun setShowStreamUrlDialog(show: Boolean) {
        _uiState.update { it.copy(showStreamUrlDialog = show) }
    }

    fun toggleBackgroundPlay(enabled: Boolean) {
        _uiState.update { it.copy(backgroundPlayEnabled = enabled) }
    }

    fun onAppBackgrounded() {
        persistence.saveState(_uiState.value.persisted)
        if (_uiState.value.vaultUnlocked) {
            _uiState.update { it.copy(vaultUnlocked = false) }
        }
        val req = _uiState.value.activePlayerRequest
        if (req != null && !_uiState.value.backgroundPlayEnabled) {
            playerController.setPlayWhenReady(false)
        }
    }

    // ==================== PLAYBACK & QUEUE ====================

    fun playMediaItem(
        item: MediaItem,
        queueIdsOverride: List<String>? = null,
        movieMeta: MovieCatalogItem? = null,
        candidateStreams: List<MovieStreamOption> = emptyList(),
        candidateIndex: Int = 0
    ) {
        val st = _uiState.value.persisted
        val latest = st.libraryItems.firstOrNull { it.id == item.id } ?: item
        val startSec = when {
            latest.forceResumeSec != null -> latest.forceResumeSec
            st.settings.resumePlayback && latest.resumeSec > 0.5 -> latest.resumeSec
            else -> 0.0
        }

        val nextQueue = when {
            queueIdsOverride != null -> queueIdsOverride
            !latest.isLiveStream && !latest.id.startsWith("movie-") && !latest.id.startsWith("trailer-") -> {
                if (latest.id in st.queueIds) st.queueIds
                else {
                    val siblingIds = st.libraryItems
                        .filter { it.folder == latest.folder && it.isPrivate == latest.isPrivate }
                        .map { it.id }
                    if (siblingIds.isNotEmpty()) siblingIds else listOf(latest.id)
                }
            }
            else -> st.queueIds
        }

        if (!latest.isPrivate && !latest.isLiveStream && !latest.id.startsWith("movie-") && !latest.id.startsWith("trailer-")) {
            updatePersisted { cur ->
                cur.copy(
                    queueIds = nextQueue,
                    lastPlayedId = latest.id,
                    lastVideoId = if (latest.kind == MediaKind.VIDEO) latest.id else cur.lastVideoId,
                    lastAudioId = if (latest.kind == MediaKind.AUDIO) latest.id else cur.lastAudioId,
                    libraryItems = cur.libraryItems.map {
                        if (it.id == latest.id) it.copy(lastPlayedAt = System.currentTimeMillis(), isNew = false) else it
                    }
                )
            }
        }

        val req = PlayerLaunchRequest(
            item = latest.copy(forceResumeSec = null),
            movieMeta = movieMeta,
            candidateStreams = candidateStreams,
            activeCandidateIndex = candidateIndex
        )
        _uiState.update {
            it.copy(
                activePlayerRequest = req,
                isMiniPlayer = false
            )
        }

        playerController.loadMedia(
            item = req.item,
            decoder = st.settings.defaultDecoder,
            bufferProfile = st.settings.bufferProfile,
            resumeSec = startSec,
            onEnded = { handlePlaybackEnded() }
        )
        playerController.applyDsp(st.dspState, 100)
    }

    private fun handlePlaybackEnded() {
        val req = _uiState.value.activePlayerRequest ?: return
        val st = _uiState.value.persisted
        if (req.item.isLiveStream || req.item.id.startsWith("movie-") || req.item.id.startsWith("trailer-")) {
            return
        }
        val nextId = LibraryStateUtils.resolveAdjacentQueueItemId(
            queueIds = st.queueIds,
            currentId = req.item.id,
            forward = true,
            repeatMode = st.repeatMode,
            shuffleEnabled = st.shuffleEnabled,
            isAutoAdvance = true
        ) ?: return
        val nextItem = st.libraryItems.firstOrNull { it.id == nextId } ?: return
        playMediaItem(nextItem.copy(forceResumeSec = 0.0))
    }

    fun skipAdjacentInQueue(forward: Boolean) {
        val req = _uiState.value.activePlayerRequest ?: return
        val st = _uiState.value.persisted
        val nextId = LibraryStateUtils.resolveAdjacentQueueItemId(
            queueIds = st.queueIds,
            currentId = req.item.id,
            forward = forward,
            repeatMode = st.repeatMode,
            shuffleEnabled = st.shuffleEnabled,
            isAutoAdvance = false
        ) ?: return
        val nextItem = st.libraryItems.firstOrNull { it.id == nextId } ?: return
        playMediaItem(nextItem.copy(forceResumeSec = 0.0))
    }

    fun addToQueueNext(item: MediaItem) {
        updatePersisted { st ->
            val currentId = _uiState.value.activePlayerRequest?.item?.id
            val mutable = st.queueIds.toMutableList()
            mutable.remove(item.id)
            val idx = if (currentId != null) mutable.indexOf(currentId) else -1
            if (idx >= 0) mutable.add(idx + 1, item.id) else mutable.add(item.id)
            st.copy(queueIds = mutable)
        }
        showToast("Added \"${item.title}\" to Up Next queue")
    }

    fun removeFromQueue(itemId: String) {
        updatePersisted { st -> st.copy(queueIds = st.queueIds.filterNot { it == itemId }) }
    }

    fun toggleShuffle() {
        updatePersisted { st -> st.copy(shuffleEnabled = !st.shuffleEnabled) }
    }

    fun cycleRepeatMode() {
        updatePersisted { st ->
            val next = when (st.repeatMode) {
                RepeatMode.OFF -> RepeatMode.ALL
                RepeatMode.ALL -> RepeatMode.ONE
                RepeatMode.ONE -> RepeatMode.OFF
            }
            st.copy(repeatMode = next)
        }
    }

    fun cycleDecoderMode() {
        updatePersisted { st ->
            val next = when (st.settings.defaultDecoder) {
                DecoderMode.HW_PLUS -> DecoderMode.HW
                DecoderMode.HW -> DecoderMode.SW
                DecoderMode.SW -> DecoderMode.HW_PLUS
            }
            st.copy(settings = st.settings.copy(defaultDecoder = next))
        }
        val req = _uiState.value.activePlayerRequest ?: return
        val snap = playerController.snapshot.value
        val curSettings = _uiState.value.persisted.settings
        playerController.loadMedia(
            item = req.item,
            decoder = curSettings.defaultDecoder,
            bufferProfile = curSettings.bufferProfile,
            resumeSec = snap.positionMs / 1000.0,
            onEnded = { handlePlaybackEnded() }
        )
        showToast("Decoder switched to ${curSettings.defaultDecoder.label}")
    }

    fun minimizePlayer() {
        _uiState.update { it.copy(isMiniPlayer = true) }
    }

    fun expandMiniPlayer() {
        _uiState.update { it.copy(isMiniPlayer = false) }
    }

    fun closePlayerCompletely() {
        persistence.saveState(_uiState.value.persisted)
        playerController.stopPlayback()
        _uiState.update { it.copy(activePlayerRequest = null, isMiniPlayer = false) }
    }

    fun resumeLastAudio() {
        val st = _uiState.value.persisted
        val item = LibraryStateUtils.selectLastResumeItem(st.libraryItems, st.lastAudioId, MediaKind.AUDIO, fallbackToFirst = true)
        if (item != null) playMediaItem(item)
        else showToast("No audio tracks in library yet")
    }

    fun openStreamUrl(url: String, customTitle: String? = null) {
        val trimmed = url.trim()
        if (!ConnectivityRepository.isPublicHttpUrl(trimmed) && !trimmed.startsWith("content://") && !trimmed.startsWith("file://")) {
            showToast("Enter a valid http(s):// or media URL")
            return
        }
        _uiState.update { it.copy(showStreamUrlDialog = false) }
        viewModelScope.launch {
            val isWebOrYt = trimmed.contains("youtube.com", true) || trimmed.contains("youtu.be", true)
            val resolved = if (isWebOrYt) {
                val (streamUrl, title) = StreamExtractor.extractWebOrYouTubeStream(trimmed)
                (streamUrl ?: trimmed) to (customTitle?.takeIf { it.isNotBlank() } ?: title ?: "Network Stream")
            } else {
                val extracted = if (trimmed.startsWith("http")) StreamExtractor.resolveDirectLink(trimmed) else null
                (extracted?.finalUrl ?: trimmed) to (customTitle?.takeIf { it.isNotBlank() } ?: extracted?.filename ?: trimmed.substringAfterLast('/').substringBefore('?').ifBlank { "Network Stream" })
            }
            val isAudio = Regex("\\.(mp3|flac|wav|m4a|aac|ogg|opus)(\\?|$)", RegexOption.IGNORE_CASE).containsMatchIn(resolved.first)
            val streamItem = MediaItem(
                id = "stream-${Integer.toHexString(resolved.first.hashCode())}",
                title = resolved.second,
                filename = resolved.second,
                folder = "Network Streams",
                kind = if (isAudio) MediaKind.AUDIO else MediaKind.VIDEO,
                sourceUrl = resolved.first,
                isLiveStream = resolved.first.contains(".m3u8", true)
            )
            updatePersisted { st ->
                st.copy(savedStreamUrls = (listOf(trimmed) + st.savedStreamUrls).distinct().take(12))
            }
            playMediaItem(streamItem)
        }
    }

    fun handleExternalContentUri(uri: Uri) {
        viewModelScope.launch {
            val imported = SafMediaScanner.importPickedUris(appContext, listOf(uri))
            val first = imported.firstOrNull() ?: return@launch
            playMediaItem(first)
        }
    }

    // ==================== BOOKMARKS & SUBTITLES ====================

    fun addBookmarkAtCurrentPosition(timeSec: Double, label: String) {
        val req = _uiState.value.activePlayerRequest ?: return
        val nextItems = LibraryStateUtils.addBookmark(_uiState.value.persisted.libraryItems, req.item.id, timeSec, label)
        updatePersisted { it.copy(libraryItems = nextItems) }
        val updatedItem = nextItems.firstOrNull { it.id == req.item.id }
            ?: req.item.let {
                val bm = com.mxstudio.player.model.MediaBookmark(
                    id = "bm-${System.currentTimeMillis()}",
                    timeSec = timeSec,
                    label = label.ifBlank { "Bookmark" },
                    createdAt = Date().toString()
                )
                it.copy(bookmarks = (it.bookmarks + bm).sortedBy { b -> b.timeSec })
            }
        _uiState.update { it.copy(activePlayerRequest = req.copy(item = updatedItem)) }
    }

    fun deleteBookmark(bookmarkId: String) {
        val req = _uiState.value.activePlayerRequest ?: return
        val nextItems = _uiState.value.persisted.libraryItems.map { m ->
            if (m.id == req.item.id) m.copy(bookmarks = m.bookmarks.filterNot { it.id == bookmarkId }) else m
        }
        updatePersisted { it.copy(libraryItems = nextItems) }
        _uiState.update {
            it.copy(activePlayerRequest = req.copy(item = req.item.copy(bookmarks = req.item.bookmarks.filterNot { b -> b.id == bookmarkId })))
        }
    }

    fun importSubtitleFromUri(uri: Uri) {
        val req = _uiState.value.activePlayerRequest ?: return
        viewModelScope.launch {
            val rawText = withContext(Dispatchers.IO) { SafMediaScanner.readTextFromUri(appContext, uri) }
            if (rawText.isNullOrBlank()) {
                showToast("Could not read subtitle file")
                return@launch
            }
            val cues = SubtitleParser.parseSubtitles(rawText)
            if (cues.isEmpty()) {
                showToast("No valid subtitle cues found in file")
                return@launch
            }
            val track = SubtitleTrack(
                lang = "ext",
                label = "Imported (${cues.size} lines)",
                cues = cues
            )
            addSubtitleTrackToCurrent(track)
            showToast("Loaded ${cues.size} subtitle cues")
        }
    }

    fun addSubtitleTrackToCurrent(track: SubtitleTrack) {
        val req = _uiState.value.activePlayerRequest ?: return
        val updatedItem = req.item.copy(subtitleTracks = req.item.subtitleTracks + track)
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.id == updatedItem.id) updatedItem else it })
        }
        _uiState.update { it.copy(activePlayerRequest = req.copy(item = updatedItem)) }
    }

    // ==================== LIBRARY, SAF & FOLDERS ====================

    fun connectAndScanSafFolder(treeUri: Uri) {
        runCatching {
            appContext.contentResolver.takePersistableUriPermission(
                treeUri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        }
        updatePersisted { it.copy(connectedTreeUri = treeUri.toString()) }
        scanConnectedSafFolder(treeUri)
    }

    fun rescanConnectedFolder() {
        val raw = _uiState.value.persisted.connectedTreeUri
        if (raw.isNullOrBlank()) {
            showToast("Connect a folder first")
            return
        }
        scanConnectedSafFolder(Uri.parse(raw))
    }

    private fun scanConnectedSafFolder(treeUri: Uri) {
        viewModelScope.launch {
            _uiState.update { it.copy(scanningStorage = true, scanStatusText = "Scanning folders & media metadata...") }
            val scanned = SafMediaScanner.scanFolderTree(appContext, treeUri)
            if (scanned.isNotEmpty()) {
                mergeImportedItems(scanned)
                showToast("Indexed ${scanned.size} media files from storage")
            } else {
                showToast("No video or audio files found in selected folder")
            }
            _uiState.update { it.copy(scanningStorage = false, scanStatusText = null) }
        }
    }

    fun importPickedMediaUris(uris: List<Uri>) {
        if (uris.isEmpty()) return
        viewModelScope.launch {
            for (u in uris) {
                runCatching {
                    appContext.contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            _uiState.update { it.copy(scanningStorage = true, scanStatusText = "Importing selected media...") }
            val imported = SafMediaScanner.importPickedUris(appContext, uris)
            if (imported.isNotEmpty()) {
                mergeImportedItems(imported)
                showToast("Imported ${imported.size} file(s)")
            }
            _uiState.update { it.copy(scanningStorage = false, scanStatusText = null) }
        }
    }

    private fun mergeImportedItems(incoming: List<MediaItem>) {
        updatePersisted { st ->
            val existingById = st.libraryItems.associateBy { it.id }
            val existingUrls = st.libraryItems.mapNotNull { it.sourceUrl }.toSet()
            val toAdd = mutableListOf<MediaItem>()
            for (m in incoming) {
                if (m.id !in existingById && (m.sourceUrl == null || m.sourceUrl !in existingUrls)) {
                    toAdd.add(m.copy(isNew = true))
                }
            }
            st.copy(libraryItems = toAdd + st.libraryItems)
        }
    }

    fun updateMediaItem(updated: MediaItem) {
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.id == updated.id) updated else it })
        }
        showToast("Saved changes for \"${updated.title}\"")
    }

    fun toggleFavorite(itemId: String) {
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.id == itemId) it.copy(isFavorite = !it.isFavorite) else it })
        }
    }

    fun setItemsPrivate(itemIds: Set<String>, isPrivate: Boolean) {
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.id in itemIds) it.copy(isPrivate = isPrivate) else it })
        }
        showToast(if (isPrivate) "Moved ${itemIds.size} item(s) to Private Vault" else "Restored ${itemIds.size} item(s) to Library")
    }

    fun moveItemsToFolder(itemIds: Set<String>, targetFolder: String) {
        val clean = targetFolder.trim()
        if (clean.isEmpty()) return
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.id in itemIds) it.copy(folder = clean) else it })
        }
        showToast("Moved ${itemIds.size} item(s) to \"$clean\"")
    }

    fun deleteMediaItems(itemIds: Set<String>) {
        updatePersisted { st ->
            val hiddenDemo = (st.hiddenDemoIds + itemIds.filter { it.startsWith("vid-") || it.startsWith("aud-") }).distinct()
            st.copy(
                libraryItems = st.libraryItems.filterNot { it.id in itemIds },
                hiddenDemoIds = hiddenDemo,
                queueIds = st.queueIds.filterNot { it in itemIds }
            )
        }
        showToast("Removed ${itemIds.size} item(s)")
    }

    fun renameFolder(oldName: String, newName: String) {
        val clean = newName.trim()
        if (clean.isEmpty() || clean == oldName) return
        updatePersisted { st ->
            st.copy(libraryItems = st.libraryItems.map { if (it.folder == oldName && !it.isPrivate) it.copy(folder = clean) else it })
        }
        if (_uiState.value.selectedFolderName == oldName) {
            _uiState.update { it.copy(selectedFolderName = clean) }
        }
        showToast("Renamed folder to \"$clean\"")
    }

    fun deleteFolder(folderName: String) {
        val ids = _uiState.value.publicItems.filter { it.folder == folderName }.map { it.id }.toSet()
        deleteMediaItems(ids)
        if (_uiState.value.selectedFolderName == folderName) {
            _uiState.update { it.copy(selectedFolderName = null) }
        }
    }

    // ==================== PLAYLISTS & MUSIC FILTERS ====================

    fun createPlaylist(name: String, initialItemIds: List<String> = emptyList()) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        val pl = MediaPlaylist(
            id = "pl-${System.currentTimeMillis()}-${Random.nextInt(100, 999)}",
            name = clean,
            itemIds = initialItemIds,
            createdAt = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        )
        updatePersisted { st -> st.copy(playlists = st.playlists + pl) }
        showToast("Created playlist \"$clean\"")
    }

    fun addItemsToPlaylist(playlistId: String, itemIds: Set<String>) {
        updatePersisted { st ->
            st.copy(playlists = st.playlists.map { pl ->
                if (pl.id == playlistId) pl.copy(itemIds = (pl.itemIds + itemIds).distinct()) else pl
            })
        }
        showToast("Added to playlist")
    }

    fun deletePlaylist(playlistId: String) {
        updatePersisted { st -> st.copy(playlists = st.playlists.filterNot { it.id == playlistId }) }
        if (_uiState.value.selectedPlaylistId == playlistId) {
            _uiState.update { it.copy(selectedPlaylistId = null) }
        }
    }

    fun toggleHideShortAudio() {
        updatePersisted { it.copy(hideShortAudio = !it.hideShortAudio) }
    }

    fun toggleHiddenAudioItem(itemId: String) {
        updatePersisted { st ->
            val next = if (itemId in st.hiddenAudioIds) st.hiddenAudioIds - itemId else st.hiddenAudioIds + itemId
            st.copy(hiddenAudioIds = next)
        }
    }

    fun toggleHiddenAudioFolder(folderName: String) {
        updatePersisted { st ->
            val next = if (folderName in st.hiddenAudioFolders) st.hiddenAudioFolders - folderName else st.hiddenAudioFolders + folderName
            st.copy(hiddenAudioFolders = next)
        }
    }

    // ==================== AUDIO DSP STUDIO ====================

    fun setShowAudioStudio(show: Boolean) {
        _uiState.update { it.copy(showAudioStudio = show) }
    }

    fun updateDspState(next: DspEngineState) {
        updatePersisted { it.copy(dspState = next) }
        playerController.applyDsp(next, 100)
    }

    fun toggleTestSignal(type: TestSignalType) {
        val current = _uiState.value.activeTestSignal
        if (current == type) {
            playerController.dspEngine.stopTestSignal()
            _uiState.update { it.copy(activeTestSignal = null) }
        } else {
            playerController.dspEngine.startTestSignal(type) {
                _uiState.update { it.copy(activeTestSignal = null) }
            }
            _uiState.update { it.copy(activeTestSignal = type) }
        }
    }

    // ==================== PRIVATE VAULT ====================

    fun submitVaultPin(pin: String) {
        val now = System.currentTimeMillis()
        val lockout = VaultSecurity.readLockoutState(appContext, now)
        if (lockout.lockedUntilMs > now) {
            val sec = ((lockout.lockedUntilMs - now) / 1000L).coerceAtLeast(1L)
            _uiState.update {
                it.copy(vaultLockout = lockout, vaultError = "Vault locked for ${sec}s due to failed attempts")
            }
            return
        }
        if (VaultSecurity.verifyPin(pin, storedPinHash)) {
            VaultSecurity.clearLockout(appContext)
            _uiState.update {
                it.copy(
                    vaultUnlocked = true,
                    vaultError = null,
                    vaultRemainingAttempts = 5,
                    vaultLockout = VaultLockoutState()
                )
            }
        } else {
            val (nextLockout, remaining, lockedNow) = VaultSecurity.recordFailedAttempt(appContext, now)
            val err = if (lockedNow) {
                val sec = ((nextLockout.lockedUntilMs - now) / 1000L).coerceAtLeast(1L)
                "Too many attempts. Vault locked for ${sec}s."
            } else {
                "Incorrect PIN ($remaining attempts left)"
            }
            _uiState.update {
                it.copy(
                    vaultLockout = nextLockout,
                    vaultRemainingAttempts = remaining,
                    vaultError = err
                )
            }
        }
    }

    fun lockVaultNow() {
        _uiState.update { it.copy(vaultUnlocked = false, vaultError = null) }
    }

    fun changeVaultPin(currentPin: String, newPin: String): Boolean {
        if (!VaultSecurity.verifyPin(currentPin, storedPinHash)) {
            showToast("Current PIN does not match")
            return false
        }
        if (!VaultSecurity.isValidPin(newPin)) {
            showToast("New PIN must be 4 digits")
            return false
        }
        val (hash, isDef) = VaultSecurity.saveNewPin(appContext, newPin)
        storedPinHash = hash
        _uiState.update { it.copy(isDefaultVaultPin = isDef) }
        showToast("Vault PIN updated")
        return true
    }

    fun resetVaultPinToDefault() {
        val (hash, isDef) = VaultSecurity.saveNewPin(appContext, VaultSecurity.DEFAULT_VAULT_PIN)
        storedPinHash = hash
        _uiState.update {
            it.copy(
                isDefaultVaultPin = isDef,
                vaultLockout = VaultLockoutState(),
                vaultRemainingAttempts = 5,
                vaultError = null
            )
        }
        showToast("Vault PIN reset to 1234")
    }

    // ==================== LIVE TV ====================

    fun loadLiveTv(forceRefresh: Boolean, customPlaylistUrl: String? = null) {
        val targetUrl = customPlaylistUrl ?: _uiState.value.persisted.liveTvPlaylistUrl
        if (customPlaylistUrl != null) {
            updatePersisted { it.copy(liveTvPlaylistUrl = customPlaylistUrl) }
        }
        viewModelScope.launch {
            _uiState.update { it.copy(liveTvLoading = true) }
            val (channels, fetchedAt) = LiveTvRepository.getChannels(appContext, targetUrl, forceRefresh)
            _uiState.update {
                it.copy(
                    liveTvChannels = channels,
                    liveTvLoading = false,
                    liveTvLastUpdatedAt = fetchedAt
                )
            }
            if (forceRefresh) {
                showToast("Loaded ${channels.size} Live TV channels")
            }
        }
    }

    fun toggleLiveTvFavorite(channelId: String) {
        updatePersisted { st ->
            val next = if (channelId in st.liveTvFavoriteIds) {
                st.liveTvFavoriteIds - channelId
            } else {
                st.liveTvFavoriteIds + channelId
            }
            st.copy(liveTvFavoriteIds = next)
        }
    }

    fun playLiveTvChannel(ch: LiveTvChannel) {
        updatePersisted { st ->
            val recents = (listOf(ch) + st.liveTvRecentChannels.filterNot { it.id == ch.id }).take(15)
            st.copy(liveTvRecentChannels = recents)
        }
        val media = MediaItem(
            id = ch.id,
            title = ch.name,
            artist = ch.group,
            album = ch.sourceLabel ?: ch.language,
            filename = ch.name,
            folder = "Live TV",
            kind = MediaKind.VIDEO,
            resolution = ch.quality ?: "HD",
            codec = ch.format.uppercase(Locale.US),
            thumbnailUrl = ch.logoUrl,
            sourceUrl = ch.streamUrl,
            isLiveStream = true,
            streamReferer = ch.referer,
            streamUserAgent = ch.userAgent,
            streamCookie = ch.cookie,
            streamOrigin = ch.origin,
            clearKeyKid = ch.clearKey?.kid,
            clearKeyKey = ch.clearKey?.key
        )
        playMediaItem(media)
    }

    // ==================== MOVIES OTT & CATALOG ====================

    fun loadMoviesHome(forceRefresh: Boolean = false) {
        viewModelScope.launch {
            _uiState.update { it.copy(moviesLoading = true) }
            val result = MoviesRepository.getHome(appContext, forceRefresh)
            _uiState.update { it.copy(moviesHome = result, moviesLoading = false) }
        }
    }

    fun syncMoviesDaily() {
        viewModelScope.launch {
            _uiState.update { it.copy(moviesSyncing = true) }
            val added = MoviesRepository.syncDaily(appContext)
            val refreshed = MoviesRepository.getHome(appContext, forceRefresh = true)
            _uiState.update { it.copy(moviesHome = refreshed, moviesSyncing = false) }
            showToast(if (added > 0) "Synced $added new Tamil releases" else "Movie database is up to date")
        }
    }

    fun queryMovieDatabase(
        category: String = "all",
        decade: String = "all",
        minRating: Double = 0.0,
        sort: String = "newest",
        query: String = "",
        page: Int = 1
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(dbQueryLoading = true) }
            val res = MoviesRepository.queryDatabase(
                context = appContext,
                category = category,
                decade = decade,
                minRating = minRating,
                sort = sort,
                query = query,
                page = page,
                limit = 30
            )
            _uiState.update { it.copy(dbQueryResult = res, dbQueryLoading = false) }
        }
    }

    fun searchMovies(query: String) {
        _uiState.update { it.copy(movieSearchQuery = query) }
        val clean = query.trim()
        if (clean.length < 2) {
            _uiState.update { it.copy(movieSearchResults = emptyList(), movieSearching = false) }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(movieSearching = true) }
            val res = MoviesRepository.search(appContext, clean)
            if (_uiState.value.movieSearchQuery.trim() == clean) {
                _uiState.update { it.copy(movieSearchResults = res, movieSearching = false) }
            }
        }
    }

    fun openMovieDetail(movie: MovieCatalogItem) {
        _uiState.update {
            it.copy(
                selectedMovie = movie,
                movieTrailers = emptyList(),
                movieSeasons = emptyList(),
                movieEpisodes = emptyList(),
                movieStreams = emptyList(),
                movieDetailLoading = true
            )
        }
        viewModelScope.launch {
            val trailersDeferred = viewModelScope.launch {
                val trailers = MoviesRepository.getTrailers(movie.name, movie.releaseYear, movie.isSeries)
                _uiState.update { it.copy(movieTrailers = trailers) }
            }
            if (movie.isSeries) {
                val (seasons, episodes) = MoviesRepository.getSeriesEpisodes(movie)
                _uiState.update { it.copy(movieSeasons = seasons, movieEpisodes = episodes) }
            }
            val streams = MoviesRepository.getStreams(appContext, movie, 0, 0)
            trailersDeferred.join()
            _uiState.update { it.copy(movieStreams = streams, movieDetailLoading = false) }
        }
    }

    fun closeMovieDetail() {
        _uiState.update { it.copy(selectedMovie = null) }
    }

    fun playMovieTrailer(trailer: MovieTrailerItem) {
        viewModelScope.launch {
            _uiState.update { it.copy(resolvingStreamId = trailer.id) }
            val extracted = StreamExtractor.extractYouTubeTrailerStream(trailer.ytId)
            _uiState.update { it.copy(resolvingStreamId = null) }
            if (extracted != null) {
                val item = MediaItem(
                    id = "trailer-${trailer.ytId}",
                    title = "${trailer.title} (${trailer.type})",
                    filename = "${trailer.title}.mp4",
                    folder = "Trailers",
                    kind = MediaKind.VIDEO,
                    resolution = trailer.quality ?: "HD",
                    thumbnailUrl = trailer.thumbnailUrl,
                    sourceUrl = extracted.first
                )
                playMediaItem(item)
            } else {
                showToast("Could not extract playable stream for this trailer")
            }
        }
    }

    fun playMovieStream(movie: MovieCatalogItem, stream: MovieStreamOption, allCandidates: List<MovieStreamOption>) {
        viewModelScope.launch {
            _uiState.update { it.copy(resolvingStreamId = stream.id) }
            var finalUrl = stream.directUrl
            var cookie: String? = null
            var referer = stream.referer

            if (finalUrl.isNullOrBlank() || stream.needsResolve) {
                val toResolve = stream.pendingResolveUrl ?: stream.directUrl ?: stream.fallbackOpenUrl
                if (!toResolve.isNullOrBlank()) {
                    val res = StreamExtractor.resolveDirectLink(toResolve, stream.referer)
                    if (res.ok && !res.finalUrl.isNullOrBlank()) {
                        finalUrl = res.finalUrl
                        cookie = res.cookie
                        referer = res.referer ?: referer
                    } else if (res.blockedByCaptcha) {
                        _uiState.update { it.copy(resolvingStreamId = null) }
                        showToast("Source requires CAPTCHA verification; try another stream")
                        return@launch
                    }
                }
            }

            _uiState.update { it.copy(resolvingStreamId = null) }
            if (finalUrl.isNullOrBlank()) {
                showToast("Stream link unavailable on this mirror; try the next server")
                return@launch
            }

            val savedProg = _uiState.value.persisted.movieProgressMap[movie.id]
            val idx = allCandidates.indexOfFirst { it.id == stream.id }.coerceAtLeast(0)
            val item = MediaItem(
                id = "movie-${movie.id}",
                title = movie.name,
                artist = stream.providerName,
                album = "${stream.qualityLabel} · ${stream.audioLabel}",
                filename = stream.filename ?: "${movie.name}.mkv",
                folder = movie.catalogSource,
                kind = MediaKind.VIDEO,
                resumeSec = savedProg?.resumeSec ?: 0.0,
                resolution = stream.qualityLabel,
                codec = stream.audioLabel,
                thumbnailUrl = movie.posterUrl ?: movie.backgroundUrl,
                sourceUrl = finalUrl,
                streamReferer = referer,
                streamUserAgent = stream.userAgent,
                streamCookie = cookie
            )
            playMediaItem(
                item = item,
                movieMeta = movie,
                candidateStreams = allCandidates,
                candidateIndex = idx
            )
        }
    }

    fun switchMovieCandidateStream(index: Int) {
        val req = _uiState.value.activePlayerRequest ?: return
        val movie = req.movieMeta ?: return
        val target = req.candidateStreams.getOrNull(index) ?: return
        playMovieStream(movie, target, req.candidateStreams)
    }

    // ==================== SETTINGS, CONNECTIVITY & MIRRORS ====================

    fun updateSettings(transform: (PlayerSettings) -> PlayerSettings) {
        updatePersisted { st -> st.copy(settings = transform(st.settings)) }
    }

    fun setAppLanguage(lang: AppLanguage) {
        updateSettings { it.copy(language = lang) }
    }

    fun updateConnectivitySettings(next: ConnectivitySettings) {
        val saved = ConnectivityRepository.updateSettings(next)
        _uiState.update {
            it.copy(
                connectivitySettings = saved,
                connectivityLogs = ConnectivityRepository.getLogs()
            )
        }
    }

    fun runDnsProbe() {
        viewModelScope.launch {
            val proto = _uiState.value.connectivitySettings.dnsProtocol
            val results = ConnectivityRepository.checkAllDnsProviders(proto)
            _uiState.update {
                it.copy(
                    dnsHealthList = results,
                    connectivityLogs = ConnectivityRepository.getLogs()
                )
            }
        }
    }

    fun runUrlDiagnostic(url: String) {
        if (url.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(diagnosticRunning = true) }
            val res = ConnectivityRepository.diagnoseUrl(url)
            _uiState.update {
                it.copy(
                    diagnosticResult = res,
                    diagnosticRunning = false,
                    connectivityLogs = ConnectivityRepository.getLogs()
                )
            }
        }
    }

    fun runHealthSweep() {
        viewModelScope.launch {
            val recs = ConnectivityRepository.runHealthSweep()
            _uiState.update {
                it.copy(
                    healthRecords = recs,
                    connectivityLogs = ConnectivityRepository.getLogs()
                )
            }
            showToast("Completed health check across ${recs.size} endpoints")
        }
    }

    fun clearConnectivityLogs() {
        ConnectivityRepository.clearLogs()
        _uiState.update { it.copy(connectivityLogs = emptyList()) }
    }

    fun refreshMirrors(onlySource: String? = null) {
        viewModelScope.launch {
            _uiState.update { it.copy(mirrorsRefreshing = true) }
            val list = MoviesRepository.refreshAllMirrors(appContext, onlySource)
            _uiState.update { it.copy(mirrorsStatus = list, mirrorsRefreshing = false) }
            showToast("Updated active movie mirrors")
        }
    }

    fun configureMirror(source: String, origin: String?, clear: Boolean) {
        val list = MoviesRepository.configureMirror(appContext, source, origin, clear)
        _uiState.update { it.copy(mirrorsStatus = list) }
        showToast(if (clear) "Reset mirror for $source" else "Saved mirror for $source")
    }

    fun saveScraperConfig(config: ScraperConfigPayload) {
        val saved = MoviesRepository.saveScraperConfig(appContext, config)
        _uiState.update { it.copy(scraperConfig = saved) }
        showToast("Saved scraper configuration")
    }

    override fun onCleared() {
        super.onCleared()
        progressTickJob?.cancel()
        persistence.saveState(_uiState.value.persisted)
        playerController.release()
    }
}
