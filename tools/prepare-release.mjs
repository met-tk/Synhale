import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import source from '../electron/update-source.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'release');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const tag = 'v' + version;
const body = (await readFile(path.join(out, tag + '-notes.md'), 'utf8')).trim();
const assets = [];
for (const name of [`Synhale-Setup-${version}.exe`, `Synhale-Portable-${version}.exe`, `Synhale-${version}-release.apk`]) {
  const file = path.join(out, name);
  const { size } = await stat(file);
  if (!size || size > 512 * 1024 * 1024) throw new Error('Invalid release file size: ' + name);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  assets.push({ name, size, state: 'uploaded', digest: 'sha256:' + hash.digest('hex'),
    browser_download_url: `${source.RELEASES}/download/${tag}/${name}` });
}

const manifest = { tag_name: tag, draft: false, prerelease: false, html_url: `${source.RELEASES}/tag/${tag}`, body, assets };
for (const mode of ['installed', 'portable']) {
  if (!source.selectRelease(manifest, '0.0.0', mode)) throw new Error('Invalid release for ' + mode);
}
const checksums = assets.map(asset => `${asset.digest.slice(7)}  ${asset.name}`).join('\n') + '\n';
await writeFile(path.join(out, 'Synhale-updates.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(path.join(out, `Synhale-${version}-SHA256SUMS.txt`), checksums);
process.stdout.write(checksums);
