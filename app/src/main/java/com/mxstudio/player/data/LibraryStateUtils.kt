package com.mxstudio.player.data

import com.mxstudio.player.model.FolderGroup
import com.mxstudio.player.model.MediaBookmark
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.RepeatMode
import com.mxstudio.player.model.SortField
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.random.Random

object LibraryStateUtils {

    private val UNWANTED_AUDIO_RE = Regex(
        "ringtone|notification|alarm|call[\\s_-]*rec|voice[\\s_-]*note|ptt[-_]|audioclip",
        RegexOption.IGNORE_CASE
    )

    fun groupMediaByFolder(items: List<MediaItem>): List<FolderGroup> {
        return items.groupBy { it.folder }
            .entries
            .map { (name, folderItems) ->
                val thumbUrl = folderItems.firstOrNull { !it.thumbnailUrl.isNullOrBlank() }?.thumbnailUrl
                val thumbRes = folderItems.firstOrNull { !it.drawableResName.isNullOrBlank() }?.drawableResName
                FolderGroup(
                    name = name,
                    itemCount = folderItems.size,
                    videoCount = folderItems.count { it.kind == MediaKind.VIDEO },
                    audioCount = folderItems.count { it.kind == MediaKind.AUDIO },
                    totalSizeBytes = folderItems.sumOf { it.sizeBytes },
                    totalDurationSec = folderItems.sumOf { it.durationSec },
                    previewThumbnailUrl = thumbUrl,
                    previewDrawableResName = thumbRes,
                    items = folderItems
                )
            }
            .sortedBy { it.name.lowercase(Locale.US) }
    }

    fun sortMediaItems(items: List<MediaItem>, field: SortField, ascending: Boolean = true): List<MediaItem> {
        val sorted = when (field) {
            SortField.TITLE -> items.sortedBy { it.title.lowercase(Locale.US) }
            SortField.DURATION -> items.sortedBy { it.durationSec }
            SortField.SIZE -> items.sortedBy { it.sizeBytes }
            SortField.DATE -> items.sortedBy { it.dateAdded }
        }
        return if (ascending) sorted else sorted.reversed()
    }

    fun getContinueWatching(items: List<MediaItem>, limit: Int = 5): List<MediaItem> {
        return items.filter {
            !it.isPrivate &&
                it.resumeSec > 0.0 &&
                it.durationSec > 0 &&
                it.resumeSec < maxOf(1, it.durationSec - 2)
        }.sortedWith(
            compareByDescending<MediaItem> { it.lastPlayedAt ?: 0L }
                .thenByDescending { it.dateAdded }
        ).take(limit)
    }

    fun computeResumePercent(resumeSec: Double, durationSec: Int): Int {
        if (durationSec <= 0 || resumeSec <= 0.0) return 0
        return ((resumeSec / durationSec.toDouble()) * 100.0).roundToInt().coerceIn(1, 100)
    }

    fun clampResumePosition(posSec: Double, durationSec: Int): Double {
        if (!posSec.isFinite() || posSec <= 0.0) return 0.0
        if (durationSec > 4 && posSec >= durationSec - 2.0) return 0.0
        return if (durationSec > 0) posSec.coerceIn(0.0, durationSec.toDouble()) else posSec
    }

    fun isUnwantedAudioClip(item: MediaItem, minDurationSec: Int = 30): Boolean {
        if (item.kind != MediaKind.AUDIO) return false
        if (item.durationSec in 1 until minDurationSec) return true
        val hay = "${item.title} ${item.filename} ${item.folder}"
        return UNWANTED_AUDIO_RE.containsMatchIn(hay)
    }

    fun filterMusicItems(
        items: List<MediaItem>,
        hiddenAudioIds: Set<String>,
        hiddenAudioFolders: Set<String>,
        hideShortAudio: Boolean,
        showHiddenOnly: Boolean
    ): Pair<List<MediaItem>, Int> {
        val out = mutableListOf<MediaItem>()
        var hiddenCount = 0
        for (item in items) {
            if (item.kind != MediaKind.AUDIO || item.isPrivate) continue
            val isHidden = item.id in hiddenAudioIds ||
                item.folder in hiddenAudioFolders ||
                (hideShortAudio && isUnwantedAudioClip(item))
            if (isHidden) hiddenCount++
            if (if (showHiddenOnly) isHidden else !isHidden) {
                out.add(item)
            }
        }
        return out to hiddenCount
    }

    fun selectLastResumeItem(
        items: List<MediaItem>,
        lastPlayedId: String?,
        kindFilter: MediaKind? = null,
        fallbackToFirst: Boolean = false
    ): MediaItem? {
        val pool = items.filter { !it.isPrivate && (kindFilter == null || it.kind == kindFilter) }
        if (pool.isEmpty()) return null
        if (!lastPlayedId.isNullOrBlank()) {
            pool.firstOrNull { it.id == lastPlayedId }?.let { return it }
        }
        pool.filter { (it.lastPlayedAt ?: 0L) > 0L }
            .maxByOrNull { it.lastPlayedAt ?: 0L }
            ?.let { return it }
        getContinueWatching(pool, 1).firstOrNull()?.let { return it }
        return if (fallbackToFirst) pool.firstOrNull() else null
    }

    fun resolveAdjacentQueueItemId(
        queueIds: List<String>,
        currentId: String,
        forward: Boolean,
        repeatMode: RepeatMode,
        shuffleEnabled: Boolean,
        isAutoAdvance: Boolean = false
    ): String? {
        if (queueIds.isEmpty()) return null
        if (isAutoAdvance && repeatMode == RepeatMode.ONE) return currentId
        val idx = queueIds.indexOf(currentId)
        if (idx < 0) return queueIds.firstOrNull()

        if (shuffleEnabled && queueIds.size > 1) {
            val candidates = queueIds.filter { it != currentId }
            return candidates[Random.nextInt(candidates.size)]
        }

        if (queueIds.size == 1) {
            return if (repeatMode != RepeatMode.OFF || !isAutoAdvance) queueIds[0] else null
        }

        return if (forward) {
            if (idx + 1 < queueIds.size) queueIds[idx + 1]
            else if (repeatMode == RepeatMode.ALL || !isAutoAdvance) queueIds[0]
            else null
        } else {
            if (idx - 1 >= 0) queueIds[idx - 1]
            else if (repeatMode == RepeatMode.ALL || !isAutoAdvance) queueIds.last()
            else null
        }
    }

    fun addBookmark(items: List<MediaItem>, itemId: String, timeSec: Double, label: String): List<MediaItem> {
        val safeTime = (timeSec.coerceAtLeast(0.0) * 10.0).roundToInt() / 10.0
        val cleanLabel = label.trim().ifBlank { "Bookmark" }
        return items.map { item ->
            if (item.id != itemId) item
            else {
                val bm = MediaBookmark(
                    id = "bm-${System.currentTimeMillis()}-${Random.nextInt(1000, 9999)}",
                    timeSec = safeTime,
                    label = cleanLabel,
                    createdAt = java.time.Instant.now().toString()
                )
                item.copy(bookmarks = (item.bookmarks + bm).sortedBy { it.timeSec })
            }
        }
    }
}
