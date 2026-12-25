package com.mxstudio.player.player

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.PresetReverb
import android.media.audiofx.Virtualizer
import com.mxstudio.player.model.DspEngineState
import com.mxstudio.player.model.DspPresets
import com.mxstudio.player.model.ReverbPresetId
import com.mxstudio.player.model.TestSignalType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

class DspAudioEngine {
    private var attachedSessionId: Int = 0
    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var virtualizer: Virtualizer? = null
    private var presetReverb: PresetReverb? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var testSignalJob: Job? = null
    private var activeTestSignal: TestSignalType? = null

    private var lastDspState: DspEngineState = DspEngineState()
    private var lastVolumePercent: Int = 100

    fun attachToSession(audioSessionId: Int) {
        if (audioSessionId <= 0 || audioSessionId == attachedSessionId) return
        releaseEffects()
        attachedSessionId = audioSessionId

        runCatching { equalizer = Equalizer(0, audioSessionId) }
        runCatching { bassBoost = BassBoost(0, audioSessionId) }
        runCatching { virtualizer = Virtualizer(0, audioSessionId) }
        runCatching { presetReverb = PresetReverb(0, audioSessionId) }
        runCatching { loudnessEnhancer = LoudnessEnhancer(audioSessionId) }

        applyState(lastDspState, lastVolumePercent)
    }

    fun applyState(state: DspEngineState, volumePercent: Int = lastVolumePercent) {
        lastDspState = state
        lastVolumePercent = volumePercent.coerceIn(0, 200)

        val bypass = state.masterBypass

        // 1. 10-Band EQ mapped onto hardware EQ bands (typically 5 bands on Android)
        equalizer?.let { eq ->
            runCatching {
                eq.enabled = !bypass && state.eqEnabled
                if (!bypass && state.eqEnabled) {
                    val bands = eq.numberOfBands.toInt()
                    val levelRange = eq.bandLevelRange
                    val minMb = levelRange[0].toInt()
                    val maxMb = levelRange[1].toInt()
                    for (b in 0 until bands) {
                        val centerHz = eq.getCenterFreq(b.toShort()) / 1000
                        val targetDb = interpolateEqGainForHz(state, centerHz)
                        val mb = (targetDb * 100f).roundToInt().coerceIn(minMb, maxMb)
                        eq.setBandLevel(b.toShort(), mb.toShort())
                    }
                }
            }
        }

        // 2. Bass Engine
        bassBoost?.let { bb ->
            runCatching {
                val active = !bypass && state.bassEnabled && state.bassIntensity > 0
                bb.enabled = active
                if (active && bb.strengthSupported) {
                    val strength = ((state.bassIntensity * 10).coerceIn(0, 1000)).toShort()
                    bb.setStrength(strength)
                }
            }
        }

        // 3. Spatial Stage / Surround Virtualizer
        virtualizer?.let { virt ->
            runCatching {
                val active = !bypass && state.spatialEnabled && state.spatialWidth > 0
                virt.enabled = active
                if (active && virt.strengthSupported) {
                    val strength = ((state.spatialWidth * 10).coerceIn(0, 1000)).toShort()
                    virt.setStrength(strength)
                }
            }
        }

        // 4. Concert Hall / Room Reverb
        presetReverb?.let { rev ->
            runCatching {
                val active = !bypass && state.reverbEnabled && state.reverbMix > 0
                rev.enabled = active
                if (active) {
                    rev.preset = when (state.reverbPreset) {
                        ReverbPresetId.ROOM -> PresetReverb.PRESET_SMALLROOM
                        ReverbPresetId.STUDIO -> PresetReverb.PRESET_MEDIUMROOM
                        ReverbPresetId.HALL -> PresetReverb.PRESET_LARGEHALL
                        ReverbPresetId.CATHEDRAL -> PresetReverb.PRESET_LARGEHALL
                        ReverbPresetId.STAGE -> PresetReverb.PRESET_MEDIUMHALL
                        ReverbPresetId.PLATE, ReverbPresetId.CUSTOM -> PresetReverb.PRESET_PLATE
                    }
                }
            }
        }

        // 5. Volume Boost >100% + Output/Adaptive Gain via LoudnessEnhancer
        loudnessEnhancer?.let { le ->
            runCatching {
                val volBoostDb = if (lastVolumePercent > 100) ((lastVolumePercent - 100) / 100f) * 12f else 0f
                val extraGainDb = if (bypass) 0f else (state.inputGainDb + state.outputGainDb +
                    (if (state.adaptiveSoundEnabled) state.adaptiveSoundStrength * 0.04f else 0f) +
                    (if (state.compressorEnabled) 1.5f else 0f))
                val totalMb = ((volBoostDb + extraGainDb) * 100f).roundToInt().coerceIn(0, 1800)
                le.enabled = totalMb > 20
                if (totalMb > 20) {
                    le.setTargetGain(totalMb)
                }
            }
        }
    }

    private fun interpolateEqGainForHz(state: DspEngineState, hz: Int): Float {
        val freqs = DspPresets.EQ_BAND_HZ
        val gains = state.eqGains
        var bestIdx = 0
        var bestDist = Double.MAX_VALUE
        for (i in freqs.indices) {
            val d = kotlin.math.abs(ln(maxOf(1, hz).toDouble()) - ln(freqs[i].toDouble()))
            if (d < bestDist) {
                bestDist = d
                bestIdx = i
            }
        }
        var gain = gains.getOrElse(bestIdx) { 0f }
        if (state.hearingEnabled) {
            val avgEar = (state.hearingLeftDb.getOrElse(bestIdx) { 0f } +
                state.hearingRightDb.getOrElse(bestIdx) { 0f }) * 0.5f
            gain += avgEar * 0.5f
        }
        if (state.tubeEnabled && hz in 200..1500) {
            gain += (state.tubeDrive / 100f) * 2.2f
        }
        if (state.spatialEnabled && hz >= 2000 && state.instrumentClarity > 0) {
            gain += (state.instrumentClarity / 100f) * 2.4f
        }
        return gain.coerceIn(-12f, 12f)
    }

    fun startTestSignal(type: TestSignalType, onStopped: () -> Unit) {
        stopTestSignal()
        activeTestSignal = type
        testSignalJob = scope.launch {
            val sampleRate = 44100
            val bufSamples = 2048
            val track = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                        .build()
                )
                .setBufferSizeInBytes(bufSamples * 4)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()

            try {
                track.play()
                val pcm = ShortArray(bufSamples * 2)
                var phase = 0.0
                var sampleIndex = 0L
                val totalSweepSamples = sampleRate * 4L
                var b0 = 0.0; var b1 = 0.0; var b2 = 0.0

                while (isActive) {
                    for (i in 0 until bufSamples) {
                        val l: Double
                        val r: Double
                        when (type) {
                            TestSignalType.SINE -> {
                                val s = sin(phase) * 0.25
                                phase += 2.0 * PI * 1000.0 / sampleRate
                                l = s; r = s
                            }
                            TestSignalType.SWEEP -> {
                                val t = (sampleIndex % totalSweepSamples).toDouble() / totalSweepSamples
                                val freq = 20.0 * 1000.0.pow(t)
                                val s = sin(phase) * 0.25
                                phase += 2.0 * PI * freq / sampleRate
                                l = s; r = s
                            }
                            TestSignalType.WHITE -> {
                                l = (Random.nextDouble() * 2.0 - 1.0) * 0.14
                                r = (Random.nextDouble() * 2.0 - 1.0) * 0.14
                            }
                            TestSignalType.PINK -> {
                                val w = Random.nextDouble() * 2.0 - 1.0
                                b0 = 0.99765 * b0 + w * 0.0990460
                                b1 = 0.96300 * b1 + w * 0.2965164
                                b2 = 0.57000 * b2 + w * 1.0526913
                                val pink = (b0 + b1 + b2 + w * 0.1848) * 0.05
                                l = pink; r = pink
                            }
                            TestSignalType.EAR_LEFT -> {
                                val env = exp(-((sampleIndex % sampleRate).toDouble() / sampleRate) * 2.5)
                                val s = sin(phase) * 0.3 * env
                                phase += 2.0 * PI * 880.0 / sampleRate
                                l = s; r = 0.0
                            }
                            TestSignalType.EAR_RIGHT -> {
                                val env = exp(-((sampleIndex % sampleRate).toDouble() / sampleRate) * 2.5)
                                val s = sin(phase) * 0.3 * env
                                phase += 2.0 * PI * 880.0 / sampleRate
                                l = 0.0; r = s
                            }
                        }
                        if (phase > 2.0 * PI) phase -= 2.0 * PI
                        pcm[i * 2] = (l.coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort()
                        pcm[i * 2 + 1] = (r.coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort()
                        sampleIndex++
                    }
                    track.write(pcm, 0, pcm.size)
                }
            } finally {
                runCatching {
                    track.stop()
                    track.release()
                }
                activeTestSignal = null
                onStopped()
            }
        }
    }

    fun stopTestSignal() {
        testSignalJob?.cancel()
        testSignalJob = null
        activeTestSignal = null
    }

    fun releaseEffects() {
        runCatching { equalizer?.release() }
        runCatching { bassBoost?.release() }
        runCatching { virtualizer?.release() }
        runCatching { presetReverb?.release() }
        runCatching { loudnessEnhancer?.release() }
        equalizer = null
        bassBoost = null
        virtualizer = null
        presetReverb = null
        loudnessEnhancer = null
        attachedSessionId = 0
    }

    fun release() {
        stopTestSignal()
        releaseEffects()
    }
}
