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
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public final class LocalMediaService {

    private static final Set<String> EXTRA_VIDEO_EXTS = new HashSet<>(Arrays.asList(
        "mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v", "ts", "m2ts",
        "mts", "vob", "mpg", "mpeg", "3gp", "3g2", "divx", "rmvb", "asf", "ogv", "f4v"
    ));

    private static final Set<String> EXTRA_AUDIO_EXTS = new HashSet<>(Arrays.asList(
        "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "alac", "aiff",
        "aif", "ac3", "eac3", "dts", "dtshd", "truehd", "mlp", "ape", "wv", "mka",
        "dsf", "dff", "amr", "awb", "caf", "mp2"
    ));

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
            Set<String> seenPaths = new HashSet<>();
            if (videoOk) {
                scanVideos(context, items, seenPaths);
            }
            if (audioOk) {
                scanAudio(context, items, seenPaths);
            }
            if (anyOk) {
                scanExtraMediaFiles(context, items, seenPaths, videoOk, audioOk);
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

    private static void scanVideos(Context context, JSONArray out, Set<String> seenPaths) {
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

                if (!isEmpty(filePath)) seenPaths.add(filePath.toLowerCase(Locale.US));
                seenPaths.add("vid:" + id);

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

    private static void scanAudio(Context context, JSONArray out, Set<String> seenPaths) {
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

                if (!isEmpty(filePath)) seenPaths.add(filePath.toLowerCase(Locale.US));
                seenPaths.add("aud:" + id);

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

    /**
     * Queries MediaStore.Files for containers/codecs (MKV, AVI, TS, M2TS, FLV, WMV, VOB, AC3, EAC3, DTS, TrueHD, APE, WMA, DSF, etc.)
     * that Android sometimes omits from standard MediaStore.Video / MediaStore.Audio tables.
     */
    private static void scanExtraMediaFiles(Context context, JSONArray out, Set<String> seenPaths, boolean videoOk, boolean audioOk) {
        ContentResolver cr = context.getContentResolver();
        Uri filesUri = MediaStore.Files.getContentUri("external");
        String[] proj = new String[] {
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.DISPLAY_NAME,
            MediaStore.Files.FileColumns.TITLE,
            MediaStore.Files.FileColumns.SIZE,
            MediaStore.Files.FileColumns.DATE_ADDED,
            MediaStore.Files.FileColumns.DATA
        };
        SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        try (Cursor c = cr.query(
            filesUri,
            proj,
            MediaStore.Files.FileColumns.SIZE + " > 0",
            null,
            MediaStore.Files.FileColumns.DATE_ADDED + " DESC"
        )) {
            if (c == null) return;
            int idCol = c.getColumnIndexOrThrow(MediaStore.Files.FileColumns._ID);
            int nameCol = c.getColumnIndex(MediaStore.Files.FileColumns.DISPLAY_NAME);
            int titleCol = c.getColumnIndex(MediaStore.Files.FileColumns.TITLE);
            int sizeCol = c.getColumnIndex(MediaStore.Files.FileColumns.SIZE);
            int dateCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATE_ADDED);
            int dataCol = c.getColumnIndex(MediaStore.Files.FileColumns.DATA);

            while (c.moveToNext()) {
                long id = c.getLong(idCol);
                String filePath = dataCol >= 0 ? c.getString(dataCol) : null;
                String filename = nameCol >= 0 ? c.getString(nameCol) : null;
                if (isEmpty(filename) && !isEmpty(filePath)) {
                    filename = new File(filePath).getName();
                }
                if (isEmpty(filename)) continue;

                String extLow = extractExt(filename).toLowerCase(Locale.US);
                boolean isVid = videoOk && EXTRA_VIDEO_EXTS.contains(extLow);
                boolean isAud = audioOk && EXTRA_AUDIO_EXTS.contains(extLow);
                if (!isVid && !isAud) continue;

                if (!isEmpty(filePath) && seenPaths.contains(filePath.toLowerCase(Locale.US))) continue;
                if (seenPaths.contains((isAud ? "aud:" : "vid:") + id)) continue;
                if (!isEmpty(filePath)) seenPaths.add(filePath.toLowerCase(Locale.US));

                String rawTitle = titleCol >= 0 ? c.getString(titleCol) : null;
                String title = !isEmpty(rawTitle) ? rawTitle : stripExt(filename);
                long sizeBytes = sizeCol >= 0 ? c.getLong(sizeCol) : 0L;
                long dateSec = dateCol >= 0 ? c.getLong(dateCol) : (System.currentTimeMillis() / 1000L);
                String extUp = extLow.toUpperCase(Locale.US);

                String folder = isAud ? "Music" : "Videos";
                if (!isEmpty(filePath)) {
                    File parent = new File(filePath).getParentFile();
                    if (parent != null && !isEmpty(parent.getName())) folder = parent.getName();
                }

                JSONObject item = new JSONObject();
                item.put("id", (isAud ? "android_faud_" : "android_fvid_") + id);
                item.put("title", title);
                item.put("filename", filename);
                item.put("folder", folder);
                item.put("kind", isAud ? "audio" : "video");
                item.put("durationSec", 0);
                item.put("resumeSec", 0);
                item.put("sizeBytes", sizeBytes);
                item.put("resolution", isAud ? (extUp + " Audio") : ("Device " + extUp));
                item.put("codec", extUp);
                item.put("dateAdded", df.format(new Date(dateSec * 1000L)));
                item.put("thumbnailUrl", "");
                item.put("sourceUrl", "/api/local-media/stream?type=file&id=" + id);
                if (!isEmpty(filePath)) item.put("filePath", filePath);
                item.put("isLocalUpload", true);
                item.put("isNew", false);
                item.put("isPrivate", false);
                JSONArray tracks = new JSONArray();
                tracks.put(isAud ? ("Stereo (" + extUp + ")") : ("Default (" + extUp + ")"));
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
        Uri baseUri;
        if ("audio".equalsIgnoreCase(type)) {
            baseUri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        } else if ("file".equalsIgnoreCase(type)) {
            baseUri = MediaStore.Files.getContentUri("external");
        } else {
            baseUri = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
        }
        Uri uri = ContentUris.withAppendedId(baseUri, id);
        ContentResolver cr = context.getContentResolver();
        String mimeType = cr.getType(uri);
        if (mimeType == null || mimeType.isEmpty()) {
            mimeType = "audio".equalsIgnoreCase(type) ? "audio/mpeg" : "application/octet-stream";
        }

        AssetFileDescriptor afd = null;
        long totalSize = -1L;
        InputStream raw = null;
        RandomAccessFile directRaf = null;

        String directPath = queryDataPathFromMediaStore(cr, uri);
        if (!isEmpty(directPath)) {
            try {
                File f = new File(directPath);
                if (f.exists() && f.canRead() && f.isFile()) {
                    directRaf = new RandomAccessFile(f, "r");
                    totalSize = directRaf.length();
                }
            } catch (Exception ignored) {
                if (directRaf != null) {
                    try { directRaf.close(); } catch (Exception ignored2) {}
                    directRaf = null;
                }
            }
        }

        if (directRaf == null) {
            try {
                afd = cr.openAssetFileDescriptor(uri, "r");
                if (afd != null) {
                    totalSize = afd.getLength();
                    raw = afd.createInputStream();
                }
            } catch (Exception ignored) {
                if (afd != null) {
                    try { afd.close(); } catch (Exception ignored2) {}
                    afd = null;
                }
            }
        }

        if (directRaf == null && raw == null) {
            throw new IOException("Media not found");
        }
        if (totalSize < 0) {
            totalSize = querySizeFromMediaStore(cr, uri);
        }
        if (mimeType == null || mimeType.trim().isEmpty() || "application/octet-stream".equalsIgnoreCase(mimeType.trim())) {
            String inferred = inferMediaMimeType(cr, uri, type);
            if (inferred != null && !inferred.isEmpty()) {
                mimeType = inferred;
            }
        }

        if (totalSize <= 0 || rangeHeader == null || !rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
            if (directRaf != null) {
                return new LocalMediaStream(new RandomAccessFileInputStream(directRaf, Math.max(0L, totalSize)), mimeType, totalSize, 0, Math.max(0, totalSize - 1), false);
            }
            return new LocalMediaStream(raw, mimeType, totalSize, 0, Math.max(0, totalSize - 1), false);
        }

        String spec = rangeHeader.substring("bytes=".length()).trim();
        int commaIdx = spec.indexOf(',');
        if (commaIdx >= 0) spec = spec.substring(0, commaIdx).trim();
        int dash = spec.indexOf('-');
        long start = 0;
        long end = totalSize - 1;
        if (dash >= 0) {
            String startStr = spec.substring(0, dash).trim();
            String endStr = spec.substring(dash + 1).trim();
            try {
                if (!startStr.isEmpty()) {
                    start = Math.max(0, Long.parseLong(startStr));
                    if (!endStr.isEmpty()) {
                        end = Math.min(totalSize - 1, Long.parseLong(endStr));
                    }
                } else if (!endStr.isEmpty()) {
                    long suffix = Math.max(0, Long.parseLong(endStr));
                    start = Math.max(0, totalSize - suffix);
                }
            } catch (NumberFormatException ignored) {
                start = 0;
                end = totalSize - 1;
            }
        }
        if (start < 0 || start > end || start >= totalSize) {
            start = 0;
            end = totalSize - 1;
        }
        long len = (end - start) + 1;
        if (directRaf != null) {
            directRaf.seek(start);
            return new LocalMediaStream(new RandomAccessFileInputStream(directRaf, len), mimeType, totalSize, start, end, true);
        }
        if (start > 0) {
            boolean positioned = false;
            if (raw instanceof FileInputStream) {
                try {
                    ((FileInputStream) raw).getChannel().position(start);
                    positioned = true;
                } catch (Exception ignored) {}
            }
            if (!positioned) {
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
        }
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

    private static String queryDataPathFromMediaStore(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[] { MediaStore.MediaColumns.DATA }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                return c.getString(0);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static String inferMediaMimeType(ContentResolver cr, Uri uri, String type) {
        String nameOrPath = null;
        try (Cursor c = cr.query(uri, new String[] { MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.DATA }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String dn = c.getString(0);
                String dp = c.getString(1);
                nameOrPath = !isEmpty(dn) ? dn : dp;
            }
        } catch (Exception ignored) {}
        if (!isEmpty(nameOrPath)) {
            String ext = extractExt(nameOrPath).toLowerCase(Locale.US);
            switch (ext) {
                case "mp4":
                case "m4v":
                    return "video/mp4";
                case "webm":
                    return "video/webm";
                case "mov":
                    return "video/quicktime";
                case "mkv":
                    return "video/x-matroska";
                case "avi":
                    return "video/x-msvideo";
                case "ts":
                case "m2ts":
                case "mts":
                    return "video/mp2t";
                case "flv":
                    return "video/x-flv";
                case "wmv":
                    return "video/x-ms-wmv";
                case "3gp":
                case "3g2":
                    return "video/3gpp";
                case "ogv":
                    return "video/ogg";
                case "mp3":
                    return "audio/mpeg";
                case "m4a":
                case "aac":
                    return "audio/mp4";
                case "flac":
                    return "audio/flac";
                case "wav":
                    return "audio/wav";
                case "ogg":
                case "oga":
                case "opus":
                    return "audio/ogg";
                default:
                    break;
            }
        }
        return "audio".equalsIgnoreCase(type) ? "audio/mpeg" : "video/mp4";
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

    private static final class RandomAccessFileInputStream extends InputStream {
        private final RandomAccessFile raf;
        private long remaining;

        RandomAccessFileInputStream(RandomAccessFile raf, long remaining) {
            this.raf = raf;
            this.remaining = remaining;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = raf.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int toRead = (int) Math.min(len, remaining);
            int n = raf.read(b, off, toRead);
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public void close() throws IOException {
            raf.close();
        }
    }
}
