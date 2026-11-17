package com.mxclone.player.model

import android.net.Uri
import java.util.Locale

data class MediaItemModel(
    val id: Long,
    val title: String,
    val uri: Uri,
    val folderName: String,
    val durationMs: Long,
    val sizeBytes: Long,
    val isAudio: Boolean,
    val codec: String = "",
    val isPrivate: Boolean = false,
    val filePath: String? = null,
    val dateAddedSec: Long = 0L
)

data class FolderBucket(
    val name: String,
    val count: Int,
    val videoCount: Int,
    val audioCount: Int,
    val totalSizeBytes: Long,
    val previewUri: Uri? = null
)

object MediaFormatter {
    fun formatDuration(ms: Long): String {
        val totalSeconds = (ms / 1000).coerceAtLeast(0)
        val hours = totalSeconds / 3600
        val minutes = (totalSeconds % 3600) / 60
        val seconds = totalSeconds % 60
        return if (hours > 0) {
            String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        } else {
            String.format(Locale.US, "%02d:%02d", minutes, seconds)
        }
    }

    fun formatSize(bytes: Long): String {
        val mb = bytes / (1024.0 * 1024.0)
        return if (mb >= 1024.0) {
            String.format(Locale.US, "%.2f GB", mb / 1024.0)
        } else {
            String.format(Locale.US, "%.1f MB", mb.coerceAtLeast(0.1))
        }
    }
}
