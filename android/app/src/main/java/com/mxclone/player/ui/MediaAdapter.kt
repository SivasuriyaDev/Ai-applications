package com.mxclone.player.ui

import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import com.mxclone.player.databinding.ItemMediaBinding
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaFormatter
import com.mxclone.player.model.MediaItemModel

sealed class LibraryRow {
    data class MediaRow(val item: MediaItemModel) : LibraryRow()
    data class FolderRow(val bucket: FolderBucket) : LibraryRow()
}

class MediaAdapter(
    private val onMediaClick: (MediaItemModel) -> Unit,
    private val onFolderClick: (FolderBucket) -> Unit,
    private val onVaultToggle: (MediaItemModel) -> Unit
) : RecyclerView.Adapter<MediaAdapter.ViewHolder>() {

    private var rows: List<LibraryRow> = emptyList()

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

        fun bind(row: LibraryRow) {
            when (row) {
                is LibraryRow.MediaRow -> {
                    val item = row.item
                    binding.tvBadgeType.text = if (item.isAudio) "AUD" else "VID"
                    binding.tvTitle.text = item.title
                    binding.tvMeta.text =
                        "${item.folderName} · ${MediaFormatter.formatDuration(item.durationMs)} · ${MediaFormatter.formatSize(item.sizeBytes)}"
                    binding.btnVaultAction.visibility = View.VISIBLE
                    binding.btnVaultAction.text = if (item.isPrivate) "Unhide" else "Vault"
                    binding.btnVaultAction.setOnClickListener { onVaultToggle(item) }
                    binding.root.setOnClickListener { onMediaClick(item) }
                }

                is LibraryRow.FolderRow -> {
                    val bucket = row.bucket
                    binding.tvBadgeType.text = "DIR"
                    binding.tvTitle.text = bucket.name
                    binding.tvMeta.text =
                        "${bucket.count} items · ${MediaFormatter.formatSize(bucket.totalSizeBytes)}"
                    binding.btnVaultAction.visibility = View.GONE
                    binding.root.setOnClickListener { onFolderClick(bucket) }
                }
            }
        }
    }
}
