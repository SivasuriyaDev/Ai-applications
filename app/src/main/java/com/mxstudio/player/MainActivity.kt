package com.mxstudio.player

import android.app.PictureInPictureParams
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.mxstudio.player.model.ActiveTab
import com.mxstudio.player.ui.MainViewModel
import com.mxstudio.player.ui.components.MiniPlayerBar
import com.mxstudio.player.ui.components.MxBottomBar
import com.mxstudio.player.ui.components.MxNavigationRail
import com.mxstudio.player.ui.components.StreamUrlDialog
import com.mxstudio.player.ui.player.AudioStudioSheet
import com.mxstudio.player.ui.player.PlayerScreen
import com.mxstudio.player.ui.screens.FoldersScreen
import com.mxstudio.player.ui.screens.LiveTvScreen
import com.mxstudio.player.ui.screens.MovieDetailScreen
import com.mxstudio.player.ui.screens.MoviesScreen
import com.mxstudio.player.ui.screens.MusicScreen
import com.mxstudio.player.ui.screens.SettingsScreen
import com.mxstudio.player.ui.screens.VaultScreen
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxStudioTheme

class MainActivity : ComponentActivity() {
    private val viewModel: MainViewModel by viewModels()

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        handleIncomingIntent(intent)

        setContent {
            val widthSizeClass = calculateWindowSizeClass(this).widthSizeClass
            MxStudioTheme {
                MxStudioRoot(
                    viewModel = viewModel,
                    isExpandedWidth = widthSizeClass == WindowWidthSizeClass.Expanded,
                    onRequestPip = { tryEnterPip() }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_VIEW) {
            intent.data?.let { uri ->
                viewModel.handleExternalContentUri(uri)
            }
        }
    }

    private fun tryEnterPip() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(16, 9))
                    .build()
                enterPictureInPictureMode(params)
            }
        }
    }
}

@Composable
private fun MxStudioRoot(
    viewModel: MainViewModel,
    isExpandedWidth: Boolean,
    onRequestPip: () -> Unit
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val snapshot by viewModel.playbackSnapshot.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }
    val lifecycleOwner = LocalLifecycleOwner.current

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                viewModel.onAppBackgrounded()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(uiState.toastMessage) {
        val msg = uiState.toastMessage
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearToast()
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Scaffold(
            containerColor = MxCanvas,
            contentWindowInsets = WindowInsets.safeDrawing,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            bottomBar = {
                if (!isExpandedWidth) {
                    Column(modifier = Modifier.navigationBarsPadding()) {
                        val activeReq = uiState.activePlayerRequest
                        if (activeReq != null && uiState.isMiniPlayer) {
                            MiniPlayerBar(
                                item = activeReq.item,
                                isPlaying = snapshot.isPlaying,
                                positionMs = snapshot.positionMs,
                                durationMs = snapshot.durationMs,
                                onExpand = { viewModel.expandMiniPlayer() },
                                onTogglePlayPause = { viewModel.playerController.togglePlayPause() },
                                onSkipNext = { viewModel.skipAdjacentInQueue(true) },
                                onClose = { viewModel.closePlayerCompletely() }
                            )
                        }
                        MxBottomBar(
                            activeTab = uiState.activeTab,
                            strings = uiState.strings,
                            onSelect = { tab ->
                                if (uiState.selectedMovie != null) viewModel.closeMovieDetail()
                                viewModel.selectTab(tab)
                            }
                        )
                    }
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (isExpandedWidth) {
                    MxNavigationRail(
                        activeTab = uiState.activeTab,
                        strings = uiState.strings,
                        onSelect = { tab ->
                            if (uiState.selectedMovie != null) viewModel.closeMovieDetail()
                            viewModel.selectTab(tab)
                        }
                    )
                }

                Column(modifier = Modifier.weight(1f).fillMaxSize()) {
                    Box(modifier = Modifier.weight(1f).fillMaxSize()) {
                        when (uiState.activeTab) {
                            ActiveTab.FOLDERS -> FoldersScreen(
                                uiState = uiState,
                                onConnectSafTree = viewModel::connectAndScanSafFolder,
                                onRescanSafTree = viewModel::rescanConnectedFolder,
                                onImportPickedUris = viewModel::importPickedMediaUris,
                                onOpenStreamDialog = { viewModel.setShowStreamUrlDialog(true) },
                                onOpenFolder = viewModel::openFolder,
                                onSelectPlaylist = viewModel::selectPlaylist,
                                onPlayItem = { item, queueOverride ->
                                    viewModel.playMediaItem(item, queueOverride)
                                },
                                onAddToQueueNext = viewModel::addToQueueNext,
                                onToggleFavorite = viewModel::toggleFavorite,
                                onUpdateItem = viewModel::updateMediaItem,
                                onSetPrivate = viewModel::setItemsPrivate,
                                onMoveItemsToFolder = viewModel::moveItemsToFolder,
                                onDeleteItems = viewModel::deleteMediaItems,
                                onRenameFolder = viewModel::renameFolder,
                                onDeleteFolder = viewModel::deleteFolder,
                                onCreatePlaylist = viewModel::createPlaylist,
                                onAddToPlaylist = viewModel::addItemsToPlaylist,
                                onDeletePlaylist = viewModel::deletePlaylist
                            )

                            ActiveTab.MUSIC -> MusicScreen(
                                uiState = uiState,
                                onPlayTrack = { track, queueIds -> viewModel.playMediaItem(track, queueIds) },
                                onResumeLastSong = viewModel::resumeLastAudio,
                                onAddToQueueNext = viewModel::addToQueueNext,
                                onImportAudioUris = viewModel::importPickedMediaUris,
                                onToggleHideShortAudio = viewModel::toggleHideShortAudio,
                                onToggleHideTrack = viewModel::toggleHiddenAudioItem,
                                onToggleHideFolder = viewModel::toggleHiddenAudioFolder,
                                onOpenAudioStudio = { viewModel.setShowAudioStudio(true) }
                            )

                            ActiveTab.LIVE_TV -> LiveTvScreen(
                                uiState = uiState,
                                onPlayChannel = viewModel::playLiveTvChannel,
                                onToggleFavorite = viewModel::toggleLiveTvFavorite,
                                onRefresh = viewModel::loadLiveTv
                            )

                            ActiveTab.MOVIES -> {
                                val selMovie = uiState.selectedMovie
                                if (selMovie != null) {
                                    MovieDetailScreen(
                                        movie = selMovie,
                                        uiState = uiState,
                                        onBack = viewModel::closeMovieDetail,
                                        onPlayStream = { stream, all -> viewModel.playMovieStream(selMovie, stream, all) },
                                        onPlayTrailer = viewModel::playMovieTrailer
                                    )
                                } else {
                                    MoviesScreen(
                                        uiState = uiState,
                                        onOpenMovie = viewModel::openMovieDetail,
                                        onSearchMovies = viewModel::searchMovies,
                                        onSyncDaily = viewModel::syncMoviesDaily,
                                        onQueryDatabase = viewModel::queryMovieDatabase
                                    )
                                }
                            }

                            ActiveTab.VAULT -> VaultScreen(
                                uiState = uiState,
                                onSubmitPin = viewModel::submitVaultPin,
                                onLockVault = viewModel::lockVaultNow,
                                onChangePin = viewModel::changeVaultPin,
                                onResetPin = viewModel::resetVaultPinToDefault,
                                onPlayItem = { item -> viewModel.playMediaItem(item) },
                                onMoveToVault = { ids -> viewModel.setItemsPrivate(ids, true) },
                                onRestoreFromVault = { ids -> viewModel.setItemsPrivate(ids, false) },
                                onDeleteItems = viewModel::deleteMediaItems
                            )

                            ActiveTab.SETTINGS -> SettingsScreen(
                                uiState = uiState,
                                onSetLanguage = viewModel::setAppLanguage,
                                onUpdateSettings = viewModel::updateSettings,
                                onConnectSafTree = viewModel::connectAndScanSafFolder,
                                onRescanSafTree = viewModel::rescanConnectedFolder,
                                onOpenAudioStudio = { viewModel.setShowAudioStudio(true) },
                                onUpdateConnectivity = viewModel::updateConnectivitySettings,
                                onRunDnsProbe = viewModel::runDnsProbe,
                                onRunDiagnostic = viewModel::runUrlDiagnostic,
                                onRunHealthSweep = viewModel::runHealthSweep,
                                onClearLogs = viewModel::clearConnectivityLogs,
                                onRefreshMirrors = viewModel::refreshMirrors,
                                onConfigureMirror = viewModel::configureMirror,
                                onSaveScraperConfig = viewModel::saveScraperConfig
                            )
                        }
                    }

                    if (isExpandedWidth) {
                        val activeReq = uiState.activePlayerRequest
                        if (activeReq != null && uiState.isMiniPlayer) {
                            MiniPlayerBar(
                                item = activeReq.item,
                                isPlaying = snapshot.isPlaying,
                                positionMs = snapshot.positionMs,
                                durationMs = snapshot.durationMs,
                                onExpand = { viewModel.expandMiniPlayer() },
                                onTogglePlayPause = { viewModel.playerController.togglePlayPause() },
                                onSkipNext = { viewModel.skipAdjacentInQueue(true) },
                                onClose = { viewModel.closePlayerCompletely() }
                            )
                        }
                    }
                }
            }
        }

        // Full-Screen Player Overlay
        val activeReq = uiState.activePlayerRequest
        if (activeReq != null && !uiState.isMiniPlayer) {
            PlayerScreen(
                request = activeReq,
                controller = viewModel.playerController,
                snapshot = snapshot,
                queueItems = uiState.queueItems,
                shuffleEnabled = uiState.persisted.shuffleEnabled,
                repeatMode = uiState.persisted.repeatMode,
                decoderMode = uiState.persisted.settings.defaultDecoder,
                seekStepSec = uiState.persisted.settings.seekStepSec,
                backgroundPlayEnabled = uiState.backgroundPlayEnabled,
                onMinimizeToMiniPlayer = viewModel::minimizePlayer,
                onCloseCompletely = viewModel::closePlayerCompletely,
                onToggleBackgroundPlay = viewModel::toggleBackgroundPlay,
                onCycleDecoder = viewModel::cycleDecoderMode,
                onToggleShuffle = viewModel::toggleShuffle,
                onCycleRepeat = viewModel::cycleRepeatMode,
                onSkipNext = { viewModel.skipAdjacentInQueue(true) },
                onSkipPrev = { viewModel.skipAdjacentInQueue(false) },
                onSelectQueueItem = { item -> viewModel.playMediaItem(item) },
                onRemoveFromQueue = viewModel::removeFromQueue,
                onSwitchMovieSource = viewModel::switchMovieCandidateStream,
                onAddBookmark = viewModel::addBookmarkAtCurrentPosition,
                onDeleteBookmark = viewModel::deleteBookmark,
                onImportSubtitleTrack = viewModel::addSubtitleTrackToCurrent,
                onOpenAudioStudio = { viewModel.setShowAudioStudio(true) },
                onRequestPip = onRequestPip
            )
        }

        // Full-Screen Audio DSP Studio Overlay
        if (uiState.showAudioStudio) {
            AudioStudioSheet(
                state = uiState.persisted.dspState,
                isPlaying = snapshot.isPlaying,
                activeTestSignal = uiState.activeTestSignal,
                onUpdateState = viewModel::updateDspState,
                onToggleTestSignal = viewModel::toggleTestSignal,
                onClose = { viewModel.setShowAudioStudio(false) }
            )
        }

        // Network Stream URL Dialog
        if (uiState.showStreamUrlDialog) {
            StreamUrlDialog(
                recentUrls = uiState.persisted.savedStreamUrls,
                onDismiss = { viewModel.setShowStreamUrlDialog(false) },
                onPlayStream = viewModel::openStreamUrl
            )
        }
    }
}
