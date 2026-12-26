package com.synhale.breathscape;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** Only official metadata can authorize an APK. No URLs or file paths are accepted from the WebView. */
final class UpdateSource {
    static final String RELEASES = "https://github.com/met-tk/Synhale/releases";
    private static final String API = "https://api.github.com/repos/met-tk/Synhale/releases/latest";
    private static final String MANIFEST = RELEASES + "/latest/download/Synhale-updates.json";
    private static final String[] SOURCES = {"", "https://hk.gh-proxy.org/", "https://ghproxy.icu/"};
    private static final int LIMIT = 512 * 1024 * 1024;
    private volatile HttpURLConnection active;
    private volatile boolean cancelled;

    static final class Release {
        final String version, notes, url, sha256;
        final long size;
        Release(String version, String notes, String url, String sha256, long size) {
            this.version = version;
            this.notes = notes;
            this.url = url;
            this.sha256 = sha256;
            this.size = size;
        }
    }

    void cancel() {
        cancelled = true;
        HttpURLConnection current = active;
        if (current != null) current.disconnect();
    }

    boolean isCancelled() { return cancelled; }

    private void checkCancelled() throws InterruptedIOException {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }

    private HttpURLConnection connect(String address, String mirror) throws IOException {
        URL url = new URL(mirror + address);
        for (int i = 0; i <= 5; i++) {
            checkCancelled();
            String host = url.getHost().toLowerCase(Locale.ROOT);
            boolean trusted = mirror.isEmpty()
                ? url.toString().equals(address) || host.equals("release-assets.githubusercontent.com")
                    || host.equals("objects.githubusercontent.com") || host.equals("github-releases.githubusercontent.com")
                    || (host.equals("github.com") && url.getPath().startsWith("/met-tk/Synhale/releases/download/"))
                : host.equals(new URL(mirror).getHost());
            if (!trusted || !"https".equals(url.getProtocol()) || url.getUserInfo() != null
                    || (url.getPort() != -1 && url.getPort() != 443)) throw new SecurityException();
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            active = connection;
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(address.endsWith(".apk") ? 45000 : 15000);
            connection.setUseCaches(false);
            connection.setRequestProperty("User-Agent", "Synhale-Updater");
            connection.setRequestProperty("Accept-Encoding", "identity");
            boolean keep = false;
            try {
                checkCancelled();
                int code = connection.getResponseCode();
                if (code == 200) {
                    keep = true;
                    return connection;
                }
                String location = connection.getHeaderField("Location");
                if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && location != null) {
                    url = new URL(url, location);
                } else if (code == 403 || code == 408 || code == 429 || code >= 500) {
                    throw new IOException("HTTP " + code);
                } else throw new SecurityException();
            } finally {
                if (!keep) connection.disconnect();
            }
        }
        throw new SecurityException();
    }

    private JSONObject metadata(String url) throws Exception {
        HttpURLConnection connection = connect(url, "");
        try (InputStream input = connection.getInputStream()) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = input.read(buffer)) != -1) {
                checkCancelled();
                if (bytes.size() + n > 2 * 1024 * 1024) throw new SecurityException();
                bytes.write(buffer, 0, n);
            }
            return new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
        } finally {
            connection.disconnect();
            active = null;
        }
    }

    static int compare(String left, String right) {
        String pattern = "(0|[1-9][0-9]*)(\\.(0|[1-9][0-9]*)){2}";
        if (!left.matches(pattern) || !right.matches(pattern)) throw new IllegalArgumentException();
        String[] a = left.split("\\."), b = right.split("\\.");
        int result = 0;
        for (int i = 0; i < 3; i++) {
            int difference = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (result == 0) result = difference;
        }
        return result;
    }

    Release latest(String current) throws Exception {
        JSONObject release;
        try { release = metadata(API); }
        catch (IOException unavailable) { release = metadata(MANIFEST); }
        String tag = release.getString("tag_name");
        if (!tag.startsWith("v") || !Boolean.FALSE.equals(release.get("draft"))
                || !Boolean.FALSE.equals(release.get("prerelease"))
                || !(RELEASES + "/tag/" + tag).equals(release.getString("html_url"))) throw new SecurityException();
        String version = tag.substring(1);
        if (compare(version, current) <= 0) return null;
        String name = "Synhale-" + version + "-release.apk";
        String url = RELEASES + "/download/" + tag + "/" + name;
        JSONArray assets = release.getJSONArray("assets");
        JSONObject match = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject candidate = assets.getJSONObject(i);
            if (!name.equals(candidate.optString("name"))) continue;
            if (match != null) throw new SecurityException();
            match = candidate;
        }
        if (match == null || !"uploaded".equals(match.optString("state"))
                || !url.equals(match.optString("browser_download_url"))) throw new SecurityException();
        long size = match.getLong("size");
        String digest = match.getString("digest").toLowerCase(Locale.ROOT);
        if (size <= 0 || size > LIMIT || !digest.matches("sha256:[a-f0-9]{64}")) throw new SecurityException();
        String notes = release.optString("body", "").split("(?m)^## (下载|验证|SHA-256)", 2)[0]
            .replaceAll("(?m)^#+\\s*", "").trim();
        return new Release(version, notes.substring(0, Math.min(notes.length(), 1200)), url, digest.substring(7), size);
    }

    void download(Release release, File file, IntConsumer progress) throws Exception {
        for (String source : SOURCES) {
            checkCancelled();
            HttpURLConnection connection;
            try { connection = connect(release.url, source); }
            catch (IOException unavailable) { continue; }
            try (InputStream input = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                long expected = connection.getContentLengthLong();
                if (expected >= 0 && expected != release.size) throw new SecurityException();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[65536];
                int n, previous = -1;
                long total = 0;
                while ((n = input.read(buffer)) != -1) {
                    checkCancelled();
                    total += n;
                    if (total > release.size) throw new SecurityException();
                    out.write(buffer, 0, n);
                    digest.update(buffer, 0, n);
                    int percent = (int) Math.min(99, total * 100 / release.size);
                    if (percent != previous) progress.accept(previous = percent);
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b & 255));
                if (total != release.size || !release.sha256.contentEquals(hex)) throw new SecurityException();
                return;
            } catch (java.net.SocketException | java.net.SocketTimeoutException unavailable) {
                checkCancelled();
            } finally {
                connection.disconnect();
                active = null;
            }
        }
        throw new IOException();
    }
}
