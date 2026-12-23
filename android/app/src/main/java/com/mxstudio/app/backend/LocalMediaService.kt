package com.mxstudio.app.backend

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.AssetFileDescriptor
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import androidx.core.content.ContextCompat
import com.mxstudio.app.LocalWebBridgeServer
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

class LocalMediaService(private val context: Context) {

    companion object {
        private const val PERM_READ_MEDIA_VISUAL_USER_SELECTED =
            "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"

        fun requiredPermissions(): Array<String> {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                arrayOf(
                    Manifest.permission.READ_MEDIA_VIDEO,
                    Manifest.permission.READ_MEDIA_AUDIO
                )
            } else {
                arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
        }

        fun hasVideoPermission(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val full = ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.READ_MEDIA_VIDEO
                ) == PackageManager.PERMISSION_GRANTED
                val partial = Build.VERSION.SDK_INT >= 34 && ContextCompat.checkSelfPermission(
                    context,
                    PERM_READ_MEDIA_VISUAL_USER_SELECTED
                ) == PackageManager.PERMISSION_GRANTED
                full || partial
            } else {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.READ_EXTERNAL_STORAGE
                ) == PackageManager.PERMISSION_GRANTED
            }
        }

        fun hasAudioPermission(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.READ_MEDIA_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.READ_EXTERNAL_STORAGE
                ) == PackageManager.PERMISSION_GRANTED
            }
        }

        fun hasStoragePermission(context: Context): Boolean {
            return hasVideoPermission(context) || hasAudioPermission(context)
        }
    }

    fun handleStatus(res: LocalWebBridgeServer.HttpResponder) {
        val hasVideo = hasVideoPermission(context)
        val hasAudio = hasAudioPermission(context)
        val obj = JSONObject().apply {
            put("ok", true)
            put("hasPermission", hasVideo || hasAudio)
            put("hasVideoPermission", hasVideo)
            put("hasAudioPermission", hasAudio)
            put("sdkInt", Build.VERSION.SDK_INT)
        }
        res.sendJson(200, obj.toString())
    }

    fun handleScan(res: LocalWebBridgeServer.HttpResponder) {
        val hasVideo = hasVideoPermission(context)
        val hasAudio = hasAudioPermission(context)
        val items = JSONArray()

        if (hasVideo) {
            scanVideos(items)
        }
        if (hasAudio) {
            scanAudios(items)
        }

        val payload = JSONObject().apply {
            put("ok", true)
            put("hasPermission", hasVideo || hasAudio)
            put("hasVideoPermission", hasVideo)
            put("hasAudioPermission", hasAudio)
            put("count", items.length())
            put("items", items)
        }
        res.sendJson(200, payload.toString())
    }

    private fun scanVideos(out: JSONArray) {
        val projectionList = mutableListOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.TITLE,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.WIDTH,
            MediaStore.Video.Media.HEIGHT,
            MediaStore.Video.Media.MIME_TYPE,
            MediaStore.Video.Media.DATE_ADDED,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DATA
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projectionList.add(MediaStore.Video.Media.RELATIVE_PATH)
        }

        val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)

        runCatching {
            context.contentResolver.query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                projectionList.toTypedArray(),
                null,
                null,
                "${MediaStore.Video.Media.DATE_ADDED} DESC"
            )?.use { cursor ->
                val colId = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
                val colName = cursor.getColumnIndex(MediaStore.Video.Media.DISPLAY_NAME)
                val colTitle = cursor.getColumnIndex(MediaStore.Video.Media.TITLE)
                val colDur = cursor.getColumnIndex(MediaStore.Video.Media.DURATION)
                val colSize = cursor.getColumnIndex(MediaStore.Video.Media.SIZE)
                val colWidth = cursor.getColumnIndex(MediaStore.Video.Media.WIDTH)
                val colHeight = cursor.getColumnIndex(MediaStore.Video.Media.HEIGHT)
                val colMime = cursor.getColumnIndex(MediaStore.Video.Media.MIME_TYPE)
                val colDate = cursor.getColumnIndex(MediaStore.Video.Media.DATE_ADDED)
                val colBucket = cursor.getColumnIndex(MediaStore.Video.Media.BUCKET_DISPLAY_NAME)
                val colData = cursor.getColumnIndex(MediaStore.Video.Media.DATA)
                val colRel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.Video.Media.RELATIVE_PATH)
                } else {
                    -1
                }

                while (cursor.moveToNext()) {
                    val id = cursor.getLong(colId)
                    val displayName = if (colName >= 0) cursor.getString(colName).orEmpty() else ""
                    val rawTitle = if (colTitle >= 0) cursor.getString(colTitle).orEmpty() else ""
                    val durMs = if (colDur >= 0) cursor.getLong(colDur) else 0L
                    val sizeBytes = if (colSize >= 0) cursor.getLong(colSize) else 0L
                    if (sizeBytes <= 0L) continue

                    val width = if (colWidth >= 0) cursor.getInt(colWidth) else 0
                    val height = if (colHeight >= 0) cursor.getInt(colHeight) else 0
                    val mime = if (colMime >= 0) cursor.getString(colMime).orEmpty() else ""
                    val dateAddedSec = if (colDate >= 0) cursor.getLong(colDate) else 0L
                    val bucket = if (colBucket >= 0) cursor.getString(colBucket).orEmpty() else ""
                    val dataPath = if (colData >= 0) cursor.getString(colData).orEmpty() else ""
                    val relPath = if (colRel >= 0) cursor.getString(colRel).orEmpty() else ""

                    val filename = displayName.ifBlank {
                        if (dataPath.isNotBlank()) File(dataPath).name else "video_$id.mp4"
                    }
                    val title = cleanMediaTitle(rawTitle, filename)
                    val folder = resolveFolderName(bucket, relPath, dataPath, "Device Videos")
                    val durationSec = (durMs / 1000.0).roundToInt().coerceAtLeast(0)
                    val resolution = if (width > 0 && height > 0) "${width}x${height}" else "Video"
                    val codec = inferCodecLabel(filename, mime, "VIDEO")
                    val dateStr = if (dateAddedSec > 0L) {
                        dateFmt.format(Date(dateAddedSec * 1000L))
                    } else {
                        dateFmt.format(Date())
                    }

                    val item = JSONObject().apply {
                        put("id", "android_vid_$id")
                        put("title", title)
                        put("filename", filename)
                        put("folder", folder)
                        put("kind", "video")
                        put("durationSec", durationSec)
                        put("resumeSec", 0)
                        put("sizeBytes", sizeBytes)
                        put("resolution", resolution)
                        put("codec", codec)
                        put("dateAdded", dateStr)
                        put("thumbnailUrl", "/api/local-media/thumb/video/$id")
                        put("sourceUrl", "/api/local-media/stream/video/$id")
                        put("isLocalUpload", true)
                        put("isPrivate", false)
                        put("audioTracks", JSONArray().put("Default Audio"))
                        put("defaultSubtitles", JSONArray())
                    }
                    out.put(item)
                }
            }
        }
    }

    private fun scanAudios(out: JSONArray) {
        val projectionList = mutableListOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.DATA
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projectionList.add(MediaStore.Audio.Media.BUCKET_DISPLAY_NAME)
            projectionList.add(MediaStore.Audio.Media.RELATIVE_PATH)
        }

        val dateFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)

        runCatching {
            context.contentResolver.query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                projectionList.toTypedArray(),
                null,
                null,
                "${MediaStore.Audio.Media.DATE_ADDED} DESC"
            )?.use { cursor ->
                val colId = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                val colName = cursor.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME)
                val colTitle = cursor.getColumnIndex(MediaStore.Audio.Media.TITLE)
                val colArtist = cursor.getColumnIndex(MediaStore.Audio.Media.ARTIST)
                val colAlbum = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM)
                val colAlbumId = cursor.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID)
                val colDur = cursor.getColumnIndex(MediaStore.Audio.Media.DURATION)
                val colSize = cursor.getColumnIndex(MediaStore.Audio.Media.SIZE)
                val colMime = cursor.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE)
                val colDate = cursor.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED)
                val colData = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)
                val colBucket = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.Audio.Media.BUCKET_DISPLAY_NAME)
                } else {
                    -1
                }
                val colRel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                } else {
                    -1
                }

                while (cursor.moveToNext()) {
                    val id = cursor.getLong(colId)
                    val displayName = if (colName >= 0) cursor.getString(colName).orEmpty() else ""
                    val rawTitle = if (colTitle >= 0) cursor.getString(colTitle).orEmpty() else ""
                    val rawArtist = if (colArtist >= 0) cursor.getString(colArtist).orEmpty() else ""
                    val rawAlbum = if (colAlbum >= 0) cursor.getString(colAlbum).orEmpty() else ""
                    val albumId = if (colAlbumId >= 0) cursor.getLong(colAlbumId) else 0L
                    val durMs = if (colDur >= 0) cursor.getLong(colDur) else 0L
                    val sizeBytes = if (colSize >= 0) cursor.getLong(colSize) else 0L
                    if (sizeBytes <= 0L) continue

                    val mime = if (colMime >= 0) cursor.getString(colMime).orEmpty() else ""
                    val dateAddedSec = if (colDate >= 0) cursor.getLong(colDate) else 0L
                    val dataPath = if (colData >= 0) cursor.getString(colData).orEmpty() else ""
                    val bucket = if (colBucket >= 0) cursor.getString(colBucket).orEmpty() else ""
                    val relPath = if (colRel >= 0) cursor.getString(colRel).orEmpty() else ""

                    val filename = displayName.ifBlank {
                        if (dataPath.isNotBlank()) File(dataPath).name else "audio_$id.mp3"
                    }
                    val title = cleanMediaTitle(rawTitle, filename)
                    val artist = rawArtist.takeIf {
                        it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true)
                    }
                    val album = rawAlbum.takeIf {
                        it.isNotBlank() && !it.equals("<unknown>", ignoreCase = true)
                    }
                    val folder = resolveFolderName(bucket, relPath, dataPath, "Device Music")
                    val durationSec = (durMs / 1000.0).roundToInt().coerceAtLeast(0)
                    val codec = inferCodecLabel(filename, mime, "AUDIO")
                    val dateStr = if (dateAddedSec > 0L) {
                        dateFmt.format(Date(dateAddedSec * 1000L))
                    } else {
                        dateFmt.format(Date())
                    }

                    val item = JSONObject().apply {
                        put("id", "android_aud_$id")
                        put("title", title)
                        if (artist != null) put("artist", artist)
                        if (album != null) put("album", album)
                        put("filename", filename)
                        put("folder", folder)
                        put("kind", "audio")
                        put("durationSec", durationSec)
                        put("resumeSec", 0)
                        put("sizeBytes", sizeBytes)
                        put("resolution", codec)
                        put("codec", codec)
                        put("dateAdded", dateStr)
                        if (albumId > 0L) {
                            put("thumbnailUrl", "/api/local-media/thumb/audio/$albumId")
                        }
                        put("sourceUrl", "/api/local-media/stream/audio/$id")
                        put("isLocalUpload", true)
                        put("isPrivate", false)
                        put("audioTracks", JSONArray().put("$codec Stereo"))
                        put("defaultSubtitles", JSONArray())
                    }
                    out.put(item)
                }
            }
        }
    }

    fun handleStream(
        kind: String,
        idStr: String,
        req: LocalWebBridgeServer.HttpRequest,
        res: LocalWebBridgeServer.HttpResponder
    ) {
        val id = idStr.trim().toLongOrNull()
        if (id == null || id < 0L) {
            res.sendJson(400, """{"error":"Invalid media ID"}""")
            return
        }
        val baseUri = when (kind) {
            "video" -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
            "audio" -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
            else -> {
                res.sendJson(400, """{"error":"Unsupported media kind"}""")
                return
            }
        }
        val uri = ContentUris.withAppendedId(baseUri, id)
        val mimeFallback = if (kind == "video") "video/mp4" else "audio/mpeg"
        var mimeType = context.contentResolver.getType(uri) ?: mimeFallback
        var knownSize = -1L

        runCatching {
            val sizeCol = if (kind == "video") MediaStore.Video.Media.SIZE else MediaStore.Audio.Media.SIZE
            val mimeCol = if (kind == "video") MediaStore.Video.Media.MIME_TYPE else MediaStore.Audio.Media.MIME_TYPE
            context.contentResolver.query(uri, arrayOf(sizeCol, mimeCol), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val s = c.getLong(0)
                    if (s > 0L) knownSize = s
                    val m = c.getString(1)
                    if (!m.isNullOrBlank()) mimeType = m
                }
            }
        }

        val afd = try {
            context.contentResolver.openAssetFileDescriptor(uri, "r")
        } catch (se: SecurityException) {
            res.sendJson(403, """{"error":"Storage permission required"}""")
            return
        } catch (_: Throwable) {
            null
        }

        if (afd == null) {
            res.sendJson(404, """{"error":"Media file not found"}""")
            return
        }

        var totalLength = if (afd.length > 0L) afd.length else knownSize
        val rangeHeader = req.header("range")

        if (totalLength <= 0L || rangeHeader.isNullOrBlank()) {
            val rawStream = try {
                afd.createInputStream()
            } catch (t: Throwable) {
                runCatching { afd.close() }
                res.sendJson(500, """{"error":"Unable to open media stream"}""")
                return
            }
            if (rawStream is FileInputStream && afd.startOffset == 0L) {
                val chanSize = runCatching { rawStream.channel.size() }.getOrDefault(-1L)
                if (chanSize > 0L) totalLength = chanSize
            }
            val wrapped = ClosingInputStream(rawStream, Long.MAX_VALUE, afd)
            res.sendStream(
                status = 200,
                contentType = mimeType,
                contentLength = totalLength,
                input = wrapped,
                extraHeaders = mapOf("Accept-Ranges" to "bytes"),
                noStore = false
            )
            return
        }

        val parsedRange = parseByteRange(rangeHeader, totalLength)
        if (parsedRange == null) {
            runCatching { afd.close() }
            res.sendBytes(
                status = 416,
                contentType = "text/plain; charset=utf-8",
                bytes = ByteArray(0),
                extraHeaders = mapOf("Content-Range" to "bytes */$totalLength"),
                noStore = true
            )
            return
        }

        val (start, end) = parsedRange
        val rangeLen = (end - start) + 1L

        val rawStream = try {
            afd.createInputStream()
        } catch (_: Throwable) {
            runCatching { afd.close() }
            res.sendJson(500, """{"error":"Unable to seek media stream"}""")
            return
        }

        try {
            if (start > 0L) {
                var sought = false
                if (rawStream is FileInputStream && afd.startOffset >= 0L) {
                    sought = runCatching {
                        rawStream.channel.position(afd.startOffset + start)
                        true
                    }.getOrDefault(false)
                }
                if (!sought) {
                    skipFully(rawStream, start)
                }
            }
        } catch (_: Throwable) {
            runCatching { rawStream.close() }
            runCatching { afd.close() }
            res.sendJson(500, """{"error":"Failed while seeking media file"}""")
            return
        }

        val bounded = ClosingInputStream(rawStream, rangeLen, afd)
        res.sendStream(
            status = 206,
            contentType = mimeType,
            contentLength = rangeLen,
            input = bounded,
            extraHeaders = mapOf(
                "Accept-Ranges" to "bytes",
                "Content-Range" to "bytes $start-$end/$totalLength"
            ),
            noStore = false
        )
    }

    fun handleThumb(
        kind: String,
        idStr: String,
        res: LocalWebBridgeServer.HttpResponder
    ) {
        val id = idStr.trim().toLongOrNull()
        if (id == null || id <= 0L) {
            res.sendJson(404, """{"error":"Thumbnail not found"}""")
            return
        }

        if (kind == "video") {
            val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
            val bmp: Bitmap? = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    context.contentResolver.loadThumbnail(uri, Size(480, 270), null)
                } else {
                    @Suppress("DEPRECATION")
                    MediaStore.Video.Thumbnails.getThumbnail(
                        context.contentResolver,
                        id,
                        MediaStore.Video.Thumbnails.MINI_KIND,
                        null
                    )
                }
            }.getOrNull()

            if (bmp == null) {
                res.sendJson(404, """{"error":"No video thumbnail"}""")
                return
            }

            val bytes = try {
                val baos = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, baos)
                baos.toByteArray()
            } finally {
                bmp.recycle()
            }
            res.sendBytes(
                status = 200,
                contentType = "image/jpeg",
                bytes = bytes,
                extraHeaders = mapOf("Cache-Control" to "public, max-age=86400"),
                noStore = false
            )
            return
        }

        if (kind == "audio") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val albumUri = ContentUris.withAppendedId(
                    MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI,
                    id
                )
                val bmp = runCatching {
                    context.contentResolver.loadThumbnail(albumUri, Size(400, 400), null)
                }.getOrNull()
                if (bmp != null) {
                    val bytes = try {
                        val baos = ByteArrayOutputStream()
                        bmp.compress(Bitmap.CompressFormat.JPEG, 82, baos)
                        baos.toByteArray()
                    } finally {
                        bmp.recycle()
                    }
                    res.sendBytes(
                        status = 200,
                        contentType = "image/jpeg",
                        bytes = bytes,
                        extraHeaders = mapOf("Cache-Control" to "public, max-age=86400"),
                        noStore = false
                    )
                    return
                }
            }

            val artUri = Uri.parse("content://media/external/audio/albumart/$id")
            val bytes = runCatching {
                context.contentResolver.openInputStream(artUri)?.use { it.readBytes() }
            }.getOrNull()

            if (bytes != null && bytes.isNotEmpty()) {
                res.sendBytes(
                    status = 200,
                    contentType = "image/jpeg",
                    bytes = bytes,
                    extraHeaders = mapOf("Cache-Control" to "public, max-age=86400"),
                    noStore = false
                )
                return
            }

            res.sendJson(404, """{"error":"No album art"}""")
            return
        }

        res.sendJson(404, """{"error":"Unsupported thumbnail kind"}""")
    }

    private fun cleanMediaTitle(rawTitle: String, filename: String): String {
        val strippedFile = filename.replace(Regex("""\.[^./\\]+$"""), "").trim()
        val candidate = rawTitle.trim()
        if (candidate.isNotBlank() && !candidate.equals("<unknown>", ignoreCase = true)) {
            return candidate
        }
        return strippedFile.ifBlank { filename }
    }

    private fun resolveFolderName(
        bucket: String,
        relPath: String,
        dataPath: String,
        fallback: String
    ): String {
        val trimmedBucket = bucket.trim()
        if (trimmedBucket.isNotBlank()) return trimmedBucket
        val trimmedRel = relPath.trim().trim('/')
        if (trimmedRel.isNotBlank()) {
            val seg = trimmedRel.substringAfterLast('/')
            if (seg.isNotBlank()) return seg
        }
        if (dataPath.isNotBlank()) {
            val parent = File(dataPath).parentFile?.name?.trim().orEmpty()
            if (parent.isNotBlank()) return parent
        }
        return fallback
    }

    private fun inferCodecLabel(filename: String, mime: String, fallback: String): String {
        val ext = filename.substringAfterLast('.', "").uppercase(Locale.US)
        if (ext.isNotBlank() && ext.length <= 6) {
            return when (ext) {
                "M4A" -> "AAC"
                "OGA" -> "OGG"
                else -> ext
            }
        }
        val lowerMime = mime.lowercase(Locale.US)
        return when {
            lowerMime.contains("matroska") -> "MKV"
            lowerMime.contains("mp4") -> "MP4"
            lowerMime.contains("webm") -> "WEBM"
            lowerMime.contains("mpeg") -> "MP3"
            lowerMime.contains("flac") -> "FLAC"
            lowerMime.contains("opus") -> "OPUS"
            else -> fallback
        }
    }

    private fun parseByteRange(header: String, totalLength: Long): Pair<Long, Long>? {
        val clean = header.trim()
        if (!clean.startsWith("bytes=", ignoreCase = true)) return null
        val spec = clean.substring(6).trim().substringBefore(',').trim()
        val dash = spec.indexOf('-')
        if (dash < 0) return null
        val left = spec.substring(0, dash).trim()
        val right = spec.substring(dash + 1).trim()

        return if (left.isEmpty()) {
            val suffix = right.toLongOrNull() ?: return null
            if (suffix <= 0L) return null
            val start = (totalLength - suffix).coerceAtLeast(0L)
            start to (totalLength - 1L)
        } else {
            val start = left.toLongOrNull() ?: return null
            if (start < 0L || start >= totalLength) return null
            val end = if (right.isEmpty()) {
                totalLength - 1L
            } else {
                val parsedEnd = right.toLongOrNull() ?: return null
                parsedEnd.coerceAtMost(totalLength - 1L)
            }
            if (end < start) return null
            start to end
        }
    }

    private fun skipFully(stream: InputStream, bytesToSkip: Long) {
        var remaining = bytesToSkip
        val buf = ByteArray(16 * 1024)
        while (remaining > 0L) {
            val skipped = stream.skip(remaining)
            if (skipped > 0L) {
                remaining -= skipped
                continue
            }
            val n = stream.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
            if (n == -1) break
            remaining -= n
        }
    }

    private class ClosingInputStream(
        input: InputStream,
        private var remaining: Long,
        private val afd: AssetFileDescriptor
    ) : FilterInputStream(input) {
        override fun read(): Int {
            if (remaining <= 0L) return -1
            val b = super.read()
            if (b != -1) remaining--
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (remaining <= 0L) return -1
            val maxRead = minOf(len.toLong(), remaining).toInt()
            val n = super.read(b, off, maxRead)
            if (n > 0) remaining -= n
            return n
        }

        override fun close() {
            runCatching { super.close() }
            runCatching { afd.close() }
        }
    }
}
