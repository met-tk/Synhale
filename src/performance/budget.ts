/**
 * 性能预算与设备分档
 * 移动端(尤其是中低配 Android WebView)的功耗/CPU 比桌面敏感得多。
 * 这里统一检测设备能力,暴露 PerformanceBudget 给引擎/渲染/UI 三方使用,
 * 让"哪些昂贵的可选计算在当前设备上可以省掉"成为显式决策,而不是散落在各处的猜测。
 */

export type PerformanceTier = 'high' | 'medium' | 'low';

export interface PerformanceBudget {
  tier: PerformanceTier;
  /** 是否为原生 Capacitor 环境 (Android/iOS) */
  isNative: boolean;
  /** 是否为触屏设备 */
  isTouch: boolean;
  /** 建议的 canvas 目标帧率 */
  targetFps: number;
  /** 建议的 canvas DPR 上限 (低端设备降为 1,避免 4x 像素填充) */
  maxDpr: number;
  /** 呼吸调制下发到 AudioParam 的最小间隔 (ms) */
  modulationThrottleMs: number;
  uiRefreshIntervalMs: number;
  sampleLoadConcurrency: number;
  sampleCacheBytes: number;
  maxGrainVoices: number;
  maxGrainsPerSecond: number;
  grainLookAheadSeconds: number;
  /** 是否允许使用 canvas shadowBlur (Android WebView 上是昂贵的软件渲染) */
  allowShadowBlur: boolean;
  /** 是否在 bypass 时真正断开昂贵节点 (Convolver, WaveShaper) */
  aggressiveBypassDisconnect: boolean;
}

/** 检测是否在 Capacitor 原生容器中运行 */
function detectNative(): boolean {
  if (typeof window === 'undefined') return false;
  // Capacitor 7+ 在 window 上注入 Capacitor 对象
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (w.Capacitor && typeof w.Capacitor.isNativePlatform === 'function') {
    try {
      return w.Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }
  return false;
}

/** 检测是否触屏设备 */
function detectTouch(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    // @ts-expect-error legacy
    navigator.msMaxTouchPoints > 0
  );
}

/** 判断当前是否运行在移动设备或原生移动容器中（排除 Electron 桌面端与桌面触屏本） */
export function isMobileRuntime(): boolean {
  if (typeof window !== 'undefined' && Boolean((window as unknown as { electronAPI?: unknown }).electronAPI)) {
    return false;
  }
  if (detectNative()) return true;
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
    return true;
  }
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1) {
    return true;
  }
  return false;
}

/** 粗略估计设备档位 */
function estimateTier(isNative: boolean, _isTouch: boolean): PerformanceTier {
  if (typeof navigator === 'undefined') return 'medium';

  const cores = navigator.hardwareConcurrency ?? 4;
  // deviceMemory 仅 Chromium 提供；Firefox/Safari 上为 undefined，不可等同于低内存设备
  // @ts-expect-error deviceMemory 是非标准但广泛支持
  const rawMemoryGB: number | undefined = navigator.deviceMemory;
  const isMobile = isNative || isMobileRuntime();

  if (isMobile) {
    // 移动端与 Android WebView 对内存和并发更为敏感，4GB 及以下或四核及以下维持保守低档
    if (cores <= 4 || (rawMemoryGB !== undefined && rawMemoryGB <= 4)) {
      return 'low';
    }
    if (cores <= 6 || (rawMemoryGB !== undefined && rawMemoryGB <= 6)) {
      return 'medium';
    }
    return 'high';
  }

  // 桌面端（含触屏 Windows 笔记本、Electron 客户端、Firefox 与 macOS Safari）
  if (cores <= 2 || (rawMemoryGB !== undefined && rawMemoryGB <= 2)) {
    return 'low';
  }
  if (cores <= 4 || (rawMemoryGB !== undefined && rawMemoryGB <= 4)) {
    return 'medium';
  }
  if (cores >= 8 && (rawMemoryGB === undefined || rawMemoryGB >= 8)) {
    return 'high';
  }

  return 'medium';
}

let cachedBudget: PerformanceBudget | null = null;

function buildBudget(tier: PerformanceTier, isNative: boolean, isTouch: boolean): PerformanceBudget {
  return {
    tier,
    isNative,
    isTouch,
    targetFps: tier === 'low' ? 30 : 60,
    maxDpr: tier === 'low' ? 1 : tier === 'medium' ? 1.5 : 2,
    modulationThrottleMs: tier === 'low' ? 33 : 16, // 30Hz vs 60Hz
    uiRefreshIntervalMs: tier === 'low' ? 100 : tier === 'medium' ? 50 : 16,
    sampleLoadConcurrency: tier === 'low' ? 1 : tier === 'medium' ? 2 : 4,
    sampleCacheBytes: (tier === 'low' ? 24 : tier === 'medium' ? 48 : 128) * 1024 * 1024,
    maxGrainVoices: tier === 'low' ? 12 : tier === 'medium' ? 24 : 32,
    maxGrainsPerSecond: tier === 'low' ? 60 : tier === 'medium' ? 100 : 800,
    grainLookAheadSeconds: tier === 'low' ? 0.2 : 0.12,
    allowShadowBlur: tier !== 'low',
    aggressiveBypassDisconnect: tier !== 'high', // 中低端更激进
  };
}

/** 获取当前设备的性能预算 (单例,进程内不变) */
export function getPerformanceBudget(): PerformanceBudget {
  if (cachedBudget) return cachedBudget;

  const isNative = detectNative();
  const isTouch = detectTouch();
  const tier = estimateTier(isNative, isTouch);
  cachedBudget = buildBudget(tier, isNative, isTouch);
  return cachedBudget;
}

/** 仅测试用:强制固定档位 (绕过 navigator 检测,保证回归基线确定性) */
export function __forceTierForTests(tier: PerformanceTier | null): void {
  cachedBudget = tier === null ? null : buildBudget(tier, false, false);
}

/**
 * 帧门控:限制 rAF 回调实际执行频率(帧率上限),低配设备降低 CPU/填充率压力。
 * 时间轴基于"上次放行帧"的时间戳,因此 dt 累计不会因跳帧而丢失。
 */
export function createFrameGate(minIntervalMs: number): (now: number) => boolean {
  let lastPass: number | null = null;
  return (now: number): boolean => {
    if (lastPass === null) {
      lastPass = now;
      return true;
    }
    const elapsed = now - lastPass;
    if (elapsed + 0.5 >= minIntervalMs) {
      // 保留余数，避免 60Hz 屏幕上的浮点误差将 30fps 意外降成 20fps。
      lastPass = Math.min(now, lastPass + Math.floor((elapsed + 0.5) / minIntervalMs) * minIntervalMs);
      return true;
    }
    return false;
  };
}

/** 基于性能预算的帧门控 (targetFps) */
export function createBudgetFrameGate(): (now: number) => boolean {
  const budget = getPerformanceBudget();
  const minInterval = 1000 / budget.targetFps;
  return createFrameGate(minInterval);
}

/** 取设备 DPR 并按预算上限封顶 (低端设备避免 2~3x 像素填充) */
export function capDpr(rawDpr: number): number {
  const budget = getPerformanceBudget();
  const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  return Math.min(dpr, budget.maxDpr);
}
