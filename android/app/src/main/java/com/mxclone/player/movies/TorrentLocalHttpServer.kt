package com.mxclone.player.movies

import com.github.se_bastiaan.torrentstream.Torrent
import org.libtorrent4j.Priority
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight embedded HTTP/1.1 Range server that bridges a sequentially-downloading
 * TorrentStream file directly into Media3 ExoPlayer with full seeking support.
 */
class TorrentLocalHttpServer(
    private val torrent: Torrent,
    private val videoFile: File,
    private val targetFileIndex: Int = -1
) {
    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var acceptExecutor: ExecutorService? = null
    private var clientExecutor: ExecutorService? = null
    private val sessionToken: String = run {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    val port: Int
        get() = serverSocket?.localPort ?: -1

    fun start(): String {
        if (running.getAndSet(true)) {
            return buildStreamUrl()
        }
        val sock = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        serverSocket = sock
        acceptExecutor = Executors.newSingleThreadExecutor()
        clientExecutor = Executors.newCachedThreadPool()

        acceptExecutor?.execute {
            while (running.get() && !sock.isClosed) {
                try {
                    val client = sock.accept()
                    val exec = clientExecutor
                    if (exec == null || exec.isShutdown || !running.get()) {
                        try {
                            client.close()
                        } catch (_: Throwable) {
                        }
                        break
                    }
                    exec.execute { handleClient(client) }
                } catch (_: Throwable) {
                    if (!running.get()) break
                }
            }
        }
        return buildStreamUrl()
    }

    private fun expectedRequestPath(): String {
        val ext = videoFile.extension.lowercase(Locale.US).ifBlank { "mkv" }
        return "/stream/$sessionToken.$ext"
    }

    private fun buildStreamUrl(): String {
        return "http://127.0.0.1:$port${expectedRequestPath()}"
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null
        acceptExecutor?.shutdownNow()
        clientExecutor?.shutdownNow()
        acceptExecutor = null
        clientExecutor = null
    }

    private fun handleClient(socket: Socket) {
        socket.use { client ->
            try {
                client.soTimeout = 45_000
                client.tcpNoDelay = true
                val input = BufferedInputStream(client.getInputStream())
                val out = BufferedOutputStream(client.getOutputStream(), 256 * 1024)

                val requestLine = readLine(input) ?: return
                val parts = requestLine.split(' ')
                if (parts.size < 2) return
                val method = parts[0].uppercase(Locale.US)
                val reqPath = parts[1].substringBefore('?')

                if (method != "GET" && method != "HEAD") {
                    out.write("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                    out.flush()
                    return
                }

                val expected = expectedRequestPath().toByteArray(Charsets.US_ASCII)
                val actual = reqPath.toByteArray(Charsets.US_ASCII)
                if (!MessageDigest.isEqual(expected, actual)) {
                    out.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n".toByteArray(Charsets.US_ASCII))
                    out.flush()
                    return
                }

                var rangeHeader: String? = null
                var headerLines = 0
                while (headerLines < 32) {
                    val headerLine = readLine(input) ?: break
                    if (headerLine.isEmpty()) break
                    headerLines++
                    if (headerLine.startsWith("Range:", ignoreCase = true)) {
                        rangeHeader = headerLine.substringAfter(':').trim()
                    }
                }

                var totalLength = resolveExpectedFileLength()
                if (totalLength <= 0L) {
                    val lenDeadline = System.currentTimeMillis() + 4_000L
                    while (running.get() && totalLength <= 0L && System.currentTimeMillis() < lenDeadline) {
                        try {
                            Thread.sleep(50L)
                        } catch (_: InterruptedException) {
                            Thread.currentThread().interrupt()
                            return
                        }
                        totalLength = resolveExpectedFileLength()
                    }
                }
                val mime = detectMimeType(videoFile.name)

                var start = 0L
                var end = (totalLength - 1L).coerceAtLeast(0L)
                var isRange = false

                if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=", ignoreCase = true)) {
                    val spec = rangeHeader.substringAfter('=').substringBefore(',').trim()
                    val dashIdx = spec.indexOf('-')
                    if (dashIdx >= 0) {
                        val sStr = spec.substring(0, dashIdx).trim()
                        val eStr = spec.substring(dashIdx + 1).trim()
                        if (sStr.isNotEmpty()) {
                            start = sStr.toLongOrNull() ?: 0L
                            end = if (eStr.isNotEmpty()) {
                                (eStr.toLongOrNull() ?: (totalLength - 1L)).coerceAtMost(totalLength - 1L)
                            } else {
                                totalLength - 1L
                            }
                            isRange = true
                        } else if (eStr.isNotEmpty()) {
                            val suffixLen = eStr.toLongOrNull() ?: 0L
                            start = (totalLength - suffixLen).coerceAtLeast(0L)
                            end = totalLength - 1L
                            isRange = true
                        }
                    }
                }

                if (totalLength <= 0L || start >= totalLength || start > end) {
                    val headers = buildString {
                        append("HTTP/1.1 416 Range Not Satisfiable\r\n")
                        append("Content-Range: bytes */$totalLength\r\n")
                        append("Connection: close\r\n\r\n")
                    }
                    out.write(headers.toByteArray(Charsets.US_ASCII))
                    out.flush()
                    return
                }

                val contentLength = end - start + 1L
                val headers = buildString {
                    if (isRange) {
                        append("HTTP/1.1 206 Partial Content\r\n")
                        append("Content-Range: bytes $start-$end/$totalLength\r\n")
                    } else {
                        append("HTTP/1.1 200 OK\r\n")
                    }
                    append("Accept-Ranges: bytes\r\n")
                    append("Content-Type: $mime\r\n")
                    append("Content-Length: $contentLength\r\n")
                    append("Connection: close\r\n\r\n")
                }
                out.write(headers.toByteArray(Charsets.US_ASCII))
                out.flush()

                if (method == "HEAD") return

                // Signal libtorrent to prioritize pieces starting from requested offset (plus tail for MP4 moov atom)
                if (start == 0L && totalLength > 4L * 1024L * 1024L) {
                    prioritizeByteRange(totalLength - 512L * 1024L, totalLength - 1L)
                }
                prioritizeByteRange(start, minOf(totalLength - 1L, start + 2L * 1024L * 1024L))

                if (!waitForBytes(start, minOf(start + 64L * 1024L - 1L, totalLength - 1L))) {
                    return
                }
                val fileOpenDeadline = System.currentTimeMillis() + 3_000L
                while (running.get() && !videoFile.exists() && System.currentTimeMillis() < fileOpenDeadline) {
                    try {
                        Thread.sleep(35L)
                    } catch (_: InterruptedException) {
                        Thread.currentThread().interrupt()
                        return
                    }
                }
                if (!videoFile.exists()) {
                    return
                }

                val buffer = ByteArray(256 * 1024)
                var pos = start
                var remaining = contentLength
                var lastPrefetchOffset = start
                RandomAccessFile(videoFile, "r").use { raf ->
                    raf.seek(start)
                    while (running.get() && remaining > 0L) {
                        val toRead = minOf(buffer.size.toLong(), remaining).toInt()
                        if (!waitForBytes(pos, minOf(pos + toRead - 1L, totalLength - 1L))) {
                            break
                        }
                        if (pos - lastPrefetchOffset >= 1024L * 1024L) {
                            lastPrefetchOffset = pos
                            val aheadEnd = minOf(totalLength - 1L, pos + 4L * 1024L * 1024L)
                            prioritizeByteRange(pos, aheadEnd)
                        }
                        val read = raf.read(buffer, 0, toRead)
                        if (read <= 0) break
                        out.write(buffer, 0, read)
                        pos += read
                        remaining -= read
                    }
                }
                out.flush()
            } catch (_: Throwable) {
            }
        }
    }

    private data class TorrentFileSpan(
        val fileOffset: Long,
        val fileSize: Long,
        val pieceLength: Long,
        val numPieces: Int
    )

    private fun resolveFileSpan(): TorrentFileSpan? {
        return try {
            val handle = torrent.torrentHandle
            val info = handle.torrentFile() ?: return null
            val files = info.files()
            val numFiles = files.numFiles()
            val idx = if (targetFileIndex in 0 until numFiles) {
                targetFileIndex
            } else {
                val targetName = videoFile.name
                var found = -1
                for (i in 0 until numFiles) {
                    if (files.filePath(i).endsWith(targetName)) {
                        found = i
                        break
                    }
                }
                found
            }
            if (idx !in 0 until numFiles) return null
            TorrentFileSpan(
                fileOffset = files.fileOffset(idx),
                fileSize = files.fileSize(idx),
                pieceLength = info.pieceLength().toLong(),
                numPieces = info.numPieces()
            )
        } catch (_: Throwable) {
            null
        }
    }

    private fun resolveExpectedFileLength(): Long {
        val span = resolveFileSpan()
        if (span != null && span.fileSize > 0L) {
            return span.fileSize
        }
        return videoFile.length()
    }

    private fun prioritizeByteRange(startOffset: Long, endOffset: Long) {
        try {
            val span = resolveFileSpan() ?: return
            if (span.pieceLength <= 0L || span.numPieces <= 0) return
            val maxPiece = span.numPieces - 1
            val absStart = (span.fileOffset + startOffset.coerceAtLeast(0L)).coerceAtLeast(0L)
            val absEnd = (span.fileOffset + endOffset.coerceAtLeast(startOffset)).coerceAtLeast(absStart)
            val firstPiece = (absStart / span.pieceLength).toInt().coerceIn(0, maxPiece)
            val lastPiece = (absEnd / span.pieceLength).toInt().coerceIn(firstPiece, maxPiece)
            val handle = torrent.torrentHandle
            for (p in firstPiece..lastPiece) {
                if (!handle.havePiece(p)) {
                    handle.piecePriority(p, Priority.TOP_PRIORITY)
                    if (p - firstPiece <= 2) {
                        handle.setPieceDeadline(p, 0)
                    }
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun waitForBytes(startOffset: Long, endOffset: Long): Boolean {
        val deadline = System.currentTimeMillis() + 45_000L
        val span = resolveFileSpan()
        while (running.get() && !Thread.currentThread().isInterrupted) {
            if (span != null && span.pieceLength > 0L && span.numPieces > 0) {
                try {
                    val maxPiece = span.numPieces - 1
                    val absStart = (span.fileOffset + startOffset.coerceAtLeast(0L)).coerceAtLeast(0L)
                    val absEnd = (span.fileOffset + endOffset.coerceAtLeast(startOffset)).coerceAtLeast(absStart)
                    val firstPiece = (absStart / span.pieceLength).toInt().coerceIn(0, maxPiece)
                    val lastPiece = (absEnd / span.pieceLength).toInt().coerceIn(firstPiece, maxPiece)
                    val handle = torrent.torrentHandle
                    var allReady = videoFile.exists()
                    if (allReady) {
                        for (p in firstPiece..lastPiece) {
                            if (!handle.havePiece(p)) {
                                allReady = false
                                break
                            }
                        }
                    }
                    if (allReady) return true
                    prioritizeByteRange(startOffset, endOffset)
                } catch (_: Throwable) {
                    if (videoFile.exists() && videoFile.length() > endOffset) return true
                }
            } else {
                if (videoFile.exists() && videoFile.length() > endOffset) return true
            }
            if (System.currentTimeMillis() > deadline) {
                return false
            }
            try {
                Thread.sleep(35L)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return false
            }
        }
        return false
    }

    private fun readLine(input: BufferedInputStream): String? {
        val sb = StringBuilder(64)
        var prev = -1
        while (sb.length < 4096) {
            val b = input.read()
            if (b == -1) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) {
                if (prev == '\r'.code && sb.isNotEmpty()) {
                    sb.setLength(sb.length - 1)
                }
                return sb.toString()
            }
            sb.append(b.toChar())
            prev = b
        }
        return sb.toString()
    }

    private fun detectMimeType(name: String): String {
        val lower = name.lowercase(Locale.US)
        return when {
            lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".avi") -> "video/x-msvideo"
            lower.endsWith(".ts") -> "video/mp2t"
            else -> "video/x-matroska"
        }
    }
}
