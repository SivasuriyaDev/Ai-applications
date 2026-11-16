package com.mxclone.player.ui

import android.Manifest
import android.animation.ObjectAnimator
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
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
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import com.google.android.material.tabs.TabLayout
import com.mxclone.player.R
import java.io.ByteArrayInputStream
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.MediaScanner
import com.mxclone.player.databinding.ActivityMainBinding
import com.mxclone.player.model.MediaItemModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var adapter: MediaAdapter

    private var allVideos: List<MediaItemModel> = emptyList()
    private var allAudio: List<MediaItemModel> = emptyList()
    private var currentTabIndex: Int = 0 // 0 = Folders, 1 = Videos, 2 = Music, 3 = Vault
    private var musicSubMode: Int = 1 // 0 = Local Audio, 1 = Inbuilt Spotify Web
    private var spotifyLoadedOnce: Boolean = false
    private var selectedFolder: String? = null
    private var vaultUnlocked: Boolean = false
    private var vaultPinBuffer: String = ""
    private var searchQuery: String = ""

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        if (hasMediaPermission()) {
            currentTabIndex = 0
            binding.tabLayout.getTabAt(0)?.select()
            loadLibraryAsync(showToast = true)
            if (!MediaScanner.hasFullAllFilesAccess()) {
                binding.bannerFullStorage.visibility = View.VISIBLE
            }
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

    override fun onCreate(savedInstanceState: Bundle?) {
        val savedLang = AppPreferences.getAppLanguage(this)
        AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(savedLang))
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        adapter = MediaAdapter(
            onMediaClick = { item -> launchPlayer(item.uri, item.title) },
            onFolderClick = { bucket ->
                selectedFolder = bucket.name
                renderTab()
            },
            onVaultToggle = { item ->
                val movedToPrivate = MediaScanner.togglePrivateUri(this, item.uri)
                Toast.makeText(
                    this,
                    if (movedToPrivate) "Moved to Private Vault" else "Removed from Private Vault",
                    Toast.LENGTH_SHORT
                ).show()
                loadLibraryAsync()
            }
        )

        binding.recyclerMedia.layoutManager = LinearLayoutManager(this)
        binding.recyclerMedia.adapter = adapter

        binding.etSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                searchQuery = s?.toString()?.trim()?.lowercase() ?: ""
                renderTab()
            }
            override fun afterTextChanged(s: Editable?) {}
        })

        binding.btnOpenFile.setOnClickListener {
            filePickerLauncher.launch(arrayOf("video/*", "audio/*", "*/*"))
        }

        binding.btnDownloader.setOnClickListener {
            startActivity(Intent(this, DownloaderActivity::class.java))
        }

        binding.btnSettings.setOnClickListener {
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

        binding.btnStreamUrl.setOnClickListener { showStreamUrlDialog() }
        binding.btnGrantPermission.setOnClickListener { requestFullStorageAccess() }
        binding.btnBackFolder.setOnClickListener {
            selectedFolder = null
            renderTab()
        }

        binding.tabLayout.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab) {
                currentTabIndex = tab.position
                selectedFolder = null
                if (currentTabIndex != 3) {
                    vaultPinBuffer = ""
                    updatePinDots()
                }
                renderTab()
            }

            override fun onTabUnselected(tab: TabLayout.Tab) {}
            override fun onTabReselected(tab: TabLayout.Tab) {
                if (tab.position == 3 && !vaultUnlocked) {
                    renderTab()
                }
            }
        })

        binding.btnMusicSpotify.setOnClickListener {
            musicSubMode = 1
            renderTab()
        }
        binding.btnMusicLocal.setOnClickListener {
            musicSubMode = 0
            renderTab()
        }
        binding.btnSpotifyHome.setOnClickListener {
            binding.spotifyWebView.loadUrl("https://open.spotify.com")
        }
        binding.btnSpotifyReload.setOnClickListener {
            binding.spotifyWebView.reload()
        }

        setupVaultKeypad()
        setupSpotifyWebView()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (currentTabIndex == 2 && musicSubMode == 1 && binding.spotifyWebView.canGoBack()) {
                    binding.spotifyWebView.goBack()
                } else if (currentTabIndex == 0 && selectedFolder != null) {
                    selectedFolder = null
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

    override fun onResume() {
        super.onResume()
        updateStorageBanner()
        if ((hasMediaPermission() || MediaScanner.hasFullAllFilesAccess()) &&
            AppPreferences.isAutoScanEnabled(this)
        ) {
            loadLibraryAsync()
        }
    }

    private fun updateStorageBanner() {
        binding.bannerFullStorage.visibility =
            if (!MediaScanner.hasFullAllFilesAccess()) View.VISIBLE else View.GONE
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
            renderTab()
            if (showToast) {
                val folders = MediaScanner.groupByFolder(videos, audio).size
                Toast.makeText(
                    this@MainActivity,
                    "Auto-detected ${videos.size} videos in $folders folders & ${audio.size} audio files",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun matchesSearch(item: MediaItemModel): Boolean {
        if (searchQuery.isEmpty()) return true
        return item.title.lowercase().contains(searchQuery) ||
            item.folderName.lowercase().contains(searchQuery) ||
            item.codec.lowercase().contains(searchQuery)
    }

    private fun renderTab() {
        binding.folderBreadcrumbBar.visibility =
            if (currentTabIndex == 0 && selectedFolder != null) View.VISIBLE else View.GONE
        binding.tvCurrentFolder.text = selectedFolder ?: ""

        val isMusicTab = currentTabIndex == 2
        binding.musicSubBar.visibility = if (isMusicTab) View.VISIBLE else View.GONE

        if (isMusicTab) {
            val activeBg = ContextCompat.getColor(this, R.color.mx_primary)
            val inactiveBg = Color.TRANSPARENT
            binding.btnMusicSpotify.backgroundTintList =
                ColorStateList.valueOf(if (musicSubMode == 1) activeBg else inactiveBg)
            binding.btnMusicLocal.backgroundTintList =
                ColorStateList.valueOf(if (musicSubMode == 0) activeBg else inactiveBg)
        }

        val showSpotify = isMusicTab && musicSubMode == 1
        val isLockedVault = currentTabIndex == 3 && !vaultUnlocked
        binding.searchBarContainer.visibility = if (showSpotify || isLockedVault) View.GONE else View.VISIBLE
        binding.spotifyContainer.visibility = if (showSpotify) View.VISIBLE else View.GONE
        binding.vaultLockContainer.visibility = if (isLockedVault) View.VISIBLE else View.GONE
        binding.vaultUnlockedBar.visibility =
            if (currentTabIndex == 3 && vaultUnlocked) View.VISIBLE else View.GONE

        if (showSpotify) {
            binding.bannerFullStorage.visibility = View.GONE
            binding.recyclerMedia.visibility = View.GONE
            binding.emptyContainer.visibility = View.GONE
            if (!spotifyLoadedOnce) {
                spotifyLoadedOnce = true
                binding.spotifyWebView.loadUrl("https://open.spotify.com")
            }
            return
        }

        if (isLockedVault) {
            binding.bannerFullStorage.visibility = View.GONE
            binding.recyclerMedia.visibility = View.GONE
            binding.emptyContainer.visibility = View.GONE
            updatePinDots()
            return
        }

        updateStorageBanner()
        binding.recyclerMedia.visibility = View.VISIBLE

        val rows: List<LibraryRow> = when (currentTabIndex) {
            0 -> {
                // Folders tab shows ONLY video folders and video files inside them
                val folder = selectedFolder
                if (folder == null) {
                    MediaScanner.groupByFolder(allVideos)
                        .filter { searchQuery.isEmpty() || it.name.lowercase().contains(searchQuery) }
                        .map { LibraryRow.FolderRow(it) }
                } else {
                    allVideos
                        .filter { !it.isPrivate && it.folderName == folder && matchesSearch(it) }
                        .map { LibraryRow.MediaRow(it) }
                }
            }
            1 -> allVideos.filter { !it.isPrivate && matchesSearch(it) }.map { LibraryRow.MediaRow(it) }
            2 -> allAudio.filter { !it.isPrivate && matchesSearch(it) }.map { LibraryRow.MediaRow(it) }
            3 -> {
                val vaultItems = (allVideos + allAudio).filter { it.isPrivate && matchesSearch(it) }
                binding.tvVaultSummary.text =
                    "${vaultItems.size} Encrypted ${if (vaultItems.size == 1) "File" else "Files"}"
                vaultItems.map { LibraryRow.MediaRow(it) }
            }
            else -> emptyList()
        }

        adapter.submitRows(rows)
        val isEmpty = rows.isEmpty()
        val missingPermission = !hasMediaPermission() && !MediaScanner.hasFullAllFilesAccess()
        binding.emptyContainer.visibility = if (isEmpty) View.VISIBLE else View.GONE
        binding.btnGrantPermission.visibility = if (missingPermission && currentTabIndex != 3) View.VISIBLE else View.GONE
        binding.tvEmptyMessage.text = when {
            currentTabIndex == 3 -> "Your Private Vault is empty.\nTap the lock icon on any video or audio item to hide it securely here."
            missingPermission -> getString(R.string.empty_media)
            else -> "No media files found in this view. Tap 'Scan' or grant All Files Access above."
        }
    }

    private fun setupVaultKeypad() {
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
        binding.btnLockVault.setOnClickListener {
            vaultUnlocked = false
            vaultPinBuffer = ""
            binding.tvVaultPinError.visibility = View.INVISIBLE
            renderTab()
        }
        binding.btnChangeVaultPin.setOnClickListener { showChangePinDialog() }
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
                    launchPlayer(Uri.parse(rawUrl), rawUrl.substringAfterLast('/').ifEmpty { "Network Stream" })
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun launchPlayer(uri: Uri, title: String) {
        val intent = Intent(this, PlayerActivity::class.java).apply {
            if (uri.scheme != "file") {
                data = uri
            }
            putExtra(PlayerActivity.EXTRA_MEDIA_URI, uri.toString())
            putExtra(PlayerActivity.EXTRA_TITLE, title)
        }
        startActivity(intent)
    }

    override fun onDestroy() {
        binding.spotifyWebView.stopLoading()
        binding.spotifyWebView.destroy()
        super.onDestroy()
    }
}
