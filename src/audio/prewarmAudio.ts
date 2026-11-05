/**
 * Synhale 2 - Audio Preload Orchestrator
 *
 * Coordinates eager loading of all real-recorded sample libraries so that the very first
 * playback session is free of "silent buffer → real buffer" crossfade artifacts and of
 * any decoding-induced main-thread jank (a known cause of audio glitches on Android WebView).
 *
 * Strategy:
 *  - Mobile tiers warm only the selected playback path
 *  - High tier additionally warms primary ambient, stock grains and noise
 *  - Bound concurrent decodes to the device budget
 *  - Report aggregate progress (0..1) so the UI can render a deterministic loading bar
 *  - Never reject: individual failures are tolerated (the lazy fallback path still works)
 */

import { loadRealAmbientAudioBuffer } from './nodes/AmbientSoundscapeLibrary';
import { loadGranularSampleBuffer, GRANULAR_SAMPLE_PRESETS } from './nodes/GranularSampleLibrary';
import { loadRealNoiseBuffer } from './dsp/pinkNoise';
import { getPerformanceBudget } from '../performance/budget';
import type { ChannelStripParams } from '../types/audio';

export interface PrewarmProgress {
  /** 0..1 overall progress */
  progress: number;
  /** Number of items finished so far */
  completed: number;
  /** Total number of items scheduled */
  total: number;
  /** Short human-readable label of the item currently loading (best-effort) */
  currentLabel: string;
}

const PRIMARY_AMBIENT_IDS = [
  'oceanTide',
  'gentleRain',
  'forestStream',
  'canopyBreeze',
  'cozyFire',
  'summerCrickets'
] as const;

const NOISE_TYPES = ['pink', 'white', 'brown', 'violet'] as const;

/**
 * Eagerly preloads every sample the default playback path might touch.
 * Resolves when all buffers are in cache (or have permanently failed).
 *
 * Safe to call multiple times — underlying libraries already dedupe in-flight loads
 * and skip cached entries.
 */
export async function prewarmAllAudioSamples(
  ctx: BaseAudioContext,
  onProgress?: (p: PrewarmProgress) => void,
  channelStrip?: ChannelStripParams
): Promise<void> {
  // 低端设备只预热默认播放路径,其余样本首次使用时惰性解码
  const budget = getPerformanceBudget();
  const granularIds = budget.tier === 'high'
    ? Object.keys(GRANULAR_SAMPLE_PRESETS).filter(id => GRANULAR_SAMPLE_PRESETS[id].url)
    : [channelStrip?.granular?.sampleId ?? 'tibetanChimes'];
  const ambientIds = budget.tier === 'high'
    ? PRIMARY_AMBIENT_IDS
    : [channelStrip?.ambient?.sampleId ?? 'oceanTide'];
  const noiseTypes = budget.tier === 'high' ? NOISE_TYPES : [channelStrip?.oscB.noiseType ?? 'pink'] as const;
  const total = ambientIds.length + granularIds.length + noiseTypes.length;
  let completed = 0;

  const report = (label: string) => {
    onProgress?.({
      progress: total === 0 ? 1 : completed / total,
      completed,
      total,
      currentLabel: label
    });
  };

  const runOne = async (label: string, task: () => Promise<unknown>) => {
    report(label);
    try {
      await task();
    } catch (error) {
      console.warn(`Audio prewarm failed: ${label}`, error);
    } finally {
      completed++;
      report(label);
    }
  };

  const jobs: Array<() => Promise<void>> = [];

  for (const id of ambientIds) {
    jobs.push(() => runOne(`ambient:${id}`, async () => {
      await loadRealAmbientAudioBuffer(ctx, id);
    }));
  }

  for (const id of granularIds) {
    jobs.push(() => runOne(`granular:${id}`, async () => {
      await loadGranularSampleBuffer(ctx, id);
    }));
  }

  for (const t of noiseTypes) {
    jobs.push(() => runOne(`noise:${t}`, async () => {
      await loadRealNoiseBuffer(ctx, t);
    }));
  }

  let nextJob = 0;
  await Promise.all(Array.from({ length: Math.min(budget.sampleLoadConcurrency, jobs.length) }, async () => {
    while (nextJob < jobs.length) {
      if (ctx.state === 'closed') return;
      const job = jobs[nextJob++];
      await job();
    }
  }));

  if (ctx.state === 'closed') return;
  onProgress?.({
    progress: 1,
    completed: total,
    total,
    currentLabel: 'ready'
  });
}
