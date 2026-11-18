package com.mxclone.player.ui

import android.Manifest
import android.animation.ObjectAnimator
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.Size
import android.view.View
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.graphics.drawable.DrawableCompat
import androidx.core.os.LocaleListCompat
import androidx.core.widget.ImageViewCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import androidx.recyclerview.widget.LinearLayoutManager
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.tabs.TabLayout
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.DeleteOutcome
import com.mxclone.player.data.MediaScanner
import com.mxclone.player.data.RenameOutcome
import com.mxclone.player.databinding.ActivityMainBinding
import com.mxclone.player.databinding.BottomSheetFileEditBinding
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaFormatter
import com.mxclone.player.model.MediaItemModel
import com.mxclone.player.service.PlaybackService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var adapter: MediaAdapter

    private var allVideos: List<MediaItemModel> = emptyList()
    private var allAudio: List<MediaItemModel> = emptyList()
    private var currentTabIndex: Int = 0 // 0 = Folders, 1 = Videos, 2 = Music, 3 = Vault
    private var musicSubMode: Int = 0 // 0 = Local Audio (folder-wise), 1 = Inbuilt Spotify Web
    private var spotifyLoadedOnce: Boolean = false
    private var selectedFolder: String? = null
    private var selectedMusicFolder: String? = null
    private var vaultUnlocked: Boolean = false
    private var vaultPinBuffer: String = ""
    private var searchQuery: String = ""
    private var sortMode: String = "recent" // "recent" | "name" | "size"
    private var favoritesOnly: Boolean = false
    private var hideShortAudio: Boolean = true
    private var showHiddenMusic: Boolean = false
    private var activeDrawer: String? = null // "tools" | "add" | null
    private var activePlayableQueue: List<MediaItemModel> = emptyList()
    private var spotlightThumbJob: Job? = null
    private var miniControllerFuture: ListenableFuture<MediaController>? = null
    private var miniController: MediaController? = null
    private val miniHandler = Handler(Looper.getMainLooper())
    private val miniProgressRunnable = object : Runnable {
        override fun run() {
            updateMiniPlayerUi()
            if (miniController?.isPlaying == true) {
                miniHandler.postDelayed(this, 500L)
            }
        }
    }

    private var pendingDeleteItems: List<MediaItemModel> = emptyList()
    private var pendingRenameItem: MediaItemModel? = null
    private var pendingRenameTargetTitle: String? = null
    private var pendingRenameFolderName: String? = null

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        if (hasMediaPermission()) {
            currentTabIndex = 0
            binding.tabLayout.getTabAt(0)?.select()
            loadLibraryAsync(showToast = true)
            updateStorageBanner()
        } else {
            renderTab()
        }
    }

    private val allFilesAccessLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        updateStorageBanner()
        if (hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) {
            currentTabIndex = 0
            binding.tabLayout.getTabAt(0)?.select()
            loadLibraryAsync(showToast = true)
        }
    }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            try {
                contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_: SecurityException) {
            }
            launchPlayer(uri, uri.lastPathSegment ?: "Local Media")
        }
    }

    private val vaultImportLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris: List<Uri> ->
        if (uris.isNotEmpty()) {
            for (uri in uris) {
                try {
                    contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: SecurityException) {
                }
            }
            MediaScanner.addVaultImportedUris(this, uris)
            Toast.makeText(
                this,
                "Added ${uris.size} file${if (uris.size == 1) "" else "s"} to Private Vault",
                Toast.LENGTH_SHORT
            ).show()
            loadLibraryAsync()
        }
    }

    private val deleteConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        val items = pendingDeleteItems
        pendingDeleteItems = emptyList()
        if (result.resultCode == RESULT_OK && items.isNotEmpty()) {
            for (item in items) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    try {
                        contentResolver.delete(item.uri, null, null)
                    } catch (_: Exception) {
                    }
                }
                MediaScanner.removeUriMetadata(this, item.uri)
            }
            val msg = if (items.size == 1) {
                "Deleted \"${items.first().title}\""
            } else {
                "Deleted ${items.size} files"
            }
            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            loadLibraryAsync()
        }
    }

    private val writeConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        val item = pendingRenameItem
        val targetTitle = pendingRenameTargetTitle
        val targetFolder = pendingRenameFolderName
        pendingRenameItem = null
        pendingRenameTargetTitle = null
        pendingRenameFolderName = null

        if (result.resultCode == RESULT_OK && item != null && !targetTitle.isNullOrBlank()) {
            try {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, targetTitle)
                }
                contentResolver.update(item.uri, values, null, null)
            } catch (_: Exception) {
            }
            MediaScanner.setCustomTitle(this, item.uri, targetTitle)
            if (!targetFolder.isNullOrBlank() && targetFolder != item.folderName) {
                MediaScanner.setCustomFolder(this, item.uri, targetFolder)
            }
            Toast.makeText(this, "Renamed to \"$targetTitle\"", Toast.LENGTH_SHORT).show()
            loadLibraryAsync()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val savedLang = AppPreferences.getAppLanguage(this)
        AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(savedLang))
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        hideShortAudio = AppPreferences.isHideShortAudioEnabled(this)

        adapter = MediaAdapter(
            onMediaClick = { item -> launchPlayerWithContext(item) },
            onFolderClick = { bucket ->
                if (currentTabIndex == 2 && musicSubMode == 0) {
                    selectedMusicFolder = bucket.name
                } else {
                    selectedFolder = bucket.name
                }
                renderTab()
            },
            onEditMediaClick = { item -> showFileEditBottomSheet(item) },
            onEditFolderClick = { bucket -> showFolderEditDialog(bucket) },
            onMoreMediaClick = { item -> showMediaMoreDialog(item) },
            onMoreFolderClick = { bucket -> showFolderMoreDialog(bucket) }
        )

        binding.recyclerMedia.layoutManager = LinearLayoutManager(this)
        binding.recyclerMedia.adapter = adapter

        binding.etSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                searchQuery = s?.toString()?.trim()?.lowercase() ?: ""
                binding.btnClearSearch.visibility =
                    if (searchQuery.isNotEmpty()) View.VISIBLE else View.GONE
                renderTab()
            }
            override fun afterTextChanged(s: Editable?) {}
        })

        binding.btnClearSearch.setOnClickListener {
            binding.etSearch.setText("")
        }

        binding.btnDockTools.setOnClickListener { toggleDrawer("tools") }
        binding.btnDockAdd.setOnClickListener { toggleDrawer("add") }

        binding.btnSortRecent.setOnClickListener { setSortMode("recent") }
        binding.btnSortName.setOnClickListener { setSortMode("name") }
        binding.btnSortSize.setOnClickListener { setSortMode("size") }
        binding.btnFilterFavorites.setOnClickListener {
            favoritesOnly = !favoritesOnly
            updateDrawerUi()
            renderTab()
        }

        binding.chipFilterAll.setOnClickListener {
            favoritesOnly = false
            updateDrawerUi()
            renderTab()
        }
        binding.chipFilterFavorites.setOnClickListener {
            favoritesOnly = true
            updateDrawerUi()
            renderTab()
        }

        binding.btnToggleShortAudio.setOnClickListener {
            hideShortAudio = !hideShortAudio
            AppPreferences.setHideShortAudioEnabled(this, hideShortAudio)
            selectedMusicFolder = null
            renderTab()
        }
        binding.btnToggleShowHidden.setOnClickListener {
            showHiddenMusic = !showHiddenMusic
            selectedMusicFolder = null
            renderTab()
        }
        binding.btnRestoreAllHidden.setOnClickListener {
            AppPreferences.clearAllHiddenAudio(this)
            hideShortAudio = false
            showHiddenMusic = false
            selectedMusicFolder = null
            Toast.makeText(this, "All hidden tracks restored to Music", Toast.LENGTH_SHORT).show()
            renderTab()
        }

        binding.btnScanStorage.setOnClickListener {
            closeDrawers()
            requestFullStorageAccess()
        }

        val openFileClick = View.OnClickListener {
            closeDrawers()
            filePickerLauncher.launch(arrayOf("video/*", "audio/*", "*/*"))
        }
        binding.btnOpenFile.setOnClickListener(openFileClick)
        binding.btnEmptyOpenFile.setOnClickListener(openFileClick)

        binding.btnDownloader.setOnClickListener {
            closeDrawers()
            startActivity(Intent(this, DownloaderActivity::class.java))
        }

        binding.btnSettings.setOnClickListener {
            closeDrawers()
            startActivity(Intent(this, SettingsActivity::class.java))
        }

        binding.btnRescan.setOnClickListener {
            if (hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) {
                loadLibraryAsync(showToast = true)
            } else {
                requestFullStorageAccess()
            }
        }

        binding.btnAllowAllFiles.setOnClickListener {
            requestAllFilesAccessIntent()
        }

        binding.btnStreamUrl.setOnClickListener {
            closeDrawers()
            showStreamUrlDialog()
        }

        binding.btnGrantPermission.setOnClickListener { requestFullStorageAccess() }

        binding.btnBackFolder.setOnClickListener {
            if (currentTabIndex == 2 && musicSubMode == 0) {
                selectedMusicFolder = null
            } else {
                selectedFolder = null
            }
            renderTab()
        }

        binding.btnEditFolder.setOnClickListener {
            if (currentTabIndex == 2 && musicSubMode == 0) {
                val folderName = selectedMusicFolder ?: return@setOnClickListener
                val items = allAudio.filter { !it.isPrivate && it.folderName == folderName }
                val bucket = FolderBucket(
                    name = folderName,
                    count = items.size,
                    videoCount = 0,
                    audioCount = items.size,
                    totalSizeBytes = items.sumOf { it.sizeBytes }
                )
                showFolderEditDialog(bucket)
            } else {
                val folderName = selectedFolder ?: return@setOnClickListener
                val items = allVideos.filter { !it.isPrivate && it.folderName == folderName }
                val bucket = FolderBucket(
                    name = folderName,
                    count = items.size,
                    videoCount = items.size,
                    audioCount = 0,
                    totalSizeBytes = items.sumOf { it.sizeBytes }
                )
                showFolderEditDialog(bucket)
            }
        }

        binding.tabLayout.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab) {
                currentTabIndex = tab.position
                selectedFolder = null
                selectedMusicFolder = null
                closeDrawers()
                if (currentTabIndex != 3) {
                    vaultPinBuffer = ""
                    updatePinDots()
                }
                renderTab()
            }

            override fun onTabUnselected(tab: TabLayout.Tab) {}
            override fun onTabReselected(tab: TabLayout.Tab) {
                closeDrawers()
                if (tab.position == 3 && !vaultUnlocked) {
                    renderTab()
                }
            }
        })

        binding.btnMusicSpotify.setOnClickListener {
            musicSubMode = 1
            selectedMusicFolder = null
            renderTab()
        }
        binding.btnMusicLocal.setOnClickListener {
            musicSubMode = 0
            selectedMusicFolder = null
            renderTab()
        }
        binding.btnSpotifyHome.setOnClickListener {
            binding.spotifyWebView.loadUrl("https://open.spotify.com")
        }
        binding.btnSpotifyReload.setOnClickListener {
            binding.spotifyWebView.reload()
        }

        setupVaultControls()
        setupSpotifyWebView()
        setupMiniPlayerControls()
        updateSortButtonsUi()
        updateDrawerUi()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (activeDrawer != null) {
                    closeDrawers()
                } else if (currentTabIndex == 2 && musicSubMode == 1 && binding.spotifyWebView.canGoBack()) {
                    binding.spotifyWebView.goBack()
                } else if (currentTabIndex == 0 && selectedFolder != null) {
                    selectedFolder = null
                    renderTab()
                } else if (currentTabIndex == 2 && musicSubMode == 0 && selectedMusicFolder != null) {
                    selectedMusicFolder = null
                    renderTab()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        updateStorageBanner()
        if (hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) {
            loadLibraryAsync()
        } else {
            requestFullStorageAccess()
        }
    }

    private fun toggleDrawer(target: String) {
        activeDrawer = if (activeDrawer == target) null else target
        updateDrawerUi()
    }

    private fun closeDrawers() {
        if (activeDrawer != null) {
            activeDrawer = null
            updateDrawerUi()
        }
    }

    private fun updateDrawerUi() {
        binding.drawerTools.visibility = if (activeDrawer == "tools") View.VISIBLE else View.GONE
        binding.drawerAdd.visibility = if (activeDrawer == "add") View.VISIBLE else View.GONE

        binding.btnDockTools.setBackgroundResource(
            if (activeDrawer == "tools") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
        )
        ImageViewCompat.setImageTintList(
            binding.btnDockTools,
            ColorStateList.valueOf(
                ContextCompat.getColor(
                    this,
                    if (activeDrawer == "tools") R.color.mx_ink_dark else R.color.mx_primary_light
                )
            )
        )
        binding.btnDockAdd.setBackgroundResource(
            if (activeDrawer == "add") R.drawable.bg_btn_gradient_rose else R.drawable.bg_btn_gradient_amber
        )
        ImageViewCompat.setImageTintList(
            binding.btnDockAdd,
            ColorStateList.valueOf(
                ContextCompat.getColor(
                    this,
                    if (activeDrawer == "add") R.color.mx_text_primary else R.color.mx_ink_dark
                )
            )
        )
        binding.btnFilterFavorites.setBackgroundResource(
            if (favoritesOnly) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.btnFilterFavorites.setImageResource(
            if (favoritesOnly) R.drawable.ic_star else R.drawable.ic_star_outline
        )
        ImageViewCompat.setImageTintList(
            binding.btnFilterFavorites,
            ColorStateList.valueOf(
                ContextCompat.getColor(
                    this,
                    if (favoritesOnly) R.color.mx_ink_dark else R.color.mx_amber
                )
            )
        )
    }

    private fun setSortMode(mode: String) {
        sortMode = mode
        updateSortButtonsUi()
        renderTab()
    }

    private fun updateSortButtonsUi() {
        val activeColor = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val mutedColor = ContextCompat.getColor(this, R.color.mx_text_muted)

        binding.btnSortRecent.setBackgroundResource(
            if (sortMode == "recent") R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.btnSortRecent.setTextColor(if (sortMode == "recent") activeColor else mutedColor)

        binding.btnSortName.setBackgroundResource(
            if (sortMode == "name") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
        )
        binding.btnSortName.setTextColor(if (sortMode == "name") activeColor else mutedColor)

        binding.btnSortSize.setBackgroundResource(
            if (sortMode == "size") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
        )
        binding.btnSortSize.setTextColor(if (sortMode == "size") activeColor else mutedColor)
    }

    private fun sortMediaList(items: List<MediaItemModel>): List<MediaItemModel> {
        return when (sortMode) {
            "name" -> items.sortedBy { it.title.lowercase() }
            "size" -> items.sortedByDescending { it.sizeBytes }
            else -> items.sortedByDescending { it.dateAddedSec }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupSpotifyWebView() {
        val blockedHosts = setOf(
            "doubleclick.net",
            "googlesyndication.com",
            "google-analytics.com",
            "googletagmanager.com",
            "scorecardresearch.com",
            "pubmatic.com",
            "adnxs.com",
            "criteo.com"
        )
        val wv = binding.spotifyWebView
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = 100
            layoutAlgorithm = WebSettings.LayoutAlgorithm.TEXT_AUTOSIZING
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString =
                "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36"
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(wv, true)
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val protectedMedia = request.resources.filter {
                    it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
                }.toTypedArray()
                if (protectedMedia.isNotEmpty()) {
                    request.grant(protectedMedia)
                } else {
                    request.deny()
                }
            }
        }
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val host = request?.url?.host?.lowercase() ?: ""
                if (blockedHosts.any { host == it || host.endsWith(".$it") }) {
                    return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url?.toString() ?: return false
                return !(url.startsWith("https://") || url.startsWith("http://"))
            }

            @Deprecated("Required for API 23 WebView fallback")
            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                val safeUrl = url ?: return false
                return !(safeUrl.startsWith("https://") || safeUrl.startsWith("http://"))
            }
        }
    }

    override fun onStart() {
        super.onStart()
        connectMiniController()
    }

    override fun onResume() {
        super.onResume()
        updateStorageBanner()
        updateMiniPlayerUi()
        if (allVideos.isNotEmpty() || allAudio.isNotEmpty()) {
            renderTab()
        }
        if ((hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) &&
            AppPreferences.isAutoScanEnabled(this)
        ) {
            loadLibraryAsync()
        }
    }

    override fun onStop() {
        super.onStop()
        disconnectMiniController()
    }

    private fun setupMiniPlayerControls() {
        binding.miniPlayerBar.setOnClickListener {
            val ctrl = miniController ?: return@setOnClickListener
            if (ctrl.mediaItemCount == 0) return@setOnClickListener
            startActivity(
                Intent(this, PlayerActivity::class.java).apply {
                    putExtra(PlayerActivity.EXTRA_RESUME_ACTIVE_SESSION, true)
                }
            )
        }

        binding.btnMiniPlayPause.setOnClickListener {
            val ctrl = miniController ?: return@setOnClickListener
            if (ctrl.isPlaying) {
                ctrl.pause()
            } else {
                ctrl.play()
            }
            updateMiniPlayerUi()
        }

        binding.btnMiniPrev.setOnClickListener {
            val ctrl = miniController ?: return@setOnClickListener
            if (ctrl.mediaItemCount == 0) return@setOnClickListener
            if (ctrl.hasPreviousMediaItem()) {
                ctrl.seekToPreviousMediaItem()
            } else {
                ctrl.seekTo(ctrl.mediaItemCount - 1, 0L)
            }
            updateMiniPlayerUi()
        }

        binding.btnMiniNext.setOnClickListener {
            val ctrl = miniController ?: return@setOnClickListener
            if (ctrl.mediaItemCount == 0) return@setOnClickListener
            if (ctrl.hasNextMediaItem()) {
                ctrl.seekToNextMediaItem()
            } else {
                ctrl.seekTo(0, 0L)
            }
            updateMiniPlayerUi()
        }

        binding.btnMiniClose.setOnClickListener {
            val ctrl = miniController
            if (ctrl != null) {
                ctrl.sendCustomCommand(
                    SessionCommand(PlaybackService.ACTION_STOP_PLAYBACK, Bundle.EMPTY),
                    Bundle.EMPTY
                )
            }
            miniHandler.removeCallbacks(miniProgressRunnable)
            binding.miniPlayerBar.visibility = View.GONE
        }
    }

    private fun connectMiniController() {
        if (miniControllerFuture != null) return
        val sessionToken = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        val future = MediaController.Builder(this, sessionToken).buildAsync()
        miniControllerFuture = future
        future.addListener({
            val ctrl = try {
                future.get()
            } catch (_: Exception) {
                null
            } ?: return@addListener
            miniController = ctrl
            ctrl.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(playbackState: Int) {
                    updateMiniPlayerUi()
                }

                override fun onIsPlayingChanged(isPlaying: Boolean) {
                    updateMiniPlayerUi()
                    miniHandler.removeCallbacks(miniProgressRunnable)
                    if (isPlaying) {
                        miniHandler.post(miniProgressRunnable)
                    }
                }

                override fun onMediaItemTransition(mediaItem: androidx.media3.common.MediaItem?, reason: Int) {
                    updateMiniPlayerUi()
                }

                override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
                    updateMiniPlayerUi()
                }
            })
            updateMiniPlayerUi()
            if (ctrl.isPlaying) {
                miniHandler.removeCallbacks(miniProgressRunnable)
                miniHandler.post(miniProgressRunnable)
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun disconnectMiniController() {
        miniHandler.removeCallbacks(miniProgressRunnable)
        miniControllerFuture?.let { MediaController.releaseFuture(it) }
        miniControllerFuture = null
        miniController = null
    }

    private fun updateMiniPlayerUi() {
        val ctrl = miniController
        if (ctrl == null || ctrl.mediaItemCount == 0 || ctrl.playbackState == Player.STATE_IDLE || ctrl.playbackState == Player.STATE_ENDED) {
            binding.miniPlayerBar.visibility = View.GONE
            updateLastResumeFab()
            return
        }
        val currentItem = ctrl.currentMediaItem
        val isAudio = currentItem?.mediaMetadata?.extras?.getBoolean(PlaybackService.EXTRA_IS_AUDIO, false)
            ?: (currentItem?.mediaMetadata?.mediaType == MediaMetadata.MEDIA_TYPE_MUSIC)
        val allowMini = isAudio || AppPreferences.isVideoBgPlayEnabled(this) || ctrl.isPlaying
        if (!allowMini) {
            binding.miniPlayerBar.visibility = View.GONE
            updateLastResumeFab()
            return
        }

        binding.miniPlayerBar.visibility = View.VISIBLE
        binding.fabLastResume.visibility = View.GONE
        val title = currentItem?.mediaMetadata?.title?.toString()?.takeIf { it.isNotBlank() } ?: "Now Playing"
        val pos = ctrl.currentPosition.coerceAtLeast(0L)
        val dur = ctrl.duration.takeIf { it > 0L } ?: 0L
        val statusLabel = if (ctrl.isPlaying) "Playing" else "Paused"
        val durLabel = if (dur > 0L) MediaFormatter.formatDuration(dur) else "--:--"

        binding.tvMiniTitle.text = title
        binding.tvMiniSubtitle.text = "$statusLabel · ${MediaFormatter.formatDuration(pos)} / $durLabel"
        binding.pbMiniProgress.progress = if (dur > 0L) ((pos * 1000L) / dur).toInt().coerceIn(0, 1000) else 0

        val accentColor = ContextCompat.getColor(
            this,
            if (isAudio) R.color.mx_emerald else R.color.mx_primary_light
        )
        binding.ivMiniArt.setImageResource(if (isAudio) R.drawable.ic_music else R.drawable.ic_headphones)
        ImageViewCompat.setImageTintList(binding.ivMiniArt, ColorStateList.valueOf(accentColor))
        binding.pbMiniProgress.progressTintList = ColorStateList.valueOf(accentColor)

        binding.btnMiniPlayPause.setImageResource(
            if (ctrl.isPlaying) R.drawable.ic_pause else R.drawable.ic_play
        )
        val hasQueue = ctrl.mediaItemCount > 1
        binding.btnMiniPrev.alpha = if (hasQueue) 1f else 0.45f
        binding.btnMiniNext.alpha = if (hasQueue) 1f else 0.45f
    }

    private fun updateStorageBanner() {
        val showSpotify = currentTabIndex == 2 && musicSubMode == 1
        val isLockedVault = currentTabIndex == 3 && !vaultUnlocked
        binding.bannerFullStorage.visibility =
            if (!showSpotify && !isLockedVault && !MediaScanner.hasFullAllFilesAccess()) {
                View.VISIBLE
            } else {
                View.GONE
            }
    }

    private fun requiredPermissions(): Array<String> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO)
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
    }

    private fun hasMediaPermission(): Boolean {
        return requiredPermissions().all { perm ->
            ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun requestFullStorageAccess() {
        if (!hasMediaPermission()) {
            permissionLauncher.launch(requiredPermissions())
        } else if (!MediaScanner.hasFullAllFilesAccess()) {
            requestAllFilesAccessIntent()
        } else {
            loadLibraryAsync(showToast = true)
        }
    }

    private fun requestAllFilesAccessIntent() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !MediaScanner.hasFullAllFilesAccess()) {
            try {
                val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                    data = Uri.parse("package:$packageName")
                }
                allFilesAccessLauncher.launch(intent)
            } catch (_: Exception) {
                val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)
                allFilesAccessLauncher.launch(fallback)
            }
        }
    }

    private fun loadLibraryAsync(showToast: Boolean = false) {
        lifecycleScope.launch {
            val (videos, audio) = withContext(Dispatchers.IO) {
                MediaScanner.scanVideos(this@MainActivity) to MediaScanner.scanAudio(this@MainActivity)
            }
            allVideos = videos
            allAudio = audio
            if (selectedFolder != null) {
                val stillExists = videos.any { !it.isPrivate && it.folderName == selectedFolder }
                if (!stillExists) {
                    selectedFolder = null
                }
            }
            if (selectedMusicFolder != null) {
                val stillExists = audio.any { !it.isPrivate && it.folderName == selectedMusicFolder }
                if (!stillExists) {
                    selectedMusicFolder = null
                }
            }
            renderTab()
            if (showToast) {
                val folders = MediaScanner.groupByFolder(videos).size
                Toast.makeText(
                    this@MainActivity,
                    "Auto-detected ${videos.size} videos in $folders folders & ${audio.size} audio files",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun matchesSearch(item: MediaItemModel): Boolean {
        if (favoritesOnly && !AppPreferences.isFavorite(this, item.uri.toString())) return false
        if (searchQuery.isEmpty()) return true
        return item.title.lowercase().contains(searchQuery) ||
            item.folderName.lowercase().contains(searchQuery) ||
            item.codec.lowercase().contains(searchQuery)
    }

    private fun updateDockTabColors() {
        val tabColors = intArrayOf(
            ContextCompat.getColor(this, R.color.mx_amber),
            ContextCompat.getColor(this, R.color.mx_cyan),
            ContextCompat.getColor(this, R.color.mx_emerald),
            ContextCompat.getColor(this, R.color.mx_rose)
        )
        val mutedColor = ContextCompat.getColor(this, R.color.mx_text_muted)
        val activeColor = tabColors[currentTabIndex.coerceIn(0, tabColors.lastIndex)]

        binding.tabLayout.tabIconTint = null
        binding.tabLayout.setSelectedTabIndicatorColor(activeColor)
        binding.tabLayout.setTabTextColors(mutedColor, activeColor)

        val vaultTab = binding.tabLayout.getTabAt(3)
        vaultTab?.setIcon(if (vaultUnlocked) R.drawable.ic_lock_open else R.drawable.ic_lock)

        for (idx in 0 until binding.tabLayout.tabCount) {
            val tab = binding.tabLayout.getTabAt(idx) ?: continue
            val icon = tab.icon?.mutate() ?: continue
            val tint = if (idx == currentTabIndex) tabColors[idx] else mutedColor
            DrawableCompat.setTint(icon, tint)
            tab.icon = icon
        }
    }

    private fun renderTab() {
        updateDockTabColors()
        val isVideoFolderInside = currentTabIndex == 0 && selectedFolder != null
        val isMusicFolderInside = currentTabIndex == 2 && musicSubMode == 0 && selectedMusicFolder != null
        val isFolderInside = isVideoFolderInside || isMusicFolderInside
        binding.folderBreadcrumbBar.visibility = if (isFolderInside) View.VISIBLE else View.GONE
        binding.tvCurrentFolder.text = if (isMusicFolderInside) selectedMusicFolder ?: "" else selectedFolder ?: ""

        val isMusicTab = currentTabIndex == 2
        binding.musicSubBar.visibility = if (isMusicTab) View.VISIBLE else View.GONE

        if (isMusicTab) {
            val activeEmerald = ContextCompat.getColor(this, R.color.mx_emerald)
            val activeAmber = ContextCompat.getColor(this, R.color.mx_primary)
            val activeInk = ContextCompat.getColor(this, R.color.mx_ink_dark)
            val primaryText = ContextCompat.getColor(this, R.color.mx_text_primary)
            val inactiveBg = Color.TRANSPARENT

            binding.btnMusicSpotify.backgroundTintList =
                ColorStateList.valueOf(if (musicSubMode == 1) activeEmerald else inactiveBg)
            binding.btnMusicSpotify.setTextColor(if (musicSubMode == 1) activeInk else primaryText)
            binding.btnMusicSpotify.iconTint =
                ColorStateList.valueOf(if (musicSubMode == 1) activeInk else primaryText)

            binding.btnMusicLocal.backgroundTintList =
                ColorStateList.valueOf(if (musicSubMode == 0) activeAmber else inactiveBg)
            binding.btnMusicLocal.setTextColor(if (musicSubMode == 0) activeInk else primaryText)
            binding.btnMusicLocal.iconTint =
                ColorStateList.valueOf(if (musicSubMode == 0) activeInk else primaryText)
        }

        val showSpotify = isMusicTab && musicSubMode == 1
        val isLockedVault = currentTabIndex == 3 && !vaultUnlocked
        binding.spotifyContainer.visibility = if (showSpotify) View.VISIBLE else View.GONE
        binding.vaultLockContainer.visibility = if (isLockedVault) View.VISIBLE else View.GONE
        binding.vaultUnlockedBar.visibility =
            if (currentTabIndex == 3 && vaultUnlocked) View.VISIBLE else View.GONE

        if (isLockedVault) {
            binding.btnResetVaultPin.visibility =
                if (MediaScanner.getVaultPin(this) != "1234") View.VISIBLE else View.GONE
        }

        // Update read-only top header typography
        when (currentTabIndex) {
            0 -> {
                if (selectedFolder != null) {
                    binding.tvSectionTitle.text = selectedFolder
                } else {
                    binding.tvSectionTitle.text = "Auto-Detected Folders"
                }
            }
            1 -> binding.tvSectionTitle.text = "All Videos"
            2 -> binding.tvSectionTitle.text = when {
                musicSubMode == 1 -> "Spotify Web"
                selectedMusicFolder != null -> selectedMusicFolder
                else -> "Music Folders"
            }
            3 -> binding.tvSectionTitle.text =
                if (vaultUnlocked) "Private Vault" else "Vault Locked"
        }

        if (showSpotify) {
            binding.tvSectionCount.text = "Web Stream"
            binding.bannerFullStorage.visibility = View.GONE
            binding.libraryColumn.visibility = View.GONE
            binding.emptyContainer.visibility = View.GONE
            if (!spotifyLoadedOnce) {
                spotifyLoadedOnce = true
                binding.spotifyWebView.loadUrl("https://open.spotify.com")
            }
            updateLastResumeFab()
            return
        }

        if (isLockedVault) {
            val privateTotal = (allVideos + allAudio).count { it.isPrivate }
            binding.tvSectionCount.text = "$privateTotal hidden"
            binding.bannerFullStorage.visibility = View.GONE
            binding.libraryColumn.visibility = View.GONE
            binding.emptyContainer.visibility = View.GONE
            updatePinDots()
            updateLastResumeFab()
            return
        }

        updateStorageBanner()
        binding.libraryColumn.visibility = View.VISIBLE
        binding.recyclerMedia.visibility = View.VISIBLE

        val publicItems = (allVideos + allAudio).filter { !it.isPrivate }
        val favCount = publicItems.count { AppPreferences.isFavorite(this, it.uri.toString()) }
        val showFilterChips = currentTabIndex != 3 && publicItems.isNotEmpty()
        binding.quickFilterStrip.visibility = if (showFilterChips) View.VISIBLE else View.GONE
        binding.chipFilterAll.text = "All (${publicItems.size})"
        binding.chipFilterFavorites.text = "★ Favorites ($favCount)"
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val lightText = ContextCompat.getColor(this, R.color.mx_text_primary)
        binding.chipFilterAll.setBackgroundResource(
            if (!favoritesOnly) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.chipFilterAll.setTextColor(if (!favoritesOnly) inkDark else lightText)
        binding.chipFilterFavorites.setBackgroundResource(
            if (favoritesOnly) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.chipFilterFavorites.setTextColor(if (favoritesOnly) inkDark else lightText)

        // Update Continue Watching Spotlight hero on Folders root (prioritizing last played)
        val lastUri = AppPreferences.getLastPlayedUri(this)
        val spotlightItem = if (currentTabIndex == 0 && selectedFolder == null && !favoritesOnly && searchQuery.isEmpty()) {
            allVideos.firstOrNull {
                !it.isPrivate && it.uri.toString() == lastUri && AppPreferences.getResumePosition(this, it.uri.toString()) > 0L
            } ?: allVideos
                .filter { !it.isPrivate && it.durationMs > 0L && AppPreferences.getResumePosition(this, it.uri.toString()) > 0L }
                .maxByOrNull { AppPreferences.getResumePosition(this, it.uri.toString()) }
        } else null
        updateSpotlightCard(spotlightItem)
        updateLastResumeFab()

        // Update Music Hide Unwanted Audio Bar
        val showMusicFilters = isMusicTab && musicSubMode == 0
        val publicAudio = allAudio.filter { !it.isPrivate }
        val hiddenAudioCount = publicAudio.count {
            AppPreferences.isAudioHidden(this, it.uri.toString(), it.title, it.folderName, it.durationMs)
        }
        binding.musicFilterBar.visibility = if (showMusicFilters) View.VISIBLE else View.GONE
        if (showMusicFilters) {
            binding.btnToggleShortAudio.setBackgroundResource(
                if (hideShortAudio) R.drawable.bg_btn_gradient_emerald else R.drawable.bg_icon_btn
            )
            binding.btnToggleShortAudio.setTextColor(if (hideShortAudio) inkDark else lightText)

            binding.btnToggleShowHidden.text =
                if (showHiddenMusic) "Viewing Hidden ($hiddenAudioCount)" else "Hidden ($hiddenAudioCount)"
            binding.btnToggleShowHidden.setBackgroundResource(
                if (showHiddenMusic) R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
            )
            binding.btnToggleShowHidden.setTextColor(if (showHiddenMusic) inkDark else lightText)

            binding.btnRestoreAllHidden.visibility =
                if (showHiddenMusic && hiddenAudioCount > 0) View.VISIBLE else View.GONE
        }

        val rows: List<LibraryRow> = when (currentTabIndex) {
            0 -> {
                val folder = selectedFolder
                if (folder == null) {
                    val sourceVideos = if (favoritesOnly) {
                        allVideos.filter { AppPreferences.isFavorite(this, it.uri.toString()) }
                    } else {
                        allVideos
                    }
                    val buckets = MediaScanner.groupByFolder(sourceVideos)
                        .filter { searchQuery.isEmpty() || it.name.lowercase().contains(searchQuery) }
                        .let { list ->
                            when (sortMode) {
                                "size" -> list.sortedByDescending { it.totalSizeBytes }
                                else -> list.sortedBy { it.name.lowercase() }
                            }
                        }
                    binding.tvSectionCount.text = "${buckets.size} ${if (buckets.size == 1) "folder" else "folders"}"
                    buckets.map { LibraryRow.FolderRow(it) }
                } else {
                    val items = sortMediaList(
                        allVideos.filter { !it.isPrivate && it.folderName == folder && matchesSearch(it) }
                    )
                    binding.tvSectionCount.text = "${items.size} ${if (items.size == 1) "video" else "videos"}"
                    items.map { LibraryRow.MediaRow(it) }
                }
            }
            1 -> {
                val items = sortMediaList(allVideos.filter { !it.isPrivate && matchesSearch(it) })
                binding.tvSectionCount.text = "${items.size} ${if (items.size == 1) "video" else "videos"}"
                items.map { LibraryRow.MediaRow(it) }
            }
            2 -> {
                val filteredAudio = publicAudio.filter { item ->
                    val isHidden = AppPreferences.isAudioHidden(
                        this,
                        item.uri.toString(),
                        item.title,
                        item.folderName,
                        item.durationMs
                    )
                    if (showHiddenMusic) isHidden else !isHidden
                }
                val folder = selectedMusicFolder
                if (folder == null) {
                    val sourceAudio = if (favoritesOnly) {
                        filteredAudio.filter { AppPreferences.isFavorite(this, it.uri.toString()) }
                    } else {
                        filteredAudio
                    }
                    val buckets = MediaScanner.groupByFolder(emptyList(), sourceAudio)
                        .filter { searchQuery.isEmpty() || it.name.lowercase().contains(searchQuery) }
                        .let { list ->
                            when (sortMode) {
                                "size" -> list.sortedByDescending { it.totalSizeBytes }
                                else -> list.sortedBy { it.name.lowercase() }
                            }
                        }
                    binding.tvSectionCount.text = "${buckets.size} ${if (buckets.size == 1) "folder" else "folders"}"
                    buckets.map { LibraryRow.FolderRow(it) }
                } else {
                    val items = sortMediaList(
                        filteredAudio.filter { it.folderName == folder && matchesSearch(it) }
                    )
                    binding.tvSectionCount.text = "${items.size} ${if (items.size == 1) "track" else "tracks"}"
                    items.map { LibraryRow.MediaRow(it) }
                }
            }
            3 -> {
                val vaultItems = sortMediaList(
                    (allVideos + allAudio).filter { it.isPrivate && matchesSearch(it) }
                )
                binding.tvSectionCount.text = "${vaultItems.size} hidden"
                vaultItems.map { LibraryRow.MediaRow(it) }
            }
            else -> emptyList()
        }

        activePlayableQueue = rows.filterIsInstance<LibraryRow.MediaRow>().map { it.item }
        adapter.submitRows(rows)
        val isEmpty = rows.isEmpty()
        val missingPermission = !hasMediaPermission() && !MediaScanner.hasFullAllFilesAccess()
        binding.recyclerMedia.visibility = if (isEmpty) View.GONE else View.VISIBLE
        binding.emptyContainer.visibility = if (isEmpty) View.VISIBLE else View.GONE
        binding.btnGrantPermission.visibility = if (missingPermission && currentTabIndex != 3) View.VISIBLE else View.GONE
        binding.btnEmptyOpenFile.visibility = if (currentTabIndex == 3) View.GONE else View.VISIBLE
        binding.tvEmptyMessage.text = when {
            currentTabIndex == 3 -> "Your Private Vault is empty.\nTap \"+ Import\" or \"Add from Library\" below, or open the 3-dot menu on any file to move it to Vault."
            currentTabIndex == 2 && hiddenAudioCount > 0 && !showHiddenMusic -> "$hiddenAudioCount audio file(s) are currently hidden.\nTap \"Hidden ($hiddenAudioCount)\" above to inspect or restore them."
            missingPermission -> getString(R.string.empty_media)
            else -> "No media files found in this view.\nTap \"+ Scan Folders\" in the bottom dock or pick a file."
        }
    }

    private fun setupVaultControls() {
        val digitButtons = listOf(
            binding.btnPin0 to "0",
            binding.btnPin1 to "1",
            binding.btnPin2 to "2",
            binding.btnPin3 to "3",
            binding.btnPin4 to "4",
            binding.btnPin5 to "5",
            binding.btnPin6 to "6",
            binding.btnPin7 to "7",
            binding.btnPin8 to "8",
            binding.btnPin9 to "9"
        )
        digitButtons.forEach { (view, digit) ->
            view.setOnClickListener { appendVaultDigit(digit) }
        }
        binding.btnPinClear.setOnClickListener {
            vaultPinBuffer = ""
            binding.tvVaultPinError.visibility = View.INVISIBLE
            updatePinDots()
        }
        binding.btnPinBackspace.setOnClickListener {
            if (vaultPinBuffer.isNotEmpty()) {
                vaultPinBuffer = vaultPinBuffer.dropLast(1)
            }
            binding.tvVaultPinError.visibility = View.INVISIBLE
            updatePinDots()
        }
        binding.btnResetVaultPin.setOnClickListener {
            AlertDialog.Builder(this)
                .setTitle("Reset Vault PIN?")
                .setMessage("This resets your Private Vault PIN back to the default 1234.")
                .setPositiveButton("Reset to 1234") { _, _ ->
                    MediaScanner.setVaultPin(this, "1234")
                    vaultPinBuffer = ""
                    binding.tvVaultPinError.visibility = View.INVISIBLE
                    updatePinDots()
                    binding.btnResetVaultPin.visibility = View.GONE
                    Toast.makeText(this, "Vault PIN reset to 1234", Toast.LENGTH_SHORT).show()
                }
                .setNegativeButton("Cancel", null)
                .show()
        }
        binding.btnLockVault.setOnClickListener {
            vaultUnlocked = false
            vaultPinBuffer = ""
            binding.tvVaultPinError.visibility = View.INVISIBLE
            renderTab()
        }
        binding.btnChangeVaultPin.setOnClickListener { showChangePinDialog() }
        binding.btnVaultImport.setOnClickListener {
            vaultImportLauncher.launch(arrayOf("video/*", "audio/*", "*/*"))
        }
        binding.btnVaultAddLib.setOnClickListener { showAddLibraryToVaultDialog() }
    }

    private fun appendVaultDigit(digit: String) {
        if (vaultPinBuffer.length >= 4) return
        binding.tvVaultPinError.visibility = View.INVISIBLE
        vaultPinBuffer += digit
        updatePinDots()
        if (vaultPinBuffer.length == 4) {
            if (vaultPinBuffer == MediaScanner.getVaultPin(this)) {
                vaultPinBuffer = ""
                vaultUnlocked = true
                updatePinDots()
                renderTab()
            } else {
                vaultPinBuffer = ""
                updatePinDots()
                binding.tvVaultPinError.text = "Incorrect PIN · Default 1234"
                binding.tvVaultPinError.visibility = View.VISIBLE
                ObjectAnimator.ofFloat(
                    binding.vaultDotsRow,
                    "translationX",
                    0f, -18f, 18f, -12f, 12f, -6f, 6f, 0f
                ).setDuration(260).start()
            }
        }
    }

    private fun updatePinDots() {
        val dots = listOf(binding.pinDot1, binding.pinDot2, binding.pinDot3, binding.pinDot4)
        dots.forEachIndexed { index, dot ->
            dot.setBackgroundResource(
                if (index < vaultPinBuffer.length) R.drawable.bg_pin_dot_filled
                else R.drawable.bg_pin_dot_empty
            )
        }
    }

    private fun showChangePinDialog() {
        val input = EditText(this).apply {
            hint = "Enter new 4-digit PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        AlertDialog.Builder(this)
            .setTitle("Change Vault PIN")
            .setView(input)
            .setPositiveButton("Save PIN") { _, _ ->
                val newPin = input.text.toString().trim()
                if (newPin.length == 4 && newPin.all { it.isDigit() }) {
                    MediaScanner.setVaultPin(this, newPin)
                    Toast.makeText(this, "Vault PIN updated", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(this, "PIN must be exactly 4 digits", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showAddLibraryToVaultDialog() {
        val publicItems = (allVideos + allAudio).filter { !it.isPrivate }
        if (publicItems.isEmpty()) {
            Toast.makeText(this, "All detected media files are already in the Vault.", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = publicItems.map { "${it.title} (${it.codec})" }.toTypedArray()
        val checked = BooleanArray(publicItems.size)

        AlertDialog.Builder(this)
            .setTitle("Hide Files in Private Vault")
            .setMultiChoiceItems(labels, checked) { _, which, isChecked ->
                checked[which] = isChecked
            }
            .setPositiveButton("Hide Selected") { _, _ ->
                var addedCount = 0
                for (i in publicItems.indices) {
                    if (checked[i]) {
                        MediaScanner.setUriPrivate(this, publicItems[i].uri, true)
                        addedCount++
                    }
                }
                if (addedCount > 0) {
                    Toast.makeText(
                        this,
                        "Moved $addedCount file${if (addedCount == 1) "" else "s"} to Private Vault",
                        Toast.LENGTH_SHORT
                    ).show()
                    loadLibraryAsync()
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showFileEditBottomSheet(item: MediaItemModel) {
        val sheetBinding = BottomSheetFileEditBinding.inflate(layoutInflater)
        val dialog = BottomSheetDialog(this)
        dialog.setContentView(sheetBinding.root)
        dialog.setOnShowListener {
            val bottomSheet = dialog.findViewById<View>(com.google.android.material.R.id.design_bottom_sheet)
            bottomSheet?.setBackgroundColor(Color.TRANSPARENT)
        }

        val uriKey = item.uri.toString()
        sheetBinding.ivSheetTypeIcon.setImageResource(
            if (item.isAudio) R.drawable.ic_music else R.drawable.ic_video
        )
        ImageViewCompat.setImageTintList(
            sheetBinding.ivSheetTypeIcon,
            ColorStateList.valueOf(
                ContextCompat.getColor(
                    this,
                    if (item.isAudio) R.color.mx_emerald else R.color.mx_primary_light
                )
            )
        )
        val dur = if (item.durationMs > 0) "${MediaFormatter.formatDuration(item.durationMs)} · " else ""
        sheetBinding.tvSheetMeta.text =
            "${item.codec} · $dur${MediaFormatter.formatSize(item.sizeBytes)}"

        sheetBinding.etSheetRename.setText(item.title)
        sheetBinding.etSheetRename.setSelection(item.title.length)
        sheetBinding.etSheetFolder.setText(item.folderName)

        val isFavNow = AppPreferences.isFavorite(this, uriKey)
        sheetBinding.btnSheetFavorite.text =
            if (isFavNow) "★ Favorited" else "☆ Add Favorite"

        if (item.isAudio) {
            val hiddenNow = AppPreferences.isAudioHidden(
                this,
                uriKey,
                item.title,
                item.folderName,
                item.durationMs
            )
            sheetBinding.btnSheetHideMusic.visibility = View.VISIBLE
            sheetBinding.btnSheetHideMusic.text =
                if (hiddenNow) "Show in Music" else "Hide from Music"
            sheetBinding.btnSheetHideMusic.setOnClickListener {
                dialog.dismiss()
                toggleHideAudioItem(item)
            }
        } else {
            sheetBinding.btnSheetHideMusic.visibility = View.GONE
        }

        sheetBinding.btnSheetFavorite.setOnClickListener {
            val added = AppPreferences.toggleFavorite(this, uriKey)
            dialog.dismiss()
            Toast.makeText(
                this,
                if (added) "Added to Favorites" else "Removed from Favorites",
                Toast.LENGTH_SHORT
            ).show()
            renderTab()
        }

        sheetBinding.btnSheetVault.text =
            if (item.isPrivate) "Unhide from Vault" else "Move to Vault"

        sheetBinding.btnSheetSave.setOnClickListener {
            val newTitle = sheetBinding.etSheetRename.text.toString().trim()
            val newFolder = sheetBinding.etSheetFolder.text.toString().trim()
            if (newTitle.isEmpty()) {
                Toast.makeText(this, "File name cannot be empty", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }

            var targetUri = item.uri
            var didAnything = false

            if (newTitle != item.title) {
                when (val outcome = MediaScanner.renameMediaItem(this, item, newTitle)) {
                    is RenameOutcome.Renamed -> {
                        targetUri = outcome.updatedUri ?: item.uri
                        didAnything = true
                    }
                    is RenameOutcome.RequiresUserConsent -> {
                        pendingRenameItem = item
                        pendingRenameTargetTitle = outcome.targetTitle
                        pendingRenameFolderName = if (newFolder.isNotEmpty() && newFolder != item.folderName) newFolder else null
                        dialog.dismiss()
                        writeConsentLauncher.launch(
                            IntentSenderRequest.Builder(outcome.intentSender).build()
                        )
                        return@setOnClickListener
                    }
                    is RenameOutcome.Failed -> {
                        Toast.makeText(this, outcome.reason, Toast.LENGTH_SHORT).show()
                        return@setOnClickListener
                    }
                }
            }

            if (newFolder.isNotEmpty() && newFolder != item.folderName) {
                MediaScanner.setCustomFolder(this, targetUri, newFolder)
                didAnything = true
            }

            dialog.dismiss()
            if (didAnything) {
                Toast.makeText(this, "File updated", Toast.LENGTH_SHORT).show()
                loadLibraryAsync()
            }
        }

        sheetBinding.btnSheetPlay.setOnClickListener {
            dialog.dismiss()
            launchPlayerWithContext(item)
        }

        sheetBinding.btnSheetVault.setOnClickListener {
            val movedToPrivate = MediaScanner.togglePrivateUri(this, item.uri)
            dialog.dismiss()
            Toast.makeText(
                this,
                if (movedToPrivate) "Moved to Private Vault" else "Restored from Private Vault",
                Toast.LENGTH_SHORT
            ).show()
            loadLibraryAsync()
        }

        sheetBinding.btnSheetDelete.setOnClickListener {
            dialog.dismiss()
            confirmAndDeleteMedia(item)
        }

        dialog.show()
    }

    private fun toggleHideAudioItem(item: MediaItemModel) {
        val uriKey = item.uri.toString()
        val isCurrentlyHidden = AppPreferences.isAudioHidden(
            this,
            uriKey,
            item.title,
            item.folderName,
            item.durationMs
        )
        if (isCurrentlyHidden) {
            AppPreferences.setAudioUriHidden(this, uriKey, false)
            AppPreferences.setAudioFolderHidden(this, item.folderName, false)
            if (hideShortAudio && AppPreferences.isUnwantedAudioClip(item.title, item.folderName, item.durationMs)) {
                hideShortAudio = false
                AppPreferences.setHideShortAudioEnabled(this, false)
            }
            Toast.makeText(this, "Restored \"${item.title}\" to Music", Toast.LENGTH_SHORT).show()
        } else {
            AppPreferences.setAudioUriHidden(this, uriKey, true)
            Toast.makeText(this, "Hidden \"${item.title}\" from Music", Toast.LENGTH_SHORT).show()
        }
        renderTab()
    }

    private fun showMediaMoreDialog(item: MediaItemModel) {
        val uriKey = item.uri.toString()
        val isFav = AppPreferences.isFavorite(this, uriKey)
        val resumeMs = AppPreferences.getResumePosition(this, uriKey)

        val labels = mutableListOf<String>()
        val actions = mutableListOf<() -> Unit>()

        labels += if (resumeMs > 0L) "Resume Playback" else "Play"
        actions += { launchPlayerWithContext(item) }

        labels += if (isFav) "Remove from Favorites" else "Add to Favorites"
        actions += {
            val added = AppPreferences.toggleFavorite(this, uriKey)
            Toast.makeText(
                this,
                if (added) "Added to Favorites" else "Removed from Favorites",
                Toast.LENGTH_SHORT
            ).show()
            renderTab()
        }

        labels += "Edit / Rename / Move Folder"
        actions += { showFileEditBottomSheet(item) }

        labels += if (item.isPrivate) "Unhide from Private Vault" else "Move to Private Vault"
        actions += {
            val movedToPrivate = MediaScanner.togglePrivateUri(this, item.uri)
            Toast.makeText(
                this,
                if (movedToPrivate) "Moved to Private Vault" else "Restored from Private Vault",
                Toast.LENGTH_SHORT
            ).show()
            loadLibraryAsync()
        }

        if (item.isAudio) {
            val isHidden = AppPreferences.isAudioHidden(
                this,
                uriKey,
                item.title,
                item.folderName,
                item.durationMs
            )
            labels += if (isHidden) "Show in Music" else "Hide from Music"
            actions += { toggleHideAudioItem(item) }
        }

        labels += "Delete File"
        actions += { confirmAndDeleteMedia(item) }

        AlertDialog.Builder(this)
            .setTitle(item.title)
            .setItems(labels.toTypedArray()) { _, which ->
                actions[which].invoke()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showFolderMoreDialog(bucket: FolderBucket) {
        val isMusicFolder = currentTabIndex == 2 && musicSubMode == 0
        val labels = mutableListOf<String>()
        val actions = mutableListOf<() -> Unit>()

        labels += "Open Folder"
        actions += {
            if (isMusicFolder) {
                selectedMusicFolder = bucket.name
            } else {
                selectedFolder = bucket.name
            }
            renderTab()
        }

        labels += "Rename Folder"
        actions += { showRenameFolderDialog(bucket) }

        if (isMusicFolder) {
            val folderHidden = AppPreferences.isAudioFolderHidden(this, bucket.name)
            labels += if (folderHidden) "Show Folder in Music" else "Hide Folder from Music"
            actions += {
                val nowHidden = AppPreferences.toggleAudioFolderHidden(this, bucket.name)
                Toast.makeText(
                    this,
                    if (nowHidden) "Hidden folder \"${bucket.name}\" from Music" else "Restored folder \"${bucket.name}\"",
                    Toast.LENGTH_SHORT
                ).show()
                renderTab()
            }
        }

        labels += if (bucket.videoCount == 0) "Delete All Tracks in Folder" else "Delete All Files in Folder"
        actions += { confirmDeleteFolder(bucket) }

        AlertDialog.Builder(this)
            .setTitle(bucket.name)
            .setItems(labels.toTypedArray()) { _, which ->
                actions[which].invoke()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun updateSpotlightCard(item: MediaItemModel?) {
        spotlightThumbJob?.cancel()
        if (item == null) {
            binding.cardContinueWatching.visibility = View.GONE
            return
        }
        binding.cardContinueWatching.visibility = View.VISIBLE
        binding.tvSpotlightCodec.text = item.codec.ifEmpty { "VIDEO" }
        binding.tvSpotlightTitle.text = item.title
        val resumeMs = AppPreferences.getResumePosition(this, item.uri.toString())
        val pct = if (item.durationMs > 0L) {
            ((resumeMs * 100L) / item.durationMs).toInt().coerceIn(1, 100)
        } else 0
        binding.pbSpotlightProgress.progress = pct
        binding.tvSpotlightMeta.text =
            "${MediaFormatter.formatDuration(resumeMs)} / ${MediaFormatter.formatDuration(item.durationMs)} · $pct% watched"

        binding.ivSpotlightThumb.setImageBitmap(null)
        spotlightThumbJob = lifecycleScope.launch {
            val bmp = withContext(Dispatchers.IO) { loadSpotlightThumbnail(item.uri) }
            if (bmp != null) {
                binding.ivSpotlightThumb.setImageBitmap(bmp)
            }
        }
        val playClick = View.OnClickListener { launchPlayerWithContext(item) }
        binding.cardContinueWatching.setOnClickListener(playClick)
        binding.btnSpotlightResume.setOnClickListener(playClick)
    }

    private fun findLastResumeItem(): MediaItemModel? {
        val publicItems = (allVideos + allAudio).filter { !it.isPrivate }
        if (publicItems.isEmpty()) return null
        val lastUri = AppPreferences.getLastPlayedUri(this)
        if (!lastUri.isNullOrBlank()) {
            publicItems.firstOrNull { it.uri.toString() == lastUri }?.let { return it }
        }
        return publicItems
            .filter { AppPreferences.getResumePosition(this, it.uri.toString()) > 0L }
            .maxByOrNull { it.dateAddedSec }
    }

    private fun updateLastResumeFab() {
        val showSpotify = currentTabIndex == 2 && musicSubMode == 1
        val isVaultTab = currentTabIndex == 3
        val miniVisible = binding.miniPlayerBar.visibility == View.VISIBLE
        val target = if (!showSpotify && !isVaultTab && !miniVisible) findLastResumeItem() else null
        if (target == null) {
            binding.fabLastResume.visibility = View.GONE
            binding.fabLastResume.setOnClickListener(null)
            return
        }
        binding.fabLastResume.contentDescription = "Resume last played: ${target.title}"
        binding.fabLastResume.visibility = View.VISIBLE
        binding.fabLastResume.setOnClickListener { launchPlayerWithContext(target) }
    }

    @Suppress("DEPRECATION")
    private fun loadSpotlightThumbnail(uri: Uri): Bitmap? {
        return try {
            if (uri.scheme == "content" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                contentResolver.loadThumbnail(uri, Size(320, 200), null)
            } else if (uri.scheme == "content") {
                val id = ContentUris.parseId(uri)
                MediaStore.Video.Thumbnails.getThumbnail(
                    contentResolver,
                    id,
                    MediaStore.Video.Thumbnails.MINI_KIND,
                    null
                )
            } else {
                val retriever = MediaMetadataRetriever()
                try {
                    val path = uri.path
                    if (uri.scheme == "file" && !path.isNullOrEmpty()) {
                        retriever.setDataSource(path)
                    } else {
                        retriever.setDataSource(this, uri)
                    }
                    retriever.getFrameAtTime(1_500_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                } finally {
                    retriever.release()
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun showFolderEditDialog(bucket: FolderBucket) {
        val deleteLabel = if (bucket.videoCount == 0) "Delete All Tracks in Folder" else "Delete All Files in Folder"
        val options = arrayOf("Rename Folder", deleteLabel)
        AlertDialog.Builder(this)
            .setTitle(bucket.name)
            .setItems(options) { _, which ->
                when (which) {
                    0 -> showRenameFolderDialog(bucket)
                    1 -> confirmDeleteFolder(bucket)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showRenameFolderDialog(bucket: FolderBucket) {
        val input = EditText(this).apply {
            setText(bucket.name)
            setSelection(bucket.name.length)
            hint = "New folder name"
        }
        AlertDialog.Builder(this)
            .setTitle("Rename Folder")
            .setView(input)
            .setPositiveButton("Rename") { _, _ ->
                val newName = input.text.toString().trim()
                if (newName.isEmpty()) {
                    Toast.makeText(this, "Folder name cannot be empty", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val sourcePool = if (currentTabIndex == 2) allAudio else allVideos
                val items = sourcePool.filter { !it.isPrivate && it.folderName == bucket.name }
                items.forEach { MediaScanner.setCustomFolder(this, it.uri, newName) }
                if (selectedFolder == bucket.name) {
                    selectedFolder = newName
                }
                if (selectedMusicFolder == bucket.name) {
                    selectedMusicFolder = newName
                }
                Toast.makeText(this, "Folder renamed to \"$newName\"", Toast.LENGTH_SHORT).show()
                loadLibraryAsync()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun confirmDeleteFolder(bucket: FolderBucket) {
        val sourcePool = if (currentTabIndex == 2) allAudio else allVideos
        val folderItems = sourcePool.filter { !it.isPrivate && it.folderName == bucket.name }
        if (folderItems.isEmpty()) return

        AlertDialog.Builder(this)
            .setTitle("Delete Folder Contents?")
            .setMessage("Delete ${folderItems.size} file${if (folderItems.size == 1) "" else "s"} in \"${bucket.name}\"? This cannot be undone.")
            .setPositiveButton("Delete All") { _, _ ->
                deleteMultipleMedia(folderItems)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun confirmAndDeleteMedia(item: MediaItemModel) {
        AlertDialog.Builder(this)
            .setTitle("Delete File?")
            .setMessage("Delete \"${item.title}\" permanently from device storage?")
            .setPositiveButton("Delete") { _, _ ->
                when (val outcome = MediaScanner.deleteMediaItem(this, item)) {
                    is DeleteOutcome.Deleted -> {
                        Toast.makeText(this, "Deleted \"${item.title}\"", Toast.LENGTH_SHORT).show()
                        loadLibraryAsync()
                    }
                    is DeleteOutcome.RequiresUserConsent -> {
                        pendingDeleteItems = listOf(item)
                        deleteConsentLauncher.launch(
                            IntentSenderRequest.Builder(outcome.intentSender).build()
                        )
                    }
                    is DeleteOutcome.Failed -> {
                        Toast.makeText(this, outcome.reason, Toast.LENGTH_LONG).show()
                    }
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun deleteMultipleMedia(items: List<MediaItemModel>) {
        var deletedDirectly = 0
        val needsConsent = mutableListOf<MediaItemModel>()
        var firstConsentSender: android.content.IntentSender? = null

        for (item in items) {
            when (val outcome = MediaScanner.deleteMediaItem(this, item)) {
                is DeleteOutcome.Deleted -> deletedDirectly++
                is DeleteOutcome.RequiresUserConsent -> {
                    needsConsent.add(item)
                    if (firstConsentSender == null) {
                        firstConsentSender = outcome.intentSender
                    }
                }
                is DeleteOutcome.Failed -> Unit
            }
        }

        if (needsConsent.isNotEmpty()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val mediaStoreUris = needsConsent.map { it.uri }
                try {
                    val pending = MediaStore.createDeleteRequest(contentResolver, mediaStoreUris)
                    pendingDeleteItems = needsConsent
                    deleteConsentLauncher.launch(
                        IntentSenderRequest.Builder(pending.intentSender).build()
                    )
                    return
                } catch (_: Exception) {
                }
            }
            if (firstConsentSender != null) {
                pendingDeleteItems = listOf(needsConsent.first())
                deleteConsentLauncher.launch(
                    IntentSenderRequest.Builder(firstConsentSender).build()
                )
                return
            }
        }

        if (deletedDirectly > 0) {
            Toast.makeText(this, "Deleted $deletedDirectly file(s)", Toast.LENGTH_SHORT).show()
            loadLibraryAsync()
        } else {
            Toast.makeText(this, "Storage permission required to delete files.", Toast.LENGTH_LONG).show()
        }
    }

    private fun showStreamUrlDialog() {
        val input = EditText(this).apply {
            hint = "https://... (.mp4, .m3u8, .mpd, .flac, .mp3)"
            inputType = InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(this)
            .setTitle("Open Network Stream")
            .setView(input)
            .setPositiveButton("Play") { _, _ ->
                val rawUrl = input.text.toString().trim()
                if (rawUrl.isNotEmpty()) {
                    launchPlayer(
                        Uri.parse(rawUrl),
                        rawUrl.substringAfterLast('/').ifEmpty { "Network Stream" }
                    )
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun launchPlayerWithContext(selected: MediaItemModel) {
        val queue = if (activePlayableQueue.any { it.uri == selected.uri }) {
            activePlayableQueue
        } else {
            val pool = if (selected.isAudio) allAudio else allVideos
            val siblings = pool.filter { !it.isPrivate && it.folderName == selected.folderName }
            if (siblings.any { it.uri == selected.uri }) siblings else listOf(selected)
        }
        launchPlayerWithQueue(selected, queue)
    }

    private fun launchPlayerWithQueue(selected: MediaItemModel, queue: List<MediaItemModel>) {
        if (!selected.isPrivate) {
            AppPreferences.saveLastPlayedUri(this, selected.uri.toString())
        }
        val safeQueue = if (queue.any { it.uri == selected.uri }) queue else listOf(selected)
        val index = safeQueue.indexOfFirst { it.uri == selected.uri }.coerceAtLeast(0)
        val intent = Intent(this, PlayerActivity::class.java).apply {
            if (selected.uri.scheme != "file") {
                data = selected.uri
            }
            putExtra(PlayerActivity.EXTRA_MEDIA_URI, selected.uri.toString())
            putExtra(PlayerActivity.EXTRA_TITLE, selected.title)
            putExtra(PlayerActivity.EXTRA_IS_AUDIO, selected.isAudio)
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_URIS,
                ArrayList(safeQueue.map { it.uri.toString() })
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_TITLES,
                ArrayList(safeQueue.map { it.title })
            )
            putExtra(
                PlayerActivity.EXTRA_PLAYLIST_IS_AUDIO,
                BooleanArray(safeQueue.size) { i -> safeQueue[i].isAudio }
            )
            putExtra(PlayerActivity.EXTRA_PLAYLIST_INDEX, index)
        }
        startActivity(intent)
    }

    private fun launchPlayer(uri: Uri, title: String) {
        val intent = Intent(this, PlayerActivity::class.java).apply {
            if (uri.scheme != "file") {
                data = uri
            }
            putExtra(PlayerActivity.EXTRA_MEDIA_URI, uri.toString())
            putExtra(PlayerActivity.EXTRA_TITLE, title)
            putExtra(PlayerActivity.EXTRA_IS_AUDIO, false)
        }
        startActivity(intent)
    }

    override fun onDestroy() {
        disconnectMiniController()
        binding.spotifyWebView.stopLoading()
        binding.spotifyWebView.destroy()
        super.onDestroy()
    }
}
