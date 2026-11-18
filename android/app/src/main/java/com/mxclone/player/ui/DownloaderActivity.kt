package com.mxclone.player.ui

import android.annotation.SuppressLint
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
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
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.google.android.material.button.MaterialButton
import com.mxclone.player.R
import com.mxclone.player.data.DetectedStream
import com.mxclone.player.data.VideoDownloader
import com.mxclone.player.databinding.ActivityDownloaderBinding
import com.mxclone.player.model.MediaFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class DownloaderActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDownloaderBinding
    private val detectedStreams = mutableListOf<DetectedStream>()
    private val seenStreamUrls = mutableSetOf<String>()
    private var isDownloading = false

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

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupSnifferWebView() {
        val wv = binding.snifferWebView
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = true
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString =
                "Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        }
        wv.webChromeClient = WebChromeClient()
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url?.toString()
                if (url != null && VideoDownloader.isSafeHttpUrl(url) && VideoDownloader.looksLikeVideoOrAudioUrl(url)) {
                    val referer = request.requestHeaders["Referer"]
                    val cookie = try {
                        CookieManager.getInstance().getCookie(url)
                    } catch (_: Exception) {
                        null
                    }
                    runOnUiThread {
                        val (fmt, isDirect) = VideoDownloader.inferFormatLabel(url)
                        addDetectedStream(
                            DetectedStream(
                                url = url,
                                title = url.substringAfterLast('/').substringBefore('?').ifEmpty { "Sniffed Stream" },
                                formatLabel = fmt,
                                qualityLabel = VideoDownloader.inferQuality(url),
                                referer = referer,
                                isDirectDownload = isDirect,
                                cookie = cookie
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
            showStatus("Enter a valid YouTube link, http(s) video URL, or <iframe> embed code.")
            return
        }

        detectedStreams.clear()
        seenStreamUrls.clear()
        renderStreams()
        showStatus("Inspecting link & embedded players (no login required)...")

        val activeCookie = try {
            CookieManager.getInstance().getCookie(targetUrl)
        } catch (_: Exception) {
            null
        }

        lifecycleScope.launch {
            try {
                val outcome = withContext(Dispatchers.IO) {
                    VideoDownloader.extractFromUrl(targetUrl, cookie = activeCookie)
                }

                outcome.streams.forEach { addDetectedStream(it) }

                val sniffTarget = outcome.embedUrls.firstOrNull() ?: outcome.sourceUrl
                if (outcome.streams.isEmpty() || outcome.embedUrls.isNotEmpty()) {
                    binding.cardEmbedBrowser.visibility = View.VISIBLE
                    binding.snifferWebView.loadUrl(sniffTarget)
                }

                if (detectedStreams.isNotEmpty()) {
                    showStatus("Found ${detectedStreams.size} stream(s). Tap Video or Audio (.m4a) to save!")
                } else {
                    showStatus("Loaded page in Embed Sniffer. Play video inside preview above to capture stream.")
                }
            } catch (err: Exception) {
                showStatus("Could not parse directly: ${err.message}. Opening in Embed Sniffer...")
                binding.cardEmbedBrowser.visibility = View.VISIBLE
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
        val density = resources.displayMetrics.density

        detectedStreams.forEach { stream ->
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = ContextCompat.getDrawable(this@DownloaderActivity, R.drawable.bg_card_rounded)
                val pad = (12 * density).toInt()
                setPadding(pad, pad, pad, pad)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    bottomMargin = (10 * density).toInt()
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
                textSize = 11f
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_text_primary))
                setOnClickListener {
                    launchInPlayer(Uri.parse(stream.url), stream.title)
                }
            }

            val audioBtn = MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
                text = "Audio M4A"
                textSize = 11f
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_primary_light))
                setOnClickListener {
                    downloadStream(stream, audioOnly = true)
                }
            }

            val dlBtn = MaterialButton(this).apply {
                text = if (stream.isDirectDownload) "Video" else "Stream"
                textSize = 11f
                setTextColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_ink_dark))
                setBackgroundColor(ContextCompat.getColor(this@DownloaderActivity, R.color.mx_primary))
                setOnClickListener {
                    if (stream.isDirectDownload) {
                        downloadStream(stream, audioOnly = false)
                    } else {
                        launchInPlayer(Uri.parse(stream.url), stream.title)
                    }
                }
            }

            val gapPx = (6 * density).toInt()
            rowBtns.addView(
                playBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = gapPx }
            )
            rowBtns.addView(
                audioBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.15f).apply { marginEnd = gapPx }
            )
            rowBtns.addView(
                dlBtn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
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
        isDownloading = true
        binding.cardDownloadProgress.visibility = View.VISIBLE
        binding.tvDownloadTitle.text = if (audioOnly) "${stream.title} (Audio .m4a)" else stream.title
        binding.progressDownload.isIndeterminate = true
        binding.tvDownloadPercent.text = "Connecting..."

        lifecycleScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    VideoDownloader.downloadStream(this@DownloaderActivity, stream, audioOnly) { pct, doneBytes, totalBytes ->
                        runOnUiThread {
                            if (pct >= 0) {
                                binding.progressDownload.isIndeterminate = false
                                binding.progressDownload.progress = pct
                                val doneLabel = MediaFormatter.formatSize(doneBytes)
                                val totalLabel = if (totalBytes > 0) " / ${MediaFormatter.formatSize(totalBytes)}" else ""
                                binding.tvDownloadPercent.text = "$pct% ($doneLabel$totalLabel)"
                            } else {
                                binding.progressDownload.isIndeterminate = true
                                binding.tvDownloadPercent.text = "Saving ${MediaFormatter.formatSize(doneBytes)}..."
                            }
                        }
                    }
                }

                binding.progressDownload.isIndeterminate = false
                binding.progressDownload.progress = 100
                binding.tvDownloadPercent.text =
                    "Saved to Downloads/MXStudio (${MediaFormatter.formatSize(result.bytesSaved)})"
                showStatus("Saved ${result.filename} into Downloads/MXStudio!")
                Toast.makeText(this@DownloaderActivity, "Download complete! Opening in MX Studio.", Toast.LENGTH_LONG).show()
                launchInPlayer(result.uri, result.filename)
            } catch (err: Exception) {
                binding.tvDownloadPercent.text = "Download failed: ${err.message}"
                Toast.makeText(this@DownloaderActivity, "Failed: ${err.message}", Toast.LENGTH_LONG).show()
            } finally {
                isDownloading = false
            }
        }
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
        binding.snifferWebView.stopLoading()
        binding.snifferWebView.destroy()
        super.onDestroy()
    }
}
