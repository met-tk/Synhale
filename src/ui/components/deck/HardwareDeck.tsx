import React, { useState, useEffect, useRef } from 'react';
import {
  Sun,
  Moon,
  Radio,
  Sparkles,
  Plus,
  X
} from 'lucide-react';
import {
  ChannelStripParams,
  EffectsChainParams,
  DeepPartial,
  ModulationRoute,
  BreathStage,
  FullBreathCurveData,
  DEFAULT_EQ_PARAMS,
  ChordType,
  WarpMode,
  DEFAULT_OSC_A_PARAMS,
  DEFAULT_AMBIENT_PARAMS,
  SourceRouteMap,
  SoundSourceId,
  LaneId,
  DEFAULT_SOURCE_ROUTES,
  DEFAULT_LANE_A_ORDER,
  DEFAULT_LANE_B_ORDER,
  EffectModuleType,
  isValidEffectInstanceId,
  validateAddEffectToLane,
  validateMoveEffectBetweenLanes,
  validateUnstageEffectToLane,
  generateNextEffectInstanceId,
  SoundSourceType,
  getSoundSourceType
} from '../../../types';
import type { ParticleVisualGrain } from '../../../audio/nodes/GranularChannel';
import { SignalFlowGraph } from './SignalFlowGraph';
import {
  WAVETABLE_DEFINITIONS,
  MULTI_FRAME_WAVETABLES,
  generateMultiFramePreviewSvgPath
} from '../../../audio/dsp/wavetableData';
import { useTheme } from '../../theme';
import { useBackDismiss } from '../../hooks/useModalDialog';
import { Knob, ModulationCard } from '../knob';
import { BipolarFader } from '../fader';
import { BreathMacroTimelineScope } from '../vu/BreathMacroTimelineScope';
import { BottomSheetDrawer, DrawerItem } from '../drawer';
import { getSampleDuration } from '../../../audio/nodes/GranularSampleLibrary';
import { StageEnvelopeStudio } from '../mseg/StageEnvelopeStudio';
import {
  evaluateFullBreathCurve,
  extractStageMultipliersFromCurve,
  createCurveDataFromMultipliers
} from '../../../audio/dsp/curveMath';
import { computeLfoLiveValue } from '../../../audio/dsp/lfoMath';
import { OscACard } from './OscACard';
import { GranularCard } from './GranularCard';
import { OscBCard } from './OscBCard';
import { DroneCard } from './DroneCard';
import { AmbientCard } from './AmbientCard';
import { EffectRackCard, fmtPercent } from './EffectRackCard';
import { createBudgetFrameGate } from '../../../performance/budget';

export const CHORD_TYPE_OPTIONS: { type: ChordType; label: string; desc: string }[] = [
  { type: 'octave', label: 'OCT', desc: 'Octaves (0, 12, 24)' },
  { type: 'fifth', label: '5TH', desc: 'Power 5th (0, 7, 12)' },
  { type: 'major', label: 'MAJ', desc: 'Major Triad (0, 4, 7, 12)' },
  { type: 'minor', label: 'MIN', desc: 'Minor Triad (0, 3, 7, 12)' },
  { type: 'sus4', label: 'SUS4', desc: 'Suspended 4th (0, 5, 7, 12)' },
  { type: 'dom7', label: 'DOM7', desc: 'Dominant 7th (0, 4, 7, 10)' },
  { type: 'maj7', label: 'MAJ7', desc: 'Major 7th (0, 4, 7, 11)' },
  { type: 'min7', label: 'MIN7', desc: 'Minor 7th (0, 3, 7, 10)' },
  { type: 'sacred', label: 'SACRED', desc: 'Sacred 432Hz Overtones' }
];

export const WARP_MODE_OPTIONS: { mode: WarpMode; label: string }[] = [
  { mode: 'off', label: 'OFF' },
  { mode: 'pwm', label: 'PWM' },
  { mode: 'sync', label: 'SYNC' },
  { mode: 'bend', label: 'BEND' },
  { mode: 'mirror', label: 'MIRR' }
];

export const SOUNDSCAPE_THEMES = [
  { name: '江海潮涌', nameEn: 'OCEAN & WAVES', shortName: '江海', range: '01-10', desc: '潮汐、湖畔、海浪、礁石浪花与深海潜流' },
  { name: '雨境雨幕', nameEn: 'RAIN & STORMS', shortName: '雨境', range: '11-20', desc: '空山幽雨、暴雨、雷雨、檐下水滴与晨雾微霖' },
  { name: '林泉飞瀑', nameEn: 'STREAMS & CASCADES', shortName: '林泉', range: '21-30', desc: '山溪、瀑布、溶洞、碎石清溪与高山泉涌' },
  { name: '风啸寒原', nameEn: 'WIND & BLIZZARD', shortName: '风啸', range: '31-40', desc: '松风、秋风、暴雪、竹林、沙丘与峡谷风' },
  { name: '温暖地火', nameEn: 'FIRE & EMBERS', shortName: '地火', range: '41-50', desc: '壁炉、篝火、木炭余温、松果爆鸣与地热火息' },
  { name: '原野生态', nameEn: 'FOREST & BIOSPHERE', shortName: '原野', range: '51-60', desc: '夏夜蟋蟀、蝉鸣、晨鸟、池塘蛙鸣与湿地夜语' },
  { name: '精选混音 I', nameEn: 'CURATED MIXES I', shortName: '混一', range: '61-70', desc: '幽深森林、禅意庭园、壁炉、帐篷雨与深海水境' },
  { name: '精选混音 II', nameEn: 'CURATED MIXES II', shortName: '混二', range: '71-80', desc: '湖畔晨曦、夜晚花园、北欧冬日、雨中列车与林中小屋' },
  { name: '飞鸟游鲸', nameEn: 'WILDLIFE & MARINE', shortName: '飞鸟', range: '81-90', desc: '抹香鲸、海豚、林间鸟语、夜莺、猫头鹰与海鸥' },
  { name: '原野伴生', nameEn: 'ANIMALS & INSECTS', shortName: '生灵', range: '91-100', desc: '猫咪呼噜、草丛促织、青蛙、夏蝉、蜜蜂与荒原狼嚎' },
  { name: '冥想器乐', nameEn: 'MEDITATION & ACOUSTIC', shortName: '器乐', range: '101-110', desc: '颂钵回响、西藏铜钵、水晶钵、风铃、静心钟与竖琴' },
  { name: '城市生活', nameEn: 'URBAN & LIVING', shortName: '城市', range: '111-120', desc: '咖啡馆、绿皮列车、地铁、摇橹轻舟、风扇与白噪音' },
] as const;

// Module-level pure formatters: stable identities so memoized controls
// do not re-render when inline lambdas would allocate per frame.
const fmtBusMix = (v: number) => {
  if (Math.abs(v - 0.5) < 0.02) return 'BAL';
  return v < 0.5 ? `A${Math.round((0.5 - v) * 200)}%` : `B${Math.round((v - 0.5) * 200)}%`;
};
const fmtPan = (v: number) => {
  if (Math.abs(v) < 0.01) return 'C';
  return v < 0 ? `L${Math.round(Math.abs(v) * 100)}` : `R${Math.round(v * 100)}`;
};

const DEFAULT_CHANNEL_STRIP: ChannelStripParams = {
  oscA: {
    ...DEFAULT_OSC_A_PARAMS,
    particles: {
      rate: 1.5,
      density: 4,
      octaveRange: 2,
      scale: 'pentatonic',
      randomPan: 0.6,
      duration: 1.2,
      probability: 0.85
    }
  },
  granular: {
    rate: 1.5,
    density: 4,
    octaveRange: 2,
    scale: 'pentatonic',
    randomPan: 0.6,
    duration: 1.2,
    probability: 0.85,
    spray: 1,
    pitchJitter: 12,
    wavetableJitter: 2,
    grainShape: 'smooth',
    gain: 0.75,
    pan: 0.0,
    bypass: false,
    baseFreq: 216,
    wavetableIndex: 0,
    mode: 'ambient'
  },
  oscB: {
    color: 0.5,
    friction: 0.3,
    gain: 0.4,
    bypass: false,
    noiseType: 'pink',
    lowCut: 80,
    motion: 0.2,
    stereoWidth: 0.5
  },
  drone: {
    baseFreq: 54,
    pitchDrift: 0.2,
    gain: 0.18,
    bypass: false
  },
  ambient: {
    ...DEFAULT_AMBIENT_PARAMS
  }
};

const DEFAULT_EFFECTS: EffectsChainParams = {
  filter: {
    type: 'lowpass',
    cutoff: 1420,
    resonance: 2.0,
    bypass: false
  },
  gain: {
    value: 0.0,
    bypass: false,
    softClip: true
  },
  drive: {
    amount: 0.0,
    tone: 0.5,
    bypass: true
  },
  eq: {
    ...DEFAULT_EQ_PARAMS
  },
  delay: {
    time: 0.35,
    feedback: 0.4,
    damping: 4000,
    mix: 0.3,
    bypass: false
  },
  reverb: {
    decayTime: 3.5,
    damping: 0.5,
    mix: 0.35,
    bypass: false
  },
  masterGain: 0.8,
  masterPan: 0.0,
  lfo1: {
    rate: 0.15,
    depth: 0.25,
    shape: 'sine',
    polarity: 'bipolar',
    bypass: false
  },
  lfo2: {
    rate: 0.08,
    depth: 0.4,
    filterMod: 0.35,
    panMod: 0.3,
    tremoloMod: 0.1,
    shape: 'sine',
    polarity: 'bipolar',
    bypass: false
  },
  adsr: {
    attack: 0.8,
    decay: 1.5,
    sustain: 0.75,
    release: 2.5,
    bypass: false
  },
  busMix: 0.5,
  busLevelA: 1.0,
  busLevelB: 1.0
};

export const DEFAULT_MODULATION_ROUTES: Record<string, ModulationRoute> = {
  'filter-cutoff': {
    target: 'filter-cutoff',
    source: 'breathMacro',
    depth: 0.60,
    bipolar: false
  },
  'osca-morph': {
    target: 'osca-morph',
    source: 'breathMacro',
    depth: 0.70,
    bipolar: false
  },
  'oscb-color': {
    target: 'oscb-color',
    source: 'stageProgress',
    depth: 0.50,
    bipolar: false,
    stageMultipliers: { inhale: 0.95, holdIn: 0.85, exhale: 0.30, holdOut: 0.10, curve: 'smooth' }
  },
  'drone-drift': {
    target: 'drone-drift',
    source: 'lfo1',
    depth: 0.35,
    bipolar: true
  },
  'filter-resonance': {
    target: 'filter-resonance',
    source: 'lfo2',
    depth: 0.25,
    bipolar: false
  },
  'master-fader': {
    target: 'master-fader',
    source: 'stageProgress',
    depth: 1.0,
    bipolar: false,
    stageMultipliers: { inhale: 1.0, holdIn: 0.85, exhale: 0.25, holdOut: 0.0, curve: 'smooth' }
  }
};

export interface HardwareDeckProps {
  channelStrip?: DeepPartial<ChannelStripParams>;
  effects?: DeepPartial<EffectsChainParams>;
  modulationRoutes?: Record<string, ModulationRoute>;
  onModulationRoutesChange?: (routes: Record<string, ModulationRoute>) => void;
  breathMacro?: number;
  breathStage?: BreathStage;
  stageProgress?: number;
  isPlaying?: boolean;
  onChannelStripChange?: (params: DeepPartial<ChannelStripParams>) => void;
  onEffectsChange?: (params: DeepPartial<EffectsChainParams>) => void;
  onModulationRouteAssign?: (knobId: string, route: ModulationRoute | null) => void;
  className?: string;
  getVisualGrains?: (sourceId?: string) => ParticleVisualGrain[];
  getAudioCurrentTime?: () => number;
  effectOrder?: string[];
  onReorderEffects?: (newOrder: string[]) => void;
  sourceRoutes?: SourceRouteMap;
  onSourceRouteChange?: (source: SoundSourceId, lane: LaneId) => void;
  laneAOrder?: string[];
  laneBOrder?: string[];
  onLaneReorder?: (lane: 'laneA' | 'laneB', newOrder: string[]) => void;
  onMoveEffectBetweenLanes?: (effectId: string, fromLane: 'laneA' | 'laneB', toLane: 'laneA' | 'laneB') => void;
  onAddEffectToLane?: (lane: 'laneA' | 'laneB', effectId: string) => void;
  onRemoveEffectFromLane?: (lane: 'laneA' | 'laneB', effectId: string) => void;
  onDragModuleChange?: (module: any) => void;
  draggingItem?: any;
  activeSources?: string[];
  stagedEffectIds?: string[];
  onUnstageEffect?: (effectId: string, targetLane: 'laneA' | 'laneB', targetIndex?: number) => void;
  onStageEffect?: (effectId: string, fromLane: 'laneA' | 'laneB' | 'staged') => void;
}

export const AVAILABLE_EFFECT_MODULES: {
  id: EffectModuleType;
  code: string;
  name: string;
  cnName: string;
  desc: string;
}[] = [
  { id: 'filter', code: 'FLT', name: 'Analog Filter', cnName: '模拟滤波器', desc: '12/24dB 多模式状态变量滤波' },
  { id: 'drive', code: 'DRV', name: 'Tape Saturation', cnName: '饱和染色', desc: '温润双曲正切模拟染色失真' },
  { id: 'gain', code: 'PRE', name: 'Preamp Gain', cnName: '前级增益', desc: '纯净电平增益与软削波保护' },
  { id: 'eq', code: 'EQ4', name: 'Parametric EQ', cnName: '四段均衡', desc: '低频/中低频/中高频/高频四段参量滤波' },
  { id: 'adsr', code: 'ENV', name: 'Breath Envelope', cnName: '呼吸包络', desc: '基于呼吸周期的动态振幅塑形' },
  { id: 'delay', code: 'DLY', name: 'Ping-Pong Delay', cnName: '灵性延迟', desc: '立体声乒乓交替反馈空间延迟' },
  { id: 'reverb', code: 'REV', name: 'Shimmer Reverb', cnName: '空间混响', desc: '卷积脉冲/算法漫反射空灵残响' },
  { id: 'lfo', code: 'LFO', name: 'Dual LFO Modulation', cnName: '双低频调制器', desc: '双通道自由波形调制源与空间颤音' }
];

export { SourceRouteSelector } from './SourceCardShell';

export const HardwareDeck: React.FC<HardwareDeckProps> = ({
  channelStrip: rawChannelStrip = DEFAULT_CHANNEL_STRIP,
  effects: rawEffects = DEFAULT_EFFECTS,
  modulationRoutes: propsModulationRoutes,
  onModulationRoutesChange,
  breathMacro = 0.5,
  breathStage,
  stageProgress,
  isPlaying = false,
  onChannelStripChange,
  onEffectsChange,
  onModulationRouteAssign,
  className = '',
  getVisualGrains,
  getAudioCurrentTime,
  effectOrder,
  onReorderEffects,
  sourceRoutes: propsSourceRoutes = DEFAULT_SOURCE_ROUTES,
  onSourceRouteChange,
  laneAOrder = DEFAULT_LANE_A_ORDER,
  laneBOrder = DEFAULT_LANE_B_ORDER,
  onLaneReorder,
  onMoveEffectBetweenLanes,
  onAddEffectToLane,
  onRemoveEffectFromLane,
  onDragModuleChange,
  draggingItem: controlledDraggingItem,
  activeSources: propsActiveSources,
  stagedEffectIds,
  onUnstageEffect,
  onStageEffect
}) => {
  const activeSources = propsActiveSources ?? ['oscA', 'granular', 'oscB', 'drone', 'ambient'];

  // Memoized merged params: the deck re-renders at modulation tick rate, and
  // rebuilding these object identities each render would defeat React.memo on
  // every card child (critical on low-tier Android WebViews).
  const channelStrip: ChannelStripParams = React.useMemo(() => ({
    ...DEFAULT_CHANNEL_STRIP,
    ...rawChannelStrip,
    oscA: { ...DEFAULT_CHANNEL_STRIP.oscA, ...(rawChannelStrip?.oscA || {}) },
    oscB: { ...DEFAULT_CHANNEL_STRIP.oscB, ...(rawChannelStrip?.oscB || {}) },
    drone: { ...DEFAULT_CHANNEL_STRIP.drone, ...(rawChannelStrip?.drone || {}) },
    granular: { ...DEFAULT_CHANNEL_STRIP.granular, ...(rawChannelStrip?.granular || {}) },
    ambient: { ...DEFAULT_AMBIENT_PARAMS, ...(rawChannelStrip?.ambient || {}) },
    instances: rawChannelStrip?.instances || {}
  }) as ChannelStripParams, [rawChannelStrip]);

  const effects: EffectsChainParams = React.useMemo(() => ({
    ...DEFAULT_EFFECTS,
    ...rawEffects,
    filter: { ...DEFAULT_EFFECTS.filter, ...(rawEffects?.filter || {}) },
    drive: { ...DEFAULT_EFFECTS.drive, ...(rawEffects?.drive || {}) },
    delay: { ...DEFAULT_EFFECTS.delay, ...(rawEffects?.delay || {}) },
    reverb: { ...DEFAULT_EFFECTS.reverb, ...(rawEffects?.reverb || {}) },
    eq: { ...DEFAULT_EFFECTS.eq, ...(rawEffects?.eq || {}) },
    gain: { ...DEFAULT_EFFECTS.gain, ...(rawEffects?.gain || {}) },
    lfo1: { ...DEFAULT_EFFECTS.lfo1, ...(rawEffects?.lfo1 || {}) },
    lfo2: { ...DEFAULT_EFFECTS.lfo2, ...(rawEffects?.lfo2 || {}) },
    adsr: { ...DEFAULT_EFFECTS.adsr, ...(rawEffects?.adsr || {}) },
    busMix: rawEffects?.busMix ?? DEFAULT_EFFECTS.busMix ?? 0.5,
    busLevelA: rawEffects?.busLevelA ?? DEFAULT_EFFECTS.busLevelA ?? 1.0,
    busLevelB: rawEffects?.busLevelB ?? DEFAULT_EFFECTS.busLevelB ?? 1.0
  }) as EffectsChainParams, [rawEffects]);

  const { isDark, toggleTheme } = useTheme();

  // Active Modulation Card
  const [activeModTarget, setActiveModTarget] = useState<{ id: string; label: string } | null>(null);
  const [studioTarget, setStudioTarget] = useState<{ id: string; label: string }>({
    id: 'master-fader',
    label: 'Master Volume'
  });
  const [internalRoutes, setInternalRoutes] = useState<Record<string, ModulationRoute>>(
    propsModulationRoutes ?? DEFAULT_MODULATION_ROUTES
  );

  useEffect(() => {
    if (propsModulationRoutes) {
      setInternalRoutes(propsModulationRoutes);
    }
  }, [propsModulationRoutes]);

  const modulationRoutes = propsModulationRoutes ?? internalRoutes;
  const setModulationRoutes = (updater: React.SetStateAction<Record<string, ModulationRoute>>) => {
    const next = typeof updater === 'function' ? updater(modulationRoutes) : updater;
    setInternalRoutes(next);
    onModulationRoutesChange?.(next);
  };
  const [isStageStudioOpen, setIsStageStudioOpen] = useState(false);

  // Internal source routing state for instantaneous optimistic UI response
  const [internalSourceRoutes, setInternalSourceRoutes] = useState<SourceRouteMap>(
    propsSourceRoutes ?? DEFAULT_SOURCE_ROUTES
  );

  useEffect(() => {
    if (propsSourceRoutes) {
      setInternalSourceRoutes(propsSourceRoutes);
    }
  }, [propsSourceRoutes]);

  const activeSourceRoutes: SourceRouteMap = React.useMemo(() => ({
    ...DEFAULT_SOURCE_ROUTES,
    ...(propsSourceRoutes || {}),
    ...internalSourceRoutes
  }), [internalSourceRoutes, propsSourceRoutes]);

  const handleSourceRouteToggle = React.useCallback((source: SoundSourceId, lane: LaneId) => {
    setInternalSourceRoutes(prev => ({ ...prev, [source]: lane }));
    onSourceRouteChange?.(source, lane);
  }, [onSourceRouteChange]);

  // Stable handlers for the three BipolarFader call sites: fresh lambdas here
  // would defeat the fader's React.memo at modulation tick rate.
  const handleMasterGainChange = React.useCallback(
    (val: number) => onEffectsChange?.({ masterGain: val }),
    [onEffectsChange]
  );
  const handleBusLevelAChange = React.useCallback(
    (val: number) => onEffectsChange?.({ busLevelA: val }),
    [onEffectsChange]
  );
  const handleBusLevelBChange = React.useCallback(
    (val: number) => onEffectsChange?.({ busLevelB: val }),
    [onEffectsChange]
  );
  const openMasterModTarget = React.useCallback(
    () => setActiveModTarget({ id: 'master-fader', label: 'Master Volume' }),
    []
  );
  const openBusAModTarget = React.useCallback(
    () => setActiveModTarget({ id: 'bus-master-a', label: 'BUS A Master Level' }),
    []
  );
  const openBusBModTarget = React.useCallback(
    () => setActiveModTarget({ id: 'bus-master-b', label: 'BUS B Master Level' }),
    []
  );
  const openMasterStageStudio = React.useCallback(() => {
    setStudioTarget({ id: 'master-fader', label: 'Master Volume' });
    setIsStageStudioOpen(true);
  }, []);

  // Add Module Modal Popover state
  const [addModuleLane, setAddModuleLane] = useState<'laneA' | 'laneB' | null>(null);
  useBackDismiss(addModuleLane !== null, () => setAddModuleLane(null));

  // Wavetable Drawer
  const [activeWavetableDrawerSource, setActiveWavetableDrawerSource] = useState<string | null>(null);
  const isWavetableDrawerOpen = Boolean(activeWavetableDrawerSource);
  const setIsWavetableDrawerOpen = (open: boolean) => setActiveWavetableDrawerSource(open ? 'oscA' : null);

  // Only run LFO UI animation ticks while playing AND when at least one active (unbypassed) LFO route exists.
  const hasActiveLfoRoute = React.useMemo(() => {
    const lfoModuleBypassed = Boolean(effects.lfo?.bypass);
    const lfo1Bypassed = lfoModuleBypassed || Boolean(effects.lfo1?.bypass);
    const lfo2Bypassed = lfoModuleBypassed || Boolean(effects.lfo2?.bypass);
    return Object.values(modulationRoutes).some(route => {
      if (!route) return false;
      if (route.source === 'lfo1') return !lfo1Bypassed;
      if (route.source === 'lfo2') return !lfo2Bypassed;
      return false;
    });
  }, [modulationRoutes, effects.lfo?.bypass, effects.lfo1?.bypass, effects.lfo2?.bypass]);

  // Frame ticker synchronized with AudioContext clock when an LFO route is active
  const [internalTime, setInternalTime] = useState(0);

  useEffect(() => {
    if (!isPlaying || !hasActiveLfoRoute) return;
    let frameId: number;
    let last = performance.now();
    // 低端设备帧率上限,时间轴基于 dt 累加,跳帧不丢时间
    const frameGate = createBudgetFrameGate();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      if (frameGate(now)) {
        last = now;
        const audioNow = getAudioCurrentTime?.();
        if (typeof audioNow === 'number' && Number.isFinite(audioNow) && audioNow > 0) {
          setInternalTime(audioNow);
        } else {
          setInternalTime(prev => prev + dt);
        }
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, hasActiveLfoRoute, getAudioCurrentTime]);

  const lfo1Rate = effects.lfo1?.rate ?? 0.15;
  const lfo2Rate = effects.lfo2?.rate ?? 0.08;

  // Real-time Serum-style modulation offset calculation for each knob.
  // useCallback keeps the identity stable across modulation ticks so memoized
  // children (Knob, deck cards) do not re-render on every frame.
  const computeLiveModOffset = React.useCallback((knobId: string): number => {
    const route = modulationRoutes[knobId];
    if (!route) return 0;

    switch (route.source) {
      case 'breathMacro': {
        const bm = breathMacro ?? 0.5;
        return route.bipolar ? (bm * 2 - 1) : bm;
      }
      case 'lfo1':
      case 'lfo2': {
        if (!isPlaying) return 0;
        const lfoCfg = route.source === 'lfo1' ? effects.lfo1 : effects.lfo2;
        const rate = route.source === 'lfo1' ? lfo1Rate : lfo2Rate;
        const shape = lfoCfg?.shape ?? 'sine';
        const depth = lfoCfg?.depth ?? 1.0;
        const bypass = Boolean(effects.lfo?.bypass || lfoCfg?.bypass);
        const polarity = route.bipolar !== undefined
          ? (route.bipolar ? 'bipolar' : 'unipolar')
          : (lfoCfg?.polarity ?? 'bipolar');
        return computeLfoLiveValue(rate, depth, shape, bypass, internalTime, polarity);
      }
      case 'stageProgress': {
        const stage = breathStage ?? 'inhale';
        const p = stageProgress ?? 0.5;
        if (route.curveData && stage) {
          const curveVal = evaluateFullBreathCurve(route.curveData, stage, p);
          return route.bipolar ? (curveVal * 2 - 1) : curveVal;
        }
        const mults = route.stageMultipliers;
        if (mults && stage) {
          // Continuous cyclic transitions across 4 breath stages:
          // Inhale: holdOut -> inhale
          // HoldIn: inhale -> holdIn
          // Exhale: holdIn -> exhale
          // HoldOut: exhale -> holdOut
          let fromVal = mults.holdOut;
          let toVal = mults.inhale;
          if (stage === 'holdIn') {
            fromVal = mults.inhale;
            toVal = mults.holdIn;
          } else if (stage === 'exhale') {
            fromVal = mults.holdIn;
            toVal = mults.exhale;
          } else if (stage === 'holdOut') {
            fromVal = mults.exhale;
            toVal = mults.holdOut;
          }

          let t = Math.max(0, Math.min(1, p));
          const curve = mults.curve ?? 'smooth';
          if (curve === 'smooth') {
            t = 0.5 * (1 - Math.cos(Math.PI * t));
          } else if (curve === 'step') {
            t = 1.0;
          }
          const val = fromVal + (toVal - fromVal) * t;
          return route.bipolar ? (val * 2 - 1) : val;
        }
        return route.bipolar ? (p * 2 - 1) : p;
      }
      case 'manual':
      default:
        return 0;
    }
  }, [modulationRoutes, breathMacro, isPlaying, effects.lfo?.bypass, effects.lfo1, effects.lfo2, lfo1Rate, lfo2Rate, breathStage, stageProgress, internalTime]);

  const handleModAssign = (route: ModulationRoute) => {
    if (!activeModTarget) return;
    setModulationRoutes(prev => ({ ...prev, [activeModTarget.id]: route }));
    onModulationRouteAssign?.(activeModTarget.id, route);
  };

  const handleModUnassign = () => {
    if (!activeModTarget) return;
    setModulationRoutes(prev => {
      const next = { ...prev };
      delete next[activeModTarget.id];
      return next;
    });
      onModulationRouteAssign?.(activeModTarget.id, null);
  };

  const handleStudioSave = (newCurve: FullBreathCurveData) => {
    const targetId = studioTarget?.id || 'master-fader';
    const updatedMultipliers = extractStageMultipliersFromCurve(newCurve);

    const existingRoute = modulationRoutes[targetId] ?? (DEFAULT_MODULATION_ROUTES[targetId] ?? {
      target: targetId,
      source: 'stageProgress',
      depth: 1.0,
      bipolar: false
    });

    const updatedRoute: ModulationRoute = {
      ...existingRoute,
      target: targetId,
      source: 'stageProgress',
      curveData: newCurve,
      stageMultipliers: updatedMultipliers
    };

    setModulationRoutes(prev => ({
      ...prev,
      [targetId]: updatedRoute
    }));
    onModulationRouteAssign?.(targetId, updatedRoute);
  };

  const previewContextRef = useRef<AudioContext | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewContextClosing = useRef(false);
  const stopWavetablePreview = () => {
    if (previewTimerRef.current !== null) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = null;
    // Keep the lazily-created preview context alive across previews: browsers cap
    // the number of live AudioContexts (~6 in Chrome), and each one holds a
    // native audio thread. Suspend instead of close; the next preview resumes it.
    const context = previewContextRef.current;
    if (context && context.state === 'running') {
      try {
        void context.suspend().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  };
  useEffect(() => () => {
    if (previewTimerRef.current !== null) clearTimeout(previewTimerRef.current);
    const context = previewContextRef.current;
    previewContextRef.current = null;
    if (context && !previewContextClosing.current) {
      previewContextClosing.current = true;
      try {
        void context.close().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }, []);

  const playWavetableAudioPreview = (sliceIndex: number) => {
    const slice = WAVETABLE_DEFINITIONS[sliceIndex];
    if (!slice) return;
    stopWavetablePreview();
    try {
      const ensurePreviewContext = (): AudioContext | null => {
        if (previewContextRef.current) return previewContextRef.current;
        const AudioContextClass: typeof AudioContext | undefined =
          window.AudioContext ||
          (typeof (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext === 'function'
            ? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
            : undefined);
        if (!AudioContextClass) {
          console.warn('HardwareDeck.playWavetableAudioPreview: AudioContext unavailable');
          return null;
        }
        const ctx = new AudioContextClass();
        previewContextRef.current = ctx;
        return ctx;
      };

      const ctx = ensurePreviewContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => { /* ignore */ });
      }

      const wave = ctx.createPeriodicWave(slice.real, slice.imag, { disableNormalization: false });
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.setPeriodicWave(wave);
      osc.frequency.setValueAtTime(320, ctx.currentTime);

      // 1.0s full preview duration with musical attack, sustain, and smooth release
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
      gain.gain.setValueAtTime(0.18, now + 0.85);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 1.0);

      previewTimerRef.current = setTimeout(stopWavetablePreview, 1050);
    } catch (err) {
      console.warn('HardwareDeck.playWavetableAudioPreview failed', err);
      stopWavetablePreview();
    }
  };

  // Memoized: regenerating SVG preview paths for every wavetable on every
  // render is expensive on low-tier Android; the drawer only opens on demand
  // and preview playback reads latest state via ref-less closure anyway.
  const wavetableDrawerItems: DrawerItem[] = React.useMemo(() => MULTI_FRAME_WAVETABLES.map(w => ({
    id: String(w.id),
    label: `${w.id.toString().padStart(2, '0')}: ${w.name}`,
    description: w.category,
    badge: `${w.sliceIndices.length} Frames`,
    previewSvgPath: generateMultiFramePreviewSvgPath(w.id, 64, 28),
    onPreviewAudio: () => {
      playWavetableAudioPreview(w.sliceIndices[0]);
    }
  })), []);

  const sectionTitleClass = isDark ? 'text-slate-400 border-neutral-800' : 'text-neutral-500 border-neutral-200';


  const activeLaneAOrder = React.useMemo(() => {
    if (laneAOrder !== undefined) return laneAOrder;
    if (effectOrder !== undefined) return effectOrder;
    return DEFAULT_LANE_A_ORDER;
  }, [laneAOrder, effectOrder]);

  const activeLaneBOrder = React.useMemo(() => {
    if (laneBOrder !== undefined) return laneBOrder;
    return DEFAULT_LANE_B_ORDER;
  }, [laneBOrder]);

  const handleTransferEffect = (effectId: string, fromLane: 'laneA' | 'laneB') => {
    const toLane = fromLane === 'laneA' ? 'laneB' : 'laneA';
    onMoveEffectBetweenLanes?.(effectId, fromLane, toLane);
  };

  // Internal drag state mirrors the two payload shapes emitted by
  // handleDragStart (effect) and handleSourceDragStart (source). Replaces the
  // previous `{...} | any` union that collapsed to `any` and bypassed type
  // safety for every consumer of `draggingItem`.
  type InternalDraggingItem =
    | { kind: 'effect'; effectId: string; lane: 'laneA' | 'laneB' | 'staged'; effectName: string }
    | { kind: 'source'; sourceId: string; sourceType: SoundSourceType; sourceName: string }
    | null;

  // Narrowed payload shape produced by handleDragStart (effect lane). Used as
  // a type guard for JSON.parse results coming back from the dataTransfer
  // layer, replacing the prior `let data: any` pattern that bypassed TS
  // safety. Source payloads (handleSourceDragStart) intentionally fail this
  // guard so drop handlers on effect lanes/cards can early-return without
  // touching unsafe `.effectId` accessors.
  type EffectDragPayload = {
    kind: 'effect';
    effectId: string;
    lane: 'laneA' | 'laneB' | 'staged';
    effectName: string;
  };

  const isEffectDragPayload = (obj: unknown): obj is EffectDragPayload => {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return false;
    const o = obj as Record<string, unknown>;
    if (o.kind !== 'effect') return false;
    if (typeof o.effectId !== 'string' || !isValidEffectInstanceId(o.effectId)) return false;
    if (o.lane !== 'laneA' && o.lane !== 'laneB' && o.lane !== 'staged') return false;
    if (typeof o.effectName !== 'string') return false;
    return true;
  };

  const parseEffectDragPayload = (e: React.DragEvent): EffectDragPayload | null => {
    try {
      const raw = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return isEffectDragPayload(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  // ---- 触屏按住并移动拖拽（上移至全局监听之前，确保 Escape / blur 可即时销毁定时器与 ghost DOM）----
  const touchDragRef = useRef<{
    pointerId: number;
    effectId: string;
    lane: 'laneA' | 'laneB';
    effectName: string;
    startX: number;
    startY: number;
    armed: boolean;
    dragging: boolean;
    ghostEl: HTMLElement | null;
    lastHudBay: string | null;
    lastSlotTarget: { lane: 'laneA' | 'laneB'; index: number; effectId: string | null } | null;
  } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTouchDrag = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    const st = touchDragRef.current;
    if (st?.ghostEl && st.ghostEl.parentNode) {
      st.ghostEl.parentNode.removeChild(st.ghostEl);
    }
    touchDragRef.current = null;
  };

  const [internalDraggingItem, setInternalDraggingItem] = useState<InternalDraggingItem>(null);
  const draggingItem = controlledDraggingItem !== undefined ? controlledDraggingItem : internalDraggingItem;
  const [dragOverEffectId, setDragOverEffectId] = useState<string | null>(null);
  const [dragInsertion, setDragInsertion] = useState<{ lane: 'laneA' | 'laneB'; index: number } | null>(null);
  const onDragModuleChangeRef = useRef(onDragModuleChange);
  onDragModuleChangeRef.current = onDragModuleChange;
  const isDraggingRef = useRef(false);

  useEffect(() => {
    isDraggingRef.current = Boolean(controlledDraggingItem || internalDraggingItem);
  }, [controlledDraggingItem, internalDraggingItem]);

  useEffect(() => {
    if (controlledDraggingItem === null) {
      setInternalDraggingItem(null);
      setDragOverEffectId(null);
      setDragInsertion(null);
      isDraggingRef.current = false;
    }
  }, [controlledDraggingItem]);

  useEffect(() => {
    const handleGlobalDragEnd = () => {
      clearTouchDrag();
      setInternalDraggingItem(null);
      setDragOverEffectId(null);
      setDragInsertion(null);
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        onDragModuleChangeRef.current?.(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleGlobalDragEnd();
    };
    window.addEventListener('dragend', handleGlobalDragEnd);
    window.addEventListener('drop', handleGlobalDragEnd);
    window.addEventListener('blur', handleGlobalDragEnd);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTouchDrag();
      window.removeEventListener('dragend', handleGlobalDragEnd);
      window.removeEventListener('drop', handleGlobalDragEnd);
      window.removeEventListener('blur', handleGlobalDragEnd);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleDragStart = (effectId: string, lane: 'laneA' | 'laneB', effectName: string) => (e: React.DragEvent) => {
    // A native long-press dragstart must not bypass the touch movement threshold.
    if (touchDragRef.current || (e.target as HTMLElement)?.closest?.('button, input, select, textarea, a, [role="slider"]')) {
      e.preventDefault();
      return;
    }
    const payload = { kind: 'effect', effectId, lane, effectName } as const;
    try {
      e.dataTransfer.setData('application/json', JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'move';
    } catch {}
    isDraggingRef.current = true;
    setInternalDraggingItem(payload);
    onDragModuleChange?.(payload);
  };

  const handleSourceDragStart = (sourceId: string, sourceType: SoundSourceType, sourceName: string) => (e: React.DragEvent) => {
    if ((e.target as HTMLElement)?.closest?.('button, input, select, textarea, a, [role="slider"]')) {
      e.preventDefault();
      return;
    }
    const payload = { kind: 'source', sourceId, sourceType, sourceName } as const;
    try {
      e.dataTransfer.setData('application/json', JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
      e.dataTransfer.effectAllowed = 'copyMove';
    } catch {}
    isDraggingRef.current = true;
    setInternalDraggingItem(payload);
    onDragModuleChange?.(payload);
  };

  const handleDragEnd = () => {
    isDraggingRef.current = false;
    setInternalDraggingItem(null);
    setDragOverEffectId(null);
    setDragInsertion(null);
    onDragModuleChange?.(null);
  };

  const computeCardInsertIndex = (
    lane: 'laneA' | 'laneB',
    slotIndex: number,
    isTopHalf: boolean,
    activeItem: EffectDragPayload | InternalDraggingItem
  ): number | null => {
    const order = lane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
    const sourceIndex =
      activeItem && activeItem.kind === 'effect' && activeItem.lane === lane
        ? order.indexOf(activeItem.effectId)
        : -1;
    if (sourceIndex !== -1) {
      if (slotIndex === sourceIndex) return null;
      if (slotIndex === sourceIndex + 1) return slotIndex + 1;
      if (slotIndex === sourceIndex - 1) return slotIndex;
    }
    return isTopHalf ? slotIndex : slotIndex + 1;
  };

  const computeDisplayRank = (lane: 'laneA' | 'laneB', insertIndex: number): number => {
    const active = draggingItem ?? internalDraggingItem;
    const order = lane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
    const sourceIndex =
      active && active.kind === 'effect' && active.lane === lane
        ? order.indexOf(active.effectId)
        : -1;
    return sourceIndex !== -1 && insertIndex > sourceIndex ? insertIndex : insertIndex + 1;
  };

  const computeLaneGapInsertIndex = (
    containerEl: HTMLElement,
    lane: 'laneA' | 'laneB',
    clientY: number,
    activeItem: EffectDragPayload | InternalDraggingItem
  ): number | null => {
    const order = lane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
    const slots = Array.from(containerEl.querySelectorAll<HTMLElement>(`[data-rack-slot-lane="${lane}"]`));
    if (slots.length === 0) return 0;
    if (typeof clientY !== 'number' || !Number.isFinite(clientY)) return order.length;

    let anyMeasured = false;
    let rawIdx = slots.length;
    for (let i = 0; i < slots.length; i++) {
      const rect = slots[i].getBoundingClientRect();
      if (rect.height > 0) {
        anyMeasured = true;
        if (clientY < rect.top + rect.height / 2) {
          rawIdx = i;
          break;
        }
      }
    }
    if (!anyMeasured) return order.length;

    if (activeItem && activeItem.kind === 'effect' && activeItem.lane === lane) {
      const sourceIndex = order.indexOf(activeItem.effectId);
      if (sourceIndex !== -1 && (rawIdx === sourceIndex || rawIdx === sourceIndex + 1)) {
        return null;
      }
    }
    return rawIdx;
  };

  const handleDragOverCard = (effectId: string, lane: 'laneA' | 'laneB', index: number) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const hasHeight = rect && rect.height > 0;
    const midY = hasHeight ? rect.top + rect.height / 2 : 0;
    const clientY = typeof e.clientY === 'number' && !Number.isNaN(e.clientY) ? e.clientY : 0;
    const isTopHalf = hasHeight ? clientY < midY : true;
    const active = draggingItem ?? internalDraggingItem;
    const insertIndex = computeCardInsertIndex(lane, index, isTopHalf, active);

    if (insertIndex === null) {
      if (dragInsertion !== null) setDragInsertion(null);
      if (dragOverEffectId !== null) setDragOverEffectId(null);
      return;
    }

    if (!dragInsertion || dragInsertion.lane !== lane || dragInsertion.index !== insertIndex) {
      setDragInsertion({ lane, index: insertIndex });
    }
    if (dragOverEffectId !== effectId) {
      setDragOverEffectId(effectId);
    }
  };

  const handleDragLeaveCard = (effectId: string) => (e: React.DragEvent) => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      if (dragOverEffectId === effectId) {
        setDragOverEffectId(null);
      }
    }
  };

  const handleDragOverLane = (lane: 'laneA' | 'laneB') => (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const active = draggingItem ?? internalDraggingItem;
    const gapIdx = computeLaneGapInsertIndex(e.currentTarget as HTMLElement, lane, e.clientY, active);
    if (gapIdx === null) {
      if (dragInsertion?.lane === lane) setDragInsertion(null);
    } else if (!dragInsertion || dragInsertion.lane !== lane || dragInsertion.index !== gapIdx) {
      setDragInsertion({ lane, index: gapIdx });
    }
    if (dragOverEffectId !== null) {
      setDragOverEffectId(null);
    }
  };

  const handleDragLeaveLane = (lane: 'laneA' | 'laneB') => (e: React.DragEvent) => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
        return;
      }
    }
    if (dragInsertion?.lane === lane) {
      setDragInsertion(null);
    }
    setDragOverEffectId(null);
  };

  const clearDragState = () => {
    isDraggingRef.current = false;
    setDragOverEffectId(null);
    setDragInsertion(null);
    setInternalDraggingItem(null);
    onDragModuleChange?.(null);
  };

  // ---- 放置核心（纯逻辑）：HTML5 拖放与触屏长按移动拖放共用 ----

  const resolveDropOnCard = (
    activeItem: EffectDragPayload | InternalDraggingItem,
    targetLane: 'laneA' | 'laneB',
    targetIndex: number
  ) => {
    if (!activeItem) return;
    if (activeItem.kind !== 'effect') return;
    const sourceEffectId = activeItem.effectId;
    const sourceLane = activeItem.lane;
    if (!sourceEffectId || !sourceLane || !isValidEffectInstanceId(sourceEffectId)) return;

    if (sourceLane === 'staged') {
      if (stagedEffectIds !== undefined && !stagedEffectIds.includes(sourceEffectId)) return;
      if (!validateUnstageEffectToLane(sourceEffectId, targetLane, activeLaneAOrder, activeLaneBOrder).allowed) {
        return;
      }
      onUnstageEffect?.(sourceEffectId, targetLane, targetIndex);
      return;
    }

    const sourceOrder = sourceLane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
    if (!sourceOrder.includes(sourceEffectId)) return;

    if (sourceLane === targetLane) {
      const order = [...sourceOrder];
      const sourceIndex = order.indexOf(sourceEffectId);
      if (sourceIndex !== -1) {
        order.splice(sourceIndex, 1);
        const finalIndex = targetIndex > sourceIndex ? targetIndex - 1 : targetIndex;
        const clamped = Math.max(0, Math.min(order.length, finalIndex));
        if (clamped !== sourceIndex) {
          order.splice(clamped, 0, sourceEffectId);
          onLaneReorder?.(sourceLane, order);
        }
      }
    } else {
      const moveValidation = validateMoveEffectBetweenLanes(
        sourceEffectId,
        sourceLane,
        targetLane,
        activeLaneAOrder,
        activeLaneBOrder
      );
      if (moveValidation.allowed) {
        onMoveEffectBetweenLanes?.(sourceEffectId, sourceLane, targetLane);
        const targetOrder = (targetLane === 'laneA' ? activeLaneAOrder : activeLaneBOrder).filter(id => id !== sourceEffectId);
        targetOrder.splice(Math.max(0, Math.min(targetOrder.length, targetIndex)), 0, sourceEffectId);
        onLaneReorder?.(targetLane, targetOrder);
      }
    }
  };

  const resolveDropOnLane = (
    activeItem: EffectDragPayload | InternalDraggingItem,
    targetLane: 'laneA' | 'laneB'
  ) => {
    if (!activeItem) return;
    if (activeItem.kind !== 'effect') return;
    const sourceEffectId = activeItem.effectId;
    const sourceLane = activeItem.lane;
    if (!sourceEffectId || !sourceLane || !isValidEffectInstanceId(sourceEffectId)) return;

    if (sourceLane === 'staged') {
      if (stagedEffectIds !== undefined && !stagedEffectIds.includes(sourceEffectId)) return;
      if (!validateUnstageEffectToLane(sourceEffectId, targetLane, activeLaneAOrder, activeLaneBOrder).allowed) {
        return;
      }
      const order = targetLane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
      onUnstageEffect?.(sourceEffectId, targetLane, order.length);
      return;
    }

    const sourceOrder = sourceLane === 'laneA' ? activeLaneAOrder : activeLaneBOrder;
    if (!sourceOrder.includes(sourceEffectId)) return;

    if (sourceLane === targetLane) {
      const order = sourceOrder.filter(id => id !== sourceEffectId);
      order.push(sourceEffectId);
      onLaneReorder?.(sourceLane, order);
    } else {
      const moveValidation = validateMoveEffectBetweenLanes(
        sourceEffectId,
        sourceLane,
        targetLane,
        activeLaneAOrder,
        activeLaneBOrder
      );
      if (moveValidation.allowed) {
        onMoveEffectBetweenLanes?.(sourceEffectId, sourceLane, targetLane);
      }
    }
  };

  const handleDropOnCard = (targetEffectId: string, targetLane: 'laneA' | 'laneB', fallbackIndex: number) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const activeItem = parseEffectDragPayload(e) || draggingItem || internalDraggingItem;
    const rect = e.currentTarget.getBoundingClientRect();
    const hasHeight = rect && rect.height > 0;
    const isTopHalf = hasHeight ? e.clientY < rect.top + rect.height / 2 : true;
    const computedIdx =
      dragInsertion && dragInsertion.lane === targetLane
        ? dragInsertion.index
        : computeCardInsertIndex(targetLane, fallbackIndex, isTopHalf, activeItem);

    clearDragState();
    if (computedIdx !== null) {
      resolveDropOnCard(activeItem, targetLane, computedIdx);
    } else if (activeItem?.kind === 'effect' && activeItem.effectId !== targetEffectId) {
      resolveDropOnCard(activeItem, targetLane, fallbackIndex);
    }
  };

  const handleDropOnLane = (targetLane: 'laneA' | 'laneB') => (e: React.DragEvent) => {
    e.preventDefault();
    const activeItem = parseEffectDragPayload(e) || draggingItem || internalDraggingItem;
    const gapIndex =
      dragInsertion && dragInsertion.lane === targetLane
        ? dragInsertion.index
        : computeLaneGapInsertIndex(e.currentTarget as HTMLElement, targetLane, e.clientY, activeItem);

    clearDragState();
    if (gapIndex !== null) {
      resolveDropOnCard(activeItem, targetLane, gapIndex);
    } else if (activeItem?.kind === 'effect' && activeItem.lane !== targetLane) {
      resolveDropOnLane(activeItem, targetLane);
    }
  };

  const handleRackHeaderPointerDown = (effectId: string, lane: 'laneA' | 'laneB', effectName: string) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if ((e.target as HTMLElement)?.closest?.('button, input, select, textarea, a, [role="slider"]')) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { /* noop */ }

    clearTouchDrag();
    touchDragRef.current = {
      pointerId: e.pointerId,
      effectId,
      lane,
      effectName,
      startX: e.clientX,
      startY: e.clientY,
      armed: false,
      dragging: false,
      ghostEl: null,
      lastHudBay: null,
      lastSlotTarget: null
    };

    longPressTimerRef.current = setTimeout(() => {
      const st = touchDragRef.current;
      if (st && !st.dragging) {
        st.armed = true;
      }
    }, 240);
  };

  const handleRackHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = touchDragRef.current;
    if (!st || e.pointerId !== st.pointerId) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (!st.armed) {
      if (dist > 8) {
        clearTouchDrag();
      }
      return;
    }

    if (!st.dragging) {
      if (dist <= 6) return;
      st.dragging = true;
      const payload = { kind: 'effect' as const, effectId: st.effectId, lane: st.lane, effectName: st.effectName };
      isDraggingRef.current = true;
      setInternalDraggingItem(payload);
      onDragModuleChange?.(payload);
      if (typeof document !== 'undefined') {
        const pill = document.createElement('div');
        pill.textContent = st.effectName.toUpperCase();
        pill.style.position = 'fixed';
        pill.style.left = `${e.clientX}px`;
        pill.style.top = `${e.clientY}px`;
        pill.style.transform = 'translate(-50%, -50%)';
        pill.style.pointerEvents = 'none';
        pill.style.zIndex = '9999';
        pill.style.padding = '6px 12px';
        pill.style.borderRadius = '8px';
        pill.style.fontSize = '11px';
        pill.style.fontFamily = 'monospace';
        pill.style.fontWeight = '700';
        pill.style.color = '#e0f2fe';
        pill.style.backgroundColor = 'rgba(12, 74, 110, 0.9)';
        pill.style.border = '1px solid rgba(56, 189, 248, 0.8)';
        pill.style.boxShadow = '0 8px 24px rgba(56, 189, 248, 0.35)';
        document.body.appendChild(pill);
        st.ghostEl = pill;
      }
    }

    if (e.cancelable) e.preventDefault();

    if (st.ghostEl) {
      st.ghostEl.style.left = `${e.clientX}px`;
      st.ghostEl.style.top = `${e.clientY}px`;
    }

    if (typeof document === 'undefined') return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const hudBay = el?.closest('[data-hud-drop-bay]')?.getAttribute('data-hud-drop-bay') ?? null;
    st.lastHudBay = hudBay;
    if (hudBay) {
      st.lastSlotTarget = null;
      setDragInsertion(null);
      setDragOverEffectId(null);
      return;
    }

    const activeItem: InternalDraggingItem = { kind: 'effect', effectId: st.effectId, lane: st.lane, effectName: st.effectName };
    const slotEl = el?.closest('[data-rack-slot-lane]') as HTMLElement | null;
    if (slotEl) {
      const slotLane = slotEl.getAttribute('data-rack-slot-lane') === 'laneB' ? 'laneB' : 'laneA';
      const slotIdx = Number(slotEl.getAttribute('data-rack-slot-index'));
      const slotId = slotEl.getAttribute('data-rack-slot-id');
      const rect = slotEl.getBoundingClientRect();
      const isTopHalf = rect.height > 0 ? e.clientY < rect.top + rect.height / 2 : true;
      const insertIdx = Number.isFinite(slotIdx) ? computeCardInsertIndex(slotLane, slotIdx, isTopHalf, activeItem) : null;
      if (insertIdx !== null) {
        st.lastSlotTarget = { lane: slotLane, index: insertIdx, effectId: slotId };
        setDragInsertion({ lane: slotLane, index: insertIdx });
        setDragOverEffectId(slotId);
      } else {
        st.lastSlotTarget = null;
        setDragInsertion(null);
        setDragOverEffectId(null);
      }
      return;
    }

    const laneZone = el?.closest('[data-lane-drop-zone]') as HTMLElement | null;
    if (laneZone) {
      const targetLane = laneZone.getAttribute('data-lane-drop-zone') === 'laneB' ? 'laneB' : 'laneA';
      const gapIdx = computeLaneGapInsertIndex(laneZone, targetLane, e.clientY, activeItem);
      if (gapIdx !== null) {
        st.lastSlotTarget = { lane: targetLane, index: gapIdx, effectId: null };
        setDragInsertion({ lane: targetLane, index: gapIdx });
      } else {
        st.lastSlotTarget = null;
        setDragInsertion(null);
      }
      setDragOverEffectId(null);
      return;
    }

    st.lastSlotTarget = null;
    setDragInsertion(null);
    setDragOverEffectId(null);
  };

  const handleRackHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = touchDragRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    const wasDragging = st.dragging;
    const hudBay = st.lastHudBay;
    const slotTarget = st.lastSlotTarget;
    const activeItem: InternalDraggingItem = { kind: 'effect', effectId: st.effectId, lane: st.lane, effectName: st.effectName };
    clearTouchDrag();

    if (!wasDragging) return;
    clearDragState();

    if (hudBay === 'delete') {
      onRemoveEffectFromLane?.(st.lane, st.effectId);
    } else if (hudBay === 'switch') {
      const targetLane = st.lane === 'laneA' ? 'laneB' : 'laneA';
      const validation = validateMoveEffectBetweenLanes(st.effectId, st.lane, targetLane, activeLaneAOrder, activeLaneBOrder);
      if (validation.allowed) {
        onMoveEffectBetweenLanes?.(st.effectId, st.lane, targetLane);
      }
    } else if (hudBay === 'stage') {
      onStageEffect?.(st.effectId, st.lane);
    } else if (slotTarget) {
      resolveDropOnCard(activeItem, slotTarget.lane, slotTarget.index);
    }
  };

  const handleRackHeaderPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = touchDragRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    const wasDragging = st.dragging;
    clearTouchDrag();
    if (wasDragging) {
      clearDragState();
    }
  };

  const renderInsertionIndicator = (lane: 'laneA' | 'laneB', index: number, placement: 'before' | 'after' = 'before') => {
    if (!dragInsertion || dragInsertion.lane !== lane || dragInsertion.index !== index) {
      return null;
    }
    const colorClass = lane === 'laneA'
      ? 'bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.8)]'
      : 'bg-teal-400 shadow-[0_0_10px_rgba(45,212,191,0.8)]';
    const labelClass = lane === 'laneA'
      ? 'text-sky-300 bg-sky-950/90 border-sky-400/50'
      : 'text-teal-300 bg-teal-950/90 border-teal-400/50';
    const displayRank = computeDisplayRank(lane, index);

    return (
      <div
        key={`insertion-gap-${lane}-${index}-${placement}`}
        data-testid="drag-insertion-line"
        className={`absolute inset-x-0 ${placement === 'before' ? '-top-[7px]' : '-bottom-[7px]'} h-0 flex items-center justify-center z-30 pointer-events-none transition-opacity duration-150`}
      >
        <div className={`h-0.5 w-full rounded-full ${colorClass}`} />
        <div className={`absolute px-2.5 py-0.5 rounded text-[8.5px] font-mono tracking-wider uppercase border shadow-sm whitespace-nowrap ${labelClass}`}>
          插入到第 {displayRank} 位
        </div>
        <div className={`absolute left-0 w-2 h-2 rounded-full -translate-x-1/2 ${colorClass}`} />
        <div className={`absolute right-0 w-2 h-2 rounded-full translate-x-1/2 ${colorClass}`} />
      </div>
    );
  };

  const handleAddModule = (lane: 'laneA' | 'laneB', moduleType: EffectModuleType) => {
    const allExisting = [...activeLaneAOrder, ...activeLaneBOrder, ...(stagedEffectIds || [])];
    const newInstanceId = generateNextEffectInstanceId(moduleType, allExisting);
    onAddEffectToLane?.(lane, newInstanceId);
    setAddModuleLane(null);
  };

  const renderAddModuleModal = (lane: 'laneA' | 'laneB') => {
    const laneHeaderClass = lane === 'laneA'
      ? (isDark ? 'border-sky-500/40 bg-neutral-950/95 text-sky-300' : 'border-sky-300 bg-white text-sky-700 shadow-md')
      : (isDark ? 'border-teal-500/40 bg-neutral-950/95 text-teal-300' : 'border-teal-300 bg-white text-teal-700 shadow-md');

    return (
      <div
        role="dialog"
        aria-label={`Add Effect Module to ${lane === 'laneA' ? 'LANE A' : 'LANE B'}`}
        className={`rounded-lg border p-3 my-2 transition-all ${laneHeaderClass}`}
      >
        <div className={`flex items-center justify-between pb-2 mb-2 border-b ${
          isDark ? 'border-neutral-800' : 'border-neutral-200'
        }`}>
          <div className="flex items-center gap-1.5">
            <Sparkles size={12} className={lane === 'laneA' ? 'text-sky-400' : 'text-teal-400'} />
            <span className="text-[10px] font-mono font-semibold tracking-wider uppercase">
              添加效果器模块 · {lane === 'laneA' ? 'LANE A BUS' : 'LANE B BUS'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAddModuleLane(null)}
            className={`p-1 rounded transition-colors ${
              isDark ? 'text-slate-400 hover:text-slate-200' : 'text-neutral-500 hover:text-neutral-800'
            }`}
            aria-label="Close module selector"
          >
            <X size={12} />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {AVAILABLE_EFFECT_MODULES.map(mod => {
            const validation = validateAddEffectToLane(
              mod.id,
              lane,
              activeLaneAOrder,
              activeLaneBOrder,
              stagedEffectIds
            );
            const isAllowed = validation.allowed;
            return (
              <button
                key={mod.id}
                type="button"
                data-testid={`add-module-option-${mod.id}`}
                aria-label={`Add ${mod.name} to ${lane === 'laneA' ? 'BUS A' : 'BUS B'}${!isAllowed ? ` (${validation.reason})` : ''}`}
                disabled={!isAllowed}
                onClick={() => handleAddModule(lane, mod.id)}
                className={`flex items-start gap-2 p-2 rounded border text-left transition-colors ${
                  !isAllowed
                    ? (isDark ? 'border-neutral-850 bg-neutral-900/40 text-slate-500 cursor-not-allowed opacity-50' : 'border-neutral-200 bg-neutral-100 text-neutral-400 cursor-not-allowed opacity-60')
                    : isDark
                    ? (lane === 'laneA'
                      ? 'border-neutral-800 bg-neutral-900/80 hover:border-sky-500/60 hover:bg-sky-950/30 text-slate-200'
                      : 'border-neutral-800 bg-neutral-900/80 hover:border-teal-500/60 hover:bg-teal-950/30 text-slate-200')
                    : (lane === 'laneA'
                      ? 'border-neutral-200 bg-neutral-50 hover:border-sky-400 hover:bg-sky-50/60 text-neutral-800'
                      : 'border-neutral-200 bg-neutral-50 hover:border-teal-400 hover:bg-teal-50/60 text-neutral-800')
                }`}
              >
                <span className={`px-1 py-0.5 rounded text-[8.5px] font-mono font-bold tracking-wider ${
                  !isAllowed
                    ? 'bg-neutral-800 text-slate-500'
                    : lane === 'laneA'
                    ? (isDark ? 'bg-sky-500/20 text-sky-300' : 'bg-sky-100 text-sky-700')
                    : (isDark ? 'bg-teal-500/20 text-teal-300' : 'bg-teal-100 text-teal-700')
                }`}>
                  {mod.code}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-medium truncate">{mod.name}</span>
                    {!isAllowed && (
                      <span className="text-[8px] font-mono text-slate-500">{validation.reason}</span>
                    )}
                  </div>
                  <div className="text-[9px] text-slate-400 truncate">{mod.cnName} · {mod.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderEffectCard = (effectId: string, lane: 'laneA' | 'laneB', slotIndex: number, _totalInLane: number) => (
    <EffectRackCard
      effectId={effectId}
      lane={lane}
      slotIndex={slotIndex}
      effects={effects}
      activeLaneAOrder={activeLaneAOrder}
      activeLaneBOrder={activeLaneBOrder}
      breathStage={breathStage}
      isPlaying={isPlaying}
      isDark={isDark}
      modulationRoutes={modulationRoutes}
      dragOverEffectId={dragOverEffectId}
      draggingItem={draggingItem}
      computeLiveModOffset={computeLiveModOffset}
      onEffectsChange={onEffectsChange}
      onSetActiveModTarget={setActiveModTarget}
      onTransferEffect={handleTransferEffect}
      onRemoveEffectFromLane={onRemoveEffectFromLane}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOverCard={handleDragOverCard}
      onDragLeaveCard={handleDragLeaveCard}
      onDropOnCard={handleDropOnCard}
      onHeaderPointerDown={handleRackHeaderPointerDown}
      onHeaderPointerMove={handleRackHeaderPointerMove}
      onHeaderPointerUp={handleRackHeaderPointerUp}
      onHeaderPointerCancel={handleRackHeaderPointerCancel}
    />
  );

  return (
    <div
      role="region"
      aria-label="Synthesizer Hardware Modulation Deck"
      className={`relative w-full rounded-xl border p-4 transition-colors select-none ${
        isDark
          ? 'border-neutral-800 bg-neutral-950 text-slate-100'
          : 'border-neutral-200 bg-neutral-100/70 text-neutral-900 shadow-sm'
      } ${className}`}
    >
      {/* 1. Deck Top Bar / Master Section */}
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b pb-4 mb-4 ${
        isDark ? 'border-neutral-800/90' : 'border-neutral-200'
      }`}>
        {/* Left Area: Brand & Breath Macro Stage Envelope Monitor */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
          {/* Brand & Indicators */}
          <div className="flex items-center gap-2.5 shrink-0">
            <Radio size={16} strokeWidth={1.5} className="text-sky-400" />
            <h1 className={`text-xs font-bold tracking-widest uppercase ${
              isDark ? 'text-slate-200' : 'text-neutral-900'
            }`}>
              Synhale Hardware Deck
            </h1>
            <span className={`text-[10px] px-2 py-0.5 rounded border font-mono uppercase ${
              isDark ? 'bg-neutral-900 border-neutral-800 text-slate-400' : 'bg-white border-neutral-200 text-neutral-600 shadow-sm'
            }`}>
              Semi-Modular
            </span>
          </div>

          {/* Breath Macro Oscilloscope Timeline Curve - Bound to Master Stage Envelope */}
          <div className="w-72 max-w-full">
            <BreathMacroTimelineScope
              value={breathMacro}
              breathStage={breathStage}
              stageProgress={stageProgress}
              isPlaying={isPlaying}
              curveData={modulationRoutes['master-fader']?.curveData}
              stageMultipliers={modulationRoutes['master-fader']?.stageMultipliers}
              label="STAGE ENV"
              isDark={isDark}
              onClick={openMasterStageStudio}
            />
          </div>
        </div>

        {/* Right Area: Dedicated Master Output Bay + Theme Switch */}
        <div className="flex flex-wrap items-center gap-3 self-end sm:self-auto shrink-0">

          <div className={`flex items-center gap-2.5 p-2 rounded-xl border shadow-inner ${
            isDark ? 'bg-neutral-900/70 border-neutral-800' : 'bg-white border-neutral-200 shadow-sm'
          }`}>
            <BipolarFader
              id="master-fader"
              label="Master"
              value={effects.masterGain}
              min={0.0}
              max={1.0}
              bipolar={false}
              height={115}
              assignedModulation={modulationRoutes['master-fader']}
              liveModOffset={computeLiveModOffset('master-fader')}
              onChange={handleMasterGainChange}
              onLongPress={openMasterModTarget}
            />

            <div className="flex flex-col items-center justify-between gap-2 self-stretch py-1">
              <Knob
                id="bus-mix"
                label="Bus Mix"
                ariaLabel="Bus Mix"
                value={effects.busMix ?? 0.5}
                min={0.0}
                max={1.0}
                step={0.01}
                bipolar={true}
                unit=""
                formatValue={fmtBusMix}
                breathStage={breathStage}
                assignedModulation={modulationRoutes['bus-mix']}
                liveModOffset={computeLiveModOffset('bus-mix')}
                onChange={val => onEffectsChange?.({ busMix: val })}
                onLongPress={() =>
                  setActiveModTarget({ id: 'bus-mix', label: 'Bus Mix' })
                }
              />
              <span className={`text-[8px] font-mono uppercase tracking-tighter ${
                isDark ? 'text-slate-500' : 'text-neutral-500'
              }`}>
                BUS A/B
              </span>
            </div>

            <div className="flex flex-col items-center justify-between gap-2 self-stretch py-1">
              <Knob
                id="master-pan"
                label="Pan"
                ariaLabel="Master Pan"
                value={effects.masterPan ?? 0.0}
                min={-1.0}
                max={1.0}
                step={0.01}
                bipolar={true}
                unit=""
                formatValue={fmtPan}
                breathStage={breathStage}
                assignedModulation={modulationRoutes['master-pan']}
                liveModOffset={computeLiveModOffset('master-pan')}
                onChange={val => onEffectsChange?.({ masterPan: val })}
                onLongPress={() =>
                  setActiveModTarget({ id: 'master-pan', label: 'Master Pan' })
                }
              />
              <span className={`text-[8px] font-mono uppercase tracking-tighter ${
                isDark ? 'text-slate-500' : 'text-neutral-500'
              }`}>
                Main Out
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Theme"
            className={`p-2.5 rounded-lg border transition-colors ${
              isDark
                ? 'border-neutral-800 bg-neutral-900 hover:bg-neutral-800 text-slate-300'
                : 'border-neutral-200 bg-white hover:bg-neutral-100 text-neutral-700 shadow-sm'
            }`}
          >
            {isDark ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
          </button>
        </div>
      </div>

      {/* Semi-Modular Audio Signal Flow Topology Overview */}
      <SignalFlowGraph
        channelStrip={channelStrip}
        effects={effects}
        isPlaying={isPlaying}
        isDark={isDark}
        className="mb-4"
        effectOrder={effectOrder}
        onReorderEffects={onReorderEffects}
        sourceRoutes={activeSourceRoutes}
        onSourceRouteChange={handleSourceRouteToggle}
        laneAOrder={laneAOrder}
        laneBOrder={laneBOrder}
        onLaneReorder={onLaneReorder}
        onMoveEffectBetweenLanes={onMoveEffectBetweenLanes}
        activeSources={activeSources}
        draggingItem={draggingItem}
        onDragModuleChange={(payload) => {
          setInternalDraggingItem(payload);
          onDragModuleChange?.(payload);
        }}
        onUnstageEffect={onUnstageEffect}
      />

      {/* 2. Main Deck Grid: Channel Strips (Left) + Effects Rack (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* ======================================================== */}
        {/* LEFT COLUMN: 3-Track Channel Strip (7 cols)             */}
        {/* ======================================================== */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          <div className={`text-[10px] font-semibold tracking-wider uppercase border-b pb-1 ${sectionTitleClass}`}>
            发生器 · Source Strips
          </div>

          {/* Dynamic Sound Source Generation Strips (Supports 100% full-feature clones & dynamic order) */}
          {activeSources.map(sourceId => {
            const sourceType = getSoundSourceType(sourceId);
            switch (sourceType) {
              case 'oscA':
                return (
                  <OscACard
                    key={sourceId}
                    sourceId={sourceId}
                    channelStrip={channelStrip}
                    onChannelStripChange={onChannelStripChange}
                    activeSourceRoutes={activeSourceRoutes}
                    onSourceRouteChange={handleSourceRouteToggle}
                    modulationRoutes={modulationRoutes}
                    computeLiveModOffset={computeLiveModOffset}
                    setActiveModTarget={setActiveModTarget}
                    breathStage={breathStage}
                    isDark={isDark}
                    draggingItem={draggingItem}
                    onSourceDragStart={handleSourceDragStart}
                    onDragEnd={handleDragEnd}
                    onOpenWavetableDrawer={srcId => setActiveWavetableDrawerSource(srcId)}
                  />
                );
              case 'granular':
                return (
                  <GranularCard
                    key={sourceId}
                    sourceId={sourceId}
                    channelStrip={channelStrip}
                    onChannelStripChange={onChannelStripChange}
                    activeSourceRoutes={activeSourceRoutes}
                    onSourceRouteChange={handleSourceRouteToggle}
                    modulationRoutes={modulationRoutes}
                    computeLiveModOffset={computeLiveModOffset}
                    setActiveModTarget={setActiveModTarget}
                    breathStage={breathStage}
                    isDark={isDark}
                    draggingItem={draggingItem}
                    onSourceDragStart={handleSourceDragStart}
                    onDragEnd={handleDragEnd}
                    isPlaying={isPlaying}
                    getVisualGrains={getVisualGrains}
                    getAudioCurrentTime={getAudioCurrentTime}
                    getSampleDuration={getSampleDuration}
                  />
                );
              case 'oscB':
                return (
                  <OscBCard
                    key={sourceId}
                    sourceId={sourceId}
                    channelStrip={channelStrip}
                    onChannelStripChange={onChannelStripChange}
                    activeSourceRoutes={activeSourceRoutes}
                    onSourceRouteChange={handleSourceRouteToggle}
                    modulationRoutes={modulationRoutes}
                    computeLiveModOffset={computeLiveModOffset}
                    setActiveModTarget={setActiveModTarget}
                    breathStage={breathStage}
                    isDark={isDark}
                    draggingItem={draggingItem}
                    onSourceDragStart={handleSourceDragStart}
                    onDragEnd={handleDragEnd}
                  />
                );
              case 'drone':
                return (
                  <DroneCard
                    key={sourceId}
                    sourceId={sourceId}
                    channelStrip={channelStrip}
                    onChannelStripChange={onChannelStripChange}
                    activeSourceRoutes={activeSourceRoutes}
                    onSourceRouteChange={handleSourceRouteToggle}
                    modulationRoutes={modulationRoutes}
                    computeLiveModOffset={computeLiveModOffset}
                    setActiveModTarget={setActiveModTarget}
                    breathStage={breathStage}
                    isDark={isDark}
                    draggingItem={draggingItem}
                    onSourceDragStart={handleSourceDragStart}
                    onDragEnd={handleDragEnd}
                  />
                );
              case 'ambient':
                return (
                  <AmbientCard
                    key={sourceId}
                    sourceId={sourceId}
                    channelStrip={channelStrip}
                    onChannelStripChange={onChannelStripChange}
                    activeSourceRoutes={activeSourceRoutes}
                    onSourceRouteChange={handleSourceRouteToggle}
                    modulationRoutes={modulationRoutes}
                    computeLiveModOffset={computeLiveModOffset}
                    setActiveModTarget={setActiveModTarget}
                    breathStage={breathStage}
                    isDark={isDark}
                    draggingItem={draggingItem}
                    onSourceDragStart={handleSourceDragStart}
                    onDragEnd={handleDragEnd}
                  />
                );
              default:
                return null;
            }
          })}

          {/* Empty Fallback State when all sources are removed */}
          {activeSources.length === 0 && (
            <div className={`p-4 rounded-lg border border-dashed text-center text-xs font-mono ${isDark ? 'border-neutral-800 text-slate-500' : 'border-neutral-300 text-neutral-400'}`}>
              暂无发生器
            </div>
          )}
        </div>

        {/* ======================================================== */}
        {/* RIGHT COLUMN: Modular Dual-Lane Effects Rack (5 cols) */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className={`text-[10px] font-semibold tracking-wider uppercase border-b pb-1 flex items-center justify-between ${sectionTitleClass}`}>
            <span>效果器机架 · Dual-Lane</span>
            
          </div>

          {/* Section: LANE A BUS */}
          <div
            data-lane-drop-zone="laneA"
            className="flex flex-col gap-3"
            onDragOver={handleDragOverLane('laneA')}
            onDragLeave={handleDragLeaveLane('laneA')}
            onDrop={handleDropOnLane('laneA')}
          >
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                <span className="text-[11px] font-mono font-semibold tracking-wider uppercase text-sky-400">
                  LANE A BUS ({activeLaneAOrder.length} MODULES)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="add-module-laneA-button"
                  aria-label="新增模块"
                  title="新增模块"
                  onClick={() => setAddModuleLane(addModuleLane === 'laneA' ? null : 'laneA')}
                  className={`flex items-center justify-center w-6 h-6 rounded-md border transition-colors ${
                    addModuleLane === 'laneA'
                      ? (isDark ? 'bg-sky-500/20 text-sky-300 border-sky-400' : 'bg-sky-50 text-sky-700 border-sky-400')
                      : (isDark ? 'border-sky-500/30 text-sky-400 hover:bg-sky-950/40' : 'border-sky-300 text-sky-600 hover:bg-sky-50')
                  }`}
                >
                  <Plus size={12} strokeWidth={2.2} />
                </button>
              </div>
            </div>

            {addModuleLane === 'laneA' && renderAddModuleModal('laneA')}

            {activeLaneAOrder.length === 0 ? (
              <div
                className={`p-4 rounded-lg border border-dashed text-center text-[10px] font-mono uppercase tracking-wider flex flex-col items-center gap-2 transition-colors ${
                  dragInsertion?.lane === 'laneA'
                    ? (isDark ? 'border-sky-400 bg-sky-950/40 text-sky-300' : 'border-sky-400 bg-sky-50 text-sky-700')
                    : (isDark ? 'border-neutral-800 text-slate-500' : 'border-neutral-300 text-neutral-400')
                }`}
              >
                <span>LANE A · EMPTY</span>
                <button
                  type="button"
                  aria-label="新增模块"
                  title="新增模块"
                  onClick={() => setAddModuleLane('laneA')}
                  className={`flex items-center justify-center w-7 h-7 rounded-md border transition-colors ${
                    isDark ? 'border-sky-500/30 bg-sky-950/30 text-sky-400 hover:bg-sky-900/40' : 'border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100'
                  }`}
                >
                  <Plus size={12} strokeWidth={2.2} />
                </button>
              </div>
            ) : (
              activeLaneAOrder.map((effectId, idx) => (
                <div
                  key={`laneA-${effectId}`}
                  data-rack-slot-lane="laneA"
                  data-rack-slot-index={idx}
                  data-rack-slot-id={effectId}
                  className="relative"
                >
                  {renderInsertionIndicator('laneA', idx, 'before')}
                  {renderEffectCard(effectId, 'laneA', idx, activeLaneAOrder.length)}
                  {idx === activeLaneAOrder.length - 1 && renderInsertionIndicator('laneA', activeLaneAOrder.length, 'after')}
                </div>
              ))
            )}

            {/* Dedicated BUS A Master Strip */}
            <div
              className={`rounded-lg border p-2.5 transition-colors flex items-center justify-between ${
                isDark
                  ? 'border-sky-500/30 bg-sky-950/20 shadow-[0_0_12px_rgba(56,189,248,0.06)]'
                  : 'border-sky-200 bg-sky-50/70 shadow-xs'
              }`}
            >
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]" />
                  <span className="text-[11px] font-mono font-bold tracking-wider uppercase text-sky-400">
                    BUS A MASTER
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[9px] font-mono font-bold tabular-nums text-sky-400">
                    {Math.round((effects.busLevelA ?? 1.0) * 100)}%
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <BipolarFader
                  id="bus-master-a"
                  label="BUS A Master"
                  value={effects.busLevelA ?? 1.0}
                  min={0}
                  max={1}
                  bipolar={false}
                  height={80}
                  unit="%"
                  formatValue={fmtPercent}
                  assignedModulation={modulationRoutes['bus-master-a']}
                  liveModOffset={computeLiveModOffset('bus-master-a')}
                  onChange={handleBusLevelAChange}
                  onLongPress={openBusAModTarget}
                />
              </div>
            </div>
          </div>

          {/* Section: LANE B BUS */}
          <div
            data-lane-drop-zone="laneB"
            className="flex flex-col gap-3 mt-1"
            onDragOver={handleDragOverLane('laneB')}
            onDragLeave={handleDragLeaveLane('laneB')}
            onDrop={handleDropOnLane('laneB')}
          >
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
                <span className="text-[11px] font-mono font-semibold tracking-wider uppercase text-teal-400">
                  LANE B BUS ({activeLaneBOrder.length} MODULES)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="add-module-laneB-button"
                  aria-label="新增模块"
                  title="新增模块"
                  onClick={() => setAddModuleLane(addModuleLane === 'laneB' ? null : 'laneB')}
                  className={`flex items-center justify-center w-6 h-6 rounded-md border transition-colors ${
                    addModuleLane === 'laneB'
                      ? (isDark ? 'bg-teal-500/20 text-teal-300 border-teal-400' : 'bg-teal-50 text-teal-700 border-teal-400')
                      : (isDark ? 'border-teal-500/30 text-teal-400 hover:bg-teal-950/40' : 'border-teal-300 text-teal-600 hover:bg-teal-50')
                  }`}
                >
                  <Plus size={12} strokeWidth={2.2} />
                </button>
              </div>
            </div>

            {addModuleLane === 'laneB' && renderAddModuleModal('laneB')}

            {activeLaneBOrder.length === 0 ? (
              <div
                className={`p-4 rounded-lg border border-dashed text-center text-[10px] font-mono uppercase tracking-wider flex flex-col items-center gap-2 transition-colors ${
                  dragInsertion?.lane === 'laneB'
                    ? (isDark ? 'border-teal-400 bg-teal-950/40 text-teal-300' : 'border-teal-400 bg-teal-50 text-teal-700')
                    : (isDark ? 'border-neutral-800 text-slate-500' : 'border-neutral-300 text-neutral-400')
                }`}
              >
                <span>LANE B · EMPTY</span>
                <button
                  type="button"
                  aria-label="新增模块"
                  title="新增模块"
                  onClick={() => setAddModuleLane('laneB')}
                  className={`flex items-center justify-center w-7 h-7 rounded-md border transition-colors ${
                    isDark ? 'border-teal-500/30 bg-teal-950/30 text-teal-400 hover:bg-teal-900/40' : 'border-teal-300 bg-teal-50 text-teal-700 hover:bg-teal-100'
                  }`}
                >
                  <Plus size={12} strokeWidth={2.2} />
                </button>
              </div>
            ) : (
              activeLaneBOrder.map((effectId, idx) => (
                <div
                  key={`laneB-${effectId}`}
                  data-rack-slot-lane="laneB"
                  data-rack-slot-index={idx}
                  data-rack-slot-id={effectId}
                  className="relative"
                >
                  {renderInsertionIndicator('laneB', idx, 'before')}
                  {renderEffectCard(effectId, 'laneB', idx, activeLaneBOrder.length)}
                  {idx === activeLaneBOrder.length - 1 && renderInsertionIndicator('laneB', activeLaneBOrder.length, 'after')}
                </div>
              ))
            )}

            {/* Dedicated BUS B Master Strip */}
            <div
              className={`rounded-lg border p-2.5 transition-colors flex items-center justify-between ${
                isDark
                  ? 'border-teal-500/30 bg-teal-950/20 shadow-[0_0_12px_rgba(20,184,166,0.06)]'
                  : 'border-teal-200 bg-teal-50/70 shadow-xs'
              }`}
            >
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-teal-400 shadow-[0_0_6px_#2dd4bf]" />
                  <span className="text-[11px] font-mono font-bold tracking-wider uppercase text-teal-400">
                    BUS B MASTER
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[9px] font-mono font-bold tabular-nums text-teal-400">
                    {Math.round((effects.busLevelB ?? 1.0) * 100)}%
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <BipolarFader
                  id="bus-master-b"
                  label="BUS B Master"
                  value={effects.busLevelB ?? 1.0}
                  min={0}
                  max={1}
                  bipolar={false}
                  height={80}
                  unit="%"
                  formatValue={fmtPercent}
                  assignedModulation={modulationRoutes['bus-master-b']}
                  liveModOffset={computeLiveModOffset('bus-master-b')}
                  onChange={handleBusLevelBChange}
                  onLongPress={openBusBModTarget}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Modulation Assignment Card Popover */}
      {activeModTarget && (
        <ModulationCard
          isOpen={true}
          isDark={isDark}
          target={activeModTarget.id}
          targetLabel={activeModTarget.label}
          route={modulationRoutes[activeModTarget.id]}
          onAssign={handleModAssign}
          onUnassign={handleModUnassign}
          onClose={() => setActiveModTarget(null)}
          onOpenStudio={() => {
            setStudioTarget(activeModTarget);
            setIsStageStudioOpen(true);
          }}
          breathMacro={breathMacro}
          isPlaying={isPlaying}
          breathStage={breathStage}
          stageProgress={stageProgress}
          lfo1Rate={lfo1Rate}
          lfo2Rate={lfo2Rate}
        />
      )}

      {/* Dedicated Studio MSEG Workspace for Stage Envelope */}
      <StageEnvelopeStudio
        isOpen={isStageStudioOpen}
        isDark={isDark}
        onClose={() => setIsStageStudioOpen(false)}
        initialCurveData={
          modulationRoutes[studioTarget?.id || 'master-fader']?.curveData ??
          (modulationRoutes[studioTarget?.id || 'master-fader']?.stageMultipliers
            ? createCurveDataFromMultipliers(modulationRoutes[studioTarget?.id || 'master-fader']!.stageMultipliers!)
            : undefined)
        }
        targetLabel={studioTarget?.label ?? 'Master Volume'}
        currentStage={breathStage}
        stageProgress={stageProgress}
        onSave={handleStudioSave}
        onChange={handleStudioSave}
      />

      {/* Bottom Sheet Drawer for Wavetable Selection */}
      <BottomSheetDrawer
        isOpen={isWavetableDrawerOpen}
        isDark={isDark}
        onClose={() => {
          setIsWavetableDrawerOpen(false);
          setActiveWavetableDrawerSource(null);
        }}
        title="选择波表"
        subTitle="WAVETABLE"
        items={wavetableDrawerItems}
        selectedId={String(
          (activeWavetableDrawerSource && activeWavetableDrawerSource !== 'oscA'
            ? channelStrip.instances?.[activeWavetableDrawerSource]?.wavetableIndex
            : channelStrip.oscA.wavetableIndex) ?? 0
        )}
        onSelect={id => {
          const idx = parseInt(id, 10);
          if (!activeWavetableDrawerSource || activeWavetableDrawerSource === 'oscA') {
            onChannelStripChange?.({
              oscA: {
                wavetableIndex: idx
              }
            });
          } else {
            const currentInst = channelStrip.instances?.[activeWavetableDrawerSource] || { ...DEFAULT_OSC_A_PARAMS, ...DEFAULT_CHANNEL_STRIP.oscA };
            onChannelStripChange?.({
              instances: {
                [activeWavetableDrawerSource]: {
                  ...currentInst,
                  wavetableIndex: idx
                }
              }
            });
          }
          setActiveWavetableDrawerSource(null);
        }}
      />
    </div>
  );
};
