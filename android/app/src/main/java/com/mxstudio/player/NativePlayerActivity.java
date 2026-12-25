package com.mxstudio.player;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Rational;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.drm.DefaultDrmSessionManager;
import androidx.media3.exoplayer.drm.FrameworkMediaDrm;
import androidx.media3.exoplayer.drm.LocalMediaDrmCallback;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import com.mxstudio.player.backend.NetClient;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import okhttp3.OkHttpClient;
import org.json.JSONObject;

@OptIn(markerClass = UnstableApi.class)
public class NativePlayerActivity extends AppCompatActivity {

    public static final String EXTRA_PAYLOAD_JSON = "mx_player_payload";

    private ExoPlayer player;
    private PlayerView playerView;
    private LinearLayout topBar;
    private TextView titleView;
    private TextView aspectBtn;
    private TextView audioTrackBtn;
    private TextView bgPlayBtn;
    private String mediaId = "";
    private boolean isLiveStream = false;
    private boolean bgPlayEnabled = true;
    private int resizeModeIndex = 0;
    private int pendingInitialAudioTrackIndex = -1;
    private final int[] resizeModes = new int[] {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private final String[] resizeLabels = new String[] { "FIT", "CROP", "STRETCH" };
    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            reportProgress();
            progressHandler.postDelayed(this, 3000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setShowSubtitleButton(true);
        playerView.setControllerAutoShow(true);
        playerView.setControllerShowTimeoutMs(4000);
        root.addView(playerView);

        // Top overlay bar synced with PlayerView controller visibility
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(28, 20, 28, 18);
        topBar.setBackgroundColor(0x99050608);
        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        );
        root.addView(topBar, topLp);

        ImageButton backBtn = new ImageButton(this);
        backBtn.setImageResource(android.R.drawable.ic_media_previous);
        backBtn.setBackgroundColor(Color.TRANSPARENT);
        backBtn.setColorFilter(Color.WHITE);
        backBtn.setPadding(16, 12, 24, 12);
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(15f);
        titleView.setSingleLine(true);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        topBar.addView(titleView, titleLp);

        bgPlayBtn = makePillButton("BG PLAY: ON");
        bgPlayBtn.setOnClickListener(v -> toggleBgPlay());
        topBar.addView(bgPlayBtn);

        audioTrackBtn = makePillButton("AUDIO");
        audioTrackBtn.setOnClickListener(v -> cycleAudioTrack());
        topBar.addView(audioTrackBtn);

        aspectBtn = makePillButton("FIT");
        aspectBtn.setOnClickListener(v -> cycleAspectMode());
        topBar.addView(aspectBtn);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            TextView pipBtn = makePillButton("PIP");
            pipBtn.setOnClickListener(v -> enterPip());
            topBar.addView(pipBtn);
        }

        playerView.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility ->
            topBar.setVisibility(visibility)
        );

        setContentView(root);
        hideSystemBars();
        initPlayerFromIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String newPayload = intent != null ? intent.getStringExtra(EXTRA_PAYLOAD_JSON) : null;
        if (newPayload != null && !newPayload.trim().isEmpty()) {
            if (player != null) {
                MediaPlaybackService.detachVideoPlayer(this, player);
                playerView.setPlayer(null);
                player.release();
                player = null;
            }
            initPlayerFromIntent(intent);
        }
    }

    private TextView makePillButton(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(11f);
        tv.setPadding(20, 10, 20, 10);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.leftMargin = 12;
        tv.setLayoutParams(lp);
        tv.setBackgroundColor(0x55FFFFFF);
        return tv;
    }

    private void toggleBgPlay() {
        bgPlayEnabled = !bgPlayEnabled;
        bgPlayBtn.setText(bgPlayEnabled ? "BG PLAY: ON" : "BG PLAY: OFF");
        bgPlayBtn.setBackgroundColor(bgPlayEnabled ? 0xAA10B981 : 0x55FFFFFF);
        Toast.makeText(
            this,
            bgPlayEnabled
                ? "Background Play ON — audio & lockscreen controls stay active when minimized"
                : "Background Play OFF",
            Toast.LENGTH_SHORT
        ).show();
    }

    private void initPlayerFromIntent(Intent intent) {
        try {
            String rawPayload = intent != null ? intent.getStringExtra(EXTRA_PAYLOAD_JSON) : null;
            if (rawPayload == null || rawPayload.trim().isEmpty()) {
                finish();
                return;
            }
            JSONObject payload = new JSONObject(rawPayload);
            mediaId = payload.optString("id", "");
            String url = payload.optString("url", "");
            String title = payload.optString("title", "MX Studio Player");
            String subtitle = payload.optString("subtitle", "");
            String referer = payload.optString("referer", "");
            String userAgent = payload.optString("userAgent", "");
            String cookie = payload.optString("cookie", "");
            String origin = payload.optString("origin", "");
            String clearKeyKid = payload.optString("clearKeyKid", "");
            String clearKeyKey = payload.optString("clearKeyKey", "");
            double resumeSec = payload.optDouble("resumeSec", 0);
            isLiveStream = payload.optBoolean("isLiveStream", false);
            boolean preferSw = payload.optBoolean("preferSwDecoder", false);
            pendingInitialAudioTrackIndex = payload.optInt("audioTrackIndex", -1);
            bgPlayEnabled = payload.optBoolean("backgroundPlay", true);
            bgPlayBtn.setText(bgPlayEnabled ? "BG PLAY: ON" : "BG PLAY: OFF");
            bgPlayBtn.setBackgroundColor(bgPlayEnabled ? 0xAA10B981 : 0x55FFFFFF);

            if (url.isEmpty()) {
                finish();
                return;
            }
            titleView.setText(subtitle.isEmpty() ? title : (title + " · " + subtitle));

            String safeReferer = sanitizeHeaderValue(referer);
            String safeCookie = sanitizeHeaderValue(cookie);
            String safeOrigin = sanitizeHeaderValue(origin);
            String safeUa = sanitizeHeaderValue(userAgent);

            Map<String, String> headers = new HashMap<>();
            if (!safeReferer.isEmpty()) headers.put("Referer", safeReferer);
            if (!safeCookie.isEmpty()) headers.put("Cookie", safeCookie);
            if (!safeOrigin.isEmpty()) headers.put("Origin", safeOrigin);

            OkHttpClient client = NetClient.streamClient();
            OkHttpDataSource.Factory dsFactory = new OkHttpDataSource.Factory(client)
                .setUserAgent(!safeUa.isEmpty() ? safeUa : NetClient.BROWSER_UA)
                .setDefaultRequestProperties(headers);

            DefaultMediaSourceFactory msFactory = new DefaultMediaSourceFactory(this)
                .setDataSourceFactory(dsFactory);

            if (!clearKeyKid.isEmpty() && !clearKeyKey.isEmpty()) {
                try {
                    String clearKeyJson = buildClearKeyJson(clearKeyKid, clearKeyKey);
                    DefaultDrmSessionManager drm = new DefaultDrmSessionManager.Builder()
                        .setUuidAndExoMediaDrmProvider(C.CLEARKEY_UUID, FrameworkMediaDrm.DEFAULT_PROVIDER)
                        .build(new LocalMediaDrmCallback(clearKeyJson.getBytes(StandardCharsets.UTF_8)));
                    msFactory.setDrmSessionManagerProvider(mediaItem -> drm);
                } catch (Exception ignored) {}
            }

            // NextLib FFmpeg + MediaCodec RenderersFactory supports ALL video & audio formats (HEVC, MKV, AVI, FLV, WMV, TS, AC3, E-AC3, DTS, TrueHD, FLAC, ALAC, APE, WMA)
            NextRenderersFactory renderersFactory = new NextRenderersFactory(this);
            renderersFactory.setExtensionRendererMode(preferSw
                ? DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER
                : DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
            renderersFactory.setEnableDecoderFallback(true);

            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build();

            player = new ExoPlayer.Builder(this, renderersFactory)
                .setMediaSourceFactory(msFactory)
                .setAudioAttributes(audioAttrs, true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();

            MediaMetadata mediaMeta = new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(subtitle.isEmpty() ? "MX Studio Video" : subtitle)
                .setAlbumTitle("MX Studio")
                .build();

            MediaItem.Builder itemBuilder = new MediaItem.Builder()
                .setMediaId(mediaId)
                .setUri(Uri.parse(url))
                .setMediaMetadata(mediaMeta);

            String lower = url.toLowerCase();
            if (lower.contains(".m3u8")) {
                itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
            } else if (lower.contains(".mpd")) {
                itemBuilder.setMimeType(MimeTypes.APPLICATION_MPD);
            }

            player.setMediaItem(itemBuilder.build());
            if (!isLiveStream && resumeSec > 2) {
                player.seekTo((long) (resumeSec * 1000.0));
            }
            player.addListener(new Player.Listener() {
                @Override
                public void onTracksChanged(@NonNull Tracks tracks) {
                    if (pendingInitialAudioTrackIndex >= 0 && player != null) {
                        List<Tracks.Group> audioGroups = new ArrayList<>();
                        for (Tracks.Group g : tracks.getGroups()) {
                            if (g.getType() == C.TRACK_TYPE_AUDIO && g.isSupported()) {
                                audioGroups.add(g);
                            }
                        }
                        if (pendingInitialAudioTrackIndex < audioGroups.size()) {
                            TrackGroup tg = audioGroups.get(pendingInitialAudioTrackIndex).getMediaTrackGroup();
                            player.setTrackSelectionParameters(
                                player.getTrackSelectionParameters()
                                    .buildUpon()
                                    .setOverrideForType(new TrackSelectionOverride(tg, 0))
                                    .build()
                            );
                        }
                        pendingInitialAudioTrackIndex = -1;
                    }
                }

                @Override
                public void onPlayerError(@NonNull PlaybackException error) {
                    Toast.makeText(NativePlayerActivity.this,
                        "Playback error: " + (error.getMessage() != null ? error.getMessage() : "Unable to play stream"),
                        Toast.LENGTH_LONG).show();
                }
            });
            player.prepare();
            player.setPlayWhenReady(true);
            playerView.setPlayer(player);
            // Attach to MediaSessionService so Android Notification Bar & Lockscreen controls work seamlessly!
            MediaPlaybackService.attachVideoPlayer(this, player);
            progressHandler.postDelayed(progressTicker, 3000);
        } catch (Exception e) {
            Toast.makeText(this, "Unable to open native player", Toast.LENGTH_SHORT).show();
            finish();
        }
    }

    private void cycleAspectMode() {
        resizeModeIndex = (resizeModeIndex + 1) % resizeModes.length;
        playerView.setResizeMode(resizeModes[resizeModeIndex]);
        aspectBtn.setText(resizeLabels[resizeModeIndex]);
    }

    private void cycleAudioTrack() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();
        List<Tracks.Group> audioGroups = new ArrayList<>();
        int selectedIdx = -1;
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() == C.TRACK_TYPE_AUDIO && g.isSupported()) {
                if (g.isSelected()) selectedIdx = audioGroups.size();
                audioGroups.add(g);
            }
        }
        if (audioGroups.size() <= 1) {
            Toast.makeText(this, "Only 1 audio track available", Toast.LENGTH_SHORT).show();
            return;
        }
        int nextIdx = (selectedIdx + 1) % audioGroups.size();
        Tracks.Group target = audioGroups.get(nextIdx);
        TrackGroup tg = target.getMediaTrackGroup();
        player.setTrackSelectionParameters(
            player.getTrackSelectionParameters()
                .buildUpon()
                .setOverrideForType(new TrackSelectionOverride(tg, 0))
                .build()
        );
        String lang = tg.getFormat(0).language;
        Toast.makeText(this, "Audio Track: " + (lang != null ? lang.toUpperCase() : ("Track " + (nextIdx + 1))), Toast.LENGTH_SHORT).show();
    }

    private void enterPip() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build();
                enterPictureInPictureMode(params);
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (isInPictureInPictureMode) {
            if (playerView != null) playerView.hideController();
            if (topBar != null) topBar.setVisibility(View.GONE);
        } else {
            if (playerView != null) playerView.showController();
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
        byte[] bytes;
        if (cleaned.matches("^[0-9a-fA-F]{32}$")) {
            bytes = new byte[16];
            for (int i = 0; i < 16; i++) {
                bytes[i] = (byte) Integer.parseInt(cleaned.substring(i * 2, i * 2 + 2), 16);
            }
            return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        }
        return raw.trim();
    }

    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = getWindow().getInsetsController();
            if (ctrl != null) {
                ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }
    }

    private void reportProgress() {
        if (player == null || mediaId.isEmpty() || isLiveStream) return;
        long posMs = Math.max(0L, player.getCurrentPosition());
        long durMs = Math.max(0L, player.getDuration());
        if (durMs > 0 && durMs != C.TIME_UNSET) {
            MainActivity.notifyNativePlayerProgress(mediaId, posMs / 1000.0, durMs / 1000.0);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (player != null && playerView != null && playerView.getPlayer() == null) {
            playerView.setPlayer(player);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        reportProgress();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
            return;
        }
        if (!bgPlayEnabled && player != null) {
            player.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
            return;
        }
        // Detach surface so background video audio keeps decoding safely without VideoCodec surface errors while screen is off!
        if (bgPlayEnabled && player != null && playerView != null) {
            playerView.setPlayer(null);
        } else if (player != null) {
            player.pause();
        }
    }

    @Override
    protected void onDestroy() {
        progressHandler.removeCallbacks(progressTicker);
        reportProgress();
        if (player != null) {
            MediaPlaybackService.detachVideoPlayer(this, player);
            if (playerView != null) playerView.setPlayer(null);
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
