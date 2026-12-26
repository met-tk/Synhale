'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { RELEASES, MIRRORS, NetworkError, UpdateError, request, checkLatest } = require('./update-source.cjs');

function detectMode(packaged) {
  if (!packaged || process.platform !== 'win32') return 'dev';
  const launcher = process.env.PORTABLE_EXECUTABLE_FILE;
  if (launcher && path.isAbsolute(launcher) && /\.exe$/i.test(launcher) &&
      path.dirname(launcher) === process.env.PORTABLE_EXECUTABLE_DIR) return 'portable';
  return fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Synhale.exe')) ? 'installed' : 'dev';
}

async function downloadFile(fetcher, asset, target, signal, progress, mirror) {
  const timeout = new AbortController();
  const combined = AbortSignal.any([signal, timeout.signal]);
  let timer;
  function resetTimer() {
    clearTimeout(timer);
    timer = setTimeout(() => timeout.abort(), 45000);
  }
  resetTimer();
  try {
    const response = await request(fetcher, asset.url, combined, mirror);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== asset.size) {
      await response.body.cancel();
      throw new UpdateError('更新包大小不符。');
    }
    const hash = createHash('sha256');
    let received = 0;
    let lastProgress = -1;
    const verify = new Transform({
      transform(chunk, _encoding, done) {
        resetTimer();
        received += chunk.length;
        if (received > asset.size) return done(new UpdateError('更新包超出预期大小。'));
        hash.update(chunk);
        const percent = Math.min(99, Math.floor(received * 100 / asset.size));
        if (percent !== lastProgress) {
          lastProgress = percent;
          progress(percent);
        }
        done(null, chunk);
      },
    });
    await pipeline(response.body, verify, fs.createWriteStream(target, { flags: 'wx' }), { signal: combined });
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) {
      throw new UpdateError('更新包校验失败，已停止安装。');
    }
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.signal.aborted || error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.cause?.code === 'UND_ERR_SOCKET') {
      throw new NetworkError('下载中断，请检查网络后重试。');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// The independent helper must survive both the client and the portable launcher exiting.
// A hidden detached powershell.exe can exit successfully without running the command.
const START_WORKER = [
  "$ErrorActionPreference = 'Stop'",
  "$argsLine = '-NoLogo -NoProfile -NonInteractive -EncodedCommand ' + $env:SYNHALE_WORKER",
  "$worker = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $argsLine -WindowStyle Hidden -PassThru",
  'for ($i = 0; $i -lt 600; $i++) {',
  '  if ($worker.HasExited) { exit 1 }',
  '  if ([IO.File]::Exists($env:SYNHALE_READY)) { exit 0 }',
  '  Start-Sleep -Milliseconds 100',
  '}',
  'exit 2',
].join('\n');

async function launchWorker(file, asset, mode) {
  const script = fs.readFileSync(path.join(__dirname, 'apply-update.ps1'), 'utf8');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
    'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const ready = file + '.ready';
  const failure = new UpdateError('更新助手未能启动，请重试或从发布页下载。');
  await new Promise((resolve, reject) => {
    const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive',
      '-EncodedCommand', Buffer.from(START_WORKER, 'utf16le').toString('base64')], {
      cwd: path.dirname(file), windowsHide: true, stdio: 'ignore', timeout: 70000,
      env: { ...process.env, SYNHALE_PACKAGE: file, SYNHALE_DIGEST: asset.sha256,
        SYNHALE_WORKER: Buffer.from(script, 'utf16le').toString('base64'), SYNHALE_READY: ready,
        SYNHALE_PID: String(process.pid), SYNHALE_PARENT: String(process.ppid),
        SYNHALE_TARGET: mode === 'portable' ? process.env.PORTABLE_EXECUTABLE_FILE : process.execPath,
        SYNHALE_MODE: mode },
    });
    child.once('error', () => reject(failure));
    child.once('exit', code => code === 0 ? resolve() : reject(failure));
  });
  const pid = Number(await fsp.readFile(ready, 'utf8').catch(() => ''));
  if (!Number.isSafeInteger(pid) || pid <= 0) throw failure;
  try { process.kill(pid, 0); } catch { throw failure; }
  await fsp.rename(ready, file + '.apply');
}

function createUpdater({ version, mode, dataDir, onChange, openExternal, quit,
  fetcher = globalThis.fetch, handoff = launchWorker }) {
  const directory = path.join(dataDir, 'updates');
  let state = { mode, status: 'idle' };
  const failureMarker = path.join(directory, 'failed');
  try {
    if (!fs.lstatSync(directory).isSymbolicLink() && fs.lstatSync(failureMarker).isFile()) {
      state = { mode, status: 'error', error: '上次安装未完成，请重试或从发布页下载。' };
      fs.unlinkSync(failureMarker);
    }
  } catch { /* A missing or inaccessible update cache must not block startup. */ }
  let asset;
  let file;
  let controller;
  function emit(status, extra = {}) {
    state = { mode, status, ...(asset && { latestVersion: asset.version, notes: asset.notes }), ...extra };
    onChange(state);
    return state;
  }
  function failure(error) {
    return emit('error', { error: error instanceof UpdateError || error instanceof NetworkError
      ? error.message : '更新失败，请检查网络或磁盘空间后重试。' });
  }

  async function prepareDirectory() {
    await fsp.mkdir(directory, { recursive: true });
    if ((await fsp.lstat(directory)).isSymbolicLink()) throw new UpdateError('更新缓存路径无效。');
    // Only remove our own abandoned downloads. Never recursively remove user directories.
    for (const entry of await fsp.readdir(directory, { withFileTypes: true })) {
      if (entry.isFile() && /^synhale-[0-9a-f-]{36}\.(part|exe)$/.test(entry.name)) {
        await fsp.unlink(path.join(directory, entry.name)).catch(() => {});
      }
    }
  }
  async function check() {
    if (!['idle', 'current', 'available', 'error'].includes(state.status)) return state;
    asset = null;
    emit('checking');
    try {
      asset = await checkLatest(fetcher, version, mode);
      return emit(asset ? 'available' : 'current');
    } catch (error) {
      return failure(error);
    }
  }
  async function download() {
    if (mode === 'dev' || !asset || state.status !== 'available') return state;
    controller = new AbortController();
    const { signal } = controller;
    emit('downloading', { progress: 0 });
    const base = path.join(directory, 'synhale-' + randomUUID());
    const partial = base + '.part';
    try {
      await prepareDirectory();
      file = null;
      for (const mirror of [null, ...MIRRORS]) {
        signal.throwIfAborted();
        try {
          await downloadFile(fetcher, asset, partial, signal, progress => emit('downloading', { progress }), mirror);
          break;
        } catch (error) {
          if (!(error instanceof NetworkError) || mirror === MIRRORS.at(-1)) throw error;
          await fsp.rm(partial, { force: true });
        }
      }
      signal.throwIfAborted();
      file = base + '.exe';
      await fsp.rename(partial, file);
      signal.throwIfAborted();
      return emit('ready', { progress: 100 });
    } catch (error) {
      await fsp.rm(partial, { force: true }).catch(() => {});
      if (file) await fsp.rm(file, { force: true }).catch(() => {});
      file = null;
      return signal.aborted ? emit('available') : failure(error);
    } finally {
      controller = null;
    }
  }
  async function install() {
    if (!asset || !file || mode === 'dev' || state.status !== 'ready') return state;
    emit('installing');
    try {
      await handoff(file, asset, mode);
      quit();
      return state;
    } catch (error) {
      return failure(error);
    }
  }
  return {
    getState: () => state,
    check, download, install,
    cancel() {
      controller?.abort();
      return state;
    },
    async openRelease() {
      await openExternal(asset ? `${RELEASES}/tag/v${asset.version}` : `${RELEASES}/latest`);
      return state;
    },
  };
}

module.exports = { createUpdater, detectMode };
