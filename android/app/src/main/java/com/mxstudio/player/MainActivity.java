package com.mxstudio.player;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import android.widget.FrameLayout;
import androidx.media3.ui.PlayerView;
import com.mxstudio.player.backend.ConnectivityService;
import com.mxstudio.player.backend.LocalMediaService;
import com.mxstudio.player.backend.MoviesService;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_STORAGE_PERMS = 7101;
    private static WeakReference<MainActivity> activeInstance = new WeakReference<>(null);

    private LocalWebBridgeServer bridgeServer;
    private EmbeddedVideoController embeddedVideoController;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        activeInstance = new WeakReference<>(this);

        // Initialize connectivity diagnostics & DNS preferences before bridge requests
        ConnectivityService.init(getApplicationContext());

        // Start embedded HTTP server BEFORE Capacitor initializes WebView so getBaseUrl() is immediately ready
        bridgeServer = new LocalWebBridgeServer(this);
        try {
            bridgeServer.start();
        } catch (Exception ignored) {}

        // Preload offline movie database in background thread
        Thread preload = new Thread(() -> MoviesService.ensureInitialized(getApplicationContext()), "MXPreloadDB");
        preload.setDaemon(true);
        preload.start();

        super.onCreate(savedInstanceState);
        setTheme(R.style.AppTheme_NoActionBar);

        Window window = getWindow();
        if (window != null) {
            int oledBg = Color.parseColor("#050608");
            window.setBackgroundDrawable(new ColorDrawable(oledBg));
            window.getDecorView().setBackgroundColor(oledBg);
            window.setStatusBarColor(oledBg);
            window.setNavigationBarColor(oledBg);
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    setEnabled(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.__mxHandleAndroidBack ? String(window.__mxHandleAndroidBack()) : 'none';}catch(e){return 'none';}})();",
                    res -> {
                        String cleaned = res != null ? res.replace("\"", "").trim() : "none";
                        if ("handled".equals(cleaned) || "true".equals(cleaned)) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }

    @Override
    protected void load() {
        WebView preWebView = findViewById(com.getcapacitor.android.R.id.webview);
        if (preWebView != null) {
            preWebView.setBackgroundColor(Color.parseColor("#050608"));
            WebSettings settings = preWebView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.setSafeBrowsingEnabled(true);
            }

            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(preWebView, true);

            // WebView remote debugging allowed ONLY in Android debug builds when enabled by admin settings
            boolean isAppDebuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            boolean wantDebugging = ConnectivityService.getSettings(this).optBoolean("webViewDebugging", false);
            WebView.setWebContentsDebuggingEnabled(isAppDebuggable && wantDebugging);

            initEmbeddedVideoUnderlay(preWebView);

            preWebView.addJavascriptInterface(new NativeBridgeJsInterface(), "AndroidNativeBridge");
            preWebView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                    super.onProgressChanged(view, newProgress);
                    evalJs("window.__mxOnWebViewProgress && window.__mxOnWebViewProgress(" + newProgress + ");");
                }
            });
        }

        super.load();

        if (getBridge() != null && getBridge().getWebView() != null) {
            initEmbeddedVideoUnderlay(getBridge().getWebView());
            getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
                @Nullable
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri u = request != null ? request.getUrl() : null;
                    if (u != null) {
                        String path = u.getPath();
                        String method = request.getMethod();
                        if (path != null && (path.startsWith("/api/") || "/healthz".equals(path))
                            && ("GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method))) {
                            String pq = u.getEncodedQuery() != null
                                ? (u.getEncodedPath() + "?" + u.getEncodedQuery())
                                : u.getEncodedPath();
                            return bridgeServer.interceptWebViewGet(pq, request.getRequestHeaders());
                        }
                    }
                    return super.shouldInterceptRequest(view, request);
                }

                @Override
                public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                    // STRICT SECURITY POLICY: Never bypass or proceed past SSL certificate failures
                    handler.cancel();
                    String failedUrl = error != null && error.getUrl() != null ? error.getUrl() : "";
                    String msg = "SSL/TLS certificate verification failed in WebView (code "
                        + (error != null ? error.getPrimaryError() : -1) + ").";
                    ConnectivityService.addLog("error", "webview", failedUrl, "ssl_error", msg);
                    notifyWebViewDiagnosticError(failedUrl, "ssl_error", msg);
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    super.onReceivedError(view, request, error);
                    if (request != null && request.isForMainFrame()) {
                        String failedUrl = request.getUrl() != null ? request.getUrl().toString() : "";
                        int code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null ? error.getErrorCode() : -1;
                        String reason = (!ConnectivityService.isNetworkAvailable(MainActivity.this))
                            ? "network_unavailable"
                            : (code == ERROR_TIMEOUT ? "timeout" : (code == ERROR_HOST_LOOKUP ? "dns_error" : "webview_incompat"));
                        String msg = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "WebView page load failed.";
                        ConnectivityService.addLog("warn", "webview", failedUrl, reason, msg);
                        notifyWebViewDiagnosticError(failedUrl, reason, msg);
                    }
                }

                @Override
                public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                    super.onReceivedHttpError(view, request, errorResponse);
                    if (request != null && request.isForMainFrame() && errorResponse != null) {
                        String failedUrl = request.getUrl() != null ? request.getUrl().toString() : "";
                        int status = errorResponse.getStatusCode();
                        if (status >= 500) {
                            String msg = "Server returned HTTP " + status + " during WebView load.";
                            ConnectivityService.addLog("warn", "webview", failedUrl, "server_unavailable", msg);
                            notifyWebViewDiagnosticError(failedUrl, "server_unavailable", msg);
                        }
                    }
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    ConnectivityService.addLog("error", "webview", null, "webview_incompat", "WebView renderer process terminated unexpectedly.");
                    notifyWebViewDiagnosticError("", "webview_incompat", "WebView renderer restarted cleanly.");
                    return true;
                }
            });
        }
    }

    private void notifyWebViewDiagnosticError(String url, String reason, String message) {
        String payload = JSONObject.quote(url != null ? url : "") + ","
            + JSONObject.quote(reason != null ? reason : "webview_incompat") + ","
            + JSONObject.quote(message != null ? message : "WebView loading issue.");
        evalJs("window.__mxOnWebViewNetworkError && window.__mxOnWebViewNetworkError(" + payload + ");");
    }

    private void initEmbeddedVideoUnderlay(WebView webView) {
        if (embeddedVideoController != null || webView == null) return;
        ViewParent vp = webView.getParent();
        if (!(vp instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) vp;
        parent.setBackgroundColor(Color.parseColor("#050608"));
        View inflated = LayoutInflater.from(this).inflate(R.layout.view_embedded_player, parent, false);
        if (!(inflated instanceof FrameLayout)) return;
        FrameLayout container = (FrameLayout) inflated;
        PlayerView playerView = container.findViewById(R.id.mx_embedded_player_view);
        if (playerView == null) return;
        parent.addView(container, 0);
        embeddedVideoController = new EmbeddedVideoController(
            this,
            container,
            playerView,
            new EmbeddedVideoController.StateListener() {
                @Override
                public void onStateJson(String snapshotJson) {
                    notifyNativeVideoState(snapshotJson);
                }

                @Override
                public void onSurfaceActiveChanged(boolean surfaceActive, boolean pipBounded) {
                    mainHandler.post(() -> {
                        WebView wv = getBridge() != null ? getBridge().getWebView() : findViewById(com.getcapacitor.android.R.id.webview);
                        if (wv == null) return;
                        boolean wantTransparentWebView = surfaceActive && !pipBounded;
                        if (surfaceActive && pipBounded) {
                            container.bringToFront();
                        } else {
                            wv.bringToFront();
                        }
                        wv.setBackgroundColor(wantTransparentWebView ? Color.TRANSPARENT : Color.parseColor("#050608"));
                        wv.invalidate();
                        ViewParent vpNow = wv.getParent();
                        if (vpNow instanceof View) {
                            ((View) vpNow).requestLayout();
                            ((View) vpNow).invalidate();
                        }
                    });
                }
            }
        );
    }

    @Override
    public void onStart() {
        super.onStart();
        if (embeddedVideoController != null) {
            embeddedVideoController.onHostStart();
        }
    }

    @Override
    public void onPause() {
        if (embeddedVideoController != null) {
            embeddedVideoController.onHostPause();
        }
        super.onPause();
    }

    @Override
    public void onStop() {
        if (embeddedVideoController != null) {
            embeddedVideoController.onHostStop();
        }
        super.onStop();
    }

    @Override
    public void onDestroy() {
        if (embeddedVideoController != null) {
            embeddedVideoController.release();
            embeddedVideoController = null;
        }
        if (bridgeServer != null) {
            bridgeServer.stop();
        }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_STORAGE_PERMS) {
            boolean granted = LocalMediaService.hasAnyStoragePermission(this);
            evalJs("window.__mxOnStoragePermissionResult && window.__mxOnStoragePermissionResult(" + granted + ");");
        }
    }

    public static void notifyNativePlayerProgress(String id, double resumeSec, double durationSec) {
        MainActivity act = activeInstance.get();
        if (act == null) return;
        String safeId = JSONObject.quote(id != null ? id : "");
        act.evalJs("window.__mxOnNativePlayerProgress && window.__mxOnNativePlayerProgress(" + safeId + "," + resumeSec + "," + durationSec + ");");
    }

    public static void notifyNativeAudioState(String snapshotJson) {
        MainActivity act = activeInstance.get();
        if (act == null) return;
        String quoted = JSONObject.quote(snapshotJson != null ? snapshotJson : "{}");
        act.evalJs("window.__mxOnNativeAudioState && window.__mxOnNativeAudioState(" + quoted + ");");
    }

    public static void notifyNativeVideoState(String snapshotJson) {
        MainActivity act = activeInstance.get();
        if (act == null) return;
        String quoted = JSONObject.quote(snapshotJson != null ? snapshotJson : "{}");
        act.evalJs("window.__mxOnNativeVideoState && window.__mxOnNativeVideoState(" + quoted + ");");
    }

    public static void notifyMediaControlAction(String action, double seekSec) {
        MainActivity act = activeInstance.get();
        if (act == null) return;
        String safeAct = JSONObject.quote(action != null ? action : "");
        act.evalJs("window.__mxOnMediaControlAction && window.__mxOnMediaControlAction(" + safeAct + "," + seekSec + ");");
    }

    private void evalJs(String js) {
        mainHandler.post(() -> {
            WebView wv = getBridge() != null ? getBridge().getWebView() : null;
            if (wv != null) {
                wv.evaluateJavascript(js, null);
            }
        });
    }

    private final class NativeBridgeJsInterface {

        @JavascriptInterface
        public boolean isNativeAndroid() {
            return true;
        }

        @JavascriptInterface
        public String getBaseUrl() {
            return bridgeServer != null ? bridgeServer.getBaseUrl() : "";
        }

        @JavascriptInterface
        public String getVersionName() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "2.1.0";
            }
        }

        @JavascriptInterface
        public boolean openNativePlayer(String payloadJson) {
            try {
                Intent intent = new Intent(MainActivity.this, NativePlayerActivity.class);
                intent.putExtra(NativePlayerActivity.EXTRA_PAYLOAD_JSON, payloadJson);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void downloadMedia(String url, String filename, String referer, String userAgent) {
            try {
                if (url == null || url.trim().isEmpty()) return;
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) return;
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url.trim()));
                String safeName = (filename != null && !filename.trim().isEmpty())
                    ? filename.replaceAll("[^A-Za-z0-9._\\- ]", "_")
                    : ("mxstudio_" + System.currentTimeMillis() + ".mp4");
                req.setTitle(safeName);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "MXStudio/" + safeName);
                String safeReferer = referer != null ? referer.replaceAll("[\\r\\n\\u0000]", "").trim() : "";
                String safeUa = userAgent != null ? userAgent.replaceAll("[\\r\\n\\u0000]", "").trim() : "";
                if (!safeReferer.isEmpty()) req.addRequestHeader("Referer", safeReferer);
                if (!safeUa.isEmpty()) req.addRequestHeader("User-Agent", safeUa);
                dm.enqueue(req);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            try {
                if (url == null || url.trim().isEmpty()) return;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                startActivity(intent);
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean openInExternalBrowserSafe(String url) {
            try {
                if (!ConnectivityService.isSafePublicHttpUrlSyntax(url)) return false;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isNetworkOnline() {
            return ConnectivityService.isNetworkAvailable(MainActivity.this);
        }

        @JavascriptInterface
        public boolean openTrailerPlayer(String ytId, String title) {
            try {
                if (ytId == null || !ytId.trim().matches("^[A-Za-z0-9_-]{11}$")) return false;
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=" + ytId.trim()));
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasStoragePermission() {
            return LocalMediaService.hasAnyStoragePermission(MainActivity.this);
        }

        @JavascriptInterface
        public boolean requestStoragePermission() {
            mainHandler.post(() -> ActivityCompat.requestPermissions(
                MainActivity.this,
                LocalMediaService.requiredPermissions(),
                REQ_STORAGE_PERMS
            ));
            return true;
        }

        @JavascriptInterface
        public boolean openAppStorageSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null));
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean setScreenOrientation(String mode) {
            mainHandler.post(() -> {
                if ("landscape".equalsIgnoreCase(mode)) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                } else if ("portrait".equalsIgnoreCase(mode)) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } else if ("sensor".equalsIgnoreCase(mode)) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
                } else {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean setFullscreenUi(boolean enabled) {
            mainHandler.post(() -> {
                Window w = getWindow();
                if (w == null) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowInsetsController ctrl = w.getInsetsController();
                    if (ctrl != null) {
                        if (enabled) ctrl.hide(WindowInsets.Type.systemBars());
                        else ctrl.show(WindowInsets.Type.systemBars());
                    }
                } else {
                    w.getDecorView().setSystemUiVisibility(
                        enabled
                            ? (View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY)
                            : View.SYSTEM_UI_FLAG_VISIBLE
                    );
                }
            });
            return true;
        }

        @JavascriptInterface
        public boolean updateMediaPlayback(String payloadJson) {
            if (payloadJson == null || payloadJson.trim().isEmpty()) return false;
            try {
                Intent i = new Intent(MainActivity.this, MediaPlaybackService.class);
                i.setAction(MediaPlaybackService.ACTION_WEB_SYNC);
                i.putExtra(MediaPlaybackService.EXTRA_JSON, payloadJson);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(i);
                } else {
                    startService(i);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean clearMediaPlayback() {
            try {
                Intent i = new Intent(MainActivity.this, MediaPlaybackService.class);
                i.setAction(MediaPlaybackService.ACTION_WEB_CLEAR);
                startService(i);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean playNativeAudio(String payloadJson) {
            if (payloadJson == null || payloadJson.trim().isEmpty()) return false;
            try {
                Intent i = new Intent(MainActivity.this, MediaPlaybackService.class);
                i.setAction(MediaPlaybackService.ACTION_PLAY_PAYLOAD);
                i.putExtra(MediaPlaybackService.EXTRA_JSON, payloadJson);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(i);
                } else {
                    startService(i);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean updateNativeAudioQueue(String payloadJson) {
            try {
                Intent i = new Intent(MainActivity.this, MediaPlaybackService.class);
                i.setAction(MediaPlaybackService.ACTION_UPDATE_QUEUE);
                i.putExtra(MediaPlaybackService.EXTRA_JSON, payloadJson);
                startService(i);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getNativeAudioState() {
            return MediaPlaybackService.getLastSnapshotJson();
        }

        @JavascriptInterface
        public boolean controlNativeAudio(String action, double value) {
            try {
                Intent i = new Intent(MainActivity.this, MediaPlaybackService.class);
                i.setAction(MediaPlaybackService.ACTION_CONTROL);
                i.putExtra(MediaPlaybackService.EXTRA_CTRL_ACTION, action);
                i.putExtra(MediaPlaybackService.EXTRA_CTRL_VALUE, value);
                startService(i);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isEmbeddedVideoAvailable() {
            return embeddedVideoController != null;
        }

        @JavascriptInterface
        public boolean playEmbeddedVideo(String payloadJson) {
            if (embeddedVideoController == null || payloadJson == null || payloadJson.trim().isEmpty()) {
                return false;
            }
            embeddedVideoController.play(payloadJson);
            return true;
        }

        @JavascriptInterface
        public boolean controlEmbeddedVideo(String action, String valueJson) {
            if (embeddedVideoController == null || action == null) {
                return false;
            }
            embeddedVideoController.control(action, valueJson != null ? valueJson : "");
            return true;
        }

        @JavascriptInterface
        public boolean stopEmbeddedVideo() {
            if (embeddedVideoController == null) {
                return false;
            }
            embeddedVideoController.stop();
            return true;
        }

        @JavascriptInterface
        public String getEmbeddedVideoState() {
            return embeddedVideoController != null ? embeddedVideoController.getLastSnapshotJson() : "{}";
        }

        @JavascriptInterface
        public String captureEmbeddedVideoFrame() {
            return embeddedVideoController != null ? embeddedVideoController.captureFrameDataUrl() : "";
        }
    }
}
