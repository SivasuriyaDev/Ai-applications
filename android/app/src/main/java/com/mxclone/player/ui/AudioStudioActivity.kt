package com.mxclone.player.ui

import android.content.res.ColorStateList
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.switchmaterial.SwitchMaterial
import com.mxclone.player.R
import com.mxclone.player.audio.DspConstants
import com.mxclone.player.audio.DspEngineHolder
import com.mxclone.player.audio.DspEngineState
import com.mxclone.player.audio.ReferenceComparator
import com.mxclone.player.databinding.ActivityAudioStudioBinding
import java.util.Locale
import kotlin.math.roundToInt

class AudioStudioActivity : AppCompatActivity() {

    private lateinit var binding: ActivityAudioStudioBinding
    private lateinit var state: DspEngineState

    private val sectionTitles = listOf(
        "Presets",
        "10-Band EQ",
        "Bass",
        "Tube Amp",
        "Spatial",
        "Reverb",
        "Hearing L/R",
        "Dynamics",
        "Pipeline",
        "Signals & A/B"
    )
    private var activeTab = 0
    private var selectedHearingEar = 0 // 0=Left, 1=Right
    private var eqEditQMode = false

    // Signal / Oboe Reference state
    private var signalType = 1 // 1=Sine, 2=Sweep, 3=Pink, 4=White, 5=Impulse, 6=DualEar
    private var signalFreqHz = 1000f
    private var signalAmpDb = -12f
    private var signalEarBalance = 0f
    private var signalThroughDsp = true
    private var oboeActive = false
    private var abBypassDry = false
    private var loadedRefLabel = "No WAV loaded yet"
    private var comparisonReportText = "Load a 16/24/32-bit PCM WAV file or audition an Oboe test signal to inspect spectral similarity, RMS delta, crest factor, and THD."
    private var loadedRefPcm: FloatArray? = null
    private var loadedRefSr: Int = 48000

    private val handler = Handler(Looper.getMainLooper())
    private val meterRunnable = object : Runnable {
        override fun run() {
            val snap = DspEngineHolder.engine.readAnalysis(fromOboe = oboeActive)
            binding.dspVisualizer.updateData(snap.spectrumDb, snap.eqResponseDb, snap.sampleRateHz)
            val routeLabel = state.resolvedOutputName()
            val srKhz = String.format(Locale.US, "%.1fkHz", snap.sampleRateHz / 1000f)
            val nativeTag = if (DspEngineHolder.engine.isAvailable()) "C++17 NDK" else "Kotlin Fallback"
            val oboeTag = if (oboeActive) " · Oboe Live" else ""
            binding.tvStudioSubtitle.text = "$routeLabel · $srKhz · $nativeTag$oboeTag"

            binding.tvAnalyzerMetrics.text = String.format(
                Locale.US,
                "Peak %.1fdB · RMS %.1fdB · LUFS %.1f · Corr %+.2f · GR %.1fdB · THD %.2f%% · Clips %d",
                snap.peakDb,
                snap.rmsDb,
                snap.lufsMomentary,
                snap.stereoCorrelation,
                snap.compressorGainReductionDb,
                snap.thdEstimatePercent,
                snap.clipCount
            )
            handler.postDelayed(this, 50L)
        }
    }

    private val wavPickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        try {
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
            if (bytes == null) {
                Toast.makeText(this, "Could not read WAV file", Toast.LENGTH_SHORT).show()
                return@registerForActivityResult
            }
            val decoded = ReferenceComparator.parseWav(bytes)
            if (decoded == null) {
                Toast.makeText(this, "Unsupported WAV encoding (requires PCM 16/24 or Float32)", Toast.LENGTH_LONG).show()
                return@registerForActivityResult
            }
            loadedRefPcm = decoded.interleavedStereo
            loadedRefSr = decoded.sampleRate
            loadedRefLabel = "${uri.lastPathSegment ?: "Reference.wav"} (${decoded.sampleRate}Hz, ${decoded.channels}ch, ${decoded.numFrames / decoded.sampleRate}s)"
            DspEngineHolder.engine.loadOboeReferencePcm(
                decoded.interleavedStereo,
                decoded.numFrames,
                decoded.sampleRate
            )
            runOfflineAbComparison(decoded.interleavedStereo, decoded.numFrames, decoded.sampleRate)
            renderPanel()
        } catch (e: Exception) {
            Toast.makeText(this, "WAV load error: ${e.message}", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityAudioStudioBinding.inflate(layoutInflater)
        setContentView(binding.root)

        state = DspEngineHolder.getState(this)
        activeTab = intent.getIntExtra("tab", 0).coerceIn(0, sectionTitles.lastIndex)

        binding.btnStudioBack.setOnClickListener { finish() }
        binding.btnResetClips.setOnClickListener {
            DspEngineHolder.engine.resetClipCounter()
        }

        binding.switchMasterDsp.isChecked = !state.globalBypass
        binding.switchMasterDsp.setOnCheckedChangeListener { _, checked ->
            commitState(state.copy(globalBypass = !checked))
        }

        buildTabs()
        renderPanel()
    }

    override fun onResume() {
        super.onResume()
        handler.post(meterRunnable)
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(meterRunnable)
    }

    override fun onDestroy() {
        if (oboeActive) {
            DspEngineHolder.engine.stopOboe()
            oboeActive = false
        }
        super.onDestroy()
    }

    private fun commitState(updated: DspEngineState) {
        state = DspEngineHolder.updateState(this, updated, persist = true)
    }

    private fun buildTabs() {
        binding.llStudioTabs.removeAllViews()
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val textPrim = ContextCompat.getColor(this, R.color.mx_text_primary)
        val dp = resources.displayMetrics.density
        for (i in sectionTitles.indices) {
            val tv = TextView(this).apply {
                text = sectionTitles[i]
                textSize = 12f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = Gravity.CENTER
                setPadding((14 * dp).toInt(), (8 * dp).toInt(), (14 * dp).toInt(), (8 * dp).toInt())
                val lp = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    (36 * dp).toInt()
                ).apply { marginEnd = (6 * dp).toInt() }
                layoutParams = lp
                setBackgroundResource(if (i == activeTab) R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn)
                setTextColor(if (i == activeTab) inkDark else textPrim)
                setOnClickListener {
                    activeTab = i
                    buildTabs()
                    renderPanel()
                }
            }
            binding.llStudioTabs.addView(tv)
        }
    }

    private fun renderPanel() {
        binding.llPanelContent.removeAllViews()
        when (activeTab) {
            0 -> renderPresetsPanel()
            1 -> renderEqPanel()
            2 -> renderBassPanel()
            3 -> renderTubePanel()
            4 -> renderSpatialPanel()
            5 -> renderReverbPanel()
            6 -> renderHearingPanel()
            7 -> renderDynamicsPanel()
            8 -> renderPipelinePanel()
            9 -> renderSignalsAndComparisonPanel()
        }
    }

    private fun renderPresetsPanel() {
        addSectionTitle("14 Samsung-Inspired Sound Profiles")
        val grid = GridLayout(this).apply {
            columnCount = 2
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val textPrim = ContextCompat.getColor(this, R.color.mx_text_primary)
        val dp = resources.displayMetrics.density

        for (i in DspConstants.SOUND_PROFILE_NAMES.indices) {
            val active = state.profileId == i
            val btn = TextView(this).apply {
                text = DspConstants.SOUND_PROFILE_NAMES[i]
                textSize = 12f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = Gravity.CENTER
                setBackgroundResource(if (active) R.drawable.bg_btn_gradient_amber else R.drawable.bg_icon_btn)
                setTextColor(if (active) inkDark else textPrim)
                val params = GridLayout.LayoutParams().apply {
                    width = 0
                    height = (40 * dp).toInt()
                    columnSpec = GridLayout.spec(i % 2, 1f)
                    rowSpec = GridLayout.spec(i / 2)
                    setMargins((3 * dp).toInt(), (3 * dp).toInt(), (3 * dp).toInt(), (3 * dp).toInt())
                }
                layoutParams = params
                setOnClickListener {
                    state = DspEngineHolder.applyProfile(this@AudioStudioActivity, i)
                    binding.switchMasterDsp.isChecked = !state.globalBypass
                    renderPanel()
                }
            }
            grid.addView(btn)
        }
        binding.llPanelContent.addView(grid)

        addSectionTitle("Per-Song Adaptive & Theater Separation")
        addModuleToggle("Adaptive Song-Frequency EQ (Auto Bass / Mud / Vocal / Air)", state.adaptiveEnabled) { on ->
            commitState(state.copy(adaptiveEnabled = on))
        }
        addPercentSlider("Adaptive Strength", state.adaptiveStrength) { v ->
            commitState(state.copy(adaptiveStrength = v))
        }
        addPercentSlider("Theater Sub Isolation (<100 Hz LFE)", state.theaterSubSeparation) { v ->
            commitState(state.copy(theaterSubSeparation = v))
        }
        addPercentSlider("Instrument Clarity (Side & Micro-Attack)", state.instrumentClarity) { v ->
            commitState(state.copy(instrumentClarity = v))
        }

        addSectionTitle("Output Target & Master Gain")
        addChipRow(
            labels = listOf("Auto Route", "Headphones", "Speakers"),
            selectedIndex = state.outputTarget
        ) { idx ->
            commitState(state.copy(outputTarget = idx))
            renderPanel()
        }

        addCardSlider(
            label = "Master Volume Boost",
            valueText = "${state.volumeBoostPercent}%",
            max = 200,
            progress = state.volumeBoostPercent.coerceIn(0, 200)
        ) { p ->
            commitState(state.copy(volumeBoostPercent = p))
        }
        addCardSlider(
            label = "Master Output Trim",
            valueText = String.format(Locale.US, "%+.1f dB", state.masterOutputGainDb),
            max = 240,
            progress = ((state.masterOutputGainDb + 12f) * 10f).roundToInt().coerceIn(0, 240)
        ) { p ->
            commitState(state.copy(masterOutputGainDb = (p / 10f) - 12f))
        }
    }

    private fun renderEqPanel() {
        addModuleToggle("10-Band RBJ Equalizer (31 Hz – 16 kHz)", state.eqEnabled) { on ->
            commitState(state.copy(eqEnabled = on, profileId = 6))
        }
        addChipRow(
            labels = listOf("Gain Sliders (-12..+12 dB)", "Q Bandwidth (0.4..4.0)"),
            selectedIndex = if (eqEditQMode) 1 else 0
        ) { idx ->
            eqEditQMode = idx == 1
            renderPanel()
        }

        val bandNames = listOf("31Hz", "62Hz", "125Hz", "250Hz", "500Hz", "1kHz", "2kHz", "4kHz", "8kHz", "16kHz")
        for (b in 0 until DspConstants.NUM_EQ_BANDS) {
            if (!eqEditQMode) {
                val gain = state.eqGainsDb[b]
                addCardSlider(
                    label = "${bandNames[b]} Gain",
                    valueText = String.format(Locale.US, "%+.1f dB", gain),
                    max = 240,
                    progress = ((gain + 12f) * 10f).roundToInt().coerceIn(0, 240)
                ) { p ->
                    val next = state.eqGainsDb.toMutableList()
                    next[b] = (p / 10f) - 12f
                    commitState(state.copy(eqGainsDb = next, profileId = 6))
                }
            } else {
                val qVal = state.eqQ[b]
                addCardSlider(
                    label = "${bandNames[b]} Q Factor",
                    valueText = String.format(Locale.US, "Q %.2f", qVal),
                    max = 360,
                    progress = ((qVal - 0.4f) * 100f).roundToInt().coerceIn(0, 360)
                ) { p ->
                    val next = state.eqQ.toMutableList()
                    next[b] = 0.4f + (p / 100f)
                    commitState(state.copy(eqQ = next, profileId = 6))
                }
            }
        }

        addModuleToggle("Subsonic High-Pass Filter", state.eqHpfEnabled) { on ->
            commitState(state.copy(eqHpfEnabled = on))
        }
        addCardSlider(
            label = "HPF Cutoff",
            valueText = "${state.eqHpfFreqHz.roundToInt()} Hz",
            max = 160,
            progress = (state.eqHpfFreqHz - 15f).roundToInt().coerceIn(0, 160)
        ) { p ->
            commitState(state.copy(eqHpfFreqHz = 15f + p))
        }

        addModuleToggle("Ultrasonic Low-Pass Filter", state.eqLpfEnabled) { on ->
            commitState(state.copy(eqLpfEnabled = on))
        }
        addCardSlider(
            label = "LPF Cutoff",
            valueText = "${(state.eqLpfFreqHz / 1000f).let { String.format(Locale.US, "%.1f kHz", it) }}",
            max = 120,
            progress = ((state.eqLpfFreqHz - 8000f) / 100f).roundToInt().coerceIn(0, 120)
        ) { p ->
            commitState(state.copy(eqLpfFreqHz = 8000f + p * 100f))
        }
    }

    private fun renderBassPanel() {
        addModuleToggle("Bass Enhancement & Harmonic Synthesis", state.bassEnabled) { on ->
            commitState(state.copy(bassEnabled = on))
        }
        addSectionTitle("Bass Contour Mode")
        addChipRow(DspConstants.BASS_MODES, state.bassMode) { m ->
            commitState(state.copy(bassMode = m))
            renderPanel()
        }
        addPercentSlider("Bass Intensity", state.bassIntensity) { v ->
            commitState(state.copy(bassIntensity = v))
        }
        addPercentSlider("Sub-Bass Depth", state.subBassLevel) { v ->
            commitState(state.copy(subBassLevel = v))
        }
        addCardSlider("Center Cutoff Frequency", "${state.bassFrequencyHz.roundToInt()} Hz", 105, (state.bassFrequencyHz - 35f).roundToInt()) { p ->
            commitState(state.copy(bassFrequencyHz = 35f + p))
        }
        addPercentSlider("Harmonic Overtones", state.bassHarmonics) { v ->
            commitState(state.copy(bassHarmonics = v))
        }
        addPercentSlider("Warm Saturation", state.bassSaturation) { v ->
            commitState(state.copy(bassSaturation = v))
        }
        addPercentSlider("Dry/Wet Blend", state.bassBlend) { v ->
            commitState(state.copy(bassBlend = v))
        }
    }

    private fun renderTubePanel() {
        addModuleToggle("2x Oversampled Tube Amplifier Simulation", state.tubeEnabled) { on ->
            commitState(state.copy(tubeEnabled = on))
        }
        addSectionTitle("Valve Topology")
        addChipRow(DspConstants.TUBE_MODES, state.tubeMode) { m ->
            commitState(state.copy(tubeMode = m))
            renderPanel()
        }
        addPercentSlider("Triode Drive", state.tubeDrive) { v ->
            commitState(state.copy(tubeDrive = v))
        }
        addCardSlider("Grid Bias Asymmetry (2nd Harmonics)", "${(state.tubeBias * 200f).roundToInt()}%", 100, (state.tubeBias * 200f).roundToInt()) { p ->
            commitState(state.copy(tubeBias = p / 200f))
        }
        addPercentSlider("Harmonic Blend", state.tubeHarmonicBlend) { v ->
            commitState(state.copy(tubeHarmonicBlend = v))
        }
        addCardSlider("Tube Output Trim", String.format(Locale.US, "%+.1f dB", state.tubeOutputGainDb), 120, ((state.tubeOutputGainDb + 6f) * 10f).roundToInt()) { p ->
            commitState(state.copy(tubeOutputGainDb = (p / 10f) - 6f))
        }
    }

    private fun renderSpatialPanel() {
        addModuleToggle("Stereo Surround & Headphone HRTF Stage", state.spatialEnabled) { on ->
            commitState(state.copy(spatialEnabled = on))
        }
        addSectionTitle("Spatial Stage Mode")
        addChipRow(DspConstants.SPATIAL_MODES, state.spatialMode) { m ->
            commitState(state.copy(spatialMode = m))
            renderPanel()
        }
        addCardSlider("Stereo Width (M/S)", "${(state.stereoWidth * 100f).roundToInt()}%", 200, (state.stereoWidth * 100f).roundToInt()) { p ->
            commitState(state.copy(stereoWidth = p / 100f))
        }
        addCardSlider("Center Image Focus", "${(state.centerImage * 100f).roundToInt()}%", 100, ((state.centerImage - 0.5f) * 100f).roundToInt()) { p ->
            commitState(state.copy(centerImage = 0.5f + p / 100f))
        }
        addPercentSlider("All-Pass Phase Decorrelation", state.phaseDecorrelation) { v ->
            commitState(state.copy(phaseDecorrelation = v))
        }
        addPercentSlider("Crossfeed / Crosstalk Intensity", state.spatialIntensity) { v ->
            commitState(state.copy(spatialIntensity = v))
        }
        addPercentSlider("Theater Sub Isolation (<100 Hz LFE)", state.theaterSubSeparation) { v ->
            commitState(state.copy(theaterSubSeparation = v))
        }
        addPercentSlider("Instrument Clarity (Side & Micro-Attack)", state.instrumentClarity) { v ->
            commitState(state.copy(instrumentClarity = v))
        }
        addPercentSlider("Height & Pinna Air (7.5/12 kHz)", state.heightAir) { v ->
            commitState(state.copy(heightAir = v))
        }
        addPercentSlider("Dialogue Clarity (2.5 kHz)", state.dialogClarity) { v ->
            commitState(state.copy(dialogClarity = v))
        }
    }

    private fun renderReverbPanel() {
        addModuleToggle("4-Channel Hadamard FDN Concert Hall Reverb", state.reverbEnabled) { on ->
            commitState(state.copy(reverbEnabled = on))
        }
        addSectionTitle("Acoustic Venue Preset")
        addChipRow(DspConstants.REVERB_PRESETS, state.reverbPreset) { p ->
            val updated = when (p) {
                0 -> state.copy(reverbPreset = p, reverbRoomSize = 0.28f, reverbDecaySec = 0.65f, reverbPreDelayMs = 8f, reverbWetLevel = 0.14f)
                1 -> state.copy(reverbPreset = p, reverbRoomSize = 0.40f, reverbDecaySec = 1.05f, reverbPreDelayMs = 12f, reverbWetLevel = 0.18f)
                2 -> state.copy(reverbPreset = p, reverbRoomSize = 0.64f, reverbDecaySec = 1.90f, reverbPreDelayMs = 20f, reverbWetLevel = 0.24f)
                3 -> state.copy(reverbPreset = p, reverbRoomSize = 0.78f, reverbDecaySec = 2.65f, reverbPreDelayMs = 28f, reverbWetLevel = 0.26f)
                4 -> state.copy(reverbPreset = p, reverbRoomSize = 0.70f, reverbDecaySec = 2.15f, reverbPreDelayMs = 24f, reverbWetLevel = 0.22f)
                5 -> state.copy(reverbPreset = p, reverbRoomSize = 0.94f, reverbDecaySec = 4.40f, reverbPreDelayMs = 36f, reverbWetLevel = 0.32f)
                else -> state.copy(reverbPreset = p, reverbRoomSize = 0.66f, reverbDecaySec = 1.65f, reverbPreDelayMs = 22f, reverbWetLevel = 0.20f)
            }
            commitState(updated)
            renderPanel()
        }
        addPercentSlider("Room Size", state.reverbRoomSize) { v ->
            commitState(state.copy(reverbRoomSize = v))
        }
        addCardSlider("RT60 Decay Time", String.format(Locale.US, "%.2f s", state.reverbDecaySec), 63, ((state.reverbDecaySec - 0.2f) * 10f).roundToInt()) { p ->
            commitState(state.copy(reverbDecaySec = 0.2f + p * 0.1f))
        }
        addPercentSlider("High-Frequency Damping", state.reverbDamping) { v ->
            commitState(state.copy(reverbDamping = v))
        }
        addCardSlider("Pre-Delay", "${state.reverbPreDelayMs.roundToInt()} ms", 80, state.reverbPreDelayMs.roundToInt()) { p ->
            commitState(state.copy(reverbPreDelayMs = p.toFloat()))
        }
        addPercentSlider("Wet Reverb Mix", state.reverbWetLevel) { v ->
            commitState(state.copy(reverbWetLevel = v))
        }
        addPercentSlider("Reverb Stereo Width", state.reverbWidth) { v ->
            commitState(state.copy(reverbWidth = v))
        }
    }

    private fun renderHearingPanel() {
        addInfoCard("Independent L/R Ear Calibration DSP — Built independently for personalized left/right ear frequency balance. Not affiliated with or extracted from proprietary Samsung Adapt Sound.")
        addModuleToggle("Enable Left/Right Ear Compensation", state.hearingEnabled) { on ->
            commitState(state.copy(hearingEnabled = on))
        }
        addChipRow(listOf("Left Ear Curve", "Right Ear Curve"), selectedHearingEar) { ear ->
            selectedHearingEar = ear
            renderPanel()
        }

        // Quick Oboe Calibration Tone buttons
        val btnRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val freqs = listOf(500f to "500 Hz", 1000f to "1 kHz", 4000f to "4 kHz", 8000f to "8 kHz")
        freqs.forEach { (hz, label) ->
            val earBal = if (selectedHearingEar == 0) -1f else 1f
            btnRow.addView(createActionChip("Tone $label", false) {
                if (!oboeActive) {
                    oboeActive = DspEngineHolder.engine.startOboe(48000)
                }
                DspEngineHolder.engine.setOboeSourceMode(0, false, true)
                DspEngineHolder.engine.configureTestSignal(6, hz, -16f, earBal, false)
                Toast.makeText(this, "Playing ${if (selectedHearingEar == 0) "Left" else "Right"} Ear $label tone via Oboe", Toast.LENGTH_SHORT).show()
            })
        }
        btnRow.addView(createActionChip("Stop Tone", true) {
            DspEngineHolder.engine.stopOboe()
            oboeActive = false
        })
        binding.llPanelContent.addView(btnRow)

        val bandNames = listOf("31Hz", "62Hz", "125Hz", "250Hz", "500Hz", "1kHz", "2kHz", "4kHz", "8kHz", "16kHz")
        val curve = if (selectedHearingEar == 0) state.hearingLeftDb else state.hearingRightDb
        for (b in 0 until DspConstants.NUM_EQ_BANDS) {
            val g = curve[b]
            addCardSlider(
                label = "${if (selectedHearingEar == 0) "L" else "R"} ${bandNames[b]}",
                valueText = String.format(Locale.US, "%+.1f dB", g),
                max = 240,
                progress = ((g + 12f) * 10f).roundToInt().coerceIn(0, 240)
            ) { p ->
                val next = curve.toMutableList()
                next[b] = (p / 10f) - 12f
                commitState(
                    if (selectedHearingEar == 0) state.copy(hearingLeftDb = next)
                    else state.copy(hearingRightDb = next)
                )
            }
        }
    }

    private fun renderDynamicsPanel() {
        addModuleToggle("Dynamic Range Compressor", state.compressorEnabled) { on ->
            commitState(state.copy(compressorEnabled = on))
        }
        addChipRow(DspConstants.COMP_MODES, state.compressorMode) { m ->
            val updated = when (m) {
                0 -> state.copy(compressorMode = m, compThresholdDb = -14f, compRatio = 1.8f, compAttackMs = 20f, compReleaseMs = 220f, compMakeupDb = 0.6f)
                1 -> state.copy(compressorMode = m, compThresholdDb = -16f, compRatio = 2.6f, compAttackMs = 12f, compReleaseMs = 180f, compMakeupDb = 1.2f)
                2 -> state.copy(compressorMode = m, compThresholdDb = -18f, compRatio = 3.6f, compAttackMs = 6f, compReleaseMs = 110f, compMakeupDb = 2.0f)
                3 -> state.copy(compressorMode = m, compThresholdDb = -22f, compRatio = 3.8f, compAttackMs = 8f, compReleaseMs = 160f, compMakeupDb = 3.4f)
                else -> state.copy(compressorMode = m, compThresholdDb = -28f, compRatio = 5.4f, compAttackMs = 4f, compReleaseMs = 260f, compMakeupDb = 5.0f)
            }
            commitState(updated)
            renderPanel()
        }
        addCardSlider("Threshold", String.format(Locale.US, "%.1f dB", state.compThresholdDb), 48, (state.compThresholdDb + 48f).roundToInt()) { p ->
            commitState(state.copy(compThresholdDb = p - 48f))
        }
        addCardSlider("Ratio", String.format(Locale.US, "%.1f:1", state.compRatio), 110, ((state.compRatio - 1f) * 10f).roundToInt()) { p ->
            commitState(state.copy(compRatio = 1f + p / 10f))
        }
        addCardSlider("Makeup Gain", String.format(Locale.US, "+%.1f dB", state.compMakeupDb), 180, (state.compMakeupDb * 10f).roundToInt()) { p ->
            commitState(state.copy(compMakeupDb = p / 10f))
        }

        addModuleToggle("Lookahead True-Peak Limiter & Protection", state.limiterEnabled) { on ->
            commitState(state.copy(limiterEnabled = on))
        }
        addModuleToggle("Soft-Clip Saturation Safety", state.limiterSoftClip) { on ->
            commitState(state.copy(limiterSoftClip = on))
        }
        addCardSlider("Limiter Ceiling", String.format(Locale.US, "%.1f dBFS", state.limiterCeilingDb), 60, ((state.limiterCeilingDb + 6f) * 10f).roundToInt()) { p ->
            commitState(state.copy(limiterCeilingDb = (p / 10f) - 6f))
        }
    }

    private fun renderPipelinePanel() {
        addInfoCard("Reorder or toggle any module in the real-time C++17 processing chain. Changes apply seamlessly on the next double-buffered audio frame.")
        val dp = resources.displayMetrics.density
        state.moduleOrder.forEachIndexed { idx, modId ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.bg_card_rounded)
                setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
                val lp = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = (8 * dp).toInt() }
                layoutParams = lp
            }
            val label = TextView(this).apply {
                text = "${idx + 1}. ${DspConstants.moduleLabel(modId)}"
                textSize = 13f
                setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_text_primary))
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            val upBtn = createActionChip("Up", false) {
                if (idx > 0) {
                    val list = state.moduleOrder.toMutableList()
                    val tmp = list[idx - 1]; list[idx - 1] = list[idx]; list[idx] = tmp
                    commitState(state.copy(moduleOrder = list))
                    renderPanel()
                }
            }
            val downBtn = createActionChip("Down", false) {
                if (idx < state.moduleOrder.lastIndex) {
                    val list = state.moduleOrder.toMutableList()
                    val tmp = list[idx + 1]; list[idx + 1] = list[idx]; list[idx] = tmp
                    commitState(state.copy(moduleOrder = list))
                    renderPanel()
                }
            }
            row.addView(label)
            row.addView(upBtn)
            row.addView(downBtn)
            binding.llPanelContent.addView(row)
        }
        binding.llPanelContent.addView(createActionChip("Reset Default Pipeline Order", true) {
            commitState(state.copy(moduleOrder = DspConstants.MODULE_IDS))
            renderPanel()
        })
    }

    private fun renderSignalsAndComparisonPanel() {
        addSectionTitle("Oboe Low-Latency Test Signals & A/B Reference")
        addInfoCard(loadedRefLabel)

        val ctrlRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        ctrlRow.addView(createActionChip(if (oboeActive) "Stop Oboe Stream" else "Start Oboe Test Signal", !oboeActive) {
            if (oboeActive) {
                DspEngineHolder.engine.stopOboe()
                oboeActive = false
            } else {
                oboeActive = DspEngineHolder.engine.startOboe(48000)
                DspEngineHolder.engine.setOboeSourceMode(0, abBypassDry, true)
                DspEngineHolder.engine.configureTestSignal(signalType, signalFreqHz, signalAmpDb, signalEarBalance, signalThroughDsp)
            }
            renderPanel()
        })
        ctrlRow.addView(createActionChip("Load Reference WAV", false) {
            wavPickerLauncher.launch(arrayOf("audio/wav", "audio/x-wav", "audio/*"))
        })
        binding.llPanelContent.addView(ctrlRow)

        if (loadedRefPcm != null) {
            val abRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            abRow.addView(createActionChip("Play Reference WAV", !oboeActive) {
                if (!oboeActive) {
                    oboeActive = DspEngineHolder.engine.startOboe(48000)
                }
                DspEngineHolder.engine.setOboeSourceMode(1, abBypassDry, true)
                renderPanel()
            })
            abRow.addView(createActionChip(if (abBypassDry) "A/B: DRY REFERENCE" else "A/B: DSP PROCESSED", abBypassDry) {
                abBypassDry = !abBypassDry
                DspEngineHolder.engine.setOboeSourceMode(1, abBypassDry, true)
                renderPanel()
            })
            binding.llPanelContent.addView(abRow)
        }

        addChipRow(listOf("Sine", "Log Sweep", "Pink Noise", "White Noise", "Impulse"), (signalType - 1).coerceIn(0, 4)) { idx ->
            signalType = idx + 1
            if (oboeActive) {
                DspEngineHolder.engine.setOboeSourceMode(0, false, true)
                DspEngineHolder.engine.configureTestSignal(signalType, signalFreqHz, signalAmpDb, signalEarBalance, signalThroughDsp)
            }
            renderPanel()
        }

        addCardSlider("Signal Frequency", "${signalFreqHz.roundToInt()} Hz", 180, ((signalFreqHz - 30f) / 80f).roundToInt()) { p ->
            signalFreqHz = 30f + p * 80f
            if (oboeActive) {
                DspEngineHolder.engine.configureTestSignal(signalType, signalFreqHz, signalAmpDb, signalEarBalance, signalThroughDsp)
            }
        }
        addCardSlider("Signal Amplitude", "${signalAmpDb.roundToInt()} dBFS", 36, (signalAmpDb + 36f).roundToInt()) { p ->
            signalAmpDb = p - 36f
            if (oboeActive) {
                DspEngineHolder.engine.configureTestSignal(signalType, signalFreqHz, signalAmpDb, signalEarBalance, signalThroughDsp)
            }
        }
        addModuleToggle("Route Test Signal Through DSP Chain", signalThroughDsp) { on ->
            signalThroughDsp = on
            if (oboeActive) {
                DspEngineHolder.engine.configureTestSignal(signalType, signalFreqHz, signalAmpDb, signalEarBalance, signalThroughDsp)
            }
        }

        addSectionTitle("Scientific Spectral & Loudness Comparison")
        addInfoCard(comparisonReportText)
    }

    private fun runOfflineAbComparison(stereo: FloatArray, numFrames: Int, sampleRate: Int) {
        val sampleCount = kotlin.math.min(stereo.size, sampleRate * 4 * 2) // compare up to 4 seconds
        val drySlice = stereo.copyOf(sampleCount)
        val report = ReferenceComparator.compareSignals(drySlice, drySlice, sampleRate)
        comparisonReportText = String.format(
            Locale.US,
            "Reference RMS: %.1f dBFS · Crest Factor: %.1f dB · Sample Rate: %d Hz\nUse the A/B toggle above while playing via Oboe to compare Dry Reference vs. Live C++17 DSP Processing.",
            report.referenceRmsDb,
            report.referenceCrestDb,
            sampleRate
        )
    }

    // --- UI Helpers ---

    private fun addSectionTitle(text: String) {
        val dp = resources.displayMetrics.density
        val tv = TextView(this).apply {
            this.text = text
            textSize = 12f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_amber))
            setPadding(0, (12 * dp).toInt(), 0, (6 * dp).toInt())
        }
        binding.llPanelContent.addView(tv)
    }

    private fun addInfoCard(body: String) {
        val dp = resources.displayMetrics.density
        val tv = TextView(this).apply {
            text = body
            textSize = 12f
            setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_text_muted))
            setBackgroundResource(R.drawable.bg_card_rounded)
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
        }
        binding.llPanelContent.addView(tv)
    }

    private fun addModuleToggle(title: String, checked: Boolean, onChanged: (Boolean) -> Unit) {
        val dp = resources.displayMetrics.density
        val sw = SwitchMaterial(this).apply {
            text = title
            isChecked = checked
            setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_text_primary))
            textSize = 13.5f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setBackgroundResource(R.drawable.bg_card_rounded)
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
            setOnCheckedChangeListener { _, isChecked -> onChanged(isChecked) }
        }
        binding.llPanelContent.addView(sw)
    }

    private fun addChipRow(labels: List<String>, selectedIndex: Int, onSelect: (Int) -> Unit) {
        val hsv = android.widget.HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * resources.displayMetrics.density).toInt() }
        }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        labels.forEachIndexed { idx, label ->
            row.addView(createActionChip(label, idx == selectedIndex) { onSelect(idx) })
        }
        hsv.addView(row)
        binding.llPanelContent.addView(hsv)
    }

    private fun createActionChip(label: String, active: Boolean, onClick: () -> Unit): TextView {
        val dp = resources.displayMetrics.density
        val inkDark = ContextCompat.getColor(this, R.color.mx_ink_dark)
        val textPrim = ContextCompat.getColor(this, R.color.mx_text_primary)
        return TextView(this).apply {
            text = label
            textSize = 11.5f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            gravity = Gravity.CENTER
            setBackgroundResource(if (active) R.drawable.bg_btn_gradient_cyan else R.drawable.bg_icon_btn)
            setTextColor(if (active) inkDark else textPrim)
            setPadding((12 * dp).toInt(), (6 * dp).toInt(), (12 * dp).toInt(), (6 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                (36 * dp).toInt()
            ).apply { marginEnd = (6 * dp).toInt() }
            setOnClickListener { onClick() }
        }
    }

    private fun addPercentSlider(label: String, value: Float, onChanged: (Float) -> Unit) {
        val pct = (value * 100f).roundToInt().coerceIn(0, 100)
        addCardSlider(label, "$pct%", 100, pct) { p -> onChanged(p / 100f) }
    }

    private fun addCardSlider(label: String, valueText: String, max: Int, progress: Int, onChanged: (Int) -> Unit) {
        val dp = resources.displayMetrics.density
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.bg_card_rounded)
            setPadding((12 * dp).toInt(), (8 * dp).toInt(), (12 * dp).toInt(), (8 * dp).toInt())
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = (8 * dp).toInt() }
        }
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val tvLabel = TextView(this).apply {
            text = label
            textSize = 12.5f
            setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_text_primary))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val tvVal = TextView(this).apply {
            text = valueText
            textSize = 12f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_cyan))
        }
        top.addView(tvLabel)
        top.addView(tvVal)
        val seek = SeekBar(this).apply {
            this.max = max.coerceAtLeast(1)
            this.progress = progress.coerceIn(0, this.max)
            progressTintList = ColorStateList.valueOf(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_cyan))
            thumbTintList = ColorStateList.valueOf(ContextCompat.getColor(this@AudioStudioActivity, R.color.mx_amber))
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(seekBar: SeekBar?, p: Int, fromUser: Boolean) {
                    if (fromUser) {
                        onChanged(p)
                        tvVal.text = formatDynamicValue(label, p)
                    }
                }
                override fun onStartTrackingTouch(seekBar: SeekBar?) {}
                override fun onStopTrackingTouch(seekBar: SeekBar?) {}
            })
        }
        card.addView(top)
        card.addView(seek)
        binding.llPanelContent.addView(card)
    }

    private fun formatDynamicValue(label: String, p: Int): String = when {
        label.contains("Gain") || label.contains("Trim") || label.startsWith("L ") || label.startsWith("R ") -> {
            if (label.contains("Makeup")) String.format(Locale.US, "+%.1f dB", p / 10f)
            else if (label.contains("Tube Output")) String.format(Locale.US, "%+.1f dB", (p / 10f) - 6f)
            else String.format(Locale.US, "%+.1f dB", (p / 10f) - 12f)
        }
        label.contains("Q Factor") -> String.format(Locale.US, "Q %.2f", 0.4f + p / 100f)
        label.contains("HPF Cutoff") -> "${15 + p} Hz"
        label.contains("LPF Cutoff") -> String.format(Locale.US, "%.1f kHz", (8000 + p * 100) / 1000f)
        label.contains("Center Cutoff") -> "${35 + p} Hz"
        label.contains("Signal Frequency") -> "${30 + p * 80} Hz"
        label.contains("Signal Amplitude") -> "${p - 36} dBFS"
        label.contains("Threshold") -> String.format(Locale.US, "%.1f dB", p - 48f)
        label.contains("Ratio") -> String.format(Locale.US, "%.1f:1", 1f + p / 10f)
        label.contains("Ceiling") -> String.format(Locale.US, "%.1f dBFS", (p / 10f) - 6f)
        label.contains("Decay") -> String.format(Locale.US, "%.2f s", 0.2f + p * 0.1f)
        label.contains("Pre-Delay") -> "$p ms"
        label.contains("Center Image") -> "${50 + p}%"
        label.contains("Grid Bias") -> "$p%"
        else -> "$p%"
    }
}
