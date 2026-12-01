import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MockAudioContext } from '../mocks/webAudioMock';
import { AudioEngine, DEFAULT_CHANNEL_STRIP, DEFAULT_EFFECTS_CHAIN } from '../../src/audio/engine';
import { ThemeProvider } from '../../src/ui/theme';
import { EqVisualizer } from '../../src/ui/components/deck/EqVisualizer';
import { FilterVisualizer } from '../../src/ui/components/deck/FilterVisualizer';
import { GrainEnvelopeScope } from '../../src/ui/components/deck/GrainEnvelopeScope';
import { WavetableVisualizer } from '../../src/ui/components/deck/WavetableVisualizer';
import { AdsrEnvelopeVisualizer } from '../../src/ui/components/adsr/AdsrEnvelopeVisualizer';
import { AVAILABLE_EFFECT_MODULES, HardwareDeck } from '../../src/ui/components/deck/HardwareDeck';
import { EffectRackCard } from '../../src/ui/components/deck/EffectRackCard';
import { StageEnvelopeStudio } from '../../src/ui/components/mseg/StageEnvelopeStudio';
import { dispatchBackDismiss } from '../../src/ui/hooks/useModalDialog';

function assertUniqueDefsAndResolvedUrls(container: HTMLElement, expectedMinDefs: number) {
  const defIds = Array.from(container.querySelectorAll('defs [id]'))
    .map(el => el.getAttribute('id'))
    .filter((id): id is string => Boolean(id));

  expect(defIds.length).toBeGreaterThanOrEqual(expectedMinDefs);
  expect(new Set(defIds).size).toBe(defIds.length);

  const defSet = new Set(defIds);
  const elements = Array.from(container.querySelectorAll('[fill], [filter], [stroke]'));
  const urlRefs: string[] = [];
  for (const el of elements) {
    for (const attr of ['fill', 'filter', 'stroke']) {
      const val = el.getAttribute(attr);
      const match = val?.match(/^url\(#([^)]+)\)$/);
      if (match) {
        urlRefs.push(match[1]);
        expect(defSet.has(match[1])).toBe(true);
      }
    }
  }
  expect(urlRefs.length).toBeGreaterThan(0);
}

describe('Phase 3 Polish & Hardening (#16-#18)', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  // =========================================================================
  // #16: Dynamic ROOT in build script & Clean tsconfig.node.json
  // =========================================================================
  describe('Finding #16: Build config & installer bitmap script hygiene', () => {
    it('removes duplicate emitDeclarationOnly in tsconfig.node.json and hardcode in make-installer-brand.py', () => {
      const tsconfigText = fs.readFileSync(path.resolve('tsconfig.node.json'), 'utf8');
      const matches = tsconfigText.match(/"emitDeclarationOnly"\s*:/g) ?? [];
      expect(matches).toHaveLength(1);
      expect(JSON.parse(tsconfigText).compilerOptions.emitDeclarationOnly).toBe(true);

      const brandPy = fs.readFileSync(path.resolve('build/make-installer-brand.py'), 'utf8');
      expect(brandPy).toContain('Path(__file__).resolve().parent.parent');
      expect(brandPy).not.toContain('Synhale2');
    });
  });

  // =========================================================================
  // #17: Instance-Unique SVG <defs>, EQ4 Copy & Dynamic Rack testIds
  // =========================================================================
  describe('Finding #17: Unique SVG defs IDs, EQ4 metadata & dynamic EffectRackCard testIds', () => {
    it('generates distinct SVG defs IDs across dual cloned instances of every visualizer', () => {
      const { container: eqContainer } = render(
        <>
          <EqVisualizer isDark={true} />
          <EqVisualizer isDark={true} />
        </>
      );
      assertUniqueDefsAndResolvedUrls(eqContainer, 2);

      const { container: filterContainer } = render(
        <>
          <FilterVisualizer type="lowpass" cutoff={1000} resonance={1.2} isDark={true} />
          <FilterVisualizer type="bandpass" cutoff={1800} resonance={2.0} isDark={true} />
        </>
      );
      assertUniqueDefsAndResolvedUrls(filterContainer, 4);

      const { container: grainContainer } = render(
        <ThemeProvider>
          <GrainEnvelopeScope />
          <GrainEnvelopeScope />
        </ThemeProvider>
      );
      assertUniqueDefsAndResolvedUrls(grainContainer, 4);

      const { container: wavetableContainer } = render(
        <>
          <WavetableVisualizer sliceIndex={2} />
          <WavetableVisualizer sliceIndex={2} defaultViewMode="3d" />
        </>
      );
      assertUniqueDefsAndResolvedUrls(wavetableContainer, 8);

      const { container: adsrContainer } = render(
        <>
          <AdsrEnvelopeVisualizer attack={0.4} decay={1.2} sustain={0.7} release={2.0} />
          <AdsrEnvelopeVisualizer attack={0.4} decay={1.2} sustain={0.7} release={2.0} />
        </>
      );
      assertUniqueDefsAndResolvedUrls(adsrContainer, 4);
    });

    it('updates AVAILABLE_EFFECT_MODULES EQ metadata to EQ4 / 四段均衡 and preserves dynamic adsr/lfo testIds', () => {
      const eqMeta = AVAILABLE_EFFECT_MODULES.find(m => m.id === 'eq');
      expect(eqMeta).toBeDefined();
      expect(eqMeta?.code).toBe('EQ4');
      expect(eqMeta?.cnName).toBe('四段均衡');
      expect(eqMeta?.desc).toContain('四段');

      const noop = () => {};
      const noopEvent = () => () => {};
      render(
        <ThemeProvider>
          <EffectRackCard
            effectId="adsr"
            lane="laneA"
            slotIndex={0}
            effects={DEFAULT_EFFECTS_CHAIN}
            activeLaneAOrder={['adsr', 'lfo']}
            activeLaneBOrder={['adsr_2', 'lfo_2']}
            isPlaying={false}
            isDark={true}
            modulationRoutes={{}}
            dragOverEffectId={null}
            computeLiveModOffset={() => 0}
            onSetActiveModTarget={noop}
            onTransferEffect={noop}
            onDragStart={noopEvent}
            onDragEnd={noop}
            onDragOverCard={noopEvent}
            onDragLeaveCard={noopEvent}
            onDropOnCard={noopEvent}
            onTapLiftEffect={noopEvent}
            onTapPlaceOnCard={noopEvent}
          />
          <EffectRackCard
            effectId="adsr_2"
            lane="laneB"
            slotIndex={0}
            effects={DEFAULT_EFFECTS_CHAIN}
            activeLaneAOrder={['adsr', 'lfo']}
            activeLaneBOrder={['adsr_2', 'lfo_2']}
            isPlaying={false}
            isDark={true}
            modulationRoutes={{}}
            dragOverEffectId={null}
            computeLiveModOffset={() => 0}
            onSetActiveModTarget={noop}
            onTransferEffect={noop}
            onDragStart={noopEvent}
            onDragEnd={noop}
            onDragOverCard={noopEvent}
            onDragLeaveCard={noopEvent}
            onDropOnCard={noopEvent}
            onTapLiftEffect={noopEvent}
            onTapPlaceOnCard={noopEvent}
          />
          <EffectRackCard
            effectId="lfo_2"
            lane="laneB"
            slotIndex={1}
            effects={DEFAULT_EFFECTS_CHAIN}
            activeLaneAOrder={['adsr', 'lfo']}
            activeLaneBOrder={['adsr_2', 'lfo_2']}
            isPlaying={false}
            isDark={true}
            modulationRoutes={{}}
            dragOverEffectId={null}
            computeLiveModOffset={() => 0}
            onSetActiveModTarget={noop}
            onTransferEffect={noop}
            onDragStart={noopEvent}
            onDragEnd={noop}
            onDragOverCard={noopEvent}
            onDragLeaveCard={noopEvent}
            onDropOnCard={noopEvent}
            onTapLiftEffect={noopEvent}
            onTapPlaceOnCard={noopEvent}
          />
        </ThemeProvider>
      );

      expect(screen.getByTestId('effect-rack-slot-adsr')).toBeTruthy();
      expect(screen.getByTestId('effect-rack-slot-adsr_2')).toBeTruthy();
      expect(screen.getByTestId('effect-rack-slot-lfo_2')).toBeTruthy();
    });
  });

  // =========================================================================
  // #18: Legacy Root Markdown Archival
  // =========================================================================
  describe('Finding #18: Root directory markdown hygiene', () => {
    it('keeps only README.md and PROJECT_CONTEXT.md in root and archives the 6 legacy docs under docs/archive', () => {
      const rootMd = fs
        .readdirSync(path.resolve('.'), { withFileTypes: true })
        .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.md'))
        .map(d => d.name)
        .sort();
      expect(rootMd).toEqual(['PROJECT_CONTEXT.md', 'README.md']);

      const expectedArchived = [
        'ORIGINAL_REQUEST.md',
        'PROJECT.md',
        'TEST_INFRA.md',
        'TEST_READY.md',
        '对于需求总结以及项目理念的修正建议.md',
        '项目重做上下文需求总结.md'
      ];
      for (const name of expectedArchived) {
        expect(fs.existsSync(path.resolve('docs/archive', name))).toBe(true);
      }
    });
  });

  // =========================================================================
  // Auditor Hardening: StageEnvelopeStudio Back Stack & Master LFO Bypass Zero
  // =========================================================================
  describe('Auditor Hardening: Back-stack cleanup & LFO module bypass modulation reset', () => {
    it('drops inline back-dismiss entries and resets inline inputs when StageEnvelopeStudio closes', () => {
      const onClose = vi.fn();
      const { rerender } = render(
        <ThemeProvider>
          <StageEnvelopeStudio isOpen={true} onClose={onClose} isDark={true} />
        </ThemeProvider>
      );

      fireEvent.click(screen.getByRole('button', { name: '存为新预设' }));
      expect(screen.getByPlaceholderText('预设名称...')).toBeTruthy();

      // Close modal directly while inline input is active
      rerender(
        <ThemeProvider>
          <StageEnvelopeStudio isOpen={false} onClose={onClose} isDark={true} />
        </ThemeProvider>
      );

      // No stale back-dismiss handler should remain on the stack
      expect(dispatchBackDismiss()).toBe(false);

      // Reopening starts clean without dangling inline input
      rerender(
        <ThemeProvider>
          <StageEnvelopeStudio isOpen={true} onClose={onClose} isDark={true} />
        </ThemeProvider>
      );
      expect(screen.queryByPlaceholderText('预设名称...')).toBeNull();
    });

    it('zeroes live LFO modulation arc in HardwareDeck when effects.lfo.bypass is true', () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      const activeEffects = {
        ...DEFAULT_EFFECTS_CHAIN,
        adsr: { ...DEFAULT_EFFECTS_CHAIN.adsr, bypass: true },
        lfo: { bypass: false },
        lfo1: { shape: 'sine' as const, rate: 0.25, depth: 1.0, bypass: false },
        laneAOrder: ['filter'],
        laneBOrder: []
      };
      const baseChannelStrip = {
        ...DEFAULT_CHANNEL_STRIP,
        granular: { ...DEFAULT_CHANNEL_STRIP.granular, bypass: true }
      };
      const routes = {
        'filter-cutoff': {
          target: 'filter-cutoff',
          source: 'lfo1' as const,
          depth: 0.8,
          bipolar: true
        }
      };

      const { container, rerender } = render(
        <ThemeProvider>
          <HardwareDeck
            channelStrip={baseChannelStrip}
            effects={activeEffects}
            modulationRoutes={routes}
            isPlaying={true}
            getAudioCurrentTime={() => 1.0}
          />
        </ThemeProvider>
      );

      act(() => {
        rafCallbacks[rafCallbacks.length - 1]?.(performance.now() + 250);
      });

      const activePaths = container.querySelectorAll('#filter-cutoff svg path');
      expect(activePaths.length).toBe(5);

      rerender(
        <ThemeProvider>
          <HardwareDeck
            channelStrip={baseChannelStrip}
            effects={{ ...activeEffects, lfo: { bypass: true } }}
            modulationRoutes={routes}
            isPlaying={true}
            getAudioCurrentTime={() => 1.0}
          />
        </ThemeProvider>
      );

      const bypassedPaths = container.querySelectorAll('#filter-cutoff svg path');
      expect(bypassedPaths.length).toBe(4);
    });

    it('zeroes AudioEngine LFO route modulation when effects.lfo.bypass is true', async () => {
      const ctx = new MockAudioContext({ sampleRate: 44100 });
      (ctx as any).currentTime = 1.0;
      const engine = new AudioEngine(ctx as unknown as AudioContext);
      await engine.init();

      const lfoRoute = {
        target: 'filter-cutoff',
        source: 'lfo1' as const,
        depth: 1.0,
        bipolar: true
      };

      engine.updateEffects({
        lfo: { bypass: false },
        lfo1: { shape: 'sine', rate: 0.25, depth: 1.0, bypass: false }
      });
      const activeVal = (engine as any).computeRouteLiveValue(lfoRoute, 0.5);
      expect(activeVal).toBeCloseTo(1.0, 4);

      engine.updateEffects({ lfo: { bypass: true } });
      const bypassedVal = (engine as any).computeRouteLiveValue(lfoRoute, 0.5);
      expect(bypassedVal).toBe(0);

      engine.dispose();
    });
  });
});
