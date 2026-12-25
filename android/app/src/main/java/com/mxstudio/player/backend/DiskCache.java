package com.mxstudio.player.backend;

import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class DiskCache {

    private static final String CACHE_DIR = "mx_cache";

    private DiskCache() {}

    private static File resolveCacheFile(Context context, String name) {
        File dir = new File(context.getFilesDir(), CACHE_DIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
        return new File(dir, safe);
    }

    public static String readCacheText(Context context, String filename) {
        if (context == null || filename == null) return null;
        File file = resolveCacheFile(context, filename);
        if (!file.exists() || !file.isFile()) return null;
        try (FileInputStream fis = new FileInputStream(file)) {
            return readAllUtf8(fis);
        } catch (IOException ignored) {
            return null;
        }
    }

    public static void writeCacheText(Context context, String filename, String content) {
        if (context == null || filename == null || content == null) return;
        File file = resolveCacheFile(context, filename);
        File tmp = new File(file.getParentFile(), file.getName() + ".tmp");
        try (FileOutputStream fos = new FileOutputStream(tmp)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.getFD().sync();
            if (!tmp.renameTo(file)) {
                try (FileOutputStream direct = new FileOutputStream(file)) {
                    direct.write(content.getBytes(StandardCharsets.UTF_8));
                }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (IOException ignored) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public static String readSeedText(Context context, String assetFileName) {
        if (context == null || assetFileName == null) return null;
        try (InputStream is = context.getAssets().open("seed/" + assetFileName)) {
            return readAllUtf8(is);
        } catch (IOException ignored) {
            return null;
        }
    }

    public static String readCacheOrSeed(Context context, String cacheName, String seedName) {
        String cached = readCacheText(context, cacheName);
        if (cached != null && !cached.trim().isEmpty()) {
            return cached;
        }
        return readSeedText(context, seedName);
    }

    private static String readAllUtf8(InputStream is) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16_384];
        int n;
        while ((n = is.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }
}
