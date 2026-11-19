package com.mxclone.player.audio

import java.nio.ByteBuffer

/**
 * Thread-safe JNI wrapper around the C++17 NDK + Google Oboe DSP engine (`libmx_dsp_engine.so`).
 * Every method guards against missing native library or released handles cleanly.
 */
class NativeDspEngine {

    companion object {
        @Volatile
        var isNativeLibraryLoaded: Boolean = false
            private set

        init {
            isNativeLibraryLoaded = try {
                System.loadLibrary("mx_dsp_engine")
                true
            } catch (_: UnsatisfiedLinkError) {
                false
            }
        }
    }

    @Volatile
    private var nativeHandle: Long = if (isNativeLibraryLoaded) nativeCreateEngine() else 0L

    private val metricsScratch = FloatArray(12)
    private val spectrumScratch = FloatArray(DspConstants.SPECTRUM_BINS)
    private val eqRespScratch = FloatArray(DspConstants.FREQ_RESPONSE_POINTS)
    private val oboeStatusScratch = IntArray(4)

    fun isAvailable(): Boolean = isNativeLibraryLoaded && nativeHandle != 0L

    fun prepare(sampleRate: Float, numChannels: Int) {
        val h = nativeHandle
        if (h != 0L) {
            nativePrepare(h, sampleRate, numChannels)
        }
    }

    fun reset() {
        val h = nativeHandle
        if (h != 0L) {
            nativeReset(h)
        }
    }

    fun applyConfig(state: DspEngineState) {
        val h = nativeHandle
        if (h == 0L) return

        val scalars = FloatArray(64)
        scalars[0] = if (state.globalBypass) 1f else 0f
        scalars[1] = state.profileId.toFloat()
        scalars[2] = state.masterInputGainDb
        scalars[3] = state.masterOutputGainDb
        scalars[4] = state.volumeBoostPercent.toFloat()

        scalars[5] = if (state.eqEnabled) 1f else 0f
        scalars[6] = if (state.eqHpfEnabled) 1f else 0f
        scalars[7] = state.eqHpfFreqHz
        scalars[8] = if (state.eqLpfEnabled) 1f else 0f
        scalars[9] = state.eqLpfFreqHz

        scalars[10] = if (state.bassEnabled) 1f else 0f
        scalars[11] = state.bassMode.toFloat()
        scalars[12] = state.bassIntensity
        scalars[13] = state.bassFrequencyHz
        scalars[14] = state.bassHarmonics
        scalars[15] = state.bassSaturation
        scalars[16] = state.bassBlend
        scalars[17] = state.bassOutputGainDb
        scalars[18] = state.subBassLevel

        scalars[19] = if (state.tubeEnabled) 1f else 0f
        scalars[20] = state.tubeMode.toFloat()
        scalars[21] = state.tubeDrive
        scalars[22] = state.tubeBias
        scalars[23] = state.tubeHarmonicBlend
        scalars[24] = state.tubeInputGainDb
        scalars[25] = state.tubeOutputGainDb

        scalars[26] = if (state.spatialEnabled) 1f else 0f
        scalars[27] = state.spatialMode.toFloat()
        scalars[28] = state.outputTarget.toFloat()
        scalars[29] = state.detectedOutput.toFloat()
        scalars[30] = state.stereoWidth
        scalars[31] = state.centerImage
        scalars[32] = state.sideGain
        scalars[33] = state.phaseDecorrelation
        scalars[34] = state.spatialIntensity
        scalars[35] = state.heightAir
        scalars[36] = state.dialogClarity

        scalars[37] = if (state.reverbEnabled) 1f else 0f
        scalars[38] = state.reverbPreset.toFloat()
        scalars[39] = state.reverbRoomSize
        scalars[40] = state.reverbDecaySec
        scalars[41] = state.reverbDamping
        scalars[42] = state.reverbPreDelayMs
        scalars[43] = state.reverbWetLevel
        scalars[44] = state.reverbDryLevel
        scalars[45] = state.reverbWidth

        scalars[46] = if (state.hearingEnabled) 1f else 0f
        scalars[47] = if (state.compressorEnabled) 1f else 0f

        scalars[48] = state.compressorMode.toFloat()
        scalars[49] = if (state.compressorRmsDetection) 1f else 0f
        scalars[50] = state.compThresholdDb
        scalars[51] = state.compRatio
        scalars[52] = state.compAttackMs
        scalars[53] = state.compReleaseMs
        scalars[54] = state.compKneeDb
        scalars[55] = state.compMakeupDb

        scalars[56] = if (state.limiterEnabled) 1f else 0f
        scalars[57] = state.limiterCeilingDb
        scalars[58] = state.limiterReleaseMs
        scalars[59] = if (state.limiterSoftClip) 1f else 0f
        scalars[60] = if (state.adaptiveEnabled) 1f else 0f
        scalars[61] = state.adaptiveStrength.coerceIn(0f, 1f)
        scalars[62] = state.theaterSubSeparation.coerceIn(0f, 1f)
        scalars[63] = state.instrumentClarity.coerceIn(0f, 1f)

        val freqs = FloatArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.eqFreqsHz.getOrElse(i) { DspConstants.DEFAULT_EQ_FREQS[i] }
        }
        val gains = FloatArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.eqGainsDb.getOrElse(i) { 0f }
        }
        val qArr = FloatArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.eqQ.getOrElse(i) { DspConstants.DEFAULT_EQ_Q[i] }
        }
        val shapes = IntArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.eqShapes.getOrElse(i) { DspConstants.DEFAULT_EQ_SHAPES[i] }
        }
        val hLeft = FloatArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.hearingLeftDb.getOrElse(i) { 0f }
        }
        val hRight = FloatArray(DspConstants.NUM_EQ_BANDS) { i ->
            state.hearingRightDb.getOrElse(i) { 0f }
        }
        val order = IntArray(DspConstants.NUM_MODULES) { i ->
            state.moduleOrder.getOrElse(i) { i }
        }

        nativeApplyConfig(h, scalars, freqs, gains, qArr, shapes, hLeft, hRight, order)
    }

    fun applyProfile(profileId: Int) {
        val h = nativeHandle
        if (h != 0L) {
            nativeApplyProfile(h, profileId)
        }
    }

    fun processPcm16Direct(directBuffer: ByteBuffer, byteOffset: Int, numBytes: Int, channels: Int) {
        val h = nativeHandle
        if (h != 0L && directBuffer.isDirect && numBytes > 0) {
            nativeProcessPcm16Direct(h, directBuffer, byteOffset, numBytes, channels)
        }
    }

    fun readAnalysis(fromOboe: Boolean = false): DspAnalysisSnapshot {
        val h = nativeHandle
        if (h == 0L) return DspAnalysisSnapshot()
        val clips = nativeGetAnalysis(h, fromOboe, metricsScratch, spectrumScratch, eqRespScratch)
        return DspAnalysisSnapshot(
            peakL = metricsScratch[0],
            peakR = metricsScratch[1],
            rmsL = metricsScratch[2],
            rmsR = metricsScratch[3],
            peakDb = metricsScratch[4],
            rmsDb = metricsScratch[5],
            lufsMomentary = metricsScratch[6],
            stereoCorrelation = metricsScratch[7],
            dynamicRangeDb = metricsScratch[8],
            compressorGainReductionDb = metricsScratch[9],
            thdEstimatePercent = metricsScratch[10],
            sampleRateHz = metricsScratch[11],
            clipCount = clips,
            spectrumDb = spectrumScratch.copyOf(),
            eqResponseDb = eqRespScratch.copyOf()
        )
    }

    fun resetClipCounter() {
        val h = nativeHandle
        if (h != 0L) nativeResetClipCounter(h)
    }

    fun startOboe(sampleRate: Int = 48000): Boolean {
        val h = nativeHandle
        return if (h != 0L) nativeStartOboe(h, sampleRate) else false
    }

    fun stopOboe() {
        val h = nativeHandle
        if (h != 0L) nativeStopOboe(h)
    }

    fun configureTestSignal(
        signalType: Int,
        freqHz: Float,
        ampDb: Float,
        earBalance: Float,
        passThroughDsp: Boolean
    ) {
        val h = nativeHandle
        if (h != 0L) {
            nativeConfigureTestSignal(h, signalType, freqHz, ampDb, earBalance, passThroughDsp)
        }
    }

    fun loadOboeReferencePcm(interleavedStereo: FloatArray, numFrames: Int, sourceSampleRate: Int) {
        val h = nativeHandle
        if (h != 0L && numFrames > 0) {
            nativeLoadOboeReferencePcm(h, interleavedStereo, numFrames, sourceSampleRate)
        }
    }

    fun setOboeSourceMode(mode: Int, abBypass: Boolean, loop: Boolean) {
        val h = nativeHandle
        if (h != 0L) nativeSetOboeSourceMode(h, mode, abBypass, loop)
    }

    fun getOboeStatus(): IntArray {
        val h = nativeHandle
        if (h != 0L) {
            nativeGetOboeStatus(h, oboeStatusScratch)
        } else {
            oboeStatusScratch.fill(0)
        }
        return oboeStatusScratch.copyOf()
    }

    fun release() {
        val h = nativeHandle
        nativeHandle = 0L
        if (h != 0L) {
            nativeDestroyEngine(h)
        }
    }

    private external fun nativeCreateEngine(): Long
    private external fun nativeDestroyEngine(handle: Long)
    private external fun nativePrepare(handle: Long, sampleRate: Float, numChannels: Int)
    private external fun nativeReset(handle: Long)
    private external fun nativeApplyConfig(
        handle: Long,
        scalars48: FloatArray,
        eqFreqs10: FloatArray,
        eqGains10: FloatArray,
        eqQ10: FloatArray,
        eqShapes10: IntArray,
        hearingLeft10: FloatArray,
        hearingRight10: FloatArray,
        moduleOrder8: IntArray
    )
    private external fun nativeApplyProfile(handle: Long, profileId: Int)
    private external fun nativeProcessPcm16Direct(
        handle: Long,
        directBuffer: ByteBuffer,
        byteOffset: Int,
        numBytes: Int,
        channels: Int
    )
    private external fun nativeGetAnalysis(
        handle: Long,
        fromOboe: Boolean,
        metricsOut12: FloatArray,
        spectrumOut256: FloatArray,
        eqResponseOut64: FloatArray
    ): Long
    private external fun nativeResetClipCounter(handle: Long)
    private external fun nativeStartOboe(handle: Long, sampleRate: Int): Boolean
    private external fun nativeStopOboe(handle: Long)
    private external fun nativeConfigureTestSignal(
        handle: Long,
        signalType: Int,
        freqHz: Float,
        ampDb: Float,
        earBalance: Float,
        passThroughDsp: Boolean
    )
    private external fun nativeLoadOboeReferencePcm(
        handle: Long,
        interleavedStereo: FloatArray,
        numFrames: Int,
        sourceSampleRate: Int
    )
    private external fun nativeSetOboeSourceMode(handle: Long, mode: Int, abBypass: Boolean, loop: Boolean)
    private external fun nativeGetOboeStatus(handle: Long, statusOut4: IntArray)
}
