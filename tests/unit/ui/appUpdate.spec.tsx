import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppUpdate, type UpdateState } from '../../../src/ui/hooks/useAppUpdate';
import { UpdateControls } from '../../../src/ui/components/settings/UpdateControls';

function Settings() {
  const update = useAppUpdate();
  return update && <UpdateControls update={update} isDark />;
}

const state = (status: UpdateState['status']): UpdateState => ({ status, mode: 'installed' });
const available = { ...state('available'), latestVersion: '1.4.0', notes: '<strong>Release</strong>' };
function setup(mode: UpdateState['mode'] = 'installed') {
  let send!: (value: UpdateState) => void;
  const dispose = vi.fn();
  const bridge = {
    onState: (listener: typeof send) => { send = listener; return dispose; },
    getState: vi.fn(async () => ({ ...state('idle'), mode })),
    check: vi.fn(async () => ({ ...available, mode })),
    download: vi.fn(async () => ({ ...state('downloading'), progress: 31 })),
    cancel: vi.fn(async () => { send(available); return available; }),
    install: vi.fn(async () => state('installing')),
    openRelease: vi.fn(async () => state('idle')),
  };
  Object.defineProperty(window, 'electronAPI', { value: { updater: bridge }, configurable: true });
  return { bridge, emit: (value: UpdateState) => send(value), dispose };
}
async function click(label: string) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })); });
}
async function mount() {
  const result = render(<Settings />);
  await act(async () => {});
  return result;
}
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'electronAPI');
  localStorage.clear();
  vi.useRealTimers();
});

describe('Application updates in Settings', () => {
  it('is absent on web, and only checks manually in desktop development', async () => {
    vi.useFakeTimers();
    const web = await mount();
    expect(web.container).toBeEmptyDOMElement();
    web.unmount();
    const { bridge } = setup('dev');
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(bridge.check).not.toHaveBeenCalled();
    await click('检查更新');
    expect(bridge.check).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '下载更新' })).toBeNull();
  });

  it('checks on startup and every six hours, persists opt-out and removes listeners', async () => {
    vi.useFakeTimers();
    const { bridge, dispose } = setup();
    const view = await mount();
    await act(async () => vi.advanceTimersByTimeAsync(2499));
    expect(bridge.check).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(bridge.check).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(6 * 3600000));
    expect(bridge.check).toHaveBeenCalledTimes(2);
    await click('自动检查更新');
    view.unmount();
    expect(dispose).toHaveBeenCalledOnce();
    await mount();
    expect(screen.getByRole('button', { name: '自动检查更新' })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => vi.advanceTimersByTimeAsync(7 * 3600000));
    expect(bridge.check).toHaveBeenCalledTimes(2);
  });

  it('renders plain notes, lets users ignore then rediscover, cancel and explicitly install', async () => {
    const { bridge, emit } = setup();
    await mount();
    await click('检查更新');
    expect(screen.getByText('<strong>Release</strong>')).toBeInTheDocument();
    for (const button of screen.getAllByRole('button')) {
      expect(button.textContent).toBe('');
      expect(button.title).toEqual(button.getAttribute('aria-label'));
    }
    await click('忽略此版本');
    expect(screen.getByText('已忽略 v1.4.0')).toBeInTheDocument();
    await click('检查更新');
    await click('下载更新');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '31');
    await click('取消下载');
    await click('下载更新');
    act(() => emit(state('ready')));
    expect(bridge.install).not.toHaveBeenCalled();
    await click('重启并安装更新');
    expect(bridge.install).toHaveBeenCalledOnce();
  });
});
