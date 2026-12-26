package com.synhale.breathscape;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "SynhaleUpdater")
public final class SynhaleUpdater extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile UpdateSource source = new UpdateSource();
    private volatile UpdateSource.Release release;
    private volatile JSObject state = new JSObject().put("mode", "android").put("status", "idle");
    private File downloaded;
    private boolean awaitingPermission;
    private volatile boolean destroyed;

    private JSObject emit(String status, int progress, String message) {
        JSObject next = new JSObject().put("mode", "android").put("status", status);
        if (release != null) next.put("latestVersion", release.version).put("notes", release.notes);
        if (progress >= 0) next.put("progress", progress);
        if (message != null) next.put("error", message);
        state = next;
        if (!destroyed) notifyListeners("state", next);
        return next;
    }

    private boolean in(String status) { return status.equals(state.getString("status")); }

    @PluginMethod public void getState(PluginCall call) { call.resolve(state); }

    @PluginMethod public void check(PluginCall call) {
        if (!in("idle") && !in("available") && !in("current") && !in("error")) {
            call.resolve(state);
            return;
        }
        release = null;
        source = new UpdateSource();
        emit("checking", -1, null);
        worker.execute(() -> {
            try {
                PackageInfo current = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                release = source.latest(current.versionName);
                call.resolve(emit(release == null ? "current" : "available", -1, null));
            } catch (Exception error) {
                call.resolve(emit("error", -1, error instanceof IOException
                    ? "无法连接更新服务器，请检查网络后重试。" : "版本信息无效，请查看发布页。"));
            }
        });
    }

    @PluginMethod public void download(PluginCall call) {
        if (!in("available") || release == null) { call.resolve(state); return; }
        UpdateSource operation = new UpdateSource();
        source = operation;
        emit("downloading", 0, null);
        worker.execute(() -> {
            File file = null;
            try {
                File folder = new File(getContext().getCacheDir(), "updates");
                if (!folder.mkdirs() && !folder.isDirectory()) throw new IOException();
                File[] stale = folder.listFiles((dir, name) -> name.matches("synhale-[0-9]+\\.apk"));
                if (stale != null) for (File old : stale) {
                    if (old.isFile() && System.currentTimeMillis() - old.lastModified() > 3600000) old.delete();
                }
                file = File.createTempFile("synhale-", ".apk", folder);
                operation.download(release, file, percent -> emit("downloading", percent, null));
                verifyPackage(file);
                if (operation.isCancelled()) throw new IOException();
                downloaded = file;
                call.resolve(emit("ready", 100, null));
            } catch (Exception error) {
                if (file != null) file.delete();
                if (operation.isCancelled()) call.resolve(emit("available", -1, null));
                else call.resolve(emit("error", -1, error instanceof IOException
                    ? "下载失败，请检查网络及存储空间。" : "安装包校验失败，已停止安装。"));
            }
        });
    }

    @PluginMethod public void cancel(PluginCall call) {
        if (in("downloading")) source.cancel();
        call.resolve(state);
    }

    @SuppressWarnings("deprecation")
    private void verifyPackage(File file) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo installed = pm.getPackageInfo(getContext().getPackageName(), flags);
        PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (apk == null || !installed.packageName.equals(apk.packageName)
                || !release.version.equals(apk.versionName) || file.length() != release.size
                || PackageInfoCompat.getLongVersionCode(apk) <= PackageInfoCompat.getLongVersionCode(installed)) {
            throw new SecurityException();
        }
        Signature[] local = Build.VERSION.SDK_INT >= 28 ? installed.signingInfo.getApkContentsSigners() : installed.signatures;
        Signature[] remote = Build.VERSION.SDK_INT >= 28 ? apk.signingInfo.getApkContentsSigners() : apk.signatures;
        if (local == null || local.length == 0 || !Arrays.equals(local, remote)) throw new SecurityException();
    }

    @PluginMethod public void install(PluginCall call) {
        if (!in("ready") || downloaded == null) { call.resolve(state); return; }
        emit("installing", 100, null);
        worker.execute(() -> {
            try {
                verifyPackage(downloaded);
                getActivity().runOnUiThread(() -> {
                    try {
                        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
                            awaitingPermission = true;
                            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getContext().getPackageName())));
                        } else {
                            launchInstaller();
                        }
                        call.resolve(state);
                    } catch (RuntimeException failure) {
                        awaitingPermission = false;
                        call.resolve(emit("ready", 100, "无法打开系统安装界面，请查看发布页。"));
                    }
                });
            } catch (Exception failure) {
                call.resolve(emit("error", -1, "安装包已失效，请重新检查更新。"));
            }
        });
    }

    private void launchInstaller() {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", downloaded);
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(intent);
        emit("ready", 100, null);
    }

    @Override protected void handleOnResume() {
        if (!awaitingPermission) return;
        awaitingPermission = false;
        if (Build.VERSION.SDK_INT >= 26 && getContext().getPackageManager().canRequestPackageInstalls()) {
            try { launchInstaller(); }
            catch (RuntimeException failure) { emit("ready", 100, "无法打开系统安装界面。"); }
        } else emit("ready", 100, "需要允许安装应用，点击重试。");
    }

    @PluginMethod public void openRelease(PluginCall call) {
        String path = release == null ? "/latest" : "/tag/v" + release.version;
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(UpdateSource.RELEASES + path)));
            call.resolve(state);
        } catch (RuntimeException failure) { call.reject("无法打开发布页"); }
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        source.cancel();
        worker.shutdownNow();
    }
}
