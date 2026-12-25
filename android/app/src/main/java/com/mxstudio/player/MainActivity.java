package com.mxstudio.player;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.mxstudio.player.backend.LocalMediaService;
import com.mxstudio.player.backend.MoviesService;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int REQ_STORAGE_PERMS = 7101;
    private static WeakReference<MainActivity> activeInstance = new WeakReference<>(null);

    private LocalWebBridgeServer bridgeServer;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        activeInstance = new WeakReference<>(this);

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

        Window window = getWindow();
        if (window != null) {
            int oledBg = Color.parseColor("#050608");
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
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setDomStorageEnabled(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            preWebView.addJavascriptInterface(new NativeBridgeJsInterface(), "AndroidNativeBridge");
        }

        super.load();

        if (getBridge() != null && getBridge().getWebView() != null) {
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
            });
        }
    }

    @Override
    public void onDestroy() {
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
                if (referer != null && !referer.isEmpty()) req.addRequestHeader("Referer", referer);
                if (userAgent != null && !userAgent.isEmpty()) req.addRequestHeader("User-Agent", userAgent);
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
            return true;
        }

        @JavascriptInterface
        public boolean clearMediaPlayback() {
            return controlNativeAudio("stop", 0);
        }

        @JavascriptInterface
        public boolean playNativeAudio(String payloadJson) {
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
    }
}
