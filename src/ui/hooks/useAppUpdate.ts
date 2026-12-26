import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface UpdateState {
  mode: 'installed' | 'portable' | 'dev' | 'android';
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';
  latestVersion?: string;
  notes?: string;
  progress?: number;
  error?: string;
}

type Action = 'getState' | 'check' | 'download' | 'cancel' | 'install' | 'openRelease';
type Commands = Record<Action, () => Promise<UpdateState>>;
type Listener = (value: UpdateState) => void;
interface UpdateBridge extends Commands {
  onState: (listener: Listener) => () => void;
}
interface AndroidUpdater extends Commands {
  addListener: (name: 'state', listener: Listener) => Promise<PluginListenerHandle>;
}
let androidPlugin: AndroidUpdater | undefined;

function nativeBridge(): UpdateBridge | undefined {
  const desktop = (window as Window & { electronAPI?: { updater?: UpdateBridge } }).electronAPI?.updater;
  if (desktop) return desktop;
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isNativePlatform()) return;
  const plugin = androidPlugin ??= registerPlugin<AndroidUpdater>('SynhaleUpdater');
  return {
    getState: () => plugin.getState(),
    check: () => plugin.check(),
    download: () => plugin.download(),
    cancel: () => plugin.cancel(),
    install: () => plugin.install(),
    openRelease: () => plugin.openRelease(),
    onState(listener) {
      const subscription = plugin.addListener('state', listener);
      return () => { void subscription.then(handle => handle.remove()).catch(() => {}); };
    }
  };
}

const AUTO = 'synhale.updates.auto';
const IGNORED = 'synhale.updates.ignored';
function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Keep session preferences in memory. */ }
}

export function useAppUpdate() {
  const [bridge] = useState(nativeBridge);
  const [state, setState] = useState<UpdateState>();
  const [auto, setAuto] = useState(() => preference(AUTO) !== 'off');
  const [ignored, setIgnored] = useState(() => preference(IGNORED));
  const current = useRef<UpdateState | undefined>(undefined);
  const receive = useCallback((value: UpdateState) => {
    current.current = value;
    setState(value);
  }, []);
  const invoke = useCallback(async (action: Action) => {
    if (!bridge) return;
    try {
      const result = await bridge[action]();
      if (action !== 'openRelease' && action !== 'cancel') receive(result);
    } catch {
      receive({ mode: current.current?.mode ?? 'dev', status: 'error', error: '未能完成更新操作，请重试。' });
    }
  }, [bridge, receive]);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const unsubscribe = bridge.onState(value => { if (alive) receive(value); });
    void bridge.getState().then(value => {
      if (alive && !current.current) receive(value);
    }).catch(() => {
      if (alive) receive({ status: 'error', mode: 'dev', error: '无法连接更新服务。' });
    });
    return () => { alive = false; unsubscribe(); };
  }, [bridge, receive]);

  useEffect(() => {
    if (!bridge || !auto) return;
    const check = () => {
      const latest = current.current;
      if (latest && latest.mode !== 'dev' && ['idle', 'current', 'available', 'error'].includes(latest.status)) {
        void invoke('check');
      }
    };
    const initial = window.setTimeout(check, 2500);
    const repeat = window.setInterval(check, 6 * 60 * 60 * 1000);
    return () => { window.clearTimeout(initial); window.clearInterval(repeat); };
  }, [auto, bridge, invoke]);

  if (!bridge || !state) return;
  return {
    state, auto,
    notify: state.status === 'ready' || state.status === 'downloading' ||
      (state.status === 'available' && state.latestVersion !== ignored),
    ignored: Boolean(ignored && state.latestVersion === ignored),
    toggleAuto() { save(AUTO, auto ? 'off' : 'on'); setAuto(!auto); },
    ignore() {
      const version = state.latestVersion ?? '';
      save(IGNORED, version);
      setIgnored(version);
    },
    run(action: Exclude<Action, 'getState'>) {
      if (action === 'check') { save(IGNORED, ''); setIgnored(''); }
      void invoke(action);
    },
  };
}

export type AppUpdate = NonNullable<ReturnType<typeof useAppUpdate>>;
