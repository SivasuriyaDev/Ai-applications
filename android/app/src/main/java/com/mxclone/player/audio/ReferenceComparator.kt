package com.mxclone.player.audio

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

data class DecodedWav(
    val sampleRate: Int,
    val channels: Int,
    val numFrames: Int,
    val interleavedStereo: FloatArray
)

data class ComparisonReport(
    val referenceRmsDb: Float,
    val processedRmsDb: Float,
    val rmsDeltaDb: Float,
    val referenceCrestDb: Float,
    val processedCrestDb: Float,
    val stereoWidthDelta: Float,
    val subBassDeltaDb: Float,
    val midBandDeltaDb: Float,
    val brillianceDeltaDb: Float,
    val spectralSimilarityPercent: Float
)

/**
 * Pure Kotlin WAV PCM decoder + scientific A/B reference vs processed spectral comparator.
 * Supports 16-bit PCM, 24-bit PCM, and 32-bit IEEE float WAV files for scientific Samsung reference benchmarking.
 */
object ReferenceComparator {

    fun parseWav(bytes: ByteArray): DecodedWav? {
        if (bytes.size < 44) return null
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (bb.getInt(0) != 0x46464952 || bb.getInt(8) != 0x45564157) return null // RIFF / WAVE

        var audioFormat = 1
        var channels = 2
        var sampleRate = 48000
        var bitsPerSample = 16
        var dataOffset = -1
        var dataSize = 0

        var pos = 12
        while (pos + 8 <= bytes.size) {
            val chunkId = bb.getInt(pos)
            val chunkSize = bb.getInt(pos + 4).coerceAtLeast(0)
            val payloadPos = pos + 8
            if (payloadPos + chunkSize > bytes.size) break

            when (chunkId) {
                0x20746d66 -> { // "fmt "
                    if (chunkSize >= 16) {
                        audioFormat = bb.getShort(payloadPos).toInt() and 0xFFFF
                        channels = (bb.getShort(payloadPos + 2).toInt() and 0xFFFF).coerceIn(1, 8)
                        sampleRate = bb.getInt(payloadPos + 4).coerceIn(8000, 192000)
                        bitsPerSample = bb.getShort(payloadPos + 14).toInt() and 0xFFFF
                    }
                }
                0x61746164 -> { // "data"
                    dataOffset = payloadPos
                    dataSize = chunkSize
                    break
                }
            }
            pos = payloadPos + chunkSize + (chunkSize and 1)
        }

        if (dataOffset < 0 || dataSize <= 0) return null
        val bytesPerSample = (bitsPerSample / 8).coerceAtLeast(1)
        val bytesPerFrame = bytesPerSample * channels
        val maxFrames = min(dataSize / bytesPerFrame, sampleRate * 45) // cap at 45s for memory safety
        val stereo = FloatArray(maxFrames * 2)

        for (f in 0 until maxFrames) {
            val frameBase = dataOffset + f * bytesPerFrame
            var l = 0f
            var r = 0f
            for (c in 0 until min(2, channels)) {
                val sOff = frameBase + c * bytesPerSample
                val v = when {
                    audioFormat == 3 && bitsPerSample == 32 -> bb.getFloat(sOff).coerceIn(-1f, 1f)
                    bitsPerSample == 16 -> bb.getShort(sOff) / 32768f
                    bitsPerSample == 24 -> {
                        val b0 = bytes[sOff].toInt() and 0xFF
                        val b1 = bytes[sOff + 1].toInt() and 0xFF
                        val b2 = bytes[sOff + 2].toInt()
                        ((b2 shl 16) or (b1 shl 8) or b0) / 8388608f
                    }
                    else -> 0f
                }
                if (c == 0) l = v else r = v
            }
            if (channels == 1) r = l
            stereo[f * 2] = l
            stereo[f * 2 + 1] = r
        }

        return DecodedWav(sampleRate, channels, maxFrames, stereo)
    }

    fun compareSignals(refStereo: FloatArray, procStereo: FloatArray, sampleRate: Int): ComparisonReport {
        val frames = min(refStereo.size, procStereo.size) / 2
        if (frames <= 256) {
            return ComparisonReport(-60f, -60f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 100f)
        }

        var refSq = 0.0
        var procSq = 0.0
        var refPeak = 1e-6f
        var procPeak = 1e-6f
        var refMidSq = 0.0
        var refSideSq = 0.0
        var procMidSq = 0.0
        var procSideSq = 0.0

        for (i in 0 until frames) {
            val rl = refStereo[i * 2]
            val rr = refStereo[i * 2 + 1]
            val pl = procStereo[i * 2]
            val pr = procStereo[i * 2 + 1]

            refSq += (rl * rl + rr * rr) * 0.5
            procSq += (pl * pl + pr * pr) * 0.5
            refPeak = max(refPeak, max(abs(rl), abs(rr)))
            procPeak = max(procPeak, max(abs(pl), abs(pr)))

            val rm = (rl + rr) * 0.5f
            val rs = (rl - rr) * 0.5f
            val pm = (pl + pr) * 0.5f
            val ps = (pl - pr) * 0.5f
            refMidSq += rm * rm
            refSideSq += rs * rs
            procMidSq += pm * pm
            procSideSq += ps * ps
        }

        val refRms = sqrt(refSq / frames).toFloat()
        val procRms = sqrt(procSq / frames).toFloat()
        val refRmsDb = 20f * log10(max(1e-6f, refRms))
        val procRmsDb = 20f * log10(max(1e-6f, procRms))
        val refCrest = 20f * log10(refPeak / max(1e-6f, refRms))
        val procCrest = 20f * log10(procPeak / max(1e-6f, procRms))

        val refSideRatio = sqrt(refSideSq / max(1e-9, refMidSq + refSideSq)).toFloat()
        val procSideRatio = sqrt(procSideSq / max(1e-9, procMidSq + procSideSq)).toFloat()

        // 512-pt averaged FFT spectral bands
        val fftN = 512
        val refBins = FloatArray(fftN / 2)
        val procBins = FloatArray(fftN / 2)
        val hops = max(1, min(12, frames / fftN))
        val step = max(1, (frames - fftN) / hops)
        for (h in 0 until hops) {
            val start = h * step
            accumulateFftMag(refStereo, start, fftN, refBins)
            accumulateFftMag(procStereo, start, fftN, procBins)
        }

        val binHz = sampleRate.toFloat() / fftN.toFloat()
        var subRef = 1e-6f; var subProc = 1e-6f
        var midRef = 1e-6f; var midProc = 1e-6f
        var hiRef = 1e-6f; var hiProc = 1e-6f
        var dot = 0.0; var normR = 0.0; var normP = 0.0

        for (b in 1 until fftN / 2) {
            val hz = b * binHz
            val rv = refBins[b] / hops
            val pv = procBins[b] / hops
            dot += rv * pv
            normR += rv * rv
            normP += pv * pv
            when {
                hz < 180f -> { subRef += rv; subProc += pv }
                hz in 500f..3500f -> { midRef += rv; midProc += pv }
                hz > 6000f -> { hiRef += rv; hiProc += pv }
            }
        }

        val cosineSim = (dot / max(1e-9, sqrt(normR * normP))).toFloat().coerceIn(0f, 1f) * 100f

        return ComparisonReport(
            referenceRmsDb = refRmsDb,
            processedRmsDb = procRmsDb,
            rmsDeltaDb = procRmsDb - refRmsDb,
            referenceCrestDb = refCrest,
            processedCrestDb = procCrest,
            stereoWidthDelta = (procSideRatio - refSideRatio) * 100f,
            subBassDeltaDb = 20f * log10(max(1e-5f, subProc) / max(1e-5f, subRef)),
            midBandDeltaDb = 20f * log10(max(1e-5f, midProc) / max(1e-5f, midRef)),
            brillianceDeltaDb = 20f * log10(max(1e-5f, hiProc) / max(1e-5f, hiRef)),
            spectralSimilarityPercent = cosineSim
        )
    }

    private fun accumulateFftMag(stereo: FloatArray, frameOffset: Int, n: Int, outBins: FloatArray) {
        val re = FloatArray(n)
        val im = FloatArray(n)
        for (i in 0 until n) {
            val w = 0.5f * (1f - cos(2.0 * PI * i / (n - 1)).toFloat())
            val idx = (frameOffset + i) * 2
            re[i] = ((stereo[idx] + stereo[idx + 1]) * 0.5f) * w
        }

        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val tr = re[i]; re[i] = re[j]; re[j] = tr
            }
        }

        var len = 2
        while (len <= n) {
            val ang = -2.0 * PI / len
            val wLenRe = cos(ang).toFloat()
            val wLenIm = sin(ang).toFloat()
            var i = 0
            while (i < n) {
                var wRe = 1f
                var wIm = 0f
                for (k in 0 until len / 2) {
                    val uRe = re[i + k]
                    val uIm = im[i + k]
                    val pRe = re[i + k + len / 2] * wRe - im[i + k + len / 2] * wIm
                    val pIm = re[i + k + len / 2] * wIm + im[i + k + len / 2] * wRe
                    re[i + k] = uRe + pRe
                    im[i + k] = uIm + pIm
                    re[i + k + len / 2] = uRe - pRe
                    im[i + k + len / 2] = uIm - pIm
                    val nextRe = wRe * wLenRe - wIm * wLenIm
                    wIm = wRe * wLenIm + wIm * wLenRe
                    wRe = nextRe
                }
                i += len
            }
            len = len shl 1
        }

        val scale = 2f / n
        for (b in 0 until n / 2) {
            outBins[b] += sqrt(re[b] * re[b] + im[b] * im[b]) * scale
        }
    }
}
