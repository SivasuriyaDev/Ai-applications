package com.mxclone.player.ui

import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.os.LocaleListCompat
import androidx.core.widget.ImageViewCompat
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.databinding.ActivitySettingsBinding

class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding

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

        // 1-Tap Visual Theme Preview Swatch Cards
        binding.cardThemeDark.setOnClickListener {
            if (AppPreferences.getThemeMode(this) != "dark") {
                AppPreferences.setThemeMode(this, "dark")
                refreshUi()
            }
        }
        binding.cardThemeLight.setOnClickListener {
            if (AppPreferences.getThemeMode(this) != "light") {
                AppPreferences.setThemeMode(this, "light")
                refreshUi()
            }
        }

        // 1-Tap App Interface Language Chips
        val langMap = listOf(
            "en" to binding.chipLangEn,
            "ta" to binding.chipLangTa,
            "hi" to binding.chipLangHi,
            "es" to binding.chipLangEs,
            "ja" to binding.chipLangJa
        )
        for ((code, chip) in langMap) {
            chip.setOnClickListener {
                AppPreferences.setAppLanguage(this, code)
                AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(code))
                refreshUi()
            }
        }

        // 1-Tap Decoder Mode Chips
        binding.chipDecHwPlus.setOnClickListener {
            AppPreferences.setDecoderMode(this, "HW+")
            refreshUi()
        }
        binding.chipDecHw.setOnClickListener {
            AppPreferences.setDecoderMode(this, "HW")
            refreshUi()
        }
        binding.chipDecSw.setOnClickListener {
            AppPreferences.setDecoderMode(this, "SW")
            refreshUi()
        }

        // 1-Tap Buffer Profile Chips
        binding.chipBufSmooth.setOnClickListener {
            AppPreferences.setBufferProfile(this, "smooth")
            refreshUi()
        }
        binding.chipBufFast.setOnClickListener {
            AppPreferences.setBufferProfile(this, "fast")
            refreshUi()
        }

        // 1-Tap Double-Tap Seek Interval Chips
        val seekMap = listOf(
            5 to binding.chipSeek5,
            10 to binding.chipSeek10,
            15 to binding.chipSeek15,
            30 to binding.chipSeek30
        )
        for ((sec, chip) in seekMap) {
            chip.setOnClickListener {
                AppPreferences.setSeekSeconds(this, sec)
                refreshUi()
            }
        }

        binding.rowAudioLanguage.setOnClickListener { showAudioLanguagePicker() }
        binding.rowOpenDspStudio.setOnClickListener {
            startActivity(Intent(this, AudioStudioActivity::class.java))
        }

        binding.switchAutoScan.isChecked = AppPreferences.isAutoScanEnabled(this)
        binding.switchAutoScan.setOnCheckedChangeListener { _, checked ->
            AppPreferences.setAutoScanEnabled(this, checked)
        }

        binding.switchResume.isChecked = AppPreferences.isResumeEnabled(this)
        binding.switchResume.setOnCheckedChangeListener { _, checked ->
            AppPreferences.setResumeEnabled(this, checked)
        }

        refreshUi()
    }

    private fun refreshUi() {
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val primaryText = ContextCompat.getColor(this, R.color.mx_text_primary)
        val mutedText = ContextCompat.getColor(this, R.color.mx_text_muted)

        // Theme Preview Swatch Cards
        val isLight = AppPreferences.getThemeMode(this) == "light"
        binding.cardThemeDark.setBackgroundResource(
            if (!isLight) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.tvThemeDarkTitle.setTextColor(if (!isLight) inkDark else primaryText)
        binding.tvThemeDarkSub.setTextColor(if (!isLight) inkDark else mutedText)
        ImageViewCompat.setImageTintList(
            binding.ivThemeDarkIcon,
            ColorStateList.valueOf(if (!isLight) inkDark else mutedText)
        )

        binding.cardThemeLight.setBackgroundResource(
            if (isLight) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn
        )
        binding.tvThemeLightTitle.setTextColor(if (isLight) inkDark else primaryText)
        binding.tvThemeLightSub.setTextColor(if (isLight) inkDark else mutedText)
        ImageViewCompat.setImageTintList(
            binding.ivThemeLightIcon,
            ColorStateList.valueOf(if (isLight) inkDark else mutedText)
        )

        // Language Chips
        val currentLang = AppPreferences.getAppLanguage(this)
        styleChip(binding.chipLangEn, currentLang == "en", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipLangTa, currentLang == "ta", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipLangHi, currentLang == "hi", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipLangEs, currentLang == "es", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipLangJa, currentLang == "ja", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)

        // Decoder Chips
        val decoder = AppPreferences.getDecoderMode(this)
        styleChip(binding.chipDecHwPlus, decoder == "HW+", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipDecHw, decoder == "HW", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipDecSw, decoder == "SW", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)

        // Buffer Chips
        val buffer = AppPreferences.getBufferProfile(this)
        styleChip(binding.chipBufSmooth, buffer != "fast", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)
        styleChip(binding.chipBufFast, buffer == "fast", R.drawable.bg_btn_gradient_amber, inkDark, primaryText)

        // Seek Chips
        val seekSec = AppPreferences.getSeekSeconds(this)
        styleChip(binding.chipSeek5, seekSec == 5, R.drawable.bg_btn_gradient_cyan, inkDark, primaryText)
        styleChip(binding.chipSeek10, seekSec == 10, R.drawable.bg_btn_gradient_cyan, inkDark, primaryText)
        styleChip(binding.chipSeek15, seekSec == 15, R.drawable.bg_btn_gradient_cyan, inkDark, primaryText)
        styleChip(binding.chipSeek30, seekSec == 30, R.drawable.bg_btn_gradient_cyan, inkDark, primaryText)

        // Preferred Audio Track Language
        val currentAudioLang = AppPreferences.getPreferredAudioLanguage(this)
        binding.tvAudioLanguageValue.text =
            audioLanguages.firstOrNull { it.first == currentAudioLang }?.second ?: currentAudioLang
    }

    private fun styleChip(
        chip: TextView,
        active: Boolean,
        activeBgRes: Int,
        activeText: Int,
        inactiveText: Int
    ) {
        chip.setBackgroundResource(if (active) activeBgRes else R.drawable.bg_icon_btn)
        chip.setTextColor(if (active) activeText else inactiveText)
    }

    private fun showAudioLanguagePicker() {
        val labels = audioLanguages.map { it.second }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Preferred Audio Track Language")
            .setItems(labels) { _, which ->
                AppPreferences.setPreferredAudioLanguage(this, audioLanguages[which].first)
                refreshUi()
            }
            .show()
    }
}
