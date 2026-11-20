package com.mxclone.player.audio

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class AtmosConfig(
    val enabled: Boolean = true,
    val outputTarget: String = "auto", // "auto" | "headphones" | "speakers"
    val detectedOutput: String = "headphones", // "headphones" | "speakers"
    val mode: String = "movie", // "movie" | "music" | "game" | "voice" | "off" | "custom"
    val surroundPercent: Int = 68,
    val heightPercent: Int = 62,
    val dialogPercent: Int = 54,
    val virtualBassPercent: Int = 56,
    val levelerEnabled: Boolean = true,
    val smartLimiterEnabled: Boolean = true
) {
    fun resolvedTarget(): String = when (outputTarget) {
        "headphones" -> "headphones"
        "speakers" -> "speakers"
        else -> if (detectedOutput == "speakers") "speakers" else "headphones"
    }

    fun isActive(): Boolean = enabled && mode != "off"
}

/**
 * Reverse-engineered sample-level PCM Dolby Atmos spatial & psychoacoustic DSP processor.
 *
 * Implements dual dedicated acoustic paths:
 * - Headphones: M/S spatial stage + binaural HRTF ITD crossfeed (0.48ms + 4.6kHz head-shadow)
 *   + 58Hz sub warmth + pinna height elevation + dialogue clarity.
 * - Speakers: 58Hz excursion protection HPF + dipole crosstalk cancellation (0.18ms inverted bleed)
 *   + missing-fundamental harmonic Virtual Bass synthesis (95-220Hz) + dialogue boost.
 * Followed by an envelope-following Intelligent Volume Leveler and tanh Smart Limiter.
 */
@UnstableApi
class AtmosSpatialAudioProcessor(
    private val downmixOnly: Boolean = false
) : BaseAudioProcessor() {

    private class Biquad {
        var b0 = 1f
        var b1 = 0f
        var b2 = 0f
        var a1 = 0f
        var a2 = 0f
        private var x1 = 0f
        private var x2 = 0f
        private var y1 = 0f
        private var y2 = 0f

        fun reset() {
            x1 = 0f
            x2 = 0f
            y1 = 0f
            y2 = 0f
        }

        fun setIdentity() {
            b0 = 1f; b1 = 0f; b2 = 0f; a1 = 0f; a2 = 0f
        }

        fun setHighPass(sampleRate: Float, freqHz: Float, q: Float = 0.7071f) {
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val alpha = sin(w0) / (2f * q)
            val a0 = 1f + alpha
            b0 = ((1f + cosW) * 0.5f) / a0
            b1 = -(1f + cosW) / a0
            b2 = ((1f + cosW) * 0.5f) / a0
            a1 = (-2f * cosW) / a0
            a2 = (1f - alpha) / a0
        }

        fun setLowPass(sampleRate: Float, freqHz: Float, q: Float = 0.8f) {
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val alpha = sin(w0) / (2f * q)
            val a0 = 1f + alpha
            b0 = ((1f - cosW) * 0.5f) / a0
            b1 = (1f - cosW) / a0
            b2 = ((1f - cosW) * 0.5f) / a0
            a1 = (-2f * cosW) / a0
            a2 = (1f - alpha) / a0
        }

        fun setBandPass(sampleRate: Float, freqHz: Float, q: Float = 0.9f) {
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val alpha = sin(w0) / (2f * q)
            val a0 = 1f + alpha
            b0 = alpha / a0
            b1 = 0f
            b2 = -alpha / a0
            a1 = (-2f * cosW) / a0
            a2 = (1f - alpha) / a0
        }

        fun setPeaking(sampleRate: Float, freqHz: Float, q: Float, gainDb: Float) {
            if (abs(gainDb) < 0.05f) {
                setIdentity()
                return
            }
            val a = 10.0.pow(gainDb / 40.0).toFloat()
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val alpha = sin(w0) / (2f * q)
            val a0 = 1f + alpha / a
            b0 = (1f + alpha * a) / a0
            b1 = (-2f * cosW) / a0
            b2 = (1f - alpha * a) / a0
            a1 = (-2f * cosW) / a0
            a2 = (1f - alpha / a) / a0
        }

        fun setLowShelf(sampleRate: Float, freqHz: Float, gainDb: Float) {
            if (abs(gainDb) < 0.05f) {
                setIdentity()
                return
            }
            val a = 10.0.pow(gainDb / 40.0).toFloat()
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val sinW = sin(w0)
            val twoSqrtAAlpha = 2f * sqrt(a) * (sinW * 0.7071f)
            val a0 = (a + 1f) + (a - 1f) * cosW + twoSqrtAAlpha
            b0 = (a * ((a + 1f) - (a - 1f) * cosW + twoSqrtAAlpha)) / a0
            b1 = (2f * a * ((a - 1f) - (a + 1f) * cosW)) / a0
            b2 = (a * ((a + 1f) - (a - 1f) * cosW - twoSqrtAAlpha)) / a0
            a1 = (-2f * ((a - 1f) + (a + 1f) * cosW)) / a0
            a2 = ((a + 1f) + (a - 1f) * cosW - twoSqrtAAlpha) / a0
        }

        fun setHighShelf(sampleRate: Float, freqHz: Float, gainDb: Float) {
            if (abs(gainDb) < 0.05f) {
                setIdentity()
                return
            }
            val a = 10.0.pow(gainDb / 40.0).toFloat()
            val w0 = (2.0 * PI * freqHz / sampleRate).toFloat()
            val cosW = cos(w0)
            val sinW = sin(w0)
            val twoSqrtAAlpha = 2f * sqrt(a) * (sinW * 0.7071f)
            val a0 = (a + 1f) - (a - 1f) * cosW + twoSqrtAAlpha
            b0 = (a * ((a + 1f) + (a - 1f) * cosW + twoSqrtAAlpha)) / a0
            b1 = (-2f * a * ((a - 1f) + (a + 1f) * cosW)) / a0
            b2 = (a * ((a + 1f) + (a - 1f) * cosW - twoSqrtAAlpha)) / a0
            a1 = (2f * ((a - 1f) - (a + 1f) * cosW)) / a0
            a2 = ((a + 1f) - (a - 1f) * cosW - twoSqrtAAlpha) / a0
        }

        fun process(x: Float): Float {
            val y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1
            x1 = x
            y2 = y1
            y1 = y
            return y
        }
    }

    @Volatile
    private var pendingConfig = AtmosConfig()
    private var appliedConfig: AtmosConfig? = null
    private var configuredRate = 48000f
    private var configuredInputChannels = 2
    private var configuredOutputChannels = 2
    private var configuredInputEncoding = C.ENCODING_PCM_16BIT

    // Per-channel biquads
    private val hpfL = Biquad()
    private val hpfR = Biquad()
    private val subShelfL = Biquad()
    private val subShelfR = Biquad()
    private val heightL = Biquad()
    private val heightR = Biquad()
    private val airL = Biquad()
    private val airR = Biquad()
    private val dialogL = Biquad()
    private val dialogR = Biquad()

    // Parallel Virtual Bass branch
    private val vbLp = Biquad()
    private val vbBp = Biquad()

    // Delay ring buffer for HRTF ITD crossfeed (0.48ms) & Speaker dipole crosstalk (0.18ms)
    private val ringSize = 256
    private val ringMask = ringSize - 1
    private val delayL = FloatArray(ringSize)
    private val delayR = FloatArray(ringSize)
    private var ringWriteIdx = 0

    // 1-pole head shadow state
    private var shadowL = 0f
    private var shadowR = 0f
    private var shadowCoeff = 0.45f

    // Derived runtime DSP scalars
    private var sideWidth = 1f
    private var normScale = 1f
    private var crossfeedGain = 0f
    private var crosstalkCancelGain = 0f
    private var delaySamples = 22
    private var vbDrive = 1.4f
    private var vbMix = 0f
    private var levelerEnabled = true
    private var smartLimiterEnabled = true
    private var isSpeakers = false
    private var levelerEnv = 0.05f
    private var attackCoeff = 0.01f
    private var releaseCoeff = 0.0005f

    private val nativeEngine = DspEngineHolder.engine

    fun updateConfig(config: AtmosConfig) {
        pendingConfig = config
    }

    fun getConfig(): AtmosConfig = pendingConfig

    @Throws(AudioProcessor.UnhandledAudioFormatException::class)
    override fun onConfigure(
        inputAudioFormat: AudioProcessor.AudioFormat
    ): AudioProcessor.AudioFormat {
        val encoding = inputAudioFormat.encoding
        val inChannels = inputAudioFormat.channelCount
        val supportedEncoding = encoding == C.ENCODING_PCM_16BIT ||
            encoding == C.ENCODING_PCM_FLOAT ||
            encoding == C.ENCODING_PCM_24BIT ||
            encoding == C.ENCODING_PCM_32BIT
        if (!supportedEncoding || inChannels < 1 || inChannels > 8 || inputAudioFormat.sampleRate <= 0) {
            // Gracefully bypass instead of crashing ExoPlayer on exotic bitstreams
            return AudioProcessor.AudioFormat.NOT_SET
        }
        configuredRate = max(8000f, inputAudioFormat.sampleRate.toFloat())
        configuredInputChannels = inChannels
        configuredOutputChannels = if (inChannels == 1) 1 else 2
        configuredInputEncoding = encoding
        if (!downmixOnly && nativeEngine.isAvailable()) {
            nativeEngine.prepare(configuredRate, configuredOutputChannels)
        }
        if (!downmixOnly) {
            recomputeCoefficients(pendingConfig, configuredRate)
        }
        return AudioProcessor.AudioFormat(
            inputAudioFormat.sampleRate,
            configuredOutputChannels,
            C.ENCODING_PCM_16BIT
        )
    }

    override fun onFlush() {
        if (!downmixOnly && nativeEngine.isAvailable()) {
            nativeEngine.reset()
        }
        resetDspState()
    }

    override fun onReset() {
        if (!downmixOnly && nativeEngine.isAvailable()) {
            nativeEngine.reset()
        }
        resetDspState()
        appliedConfig = null
    }

    private fun resetDspState() {
        hpfL.reset(); hpfR.reset()
        subShelfL.reset(); subShelfR.reset()
        heightL.reset(); heightR.reset()
        airL.reset(); airR.reset()
        dialogL.reset(); dialogR.reset()
        vbLp.reset(); vbBp.reset()
        delayL.fill(0f)
        delayR.fill(0f)
        ringWriteIdx = 0
        shadowL = 0f
        shadowR = 0f
        levelerEnv = 0.05f
    }

    private fun recomputeCoefficients(cfg: AtmosConfig, sr: Float) {
        appliedConfig = cfg
        attackCoeff = 1f - kotlin.math.exp(-1f / (0.005f * sr))
        releaseCoeff = 1f - kotlin.math.exp(-1f / (0.180f * sr))
        smartLimiterEnabled = cfg.smartLimiterEnabled

        if (!cfg.isActive()) {
            isSpeakers = cfg.resolvedTarget() == "speakers"
            hpfL.setHighPass(sr, 20f)
            hpfR.setHighPass(sr, 20f)
            subShelfL.setIdentity(); subShelfR.setIdentity()
            heightL.setIdentity(); heightR.setIdentity()
            airL.setIdentity(); airR.setIdentity()
            dialogL.setIdentity(); dialogR.setIdentity()
            vbMix = 0f
            crossfeedGain = 0f
            crosstalkCancelGain = 0f
            sideWidth = 1f
            normScale = 1f
            levelerEnabled = false
            return
        }

        val target = cfg.resolvedTarget()
        isSpeakers = target == "speakers"
        val surroundNorm = cfg.surroundPercent.coerceIn(0, 100) / 100f
        val heightNorm = cfg.heightPercent.coerceIn(0, 100) / 100f
        val dialogNorm = cfg.dialogPercent.coerceIn(0, 100) / 100f
        val vBassNorm = cfg.virtualBassPercent.coerceIn(0, 100) / 100f
        levelerEnabled = cfg.levelerEnabled

        if (isSpeakers) {
            hpfL.setHighPass(sr, 38f)
            hpfR.setHighPass(sr, 38f)
            val subDb = vBassNorm * 3.4f
            subShelfL.setLowShelf(sr, 82f, subDb)
            subShelfR.setLowShelf(sr, 82f, subDb)
            sideWidth = 1f + surroundNorm * 0.85f
            normScale = 1f / max(1f, 1f + (sideWidth - 1f) * 0.25f)
            crossfeedGain = 0f
            crosstalkCancelGain = surroundNorm * 0.34f
            delaySamples = (0.00018f * sr).roundToInt().coerceIn(1, ringSize - 2)
            heightL.setHighShelf(sr, 7500f, heightNorm * 4.8f)
            heightR.setHighShelf(sr, 7500f, heightNorm * 4.8f)
            airL.setHighShelf(sr, 12000f, heightNorm * 3.4f)
            airR.setHighShelf(sr, 12000f, heightNorm * 3.4f)
            dialogL.setPeaking(sr, 2500f, 1.15f, dialogNorm * 5.6f)
            dialogR.setPeaking(sr, 2500f, 1.15f, dialogNorm * 5.6f)
            vbLp.setLowPass(sr, 110f, 0.8f)
            vbBp.setBandPass(sr, 155f, 0.9f)
            vbDrive = 1.4f + vBassNorm * 4.2f
            vbMix = vBassNorm * 0.56f
        } else {
            hpfL.setHighPass(sr, 22f)
            hpfR.setHighPass(sr, 22f)
            val subDb = vBassNorm * 4.0f
            subShelfL.setLowShelf(sr, 58f, subDb)
            subShelfR.setLowShelf(sr, 58f, subDb)
            sideWidth = 1f + surroundNorm * 0.62f
            normScale = 1f / max(1f, 1f + (sideWidth - 1f) * 0.25f)
            crossfeedGain = 0.08f + surroundNorm * 0.20f
            crosstalkCancelGain = 0f
            delaySamples = (0.00048f * sr).roundToInt().coerceIn(1, ringSize - 2)
            val shadowAlpha = (2.0 * PI * 4600.0 / sr).toFloat()
            shadowCoeff = (shadowAlpha / (1f + shadowAlpha)).coerceIn(0.05f, 0.95f)
            heightL.setHighShelf(sr, 7500f, heightNorm * 4.2f)
            heightR.setHighShelf(sr, 7500f, heightNorm * 4.2f)
            airL.setHighShelf(sr, 12000f, heightNorm * 3.0f)
            airR.setHighShelf(sr, 12000f, heightNorm * 3.0f)
            dialogL.setPeaking(sr, 2500f, 1.15f, dialogNorm * 4.8f)
            dialogR.setPeaking(sr, 2500f, 1.15f, dialogNorm * 4.8f)
            vbLp.setLowPass(sr, 110f, 0.8f)
            vbBp.setBandPass(sr, 155f, 0.9f)
            vbDrive = 1.4f + vBassNorm * 2.1f
            vbMix = vBassNorm * 0.14f
        }
    }

    private fun bytesPerSample(encoding: Int): Int = when (encoding) {
        C.ENCODING_PCM_16BIT -> 2
        C.ENCODING_PCM_24BIT -> 3
        C.ENCODING_PCM_32BIT, C.ENCODING_PCM_FLOAT -> 4
        else -> 2
    }

    private fun readSampleFloat(buf: ByteBuffer, encoding: Int): Float = when (encoding) {
        C.ENCODING_PCM_16BIT -> buf.getShort() / 32768f
        C.ENCODING_PCM_FLOAT -> buf.getFloat().coerceIn(-1.5f, 1.5f)
        C.ENCODING_PCM_24BIT -> {
            val b0 = buf.get().toInt() and 0xFF
            val b1 = buf.get().toInt() and 0xFF
            val b2 = buf.get().toInt() // signed MSB in little-endian PCM24
            val v = (b2 shl 16) or (b1 shl 8) or b0
            v / 8388608f
        }
        C.ENCODING_PCM_32BIT -> buf.getInt() / 2147483648f
        else -> buf.getShort() / 32768f
    }

    private fun downmixFrameToStereo(buf: ByteBuffer, inChannels: Int, encoding: Int, outPair: FloatArray) {
        when (inChannels) {
            1 -> {
                val m = readSampleFloat(buf, encoding)
                outPair[0] = m
                outPair[1] = m
            }
            2 -> {
                outPair[0] = readSampleFloat(buf, encoding)
                outPair[1] = readSampleFloat(buf, encoding)
            }
            3 -> { // FL, FR, FC
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val fc = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * fc) * 0.72f
                outPair[1] = (fr + 0.7071f * fc) * 0.72f
            }
            4 -> { // FL, FR, BL, BR
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val bl = readSampleFloat(buf, encoding)
                val br = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * bl) * 0.72f
                outPair[1] = (fr + 0.7071f * br) * 0.72f
            }
            5 -> { // FL, FR, FC, BL, BR
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val fc = readSampleFloat(buf, encoding)
                val bl = readSampleFloat(buf, encoding)
                val br = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * fc + 0.7071f * bl) * 0.58f
                outPair[1] = (fr + 0.7071f * fc + 0.7071f * br) * 0.58f
            }
            6 -> { // 5.1: FL, FR, FC, LFE, BL/SL, BR/SR (ITU-R BS.775)
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val fc = readSampleFloat(buf, encoding)
                val lfe = readSampleFloat(buf, encoding)
                val sl = readSampleFloat(buf, encoding)
                val sr = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * fc + 0.7071f * sl + 0.50f * lfe) * 0.54f
                outPair[1] = (fr + 0.7071f * fc + 0.7071f * sr + 0.50f * lfe) * 0.54f
            }
            7 -> { // 6.1: FL, FR, FC, LFE, BC, SL, SR
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val fc = readSampleFloat(buf, encoding)
                val lfe = readSampleFloat(buf, encoding)
                val bc = readSampleFloat(buf, encoding)
                val sl = readSampleFloat(buf, encoding)
                val sr = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * fc + 0.60f * sl + 0.45f * bc + 0.45f * lfe) * 0.50f
                outPair[1] = (fr + 0.7071f * fc + 0.60f * sr + 0.45f * bc + 0.45f * lfe) * 0.50f
            }
            else -> { // 7.1: FL, FR, FC, LFE, BL, BR, SL, SR
                val fl = readSampleFloat(buf, encoding)
                val fr = readSampleFloat(buf, encoding)
                val fc = readSampleFloat(buf, encoding)
                val lfe = readSampleFloat(buf, encoding)
                val bl = readSampleFloat(buf, encoding)
                val br = readSampleFloat(buf, encoding)
                val sl = readSampleFloat(buf, encoding)
                val sr = readSampleFloat(buf, encoding)
                outPair[0] = (fl + 0.7071f * fc + 0.60f * sl + 0.50f * bl + 0.45f * lfe) * 0.48f
                outPair[1] = (fr + 0.7071f * fc + 0.60f * sr + 0.50f * br + 0.45f * lfe) * 0.48f
            }
        }
    }

    private val frameScratch = FloatArray(2)

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val latest = pendingConfig
        if (latest != appliedConfig) {
            recomputeCoefficients(latest, configuredRate)
        }

        val inChannels = configuredInputChannels
        val outChannels = configuredOutputChannels
        val encoding = configuredInputEncoding
        val inFrameBytes = inChannels * bytesPerSample(encoding)
        val numFrames = remaining / inFrameBytes
        if (numFrames <= 0) return

        val outBytes = numFrames * outChannels * 2
        val outBuffer = replaceOutputBuffer(outBytes)

        val directPcm16Passthrough = (encoding == C.ENCODING_PCM_16BIT && inChannels == outChannels)
        val alignedBytes = numFrames * inFrameBytes

        // Safe-mode pure ITU-R BS.775 stereo downmix (5.1/7.1 -> 2.0) with zero JNI or DSP overhead
        if (downmixOnly) {
            if (directPcm16Passthrough) {
                if (alignedBytes == remaining) {
                    outBuffer.put(inputBuffer)
                } else {
                    val savedLimit = inputBuffer.limit()
                    inputBuffer.limit(inputBuffer.position() + alignedBytes)
                    outBuffer.put(inputBuffer)
                    inputBuffer.limit(savedLimit)
                }
            } else {
                for (f in 0 until numFrames) {
                    downmixFrameToStereo(inputBuffer, inChannels, encoding, frameScratch)
                    if (outChannels == 1) {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    } else {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                        outBuffer.putShort((frameScratch[1].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    }
                }
            }
            outBuffer.flip()
            return
        }

        // Fast zero-copy direct-buffer path into C++17 NDK real-time DSP pipeline
        if (nativeEngine.isAvailable()) {
            if (directPcm16Passthrough) {
                if (alignedBytes == remaining) {
                    outBuffer.put(inputBuffer)
                } else {
                    val savedLimit = inputBuffer.limit()
                    inputBuffer.limit(inputBuffer.position() + alignedBytes)
                    outBuffer.put(inputBuffer)
                    inputBuffer.limit(savedLimit)
                }
            } else {
                for (f in 0 until numFrames) {
                    downmixFrameToStereo(inputBuffer, inChannels, encoding, frameScratch)
                    if (outChannels == 1) {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    } else {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                        outBuffer.putShort((frameScratch[1].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    }
                }
            }
            outBuffer.flip()
            nativeEngine.processPcm16Direct(outBuffer, 0, outBytes, outChannels)
            return
        }

        if (!latest.isActive() && !smartLimiterEnabled) {
            if (directPcm16Passthrough) {
                if (alignedBytes == remaining) {
                    outBuffer.put(inputBuffer)
                } else {
                    val savedLimit = inputBuffer.limit()
                    inputBuffer.limit(inputBuffer.position() + alignedBytes)
                    outBuffer.put(inputBuffer)
                    inputBuffer.limit(savedLimit)
                }
            } else {
                for (f in 0 until numFrames) {
                    downmixFrameToStereo(inputBuffer, inChannels, encoding, frameScratch)
                    if (outChannels == 1) {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    } else {
                        outBuffer.putShort((frameScratch[0].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                        outBuffer.putShort((frameScratch[1].coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                    }
                }
            }
            outBuffer.flip()
            return
        }

        if (outChannels == 2) {
            for (f in 0 until numFrames) {
                downmixFrameToStereo(inputBuffer, inChannels, encoding, frameScratch)
                val rawL = frameScratch[0]
                val rawR = frameScratch[1]

                val cleanL = hpfL.process(rawL)
                val cleanR = hpfR.process(rawR)

                // Parallel Virtual Bass from sub-bass mono sum (gives real punch on speakers)
                val vbSignal = if (vbMix > 0.001f) {
                    val subMono = vbLp.process((cleanL + cleanR) * 0.5f)
                    val shaped = (fastTanh(subMono * vbDrive) + 0.28f * subMono * subMono).coerceIn(-1f, 1f)
                    vbBp.process(shaped) * vbMix
                } else {
                    0f
                }

                val bassL = subShelfL.process(cleanL)
                val bassR = subShelfR.process(cleanR)

                // Mid/Side expansion
                val mid = (bassL + bassR) * 0.5f
                val side = (bassL - bassR) * 0.5f
                var lOut = (mid + side * sideWidth) * normScale
                var rOut = (mid - side * sideWidth) * normScale

                // Write to delay ring buffer before crossfeed/crosstalk read
                delayL[ringWriteIdx] = bassL
                delayR[ringWriteIdx] = bassR
                val readIdx = (ringWriteIdx - delaySamples) and ringMask
                val delayedL = delayL[readIdx]
                val delayedR = delayR[readIdx]
                ringWriteIdx = (ringWriteIdx + 1) and ringMask

                if (crossfeedGain > 0f) {
                    shadowL += shadowCoeff * (delayedL - shadowL)
                    shadowR += shadowCoeff * (delayedR - shadowR)
                    lOut += shadowR * crossfeedGain
                    rOut += shadowL * crossfeedGain
                } else if (crosstalkCancelGain > 0f) {
                    lOut -= delayedR * crosstalkCancelGain
                    rOut -= delayedL * crosstalkCancelGain
                }

                // Height + Air + Dialogue + Virtual Bass sum
                lOut = dialogL.process(airL.process(heightL.process(lOut))) + vbSignal
                rOut = dialogR.process(airR.process(heightR.process(rOut))) + vbSignal

                // Intelligent Volume Leveler
                if (levelerEnabled) {
                    val peak = max(abs(lOut), abs(rOut))
                    val coeff = if (peak > levelerEnv) attackCoeff else releaseCoeff
                    levelerEnv += coeff * (peak - levelerEnv)
                    val targetRms = 0.26f
                    val gain = (targetRms / max(0.055f, levelerEnv)).coerceIn(0.68f, if (isSpeakers) 1.55f else 1.32f)
                    lOut *= gain
                    rOut *= gain
                }

                // Smart Soft-Knee Limiter
                if (smartLimiterEnabled) {
                    lOut = softLimit(lOut)
                    rOut = softLimit(rOut)
                }

                outBuffer.putShort((lOut.coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
                outBuffer.putShort((rOut.coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
            }
        } else {
            // Mono stream processing
            for (f in 0 until numFrames) {
                val raw = readSampleFloat(inputBuffer, encoding)
                val clean = hpfL.process(raw)
                val vbSignal = if (vbMix > 0.001f) {
                    val subMono = vbLp.process(clean)
                    val shaped = (fastTanh(subMono * vbDrive) + 0.28f * subMono * subMono).coerceIn(-1f, 1f)
                    vbBp.process(shaped) * vbMix
                } else {
                    0f
                }
                var out = dialogL.process(airL.process(heightL.process(subShelfL.process(clean)))) + vbSignal
                if (levelerEnabled) {
                    val peak = abs(out)
                    val coeff = if (peak > levelerEnv) attackCoeff else releaseCoeff
                    levelerEnv += coeff * (peak - levelerEnv)
                    val gain = (0.26f / max(0.055f, levelerEnv)).coerceIn(0.68f, if (isSpeakers) 1.55f else 1.32f)
                    out *= gain
                }
                if (smartLimiterEnabled) {
                    out = softLimit(out)
                }
                outBuffer.putShort((out.coerceIn(-1f, 1f) * 32767f).roundToInt().toShort())
            }
        }

        outBuffer.flip()
    }

    private fun fastTanh(x: Float): Float {
        if (x >= 3f) return 1f
        if (x <= -3f) return -1f
        val x2 = x * x
        return x * (27f + x2) / (27f + 9f * x2)
    }

    private fun softLimit(sample: Float): Float {
        val absVal = abs(sample)
        if (absVal <= 0.88f) return sample
        val sign = if (sample >= 0f) 1f else -1f
        val excess = absVal - 0.88f
        return sign * (0.88f + 0.11f * fastTanh(excess * 5.0f))
    }
}
