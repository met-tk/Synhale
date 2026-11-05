import { afterEach, describe, expect, it, vi } from 'vitest';
import { __forceTierForTests } from '../../../src/performance/budget';
import { prewarmAllAudioSamples } from '../../../src/audio/prewarmAudio';
import { loadRealAmbientAudioBuffer } from '../../../src/audio/nodes/AmbientSoundscapeLibrary';
import { loadGranularSampleBuffer } from '../../../src/audio/nodes/GranularSampleLibrary';
import { loadRealNoiseBuffer } from '../../../src/audio/dsp/pinkNoise';
import { DEFAULT_CHANNEL_STRIP } from '../../../src/audio/engine';

vi.mock('../../../src/audio/nodes/AmbientSoundscapeLibrary', () => ({
  loadRealAmbientAudioBuffer: vi.fn(),
  LEGACY_AMBIENT_MAP: {}
}));
vi.mock('../../../src/audio/nodes/GranularSampleLibrary', () => ({
  loadGranularSampleBuffer: vi.fn(),
  GRANULAR_SAMPLE_PRESETS: { handpan: { url: 'handpan.mp3' }, tibetanChimes: { url: 'bowl.mp3' } }
}));
vi.mock('../../../src/audio/dsp/pinkNoise', () => ({ loadRealNoiseBuffer: vi.fn() }));

afterEach(() => { vi.resetAllMocks(); __forceTierForTests('high'); });

describe('Budgeted audio prewarm', () => {
  it('stops queued loads when the audio context is disposed', async () => {
    __forceTierForTests('low');
    const ctx = { state: 'running' };
    vi.mocked(loadRealAmbientAudioBuffer).mockImplementation(async () => {
      ctx.state = 'closed';
      return null;
    });
    const progress = vi.fn();
    await prewarmAllAudioSamples(ctx as BaseAudioContext, progress);
    expect(loadRealAmbientAudioBuffer).toHaveBeenCalledOnce();
    expect(loadGranularSampleBuffer).not.toHaveBeenCalled();
    expect(loadRealNoiseBuffer).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ currentLabel: 'ready' }));
  });

  it.each([['low', 1], ['medium', 2], ['high', 4]] as const)('limits %s prewarm to %i concurrent loads', async (tier, concurrency) => {
    __forceTierForTests(tier);
    let active = 0;
    let peak = 0;
    const load = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 0));
      active--;
      return null;
    };
    vi.mocked(loadRealAmbientAudioBuffer).mockImplementation(load);
    vi.mocked(loadGranularSampleBuffer).mockImplementation(load);
    vi.mocked(loadRealNoiseBuffer).mockImplementation(load);
    const progress = vi.fn();
    await prewarmAllAudioSamples({} as BaseAudioContext, progress, {
      ...DEFAULT_CHANNEL_STRIP,
      granular: { ...DEFAULT_CHANNEL_STRIP.granular!, sampleId: 'handpan' },
      ambient: { ...DEFAULT_CHANNEL_STRIP.ambient!, sampleId: 'gentleRain' },
      oscB: { ...DEFAULT_CHANNEL_STRIP.oscB, noiseType: 'brown' }
    });
    expect(peak).toBe(concurrency);
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 1, currentLabel: 'ready' }));
    if (tier !== 'high') {
      expect(loadRealAmbientAudioBuffer).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'gentleRain');
      expect(loadGranularSampleBuffer).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'handpan');
      expect(loadRealNoiseBuffer).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'brown');
      expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ completed: 3, total: 3 }));
    }
  });
});
