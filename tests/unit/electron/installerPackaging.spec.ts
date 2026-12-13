// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
const pkgLock = JSON.parse(readFileSync(path.resolve('package-lock.json'), 'utf8'));
const gradle = readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
const nsh = readFileSync(path.resolve('build/installer.nsh'), 'utf8');
const mainCjs = readFileSync(path.resolve('electron/main.cjs'), 'utf8');

describe('Release 1.2.3 versioning and Windows packaging contracts', () => {
  it('aligns version 1.2.3 across package.json, package-lock.json, and Android Gradle config', () => {
    expect(pkg.version).toBe('1.2.3');
    expect(pkgLock.version).toBe('1.2.3');
    expect(pkgLock.packages[''].version).toBe('1.2.3');
    expect(gradle).toMatch(/versionName\s+"1\.2\.3"/);
    expect(gradle).toMatch(/versionCode\s+10\b/);
  });

  it('excludes non-runtime node_modules, prunes Chromium locales, and standardizes artifact names', () => {
    const build = pkg.build;
    expect(build.electronLanguages).toEqual(['zh-CN', 'en-US']);
    expect(build.files).toEqual(['!**/*', 'dist/**/*', 'electron/**/*', 'package.json']);
    expect(build.nsis.artifactName).toBe('${productName}-Setup-${version}.${ext}');
    expect(build.nsis.oneClick).toBe(false);
    expect(build.nsis.allowToChangeInstallationDirectory).toBe(true);
    expect(build.nsis.deleteAppDataOnUninstall).toBe(false);
    expect(build.portable.artifactName).toBe('${productName}-Portable-${version}.${ext}');
    expect(build.portable.unpackDirName).toBe('Synhale-Portable');
  });

  it('implements pure Win32 process detection without broken nsProcess, cmd.exe pipelines, or blind IM force-kills', () => {
    const nshCodeOnly = nsh
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith(';'))
      .join('\n');
    expect(nshCodeOnly).not.toMatch(/nsProcess/i);
    expect(nshCodeOnly).not.toMatch(/cmd\.exe/i);
    expect(nshCodeOnly).not.toMatch(/\/F\s+\/T\s+\/IM/i);
    expect(nshCodeOnly).toContain('/F /T /PID $R9');
    expect(nshCodeOnly).toContain('GetCurrentProcessId');
    expect(nshCodeOnly).toContain('CreateToolhelp32Snapshot');
    expect(nshCodeOnly).toContain('QueryFullProcessImageNameW');
    expect(nshCodeOnly).toContain('TerminateProcess');
    expect(nshCodeOnly).toContain('WaitForSingleObject');
    expect(nshCodeOnly).toContain('customCheckAppRunning');
  });

  it('guards pre-clean and uninstaller paths strictly and forbids wildcard deletions', () => {
    const nshCodeOnly = nsh
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith(';'))
      .join('\n');
    expect(nshCodeOnly).not.toMatch(/Delete\s+"[^"]*\*\.[^"]+"/i);
    expect(nshCodeOnly).toContain('Synhale_IsSafeAppDir');
    expect(nshCodeOnly).toContain('Synhale_DeleteKnownFiles');
    expect(nshCodeOnly).toMatch(/!macro _SynhaleRejectIfMatch[\s\S]*?lstrcmpiW\(w r2, w r3\) i \.r1/);
    expect(nshCodeOnly).toContain('"$WINDIR"');
    expect(nshCodeOnly).toContain('"$SYSDIR"');
    expect(nshCodeOnly).toContain('"$APPDATA"');
    expect(nshCodeOnly).toContain('"$LOCALAPPDATA"');
    expect(nshCodeOnly).toContain('customWelcomePage');
    expect(nshCodeOnly).toContain('SynhaleUpdatePageCreate');
    expect(nshCodeOnly).toContain('customInstallMode');
    expect(nshCodeOnly).toContain('SynhaleIsUpdated');
    expect(nshCodeOnly).toContain('Section "-SynhalePreInstall"');
    expect(nshCodeOnly).toContain('SynhaleCleanKnownAppFiles');
    expect(nshCodeOnly).toContain('customRemoveFiles');
  });

  it('contains zero Emoji characters in installer.nsh and desktop main entrypoint', () => {
    const emojiPattern = /\p{Extended_Pictographic}/u;
    expect(emojiPattern.test(nsh)).toBe(false);
    expect(emojiPattern.test(mainCjs)).toBe(false);
    expect(mainCjs).toContain("app.on('will-quit'");
  });
});
