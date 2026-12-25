package com.mxstudio.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession.Token;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import com.mxstudio.player.backend.NetClient;
import io.github.anilbeesetti.nextlib.media3ext.ffdecoder.NextRenderersFactory;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

@OptIn(markerClass = UnstableApi.class)
public class MediaPlaybackService extends MediaSessionService {

    public static final String ACTION_PLAY_PAYLOAD = "com.mxstudio.player.ACTION_PLAY_AUDIO";
    public static final String ACTION_UPDATE_QUEUE = "com.mxstudio.player.ACTION_UPDATE_QUEUE";
    public static final String ACTION_CONTROL = "com.mxstudio.player.ACTION_CONTROL";
    public static final String ACTION_ATTACH_VIDEO = "com.mxstudio.player.ACTION_ATTACH_VIDEO";
    public static final String ACTION_DETACH_VIDEO = "com.mxstudio.player.ACTION_DETACH_VIDEO";
    public static final String ACTION_WEB_SYNC = "com.mxstudio.player.ACTION_WEB_SYNC";
    public static final String ACTION_WEB_CLEAR = "com.mxstudio.player.ACTION_WEB_CLEAR";
    public static final String ACTION_WEB_CTRL_PLAY = "com.mxstudio.player.ACTION_WEB_CTRL_PLAY";
    public static final String ACTION_WEB_CTRL_PAUSE = "com.mxstudio.player.ACTION_WEB_CTRL_PAUSE";
    public static final String ACTION_WEB_CTRL_PREV = "com.mxstudio.player.ACTION_WEB_CTRL_PREV";
    public static final String ACTION_WEB_CTRL_NEXT = "com.mxstudio.player.ACTION_WEB_CTRL_NEXT";
    public static final String ACTION_WEB_CTRL_STOP = "com.mxstudio.player.ACTION_WEB_CTRL_STOP";

    public static final String EXTRA_JSON = "payload_json";
    public static final String EXTRA_CTRL_ACTION = "ctrl_action";
    public static final String EXTRA_CTRL_VALUE = "ctrl_value";

    private static final String CHANNEL_ID = "mx_studio_audio_channel";
    private static final int NOTIF_ID = 4201;

    private static volatile String lastSnapshotJson = "{}";
    private static volatile WeakReference<ExoPlayer> pendingVideoPlayerRef = new WeakReference<>(null);
    private static volatile WeakReference<MediaPlaybackService> activeServiceRef = new WeakReference<>(null);

    private ExoPlayer audioPlayer;
    private MediaSession audioSession;
    private MediaSession videoSession;
    private ExoPlayer attachedVideoPlayer;

    // Platform MediaSession for WebView video background play & lockscreen controls
    private android.media.session.MediaSession webMediaSession;
    private volatile boolean webSyncActive = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private volatile String lastLoadedArtUrl = "";

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            publishStateSnapshot(false, false);
            handler.postDelayed(this, 1000);
        }
    };

    public static String getLastSnapshotJson() {
        return lastSnapshotJson;
    }

    public static void attachVideoPlayer(android.content.Context ctx, ExoPlayer vp) {
        if (ctx == null || vp == null) return;
        pendingVideoPlayerRef = new WeakReference<>(vp);
        try {
            Intent i = new Intent(ctx.getApplicationContext(), MediaPlaybackService.class);
            i.setAction(ACTION_ATTACH_VIDEO);
            ctx.getApplicationContext().startService(i);
        } catch (Exception ignored) {}
    }

    public static void detachVideoPlayer(android.content.Context ctx, ExoPlayer vp) {
        ExoPlayer cur = pendingVideoPlayerRef.get();
        if (cur == vp) {
            pendingVideoPlayerRef = new WeakReference<>(null);
        }
        MediaPlaybackService svc = activeServiceRef.get();
        if (svc != null) {
            svc.handler.post(() -> svc.detachVideoSessionInternal(vp));
        } else if (ctx != null) {
            try {
                Intent i = new Intent(ctx.getApplicationContext(), MediaPlaybackService.class);
                i.setAction(ACTION_DETACH_VIDEO);
                ctx.getApplicationContext().startService(i);
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeServiceRef = new WeakReference<>(this);
        createNotificationChannel();

        DefaultMediaNotificationProvider notifProvider = new DefaultMediaNotificationProvider.Builder(this)
            .setChannelId(CHANNEL_ID)
            .setNotificationId(NOTIF_ID)
            .build();
        notifProvider.setSmallIcon(R.drawable.ic_mx_notif);
        setMediaNotificationProvider(notifProvider);
        setShowNotificationForIdlePlayer(SHOW_NOTIFICATION_FOR_IDLE_PLAYER_AFTER_STOP_OR_ERROR);

        NextRenderersFactory renderersFactory = new NextRenderersFactory(this);
        renderersFactory.setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        renderersFactory.setEnableDecoderFallback(true);

        OkHttpDataSource.Factory ds = new OkHttpDataSource.Factory(NetClient.streamClient())
            .setUserAgent(NetClient.BROWSER_UA);

        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        audioPlayer = new ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(this).setDataSourceFactory(ds))
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();

        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sessionPi = PendingIntent.getActivity(
            this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        audioSession = new MediaSession.Builder(this, audioPlayer)
            .setId("mx_studio_audio")
            .setSessionActivity(sessionPi)
            .build();
        addSession(audioSession);

        audioPlayer.addListener(new Player.Listener() {
            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                publishStateSnapshot(false, true);
                fetchAndApplyArtworkForCurrent();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    publishStateSnapshot(true, false);
                } else {
                    publishStateSnapshot(false, false);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                publishStateSnapshot(false, false);
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                publishErrorSnapshot(error.getMessage() != null ? error.getMessage() : "Audio decode error");
            }
        });

        handler.postDelayed(ticker, 1000);
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        if (videoSession != null && attachedVideoPlayer != null) {
            return videoSession;
        }
        return audioSession;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        if (intent == null) {
            ensureMinimalForeground();
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_PLAY_PAYLOAD.equals(action)) {
            clearWebSyncSession();
            handlePlayPayload(intent.getStringExtra(EXTRA_JSON));
        } else if (ACTION_UPDATE_QUEUE.equals(action)) {
            handleUpdateQueue(intent.getStringExtra(EXTRA_JSON));
        } else if (ACTION_CONTROL.equals(action)) {
            handleControl(intent.getStringExtra(EXTRA_CTRL_ACTION), intent.getDoubleExtra(EXTRA_CTRL_VALUE, 0));
        } else if (ACTION_ATTACH_VIDEO.equals(action)) {
            clearWebSyncSession();
            attachVideoSessionInternal(pendingVideoPlayerRef.get());
        } else if (ACTION_DETACH_VIDEO.equals(action)) {
            detachVideoSessionInternal(null);
        } else if (ACTION_WEB_SYNC.equals(action)) {
            handleWebSync(intent.getStringExtra(EXTRA_JSON));
        } else if (ACTION_WEB_CLEAR.equals(action)) {
            clearWebSyncSession();
            if ((audioPlayer == null || !audioPlayer.isPlaying()) && videoSession == null) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            }
        } else if (ACTION_WEB_CTRL_PLAY.equals(action)) {
            MainActivity.notifyMediaControlAction("play", 0);
        } else if (ACTION_WEB_CTRL_PAUSE.equals(action)) {
            MainActivity.notifyMediaControlAction("pause", 0);
        } else if (ACTION_WEB_CTRL_PREV.equals(action)) {
            MainActivity.notifyMediaControlAction("prev", 0);
        } else if (ACTION_WEB_CTRL_NEXT.equals(action)) {
            MainActivity.notifyMediaControlAction("next", 0);
        } else if (ACTION_WEB_CTRL_STOP.equals(action)) {
            MainActivity.notifyMediaControlAction("stop", 0);
            clearWebSyncSession();
            stopForeground(STOP_FOREGROUND_REMOVE);
        }
        return START_STICKY;
    }

    private void ensureMinimalForeground() {
        try {
            Intent launch = new Intent(this, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(
                this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
            Notification n = nb.setSmallIcon(R.drawable.ic_mx_notif)
                .setContentTitle("MX Studio")
                .setContentText("Playback ready")
                .setContentIntent(pi)
                .setOngoing(false)
                .build();
            startForeground(NOTIF_ID, n);
        } catch (Exception ignored) {}
    }

    private void attachVideoSessionInternal(@Nullable ExoPlayer vp) {
        if (vp == null) return;
        if (attachedVideoPlayer == vp && videoSession != null) {
            triggerNotificationUpdate();
            return;
        }
        detachVideoSessionInternal(null);
        if (audioPlayer != null && audioPlayer.isPlaying()) {
            audioPlayer.pause();
        }
        attachedVideoPlayer = vp;

        Intent openPlayer = new Intent(this, NativePlayerActivity.class);
        openPlayer.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        PendingIntent pi = PendingIntent.getActivity(
            this, 41, openPlayer, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        videoSession = new MediaSession.Builder(this, vp)
            .setId("mx_studio_video")
            .setSessionActivity(pi)
            .build();
        addSession(videoSession);
        triggerNotificationUpdate();
    }

    private void detachVideoSessionInternal(@Nullable ExoPlayer onlyIfSame) {
        if (onlyIfSame != null && attachedVideoPlayer != null && attachedVideoPlayer != onlyIfSame) {
            return;
        }
        if (videoSession != null) {
            try { removeSession(videoSession); } catch (Exception ignored) {}
            try { videoSession.release(); } catch (Exception ignored) {}
            videoSession = null;
        }
        attachedVideoPlayer = null;
    }

    private void handlePlayPayload(String jsonStr) {
        if (jsonStr == null || audioPlayer == null) {
            ensureMinimalForeground();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return;
        }
        try {
            JSONObject obj = new JSONObject(jsonStr);
            String id = obj.optString("id", "");
            String url = obj.optString("url", "");
            String title = obj.optString("title", "Audio Track");
            String artist = obj.optString("artist", "");
            String album = obj.optString("album", "");
            String artworkUrl = obj.optString("artworkUrl", "");
            boolean isPlaying = obj.optBoolean("isPlaying", true);
            double posSec = obj.optDouble("positionSec", 0);
            double speed = obj.optDouble("playbackSpeed", 1.0);
            double vol = obj.has("volume") ? obj.optDouble("volume", 1.0) : 1.0;
            String repeat = obj.optString("repeatMode", "off");
            JSONArray queue = obj.optJSONArray("queue");

            List<MediaItem> items = new ArrayList<>();
            int startIndex = 0;
            if (queue != null && queue.length() > 0) {
                for (int i = 0; i < queue.length(); i++) {
                    JSONObject q = queue.optJSONObject(i);
                    if (q == null) continue;
                    String qUrl = q.optString("url", "");
                    String qId = q.optString("id", "");
                    if (qUrl.isEmpty()) continue;
                    if (qId.equals(id)) startIndex = items.size();
                    items.add(buildMediaItem(
                        qId,
                        qUrl,
                        q.optString("title", title),
                        q.optString("artist", artist),
                        q.optString("album", album),
                        q.optString("artworkUrl", artworkUrl)
                    ));
                }
            }
            if (items.isEmpty() && !url.isEmpty()) {
                items.add(buildMediaItem(id, url, title, artist, album, artworkUrl));
            }
            if (items.isEmpty()) {
                ensureMinimalForeground();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return;
            }

            audioPlayer.setMediaItems(items, startIndex, (long) (Math.max(0.0, posSec) * 1000.0));
            applyRepeatMode(repeat);
            if (speed > 0.2 && speed <= 3.0) {
                audioPlayer.setPlaybackParameters(new PlaybackParameters((float) speed));
            }
            audioPlayer.setVolume((float) Math.max(0.0, Math.min(1.0, vol)));
            audioPlayer.prepare();
            audioPlayer.setPlayWhenReady(isPlaying);
            triggerNotificationUpdate();
            fetchAndApplyArtworkForCurrent();
        } catch (Exception ignored) {
            ensureMinimalForeground();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }

    private void handleUpdateQueue(String jsonStr) {
        if (jsonStr == null || audioPlayer == null) return;
        try {
            JSONObject obj = new JSONObject(jsonStr);
            applyRepeatMode(obj.optString("repeatMode", "off"));
            JSONArray queue = obj.optJSONArray("queue");
            if (queue != null && queue.length() > 0) {
                MediaItem current = audioPlayer.getCurrentMediaItem();
                String currentId = current != null ? current.mediaId : "";
                int curIdx = audioPlayer.getCurrentMediaItemIndex();
                long curPos = audioPlayer.getCurrentPosition();
                boolean wasPlaying = audioPlayer.getPlayWhenReady();

                if (audioPlayer.getMediaItemCount() <= 1 && queue.length() > 1) {
                    List<MediaItem> rebuilt = new ArrayList<>();
                    int newStart = 0;
                    for (int i = 0; i < queue.length(); i++) {
                        JSONObject q = queue.optJSONObject(i);
                        if (q == null) continue;
                        String qId = q.optString("id", "");
                        String qUrl = q.optString("url", "");
                        if (qUrl.isEmpty()) continue;
                        if (qId.equals(currentId)) newStart = rebuilt.size();
                        rebuilt.add(buildMediaItem(
                            qId, qUrl, q.optString("title", "Audio"), q.optString("artist", ""),
                            q.optString("album", ""), q.optString("artworkUrl", "")
                        ));
                    }
                    if (rebuilt.size() > 1) {
                        audioPlayer.setMediaItems(rebuilt, newStart, curPos);
                        audioPlayer.setPlayWhenReady(wasPlaying);
                    }
                } else if (curIdx >= 0) {
                    triggerNotificationUpdate();
                }
            }
        } catch (Exception ignored) {}
    }

    private void handleControl(String action, double val) {
        if (audioPlayer == null || action == null) return;
        switch (action) {
            case "play":
            case "resume":
                audioPlayer.setPlayWhenReady(true);
                break;
            case "pause":
                audioPlayer.setPlayWhenReady(false);
                break;
            case "seek":
                audioPlayer.seekTo((long) (Math.max(0, val) * 1000.0));
                break;
            case "volume":
                audioPlayer.setVolume((float) Math.max(0, Math.min(1, val)));
                break;
            case "speed":
                if (val > 0.2 && val <= 3.0) {
                    audioPlayer.setPlaybackParameters(new PlaybackParameters((float) val));
                }
                break;
            case "stop":
                audioPlayer.stop();
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                break;
        }
        publishStateSnapshot(false, false);
        triggerNotificationUpdate();
    }

    private void applyRepeatMode(String mode) {
        if ("one".equals(mode)) audioPlayer.setRepeatMode(Player.REPEAT_MODE_ONE);
        else if ("all".equals(mode)) audioPlayer.setRepeatMode(Player.REPEAT_MODE_ALL);
        else audioPlayer.setRepeatMode(Player.REPEAT_MODE_OFF);
    }

    private static MediaItem buildMediaItem(String id, String url, String title, String artist, String album, String artworkUrl) {
        androidx.media3.common.MediaMetadata.Builder meta = new androidx.media3.common.MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album);
        if (artworkUrl != null && !artworkUrl.trim().isEmpty()) {
            meta.setArtworkUri(Uri.parse(artworkUrl.trim()));
        }
        return new MediaItem.Builder()
            .setMediaId(id)
            .setUri(Uri.parse(url))
            .setMediaMetadata(meta.build())
            .build();
    }

    private void fetchAndApplyArtworkForCurrent() {
        if (audioPlayer == null) return;
        MediaItem cur = audioPlayer.getCurrentMediaItem();
        int idx = audioPlayer.getCurrentMediaItemIndex();
        if (cur == null || cur.mediaMetadata.artworkUri == null) return;
        final String artUrl = cur.mediaMetadata.artworkUri.toString();
        if (artUrl.isEmpty() || artUrl.equals(lastLoadedArtUrl)) return;
        lastLoadedArtUrl = artUrl;
        final String mediaId = cur.mediaId;

        if (!artExecutor.isShutdown()) {
            try {
                artExecutor.execute(() -> {
                    byte[] bytes = downloadBytes(artUrl);
                    if (bytes == null || bytes.length == 0) return;
                    handler.post(() -> {
                        if (audioPlayer == null || idx < 0 || idx >= audioPlayer.getMediaItemCount()) return;
                        MediaItem target = audioPlayer.getMediaItemAt(idx);
                        if (!mediaId.equals(target.mediaId)) return;
                        androidx.media3.common.MediaMetadata updatedMeta = target.mediaMetadata.buildUpon()
                            .setArtworkData(bytes, androidx.media3.common.MediaMetadata.PICTURE_TYPE_FRONT_COVER)
                            .build();
                        audioPlayer.replaceMediaItem(idx, target.buildUpon().setMediaMetadata(updatedMeta).build());
                    });
                });
            } catch (Exception ignored) {}
        }
    }

    private static byte[] downloadBytes(String rawUrl) {
        try {
            URL u = new URL(rawUrl);
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(4000);
            conn.setRequestProperty("User-Agent", NetClient.BROWSER_UA);
            if (conn.getResponseCode() != 200) return null;
            try (InputStream in = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                    total += n;
                    if (total > 1_500_000) break;
                }
                return bos.toByteArray();
            }
        } catch (Exception ignored) {
            return null;
        }
    }

    // Platform MediaSession + MediaStyle Notification for WebView HTML5 Video background play & lockscreen controls
    private void handleWebSync(String jsonStr) {
        if ((audioPlayer != null && audioPlayer.isPlaying()) || videoSession != null) {
            triggerNotificationUpdate();
            return;
        }
        if (jsonStr == null || jsonStr.trim().isEmpty()) {
            ensureMinimalForeground();
            return;
        }
        try {
            JSONObject obj = new JSONObject(jsonStr);
            String title = obj.optString("title", "MX Studio Player");
            String artist = obj.optString("artist", "MX Studio");
            String album = obj.optString("album", "MX Studio");
            String artworkUrl = obj.optString("artworkUrl", "");
            boolean isPlaying = obj.optBoolean("isPlaying", false);
            long posMs = (long) (Math.max(0.0, obj.optDouble("positionSec", 0)) * 1000.0);
            long durMs = (long) (Math.max(0.0, obj.optDouble("durationSec", 0)) * 1000.0);
            float speed = (float) Math.max(0.25, Math.min(3.0, obj.optDouble("playbackSpeed", 1.0)));
            boolean canPrev = obj.optBoolean("canPrev", false);
            boolean canNext = obj.optBoolean("canNext", false);

            if (webMediaSession == null) {
                webMediaSession = new android.media.session.MediaSession(this, "MXStudioWebSession");
                webMediaSession.setCallback(new android.media.session.MediaSession.Callback() {
                    @Override public void onPlay() { MainActivity.notifyMediaControlAction("play", 0); }
                    @Override public void onPause() { MainActivity.notifyMediaControlAction("pause", 0); }
                    @Override public void onSkipToPrevious() { MainActivity.notifyMediaControlAction("prev", 0); }
                    @Override public void onSkipToNext() { MainActivity.notifyMediaControlAction("next", 0); }
                    @Override public void onSeekTo(long pos) { MainActivity.notifyMediaControlAction("seekto", pos / 1000.0); }
                    @Override public void onStop() { MainActivity.notifyMediaControlAction("stop", 0); }
                });
            }
            webMediaSession.setActive(true);
            webSyncActive = true;

            long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP;
            if (canPrev) actions |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
            if (canNext) actions |= PlaybackState.ACTION_SKIP_TO_NEXT;

            webMediaSession.setPlaybackState(new PlaybackState.Builder()
                .setActions(actions)
                .setState(isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, posMs, speed)
                .build());

            MediaMetadata.Builder mm = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, album);
            if (durMs > 0) mm.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
            webMediaSession.setMetadata(mm.build());

            Notification notif = buildWebMediaStyleNotification(title, artist, isPlaying, canPrev, canNext, null);
            startForeground(NOTIF_ID, notif);

            if (!artworkUrl.isEmpty() && !artworkUrl.equals(lastLoadedArtUrl) && !artExecutor.isShutdown()) {
                lastLoadedArtUrl = artworkUrl;
                try {
                    artExecutor.execute(() -> {
                        byte[] bytes = downloadBytes(artworkUrl);
                        if (bytes == null) return;
                        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                        if (bmp == null) return;
                        handler.post(() -> {
                            if (!webSyncActive || webMediaSession == null) return;
                            try {
                                MediaMetadata.Builder mmArt = new MediaMetadata.Builder()
                                    .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                                    .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                                    .putString(MediaMetadata.METADATA_KEY_ALBUM, album)
                                    .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, bmp);
                                if (durMs > 0) mmArt.putLong(MediaMetadata.METADATA_KEY_DURATION, durMs);
                                webMediaSession.setMetadata(mmArt.build());
                                Notification updated = buildWebMediaStyleNotification(title, artist, isPlaying, canPrev, canNext, bmp);
                                NotificationManager nm = getSystemService(NotificationManager.class);
                                if (nm != null) nm.notify(NOTIF_ID, updated);
                            } catch (Exception ignored) {}
                        });
                    });
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
            ensureMinimalForeground();
        }
    }

    private Notification buildWebMediaStyleNotification(
        String title,
        String artist,
        boolean isPlaying,
        boolean canPrev,
        boolean canNext,
        @Nullable Bitmap largeIcon
    ) {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(
            this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        nb.setSmallIcon(R.drawable.ic_mx_notif)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(contentPi)
            .setOngoing(isPlaying)
            .setVisibility(Notification.VISIBILITY_PUBLIC);

        if (largeIcon != null) {
            nb.setLargeIcon(largeIcon);
        }

        List<Integer> compactIdx = new ArrayList<>();
        int actionPos = 0;
        if (canPrev) {
            nb.addAction(makeServiceAction(android.R.drawable.ic_media_previous, "Previous", ACTION_WEB_CTRL_PREV, 11));
            compactIdx.add(actionPos++);
        }
        nb.addAction(makeServiceAction(
            isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
            isPlaying ? "Pause" : "Play",
            isPlaying ? ACTION_WEB_CTRL_PAUSE : ACTION_WEB_CTRL_PLAY,
            12
        ));
        compactIdx.add(actionPos++);
        if (canNext) {
            nb.addAction(makeServiceAction(android.R.drawable.ic_media_next, "Next", ACTION_WEB_CTRL_NEXT, 13));
            compactIdx.add(actionPos++);
        }
        nb.addAction(makeServiceAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", ACTION_WEB_CTRL_STOP, 14));

        int[] compact = new int[compactIdx.size()];
        for (int i = 0; i < compactIdx.size(); i++) compact[i] = compactIdx.get(i);

        Token token = webMediaSession != null ? webMediaSession.getSessionToken() : null;
        Notification.MediaStyle style = new Notification.MediaStyle()
            .setShowActionsInCompactView(compact);
        if (token != null) style.setMediaSession(token);
        nb.setStyle(style);
        return nb.build();
    }

    private Notification.Action makeServiceAction(int iconRes, String label, String action, int reqCode) {
        Intent i = new Intent(this, MediaPlaybackService.class);
        i.setAction(action);
        PendingIntent pi = PendingIntent.getService(
            this, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new Notification.Action.Builder(iconRes, label, pi).build();
    }

    private void clearWebSyncSession() {
        webSyncActive = false;
        if (webMediaSession != null) {
            try {
                webMediaSession.setActive(false);
                webMediaSession.release();
            } catch (Exception ignored) {}
            webMediaSession = null;
        }
    }

    private void publishStateSnapshot(boolean ended, boolean trackChanged) {
        if (audioPlayer == null || webSyncActive) return;
        try {
            MediaItem cur = audioPlayer.getCurrentMediaItem();
            if (cur == null && !ended) return;
            JSONObject snap = new JSONObject();
            snap.put("trackId", cur != null ? cur.mediaId : "");
            snap.put("isPlaying", audioPlayer.isPlaying());
            snap.put("positionSec", Math.max(0L, audioPlayer.getCurrentPosition()) / 1000.0);
            long dur = audioPlayer.getDuration();
            snap.put("durationSec", (dur > 0 && dur != C.TIME_UNSET) ? (dur / 1000.0) : 0.0);
            snap.put("ended", ended);
            snap.put("trackChanged", trackChanged);
            String json = snap.toString();
            lastSnapshotJson = json;
            MainActivity.notifyNativeAudioState(json);
        } catch (Exception ignored) {}
    }

    private void publishErrorSnapshot(String msg) {
        try {
            MediaItem cur = audioPlayer != null ? audioPlayer.getCurrentMediaItem() : null;
            JSONObject snap = new JSONObject();
            snap.put("trackId", cur != null ? cur.mediaId : "");
            snap.put("isPlaying", false);
            snap.put("error", msg);
            String json = snap.toString();
            lastSnapshotJson = json;
            MainActivity.notifyNativeAudioState(json);
        } catch (Exception ignored) {}
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID, "MX Studio Playback", NotificationManager.IMPORTANCE_LOW
            );
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        Player p = audioPlayer;
        Player vp = attachedVideoPlayer;
        boolean anyPlaying = (p != null && p.getPlayWhenReady() && p.getPlaybackState() != Player.STATE_ENDED)
            || (vp != null && vp.getPlayWhenReady() && vp.getPlaybackState() != Player.STATE_ENDED);
        if (!anyPlaying) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ticker);
        clearWebSyncSession();
        detachVideoSessionInternal(null);
        if (audioSession != null) {
            try { removeSession(audioSession); } catch (Exception ignored) {}
            try { audioSession.release(); } catch (Exception ignored) {}
            audioSession = null;
        }
        if (audioPlayer != null) {
            audioPlayer.release();
            audioPlayer = null;
        }
        artExecutor.shutdownNow();
        super.onDestroy();
    }
}
