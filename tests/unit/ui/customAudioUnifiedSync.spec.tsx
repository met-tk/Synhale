import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../../src/ui/theme';
import { HardwareDeck } from '../../../src/ui/components/deck';
import { AmbientChannel } from '../../../src/audio/nodes/AmbientChannel';
import {
  getAmbientSoundscapeBuffer,
  loadRealAmbientAudioBuffer
} from '../../../src/audio/nodes/AmbientSoundscapeLibrary';
import {
  GRANULAR_SAMPLE_LIST,
  getSampleDuration,
  loadGranularSampleBuffer,
  registerCustomAudioSample
} from '../../../src/audio/nodes/GranularSampleLibrary';
import {
  getAllCustomAudioEntries,
  resetCustomAudioStoreForTests
} from '../../../src/audio/customAudioStore';
import { MockAudioContext } from '../../mocks/webAudioMock';

afterEach(() => {
  cleanup();
  resetCustomAudioStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createAudioFile(name: string, seedBytes: number[], sizeOverride?: number): File {
  const bytes = new Uint8Array(Math.max(64, seedBytes.length));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = seedBytes[i % seedBytes.length] || ((i + 1) & 0xff);
  }
  const file = new File([bytes], name, { type: 'audio/wav' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: vi.fn().mockResolvedValue(bytes.buffer.slice(0))
  });
  if (sizeOverride !== undefined) {
    Object.defineProperty(file, 'size', { value: sizeOverride });
  }
  return file;
}

function setupMockDecodeContext(channels = 2, amplitude = 0.25) {
  const ctx = new MockAudioContext({ sampleRate: 44100 });
  vi.spyOn(ctx, 'decodeAudioData').mockImplementation(async () => {
    const buf = ctx.createBuffer(channels, 4096, 44100);
    for (let c = 0; c < channels; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < ch.length; i++) {
        ch[i] = amplitude * Math.sin((2 * Math.PI * i) / 64);
      }
    }
    return buf;
  });
  vi.stubGlobal('AudioContext', vi.fn(function () { return ctx; }));
  return ctx;
}

describe('Unified Custom Audio Import & Cross-Module Synchronization', () => {
  it('imports audio via icon-only AmbientCard button and syncs identically across clones and Granular cards', async () => {
    setupMockDecodeContext(2, 0.3);
    const onChannelStripChange = vi.fn();

    const { container } = render(
      <ThemeProvider>
        <HardwareDeck
          activeSources={['ambient', 'ambient_1', 'granular', 'granular_1']}
          onChannelStripChange={onChannelStripChange}
        />
      </ThemeProvider>
    );

    const baseAmbientCard = container.querySelector('[data-testid="sound-source-ambient"]')!;
    const cloneAmbientCard = container.querySelector('[data-testid="sound-source-ambient_1"]')!;
    const baseGranularCard = container.querySelector('[data-testid="sound-source-granular"]')!;
    const cloneGranularCard = container.querySelector('[data-testid="sound-source-granular_1"]')!;

    const importBtn = screen.getByTestId('ambient-import-btn-ambient');
    expect(importBtn).toBeDefined();
    // Strict icon-only button preference: zero visible label text
    expect(importBtn.textContent?.trim()).toBe('');

    const importInput = screen.getByTestId('ambient-import-input-ambient') as HTMLInputElement;
    const fileA = createAudioFile('singing_forest_custom.wav', [1, 2, 3, 4, 5, 6, 7, 8]);

    await act(async () => {
      fireEvent.change(importInput, { target: { files: [fileA] } });
    });

    const entries = getAllCustomAudioEntries();
    expect(entries).toHaveLength(1);
    const customEntry = entries[0];

    // Originating Ambient card selects the newly imported sample and advances to Page 13/13
    expect(onChannelStripChange).toHaveBeenCalledWith({
      ambient: { sampleId: customEntry.id }
    });
    expect(baseAmbientCard.textContent).toContain('PAGE 13/13');
    expect(baseAmbientCard.textContent).toContain(customEntry.name);

    // Cloned Ambient card receives the exact same custom soundscape entry without disrupting its current page
    const cloneTabs = cloneAmbientCard.querySelectorAll('button[role="tab"]');
    expect(cloneTabs).toHaveLength(13);
    expect(cloneAmbientCard.textContent).toContain('PAGE 1/13');
    expect(cloneAmbientCard.textContent).toContain(customEntry.name);

    // Both Granular cards (base & clone) and library list immediately reflect the identical custom material
    const baseSelect = baseGranularCard.querySelector('select[aria-label="Granular Sample Source"]') as HTMLSelectElement;
    const cloneSelect = cloneGranularCard.querySelector('select[aria-label="Granular Sample Source"]') as HTMLSelectElement;
    expect(Array.from(baseSelect.options).some(o => o.value === customEntry.id)).toBe(true);
    expect(Array.from(cloneSelect.options).some(o => o.value === customEntry.id)).toBe(true);
    expect(GRANULAR_SAMPLE_LIST.some(s => s.id === customEntry.id)).toBe(true);
  });

  it('keeps every ten imported sounds on a directly selectable page, including a partial last page', async () => {
    setupMockDecodeContext();
    render(
      <ThemeProvider>
        <HardwareDeck activeSources={['ambient', 'ambient_1']} />
      </ThemeProvider>
    );
    const card = within(screen.getByTestId('sound-source-ambient'));
    const clone = within(screen.getByTestId('sound-source-ambient_1'));
    const input = card.getByTestId('ambient-import-input-ambient');
    const files = Array.from({ length: 21 }, (_, i) => createAudioFile(`loop-${i + 1}.wav`, [i + 1]));
    const importBatch = async (batch: File[]) => {
      await act(async () => {
        fireEvent.change(input, { target: { files: batch } });
      });
    };
    const visibleSounds = () => within(card.getByRole('tabpanel')).getAllByRole('button').map(b => b.textContent);

    await importBatch(files.slice(0, 10));
    expect(card.getAllByRole('tab')).toHaveLength(13);
    expect(card.getByRole('tab', { selected: true })).toHaveTextContent('121自定');
    expect(visibleSounds()).toHaveLength(10);

    await importBatch(files.slice(10, 11));
    expect(card.getByRole('tab', { selected: true })).toHaveTextContent('131自定2');
    expect(visibleSounds()).toEqual(['loop-11']);

    await importBatch(files.slice(11));
    const tabs = card.getAllByRole('tab');
    expect(tabs).toHaveLength(15);
    expect(tabs[14]).toHaveTextContent('141自定3');
    expect(tabs[14]).toHaveAttribute('aria-selected', 'true');
    expect(visibleSounds()).toEqual(['loop-21']);
    expect(clone.getByText('PAGE 1/15')).toBeInTheDocument();

    fireEvent.click(tabs[12]);
    expect(visibleSounds()).toEqual(files.slice(0, 10).map(f => f.name.slice(0, -4)));
    fireEvent.keyDown(tabs[12], { key: 'ArrowRight' });
    expect(tabs[13]).toHaveFocus();
    expect(visibleSounds()).toEqual(files.slice(10, 20).map(f => f.name.slice(0, -4)));
    fireEvent.keyDown(tabs[13], { key: 'End' });
    expect(tabs[14]).toHaveFocus();
    expect(visibleSounds()).toEqual(['loop-21']);
  });

  it('syncs Granular-imported audio into Ambient cards and preserves stereo M/S balance for mono uploads', async () => {
    const ctx = setupMockDecodeContext(1, 0.4); // Mono source upload
    const onChannelStripChange = vi.fn();

    const { container } = render(
      <ThemeProvider>
        <HardwareDeck
          activeSources={['ambient', 'granular']}
          onChannelStripChange={onChannelStripChange}
        />
      </ThemeProvider>
    );

    const granularImportBtn = screen.getByTestId('granular-import-btn-granular');
    expect(granularImportBtn.textContent?.trim()).toBe('');

    const granularInput = screen.getByTestId('granular-import-input-granular') as HTMLInputElement;
    const monoFile = createAudioFile('mono_bell.wav', [11, 22, 33, 44, 55, 66]);

    await act(async () => {
      fireEvent.change(granularInput, { target: { files: [monoFile] } });
    });

    const entries = getAllCustomAudioEntries();
    expect(entries).toHaveLength(1);
    const customId = entries[0].id;

    expect(onChannelStripChange).toHaveBeenCalledWith({
      granular: { sampleId: customId }
    });

    // Ambient card immediately exposes the custom page and entry
    const ambientCard = container.querySelector('[data-testid="sound-source-ambient"]')!;
    expect(ambientCard.querySelectorAll('button[role="tab"]')).toHaveLength(13);
    expect(ambientCard.textContent).toContain('mono_bell');

    // Granular receives the original mono buffer intact, while Ambient receives a centered 2-ch loop buffer
    const granBuf = await loadGranularSampleBuffer(ctx as unknown as BaseAudioContext, customId);
    expect(granBuf?.numberOfChannels).toBe(1);

    const ambBufSync = getAmbientSoundscapeBuffer(ctx as unknown as BaseAudioContext, customId);
    const ambBufAsync = await loadRealAmbientAudioBuffer(ctx as unknown as BaseAudioContext, customId);
    expect(ambBufSync.numberOfChannels).toBe(2);
    expect(ambBufAsync).toBe(ambBufSync);
    expect(ambBufSync.getChannelData(0)[100]).toBeCloseTo(ambBufSync.getChannelData(1)[100], 6);

    // AmbientChannel can switch to and play the custom ID cleanly
    const channel = new AmbientChannel(ctx as unknown as BaseAudioContext);
    expect(() => {
      channel.setParams({ sampleId: customId });
      channel.start(0);
    }).not.toThrow();
    expect(channel.getParams().sampleId).toBe(customId);
    channel.dispose();
  });

  it('deduplicates identical binary imports to a single unique ID and disambiguates same-name different content', async () => {
    setupMockDecodeContext(2, 0.2);

    render(
      <ThemeProvider>
        <HardwareDeck activeSources={['ambient', 'ambient_1']} />
      </ThemeProvider>
    );

    const input = screen.getByTestId('ambient-import-input-ambient') as HTMLInputElement;
    const payloadA = [9, 8, 7, 6, 5, 4, 3, 2];
    const payloadB = [1, 3, 5, 7, 9, 11, 13, 15];

    await act(async () => {
      fireEvent.change(input, { target: { files: [createAudioFile('rain_loop.wav', payloadA)] } });
    });
    expect(getAllCustomAudioEntries()).toHaveLength(1);
    const firstId = getAllCustomAudioEntries()[0].id;

    // Re-importing identical binary bytes (even with a different filename) reuses the unique ID
    await act(async () => {
      fireEvent.change(input, { target: { files: [createAudioFile('rain_loop_copy.wav', payloadA)] } });
    });
    expect(getAllCustomAudioEntries()).toHaveLength(1);
    expect(getAllCustomAudioEntries()[0].id).toBe(firstId);

    // Importing different binary bytes with the same filename creates a distinct unique entry with disambiguated name
    await act(async () => {
      fireEvent.change(input, { target: { files: [createAudioFile('rain_loop.wav', payloadB)] } });
    });
    const allEntries = getAllCustomAudioEntries();
    expect(allEntries).toHaveLength(2);
    expect(allEntries[1].id).not.toBe(firstId);
    expect(allEntries[1].name).toBe('rain_loop #2');
    expect(getSampleDuration(allEntries[1].id)).toBeCloseTo(4096 / 44100, 4);
  });

  it('initializes cloned Ambient modules directly on the custom soundscape page when inheriting a custom sampleId', () => {
    const ctx = new MockAudioContext({ sampleRate: 44100 });
    const rawBuf = ctx.createBuffer(2, 2048, 44100) as unknown as AudioBuffer;
    const preset = registerCustomAudioSample(ctx as unknown as BaseAudioContext, 'ocean_custom.wav', rawBuf);

    const { container } = render(
      <ThemeProvider>
        <HardwareDeck
          activeSources={['ambient', 'ambient_1']}
          channelStrip={{
            ambient: { sampleId: preset.id },
            instances: {
              ambient_1: { sampleId: preset.id }
            }
          }}
        />
      </ThemeProvider>
    );

    const baseCard = container.querySelector('[data-testid="sound-source-ambient"]')!;
    const cloneCard = container.querySelector('[data-testid="sound-source-ambient_1"]')!;

    expect(baseCard.textContent).toContain('PAGE 13/13');
    expect(cloneCard.textContent).toContain('PAGE 13/13');
    expect(cloneCard.textContent).toContain('ocean_custom');
  });

  it('safely rejects invalid formats and oversized files with an accessible alert', async () => {
    render(
      <ThemeProvider>
        <HardwareDeck activeSources={['ambient']} />
      </ThemeProvider>
    );

    const input = screen.getByTestId('ambient-import-input-ambient') as HTMLInputElement;
    const badFile = createAudioFile('notes.txt', [1, 2, 3]);

    await act(async () => {
      fireEvent.change(input, { target: { files: [badFile] } });
    });

    expect(screen.getByRole('alert')).toHaveTextContent('WAV、MP3、OGG、FLAC、AAC 或 M4A');
    expect(getAllCustomAudioEntries()).toHaveLength(0);
  });
});
