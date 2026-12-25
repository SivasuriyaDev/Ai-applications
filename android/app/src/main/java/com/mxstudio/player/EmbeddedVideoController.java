package com.mxstudio.player;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager;
import androidx.media3.exoplayer.drm.FrameworkMediaDrm;
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import com.mxstudio.player.backend.NetClient;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import okhttp3.OkHttpClient;
import org.json.JSONArray;
import org.json.JSONObject;

@OptIn(markerClass = UnstableApi.class)
public final class EmbeddedVideoController {

    public interface StateListener {
        void onStateJson(String snapshotJson);
        void onSurfaceActiveChanged(boolean transparentWebView, boolean pipBounded);
    }

    private static final class TrackEntry {
        final TrackGroup group;
        final int trackIndex;
        final String label;
        final String language;
        final String codec;
        final boolean selected;

        TrackEntry(TrackGroup group, int trackIndex, String label, String language, String codec, boolean selected) {
            this.group = group;
            this.trackIndex = trackIndex;
            this.label = label;
            this.language = language;
            this.codec = codec;
            this.selected = selected;
        }
    }

    private final Activity activity;
    private final FrameLayout container;
    private final PlayerView playerView;
    private final StateListener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private ExoPlayer player;
    private Equalizer audioEqualizer;
    private LoudnessEnhancer loudnessEnhancer;
    private int attachedAudioSessionId = C.AUDIO_SESSION_ID_UNSET;

    private final List<TrackEntry> audioTrackEntries = new ArrayList<>();
    private final List<TrackEntry> subtitleTrackEntries = new ArrayList<>();

    private String currentMediaId = "";
    private String currentPayloadJson = "";
    private String currentUrl = "";
    private String currentTitle = "MX Studio Video";
    private String currentSubtitle = "";
    private String currentReferer = "";
    private String currentUserAgent = "";
    private String currentCookie = "";
    private String currentOrigin = "";
    private String currentClearKeyKid = "";
    private String currentClearKeyKey = "";
    private boolean currentIsLive = false;
    private boolean currentPreferSw = false;
    private boolean autoSwFallbackAttempted = false;
    private boolean backgroundPlayEnabled = false;
    private boolean videoVisible = true;
    private boolean isPipBounded = false;
    private int pipLeftPx = 0;
    private int pipTopPx = 0;
    private int pipWidthPx = 0;
    private int pipHeightPx = 0;

    private String aspectMode = "fit";
    private float zoomScale = 1.0f;
    private float rotationDeg = 0f;
    private boolean mirrored = false;
    private float playbackSpeed = 1.0f;
    private int volumePercent = 100;
    private int pendingInitialAudioTrackIndex = -1;
    private int selectedAudioTrackIndex = -1;
    private int selectedSubtitleTrackIndex = -1;
    private String activeCueText = "";
    private boolean hasBitmapCues = false;
    private int videoWidth = 0;
    private int videoHeight = 0;
    private long lastKnownPosMs = 0L;
    private String lastNotice = "";
    private String lastError = "";
    private int lastHttpStatus = 0;
    private String lastSnapshotJson = "{}";
    private int[] pendingEqBandDb = null;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (player != null) {
                emitState(false, null);
                handler.postDelayed(this, player.isPlaying() ? 240 : 600);
            }
        }
    };

    public EmbeddedVideoController(
        Activity activity,
        FrameLayout container,
        PlayerView playerView,
        StateListener listener
    ) {
        this.activity = activity;
        this.container = container;
        this.playerView = playerView;
        this.listener = listener;
        this.container.setClickable(false);
        this.container.setFocusable(false);
        this.container.setOnTouchListener((v, ev) -> false);
        this.playerView.setClickable(false);
        this.playerView.setFocusable(false);
        this.playerView.setOnTouchListener((v, ev) -> false);
        this.playerView.setBackgroundColor(Color.TRANSPARENT);
        this.playerView.setShutterBackgroundColor(Color.BLACK);
        for (int i = 0; i < this.playerView.getChildCount(); i++) {
            View child = this.playerView.getChildAt(i);
            if (child instanceof ViewGroup || child instanceof ImageView) {
                child.setBackground(null);
            }
        }
        FrameLayout overlayFrame = this.playerView.getOverlayFrameLayout();
        if (overlayFrame != null) {
            overlayFrame.setBackground(null);
        }
        this.container.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            int newW = right - left;
            int newH = bottom - top;
            int oldW = oldRight - oldLeft;
            int oldH = oldBottom - oldTop;
            if ((newW != oldW || newH != oldH) && newW > 0 && newH > 0 && !isPipBounded && videoVisible) {
                handler.post(this::applyContainerGeometry);
            }
        });
        SubtitleView sv = playerView.getSubtitleView();
        if (sv != null) {
            sv.setVisibility(View.GONE);
        }
    }

    public boolean isActive() {
        return player != null;
    }

    public boolean isBackgroundPlayEnabled() {
        return backgroundPlayEnabled && player != null;
    }

    public String getLastSnapshotJson() {
        return lastSnapshotJson;
    }

    public void play(String payloadJson) {
        if (payloadJson == null || payloadJson.trim().isEmpty()) return;
        handler.post(() -> {
            try {
                JSONObject p = new JSONObject(payloadJson);
                String url = p.optString("url", "").trim();
                if (url.isEmpty()) return;

                currentPayloadJson = payloadJson;
                currentMediaId = p.optString("id", "");
                currentUrl = url;
                currentTitle = p.optString("title", "MX Studio Video");
                currentSubtitle = p.optString("subtitle", "");
                currentReferer = sanitizeHeaderValue(p.optString("referer", ""));
                currentUserAgent = sanitizeHeaderValue(p.optString("userAgent", ""));
                currentCookie = sanitizeHeaderValue(p.optString("cookie", ""));
                currentOrigin = sanitizeHeaderValue(p.optString("origin", ""));
                currentClearKeyKid = p.optString("clearKeyKid", "").trim();
                currentClearKeyKey = p.optString("clearKeyKey", "").trim();
                currentIsLive = p.optBoolean("isLiveStream", false);
                currentPreferSw = p.optBoolean("preferSwDecoder", false);
                autoSwFallbackAttempted = currentPreferSw;
                backgroundPlayEnabled = p.optBoolean("backgroundPlay", false);
                pendingInitialAudioTrackIndex = p.optInt("audioTrackIndex", -1);
                selectedAudioTrackIndex = pendingInitialAudioTrackIndex;
                selectedSubtitleTrackIndex = p.optInt("subtitleTrackIndex", -1);
                aspectMode = p.optString("aspectMode", aspectMode != null ? aspectMode : "fit");
                playbackSpeed = (float) Math.max(0.25, Math.min(4.0, p.optDouble("playbackSpeed", 1.0)));
                volumePercent = Math.max(0, Math.min(200, p.optInt("volumePercent", 100)));
                double resumeSec = p.optDouble("resumeSec", 0.0);
                lastKnownPosMs = (!currentIsLive && resumeSec > 1.0) ? (long) (resumeSec * 1000.0) : 0L;
                lastNotice = "";
                lastError = "";
                lastHttpStatus = 0;
                activeCueText = "";
                hasBitmapCues = false;
                videoWidth = 0;
                videoHeight = 0;
                videoVisible = true;
                isPipBounded = false;

                buildAndStartPlayer(lastKnownPosMs, true);
            } catch (Exception e) {
                lastError = e.getMessage() != null ? e.getMessage() : "Unable to start video playback";
                emitState(false, null);
            }
        });
    }

    private void buildAndStartPlayer(long resumeMs, boolean playWhenReady) {
        releaseInternalPlayerOnly();

        Map<String, String> headers = new HashMap<>();
        if (!currentReferer.isEmpty()) headers.put("Referer", currentReferer);
        if (!currentCookie.isEmpty()) headers.put("Cookie", currentCookie);
        if (!currentOrigin.isEmpty()) headers.put("Origin", currentOrigin);

        OkHttpClient client = NetClient.streamClient();
        OkHttpDataSource.Factory dsFactory = new OkHttpDataSource.Factory(client)
            .setUserAgent(!currentUserAgent.isEmpty() ? currentUserAgent : NetClient.BROWSER_UA)
            .setDefaultRequestProperties(headers);

        DefaultMediaSourceFactory msFactory = new DefaultMediaSourceFactory(activity)
            .setDataSourceFactory(dsFactory);

        if (!currentClearKeyKid.isEmpty() && !currentClearKeyKey.isEmpty()) {
            try {
                String clearKeyJson = buildClearKeyJson(currentClearKeyKid, currentClearKeyKey);
                DefaultDrmSessionManager drm = new DefaultDrmSessionManager.Builder()
                    .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
                    .build(new LocalMediaDrmCallback(clearKeyJson.getBytes(StandardCharsets.UTF_8)));
                msFactory.setDrmSessionManagerProvider(mediaItem -> drm);
            } catch (Exception ignored) {}
        }

        // NextLib FFmpeg + MediaCodec RenderersFactory decodes HEVC 10-bit, H264, AV1, MKV, AVI, AC3, E-AC3, DTS, TrueHD, FLAC
        NextRenderersFactory renderersFactory = new NextRenderersFactory(activity);
        renderersFactory.setExtensionRendererMode(
            currentPreferSw
                ? DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                : DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON
        );
        renderersFactory.setEnableDecoderFallback(true);

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 1_500, 3_000)
            .build();

        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();

        player = new ExoPlayer.Builder(activity, renderersFactory)
            .setMediaSourceFactory(msFactory)
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();

        MediaMetadata mediaMeta = new MediaMetadata.Builder()
            .setTitle(currentTitle)
            .setArtist(currentSubtitle.isEmpty() ? "MX Studio Video" : currentSubtitle)
            .setAlbumTitle("MX Studio")
            .build();

        MediaItem.Builder itemBuilder = new MediaItem.Builder()
            .setMediaId(currentMediaId)
            .setUri(Uri.parse(currentUrl))
            .setMediaMetadata(mediaMeta);

        String lower = currentUrl.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
        } else if (lower.contains(".mpd")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_MPD);
        }

        player.setMediaItem(itemBuilder.build());
        if (!currentIsLive && resumeMs > 1000L) {
            player.seekTo(resumeMs);
        }
        player.setPlaybackParameters(new PlaybackParameters(playbackSpeed));
        applyVolumeInternal();

        player.addListener(new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                attachAudioEffects(audioSessionId);
            }

            @Override
            public void onTracksChanged(@NonNull Tracks tracks) {
                rebuildTrackLists(tracks);
                if (pendingInitialAudioTrackIndex >= 0 && pendingInitialAudioTrackIndex < audioTrackEntries.size()) {
                    applyAudioTrackInternal(pendingInitialAudioTrackIndex);
                    pendingInitialAudioTrackIndex = -1;
                }
                emitState(false, null);
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    videoWidth = videoSize.width;
                    videoHeight = videoSize.height;
                    applyContainerGeometry();
                    emitState(false, null);
                }
            }

            @Override
            public void onCues(@NonNull CueGroup cueGroup) {
                StringBuilder sb = new StringBuilder();
                boolean bitmapDetected = false;
                for (Cue cue : cueGroup.cues) {
                    if (cue.bitmap != null) {
                        bitmapDetected = true;
                    }
                    if (cue.text != null) {
                        String line = cue.text.toString().trim();
                        if (!line.isEmpty()) {
                            if (sb.length() > 0) sb.append('\n');
                            sb.append(line);
                        }
                    }
                }
                hasBitmapCues = bitmapDetected;
                activeCueText = sb.toString();
                syncSubtitleViewVisibility();
                emitState(false, null);
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    lastError = "";
                    lastHttpStatus = 0;
                    attachAudioEffects(player != null ? player.getAudioSessionId() : C.AUDIO_SESSION_ID_UNSET);
                }
                emitState(playbackState == Player.STATE_ENDED, null);
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updateKeepScreenOn(isPlaying && videoVisible);
                emitState(false, null);
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                long resumePos = player != null ? Math.max(lastKnownPosMs, player.getCurrentPosition()) : lastKnownPosMs;
                int httpCode = extractHttpStatusCode(error);
                lastHttpStatus = httpCode;

                boolean isHttpTerminal = httpCode == 401 || httpCode == 403 || httpCode == 404 || httpCode == 410 || httpCode == 451;
                // Automatically switch to FFmpeg Software Decoder (NextLib PREFER) if HW MediaCodec fails mid-stream or on codec init
                if (!isHttpTerminal && !autoSwFallbackAttempted && !currentPreferSw) {
                    autoSwFallbackAttempted = true;
                    currentPreferSw = true;
                    lastKnownPosMs = resumePos;
                    String noticeMsg = "Switched to FFmpeg SW Decoder for full codec compatibility";
                    buildAndStartPlayer(resumePos, true);
                    emitState(false, noticeMsg);
                    return;
                }

                lastError = error.getMessage() != null ? error.getMessage() : "Video decode error";
                emitState(false, null);
            }
        });

        applySurfaceVisibility();
        applyContainerGeometry();
        applyVideoTransform();
        applySubtitleTrackInternal(selectedSubtitleTrackIndex);

        player.prepare();
        player.setPlayWhenReady(playWhenReady);
        MediaPlaybackService.attachVideoPlayer(activity, player);

        handler.removeCallbacks(ticker);
        handler.post(ticker);
    }

    public void control(String action, String valueJson) {
        if (action == null) return;
        handler.post(() -> {
            if ("stop".equals(action)) {
                stop();
                return;
            }
            if (player == null && !"visibility".equals(action) && !"pipBounds".equals(action)) {
                return;
            }
            JSONObject obj = parseJsonObject(valueJson);
            switch (action) {
                case "play":
                    if (player != null) {
                        if (player.getPlaybackState() == Player.STATE_ENDED) {
                            player.seekTo(0);
                        }
                        player.play();
                    }
                    break;
                case "pause":
                    if (player != null) player.pause();
                    break;
                case "seek": {
                    double sec = obj != null ? obj.optDouble("sec", 0.0) : parseDoubleSafe(valueJson, 0.0);
                    if (player != null && !currentIsLive) {
                        long targetMs = (long) Math.max(0.0, sec * 1000.0);
                        lastKnownPosMs = targetMs;
                        player.seekTo(targetMs);
                        emitState(false, null);
                    }
                    break;
                }
                case "speed": {
                    double spd = obj != null ? obj.optDouble("speed", 1.0) : parseDoubleSafe(valueJson, 1.0);
                    playbackSpeed = (float) Math.max(0.25, Math.min(4.0, spd));
                    if (player != null) {
                        player.setPlaybackParameters(new PlaybackParameters(playbackSpeed));
                    }
                    break;
                }
                case "volume": {
                    int vol = obj != null ? obj.optInt("volumePercent", 100) : (int) Math.round(parseDoubleSafe(valueJson, 100.0));
                    volumePercent = Math.max(0, Math.min(200, vol));
                    applyVolumeInternal();
                    break;
                }
                case "aspect": {
                    aspectMode = obj != null ? obj.optString("mode", "fit") : (valueJson != null ? valueJson : "fit");
                    applyContainerGeometry();
                    break;
                }
                case "transform": {
                    if (obj != null) {
                        zoomScale = (float) Math.max(0.5, Math.min(4.0, obj.optDouble("zoom", 1.0)));
                        rotationDeg = (float) obj.optDouble("rotationDeg", 0.0);
                        mirrored = obj.optBoolean("mirrored", false);
                        applyVideoTransform();
                    }
                    break;
                }
                case "audioTrack": {
                    int idx = obj != null ? obj.optInt("index", -1) : (int) Math.round(parseDoubleSafe(valueJson, -1));
                    applyAudioTrackInternal(idx);
                    emitState(false, null);
                    break;
                }
                case "subtitleTrack": {
                    int idx = obj != null ? obj.optInt("index", -1) : (int) Math.round(parseDoubleSafe(valueJson, -1));
                    applySubtitleTrackInternal(idx);
                    emitState(false, null);
                    break;
                }
                case "backgroundPlay": {
                    backgroundPlayEnabled = obj != null && obj.optBoolean("enabled", false);
                    break;
                }
                case "decoderMode": {
                    String mode = obj != null ? obj.optString("mode", "HW+") : (valueJson != null ? valueJson : "HW+");
                    boolean wantSw = "SW".equalsIgnoreCase(mode);
                    if (wantSw != currentPreferSw && player != null && !currentUrl.isEmpty()) {
                        currentPreferSw = wantSw;
                        autoSwFallbackAttempted = wantSw;
                        long resumeMs = Math.max(lastKnownPosMs, player.getCurrentPosition());
                        boolean wasPlaying = player.getPlayWhenReady();
                        buildAndStartPlayer(resumeMs, wasPlaying);
                    }
                    break;
                }
                case "dsp": {
                    if (obj != null) {
                        JSONArray arr = obj.optJSONArray("eqDb");
                        if (arr != null && arr.length() > 0) {
                            int[] gains = new int[arr.length()];
                            for (int i = 0; i < arr.length(); i++) {
                                gains[i] = (int) Math.round(arr.optDouble(i, 0.0));
                            }
                            pendingEqBandDb = gains;
                            applyEqualizerInternal();
                        }
                    }
                    break;
                }
                case "visibility": {
                    if (obj != null) {
                        videoVisible = obj.optBoolean("visible", true);
                        backgroundPlayEnabled = obj.optBoolean("backgroundPlay", backgroundPlayEnabled);
                        isPipBounded = false;
                        applySurfaceVisibility();
                        applyContainerGeometry();
                    }
                    break;
                }
                case "pipBounds": {
                    if (obj != null) {
                        videoVisible = obj.optBoolean("visible", true);
                        boolean fullscreen = obj.optBoolean("fullscreen", false);
                        if (fullscreen) {
                            isPipBounded = false;
                        } else {
                            isPipBounded = true;
                            pipLeftPx = Math.max(0, obj.optInt("x", 0));
                            pipTopPx = Math.max(0, obj.optInt("y", 0));
                            pipWidthPx = Math.max(120, obj.optInt("w", 320));
                            pipHeightPx = Math.max(80, obj.optInt("h", 180));
                        }
                        applySurfaceVisibility();
                        applyContainerGeometry();
                    }
                    break;
                }
                default:
                    break;
            }
        });
    }

    public String captureFrameDataUrl() {
        if (playerView == null || !videoVisible) return "";
        try {
            View surf = playerView.getVideoSurfaceView();
            if (surf instanceof TextureView) {
                Bitmap bmp = ((TextureView) surf).getBitmap();
                if (bmp != null && bmp.getWidth() > 0 && bmp.getHeight() > 0) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.PNG, 95, baos);
                    bmp.recycle();
                    String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                    return "data:image/png;base64," + b64;
                }
            }
        } catch (Throwable ignored) {}
        return "";
    }

    public void stop() {
        handler.post(() -> {
            handler.removeCallbacks(ticker);
            releaseInternalPlayerOnly();
            videoVisible = false;
            isPipBounded = false;
            container.setVisibility(View.GONE);
            updateKeepScreenOn(false);
            if (listener != null) {
                listener.onSurfaceActiveChanged(false, false);
            }
        });
    }

    public void onHostStart() {
        if (player != null && videoVisible && playerView.getPlayer() == null) {
            playerView.setPlayer(player);
        }
    }

    public void onHostPause() {
        if (player != null && !backgroundPlayEnabled) {
            player.pause();
        }
    }

    public void onHostStop() {
        if (player != null) {
            if (backgroundPlayEnabled) {
                playerView.setPlayer(null);
            } else {
                player.pause();
            }
        }
    }

    public void release() {
        handler.removeCallbacks(ticker);
        releaseInternalPlayerOnly();
        videoVisible = false;
        container.setVisibility(View.GONE);
        updateKeepScreenOn(false);
    }

    private void releaseInternalPlayerOnly() {
        releaseAudioEffects();
        if (player != null) {
            MediaPlaybackService.detachVideoPlayer(activity, player);
            playerView.setPlayer(null);
            player.release();
            player = null;
        }
        audioTrackEntries.clear();
        subtitleTrackEntries.clear();
    }

    private void applySurfaceVisibility() {
        if (player == null || !videoVisible) {
            playerView.setPlayer(null);
            container.setVisibility(View.GONE);
            updateKeepScreenOn(false);
            if (listener != null) {
                listener.onSurfaceActiveChanged(false, false);
            }
            return;
        }
        container.setVisibility(View.VISIBLE);
        if (playerView.getPlayer() != player) {
            playerView.setPlayer(player);
        }
        updateKeepScreenOn(player.isPlaying());
        if (listener != null) {
            listener.onSurfaceActiveChanged(true, isPipBounded);
        }
    }

    private void applyContainerGeometry() {
        if (playerView == null) return;
        if (isPipBounded) {
            container.setBackgroundColor(Color.TRANSPARENT);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(pipWidthPx, pipHeightPx);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.leftMargin = pipLeftPx;
            lp.topMargin = pipTopPx;
            playerView.setLayoutParams(lp);
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM);
            return;
        }

        container.setBackgroundColor(Color.BLACK);
        int cw = container.getWidth();
        int ch = container.getHeight();

        if (("16:9".equals(aspectMode) || "4:3".equals(aspectMode)) && cw > 0 && ch > 0) {
            double targetRatio = "16:9".equals(aspectMode) ? (16.0 / 9.0) : (4.0 / 3.0);
            int boxW = cw;
            int boxH = (int) Math.round(cw / targetRatio);
            if (boxH > ch) {
                boxH = ch;
                boxW = (int) Math.round(ch * targetRatio);
            }
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(boxW, boxH, Gravity.CENTER);
            playerView.setLayoutParams(lp);
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL);
        } else {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            );
            playerView.setLayoutParams(lp);
            if ("fill".equals(aspectMode)) {
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL);
            } else if ("crop".equals(aspectMode)) {
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM);
            } else {
                playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
            }
        }
    }

    private void applyVideoTransform() {
        if (playerView == null) return;
        float sx = mirrored ? -zoomScale : zoomScale;
        playerView.setScaleX(sx);
        playerView.setScaleY(zoomScale);
        playerView.setRotation(rotationDeg);
    }

    private void applyVolumeInternal() {
        if (player == null) return;
        if (volumePercent <= 0) {
            player.setVolume(0f);
            if (loudnessEnhancer != null) {
                try {
                    loudnessEnhancer.setEnabled(false);
                } catch (Throwable ignored) {}
            }
        } else if (volumePercent <= 100) {
            player.setVolume(volumePercent / 100f);
            if (loudnessEnhancer != null) {
                try {
                    loudnessEnhancer.setEnabled(false);
                } catch (Throwable ignored) {}
            }
        } else {
            player.setVolume(1.0f);
            if (loudnessEnhancer != null) {
                try {
                    int gainMb = Math.min(1800, (volumePercent - 100) * 18);
                    loudnessEnhancer.setTargetGain(gainMb);
                    loudnessEnhancer.setEnabled(true);
                } catch (Throwable ignored) {}
            }
        }
    }

    private void attachAudioEffects(int sessionId) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return;
        if (attachedAudioSessionId == sessionId) {
            applyVolumeInternal();
            applyEqualizerInternal();
            return;
        }
        releaseAudioEffects();
        attachedAudioSessionId = sessionId;
        try {
            loudnessEnhancer = new LoudnessEnhancer(sessionId);
            applyVolumeInternal();
        } catch (Throwable ignored) {
            loudnessEnhancer = null;
        }
        try {
            audioEqualizer = new Equalizer(0, sessionId);
            applyEqualizerInternal();
        } catch (Throwable ignored) {
            audioEqualizer = null;
        }
    }

    private void applyEqualizerInternal() {
        if (audioEqualizer == null || pendingEqBandDb == null) return;
        try {
            short numBands = audioEqualizer.getNumberOfBands();
            if (numBands <= 0) return;
            short[] range = audioEqualizer.getBandLevelRange();
            short minLvl = range[0];
            short maxLvl = range[1];
            boolean anyNonZero = false;
            for (int v : pendingEqBandDb) {
                if (v != 0) {
                    anyNonZero = true;
                    break;
                }
            }
            audioEqualizer.setEnabled(anyNonZero);
            for (short b = 0; b < numBands; b++) {
                int mappedIdx = Math.min(
                    pendingEqBandDb.length - 1,
                    (int) Math.floor((b / (double) numBands) * pendingEqBandDb.length)
                );
                int millibels = pendingEqBandDb[mappedIdx] * 100;
                short clamped = (short) Math.max(minLvl, Math.min(maxLvl, millibels));
                audioEqualizer.setBandLevel(b, clamped);
            }
        } catch (Throwable ignored) {}
    }

    private void releaseAudioEffects() {
        attachedAudioSessionId = C.AUDIO_SESSION_ID_UNSET;
        if (loudnessEnhancer != null) {
            try {
                loudnessEnhancer.release();
            } catch (Throwable ignored) {}
            loudnessEnhancer = null;
        }
        if (audioEqualizer != null) {
            try {
                audioEqualizer.release();
            } catch (Throwable ignored) {}
            audioEqualizer = null;
        }
    }

    private void rebuildTrackLists(Tracks tracks) {
        audioTrackEntries.clear();
        subtitleTrackEntries.clear();
        int audioCount = 0;
        int subCount = 0;
        for (Tracks.Group g : tracks.getGroups()) {
            TrackGroup tg = g.getMediaTrackGroup();
            if (g.getType() == C.TRACK_TYPE_AUDIO && g.isSupported()) {
                for (int i = 0; i < tg.length; i++) {
                    if (!g.isTrackSupported(i)) continue;
                    Format fmt = tg.getFormat(i);
                    audioCount++;
                    String lang = fmt.language != null && !fmt.language.trim().isEmpty()
                        ? fmt.language.trim().toUpperCase(Locale.ROOT)
                        : ("Track " + audioCount);
                    String codecStr = describeAudioCodec(fmt);
                    String label = (fmt.label != null && !fmt.label.trim().isEmpty())
                        ? fmt.label.trim()
                        : (codecStr.isEmpty() ? lang : (lang + " · " + codecStr));
                    boolean isSel = g.isTrackSelected(i);
                    if (isSel) selectedAudioTrackIndex = audioTrackEntries.size();
                    audioTrackEntries.add(new TrackEntry(tg, i, label, lang, codecStr, isSel));
                }
            } else if (g.getType() == C.TRACK_TYPE_TEXT && g.isSupported()) {
                for (int i = 0; i < tg.length; i++) {
                    if (!g.isTrackSupported(i)) continue;
                    Format fmt = tg.getFormat(i);
                    subCount++;
                    String lang = fmt.language != null && !fmt.language.trim().isEmpty()
                        ? fmt.language.trim().toUpperCase(Locale.ROOT)
                        : ("Sub " + subCount);
                    String label = (fmt.label != null && !fmt.label.trim().isEmpty())
                        ? fmt.label.trim()
                        : ("Embedded (" + lang + ")");
                    boolean isSel = g.isTrackSelected(i);
                    if (isSel) selectedSubtitleTrackIndex = subtitleTrackEntries.size();
                    subtitleTrackEntries.add(new TrackEntry(tg, i, label, lang, "", isSel));
                }
            }
        }
    }

    private void applyAudioTrackInternal(int idx) {
        if (player == null || idx < 0 || idx >= audioTrackEntries.size()) return;
        TrackEntry target = audioTrackEntries.get(idx);
        selectedAudioTrackIndex = idx;
        player.setTrackSelectionParameters(
            player.getTrackSelectionParameters()
                .buildUpon()
                .setOverrideForType(new TrackSelectionOverride(target.group, target.trackIndex))
                .build()
        );
    }

    private void applySubtitleTrackInternal(int idx) {
        if (player == null) return;
        selectedSubtitleTrackIndex = idx;
        if (idx < 0 || idx >= subtitleTrackEntries.size()) {
            activeCueText = "";
            hasBitmapCues = false;
            player.setTrackSelectionParameters(
                player.getTrackSelectionParameters()
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
            );
            syncSubtitleViewVisibility();
            return;
        }
        TrackEntry target = subtitleTrackEntries.get(idx);
        player.setTrackSelectionParameters(
            player.getTrackSelectionParameters()
                .buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                .setOverrideForType(new TrackSelectionOverride(target.group, target.trackIndex))
                .build()
        );
        syncSubtitleViewVisibility();
    }

    private void syncSubtitleViewVisibility() {
        SubtitleView sv = playerView.getSubtitleView();
        if (sv == null) return;
        boolean showNativeBitmap = selectedSubtitleTrackIndex >= 0 && hasBitmapCues && activeCueText.isEmpty();
        sv.setVisibility(showNativeBitmap ? View.VISIBLE : View.GONE);
    }

    private void emitState(boolean ended, @Nullable String noticeOverride) {
        if (player == null) return;
        try {
            long posMs = Math.max(0L, player.getCurrentPosition());
            long durMs = player.getDuration();
            if (posMs > 0) lastKnownPosMs = posMs;
            int bufferedPct = Math.max(0, Math.min(100, player.getBufferedPercentage()));
            boolean isPlaying = player.isPlaying();
            boolean isBuffering = player.getPlaybackState() == Player.STATE_BUFFERING;

            JSONArray audioArr = new JSONArray();
            for (int i = 0; i < audioTrackEntries.size(); i++) {
                TrackEntry e = audioTrackEntries.get(i);
                JSONObject o = new JSONObject();
                o.put("index", i);
                o.put("label", e.label);
                o.put("language", e.language);
                o.put("codec", e.codec);
                o.put("selected", i == selectedAudioTrackIndex || e.selected);
                audioArr.put(o);
            }

            JSONArray subArr = new JSONArray();
            for (int i = 0; i < subtitleTrackEntries.size(); i++) {
                TrackEntry e = subtitleTrackEntries.get(i);
                JSONObject o = new JSONObject();
                o.put("index", i);
                o.put("label", e.label);
                o.put("lang", e.language);
                o.put("selected", i == selectedSubtitleTrackIndex);
                subArr.put(o);
            }

            JSONObject snap = new JSONObject();
            snap.put("mediaId", currentMediaId);
            snap.put("isPlaying", isPlaying);
            snap.put("isBuffering", isBuffering);
            snap.put("positionSec", posMs / 1000.0);
            snap.put("durationSec", (durMs > 0 && durMs != C.TIME_UNSET) ? (durMs / 1000.0) : 0.0);
            snap.put("bufferedPct", bufferedPct);
            snap.put("videoWidth", videoWidth);
            snap.put("videoHeight", videoHeight);
            snap.put("decoderMode", currentPreferSw ? "SW" : "HW+");
            snap.put("ended", ended);
            snap.put("activeCueText", activeCueText);
            snap.put("audioTracks", audioArr);
            snap.put("subtitleTracks", subArr);
            if (noticeOverride != null && !noticeOverride.isEmpty()) {
                snap.put("notice", noticeOverride);
            }
            if (!lastError.isEmpty()) {
                snap.put("error", lastError);
            }
            if (lastHttpStatus > 0) {
                snap.put("httpStatus", lastHttpStatus);
            }

            lastSnapshotJson = snap.toString();
            if (listener != null) {
                listener.onStateJson(lastSnapshotJson);
            }
        } catch (Exception ignored) {}
    }

    private void updateKeepScreenOn(boolean keepOn) {
        Window w = activity.getWindow();
        if (w == null) return;
        if (keepOn) {
            w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private static int extractHttpStatusCode(PlaybackException error) {
        Throwable cur = error;
        int depth = 0;
        while (cur != null && depth < 6) {
            if (cur instanceof HttpDataSource.InvalidResponseCodeException) {
                return ((HttpDataSource.InvalidResponseCodeException) cur).responseCode;
            }
            cur = cur.getCause();
            depth++;
        }
        return 0;
    }

    private static String describeAudioCodec(Format fmt) {
        String mime = fmt.sampleMimeType != null ? fmt.sampleMimeType.toLowerCase(Locale.ROOT) : "";
        String ch = fmt.channelCount > 0 ? (fmt.channelCount == 6 ? "5.1" : fmt.channelCount == 8 ? "7.1" : (fmt.channelCount + "ch")) : "";
        String cName = "";
        if (mime.contains("eac3")) cName = "E-AC3";
        else if (mime.contains("ac3")) cName = "AC3";
        else if (mime.contains("dts")) cName = "DTS";
        else if (mime.contains("truehd")) cName = "TrueHD";
        else if (mime.contains("mp4a")) cName = "AAC";
        else if (mime.contains("opus")) cName = "Opus";
        else if (mime.contains("flac")) cName = "FLAC";
        else if (mime.contains("mpeg")) cName = "MP3";
        if (!cName.isEmpty() && !ch.isEmpty()) return cName + " " + ch;
        return !cName.isEmpty() ? cName : ch;
    }

    private static JSONObject parseJsonObject(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            return new JSONObject(raw.trim());
        } catch (Exception e) {
            return null;
        }
    }

    private static double parseDoubleSafe(String raw, double fallback) {
        if (raw == null || raw.trim().isEmpty()) return fallback;
        try {
            return Double.parseDouble(raw.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String sanitizeHeaderValue(String raw) {
        if (raw == null) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if ((c >= 0x20 && c <= 0x7e) || c == '\t') {
                sb.append(c);
            }
        }
        return sb.toString().trim();
    }

    private static String buildClearKeyJson(String kidHexOrB64, String keyHexOrB64) {
        String kidB64 = toBase64Url(kidHexOrB64);
        String keyB64 = toBase64Url(keyHexOrB64);
        return "{\"keys\":[{\"kty\":\"oct\",\"kid\":\"" + kidB64 + "\",\"k\":\"" + keyB64 + "\"}],\"type\":\"temporary\"}";
    }

    private static String toBase64Url(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replace("-", "").trim();
        if (cleaned.matches("^[0-9a-fA-F]{32}$")) {
            byte[] bytes = new byte[16];
            for (int i = 0; i < 16; i++) {
                bytes[i] = (byte) Integer.parseInt(cleaned.substring(i * 2, i * 2 + 2), 16);
            }
            return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        }
        return raw.trim();
    }
}
