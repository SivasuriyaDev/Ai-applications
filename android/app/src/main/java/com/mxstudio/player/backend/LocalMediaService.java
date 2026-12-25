package com.mxstudio.player.backend;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Size;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public final class LocalMediaService {

    private LocalMediaService() {}

    public static boolean hasVideoPermission(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_VIDEO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasAudioPermission(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_MEDIA_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasAnyStoragePermission(Context context) {
        return hasVideoPermission(context) || hasAudioPermission(context);
    }

    public static String[] requiredPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return new String[] {
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO
            };
        }
        return new String[] { Manifest.permission.READ_EXTERNAL_STORAGE };
    }

    public static JSONObject scanDeviceMedia(Context context) {
        JSONObject root = new JSONObject();
        boolean videoOk = hasVideoPermission(context);
        boolean audioOk = hasAudioPermission(context);
        boolean anyOk = videoOk || audioOk;

        try {
            root.put("ok", true);
            root.put("hasPermission", anyOk);
            root.put("hasVideoPermission", videoOk);
            root.put("hasAudioPermission", audioOk);

            JSONArray items = new JSONArray();
            if (videoOk) {
                scanVideos(context, items);
            }
            if (audioOk) {
                scanAudio(context, items);
            }
            root.put("items", items);
        } catch (Exception e) {
            try {
                root.put("ok", false);
                root.put("hasPermission", anyOk);
                root.put("items", new JSONArray());
                root.put("error", e.getMessage());
            } catch (Exception ignored) {}
        }
        return root;
    }

    private static void scanVideos(Context context, JSONArray out) {
        ContentResolver cr = context.getContentResolver();
        String[] proj = new String[] {
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.TITLE,
            MediaStore.Video.Media.DURATION,
            MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.WIDTH,
            MediaStore.Video.Media.HEIGHT,
            MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
            MediaStore.Video.Media.DATE_ADDED,
            MediaStore.Video.Media.MIME_TYPE,
            MediaStore.Video.Media.DATA
        };
        SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        try (Cursor c = cr.query(
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            proj,
            MediaStore.Video.Media.SIZE + " > 0",
            null,
            MediaStore.Video.Media.DATE_ADDED + " DESC"
        )) {
            if (c == null) return;
            int idCol = c.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
            int nameCol = c.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME);
            int titleCol = c.getColumnIndex(MediaStore.Video.Media.TITLE);
            int durCol = c.getColumnIndex(MediaStore.Video.Media.DURATION);
            int sizeCol = c.getColumnIndex(MediaStore.Video.Media.SIZE);
            int wCol = c.getColumnIndex(MediaStore.Video.Media.WIDTH);
            int hCol = c.getColumnIndex(MediaStore.Video.Media.HEIGHT);
            int bucketCol = c.getColumnIndex(MediaStore.Video.Media.BUCKET_DISPLAY_NAME);
            int dateCol = c.getColumnIndex(MediaStore.Video.Media.DATE_ADDED);
            int mimeCol = c.getColumnIndex(MediaStore.Video.Media.MIME_TYPE);
            int dataCol = c.getColumnIndex(MediaStore.Video.Media.DATA);

            while (c.moveToNext()) {
                long id = c.getLong(idCol);
                String filename = safeStr(c.getString(nameCol), "video_" + id + ".mp4");
                String rawTitle = titleCol >= 0 ? c.getString(titleCol) : null;
                String title = !isEmpty(rawTitle) ? rawTitle : stripExt(filename);
                long durationMs = durCol >= 0 ? c.getLong(durCol) : 0L;
                long sizeBytes = sizeCol >= 0 ? c.getLong(sizeCol) : 0L;
                int w = wCol >= 0 ? c.getInt(wCol) : 0;
                int h = hCol >= 0 ? c.getInt(hCol) : 0;
                String folder = bucketCol >= 0 ? safeStr(c.getString(bucketCol), "Videos") : "Videos";
                long dateSec = dateCol >= 0 ? c.getLong(dateCol) : (System.currentTimeMillis() / 1000L);
                String mime = mimeCol >= 0 ? safeStr(c.getString(mimeCol), "video/mp4") : "video/mp4";
                String filePath = dataCol >= 0 ? c.getString(dataCol) : null;

                String ext = extractExt(filename);
                if (ext.isEmpty()) ext = mime.contains("x-matroska") ? "MKV" : "MP4";
                String resolution = (w > 0 && h > 0) ? (w + "x" + h) : "Device Video";

                JSONObject item = new JSONObject();
                item.put("id", "android_vid_" + id);
                item.put("title", title);
                item.put("filename", filename);
                item.put("folder", folder);
                item.put("kind", "video");
                item.put("durationSec", Math.max(0, (int) Math.round(durationMs / 1000.0)));
                item.put("resumeSec", 0);
                item.put("sizeBytes", sizeBytes);
                item.put("resolution", resolution);
                item.put("codec", ext);
                item.put("dateAdded", df.format(new Date(dateSec * 1000L)));
                item.put("thumbnailUrl", "/api/local-media/thumb?type=video&id=" + id);
                item.put("sourceUrl", "/api/local-media/stream?type=video&id=" + id);
                if (!isEmpty(filePath)) item.put("filePath", filePath);
                item.put("isLocalUpload", true);
                item.put("isNew", false);
                item.put("isPrivate", false);
                JSONArray tracks = new JSONArray();
                tracks.put("Default (" + ext + ")");
                item.put("audioTracks", tracks);
                item.put("defaultSubtitles", new JSONArray());
                out.put(item);
            }
        } catch (Exception ignored) {}
    }

    private static void scanAudio(Context context, JSONArray out) {
        ContentResolver cr = context.getContentResolver();
        String[] proj = new String[] {
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.DATA
        };
        SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        try (Cursor c = cr.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            proj,
            MediaStore.Audio.Media.SIZE + " > 0",
            null,
            MediaStore.Audio.Media.TITLE + " ASC"
        )) {
            if (c == null) return;
            int idCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
            int nameCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME);
            int titleCol = c.getColumnIndex(MediaStore.Audio.Media.TITLE);
            int artistCol = c.getColumnIndex(MediaStore.Audio.Media.ARTIST);
            int albumCol = c.getColumnIndex(MediaStore.Audio.Media.ALBUM);
            int albumIdCol = c.getColumnIndex(MediaStore.Audio.Media.ALBUM_ID);
            int durCol = c.getColumnIndex(MediaStore.Audio.Media.DURATION);
            int sizeCol = c.getColumnIndex(MediaStore.Audio.Media.SIZE);
            int dateCol = c.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED);
            int mimeCol = c.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE);
            int dataCol = c.getColumnIndex(MediaStore.Audio.Media.DATA);

            while (c.moveToNext()) {
                long id = c.getLong(idCol);
                String filename = safeStr(c.getString(nameCol), "audio_" + id + ".mp3");
                String rawTitle = titleCol >= 0 ? c.getString(titleCol) : null;
                String title = !isEmpty(rawTitle) ? rawTitle : stripExt(filename);
                String artist = artistCol >= 0 ? c.getString(artistCol) : "";
                if ("<unknown>".equalsIgnoreCase(artist)) artist = "";
                String album = albumCol >= 0 ? c.getString(albumCol) : "";
                long albumId = albumIdCol >= 0 ? c.getLong(albumIdCol) : 0L;
                long durationMs = durCol >= 0 ? c.getLong(durCol) : 0L;
                long sizeBytes = sizeCol >= 0 ? c.getLong(sizeCol) : 0L;
                long dateSec = dateCol >= 0 ? c.getLong(dateCol) : (System.currentTimeMillis() / 1000L);
                String mime = mimeCol >= 0 ? safeStr(c.getString(mimeCol), "audio/mpeg") : "audio/mpeg";
                String filePath = dataCol >= 0 ? c.getString(dataCol) : null;

                String folder = "Music";
                if (!isEmpty(filePath)) {
                    File parent = new File(filePath).getParentFile();
                    if (parent != null && !isEmpty(parent.getName())) {
                        folder = parent.getName();
                    }
                } else if (!isEmpty(album)) {
                    folder = album;
                }

                String ext = extractExt(filename);
                if (ext.isEmpty()) ext = mime.contains("flac") ? "FLAC" : "MP3";

                JSONObject item = new JSONObject();
                item.put("id", "android_aud_" + id);
                item.put("title", title);
                if (!isEmpty(artist)) item.put("artist", artist);
                if (!isEmpty(album)) item.put("album", album);
                item.put("filename", filename);
                item.put("folder", folder);
                item.put("kind", "audio");
                item.put("durationSec", Math.max(0, (int) Math.round(durationMs / 1000.0)));
                item.put("resumeSec", 0);
                item.put("sizeBytes", sizeBytes);
                item.put("resolution", ext + " Audio");
                item.put("codec", ext);
                item.put("dateAdded", df.format(new Date(dateSec * 1000L)));
                item.put("thumbnailUrl", "/api/local-media/thumb?type=audio&id=" + id + "&albumId=" + albumId);
                item.put("sourceUrl", "/api/local-media/stream?type=audio&id=" + id);
                if (!isEmpty(filePath)) item.put("filePath", filePath);
                item.put("isLocalUpload", true);
                item.put("isNew", false);
                item.put("isPrivate", false);
                JSONArray tracks = new JSONArray();
                tracks.put("Stereo (" + ext + ")");
                item.put("audioTracks", tracks);
                item.put("defaultSubtitles", new JSONArray());
                out.put(item);
            }
        } catch (Exception ignored) {}
    }

    public static final class LocalMediaStream {
        public final InputStream stream;
        public final String mimeType;
        public final long totalSize;
        public final long rangeStart;
        public final long rangeEnd;
        public final boolean isPartial;

        public LocalMediaStream(InputStream stream, String mimeType, long totalSize, long rangeStart, long rangeEnd, boolean isPartial) {
            this.stream = stream;
            this.mimeType = mimeType;
            this.totalSize = totalSize;
            this.rangeStart = rangeStart;
            this.rangeEnd = rangeEnd;
            this.isPartial = isPartial;
        }
    }

    public static LocalMediaStream openStream(Context context, String type, long id, String rangeHeader) throws IOException {
        Uri baseUri = "audio".equalsIgnoreCase(type)
            ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
            : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
        Uri uri = ContentUris.withAppendedId(baseUri, id);
        ContentResolver cr = context.getContentResolver();
        String mimeType = cr.getType(uri);
        if (mimeType == null || mimeType.isEmpty()) {
            mimeType = "audio".equalsIgnoreCase(type) ? "audio/mpeg" : "video/mp4";
        }

        AssetFileDescriptor afd = cr.openAssetFileDescriptor(uri, "r");
        if (afd == null) {
            throw new IOException("Media not found");
        }
        long totalSize = afd.getLength();
        if (totalSize < 0) {
            totalSize = querySizeFromMediaStore(cr, uri);
        }

        InputStream raw = afd.createInputStream();
        if (totalSize <= 0 || rangeHeader == null || !rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
            return new LocalMediaStream(raw, mimeType, totalSize, 0, Math.max(0, totalSize - 1), false);
        }

        String spec = rangeHeader.substring("bytes=".length()).trim();
        int dash = spec.indexOf('-');
        long start = 0;
        long end = totalSize - 1;
        if (dash >= 0) {
            String startStr = spec.substring(0, dash).trim();
            String endStr = spec.substring(dash + 1).trim();
            if (!startStr.isEmpty()) {
                start = Long.parseLong(startStr);
                if (!endStr.isEmpty()) {
                    end = Math.min(totalSize - 1, Long.parseLong(endStr));
                }
            } else if (!endStr.isEmpty()) {
                long suffix = Long.parseLong(endStr);
                start = Math.max(0, totalSize - suffix);
            }
        }
        if (start > end || start >= totalSize) {
            start = 0;
            end = totalSize - 1;
        }
        if (start > 0) {
            long skipped = 0;
            while (skipped < start) {
                long s = raw.skip(start - skipped);
                if (s <= 0) {
                    if (raw.read() == -1) break;
                    skipped++;
                } else {
                    skipped += s;
                }
            }
        }
        long len = (end - start) + 1;
        return new LocalMediaStream(new BoundedInputStream(raw, len), mimeType, totalSize, start, end, true);
    }

    public static byte[] loadThumbnailJpeg(Context context, String type, long id, long albumId) {
        ContentResolver cr = context.getContentResolver();
        if ("audio".equalsIgnoreCase(type)) {
            try {
                Uri uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(context, uri);
                    byte[] art = mmr.getEmbeddedPicture();
                    if (art != null && art.length > 0) return art;
                } finally {
                    try { mmr.release(); } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}

            if (albumId > 0 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    Uri albumUri = ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, albumId);
                    Bitmap bmp = cr.loadThumbnail(albumUri, new Size(320, 320), null);
                    return bitmapToJpeg(bmp);
                } catch (Exception ignored) {}
            }
            return null;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                Uri uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
                Bitmap bmp = cr.loadThumbnail(uri, new Size(480, 270), null);
                return bitmapToJpeg(bmp);
            } catch (Exception ignored) {}
        }
        try {
            Bitmap bmp = MediaStore.Video.Thumbnails.getThumbnail(cr, id, MediaStore.Video.Thumbnails.MINI_KIND, null);
            return bitmapToJpeg(bmp);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static byte[] bitmapToJpeg(Bitmap bmp) {
        if (bmp == null) return null;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, 82, out);
        bmp.recycle();
        return out.toByteArray();
    }

    private static long querySizeFromMediaStore(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[] { MediaStore.MediaColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getLong(0);
            }
        } catch (Exception ignored) {}
        return -1;
    }

    private static String safeStr(String s, String fallback) {
        return s != null && !s.trim().isEmpty() ? s.trim() : fallback;
    }

    private static boolean isEmpty(String s) {
        return s == null || s.trim().isEmpty();
    }

    private static String stripExt(String name) {
        int idx = name.lastIndexOf('.');
        return idx > 0 ? name.substring(0, idx) : name;
    }

    private static String extractExt(String name) {
        int idx = name.lastIndexOf('.');
        if (idx >= 0 && idx < name.length() - 1) {
            return name.substring(idx + 1).toUpperCase(Locale.US);
        }
        return "";
    }

    private static final class BoundedInputStream extends InputStream {
        private final InputStream delegate;
        private long remaining;

        BoundedInputStream(InputStream delegate, long remaining) {
            this.delegate = delegate;
            this.remaining = remaining;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = delegate.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int toRead = (int) Math.min(len, remaining);
            int n = delegate.read(b, off, toRead);
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }
}
