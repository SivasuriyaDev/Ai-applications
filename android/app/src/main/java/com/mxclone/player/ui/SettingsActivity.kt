package com.mxclone.player.ui

import android.os.Bundle
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.databinding.ActivitySettingsBinding

class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding

    private val appLanguages = listOf(
        "en" to "English",
        "ta" to "தமிழ் (Tamil)",
        "hi" to "हिन्दी (Hindi)",
        "es" to "Español",
        "ja" to "日本語 (Japanese)"
    )

    private val audioLanguages = listOf(
        "ta" to "Tamil (ta)",
        "en" to "English (en)",
        "hi" to "Hindi (hi)",
        "ja" to "Japanese (ja)",
        "es" to "Spanish (es)"
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        AppPreferences.applyTheme(this)
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.btnSettingsBack.setOnClickListener { finish() }

        refreshLabels()

        binding.rowAppTheme.setOnClickListener { showThemePicker() }
        binding.rowAppLanguage.setOnClickListener { showLanguagePicker() }
        binding.rowAudioLanguage.setOnClickListener { showAudioLanguagePicker() }
        binding.rowDecoderMode.setOnClickListener { showDecoderPicker() }
        binding.rowBufferProfile.setOnClickListener { showBufferPicker() }
        binding.rowSeekStep.setOnClickListener { showSeekStepPicker() }
        binding.rowOpenDspStudio.setOnClickListener {
            startActivity(android.content.Intent(this, AudioStudioActivity::class.java))
        }

        binding.switchAutoScan.isChecked = AppPreferences.isAutoScanEnabled(this)
        binding.switchAutoScan.setOnCheckedChangeListener { _, checked ->
            AppPreferences.setAutoScanEnabled(this, checked)
        }

        binding.switchResume.isChecked = AppPreferences.isResumeEnabled(this)
        binding.switchResume.setOnCheckedChangeListener { _, checked ->
            AppPreferences.setResumeEnabled(this, checked)
        }
    }

    private fun refreshLabels() {
        val currentTheme = AppPreferences.getThemeMode(this)
        binding.tvAppThemeValue.text = if (currentTheme == "light") {
            "Light Theme (Studio Daylight)"
        } else {
            "Dark Theme (Obsidian)"
        }

        val currentLang = AppPreferences.getAppLanguage(this)
        binding.tvAppLanguageValue.text =
            appLanguages.firstOrNull { it.first == currentLang }?.second ?: "English"

        val currentAudioLang = AppPreferences.getPreferredAudioLanguage(this)
        binding.tvAudioLanguageValue.text =
            audioLanguages.firstOrNull { it.first == currentAudioLang }?.second ?: currentAudioLang

        val decoder = AppPreferences.getDecoderMode(this)
        binding.tvDecoderValue.text = when (decoder) {
            "HW" -> "HW (Device Hardware Only)"
            "SW" -> "SW (FFmpeg Software Fallback)"
            else -> "HW+ (Hardware Video + FFmpeg All-Audio)"
        }

        val buffer = AppPreferences.getBufferProfile(this)
        binding.tvBufferValue.text = if (buffer == "fast") {
            "Instant Start (Low Latency)"
        } else {
            "Smooth Cinema (Zero-Stutter Prebuffer)"
        }

        binding.tvSeekValue.text = "${AppPreferences.getSeekSeconds(this)} seconds"
    }

    private fun showThemePicker() {
        val labels = arrayOf("Dark Theme (Obsidian)", "Light Theme (Studio Daylight)")
        val checked = if (AppPreferences.getThemeMode(this) == "light") 1 else 0
        AlertDialog.Builder(this)
            .setTitle("Select UI Theme")
            .setSingleChoiceItems(labels, checked) { dialog, which ->
                val mode = if (which == 1) "light" else "dark"
                AppPreferences.setThemeMode(this, mode)
                refreshLabels()
                dialog.dismiss()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun showLanguagePicker() {
        val labels = appLanguages.map { it.second }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Select App Language")
            .setItems(labels) { _, which ->
                val code = appLanguages[which].first
                AppPreferences.setAppLanguage(this, code)
                AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(code))
                refreshLabels()
            }
            .show()
    }

    private fun showAudioLanguagePicker() {
        val labels = audioLanguages.map { it.second }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Preferred Audio Track Language")
            .setItems(labels) { _, which ->
                AppPreferences.setPreferredAudioLanguage(this, audioLanguages[which].first)
                refreshLabels()
            }
            .show()
    }

    private fun showDecoderPicker() {
        val modes = arrayOf("HW+", "HW", "SW")
        AlertDialog.Builder(this)
            .setTitle("Default Decoder Mode")
            .setItems(modes) { _, which ->
                AppPreferences.setDecoderMode(this, modes[which])
                refreshLabels()
            }
            .show()
    }

    private fun showBufferPicker() {
        val options = arrayOf("Smooth Cinema (Zero-Stutter)", "Instant Start (Low Latency)")
        AlertDialog.Builder(this)
            .setTitle("Playback Buffer Profile")
            .setItems(options) { _, which ->
                AppPreferences.setBufferProfile(this, if (which == 1) "fast" else "smooth")
                refreshLabels()
            }
            .show()
    }

    private fun showSeekStepPicker() {
        val steps = intArrayOf(5, 10, 15, 30)
        val labels = steps.map { "$it seconds" }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Double-Tap Seek Interval")
            .setItems(labels) { _, which ->
                AppPreferences.setSeekSeconds(this, steps[which])
                refreshLabels()
            }
            .show()
    }
}
