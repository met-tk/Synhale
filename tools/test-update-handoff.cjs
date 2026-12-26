'use strict';

// Windows integration test. Only a disposable copy of Node is replaced. The payload is inert
// text and both installer launch and app relaunch are replaced with assertions in memory.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const payload = 'Synhale update test data';
const scratch = path.resolve(__dirname, '../scratch');
const options = { windowsHide: true, stdio: 'inherit', timeout: 90000 };

async function client(dir, scenario) {
  const { createUpdater } = require('../electron/updater.cjs');
  const read = fs.readFileSync;
  fs.readFileSync = (file, ...args) => {
    const data = read(file, ...args);
    if (path.basename(file) !== 'apply-update.ps1') return data;
    const restart = "[IO.File]::WriteAllText((Join-Path $directory 'restarted'), 'ok')";
    const script = data.replace('Start-Process -FilePath $target -WorkingDirectory $directory',
      scenario === 'rollback' ? "if ((Get-Item -LiteralPath $target).Length -lt 100) { throw 'Failed launch' }\n" + restart : restart)
      .replace("$setup = Start-Process -FilePath $package -ArgumentList '/S --updated' -PassThru",
        '$setup = [pscustomobject]@{ ExitCode = 0 }')
      .replace('$setup.WaitForExit()', "[IO.File]::Copy($package, (Join-Path $directory 'setup-verified'))");
    assert(!script.includes('Start-Process'), 'Refuse to start actual installation or relaunch');
    return script;
  };
  const mode = scenario === 'installed' ? 'installed' : 'portable';
  const name = `Synhale-${mode === 'installed' ? 'Setup' : 'Portable'}-2.0.0.exe`;
  const prefix = 'https://github.com/met-tk/Synhale/releases';
  const metadata = {
    tag_name: 'v2.0.0', draft: false, prerelease: false, html_url: prefix + '/tag/v2.0.0',
    assets: [{ name, size: payload.length, state: 'uploaded', browser_download_url: prefix + '/download/v2.0.0/' + name,
      digest: 'sha256:' + createHash('sha256').update(payload).digest('hex') }],
  };
  let quit = false;
  const updater = createUpdater({ mode, version: '1.0.0', dataDir: dir,
    onChange() {}, quit: () => { quit = true; },
    fetcher: async url => url.endsWith('.exe') ? new Response(payload) : Response.json(metadata) });
  await updater.check();
  await updater.download();
  await updater.install();
  assert(quit, updater.getState().error);
}

async function run(scenario) {
  const dir = fs.mkdtempSync(path.join(scratch, 'handoff-'));
  const target = path.join(dir, 'Synhale Test.exe');
  fs.copyFileSync(process.execPath, target, fs.constants.COPYFILE_EXCL);
  if (scenario === 'installed') fs.writeFileSync(path.join(dir, 'Uninstall Synhale.exe'), '');
  const result = spawnSync(target, [__filename, scenario === 'installed' ? 'client' : 'launcher', scenario, dir], {
    ...options, env: { ...process.env, SYNHALE_TEST_NODE: process.execPath,
      PORTABLE_EXECUTABLE_FILE: target, PORTABLE_EXECUTABLE_DIR: dir },
  });
  assert.equal(result.status, 0);
  const restart = path.join(dir, 'restarted');
  for (let i = 0; i < 200 && !fs.existsSync(restart); i++) await delay(100);
  assert.equal(fs.readFileSync(restart, 'utf8'), 'ok');
  if (scenario === 'installed') assert.equal(fs.readFileSync(path.join(dir, 'setup-verified'), 'utf8'), payload);
  if (scenario === 'portable') assert.equal(fs.readFileSync(target, 'utf8'), payload);
  if (scenario === 'rollback') {
    assert(fs.existsSync(path.join(dir, 'updates/failed')));
    assert(fs.readFileSync(target).equals(fs.readFileSync(process.execPath)));
  }
  assert.equal(path.dirname(dir), scratch);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log('Verified ' + scenario + ' handoff');
}

async function main() {
  const [, , role, scenario, dir] = process.argv;
  assert.equal(process.platform, 'win32');
  if (role === 'client' || role === 'launcher') {
    assert.equal(path.dirname(dir), scratch);
    assert.equal(path.join(dir, 'Synhale Test.exe'), process.env.PORTABLE_EXECUTABLE_FILE);
    if (role === 'client') return client(dir, scenario);
    const child = spawnSync(process.env.SYNHALE_TEST_NODE, [__filename, 'client', scenario, dir], options);
    assert.equal(child.status, 0);
    return;
  }
  fs.mkdirSync(scratch, { recursive: true });
  for (const name of ['portable', 'rollback', 'installed']) await run(name);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
