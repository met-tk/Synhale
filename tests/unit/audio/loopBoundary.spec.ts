import { afterEach, describe, expect, it, vi } from 'vitest';
import { fadeLoopBoundary } from '../../../src/audio/dsp/loopBoundary';
import { equalizeBufferLoudness } from '../../../src/audio/nodes/AmbientSoundscapeLibrary';
import { generateWhiteNoiseBuffer } from '../../../src/audio/dsp/pinkNoise';
import { __forceTierForTests } from '../../../src/performance/budget';
import { MockAudioContext } from '../../mocks/webAudioMock';

afterEach(() => {
  vi.useRealTimers();
  __forceTierForTests('high');
});

describe('Recording loop splice protection', () => {
  it('removes endpoint discontinuities without modifying the body of the recording', () => {
    const data = new Float32Array(48000).fill(0.5);
    data[data.length - 1] = -0.5;
    fadeLoopBoundary(data, 48000);
    expect(data[0]).toBe(0);
    expect(Math.abs(data[data.length - 1])).toBe(0);
    expect(data[240]).toBe(0.5);
    expect(data[24000]).toBe(0.5);
    expect(data[1]).toBeLessThan(0.003);
  });

  it.each([0, 1, 2, 128])('handles short %i-sample buffers without invalid values', length => {
    const data = new Float32Array(length).fill(0.5);
    fadeLoopBoundary(data, 44100);
    expect([...data].every(Number.isFinite)).toBe(true);
  });

  it('protects both channels of generated noise loops', () => {
    const ctx = new MockAudioContext();
    const buffer = generateWhiteNoiseBuffer(ctx as unknown as BaseAudioContext, 1);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      expect(Math.abs(data[0] - data[data.length - 1])).toBe(0);
    }
  });

  it('yields the mobile main thread during long normalization and preserves the high-tier result', async () => {
    vi.useFakeTimers();
    const ctx = new MockAudioContext();
    const makeBuffer = () => {
      const buffer = ctx.createBuffer(2, 131072, 44100);
      for (let channel = 0; channel < 2; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * 0.1) * 0.3;
      }
      return buffer as unknown as AudioBuffer;
    };
    const desktop = makeBuffer();
    await equalizeBufferLoudness(desktop);
    __forceTierForTests('low');
    const mobile = makeBuffer();
    let done = false;
    const pending = equalizeBufferLoudness(mobile).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.runAllTimersAsync();
    await pending;
    for (let channel = 0; channel < 2; channel++) {
      expect(mobile.getChannelData(channel)).toEqual(desktop.getChannelData(channel));
      expect(mobile.getChannelData(channel)[0]).toBe(0);
      expect(Math.abs(mobile.getChannelData(channel)[mobile.length - 1])).toBe(0);
    }
  });
});
