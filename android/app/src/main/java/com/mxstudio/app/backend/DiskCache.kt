package com.mxstudio.app.backend

import android.content.Context
import java.io.File

class DiskCache(context: Context) {

    private val cacheDir = File(context.applicationContext.cacheDir, "mx_backend_cache").apply {
        if (!exists()) mkdirs()
    }

    fun read(key: String, maxAgeMs: Long): String? {
        val file = SafePathUtils.resolveSafeChildFile(cacheDir, "${key.hashCode().toUInt()}.json")
            ?: return null
        if (!file.exists()) return null
        val age = System.currentTimeMillis() - file.lastModified()
        if (age > maxAgeMs) return null
        return runCatching { file.readText(Charsets.UTF_8) }.getOrNull()
    }

    fun write(key: String, json: String) {
        val file = SafePathUtils.resolveSafeChildFile(cacheDir, "${key.hashCode().toUInt()}.json")
            ?: return
        runCatching {
            file.writeText(json, Charsets.UTF_8)
        }
    }
}
