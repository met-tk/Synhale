import React from 'react';
import { Power } from 'lucide-react';
import { LaneId, SoundSourceId, SoundSourceType } from '../../../types';

export interface SourceRouteSelectorProps {
  sourceId: SoundSourceId;
  sourceLabel: string;
  currentLane: LaneId;
  onChange?: (source: SoundSourceId, lane: LaneId) => void;
  isDark: boolean;
}

export const SourceRouteSelector: React.FC<SourceRouteSelectorProps> = ({
  sourceId,
  sourceLabel,
  currentLane,
  onChange,
  isDark
}) => {
  const options: { id: LaneId; label: string; activeColor: string }[] = [
    {
      id: 'laneA',
      label: 'BUS A',
      activeColor: isDark
        ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
        : 'bg-sky-50 text-sky-700 border-sky-400 font-semibold'
    },
    {
      id: 'laneB',
      label: 'BUS B',
      activeColor: isDark
        ? 'bg-teal-500/20 text-teal-300 border-teal-500/50'
        : 'bg-teal-50 text-teal-700 border-teal-400 font-semibold'
    },
    {
      id: 'thru',
      label: 'THRU',
      activeColor: isDark
        ? 'bg-slate-700/60 text-slate-200 border-slate-500'
        : 'bg-slate-200 text-slate-800 border-slate-400 font-semibold'
    }
  ];

  return (
    <div
      role="group"
      aria-label={`Route ${sourceLabel}`}
      className={`inline-flex items-center p-0.5 rounded-md border text-[9px] font-mono tracking-wider ${
        isDark ? 'bg-neutral-950/80 border-neutral-800' : 'bg-neutral-100 border-neutral-200'
      }`}
    >
      {options.map(opt => {
        const isActive = currentLane === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            data-testid={`route-toggle-${sourceId}-${opt.id}`}
            aria-label={`Route ${sourceLabel} to ${opt.label}`}
            aria-pressed={isActive}
            onClick={() => onChange?.(sourceId, opt.id)}
            className={`px-1.5 py-0.5 rounded transition-all select-none ${
              isActive
                ? `${opt.activeColor} border shadow-xs`
                : isDark
                ? 'text-slate-400 hover:text-slate-200 border-transparent'
                : 'text-neutral-500 hover:text-neutral-800 border-transparent'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};

export function getSourceCardThemeClasses(isDark: boolean) {
  return {
    cardContainerClass: isDark ? 'border-neutral-800 bg-[#07080c]/90' : 'border-neutral-200 bg-white/90 shadow-sm',
    cardHeaderBorderClass: isDark ? 'border-neutral-800/80' : 'border-neutral-200',
    cardTitleClass: isDark ? 'text-slate-200' : 'text-neutral-800',
    cardSubTitleClass: isDark ? 'text-slate-400' : 'text-neutral-500',
    innerCardClass: isDark ? 'bg-neutral-900/50 border-neutral-800/80' : 'bg-neutral-50/80 border-neutral-200',
    innerGridClass: isDark ? 'bg-neutral-900/40 border-neutral-800/60' : 'bg-neutral-50 border-neutral-200',
    faderBayClass: isDark ? 'border-neutral-800/80 bg-neutral-900/40' : 'border-neutral-200 bg-neutral-50'
  };
}

export interface SourceCardShellProps {
  sourceId: string;
  sourceType: SoundSourceType;
  typeName: string;
  instanceSuffix: string;
  typeCn: string;
  sourceLabel: string;
  bypassAriaLabel: string;
  icon: React.ReactNode;
  route: LaneId;
  isBypass: boolean;
  isDark: boolean;
  draggingItem?: { sourceId?: string } | null;
  onSourceRouteChange?: (sourceId: SoundSourceId, lane: LaneId) => void;
  onSourceDragStart: (sourceId: string, sourceType: SoundSourceType, sourceName: string) => (e: React.DragEvent) => void;
  onSourceTapLift?: (sourceId: string, sourceType: SoundSourceType, sourceName: string) => (e: React.MouseEvent) => void;
  onDragEnd: () => void;
  onToggleBypass: () => void;
  headerExtra?: React.ReactNode;
  headerControlsGapClass?: string;
  className?: string;
  children: React.ReactNode;
}

export const SourceCardShell: React.FC<SourceCardShellProps> = ({
  sourceId,
  sourceType,
  typeName,
  instanceSuffix,
  typeCn,
  sourceLabel,
  bypassAriaLabel,
  icon,
  route,
  isBypass,
  isDark,
  draggingItem,
  onSourceRouteChange,
  onSourceDragStart,
  onSourceTapLift: _onSourceTapLift,
  onDragEnd,
  onToggleBypass,
  headerExtra,
  headerControlsGapClass = 'gap-2',
  className = '',
  children
}) => {
  const { cardContainerClass, cardHeaderBorderClass, cardTitleClass, cardSubTitleClass } = getSourceCardThemeClasses(isDark);
  const isDragging = draggingItem?.sourceId === sourceId;
  const powerButtonClass = `p-1.5 rounded transition-colors ${
    isDark
      ? isBypass
        ? 'bg-neutral-900 text-slate-500 border border-neutral-800 hover:text-slate-300'
        : 'bg-emerald-950/60 text-emerald-400 border border-emerald-500/40 hover:bg-emerald-900/60'
      : isBypass
      ? 'bg-neutral-100 text-neutral-400 border border-neutral-300 hover:text-neutral-600'
      : 'bg-emerald-50 text-emerald-600 border border-emerald-300 hover:bg-emerald-100'
  }`;

  return (
    <div
      data-testid={`sound-source-${sourceId}`}
      className={`relative rounded-lg border p-3 transition-opacity ${className} ${cardContainerClass} ${
        isBypass ? 'opacity-40' : 'opacity-100'
      } ${
        isDragging ? 'opacity-30 border-dashed border-sky-400/60' : ''
      }`}
    >
      {/* Strip Header */}
      <div
        draggable={true}
        onDragStart={onSourceDragStart(sourceId, sourceType, `${typeName}${instanceSuffix}`)}
        onDragEnd={onDragEnd}
        title="拖至上方复制或删除"
        className={`flex items-center justify-between mb-3 border-b pb-1.5 select-none hover:bg-white/[0.02] rounded-t transition-colors ${cardHeaderBorderClass} ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        <div className="flex items-center gap-2">
          {icon}
          <span className={`text-xs font-medium tracking-wide uppercase ${cardTitleClass}`}>
            {typeName}{instanceSuffix}
          </span>
          <span className={`text-[10px] font-normal ${cardSubTitleClass}`}>
            {typeCn}
          </span>
          <div
            aria-hidden="true"
            className={`w-2 h-2 rounded-full ${isBypass ? 'bg-slate-700' : 'bg-emerald-500'}`}
          />
        </div>

        <div
          className={`flex items-center ${headerControlsGapClass}`}
          draggable={false}
          onDragStart={e => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onMouseDown={e => e.stopPropagation()}
        >
          <SourceRouteSelector
            sourceId={sourceId as SoundSourceId}
            sourceLabel={sourceLabel}
            currentLane={route}
            onChange={onSourceRouteChange}
            isDark={isDark}
          />
          {headerExtra}
          <button
            type="button"
            onClick={onToggleBypass}
            aria-label={bypassAriaLabel}
            className={powerButtonClass}
          >
            <Power size={12} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {children}
    </div>
  );
};
