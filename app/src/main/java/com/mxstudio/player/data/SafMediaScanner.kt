package com.mxstudio.player.data

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import androidx.documentfile.provider.DocumentFile
import com.mxstudio.player.model.MediaItem
import com.mxstudio.player.model.MediaKind
import com.mxstudio.player.model.SubtitleTrack
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.BufferedReader
import java.io.InputStreamReader
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

object SafMediaScanner {

    private val VIDEO_EXTS = setOf(
        "mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v", "ts", "m2ts",
        "mts", "vob", "mpg", "mpeg", "3gp", "3g2", "divx", "rmvb", "asf", "ogv", "f4v"
    )

    private val AUDIO_EXTS = setOf(
        "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "alac", "aiff",
        "aif", "ac3", "eac3", "dts", "dtshd", "truehd", "mlp", "ape", "wv", "mka",
        "dsf", "dff", "amr", "awb", "caf", "mp2"
    )

    private val SUBTITLE_EXTS = setOf("srt", "vtt", "ass", "ssa", "sub")

    suspend fun scanFolderTree(context: Context, treeUri: Uri): List<MediaItem> = withContext(Dispatchers.IO) {
        val root = DocumentFile.fromTreeUri(context, treeUri) ?: return@withContext emptyList()
        val found = mutableListOf<MediaItem>()
        val rootName = root.name?.takeIf { it.isNotBlank() } ?: "Device Storage"
        scanDirectoryRecursive(context, root, rootName, 0, found)
        found
    }

    private fun scanDirectoryRecursive(
        context: Context,
        dir: DocumentFile,
        folderLabel: String,
        depth: Int,
        out: MutableList<MediaItem>
    ) {
        if (depth > 6 || out.size >= 800) return
        val children = runCatching { dir.listFiles() }.getOrNull() ?: return
        val subtitleFiles = mutableListOf<Pair<String, Uri>>()
        val mediaDocs = mutableListOf<DocumentFile>()

        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".")) continue
            if (child.isDirectory) {
                scanDirectoryRecursive(context, child, name, depth + 1, out)
            } else if (child.isFile) {
                val ext = name.substringAfterLast('.', "").lowercase(Locale.US)
                if (ext in SUBTITLE_EXTS) {
                    subtitleFiles.add(name to child.uri)
                } else if (ext in VIDEO_EXTS || ext in AUDIO_EXTS) {
                    mediaDocs.add(child)
                }
            }
        }

        for (doc in mediaDocs) {
            val item = extractMediaItemFromDocument(context, doc, folderLabel, subtitleFiles)
            if (item != null) out.add(item)
        }
    }

    suspend fun importPickedUris(context: Context, uris: List<Uri>): List<MediaItem> = withContext(Dispatchers.IO) {
        val results = mutableListOf<MediaItem>()
        val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        for (uri in uris) {
            val doc = DocumentFile.fromSingleUri(context, uri)
            val filename = doc?.name ?: queryDisplayName(context, uri) ?: "media_${uri.hashCode()}"
            val size = doc?.length() ?: querySize(context, uri)
            val ext = filename.substringAfterLast('.', "").lowercase(Locale.US)
            val mime = context.contentResolver.getType(uri).orEmpty().lowercase(Locale.US)
            val isAudio = ext in AUDIO_EXTS || mime.startsWith("audio/")
            val kind = if (isAudio) MediaKind.AUDIO else MediaKind.VIDEO

            val item = buildMediaItem(
                context = context,
                uri = uri,
                filename = filename,
                folder = if (isAudio) "Imported Audio" else "Imported Videos",
                kind = kind,
                sizeBytes = size,
                dateAdded = dateFmt.format(Date()),
                sidecarSubtitles = emptyList()
            )
            results.add(item)
        }
        results
    }

    private fun extractMediaItemFromDocument(
        context: Context,
        doc: DocumentFile,
        folderLabel: String,
        folderSubtitles: List<Pair<String, Uri>>
    ): MediaItem? {
        val filename = doc.name ?: return null
        val ext = filename.substringAfterLast('.', "").lowercase(Locale.US)
        val kind = when {
            ext in AUDIO_EXTS -> MediaKind.AUDIO
            ext in VIDEO_EXTS -> MediaKind.VIDEO
            else -> return null
        }

        val matchedSubs = if (kind == MediaKind.VIDEO) {
            loadMatchingSubtitles(context, filename, folderSubtitles)
        } else {
            emptyList()
        }

        val df = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        val lastMod = doc.lastModified().takeIf { it > 0 } ?: System.currentTimeMillis()
        return buildMediaItem(
            context = context,
            uri = doc.uri,
            filename = filename,
            folder = folderLabel,
            kind = kind,
            sizeBytes = doc.length(),
            dateAdded = df.format(Date(lastMod)),
            sidecarSubtitles = matchedSubs
        )
    }

    private fun buildMediaItem(
        context: Context,
        uri: Uri,
        filename: String,
        folder: String,
        kind: MediaKind,
        sizeBytes: Long,
        dateAdded: String,
        sidecarSubtitles: List<SubtitleTrack>
    ): MediaItem {
        val extUp = filename.substringAfterLast('.', "").uppercase(Locale.US).ifBlank {
            if (kind == MediaKind.AUDIO) "AUDIO" else "VIDEO"
        }
        var title = filename.substringBeforeLast('.').ifBlank { filename }
        var artist: String? = null
        var album: String? = null
        var durationSec = 0
        var resolution = if (kind == MediaKind.AUDIO) "$extUp Audio" else "Local $extUp"

        val mmr = MediaMetadataRetriever()
        try {
            mmr.setDataSource(context, uri)
            val rawTitle = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)?.trim()
            if (!rawTitle.isNullOrBlank()) title = rawTitle
            val rawArtist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)?.trim()
            if (!rawArtist.isNullOrBlank() && !rawArtist.equals("<unknown>", true)) artist = rawArtist
            val rawAlbum = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)?.trim()
            if (!rawAlbum.isNullOrBlank()) album = rawAlbum
            val durMs = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            if (durMs > 0) durationSec = (durMs / 1000.0).roundToInt()

            if (kind == MediaKind.VIDEO) {
                val w = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                val h = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                if (w > 0 && h > 0) resolution = "${w}x${h}"
            } else {
                val bitrate = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull() ?: 0L
                if (bitrate > 0) {
                    resolution = "${bitrate / 1000} kbps $extUp"
                }
            }
        } catch (_: Exception) {
        } finally {
            runCatching { mmr.release() }
        }

        val uriStr = uri.toString()
        val id = "saf_${Integer.toHexString(uriStr.hashCode())}"
        return MediaItem(
            id = id,
            title = title,
            artist = artist,
            album = album,
            filename = filename,
            folder = folder,
            kind = kind,
            durationSec = durationSec,
            sizeBytes = sizeBytes,
            resolution = resolution,
            codec = extUp,
            dateAdded = dateAdded,
            sourceUrl = uriStr,
            isLocalImport = true,
            audioTracks = listOf(if (kind == MediaKind.AUDIO) "Stereo ($extUp)" else "Default ($extUp)"),
            subtitleTracks = sidecarSubtitles
        )
    }

    private fun loadMatchingSubtitles(
        context: Context,
        videoFilename: String,
        candidates: List<Pair<String, Uri>>
    ): List<SubtitleTrack> {
        val base = videoFilename.substringBeforeLast('.').trim().lowercase(Locale.US)
        if (base.isEmpty()) return emptyList()
        val tracks = mutableListOf<SubtitleTrack>()
        for ((subName, subUri) in candidates) {
            val subNoExt = subName.substringBeforeLast('.').trim()
            val subLower = subNoExt.lowercase(Locale.US)
            if (subLower == base ||
                subLower.startsWith("$base.") ||
                subLower.startsWith("${base}_") ||
                subLower.startsWith("$base-") ||
                subLower.startsWith("$base ")
            ) {
                val suffix = subNoExt.drop(base.length).trimStart('.', '_', '-', ' ')
                val extUp = subName.substringAfterLast('.', "SUB").uppercase(Locale.US)
                val label = if (suffix.isNotEmpty()) "$suffix ($extUp)" else "Bundled ($extUp)"
                val lang = if (suffix.isNotEmpty()) suffix.take(8).lowercase(Locale.US) else "sub"
                val content = readTextFromUri(context, subUri)
                if (!content.isNullOrBlank()) {
                    val cues = SubtitleParser.parseSubtitles(content)
                    if (cues.isNotEmpty()) {
                        tracks.add(SubtitleTrack(lang = lang, label = label, cues = cues))
                    }
                }
            }
        }
        return tracks
    }

    fun readTextFromUri(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.openInputStream(uri)?.use { stream ->
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).readText()
            }
        }.getOrNull()
    }

    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
    }

    private fun querySize(context: Context, uri: Uri): Long {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getLong(0) else 0L
            } ?: 0L
        }.getOrDefault(0L)
    }
}
