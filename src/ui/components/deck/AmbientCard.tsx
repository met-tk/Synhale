import React, { useState, useRef, useEffect } from 'react';
import { Waves, ChevronLeft, ChevronRight, Upload, Loader2, X } from 'lucide-react';
import {
  ChannelStripParams,
  DeepPartial,
  ModulationRoute,
  BreathStage,
  SoundSourceId,
  LaneId,
  SoundSourceType,
  DEFAULT_AMBIENT_PARAMS,
  AmbientSoundscapeParams
} from '../../../types';
import { Knob } from '../knob';
import { BipolarFader } from '../fader';
import { AMBIENT_SOUNDSCAPES } from '../../../audio/nodes/AmbientSoundscapeLibrary';
import { registerCustomAudioSample } from '../../../audio/nodes/GranularSampleLibrary';
import {
  useCustomAudioSamples,
  getAllCustomAudioEntries,
  hydrateCustomAudioFromStorage,
  type CustomAudioSampleEntry
} from '../../../audio/customAudioStore';
import { useCustomAudioImport } from '../../hooks/useCustomAudioImport';
import { SOUNDSCAPE_THEMES } from './HardwareDeck';
import { SourceCardShell, getSourceCardThemeClasses } from './SourceCardShell';

const SOUNDSCAPE_PAGE_SIZE = 10;

function resolveSoundscapePage(sampleId: string | undefined, customList: CustomAudioSampleEntry[]): number {
  if (!sampleId) return 0;
  const builtInIdx = AMBIENT_SOUNDSCAPES.findIndex(s => s.id === sampleId);
  if (builtInIdx !== -1) {
    return Math.min(SOUNDSCAPE_THEMES.length - 1, Math.floor(builtInIdx / SOUNDSCAPE_PAGE_SIZE));
  }
  const customIdx = customList.findIndex(s => s.id === sampleId);
  if (customIdx !== -1) {
    return SOUNDSCAPE_THEMES.length + Math.floor(customIdx / SOUNDSCAPE_PAGE_SIZE);
  }
  return 0;
}

export interface AmbientCardProps {
  sourceId: string;
  channelStrip: ChannelStripParams;
  onChannelStripChange?: (params: DeepPartial<ChannelStripParams>) => void;
  activeSourceRoutes: Record<string, LaneId>;
  onSourceRouteChange?: (sourceId: SoundSourceId, lane: LaneId) => void;
  modulationRoutes: Record<string, ModulationRoute>;
  computeLiveModOffset: (targetId: string) => number;
  setActiveModTarget: (target: { id: string; label: string } | null) => void;
  breathStage?: BreathStage;
  isDark: boolean;
  draggingItem?: any;
  onSourceDragStart: (sourceId: string, sourceType: SoundSourceType, sourceName: string) => (e: React.DragEvent) => void;
  /** 触屏「点击托举」处理器（tap-to-carry 替代 HTML5 拖拽） */
  onSourceTapLift?: (sourceId: string, sourceType: SoundSourceType, sourceName: string) => (e: React.MouseEvent) => void;
  onDragEnd: () => void;
  soundscapePage?: number;
  onSoundscapePageChange?: (page: number | ((p: number) => number)) => void;
}

export const AmbientCard: React.FC<AmbientCardProps> = ({
  sourceId,
  channelStrip,
  onChannelStripChange,
  activeSourceRoutes,
  onSourceRouteChange,
  modulationRoutes,
  computeLiveModOffset,
  setActiveModTarget,
  breathStage = 'inhale',
  isDark,
  draggingItem,
  onSourceDragStart,
  onSourceTapLift,
  onDragEnd,
  soundscapePage: propSoundscapePage,
  onSoundscapePageChange: propOnSoundscapePageChange
}) => {
  const isInstance = sourceId.includes('_');
  const instanceSuffix = isInstance ? ` #${sourceId.split('_')[1]}` : '';
  const modId = (suffix: string) => (isInstance ? `${sourceId}-${suffix}` : `ambient-${suffix}`);
  const typeName = 'Ambient Soundscape';
  const typeCn = isInstance ? '自然氛围声景 (克隆通道)' : '自然氛围声景';

  const ambientParams = sourceId === 'ambient'
    ? (channelStrip.ambient ?? DEFAULT_AMBIENT_PARAMS)
    : { ...DEFAULT_AMBIENT_PARAMS, ...(channelStrip.instances?.[sourceId] || {}) };

  const customSamples = useCustomAudioSamples();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void hydrateCustomAudioFromStorage(registerCustomAudioSample);
  }, []);

  const categoryId = React.useId();
  const customPageCount = Math.ceil(customSamples.length / SOUNDSCAPE_PAGE_SIZE);
  const customThemes = React.useMemo(
    () =>
      Array.from({ length: customPageCount }, (_, idx) => {
        const startNum = AMBIENT_SOUNDSCAPES.length + 1 + idx * SOUNDSCAPE_PAGE_SIZE;
        const endNum = startNum + SOUNDSCAPE_PAGE_SIZE - 1;
        return {
          name: customPageCount > 1 ? `自定声景 ${idx + 1}` : '自定声景',
          nameEn: 'CUSTOM AUDIO',
          shortName: customPageCount > 1 ? `自定${idx + 1}` : '自定',
          range: `${startNum.toString().padStart(3, '0')}-${endNum.toString().padStart(3, '0')}`,
          desc: '本地导入自定义音频素材'
        };
      }),
    [customPageCount]
  );
  const allThemes = React.useMemo(
    () => [...SOUNDSCAPE_THEMES, ...customThemes],
    [customThemes]
  );
  const totalPagesRef = useRef(allThemes.length);
  totalPagesRef.current = allThemes.length;

  const [localPage, setLocalPage] = useState<number>(() => {
    if (propSoundscapePage !== undefined) return propSoundscapePage;
    return resolveSoundscapePage(ambientParams.sampleId ?? 'oceanTide', customSamples);
  });
  const soundscapePage = Math.max(0, Math.min(allThemes.length - 1, propSoundscapePage ?? localPage));
  const setSoundscapePage = propOnSoundscapePageChange ?? setLocalPage;

  const handleCategoryKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const count = allThemes.length;
    let nextPage: number;
    switch (e.key) {
      case 'ArrowLeft': nextPage = (soundscapePage + count - 1) % count; break;
      case 'ArrowRight': nextPage = (soundscapePage + 1) % count; break;
      case 'Home': nextPage = 0; break;
      case 'End': nextPage = count - 1; break;
      default: return;
    }
    e.preventDefault();
    setSoundscapePage(nextPage);
    e.currentTarget.querySelectorAll('button')[nextPage]?.focus();
  };

  const prevSampleIdRef = useRef<string | undefined>(ambientParams.sampleId);
  const wasCustomResolvedRef = useRef<boolean>(
    customSamples.some(s => s.id === ambientParams.sampleId)
  );

  // Auto-sync page when current sampleId changes (e.g. preset load or local import)
  // or when a persisted custom sample referenced by sampleId finishes hydrating.
  useEffect(() => {
    if (propSoundscapePage !== undefined) return;
    const currentId = ambientParams.sampleId;
    if (!currentId) return;

    const latestCustom = getAllCustomAudioEntries();
    const isBuiltIn = AMBIENT_SOUNDSCAPES.some(s => s.id === currentId);
    const isCustomNow = latestCustom.some(s => s.id === currentId);
    const sampleChanged = currentId !== prevSampleIdRef.current;
    const customJustHydrated = isCustomNow && !wasCustomResolvedRef.current;

    prevSampleIdRef.current = currentId;
    wasCustomResolvedRef.current = isCustomNow;

    if (!sampleChanged && !customJustHydrated) return;
    if (!isBuiltIn && !isCustomNow) return;

    const targetPage = resolveSoundscapePage(currentId, latestCustom);
    if (targetPage !== localPage) {
      setLocalPage(targetPage);
    }
  }, [ambientParams.sampleId, customSamples.length, propSoundscapePage]);

  // Ambient Soundscape Mouse Drag & Swipe State
  const [isDraggingSoundscape, setIsDraggingSoundscape] = useState(false);
  const [soundscapeDragDeltaX, setSoundscapeDragDeltaX] = useState(0);
  const soundscapeDragStartXRef = useRef<number | null>(null);
  const hasDraggedSoundscapeRef = useRef<boolean>(false);

  const updateAmbient = (partial: DeepPartial<AmbientSoundscapeParams>) => {
    if (sourceId === 'ambient') {
      onChannelStripChange?.({ ambient: partial });
    } else {
      onChannelStripChange?.({
        instances: {
          [sourceId]: {
            ...ambientParams,
            ...partial
          }
        }
      });
    }
  };

  const {
    isImporting,
    importError,
    clearImportError,
    importFiles
  } = useCustomAudioImport({
    onImported: importedId => {
      updateAmbient({ sampleId: importedId });
      const targetPage = resolveSoundscapePage(importedId, getAllCustomAudioEntries());
      setSoundscapePage(targetPage);
    }
  });

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const files = inputEl.files;
    try {
      await importFiles(files);
    } finally {
      inputEl.value = '';
    }
  };

  const isBypass = Boolean(ambientParams.bypass);
  const route = activeSourceRoutes[sourceId] ?? 'laneA';
  const { innerGridClass, faderBayClass } = getSourceCardThemeClasses(isDark);

  const handleCarouselPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    soundscapeDragStartXRef.current = e.clientX;
    hasDraggedSoundscapeRef.current = false;
    setIsDraggingSoundscape(true);
    setSoundscapeDragDeltaX(0);
  };

  const handleCarouselPointerMove = (e: React.PointerEvent) => {
    if (soundscapeDragStartXRef.current === null) return;
    const delta = e.clientX - soundscapeDragStartXRef.current;
    if (Math.abs(delta) > 5) {
      hasDraggedSoundscapeRef.current = true;
    }
    setSoundscapeDragDeltaX(delta);
  };

  const finishCarouselDrag = (deltaX: number) => {
    const threshold = 35;
    const maxPage = Math.max(0, totalPagesRef.current - 1);
    if (deltaX < -threshold) {
      setSoundscapePage(p => Math.min(maxPage, (typeof p === 'number' ? p : 0) + 1));
    } else if (deltaX > threshold) {
      setSoundscapePage(p => Math.max(0, (typeof p === 'number' ? p : 0) - 1));
    }
    soundscapeDragStartXRef.current = null;
    setIsDraggingSoundscape(false);
    setSoundscapeDragDeltaX(0);
    setTimeout(() => {
      hasDraggedSoundscapeRef.current = false;
    }, 50);
  };

  const handleCarouselPointerUp = (e: React.PointerEvent) => {
    if (soundscapeDragStartXRef.current !== null) {
      const delta = e.clientX - soundscapeDragStartXRef.current;
      finishCarouselDrag(delta);
    }
  };

  const handleCarouselPointerCancel = () => {
    soundscapeDragStartXRef.current = null;
    setIsDraggingSoundscape(false);
    setSoundscapeDragDeltaX(0);
    hasDraggedSoundscapeRef.current = false;
  };

  useEffect(() => {
    if (!isDraggingSoundscape) return;

    const onGlobalPointerMove = (e: PointerEvent) => {
      if (soundscapeDragStartXRef.current === null) return;
      const delta = e.clientX - soundscapeDragStartXRef.current;
      if (Math.abs(delta) > 5) {
        hasDraggedSoundscapeRef.current = true;
      }
      setSoundscapeDragDeltaX(delta);
    };

    const onGlobalPointerUp = (e: PointerEvent) => {
      if (soundscapeDragStartXRef.current !== null) {
        const delta = e.clientX - soundscapeDragStartXRef.current;
        finishCarouselDrag(delta);
      }
    };

    window.addEventListener('pointermove', onGlobalPointerMove);
    window.addEventListener('pointerup', onGlobalPointerUp);
    window.addEventListener('pointercancel', handleCarouselPointerCancel);

    return () => {
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerup', onGlobalPointerUp);
      window.removeEventListener('pointercancel', handleCarouselPointerCancel);
    };
  }, [isDraggingSoundscape]);

  const currentSampleId = ambientParams.sampleId ?? 'oceanTide';
  const currentCustomSample = customSamples.find(s => s.id === currentSampleId);
  const currentSampleNameEn =
    AMBIENT_SOUNDSCAPES.find(s => s.id === currentSampleId)?.nameEn
    ?? currentCustomSample?.enName
    ?? 'Ocean Surf';

  return (
    <SourceCardShell
      sourceId={sourceId}
      sourceType="ambient"
      typeName={typeName}
      instanceSuffix={instanceSuffix}
      typeCn={typeCn}
      sourceLabel={isInstance ? `Ambient #${sourceId.split('_')[1]}` : 'Ambient'}
      bypassAriaLabel={isInstance ? `${typeName}${instanceSuffix} Bypass` : 'Ambient Bypass'}
      icon={<Waves size={14} strokeWidth={1.5} className="text-teal-400" />}
      route={route}
      isBypass={isBypass}
      isDark={isDark}
      draggingItem={draggingItem}
      onSourceRouteChange={onSourceRouteChange}
      onSourceDragStart={onSourceDragStart}
      onSourceTapLift={onSourceTapLift}
      onDragEnd={onDragEnd}
      onToggleBypass={() => updateAmbient({ bypass: !isBypass })}
    >

      {/* Soundscape Selection Carousel */}
      <div className="soundscape-browser mb-3">
        <div className="text-[9px] font-mono uppercase tracking-wider text-slate-400 mb-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span>声景 · SOUNDSCAPE</span>
            <div className="flex items-center gap-1 whitespace-nowrap">
              <button
                type="button"
                onClick={() => setSoundscapePage(p => Math.max(0, (typeof p === 'number' ? p : 0) - 1))}
                disabled={soundscapePage === 0}
                aria-label="Previous Soundscape Page"
                className={`p-0.5 rounded border transition-colors ${
                  soundscapePage === 0
                    ? 'opacity-30 cursor-not-allowed border-transparent text-slate-600'
                    : isDark
                      ? 'border-neutral-800 bg-neutral-900 text-slate-300 hover:bg-neutral-800'
                      : 'border-neutral-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <ChevronLeft size={10} strokeWidth={2} />
              </button>
              <span className={`text-[8px] font-mono font-bold px-1.5 py-0.5 rounded border transition-colors ${
                isDark
                  ? 'text-teal-400 bg-teal-950/40 border-teal-800/40'
                  : 'text-teal-700 bg-teal-50 border-teal-300'
              }`}>
                PAGE {soundscapePage + 1}/{allThemes.length}
              </span>
              <button
                type="button"
                onClick={() => setSoundscapePage(p => Math.min(allThemes.length - 1, (typeof p === 'number' ? p : 0) + 1))}
                disabled={soundscapePage === allThemes.length - 1}
                aria-label="Next Soundscape Page"
                className={`p-0.5 rounded border transition-colors ${
                  soundscapePage === allThemes.length - 1
                    ? 'opacity-30 cursor-not-allowed border-transparent text-slate-600'
                    : isDark
                      ? 'border-neutral-800 bg-neutral-900 text-slate-300 hover:bg-neutral-800'
                      : 'border-neutral-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <ChevronRight size={10} strokeWidth={2} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".wav,.mp3,.ogg,.flac,.aac,.m4a,audio/*"
                multiple
                onChange={handleFileInputChange}
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                data-testid={`ambient-import-input-${sourceId}`}
              />
              <button
                type="button"
                onClick={() => {
                  clearImportError();
                  fileInputRef.current?.click();
                }}
                disabled={isImporting}
                aria-label="Import Custom Audio"
                title="导入本地音频素材"
                data-testid={`ambient-import-btn-${sourceId}`}
                className={`p-1 rounded border transition-colors cursor-pointer ${
                  isImporting
                    ? 'opacity-50 cursor-wait border-neutral-800 bg-neutral-900 text-teal-400'
                    : isDark
                      ? 'border-neutral-800 bg-neutral-900 text-teal-400 hover:bg-neutral-800 hover:border-teal-500/60'
                      : 'border-neutral-200 bg-slate-100 text-teal-700 hover:bg-slate-200 hover:border-teal-400'
                }`}
              >
                {isImporting ? (
                  <Loader2 size={10} strokeWidth={2} className="animate-spin" />
                ) : (
                  <Upload size={10} strokeWidth={2} />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 ml-auto">
            <span className="text-[8px] text-slate-500 font-mono hidden sm:inline-block shrink-0">
              {allThemes[soundscapePage]?.name}
            </span>
            <span
              title={currentCustomSample?.fileName ?? currentSampleNameEn}
              className={`truncate text-[8px] font-semibold uppercase font-mono ${isDark ? 'text-teal-400' : 'text-teal-700'}`}
            >
              {currentSampleNameEn}
            </span>
          </div>
        </div>

        {importError && (
          <div
            role="alert"
            className={`mb-1.5 px-2 py-1 rounded border flex items-center justify-between gap-2 text-[9px] font-mono ${
              isDark
                ? 'border-rose-500/50 bg-rose-950/40 text-rose-300'
                : 'border-rose-300 bg-rose-50 text-rose-700'
            }`}
          >
            <span className="truncate">{importError}</span>
            <button
              type="button"
              onClick={clearImportError}
              aria-label="Dismiss import error"
              className="p-0.5 rounded hover:opacity-80 shrink-0"
            >
              <X size={10} strokeWidth={2} />
            </button>
          </div>
        )}

        {/* Keep all categories visible as imports add pages and the deck changes width. */}
        <div
          className="flex flex-wrap items-center gap-1 py-0.5 mb-1.5"
          role="tablist"
          aria-label="Soundscape Categories"
          onKeyDown={handleCategoryKeyDown}
        >
          {allThemes.map((theme, idx) => {
            const isActive = soundscapePage === idx;
            return (
              <button
                key={theme.range}
                id={`${categoryId}-tab-${idx}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`${categoryId}-panel-${idx}`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => setSoundscapePage(idx)}
                title={`${idx + 1} ${theme.name} · ${theme.desc}`}
                className={`shrink-0 px-1.5 py-0.5 rounded text-[8px] max-md:text-[10px] max-md:min-h-6 font-mono whitespace-nowrap transition-colors cursor-pointer border ${
                  isActive
                    ? isDark
                      ? 'bg-teal-950/70 border-teal-500/80 text-teal-300 font-bold shadow-[0_0_8px_rgba(45,212,191,0.25)]'
                      : 'bg-teal-50 border-teal-600 text-teal-800 font-bold'
                    : isDark
                      ? 'bg-neutral-900/40 border-neutral-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      : 'bg-slate-100 border-neutral-200 text-neutral-600 hover:text-neutral-800 hover:border-neutral-300'
                }`}
              >
                <span className="opacity-60 mr-1">{theme.range.split('-')[0]}</span>
                {theme.shortName}
              </button>
            );
          })}
        </div>


        {/* Sliding Carousel Viewport with Mouse Drag / Swipe */}
        <div
          data-testid="soundscape-carousel-viewport"
          className="relative overflow-hidden w-full select-none cursor-grab active:cursor-grabbing touch-none"
          onPointerDown={handleCarouselPointerDown}
          onPointerMove={handleCarouselPointerMove}
          onPointerUp={handleCarouselPointerUp}
          onPointerCancel={handleCarouselPointerCancel}
        >
          <div
            className={`flex ${isDraggingSoundscape ? 'transition-none select-none' : 'transition-transform duration-300 ease-out'}`}
            style={{
              width: `${allThemes.length * 100}%`,
              transform: isDraggingSoundscape
                ? `translateX(calc(-${(soundscapePage * 100) / allThemes.length}% + ${
                    (soundscapePage === 0 && soundscapeDragDeltaX > 0) ||
                    (soundscapePage === allThemes.length - 1 && soundscapeDragDeltaX < 0)
                      ? soundscapeDragDeltaX * 0.25
                      : soundscapeDragDeltaX
                  }px))`
                : `translateX(-${(soundscapePage * 100) / allThemes.length}%)`
            }}
          >
            {allThemes.map((theme, pageIdx) => {
              const isCustomPage = pageIdx >= SOUNDSCAPE_THEMES.length;
              const pageStart = (isCustomPage ? pageIdx - SOUNDSCAPE_THEMES.length : pageIdx) * SOUNDSCAPE_PAGE_SIZE;
              const pageItems = isCustomPage
                ? customSamples
                    .slice(pageStart, pageStart + SOUNDSCAPE_PAGE_SIZE)
                    .map(c => ({
                      id: c.id,
                      name: c.name,
                      description: `${c.fileName} (${c.duration.toFixed(1)}s)`
                    }))
                : AMBIENT_SOUNDSCAPES.slice(pageStart, pageStart + SOUNDSCAPE_PAGE_SIZE).map(sc => ({
                    id: sc.id,
                    name: sc.name,
                    description: sc.description
                  }));

              return (
                <div
                  key={theme.range}
                  id={`${categoryId}-panel-${pageIdx}`}
                  role="tabpanel"
                  aria-labelledby={`${categoryId}-tab-${pageIdx}`}
                  aria-hidden={pageIdx !== soundscapePage}
                  inert={pageIdx !== soundscapePage}
                  style={{ width: `${100 / allThemes.length}%` }}
                  className="shrink-0 px-0.5 grid grid-cols-2 sm:grid-cols-5 content-start gap-1.5 aria-hidden:h-0"
                >
                  {pageItems.map(sc => {
                    const isSelected = currentSampleId === sc.id;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          if (hasDraggedSoundscapeRef.current || Math.abs(soundscapeDragDeltaX) > 6) return;
                          updateAmbient({ sampleId: sc.id });
                        }}
                        title={sc.description}
                        className={`min-w-0 px-2 py-1.5 rounded border text-left transition-all cursor-pointer ${
                          isSelected
                            ? isDark
                              ? 'bg-teal-950/40 border-teal-500/60 text-teal-300 shadow-[0_0_8px_rgba(20,184,166,0.15)] font-semibold'
                              : 'bg-teal-50 border-teal-500 text-teal-800 font-semibold'
                            : isDark
                              ? 'bg-neutral-900/40 border-neutral-800 hover:border-slate-600 text-slate-400 hover:text-slate-200'
                              : 'bg-white border-neutral-200 hover:border-neutral-300 text-neutral-600 hover:text-neutral-800'
                        }`}
                      >
                        <div className="text-[10px] leading-tight truncate">{sc.name}</div>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Controls Row: Knobs + Independent Channel Fader Bay */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch">
        <div className={`flex-1 grid grid-cols-3 gap-2.5 items-center justify-items-center p-2 rounded-lg border ${innerGridClass}`}>
          <Knob
            id={isInstance ? `${sourceId}-tone` : "ambient-tone"}
            label="Amb Tone"
            value={ambientParams.tone ?? 0.5}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            onChange={val => updateAmbient({ tone: val })}
          />

          <Knob
            id={isInstance ? `${sourceId}-breath-sync` : "ambient-breath-sync"}
            label="Breath Sync"
            value={ambientParams.breathSync ?? 0.35}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            onChange={val => updateAmbient({ breathSync: val })}
          />

          <Knob
            id={isInstance ? `${sourceId}-width` : "ambient-width"}
            label="Stereo Width"
            value={ambientParams.width ?? 0.65}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            onChange={val => updateAmbient({ width: val })}
          />
        </div>

        <div className={`flex sm:flex-col items-center justify-center p-2 rounded-lg min-w-[76px] self-stretch border ${faderBayClass}`}>
          <BipolarFader
            id={isInstance ? `${sourceId}-gain` : "ambient-gain"}
            label="Level"
            value={ambientParams.gain ?? 0.5}
            min={0}
            max={1}
            bipolar={false}
            height={115}
            assignedModulation={modulationRoutes[modId('gain')]}
            liveModOffset={computeLiveModOffset(modId('gain'))}
            onChange={val => updateAmbient({ gain: val })}
            onLongPress={() =>
              setActiveModTarget({ id: modId('gain'), label: `Ambient${instanceSuffix} Level` })
            }
          />
        </div>
      </div>
    </SourceCardShell>
  );
};
