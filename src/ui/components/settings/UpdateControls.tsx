import { useEffect, useRef } from 'react';
import { ArrowUpRight, Bell, BellOff, Download, EyeOff, LoaderCircle, RefreshCw, RotateCw, X,
  type LucideIcon } from 'lucide-react';
import type { AppUpdate } from '../../hooks/useAppUpdate';

interface Props { update: AppUpdate; isDark: boolean }

export function UpdateControls({ update, isDark }: Props) {
  const { state, auto, ignored, run } = update;
  const { status, mode, latestVersion, notes, error, progress = 0 } = state;
  const available = status === 'available' && !ignored;
  const busy = status === 'checking' || status === 'installing';
  const showRelease = available || status === 'ready' || status === 'downloading';
  const section = useRef<HTMLElement>(null);
  const showOnOpen = useRef(update.notify);
  useEffect(() => {
    if (showOnOpen.current) section.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const label = {
    idle: '检查更新',
    current: '已是最新版本',
    checking: '正在检查更新',
    available: ignored ? `已忽略 v${latestVersion}` : `可更新至 v${latestVersion}`,
    downloading: `下载中 · ${progress}%`,
    ready: error || (mode === 'android' ? '已校验，点击安装' : '已校验，点击重启并安装'),
    installing: '正在准备安装',
    error: error || '更新失败，请重试',
  }[status];

  function control(Icon: LucideIcon, title: string, onClick: () => void, primary = false, pressed?: boolean) {
    return (
      <button type="button" title={title} aria-label={title} onClick={onClick} aria-pressed={pressed}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500
          ${primary ? (isDark ? 'bg-sky-400 text-neutral-950 hover:bg-sky-300' : 'bg-sky-700 text-white hover:bg-sky-800')
            : isDark ? 'text-slate-300 hover:bg-neutral-800' : 'text-neutral-600 hover:bg-neutral-200'}`}>
        <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
      </button>
    );
  }

  return (
    <section ref={section} aria-label="应用更新"
      className={`border-t pt-2 ${isDark ? 'border-neutral-800' : 'border-neutral-200'}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div role="status" className="flex min-w-0 flex-1 basis-32 items-center gap-2 text-xs leading-5">
          {busy && <LoaderCircle size={14} className="motion-safe:animate-spin shrink-0" aria-hidden="true" />}
          <span className="break-words">{label}</span>
        </div>
        <div className="flex items-center gap-0.5">
          {mode !== 'dev' && control(auto ? Bell : BellOff, '自动检查更新', update.toggleAuto, false, auto)}
          {control(ArrowUpRight, '打开 GitHub 发布页', () => run('openRelease'))}
          {available && control(EyeOff, '忽略此版本', update.ignore)}
          {status === 'downloading' && control(X, '取消下载', () => run('cancel'))}
          {status === 'ready' && control(RotateCw, mode === 'android' ? '安装更新' : '重启并安装更新', () => run('install'), true)}
          {available && mode !== 'dev' && control(Download, '下载更新', () => run('download'), true)}
          {!busy && !showRelease && control(RefreshCw, status === 'error' ? '重试检查更新' : '检查更新', () => run('check'))}
        </div>
      </div>
      {status === 'downloading' && (
        <div role="progressbar" aria-label="下载更新" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}
          className={`mt-2 h-1 overflow-hidden rounded-full ${isDark ? 'bg-neutral-800' : 'bg-neutral-200'}`}>
          <div className="h-full bg-sky-500 transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      )}
      {showRelease && notes && (
        <p className={`mt-2 max-h-28 overflow-auto whitespace-pre-line break-words text-[11px] leading-5
          ${isDark ? 'text-slate-400' : 'text-neutral-600'}`}>{notes}</p>
      )}
    </section>
  );
}
