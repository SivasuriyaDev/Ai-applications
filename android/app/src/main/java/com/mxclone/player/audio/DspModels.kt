package com.mxclone.player.audio

import kotlin.math.abs

object DspConstants {
    const val NUM_EQ_BANDS = 10
    const val NUM_MODULES = 8
    const val SPECTRUM_BINS = 256
    const val FREQ_RESPONSE_POINTS = 64

    val DEFAULT_EQ_FREQS = floatArrayOf(
        31f, 62f, 125f, 250f, 500f, 1000f, 2000f, 4000f, 8000f, 16000f
    )

    val DEFAULT_EQ_Q = floatArrayOf(
        0.72f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 1.15f, 0.72f
    )

    val DEFAULT_EQ_SHAPES = intArrayOf(1, 0, 0, 0, 0, 0, 0, 0, 0, 2) // 1=LowShelf, 0=Peak, 2=HighShelf

    val MODULE_IDS = listOf(0, 1, 2, 3, 4, 5, 6, 7)

    fun moduleLabel(id: Int): String = when (id) {
        0 -> "10-Band EQ"
        1 -> "Bass Enhancement"
        2 -> "Tube Amplifier"
        3 -> "Spatial Surround"
        4 -> "Concert Hall Reverb"
        5 -> "Adaptive Hearing L/R"
        6 -> "Dynamic Compressor"
        7 -> "True-Peak Limiter"
        else -> "Module $id"
    }

    val SOUND_PROFILE_NAMES = listOf(
        "Normal (Flat)",
        "SoundAlive+",
        "Pop",
        "Classic",
        "Jazz",
        "Rock",
        "Custom",
        "Tube Amp Pro",
        "Concert Hall",
        "Bass Boost",
        "Clear Vocal",
        "Treble Boost",
        "Night Mode",
        "Cinema"
    )

    val BASS_MODES = listOf("Natural Bass", "Deep Bass", "Punch Bass", "Warm Bass", "Studio Bass")
    val TUBE_MODES = listOf("Warm Tube", "Vintage Tube", "Clean Tube", "Rich Tube", "Soft Saturation")
    val SPATIAL_MODES = listOf("Natural", "Wide", "Surround", "Cinema", "Immersive")
    val REVERB_PRESETS = listOf(
        "Small Room", "Studio", "Concert Hall", "Large Hall", "Auditorium", "Cathedral", "Cinema Hall"
    )
    val COMP_MODES = listOf("Gentle", "Balanced", "Punchy", "Loudness", "Night Listening")
}

data class DspEngineState(
    val globalBypass: Boolean = false,
    val profileId: Int = 1, // 0..13 (default SoundAlive+)
    val masterInputGainDb: Float = 0f,
    val masterOutputGainDb: Float = 0f,
    val volumeBoostPercent: Int = 100, // 0..200%
    val moduleOrder: List<Int> = DspConstants.MODULE_IDS,

    // Per-Song Adaptive Frequency-Aware Sound Enhancement
    val adaptiveEnabled: Boolean = true,
    val adaptiveStrength: Float = 0.72f,

    // Module 1: 10-band Graphic/Parametric EQ
    val eqEnabled: Boolean = true,
    val eqFreqsHz: List<Float> = DspConstants.DEFAULT_EQ_FREQS.toList(),
    val eqGainsDb: List<Float> = listOf(2.8f, 2.2f, 0.0f, -0.4f, 0.8f, 1.8f, 2.8f, 3.2f, 3.4f, 3.0f),
    val eqQ: List<Float> = DspConstants.DEFAULT_EQ_Q.toList(),
    val eqShapes: List<Int> = DspConstants.DEFAULT_EQ_SHAPES.toList(),
    val eqHpfEnabled: Boolean = false,
    val eqHpfFreqHz: Float = 24f,
    val eqLpfEnabled: Boolean = false,
    val eqLpfFreqHz: Float = 19500f,

    // Module 2: Bass Enhancement
    val bassEnabled: Boolean = true,
    val bassMode: Int = 1, // Deep
    val bassIntensity: Float = 0.36f,
    val bassFrequencyHz: Float = 66f,
    val bassHarmonics: Float = 0.22f,
    val bassSaturation: Float = 0.18f,
    val bassBlend: Float = 0.45f,
    val bassOutputGainDb: Float = 0f,
    val subBassLevel: Float = 0.36f,

    // Module 3: Tube Amp
    val tubeEnabled: Boolean = false,
    val tubeMode: Int = 0, // 0..4
    val tubeDrive: Float = 0.35f,
    val tubeBias: Float = 0.14f,
    val tubeHarmonicBlend: Float = 0.45f,
    val tubeInputGainDb: Float = 0f,
    val tubeOutputGainDb: Float = 0f,

    // Module 4: Spatial Surround
    val spatialEnabled: Boolean = true,
    val spatialMode: Int = 2, // Surround
    val outputTarget: Int = 0, // 0=Auto, 1=Headphones, 2=Speakers
    val detectedOutput: Int = 1, // 1=Headphones, 2=Speakers
    val stereoWidth: Float = 1.28f,
    val centerImage: Float = 1.08f,
    val sideGain: Float = 1.20f,
    val phaseDecorrelation: Float = 0.24f,
    val spatialIntensity: Float = 0.64f,
    val heightAir: Float = 0.60f,
    val dialogClarity: Float = 0.60f,
    val theaterSubSeparation: Float = 0.78f,
    val instrumentClarity: Float = 0.76f,

    // Module 5: Concert Hall Reverb
    val reverbEnabled: Boolean = false,
    val reverbPreset: Int = 2, // Concert Hall
    val reverbRoomSize: Float = 0.62f,
    val reverbDecaySec: Float = 1.85f,
    val reverbDamping: Float = 0.48f,
    val reverbPreDelayMs: Float = 18f,
    val reverbWetLevel: Float = 0.22f,
    val reverbDryLevel: Float = 1.0f,
    val reverbWidth: Float = 0.85f,

    // Module 6: Adaptive Hearing Profile (Independent L/R DSP Calibration)
    val hearingEnabled: Boolean = false,
    val hearingLeftDb: List<Float> = List(DspConstants.NUM_EQ_BANDS) { 0f },
    val hearingRightDb: List<Float> = List(DspConstants.NUM_EQ_BANDS) { 0f },

    // Module 7: Dynamic Range Compressor
    val compressorEnabled: Boolean = true,
    val compressorMode: Int = 0, // Gentle
    val compressorRmsDetection: Boolean = true,
    val compThresholdDb: Float = -10.5f,
    val compRatio: Float = 1.65f,
    val compAttackMs: Float = 24f,
    val compReleaseMs: Float = 190f,
    val compKneeDb: Float = 8f,
    val compMakeupDb: Float = 1.4f,

    // Module 8: Limiter & Protection
    val limiterEnabled: Boolean = true,
    val limiterCeilingDb: Float = -0.3f,
    val limiterReleaseMs: Float = 95f,
    val limiterSoftClip: Boolean = true
) {
    fun resolvedOutputName(): String = when (outputTarget) {
        1 -> "Headphones"
        2 -> "Speakers"
        else -> if (detectedOutput == 2) "Auto -> Speakers" else "Auto -> Headphones"
    }

    fun applyProfilePreset(index: Int): DspEngineState {
        val base = copy(profileId = index, globalBypass = false)
        return when (index) {
            0 -> base.copy(
                eqEnabled = true,
                eqGainsDb = List(10) { 0f },
                bassEnabled = false,
                tubeEnabled = false,
                spatialEnabled = false,
                theaterSubSeparation = 0f,
                instrumentClarity = 0f,
                reverbEnabled = false,
                compressorEnabled = false
            )
            1 -> base.copy( // SoundAlive+ (Open Vocal/Instrument Balance + Detached Theater Sub)
                eqEnabled = true,
                eqGainsDb = listOf(2.8f, 2.2f, 0.0f, -0.4f, 0.8f, 1.8f, 2.8f, 3.2f, 3.4f, 3.0f),
                bassEnabled = true, bassMode = 1, bassIntensity = 0.36f, subBassLevel = 0.36f, bassHarmonics = 0.22f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 2, stereoWidth = 1.28f, centerImage = 1.08f, spatialIntensity = 0.64f,
                heightAir = 0.60f, dialogClarity = 0.60f,
                theaterSubSeparation = 0.78f, instrumentClarity = 0.76f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 0, compThresholdDb = -10.5f, compRatio = 1.65f, compAttackMs = 24f, compMakeupDb = 1.4f
            )
            2 -> base.copy( // Pop
                eqEnabled = true,
                eqGainsDb = listOf(-1.2f, 0.8f, 2.4f, 3.0f, 2.0f, 0.6f, -0.5f, 1.0f, 2.2f, 2.6f),
                bassEnabled = true, bassMode = 2, bassIntensity = 0.34f, subBassLevel = 0.26f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 1, stereoWidth = 1.18f, spatialIntensity = 0.48f, dialogClarity = 0.38f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 2, compThresholdDb = -17f, compRatio = 2.8f, compMakeupDb = 1.4f
            )
            3 -> base.copy( // Classic
                eqEnabled = true,
                eqGainsDb = listOf(3.2f, 2.4f, 1.4f, 0.4f, -0.6f, -0.4f, 0.8f, 2.0f, 3.0f, 3.4f),
                bassEnabled = true, bassMode = 0, bassIntensity = 0.20f, subBassLevel = 0.22f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.16f, spatialIntensity = 0.44f, heightAir = 0.35f,
                reverbEnabled = true, reverbPreset = 2, reverbRoomSize = 0.54f, reverbDecaySec = 1.65f, reverbWetLevel = 0.16f,
                compressorEnabled = true, compressorMode = 0, compThresholdDb = -14f, compRatio = 1.8f, compMakeupDb = 0.5f
            )
            4 -> base.copy( // Jazz
                eqEnabled = true,
                eqGainsDb = listOf(2.6f, 2.0f, 1.2f, 1.8f, 1.2f, -0.8f, 0.8f, 1.8f, 2.4f, 1.6f),
                bassEnabled = true, bassMode = 3, bassIntensity = 0.30f, subBassLevel = 0.24f,
                tubeEnabled = true, tubeMode = 0, tubeDrive = 0.24f, tubeBias = 0.14f, tubeHarmonicBlend = 0.38f,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.14f, spatialIntensity = 0.36f,
                reverbEnabled = true, reverbPreset = 1, reverbRoomSize = 0.38f, reverbDecaySec = 1.05f, reverbWetLevel = 0.12f,
                compressorEnabled = true, compressorMode = 0
            )
            5 -> base.copy( // Rock
                eqEnabled = true,
                eqGainsDb = listOf(4.2f, 3.4f, 1.8f, -1.0f, -1.8f, 0.4f, 2.2f, 3.2f, 3.8f, 3.4f),
                bassEnabled = true, bassMode = 2, bassIntensity = 0.46f, subBassLevel = 0.36f,
                tubeEnabled = true, tubeMode = 3, tubeDrive = 0.32f, tubeHarmonicBlend = 0.34f,
                spatialEnabled = true, spatialMode = 1, stereoWidth = 1.24f, spatialIntensity = 0.52f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 2, compThresholdDb = -18f, compRatio = 3.2f, compMakeupDb = 1.8f
            )
            6 -> base // Custom (keep current manual curve)
            7 -> base.copy( // Tube Amp Pro
                eqEnabled = true,
                eqGainsDb = listOf(2.2f, 2.6f, 1.8f, 1.2f, 0.6f, 0.2f, -0.4f, -0.8f, -1.2f, -1.8f),
                bassEnabled = true, bassMode = 3, bassIntensity = 0.32f,
                tubeEnabled = true, tubeMode = 1, tubeDrive = 0.48f, tubeBias = 0.22f, tubeHarmonicBlend = 0.62f,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.12f, spatialIntensity = 0.35f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 0, compThresholdDb = -15f, compRatio = 2.0f, compMakeupDb = 1.0f
            )
            8 -> base.copy( // Concert Hall
                eqEnabled = true,
                eqGainsDb = listOf(2.8f, 2.2f, 1.0f, 0.0f, -0.4f, 0.6f, 1.6f, 2.4f, 3.0f, 3.2f),
                bassEnabled = true, bassMode = 1, bassIntensity = 0.30f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 4, stereoWidth = 1.48f, spatialIntensity = 0.78f, heightAir = 0.58f,
                reverbEnabled = true, reverbPreset = 2, reverbRoomSize = 0.72f, reverbDecaySec = 2.25f, reverbWetLevel = 0.28f,
                compressorEnabled = true, compressorMode = 1
            )
            9 -> base.copy( // Bass Boost (Deep Detached Theater Sub + Clear Upfront Vocals)
                eqEnabled = true,
                eqGainsDb = listOf(4.8f, 3.8f, 0.4f, -0.6f, 0.6f, 1.6f, 2.4f, 2.8f, 3.0f, 2.6f),
                bassEnabled = true, bassMode = 1, bassIntensity = 0.64f, subBassLevel = 0.64f, bassHarmonics = 0.34f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.18f, centerImage = 1.06f,
                heightAir = 0.54f, dialogClarity = 0.54f,
                theaterSubSeparation = 0.90f, instrumentClarity = 0.74f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 0, compThresholdDb = -11.0f, compRatio = 1.75f, compAttackMs = 22f, compMakeupDb = 1.2f
            )
            10 -> base.copy( // Clear Vocal
                eqEnabled = true,
                eqGainsDb = listOf(-3.2f, -2.0f, -0.8f, 0.4f, 1.6f, 3.4f, 4.4f, 3.6f, 1.8f, 0.6f),
                bassEnabled = false,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.04f, centerImage = 1.20f, dialogClarity = 0.84f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 1, compThresholdDb = -20f, compRatio = 3.2f, compMakeupDb = 2.2f
            )
            11 -> base.copy( // Treble Boost
                eqEnabled = true,
                eqGainsDb = listOf(-0.8f, -0.4f, 0.0f, 0.0f, 0.4f, 1.4f, 2.8f, 4.4f, 5.6f, 5.8f),
                bassEnabled = false,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 1, stereoWidth = 1.22f, heightAir = 0.74f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 0
            )
            12 -> base.copy( // Night Mode
                eqEnabled = true,
                eqGainsDb = listOf(-3.8f, -2.4f, -0.6f, 0.8f, 1.6f, 2.2f, 2.4f, 1.2f, -1.2f, -2.6f),
                bassEnabled = false,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 0, stereoWidth = 1.06f, dialogClarity = 0.72f,
                reverbEnabled = false,
                compressorEnabled = true, compressorMode = 4, compThresholdDb = -28f, compRatio = 5.2f,
                compAttackMs = 4f, compReleaseMs = 260f, compKneeDb = 10f, compMakeupDb = 5.0f
            )
            else -> base.copy( // 13: Cinema
                eqEnabled = true,
                eqGainsDb = listOf(4.8f, 3.8f, 0.2f, -1.4f, 0.4f, 2.0f, 3.0f, 2.8f, 2.6f, 2.2f),
                bassEnabled = true, bassMode = 1, bassIntensity = 0.58f, subBassLevel = 0.58f,
                tubeEnabled = false,
                spatialEnabled = true, spatialMode = 3, stereoWidth = 1.56f, spatialIntensity = 0.84f,
                heightAir = 0.64f, dialogClarity = 0.64f,
                theaterSubSeparation = 0.90f, instrumentClarity = 0.78f,
                reverbEnabled = true, reverbPreset = 6, reverbRoomSize = 0.64f, reverbDecaySec = 1.55f, reverbWetLevel = 0.14f,
                compressorEnabled = true, compressorMode = 3, compThresholdDb = -20f, compRatio = 3.4f, compMakeupDb = 2.4f
            )
        }
    }

    fun modePresetProfileIdFromLegacyName(name: String): Int = when {
        name.contains("Normal", true) -> 0
        name.contains("SoundAlive", true) -> 1
        name.contains("Pop", true) -> 2
        name.contains("Classic", true) -> 3
        name.contains("Jazz", true) -> 4
        name.contains("Rock", true) -> 5
        name.contains("Tube", true) -> 7
        name.contains("Concert", true) -> 8
        name.contains("Bass", true) -> 9
        name.contains("Vocal", true) -> 10
        name.contains("Treble", true) -> 11
        name.contains("Night", true) -> 12
        name.contains("Cinema", true) -> 13
        else -> 1
    }

    fun eqDeltaDbSummary(): Float {
        if (eqGainsDb.isEmpty()) return 0f
        return eqGainsDb.maxOf { abs(it) }
    }
}

data class DspAnalysisSnapshot(
    val peakL: Float = 0f,
    val peakR: Float = 0f,
    val rmsL: Float = 0f,
    val rmsR: Float = 0f,
    val peakDb: Float = -120f,
    val rmsDb: Float = -120f,
    val lufsMomentary: Float = -70f,
    val stereoCorrelation: Float = 1f,
    val dynamicRangeDb: Float = 0f,
    val compressorGainReductionDb: Float = 0f,
    val thdEstimatePercent: Float = 0f,
    val sampleRateHz: Float = 48000f,
    val clipCount: Long = 0L,
    val spectrumDb: FloatArray = FloatArray(DspConstants.SPECTRUM_BINS) { -96f },
    val eqResponseDb: FloatArray = FloatArray(DspConstants.FREQ_RESPONSE_POINTS) { 0f }
)
