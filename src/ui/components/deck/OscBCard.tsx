import React from 'react';
import { Wind } from 'lucide-react';
import {
  ChannelStripParams,
  DeepPartial,
  ModulationRoute,
  BreathStage,
  SoundSourceId,
  LaneId,
  SoundSourceType,
  NoiseType,
  OscBParams
} from '../../../types';
import { DEFAULT_CHANNEL_STRIP } from '../../../audio/engine';
import { Knob } from '../knob';
import { BipolarFader } from '../fader';
import { SourceCardShell, getSourceCardThemeClasses } from './SourceCardShell';

export interface OscBCardProps {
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
}

export const OscBCard: React.FC<OscBCardProps> = ({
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
  onDragEnd
}) => {
  const isInstance = sourceId.includes('_');
  const instanceSuffix = isInstance ? ` #${sourceId.split('_')[1]}` : '';
  const modId = (suffix: string) => (isInstance ? `${sourceId}-${suffix}` : `oscb-${suffix}`);
  const typeName = 'OSC B Pink Noise';
  const typeCn = isInstance ? '粉红气流噪声 (克隆通道)' : '粉红气流噪声';

  const oscBParams = sourceId === 'oscB'
    ? channelStrip.oscB
    : { ...DEFAULT_CHANNEL_STRIP.oscB, ...(channelStrip.instances?.[sourceId] || {}) };

  const updateOscB = (partial: DeepPartial<OscBParams>) => {
    if (sourceId === 'oscB') {
      onChannelStripChange?.({ oscB: partial });
    } else {
      onChannelStripChange?.({
        instances: {
          [sourceId]: {
            ...oscBParams,
            ...partial
          }
        }
      });
    }
  };

  const isBypass = Boolean(oscBParams.bypass);
  const route = activeSourceRoutes[sourceId] ?? 'laneA';
  const { innerGridClass, faderBayClass } = getSourceCardThemeClasses(isDark);

  const noiseTypeButtons = (
    <>
      {[
        { type: 'pink' as NoiseType, label: '粉噪' },
        { type: 'white' as NoiseType, label: '白噪' },
        { type: 'brown' as NoiseType, label: '红噪' },
        { type: 'violet' as NoiseType, label: '紫噪' }
      ].map(nt => {
        const currentNoiseType = oscBParams.noiseType ?? 'pink';
        const isSelected = currentNoiseType === nt.type;
        return (
          <button
            key={nt.type}
            type="button"
            onClick={() => updateOscB({ noiseType: nt.type })}
            className={`px-1.5 py-0.5 text-[9px] font-mono rounded border transition-colors ${
              isSelected
                ? 'border-violet-500 bg-violet-950/50 text-violet-300 font-medium'
                : isDark
                  ? 'border-neutral-800 bg-neutral-900 text-slate-500 hover:text-slate-300'
                  : 'border-neutral-300 bg-neutral-100 text-neutral-600 hover:text-neutral-900'
            }`}
          >
            {nt.label}
          </button>
        );
      })}
    </>
  );

  return (
    <SourceCardShell
      sourceId={sourceId}
      sourceType="oscB"
      typeName={typeName}
      instanceSuffix={instanceSuffix}
      typeCn={typeCn}
      sourceLabel={isInstance ? `OSC B #${sourceId.split('_')[1]}` : 'OSC B'}
      bypassAriaLabel={isInstance ? `${typeName}${instanceSuffix} Bypass` : 'OSC B Bypass'}
      icon={<Wind size={14} strokeWidth={1.5} className="text-violet-400" />}
      route={route}
      isBypass={isBypass}
      isDark={isDark}
      draggingItem={draggingItem}
      onSourceRouteChange={onSourceRouteChange}
      onSourceDragStart={onSourceDragStart}
      onSourceTapLift={onSourceTapLift}
      onDragEnd={onDragEnd}
      onToggleBypass={() => updateOscB({ bypass: !isBypass })}
      headerExtra={noiseTypeButtons}
      headerControlsGapClass="gap-1.5"
    >

      {/* Controls Row: Knob Matrix + Independent Channel Fader Bay */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch">
        <div className={`flex-1 grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-center justify-items-center p-2 rounded-lg border ${innerGridClass}`}>
          <Knob
            id={isInstance ? `${sourceId}-color` : "oscb-color"}
            label="Airway Color"
            value={oscBParams.color}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            assignedModulation={modulationRoutes[modId('color')]}
            liveModOffset={computeLiveModOffset(modId('color'))}
            onChange={val => updateOscB({ color: val })}
            onLongPress={() =>
              setActiveModTarget({ id: modId('color'), label: `Airway Color${instanceSuffix}` })
            }
          />

          <Knob
            id={isInstance ? `${sourceId}-friction` : "oscb-friction"}
            label="Friction (Q)"
            value={oscBParams.friction}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            onChange={val => updateOscB({ friction: val })}
          />

          <Knob
            id={isInstance ? `${sourceId}-lowcut` : "oscb-lowcut"}
            label="Low Cut"
            value={oscBParams.lowCut ?? 80}
            min={20}
            max={3000}
            step={5}
            unit="Hz"
            formatValue={v => `${Math.round(v)} Hz`}
            breathStage={breathStage}
            onChange={val => updateOscB({ lowCut: Math.round(val) })}
          />

          <Knob
            id={isInstance ? `${sourceId}-motion` : "oscb-motion"}
            label="Motion"
            value={oscBParams.motion ?? 0.2}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            onChange={val => updateOscB({ motion: val })}
          />
        </div>

        <div className={`flex sm:flex-col items-center justify-center p-2 rounded-lg min-w-[76px] self-stretch border ${faderBayClass}`}>
          <BipolarFader
            id={isInstance ? `${sourceId}-gain` : "oscb-gain"}
            label="Level"
            value={oscBParams.gain}
            min={0}
            max={1}
            bipolar={false}
            height={115}
            assignedModulation={modulationRoutes[modId('gain')]}
            liveModOffset={computeLiveModOffset(modId('gain'))}
            onChange={val => updateOscB({ gain: val })}
            onLongPress={() =>
              setActiveModTarget({ id: modId('gain'), label: `OSC B${instanceSuffix} Level` })
            }
          />
        </div>
      </div>
    </SourceCardShell>
  );
};
