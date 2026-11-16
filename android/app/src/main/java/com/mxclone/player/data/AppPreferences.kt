package com.mxclone.player.data

import android.content.Context

object AppPreferences {
    private const val PREFS_NAME = "mx_clone_prefs"
    private const val KEY_APP_LANGUAGE = "app_language"
    private const val KEY_DECODER_MODE = "decoder_mode"
    private const val KEY_BUFFER_PROFILE = "buffer_profile"
    private const val KEY_AUTO_SCAN = "auto_scan_storage"
    private const val KEY_SEEK_SECONDS = "seek_seconds"
    private const val KEY_RESUME_PLAYBACK = "resume_playback"
    private const val KEY_AUDIO_LANGUAGE = "preferred_audio_lang"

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

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}
