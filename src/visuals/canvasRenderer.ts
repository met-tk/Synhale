/**
 * Canvas 2D Sacred Geometry Rendering Engine (F15)
 * Zero-GC batching, DPR scaling, 60fps locked scheduling, dark/light theme support.
 */

import type { OrganicMotionMetrics, VisualRenderer, VisualRenderParams } from '../types';
import { PRESET_RENDERERS, ALL_PRESET_RENDERERS } from './presets';
import { calculateLayerMacro, evaluateOrganicBreathMotion } from './organicMotion';
import { capDpr, createBudgetFrameGate } from '../performance/budget';

/**
 * Sanitizes devicePixelRatio to prevent division by zero or non-positive scaling.
 */
export function sanitizeDPR(dpr: number): number {
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1.0;
}

/**
 * Clamps delta time to prevent massive jumps when waking from sleep or tab-out.
 */
export function clampDeltaTime(rawDtSeconds: number, maxDt = 0.1): number {
  const dt = Number.isFinite(rawDtSeconds) ? rawDtSeconds : 0.016;
  return Math.min(maxDt, Math.max(0.0, dt));
}

/**
 * Configures canvas internal resolution and CSS display size according to devicePixelRatio.
 */
export function setupCanvasDPI(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D
): { width: number; height: number; dpr: number } {
  // Prefer parent container layout dimensions (e.g. <main>) to adapt seamlessly during window resizing
  let rect = canvas.getBoundingClientRect();
  const parent = canvas.parentElement;
  if (parent && parent !== document.body) {
    const parentRect = parent.getBoundingClientRect();
    if (parentRect.width > 0 && parentRect.height > 0) {
      rect = parentRect;
    }
  }
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // 按性能预算封顶 DPR,低端设备避免高倍像素填充
  const dpr = capDpr(rawDpr);

  const cssWidth = Math.max(0, rect.width);
  const cssHeight = Math.max(0, rect.height);

  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  if (typeof ctx.resetTransform === 'function') {
    ctx.resetTransform();
  }
  if (typeof ctx.scale === 'function') {
    ctx.scale(dpr, dpr);
  }

  return { width: cssWidth, height: cssHeight, dpr };
}

/**
 * Calculates continuous time dilation rate for breath stages.
 * Slows time down gracefully during breath-hold stages (holdIn & holdOut) while maintaining C1 continuity.
 */
export function calculateTimeDilationRate(stage: VisualRenderParams['stage'], stageProgress: number): number {
  const p = Number.isFinite(stageProgress) ? Math.max(0, Math.min(1, stageProgress)) : 0;
  // Ease into the stage during the first 35% of the phase duration
  const easeIn = Math.min(1, p * 2.8);
  const sIn = easeIn * easeIn * (3 - 2 * easeIn);

  switch (stage) {
    case 'inhale':
      // Accelerates smoothly from Hold Out's low rate (0.22) back to normal flow (1.0)
      return 0.22 + 0.78 * sIn;
    case 'holdIn':
      // Decelerates smoothly from full flow (1.0) into suspended slow-motion (0.28)
      return 1.0 - 0.72 * sIn;
    case 'exhale':
      // Accelerates smoothly from Hold In's rate (0.28) back to full flow (1.0)
      return 0.28 + 0.72 * sIn;
    case 'holdOut':
      // Decelerates smoothly from full flow (1.0) down into meditative void stillness (0.22)
      return 1.0 - 0.78 * sIn;
    default:
      return 1.0;
  }
}

const GUIDE_DASH = [4, 6];
const SOLID_DASH: number[] = [];

/**
 * Quantize an alpha value to one of 33 discrete steps (0.000, 0.031, ..., 1.000) so
 * strokeStyle strings can be cached and reused across frames instead of being
 * re-allocated 60x per second. Visually indistinguishable from the continuous value.
 */
const ALPHA_STEPS = 32;
const alphaStepCache = new Array<string>(ALPHA_STEPS + 1);
for (let i = 0; i <= ALPHA_STEPS; i++) {
  alphaStepCache[i] = (i / ALPHA_STEPS).toFixed(3);
}
function quantizeAlpha(a: number): string {
  const clamped = a < 0 ? 0 : a > 1 ? 1 : a;
  return alphaStepCache[Math.round(clamped * ALPHA_STEPS)];
}

export class CanvasRenderer implements VisualRenderer {
  private animationFrameId: number | null = null;
  private lastTimestamp = 0;
  private elapsedTime = 0;
  /** Live cross-frame C1 continuity state (zero per-frame heap allocation). */
  private liveDilationRate = 0.22;
  private liveOscA = 0;
  private liveOscB = 0;
  private hasSmoothedState = false;
  private smoothedMacro = 0;
  private smoothedLuminance = 0.4;
  private smoothedTension = 0;
  private smoothedDamping = 0.3;
  private smoothedAperture = 0;
  private liveLayerStage: VisualRenderParams['stage'] = 'inhale';
  private liveLayerProgress = 0;
  private liveLayerTime = 0;
  private readonly liveOrganicMotion: OrganicMotionMetrics = {
    macro: 0,
    scale: 1.0,
    luminance: 0.4,
    bloomBlur: 0,
    bloomAlpha: 0,
    audioTremor: 0,
    velocity: 0,
    tension: 0,
    damping: 0.3,
    aperture: 0,
    waveDrift: 0,
    getLayerMacro: (layerIndex: number, totalLayers: number) =>
      calculateLayerMacro(
        this.liveLayerStage,
        this.liveLayerProgress,
        layerIndex,
        totalLayers,
        this.liveLayerTime
      )
  };
  private readonly liveParams: VisualRenderParams = {
    width: 0,
    height: 0,
    dpr: 1,
    breathMacro: 0,
    stage: 'inhale',
    stageProgress: 0,
    isDarkTheme: true,
    preset: 'minimalRing',
    oscAActivity: 0,
    oscBActivity: 0
  };
  /** Last quantized alpha keys used to skip redundant string building when unchanged. */
  private lastGuideAlphaKey = -1;
  private lastGlowAlphaKey = -1;
  private lastTickAlphaKey = -1;
  private lastThemeKey: boolean | null = null;
  private cachedGuideStroke = '';
  private cachedGlowStroke = '';
  private cachedTickStroke = '';

  /**
   * Resets the rendering engine state and stops any active animation loop.
   */
  reset(): void {
    this.stop();
    this.elapsedTime = 0;
    this.lastTimestamp = 0;
    this.hasSmoothedState = false;
    this.liveDilationRate = 0.22;
    this.liveOscA = 0;
    this.liveOscB = 0;
  }

  /**
   * Starts a 60fps requestAnimationFrame render loop with dynamic parameter evaluation.
   */
  start(canvas: HTMLCanvasElement, getParams: () => VisualRenderParams): void {
    this.stop();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.lastTimestamp = typeof performance !== 'undefined' ? performance.now() : 0;
    // 低端设备帧率上限 (30fps),降低 CPU/GPU 压力,时间轴不丢失
    const frameGate = createBudgetFrameGate();

    const loop = (timestamp: number) => {
      // 保持 rAF 调度,但按预算跳过昂贵渲染帧
      if (frameGate(timestamp)) {
        const rawDt = this.lastTimestamp > 0 ? (timestamp - this.lastTimestamp) / 1000 : 0.016;
        const dt = clampDeltaTime(rawDt);
        this.lastTimestamp = timestamp;

        const params = getParams();
        let targetDilation = 1.0;
        if (params.isPlaying === false) {
          targetDilation = 0.22;
        } else if (params.stage === 'holdIn') {
          targetDilation = 0.28;
        } else if (params.stage === 'holdOut') {
          targetDilation = 0.22;
        }

        const rawOscA = Number.isFinite(params.oscAActivity) ? Math.max(0, Math.min(1, params.oscAActivity)) : 0;
        const rawOscB = Number.isFinite(params.oscBActivity) ? Math.max(0, Math.min(1, params.oscBActivity)) : 0;

        if (!this.hasSmoothedState) {
          this.liveDilationRate = params.isPlaying === false
            ? 0.22
            : calculateTimeDilationRate(params.stage, params.stageProgress);
          this.liveOscA = rawOscA;
          this.liveOscB = rawOscB;
        } else {
          const dilationAlpha = 1 - Math.exp(-dt * 3.6);
          this.liveDilationRate += (targetDilation - this.liveDilationRate) * dilationAlpha;

          const oscAlpha = 1 - Math.exp(-dt * 6.0);
          this.liveOscA += (rawOscA - this.liveOscA) * oscAlpha;
          this.liveOscB += (rawOscB - this.liveOscB) * oscAlpha;
        }

        this.elapsedTime += dt * this.liveDilationRate;

        if (!params.organicMotion) {
          const rawMotion = evaluateOrganicBreathMotion(
            params.stage,
            params.stageProgress,
            params.breathMacro,
            this.elapsedTime,
            this.liveOscA,
            this.liveOscB,
            params.isDarkTheme
          );

          if (!this.hasSmoothedState) {
            this.smoothedMacro = rawMotion.macro;
            this.smoothedLuminance = rawMotion.luminance;
            this.smoothedTension = rawMotion.tension;
            this.smoothedDamping = rawMotion.damping;
            this.smoothedAperture = rawMotion.aperture;
            this.hasSmoothedState = true;
          } else {
            const motionAlpha = 1 - Math.exp(-dt * 16.0);
            this.smoothedMacro += (rawMotion.macro - this.smoothedMacro) * motionAlpha;
            this.smoothedLuminance += (rawMotion.luminance - this.smoothedLuminance) * motionAlpha;
            this.smoothedTension += (rawMotion.tension - this.smoothedTension) * motionAlpha;
            this.smoothedDamping += (rawMotion.damping - this.smoothedDamping) * motionAlpha;
            this.smoothedAperture += (rawMotion.aperture - this.smoothedAperture) * motionAlpha;
          }

          this.liveLayerStage = params.stage;
          this.liveLayerProgress = params.stageProgress;
          this.liveLayerTime = this.elapsedTime;

          this.liveOrganicMotion.macro = this.smoothedMacro;
          this.liveOrganicMotion.scale = 1.0 + 0.4 * this.smoothedMacro;
          this.liveOrganicMotion.luminance = this.smoothedLuminance;
          this.liveOrganicMotion.bloomBlur = rawMotion.bloomBlur;
          this.liveOrganicMotion.bloomAlpha = rawMotion.bloomAlpha;
          this.liveOrganicMotion.audioTremor = rawMotion.audioTremor;
          this.liveOrganicMotion.velocity = rawMotion.velocity;
          this.liveOrganicMotion.tension = this.smoothedTension;
          this.liveOrganicMotion.damping = this.smoothedDamping;
          this.liveOrganicMotion.aperture = this.smoothedAperture;
          this.liveOrganicMotion.waveDrift = rawMotion.waveDrift;
        }

        if (!this.hasSmoothedState) {
          this.hasSmoothedState = true;
        }

        this.liveParams.width = params.width;
        this.liveParams.height = params.height;
        this.liveParams.dpr = params.dpr;
        this.liveParams.breathMacro = params.breathMacro;
        this.liveParams.stage = params.stage;
        this.liveParams.stageProgress = params.stageProgress;
        this.liveParams.isDarkTheme = params.isDarkTheme;
        this.liveParams.background = params.background;
        this.liveParams.preset = params.preset;
        this.liveParams.oscAActivity = this.liveOscA;
        this.liveParams.oscBActivity = this.liveOscB;
        this.liveParams.isPlaying = params.isPlaying;
        this.liveParams.showMaxBoundary = params.showMaxBoundary;
        this.liveParams.hideBoundaryGuide = params.hideBoundaryGuide;
        this.liveParams.organicMotion = params.organicMotion ?? this.liveOrganicMotion;

        this.render(ctx, this.liveParams);
      }

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        this.animationFrameId = window.requestAnimationFrame(loop);
      }
    };

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.animationFrameId = window.requestAnimationFrame(loop);
    }
  }

  /**
   * Stops the active animation frame loop cleanly.
   */
  stop(): void {
    if (this.animationFrameId !== null) {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(this.animationFrameId);
      }
      this.animationFrameId = null;
    }
  }

  /**
   * Renders a single frame onto the Canvas 2D context.
   */
  render(ctx: CanvasRenderingContext2D, params: VisualRenderParams): void {
    const { width, height, isDarkTheme, preset } = params;

    // Handle 0x0 canvas dimensions safely
    if (width <= 0 || height <= 0) {
      return;
    }

    ctx.save();

    // 1. Fill background with theme color (soft palette tint when provided)
    const bgColor = params.background ?? (isDarkTheme ? '#09090b' : '#fcfbf9');
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, height);

    // 2. Coordinate transformation: Translate origin to center of viewport
    const centerX = width / 2;
    const centerY = height / 2;
    ctx.translate(centerX, centerY);

    // 2a. Dynamic organic breath scaling & motion evaluation
    const organicMotion = params.organicMotion ?? evaluateOrganicBreathMotion(
      params.stage,
      params.stageProgress,
      params.breathMacro,
      this.elapsedTime,
      params.oscAActivity,
      params.oscBActivity,
      params.isDarkTheme
    );
    params.organicMotion = organicMotion;

    // 2b. Maximum Expansion Guide Boundary (Fixed Reference Horizon)
    if (params.showMaxBoundary && !params.hideBoundaryGuide) {
      this.renderMaxExpansionGuide(ctx, params);
    }

    // 3. Dynamic breath scaling: 1.0 to 1.4 scale factor
    const globalScale = 1.0 + 0.4 * organicMotion.macro;
    ctx.scale(globalScale, globalScale);

    // 4. Render selected Sacred Geometry or Monochrome Optical preset
    const renderPreset = ALL_PRESET_RENDERERS[preset] || PRESET_RENDERERS.minimalRing;
    renderPreset(ctx, params, this.elapsedTime);

    ctx.restore();
  }

  /**
   * Renders the Maximum Expansion Guide Boundary (Instrument Horizon Reticle)
   * Indicates to the practitioner the maximum target volume of full inhalation.
   */
  private renderMaxExpansionGuide(ctx: CanvasRenderingContext2D, params: VisualRenderParams): void {
    const { width, height, isDarkTheme, breathMacro, stage } = params;
    const minDim = Math.min(width, height);
    if (minDim <= 0) return;

    // Maximum expansion horizon radius (centered in viewport)
    const maxRadius = minDim * 0.40;
    const motion = params.organicMotion;
    const macro = motion ? motion.macro : Math.max(0, Math.min(1, breathMacro));
    const luminance = motion ? motion.luminance : (0.6 + 0.4 * macro);

    const baseStroke = isDarkTheme ? 'rgba(228, 228, 231, ' : 'rgba(39, 39, 42, ';
    const hasLineDash = typeof ctx.setLineDash === 'function';

    // Invalidate cached stroke strings when theme flips
    if (this.lastThemeKey !== isDarkTheme) {
      this.lastThemeKey = isDarkTheme;
      this.lastGuideAlphaKey = -1;
      this.lastGlowAlphaKey = -1;
      this.lastTickAlphaKey = -1;
    }

    // 1. Dashed precision guide ring (alpha quantized & cached to avoid per-frame string alloc)
    const guideAlphaNum = 0.10 + 0.14 * luminance;
    const guideKey = Math.round((guideAlphaNum < 0 ? 0 : guideAlphaNum > 1 ? 1 : guideAlphaNum) * ALPHA_STEPS);
    if (guideKey !== this.lastGuideAlphaKey) {
      this.lastGuideAlphaKey = guideKey;
      this.cachedGuideStroke = baseStroke + quantizeAlpha(guideAlphaNum) + ')';
    }
    ctx.beginPath();
    ctx.lineWidth = 1.0;
    if (hasLineDash) {
      ctx.setLineDash(GUIDE_DASH);
    }
    ctx.strokeStyle = this.cachedGuideStroke;
    ctx.arc(0, 0, maxRadius, 0, Math.PI * 2);
    ctx.stroke();

    if (hasLineDash) {
      ctx.setLineDash(SOLID_DASH);
    }

    // 2. Proximity glow ring when approaching peak inhale or in holdIn
    if (macro > 0.8 || stage === 'holdIn') {
      const proximity = stage === 'holdIn' ? 1.0 : (macro - 0.8) / 0.2;
      const glowAlphaNum = 0.15 + 0.25 * proximity * luminance;
      const glowKey = Math.round((glowAlphaNum < 0 ? 0 : glowAlphaNum > 1 ? 1 : glowAlphaNum) * ALPHA_STEPS);
      if (glowKey !== this.lastGlowAlphaKey) {
        this.lastGlowAlphaKey = glowKey;
        this.cachedGlowStroke = baseStroke + quantizeAlpha(glowAlphaNum) + ')';
      }
      ctx.beginPath();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = this.cachedGlowStroke;
      ctx.arc(0, 0, maxRadius, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. Four cardinal precision notches (0, 90, 180, 270 deg)
    const tickLen = 6;
    const tickAlphaNum = 0.2 + 0.2 * macro;
    const tickKey = Math.round((tickAlphaNum < 0 ? 0 : tickAlphaNum > 1 ? 1 : tickAlphaNum) * ALPHA_STEPS);
    if (tickKey !== this.lastTickAlphaKey) {
      this.lastTickAlphaKey = tickKey;
      this.cachedTickStroke = baseStroke + quantizeAlpha(tickAlphaNum) + ')';
    }
    ctx.beginPath();
    ctx.lineWidth = 1.0;
    ctx.strokeStyle = this.cachedTickStroke;

    // North, South, East, West notches
    ctx.moveTo(maxRadius - tickLen / 2, 0);
    ctx.lineTo(maxRadius + tickLen / 2, 0);

    ctx.moveTo(-maxRadius - tickLen / 2, 0);
    ctx.lineTo(-maxRadius + tickLen / 2, 0);

    ctx.moveTo(0, maxRadius - tickLen / 2);
    ctx.lineTo(0, maxRadius + tickLen / 2);

    ctx.moveTo(0, -maxRadius - tickLen / 2);
    ctx.lineTo(0, -maxRadius + tickLen / 2);

    ctx.stroke();
  }
}
