package com.mxclone.player.ui

import android.content.ContentUris
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.os.Build
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.RecyclerView
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.databinding.ItemMediaBinding
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaFormatter
import com.mxclone.player.model.MediaItemModel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed class LibraryRow {
    data class MediaRow(val item: MediaItemModel) : LibraryRow()
    data class FolderRow(val bucket: FolderBucket) : LibraryRow()
}

class MediaAdapter(
    private val onMediaClick: (MediaItemModel) -> Unit,
    private val onFolderClick: (FolderBucket) -> Unit,
    private val onEditMediaClick: (MediaItemModel) -> Unit,
    private val onEditFolderClick: (FolderBucket) -> Unit,
    private val onVaultToggle: (MediaItemModel) -> Unit,
    private val onDeleteMediaClick: (MediaItemModel) -> Unit,
    private val onFavoriteToggle: (MediaItemModel) -> Unit
) : RecyclerView.Adapter<MediaAdapter.ViewHolder>() {

    private var rows: List<LibraryRow> = emptyList()
    private val adapterScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val thumbCache = LruCache<String, Bitmap>(64)

    fun submitRows(newRows: List<LibraryRow>) {
        rows = newRows
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
        val binding = ItemMediaBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return ViewHolder(binding)
    }

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        holder.bind(rows[position])
    }

    override fun getItemCount(): Int = rows.size

    inner class ViewHolder(private val binding: ItemMediaBinding) :
        RecyclerView.ViewHolder(binding.root) {

        private var thumbJob: Job? = null
        private var boundUri: String? = null

        fun bind(row: LibraryRow) {
            thumbJob?.cancel()
            val ctx = binding.root.context

            when (row) {
                is LibraryRow.MediaRow -> {
                    val item = row.item
                    val uriKey = item.uri.toString()
                    boundUri = uriKey

                    binding.ivChevron.visibility = View.GONE
                    binding.btnFavoriteAction.visibility = View.VISIBLE
                    binding.btnEditAction.visibility = View.VISIBLE
                    binding.btnVaultAction.visibility = View.VISIBLE
                    binding.btnDeleteAction.visibility = View.VISIBLE

                    val isFav = AppPreferences.isFavorite(ctx, uriKey)
                    binding.btnFavoriteAction.setImageResource(
                        if (isFav) R.drawable.ic_star else R.drawable.ic_star_outline
                    )
                    binding.btnFavoriteAction.setColorFilter(
                        ContextCompat.getColor(
                            ctx,
                            if (isFav) R.color.mx_amber else R.color.mx_text_muted
                        )
                    )
                    binding.btnFavoriteAction.setOnClickListener { onFavoriteToggle(item) }
                    binding.btnEditAction.setOnClickListener { onEditMediaClick(item) }
                    binding.btnDeleteAction.setOnClickListener { onDeleteMediaClick(item) }

                    binding.btnVaultAction.setImageResource(
                        if (item.isPrivate) R.drawable.ic_lock_open else R.drawable.ic_lock
                    )
                    binding.btnVaultAction.setColorFilter(
                        ContextCompat.getColor(
                            ctx,
                            if (item.isPrivate) R.color.mx_amber else R.color.mx_rose
                        )
                    )
                    binding.btnVaultAction.setOnClickListener { onVaultToggle(item) }

                    binding.tvBadgeType.visibility = View.VISIBLE
                    binding.tvBadgeType.text = item.codec.ifEmpty { if (item.isAudio) "AUD" else "VID" }
                    binding.tvTitle.text = item.title
                    val dur = if (item.durationMs > 0) "${MediaFormatter.formatDuration(item.durationMs)} · " else ""
                    binding.tvMeta.text =
                        "${item.folderName} · $dur${MediaFormatter.formatSize(item.sizeBytes)}"

                    binding.ivTypeIcon.setImageResource(
                        if (item.isAudio) R.drawable.ic_music else R.drawable.ic_video
                    )
                    binding.ivTypeIcon.setColorFilter(
                        ContextCompat.getColor(
                            ctx,
                            if (item.isAudio) R.color.mx_emerald else R.color.mx_primary_light
                        )
                    )
                    binding.ivTypeIcon.visibility = View.VISIBLE
                    binding.ivThumb.visibility = View.GONE
                    binding.ivThumb.setImageBitmap(null)

                    if (!item.isAudio) {
                        val cached = thumbCache.get(uriKey)
                        if (cached != null) {
                            binding.ivThumb.setImageBitmap(cached)
                            binding.ivThumb.visibility = View.VISIBLE
                            binding.ivTypeIcon.visibility = View.GONE
                        } else {
                            thumbJob = adapterScope.launch {
                                val bmp = withContext(Dispatchers.IO) { loadVideoThumbnail(item) }
                                if (bmp != null) {
                                    thumbCache.put(uriKey, bmp)
                                    if (boundUri == uriKey) {
                                        binding.ivThumb.setImageBitmap(bmp)
                                        binding.ivThumb.visibility = View.VISIBLE
                                        binding.ivTypeIcon.visibility = View.GONE
                                    }
                                }
                            }
                        }
                    }

                    binding.root.setOnClickListener { onMediaClick(item) }
                    binding.root.setOnLongClickListener {
                        onEditMediaClick(item)
                        true
                    }
                }

                is LibraryRow.FolderRow -> {
                    val bucket = row.bucket
                    boundUri = null
                    binding.ivThumb.visibility = View.GONE
                    binding.ivThumb.setImageBitmap(null)
                    binding.ivTypeIcon.visibility = View.VISIBLE
                    val isAudioOnlyFolder = bucket.videoCount == 0 && bucket.audioCount > 0
                    binding.ivTypeIcon.setImageResource(
                        if (isAudioOnlyFolder) R.drawable.ic_music else R.drawable.ic_folder
                    )
                    binding.ivTypeIcon.setColorFilter(
                        ContextCompat.getColor(
                            ctx,
                            if (isAudioOnlyFolder) R.color.mx_emerald else R.color.mx_primary_light
                        )
                    )
                    binding.tvBadgeType.visibility = View.GONE

                    binding.tvTitle.text = bucket.name
                    val summary = when {
                        bucket.videoCount > 0 && bucket.audioCount > 0 ->
                            "${bucket.videoCount} videos · ${bucket.audioCount} tracks"
                        isAudioOnlyFolder -> {
                            val trackWord = if (bucket.audioCount == 1) "track" else "tracks"
                            "${bucket.audioCount} $trackWord"
                        }
                        else -> {
                            val videoWord = if (bucket.videoCount == 1) "video" else "videos"
                            "${bucket.videoCount} $videoWord"
                        }
                    }
                    binding.tvMeta.text = "$summary · ${MediaFormatter.formatSize(bucket.totalSizeBytes)}"

                    binding.btnFavoriteAction.visibility = View.GONE
                    binding.btnEditAction.visibility = View.VISIBLE
                    binding.btnEditAction.setOnClickListener { onEditFolderClick(bucket) }
                    binding.btnVaultAction.visibility = View.GONE
                    binding.btnDeleteAction.visibility = View.GONE
                    binding.ivChevron.visibility = View.VISIBLE
                    binding.root.setOnClickListener { onFolderClick(bucket) }
                    binding.root.setOnLongClickListener {
                        onEditFolderClick(bucket)
                        true
                    }
                }
            }
        }

        @Suppress("DEPRECATION")
        private fun loadVideoThumbnail(item: MediaItemModel): Bitmap? {
            val ctx = binding.root.context
            return try {
                if (item.uri.scheme == "content" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ctx.contentResolver.loadThumbnail(item.uri, Size(240, 160), null)
                } else if (item.uri.scheme == "content") {
                    val id = ContentUris.parseId(item.uri)
                    MediaStore.Video.Thumbnails.getThumbnail(
                        ctx.contentResolver,
                        id,
                        MediaStore.Video.Thumbnails.MINI_KIND,
                        null
                    )
                } else {
                    val retriever = MediaMetadataRetriever()
                    try {
                        val path = item.uri.path
                        if (item.uri.scheme == "file" && !path.isNullOrEmpty()) {
                            retriever.setDataSource(path)
                        } else {
                            retriever.setDataSource(ctx, item.uri)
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
    }
}
