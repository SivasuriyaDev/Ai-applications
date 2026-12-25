package com.mxstudio.player.model

import kotlinx.serialization.Serializable

enum class BassMode(val label: String, val defaultIntensity: Int, val defaultFreqHz: Int) {
    NATURAL("Natural Bass", 28, 65),
    DEEP("Deep Bass", 62, 52),
    PUNCH("Punch Bass", 54, 85),
    WARM("Warm Bass", 46, 95),
    STUDIO("Studio Bass", 24, 58)
}

enum class TubeMode(val label: String, val defaultDrive: Int) {
    WARM("Warm Tube", 34),
    VINTAGE("Vintage Tube", 48),
    CLEAN("Clean Tube", 18),
    RICH("Rich Tube", 58),
    SOFT("Soft Saturation", 26)
}

enum class SpatialMode(val label: String, val defaultWidth: Int, val defaultHeight: Int, val defaultDialog: Int) {
    WIDE("Wide Stereo", 64, 32, 12),
    STAGE_3D("3D Stage", 76, 60, 24),
    HEADPHONES("Headphone HRTF", 52, 48, 20),
    SPEAKER("Speaker Dipole", 70, 44, 36),
    CINEMA("Cinema Atmos", 82, 68, 52)
}

enum class ReverbPresetId(val label: String, val decaySec: Float, val mix: Int) {
    ROOM("Room", 0.65f, 14),
    STUDIO("Studio", 0.85f, 18),
    HALL("Concert Hall", 2.1f, 28),
    CATHEDRAL("Cathedral", 3.9f, 36),
    STAGE("Live Stage", 1.55f, 24),
    PLATE("Vintage Plate", 1.8f, 22),
    CUSTOM("Custom", 1.4f, 20)
}

enum class CompressorMode(val label: String, val thresholdDb: Float, val ratio: Float) {
    GENTLE("Gentle Glue", -14f, 1.9f),
    VOCAL("Vocal Leveler", -20f, 3.0f),
    MASTER("Master Punch", -13f, 2.3f),
    BROADCAST("Broadcast LUFS", -22f, 4.0f),
    NIGHT("Night Quiet", -26f, 5.0f)
}

enum class DspModuleId(val title: String, val role: String) {
    EQ("10-Band Parametric / Graphic EQ", "RBJ biquad + HPF/LPF shaping"),
    BASS("Bass & Sub-Harmonic Enhancer", "Contour + missing-fundamental warmth"),
    TUBE("Tube Amplifier Simulation", "2x oversampled asymmetric waveshaping"),
    SPATIAL("Stereo Surround & Atmos Stage", "M/S width + HRTF / crosstalk + air"),
    REVERB("Concert Hall & Room Reverb", "Early reflections + damped FDN tail"),
    HEARING("Adaptive Hearing Profile (L/R)", "Independent 10-band ear calibration"),
    COMPRESSOR("Multiband Dynamics Compressor", "Envelope follower + soft knee makeup"),
    LIMITER("True-Peak Protective Limiter", "Zero-clipping output ceiling")
}

enum class TestSignalType(val label: String) {
    SINE("1kHz Reference Sine"),
    SWEEP("20Hz–20kHz Log Sweep"),
    PINK("Pink Noise"),
    WHITE("White Noise"),
    EAR_LEFT("Left Ear Test Tone"),
    EAR_RIGHT("Right Ear Test Tone")
}

@Serializable
data class DspEngineState(
    val masterBypass: Boolean = false,
    val inputGainDb: Float = 0f,
    val outputGainDb: Float = 0f,
    val profileId: String = "soundalive",
    val outputTarget: String = "auto",
    val adaptiveSoundEnabled: Boolean = false,
    val adaptiveSoundStrength: Int = 55,
    val eqEnabled: Boolean = true,
    val eqGains: List<Float> = listOf(1.4f, 1.0f, -0.4f, -1.4f, -0.2f, 0.2f, 0.6f, 0.4f, 1.2f, 2.0f),
    val bassEnabled: Boolean = true,
    val bassMode: BassMode = BassMode.NATURAL,
    val bassIntensity: Int = 34,
    val bassFreqHz: Int = 65,
    val bassHarmonics: Int = 26,
    val bassSubLevel: Int = 32,
    val tubeEnabled: Boolean = false,
    val tubeMode: TubeMode = TubeMode.WARM,
    val tubeDrive: Int = 34,
    val spatialEnabled: Boolean = true,
    val spatialMode: SpatialMode = SpatialMode.HEADPHONES,
    val spatialWidth: Int = 52,
    val spatialHeight: Int = 42,
    val spatialDialog: Int = 32,
    val theaterSubSeparation: Int = 28,
    val instrumentClarity: Int = 24,
    val reverbEnabled: Boolean = false,
    val reverbPreset: ReverbPresetId = ReverbPresetId.ROOM,
    val reverbMix: Int = 14,
    val hearingEnabled: Boolean = false,
    val hearingLeftDb: List<Float> = List(10) { 0f },
    val hearingRightDb: List<Float> = List(10) { 0f },
    val compressorEnabled: Boolean = true,
    val compressorMode: CompressorMode = CompressorMode.GENTLE,
    val limiterEnabled: Boolean = true,
    val moduleOrder: List<DspModuleId> = DspModuleId.entries
)

data class DspProfilePreset(
    val id: String,
    val name: String,
    val subtitle: String,
    val eqGains: List<Float>,
    val bassEnabled: Boolean,
    val bassMode: BassMode,
    val bassIntensity: Int,
    val tubeEnabled: Boolean = false,
    val tubeMode: TubeMode = TubeMode.CLEAN,
    val tubeDrive: Int = 0,
    val spatialEnabled: Boolean = false,
    val spatialMode: SpatialMode = SpatialMode.HEADPHONES,
    val spatialWidth: Int = 0,
    val reverbEnabled: Boolean = false,
    val reverbPreset: ReverbPresetId = ReverbPresetId.ROOM,
    val reverbMix: Int = 0,
    val compressorEnabled: Boolean = true,
    val compressorMode: CompressorMode = CompressorMode.GENTLE
)

object DspPresets {
    val EQ_BAND_LABELS = listOf("31Hz", "62Hz", "125Hz", "250Hz", "500Hz", "1kHz", "2kHz", "4kHz", "8kHz", "16kHz")
    val EQ_BAND_HZ = listOf(31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)

    val ALL_PROFILES = listOf(
        DspProfilePreset("normal", "Normal", "Flat unity reference", List(10) { 0f }, false, BassMode.NATURAL, 0, compressorEnabled = false),
        DspProfilePreset("soundalive", "SoundAlive+", "Balanced clarity & deep bass", listOf(1.4f, 1.0f, -0.4f, -1.4f, -0.2f, 0.2f, 0.6f, 0.4f, 1.2f, 2.0f), true, BassMode.NATURAL, 34, spatialEnabled = true, spatialMode = SpatialMode.HEADPHONES, spatialWidth = 52),
        DspProfilePreset("pop", "Pop", "Crisp highs & vocal presence", listOf(-1f, 1f, 3f, 4f, 3f, 0f, -1f, 2f, 3f, 3f), true, BassMode.PUNCH, 42, spatialEnabled = true, spatialMode = SpatialMode.WIDE, spatialWidth = 44),
        DspProfilePreset("classic", "Classic", "Acoustic warmth & air", listOf(4f, 3f, 2f, 1f, -1f, 0f, 1f, 3f, 4f, 5f), true, BassMode.NATURAL, 22, reverbEnabled = true, reverbPreset = ReverbPresetId.HALL, reverbMix = 22),
        DspProfilePreset("jazz", "Jazz", "Silky mids & tube bloom", listOf(3f, 2f, 1f, 2f, -2f, -1f, 2f, 3f, 4f, 3f), true, BassMode.WARM, 30, tubeEnabled = true, tubeMode = TubeMode.WARM, tubeDrive = 32),
        DspProfilePreset("rock", "Rock", "Driving punch & guitar bite", listOf(5f, 4f, 2f, -1f, -1f, 1f, 3f, 4f, 5f, 5f), true, BassMode.PUNCH, 56, tubeEnabled = true, tubeMode = TubeMode.RICH, tubeDrive = 28),
        DspProfilePreset("bass", "Bass Boost", "Sub-bass extension & impact", listOf(5.5f, 4.2f, 1.4f, -1.0f, 0f, 0.4f, 0.8f, 0.6f, 1.2f, 1.8f), true, BassMode.DEEP, 76, spatialEnabled = true, spatialMode = SpatialMode.HEADPHONES, spatialWidth = 38),
        DspProfilePreset("vocal", "Clear Vocal", "Dialog & lyric intelligibility", listOf(-3f, -2f, 0f, 2f, 4f, 5f, 4f, 3f, 1f, 0f), false, BassMode.NATURAL, 0, compressorEnabled = true, compressorMode = CompressorMode.VOCAL),
        DspProfilePreset("concert", "Concert Hall", "Expansive stadium hall stage", listOf(4f, 3f, 1f, 0f, 1f, 2f, 3f, 4f, 4f, 5f), true, BassMode.DEEP, 40, spatialEnabled = true, spatialMode = SpatialMode.STAGE_3D, spatialWidth = 74, reverbEnabled = true, reverbPreset = ReverbPresetId.HALL, reverbMix = 34),
        DspProfilePreset("tube", "Tube Amp Pro", "Analog triode harmonics", listOf(3f, 3f, 2f, 1f, 1f, 0f, 1f, 2f, 2f, 1f), true, BassMode.WARM, 38, tubeEnabled = true, tubeMode = TubeMode.VINTAGE, tubeDrive = 56),
        DspProfilePreset("cinema", "Cinema Atmos", "Theatrical LFE & surround", listOf(6f, 5f, 3f, 1f, 0f, 1f, 3f, 4f, 5f, 4f), true, BassMode.DEEP, 68, spatialEnabled = true, spatialMode = SpatialMode.CINEMA, spatialWidth = 82, reverbEnabled = true, reverbPreset = ReverbPresetId.ROOM, reverbMix = 16),
        DspProfilePreset("night", "Night Mode", "Compressed peaks, crisp speech", listOf(-4f, -2f, 1f, 3f, 4f, 4f, 3f, 1f, -2f, -4f), false, BassMode.NATURAL, 0, compressorEnabled = true, compressorMode = CompressorMode.NIGHT),
        DspProfilePreset("studio", "Studio Master", "Reference curve & soft glue", listOf(0.8f, 0.5f, 0f, -0.5f, 0f, 0.2f, 0.6f, 1.0f, 1.4f, 1.2f), true, BassMode.STUDIO, 24, compressorEnabled = true, compressorMode = CompressorMode.MASTER),
        DspProfilePreset("dolby_movie", "Dolby Theater", "Wide stage + dialog focus", listOf(4.5f, 3.2f, 1.5f, 0.5f, 1.2f, 2.2f, 3.0f, 3.6f, 4.0f, 3.2f), true, BassMode.DEEP, 54, spatialEnabled = true, spatialMode = SpatialMode.CINEMA, spatialWidth = 78, compressorEnabled = true, compressorMode = CompressorMode.BROADCAST)
    )

    fun applyProfile(prev: DspEngineState, profile: DspProfilePreset): DspEngineState {
        return prev.copy(
            masterBypass = false,
            profileId = profile.id,
            eqEnabled = profile.id != "normal",
            eqGains = profile.eqGains,
            bassEnabled = profile.bassEnabled,
            bassMode = profile.bassMode,
            bassIntensity = profile.bassIntensity,
            tubeEnabled = profile.tubeEnabled,
            tubeMode = profile.tubeMode,
            tubeDrive = profile.tubeDrive,
            spatialEnabled = profile.spatialEnabled,
            spatialMode = profile.spatialMode,
            spatialWidth = profile.spatialWidth,
            reverbEnabled = profile.reverbEnabled,
            reverbPreset = profile.reverbPreset,
            reverbMix = profile.reverbMix,
            compressorEnabled = profile.compressorEnabled,
            compressorMode = profile.compressorMode
        )
    }
}
