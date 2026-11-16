package com.mxclone.player.data

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaItemModel
import java.io.File

object MediaScanner {
    private const val PREFS_NAME = "mx_clone_prefs"
    private const val KEY_VAULT_PIN = "vault_pin"
    private const val KEY_PRIVATE_URIS = "private_uris"

    private val VIDEO_EXTENSIONS = setOf(
        "mp4", "mkv", "webm", "avi", "mov", "m4v", "ts", "m2ts",
        "mts", "flv", "wmv", "3gp", "3g2", "vob", "mpg", "mpeg", "ogv"
    )

    private val AUDIO_EXTENSIONS = setOf(
        "mp3", "flac", "alac", "opus", "ogg", "oga", "aac", "m4a", "m4b",
        "wav", "ac3", "eac3", "ec3", "dts", "dtshd", "truehd", "mlp",
        "wma", "amr", "awb", "aiff", "aif", "ape", "wv", "mka",
        "caf", "3ga", "tta", "dsf", "dff", "mid", "midi"
    )

    fun getVaultPin(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getString(KEY_VAULT_PIN, "1234") ?: "1234"
    }

    fun setVaultPin(context: Context, pin: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_VAULT_PIN, pin)
            .apply()
    }

    fun getPrivateUriSet(context: Context): Set<String> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getStringSet(KEY_PRIVATE_URIS, emptySet()) ?: emptySet()
    }

    fun togglePrivateUri(context: Context, uri: Uri): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val updated = getPrivateUriSet(context).toMutableSet()
        val raw = uri.toString()
        val nowPrivate = if (updated.contains(raw)) {
            updated.remove(raw)
            false
        } else {
            updated.add(raw)
            true
        }
        prefs.edit().putStringSet(KEY_PRIVATE_URIS, updated).apply()
        return nowPrivate
    }

    fun hasFullAllFilesAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
    }

    fun scanVideos(context: Context): List<MediaItemModel> {
        val byPath = LinkedHashMap<String, MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val projection = arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DATA
        )

        context.contentResolver.query(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            projection,
            null,
            null,
            "${MediaStore.Video.Media.DATE_ADDED} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME)
            val durCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE)
            val bucketCol = cursor.getColumnIndex(MediaStore.Video.Media.BUCKET_DISPLAY_NAME)
            val dataCol = cursor.getColumnIndex(MediaStore.Video.Media.DATA)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val title = cursor.getString(nameCol) ?: "Video $id"
                val duration = cursor.getLong(durCol)
                val size = cursor.getLong(sizeCol)
                val bucket = if (bucketCol >= 0) cursor.getString(bucketCol) else null
                val path = if (dataCol >= 0) cursor.getString(dataCol) else null
                val folder = bucket ?: path?.let { File(it).parentFile?.name } ?: "Internal Storage"
                val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
                val ext = title.substringAfterLast('.', "").uppercase()
                val key = (path ?: uri.toString()).lowercase()

                byPath[key] = MediaItemModel(
                    id = id,
                    title = title,
                    uri = uri,
                    folderName = folder,
                    durationMs = duration,
                    sizeBytes = size,
                    isAudio = false,
                    codec = ext.ifEmpty { "VIDEO" },
                    isPrivate = privateSet.contains(uri.toString())
                )
            }
        }

        // Full storage recursive directory scan for unindexed/hidden/nomedia video folders
        if (hasFullAllFilesAccess()) {
            scanFilesystemDirectory(
                root = Environment.getExternalStorageDirectory(),
                extensions = VIDEO_EXTENSIONS,
                isAudio = false,
                privateSet = privateSet,
                outByPath = byPath
            )
        }

        return byPath.values.toList()
    }

    /**
     * Scans ALL audio formats across MediaStore and full storage (MP3, FLAC, ALAC, OPUS, OGG, AAC, M4A, WAV, AC3, E-AC3, DTS, TrueHD, WMA, APE, WV, MKA, AMR, AIFF).
     */
    fun scanAudio(context: Context): List<MediaItemModel> {
        val byPath = LinkedHashMap<String, MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATA
        )

        context.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            projection,
            null,
            null,
            "${MediaStore.Audio.Media.DATE_ADDED} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
            val durCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
            val dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val title = cursor.getString(nameCol) ?: "Audio $id"
                val duration = cursor.getLong(durCol)
                val size = cursor.getLong(sizeCol)
                val path = if (dataCol >= 0) cursor.getString(dataCol) else null
                val folder = path?.let { File(it).parentFile?.name } ?: "Music"
                val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)
                val ext = title.substringAfterLast('.', "").uppercase()
                val key = (path ?: uri.toString()).lowercase()

                byPath[key] = MediaItemModel(
                    id = id,
                    title = title,
                    uri = uri,
                    folderName = folder,
                    durationMs = duration,
                    sizeBytes = size,
                    isAudio = true,
                    codec = ext.ifEmpty { "AUDIO" },
                    isPrivate = privateSet.contains(uri.toString())
                )
            }
        }

        // Full storage recursive scan picks up AC3, DTS, OPUS, FLAC, MKA, APE, WV, WMA, TrueHD files bypassed by MediaStore
        if (hasFullAllFilesAccess()) {
            scanFilesystemDirectory(
                root = Environment.getExternalStorageDirectory(),
                extensions = AUDIO_EXTENSIONS,
                isAudio = true,
                privateSet = privateSet,
                outByPath = byPath
            )
        }

        return byPath.values.toList()
    }

    private fun scanFilesystemDirectory(
        root: File?,
        extensions: Set<String>,
        isAudio: Boolean,
        privateSet: Set<String>,
        outByPath: LinkedHashMap<String, MediaItemModel>,
        depth: Int = 0
    ) {
        if (root == null || !root.exists() || !root.isDirectory || depth > 8) return
        val name = root.name
        if (name == "Android" && depth == 1) {
            // Skip Android/data and Android/obb system directories unless needed
            return
        }
        if (name.startsWith(".trash", ignoreCase = true) || name == ".thumbnails") return

        val children = root.listFiles() ?: return
        for (child in children) {
            if (child.isDirectory) {
                scanFilesystemDirectory(child, extensions, isAudio, privateSet, outByPath, depth + 1)
            } else if (child.isFile && child.length() > 1024) {
                val ext = child.extension.lowercase()
                if (ext in extensions) {
                    val key = child.absolutePath.lowercase()
                    if (!outByPath.containsKey(key)) {
                        val fileUri = Uri.fromFile(child)
                        val folder = child.parentFile?.name ?: "Internal Storage"
                        outByPath[key] = MediaItemModel(
                            id = key.hashCode().toLong(),
                            title = child.name,
                            uri = fileUri,
                            folderName = folder,
                            durationMs = 0L,
                            sizeBytes = child.length(),
                            isAudio = isAudio,
                            codec = ext.uppercase(),
                            isPrivate = privateSet.contains(fileUri.toString())
                        )
                    }
                }
            }
        }
    }

    fun groupByFolder(videos: List<MediaItemModel>, audio: List<MediaItemModel> = emptyList()): List<FolderBucket> {
        val combined = (videos + audio).filter { !it.isPrivate }
        return combined
            .groupBy { it.folderName }
            .map { (name, items) ->
                FolderBucket(
                    name = name,
                    count = items.size,
                    videoCount = items.count { !it.isAudio },
                    audioCount = items.count { it.isAudio },
                    totalSizeBytes = items.sumOf { it.sizeBytes }
                )
            }
            .sortedBy { it.name.lowercase() }
    }
}
