import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MockAudioContext } from '../mocks/webAudioMock';
import { AudioEngine, DEFAULT_CHANNEL_STRIP, DEFAULT_EFFECTS_CHAIN } from '../../src/audio/engine';
import { playCueSoundAsync, clearCueSampleCache } from '../../src/audio/cue/breathCuePlayer';
import { DEFAULT_CUE_SETTINGS } from '../../src/audio/cue/breathCueConfig';
import { GranularChannel } from '../../src/audio/nodes/GranularChannel';
import { GRANULAR_SAMPLE_PRESETS } from '../../src/audio/nodes/GranularSampleLibrary';
import {
  DEFAULT_INDICATOR_OPACITY,
  DEFAULT_INDICATOR_PRECISION
} from '../../src/visuals/indicatorConfig';
import { DEFAULT_CYCLE_TRACKER_SETTINGS } from '../../src/visuals/cycleTrackerConfig';
import {
  calculateOrganicBloom,
  evaluateOrganicBreathMotion
} from '../../src/visuals/organicMotion';
import { DEFAULT_DECK_SCALE } from '../../src/ui/theme/deckScaleConfig';
import { ThemeProvider } from '../../src/ui/theme';
import { SettingsModal } from '../../src/ui/components/settings/SettingsModal';
import { HardwareDeck } from '../../src/ui/components/deck/HardwareDeck';
import { StageEnvelopeStudio } from '../../src/ui/components/mseg/StageEnvelopeStudio';
import { SignalFlowGraph } from '../../src/ui/components/deck/SignalFlowGraph';
import { GrainEnvelopeScope } from '../../src/ui/components/deck/GrainEnvelopeScope';
import { useBackDismiss, dispatchBackDismiss } from '../../src/ui/hooks/useModalDialog';
import type { SoundPreset } from '../../src/audio/presets/soundPresets';
import { DEFAULT_EQ_PARAMS, DEFAULT_ADSR_PARAMS } from '../../src/types/audio';

const renderWithTheme = (ui: React.ReactElement) =>
  render(<ThemeProvider>{ui}</ThemeProvider>);

describe('Phase 2 Should-Fix Regressions (#9-#15)', () => {
  afterEach(() => {
    cleanup();
    clearCueSampleCache();
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // =========================================================================
  // #9: Breath Cue Suspended Context Unlock & SettingsModal Full Defaults Reset
  // =========================================================================
  describe('Finding #9: Cue AudioContext resume ordering & Settings reset coverage', () => {
    it('starts resuming suspended AudioContext without blocking fetch and awaits resume before playBuffer', async () => {
      clearCueSampleCache();
      let resolveFetch!: (value: unknown) => void;
      const fetchPromise = new Promise(resolve => {
        resolveFetch = resolve;
      });
      const fetchSpy = vi.fn().mockReturnValue(fetchPromise);
      vi.stubGlobal('fetch', fetchSpy);

      let resolveResume!: () => void;
      const resumePromise = new Promise<void>(resolve => {
        resolveResume = resolve;
      });
      const events: string[] = [];

      const startMock = vi.fn(() => {
        events.push('source.start');
      });
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      (ctx as any).state = 'suspended';
      ctx.resume = vi.fn(() => {
        events.push('ctx.resume');
        (ctx as any).state = 'running';
        return resumePromise;
      });
      ctx.decodeAudioData = vi.fn(async () => {
        events.push('ctx.decodeAudioData');
        return ctx.createBuffer(2, 1024, 44100);
      });
      const origCreateBufferSource = ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource = () => {
        const node = origCreateBufferSource();
        const origStart = node.start.bind(node);
        node.start = (...args: any[]) => {
          startMock();
          return origStart(...args);
        };
        return node;
      };

      const cuePromise = playCueSoundAsync('singingBowl', 0.6, ctx as unknown as AudioContext);

      // resume() must be initiated immediately while fetch is still pending
      expect(ctx.resume).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      resolveFetch({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(16)
      });

      // Allow fetch + decodeAudioData microtasks to settle while resume is still unresolved
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(startMock).not.toHaveBeenCalled();

      resolveResume();
      await cuePromise;

      expect(startMock).toHaveBeenCalledTimes(1);
      expect(events.indexOf('ctx.resume')).toBeLessThan(events.indexOf('source.start'));
      expect(events.indexOf('ctx.decodeAudioData')).toBeLessThan(events.indexOf('source.start'));
    });

    it('SettingsModal handleResetDefaults restores indicator opacity and precision as well', () => {
      const onCueSettingsChange = vi.fn();
      const onIndicatorOpacityChange = vi.fn();
      const onIndicatorPrecisionChange = vi.fn();
      const onCycleTrackerSettingsChange = vi.fn();
      const onDeckScaleChange = vi.fn();

      renderWithTheme(
        <SettingsModal
          isOpen={true}
          onClose={vi.fn()}
          isDark={true}
          onToggleTheme={vi.fn()}
          cueSettings={{ ...DEFAULT_CUE_SETTINGS, volume: 0.9 }}
          onCueSettingsChange={onCueSettingsChange}
          indicatorOpacity={80}
          onIndicatorOpacityChange={onIndicatorOpacityChange}
          indicatorPrecision="integer"
          onIndicatorPrecisionChange={onIndicatorPrecisionChange}
          cycleTrackerSettings={{ ...DEFAULT_CYCLE_TRACKER_SETTINGS, visible: false }}
          onCycleTrackerSettingsChange={onCycleTrackerSettingsChange}
          deckScale={1.25}
          onDeckScaleChange={onDeckScaleChange}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));

      expect(onCueSettingsChange).toHaveBeenCalledWith(DEFAULT_CUE_SETTINGS);
      expect(onIndicatorOpacityChange).toHaveBeenCalledWith(DEFAULT_INDICATOR_OPACITY);
      expect(onIndicatorPrecisionChange).toHaveBeenCalledWith(DEFAULT_INDICATOR_PRECISION);
      expect(onCycleTrackerSettingsChange).toHaveBeenCalledWith(DEFAULT_CYCLE_TRACKER_SETTINGS);
      expect(onDeckScaleChange).toHaveBeenCalledWith(DEFAULT_DECK_SCALE);
    });
  });

  // =========================================================================
  // #10: HardwareDeck Idle rAF Gate & Audio Clock LFO Phase Sync
  // =========================================================================
  describe('Finding #10: HardwareDeck LFO rAF idle gating & AudioContext clock sync', () => {
    it('does not schedule HardwareDeck LFO rAF frames when stopped or when no LFO route is active, and syncs phase to getAudioCurrentTime when active', () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const getAudioCurrentTime = vi.fn(() => 1.0);
      const baseChannelStrip = {
        ...DEFAULT_CHANNEL_STRIP,
        granular: { ...DEFAULT_CHANNEL_STRIP.granular, bypass: true }
      };
      const baseEffects = {
        ...DEFAULT_EFFECTS_CHAIN,
        adsr: { ...DEFAULT_ADSR_PARAMS, bypass: true },
        lfo: { bypass: false },
        lfo1: { shape: 'sine' as const, rate: 0.25, depth: 1.0, bypass: false },
        laneAOrder: ['filter'],
        laneBOrder: []
      };

      // 1. Stopped with an LFO route -> no LFO rAF loop
      const { rerender } = renderWithTheme(
        <HardwareDeck
          channelStrip={baseChannelStrip}
          effects={baseEffects}
          modulationRoutes={{
            'filter-cutoff': { target: 'filter-cutoff', source: 'lfo1', depth: 0.5, bipolar: true }
          }}
          isPlaying={false}
          getAudioCurrentTime={getAudioCurrentTime}
        />
      );
      expect(rafSpy).not.toHaveBeenCalled();

      // 2. Playing without any active LFO route -> HardwareDeck does NOT start LFO sync rAF
      rerender(
        <ThemeProvider>
          <HardwareDeck
            channelStrip={baseChannelStrip}
            effects={baseEffects}
            modulationRoutes={{
              'filter-cutoff': { target: 'filter-cutoff', source: 'breathMacro', depth: 0.5, bipolar: true }
            }}
            isPlaying={true}
            getAudioCurrentTime={getAudioCurrentTime}
          />
        </ThemeProvider>
      );
      const beforeLfoCount = rafSpy.mock.calls.length;
      act(() => {
        for (let i = 0; i < beforeLfoCount; i++) {
          rafCallbacks[i]?.(performance.now() + 250);
        }
      });
      expect(getAudioCurrentTime).not.toHaveBeenCalled();

      // 3. Playing WITH an active LFO route -> HardwareDeck starts LFO ticker & reads getAudioCurrentTime()
      rerender(
        <ThemeProvider>
          <HardwareDeck
            channelStrip={baseChannelStrip}
            effects={baseEffects}
            modulationRoutes={{
              'filter-cutoff': { target: 'filter-cutoff', source: 'lfo1', depth: 0.5, bipolar: true }
            }}
            isPlaying={true}
            getAudioCurrentTime={getAudioCurrentTime}
          />
        </ThemeProvider>
      );
      expect(rafSpy.mock.calls.length).toBeGreaterThan(beforeLfoCount);

      act(() => {
        rafCallbacks[rafCallbacks.length - 1]?.(performance.now() + 250);
      });
      expect(getAudioCurrentTime).toHaveBeenCalled();
    });
  });

  // =========================================================================
  // #11: celestialWavetable Contract vs Dedicated Sitar Sample Preset
  // =========================================================================
  describe('Finding #11: celestialWavetable pure wavetable & sitar Acoustic preset separation', () => {
    it('keeps celestialWavetable sample-free for pure periodic synthesis and exposes sitar preset with existing asset', async () => {
      const celestial = GRANULAR_SAMPLE_PRESETS.celestialWavetable;
      expect(celestial).toBeDefined();
      expect(celestial.url).toBeUndefined();

      const sitar = GRANULAR_SAMPLE_PRESETS.sitar;
      expect(sitar).toBeDefined();
      expect(sitar.url).toBe('/audio/granular/sitar.mp3');
      expect(fs.existsSync(path.resolve('public/audio/granular/sitar.mp3'))).toBe(true);

      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const channel = new GranularChannel(ctx as unknown as AudioContext);
      (channel as any).currentSampleBuffer = { dummy: true };
      await (channel as any).loadSampleSource('celestialWavetable');
      expect((channel as any).currentSampleBuffer).toBeNull();
      expect((channel as any).currentReversedBuffer).toBeNull();
    });
  });

  // =========================================================================
  // #12: organicMotion Reused Metrics / Bloom Zero-Alloc & Live Layer Macro
  // =========================================================================
  describe('Finding #12: organicMotion zero-allocation bloom & live getLayerMacro state', () => {
    it('updates getLayerMacro dynamically across evaluations while keeping calculateOrganicBloom pure for external callers', () => {
      const first = evaluateOrganicBreathMotion('inhale', 0.1, 0.1, 1.0, 0, 0, true);
      const layerEarly = first.getLayerMacro(1, 3);

      const second = evaluateOrganicBreathMotion('inhale', 0.9, 0.9, 5.0, 0, 0, true);
      const layerLate = second.getLayerMacro(1, 3);

      // Reused metrics object avoids per-frame heap churn
      expect(second).toBe(first);
      // Late inhale must advance well past early inhale (fixes stale module globals)
      expect(layerLate).toBeGreaterThan(layerEarly + 0.5);

      // External pure helper remains non-aliasing
      const bloomA = calculateOrganicBloom('inhale', 0.5, true);
      const bloomB = calculateOrganicBloom('holdIn', 1.0, true);
      expect(bloomA).not.toBe(bloomB);
      expect(bloomB.blur).toBeGreaterThan(bloomA.blur);
    });
  });

  // =========================================================================
  // #14: LIFO Back Stack, Inline Escape Intercept, Graph Unmount & Scope Drag
  // =========================================================================
  describe('Finding #14: Mobile back stack, inline Escape intercept, SignalFlowGraph & GrainEnvelopeScope cleanup', () => {
    it('dispatches useBackDismiss handlers in strict LIFO order via __synhaleHandleBackPress and backbutton', () => {
      const outerDismiss = vi.fn();
      const innerDismiss = vi.fn();

      const Harness: React.FC<{ innerOpen: boolean }> = ({ innerOpen }) => {
        useBackDismiss(true, outerDismiss);
        useBackDismiss(innerOpen, innerDismiss);
        return null;
      };

      const { rerender, unmount } = render(<Harness innerOpen={true} />);

      const backEvent = new Event('backbutton', { cancelable: true });
      document.dispatchEvent(backEvent);
      expect(backEvent.defaultPrevented).toBe(true);
      expect(innerDismiss).toHaveBeenCalledTimes(1);
      expect(outerDismiss).not.toHaveBeenCalled();

      rerender(<Harness innerOpen={false} />);

      const handledOuter = (window as any).__synhaleHandleBackPress();
      expect(handledOuter).toBe(true);
      expect(outerDismiss).toHaveBeenCalledTimes(1);

      unmount();
      expect(dispatchBackDismiss()).toBe(false);
    });

    it('StageEnvelopeStudio Escape inside inline save/rename inputs cancels only inline mode without closing outer studio', () => {
      const onClose = vi.fn();
      renderWithTheme(
        <StageEnvelopeStudio
          isOpen={true}
          onClose={onClose}
          isDark={true}
        />
      );

      // Open Save-As inline input
      fireEvent.click(screen.getByRole('button', { name: '存为新预设' }));
      const saveInput = screen.getByPlaceholderText('预设名称...');
      fireEvent.keyDown(saveInput, { key: 'Escape' });

      expect(screen.queryByPlaceholderText('预设名称...')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      // Save a custom preset so "重命名" appears, then test Escape in rename input
      fireEvent.click(screen.getByRole('button', { name: '存为新预设' }));
      const saveInput2 = screen.getByPlaceholderText('预设名称...');
      fireEvent.change(saveInput2, { target: { value: 'Phase2 Custom Env' } });
      fireEvent.keyDown(saveInput2, { key: 'Enter' });

      fireEvent.click(screen.getByTitle('重命名当前预设'));
      const renameInput = screen.getByPlaceholderText('新名称...');
      fireEvent.keyDown(renameInput, { key: 'Escape' });

      expect(screen.queryByPlaceholderText('新名称...')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();

      // Now Escape outside inline inputs closes the studio modal cleanly
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('SignalFlowGraph removes spawned touch-drag ghost and clears timers on unmount', () => {
      vi.useFakeTimers();
      const { container, unmount } = renderWithTheme(
        <SignalFlowGraph
          channelStrip={DEFAULT_CHANNEL_STRIP as any}
          effects={{
            ...DEFAULT_EFFECTS_CHAIN,
            laneAOrder: ['filter'],
            laneBOrder: []
          } as any}
        />
      );

      const filterCard = container.querySelector('[data-effect-id="filter"]') as HTMLElement;
      expect(filterCard).toBeTruthy();

      const pointerDownEvent = new MouseEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 40
      });
      Object.defineProperty(pointerDownEvent, 'pointerType', { value: 'touch' });
      Object.defineProperty(pointerDownEvent, 'pointerId', { value: 1 });
      act(() => {
        filterCard.dispatchEvent(pointerDownEvent);
      });

      act(() => {
        vi.advanceTimersByTime(350);
      });

      // A hold only arms the gesture. Move before testing cleanup of a live drag.
      expect(document.body.querySelectorAll('[data-effect-id="filter"]')).toHaveLength(1);
      const hitTest = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => filterCard });
      try {
        fireEvent.pointerMove(filterCard, { pointerId: 1, clientX: 60, clientY: 40 });
      } finally {
        if (hitTest) Object.defineProperty(document, 'elementFromPoint', hitTest);
        else Reflect.deleteProperty(document, 'elementFromPoint');
      }

      // Floating ghost clone attached to body
      const ghosts = Array.from(document.body.querySelectorAll('[data-effect-id="filter"]'))
        .filter(el => (el as HTMLElement).style.position === 'fixed');
      expect(ghosts.length).toBe(1);

      unmount();

      const remainingGhosts = Array.from(document.body.querySelectorAll('[data-effect-id="filter"]'))
        .filter(el => (el as HTMLElement).style.position === 'fixed');
      expect(remainingGhosts.length).toBe(0);
    });

    it('GrainEnvelopeScope clears active duration drag HUD on pointerUp', () => {
      const onDurationChange = vi.fn();
      const { container } = renderWithTheme(
        <GrainEnvelopeScope duration={0.25} onDurationChange={onDurationChange} />
      );

      const durationSlider = screen.getByRole('slider', { name: 'Grain Duration' });
      fireEvent.pointerDown(durationSlider, { pointerId: 1, clientX: 50, clientY: 50 });
      expect(container.textContent).toContain('LEN 250ms');

      fireEvent.pointerUp(durationSlider, { pointerId: 1, clientX: 60, clientY: 50 });
      expect(container.textContent).not.toContain('LEN 250ms');
    });
  });

  // =========================================================================
  // #15: Preset Migration Dedup & SourceCardShell / EffectRackCard Refactor
  // =========================================================================
  describe('Finding #15: Preset load deduplication & extracted card shells parity', () => {
    it('loadSoundPreset relies cleanly on migratePreset defaults for gain, 4-band eq, and missing granular bypass', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      const legacyPreset: SoundPreset = {
        id: 'legacy-phase2-test',
        name: 'Legacy Minimal',
        nameEn: 'Legacy Minimal',
        category: 'Nature',
        badge: 'TEST',
        description: 'Legacy test preset',
        channelStrip: {
          oscA: { ...DEFAULT_CHANNEL_STRIP.oscA }
        } as any,
        effects: {
          filter: { cutoff: 900, resonance: 1.5, type: 'lowpass', bypass: false }
        } as any
      };

      engine.loadSoundPreset(legacyPreset);

      const cs = engine.getChannelStripParams();
      const fx = engine.getEffectsParams();
      expect(cs.granular?.bypass).toBe(true);
      expect(fx.gain?.value).toBe(DEFAULT_EFFECTS_CHAIN.gain?.value);
      expect(fx.gain?.softClip).toBe(DEFAULT_EFFECTS_CHAIN.gain?.softClip);
      expect(fx.eq).toEqual(DEFAULT_EQ_PARAMS);

      engine.dispose();
    });

    it('renders all 5 SourceCardShell sources and all 8 EffectRackCard modules via HardwareDeck with working controls', () => {
      const onChannelStripChange = vi.fn();
      const onEffectsChange = vi.fn();
      const onSourceRouteChange = vi.fn();

      renderWithTheme(
        <HardwareDeck
          channelStrip={DEFAULT_CHANNEL_STRIP}
          effects={{
            ...DEFAULT_EFFECTS_CHAIN,
            laneAOrder: ['gain', 'drive', 'filter', 'eq'],
            laneBOrder: ['delay', 'reverb', 'adsr', 'lfo']
          }}
          onChannelStripChange={onChannelStripChange}
          onEffectsChange={onEffectsChange}
          onSourceRouteChange={onSourceRouteChange}
        />
      );

      for (const sourceId of ['oscA', 'granular', 'oscB', 'drone', 'ambient']) {
        expect(screen.getByTestId(`sound-source-${sourceId}`)).toBeTruthy();
      }
      for (const effectId of ['gain', 'drive', 'filter', 'eq', 'delay', 'reverb', 'adsr', 'lfo']) {
        expect(screen.getByTestId(`effect-rack-slot-${effectId}`)).toBeTruthy();
      }

      // SourceCardShell route selector wiring
      fireEvent.click(screen.getByTestId('route-toggle-oscA-laneB'));
      expect(onSourceRouteChange).toHaveBeenCalledWith('oscA', 'laneB');

      // SourceCardShell bypass wiring
      fireEvent.click(screen.getByRole('button', { name: 'OSC A Bypass' }));
      expect(onChannelStripChange).toHaveBeenCalledWith({
        oscA: { bypass: !DEFAULT_CHANNEL_STRIP.oscA.bypass }
      });

      // EffectRackCard extra header control (SOFT-CLIP) + bypass toggle wiring
      fireEvent.click(screen.getByRole('button', { name: 'Toggle Soft-Clip Protection' }));
      expect(onEffectsChange).toHaveBeenCalledWith({
        gain: { softClip: !(DEFAULT_EFFECTS_CHAIN.gain?.softClip ?? true) }
      });

      fireEvent.click(screen.getByRole('button', { name: 'EQ Bypass' }));
      expect(onEffectsChange).toHaveBeenCalledWith({
        eq: { ...DEFAULT_EQ_PARAMS, bypass: !DEFAULT_EQ_PARAMS.bypass }
      });
    });
  });
});
