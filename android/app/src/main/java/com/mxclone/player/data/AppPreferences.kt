package com.mxclone.player.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class SceneBookmark(
    val timeMs: Long,
    val label: String
)

object AppPreferences {
    private const val PREFS_NAME = "mx_clone_prefs"
    private const val KEY_APP_LANGUAGE = "app_language"
    private const val KEY_DECODER_MODE = "decoder_mode"
    private const val KEY_BUFFER_PROFILE = "buffer_profile"
    private const val KEY_AUTO_SCAN = "auto_scan_storage"
    private const val KEY_SEEK_SECONDS = "seek_seconds"
    private const val KEY_RESUME_PLAYBACK = "resume_playback"
    private const val KEY_AUDIO_LANGUAGE = "preferred_audio_lang"
    private const val KEY_FAVORITES = "favorite_media_uris"
    private const val KEY_HIDDEN_AUDIO_URIS = "hidden_audio_uris"
    private const val KEY_HIDDEN_AUDIO_FOLDERS = "hidden_audio_folders"
    private const val KEY_HIDE_SHORT_AUDIO = "hide_short_audio"
    private const val KEY_SHUFFLE_ENABLED = "player_shuffle_enabled"
    private const val KEY_REPEAT_MODE = "player_repeat_mode"
    private const val KEY_VIDEO_BG_PLAY = "player_video_bg_play"
    private const val KEY_SOUND_ALIVE_PRESET = "sound_alive_preset"
    private const val KEY_BASS_BOOST_STRENGTH = "sound_alive_bass_boost"
    private const val KEY_HEADPHONE_DEEP_BASS = "sound_alive_deep_bass"
    private const val KEY_VIRTUALIZER_STRENGTH = "sound_alive_virtualizer"
    private const val KEY_SMART_LIMITER = "sound_alive_smart_limiter"
    private const val KEY_ATMOS_ENABLED = "dolby_atmos_enabled"
    private const val KEY_ATMOS_OUTPUT = "dolby_atmos_output"
    private const val KEY_ATMOS_MODE = "dolby_atmos_mode"
    private const val KEY_ATMOS_SURROUND = "dolby_atmos_surround"
    private const val KEY_ATMOS_HEIGHT = "dolby_atmos_height"
    private const val KEY_ATMOS_DIALOG = "dolby_atmos_dialog"
    private const val KEY_ATMOS_VIRTUAL_BASS = "dolby_atmos_virtual_bass"
    private const val KEY_ATMOS_LEVELER = "dolby_atmos_leveler"
    private const val KEY_LAST_PLAYED_URI = "last_played_uri"

    private val UNWANTED_AUDIO_REGEX = Regex(
        "(ringtone|notification|alarm|call[\\s_-]*rec|voice[\\s_-]*note|ptt[-_]|audioclip)",
        RegexOption.IGNORE_CASE
    )

    fun getAppLanguage(context: Context): String =
        prefs(context).getString(KEY_APP_LANGUAGE, "en") ?: "en"

    fun setAppLanguage(context: Context, lang: String) {
        prefs(context).edit().putString(KEY_APP_LANGUAGE, lang).apply()
    }

    fun getDecoderMode(context: Context): String =
        prefs(context).getString(KEY_DECODER_MODE, "HW+") ?: "HW+"

    fun setDecoderMode(context: Context, mode: String) {
        prefs(context).edit().putString(KEY_DECODER_MODE, mode).apply()
    }

    fun getBufferProfile(context: Context): String =
        prefs(context).getString(KEY_BUFFER_PROFILE, "smooth") ?: "smooth"

    fun setBufferProfile(context: Context, profile: String) {
        prefs(context).edit().putString(KEY_BUFFER_PROFILE, profile).apply()
    }

    fun isAutoScanEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_AUTO_SCAN, true)

    fun setAutoScanEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_AUTO_SCAN, enabled).apply()
    }

    fun getSeekSeconds(context: Context): Int =
        prefs(context).getInt(KEY_SEEK_SECONDS, 10)

    fun setSeekSeconds(context: Context, seconds: Int) {
        prefs(context).edit().putInt(KEY_SEEK_SECONDS, seconds).apply()
    }

    fun isResumeEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_RESUME_PLAYBACK, true)

    fun setResumeEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_RESUME_PLAYBACK, enabled).apply()
    }

    fun getPreferredAudioLanguage(context: Context): String =
        prefs(context).getString(KEY_AUDIO_LANGUAGE, "en") ?: "en"

    fun setPreferredAudioLanguage(context: Context, lang: String) {
        prefs(context).edit().putString(KEY_AUDIO_LANGUAGE, lang).apply()
    }

    fun isFavorite(context: Context, uriKey: String): Boolean {
        val current = prefs(context).getStringSet(KEY_FAVORITES, emptySet()) ?: emptySet()
        return current.contains(uriKey)
    }

    fun toggleFavorite(context: Context, uriKey: String): Boolean {
        val current = HashSet(prefs(context).getStringSet(KEY_FAVORITES, emptySet()) ?: emptySet())
        val added = if (current.contains(uriKey)) {
            current.remove(uriKey)
            false
        } else {
            current.add(uriKey)
            true
        }
        prefs(context).edit().putStringSet(KEY_FAVORITES, current).apply()
        return added
    }

    fun isHideShortAudioEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_HIDE_SHORT_AUDIO, true)

    fun setHideShortAudioEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_HIDE_SHORT_AUDIO, enabled).apply()
    }

    fun isUnwantedAudioClip(title: String, folderName: String, durationMs: Long): Boolean {
        if (durationMs in 1L..29_999L) return true
        return UNWANTED_AUDIO_REGEX.containsMatchIn("$title $folderName")
    }

    fun isAudioUriHidden(context: Context, uriKey: String): Boolean {
        val current = prefs(context).getStringSet(KEY_HIDDEN_AUDIO_URIS, emptySet()) ?: emptySet()
        return current.contains(uriKey)
    }

    fun setAudioUriHidden(context: Context, uriKey: String, hidden: Boolean) {
        val current = HashSet(prefs(context).getStringSet(KEY_HIDDEN_AUDIO_URIS, emptySet()) ?: emptySet())
        if (hidden) current.add(uriKey) else current.remove(uriKey)
        prefs(context).edit().putStringSet(KEY_HIDDEN_AUDIO_URIS, current).apply()
    }

    fun isAudioFolderHidden(context: Context, folderName: String): Boolean {
        val current = prefs(context).getStringSet(KEY_HIDDEN_AUDIO_FOLDERS, emptySet()) ?: emptySet()
        return current.contains(folderName)
    }

    fun toggleAudioFolderHidden(context: Context, folderName: String): Boolean {
        val current = HashSet(prefs(context).getStringSet(KEY_HIDDEN_AUDIO_FOLDERS, emptySet()) ?: emptySet())
        val hiddenNow = if (current.contains(folderName)) {
            current.remove(folderName)
            false
        } else {
            current.add(folderName)
            true
        }
        prefs(context).edit().putStringSet(KEY_HIDDEN_AUDIO_FOLDERS, current).apply()
        return hiddenNow
    }

    fun setAudioFolderHidden(context: Context, folderName: String, hidden: Boolean) {
        val current = HashSet(prefs(context).getStringSet(KEY_HIDDEN_AUDIO_FOLDERS, emptySet()) ?: emptySet())
        if (hidden) current.add(folderName) else current.remove(folderName)
        prefs(context).edit().putStringSet(KEY_HIDDEN_AUDIO_FOLDERS, current).apply()
    }

    fun isAudioHidden(
        context: Context,
        uriKey: String,
        title: String,
        folderName: String,
        durationMs: Long
    ): Boolean {
        if (isAudioUriHidden(context, uriKey) || isAudioFolderHidden(context, folderName)) return true
        return isHideShortAudioEnabled(context) && isUnwantedAudioClip(title, folderName, durationMs)
    }

    fun clearAllHiddenAudio(context: Context) {
        prefs(context).edit()
            .remove(KEY_HIDDEN_AUDIO_URIS)
            .remove(KEY_HIDDEN_AUDIO_FOLDERS)
            .putBoolean(KEY_HIDE_SHORT_AUDIO, false)
            .apply()
    }

    fun saveLastPlayedUri(context: Context, uriKey: String) {
        if (uriKey.isNotBlank()) {
            prefs(context).edit().putString(KEY_LAST_PLAYED_URI, uriKey).apply()
        }
    }

    fun getLastPlayedUri(context: Context): String? =
        prefs(context).getString(KEY_LAST_PLAYED_URI, null)?.takeIf { it.isNotBlank() }

    fun saveResumePosition(
        context: Context,
        uriKey: String,
        positionMs: Long,
        durationMs: Long = -1L
    ) {
        val safePos = if (durationMs > 4_000L && positionMs >= durationMs - 2_000L) {
            0L
        } else {
            positionMs.coerceAtLeast(0L)
        }
        prefs(context).edit().putLong("resume_pos_${uriKey.hashCode()}", safePos).apply()
    }

    fun getResumePosition(context: Context, uriKey: String): Long =
        prefs(context).getLong("resume_pos_${uriKey.hashCode()}", 0L).coerceAtLeast(0L)

    fun getClampedResumePosition(
        context: Context,
        uriKey: String,
        durationMs: Long = -1L
    ): Long {
        if (!isResumeEnabled(context)) return 0L
        val saved = getResumePosition(context, uriKey)
        if (saved <= 0L) return 0L
        if (durationMs > 4_000L && saved >= durationMs - 2_000L) {
            saveResumePosition(context, uriKey, 0L)
            return 0L
        }
        return saved
    }

    fun getBookmarks(context: Context, uriKey: String): List<SceneBookmark> {
        val raw = prefs(context).getString("bookmarks_${uriKey.hashCode()}", "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            val list = mutableListOf<SceneBookmark>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val timeMs = obj.optLong("t", -1L)
                val label = obj.optString("l", "")
                if (timeMs >= 0L) {
                    list.add(SceneBookmark(timeMs, label.ifBlank { "Scene" }))
                }
            }
            list.sortedBy { it.timeMs }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun addBookmark(context: Context, uriKey: String, timeMs: Long, label: String): List<SceneBookmark> {
        val updated = (getBookmarks(context, uriKey) + SceneBookmark(timeMs.coerceAtLeast(0L), label))
            .sortedBy { it.timeMs }
        saveBookmarks(context, uriKey, updated)
        return updated
    }

    fun removeBookmark(context: Context, uriKey: String, index: Int): List<SceneBookmark> {
        val current = getBookmarks(context, uriKey).toMutableList()
        if (index in current.indices) {
            current.removeAt(index)
            saveBookmarks(context, uriKey, current)
        }
        return current
    }

    private fun saveBookmarks(context: Context, uriKey: String, list: List<SceneBookmark>) {
        val arr = JSONArray()
        for (bm in list) {
            arr.put(JSONObject().put("t", bm.timeMs).put("l", bm.label))
        }
        prefs(context).edit().putString("bookmarks_${uriKey.hashCode()}", arr.toString()).apply()
    }

    fun isShuffleEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_SHUFFLE_ENABLED, false)

    fun setShuffleEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_SHUFFLE_ENABLED, enabled).apply()
    }

    fun getRepeatMode(context: Context): String =
        prefs(context).getString(KEY_REPEAT_MODE, "off") ?: "off"

    fun setRepeatMode(context: Context, mode: String) {
        prefs(context).edit().putString(KEY_REPEAT_MODE, mode).apply()
    }

    fun isVideoBgPlayEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_VIDEO_BG_PLAY, false)

    fun setVideoBgPlayEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_VIDEO_BG_PLAY, enabled).apply()
    }

    fun getSoundAlivePreset(context: Context): String =
        prefs(context).getString(KEY_SOUND_ALIVE_PRESET, "SoundAlive+") ?: "SoundAlive+"

    fun setSoundAlivePreset(context: Context, preset: String) {
        prefs(context).edit().putString(KEY_SOUND_ALIVE_PRESET, preset).apply()
    }

    fun getBassBoostStrength(context: Context): Int =
        prefs(context).getInt(KEY_BASS_BOOST_STRENGTH, 220).coerceIn(0, 1000)

    fun setBassBoostStrength(context: Context, strength: Int) {
        prefs(context).edit().putInt(KEY_BASS_BOOST_STRENGTH, strength.coerceIn(0, 1000)).apply()
    }

    fun getHeadphoneDeepBass(context: Context): Int =
        prefs(context).getInt(KEY_HEADPHONE_DEEP_BASS, 320).coerceIn(0, 1000)

    fun setHeadphoneDeepBass(context: Context, strength: Int) {
        prefs(context).edit().putInt(KEY_HEADPHONE_DEEP_BASS, strength.coerceIn(0, 1000)).apply()
    }

    fun getVirtualizerStrength(context: Context): Int =
        prefs(context).getInt(KEY_VIRTUALIZER_STRENGTH, 250).coerceIn(0, 1000)

    fun setVirtualizerStrength(context: Context, strength: Int) {
        prefs(context).edit().putInt(KEY_VIRTUALIZER_STRENGTH, strength.coerceIn(0, 1000)).apply()
    }

    fun isSmartLimiterEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_SMART_LIMITER, true)

    fun setSmartLimiterEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_SMART_LIMITER, enabled).apply()
    }

    fun isAtmosEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_ATMOS_ENABLED, true)

    fun setAtmosEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_ATMOS_ENABLED, enabled).apply()
    }

    fun getAtmosOutput(context: Context): String =
        prefs(context).getString(KEY_ATMOS_OUTPUT, "auto") ?: "auto"

    fun setAtmosOutput(context: Context, output: String) {
        prefs(context).edit().putString(KEY_ATMOS_OUTPUT, output).apply()
    }

    fun getAtmosMode(context: Context): String =
        prefs(context).getString(KEY_ATMOS_MODE, "movie") ?: "movie"

    fun setAtmosMode(context: Context, mode: String) {
        prefs(context).edit().putString(KEY_ATMOS_MODE, mode).apply()
    }

    fun getAtmosSurround(context: Context): Int =
        prefs(context).getInt(KEY_ATMOS_SURROUND, 68).coerceIn(0, 100)

    fun setAtmosSurround(context: Context, pct: Int) {
        prefs(context).edit().putInt(KEY_ATMOS_SURROUND, pct.coerceIn(0, 100)).apply()
    }

    fun getAtmosHeight(context: Context): Int =
        prefs(context).getInt(KEY_ATMOS_HEIGHT, 62).coerceIn(0, 100)

    fun setAtmosHeight(context: Context, pct: Int) {
        prefs(context).edit().putInt(KEY_ATMOS_HEIGHT, pct.coerceIn(0, 100)).apply()
    }

    fun getAtmosDialog(context: Context): Int =
        prefs(context).getInt(KEY_ATMOS_DIALOG, 54).coerceIn(0, 100)

    fun setAtmosDialog(context: Context, pct: Int) {
        prefs(context).edit().putInt(KEY_ATMOS_DIALOG, pct.coerceIn(0, 100)).apply()
    }

    fun getAtmosVirtualBass(context: Context): Int =
        prefs(context).getInt(KEY_ATMOS_VIRTUAL_BASS, 56).coerceIn(0, 100)

    fun setAtmosVirtualBass(context: Context, pct: Int) {
        prefs(context).edit().putInt(KEY_ATMOS_VIRTUAL_BASS, pct.coerceIn(0, 100)).apply()
    }

    fun isAtmosLevelerEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_ATMOS_LEVELER, true)

    fun setAtmosLevelerEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_ATMOS_LEVELER, enabled).apply()
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
