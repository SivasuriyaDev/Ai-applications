package com.mxclone.player.movies

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object MoviesPreferences {
    private const val PREFS_NAME = "mx_movies_ott_prefs"
    private const val KEY_CONTINUE_WATCHING = "continue_watching_json"
    private const val KEY_MF_TOKEN = "mediafusion_encrypted_token"
    private const val MAX_CONTINUE_ITEMS = 20

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getMediaFusionToken(context: Context): String? =
        prefs(context).getString(KEY_MF_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun saveMediaFusionToken(context: Context, token: String?) {
        if (token.isNullOrBlank()) return
        prefs(context).edit().putString(KEY_MF_TOKEN, token.trim()).apply()
    }

    fun savePlaybackProgress(
        context: Context,
        movieId: String,
        name: String,
        posterUrl: String?,
        backgroundUrl: String?,
        releaseYear: String?,
        description: String?,
        positionMs: Long,
        durationMs: Long
    ) {
        if (movieId.isBlank() || positionMs < 3_000L) return
        val existing = getContinueWatchingRaw(context).toMutableList()
        existing.removeAll { it.optString("id") == movieId }

        val pct = if (durationMs > 0L) {
            ((positionMs * 100L) / durationMs).toInt().coerceIn(1, 100)
        } else {
            5
        }
        // If essentially finished (>= 97%), remove from Continue Watching
        if (durationMs > 60_000L && pct >= 97) {
            saveContinueWatchingArray(context, existing)
            return
        }

        val entry = JSONObject().apply {
            put("id", movieId)
            put("name", name)
            put("posterUrl", posterUrl ?: JSONObject.NULL)
            put("backgroundUrl", backgroundUrl ?: JSONObject.NULL)
            put("releaseYear", releaseYear ?: JSONObject.NULL)
            put("description", description ?: JSONObject.NULL)
            put("positionMs", positionMs)
            put("durationMs", durationMs)
            put("progressPercent", pct)
            put("updatedAtMs", System.currentTimeMillis())
        }
        existing.add(0, entry)
        saveContinueWatchingArray(context, existing.take(MAX_CONTINUE_ITEMS))
    }

    fun getResumePositionMs(context: Context, movieId: String): Long {
        if (movieId.isBlank()) return 0L
        return getContinueWatchingRaw(context)
            .firstOrNull { it.optString("id") == movieId }
            ?.optLong("positionMs", 0L)
            ?.coerceAtLeast(0L)
            ?: 0L
    }

    fun getContinueWatchingItems(context: Context): List<MovieCatalogItem> {
        return getContinueWatchingRaw(context).mapNotNull { obj ->
            val id = obj.optString("id", "")
            val name = obj.optString("name", "")
            if (id.isBlank() || name.isBlank()) return@mapNotNull null
            MovieCatalogItem(
                id = id,
                name = name,
                posterUrl = obj.optString("posterUrl", "").takeIf { it.isNotBlank() && it != "null" },
                backgroundUrl = obj.optString("backgroundUrl", "").takeIf { it.isNotBlank() && it != "null" },
                releaseYear = obj.optString("releaseYear", "").takeIf { it.isNotBlank() && it != "null" },
                description = obj.optString("description", "").takeIf { it.isNotBlank() && it != "null" },
                catalogSource = "Continue Watching",
                progressPercent = obj.optInt("progressPercent", 0),
                resumePositionMs = obj.optLong("positionMs", 0L),
                durationMs = obj.optLong("durationMs", 0L)
            )
        }
    }

    fun removeContinueWatching(context: Context, movieId: String) {
        val existing = getContinueWatchingRaw(context).filterNot { it.optString("id") == movieId }
        saveContinueWatchingArray(context, existing)
    }

    private fun getContinueWatchingRaw(context: Context): List<JSONObject> {
        val raw = prefs(context).getString(KEY_CONTINUE_WATCHING, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            val list = ArrayList<JSONObject>(arr.length())
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { list.add(it) }
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun saveContinueWatchingArray(context: Context, items: List<JSONObject>) {
        val arr = JSONArray()
        items.forEach { arr.put(it) }
        prefs(context).edit().putString(KEY_CONTINUE_WATCHING, arr.toString()).apply()
    }
}
