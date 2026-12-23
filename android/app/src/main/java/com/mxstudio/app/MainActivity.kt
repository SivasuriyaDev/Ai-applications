package com.mxstudio.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.mxstudio.app.backend.LocalMediaService
import com.mxstudio.app.backend.NetClient
import com.mxstudio.app.backend.SafePathUtils
import org.json.JSONObject
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private class BackgroundAudioWebView(context: Context) : WebView(context) {
        @Volatile var keepAliveInBackground: Boolean = false

        override fun onWindowVisibilityChanged(visibility: Int) {
            if (visibility != View.GONE && visibility != View.INVISIBLE) {
                super.onWindowVisibilityChanged(visibility)
            } else if (!keepAliveInBackground) {
                super.onWindowVisibilityChanged(visibility)
            }
        }
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: BackgroundAudioWebView
    private var fullscreenContainer: FrameLayout? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var trailerOverlay: FrameLayout? = null
    private var trailerWebView: WebView? = null

    private var server: LocalWebBridgeServer? = null
    private var serverBaseUrl: String = ""
    private val mainHandler = Handler(Looper.getMainLooper())

    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private lateinit var fileChooserLauncher: ActivityResultLauncher<Array<String>>
    private lateinit var nativePlayerLauncher: ActivityResultLauncher<Intent>
    private lateinit var storagePermissionLauncher: ActivityResultLauncher<Array<String>>
    private lateinit var notificationPermissionLauncher: ActivityResultLauncher<String>
    private var storagePermissionPromptedOnLaunch: Boolean = false
    private var notificationPermissionPrompted: Boolean = false
    private var desiredWebOrientation: Int = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    @Volatile private var isBackgroundAudioActive: Boolean = false
    @Volatile private var isImmersiveVideoFullscreen: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(false)

        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.parseColor("#050608")
        window.navigationBarColor = Color.parseColor("#050608")

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#050608"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        setContentView(rootContainer)
        NetClient.attachWebViewHost(rootContainer)

        registerLaunchers()
        startBridgeServer()
        setupWebView()
        setupBackHandler()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("$serverBaseUrl/")
        }

        MediaPlaybackService.actionHandler = { action, seekSec ->
            mainHandler.post {
                if (::webView.isInitialized) {
                    val safeAction = JSONObject.quote(action)
                    val seekArg = if (seekSec != null) seekSec.toString() else "undefined"
                    webView.evaluateJavascript(
                        "window.__mxOnMediaControlAction && window.__mxOnMediaControlAction($safeAction, $seekArg);",
                        null
                    )
                }
            }
        }

        MediaPlaybackService.stateHandler = { stateJson ->
            mainHandler.post {
                if (::webView.isInitialized) {
                    val safePayload = JSONObject.quote(stateJson)
                    webView.evaluateJavascript(
                        "window.__mxOnNativeAudioState && window.__mxOnNativeAudioState($safePayload);",
                        null
                    )
                }
            }
        }

        handleExternalMediaIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleExternalMediaIntent(intent)
    }

    private fun registerLaunchers() {
        fileChooserLauncher = registerForActivityResult(
            ActivityResultContracts.OpenMultipleDocuments()
        ) { uris ->
            val callback = pendingFileCallback
            pendingFileCallback = null
            if (callback != null) {
                callback.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
            }
        }

        nativePlayerLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            val data = result.data ?: return@registerForActivityResult
            val id = data.getStringExtra(NativePlayerActivity.EXTRA_RESULT_ID) ?: return@registerForActivityResult
            val resumeSec = data.getDoubleExtra(NativePlayerActivity.EXTRA_RESULT_RESUME_SEC, 0.0)
            val durationSec = data.getDoubleExtra(NativePlayerActivity.EXTRA_RESULT_DURATION_SEC, 0.0)
            val safeId = JSONObject.quote(id)
            mainHandler.post {
                if (::webView.isInitialized) {
                    webView.evaluateJavascript(
                        "window.__mxOnNativePlayerProgress && window.__mxOnNativePlayerProgress($safeId, $resumeSec, $durationSec);",
                        null
                    )
                }
            }
        }

        storagePermissionLauncher = registerForActivityResult(
            ActivityResultContracts.RequestMultiplePermissions()
        ) { _ ->
            val granted = LocalMediaService.hasStoragePermission(this)
            mainHandler.post {
                if (::webView.isInitialized) {
                    webView.evaluateJavascript(
                        "window.__mxOnStoragePermissionResult && window.__mxOnStoragePermissionResult($granted);",
                        null
                    )
                }
            }
        }

        notificationPermissionLauncher = registerForActivityResult(
            ActivityResultContracts.RequestPermission()
        ) { _ -> }
    }

    private fun ensureNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (notificationPermissionPrompted) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notificationPermissionPrompted = true
            mainHandler.post {
                runCatching {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
        }
    }

    private fun requestStoragePermissionsNative() {
        val perms = LocalMediaService.requiredPermissions()
        if (perms.isNotEmpty()) {
            storagePermissionLauncher.launch(perms)
        }
    }

    private fun startBridgeServer() {
        val srv = LocalWebBridgeServer(applicationContext)
        val port = srv.start()
        server = srv
        serverBaseUrl = "http://127.0.0.1:$port"
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        webView = BackgroundAudioWebView(this).apply {
            setBackgroundColor(Color.parseColor("#050608"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
        }

        val s = webView.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.mediaPlaybackRequiresUserGesture = false
        s.allowFileAccess = true
        s.allowContentAccess = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        s.useWideViewPort = true
        s.loadWithOverviewMode = true
        s.setSupportZoom(false)
        s.builtInZoomControls = false
        s.displayZoomControls = false
        s.setSupportMultipleWindows(false)
        s.cacheMode = WebSettings.LOAD_DEFAULT
        s.userAgentString = sanitizeWebViewUserAgent(s.userAgentString)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(AndroidNativeBridge(), "AndroidNativeBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url?.toString() ?: return false
                // Never hijack subframe/iframe navigations (critical for YouTube trailer embeds)
                if (request.isForMainFrame == false) {
                    return if (
                        url.startsWith("http://", ignoreCase = true) ||
                        url.startsWith("https://", ignoreCase = true) ||
                        url.startsWith("about:", ignoreCase = true) ||
                        url.startsWith("data:", ignoreCase = true) ||
                        url.startsWith("blob:", ignoreCase = true)
                    ) {
                        false
                    } else {
                        true
                    }
                }
                if (url.startsWith(serverBaseUrl)) {
                    return false
                }
                if (
                    url.startsWith("http://127.0.0.1:") ||
                    url.startsWith("http://localhost:") ||
                    url.startsWith("about:", ignoreCase = true) ||
                    url.startsWith("data:", ignoreCase = true) ||
                    url.startsWith("blob:", ignoreCase = true)
                ) {
                    return false
                }
                openExternalUri(url)
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!storagePermissionPromptedOnLaunch) {
                    storagePermissionPromptedOnLaunch = true
                    if (!LocalMediaService.hasStoragePermission(this@MainActivity)) {
                        mainHandler.postDelayed({
                            if (!isFinishing && !isDestroyed && !LocalMediaService.hasStoragePermission(this@MainActivity)) {
                                requestStoragePermissionsNative()
                            }
                        }, 650L)
                    }
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.BLACK)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                val acceptTypes = fileChooserParams?.acceptTypes
                    ?.map { it.trim() }
                    ?.filter { it.isNotEmpty() }
                    ?.ifEmpty { listOf("*/*") }
                    ?: listOf("*/*")
                return try {
                    fileChooserLauncher.launch(acceptTypes.toTypedArray())
                    true
                } catch (_: Throwable) {
                    pendingFileCallback = null
                    false
                }
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                showFullscreenCustomView(view, callback)
            }

            override fun onHideCustomView() {
                hideFullscreenCustomView()
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            val fallbackName = SafePathUtils.inferFilenameFromDispositionOrUrl(
                contentDisposition = contentDisposition,
                url = url,
                mimeType = mimeType
            )
            enqueueSystemDownload(url, fallbackName, null, userAgent)
        }

        rootContainer.addView(webView)
    }

    private fun setupBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (fullscreenContainer != null) {
                    hideFullscreenCustomView()
                    return
                }
                if (trailerOverlay != null) {
                    closeTrailerOverlay()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.__mxHandleAndroidBack ? String(window.__mxHandleAndroidBack()) : 'none';}catch(e){return 'none';}})();"
                ) { res ->
                    val cleaned = res?.trim()?.trim('"') ?: "none"
                    if (cleaned == "handled" || cleaned == "true") {
                        return@evaluateJavascript
                    }
                    val currentUrl = webView.url ?: ""
                    val isAtSpaRoot = currentUrl.startsWith(serverBaseUrl)
                    if (!isAtSpaRoot && webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })
    }

    private fun handleExternalMediaIntent(intent: Intent?) {
        val data = intent?.data ?: return
        val scheme = data.scheme?.lowercase() ?: return
        if (scheme != "content" && scheme != "file") return
        val title = data.lastPathSegment?.substringAfterLast('/') ?: "Local Media"
        val playerIntent = Intent(this, NativePlayerActivity::class.java).apply {
            putExtra(NativePlayerActivity.EXTRA_ID, "intent:${data}")
            putExtra(NativePlayerActivity.EXTRA_URL, data.toString())
            putExtra(NativePlayerActivity.EXTRA_TITLE, title)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        nativePlayerLauncher.launch(playerIntent)
    }

    private fun openExternalUri(rawUrl: String) {
        val trimmed = rawUrl.trim()
        if (!trimmed.startsWith("http://", ignoreCase = true) &&
            !trimmed.startsWith("https://", ignoreCase = true) &&
            !trimmed.startsWith("magnet:", ignoreCase = true)
        ) {
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmed))
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No app found to open link", Toast.LENGTH_SHORT).show()
        } catch (_: Throwable) {
        }
    }

    private fun enqueueSystemDownload(
        rawUrl: String,
        filename: String?,
        referer: String?,
        userAgent: String?
    ) {
        val resolvedUrl = if (rawUrl.startsWith("/")) "$serverBaseUrl$rawUrl" else rawUrl
        if (!resolvedUrl.startsWith("http://", ignoreCase = true) &&
            !resolvedUrl.startsWith("https://", ignoreCase = true)
        ) {
            return
        }
        val safeFilename = SafePathUtils.sanitizeDownloadFilename(filename, "mx_studio_media.mp4")
        mainHandler.post {
            try {
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                    ?: return@post
                val request = DownloadManager.Request(Uri.parse(resolvedUrl)).apply {
                    setTitle(safeFilename)
                    setDescription("Downloading via MX Studio")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeFilename)
                    if (!referer.isNullOrBlank()) addRequestHeader("Referer", referer)
                    if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                }
                dm.enqueue(request)
                Toast.makeText(this, "Downloading to Downloads/$safeFilename", Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
                openExternalUri(resolvedUrl)
            }
        }
    }

    private fun sanitizeWebViewUserAgent(rawUa: String?): String {
        val base = rawUa.orEmpty().trim()
        if (base.isEmpty()) return base
        return base
            .replace("; wv", "")
            .replace(Regex("""\s{2,}"""), " ")
            .trim()
    }

    private fun showFullscreenCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
        if (view == null) {
            callback?.onCustomViewHidden()
            return
        }
        if (fullscreenContainer != null) {
            callback?.onCustomViewHidden()
            return
        }
        customViewCallback = callback
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        val container = FrameLayout(this@MainActivity).apply {
            setBackgroundColor(Color.BLACK)
            addView(
                view,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        fullscreenContainer = container
        rootContainer.addView(container)
        webView.visibility = View.GONE
        trailerOverlay?.visibility = View.GONE
        applySystemBarMode(true)
    }

    private fun hideFullscreenCustomView() {
        fullscreenContainer?.let { rootContainer.removeView(it) }
        fullscreenContainer = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        if (trailerOverlay != null) {
            trailerOverlay?.visibility = View.VISIBLE
        } else {
            webView.visibility = View.VISIBLE
        }
        requestedOrientation = desiredWebOrientation
        applySystemBarMode(isImmersiveVideoFullscreen)
    }

    private fun applySystemBarMode(fullscreen: Boolean) {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        if (fullscreen) {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                window.attributes = window.attributes.apply {
                    layoutInDisplayCutoutMode =
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                        } else {
                            WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                        }
                }
            }
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                )
        } else {
            WindowCompat.setDecorFitsSystemWindows(window, true)
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            window.statusBarColor = Color.parseColor("#050608")
            window.navigationBarColor = Color.parseColor("#050608")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                window.attributes = window.attributes.apply {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
                }
            }
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showTrailerOverlay(ytId: String, title: String) {
        closeTrailerOverlay()
        val dp = { v: Int ->
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                v.toFloat(),
                resources.displayMetrics
            ).toInt()
        }

        val overlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#E6050608"))
            isClickable = true
            isFocusable = true
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0B0E16"))
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val titleView = TextView(this).apply {
            text = title.ifBlank { "Official Trailer" }
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }

        var isTrailerMuted = true

        val soundBtn = TextView(this).apply {
            text = "Unmute"
            setTextColor(Color.parseColor("#6EE7B7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setBackgroundColor(Color.parseColor("#112622"))
            setPadding(dp(12), dp(7), dp(12), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                isTrailerMuted = !isTrailerMuted
                text = if (isTrailerMuted) "Unmute" else "Mute"
                val jsArg = if (isTrailerMuted) "true" else "false"
                trailerWebView?.evaluateJavascript("window.__mxSetTrailerMuted && window.__mxSetTrailerMuted($jsArg);", null)
            }
        }

        val openYtBtn = TextView(this).apply {
            text = "YouTube"
            setTextColor(Color.parseColor("#FDA4AF"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setBackgroundColor(Color.parseColor("#2A1219"))
            setPadding(dp(12), dp(7), dp(12), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                openExternalUri("https://www.youtube.com/watch?v=$ytId")
            }
        }

        val closeBtn = TextView(this).apply {
            text = "Close"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setBackgroundColor(Color.parseColor("#E11D48"))
            setPadding(dp(14), dp(7), dp(14), dp(7))
            setOnClickListener {
                closeTrailerOverlay()
            }
        }

        topBar.addView(titleView)
        topBar.addView(soundBtn)
        topBar.addView(openYtBtn)
        topBar.addView(closeBtn)

        val playerWebView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.userAgentString = sanitizeWebViewUserAgent(settings.userAgentString)
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val u = request?.url?.toString() ?: return false
                    if (request.isForMainFrame == false) return false
                    val host = request.url?.host?.lowercase(Locale.US).orEmpty()
                    if (
                        host == "www.youtube.com" ||
                        host == "youtube.com" ||
                        host == "m.youtube.com" ||
                        host == "www.youtube-nocookie.com" ||
                        host == "youtube-nocookie.com" ||
                        host.endsWith(".googlevideo.com") ||
                        host.endsWith(".ytimg.com") ||
                        u.startsWith("https://www.mxstudio.app", ignoreCase = true)
                    ) {
                        return false
                    }
                    openExternalUri(u)
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun getDefaultVideoPoster(): Bitmap {
                    return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                        eraseColor(Color.BLACK)
                    }
                }

                override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                    showFullscreenCustomView(view, callback)
                }

                override fun onHideCustomView() {
                    hideFullscreenCustomView()
                }
            }
        }

        val embedHtml = """
            <!doctype html>
            <html>
            <head>
              <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
              <style>
                html, body { margin:0; padding:0; width:100%; height:100%; background:#050608; overflow:hidden; position:relative; }
                .poster { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:0.45; }
                iframe { position:relative; z-index:2; border:0; width:100%; height:100%; display:block; background:transparent; }
              </style>
            </head>
            <body>
              <img class="poster" src="https://i.ytimg.com/vi/$ytId/hqdefault.jpg" alt="" />
              <iframe
                id="ytFrame"
                src="https://www.youtube.com/embed/$ytId?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1&origin=https%3A%2F%2Fwww.mxstudio.app"
                referrerpolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowfullscreen>
              </iframe>
              <script>
                (function() {
                  var f = document.getElementById('ytFrame');
                  var isPrimary = true;
                  function sendCmd(func, args) {
                    if (!f || !f.contentWindow) return;
                    try {
                      f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: func, args: args || [] }), '*');
                    } catch (e) {}
                  }
                  window.__mxSetTrailerMuted = function(muted) {
                    sendCmd(muted ? 'mute' : 'unMute');
                    if (!muted) { sendCmd('setVolume', [100]); sendCmd('playVideo'); }
                  };
                  window.addEventListener('message', function(ev) {
                    try {
                      var data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
                      if (!data) return;
                      if (data.event === 'onReady') {
                        sendCmd('playVideo');
                      } else if (data.event === 'onError' && isPrimary) {
                        isPrimary = false;
                        f.src = 'https://www.youtube-nocookie.com/embed/$ytId?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1&origin=https%3A%2F%2Fwww.mxstudio.app';
                      }
                    } catch (e) {}
                  });
                  if (f) {
                    f.addEventListener('load', function() {
                      try {
                        f.contentWindow.postMessage(JSON.stringify({ event: 'listening' }), '*');
                      } catch (e) {}
                    });
                  }
                })();
              </script>
            </body>
            </html>
        """.trimIndent()

        // Using an HTTPS base URL ensures YouTube receives a valid Referer (prevents Error 153 on 127.0.0.1)
        playerWebView.loadDataWithBaseURL(
            "https://www.mxstudio.app/",
            embedHtml,
            "text/html",
            "UTF-8",
            null
        )

        column.addView(topBar)
        column.addView(playerWebView)
        overlay.addView(column)

        trailerOverlay = overlay
        trailerWebView = playerWebView
        rootContainer.addView(overlay)
    }

    private fun closeTrailerOverlay() {
        val wv = trailerWebView
        trailerWebView = null
        if (wv != null) {
            runCatching {
                wv.stopLoading()
                wv.loadUrl("about:blank")
                wv.destroy()
            }
        }
        val ov = trailerOverlay
        trailerOverlay = null
        if (ov != null) {
            rootContainer.removeView(ov)
        }
        if (fullscreenContainer == null && ::webView.isInitialized) {
            webView.visibility = View.VISIBLE
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (isImmersiveVideoFullscreen || fullscreenContainer != null) {
            applySystemBarMode(true)
        }
        val nativeActive = MediaPlaybackService.isActivelyPlaying()
        if (nativeActive) {
            isBackgroundAudioActive = true
        }
        if (::webView.isInitialized) {
            webView.keepAliveInBackground = isBackgroundAudioActive
            webView.onResume()
            webView.resumeTimers()
            val latestState = MediaPlaybackService.getCurrentStateJson()
            if (MediaPlaybackService.isServiceRunning && !latestState.isNullOrBlank()) {
                val safePayload = JSONObject.quote(latestState)
                mainHandler.post {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript(
                            "window.__mxOnNativeAudioState && window.__mxOnNativeAudioState($safePayload);",
                            null
                        )
                    }
                }
            }
        }
        trailerWebView?.onResume()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && (isImmersiveVideoFullscreen || fullscreenContainer != null)) {
            applySystemBarMode(true)
        }
    }

    override fun onPause() {
        trailerWebView?.onPause()
        val keepAlive = isBackgroundAudioActive || MediaPlaybackService.isActivelyPlaying()
        isBackgroundAudioActive = keepAlive
        if (::webView.isInitialized) {
            webView.keepAliveInBackground = keepAlive
            if (!keepAlive) {
                webView.onPause()
            } else {
                webView.resumeTimers()
            }
        }
        super.onPause()
    }

    override fun onDestroy() {
        MediaPlaybackService.actionHandler = null
        MediaPlaybackService.stateHandler = null
        if (isFinishing) {
            isBackgroundAudioActive = false
            MediaPlaybackService.scheduleStop(applicationContext, 0L)
        }
        NetClient.detachWebViewHost(if (::rootContainer.isInitialized) rootContainer else null)
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        closeTrailerOverlay()
        if (::webView.isInitialized) {
            webView.keepAliveInBackground = false
            rootContainer.removeView(webView)
            webView.destroy()
        }
        server?.stop()
        server = null
        super.onDestroy()
    }

    inner class AndroidNativeBridge {

        @JavascriptInterface
        fun isNativeAndroid(): Boolean = true

        @JavascriptInterface
        fun getBaseUrl(): String = serverBaseUrl

        @JavascriptInterface
        fun getVersionName(): String {
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    packageManager.getPackageInfo(
                        packageName,
                        android.content.pm.PackageManager.PackageInfoFlags.of(0L)
                    ).versionName ?: "2.0.0"
                } else {
                    @Suppress("DEPRECATION")
                    packageManager.getPackageInfo(packageName, 0).versionName ?: "2.0.0"
                }
            } catch (_: Throwable) {
                "2.0.0"
            }
        }

        @JavascriptInterface
        fun openNativePlayer(payloadJson: String): Boolean {
            return try {
                val obj = JSONObject(payloadJson)
                val rawUrl = obj.optString("url", "").trim()
                if (rawUrl.isEmpty()) return false
                val finalUrl = if (rawUrl.startsWith("/")) "$serverBaseUrl$rawUrl" else rawUrl
                val intent = Intent(this@MainActivity, NativePlayerActivity::class.java).apply {
                    putExtra(NativePlayerActivity.EXTRA_ID, obj.optString("id", ""))
                    putExtra(NativePlayerActivity.EXTRA_URL, finalUrl)
                    putExtra(NativePlayerActivity.EXTRA_TITLE, obj.optString("title", "MX Studio"))
                    putExtra(NativePlayerActivity.EXTRA_SUBTITLE, obj.optString("subtitle", ""))
                    putExtra(NativePlayerActivity.EXTRA_REFERER, obj.optString("referer", ""))
                    putExtra(NativePlayerActivity.EXTRA_USER_AGENT, obj.optString("userAgent", ""))
                    putExtra(NativePlayerActivity.EXTRA_COOKIE, obj.optString("cookie", ""))
                    putExtra(NativePlayerActivity.EXTRA_ORIGIN, obj.optString("origin", ""))
                    putExtra(NativePlayerActivity.EXTRA_CLEARKEY_KID, obj.optString("clearKeyKid", ""))
                    putExtra(NativePlayerActivity.EXTRA_CLEARKEY_KEY, obj.optString("clearKeyKey", ""))
                    putExtra(NativePlayerActivity.EXTRA_RESUME_SEC, obj.optDouble("resumeSec", 0.0))
                    putExtra(NativePlayerActivity.EXTRA_DURATION_SEC, obj.optDouble("durationSec", 0.0))
                    putExtra(NativePlayerActivity.EXTRA_IS_LIVE, obj.optBoolean("isLiveStream", false))
                    putExtra(NativePlayerActivity.EXTRA_PREFER_SW, obj.optBoolean("preferSwDecoder", false))
                    putExtra(NativePlayerActivity.EXTRA_AUDIO_TRACK_INDEX, obj.optInt("audioTrackIndex", -1))
                    putExtra(NativePlayerActivity.EXTRA_SUBTITLES_JSON, obj.optString("subtitlesJson", "[]"))
                }
                mainHandler.post {
                    nativePlayerLauncher.launch(intent)
                }
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun downloadMedia(url: String, filename: String?, referer: String?, userAgent: String?) {
            enqueueSystemDownload(url, filename, referer, userAgent)
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            mainHandler.post {
                openExternalUri(url)
            }
        }

        @JavascriptInterface
        fun openTrailerPlayer(ytId: String, title: String?): Boolean {
            val cleaned = ytId.trim()
            if (!cleaned.matches(Regex("^[A-Za-z0-9_-]{11}$"))) return false
            mainHandler.post {
                showTrailerOverlay(cleaned, title.orEmpty())
            }
            return true
        }

        @JavascriptInterface
        fun hasStoragePermission(): Boolean {
            return LocalMediaService.hasStoragePermission(this@MainActivity)
        }

        @JavascriptInterface
        fun requestStoragePermission(): Boolean {
            mainHandler.post {
                if (LocalMediaService.hasStoragePermission(this@MainActivity)) {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript(
                            "window.__mxOnStoragePermissionResult && window.__mxOnStoragePermissionResult(true);",
                            null
                        )
                    }
                } else {
                    requestStoragePermissionsNative()
                }
            }
            return true
        }

        @JavascriptInterface
        fun openAppStorageSettings(): Boolean {
            mainHandler.post {
                runCatching {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }
            }
            return true
        }

        @JavascriptInterface
        fun setScreenOrientation(mode: String?): Boolean {
            val target = when (mode?.trim()?.lowercase(Locale.US)) {
                "sensor", "auto" -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
                "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            desiredWebOrientation = target
            mainHandler.post {
                if (fullscreenContainer == null) {
                    requestedOrientation = target
                }
            }
            return true
        }

        @JavascriptInterface
        fun setFullscreenUi(enabled: Boolean): Boolean {
            isImmersiveVideoFullscreen = enabled
            mainHandler.post {
                applySystemBarMode(enabled || fullscreenContainer != null)
            }
            return true
        }

        private fun resolveBridgeMediaUrls(obj: JSONObject) {
            if (serverBaseUrl.isBlank()) return
            val rawUrl = obj.optString("url", "").trim()
            if (rawUrl.startsWith("/")) {
                obj.put("url", "$serverBaseUrl$rawUrl")
            }
            val rawArt = obj.optString("artworkUrl", "").trim()
            if (rawArt.startsWith("/")) {
                obj.put("artworkUrl", "$serverBaseUrl$rawArt")
            }
            val queueArr = obj.optJSONArray("queue")
            if (queueArr != null) {
                for (i in 0 until queueArr.length()) {
                    val qObj = queueArr.optJSONObject(i) ?: continue
                    val qUrl = qObj.optString("url", "").trim()
                    if (qUrl.startsWith("/")) {
                        qObj.put("url", "$serverBaseUrl$qUrl")
                    }
                    val qArt = qObj.optString("artworkUrl", "").trim()
                    if (qArt.startsWith("/")) {
                        qObj.put("artworkUrl", "$serverBaseUrl$qArt")
                    }
                }
            }
        }

        @JavascriptInterface
        fun playNativeAudio(payloadJson: String): Boolean {
            return try {
                val obj = JSONObject(payloadJson)
                val rawUrl = obj.optString("url", "").trim()
                if (rawUrl.isEmpty()) return false
                resolveBridgeMediaUrls(obj)
                val playing = obj.optBoolean("isPlaying", true)
                isBackgroundAudioActive = playing || MediaPlaybackService.isActivelyPlaying()
                if (::webView.isInitialized) webView.keepAliveInBackground = isBackgroundAudioActive
                if (playing) ensureNotificationPermissionIfNeeded()
                MediaPlaybackService.playNative(applicationContext, obj.toString())
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun updateNativeAudioQueue(payloadJson: String): Boolean {
            return try {
                val obj = JSONObject(payloadJson)
                resolveBridgeMediaUrls(obj)
                MediaPlaybackService.updateQueue(applicationContext, obj.toString())
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun getNativeAudioState(): String {
            return MediaPlaybackService.getCurrentStateJson().orEmpty()
        }

        @JavascriptInterface
        fun controlNativeAudio(action: String, value: Double): Boolean {
            return try {
                val act = action.trim().lowercase(Locale.US)
                if (act == "pause") {
                    isBackgroundAudioActive = false
                    if (::webView.isInitialized) webView.keepAliveInBackground = false
                } else if (act == "play" || act == "resume") {
                    isBackgroundAudioActive = true
                    if (::webView.isInitialized) webView.keepAliveInBackground = true
                } else if (act == "stop") {
                    isBackgroundAudioActive = false
                    if (::webView.isInitialized) webView.keepAliveInBackground = false
                    MediaPlaybackService.scheduleStop(applicationContext, 0L)
                    return true
                }
                MediaPlaybackService.control(applicationContext, act, value)
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun updateMediaPlayback(payloadJson: String): Boolean {
            return try {
                val obj = JSONObject(payloadJson)
                val playing = obj.optBoolean("isPlaying", false)
                isBackgroundAudioActive = playing
                if (::webView.isInitialized) webView.keepAliveInBackground = playing
                if (playing) {
                    ensureNotificationPermissionIfNeeded()
                }
                val rawArt = obj.optString("artworkUrl", "").trim()
                if (rawArt.startsWith("/") && serverBaseUrl.isNotBlank()) {
                    obj.put("artworkUrl", "$serverBaseUrl$rawArt")
                }
                MediaPlaybackService.updateMirror(applicationContext, obj.toString(), playing)
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun clearMediaPlayback(): Boolean {
            isBackgroundAudioActive = false
            if (::webView.isInitialized) webView.keepAliveInBackground = false
            MediaPlaybackService.scheduleStop(applicationContext, 650L)
            return true
        }
    }
}
