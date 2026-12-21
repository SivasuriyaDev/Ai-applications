package com.mxstudio.app.backend

import android.content.Context
import java.io.File
import java.security.MessageDigest

class DiskCache(context: Context) {

    private val cacheDir = File(context.applicationContext.cacheDir, "mx_backend_cache").apply {
        if (!exists()) mkdirs()
    }

    private fun hashKey(key: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(key.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString().take(32)
    }

    fun read(key: String, maxAgeMs: Long): String? {
        val file = SafePathUtils.resolveSafeChildFile(cacheDir, "${hashKey(key)}.json")
            ?: return null
        if (!file.exists()) return null
        val age = System.currentTimeMillis() - file.lastModified()
        if (age > maxAgeMs) return null
        return runCatching { file.readText(Charsets.UTF_8) }.getOrNull()
    }

    fun write(key: String, json: String) {
        val file = SafePathUtils.resolveSafeChildFile(cacheDir, "${hashKey(key)}.json")
            ?: return
        runCatching {
            file.writeText(json, Charsets.UTF_8)
        }
    }
}
