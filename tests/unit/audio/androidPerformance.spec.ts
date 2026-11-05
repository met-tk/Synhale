import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../../src/audio/engine';
import { GranularChannel } from '../../../src/audio/nodes/GranularChannel';
import { clearGranularSampleCache, loadGranularSampleBuffer } from '../../../src/audio/nodes/GranularSampleLibrary';
import { __forceTierForTests, getPerformanceBudget } from '../../../src/performance/budget';
import { MockAudioContext, MockGainNode } from '../../mocks/webAudioMock';

type Voice = { vcaGain: MockGainNode; stopTime: number; stealing?: boolean };
type GrainInternals = {
  activeVoices: Set<Voice>;
  scheduleParticles(): void;
  stealVoice(voice: Voice, time: number): void;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(512))));
  clearGranularSampleCache();
});
afterEach(() => {
  clearGranularSampleCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  __forceTierForTests('high');
});

describe('Android audio scheduling', () => {
  it.each(['low', 'medium', 'high'] as const)('bounds %s grain nodes during sustained maximum-rate playback', tier => {
    __forceTierForTests(tier);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const ctx = new MockAudioContext({ sampleRate: 16000 });
    const channel = new GranularChannel(ctx as unknown as BaseAudioContext);
    const internal = channel as unknown as GrainInternals;
    channel.setParams({ rate: 200, density: 32, duration: 10, spray: 4, probability: 1, timingJitter: 0 });
    channel.start();
    const max = getPerformanceBudget().maxGrainVoices;
    let peak = 0;
    for (let i = 0; i < 250; i++) {
      ctx.advanceTime(0.04);
      internal.scheduleParticles();
      peak = Math.max(peak, internal.activeVoices.size);
      expect(internal.activeVoices.size).toBeLessThanOrEqual(max + 4);
    }
    expect(peak).toBeGreaterThan(0);
    expect(channel.getParams()).toMatchObject({ rate: 200, density: 32, spray: 4 });
    channel.setParams({ probability: 0 });
    ctx.advanceTime(20);
    internal.scheduleParticles();
    expect(internal.activeVoices.size).toBe(0);
    channel.dispose();
  });

  it('holds the scheduled envelope at a future steal time and never steals the same voice twice', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const ctx = new MockAudioContext();
    const channel = new GranularChannel(ctx as unknown as BaseAudioContext);
    channel.setParams({ probability: 1, duration: 1, rate: 1, timingJitter: 0 });
    channel.start();
    const internal = channel as unknown as GrainInternals;
    const voice = [...internal.activeVoices][0];
    const level = voice.vcaGain.gain.getValueAtTime(0.05);
    const hold = vi.spyOn(voice.vcaGain.gain, 'cancelAndHoldAtTime');
    internal.stealVoice(voice, 0.05);
    internal.stealVoice(voice, 0.06);
    expect(hold).toHaveBeenCalledExactlyOnceWith(0.05);
    expect(voice.vcaGain.gain.getValueAtTime(0.05)).toBeCloseTo(level, 6);
    expect(voice.stopTime).toBeCloseTo(0.061);
    channel.dispose();
  });

  it('honors future starts and skips stale grains after a main-thread stall', () => {
    __forceTierForTests('low');
    const ctx = new MockAudioContext();
    const channel = new GranularChannel(ctx as unknown as BaseAudioContext);
    channel.setParams({ rate: 60, probability: 1, timingJitter: 0, duration: 0.05 });
    channel.start(0.5);
    expect(channel.getActiveVisualGrains()).toHaveLength(0);
    ctx.advanceTime(0.4);
    const internal = channel as unknown as GrainInternals;
    internal.scheduleParticles();
    expect(channel.getActiveVisualGrains().every(grain => grain.startTime >= 0.5)).toBe(true);
    ctx.advanceTime(5);
    internal.scheduleParticles();
    const grains = channel.getActiveVisualGrains();
    expect(grains.length).toBeGreaterThan(0);
    expect(grains.every(grain => grain.startTime >= ctx.currentTime)).toBe(true);
    channel.dispose();
  });

  it('fades sounding grains on bypass and keeps not-yet-started grains silent', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const ctx = new MockAudioContext();
    const channel = new GranularChannel(ctx as unknown as BaseAudioContext);
    channel.setParams({ probability: 1, duration: 1, rate: 20, timingJitter: 0 });
    channel.start();
    ctx.advanceTime(0.03);
    const internal = channel as unknown as GrainInternals;
    const voices = [...internal.activeVoices];
    const sounding = voices[0];
    const queued = voices[1];
    const level = sounding.vcaGain.gain.getValueAtTime(ctx.currentTime);
    expect(level).toBeGreaterThan(0);
    channel.setParams({ bypass: true });
    expect(sounding.vcaGain.gain.getValueAtTime(ctx.currentTime)).toBeCloseTo(level);
    expect(queued.vcaGain.gain.getValueAtTime(ctx.currentTime)).toBe(0);
    expect(internal.activeVoices.size).toBeGreaterThan(0);
    ctx.advanceTime(0.02);
    expect(internal.activeVoices.size).toBe(0);
    expect(channel.getActiveVisualGrains()).toHaveLength(0);
    channel.dispose();
  });

  it('fits a complete envelope inside the sample at extreme pitch near the end', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const ctx = new MockAudioContext();
    const buffer = ctx.createBuffer(2, 44100, ctx.sampleRate);
    vi.spyOn(ctx, 'decodeAudioData').mockResolvedValue(buffer);
    await loadGranularSampleBuffer(ctx as unknown as BaseAudioContext, 'handpan');
    const channel = new GranularChannel(ctx as unknown as BaseAudioContext);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    channel.setParams({ probability: 1, position: 0.995, octave: 4, harmonic: 16, reverseChance: 0, rate: 1 });
    channel.start();
    const grain = channel.getActiveVisualGrains()[0];
    expect(grain).toBeDefined();
    const sourceEnd = grain.sampleOffset! * buffer.duration + grain.duration! * grain.playbackRate!;
    expect(sourceEnd).toBeLessThanOrEqual(buffer.duration - 0.0049);
    expect(grain.duration).toBeGreaterThanOrEqual(0.015);
    channel.dispose();
  });

  it('requests a playback latency buffer on low-tier devices without forcing sample rate', async () => {
    __forceTierForTests('low');
    const options: Array<AudioContextOptions | undefined> = [];
    class TestContext extends MockAudioContext {
      constructor(value?: AudioContextOptions) { super(value); options.push(value); }
    }
    vi.stubGlobal('AudioContext', TestContext);
    const engine = new AudioEngine();
    try {
      await engine.init({ muted: true });
      expect(options).toEqual([{ latencyHint: 'playback' }]);
    } finally {
      engine.dispose();
    }
  });
});

describe('Granular decode deduplication', () => {
  it('shares concurrent decodes and does not eagerly allocate a reverse PCM copy', async () => {
    const ctx = new MockAudioContext();
    const buffer = ctx.createBuffer(2, 1024, ctx.sampleRate);
    const decode = vi.spyOn(ctx, 'decodeAudioData').mockResolvedValue(buffer);
    const allocate = vi.spyOn(ctx, 'createBuffer');
    const audioCtx = ctx as unknown as BaseAudioContext;
    const result = await Promise.all([
      loadGranularSampleBuffer(audioCtx, 'handpan'),
      loadGranularSampleBuffer(audioCtx, 'handpan'),
      loadGranularSampleBuffer(audioCtx, 'handpan')
    ]);
    expect(decode).toHaveBeenCalledOnce();
    expect(result.every(value => value === buffer)).toBe(true);
    expect(allocate).not.toHaveBeenCalled();
  });

  it('does not repopulate cleared caches from a late decode', async () => {
    const ctx = new MockAudioContext();
    const buffer = ctx.createBuffer(2, 1024, ctx.sampleRate);
    let finish!: (value: typeof buffer) => void;
    const decode = vi.spyOn(ctx, 'decodeAudioData')
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(buffer);
    const audioCtx = ctx as unknown as BaseAudioContext;
    const first = loadGranularSampleBuffer(audioCtx, 'handpan');
    for (let i = 0; i < 10 && !finish; i++) await Promise.resolve();
    expect(finish).toBeDefined();
    clearGranularSampleCache();
    finish(buffer);
    await first;
    await loadGranularSampleBuffer(audioCtx, 'handpan');
    expect(decode).toHaveBeenCalledTimes(2);
  });
});
