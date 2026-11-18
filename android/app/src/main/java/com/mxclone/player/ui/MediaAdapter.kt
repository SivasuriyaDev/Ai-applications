package com.mxclone.player.ui

import android.content.ContentUris
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import android.view.HapticFeedbackConstants
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.core.widget.ImageViewCompat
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
    private val onMoreMediaClick: (MediaItemModel) -> Unit,
    private val onMoreFolderClick: (FolderBucket) -> Unit
) : RecyclerView.Adapter<MediaAdapter.ViewHolder>() {

    private var rows: List<LibraryRow> = emptyList()
    private val adapterScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val thumbCache = LruCache<String, Bitmap>(72)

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
        private var boundKey: String? = null

        fun bind(row: LibraryRow) {
            thumbJob?.cancel()
            val ctx = binding.root.context

            when (row) {
                is LibraryRow.MediaRow -> {
                    val item = row.item
                    val uriKey = item.uri.toString()
                    boundKey = uriKey

                    val isFav = AppPreferences.isFavorite(ctx, uriKey)
                    binding.ivFavoriteIndicator.visibility = if (isFav) View.VISIBLE else View.GONE
                    binding.ivFolderCorner.visibility = View.GONE

                    binding.tvBadgeType.visibility = View.VISIBLE
                    binding.tvBadgeType.text = item.codec.ifEmpty { if (item.isAudio) "AUD" else "VID" }
                    binding.tvTitle.text = item.title
                    val dur = if (item.durationMs > 0) "${MediaFormatter.formatDuration(item.durationMs)} · " else ""
                    binding.tvMeta.text =
                        "${item.folderName} · $dur${MediaFormatter.formatSize(item.sizeBytes)}"

                    val resumeMs = AppPreferences.getResumePosition(ctx, uriKey)
                    if (!item.isAudio && item.durationMs > 0 && resumeMs > 0L) {
                        val pct = ((resumeMs * 100L) / item.durationMs).toInt().coerceIn(2, 100)
                        binding.pbResume.progress = pct
                        binding.pbResume.visibility = View.VISIBLE
                    } else {
                        binding.pbResume.visibility = View.GONE
                    }

                    binding.ivTypeIcon.setImageResource(
                        if (item.isAudio) R.drawable.ic_music else R.drawable.ic_video
                    )
                    ImageViewCompat.setImageTintList(
                        binding.ivTypeIcon,
                        ColorStateList.valueOf(
                            ContextCompat.getColor(
                                ctx,
                                if (item.isAudio) R.color.mx_emerald else R.color.mx_primary_light
                            )
                        )
                    )
                    binding.ivTypeIcon.visibility = View.VISIBLE
                    binding.ivThumb.visibility = View.GONE
                    binding.ivThumb.setImageBitmap(null)

                    if (!item.isAudio) {
                        bindAsyncThumbnail(item.uri, uriKey, showFolderCorner = false)
                    }

                    binding.btnMoreActions.contentDescription = "More options for ${item.title}"
                    binding.btnMoreActions.setOnClickListener { onMoreMediaClick(item) }

                    binding.root.setOnClickListener { onMediaClick(item) }
                    binding.root.setOnLongClickListener { view ->
                        view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                        onEditMediaClick(item)
                        true
                    }
                }

                is LibraryRow.FolderRow -> {
                    val bucket = row.bucket
                    val previewUri = bucket.previewUri
                    val cacheKey = previewUri?.toString()
                    boundKey = cacheKey

                    binding.ivFavoriteIndicator.visibility = View.GONE
                    binding.pbResume.visibility = View.GONE
                    binding.ivThumb.visibility = View.GONE
                    binding.ivThumb.setImageBitmap(null)
                    binding.ivFolderCorner.visibility = View.GONE
                    binding.ivTypeIcon.visibility = View.VISIBLE

                    val isAudioOnlyFolder = bucket.videoCount == 0 && bucket.audioCount > 0
                    binding.ivTypeIcon.setImageResource(
                        if (isAudioOnlyFolder) R.drawable.ic_music else R.drawable.ic_folder
                    )
                    ImageViewCompat.setImageTintList(
                        binding.ivTypeIcon,
                        ColorStateList.valueOf(
                            ContextCompat.getColor(
                                ctx,
                                if (isAudioOnlyFolder) R.color.mx_emerald else R.color.mx_primary_light
                            )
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

                    if (previewUri != null && cacheKey != null) {
                        bindAsyncThumbnail(previewUri, cacheKey, showFolderCorner = true)
                    }

                    binding.btnMoreActions.contentDescription = "More options for folder ${bucket.name}"
                    binding.btnMoreActions.setOnClickListener { onMoreFolderClick(bucket) }

                    binding.root.setOnClickListener { onFolderClick(bucket) }
                    binding.root.setOnLongClickListener { view ->
                        view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                        onEditFolderClick(bucket)
                        true
                    }
                }
            }
        }

        private fun bindAsyncThumbnail(uri: Uri, cacheKey: String, showFolderCorner: Boolean) {
            val cached = thumbCache.get(cacheKey)
            if (cached != null) {
                binding.ivThumb.setImageBitmap(cached)
                binding.ivThumb.visibility = View.VISIBLE
                binding.ivTypeIcon.visibility = View.GONE
                binding.ivFolderCorner.visibility = if (showFolderCorner) View.VISIBLE else View.GONE
                return
            }
            thumbJob = adapterScope.launch {
                val bmp = withContext(Dispatchers.IO) { loadVideoThumbnail(uri) }
                if (bmp != null) {
                    thumbCache.put(cacheKey, bmp)
                    if (boundKey == cacheKey) {
                        binding.ivThumb.setImageBitmap(bmp)
                        binding.ivThumb.visibility = View.VISIBLE
                        binding.ivTypeIcon.visibility = View.GONE
                        binding.ivFolderCorner.visibility = if (showFolderCorner) View.VISIBLE else View.GONE
                    }
                }
            }
        }

        @Suppress("DEPRECATION")
        private fun loadVideoThumbnail(uri: Uri): Bitmap? {
            val ctx = binding.root.context
            return try {
                if (uri.scheme == "content" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ctx.contentResolver.loadThumbnail(uri, Size(240, 160), null)
                } else if (uri.scheme == "content") {
                    val id = ContentUris.parseId(uri)
                    MediaStore.Video.Thumbnails.getThumbnail(
                        ctx.contentResolver,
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
                            retriever.setDataSource(ctx, uri)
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
