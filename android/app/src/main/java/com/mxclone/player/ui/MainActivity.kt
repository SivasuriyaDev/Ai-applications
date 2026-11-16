package com.mxclone.player.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.LinearLayoutManager
import com.google.android.material.tabs.TabLayout
import com.mxclone.player.data.MediaScanner
import com.mxclone.player.databinding.ActivityMainBinding
import com.mxclone.player.model.MediaItemModel

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var adapter: MediaAdapter

    private var allVideos: List<MediaItemModel> = emptyList()
    private var allAudio: List<MediaItemModel> = emptyList()
    private var currentTabIndex: Int = 0
    private var selectedFolder: String? = null
    private var vaultUnlocked: Boolean = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        loadLibrary()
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
                loadLibrary()
            }
        )

        binding.recyclerMedia.layoutManager = LinearLayoutManager(this)
        binding.recyclerMedia.adapter = adapter

        binding.btnOpenFile.setOnClickListener {
            filePickerLauncher.launch(arrayOf("video/*", "audio/*"))
        }

        binding.btnStreamUrl.setOnClickListener { showStreamUrlDialog() }
        binding.btnGrantPermission.setOnClickListener { requestMediaPermissions() }
        binding.btnBackFolder.setOnClickListener {
            selectedFolder = null
            renderTab()
        }

        binding.tabLayout.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: TabLayout.Tab) {
                currentTabIndex = tab.position
                selectedFolder = null
                if (currentTabIndex == 3 && !vaultUnlocked) {
                    promptVaultPin()
                } else {
                    renderTab()
                }
            }

            override fun onTabUnselected(tab: TabLayout.Tab) {}
            override fun onTabReselected(tab: TabLayout.Tab) {
                if (tab.position == 3 && !vaultUnlocked) {
                    promptVaultPin()
                }
            }
        })

        if (hasMediaPermission()) {
            loadLibrary()
        } else {
            requestMediaPermissions()
        }
    }

    override fun onResume() {
        super.onResume()
        if (hasMediaPermission()) {
            loadLibrary()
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

    private fun requestMediaPermissions() {
        permissionLauncher.launch(requiredPermissions())
    }

    private fun loadLibrary() {
        allVideos = MediaScanner.scanVideos(this)
        allAudio = MediaScanner.scanAudio(this)
        renderTab()
    }

    private fun renderTab() {
        binding.folderBreadcrumbBar.visibility =
            if (currentTabIndex == 1 && selectedFolder != null) View.VISIBLE else View.GONE
        binding.tvCurrentFolder.text = selectedFolder ?: ""

        val rows: List<LibraryRow> = when (currentTabIndex) {
            0 -> allVideos.filter { !it.isPrivate }.map { LibraryRow.MediaRow(it) }
            1 -> {
                val folder = selectedFolder
                if (folder == null) {
                    MediaScanner.groupByFolder(allVideos).map { LibraryRow.FolderRow(it) }
                } else {
                    allVideos
                        .filter { !it.isPrivate && it.folderName == folder }
                        .map { LibraryRow.MediaRow(it) }
                }
            }
            2 -> allAudio.filter { !it.isPrivate }.map { LibraryRow.MediaRow(it) }
            3 -> {
                if (!vaultUnlocked) {
                    emptyList()
                } else {
                    (allVideos + allAudio).filter { it.isPrivate }.map { LibraryRow.MediaRow(it) }
                }
            }
            else -> emptyList()
        }

        adapter.submitRows(rows)
        val isEmpty = rows.isEmpty()
        binding.emptyContainer.visibility = if (isEmpty) View.VISIBLE else View.GONE
        binding.btnGrantPermission.visibility = if (!hasMediaPermission()) View.VISIBLE else View.GONE
        binding.tvEmptyMessage.text = when {
            !hasMediaPermission() -> getString(com.mxclone.player.R.string.empty_media)
            currentTabIndex == 3 && !vaultUnlocked -> "Private Vault is locked. Default PIN is 1234."
            currentTabIndex == 3 -> "No hidden files in Private Vault yet. Tap 'Vault' on any media item."
            else -> "No media files found in this view. Tap 'Open File' or 'Stream URL'."
        }
    }

    private fun promptVaultPin() {
        val input = EditText(this).apply {
            hint = "Enter 4-digit PIN (default: 1234)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        AlertDialog.Builder(this)
            .setTitle("Private Vault PIN")
            .setView(input)
            .setPositiveButton("Unlock") { _, _ ->
                val entered = input.text.toString().trim()
                if (entered == MediaScanner.getVaultPin(this)) {
                    vaultUnlocked = true
                    renderTab()
                } else {
                    Toast.makeText(this, "Incorrect PIN", Toast.LENGTH_SHORT).show()
                    renderTab()
                }
            }
            .setNegativeButton("Cancel") { _, _ ->
                binding.tabLayout.getTabAt(0)?.select()
            }
            .show()
    }

    private fun showStreamUrlDialog() {
        val input = EditText(this).apply {
            hint = "https://... (.mp4, .m3u8, .mpd)"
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
            data = uri
            putExtra(PlayerActivity.EXTRA_TITLE, title)
        }
        startActivity(intent)
    }
}
