import React from 'react';
import { Disc } from 'lucide-react';
import {
  ChannelStripParams,
  DeepPartial,
  ModulationRoute,
  BreathStage,
  SoundSourceId,
  LaneId,
  SoundSourceType,
  DroneParams
} from '../../../types';
import { DEFAULT_CHANNEL_STRIP } from '../../../audio/engine';
import { Knob } from '../knob';
import { BipolarFader } from '../fader';
import { SourceCardShell, getSourceCardThemeClasses } from './SourceCardShell';

export interface DroneCardProps {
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

export const DroneCard: React.FC<DroneCardProps> = ({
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
  const modId = (suffix: string) => (isInstance ? `${sourceId}-${suffix}` : `drone-${suffix}`);
  const typeName = 'Sub / Drone (432Hz)';
  const typeCn = isInstance ? '次谐波低频基底 (克隆通道)' : '次谐波低频基底';

  const droneParams = sourceId === 'drone'
    ? channelStrip.drone
    : { ...DEFAULT_CHANNEL_STRIP.drone, ...(channelStrip.instances?.[sourceId] || {}) };

  const updateDrone = (partial: DeepPartial<DroneParams>) => {
    if (sourceId === 'drone') {
      onChannelStripChange?.({ drone: partial });
    } else {
      onChannelStripChange?.({
        instances: {
          [sourceId]: {
            ...droneParams,
            ...partial
          }
        }
      });
    }
  };

  const isBypass = Boolean(droneParams.bypass);
  const route = activeSourceRoutes[sourceId] ?? 'laneA';
  const { innerGridClass, faderBayClass } = getSourceCardThemeClasses(isDark);

  return (
    <SourceCardShell
      sourceId={sourceId}
      sourceType="drone"
      typeName={typeName}
      instanceSuffix={instanceSuffix}
      typeCn={typeCn}
      sourceLabel={isInstance ? `Drone #${sourceId.split('_')[1]}` : 'Sub Drone'}
      bypassAriaLabel={isInstance ? `${typeName}${instanceSuffix} Bypass` : 'Drone Bypass'}
      icon={<Disc size={14} strokeWidth={1.5} className="text-indigo-400" />}
      route={route}
      isBypass={isBypass}
      isDark={isDark}
      draggingItem={draggingItem}
      onSourceRouteChange={onSourceRouteChange}
      onSourceDragStart={onSourceDragStart}
      onSourceTapLift={onSourceTapLift}
      onDragEnd={onDragEnd}
      onToggleBypass={() => updateDrone({ bypass: !isBypass })}
    >

      {/* Controls Row: Drone Knobs + Independent Channel Fader Bay */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch">
        <div className={`flex-1 grid grid-cols-2 gap-2.5 items-center justify-items-center p-2 rounded-lg border ${innerGridClass}`}>
          <Knob
            id={isInstance ? `${sourceId}-basefreq` : "drone-basefreq"}
            label="Base Freq"
            value={droneParams.baseFreq}
            min={20}
            max={200}
            step={0.5}
            unit=" Hz"
            formatValue={v => `${v.toFixed(1)} Hz`}
            breathStage={breathStage}
            onChange={val => updateDrone({ baseFreq: val })}
          />

          <Knob
            id={isInstance ? `${sourceId}-drift` : "drone-drift"}
            label="Pitch Drift"
            value={droneParams.pitchDrift}
            min={0}
            max={1}
            step={0.01}
            unit="%"
            formatValue={v => `${Math.round(v * 100)}%`}
            breathStage={breathStage}
            assignedModulation={modulationRoutes[modId('drift')]}
            liveModOffset={computeLiveModOffset(modId('drift'))}
            onChange={val => updateDrone({ pitchDrift: val })}
            onLongPress={() =>
              setActiveModTarget({ id: modId('drift'), label: `Pitch Drift${instanceSuffix}` })
            }
          />
        </div>

        <div className={`flex sm:flex-col items-center justify-center p-2 rounded-lg min-w-[76px] self-stretch border ${faderBayClass}`}>
          <BipolarFader
            id={isInstance ? `${sourceId}-gain` : "drone-gain"}
            label="Level"
            value={droneParams.gain}
            min={0}
            max={1}
            bipolar={false}
            height={115}
            assignedModulation={modulationRoutes[modId('gain')]}
            liveModOffset={computeLiveModOffset(modId('gain'))}
            onChange={val => updateDrone({ gain: val })}
            onLongPress={() =>
              setActiveModTarget({ id: modId('gain'), label: `Drone${instanceSuffix} Level` })
            }
          />
        </div>
      </div>
    </SourceCardShell>
  );
};
