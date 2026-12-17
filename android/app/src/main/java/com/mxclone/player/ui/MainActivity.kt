package com.mxclone.player.ui

import android.Manifest
import android.animation.ObjectAnimator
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
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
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
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import coil.dispose
import coil.load
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.tabs.TabLayout
import com.google.common.util.concurrent.ListenableFuture
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.DeleteOutcome
import com.mxclone.player.data.LiveTvChannel
import com.mxclone.player.data.LiveTvRepository
import com.mxclone.player.data.MediaScanner
import com.mxclone.player.data.RenameOutcome
import com.mxclone.player.data.StreamClearKeyRegistry
import com.mxclone.player.data.StreamHeadersRegistry
import com.mxclone.player.databinding.ActivityMainBinding
import com.mxclone.player.databinding.BottomSheetFileEditBinding
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaFormatter
import com.mxclone.player.model.MediaItemModel
import com.mxclone.player.movies.MoviesNetworkClient
import com.mxclone.player.service.PlaybackService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    companion object {
        private const val TAB_FOLDERS = 0
        private const val TAB_MUSIC = 1
        private const val TAB_LIVE_TV = 2
        private const val TAB_MOVIES = 3
        private const val TAB_VAULT = 4
        private const val TAB_SETTINGS = 5
        private const val LIVE_HERO_INTERVAL_MS = 6_000L
        private const val LIVE_CACHE_STALE_MS = 15L * 60L * 1000L
    }

    private lateinit var binding: ActivityMainBinding
    private lateinit var adapter: MediaAdapter
    private lateinit var liveTvAdapter: LiveTvAdapter
    private lateinit var liveTvOttCategoryAdapter: LiveTvOttCategoryAdapter
    private lateinit var liveTvOttGridAdapter: LiveTvOttPosterAdapter
    private lateinit var liveTvExpandedGridAdapter: LiveTvOttPosterAdapter

    private var allVideos: List<MediaItemModel> = emptyList()
    private var allAudio: List<MediaItemModel> = emptyList()
    private var liveTvChannels: List<LiveTvChannel> = emptyList()
    private var liveTvLoading: Boolean = false
    private var liveTvError: String? = null
    private var liveTvLoadAttempted: Boolean = false
    private var liveTvFromCache: Boolean = false
    private var liveTvLastSyncedAtMs: Long = 0L
    private var liveTvViewMode: String = "ott" // "ott" | "grid"
    private var liveTvHeroTab: String = "top" // "top" | "networks" | "favorites"
    private var liveTvHeroIndex: Int = 0
    private var liveTvCurrentHeroChannel: LiveTvChannel? = null
    private var liveTvExpandedSection: LiveTvOttSection? = null
    private var liveTvExpandedSortMode: String = "featured" // "featured" | "hd" | "alpha"
    private var selectedLiveTvCategory: String = "all" // "all" | "favorites" | "recent" | group
    private var liveTvQualityFilter: String = "all" // "all" | "fhd" | "hd"
    private var currentTabIndex: Int = TAB_FOLDERS // 0 = Folders, 1 = Music, 2 = Live TV, 3 = Vault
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
    private val liveHeroSlideRunnable = object : Runnable {
        override fun run() {
            if (currentTabIndex == TAB_LIVE_TV &&
                liveTvExpandedSection == null &&
                liveTvChannels.isNotEmpty()
            ) {
                val slides = getLiveHeroSlides()
                if (slides.size > 1) {
                    liveTvHeroIndex = (liveTvHeroIndex + 1) % slides.size
                    renderLiveTvHeroBanner(liveTvQualityScopedChannels())
                }
            }
            if (currentTabIndex == TAB_LIVE_TV) {
                miniHandler.postDelayed(this, LIVE_HERO_INTERVAL_MS)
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
        AppPreferences.applyTheme(this)
        val savedLang = AppPreferences.getAppLanguage(this)
        AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(savedLang))
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        hideShortAudio = AppPreferences.isHideShortAudioEnabled(this)
        liveTvQualityFilter = AppPreferences.getLiveTvQualityFilter(this)
        liveTvViewMode = AppPreferences.getLiveTvViewMode(this)
        liveTvLastSyncedAtMs = AppPreferences.getLiveTvLastSyncedAt(this)

        adapter = MediaAdapter(
            onMediaClick = { item -> launchPlayerWithContext(item) },
            onFolderClick = { bucket ->
                if (currentTabIndex == TAB_MUSIC) {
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

        val handleChannelPlay: (LiveTvChannel, List<LiveTvChannel>) -> Unit = { channel, pool ->
            AppPreferences.recordLiveTvRecent(this, channel.id)
            launchLiveTvPlayer(channel, pool)
        }
        val handleFavoriteToggle: (LiveTvChannel) -> Unit = { channel ->
            val added = AppPreferences.toggleLiveTvFavorite(this, channel.id)
            Toast.makeText(
                this,
                if (added) "Added ${channel.name} to Live TV Favorites" else "Removed from Favorites",
                Toast.LENGTH_SHORT
            ).show()
            renderTab()
        }

        liveTvAdapter = LiveTvAdapter(
            onChannelClick = { channel -> handleChannelPlay(channel, filteredLiveTvChannels()) },
            onFavoriteToggle = handleFavoriteToggle
        )

        val ottImageLoader = MoviesNetworkClient.imageLoader(this)
        liveTvOttCategoryAdapter = LiveTvOttCategoryAdapter(
            imageLoader = ottImageLoader,
            onChannelClick = { channel -> handleChannelPlay(channel, filteredLiveTvChannels()) },
            onFavoriteToggle = handleFavoriteToggle,
            onCategorySeeAll = { section -> openLiveTvCategoryGrid(section) }
        )
        liveTvOttGridAdapter = LiveTvOttPosterAdapter(
            imageLoader = ottImageLoader,
            gridMode = true,
            onChannelClick = { channel -> handleChannelPlay(channel, filteredLiveTvChannels()) },
            onFavoriteToggle = handleFavoriteToggle
        )
        liveTvExpandedGridAdapter = LiveTvOttPosterAdapter(
            imageLoader = ottImageLoader,
            gridMode = true,
            onChannelClick = { channel ->
                val pool = liveTvExpandedSection?.channels ?: filteredLiveTvChannels()
                handleChannelPlay(channel, pool)
            },
            onFavoriteToggle = handleFavoriteToggle
        )

        binding.recyclerMedia.layoutManager = LinearLayoutManager(this)
        binding.recyclerMedia.adapter = adapter

        binding.liveTvOttView.rvLiveOttCategories.layoutManager = LinearLayoutManager(this)
        binding.liveTvOttView.rvLiveOttCategories.adapter = liveTvOttCategoryAdapter
        binding.liveTvOttView.rvLiveOttCategories.isNestedScrollingEnabled = false

        binding.liveTvOttView.rvLiveOttGrid.layoutManager = GridLayoutManager(this, 3)
        binding.liveTvOttView.rvLiveOttGrid.adapter = liveTvOttGridAdapter
        binding.liveTvOttView.rvLiveOttGrid.isNestedScrollingEnabled = false

        binding.liveTvOttView.rvLiveExpandedGrid.layoutManager = GridLayoutManager(this, 3)
        binding.liveTvOttView.rvLiveExpandedGrid.adapter = liveTvExpandedGridAdapter

        setupLiveTvOttControls()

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
            if (currentTabIndex == TAB_LIVE_TV) {
                showLiveTvCustomUrlDialog()
            } else {
                filePickerLauncher.launch(arrayOf("video/*", "audio/*", "*/*"))
            }
        }
        binding.btnOpenFile.setOnClickListener {
            closeDrawers()
            filePickerLauncher.launch(arrayOf("video/*", "audio/*", "*/*"))
        }
        binding.btnEmptyOpenFile.setOnClickListener(openFileClick)

        binding.btnSettings.setOnClickListener {
            closeDrawers()
            startActivity(Intent(this, SettingsActivity::class.java))
        }

        binding.btnRescan.setOnClickListener {
            if (currentTabIndex == TAB_LIVE_TV) {
                loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
            } else if (hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) {
                loadLibraryAsync(showToast = true)
            } else {
                requestFullStorageAccess()
            }
        }

        binding.btnLiveTvQualityAll.setOnClickListener { setLiveTvQualityFilter("all") }
        binding.btnLiveTvQualityFhd.setOnClickListener { setLiveTvQualityFilter("fhd") }
        binding.btnLiveTvQualityHd.setOnClickListener { setLiveTvQualityFilter("hd") }
        binding.btnLiveTvRefresh.setOnClickListener {
            loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
        }
        binding.btnLiveTvCustomUrl.setOnClickListener {
            showLiveTvCustomUrlDialog()
        }

        binding.btnAllowAllFiles.setOnClickListener {
            requestAllFilesAccessIntent()
        }

        binding.btnStreamUrl.setOnClickListener {
            closeDrawers()
            showStreamUrlDialog()
        }

        binding.btnGrantPermission.setOnClickListener {
            if (currentTabIndex == TAB_LIVE_TV) {
                if (liveTvQualityFilter != "all" && liveTvChannels.isNotEmpty()) {
                    setLiveTvQualityFilter("all")
                } else {
                    loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
                }
            } else {
                requestFullStorageAccess()
            }
        }

        binding.btnBackFolder.setOnClickListener {
            if (currentTabIndex == TAB_MUSIC) {
                selectedMusicFolder = null
            } else {
                selectedFolder = null
            }
            renderTab()
        }

        binding.btnEditFolder.setOnClickListener {
            if (currentTabIndex == TAB_MUSIC) {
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
                if (tab.position == TAB_MOVIES) {
                    closeDrawers()
                    val previousTab = currentTabIndex.coerceIn(TAB_FOLDERS, TAB_VAULT)
                    binding.tabLayout.post {
                        binding.tabLayout.getTabAt(previousTab)?.select()
                    }
                    startActivity(
                        Intent(
                            this@MainActivity,
                            com.mxclone.player.movies.MoviesActivity::class.java
                        )
                    )
                    return
                }
                if (tab.position == TAB_SETTINGS) {
                    closeDrawers()
                    val previousTab = currentTabIndex.coerceIn(TAB_FOLDERS, TAB_VAULT)
                    binding.tabLayout.post {
                        binding.tabLayout.getTabAt(previousTab)?.select()
                    }
                    startActivity(Intent(this@MainActivity, SettingsActivity::class.java))
                    return
                }
                currentTabIndex = tab.position
                selectedFolder = null
                selectedMusicFolder = null
                liveTvExpandedSection = null
                closeDrawers()
                if (currentTabIndex != TAB_VAULT) {
                    vaultPinBuffer = ""
                    updatePinDots()
                }
                miniHandler.removeCallbacks(liveHeroSlideRunnable)
                if (currentTabIndex == TAB_LIVE_TV) {
                    if (liveTvChannels.isEmpty() && !liveTvLoading) {
                        loadLiveTvChannelsAsync(forceRefresh = false)
                    }
                    miniHandler.postDelayed(liveHeroSlideRunnable, LIVE_HERO_INTERVAL_MS)
                }
                renderTab()
            }

            override fun onTabUnselected(tab: TabLayout.Tab) {}
            override fun onTabReselected(tab: TabLayout.Tab) {
                if (tab.position == TAB_MOVIES) {
                    closeDrawers()
                    startActivity(
                        Intent(
                            this@MainActivity,
                            com.mxclone.player.movies.MoviesActivity::class.java
                        )
                    )
                    return
                }
                if (tab.position == TAB_SETTINGS) {
                    closeDrawers()
                    startActivity(Intent(this@MainActivity, SettingsActivity::class.java))
                    return
                }
                closeDrawers()
                if (tab.position == TAB_VAULT && !vaultUnlocked) {
                    renderTab()
                } else if (tab.position == TAB_LIVE_TV) {
                    if (liveTvExpandedSection != null) {
                        closeLiveTvCategoryGrid()
                    } else if (liveTvChannels.isEmpty() && !liveTvLoading) {
                        loadLiveTvChannelsAsync(forceRefresh = true)
                    }
                }
            }
        })

        setupVaultControls()
        setupMiniPlayerControls()
        updateSortButtonsUi()
        updateDrawerUi()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (activeDrawer != null) {
                    closeDrawers()
                } else if (currentTabIndex == TAB_LIVE_TV && liveTvExpandedSection != null) {
                    closeLiveTvCategoryGrid()
                } else if (currentTabIndex == 0 && selectedFolder != null) {
                    selectedFolder = null
                    renderTab()
                } else if (currentTabIndex == 1 && selectedMusicFolder != null) {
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

    override fun onStart() {
        super.onStart()
        connectMiniController()
    }

    override fun onResume() {
        super.onResume()
        updateStorageBanner()
        updateMiniPlayerUi()
        if (allVideos.isNotEmpty() || allAudio.isNotEmpty() || currentTabIndex == TAB_LIVE_TV) {
            renderTab()
        }
        if ((hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) &&
            AppPreferences.isAutoScanEnabled(this)
        ) {
            loadLibraryAsync()
        }
        miniHandler.removeCallbacks(liveHeroSlideRunnable)
        if (currentTabIndex == TAB_LIVE_TV) {
            miniHandler.postDelayed(liveHeroSlideRunnable, LIVE_HERO_INTERVAL_MS)
        }
    }

    override fun onPause() {
        miniHandler.removeCallbacks(liveHeroSlideRunnable)
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        disconnectMiniController()
        if (vaultUnlocked) {
            vaultUnlocked = false
            vaultPinBuffer = ""
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            if (currentTabIndex == TAB_VAULT) {
                renderTab()
            }
        }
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
        val appCtx = applicationContext
        val sessionToken = SessionToken(appCtx, ComponentName(appCtx, PlaybackService::class.java))
        val future = MediaController.Builder(appCtx, sessionToken).buildAsync()
        miniControllerFuture = future
        future.addListener({
            if (isFinishing || isDestroyed || future.isCancelled || miniControllerFuture !== future) {
                MediaController.releaseFuture(future)
                return@addListener
            }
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
        val isLockedVault = currentTabIndex == TAB_VAULT && !vaultUnlocked
        val isLiveTv = currentTabIndex == TAB_LIVE_TV
        binding.bannerFullStorage.visibility =
            if (!isLockedVault && !isLiveTv && !MediaScanner.hasFullAllFilesAccess()) {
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
            ContextCompat.getColor(this, R.color.mx_emerald),
            ContextCompat.getColor(this, R.color.mx_cyan),
            ContextCompat.getColor(this, R.color.mx_rose),
            ContextCompat.getColor(this, R.color.mx_violet),
            ContextCompat.getColor(this, R.color.mx_primary_light)
        )
        val mutedColor = ContextCompat.getColor(this, R.color.mx_text_muted)
        val activeColor = tabColors[currentTabIndex.coerceIn(0, tabColors.lastIndex)]

        binding.tabLayout.tabIconTint = null
        binding.tabLayout.setSelectedTabIndicatorColor(activeColor)
        binding.tabLayout.setTabTextColors(mutedColor, activeColor)

        val vaultTab = binding.tabLayout.getTabAt(TAB_VAULT)
        vaultTab?.setIcon(if (vaultUnlocked) R.drawable.ic_lock_open else R.drawable.ic_lock)

        for (idx in 0 until binding.tabLayout.tabCount) {
            val tab = binding.tabLayout.getTabAt(idx) ?: continue
            val icon = tab.icon?.mutate() ?: continue
            val tint = if (idx == currentTabIndex) tabColors.getOrElse(idx) { mutedColor } else mutedColor
            DrawableCompat.setTint(icon, tint)
            tab.icon = icon
        }
    }

    private fun renderTab() {
        updateDockTabColors()
        val isVideoFolderInside = currentTabIndex == TAB_FOLDERS && selectedFolder != null
        val isMusicFolderInside = currentTabIndex == TAB_MUSIC && selectedMusicFolder != null
        val isFolderInside = isVideoFolderInside || isMusicFolderInside
        binding.folderBreadcrumbBar.visibility = if (isFolderInside) View.VISIBLE else View.GONE
        binding.tvCurrentFolder.text = if (isMusicFolderInside) selectedMusicFolder ?: "" else selectedFolder ?: ""

        val isMusicTab = currentTabIndex == TAB_MUSIC
        val isLiveTvTab = currentTabIndex == TAB_LIVE_TV
        val isVaultTab = currentTabIndex == TAB_VAULT
        val isLockedVault = isVaultTab && !vaultUnlocked
        binding.vaultLockContainer.visibility = if (isLockedVault) View.VISIBLE else View.GONE
        binding.vaultUnlockedBar.visibility =
            if (isVaultTab && vaultUnlocked) View.VISIBLE else View.GONE
        binding.liveTvQualityBar.visibility = if (isLiveTvTab) View.VISIBLE else View.GONE
        binding.liveTvFilterBar.visibility = if (isLiveTvTab) View.VISIBLE else View.GONE
        binding.liveTvLoadingRow.visibility = if (isLiveTvTab && liveTvLoading) View.VISIBLE else View.GONE

        if (isVaultTab && vaultUnlocked) {
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        }

        if (isLockedVault) {
            binding.btnResetVaultPin.visibility =
                if (!MediaScanner.isDefaultVaultPin(this)) View.VISIBLE else View.GONE
        }

        // Update read-only top header typography
        when (currentTabIndex) {
            TAB_FOLDERS -> {
                binding.tvSectionTitle.text = selectedFolder ?: "Auto-Detected Folders"
            }
            TAB_MUSIC -> binding.tvSectionTitle.text = selectedMusicFolder ?: "Music Folders"
            TAB_LIVE_TV -> binding.tvSectionTitle.text = "Tamil Live TV"
            TAB_VAULT -> binding.tvSectionTitle.text =
                if (vaultUnlocked) "Private Vault" else "Vault Locked"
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

        if (isLiveTvTab) {
            binding.quickFilterStrip.visibility = View.GONE
            binding.musicFilterBar.visibility = View.GONE
            binding.recyclerMedia.visibility = View.GONE
            updateSpotlightCard(null)
            updateLastResumeFab()
            renderLiveTvTab()
            return
        }

        binding.liveTvOttView.root.visibility = View.GONE
        if (binding.recyclerMedia.adapter !== adapter) {
            binding.recyclerMedia.adapter = adapter
        }
        binding.recyclerMedia.visibility = View.VISIBLE

        val publicItems = (allVideos + allAudio).filter { !it.isPrivate }
        val favCount = publicItems.count { AppPreferences.isFavorite(this, it.uri.toString()) }
        val showFilterChips = !isVaultTab && publicItems.isNotEmpty()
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
        val spotlightItem = if (currentTabIndex == TAB_FOLDERS && selectedFolder == null && !favoritesOnly && searchQuery.isEmpty()) {
            allVideos.firstOrNull {
                !it.isPrivate && it.uri.toString() == lastUri && AppPreferences.getResumePosition(this, it.uri.toString()) > 0L
            } ?: allVideos
                .filter { !it.isPrivate && it.durationMs > 0L && AppPreferences.getResumePosition(this, it.uri.toString()) > 0L }
                .maxByOrNull { AppPreferences.getResumePosition(this, it.uri.toString()) }
        } else null
        updateSpotlightCard(spotlightItem)
        updateLastResumeFab()

        // Update Music Hide Unwanted Audio Bar
        val showMusicFilters = isMusicTab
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
            TAB_FOLDERS -> {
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
            TAB_MUSIC -> {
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
            TAB_VAULT -> {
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
        binding.btnGrantPermission.text = getString(R.string.grant_permission)
        binding.btnEmptyOpenFile.text = getString(R.string.action_pick_file)
        binding.btnGrantPermission.visibility = if (missingPermission && !isVaultTab) View.VISIBLE else View.GONE
        binding.btnEmptyOpenFile.visibility = if (isVaultTab) View.GONE else View.VISIBLE
        binding.tvEmptyMessage.text = when {
            isVaultTab -> "Your Private Vault is empty.\nTap \"+ Import\" or \"Add from Library\" below, or open the 3-dot menu on any file to move it to Vault."
            isMusicTab && hiddenAudioCount > 0 && !showHiddenMusic -> "$hiddenAudioCount audio file(s) are currently hidden.\nTap \"Hidden ($hiddenAudioCount)\" above to inspect or restore them."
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
        val lockedMs = MediaScanner.getVaultLockoutRemainingMs(this)
        if (lockedMs > 0L) {
            val sec = ((lockedMs + 999L) / 1000L).coerceAtLeast(1L)
            binding.tvVaultPinError.text = "Too many wrong PINs · Try again in ${sec}s"
            binding.tvVaultPinError.visibility = View.VISIBLE
            return
        }
        binding.tvVaultPinError.visibility = View.INVISIBLE
        vaultPinBuffer += digit
        updatePinDots()
        if (vaultPinBuffer.length == 4) {
            if (MediaScanner.verifyVaultPin(this, vaultPinBuffer)) {
                MediaScanner.clearVaultLockout(this)
                vaultPinBuffer = ""
                vaultUnlocked = true
                updatePinDots()
                renderTab()
            } else {
                vaultPinBuffer = ""
                updatePinDots()
                val (remainingTries, lockoutMs) = MediaScanner.recordFailedVaultAttempt(this)
                binding.tvVaultPinError.text = if (lockoutMs > 0L) {
                    val sec = ((lockoutMs + 999L) / 1000L).coerceAtLeast(1L)
                    "Too many wrong PINs · Locked for ${sec}s"
                } else if (MediaScanner.isDefaultVaultPin(this)) {
                    "Incorrect PIN ($remainingTries tries left) · Default 1234"
                } else {
                    "Incorrect PIN ($remainingTries tries left)"
                }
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
        val isMusicFolder = currentTabIndex == 1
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

    private fun findLastResumeVideo(): MediaItemModel? {
        val publicVideos = allVideos.filter { !it.isPrivate }
        if (publicVideos.isEmpty()) return null
        val lastVideoUri = AppPreferences.getLastPlayedVideoUri(this)
        if (!lastVideoUri.isNullOrBlank()) {
            publicVideos.firstOrNull { it.uri.toString() == lastVideoUri }?.let { return it }
        }
        return publicVideos
            .filter { AppPreferences.getResumePosition(this, it.uri.toString()) > 0L }
            .maxByOrNull { it.dateAddedSec }
            ?: publicVideos.firstOrNull()
    }

    private fun findLastResumeAudio(): MediaItemModel? {
        val publicSongs = allAudio.filter {
            !it.isPrivate && !AppPreferences.isAudioHidden(
                this,
                it.uri.toString(),
                it.title,
                it.folderName,
                it.durationMs
            )
        }
        if (publicSongs.isEmpty()) return null
        val lastAudioUri = AppPreferences.getLastPlayedAudioUri(this)
        if (!lastAudioUri.isNullOrBlank()) {
            publicSongs.firstOrNull { it.uri.toString() == lastAudioUri }?.let { return it }
        }
        return publicSongs
            .filter { AppPreferences.getResumePosition(this, it.uri.toString()) > 0L }
            .maxByOrNull { it.dateAddedSec }
            ?: publicSongs.firstOrNull()
    }

    private fun updateLastResumeFab() {
        val isVaultOrLiveTab = currentTabIndex == TAB_VAULT || currentTabIndex == TAB_LIVE_TV
        val isMusicTab = currentTabIndex == TAB_MUSIC
        val miniVisible = binding.miniPlayerBar.visibility == View.VISIBLE
        val target = when {
            isVaultOrLiveTab || miniVisible -> null
            isMusicTab -> findLastResumeAudio()
            else -> findLastResumeVideo()
        }
        if (target == null) {
            binding.fabLastResume.visibility = View.GONE
            binding.fabLastResume.setOnClickListener(null)
            return
        }
        binding.fabLastResume.setBackgroundResource(
            if (isMusicTab) R.drawable.bg_play_circle_emerald else R.drawable.bg_play_circle
        )
        binding.fabLastResume.setImageResource(
            if (isMusicTab) R.drawable.ic_music else R.drawable.ic_play
        )
        binding.fabLastResume.contentDescription = if (isMusicTab) {
            "Resume Song: ${target.title}"
        } else {
            "Resume Video: ${target.title}"
        }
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
                val sourcePool = if (currentTabIndex == 1) allAudio else allVideos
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
        val sourcePool = if (currentTabIndex == 1) allAudio else allVideos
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
            if (selected.isAudio) {
                AppPreferences.saveLastPlayedAudioUri(this, selected.uri.toString())
            } else {
                AppPreferences.saveLastPlayedVideoUri(this, selected.uri.toString())
            }
        }
        val fullQueue = if (queue.any { it.uri == selected.uri }) queue else listOf(selected)
        val fullIndex = fullQueue.indexOfFirst { it.uri == selected.uri }.coerceAtLeast(0)
        // Window huge folders (e.g. 500+ camera videos) to 60 surrounding tracks for instant Binder IPC & start
        val maxWindow = 60
        val safeQueue: List<MediaItemModel>
        val index: Int
        if (fullQueue.size > maxWindow) {
            val half = maxWindow / 2
            val start = (fullIndex - half).coerceIn(0, fullQueue.size - maxWindow)
            safeQueue = fullQueue.subList(start, start + maxWindow)
            index = fullIndex - start
        } else {
            safeQueue = fullQueue
            index = fullIndex
        }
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

    private fun setupLiveTvOttControls() {
        val ott = binding.liveTvOttView
        ott.btnLiveViewMode.setOnClickListener {
            liveTvViewMode = if (liveTvViewMode == "grid") "ott" else "grid"
            AppPreferences.setLiveTvViewMode(this, liveTvViewMode)
            renderTab()
        }
        ott.btnLiveOttRefresh.setOnClickListener {
            loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
        }
        ott.btnLiveOttM3uUrl.setOnClickListener {
            showLiveTvCustomUrlDialog()
        }
        ott.tabLiveHeroTop.setOnClickListener {
            liveTvHeroTab = "top"
            liveTvHeroIndex = 0
            renderLiveTvHeroBanner(liveTvQualityScopedChannels())
        }
        ott.tabLiveHeroNetworks.setOnClickListener {
            liveTvHeroTab = "networks"
            liveTvHeroIndex = 0
            renderLiveTvHeroBanner(liveTvQualityScopedChannels())
        }
        ott.tabLiveHeroFavs.setOnClickListener {
            liveTvHeroTab = "favorites"
            liveTvHeroIndex = 0
            renderLiveTvHeroBanner(liveTvQualityScopedChannels())
        }
        ott.btnLiveHeroPrev.setOnClickListener {
            val slides = getLiveHeroSlides()
            if (slides.isNotEmpty()) {
                liveTvHeroIndex = if (liveTvHeroIndex - 1 < 0) slides.lastIndex else liveTvHeroIndex - 1
                renderLiveTvHeroBanner(liveTvQualityScopedChannels())
            }
        }
        ott.btnLiveHeroNext.setOnClickListener {
            val slides = getLiveHeroSlides()
            if (slides.isNotEmpty()) {
                liveTvHeroIndex = (liveTvHeroIndex + 1) % slides.size
                renderLiveTvHeroBanner(liveTvQualityScopedChannels())
            }
        }
        ott.btnLiveHeroWatch.setOnClickListener {
            val channel = liveTvCurrentHeroChannel ?: return@setOnClickListener
            AppPreferences.recordLiveTvRecent(this, channel.id)
            launchLiveTvPlayer(channel, filteredLiveTvChannels())
        }
        ott.cardLiveHero.setOnClickListener {
            val channel = liveTvCurrentHeroChannel ?: return@setOnClickListener
            AppPreferences.recordLiveTvRecent(this, channel.id)
            launchLiveTvPlayer(channel, filteredLiveTvChannels())
        }
        ott.btnLiveHeroFav.setOnClickListener {
            val channel = liveTvCurrentHeroChannel ?: return@setOnClickListener
            val added = AppPreferences.toggleLiveTvFavorite(this, channel.id)
            Toast.makeText(
                this,
                if (added) "Added ${channel.name} to Live TV Favorites" else "Removed from Favorites",
                Toast.LENGTH_SHORT
            ).show()
            renderTab()
        }
        ott.btnLiveExpandedBack.setOnClickListener {
            closeLiveTvCategoryGrid()
        }
        ott.etLiveExpandedFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                if (liveTvExpandedSection != null) {
                    renderLiveTvExpandedGrid()
                }
            }
            override fun afterTextChanged(s: Editable?) {}
        })
        ott.chipLiveSortFeatured.setOnClickListener {
            liveTvExpandedSortMode = "featured"
            renderLiveTvExpandedGrid()
        }
        ott.chipLiveSortHd.setOnClickListener {
            liveTvExpandedSortMode = "hd"
            renderLiveTvExpandedGrid()
        }
        ott.chipLiveSortAlpha.setOnClickListener {
            liveTvExpandedSortMode = "alpha"
            renderLiveTvExpandedGrid()
        }
    }

    private fun loadLiveTvChannelsAsync(forceRefresh: Boolean = false, showToast: Boolean = false) {
        if (liveTvLoading) return
        val savedCustomUrl = AppPreferences.getLiveTvPlaylistUrl(this).ifBlank { null }

        if (!forceRefresh && liveTvChannels.isEmpty()) {
            val cached = LiveTvRepository.readCachedTamilChannelsSync(this, savedCustomUrl)
            if (cached != null && cached.channels.isNotEmpty()) {
                liveTvChannels = cached.channels
                liveTvFromCache = true
                liveTvLoadAttempted = true
                if (cached.cachedAtMs > 0L) {
                    liveTvLastSyncedAtMs = cached.cachedAtMs
                }
                if (currentTabIndex == TAB_LIVE_TV) {
                    renderTab()
                }
                val ageMs = System.currentTimeMillis() - cached.cachedAtMs
                if (cached.cachedAtMs > 0L && ageMs < LIVE_CACHE_STALE_MS && !showToast) {
                    return
                }
            }
        }

        liveTvLoading = true
        liveTvError = null
        liveTvLoadAttempted = true
        val showSpinner = liveTvChannels.isEmpty()
        if (currentTabIndex == TAB_LIVE_TV && showSpinner) {
            binding.liveTvLoadingRow.visibility = View.VISIBLE
        }
        lifecycleScope.launch {
            val result = LiveTvRepository.fetchTamilChannels(
                context = this@MainActivity,
                customUrl = savedCustomUrl,
                forceRefresh = forceRefresh
            )
            liveTvLoading = false
            if (result.channels.isNotEmpty()) {
                liveTvChannels = result.channels
                liveTvFromCache = result.fromCache
                liveTvLastSyncedAtMs = result.cachedAtMs.takeIf { it > 0L } ?: System.currentTimeMillis()
                AppPreferences.setLiveTvLastSyncedAt(this@MainActivity, liveTvLastSyncedAtMs)
                liveTvError = result.errorMessage
                if (showToast) {
                    val label = if (result.fromCache) {
                        "Loaded ${result.channels.size} saved channels"
                    } else {
                        "Synced ${result.channels.size} Tamil Live TV channels"
                    }
                    Toast.makeText(this@MainActivity, label, Toast.LENGTH_SHORT).show()
                }
            } else {
                liveTvError = result.errorMessage ?: "Unable to load channels"
                if (showToast) {
                    Toast.makeText(this@MainActivity, liveTvError, Toast.LENGTH_SHORT).show()
                }
            }
            if (currentTabIndex == TAB_LIVE_TV) {
                renderTab()
            }
        }
    }

    private fun setLiveTvQualityFilter(filter: String) {
        if (liveTvQualityFilter == filter) return
        liveTvQualityFilter = filter
        AppPreferences.setLiveTvQualityFilter(this, filter)
        renderTab()
    }

    private fun liveTvQualityScopedChannels(): List<LiveTvChannel> {
        return when (liveTvQualityFilter) {
            "fhd" -> liveTvChannels.filter { LiveTvRepository.isFullHdQuality(it.quality) }
            "hd" -> liveTvChannels.filter { LiveTvRepository.isHdOrBetterQuality(it.quality) }
            else -> liveTvChannels
        }
    }

    private fun filteredLiveTvChannels(): List<LiveTvChannel> {
        val favIds = AppPreferences.getLiveTvFavorites(this)
        val recentIds = AppPreferences.getLiveTvRecents(this)
        val qualityFiltered = liveTvQualityScopedChannels()
        val base = when (selectedLiveTvCategory) {
            "all" -> qualityFiltered
            "favorites" -> qualityFiltered.filter { favIds.contains(it.id) }
            "recent" -> {
                val byId = qualityFiltered.associateBy { it.id }
                recentIds.mapNotNull { byId[it] }
            }
            else -> qualityFiltered.filter { it.group.equals(selectedLiveTvCategory, ignoreCase = true) }
        }
        val filtered = if (searchQuery.isEmpty()) {
            base
        } else {
            base.filter { ch ->
                ch.name.lowercase().contains(searchQuery) ||
                    ch.group.lowercase().contains(searchQuery) ||
                    (ch.quality?.lowercase()?.contains(searchQuery) == true) ||
                    (ch.sourceLabel?.lowercase()?.contains(searchQuery) == true)
            }
        }
        return when (sortMode) {
            "name" -> filtered.sortedBy { it.name.lowercase() }
            else -> filtered
        }
    }

    private fun formatLiveSyncTime(timestampMs: Long): String {
        if (timestampMs <= 0L) return "Ready"
        return try {
            SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(timestampMs))
        } catch (_: Exception) {
            "Ready"
        }
    }

    private fun isSunOrZeeChannel(channel: LiveTvChannel): Boolean {
        val n = channel.name.lowercase()
        return n.contains("sun ") || n.startsWith("sun") ||
            n.contains("ktv") || n.contains("adithya") ||
            n.contains("chutti") || n.contains("isai") ||
            n.contains("zee") || n.contains("thirai")
    }

    private fun getLiveHeroSlides(scopedPool: List<LiveTvChannel> = liveTvQualityScopedChannels()): List<LiveTvChannel> {
        if (scopedPool.isEmpty()) return emptyList()
        val favIds = AppPreferences.getLiveTvFavorites(this)
        val preferred = when (liveTvHeroTab) {
            "networks" -> scopedPool.filter(::isSunOrZeeChannel)
            "favorites" -> scopedPool.filter { favIds.contains(it.id) }
            else -> scopedPool.sortedByDescending { ch ->
                val qScore = when {
                    ch.quality.equals("2160p", ignoreCase = true) || ch.quality.equals("4K", ignoreCase = true) -> 4
                    LiveTvRepository.isFullHdQuality(ch.quality) -> 3
                    LiveTvRepository.isHdOrBetterQuality(ch.quality) -> 2
                    else -> 1
                }
                val logoScore = if (!ch.logoUrl.isNullOrBlank()) 2 else 0
                val netScore = if (isSunOrZeeChannel(ch)) 1 else 0
                qScore * 10 + logoScore + netScore
            }
        }
        return (if (preferred.isNotEmpty()) preferred else scopedPool).take(12)
    }

    private fun renderLiveTvHeroBanner(scopedPool: List<LiveTvChannel>) {
        val ott = binding.liveTvOttView
        val showHero = searchQuery.isEmpty() && selectedLiveTvCategory == "all" && scopedPool.isNotEmpty()
        ott.cardLiveHero.visibility = if (showHero) View.VISIBLE else View.GONE
        if (!showHero) {
            liveTvCurrentHeroChannel = null
            return
        }

        fun styleTab(view: TextView, selected: Boolean) {
            view.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            view.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }
        styleTab(ott.tabLiveHeroTop, liveTvHeroTab == "top")
        styleTab(ott.tabLiveHeroNetworks, liveTvHeroTab == "networks")
        styleTab(ott.tabLiveHeroFavs, liveTvHeroTab == "favorites")

        val slides = getLiveHeroSlides(scopedPool)
        if (slides.isEmpty()) {
            ott.cardLiveHero.visibility = View.GONE
            liveTvCurrentHeroChannel = null
            return
        }
        val safeIdx = liveTvHeroIndex.coerceIn(0, slides.lastIndex)
        liveTvHeroIndex = safeIdx
        val channel = slides[safeIdx]
        liveTvCurrentHeroChannel = channel

        ott.tvLiveHeroCounter.text = "${safeIdx + 1}/${slides.size}"
        ott.tvLiveHeroTitle.text = channel.name

        val qualityText = when {
            channel.quality.equals("2160p", ignoreCase = true) ||
                channel.quality.equals("4K", ignoreCase = true) -> "4K UHD"
            channel.quality.equals("1080p", ignoreCase = true) -> "1080p FHD"
            !channel.quality.isNullOrBlank() -> channel.quality
            else -> "LIVE HD"
        }
        ott.tvLiveHeroQualityBadge.text = qualityText
        ott.tvLiveHeroSourceBadge.text = when (channel.format) {
            "dash" -> if (channel.clearKey != null) "DASH DRM" else "DASH"
            "hls" -> "HLS"
            else -> "LIVE"
        }
        val srcLabel = channel.sourceLabel?.takeIf { it.isNotBlank() } ?: "Tamil IPTV"
        ott.tvLiveHeroMeta.text = "${channel.group} · $srcLabel · $qualityText"

        val isFav = AppPreferences.isLiveTvFavorite(this, channel.id)
        ott.btnLiveHeroFav.text = if (isFav) "★ Favorited" else "☆ Favorite"
        ott.btnLiveHeroFav.setTextColor(
            Color.parseColor(if (isFav) "#FBBF24" else "#F8FAFC")
        )

        val initials = channel.name
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .take(2)
            .joinToString("") { it.first().uppercaseChar().toString() }
            .ifBlank { "TV" }
        ott.tvLiveHeroInitials.text = initials

        val logoUrl = channel.logoUrl?.takeIf { it.isNotBlank() }
        val heroImageLoader = MoviesNetworkClient.imageLoader(this)
        ott.ivLiveHeroLogo.dispose()
        ott.ivLiveHeroBg.dispose()
        if (logoUrl != null) {
            ott.ivLiveHeroLogo.visibility = View.VISIBLE
            ott.tvLiveHeroInitials.visibility = View.VISIBLE
            ott.ivLiveHeroBg.load(logoUrl, heroImageLoader) { crossfade(true) }
            ott.ivLiveHeroLogo.load(logoUrl, heroImageLoader) {
                crossfade(true)
                listener(
                    onSuccess = { _, _ ->
                        ott.tvLiveHeroInitials.visibility = View.GONE
                    },
                    onError = { _, _ ->
                        ott.ivLiveHeroLogo.visibility = View.GONE
                        ott.tvLiveHeroInitials.visibility = View.VISIBLE
                    }
                )
            }
        } else {
            ott.ivLiveHeroBg.setImageDrawable(null)
            ott.ivLiveHeroLogo.visibility = View.GONE
            ott.tvLiveHeroInitials.visibility = View.VISIBLE
        }
    }

    private fun buildLiveTvOttSections(channels: List<LiveTvChannel>): List<LiveTvOttSection> {
        if (channels.isEmpty()) return emptyList()
        val out = ArrayList<LiveTvOttSection>()
        val byId = channels.associateBy { it.id }

        val recents = AppPreferences.getLiveTvRecents(this).mapNotNull { byId[it] }
        if (recents.isNotEmpty()) {
            out.add(
                LiveTvOttSection(
                    key = "recent",
                    title = "Recently Watched",
                    subtitle = "Quick resume",
                    channels = recents
                )
            )
        }

        val favIds = AppPreferences.getLiveTvFavorites(this)
        val favorites = channels.filter { favIds.contains(it.id) }
        if (favorites.isNotEmpty()) {
            out.add(
                LiveTvOttSection(
                    key = "favorites",
                    title = "Your Favorite Channels",
                    subtitle = "Pinned",
                    channels = favorites
                )
            )
        }

        val sunChannels = channels.filter { ch ->
            val n = ch.name.lowercase()
            n.contains("sun ") || n.startsWith("sun") || n.contains("ktv") ||
                n.contains("adithya") || n.contains("chutti") || n.contains("isai")
        }
        if (sunChannels.isNotEmpty()) {
            out.add(
                LiveTvOttSection(
                    key = "sun_network",
                    title = "Sun Network Showcase",
                    subtitle = "Tamil HD",
                    channels = sunChannels
                )
            )
        }

        val zeeChannels = channels.filter { ch ->
            val n = ch.name.lowercase()
            n.contains("zee") || n.contains("thirai")
        }
        if (zeeChannels.isNotEmpty()) {
            out.add(
                LiveTvOttSection(
                    key = "zee_network",
                    title = "Zee Network Tamil",
                    subtitle = "HD",
                    channels = zeeChannels
                )
            )
        }

        val fhdChannels = channels.filter { LiveTvRepository.isFullHdQuality(it.quality) }
        if (fhdChannels.isNotEmpty()) {
            out.add(
                LiveTvOttSection(
                    key = "fhd_all",
                    title = "1080p & 4K Ultra HD",
                    subtitle = "Crisp streams",
                    channels = fhdChannels
                )
            )
        }

        val priorityGroups = listOf(
            "Entertainment",
            "Movies",
            "Music",
            "News",
            "Comedy",
            "Kids",
            "Devotional",
            "Sports",
            "Infotainment",
            "Regional"
        )
        val grouped = channels.groupBy { it.group.ifBlank { "General" } }
        val orderedGroupNames = (
            priorityGroups.filter { p -> grouped.keys.any { it.equals(p, ignoreCase = true) } } +
                grouped.keys.filter { k -> priorityGroups.none { it.equals(k, ignoreCase = true) } }.sorted()
            ).distinct()

        for (groupName in orderedGroupNames) {
            val matchedKey = grouped.keys.firstOrNull { it.equals(groupName, ignoreCase = true) } ?: continue
            val groupItems = grouped[matchedKey].orEmpty()
            if (groupItems.isNotEmpty()) {
                out.add(
                    LiveTvOttSection(
                        key = "group_$matchedKey",
                        title = matchedKey,
                        subtitle = "${groupItems.size} live",
                        channels = groupItems
                    )
                )
            }
        }
        return out
    }

    private fun openLiveTvCategoryGrid(section: LiveTvOttSection) {
        liveTvExpandedSection = section
        liveTvExpandedSortMode = "featured"
        binding.liveTvOttView.etLiveExpandedFilter.setText("")
        renderLiveTvExpandedGrid()
    }

    private fun closeLiveTvCategoryGrid() {
        liveTvExpandedSection = null
        binding.liveTvOttView.layoutLiveExpanded.visibility = View.GONE
        binding.liveTvOttView.scrollLiveOttContent.visibility = View.VISIBLE
    }

    private fun renderLiveTvExpandedGrid() {
        val ott = binding.liveTvOttView
        val section = liveTvExpandedSection
        if (section == null) {
            ott.layoutLiveExpanded.visibility = View.GONE
            ott.scrollLiveOttContent.visibility = View.VISIBLE
            return
        }
        ott.scrollLiveOttContent.visibility = View.GONE
        ott.layoutLiveExpanded.visibility = View.VISIBLE
        ott.tvLiveExpandedTitle.text = section.title

        fun styleSortChip(view: TextView, selected: Boolean) {
            view.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            view.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }
        styleSortChip(ott.chipLiveSortFeatured, liveTvExpandedSortMode == "featured")
        styleSortChip(ott.chipLiveSortHd, liveTvExpandedSortMode == "hd")
        styleSortChip(ott.chipLiveSortAlpha, liveTvExpandedSortMode == "alpha")

        val filterQuery = ott.etLiveExpandedFilter.text?.toString()?.trim()?.lowercase().orEmpty()
        val filtered = if (filterQuery.isEmpty()) {
            section.channels
        } else {
            section.channels.filter { ch ->
                ch.name.lowercase().contains(filterQuery) ||
                    ch.group.lowercase().contains(filterQuery) ||
                    (ch.quality?.lowercase()?.contains(filterQuery) == true)
            }
        }
        val sorted = when (liveTvExpandedSortMode) {
            "hd" -> filtered.sortedByDescending { ch ->
                when {
                    ch.quality.equals("2160p", ignoreCase = true) || ch.quality.equals("4K", ignoreCase = true) -> 4
                    LiveTvRepository.isFullHdQuality(ch.quality) -> 3
                    LiveTvRepository.isHdOrBetterQuality(ch.quality) -> 2
                    else -> 1
                }
            }
            "alpha" -> filtered.sortedBy { it.name.lowercase() }
            else -> filtered
        }
        ott.tvLiveExpandedCount.text = "${sorted.size} live channels"
        liveTvExpandedGridAdapter.submitList(sorted)
    }

    private fun renderLiveTvTab() {
        val density = resources.displayMetrics.density
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val primaryText = ContextCompat.getColor(this, R.color.mx_text_primary)
        val padH = (12 * density).toInt()
        val heightPx = (34 * density).toInt()
        val marginEndPx = (6 * density).toInt()

        val totalCount = liveTvChannels.size
        val fhdTotalCount = liveTvChannels.count { LiveTvRepository.isFullHdQuality(it.quality) }
        val hdTotalCount = liveTvChannels.count { LiveTvRepository.isHdOrBetterQuality(it.quality) }

        binding.btnLiveTvQualityAll.text = "All ($totalCount)"
        binding.btnLiveTvQualityAll.setBackgroundResource(
            if (liveTvQualityFilter == "all") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
        )
        binding.btnLiveTvQualityAll.setTextColor(if (liveTvQualityFilter == "all") inkDark else primaryText)

        binding.btnLiveTvQualityFhd.text = "Full HD 1080p+ ($fhdTotalCount)"
        binding.btnLiveTvQualityFhd.setBackgroundResource(
            if (liveTvQualityFilter == "fhd") R.drawable.bg_btn_gradient_emerald else R.drawable.bg_icon_btn
        )
        binding.btnLiveTvQualityFhd.setTextColor(if (liveTvQualityFilter == "fhd") inkDark else primaryText)

        binding.btnLiveTvQualityHd.text = "HD 720p+ ($hdTotalCount)"
        binding.btnLiveTvQualityHd.setBackgroundResource(
            if (liveTvQualityFilter == "hd") R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn
        )
        binding.btnLiveTvQualityHd.setTextColor(if (liveTvQualityFilter == "hd") inkDark else primaryText)

        // Source presets strip inside liveTvQualityBar
        val activePlaylistUrl = AppPreferences.getLiveTvPlaylistUrl(this)
            .ifBlank { LiveTvRepository.DEFAULT_TAMIL_IPTV_URL }
        val presetContainer = binding.liveTvPresetContainer
        presetContainer.removeAllViews()
        for (preset in LiveTvRepository.SOURCE_PRESETS) {
            val active = activePlaylistUrl == preset.url
            val tv = TextView(this).apply {
                text = preset.shortLabel
                textSize = 11.5f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = android.view.Gravity.CENTER
                setPadding(padH, 0, padH, 0)
                setBackgroundResource(if (active) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn)
                setTextColor(if (active) inkDark else primaryText)
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    heightPx
                ).apply {
                    marginEnd = marginEndPx
                }
                setOnClickListener {
                    val saved = if (preset.url == LiveTvRepository.DEFAULT_TAMIL_IPTV_URL) "" else preset.url
                    AppPreferences.setLiveTvPlaylistUrl(this@MainActivity, saved)
                    selectedLiveTvCategory = "all"
                    liveTvExpandedSection = null
                    liveTvChannels = emptyList()
                    loadLiveTvChannelsAsync(forceRefresh = false, showToast = true)
                    renderTab()
                }
            }
            presetContainer.addView(tv)
        }

        val isCustomSource = LiveTvRepository.SOURCE_PRESETS.none { it.url == activePlaylistUrl }
        binding.btnLiveTvCustomUrl.setBackgroundResource(
            if (isCustomSource) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.btnLiveTvCustomUrl.setTextColor(if (isCustomSource) inkDark else primaryText)
        binding.btnLiveTvCustomUrl.text = if (isCustomSource) "Custom M3U" else "M3U URL"

        val favIds = AppPreferences.getLiveTvFavorites(this)
        val recentIds = AppPreferences.getLiveTvRecents(this)
        val qualityScoped = liveTvQualityScopedChannels()
        val favCount = qualityScoped.count { favIds.contains(it.id) }
        val recentCount = recentIds.count { id -> qualityScoped.any { it.id == id } }

        val dynamicGroups = qualityScoped
            .map { it.group }
            .distinct()
            .sorted()

        val chips = mutableListOf<Pair<String, String>>()
        chips += "all" to "All (${qualityScoped.size})"
        chips += "favorites" to "★ Favorites ($favCount)"
        if (recentCount > 0) {
            chips += "recent" to "Recent ($recentCount)"
        }
        dynamicGroups.forEach { g ->
            chips += g to g
        }
        if (chips.none { it.first == selectedLiveTvCategory }) {
            selectedLiveTvCategory = "all"
        }

        val container = binding.liveTvCategoryContainer
        container.removeAllViews()

        for ((key, label) in chips) {
            val active = selectedLiveTvCategory == key
            val tv = TextView(this).apply {
                text = label
                textSize = 11.5f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = android.view.Gravity.CENTER
                setPadding(padH, 0, padH, 0)
                setBackgroundResource(if (active) R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn)
                setTextColor(if (active) inkDark else primaryText)
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    heightPx
                ).apply {
                    marginEnd = marginEndPx
                }
                setOnClickListener {
                    selectedLiveTvCategory = key
                    liveTvExpandedSection = null
                    renderTab()
                }
            }
            container.addView(tv)
        }

        val visible = filteredLiveTvChannels()
        val visibleFhdCount = visible.count { LiveTvRepository.isFullHdQuality(it.quality) }
        binding.tvSectionCount.text = if (visibleFhdCount > 0) {
            "${visible.size} ch · $visibleFhdCount FHD"
        } else {
            "${visible.size} ${if (visible.size == 1) "channel" else "channels"}"
        }

        val ott = binding.liveTvOttView
        val statusPrefix = if (liveTvFromCache) "Saved" else "Live"
        val timeLabel = formatLiveSyncTime(liveTvLastSyncedAtMs)
        ott.tvLiveOttMeta.text = "$statusPrefix · ${visible.size} ch · $timeLabel"
        ott.btnLiveViewMode.text = if (liveTvViewMode == "grid") "▤ Rows" else "⊞ Grid"

        val isEmpty = visible.isEmpty()
        ott.root.visibility = if (isEmpty) View.GONE else View.VISIBLE
        binding.recyclerMedia.visibility = View.GONE
        binding.emptyContainer.visibility = if (isEmpty && !liveTvLoading) View.VISIBLE else View.GONE

        if (!isEmpty) {
            renderLiveTvHeroBanner(qualityScoped)

            val showGrid = liveTvViewMode == "grid" ||
                selectedLiveTvCategory != "all" ||
                searchQuery.isNotEmpty()
            if (showGrid) {
                ott.rvLiveOttCategories.visibility = View.GONE
                ott.layoutLiveGridHeader.visibility = View.VISIBLE
                ott.rvLiveOttGrid.visibility = View.VISIBLE
                ott.tvLiveGridTitle.text = when {
                    searchQuery.isNotEmpty() -> "Search: \"$searchQuery\""
                    selectedLiveTvCategory == "favorites" -> "★ Favorite Channels"
                    selectedLiveTvCategory == "recent" -> "Recently Watched"
                    selectedLiveTvCategory != "all" -> selectedLiveTvCategory
                    else -> "All Tamil Live Channels"
                }
                ott.tvLiveGridCount.text = "${visible.size} channels"
                liveTvOttGridAdapter.submitList(visible)
            } else {
                ott.layoutLiveGridHeader.visibility = View.GONE
                ott.rvLiveOttGrid.visibility = View.GONE
                ott.rvLiveOttCategories.visibility = View.VISIBLE
                val sections = buildLiveTvOttSections(visible)
                liveTvOttCategoryAdapter.submitSections(sections)
            }

            if (liveTvExpandedSection != null) {
                val latestSections = buildLiveTvOttSections(qualityScoped)
                val updated = latestSections.firstOrNull { it.key == liveTvExpandedSection?.key }
                if (updated != null) {
                    liveTvExpandedSection = updated
                    renderLiveTvExpandedGrid()
                } else {
                    closeLiveTvCategoryGrid()
                }
            } else {
                ott.layoutLiveExpanded.visibility = View.GONE
                ott.scrollLiveOttContent.visibility = View.VISIBLE
            }
        }

        if (isEmpty && !liveTvLoading) {
            binding.btnGrantPermission.visibility = View.VISIBLE
            binding.btnGrantPermission.text = if (liveTvQualityFilter != "all" && liveTvChannels.isNotEmpty()) {
                "Show All Qualities"
            } else {
                "Retry Live TV"
            }
            binding.btnEmptyOpenFile.visibility = View.VISIBLE
            binding.btnEmptyOpenFile.text = "Set M3U URL"
            binding.tvEmptyMessage.text = when {
                !liveTvError.isNullOrBlank() && liveTvChannels.isEmpty() ->
                    "Could not load Tamil Live TV channels (${liveTvError}).\nCheck your internet connection and tap Retry Live TV."
                selectedLiveTvCategory == "favorites" ->
                    "No favorite channels yet.\nTap the ★ icon on any channel to save it here."
                liveTvQualityFilter != "all" && liveTvChannels.isNotEmpty() ->
                    "No ${if (liveTvQualityFilter == "fhd") "Full HD 1080p+" else "HD 720p+"} channels in this filter.\nTap Show All Qualities to see all ${liveTvChannels.size} channels."
                searchQuery.isNotEmpty() ->
                    "No channels match \"$searchQuery\"."
                else ->
                    "Tap Retry Live TV to fetch Tamil Full HD channels."
            }
        }
    }

    private fun showLiveTvCustomUrlDialog() {
        val currentUrl = AppPreferences.getLiveTvPlaylistUrl(this)
            .ifBlank { LiveTvRepository.DEFAULT_TAMIL_IPTV_URL }
        val input = EditText(this).apply {
            setText(currentUrl)
            setSelection(currentUrl.length)
            hint = "https://... (.m3u / .m3u8)"
            inputType = InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(this)
            .setTitle("Tamil Live TV M3U Source")
            .setView(input)
            .setPositiveButton("Load Playlist") { _, _ ->
                val entered = input.text.toString().trim()
                if (entered == LiveTvRepository.DEFAULT_TAMIL_IPTV_URL || entered.isEmpty()) {
                    AppPreferences.setLiveTvPlaylistUrl(this, "")
                } else {
                    AppPreferences.setLiveTvPlaylistUrl(this, entered)
                }
                selectedLiveTvCategory = "all"
                liveTvExpandedSection = null
                liveTvChannels = emptyList()
                loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
            }
            .setNeutralButton("Reset Multi-Source FHD") { _, _ ->
                AppPreferences.setLiveTvPlaylistUrl(this, "")
                selectedLiveTvCategory = "all"
                liveTvExpandedSection = null
                liveTvChannels = emptyList()
                loadLiveTvChannelsAsync(forceRefresh = true, showToast = true)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun launchLiveTvPlayer(selected: LiveTvChannel, channelPool: List<LiveTvChannel>) {
        val fullQueue = if (channelPool.any { it.streamUrl == selected.streamUrl }) {
            channelPool
        } else {
            listOf(selected)
        }
        val fullIndex = fullQueue.indexOfFirst { it.streamUrl == selected.streamUrl }.coerceAtLeast(0)
        val maxWindow = 60
        val safeQueue: List<LiveTvChannel>
        val index: Int
        if (fullQueue.size > maxWindow) {
            val half = maxWindow / 2
            val start = (fullIndex - half).coerceIn(0, fullQueue.size - maxWindow)
            safeQueue = fullQueue.subList(start, start + maxWindow)
            index = fullIndex - start
        } else {
            safeQueue = fullQueue
            index = fullIndex
        }

        safeQueue.forEach { ch ->
            StreamHeadersRegistry.register(ch.streamUrl, ch.referer, ch.userAgent)
            StreamClearKeyRegistry.register(ch.streamUrl, ch.clearKey)
        }

        val intent = Intent(this, PlayerActivity::class.java).apply {
            data = Uri.parse(selected.streamUrl)
            putExtra(PlayerActivity.EXTRA_MEDIA_URI, selected.streamUrl)
            putExtra(PlayerActivity.EXTRA_TITLE, selected.name)
            putExtra(PlayerActivity.EXTRA_IS_AUDIO, false)
            putExtra(PlayerActivity.EXTRA_IS_LIVE_TV, true)
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_URIS,
                ArrayList(safeQueue.map { it.streamUrl })
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_TITLES,
                ArrayList(safeQueue.map { it.name })
            )
            putExtra(
                PlayerActivity.EXTRA_PLAYLIST_IS_AUDIO,
                BooleanArray(safeQueue.size) { false }
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_REFERERS,
                ArrayList(safeQueue.map { it.referer ?: "" })
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_USER_AGENTS,
                ArrayList(safeQueue.map { it.userAgent ?: "" })
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_CLEAR_KEY_KIDS,
                ArrayList(safeQueue.map { it.clearKey?.kid ?: "" })
            )
            putStringArrayListExtra(
                PlayerActivity.EXTRA_PLAYLIST_CLEAR_KEY_KEYS,
                ArrayList(safeQueue.map { it.clearKey?.key ?: "" })
            )
            putExtra(PlayerActivity.EXTRA_PLAYLIST_INDEX, index)
        }
        startActivity(intent)
    }

    override fun onDestroy() {
        miniHandler.removeCallbacks(liveHeroSlideRunnable)
        disconnectMiniController()
        super.onDestroy()
    }
}
