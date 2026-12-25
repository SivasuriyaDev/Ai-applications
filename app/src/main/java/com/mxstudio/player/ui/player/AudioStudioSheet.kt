package com.mxstudio.player.ui.player

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Equalizer
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.Hearing
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SpatialAudioOff
import androidx.compose.material.icons.filled.Speaker
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.SurroundSound
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.mxstudio.player.model.BassMode
import com.mxstudio.player.model.CompressorMode
import com.mxstudio.player.model.DspEngineState
import com.mxstudio.player.model.DspModuleId
import com.mxstudio.player.model.DspPresets
import com.mxstudio.player.model.ReverbPresetId
import com.mxstudio.player.model.SpatialMode
import com.mxstudio.player.model.TestSignalType
import com.mxstudio.player.model.TubeMode
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxAmberLight
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxBorderStrong
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxEmerald
import com.mxstudio.player.ui.theme.MxRose
import com.mxstudio.player.ui.theme.MxSlateDark
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary
import com.mxstudio.player.ui.theme.MxViolet
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

private val DSP_TABS = listOf(
    "Presets", "10-Band EQ", "Bass Engine", "Tube Amp", "Spatial Stage",
    "Concert Hall", "Hearing L/R", "Dynamics", "Pipeline", "Test Signals"
)

@Composable
fun AudioStudioSheet(
    state: DspEngineState,
    isPlaying: Boolean,
    activeTestSignal: TestSignalType?,
    onUpdateState: (DspEngineState) -> Unit,
    onToggleTestSignal: (TestSignalType) -> Unit,
    onClose: () -> Unit
) {
    BackHandler { onClose() }
    var selectedTab by remember { mutableIntStateOf(0) }

    Surface(
        color = MxCanvas,
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top Studio Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MxSurface1)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Brush.linearGradient(listOf(MxAmber.copy(alpha = 0.25f), MxCyan.copy(alpha = 0.2f))))
                        .border(1.dp, MxAmber.copy(alpha = 0.4f), RoundedCornerShape(12.dp)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(Icons.Default.GraphicEq, contentDescription = null, tint = MxAmber)
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        "MX Audio DSP Studio",
                        style = MaterialTheme.typography.titleMedium,
                        color = MxTextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        if (state.masterBypass) "BYPASSED · Unity Path" else "${DspPresets.ALL_PROFILES.find { it.id == state.profileId }?.name ?: "Custom"} · 48kHz Real-Time",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (state.masterBypass) MxRose else MxCyan,
                        maxLines = 1
                    )
                }
                IconButton(
                    onClick = { onUpdateState(state.copy(masterBypass = !state.masterBypass)) },
                    modifier = Modifier.testTag("dsp_bypass_button")
                ) {
                    Icon(
                        Icons.Default.PowerSettingsNew,
                        contentDescription = "Toggle DSP Bypass",
                        tint = if (state.masterBypass) MxTextMuted else MxEmerald
                    )
                }
                IconButton(
                    onClick = { onUpdateState(DspEngineState()) },
                    modifier = Modifier.testTag("dsp_reset_button")
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "Reset DSP", tint = MxTextSecondary)
                }
                IconButton(
                    onClick = onClose,
                    modifier = Modifier.testTag("dsp_close_button")
                ) {
                    Icon(Icons.Default.Close, contentDescription = "Close Audio Studio", tint = MxTextPrimary)
                }
            }

            // Live Frequency & Spectrum Canvas
            DspSpectrumVisualizer(
                state = state,
                isAnimating = isPlaying || activeTestSignal != null,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(110.dp)
                    .padding(horizontal = 16.dp, vertical = 8.dp)
            )

            // Tab Strip
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                DSP_TABS.forEachIndexed { idx, label ->
                    val selected = selectedTab == idx
                    FilterChip(
                        selected = selected,
                        onClick = { selectedTab = idx },
                        label = { Text(label, style = MaterialTheme.typography.labelMedium) },
                        modifier = Modifier.testTag("dsp_tab_$idx"),
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                            selectedLabelColor = MxAmberLight,
                            containerColor = MxSurface2,
                            labelColor = MxTextSecondary
                        )
                    )
                }
            }

            // Tab Body
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                when (selectedTab) {
                    0 -> PresetsTab(state, onUpdateState)
                    1 -> EqualizerTab(state, onUpdateState)
                    2 -> BassEngineTab(state, onUpdateState)
                    3 -> TubeAmpTab(state, onUpdateState)
                    4 -> SpatialStageTab(state, onUpdateState)
                    5 -> ConcertHallTab(state, onUpdateState)
                    6 -> HearingCalibrationTab(state, onUpdateState)
                    7 -> DynamicsTab(state, onUpdateState)
                    8 -> PipelineOrderTab(state, onUpdateState)
                    9 -> TestSignalsTab(activeTestSignal, onToggleTestSignal)
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun DspSpectrumVisualizer(
    state: DspEngineState,
    isAnimating: Boolean,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "spectrum")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2f * PI).toFloat(),
        animationSpec = infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Restart),
        label = "phase"
    )

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(MxSurface1)
            .border(1.dp, MxBorderStrong, RoundedCornerShape(16.dp))
            .padding(10.dp)
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            val midY = h * 0.52f

            // Grid zero line
            drawLine(
                color = MxBorderStrong,
                start = Offset(0f, midY),
                end = Offset(w, midY),
                strokeWidth = 1.dp.toPx()
            )

            // Spectrum bars
            val bars = 32
            val barSpace = w / bars
            val barWidth = barSpace * 0.56f
            for (i in 0 until bars) {
                val bandIdx = (i * 10 / bars).coerceIn(0, 9)
                val eqBoost = if (state.masterBypass || !state.eqEnabled) 0f else state.eqGains[bandIdx]
                val normEq = ((eqBoost + 12f) / 24f).coerceIn(0.15f, 1f)
                val anim = if (isAnimating) (0.45f + 0.45f * sin(phase * 2f + i * 0.45f)) else 0.25f
                val barH = (h * 0.85f * normEq * anim).coerceAtLeast(4.dp.toPx())
                drawRoundRect(
                    brush = Brush.verticalGradient(listOf(MxCyan.copy(alpha = 0.7f), MxAmber.copy(alpha = 0.35f))),
                    topLeft = Offset(i * barSpace + (barSpace - barWidth) / 2f, h - barH),
                    size = Size(barWidth, barH),
                    cornerRadius = CornerRadius(3.dp.toPx(), 3.dp.toPx())
                )
            }

            // EQ Curve overlay
            val path = Path()
            val pts = state.eqGains.mapIndexed { idx, gain ->
                val x = (idx.toFloat() / 9f) * w
                val eff = if (state.masterBypass || !state.eqEnabled) 0f else gain
                val y = midY - (eff / 12f) * (h * 0.38f)
                Offset(x, y)
            }
            pts.forEachIndexed { idx, pt ->
                if (idx == 0) path.moveTo(pt.x, pt.y)
                else {
                    val prev = pts[idx - 1]
                    val cx = (prev.x + pt.x) / 2f
                    path.cubicTo(cx, prev.y, cx, pt.y, pt.x, pt.y)
                }
            }
            drawPath(
                path = path,
                color = if (state.masterBypass) MxTextMuted else MxAmberLight,
                style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round)
            )
            pts.forEach { pt ->
                drawCircle(color = MxAmber, radius = 3.5.dp.toPx(), center = pt)
            }
        }
    }
}

@Composable
private fun PresetsTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    Text("Output Route & Adaptive Tuning", style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("auto" to "Auto Detect", "headphones" to "Headphones", "speakers" to "Speakers").forEach { (id, label) ->
            val sel = state.outputTarget == id
            FilterChip(
                selected = sel,
                onClick = { onUpdate(state.copy(outputTarget = id)) },
                label = { Text(label) },
                leadingIcon = {
                    Icon(
                        if (id == "speakers") Icons.Default.Speaker else Icons.Default.Headphones,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = MxCyan.copy(alpha = 0.2f),
                    selectedLabelColor = MxCyan,
                    containerColor = MxSurface2
                )
            )
        }
    }

    DspToggleRow(
        title = "Adaptive Sound Engine",
        subtitle = "Auto-adjust loudness & clarity to room/headphone acoustics",
        checked = state.adaptiveSoundEnabled,
        onCheckedChange = { onUpdate(state.copy(adaptiveSoundEnabled = it)) },
        testTag = "dsp_adaptive_switch"
    )

    Text("14 Studio Master Presets", style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
    DspPresets.ALL_PROFILES.chunked(2).forEach { pair ->
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            pair.forEach { preset ->
                val selected = state.profileId == preset.id && !state.masterBypass
                Surface(
                    onClick = { onUpdate(DspPresets.applyProfile(state, preset)) },
                    shape = RoundedCornerShape(14.dp),
                    color = if (selected) MxAmber.copy(alpha = 0.16f) else MxSurface1,
                    modifier = Modifier
                        .weight(1f)
                        .testTag("dsp_preset_${preset.id}")
                        .border(1.dp, if (selected) MxAmber else MxBorder, RoundedCornerShape(14.dp))
                ) {
                    Column(modifier = Modifier.padding(12.dp)) {
                        Text(
                            preset.name,
                            style = MaterialTheme.typography.titleSmall,
                            color = if (selected) MxAmberLight else MxTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            preset.subtitle,
                            style = MaterialTheme.typography.labelSmall,
                            color = MxTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
            if (pair.size == 1) Spacer(Modifier.weight(1f))
        }
    }
}

@Composable
private fun EqualizerTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "10-Band Graphic & Parametric EQ",
        subtitle = "31Hz to 16kHz studio shaping (±12 dB)",
        checked = state.eqEnabled,
        onCheckedChange = { onUpdate(state.copy(eqEnabled = it)) },
        testTag = "dsp_eq_switch"
    )
    DspPresets.EQ_BAND_LABELS.forEachIndexed { idx, label ->
        val gain = state.eqGains.getOrElse(idx) { 0f }
        DspSliderRow(
            label = label,
            valueText = "${if (gain >= 0f) "+" else ""}${String.format("%.1f", gain)} dB",
            value = gain,
            valueRange = -12f..12f,
            accentColor = MxAmber,
            onValueChange = { v ->
                val next = state.eqGains.toMutableList()
                if (idx < next.size) next[idx] = (v * 2f).roundToInt() / 2f
                onUpdate(state.copy(eqGains = next, profileId = "custom"))
            }
        )
    }
}

@Composable
private fun BassEngineTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Bass & Sub-Harmonic Engine",
        subtitle = "Sub-octave contour + warmth harmonics",
        checked = state.bassEnabled,
        onCheckedChange = { onUpdate(state.copy(bassEnabled = it)) },
        testTag = "dsp_bass_switch"
    )
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        BassMode.entries.forEach { mode ->
            FilterChip(
                selected = state.bassMode == mode,
                onClick = { onUpdate(state.copy(bassMode = mode, bassIntensity = mode.defaultIntensity, bassFreqHz = mode.defaultFreqHz)) },
                label = { Text(mode.label) }
            )
        }
    }
    DspSliderRow("Bass Intensity", "${state.bassIntensity}%", state.bassIntensity.toFloat(), 0f..100f, MxAmber) {
        onUpdate(state.copy(bassIntensity = it.roundToInt()))
    }
    DspSliderRow("Center Frequency", "${state.bassFreqHz} Hz", state.bassFreqHz.toFloat(), 35f..150f, MxCyan) {
        onUpdate(state.copy(bassFreqHz = it.roundToInt()))
    }
    DspSliderRow("Sub-Harmonics", "${state.bassHarmonics}%", state.bassHarmonics.toFloat(), 0f..100f, MxViolet) {
        onUpdate(state.copy(bassHarmonics = it.roundToInt()))
    }
    DspSliderRow("Sub-Bass Depth", "${state.bassSubLevel}%", state.bassSubLevel.toFloat(), 0f..100f, MxEmerald) {
        onUpdate(state.copy(bassSubLevel = it.roundToInt()))
    }
}

@Composable
private fun TubeAmpTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Tube Amplifier Warmth",
        subtitle = "Asymmetric analog triode saturation",
        checked = state.tubeEnabled,
        onCheckedChange = { onUpdate(state.copy(tubeEnabled = it)) },
        testTag = "dsp_tube_switch"
    )
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TubeMode.entries.forEach { mode ->
            FilterChip(
                selected = state.tubeMode == mode,
                onClick = { onUpdate(state.copy(tubeMode = mode, tubeDrive = mode.defaultDrive)) },
                label = { Text(mode.label) }
            )
        }
    }
    DspSliderRow("Triode Drive", "${state.tubeDrive}%", state.tubeDrive.toFloat(), 0f..100f, MxAmber) {
        onUpdate(state.copy(tubeDrive = it.roundToInt()))
    }
}

@Composable
private fun SpatialStageTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Spatial Stage & Surround",
        subtitle = "Binaural HRTF widening & vocal dialog focus",
        checked = state.spatialEnabled,
        onCheckedChange = { onUpdate(state.copy(spatialEnabled = it)) },
        testTag = "dsp_spatial_switch"
    )
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SpatialMode.entries.forEach { mode ->
            FilterChip(
                selected = state.spatialMode == mode,
                onClick = {
                    onUpdate(
                        state.copy(
                            spatialMode = mode,
                            spatialWidth = mode.defaultWidth,
                            spatialHeight = mode.defaultHeight,
                            spatialDialog = mode.defaultDialog
                        )
                    )
                },
                label = { Text(mode.label) }
            )
        }
    }
    DspSliderRow("Surround Width", "${state.spatialWidth}%", state.spatialWidth.toFloat(), 0f..100f, MxCyan) {
        onUpdate(state.copy(spatialWidth = it.roundToInt()))
    }
    DspSliderRow("Height Elevation", "${state.spatialHeight}%", state.spatialHeight.toFloat(), 0f..100f, MxViolet) {
        onUpdate(state.copy(spatialHeight = it.roundToInt()))
    }
    DspSliderRow("Dialog Clarity", "${state.spatialDialog}%", state.spatialDialog.toFloat(), 0f..100f, MxAmber) {
        onUpdate(state.copy(spatialDialog = it.roundToInt()))
    }
    DspSliderRow("Instrument Clarity", "${state.instrumentClarity}%", state.instrumentClarity.toFloat(), 0f..100f, MxEmerald) {
        onUpdate(state.copy(instrumentClarity = it.roundToInt()))
    }
}

@Composable
private fun ConcertHallTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Concert Hall & Room Reverb",
        subtitle = "Hardware acoustic space reflections",
        checked = state.reverbEnabled,
        onCheckedChange = { onUpdate(state.copy(reverbEnabled = it)) },
        testTag = "dsp_reverb_switch"
    )
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ReverbPresetId.entries.forEach { preset ->
            FilterChip(
                selected = state.reverbPreset == preset,
                onClick = { onUpdate(state.copy(reverbPreset = preset, reverbMix = preset.mix)) },
                label = { Text("${preset.label} (${preset.decaySec}s)") }
            )
        }
    }
    DspSliderRow("Wet / Room Mix", "${state.reverbMix}%", state.reverbMix.toFloat(), 0f..100f, MxCyan) {
        onUpdate(state.copy(reverbMix = it.roundToInt()))
    }
}

@Composable
private fun HearingCalibrationTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Adaptive Hearing Profile (L/R)",
        subtitle = "Per-ear frequency compensation for balanced monitoring",
        checked = state.hearingEnabled,
        onCheckedChange = { onUpdate(state.copy(hearingEnabled = it)) },
        testTag = "dsp_hearing_switch"
    )
    DspPresets.EQ_BAND_LABELS.forEachIndexed { idx, label ->
        val lVal = state.hearingLeftDb.getOrElse(idx) { 0f }
        val rVal = state.hearingRightDb.getOrElse(idx) { 0f }
        Surface(color = MxSurface1, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(10.dp)) {
                Text("$label  ·  L ${String.format("%+.1f", lVal)} dB  /  R ${String.format("%+.1f", rVal)} dB", style = MaterialTheme.typography.labelMedium, color = MxTextPrimary)
                Slider(
                    value = lVal,
                    onValueChange = { v ->
                        val next = state.hearingLeftDb.toMutableList()
                        if (idx < next.size) next[idx] = (v * 2f).roundToInt() / 2f
                        onUpdate(state.copy(hearingLeftDb = next))
                    },
                    valueRange = -12f..12f,
                    colors = SliderDefaults.colors(thumbColor = MxCyan, activeTrackColor = MxCyan)
                )
                Slider(
                    value = rVal,
                    onValueChange = { v ->
                        val next = state.hearingRightDb.toMutableList()
                        if (idx < next.size) next[idx] = (v * 2f).roundToInt() / 2f
                        onUpdate(state.copy(hearingRightDb = next))
                    },
                    valueRange = -12f..12f,
                    colors = SliderDefaults.colors(thumbColor = MxAmber, activeTrackColor = MxAmber)
                )
            }
        }
    }
}

@Composable
private fun DynamicsTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    DspToggleRow(
        title = "Multiband Dynamics Compressor",
        subtitle = "Levels quiet dialog & prevents sudden loud spikes",
        checked = state.compressorEnabled,
        onCheckedChange = { onUpdate(state.copy(compressorEnabled = it)) },
        testTag = "dsp_comp_switch"
    )
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        CompressorMode.entries.forEach { mode ->
            FilterChip(
                selected = state.compressorMode == mode,
                onClick = { onUpdate(state.copy(compressorMode = mode)) },
                label = { Text("${mode.label} (${mode.ratio}:1)") }
            )
        }
    }
    DspToggleRow(
        title = "True-Peak Protective Limiter",
        subtitle = "Zero-clipping output safety ceiling",
        checked = state.limiterEnabled,
        onCheckedChange = { onUpdate(state.copy(limiterEnabled = it)) },
        testTag = "dsp_limiter_switch"
    )
    DspSliderRow("Input Trim", "${String.format("%+.1f", state.inputGainDb)} dB", state.inputGainDb, -12f..12f, MxCyan) {
        onUpdate(state.copy(inputGainDb = (it * 2f).roundToInt() / 2f))
    }
    DspSliderRow("Output Makeup Gain", "${String.format("%+.1f", state.outputGainDb)} dB", state.outputGainDb, -12f..12f, MxAmber) {
        onUpdate(state.copy(outputGainDb = (it * 2f).roundToInt() / 2f))
    }
}

@Composable
private fun PipelineOrderTab(state: DspEngineState, onUpdate: (DspEngineState) -> Unit) {
    Text("DSP Signal Chain Order", style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
    state.moduleOrder.forEachIndexed { idx, mod ->
        Surface(
            color = MxSurface1,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, MxBorder, RoundedCornerShape(14.dp))
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("${idx + 1}.", style = MaterialTheme.typography.labelLarge, color = MxAmber)
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(mod.title, style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
                    Text(mod.role, style = MaterialTheme.typography.labelSmall, color = MxTextSecondary)
                }
                IconButton(
                    onClick = {
                        if (idx > 0) {
                            val list = state.moduleOrder.toMutableList()
                            val tmp = list[idx - 1]
                            list[idx - 1] = list[idx]
                            list[idx] = tmp
                            onUpdate(state.copy(moduleOrder = list))
                        }
                    },
                    enabled = idx > 0
                ) {
                    Icon(Icons.Default.ArrowUpward, contentDescription = "Move Up", tint = if (idx > 0) MxTextPrimary else MxTextMuted)
                }
                IconButton(
                    onClick = {
                        if (idx < state.moduleOrder.lastIndex) {
                            val list = state.moduleOrder.toMutableList()
                            val tmp = list[idx + 1]
                            list[idx + 1] = list[idx]
                            list[idx] = tmp
                            onUpdate(state.copy(moduleOrder = list))
                        }
                    },
                    enabled = idx < state.moduleOrder.lastIndex
                ) {
                    Icon(Icons.Default.ArrowDownward, contentDescription = "Move Down", tint = if (idx < state.moduleOrder.lastIndex) MxTextPrimary else MxTextMuted)
                }
            }
        }
    }
}

@Composable
private fun TestSignalsTab(
    activeSignal: TestSignalType?,
    onToggleSignal: (TestSignalType) -> Unit
) {
    Text("Acoustic & Ear Calibration Signals", style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
    Text(
        "Generates reference PCM audio tones via Android AudioTrack to verify stereo balance, sub-bass response, and headphone calibration.",
        style = MaterialTheme.typography.bodySmall,
        color = MxTextSecondary
    )
    TestSignalType.entries.forEach { sig ->
        val playing = activeSignal == sig
        Surface(
            color = if (playing) MxAmber.copy(alpha = 0.14f) else MxSurface1,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, if (playing) MxAmber else MxBorder, RoundedCornerShape(14.dp))
        ) {
            Row(
                modifier = Modifier.padding(12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Default.Hearing, contentDescription = null, tint = if (playing) MxAmber else MxCyan)
                Spacer(Modifier.width(12.dp))
                Text(sig.label, style = MaterialTheme.typography.titleSmall, color = MxTextPrimary, modifier = Modifier.weight(1f))
                Button(
                    onClick = { onToggleSignal(sig) },
                    modifier = Modifier.testTag("dsp_signal_${sig.name}"),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (playing) MxRose else MxAmber,
                        contentColor = MxSlateDark
                    )
                ) {
                    Icon(if (playing) Icons.Default.Stop else Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (playing) "Stop" else "Play")
                }
            }
        }
    }
}

@Composable
private fun DspToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    testTag: String
) {
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MxBorder, RoundedCornerShape(14.dp))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = MxTextPrimary)
                Text(subtitle, style = MaterialTheme.typography.labelSmall, color = MxTextSecondary)
            }
            Switch(
                checked = checked,
                onCheckedChange = onCheckedChange,
                modifier = Modifier.testTag(testTag),
                colors = SwitchDefaults.colors(checkedThumbColor = MxSlateDark, checkedTrackColor = MxAmber)
            )
        }
    }
}

@Composable
private fun DspSliderRow(
    label: String,
    valueText: String,
    value: Float,
    valueRange: ClosedFloatingPointRange<Float>,
    accentColor: Color,
    onValueChange: (Float) -> Unit
) {
    Surface(
        color = MxSurface1,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, MxBorder, RoundedCornerShape(12.dp))
    ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(label, style = MaterialTheme.typography.labelLarge, color = MxTextPrimary)
                Text(valueText, style = MaterialTheme.typography.labelMedium, color = accentColor, fontWeight = FontWeight.SemiBold)
            }
            Slider(
                value = value,
                onValueChange = onValueChange,
                valueRange = valueRange,
                colors = SliderDefaults.colors(thumbColor = accentColor, activeTrackColor = accentColor)
            )
        }
    }
}
