import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MockAudioContext } from '../mocks/webAudioMock';
import { AudioEngine, DEFAULT_CHANNEL_STRIP } from '../../src/audio/engine';
import { EffectChainManager } from '../../src/audio/nodes/EffectChainManager';
import { GainModule } from '../../src/audio/nodes/GainModule';
import { getSoundPresetById, migratePreset, SoundPreset } from '../../src/audio/presets/soundPresets';
import { getUserPresets, saveUserPreset } from '../../src/audio/storage/userPresets';
import {
  isMobileRuntime,
  getPerformanceBudget,
  __forceTierForTests
} from '../../src/performance/budget';
import {
  DEFAULT_SOURCE_ROUTES,
  generateNextEffectInstanceId,
  validateAddEffectToLane
} from '../../src/types/audio';
import { BottomSheetDrawer } from '../../src/ui/components/drawer/BottomSheetDrawer';
import { OscACard } from '../../src/ui/components/deck/OscACard';
import App from '../../src/App';

describe('Phase 1 Must-Fix Regressions (#1-#8)', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    __forceTierForTests(null);
    vi.restoreAllMocks();
  });

  // =========================================================================
  // #1: Built-in Singleton Effects Preserved + Dynamic Clones Disposed
  // =========================================================================
  describe('Finding #1: Staging Bay singleton preservation & ID collision guard', () => {
    it('does NOT dispose built-in singletons (reverb/filter/adsr) when detached and preserves staged state', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      const reverbDisposeSpy = vi.spyOn(engine.reverb, 'dispose');
      const filterDisposeSpy = vi.spyOn(engine.filter, 'dispose');
      const adsrDisposeSpy = vi.spyOn(engine.adsr, 'dispose');

      engine.updateEffects({
        laneBOrder: ['filter', 'reverb', 'adsr']
      });
      engine.updateEffects({
        reverb: { mix: 0.77, decayTime: 5.5, bypass: false }
      });

      engine.removeEffectFromLane('laneB', 'reverb', { preserveState: true });
      engine.removeEffectFromLane('laneB', 'filter', { preserveState: true });
      engine.removeEffectFromLane('laneB', 'adsr', { preserveState: true });

      expect(reverbDisposeSpy).not.toHaveBeenCalled();
      expect(filterDisposeSpy).not.toHaveBeenCalled();
      expect(adsrDisposeSpy).not.toHaveBeenCalled();
      expect(engine.getEffectModuleParams('reverb')?.mix).toBeCloseTo(0.77, 4);

      engine.addEffectToLane('laneA', 'reverb');
      expect(engine.getLaneEffectOrder('laneA')).toContain('reverb');
      expect((engine.reverb as any).isDisposed).toBe(false);

      // Even without preserveState, built-in singletons must remain reusable
      engine.removeEffectFromLane('laneA', 'reverb');
      expect(reverbDisposeSpy).not.toHaveBeenCalled();
      engine.addEffectToLane('laneB', 'reverb');
      expect(engine.getLaneEffectOrder('laneB')).toContain('reverb');

      engine.dispose();
    });

    it('preserves staged clone params until disposeEffectInstance permanently discards them and guards staging ID collisions', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      engine.addEffectToLane('laneB', 'filter_2');
      engine.updateEffects({ instances: { filter_2: { cutoff: 1450, resonance: 2.2, bypass: false } } });
      const cloneNode = (engine as any).effectModules.get('filter_2');
      expect(cloneNode).toBeDefined();
      const cloneDisposeSpy = vi.spyOn(cloneNode, 'dispose');

      // Stage clone: detaches and disposes audio node, keeps staged params for unstage
      engine.removeEffectFromLane('laneB', 'filter_2', { preserveState: true });
      expect(cloneDisposeSpy).toHaveBeenCalledTimes(1);
      expect((engine as any).effectModules.has('filter_2')).toBe(false);
      expect(engine.getEffectModuleParams('filter_2')?.cutoff).toBe(1450);

      // Updating unrelated/staged params must NOT recreate filter_2 on the audio graph
      engine.updateEffects({ masterGain: 0.75, instances: { filter_2: { cutoff: 1600 } } });
      expect((engine as any).effectModules.has('filter_2')).toBe(false);
      expect(engine.getEffectModuleParams('filter_2')?.cutoff).toBe(1600);

      // Discard from Staging Bay: wipes remaining staged params and prevents zombie resurrection
      engine.disposeEffectInstance('filter_2');
      expect((engine as any).effectModuleParams.has('filter_2')).toBe(false);
      expect(engine.getEffectModuleParams('filter_2')?.cutoff).toBe(2400);

      engine.updateEffects({
        masterGain: 0.65,
        filter_2: { cutoff: 900 } as any,
        instances: { filter_2: { cutoff: 900 } }
      });
      expect((engine as any).effectModules.has('filter_2')).toBe(false);
      expect((engine as any).effectModuleParams.has('filter_2')).toBe(false);

      // Staging bay IDs count against global limit and prevent ID collisions
      const checkGlobalLimit = validateAddEffectToLane(
        'filter',
        'laneA',
        ['filter', 'filter_3'],
        ['filter_4'],
        ['filter_2']
      );
      expect(checkGlobalLimit.allowed).toBe(false);

      const nextId = generateNextEffectInstanceId('filter', ['filter', 'filter_2']);
      expect(nextId).toBe('filter_3');

      engine.dispose();
    });
  });

  // =========================================================================
  // #2: Preset Hydration, Cloned Sources, & Dual-Bus Sync
  // =========================================================================
  describe('Finding #2: Preset cloned sources hydration & dual-bus sync', () => {
    it('preserves cloned source instances, sourceOrder, sourceRoutes, and laneBOrder across migratePreset and userPresets storage', () => {
      localStorage.clear();
      const basePreset = getSoundPresetById('deep-ocean')!;
      const presetWithClones: SoundPreset = {
        ...JSON.parse(JSON.stringify(basePreset)),
        channelStrip: {
          ...JSON.parse(JSON.stringify(basePreset.channelStrip)),
          sourceOrder: ['oscA', 'oscA_2', 'granular'],
          instances: {
            oscA_2: {
              ...DEFAULT_CHANNEL_STRIP.oscA,
              gain: 0.42,
              harmonics: 0.33,
              bypass: false
            }
          }
        },
        effects: {
          ...JSON.parse(JSON.stringify(basePreset.effects)),
          sourceRoutes: {
            ...DEFAULT_SOURCE_ROUTES,
            oscA_2: 'laneB'
          },
          laneAOrder: ['filter', 'drive'],
          laneBOrder: ['delay']
        }
      };

      const migrated = migratePreset(presetWithClones);
      expect(migrated.channelStrip.sourceOrder).toEqual(['oscA', 'oscA_2', 'granular']);
      expect(migrated.channelStrip.instances?.oscA_2?.gain).toBeCloseTo(0.42, 4);
      expect(migrated.effects.sourceRoutes?.oscA_2).toBe('laneB');
      expect(migrated.effects.laneBOrder).toEqual(['delay']);

      // Persist raw tampered clone payload directly to localStorage so getUserPresets runs sanitizePreset
      localStorage.setItem(
        'synhale_user_presets_v1',
        JSON.stringify([
          {
            ...migrated,
            id: 'user-clone-test',
            channelStrip: {
              ...migrated.channelStrip,
              instances: {
                ...migrated.channelStrip.instances,
                invalid_id: { gain: 1 }
              }
            },
            effects: {
              ...migrated.effects,
              sourceRoutes: {
                ...migrated.effects.sourceRoutes,
                oscA_2: 'laneB',
                evil_key: 'laneA'
              }
            }
          }
        ])
      );

      const loaded = getUserPresets();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].channelStrip.instances?.oscA_2?.harmonics).toBeCloseTo(0.33, 4);
      expect(loaded[0].channelStrip.instances?.invalid_id).toBeUndefined();
      expect(loaded[0].effects.sourceRoutes?.oscA_2).toBe('laneB');
      expect((loaded[0].effects.sourceRoutes as any).evil_key).toBeUndefined();
      expect(loaded[0].effects.laneBOrder).toEqual(['delay']);

      // Save via saveUserPreset round-trip as well
      localStorage.clear();
      const saved = saveUserPreset({
        name: 'Clone Roundtrip',
        channelStrip: migrated.channelStrip,
        effects: migrated.effects
      });
      const savedList = getUserPresets();
      expect(saved.id).toBe(savedList[0].id);
      expect(savedList[0].effects.sourceRoutes?.oscA_2).toBe('laneB');
    });

    it('clears stale Bus B effects via reorderLaneEffects("laneB", []) while keeping EffectChainManager.reorderEffects([]) semantics', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const chain = new EffectChainManager(ctx as unknown as AudioContext);
      chain.addEffect(new GainModule(ctx as unknown as AudioContext, 'gain_a'));
      chain.reorderEffects([]);
      expect(chain.getOrder()).toEqual(['gain_a']);

      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      engine.addEffectToLane('laneB', 'gain_2');
      expect(engine.getLaneEffectOrder('laneB')).toContain('gain_2');

      engine.reorderLaneEffects('laneB', []);
      expect(engine.getLaneEffectOrder('laneB')).toEqual([]);
      expect((engine as any).effectChainB.getOrder()).toEqual([]);

      engine.dispose();
    });

    it('reconciles cloned sources and clears stale Bus B modules on loadSoundPreset', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      engine.addSoundSource('oscA_2', 'oscA', { ...DEFAULT_CHANNEL_STRIP.oscA, gain: 0.5 }, 'laneB');
      engine.addEffectToLane('laneB', 'delay_2');
      expect((engine as any).sources.has('oscA_2')).toBe(true);
      expect(engine.getLaneEffectOrder('laneB')).toContain('delay_2');

      const basePreset = getSoundPresetById('deep-ocean')!;
      const presetEmptyLaneB: SoundPreset = {
        ...JSON.parse(JSON.stringify(basePreset)),
        effects: {
          ...JSON.parse(JSON.stringify(basePreset.effects)),
          laneAOrder: ['filter'],
          laneBOrder: []
        }
      };

      engine.loadSoundPreset(presetEmptyLaneB);
      expect((engine as any).sources.has('oscA_2')).toBe(false);
      expect(engine.getLaneEffectOrder('laneB')).toEqual([]);

      const presetWithClone: SoundPreset = {
        ...presetEmptyLaneB,
        channelStrip: {
          ...JSON.parse(JSON.stringify(presetEmptyLaneB.channelStrip)),
          sourceOrder: ['oscA', 'oscA_2'],
          instances: {
            oscA_2: { ...DEFAULT_CHANNEL_STRIP.oscA, gain: 0.61, bypass: false }
          }
        },
        effects: {
          ...presetEmptyLaneB.effects,
          sourceRoutes: { ...DEFAULT_SOURCE_ROUTES, oscA_2: 'laneB' },
          laneBOrder: ['delay']
        }
      };

      engine.loadSoundPreset(presetWithClone);
      expect((engine as any).sources.has('oscA_2')).toBe(true);
      expect(engine.getSourceRoutes().oscA_2).toBe('laneB');
      expect(engine.getLaneEffectOrder('laneB')).toEqual(['delay']);

      engine.dispose();
    });
  });

  // =========================================================================
  // #3 & #5: Desktop vs Mobile Runtime Classification & Visibility Behavior
  // =========================================================================
  describe('Findings #3 & #5: Runtime platform detection & desktop background playback', () => {
    const originalUa = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent');
    const originalMem = Object.getOwnPropertyDescriptor(navigator, 'deviceMemory');
    const originalCores = Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency');
    const originalTouch = Object.getOwnPropertyDescriptor(Navigator.prototype, 'maxTouchPoints');
    const originalAudioCtx = (window as any).AudioContext;

    const restoreEnv = () => {
      if (originalUa) Object.defineProperty(Navigator.prototype, 'userAgent', originalUa);
      if (originalMem) {
        Object.defineProperty(navigator, 'deviceMemory', originalMem);
      } else {
        delete (navigator as any).deviceMemory;
      }
      if (originalCores) Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', originalCores);
      if (originalTouch) Object.defineProperty(Navigator.prototype, 'maxTouchPoints', originalTouch);
      delete (window as any).electronAPI;
      (window as any).AudioContext = originalAudioCtx;
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      __forceTierForTests(null);
    };

    afterEach(() => {
      restoreEnv();
    });

    it('treats Firefox/Safari undefined deviceMemory and Windows touch laptops as desktop high/medium tier rather than low mobile', () => {
      Object.defineProperty(Navigator.prototype, 'userAgent', {
        configurable: true,
        get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0'
      });
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: undefined });
      Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { configurable: true, get: () => 8 });
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 0 });

      __forceTierForTests(null);
      expect(isMobileRuntime()).toBe(false);
      expect(getPerformanceBudget().tier).toBe('high');

      // Touch-enabled Windows laptop must stay desktop
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 10 });
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 16 });
      __forceTierForTests(null);
      expect(isMobileRuntime()).toBe(false);
      expect(getPerformanceBudget().tier).toBe('high');

      // 8-core 4GB Android mobile device stays 'low'
      Object.defineProperty(Navigator.prototype, 'userAgent', {
        configurable: true,
        get: () => 'Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 Mobile Safari/537.36'
      });
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 4 });
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 });
      __forceTierForTests(null);
      expect(isMobileRuntime()).toBe(true);
      expect(getPerformanceBudget().tier).toBe('low');
    });

    it('does NOT suspend AudioEngine when desktop tab goes hidden during playback', async () => {
      Object.defineProperty(Navigator.prototype, 'userAgent', {
        configurable: true,
        get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      });
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 0 });
      (window as any).AudioContext = MockAudioContext;

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        scale: vi.fn(),
        resetTransform: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        closePath: vi.fn(),
        setLineDash: vi.fn(),
        createLinearGradient: vi.fn().mockReturnValue({ addColorStop: vi.fn() }),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 1024, height: 768, top: 0, left: 0, right: 1024, bottom: 768
      } as DOMRect);

      const suspendSpy = vi.spyOn(AudioEngine.prototype, 'suspend');

      render(React.createElement(App, null));
      const playBtn = screen.getByLabelText(/呼吸倒计时/);
      await act(async () => {
        fireEvent.click(playBtn);
        await Promise.resolve();
      });

      await act(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(suspendSpy).not.toHaveBeenCalled();

      await act(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    });
  });

  // =========================================================================
  // #4: BottomSheetDrawer Portal Escapes Transformed Ancestor
  // =========================================================================
  describe('Finding #4: BottomSheetDrawer Portal escaping transform scale', () => {
    it('portals dialog to document.body outside transformed ancestor when open and renders null when closed', () => {
      const items = [{ id: 'item-1', label: 'Test Item', description: 'Sample' }];
      const { rerender } = render(
        <div data-testid="scaled-container" style={{ transform: 'scale(0.8)' }}>
          <BottomSheetDrawer
            isOpen={false}
            onClose={vi.fn()}
            title="Test Drawer"
            items={items}
            selectedId="item-1"
            onSelect={vi.fn()}
          />
        </div>
      );

      expect(screen.queryByRole('dialog')).toBeNull();

      rerender(
        <div data-testid="scaled-container" style={{ transform: 'scale(0.8)' }}>
          <BottomSheetDrawer
            isOpen={true}
            onClose={vi.fn()}
            title="Test Drawer"
            items={items}
            selectedId="item-1"
            onSelect={vi.fn()}
          />
        </div>
      );

      const scaled = screen.getByTestId('scaled-container');
      const dialog = screen.getByRole('dialog');
      expect(document.body.contains(dialog)).toBe(true);
      expect(scaled.contains(dialog)).toBe(false);
    });
  });

  // =========================================================================
  // #6: OscACard Detune Separation, Unique DOM IDs & Fake Mod Removal
  // =========================================================================
  describe('Finding #6: OscACard fine/unisonDetune separation & unique DOM IDs', () => {
    it('keeps fine/detune and unisonDetune decoupled, assigns unique DOM IDs, and removes fake mod long-presses', () => {
      const handleStripChange = vi.fn();
      const setActiveModTarget = vi.fn();
      const strip = {
        ...DEFAULT_CHANNEL_STRIP,
        oscA: { ...DEFAULT_CHANNEL_STRIP.oscA, fine: 12, detune: 12, unisonDetune: 0.42 }
      };

      const { container } = render(
        <OscACard
          sourceId="oscA"
          channelStrip={strip}
          onChannelStripChange={handleStripChange}
          activeSourceRoutes={{ ...DEFAULT_SOURCE_ROUTES }}
          onSourceRouteChange={vi.fn()}
          modulationRoutes={{}}
          computeLiveModOffset={() => 0}
          setActiveModTarget={setActiveModTarget}
          isDark={true}
          onSourceDragStart={() => () => {}}
          onDragEnd={() => {}}
          onOpenWavetableDrawer={() => {}}
        />
      );

      // Zero duplicate DOM IDs inside OscACard
      const idElements = Array.from(container.querySelectorAll('[id]')).map(el => el.id);
      expect(new Set(idElements).size).toBe(idElements.length);
      expect(idElements).toContain('osca-gain');
      expect(idElements).toContain('osca-level-fader');
      expect(idElements).toContain('osca-fine');
      expect(idElements).toContain('osca-unison-detune');

      // Row 1 FINE writes { fine, detune }; Row 2 DETUNE writes { unisonDetune }
      const fineSlider = screen.getByRole('slider', { name: 'Detune' });
      const uniDetSlider = screen.getByRole('slider', { name: 'Osc A Unison Detune' });
      expect(fineSlider.getAttribute('aria-valuenow')).toBe('12');
      expect(uniDetSlider.getAttribute('aria-valuenow')).toBe('0.42');

      fireEvent.keyDown(uniDetSlider, { key: 'ArrowUp' });
      expect(handleStripChange).toHaveBeenLastCalledWith({ oscA: { unisonDetune: 0.43 } });

      fireEvent.keyDown(fineSlider, { key: 'ArrowUp' });
      expect(handleStripChange).toHaveBeenLastCalledWith({ oscA: { fine: 13, detune: 13 } });

      // Non-modulatable knobs omit aria-haspopup and ignore long-press / ContextMenu key
      const nonModNames = [
        'Osc A Octave',
        'Osc A Semitone',
        'Osc A Phase',
        'Osc A Phase Random',
        'Unison',
        'Uni Blend',
        'Osc A Spread',
        'Osc A Sub',
        'Osc A Warmth'
      ];
      for (const name of nonModNames) {
        const slider = screen.getByRole('slider', { name });
        expect(slider.getAttribute('aria-haspopup')).toBeNull();
        fireEvent.keyDown(slider, { key: 'ContextMenu' });
      }
      expect(setActiveModTarget).not.toHaveBeenCalled();

      // Cloned instance uses instance prefix for Unison Detune mod target
      const cloneSetMod = vi.fn();
      render(
        <OscACard
          sourceId="oscA_2"
          channelStrip={{
            ...strip,
            instances: { oscA_2: { ...DEFAULT_CHANNEL_STRIP.oscA, unisonDetune: 0.3 } }
          }}
          onChannelStripChange={vi.fn()}
          activeSourceRoutes={{ ...DEFAULT_SOURCE_ROUTES, oscA_2: 'laneA' }}
          onSourceRouteChange={vi.fn()}
          modulationRoutes={{}}
          computeLiveModOffset={() => 0}
          setActiveModTarget={cloneSetMod}
          isDark={true}
          onSourceDragStart={() => () => {}}
          onDragEnd={() => {}}
          onOpenWavetableDrawer={() => {}}
        />
      );
      const sliders = screen.getAllByRole('slider', { name: 'Osc A Unison Detune' });
      fireEvent.keyDown(sliders[sliders.length - 1], { key: 'ContextMenu' });
      expect(cloneSetMod).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'oscA_2-unison-detune' })
      );
    });
  });

  // =========================================================================
  // #7: Multi-Instance Modulation, Bus Mix, Base Restoration, & Visual Grains
  // =========================================================================
  describe('Finding #7: Multi-instance modulation, bus-mix & granular_2 visuals', () => {
    it('modulates cloned sources/effects and bus-mix, restores base oscA params on route removal, and isolates granular_2 visual grains', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      const oscA2 = engine.addSoundSource('oscA_2', 'oscA', { ...DEFAULT_CHANNEL_STRIP.oscA, gain: 0.8 }, 'laneA')!;
      const granular2 = engine.addSoundSource('granular_2', 'granular', { ...DEFAULT_CHANNEL_STRIP.granular, level: 0.8, bypass: false }, 'laneA')!;
      const ambient2 = engine.addSoundSource('ambient_2', 'ambient', { gain: 0.6, tone: 0.5, breathSync: 0.35, width: 0.65, bypass: false }, 'laneA')!;
      engine.addEffectToLane('laneB', 'drive_2');
      const drive2 = (engine as any).effectModules.get('drive_2');
      engine.updateEffects({ busMix: 0.5, instances: { drive_2: { amount: 0.5, tone: 0.5, bypass: false } } });

      engine.setModulationRoutes({
        'oscA_2-gain': { target: 'oscA_2-gain', source: 'breathMacro', depth: 1.0, bipolar: false },
        'osca-unison-detune': { target: 'osca-unison-detune', source: 'breathMacro', depth: 0.5, bipolar: true },
        'osca-harmonics': { target: 'osca-harmonics', source: 'breathMacro', depth: 0.5, bipolar: false },
        'granular_2-master-level': { target: 'granular_2-master-level', source: 'breathMacro', depth: 1.0, bipolar: false },
        'ambient_2-gain': { target: 'ambient_2-gain', source: 'breathMacro', depth: 1.0, bipolar: false },
        'drive_2-amount': { target: 'drive_2-amount', source: 'breathMacro', depth: 1.0, bipolar: false },
        'bus-mix': { target: 'bus-mix', source: 'breathMacro', depth: 1.0, bipolar: true }
      });

      engine.updateBreathModulation(0.0, 'holdOut', 0.0);
      expect((oscA2 as any).getParams().gain).toBeCloseTo(0.0, 2);
      expect((granular2 as any).getParams().level).toBeCloseTo(0.0, 2);
      expect((ambient2 as any).getParams().gain).toBeCloseTo(0.0, 2);
      expect(drive2.getParams().amount).toBeCloseTo(0.25, 2);
      expect(engine.oscA.getParams().harmonics).toBeCloseTo(0.6, 2);

      engine.updateBreathModulation(1.0, 'inhale', 1.0);
      expect((oscA2 as any).getParams().gain).toBeCloseTo(0.8, 2);
      expect((granular2 as any).getParams().level).toBeCloseTo(0.8, 2);
      expect((ambient2 as any).getParams().gain).toBeCloseTo(0.6, 2);
      expect(drive2.getParams().amount).toBeCloseTo(0.75, 2);
      expect(engine.oscA.getParams().unisonDetune).toBeCloseTo(0.75, 2);

      // Removing osca-harmonics route must restore oscA harmonics to base 0.8
      engine.setModulationRoute('osca-harmonics', null);
      engine.updateBreathModulation(0.0, 'holdOut', 0.0);
      expect(engine.oscA.getParams().harmonics).toBeCloseTo(0.8, 2);

      // getVisualGrains(sourceId) isolates cloned GranularChannel from singleton
      const singletonSpy = vi.spyOn(engine.granular, 'getActiveVisualGrains');
      const cloneSpy = vi.spyOn(granular2 as any, 'getActiveVisualGrains').mockReturnValue([{ id: 'clone-grain' }]);
      const cloneGrains = engine.getVisualGrains('granular_2');
      expect(cloneSpy).toHaveBeenCalledTimes(1);
      expect(singletonSpy).not.toHaveBeenCalled();
      expect(cloneGrains).toEqual([{ id: 'clone-grain' }]);

      engine.dispose();
    });
  });

  // =========================================================================
  // #8: Keystore CSPRNG Script Verification
  // =========================================================================
  describe('Finding #8: CSPRNG in tools/gen_keystore.ps1', () => {
    it('uses RandomNumberGenerator with rejection sampling instead of Get-Random', () => {
      const ps1 = fs.readFileSync(path.resolve(__dirname, '../../tools/gen_keystore.ps1'), 'utf8');
      expect(ps1).toContain('System.Security.Cryptography.RandomNumberGenerator');
      expect(ps1).toContain('248');
      expect(ps1).not.toContain('Get-Random');
    });
  });
});
