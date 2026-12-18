package com.mxclone.player.data

import android.app.RecoverableSecurityException
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.IntentSender
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import com.mxclone.player.model.FolderBucket
import com.mxclone.player.model.MediaItemModel
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

sealed class DeleteOutcome {
    object Deleted : DeleteOutcome()
    data class RequiresUserConsent(val intentSender: IntentSender) : DeleteOutcome()
    data class Failed(val reason: String) : DeleteOutcome()
}

sealed class RenameOutcome {
    data class Renamed(val newTitle: String, val updatedUri: Uri?) : RenameOutcome()
    data class RequiresUserConsent(val intentSender: IntentSender, val targetTitle: String) : RenameOutcome()
    data class Failed(val reason: String) : RenameOutcome()
}

object MediaScanner {
    private const val PREFS_NAME = "mx_clone_prefs"
    private const val KEY_VAULT_PIN_LEGACY = "vault_pin"
    private const val KEY_VAULT_PIN_HASH = "vault_pin_hash_v2"
    private const val KEY_VAULT_FAILED_ATTEMPTS = "vault_failed_attempts"
    private const val KEY_VAULT_LOCKOUT_COUNT = "vault_lockout_count"
    private const val KEY_VAULT_LOCKED_UNTIL = "vault_locked_until_ms"
    private const val DEFAULT_VAULT_PIN = "1234"
    private const val MAX_VAULT_ATTEMPTS = 5
    private const val BASE_LOCKOUT_MS = 30_000L
    private const val MAX_LOCKOUT_MS = 120_000L
    private const val KEY_PRIVATE_URIS = "private_uris"
    private const val KEY_VAULT_IMPORTED_URIS = "vault_imported_uris"
    private const val KEY_CUSTOM_TITLES = "custom_titles_json"
    private const val KEY_CUSTOM_FOLDERS = "custom_folders_json"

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

    private fun bytesToHex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append(String.format(java.util.Locale.US, "%02x", b.toInt() and 0xff))
        }
        return sb.toString()
    }

    private fun hexToBytes(hex: String): ByteArray {
        val clean = hex.trim()
        val len = clean.length / 2
        val out = ByteArray(len)
        for (i in 0 until len) {
            out[i] = (clean.substring(i * 2, i * 2 + 2).toIntOrNull(16) ?: 0).toByte()
        }
        return out
    }

    private fun derivePinHashBytes(pin: String, salt: ByteArray): ByteArray {
        return try {
            val spec = PBEKeySpec(pin.toCharArray(), salt, 65_536, 256)
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } catch (_: Throwable) {
            val md = MessageDigest.getInstance("SHA-256")
            md.update(salt)
            md.update(pin.toByteArray(Charsets.UTF_8))
            md.digest()
        }
    }

    private fun hashPinRecord(pin: String): String {
        val salt = ByteArray(16)
        SecureRandom().nextBytes(salt)
        val digest = derivePinHashBytes(pin, salt)
        return "v2:${bytesToHex(salt)}:${bytesToHex(digest)}"
    }

    private fun ensureHashedVaultPin(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val existing = prefs.getString(KEY_VAULT_PIN_HASH, null)
        if (!existing.isNullOrBlank() && existing.startsWith("v2:")) {
            if (prefs.contains(KEY_VAULT_PIN_LEGACY)) {
                prefs.edit().remove(KEY_VAULT_PIN_LEGACY).apply()
            }
            return existing
        }
        val legacyPlain = prefs.getString(KEY_VAULT_PIN_LEGACY, null)
        val pinToMigrate =
            if (!legacyPlain.isNullOrBlank() && legacyPlain.length == 4 && legacyPlain.all { it.isDigit() }) {
                legacyPlain
            } else {
                DEFAULT_VAULT_PIN
            }
        val hashed = hashPinRecord(pinToMigrate)
        prefs.edit()
            .putString(KEY_VAULT_PIN_HASH, hashed)
            .remove(KEY_VAULT_PIN_LEGACY)
            .apply()
        return hashed
    }

    fun verifyVaultPin(context: Context, candidatePin: String): Boolean {
        if (candidatePin.length != 4 || !candidatePin.all { it.isDigit() }) return false
        val record = ensureHashedVaultPin(context)
        val parts = record.split(':')
        if (parts.size != 3 || parts[0] != "v2") return false
        val salt = hexToBytes(parts[1])
        val expected = hexToBytes(parts[2])
        val actual = derivePinHashBytes(candidatePin, salt)
        return MessageDigest.isEqual(actual, expected)
    }

    fun isDefaultVaultPin(context: Context): Boolean = verifyVaultPin(context, DEFAULT_VAULT_PIN)

    fun setVaultPin(context: Context, pin: String) {
        if (pin.length != 4 || !pin.all { it.isDigit() }) return
        val hashed = hashPinRecord(pin)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_VAULT_PIN_HASH, hashed)
            .remove(KEY_VAULT_PIN_LEGACY)
            .remove(KEY_VAULT_FAILED_ATTEMPTS)
            .remove(KEY_VAULT_LOCKOUT_COUNT)
            .remove(KEY_VAULT_LOCKED_UNTIL)
            .apply()
    }

    fun getVaultLockoutRemainingMs(context: Context): Long {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val lockedUntil = prefs.getLong(KEY_VAULT_LOCKED_UNTIL, 0L)
        val remaining = lockedUntil - System.currentTimeMillis()
        return if (remaining > 0L) remaining else 0L
    }

    fun recordFailedVaultAttempt(context: Context): Pair<Int, Long> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val failed = prefs.getInt(KEY_VAULT_FAILED_ATTEMPTS, 0) + 1
        var lockCount = prefs.getInt(KEY_VAULT_LOCKOUT_COUNT, 0)
        return if (failed >= MAX_VAULT_ATTEMPTS) {
            lockCount += 1
            val shift = (lockCount - 1).coerceIn(0, 3)
            val penalty = (BASE_LOCKOUT_MS shl shift).coerceAtMost(MAX_LOCKOUT_MS)
            prefs.edit()
                .putInt(KEY_VAULT_FAILED_ATTEMPTS, 0)
                .putInt(KEY_VAULT_LOCKOUT_COUNT, lockCount)
                .putLong(KEY_VAULT_LOCKED_UNTIL, now + penalty)
                .apply()
            0 to penalty
        } else {
            prefs.edit()
                .putInt(KEY_VAULT_FAILED_ATTEMPTS, failed)
                .apply()
            (MAX_VAULT_ATTEMPTS - failed) to 0L
        }
    }

    fun clearVaultLockout(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_VAULT_FAILED_ATTEMPTS)
            .remove(KEY_VAULT_LOCKOUT_COUNT)
            .remove(KEY_VAULT_LOCKED_UNTIL)
            .apply()
    }

    fun getPrivateUriSet(context: Context): Set<String> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return (prefs.getStringSet(KEY_PRIVATE_URIS, emptySet()) ?: emptySet()).toSet()
    }

    fun setUriPrivate(context: Context, uri: Uri, isPrivate: Boolean) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val updated = getPrivateUriSet(context).toMutableSet()
        val raw = uri.toString()
        if (isPrivate) updated.add(raw) else updated.remove(raw)
        prefs.edit().putStringSet(KEY_PRIVATE_URIS, updated).apply()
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

    fun addVaultImportedUris(context: Context, uris: List<Uri>) {
        if (uris.isEmpty()) return
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val imported = (prefs.getStringSet(KEY_VAULT_IMPORTED_URIS, emptySet()) ?: emptySet()).toMutableSet()
        val privateSet = getPrivateUriSet(context).toMutableSet()
        for (uri in uris) {
            val raw = uri.toString()
            imported.add(raw)
            privateSet.add(raw)
        }
        prefs.edit()
            .putStringSet(KEY_VAULT_IMPORTED_URIS, imported)
            .putStringSet(KEY_PRIVATE_URIS, privateSet)
            .apply()
    }

    fun removeUriMetadata(context: Context, uri: Uri) {
        val raw = uri.toString()
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val privateSet = getPrivateUriSet(context).toMutableSet().apply { remove(raw) }
        val importedSet = (prefs.getStringSet(KEY_VAULT_IMPORTED_URIS, emptySet()) ?: emptySet())
            .toMutableSet().apply { remove(raw) }

        val titlesObj = readJsonMap(context, KEY_CUSTOM_TITLES).apply { remove(raw) }
        val foldersObj = readJsonMap(context, KEY_CUSTOM_FOLDERS).apply { remove(raw) }

        prefs.edit()
            .putStringSet(KEY_PRIVATE_URIS, privateSet)
            .putStringSet(KEY_VAULT_IMPORTED_URIS, importedSet)
            .putString(KEY_CUSTOM_TITLES, titlesObj.toString())
            .putString(KEY_CUSTOM_FOLDERS, foldersObj.toString())
            .apply()
    }

    fun setCustomTitle(context: Context, uri: Uri, newTitle: String) {
        val obj = readJsonMap(context, KEY_CUSTOM_TITLES)
        obj.put(uri.toString(), newTitle.trim())
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_CUSTOM_TITLES, obj.toString())
            .apply()
    }

    fun setCustomFolder(context: Context, uri: Uri, folderName: String) {
        val obj = readJsonMap(context, KEY_CUSTOM_FOLDERS)
        obj.put(uri.toString(), folderName.trim())
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_CUSTOM_FOLDERS, obj.toString())
            .apply()
    }

    private fun readJsonMap(context: Context, key: String): JSONObject {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(key, null) ?: return JSONObject()
        return try {
            JSONObject(raw)
        } catch (_: Exception) {
            JSONObject()
        }
    }

    fun hasFullAllFilesAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
    }

    fun renameMediaItem(context: Context, item: MediaItemModel, rawNewTitle: String): RenameOutcome {
        val sanitizedInput = rawNewTitle
            .replace(Regex("[/\\\\\\u0000-\\u001F]"), "_")
            .trim()
        if (sanitizedInput.isEmpty() ||
            sanitizedInput == "." ||
            sanitizedInput == ".." ||
            sanitizedInput.contains("..")
        ) {
            return RenameOutcome.Failed("Invalid file name.")
        }

        // Preserve original file extension when modifying disk name
        val oldExt = item.title.substringAfterLast('.', "")
        val diskName = if (oldExt.isNotEmpty() && !sanitizedInput.contains('.')) {
            "$sanitizedInput.$oldExt"
        } else {
            sanitizedInput
        }

        val path = item.filePath ?: if (item.uri.scheme == "file") item.uri.path else null
        if (!path.isNullOrEmpty()) {
            val file = File(path)
            val parentDir = file.parentFile
            if (file.exists() && parentDir != null) {
                val targetFile = File(parentDir, diskName)
                val sameParent = try {
                    targetFile.canonicalFile.parentFile == parentDir.canonicalFile
                } catch (_: Exception) {
                    false
                }
                if (!sameParent) {
                    return RenameOutcome.Failed("Invalid target path.")
                }
                if (targetFile.exists() && targetFile.absolutePath != file.absolutePath) {
                    return RenameOutcome.Failed("A file named \"$diskName\" already exists.")
                }
                if (file.renameTo(targetFile)) {
                    val newUri = if (item.uri.scheme == "file") Uri.fromFile(targetFile) else item.uri
                    if (item.uri.scheme == "content") {
                        try {
                            val values = ContentValues().apply {
                                put(MediaStore.MediaColumns.DISPLAY_NAME, diskName)
                            }
                            context.contentResolver.update(item.uri, values, null, null)
                        } catch (_: Exception) {
                        }
                    }
                    MediaScannerConnection.scanFile(
                        context,
                        arrayOf(file.absolutePath, targetFile.absolutePath),
                        null,
                        null
                    )
                    if (item.isPrivate && newUri != item.uri) {
                        setUriPrivate(context, item.uri, false)
                        setUriPrivate(context, newUri, true)
                    }
                    setCustomTitle(context, newUri, diskName)
                    return RenameOutcome.Renamed(diskName, newUri)
                }
            }
        }

        if (item.uri.scheme == "content") {
            try {
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, diskName)
                }
                val updated = context.contentResolver.update(item.uri, values, null, null)
                if (updated > 0) {
                    setCustomTitle(context, item.uri, diskName)
                    return RenameOutcome.Renamed(diskName, item.uri)
                }
            } catch (sec: SecurityException) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && isMediaStoreUri(item.uri)) {
                    val pending = MediaStore.createWriteRequest(context.contentResolver, listOf(item.uri))
                    return RenameOutcome.RequiresUserConsent(pending.intentSender, diskName)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sec is RecoverableSecurityException) {
                    return RenameOutcome.RequiresUserConsent(sec.userAction.actionIntent.intentSender, diskName)
                }
            } catch (_: Exception) {
            }
        }

        // Fallback: persist clean display alias in app preferences (works for SAF documents & read-only URIs)
        setCustomTitle(context, item.uri, diskName)
        return RenameOutcome.Renamed(diskName, item.uri)
    }

    fun deleteMediaItem(context: Context, item: MediaItemModel): DeleteOutcome {
        val path = item.filePath ?: if (item.uri.scheme == "file") item.uri.path else null
        var fileDeleted = false

        if (!path.isNullOrEmpty()) {
            val file = File(path)
            if (file.exists()) {
                fileDeleted = file.delete()
                if (fileDeleted) {
                    MediaScannerConnection.scanFile(context, arrayOf(file.absolutePath), null, null)
                }
            }
        }

        if (item.uri.scheme == "content") {
            try {
                val rows = context.contentResolver.delete(item.uri, null, null)
                if (rows > 0 || fileDeleted) {
                    removeUriMetadata(context, item.uri)
                    return DeleteOutcome.Deleted
                }
            } catch (sec: SecurityException) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && isMediaStoreUri(item.uri)) {
                    val pending = MediaStore.createDeleteRequest(context.contentResolver, listOf(item.uri))
                    return DeleteOutcome.RequiresUserConsent(pending.intentSender)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && sec is RecoverableSecurityException) {
                    return DeleteOutcome.RequiresUserConsent(sec.userAction.actionIntent.intentSender)
                }
                // For SAF document URIs without write permission, remove from app Vault/library tracking
                removeUriMetadata(context, item.uri)
                return DeleteOutcome.Deleted
            } catch (_: Exception) {
            }
        }

        if (fileDeleted || item.uri.scheme != "file") {
            removeUriMetadata(context, item.uri)
            return DeleteOutcome.Deleted
        }

        return DeleteOutcome.Failed("Storage permission required to delete this file.")
    }

    private fun isMediaStoreUri(uri: Uri): Boolean {
        return uri.authority == MediaStore.AUTHORITY
    }

    fun scanVideos(context: Context): List<MediaItemModel> {
        val byPath = LinkedHashMap<String, MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val customTitles = readJsonMap(context, KEY_CUSTOM_TITLES)
        val customFolders = readJsonMap(context, KEY_CUSTOM_FOLDERS)

        val projection = arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DATA,
            MediaStore.Video.Media.DATE_ADDED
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
            val dateCol = cursor.getColumnIndex(MediaStore.Video.Media.DATE_ADDED)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val rawTitle = cursor.getString(nameCol) ?: "Video $id"
                val duration = cursor.getLong(durCol)
                val size = cursor.getLong(sizeCol)
                val bucket = if (bucketCol >= 0) cursor.getString(bucketCol) else null
                val path = if (dataCol >= 0) cursor.getString(dataCol) else null
                val dateAdded = if (dateCol >= 0) cursor.getLong(dateCol) else 0L
                val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
                val uriStr = uri.toString()
                val rawFolder = bucket ?: path?.let { File(it).parentFile?.name } ?: "Internal Storage"
                val title = customTitles.optString(uriStr).ifBlank { rawTitle }
                val folder = customFolders.optString(uriStr).ifBlank { rawFolder }
                val ext = rawTitle.substringAfterLast('.', "").uppercase()
                val key = (path ?: uriStr).lowercase()

                byPath[key] = MediaItemModel(
                    id = id,
                    title = title,
                    uri = uri,
                    folderName = folder,
                    durationMs = duration,
                    sizeBytes = size,
                    isAudio = false,
                    codec = ext.ifEmpty { "VIDEO" },
                    isPrivate = privateSet.contains(uriStr),
                    filePath = path,
                    dateAddedSec = dateAdded
                )
            }
        }

        if (hasFullAllFilesAccess()) {
            scanFilesystemDirectory(
                root = Environment.getExternalStorageDirectory(),
                extensions = VIDEO_EXTENSIONS,
                isAudio = false,
                privateSet = privateSet,
                customTitles = customTitles,
                customFolders = customFolders,
                outByPath = byPath
            )
        }

        // Append any Vault-imported SAF video URIs
        scanImportedSafItems(context, isAudioFilter = false, privateSet, customTitles, customFolders, byPath)

        return byPath.values.toList()
    }

    fun scanAudio(context: Context): List<MediaItemModel> {
        val byPath = LinkedHashMap<String, MediaItemModel>()
        val privateSet = getPrivateUriSet(context)
        val customTitles = readJsonMap(context, KEY_CUSTOM_TITLES)
        val customFolders = readJsonMap(context, KEY_CUSTOM_FOLDERS)

        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATA,
            MediaStore.Audio.Media.DATE_ADDED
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
            val dateCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val rawTitle = cursor.getString(nameCol) ?: "Audio $id"
                val duration = cursor.getLong(durCol)
                val size = cursor.getLong(sizeCol)
                val path = if (dataCol >= 0) cursor.getString(dataCol) else null
                val dateAdded = if (dateCol >= 0) cursor.getLong(dateCol) else 0L
                val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id)
                val uriStr = uri.toString()
                val rawFolder = path?.let { File(it).parentFile?.name } ?: "Music"
                val title = customTitles.optString(uriStr).ifBlank { rawTitle }
                val folder = customFolders.optString(uriStr).ifBlank { rawFolder }
                val ext = rawTitle.substringAfterLast('.', "").uppercase()
                val key = (path ?: uriStr).lowercase()

                byPath[key] = MediaItemModel(
                    id = id,
                    title = title,
                    uri = uri,
                    folderName = folder,
                    durationMs = duration,
                    sizeBytes = size,
                    isAudio = true,
                    codec = ext.ifEmpty { "AUDIO" },
                    isPrivate = privateSet.contains(uriStr),
                    filePath = path,
                    dateAddedSec = dateAdded
                )
            }
        }

        if (hasFullAllFilesAccess()) {
            scanFilesystemDirectory(
                root = Environment.getExternalStorageDirectory(),
                extensions = AUDIO_EXTENSIONS,
                isAudio = true,
                privateSet = privateSet,
                customTitles = customTitles,
                customFolders = customFolders,
                outByPath = byPath
            )
        }

        scanImportedSafItems(context, isAudioFilter = true, privateSet, customTitles, customFolders, byPath)

        return byPath.values.toList()
    }

    private fun scanImportedSafItems(
        context: Context,
        isAudioFilter: Boolean,
        privateSet: Set<String>,
        customTitles: JSONObject,
        customFolders: JSONObject,
        outByPath: LinkedHashMap<String, MediaItemModel>
    ) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val imported = prefs.getStringSet(KEY_VAULT_IMPORTED_URIS, emptySet()) ?: emptySet()
        for (rawUri in imported) {
            val uri = Uri.parse(rawUri)
            val key = rawUri.lowercase()
            if (outByPath.containsKey(key)) continue
            val mime = try { context.contentResolver.getType(uri) ?: "" } catch (_: Exception) { "" }
            var displayName = uri.lastPathSegment?.substringAfterLast('/') ?: "Vault Media"
            var sizeBytes = 0L
            try {
                context.contentResolver.query(
                    uri,
                    arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                    null,
                    null,
                    null
                )?.use { c ->
                    if (c.moveToFirst()) {
                        val nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val sIdx = c.getColumnIndex(OpenableColumns.SIZE)
                        if (nIdx >= 0) displayName = c.getString(nIdx) ?: displayName
                        if (sIdx >= 0) sizeBytes = c.getLong(sIdx)
                    }
                }
            } catch (_: Exception) {
            }
            val ext = displayName.substringAfterLast('.', "").lowercase()
            val isAudio = mime.startsWith("audio/") || ext in AUDIO_EXTENSIONS
            if (isAudio != isAudioFilter) continue

            val finalTitle = customTitles.optString(rawUri).ifBlank { displayName }
            val finalFolder = customFolders.optString(rawUri).ifBlank { "Private Vault" }
            outByPath[key] = MediaItemModel(
                id = key.hashCode().toLong(),
                title = finalTitle,
                uri = uri,
                folderName = finalFolder,
                durationMs = 0L,
                sizeBytes = sizeBytes,
                isAudio = isAudio,
                codec = ext.uppercase().ifEmpty { if (isAudio) "AUD" else "VID" },
                isPrivate = privateSet.contains(rawUri),
                filePath = null,
                dateAddedSec = System.currentTimeMillis() / 1000L
            )
        }
    }

    private fun scanFilesystemDirectory(
        root: File?,
        extensions: Set<String>,
        isAudio: Boolean,
        privateSet: Set<String>,
        customTitles: JSONObject,
        customFolders: JSONObject,
        outByPath: LinkedHashMap<String, MediaItemModel>,
        depth: Int = 0
    ) {
        if (root == null || !root.exists() || !root.isDirectory || depth > 8) return
        val name = root.name
        if (name == "Android" && depth == 1) return
        if (name.startsWith(".trash", ignoreCase = true) || name == ".thumbnails") return

        val children = root.listFiles() ?: return
        for (child in children) {
            if (child.isDirectory) {
                scanFilesystemDirectory(
                    child,
                    extensions,
                    isAudio,
                    privateSet,
                    customTitles,
                    customFolders,
                    outByPath,
                    depth + 1
                )
            } else if (child.isFile && child.length() > 1024) {
                val ext = child.extension.lowercase()
                if (ext in extensions) {
                    val key = child.absolutePath.lowercase()
                    if (!outByPath.containsKey(key)) {
                        val fileUri = Uri.fromFile(child)
                        val uriStr = fileUri.toString()
                        val rawFolder = child.parentFile?.name ?: "Internal Storage"
                        val title = customTitles.optString(uriStr).ifBlank { child.name }
                        val folder = customFolders.optString(uriStr).ifBlank { rawFolder }
                        outByPath[key] = MediaItemModel(
                            id = key.hashCode().toLong(),
                            title = title,
                            uri = fileUri,
                            folderName = folder,
                            durationMs = 0L,
                            sizeBytes = child.length(),
                            isAudio = isAudio,
                            codec = ext.uppercase(),
                            isPrivate = privateSet.contains(uriStr),
                            filePath = child.absolutePath,
                            dateAddedSec = child.lastModified() / 1000L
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
                    totalSizeBytes = items.sumOf { it.sizeBytes },
                    previewUri = items.firstOrNull { !it.isAudio }?.uri
                )
            }
            .sortedBy { it.name.lowercase() }
    }
}
