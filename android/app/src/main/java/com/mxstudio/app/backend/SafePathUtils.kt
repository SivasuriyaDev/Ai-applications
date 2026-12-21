package com.mxstudio.app.backend

import java.io.File
import java.net.URI
import java.net.URLDecoder
import java.util.Locale

object SafePathUtils {

    fun sanitizeFilename(rawName: String?, fallback: String = "file"): String {
        val sanitizedInput = (rawName ?: "").trim()
        if (sanitizedInput.contains("..")) {
            return fallback
        }
        val leaf = sanitizedInput.split('/', '\\').lastOrNull().orEmpty()
        val cleaned = leaf
            .replace(Regex("""[\u0000-\u001f\u007f]"""), "")
            .replace(Regex("""[<>:"/\\|?*;'`]"""), "_")
            .trimStart('.')
            .trim()
        return cleaned.ifEmpty { fallback }.take(120)
    }

    fun resolveSafeChildFile(parentDir: File, rawFilename: String): File? {
        val sanitizedInput = rawFilename.trim()
        if (sanitizedInput.isEmpty() || sanitizedInput.contains("..")) {
            return null
        }
        val safeName = sanitizeFilename(sanitizedInput, "")
        if (safeName.isEmpty()) return null
        val targetFile = File(parentDir, safeName)
        return try {
            if (targetFile.canonicalFile.parentFile == parentDir.canonicalFile) {
                targetFile
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun sanitizeDownloadFilename(rawName: String?, fallbackTitle: String): String {
        val candidate = (rawName?.takeIf { it.isNotBlank() } ?: fallbackTitle).trim()
        val lastSeg = candidate.split('/', '\\').lastOrNull().orEmpty()
        var cleaned = lastSeg
            .replace(Regex("""[\u0000-\u001f\u007f]"""), "")
            .replace(Regex("""\.\.+"""), ".")
            .replace(Regex("""[<>:"/\\|?*;'`]"""), "_")
            .replace(Regex("""\s+"""), " ")
            .trimStart('.')
            .trim()
        if (cleaned.isEmpty() || cleaned == ".") cleaned = "mx_studio_media"
        val extRx = Regex("""\.(mp4|mkv|webm|mov|m4v|avi|ts|mp3|m4a|flac|opus|ogg)$""", RegexOption.IGNORE_CASE)
        val match = extRx.find(cleaned)
        val stem = if (match != null) cleaned.dropLast(match.value.length).trim() else cleaned
        val ext = match?.value?.lowercase(Locale.US) ?: ".mp4"
        return "${stem.ifEmpty { "mx_studio_media" }.take(110)}$ext"
    }

    fun normalizeWebAssetRelPath(rawPath: String): String {
        val trimmed = rawPath.trimStart('/')
        if (trimmed.isEmpty()) return ""
        val parts = trimmed.split('/')
        val safe = ArrayList<String>()
        for (p in parts) {
            if (p.isEmpty() || p == ".") continue
            if (p == "..") return ""
            safe.add(p)
        }
        return safe.joinToString("/")
    }

    fun sanitizeHeaderValue(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val cleaned = raw.replace(Regex("""[\r\n\u0000]"""), "").trim()
        return cleaned.ifEmpty { null }
    }

    fun inferFilenameFromDispositionOrUrl(
        contentDisposition: String?,
        url: String,
        mimeType: String?
    ): String {
        if (!contentDisposition.isNullOrBlank()) {
            val m = Regex("""filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)["']?""", RegexOption.IGNORE_CASE)
                .find(contentDisposition)
            val fromCd = m?.groupValues?.getOrNull(1)?.trim()
            if (!fromCd.isNullOrBlank()) {
                val decoded = runCatching { URLDecoder.decode(fromCd, "UTF-8") }.getOrDefault(fromCd)
                return sanitizeDownloadFilename(decoded, "mx_studio_download")
            }
        }
        val pathLeaf = runCatching {
            URI(url).path.orEmpty().split('/').lastOrNull { it.isNotBlank() }.orEmpty()
        }.getOrDefault("")
        val ext = when {
            pathLeaf.contains('.') -> ""
            mimeType?.contains("matroska", true) == true -> ".mkv"
            mimeType?.contains("webm", true) == true -> ".webm"
            mimeType?.contains("mpeg", true) == true -> ".mp3"
            else -> ".mp4"
        }
        val combined = if (pathLeaf.isNotBlank()) "$pathLeaf$ext" else "mx_studio_download$ext"
        return sanitizeDownloadFilename(combined, "mx_studio_download")
    }
}
