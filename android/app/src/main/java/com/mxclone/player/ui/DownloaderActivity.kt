package com.mxclone.player.ui

import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.util.Clock
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.transformer.Codec
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExoPlayerAssetLoader
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import com.google.android.material.button.MaterialButton
import com.mxclone.player.R
import com.mxclone.player.data.DetectedStream
import com.mxclone.player.data.VideoDownloader
import com.mxclone.player.databinding.ActivityDownloaderBinding
import com.mxclone.player.model.MediaFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@OptIn(UnstableApi::class)
class DownloaderActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDownloaderBinding
    private val detectedStreams = mutableListOf<DetectedStream>()
    private val seenStreamUrls = mutableSetOf<String>()
    private var isDownloading = false
    private var activeTransformer: Transformer? = null
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityDownloaderBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.btnBack.setOnClickListener { finish() }

        binding.btnToggleBrowser.setOnClickListener {
            val next = if (binding.cardEmbedBrowser.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            binding.cardEmbedBrowser.visibility = next
        }

        binding.btnCloseBrowser.setOnClickListener {
            binding.cardEmbedBrowser.visibility = View.GONE
        }

        binding.btnToggleAuth.setOnClickListener {
            val next = if (binding.layoutAuthHeaders.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            binding.layoutAuthHeaders.visibility = next
        }

        binding.btnBrowserGo.setOnClickListener {
            navigateSnifferBrowser(binding.etBrowserUrl.text.toString())
        }

        binding.etBrowserUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO) {
                navigateSnifferBrowser(binding.etBrowserUrl.text.toString())
                true
            } else {
                false
            }
        }

        binding.btnPaste.setOnClickListener {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clipText = clipboard.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (clipText.isNotBlank()) {
                binding.etDownloaderInput.setText(clipText)
            } else {
                Toast.makeText(this, "Clipboard is empty", Toast.LENGTH_SHORT).show()
            }
        }

        binding.btnExtract.setOnClickListener {
            startExtraction(binding.etDownloaderInput.text.toString())
        }

        setupSnifferWebView()
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        val sharedText = intent?.getStringExtra(Intent.EXTRA_TEXT) ?: intent?.dataString
        if (!sharedText.isNullOrBlank()) {
            binding.etDownloaderInput.setText(sharedText)
            startExtraction(sharedText)
        }
    }

    private fun navigateSnifferBrowser(rawUrl: String) {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return
        val normalized = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
        if (!VideoDownloader.isSafeHttpUrl(normalized)) {
            Toast.makeText(this, "Enter a valid public https:// URL", Toast.LENGTH_SHORT).show()
            return
        }
        binding.cardEmbedBrowser.visibility = View.VISIBLE
        binding.snifferWebView.loadUrl(normalized)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupSnifferWebView() {
        val wv = binding.snifferWebView
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = true
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = VideoDownloader.BROWSER_UA
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(wv, true)
        }
        wv.webChromeClient = WebChromeClient()
        wv.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!url.isNullOrBlank()) {
                    binding.etBrowserUrl.setText(url)
                }
                val pageRef = url ?: binding.etBrowserUrl.text?.toString()
                val scanJs = """
                    (function() {
                      var urls = [];
                      document.querySelectorAll('video, source, audio').forEach(function(el) {
                        var s = el.currentSrc || el.src;
                        if (s && s.indexOf('http') === 0) urls.push(s);
                      });
                      return urls;
                    })();
                """.trimIndent()
                view?.evaluateJavascript(scanJs) { rawJson ->
                    if (rawJson.isNullOrBlank() || rawJson == "null") return@evaluateJavascript
                    try {
                        val trimmed = rawJson.trim()
                        val normalizedJson = if (trimmed.startsWith("\"")) {
                            org.json.JSONTokener(trimmed).nextValue()?.toString() ?: "[]"
                        } else {
                            trimmed
                        }
                        val parsedArray = org.json.JSONArray(normalizedJson)
                        for (i in 0 until parsedArray.length()) {
                            val candidate = parsedArray.optString(i)
                            if (VideoDownloader.isSafeHttpUrl(candidate)) {
                                val (fmt, direct) = VideoDownloader.inferFormatLabel(candidate)
                                addDetectedStream(
                                    DetectedStream(
                                        url = candidate,
                                        title = view.title?.takeIf { it.isNotBlank() } ?: "Detected Media",
                                        formatLabel = fmt,
                                        qualityLabel = VideoDownloader.inferQuality(candidate),
                                        referer = pageRef,
                                        isDirectDownload = direct,
                                        cookie = VideoDownloader.resolveMergedCookie(
                                            candidate,
                                            binding.etCustomCookie.text?.toString()
                                        ),
                                        authHeader = binding.etCustomAuth.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
                                    )
                                )
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url?.toString()
                if (url != null && VideoDownloader.isSafeHttpUrl(url) && VideoDownloader.looksLikeVideoOrAudioUrl(url)) {
                    val referer = request.requestHeaders["Referer"]
                    val auth = request.requestHeaders["Authorization"]
                        ?: binding.etCustomAuth.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
                    val cookie = VideoDownloader.resolveMergedCookie(
                        url,
                        binding.etCustomCookie.text?.toString()
                    )
                    val (fmt, direct) = VideoDownloader.inferFormatLabel(url)
                    runOnUiThread {
                        addDetectedStream(
                            DetectedStream(
                                url = url,
                                title = url.substringAfterLast('/').substringBefore('?').ifEmpty { "Sniffed Media" },
                                formatLabel = fmt,
                                qualityLabel = VideoDownloader.inferQuality(url),
                                referer = referer,
                                isDirectDownload = direct,
                                cookie = cookie,
                                authHeader = auth
                            )
                        )
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }
        }
    }

    private fun startExtraction(rawInput: String) {
        val (targetUrl, _) = VideoDownloader.parseInputTarget(rawInput)
        if (targetUrl == null) {
            showStatus("Enter a valid http(s) video URL or <iframe> embed code.")
            return
        }

        val customCookie = binding.etCustomCookie.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
        val customAuth = binding.etCustomAuth.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }

        detectedStreams.clear()
        seenStreamUrls.clear()
        renderStreams()
        showStatus("Inspecting link, cookies & embedded players...")

        lifecycleScope.launch {
            try {
                val outcome = withContext(Dispatchers.IO) {
                    VideoDownloader.extractFromUrl(
                        targetUrl = targetUrl,
                        customCookie = customCookie,
                        authHeader = customAuth
                    )
                }

                outcome.streams.forEach { addDetectedStream(it) }

                val sniffTarget = outcome.embedUrls.firstOrNull() ?: outcome.sourceUrl
                if (detectedStreams.isEmpty()) {
                    binding.cardEmbedBrowser.visibility = View.VISIBLE
                    binding.etBrowserUrl.setText(sniffTarget)
                    binding.snifferWebView.loadUrl(sniffTarget)
                    showStatus("Opened Inbuilt Browser Detector. Tap Play if needed to capture video stream.")
                } else {
                    showStatus("Found ${detectedStreams.size} stream(s). Choose Video or Audio M4A download.")
                }
            } catch (err: Exception) {
                showStatus("Scanning inside Inbuilt Browser (${err.message}). Tap Play if page renders video dynamically.")
                binding.cardEmbedBrowser.visibility = View.VISIBLE
                binding.etBrowserUrl.setText(targetUrl)
                binding.snifferWebView.loadUrl(targetUrl)
            }
        }
    }

    private fun addDetectedStream(stream: DetectedStream) {
        if (!seenStreamUrls.add(stream.url)) return
        detectedStreams.add(stream)
        renderStreams()
    }

    private fun renderStreams() {
        val container = binding.streamsListContainer
        container.removeAllViews()
        binding.tvStreamsHeading.visibility = if (detectedStreams.isEmpty()) View.GONE else View.VISIBLE

        detectedStreams.forEach { stream ->
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = ContextCompat.getDrawable(this@DownloaderActivity, R.drawable.bg_card_rounded)
                val pad = (12 * resources.displayMetrics.density).toInt()
                setPadding(pad, pad, pad, pad)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    bottomMargin = (10 * resources.displayMetrics.density).toInt()
                }
            }

            val meta = TextView(this).apply {
                text = "${stream.formatLabel} · ${stream.qualityLabel} · ${stream.title}"
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_text_primary))
                textSize = 13f
                maxLines = 1
            }

            val urlView = TextView(this).apply {
                text = stream.url
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_text_muted))
                textSize = 11f
                maxLines = 2
                setPadding(0, 6, 0, 10)
            }

            val rowBtns = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
            }

            val playBtn = MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
                text = "Play"
                textSize = 11.5f
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_text_primary))
                setOnClickListener {
                    launchInPlayer(Uri.parse(stream.url), stream.title)
                }
            }

            val dlVideoBtn = MaterialButton(this).apply {
                text = if (stream.formatLabel == "AUDIO") "Audio Src" else "Video"
                textSize = 11.5f
                setBackgroundColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_primary))
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_ink_dark))
                setOnClickListener {
                    downloadStream(stream, audioOnly = false)
                }
            }

            val dlAudioBtn = MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
                text = "Audio M4A"
                textSize = 11.5f
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_emerald))
                setOnClickListener {
                    downloadStream(stream, audioOnly = true)
                }
            }

            val gap = (6 * resources.displayMetrics.density).toInt()
            rowBtns.addView(
                playBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.9f).apply {
                    marginEnd = gap
                }
            )
            rowBtns.addView(
                dlVideoBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = gap
                }
            )
            rowBtns.addView(
                dlAudioBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.1f)
            )

            card.addView(meta)
            card.addView(urlView)
            card.addView(rowBtns)
            container.addView(card)
        }
    }

    private fun downloadStream(stream: DetectedStream, audioOnly: Boolean) {
        if (isDownloading) {
            Toast.makeText(this, "A download is already in progress", Toast.LENGTH_SHORT).show()
            return
        }

        // Progressive direct download when keeping source video/audio file without transcoding
        if (!audioOnly && stream.isDirectDownload) {
            isDownloading = true
            binding.cardDownloadProgress.visibility = View.VISIBLE
            binding.tvDownloadTitle.text = stream.title
            binding.progressDownload.isIndeterminate = true
            binding.tvDownloadPercent.text = "Connecting..."

            lifecycleScope.launch {
                try {
                    val result = withContext(Dispatchers.IO) {
                        VideoDownloader.downloadDirectStream(this@DownloaderActivity, stream) { pct, doneBytes, totalBytes ->
                            runOnUiThread {
                                if (pct >= 0) {
                                    binding.progressDownload.isIndeterminate = false
                                    binding.progressDownload.progress = pct
                                    val doneLabel = MediaFormatter.formatSize(doneBytes)
                                    val totalLabel = if (totalBytes > 0) " / ${MediaFormatter.formatSize(totalBytes)}" else ""
                                    binding.tvDownloadPercent.text = "$pct% ($doneLabel$totalLabel)"
                                } else {
                                    binding.progressDownload.isIndeterminate = true
                                    binding.tvDownloadPercent.text = "Downloaded ${MediaFormatter.formatSize(doneBytes)}..."
                                }
                            }
                        }
                    }

                    binding.progressDownload.isIndeterminate = false
                    binding.progressDownload.progress = 100
                    binding.tvDownloadPercent.text =
                        "Saved to Downloads/MXStudio (${MediaFormatter.formatSize(result.bytesSaved)})"
                    showStatus("Saved ${result.filename} into Downloads/MXStudio!")
                    Toast.makeText(this@DownloaderActivity, "Download complete!", Toast.LENGTH_LONG).show()
                    launchInPlayer(result.uri, result.filename)
                } catch (err: Exception) {
                    binding.tvDownloadPercent.text = "Download failed: ${err.message}"
                    Toast.makeText(this@DownloaderActivity, "Failed: ${err.message}", Toast.LENGTH_LONG).show()
                } finally {
                    isDownloading = false
                }
            }
            return
        }

        // Media3 Transformer + FFmpeg decoder pipeline for HLS (.m3u8), DASH (.mpd), AVI/FLV/TS, and Audio-Only M4A extraction
        startMedia3TransformerDownload(stream, audioOnly)
    }

    private fun startMedia3TransformerDownload(stream: DetectedStream, audioOnly: Boolean) {
        isDownloading = true
        binding.cardDownloadProgress.visibility = View.VISIBLE
        binding.tvDownloadTitle.text = if (audioOnly) "Extracting Audio: ${stream.title}" else "Transmuxing Video: ${stream.title}"
        binding.progressDownload.isIndeterminate = true
        binding.tvDownloadPercent.text = "Initializing Media3 FFmpeg engine..."

        val ext = if (audioOnly) "m4a" else "mp4"
        val mimeType = if (audioOnly) "audio/mp4" else "video/mp4"
        val finalFilename = VideoDownloader.buildCleanFilename(stream.title, ext)
        val tempFile = File(cacheDir, "mx_export_${System.currentTimeMillis()}.$ext")

        val headers = HashMap<String, String>()
        val cookie = VideoDownloader.resolveMergedCookie(stream.url, stream.cookie)
        if (!cookie.isNullOrBlank()) headers["Cookie"] = cookie
        if (!stream.referer.isNullOrBlank()) headers["Referer"] = stream.referer
        val customAuth = stream.authHeader ?: binding.etCustomAuth.text?.toString()?.trim()?.takeIf { it.isNotEmpty() }
        if (!customAuth.isNullOrBlank()) headers["Authorization"] = customAuth

        val httpFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(VideoDownloader.BROWSER_UA)
            .setAllowCrossProtocolRedirects(true)
            .setDefaultRequestProperties(headers)
        val dataSourceFactory = DefaultDataSource.Factory(this, httpFactory)
        val mediaSourceFactory: MediaSource.Factory = DefaultMediaSourceFactory(dataSourceFactory, DefaultExtractorsFactory())

        val progressHolder = ProgressHolder()
        val pollProgress = object : Runnable {
            override fun run() {
                val active = activeTransformer ?: return
                val state = active.getProgress(progressHolder)
                if (state == Transformer.PROGRESS_STATE_AVAILABLE) {
                    binding.progressDownload.isIndeterminate = false
                    binding.progressDownload.progress = progressHolder.progress
                    binding.tvDownloadPercent.text =
                        if (audioOnly) "Extracting audio ${progressHolder.progress}%..."
                        else "Muxing video ${progressHolder.progress}%..."
                }
                handler.postDelayed(this, 300L)
            }
        }

        val decoderFactory: Codec.DecoderFactory = DefaultDecoderFactory.Builder(this)
            .setEnableDecoderFallback(true)
            .build()
        val assetLoaderFactory = ExoPlayerAssetLoader.Factory(
            this,
            decoderFactory,
            Clock.DEFAULT,
            mediaSourceFactory
        )

        val transformer = Transformer.Builder(this)
            .setAssetLoaderFactory(assetLoaderFactory)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    handler.removeCallbacks(pollProgress)
                    activeTransformer = null
                    lifecycleScope.launch {
                        try {
                            val saved = withContext(Dispatchers.IO) {
                                VideoDownloader.saveTempFileToDownloads(
                                    this@DownloaderActivity,
                                    tempFile,
                                    finalFilename,
                                    mimeType
                                )
                            }
                            tempFile.delete()
                            binding.progressDownload.isIndeterminate = false
                            binding.progressDownload.progress = 100
                            binding.tvDownloadPercent.text =
                                "Saved to Downloads/MXStudio (${MediaFormatter.formatSize(saved.bytesSaved)})"
                            showStatus("Saved ${saved.filename} into Downloads/MXStudio!")
                            Toast.makeText(this@DownloaderActivity, "Saved ${saved.filename}!", Toast.LENGTH_LONG).show()
                            launchInPlayer(saved.uri, saved.filename)
                        } catch (err: Exception) {
                            binding.tvDownloadPercent.text = "Save failed: ${err.message}"
                            Toast.makeText(this@DownloaderActivity, "Save failed: ${err.message}", Toast.LENGTH_LONG).show()
                        } finally {
                            isDownloading = false
                        }
                    }
                }

                override fun onError(
                    composition: Composition,
                    exportResult: ExportResult,
                    exportException: ExportException
                ) {
                    handler.removeCallbacks(pollProgress)
                    activeTransformer = null
                    tempFile.delete()
                    isDownloading = false
                    val msg = exportException.message ?: "Stream error or DRM protected"
                    binding.tvDownloadPercent.text = "Failed: $msg"
                    Toast.makeText(this@DownloaderActivity, "Conversion failed: $msg", Toast.LENGTH_LONG).show()
                }
            })
            .build()

        activeTransformer = transformer
        val editedItem = EditedMediaItem.Builder(MediaItem.fromUri(stream.url))
            .setRemoveVideo(audioOnly)
            .build()

        transformer.start(editedItem, tempFile.absolutePath)
        handler.post(pollProgress)
    }

    private fun launchInPlayer(uri: Uri, title: String) {
        val intent = Intent(this, PlayerActivity::class.java).apply {
            if (uri.scheme != "file") {
                data = uri
            }
            putExtra(PlayerActivity.EXTRA_MEDIA_URI, uri.toString())
            putExtra(PlayerActivity.EXTRA_TITLE, title)
        }
        startActivity(intent)
    }

    private fun showStatus(msg: String) {
        binding.tvStatus.visibility = View.VISIBLE
        binding.tvStatus.text = msg
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        activeTransformer?.cancel()
        activeTransformer = null
        binding.snifferWebView.stopLoading()
        binding.snifferWebView.destroy()
        super.onDestroy()
    }
}
