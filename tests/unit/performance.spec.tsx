import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { __forceTierForTests, capDpr, createBudgetFrameGate, createFrameGate, getPerformanceBudget } from '../../src/performance/budget';
import { AudioBufferCache } from '../../src/audio/dsp/audioBufferCache';
import { SerumLfoScope } from '../../src/ui/components/lfo/SerumLfoScope';
import { BreathEngine } from '../../src/breath/engine';
import { MockAudioContext } from '../mocks/webAudioMock';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  __forceTierForTests('high');
});

describe('Mobile performance budgets', () => {
  it('classifies an eight-core 4GB Android WebView conservatively without Capacitor injection', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 4, maxTouchPoints: 0, userAgent: 'Android' });
    __forceTierForTests(null);
    expect(getPerformanceBudget().tier).toBe('low');
    expect(capDpr(3)).toBe(1);
  });

  it('keeps desktop fidelity and bounds mobile resource usage', () => {
    expect(getPerformanceBudget()).toMatchObject({ targetFps: 60, maxGrainVoices: 32, maxGrainsPerSecond: 800 });
    __forceTierForTests('low');
    expect(getPerformanceBudget()).toMatchObject({
      targetFps: 30, uiRefreshIntervalMs: 100, maxGrainVoices: 12, sampleLoadConcurrency: 1
    });
  });

  it.each([60, 90, 120])('delivers 30fps consistently on a %iHz display', refreshRate => {
    const gate = createFrameGate(1000 / 30);
    let frames = 0;
    for (let i = 0; i < refreshRate * 10; i++) {
      if (gate(i * 1000 / refreshRate)) frames++;
    }
    expect(frames).toBeGreaterThanOrEqual(299);
    expect(frames).toBeLessThanOrEqual(301);
  });

  it('does not burst frames after a long stall', () => {
    __forceTierForTests('low');
    const gate = createBudgetFrameGate();
    expect(gate(0)).toBe(true);
    expect(gate(5000)).toBe(true);
    expect(gate(5001)).toBe(false);
  });

  it('keeps LFO time accurate when rendering skips frames', () => {
    __forceTierForTests('low');
    vi.spyOn(performance, 'now').mockReturnValue(0);
    let frame: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const { container } = render(<SerumLfoScope id="test" rate={0.25} depth={1} isPlaying width={160} />);
    for (let i = 1; i <= 61; i++) {
      act(() => frame(i * 1000 / 60));
    }
    const phase = (Number(container.querySelector('circle')?.getAttribute('cx')) - 6) / 148;
    expect(phase).toBeCloseTo((61 / 60) * 0.25, 3);
  });

  it('ticks low-tier audio without waiting for animation frames and cleans up the timer', () => {
    vi.useFakeTimers();
    __forceTierForTests('low');
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const engine = new BreathEngine();
    const tick = vi.fn();
    engine.onTick(tick);
    engine.start();
    vi.advanceTimersByTime(330);
    expect(raf).not.toHaveBeenCalled();
    expect(tick).toHaveBeenCalledTimes(11);
    engine.dispose();
    vi.advanceTimersByTime(330);
    expect(tick).toHaveBeenCalledTimes(11);
  });
});

describe('PCM cache memory ceilings', () => {
  it('evicts the least recently used buffer by bytes, not entry count', () => {
    const ctx = new MockAudioContext();
    const buffer = () => ctx.createBuffer(2, 128, 44100) as unknown as AudioBuffer;
    const cache = new AudioBufferCache(() => 2048);
    const a = buffer();
    cache.set('a', a);
    cache.set('b', buffer());
    expect(cache.get('a')).toBe(a);
    cache.set('c', buffer());
    expect(cache.has('b')).toBe(false);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('c')).toBe(true);
    cache.set('a', buffer());
    cache.set('huge', ctx.createBuffer(2, 512, 44100) as unknown as AudioBuffer);
    expect(cache.has('huge')).toBe(false);
    expect([...cache.entries()]).toHaveLength(2);
    cache.clear();
    cache.set('d', buffer());
    cache.set('e', buffer());
    expect([...cache.entries()]).toHaveLength(2);
    // Eviction drops only the cache reference, never the active source's buffer.
    expect(a.getChannelData(0)).toHaveLength(128);
  });
});
