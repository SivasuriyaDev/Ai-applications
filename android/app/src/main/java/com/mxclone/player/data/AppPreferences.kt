package com.mxclone.player.data

import android.content.Context
import androidx.appcompat.app.AppCompatDelegate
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
    private const val KEY_LAST_PLAYED_VIDEO_URI = "last_played_video_uri"
    private const val KEY_LAST_PLAYED_AUDIO_URI = "last_played_audio_uri"
    private const val KEY_THEME_MODE = "app_theme_mode"
    private const val KEY_SUBTITLES_ENABLED = "player_subtitles_enabled"
    private const val KEY_LIVE_TV_PLAYLIST_URL = "live_tv_playlist_url"
    private const val KEY_LIVE_TV_FAVORITES = "live_tv_favorite_ids"
    private const val KEY_LIVE_TV_RECENTS = "live_tv_recent_ids"
    private const val KEY_LIVE_TV_QUALITY_FILTER = "live_tv_quality_filter"
    private const val KEY_LIVE_TV_VIEW_MODE = "live_tv_view_mode"
    private const val KEY_LIVE_TV_LAST_SYNCED = "live_tv_last_synced_at"
    private const val KEY_CLOUDFLARE_VPN_ENABLED = "builtin_cloudflare_vpn_enabled"
    private const val KEY_CLOUDFLARE_WARP_PROFILE_JSON = "builtin_cloudflare_warp_profile_json"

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

    fun getThemeMode(context: Context): String =
        prefs(context).getString(KEY_THEME_MODE, "dark") ?: "dark"

    fun setThemeMode(context: Context, mode: String) {
        val safe = if (mode == "light") "light" else "dark"
        prefs(context).edit().putString(KEY_THEME_MODE, safe).apply()
        applyTheme(context)
    }

    fun applyTheme(context: Context) {
        val nightMode = if (getThemeMode(context) == "light") {
            AppCompatDelegate.MODE_NIGHT_NO
        } else {
            AppCompatDelegate.MODE_NIGHT_YES
        }
        if (AppCompatDelegate.getDefaultNightMode() != nightMode) {
            AppCompatDelegate.setDefaultNightMode(nightMode)
        }
    }

    fun isSubtitlesEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_SUBTITLES_ENABLED, true)

    fun setSubtitlesEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_SUBTITLES_ENABLED, enabled).apply()
    }

    fun saveLastPlayedUri(context: Context, uriKey: String) {
        if (uriKey.isNotBlank()) {
            prefs(context).edit().putString(KEY_LAST_PLAYED_URI, uriKey).apply()
        }
    }

    fun getLastPlayedUri(context: Context): String? =
        prefs(context).getString(KEY_LAST_PLAYED_URI, null)?.takeIf { it.isNotBlank() }

    fun saveLastPlayedVideoUri(context: Context, uriKey: String) {
        if (uriKey.isNotBlank()) {
            prefs(context).edit()
                .putString(KEY_LAST_PLAYED_VIDEO_URI, uriKey)
                .putString(KEY_LAST_PLAYED_URI, uriKey)
                .apply()
        }
    }

    fun getLastPlayedVideoUri(context: Context): String? =
        prefs(context).getString(KEY_LAST_PLAYED_VIDEO_URI, null)?.takeIf { it.isNotBlank() }

    fun saveLastPlayedAudioUri(context: Context, uriKey: String) {
        if (uriKey.isNotBlank()) {
            prefs(context).edit()
                .putString(KEY_LAST_PLAYED_AUDIO_URI, uriKey)
                .putString(KEY_LAST_PLAYED_URI, uriKey)
                .apply()
        }
    }

    fun getLastPlayedAudioUri(context: Context): String? =
        prefs(context).getString(KEY_LAST_PLAYED_AUDIO_URI, null)?.takeIf { it.isNotBlank() }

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

    private const val KEY_DSP_ENGINE_STATE = "mx_dsp_engine_state_v2"

    fun getDspEngineState(context: Context): com.mxclone.player.audio.DspEngineState {
        val raw = prefs(context).getString(KEY_DSP_ENGINE_STATE, null)
        if (raw.isNullOrBlank()) {
            // Seed from existing Atmos + SoundAlive preferences on first run
            val legacyMode = getAtmosMode(context)
            val legacyEnabled = isAtmosEnabled(context)
            val seededProfile = com.mxclone.player.audio.DspEngineState()
                .modePresetProfileIdFromLegacyName(getSoundAlivePreset(context))
            val base = com.mxclone.player.audio.DspEngineState().applyProfilePreset(seededProfile)
            return base.copy(
                outputTarget = when (getAtmosOutput(context)) {
                    "headphones" -> 1
                    "speakers" -> 2
                    else -> 0
                },
                spatialEnabled = legacyEnabled && legacyMode != "off",
                spatialIntensity = getAtmosSurround(context) / 100f,
                heightAir = getAtmosHeight(context) / 100f,
                dialogClarity = getAtmosDialog(context) / 100f,
                subBassLevel = getAtmosVirtualBass(context) / 100f,
                compressorEnabled = isAtmosLevelerEnabled(context),
                limiterEnabled = isSmartLimiterEnabled(context)
            )
        }
        return try {
            val o = JSONObject(raw)
            val defaults = com.mxclone.player.audio.DspEngineState()
            fun floatList(key: String, fallback: List<Float>): List<Float> {
                val arr = o.optJSONArray(key) ?: return fallback
                if (arr.length() != fallback.size) return fallback
                return List(arr.length()) { i -> arr.optDouble(i, fallback[i].toDouble()).toFloat() }
            }
            fun intList(key: String, fallback: List<Int>): List<Int> {
                val arr = o.optJSONArray(key) ?: return fallback
                if (arr.length() != fallback.size) return fallback
                return List(arr.length()) { i -> arr.optInt(i, fallback[i]) }
            }
            defaults.copy(
                globalBypass = o.optBoolean("globalBypass", defaults.globalBypass),
                profileId = o.optInt("profileId", defaults.profileId),
                masterInputGainDb = o.optDouble("masterInputGainDb", defaults.masterInputGainDb.toDouble()).toFloat(),
                masterOutputGainDb = o.optDouble("masterOutputGainDb", defaults.masterOutputGainDb.toDouble()).toFloat(),
                volumeBoostPercent = o.optInt("volumeBoostPercent", defaults.volumeBoostPercent).coerceIn(0, 200),
                moduleOrder = intList("moduleOrder", defaults.moduleOrder),
                adaptiveEnabled = o.optBoolean("adaptiveEnabled", defaults.adaptiveEnabled),
                adaptiveStrength = o.optDouble("adaptiveStrength", defaults.adaptiveStrength.toDouble()).toFloat().coerceIn(0f, 1f),
                eqEnabled = o.optBoolean("eqEnabled", defaults.eqEnabled),
                eqFreqsHz = floatList("eqFreqsHz", defaults.eqFreqsHz),
                eqGainsDb = floatList("eqGainsDb", defaults.eqGainsDb),
                eqQ = floatList("eqQ", defaults.eqQ),
                eqShapes = intList("eqShapes", defaults.eqShapes),
                eqHpfEnabled = o.optBoolean("eqHpfEnabled", defaults.eqHpfEnabled),
                eqHpfFreqHz = o.optDouble("eqHpfFreqHz", defaults.eqHpfFreqHz.toDouble()).toFloat(),
                eqLpfEnabled = o.optBoolean("eqLpfEnabled", defaults.eqLpfEnabled),
                eqLpfFreqHz = o.optDouble("eqLpfFreqHz", defaults.eqLpfFreqHz.toDouble()).toFloat(),
                bassEnabled = o.optBoolean("bassEnabled", defaults.bassEnabled),
                bassMode = o.optInt("bassMode", defaults.bassMode),
                bassIntensity = o.optDouble("bassIntensity", defaults.bassIntensity.toDouble()).toFloat(),
                bassFrequencyHz = o.optDouble("bassFrequencyHz", defaults.bassFrequencyHz.toDouble()).toFloat(),
                bassHarmonics = o.optDouble("bassHarmonics", defaults.bassHarmonics.toDouble()).toFloat(),
                bassSaturation = o.optDouble("bassSaturation", defaults.bassSaturation.toDouble()).toFloat(),
                bassBlend = o.optDouble("bassBlend", defaults.bassBlend.toDouble()).toFloat(),
                bassOutputGainDb = o.optDouble("bassOutputGainDb", defaults.bassOutputGainDb.toDouble()).toFloat(),
                subBassLevel = o.optDouble("subBassLevel", defaults.subBassLevel.toDouble()).toFloat(),
                tubeEnabled = o.optBoolean("tubeEnabled", defaults.tubeEnabled),
                tubeMode = o.optInt("tubeMode", defaults.tubeMode),
                tubeDrive = o.optDouble("tubeDrive", defaults.tubeDrive.toDouble()).toFloat(),
                tubeBias = o.optDouble("tubeBias", defaults.tubeBias.toDouble()).toFloat(),
                tubeHarmonicBlend = o.optDouble("tubeHarmonicBlend", defaults.tubeHarmonicBlend.toDouble()).toFloat(),
                tubeInputGainDb = o.optDouble("tubeInputGainDb", defaults.tubeInputGainDb.toDouble()).toFloat(),
                tubeOutputGainDb = o.optDouble("tubeOutputGainDb", defaults.tubeOutputGainDb.toDouble()).toFloat(),
                spatialEnabled = o.optBoolean("spatialEnabled", defaults.spatialEnabled),
                spatialMode = o.optInt("spatialMode", defaults.spatialMode),
                outputTarget = o.optInt("outputTarget", defaults.outputTarget),
                stereoWidth = o.optDouble("stereoWidth", defaults.stereoWidth.toDouble()).toFloat(),
                centerImage = o.optDouble("centerImage", defaults.centerImage.toDouble()).toFloat(),
                sideGain = o.optDouble("sideGain", defaults.sideGain.toDouble()).toFloat(),
                phaseDecorrelation = o.optDouble("phaseDecorrelation", defaults.phaseDecorrelation.toDouble()).toFloat(),
                spatialIntensity = o.optDouble("spatialIntensity", defaults.spatialIntensity.toDouble()).toFloat(),
                heightAir = o.optDouble("heightAir", defaults.heightAir.toDouble()).toFloat(),
                dialogClarity = o.optDouble("dialogClarity", defaults.dialogClarity.toDouble()).toFloat(),
                theaterSubSeparation = o.optDouble("theaterSubSeparation", defaults.theaterSubSeparation.toDouble()).toFloat().coerceIn(0f, 1f),
                instrumentClarity = o.optDouble("instrumentClarity", defaults.instrumentClarity.toDouble()).toFloat().coerceIn(0f, 1f),
                reverbEnabled = o.optBoolean("reverbEnabled", defaults.reverbEnabled),
                reverbPreset = o.optInt("reverbPreset", defaults.reverbPreset),
                reverbRoomSize = o.optDouble("reverbRoomSize", defaults.reverbRoomSize.toDouble()).toFloat(),
                reverbDecaySec = o.optDouble("reverbDecaySec", defaults.reverbDecaySec.toDouble()).toFloat(),
                reverbDamping = o.optDouble("reverbDamping", defaults.reverbDamping.toDouble()).toFloat(),
                reverbPreDelayMs = o.optDouble("reverbPreDelayMs", defaults.reverbPreDelayMs.toDouble()).toFloat(),
                reverbWetLevel = o.optDouble("reverbWetLevel", defaults.reverbWetLevel.toDouble()).toFloat(),
                reverbDryLevel = o.optDouble("reverbDryLevel", defaults.reverbDryLevel.toDouble()).toFloat(),
                reverbWidth = o.optDouble("reverbWidth", defaults.reverbWidth.toDouble()).toFloat(),
                hearingEnabled = o.optBoolean("hearingEnabled", defaults.hearingEnabled),
                hearingLeftDb = floatList("hearingLeftDb", defaults.hearingLeftDb),
                hearingRightDb = floatList("hearingRightDb", defaults.hearingRightDb),
                compressorEnabled = o.optBoolean("compressorEnabled", defaults.compressorEnabled),
                compressorMode = o.optInt("compressorMode", defaults.compressorMode),
                compressorRmsDetection = o.optBoolean("compressorRmsDetection", defaults.compressorRmsDetection),
                compThresholdDb = o.optDouble("compThresholdDb", defaults.compThresholdDb.toDouble()).toFloat(),
                compRatio = o.optDouble("compRatio", defaults.compRatio.toDouble()).toFloat(),
                compAttackMs = o.optDouble("compAttackMs", defaults.compAttackMs.toDouble()).toFloat(),
                compReleaseMs = o.optDouble("compReleaseMs", defaults.compReleaseMs.toDouble()).toFloat(),
                compKneeDb = o.optDouble("compKneeDb", defaults.compKneeDb.toDouble()).toFloat(),
                compMakeupDb = o.optDouble("compMakeupDb", defaults.compMakeupDb.toDouble()).toFloat(),
                limiterEnabled = o.optBoolean("limiterEnabled", defaults.limiterEnabled),
                limiterCeilingDb = o.optDouble("limiterCeilingDb", defaults.limiterCeilingDb.toDouble()).toFloat(),
                limiterReleaseMs = o.optDouble("limiterReleaseMs", defaults.limiterReleaseMs.toDouble()).toFloat(),
                limiterSoftClip = o.optBoolean("limiterSoftClip", defaults.limiterSoftClip)
            )
        } catch (_: Exception) {
            com.mxclone.player.audio.DspEngineState()
        }
    }

    fun saveDspEngineState(context: Context, s: com.mxclone.player.audio.DspEngineState) {
        val o = JSONObject()
        o.put("globalBypass", s.globalBypass)
        o.put("profileId", s.profileId)
        o.put("masterInputGainDb", s.masterInputGainDb.toDouble())
        o.put("masterOutputGainDb", s.masterOutputGainDb.toDouble())
        o.put("volumeBoostPercent", s.volumeBoostPercent)
        o.put("moduleOrder", JSONArray(s.moduleOrder))
        o.put("adaptiveEnabled", s.adaptiveEnabled)
        o.put("adaptiveStrength", s.adaptiveStrength.toDouble())
        o.put("eqEnabled", s.eqEnabled)
        o.put("eqFreqsHz", JSONArray(s.eqFreqsHz.map { it.toDouble() }))
        o.put("eqGainsDb", JSONArray(s.eqGainsDb.map { it.toDouble() }))
        o.put("eqQ", JSONArray(s.eqQ.map { it.toDouble() }))
        o.put("eqShapes", JSONArray(s.eqShapes))
        o.put("eqHpfEnabled", s.eqHpfEnabled)
        o.put("eqHpfFreqHz", s.eqHpfFreqHz.toDouble())
        o.put("eqLpfEnabled", s.eqLpfEnabled)
        o.put("eqLpfFreqHz", s.eqLpfFreqHz.toDouble())
        o.put("bassEnabled", s.bassEnabled)
        o.put("bassMode", s.bassMode)
        o.put("bassIntensity", s.bassIntensity.toDouble())
        o.put("bassFrequencyHz", s.bassFrequencyHz.toDouble())
        o.put("bassHarmonics", s.bassHarmonics.toDouble())
        o.put("bassSaturation", s.bassSaturation.toDouble())
        o.put("bassBlend", s.bassBlend.toDouble())
        o.put("bassOutputGainDb", s.bassOutputGainDb.toDouble())
        o.put("subBassLevel", s.subBassLevel.toDouble())
        o.put("tubeEnabled", s.tubeEnabled)
        o.put("tubeMode", s.tubeMode)
        o.put("tubeDrive", s.tubeDrive.toDouble())
        o.put("tubeBias", s.tubeBias.toDouble())
        o.put("tubeHarmonicBlend", s.tubeHarmonicBlend.toDouble())
        o.put("tubeInputGainDb", s.tubeInputGainDb.toDouble())
        o.put("tubeOutputGainDb", s.tubeOutputGainDb.toDouble())
        o.put("spatialEnabled", s.spatialEnabled)
        o.put("spatialMode", s.spatialMode)
        o.put("outputTarget", s.outputTarget)
        o.put("stereoWidth", s.stereoWidth.toDouble())
        o.put("centerImage", s.centerImage.toDouble())
        o.put("sideGain", s.sideGain.toDouble())
        o.put("phaseDecorrelation", s.phaseDecorrelation.toDouble())
        o.put("spatialIntensity", s.spatialIntensity.toDouble())
        o.put("heightAir", s.heightAir.toDouble())
        o.put("dialogClarity", s.dialogClarity.toDouble())
        o.put("theaterSubSeparation", s.theaterSubSeparation.toDouble())
        o.put("instrumentClarity", s.instrumentClarity.toDouble())
        o.put("reverbEnabled", s.reverbEnabled)
        o.put("reverbPreset", s.reverbPreset)
        o.put("reverbRoomSize", s.reverbRoomSize.toDouble())
        o.put("reverbDecaySec", s.reverbDecaySec.toDouble())
        o.put("reverbDamping", s.reverbDamping.toDouble())
        o.put("reverbPreDelayMs", s.reverbPreDelayMs.toDouble())
        o.put("reverbWetLevel", s.reverbWetLevel.toDouble())
        o.put("reverbDryLevel", s.reverbDryLevel.toDouble())
        o.put("reverbWidth", s.reverbWidth.toDouble())
        o.put("hearingEnabled", s.hearingEnabled)
        o.put("hearingLeftDb", JSONArray(s.hearingLeftDb.map { it.toDouble() }))
        o.put("hearingRightDb", JSONArray(s.hearingRightDb.map { it.toDouble() }))
        o.put("compressorEnabled", s.compressorEnabled)
        o.put("compressorMode", s.compressorMode)
        o.put("compressorRmsDetection", s.compressorRmsDetection)
        o.put("compThresholdDb", s.compThresholdDb.toDouble())
        o.put("compRatio", s.compRatio.toDouble())
        o.put("compAttackMs", s.compAttackMs.toDouble())
        o.put("compReleaseMs", s.compReleaseMs.toDouble())
        o.put("compKneeDb", s.compKneeDb.toDouble())
        o.put("compMakeupDb", s.compMakeupDb.toDouble())
        o.put("limiterEnabled", s.limiterEnabled)
        o.put("limiterCeilingDb", s.limiterCeilingDb.toDouble())
        o.put("limiterReleaseMs", s.limiterReleaseMs.toDouble())
        o.put("limiterSoftClip", s.limiterSoftClip)
        prefs(context).edit().putString(KEY_DSP_ENGINE_STATE, o.toString()).apply()
    }

    fun getLiveTvPlaylistUrl(context: Context): String =
        prefs(context).getString(KEY_LIVE_TV_PLAYLIST_URL, "") ?: ""

    fun setLiveTvPlaylistUrl(context: Context, url: String) {
        prefs(context).edit().putString(KEY_LIVE_TV_PLAYLIST_URL, url.trim()).apply()
    }

    fun getLiveTvQualityFilter(context: Context): String =
        prefs(context).getString(KEY_LIVE_TV_QUALITY_FILTER, "all") ?: "all"

    fun setLiveTvQualityFilter(context: Context, filter: String) {
        val safe = if (filter in setOf("all", "fhd", "hd")) filter else "all"
        prefs(context).edit().putString(KEY_LIVE_TV_QUALITY_FILTER, safe).apply()
    }

    fun getLiveTvFavorites(context: Context): Set<String> =
        HashSet(prefs(context).getStringSet(KEY_LIVE_TV_FAVORITES, emptySet()) ?: emptySet())

    fun isLiveTvFavorite(context: Context, channelId: String): Boolean {
        val current = prefs(context).getStringSet(KEY_LIVE_TV_FAVORITES, emptySet()) ?: emptySet()
        return current.contains(channelId)
    }

    fun toggleLiveTvFavorite(context: Context, channelId: String): Boolean {
        val current = HashSet(prefs(context).getStringSet(KEY_LIVE_TV_FAVORITES, emptySet()) ?: emptySet())
        val added = if (current.contains(channelId)) {
            current.remove(channelId)
            false
        } else {
            current.add(channelId)
            true
        }
        prefs(context).edit().putStringSet(KEY_LIVE_TV_FAVORITES, current).apply()
        return added
    }

    fun getLiveTvRecents(context: Context): List<String> {
        val raw = prefs(context).getString(KEY_LIVE_TV_RECENTS, "[]") ?: "[]"
        return try {
            val arr = JSONArray(raw)
            val list = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val id = arr.optString(i, "")
                if (id.isNotBlank()) list.add(id)
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun recordLiveTvRecent(context: Context, channelId: String) {
        if (channelId.isBlank()) return
        val updated = (listOf(channelId) + getLiveTvRecents(context).filter { it != channelId }).take(20)
        val arr = JSONArray()
        updated.forEach { arr.put(it) }
        prefs(context).edit().putString(KEY_LIVE_TV_RECENTS, arr.toString()).apply()
    }

    fun getLiveTvViewMode(context: Context): String =
        prefs(context).getString(KEY_LIVE_TV_VIEW_MODE, "ott") ?: "ott"

    fun setLiveTvViewMode(context: Context, mode: String) {
        val safe = if (mode == "grid") "grid" else "ott"
        prefs(context).edit().putString(KEY_LIVE_TV_VIEW_MODE, safe).apply()
    }

    fun getLiveTvLastSyncedAt(context: Context): Long =
        prefs(context).getLong(KEY_LIVE_TV_LAST_SYNCED, 0L)

    fun setLiveTvLastSyncedAt(context: Context, timestampMs: Long) {
        prefs(context).edit().putLong(KEY_LIVE_TV_LAST_SYNCED, timestampMs).apply()
    }

    fun isCloudflareVpnEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_CLOUDFLARE_VPN_ENABLED, true)

    fun setCloudflareVpnEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_CLOUDFLARE_VPN_ENABLED, enabled).apply()
    }

    fun getCloudflareWarpProfileJson(context: Context): String? =
        prefs(context).getString(KEY_CLOUDFLARE_WARP_PROFILE_JSON, null)

    fun setCloudflareWarpProfileJson(context: Context, json: String?) {
        prefs(context).edit().putString(KEY_CLOUDFLARE_WARP_PROFILE_JSON, json).apply()
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
