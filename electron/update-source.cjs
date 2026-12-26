'use strict';

const REPO = 'met-tk/Synhale';
const RELEASES = `https://github.com/${REPO}/releases`;
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const MANIFEST = `${RELEASES}/latest/download/Synhale-updates.json`;
const MAX_PACKAGE = 512 * 1024 * 1024;
const MAX_METADATA = 2 * 1024 * 1024;
const MIRRORS = ['https://hk.gh-proxy.org', 'https://ghproxy.icu'];
const CDN_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com',
  'github-releases.githubusercontent.com']);

class NetworkError extends Error {}
class UpdateError extends Error {}

function versionParts(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value)) return null;
  const parts = value.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function selectRelease(release, currentVersion, mode) {
  const tag = release?.tag_name;
  const version = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : '';
  const next = versionParts(version);
  const current = versionParts(currentVersion);
  if (!current || !next || release.draft !== false || release.prerelease !== false ||
      release.html_url !== `${RELEASES}/tag/${tag}`) {
    throw new UpdateError('版本信息无效，请查看发布页。');
  }
  const different = next.findIndex((part, i) => part !== current[i]);
  if (different < 0 || next[different] < current[different]) return null;

  const name = `Synhale-${mode === 'portable' ? 'Portable' : 'Setup'}-${version}.exe`;
  const url = `${RELEASES}/download/${tag}/${name}`;
  const assets = Array.isArray(release.assets) ? release.assets.filter(a => a?.name === name) : [];
  const asset = assets[0];
  if (assets.length !== 1 || asset.state !== 'uploaded' || asset.browser_download_url !== url ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_PACKAGE ||
      typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)) {
    throw new UpdateError('此版本缺少可验证的更新包，请查看发布页。');
  }
  const notes = typeof release.body === 'string' ? release.body.split(/^## (?:下载|验证|SHA-256)/m)[0]
    .replace(/^#+\s*/gm, '').trim().slice(0, 1200) : '';
  return { version, notes, name, url, size: asset.size, sha256: asset.digest.slice(7).toLowerCase() };
}

// Metadata always comes from GitHub. Mirrors can only supply bytes for an already pinned digest.
async function request(fetcher, url, signal, mirror) {
  let target = new URL(mirror ? `${mirror}/${url}` : url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (target.protocol !== 'https:' || target.username || target.password || target.port ||
        (mirror ? target.origin !== mirror :
          !(target.href === url || CDN_HOSTS.has(target.hostname) ||
            (target.hostname === 'github.com' && target.pathname.startsWith('/met-tk/Synhale/releases/download/'))))) {
      throw new UpdateError('更新地址不受信任。');
    }
    let response;
    try {
      response = await fetcher(target.href, { signal, redirect: 'manual',
        headers: { 'User-Agent': 'Synhale-Updater', 'Accept-Encoding': 'identity' } });
    } catch (error) {
      signal.throwIfAborted();
      throw new NetworkError('无法连接更新服务器。', { cause: error });
    }
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      target = new URL(location, target);
      continue;
    }
    const Failure = [403, 408, 429].includes(response.status) || response.status >= 500 ? NetworkError : UpdateError;
    throw new Failure(`无法获取更新（HTTP ${response.status}）。`);
  }
  throw new UpdateError('更新重定向次数过多。');
}

async function readMetadata(fetcher, url) {
  const signal = AbortSignal.timeout(15000);
  const chunks = [];
  let bytes = 0;
  try {
    const response = await request(fetcher, url, signal);
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > MAX_METADATA) throw new UpdateError('版本信息过大。');
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new NetworkError('无法获取版本信息，请检查网络后重试。', { cause: error });
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UpdateError('无法读取版本信息。');
  }
}

async function checkLatest(fetcher, version, mode) {
  let release;
  try {
    release = await readMetadata(fetcher, API);
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    release = await readMetadata(fetcher, MANIFEST);
  }
  return selectRelease(release, version, mode);
}

module.exports = { RELEASES, MIRRORS, NetworkError, UpdateError, selectRelease, request, checkLatest };
