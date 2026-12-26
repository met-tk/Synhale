// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createUpdater } = require('../../../electron/updater.cjs');
const { selectRelease, checkLatest, RELEASES, MIRRORS } = require('../../../electron/update-source.cjs');
const content = 'test-update-package';
const digest = 'sha256:' + createHash('sha256').update(content).digest('hex');
const folders: string[] = [];

function release(version = '1.10.0') {
  const tag = 'v' + version;
  const assets = ['Setup', 'Portable'].map(kind => {
    const name = `Synhale-${kind}-${version}.exe`;
    return { name, digest, state: 'uploaded', size: content.length,
      browser_download_url: `${RELEASES}/download/${tag}/${name}` };
  });
  return { tag_name: tag, draft: false, prerelease: false, html_url: `${RELEASES}/tag/${tag}`,
    body: '## 本次更新\n支持获取更新\n## 下载\n校验码', assets };
}

function fixture(mode = 'installed') {
  const root = path.resolve('scratch/update-tests');
  mkdirSync(root, { recursive: true });
  const dataDir = mkdtempSync(path.join(root, 'run-'));
  folders.push(dataDir);
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(release()));
  const options = { mode, version: '1.3.0', dataDir, fetcher, onChange: vi.fn(), quit: vi.fn(),
    handoff: vi.fn().mockResolvedValue(undefined), openExternal: vi.fn() };
  return { ...options, updater: createUpdater(options), files: () => readdirSync(path.join(dataDir, 'updates')) };
}

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Synhale release discovery', () => {
  it('uses numeric stable versions and exact platform assets', () => {
    expect(selectRelease(release(), '1.9.9', 'portable').name).toBe('Synhale-Portable-1.10.0.exe');
    expect(selectRelease(release(), '1.9.9', 'installed').name).toBe('Synhale-Setup-1.10.0.exe');
    expect(selectRelease(release(), '1.10.0', 'installed')).toBeNull();
    expect(selectRelease(release(), '2.0.0', 'portable')).toBeNull();
    expect(selectRelease(release(), '1.9.9', 'installed').notes).not.toContain('校验码');
    for (const bad of ['1.3.1-beta', '1.03.1', '99999999999999999999.0.0', '1.3']) {
      expect(() => selectRelease(release(bad), '1.0.0', 'installed')).toThrow();
    }
  });

  it('rejects wrong origins, hidden releases, missing hashes, ambiguous and oversized assets', () => {
    for (const changes of [{ draft: true }, { prerelease: true }, { html_url: 'https://example.org' }]) {
      expect(() => selectRelease({ ...release(), ...changes }, '1.0.0', 'installed')).toThrow();
    }
    for (const changes of [{ digest: '' }, { size: 0 }, { size: 1e10 }, { state: 'new' },
      { browser_download_url: 'https://github.com/other/repo/releases/download/v1.10.0/asset.exe' }]) {
      const rel = release();
      Object.assign(rel.assets[0], changes);
      expect(() => selectRelease(rel, '1.0.0', 'installed')).toThrow();
    }
    const rel = release();
    rel.assets.push(rel.assets[0]);
    expect(() => selectRelease(rel, '1.0.0', 'installed')).toThrow();
  });

  it('falls back to the official manifest on rate limits, never on malformed data', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 429 }))
      .mockResolvedValueOnce(Response.json(release()));
    expect((await checkLatest(fetcher, '1.0.0', 'installed')).version).toBe('1.10.0');
    expect(fetcher.mock.calls[1][0]).toBe(RELEASES + '/latest/download/Synhale-updates.json');
    for (const invalid of [new Response('invalid'), new Response('a'.repeat(2 ** 21 + 1)),
      Response.redirect('https://github.com.evil.example/'), Response.redirect('http://github.com/')]) {
      const source = vi.fn().mockResolvedValueOnce(invalid);
      await expect(checkLatest(source, '1.0.0', 'installed')).rejects.toThrow();
      expect(source).toHaveBeenCalledOnce();
    }
  });
});

describe('Synhale update lifecycle', () => {
  it('streams and verifies, then requires an explicit install and a successful worker handoff', async () => {
    const { updater, fetcher, handoff, quit, onChange, openExternal } = fixture('portable');
    await updater.install();
    expect(handoff).not.toHaveBeenCalled();
    const info = await updater.check();
    expect(info).toMatchObject({ status: 'available', mode: 'portable', latestVersion: '1.10.0' });
    expect(info).not.toHaveProperty('url');
    await updater.openRelease();
    expect(openExternal).toHaveBeenCalledWith(RELEASES + '/tag/v1.10.0');
    fetcher.mockResolvedValueOnce(Response.redirect('https://release-assets.githubusercontent.com/asset'))
      .mockResolvedValueOnce(new Response(content));
    await Promise.all([updater.download(), updater.download()]);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(updater.getState()).toMatchObject({ status: 'ready', progress: 100 });
    expect(onChange.mock.calls.map(([s]) => s.status)).toContain('downloading');
    expect(quit).not.toHaveBeenCalled();
    await updater.check();
    await Promise.all([updater.install(), updater.install()]);
    expect(handoff).toHaveBeenCalledOnce();
    expect(readFileSync(handoff.mock.calls[0][0], 'utf8')).toBe(content);
    expect(quit).toHaveBeenCalledOnce();
  });

  it('uses mirrors only for transport failures and keeps the app running on handoff failure', async () => {
    const { updater, fetcher, handoff, quit } = fixture();
    await updater.check();
    fetcher.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(content));
    expect((await updater.download()).status).toBe('ready');
    expect(fetcher.mock.calls[2][0]).toBe(MIRRORS[0] + '/' + release().assets[0].browser_download_url);
    handoff.mockRejectedValueOnce(new Error('unavailable'));
    expect((await updater.install()).status).toBe('error');
    expect(quit).not.toHaveBeenCalled();
  });

  it.each([content.slice(1), content + 'x', 'X' + content.slice(1)])('rejects corrupt data and cleans up (%s)', async bad => {
    const { updater, fetcher, files, handoff } = fixture();
    await updater.check();
    fetcher.mockResolvedValueOnce(new Response(bad));
    expect((await updater.download()).status).toBe('error');
    expect(files()).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await updater.install();
    expect(handoff).not.toHaveBeenCalled();
  });

  it('supports cancellation, cleanup and retry without exposing an incomplete package', async () => {
    const { updater, fetcher, files } = fixture();
    await updater.check();
    fetcher.mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const pending = updater.download();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    updater.cancel();
    expect((await pending).status).toBe('available');
    expect(files()).toEqual([]);
    fetcher.mockResolvedValueOnce(new Response(content));
    expect((await updater.download()).status).toBe('ready');
  });

  it('never applies updates to a development build', async () => {
    const { updater, fetcher, handoff } = fixture('dev');
    await updater.check();
    await updater.download();
    await updater.install();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(handoff).not.toHaveBeenCalled();
  });
});
