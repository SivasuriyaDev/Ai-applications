package com.mxclone.player.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.util.AttributeSet
import android.view.View
import androidx.core.content.ContextCompat
import com.mxclone.player.R
import com.mxclone.player.audio.DspConstants
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

/**
 * Hardware-accelerated Canvas view rendering:
 * - Real-time logarithmic FFT magnitude bars (20 Hz -> 20 kHz)
 * - Smooth 64-point 10-band RBJ Equalizer frequency response curve (-12 dB -> +12 dB)
 */
class DspVisualizerView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var spectrumDb = FloatArray(DspConstants.SPECTRUM_BINS) { -96f }
    private var eqResponseDb = FloatArray(DspConstants.FREQ_RESPONSE_POINTS) { 0f }
    private var sampleRateHz = 48000f

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ContextCompat.getColor(context, R.color.mx_surface)
        style = Paint.Style.FILL
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ContextCompat.getColor(context, R.color.mx_glass_stroke)
        strokeWidth = 1.5f
        style = Paint.Style.STROKE
        pathEffect = DashPathEffect(floatArrayOf(6f, 6f), 0f)
    }
    private val zeroLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0x40FFFFFF
        strokeWidth = 2f
        style = Paint.Style.STROKE
    }
    private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val curvePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ContextCompat.getColor(context, R.color.mx_cyan)
        strokeWidth = 5f
        style = Paint.Style.STROKE
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val curveFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ContextCompat.getColor(context, R.color.mx_text_muted)
        textSize = 24f
    }

    private val curvePath = Path()
    private val fillPath = Path()

    fun updateData(spectrum: FloatArray, eqResponse: FloatArray, sampleRate: Float) {
        if (spectrum.size == DspConstants.SPECTRUM_BINS) {
            System.arraycopy(spectrum, 0, spectrumDb, 0, spectrum.size)
        }
        if (eqResponse.size == DspConstants.FREQ_RESPONSE_POINTS) {
            System.arraycopy(eqResponse, 0, eqResponseDb, 0, eqResponse.size)
        }
        sampleRateHz = max(8000f, sampleRate)
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        barPaint.shader = LinearGradient(
            0f, h.toFloat(), 0f, 0f,
            intArrayOf(
                0x6610B981,
                0xAA22D3EE.toInt(),
                0xDDF59E0B.toInt()
            ),
            null,
            Shader.TileMode.CLAMP
        )
        curveFillPaint.shader = LinearGradient(
            0f, 0f, 0f, h.toFloat(),
            intArrayOf(0x3822D3EE, 0x0522D3EE),
            null,
            Shader.TileMode.CLAMP
        )
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 4f || h <= 4f) return

        canvas.drawRoundRect(0f, 0f, w, h, 24f, 24f, bgPaint)

        val padL = 18f
        val padR = 18f
        val padT = 18f
        val padB = 34f
        val plotW = (w - padL - padR).coerceAtLeast(10f)
        val plotH = (h - padT - padB).coerceAtLeast(10f)
        val midY = padT + plotH * 0.5f

        // Vertical log frequency guides: 100Hz, 1kHz, 10kHz
        val guideFreqs = floatArrayOf(100f, 1000f, 10000f)
        val guideLabels = arrayOf("100", "1k", "10k")
        val logMin = ln(20f)
        val logSpan = ln(20000f) - logMin

        for (i in guideFreqs.indices) {
            val t = ((ln(guideFreqs[i]) - logMin) / logSpan).coerceIn(0f, 1f)
            val gx = padL + t * plotW
            canvas.drawLine(gx, padT, gx, padT + plotH, gridPaint)
            canvas.drawText(guideLabels[i], gx - 14f, h - 8f, labelPaint)
        }

        // Horizontal +6, 0, -6 dB lines
        canvas.drawLine(padL, padT + plotH * 0.25f, padL + plotW, padT + plotH * 0.25f, gridPaint)
        canvas.drawLine(padL, midY, padL + plotW, midY, zeroLinePaint)
        canvas.drawLine(padL, padT + plotH * 0.75f, padL + plotW, padT + plotH * 0.75f, gridPaint)

        // FFT spectrum bars (40 log-spaced display columns)
        val numBars = 40
        val barSlot = plotW / numBars
        val barW = max(3f, barSlot * 0.68f)
        val fftSize = DspConstants.SPECTRUM_BINS * 2
        val binHz = sampleRateHz / fftSize.toFloat()

        for (b in 0 until numBars) {
            val t0 = b.toFloat() / numBars
            val t1 = (b + 1).toFloat() / numBars
            val f0 = 20f * kotlin.math.exp(t0 * logSpan)
            val f1 = 20f * kotlin.math.exp(t1 * logSpan)
            val binStart = max(1, (f0 / binHz).toInt())
            val binEnd = min(DspConstants.SPECTRUM_BINS - 1, max(binStart, (f1 / binHz).toInt()))
            var peakDb = -96f
            for (k in binStart..binEnd) {
                if (spectrumDb[k] > peakDb) peakDb = spectrumDb[k]
            }
            val norm = ((peakDb + 84f) / 84f).coerceIn(0f, 1f)
            val bx = padL + b * barSlot + (barSlot - barW) * 0.5f
            val by = padT + plotH * (1f - norm)
            if (norm > 0.01f) {
                canvas.drawRoundRect(bx, by, bx + barW, padT + plotH, 4f, 4f, barPaint)
            }
        }

        // EQ frequency response curve (-14dB..+14dB scaled cleanly)
        curvePath.reset()
        fillPath.reset()
        val maxRangeDb = 14f
        for (i in eqResponseDb.indices) {
            val t = i.toFloat() / (eqResponseDb.size - 1).coerceAtLeast(1)
            val x = padL + t * plotW
            val db = eqResponseDb[i].coerceIn(-maxRangeDb, maxRangeDb)
            val y = midY - (db / maxRangeDb) * (plotH * 0.46f)
            if (i == 0) {
                curvePath.moveTo(x, y)
                fillPath.moveTo(x, midY)
                fillPath.lineTo(x, y)
            } else {
                curvePath.lineTo(x, y)
                fillPath.lineTo(x, y)
            }
        }
        fillPath.lineTo(padL + plotW, midY)
        fillPath.close()

        canvas.drawPath(fillPath, curveFillPaint)
        canvas.drawPath(curvePath, curvePaint)
    }
}
