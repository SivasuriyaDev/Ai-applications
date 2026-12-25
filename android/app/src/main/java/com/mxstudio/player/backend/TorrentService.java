package com.mxstudio.player.backend;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;
import org.libtorrent4j.FileStorage;
import org.libtorrent4j.Priority;
import org.libtorrent4j.SessionManager;
import org.libtorrent4j.SettingsPack;
import org.libtorrent4j.Sha1Hash;
import org.libtorrent4j.TorrentFlags;
import org.libtorrent4j.TorrentHandle;
import org.libtorrent4j.TorrentInfo;
import org.libtorrent4j.TorrentStatus;

public final class TorrentService {

    private static final String[] PUBLIC_TRACKERS = new String[] {
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://open.stealth.si:80/announce",
        "udp://tracker.torrent.eu.org:451/announce",
        "udp://exodus.desync.com:6969/announce",
        "udp://open.demonii.com:1337/announce",
        "udp://tracker.openbittorrent.com:80/announce",
        "udp://tracker.tiny-vps.com:6969/announce",
        "udp://tracker.moeking.me:6969/announce",
        "udp://explodie.org:6969/announce",
        "udp://tracker1.bt.moack.co.kr:80/announce",
        "udp://tracker.theoks.net:6969/announce",
        "udp://tracker.dump.cl:6969/announce",
        "udp://tracker.dler.org:6969/announce",
        "udp://p4p.arenabg.com:1337/announce",
        "https://tracker.tamersunion.org:443/announce",
        "https://tracker.gbitt.info:443/announce",
        "http://tracker.openbittorrent.com:80/announce"
    };

    private static final Object SESSION_LOCK = new Object();
    private static SessionManager sessionManager;
    private static File cacheRootDir;
    private static final ExecutorService PREWARM_POOL = Executors.newCachedThreadPool();

    public static final class ActiveTorrentEntry {
        public final String infoHash;
        public final TorrentInfo torrentInfo;
        public final TorrentHandle handle;
        public final File saveDir;
        public int selectedFileIdx;
        public String fileName;
        public long fileLength;
        public String relativeFilePath;
        public volatile long lastTouchedAt;

        ActiveTorrentEntry(
            String infoHash,
            TorrentInfo torrentInfo,
            TorrentHandle handle,
            File saveDir,
            int selectedFileIdx,
            String fileName,
            long fileLength,
            String relativeFilePath
        ) {
            this.infoHash = infoHash;
            this.torrentInfo = torrentInfo;
            this.handle = handle;
            this.saveDir = saveDir;
            this.selectedFileIdx = selectedFileIdx;
            this.fileName = fileName;
            this.fileLength = fileLength;
            this.relativeFilePath = relativeFilePath;
            this.lastTouchedAt = System.currentTimeMillis();
        }
    }

    private static final ConcurrentHashMap<String, ActiveTorrentEntry> ACTIVE = new ConcurrentHashMap<>();

    private TorrentService() {}

    private static void ensureSessionStarted(Context context) {
        synchronized (SESSION_LOCK) {
            if (cacheRootDir == null) {
                cacheRootDir = new File(context.getCacheDir(), "mx_torrents");
                if (!cacheRootDir.exists()) cacheRootDir.mkdirs();
                pruneOldDirsLocked(cacheRootDir);
            }
            if (sessionManager == null) {
                sessionManager = new SessionManager(false);
                sessionManager.start();
                try {
                    SettingsPack sp = new SettingsPack();
                    sp.uploadRateLimit(90 * 1024);
                    sp.connectionsLimit(200);
                    sp.activeDownloads(3);
                    sp.activeLimit(6);
                    sessionManager.applySettings(sp);
                } catch (Exception ignored) {}
                if (!sessionManager.isDhtRunning()) {
                    try { sessionManager.startDht(); } catch (Exception ignored) {}
                }
            }
        }
    }

    private static void pruneOldDirsLocked(File root) {
        try {
            File[] children = root.listFiles();
            if (children == null || children.length <= 3) return;
            Arrays.sort(children, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            int toDelete = children.length - 3;
            for (int i = 0; i < toDelete; i++) {
                deleteRecursive(children[i]);
            }
        } catch (Exception ignored) {}
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] list = f.listFiles();
        if (list != null) {
            for (File child : list) deleteRecursive(child);
        }
        f.delete();
    }

    public static void prewarmAsync(Context context, String rawHash, Integer fileIdx, String dn, String trackersCsv) {
        String hex = normalizeInfoHashHex(rawHash);
        if (hex == null) return;
        PREWARM_POOL.execute(() -> {
            try {
                getOrStartEntry(context, hex, fileIdx, dn, trackersCsv);
            } catch (Exception ignored) {}
        });
    }

    public static JSONObject prepare(Context context, String rawHash, Integer requestedFileIdx, String dn, String trackersCsv) {
        JSONObject out = new JSONObject();
        try {
            String hex = normalizeInfoHashHex(rawHash);
            if (hex == null) {
                out.put("ready", false);
                out.put("error", "Invalid torrent infoHash.");
                return out;
            }
            ActiveTorrentEntry entry = getOrStartEntry(context, hex, requestedFileIdx, dn, trackersCsv);
            TorrentStatus st = entry.handle != null && entry.handle.isValid() ? entry.handle.status() : null;
            int peers = st != null ? Math.max(0, st.numPeers()) : 0;
            int dlRate = st != null ? Math.max(0, st.downloadPayloadRate()) : 0;

            String q = "?fileIdx=" + entry.selectedFileIdx;
            String playUrl = "/api/movies/torrent-stream/" + entry.infoHash + q;

            JSONArray tracks = inferAudioTracksFromFilename(entry.fileName);

            out.put("ready", true);
            out.put("infoHash", entry.infoHash);
            out.put("fileIdx", entry.selectedFileIdx);
            out.put("fileName", entry.fileName);
            out.put("fileLength", entry.fileLength);
            out.put("peers", peers);
            out.put("downloadSpeedBytesPerSec", dlRate);
            out.put("downloadSpeedKb", Math.round(dlRate / 1024.0f));
            out.put("playUrl", playUrl);
            out.put("directRangeUrl", playUrl);
            out.put("remuxUrl", playUrl);
            out.put("audioTracks", tracks);
            out.put("defaultAudioIdx", 0);
            return out;
        } catch (Exception e) {
            try {
                out.put("ready", false);
                out.put("error", e.getMessage() != null ? e.getMessage() : "Unable to connect to torrent peers.");
            } catch (Exception ignored) {}
            return out;
        }
    }

    public static JSONObject getStatus(String rawHash) {
        JSONObject out = new JSONObject();
        try {
            String hex = normalizeInfoHashHex(rawHash);
            ActiveTorrentEntry entry = hex != null ? ACTIVE.get(hex) : null;
            if (entry == null || entry.handle == null || !entry.handle.isValid()) {
                out.put("active", false);
                out.put("ready", false);
                out.put("infoHash", hex != null ? hex : rawHash);
                out.put("peers", 0);
                out.put("downloadSpeedBytesPerSec", 0);
                out.put("uploadSpeedBytesPerSec", 0);
                out.put("downloadedBytes", 0);
                out.put("totalBytes", 0);
                out.put("progressPercent", 0);
                return out;
            }
            entry.lastTouchedAt = System.currentTimeMillis();
            TorrentStatus st = entry.handle.status();
            long total = Math.max(0L, entry.fileLength);
            long[] fp = entry.handle.fileProgress();
            long dlBytes = (fp != null && entry.selectedFileIdx >= 0 && entry.selectedFileIdx < fp.length)
                ? fp[entry.selectedFileIdx]
                : st.totalWantedDone();
            int pct = total > 0 ? Math.min(100, (int) Math.round((dlBytes * 100.0) / total)) : 0;

            out.put("active", true);
            out.put("ready", true);
            out.put("infoHash", entry.infoHash);
            out.put("peers", Math.max(0, st.numPeers()));
            out.put("downloadSpeedBytesPerSec", Math.max(0, st.downloadPayloadRate()));
            out.put("uploadSpeedBytesPerSec", Math.max(0, st.uploadPayloadRate()));
            out.put("downloadedBytes", Math.max(0L, dlBytes));
            out.put("totalBytes", total);
            out.put("progressPercent", pct);
            return out;
        } catch (Exception e) {
            return out;
        }
    }

    public static JSONObject getTracks(String rawHash) {
        JSONObject out = new JSONObject();
        try {
            String hex = normalizeInfoHashHex(rawHash);
            ActiveTorrentEntry entry = hex != null ? ACTIVE.get(hex) : null;
            out.put("tracks", entry != null ? inferAudioTracksFromFilename(entry.fileName) : new JSONArray());
        } catch (Exception ignored) {}
        return out;
    }

    public static final class TorrentRangeStream {
        public final InputStream stream;
        public final String mimeType;
        public final long totalSize;
        public final long rangeStart;
        public final long rangeEnd;
        public final boolean isPartial;

        TorrentRangeStream(InputStream stream, String mimeType, long totalSize, long rangeStart, long rangeEnd, boolean isPartial) {
            this.stream = stream;
            this.mimeType = mimeType;
            this.totalSize = totalSize;
            this.rangeStart = rangeStart;
            this.rangeEnd = rangeEnd;
            this.isPartial = isPartial;
        }
    }

    public static TorrentRangeStream openStream(Context context, String rawHash, Integer requestedFileIdx, String rangeHeader) throws IOException {
        try {
            String hex = normalizeInfoHashHex(rawHash);
            if (hex == null) throw new IOException("Invalid torrent hash");
            ActiveTorrentEntry entry = getOrStartEntry(context, hex, requestedFileIdx, null, null);
            if (requestedFileIdx != null && requestedFileIdx >= 0 && requestedFileIdx != entry.selectedFileIdx) {
                selectFileOnEntry(entry, requestedFileIdx);
            }
            entry.lastTouchedAt = System.currentTimeMillis();

            long total = entry.fileLength;
            long start = 0L;
            long end = Math.max(0L, total - 1L);
            boolean partial = false;

            if (total > 0 && rangeHeader != null && rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
                String spec = rangeHeader.substring("bytes=".length()).trim();
                int commaIdx = spec.indexOf(',');
                if (commaIdx >= 0) spec = spec.substring(0, commaIdx).trim();
                int dash = spec.indexOf('-');
                if (dash >= 0) {
                    String sPart = spec.substring(0, dash).trim();
                    String ePart = spec.substring(dash + 1).trim();
                    try {
                        if (!sPart.isEmpty()) {
                            start = Long.parseLong(sPart);
                            if (!ePart.isEmpty()) end = Math.min(total - 1L, Long.parseLong(ePart));
                        } else if (!ePart.isEmpty()) {
                            long suffix = Long.parseLong(ePart);
                            start = Math.max(0L, total - suffix);
                        }
                        partial = true;
                    } catch (NumberFormatException ignored) {
                        start = 0L;
                        end = Math.max(0L, total - 1L);
                        partial = false;
                    }
                }
            }
            if (start < 0 || start > end || (total > 0 && start >= total)) {
                start = 0L;
                end = Math.max(0L, total - 1L);
            }

            File targetFile = new File(entry.saveDir, entry.relativeFilePath);
            TorrentInputStream tis = new TorrentInputStream(entry, targetFile, start, end);
            String mime = guessVideoMime(entry.fileName);
            return new TorrentRangeStream(tis, mime, total, start, end, partial);
        } catch (IOException ioe) {
            throw ioe;
        } catch (Exception e) {
            throw new IOException(e.getMessage() != null ? e.getMessage() : "Torrent stream error", e);
        }
    }

    private static ActiveTorrentEntry getOrStartEntry(
        Context context,
        String hex,
        Integer requestedFileIdx,
        String dn,
        String trackersCsv
    ) throws Exception {
        ensureSessionStarted(context);
        ActiveTorrentEntry existing = ACTIVE.get(hex);
        if (existing != null && existing.handle != null && existing.handle.isValid()) {
            existing.lastTouchedAt = System.currentTimeMillis();
            if (requestedFileIdx != null && requestedFileIdx >= 0 && requestedFileIdx != existing.selectedFileIdx) {
                selectFileOnEntry(existing, requestedFileIdx);
            }
            return existing;
        }

        // Evict stale active torrents if more than 2 open so RAM & connections stay light on mobile
        if (ACTIVE.size() >= 2) {
            evictOldestActive();
        }

        String magnet = buildMagnetUri(hex, dn, trackersCsv);
        File metaDir = new File(cacheRootDir, "meta_" + hex);
        if (!metaDir.exists()) metaDir.mkdirs();

        byte[] torrentBytes = sessionManager.fetchMagnet(magnet, 22, metaDir);
        if (torrentBytes == null || torrentBytes.length == 0) {
            throw new IOException("No active torrent peers responded yet. Try another stream source.");
        }

        TorrentInfo ti = new TorrentInfo(torrentBytes);
        File saveDir = new File(cacheRootDir, hex);
        if (!saveDir.exists()) saveDir.mkdirs();

        int chosenIdx = pickVideoFileIndex(ti.files(), requestedFileIdx);
        Priority[] prios = buildFilePriorities(ti.files().numFiles(), chosenIdx);

        sessionManager.download(ti, saveDir, null, prios, null, TorrentFlags.SEQUENTIAL_DOWNLOAD);
        TorrentHandle th = sessionManager.find(ti.infoHash());
        if (th == null || !th.isValid()) {
            throw new IOException("Failed to initialize torrent download handle.");
        }
        th.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD);
        th.prioritizeFiles(prios);
        th.resume();

        FileStorage fs = ti.files();
        ActiveTorrentEntry entry = new ActiveTorrentEntry(
            hex,
            ti,
            th,
            saveDir,
            chosenIdx,
            fs.fileName(chosenIdx),
            fs.fileSize(chosenIdx),
            fs.filePath(chosenIdx)
        );
        prioritizeHeadAndTail(entry);
        ACTIVE.put(hex, entry);
        return entry;
    }

    private static void evictOldestActive() {
        ActiveTorrentEntry oldest = null;
        for (ActiveTorrentEntry e : ACTIVE.values()) {
            if (oldest == null || e.lastTouchedAt < oldest.lastTouchedAt) {
                oldest = e;
            }
        }
        if (oldest != null) {
            ACTIVE.remove(oldest.infoHash);
            try {
                if (sessionManager != null && oldest.handle != null && oldest.handle.isValid()) {
                    sessionManager.remove(oldest.handle);
                }
            } catch (Exception ignored) {}
        }
    }

    private static void selectFileOnEntry(ActiveTorrentEntry entry, int fileIdx) {
        FileStorage fs = entry.torrentInfo.files();
        int chosen = pickVideoFileIndex(fs, fileIdx);
        entry.selectedFileIdx = chosen;
        entry.fileName = fs.fileName(chosen);
        entry.fileLength = fs.fileSize(chosen);
        entry.relativeFilePath = fs.filePath(chosen);
        if (entry.handle != null && entry.handle.isValid()) {
            entry.handle.prioritizeFiles(buildFilePriorities(fs.numFiles(), chosen));
            prioritizeHeadAndTail(entry);
        }
    }

    private static Priority[] buildFilePriorities(int numFiles, int targetIdx) {
        Priority[] p = new Priority[Math.max(1, numFiles)];
        for (int i = 0; i < p.length; i++) {
            p[i] = (i == targetIdx) ? Priority.TOP_PRIORITY : Priority.IGNORE;
        }
        return p;
    }

    private static int pickVideoFileIndex(FileStorage fs, Integer requestedIdx) {
        int n = fs.numFiles();
        if (n <= 0) return 0;
        if (requestedIdx != null && requestedIdx >= 0 && requestedIdx < n) {
            return requestedIdx;
        }
        int bestIdx = 0;
        long bestVideoSize = -1L;
        int largestOverallIdx = 0;
        long largestOverall = -1L;
        for (int i = 0; i < n; i++) {
            long sz = fs.fileSize(i);
            String name = fs.fileName(i).toLowerCase(Locale.US);
            if (sz > largestOverall) {
                largestOverall = sz;
                largestOverallIdx = i;
            }
            if ((name.endsWith(".mkv") || name.endsWith(".mp4") || name.endsWith(".avi")
                || name.endsWith(".webm") || name.endsWith(".ts") || name.endsWith(".m4v")
                || name.endsWith(".mov") || name.endsWith(".flv")) && sz > bestVideoSize) {
                bestVideoSize = sz;
                bestIdx = i;
            }
        }
        return bestVideoSize > 0 ? bestIdx : largestOverallIdx;
    }

    private static void prioritizeHeadAndTail(ActiveTorrentEntry entry) {
        try {
            FileStorage fs = entry.torrentInfo.files();
            long offset = fs.fileOffset(entry.selectedFileIdx);
            long len = entry.fileLength;
            int pieceLen = Math.max(16 * 1024, entry.torrentInfo.pieceLength());
            int totalPieces = entry.torrentInfo.numPieces();
            int firstPiece = (int) (offset / pieceLen);
            int lastPiece = (int) ((offset + Math.max(0L, len - 1L)) / pieceLen);

            int headEnd = Math.min(lastPiece, firstPiece + 10);
            for (int p = firstPiece; p <= headEnd && p < totalPieces; p++) {
                entry.handle.setPieceDeadline(p, 50 + (p - firstPiece) * 35);
            }
            int tailStart = Math.max(firstPiece, lastPiece - 2);
            for (int p = tailStart; p <= lastPiece && p < totalPieces; p++) {
                entry.handle.setPieceDeadline(p, 80 + (p - tailStart) * 40);
            }
        } catch (Exception ignored) {}
    }

    private static final class TorrentInputStream extends InputStream {
        private final ActiveTorrentEntry entry;
        private final File targetFile;
        private RandomAccessFile raf;
        private long pos;
        private final long end;
        private final long fileOffset;
        private final int pieceLen;
        private final int totalPieces;
        private int lastPrefetchedPiece = -1;

        TorrentInputStream(ActiveTorrentEntry entry, File targetFile, long start, long end) {
            this.entry = entry;
            this.targetFile = targetFile;
            this.pos = start;
            this.end = end;
            FileStorage fs = entry.torrentInfo.files();
            this.fileOffset = fs.fileOffset(entry.selectedFileIdx);
            this.pieceLen = Math.max(16 * 1024, entry.torrentInfo.pieceLength());
            this.totalPieces = entry.torrentInfo.numPieces();
        }

        private void ensurePieceReady(long bytePos) throws IOException {
            int piece = (int) ((fileOffset + bytePos) / pieceLen);
            if (piece < 0 || piece >= totalPieces) return;

            if (piece != lastPrefetchedPiece) {
                lastPrefetchedPiece = piece;
                int lookAheadEnd = Math.min(totalPieces - 1, piece + 28);
                for (int p = piece; p <= lookAheadEnd; p++) {
                    if (!entry.handle.havePiece(p)) {
                        entry.handle.setPieceDeadline(p, 40 + (p - piece) * 35);
                    }
                }
            }

            long deadline = System.currentTimeMillis() + 35_000L;
            boolean extendedForActivePeers = false;
            while (!entry.handle.havePiece(piece)) {
                long now = System.currentTimeMillis();
                if (now > deadline) {
                    if (!extendedForActivePeers) {
                        try {
                            TorrentStatus st = entry.handle.status();
                            if (st != null && st.numPeers() > 0) {
                                extendedForActivePeers = true;
                                deadline = now + 20_000L;
                                continue;
                            }
                        } catch (Exception ignored) {}
                    }
                    throw new IOException("Timed out waiting for torrent piece " + piece);
                }
                entry.handle.setPieceDeadline(piece, 0);
                try { Thread.sleep(75); } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new IOException("Interrupted", ie);
                }
            }

            if (raf == null) {
                long waitFileDeadline = System.currentTimeMillis() + 5_000L;
                while (!targetFile.exists() && System.currentTimeMillis() < waitFileDeadline) {
                    try { Thread.sleep(50); } catch (InterruptedException ie) { break; }
                }
                raf = new RandomAccessFile(targetFile, "r");
            }
        }

        @Override
        public int read() throws IOException {
            byte[] single = new byte[1];
            int n = read(single, 0, 1);
            return n == 1 ? (single[0] & 0xFF) : -1;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (pos > end || len <= 0) return -1;
            long remaining = (end - pos) + 1L;
            int toRead = (int) Math.min(len, remaining);
            int piece = (int) ((fileOffset + pos) / pieceLen);
            long pieceEndFileOffset = ((long) (piece + 1) * pieceLen) - fileOffset;
            if (pieceEndFileOffset > pos) {
                toRead = (int) Math.min(toRead, pieceEndFileOffset - pos);
            }
            ensurePieceReady(pos);
            raf.seek(pos);
            int n = raf.read(b, off, toRead);
            if (n > 0) {
                pos += n;
                entry.lastTouchedAt = System.currentTimeMillis();
            }
            return n;
        }

        @Override
        public void close() throws IOException {
            if (raf != null) {
                raf.close();
                raf = null;
            }
        }
    }

    private static JSONArray inferAudioTracksFromFilename(String name) {
        JSONArray arr = new JSONArray();
        String lower = (name != null ? name : "").toLowerCase(Locale.US);
        List<String> langs = new ArrayList<>();
        if (lower.contains("tam") || lower.contains("tamil")) langs.add("Tamil");
        if (lower.contains("tel") || lower.contains("telugu")) langs.add("Telugu");
        if (lower.contains("hin") || lower.contains("hindi")) langs.add("Hindi");
        if (lower.contains("mal") || lower.contains("malayalam")) langs.add("Malayalam");
        if (lower.contains("kan") || lower.contains("kannada")) langs.add("Kannada");
        if (lower.contains("eng") || lower.contains("english")) langs.add("English");
        if (langs.isEmpty()) langs.add("Tamil / Default");
        for (int i = 0; i < langs.size(); i++) {
            try {
                JSONObject t = new JSONObject();
                t.put("audioOrder", i);
                t.put("language", langs.get(i));
                t.put("label", langs.get(i));
                arr.put(t);
            } catch (Exception ignored) {}
        }
        return arr;
    }

    private static String buildMagnetUri(String hex, String dn, String trackersCsv) {
        StringBuilder sb = new StringBuilder();
        sb.append("magnet:?xt=urn:btih:").append(hex);
        if (dn != null && !dn.trim().isEmpty()) {
            sb.append("&dn=").append(encode(dn.trim()));
        }
        Set<String> seen = new LinkedHashSet<>();
        if (trackersCsv != null && !trackersCsv.trim().isEmpty()) {
            for (String tr : trackersCsv.split(",")) {
                String c = tr.trim();
                if (!c.isEmpty() && seen.add(c.toLowerCase(Locale.US))) {
                    sb.append("&tr=").append(encode(c));
                }
            }
        }
        for (String tr : PUBLIC_TRACKERS) {
            if (seen.add(tr.toLowerCase(Locale.US))) {
                sb.append("&tr=").append(encode(tr));
            }
        }
        return sb.toString();
    }

    private static String encode(String s) {
        try { return URLEncoder.encode(s, "UTF-8"); } catch (Exception e) { return s; }
    }

    private static String guessVideoMime(String name) {
        String lower = (name != null ? name : "").toLowerCase(Locale.US);
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".avi")) return "video/x-msvideo";
        if (lower.endsWith(".ts") || lower.endsWith(".m2ts")) return "video/mp2t";
        return "video/mp4";
    }

    public static String normalizeInfoHashHex(String raw) {
        if (raw == null) return null;
        String t = raw.trim().toLowerCase(Locale.US);
        if (t.matches("^[a-f0-9]{40}$")) return t;
        if (t.matches("^[a-z2-7]{32}$")) {
            // Base32 decode to 20 bytes hex
            final String alpha = "abcdefghijklmnopqrstuvwxyz234567";
            int buffer = 0, bitsLeft = 0;
            StringBuilder hex = new StringBuilder(40);
            for (int i = 0; i < t.length(); i++) {
                int val = alpha.indexOf(t.charAt(i));
                if (val < 0) return null;
                buffer = (buffer << 5) | val;
                bitsLeft += 5;
                if (bitsLeft >= 8) {
                    int b = (buffer >> (bitsLeft - 8)) & 0xFF;
                    bitsLeft -= 8;
                    hex.append(String.format(Locale.US, "%02x", b));
                }
            }
            return hex.length() == 40 ? hex.toString() : null;
        }
        return null;
    }
}
