package com.mxstudio.player.data

import com.mxstudio.player.model.SubtitleCue
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

object SubtitleParser {

    fun parseTimestampToMs(raw: String): Long? {
        val cleaned = raw.trim().replace(',', '.')
        val parts = cleaned.split(':')
        if (parts.size !in 2..3) return null

        val hours: Double
        val minutes: Double
        val seconds: Double
        if (parts.size == 3) {
            hours = parts[0].toDoubleOrNull() ?: return null
            minutes = parts[1].toDoubleOrNull() ?: return null
            seconds = parts[2].toDoubleOrNull() ?: return null
        } else {
            hours = 0.0
            minutes = parts[0].toDoubleOrNull() ?: return null
            seconds = parts[1].toDoubleOrNull() ?: return null
        }
        if (hours < 0 || minutes < 0 || seconds < 0) return null
        return ((hours * 3600.0 + minutes * 60.0 + seconds) * 1000.0).roundToLong()
    }

    private fun parseAssSubtitles(normalized: String): List<SubtitleCue> {
        val lines = normalized.split('\n')
        val cues = mutableListOf<SubtitleCue>()
        var nextId = 1
        var startIndex = 1
        var endIndex = 2
        var textIndex = 9
        var fieldCount = 10

        for (rawLine in lines) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("Format:")) {
                val fields = line.removePrefix("Format:")
                    .split(',')
                    .map { it.trim().lowercase(Locale.US) }
                val sIdx = fields.indexOf("start")
                val eIdx = fields.indexOf("end")
                val tIdx = fields.indexOf("text")
                if (sIdx != -1 && eIdx != -1 && tIdx != -1) {
                    startIndex = sIdx
                    endIndex = eIdx
                    textIndex = tIdx
                    fieldCount = fields.size
                }
                continue
            }
            if (!line.startsWith("Dialogue:")) continue
            val payload = line.removePrefix("Dialogue:").trimStart()
            val parts = payload.split(',')
            if (parts.size <= maxOf(startIndex, endIndex, textIndex)) continue

            val startMs = parseTimestampToMs(parts[startIndex]) ?: continue
            val endMs = parseTimestampToMs(parts[endIndex]) ?: continue
            if (endMs <= startMs) continue

            val rawText = if (textIndex == fieldCount - 1) {
                parts.subList(textIndex, parts.size).joinToString(",")
            } else {
                parts.getOrNull(textIndex).orEmpty()
            }

            val cleanText = rawText
                .replace(Regex("\\{[^}]*\\}"), "")
                .replace(Regex("\\\\[Nn]"), "\n")
                .replace("\\h", " ")
                .trim()
            if (cleanText.isEmpty()) continue

            cues.add(SubtitleCue(id = nextId++, startMs = startMs, endMs = endMs, text = cleanText))
        }
        return cues.sortedBy { it.startMs }
    }

    fun parseSubtitles(content: String): List<SubtitleCue> {
        val normalized = content
            .removePrefix("\uFEFF")
            .replace("\r\n", "\n")
            .replace('\r', '\n')

        if (normalized.contains("Dialogue:") &&
            (normalized.contains("[Events]") || normalized.contains("[Script Info]"))
        ) {
            val assCues = parseAssSubtitles(normalized)
            if (assCues.isNotEmpty()) return assCues
        }

        val blocks = normalized.split(Regex("\\n{2,}"))
        val cues = mutableListOf<SubtitleCue>()
        var nextId = 1

        for (block in blocks) {
            val lines = block.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
            if (lines.isEmpty()) continue
            if (lines[0].startsWith("WEBVTT") || lines[0].startsWith("NOTE")) continue

            val timingLineIndex = lines.indexOfFirst { it.contains("-->") }
            if (timingLineIndex == -1) continue

            val timingParts = lines[timingLineIndex].split("-->")
            if (timingParts.size < 2) continue
            val rawStart = timingParts[0]
            val rawEnd = timingParts[1].trim().split(Regex("\\s+")).firstOrNull().orEmpty()

            val startMs = parseTimestampToMs(rawStart) ?: continue
            val endMs = parseTimestampToMs(rawEnd) ?: continue
            if (endMs <= startMs) continue

            val textLines = lines.subList(timingLineIndex + 1, lines.size)
            if (textLines.isEmpty()) continue

            val cleanText = textLines.joinToString("\n")
                .replace(Regex("<[^>]+>"), "")
                .trim()
            if (cleanText.isEmpty()) continue

            cues.add(SubtitleCue(id = nextId++, startMs = startMs, endMs = endMs, text = cleanText))
        }

        return cues.sortedBy { it.startMs }
    }

    fun findActiveCue(
        cues: List<SubtitleCue>,
        currentTimeMs: Long,
        offsetMs: Long = 0L
    ): SubtitleCue? {
        if (cues.isEmpty()) return null
        val effectiveTimeMs = currentTimeMs - offsetMs

        var lo = 0
        var hi = cues.lastIndex
        var candidate = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (cues[mid].startMs <= effectiveTimeMs) {
                candidate = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        if (candidate == -1) return null

        val windowStart = maxOf(0, candidate - 12)
        for (i in windowStart..candidate) {
            val cue = cues[i]
            if (effectiveTimeMs in cue.startMs..cue.endMs) {
                return cue
            }
        }
        return null
    }

    fun formatDuration(seconds: Int): String {
        val safe = maxOf(0, seconds)
        val hrs = safe / 3600
        val mins = (safe % 3600) / 60
        val secs = safe % 60
        return if (hrs > 0) {
            String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs)
        } else {
            String.format(Locale.US, "%02d:%02d", mins, secs)
        }
    }

    fun formatTimeDelta(deltaSec: Int): String {
        val sign = if (deltaSec >= 0) "+" else "-"
        return "$sign${formatDuration(abs(deltaSec))}"
    }

    fun formatFileSize(bytes: Long): String {
        if (bytes <= 0L) return "0 MB"
        val mb = bytes / (1024.0 * 1024.0)
        return when {
            mb >= 1024.0 -> String.format(Locale.US, "%.2f GB", mb / 1024.0)
            mb >= 1.0 -> String.format(Locale.US, "%.1f MB", mb)
            else -> "${maxOf(1L, (bytes / 1024.0).roundToLong())} KB"
        }
    }
}
