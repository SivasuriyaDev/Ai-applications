package com.mxclone.player.data

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaItemModel
import java.io.File

object MediaScanner {
    private const val PREFS_NAME = "mx_clone_prefs"
    private const val KEY_VAULT_PIN = "vault_pin"
    private const val KEY_PRIVATE_URIS = "private_uris"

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

    fun scanVideos(context: Context): List<MediaItemModel> {
        val results = mutableListOf<MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val projection = arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DATA
        )

        val sortOrder = "${MediaStore.Video.Media.DATE_ADDED} DESC"
        context.contentResolver.query(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            projection,
            null,
            null,
            sortOrder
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

                results.add(
                    MediaItemModel(
                        id = id,
                        title = title,
                        uri = uri,
                        folderName = folder,
                        durationMs = duration,
                        sizeBytes = size,
                        isAudio = false,
                        isPrivate = privateSet.contains(uri.toString())
                    )
                )
            }
        }
        return results
    }

    fun scanAudio(context: Context): List<MediaItemModel> {
        val results = mutableListOf<MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATA
        )

        val sortOrder = "${MediaStore.Audio.Media.DATE_ADDED} DESC"
        context.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            projection,
            "${MediaStore.Audio.Media.IS_MUSIC} != 0",
            null,
            sortOrder
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
            val durCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
            val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
            val dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val title = cursor.getString(nameCol) ?: "Track $id"
                val duration = cursor.getLong(durCol)
                val size = cursor.getLong(sizeCol)
                val path = if (dataCol >= 0) cursor.getString(dataCol) else null
                val folder = path?.let { File(it).parentFile?.name } ?: "Music"
                val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)

                results.add(
                    MediaItemModel(
                        id = id,
                        title = title,
                        uri = uri,
                        folderName = folder,
                        durationMs = duration,
                        sizeBytes = size,
                        isAudio = true,
                        isPrivate = privateSet.contains(uri.toString())
                    )
                )
            }
        }
        return results
    }

    fun groupByFolder(videos: List<MediaItemModel>): List<FolderBucket> {
        return videos
            .filter { !it.isPrivate }
            .groupBy { it.folderName }
            .map { (name, items) ->
                FolderBucket(
                    name = name,
                    count = items.size,
                    totalSizeBytes = items.sumOf { it.sizeBytes }
                )
            }
            .sortedBy { it.name.lowercase() }
    }
}
