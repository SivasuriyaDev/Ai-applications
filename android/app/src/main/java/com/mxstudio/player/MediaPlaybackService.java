package com.mxstudio.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import com.mxstudio.player.backend.NetClient;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

@OptIn(markerClass = UnstableApi.class)
public class MediaPlaybackService extends Service {

    public static final String ACTION_PLAY_PAYLOAD = "com.mxstudio.player.ACTION_PLAY_AUDIO";
    public static final String ACTION_UPDATE_QUEUE = "com.mxstudio.player.ACTION_UPDATE_QUEUE";
    public static final String ACTION_CONTROL = "com.mxstudio.player.ACTION_CONTROL";
    public static final String EXTRA_JSON = "payload_json";
    public static final String EXTRA_CTRL_ACTION = "ctrl_action";
    public static final String EXTRA_CTRL_VALUE = "ctrl_value";

    private static final String CHANNEL_ID = "mx_studio_audio_channel";
    private static final int NOTIF_ID = 4201;

    private ExoPlayer audioPlayer;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static volatile String lastSnapshotJson = "{}";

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

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        OkHttpDataSource.Factory ds = new OkHttpDataSource.Factory(NetClient.streamClient())
            .setUserAgent(NetClient.BROWSER_UA);
        audioPlayer = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(this).setDataSourceFactory(ds))
            .build();
        audioPlayer.addListener(new Player.Listener() {
            @Override
            public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
                publishStateSnapshot(false, true);
                updateNotification();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_ENDED) {
                    publishStateSnapshot(true, false);
                } else {
                    publishStateSnapshot(false, false);
                }
                updateNotification();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                publishStateSnapshot(false, false);
                updateNotification();
            }
        });
        handler.postDelayed(ticker, 1000);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String action = intent.getAction();
        if (ACTION_PLAY_PAYLOAD.equals(action)) {
            handlePlayPayload(intent.getStringExtra(EXTRA_JSON));
        } else if (ACTION_UPDATE_QUEUE.equals(action)) {
            handleUpdateQueue(intent.getStringExtra(EXTRA_JSON));
        } else if (ACTION_CONTROL.equals(action)) {
            handleControl(intent.getStringExtra(EXTRA_CTRL_ACTION), intent.getDoubleExtra(EXTRA_CTRL_VALUE, 0));
        }
        return START_STICKY;
    }

    private void handlePlayPayload(String jsonStr) {
        if (jsonStr == null || audioPlayer == null) {
            startForeground(NOTIF_ID, buildNotification("MX Studio", "Audio Ready"));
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
            boolean isPlaying = obj.optBoolean("isPlaying", true);
            double posSec = obj.optDouble("positionSec", 0);
            double speed = obj.optDouble("playbackSpeed", 1.0);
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
                    items.add(buildMediaItem(qId, qUrl, q.optString("title", title), q.optString("artist", artist), q.optString("album", album)));
                }
            }
            if (items.isEmpty() && !url.isEmpty()) {
                items.add(buildMediaItem(id, url, title, artist, album));
            }
            if (items.isEmpty()) {
                startForeground(NOTIF_ID, buildNotification(title, artist));
                stopSelf();
                return;
            }

            audioPlayer.setMediaItems(items, startIndex, (long) (posSec * 1000.0));
            applyRepeatMode(repeat);
            if (speed > 0.2 && speed <= 3.0) {
                audioPlayer.setPlaybackParameters(new PlaybackParameters((float) speed));
            }
            audioPlayer.prepare();
            audioPlayer.setPlayWhenReady(isPlaying);
            startForeground(NOTIF_ID, buildNotification(title, artist));
        } catch (Exception ignored) {
            startForeground(NOTIF_ID, buildNotification("MX Studio", "Audio Ready"));
            stopSelf();
        }
    }

    private void handleUpdateQueue(String jsonStr) {
        if (jsonStr == null || audioPlayer == null) return;
        try {
            JSONObject obj = new JSONObject(jsonStr);
            applyRepeatMode(obj.optString("repeatMode", "off"));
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
    }

    private void applyRepeatMode(String mode) {
        if ("one".equals(mode)) audioPlayer.setRepeatMode(Player.REPEAT_MODE_ONE);
        else if ("all".equals(mode)) audioPlayer.setRepeatMode(Player.REPEAT_MODE_ALL);
        else audioPlayer.setRepeatMode(Player.REPEAT_MODE_OFF);
    }

    private static MediaItem buildMediaItem(String id, String url, String title, String artist, String album) {
        MediaMetadata meta = new MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)
            .build();
        return new MediaItem.Builder()
            .setMediaId(id)
            .setUri(Uri.parse(url))
            .setMediaMetadata(meta)
            .build();
    }

    private void publishStateSnapshot(boolean ended, boolean trackChanged) {
        if (audioPlayer == null) return;
        try {
            MediaItem cur = audioPlayer.getCurrentMediaItem();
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

    private void updateNotification() {
        if (audioPlayer == null) return;
        MediaItem cur = audioPlayer.getCurrentMediaItem();
        CharSequence title = cur != null && cur.mediaMetadata.title != null ? cur.mediaMetadata.title : "MX Studio Audio";
        CharSequence artist = cur != null && cur.mediaMetadata.artist != null ? cur.mediaMetadata.artist : "";
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.notify(NOTIF_ID, buildNotification(title.toString(), artist.toString()));
        }
    }

    private Notification buildNotification(String title, String artist) {
        Intent launch = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(artist.isEmpty() ? "Playing in MX Studio" : artist)
            .setContentIntent(pi)
            .setOngoing(audioPlayer != null && audioPlayer.isPlaying())
            .setSilent(true)
            .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "MX Studio Audio", NotificationManager.IMPORTANCE_LOW);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ticker);
        if (audioPlayer != null) {
            audioPlayer.release();
            audioPlayer = null;
        }
        super.onDestroy();
    }
}
