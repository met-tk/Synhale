// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

async function launchMain() {
  const handlers = new Map<string, (...args: any[]) => any>();
  const events = new Map<string, (...args: any[]) => any>();
  const page = pathToFileURL(path.resolve('dist/index.html')).href;
  const mainFrame = { url: page };
  let openWindow!: (details: { url: string }) => { action: string };
  const session = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn()
  };
  const webContents = {
    mainFrame, isDestroyed: () => false,
    on: (name: string, handler: (...args: any[]) => any) => events.set(name, handler),
    setWindowOpenHandler: (handler: typeof openWindow) => { openWindow = handler; },
    send: vi.fn()
  };
  const window = {
    webContents, loadFile: vi.fn().mockResolvedValue(undefined),
    once: vi.fn(), on: vi.fn(), show: vi.fn(),
    minimize: vi.fn(), maximize: vi.fn(), unmaximize: vi.fn(),
    close: vi.fn(), isMaximized: () => true
  };
  const BrowserWindow = Object.assign(vi.fn(function () { return window; }), {
    fromWebContents: (sender: unknown) => sender === webContents ? window : null,
    getAllWindows: () => [window]
  });
  const openExternal = vi.fn().mockResolvedValue(undefined);
  const updater = { check: vi.fn(() => ({ status: 'current' })) };
  const electron = {
    BrowserWindow,
    app: { commandLine: { appendSwitch: vi.fn() }, setAppUserModelId: vi.fn(), requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(), on: vi.fn(), quit: vi.fn(),
      getPath: () => 'userData', getVersion: () => '1.0.0' },
    Menu: { setApplicationMenu: vi.fn() },
    shell: { openExternal }, session: { defaultSession: session },
    ipcMain: {
      on: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler),
      handle: (name: string, handler: (...args: any[]) => any) => handlers.set(name, handler)
    }
  };
  runInNewContext(readFileSync('electron/main.cjs', 'utf8'), {
    require: (id: string) => {
      if (id === 'electron') return electron;
      if (id === './updater.cjs') return { createUpdater: () => updater, detectMode: () => 'dev' };
      if (id === 'path') return path;
      if (id === 'url') return { pathToFileURL, fileURLToPath };
      throw new Error(`Unexpected module: ${id}`);
    },
    __dirname: path.resolve('electron'), URL, process: { platform: 'win32' }, console
  });
  await Promise.resolve();
  return { handlers, events, page, mainFrame, webContents, window, BrowserWindow, openExternal, session, updater,
    openWindow: (url: string) => openWindow({ url }) };
}

describe('Desktop security boundaries', () => {
  it('keeps the renderer sandboxed and denies device permissions', async () => {
    const main = await launchMain();
    expect(main.BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({
      webPreferences: expect.objectContaining({ sandbox: true, nodeIntegration: false, contextIsolation: true })
    }));
    const callback = vi.fn();
    main.session.setPermissionRequestHandler.mock.calls[0][0](main.webContents, 'media', callback);
    expect(callback).toHaveBeenCalledWith(false);
    expect(main.session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
  });

  it('accepts window IPC only from the trusted local main frame', async () => {
    const main = await launchMain();
    const close = main.handlers.get('window-close')!;
    close({ sender: main.webContents, senderFrame: { url: main.page } });
    main.mainFrame.url = 'https://untrusted.example/';
    close({ sender: main.webContents, senderFrame: main.mainFrame });
    expect(main.window.close).not.toHaveBeenCalled();
    main.mainFrame.url = `${main.page}#settings`;
    close({ sender: main.webContents, senderFrame: main.mainFrame });
    expect(main.window.close).toHaveBeenCalledOnce();

    // Verify case-insensitivity (e.g. drive letter C: vs c: on Windows packaged apps)
    const toggledCaseUrl = main.page.startsWith('file:///')
      ? 'file:///' + (main.page[8] === main.page[8].toLowerCase() ? main.page[8].toUpperCase() : main.page[8].toLowerCase()) + main.page.slice(9)
      : main.page;
    main.mainFrame.url = toggledCaseUrl;
    close({ sender: main.webContents, senderFrame: main.mainFrame });
    expect(main.window.close).toHaveBeenCalledTimes(2);
  });

  it('blocks remote navigation, subframes and webviews', async () => {
    const main = await launchMain();
    for (const url of ['https://example.com', `${main.page}?injected=1`, 'file:///untrusted.html']) {
      const event = { preventDefault: vi.fn() };
      main.events.get('will-navigate')!(event, url);
      expect(event.preventDefault).toHaveBeenCalledOnce();
    }
    const allowed = { preventDefault: vi.fn() };
    main.events.get('will-navigate')!(allowed, main.page);
    expect(allowed.preventDefault).not.toHaveBeenCalled();
    const subframe = { isMainFrame: false, url: main.page, preventDefault: vi.fn() };
    main.events.get('will-frame-navigate')!(subframe);
    expect(subframe.preventDefault).toHaveBeenCalledOnce();
    const webview = { preventDefault: vi.fn() };
    main.events.get('will-attach-webview')!(webview);
    expect(webview.preventDefault).toHaveBeenCalledOnce();
  });

  it('allows only credential-free web URLs in the external browser', async () => {
    const main = await launchMain();
    for (const url of ['file:///private.txt', 'javascript:alert(1)', 'myapp://run',
      'https://user:secret@example.com/', 'not a url']) {
      expect(main.openWindow(url)).toEqual({ action: 'deny' });
    }
    expect(main.openExternal).not.toHaveBeenCalled();
    expect(main.openWindow('https://example.com/help')).toEqual({ action: 'deny' });
    expect(main.openExternal).toHaveBeenCalledWith('https://example.com/help');
    main.openExternal.mockRejectedValueOnce(new Error('No browser'));
    expect(() => main.openWindow('https://example.com/')).not.toThrow();
    await Promise.resolve();
  });

  it('rejects update calls from remote pages and subframes and ignores arbitrary arguments', async () => {
    const main = await launchMain();
    for (const action of ['check', 'download', 'install', 'cancel', 'openRelease', 'getState']) {
      const handler = main.handlers.get('update:' + action)!;
      expect(() => handler({ sender: main.webContents, senderFrame: { url: main.page } })).toThrow('Untrusted');
      main.mainFrame.url = 'https://github.com';
      expect(() => handler({ sender: main.webContents, senderFrame: main.mainFrame })).toThrow('Untrusted');
      main.mainFrame.url = main.page;
    }
    main.handlers.get('update:check')!({ sender: main.webContents, senderFrame: main.mainFrame }, 'https://example.com');
    expect(main.updater.check).toHaveBeenCalledWith();
  });

  it('exposes only fixed window and update operations via contextBridge in preload.cjs', () => {
    const exposed: Record<string, any> = {};
    const ipcListeners = new Map<string, (...args: any[]) => void>();
    const ipcRenderer = {
      send: vi.fn(),
      invoke: vi.fn().mockResolvedValue(true),
      on: vi.fn((channel: string, listener: (...args: any[]) => void) => {
        ipcListeners.set(channel, listener);
      }),
      removeListener: vi.fn((channel: string, listener: (...args: any[]) => void) => {
        if (ipcListeners.get(channel) === listener) {
          ipcListeners.delete(channel);
        }
      })
    };
    const contextBridge = {
      exposeInMainWorld: vi.fn((key: string, api: any) => {
        exposed[key] = api;
      })
    };

    runInNewContext(readFileSync('electron/preload.cjs', 'utf8'), {
      require: (id: string) => {
        if (id === 'electron') return { contextBridge, ipcRenderer };
        throw new Error(`Unexpected module in preload: ${id}`);
      }
    });

    expect(contextBridge.exposeInMainWorld).toHaveBeenCalledTimes(1);
    expect(Object.keys(exposed)).toEqual(['electronAPI']);
    expect(Object.keys(exposed.electronAPI).sort()).toEqual([
      'close',
      'isMaximized',
      'minimize',
      'onMaximizeChange',
      'toggleMaximize',
      'updater'
    ]);
    const bridge = exposed.electronAPI.updater;
    expect(Object.keys(bridge).sort()).toEqual(['cancel', 'check', 'download', 'getState', 'install', 'onState', 'openRelease']);
    void bridge.install('arbitrary-path');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('update:install');

    exposed.electronAPI.minimize();
    exposed.electronAPI.toggleMaximize();
    exposed.electronAPI.close();
    void exposed.electronAPI.isMaximized();
    expect(ipcRenderer.send).toHaveBeenCalledWith('window-minimize');
    expect(ipcRenderer.send).toHaveBeenCalledWith('window-toggle-maximize');
    expect(ipcRenderer.send).toHaveBeenCalledWith('window-close');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('window-is-maximized');

    const maximizeCb = vi.fn();
    const unsub = exposed.electronAPI.onMaximizeChange(maximizeCb);
    ipcListeners.get('window-maximize-changed')?.({}, true);
    expect(maximizeCb).toHaveBeenCalledWith(true);

    unsub();
    expect(ipcRenderer.removeListener).toHaveBeenCalledTimes(1);
    expect(ipcListeners.has('window-maximize-changed')).toBe(false);
    const callback = vi.fn();
    const remove = bridge.onState(callback);
    ipcListeners.get('update:state')?.({ sender: 'private' }, { status: 'ready' });
    expect(callback).toHaveBeenCalledWith({ status: 'ready' });
    remove();
    expect(ipcListeners.has('update:state')).toBe(false);
  });
});
