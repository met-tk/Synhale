/**
 * Synhale 2 - Unified Custom Audio Store
 *
 * Single source of truth for user-imported audio materials across all compatible
 * modules (Ambient Soundscape, Granular Cloud, and all cloned instances).
 *
 * Guarantees:
 * - Deterministic content-fingerprint deduplication (unique entry per audio content)
 * - Strict size, memory budget, and NaN/Infinity sample sanitization
 * - Separate stereo equal-power loop buffer preparation for Ambient M/S processing
 *   without mutating the raw buffer consumed by Granular synthesis
 * - Best-effort IndexedDB persistence with graceful memory-only fallback
 * - Synchronous React external store subscription for cross-card/clone live sync
 */

import { useSyncExternalStore } from 'react';
import { fadeLoopBoundary } from './dsp/loopBoundary';

export const MAX_IMPORTED_AUDIO_BYTES = 64 * 1024 * 1024;
export const MAX_CUSTOM_PCM_BYTES = 256 * 1024 * 1024;
export const MAX_CUSTOM_SAMPLES = 128;
const MAX_PERSISTED_CUSTOM_SAMPLES = 64;
const ALLOWED_AUDIO_FILE_RE = /\.(wav|mp3|ogg|flac|aac|m4a)$/i;
const SAFE_CUSTOM_ID_RE = /^custom_[\w-]+$/;
const MIN_FINGERPRINT_BYTES = 32;

function isEligibleForFingerprintDedup(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < MIN_FINGERPRINT_BYTES) return false;
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) {
    if (view[i] !== 0) return true;
  }
  return false;
}

const IDB_NAME = 'synhale_custom_audio_db_v1';
const IDB_STORE = 'samples';
const IDB_VERSION = 1;

export interface CustomAudioSampleEntry {
  id: string;
  name: string;
  enName: string;
  fileName: string;
  duration: number;
  sampleRate: number;
  channels: number;
  contentHash?: string;
  rawBuffer: AudioBuffer;
  peaks: Float32Array;
}

export interface RegisterCustomAudioOptions {
  id?: string;
  contentHash?: string;
  rawBytes?: ArrayBuffer;
  skipPersist?: boolean;
}

interface PersistedCustomAudioRecord {
  id: string;
  fileName: string;
  contentHash?: string;
  rawBytes: ArrayBuffer;
  createdAt: number;
}

const entriesMap = new Map<string, CustomAudioSampleEntry>();
const hashToIdMap = new Map<string, string>();
const ambientLoopCache = new Map<string, { sourceRef: AudioBuffer; loopBuffer: AudioBuffer }>();
const listeners = new Set<() => void>();

let snapshot: CustomAudioSampleEntry[] = [];
let totalCustomPcmBytes = 0;
let customSampleSequence = 0;
let hydrationPromise: Promise<void> | null = null;

function notifyListeners(): void {
  snapshot = Array.from(entriesMap.values());
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Listener errors must not break store updates
    }
  }
}

export function subscribeCustomAudioSamples(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCustomAudioSamplesSnapshot(): CustomAudioSampleEntry[] {
  return snapshot;
}

export function useCustomAudioSamples(): CustomAudioSampleEntry[] {
  return useSyncExternalStore(
    subscribeCustomAudioSamples,
    getCustomAudioSamplesSnapshot,
    getCustomAudioSamplesSnapshot
  );
}

/**
 * Computes a deterministic 128-bit + byteLength fingerprint from raw audio file bytes.
 */
export function computeAudioBytesFingerprint(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < view.length; i++) {
    const b = view[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ (b + (i & 0xff)), 0x85ebca6b);
    h3 = Math.imul(h3 ^ (b ^ ((i >>> 8) & 0xff)), 0xc2b2ae35);
    h4 = Math.imul(h4 ^ (b + 17), 0x27d4eb2f);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${view.byteLength.toString(16)}_${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

export function findCustomAudioByFingerprint(fingerprint: string): CustomAudioSampleEntry | undefined {
  if (!fingerprint) return undefined;
  const id = hashToIdMap.get(fingerprint);
  return id ? entriesMap.get(id) : undefined;
}

export function getCustomAudioEntry(id: string): CustomAudioSampleEntry | undefined {
  return entriesMap.get(id);
}

export function hasCustomAudioSample(id: string): boolean {
  return entriesMap.has(id);
}

export function getAllCustomAudioEntries(): CustomAudioSampleEntry[] {
  return snapshot;
}

/**
 * Validates file extension and byte size before reading into memory.
 * Returns null if valid, or a localized error message string if rejected.
 */
export function validateAudioImportFile(file: File): string | null {
  if (!file || typeof file.name !== 'string') {
    return '音频文件无效，请重新选择。';
  }
  if (!ALLOWED_AUDIO_FILE_RE.test(file.name)) {
    return '请选择 WAV、MP3、OGG、FLAC、AAC 或 M4A 音频。';
  }
  if (file.size > MAX_IMPORTED_AUDIO_BYTES) {
    return '音频文件不能超过 64 MB，请先裁剪所需片段。';
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return '音频文件为空，请选择有效音频。';
  }
  return null;
}

/**
 * Extracts normalized waveform peak contour for visualizers and scrubs non-finite values.
 */
export function extractSampleWaveformPeaks(buffer: AudioBuffer, numPoints = 160): Float32Array {
  const peaks = new Float32Array(numPoints);
  if (!buffer || buffer.numberOfChannels <= 0 || buffer.length <= 0) {
    peaks.fill(0.02);
    return peaks;
  }
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / numPoints));

  for (let i = 0; i < numPoints; i++) {
    let max = 0;
    const start = i * step;
    const end = Math.min(start + step, data.length);
    for (let j = start; j < end; j++) {
      const sample = data[j];
      const abs = Number.isFinite(sample) ? Math.abs(sample) : 0;
      if (abs > max) max = abs;
    }
    peaks[i] = Math.max(0.02, Math.min(1.0, max));
  }

  return peaks;
}

function sanitizeBufferInPlace(buffer: AudioBuffer): void {
  const numChannels = buffer.numberOfChannels;
  for (let c = 0; c < numChannels; c++) {
    const channelData = buffer.getChannelData(c);
    for (let i = 0; i < channelData.length; i++) {
      if (!Number.isFinite(channelData[i])) {
        channelData[i] = 0;
      }
    }
  }
}

function disambiguateDisplayName(fileName: string): string {
  const stripped = fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  const base = (stripped || '自定义音频').slice(0, 16);
  const existingNames = new Set(Array.from(entriesMap.values(), e => e.name));
  if (!existingNames.has(base)) {
    return base;
  }
  let suffix = 2;
  while (suffix < 999) {
    const tag = ` #${suffix}`;
    const candidate = `${base.slice(0, Math.max(1, 16 - tag.length))}${tag}`;
    if (!existingNames.has(candidate)) {
      return candidate;
    }
    suffix++;
  }
  return base;
}

/**
 * Registers a decoded AudioBuffer into the unified custom audio store.
 * Validates dimensions and PCM byte budget BEFORE reading channel sample arrays.
 */
export function registerCustomAudioEntry(
  _ctx: BaseAudioContext,
  fileName: string,
  buffer: AudioBuffer,
  options?: RegisterCustomAudioOptions
): CustomAudioSampleEntry {
  if (options?.contentHash) {
    const existing = findCustomAudioByFingerprint(options.contentHash);
    if (existing) {
      return existing;
    }
  }
  if (options?.id && SAFE_CUSTOM_ID_RE.test(options.id)) {
    const existingById = entriesMap.get(options.id);
    if (existingById) {
      return existingById;
    }
  }

  const length = buffer?.length ?? 0;
  const numberOfChannels = buffer?.numberOfChannels ?? 0;
  const bytes = length * numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
  if (
    !buffer ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    !Number.isFinite(buffer.duration) ||
    buffer.duration <= 0
  ) {
    throw new Error('音频数据无效，请选择其他文件。');
  }
  if (entriesMap.size >= MAX_CUSTOM_SAMPLES || totalCustomPcmBytes + bytes > MAX_CUSTOM_PCM_BYTES) {
    throw new Error('本次会话的音频样本空间已满，请使用较短的音频或重新打开应用。');
  }
  if (typeof buffer.getChannelData !== 'function') {
    throw new Error('音频数据无效，请选择其他文件。');
  }

  sanitizeBufferInPlace(buffer);
  const peaks = extractSampleWaveformPeaks(buffer);
  const customId =
    options?.id && SAFE_CUSTOM_ID_RE.test(options.id)
      ? options.id
      : `custom_${Date.now()}_${++customSampleSequence}`;
  const cleanName = disambiguateDisplayName(fileName);

  const entry: CustomAudioSampleEntry = {
    id: customId,
    name: cleanName,
    enName: cleanName,
    fileName,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate || 44100,
    channels: numberOfChannels,
    contentHash: options?.contentHash,
    rawBuffer: buffer,
    peaks
  };

  entriesMap.set(customId, entry);
  if (options?.contentHash) {
    hashToIdMap.set(options.contentHash, customId);
  }
  totalCustomPcmBytes += bytes;
  notifyListeners();

  if (options?.rawBytes && options.rawBytes.byteLength > 0 && !options.skipPersist) {
    void persistRecordToIndexedDb({
      id: customId,
      fileName,
      contentHash: options.contentHash,
      rawBytes: options.rawBytes,
      createdAt: Date.now()
    });
  }

  return entry;
}

/**
 * Prepares or retrieves a stereo, loudness-equalized, seamless-loop AudioBuffer
 * derived from the user's raw custom audio entry for AmbientChannel playback.
 * Mono inputs are duplicated symmetrically to L/R so Mid/Side processing stays centered.
 */
export function getOrCreateAmbientLoopBuffer(
  ctx: BaseAudioContext,
  id: string
): AudioBuffer | null {
  const entry = entriesMap.get(id);
  if (!entry) return null;

  const targetRate = ctx.sampleRate || entry.sampleRate || 44100;
  const cacheKey = `${id}-${targetRate}`;
  const cached = ambientLoopCache.get(cacheKey);
  if (cached && cached.sourceRef === entry.rawBuffer) {
    return cached.loopBuffer;
  }

  const raw = entry.rawBuffer;
  const len = raw.length;
  const bufferSampleRate = raw.sampleRate || targetRate;
  if (len <= 0 || raw.numberOfChannels <= 0) return null;

  const loopBuf = ctx.createBuffer(2, len, bufferSampleRate);
  const srcL = raw.getChannelData(0);
  const srcR = raw.numberOfChannels > 1 ? raw.getChannelData(1) : srcL;
  const dstL = loopBuf.getChannelData(0);
  const dstR = loopBuf.getChannelData(1);

  for (let i = 0; i < len; i++) {
    const l = srcL[i];
    const r = srcR[i];
    dstL[i] = Number.isFinite(l) ? l : 0;
    dstR[i] = Number.isFinite(r) ? r : 0;
  }

  // Trim silent codec padding at boundaries for long loops
  if (len >= 8192) {
    const threshold = 0.001;
    let firstAudible = 0;
    for (let i = 0; i < len; i++) {
      if (Math.abs(dstL[i]) > threshold || Math.abs(dstR[i]) > threshold) {
        firstAudible = i;
        break;
      }
    }
    let lastAudible = len - 1;
    for (let i = len - 1; i >= 0; i--) {
      if (Math.abs(dstL[i]) > threshold || Math.abs(dstR[i]) > threshold) {
        lastAudible = i;
        break;
      }
    }
    if (firstAudible > 0 || lastAudible < len - 1) {
      for (let i = 0; i < firstAudible; i++) {
        dstL[i] = 0;
        dstR[i] = 0;
      }
      for (let i = lastAudible + 1; i < len; i++) {
        dstL[i] = 0;
        dstR[i] = 0;
      }
    }
  }

  // Synchronous RMS loudness equalization (-16..-20 dBFS) + soft-knee peak protection
  const stride = len > 44100 * 10 ? 4 : 1;
  let sumSq = 0;
  let sampleCount = 0;
  for (let i = 0; i < len; i += stride) {
    sumSq += dstL[i] * dstL[i] + dstR[i] * dstR[i];
    sampleCount += 2;
  }
  const currentRms = Math.sqrt(sumSq / Math.max(1, sampleCount));
  if (currentRms > 1e-6 && Number.isFinite(currentRms)) {
    const scale = 0.16 / currentRms;
    const maxPeak = 0.90;
    for (let i = 0; i < len; i++) {
      const vl = dstL[i] * scale;
      const vr = dstR[i] * scale;
      dstL[i] = (vl / Math.sqrt(1.0 + vl * vl * 0.9)) * maxPeak;
      dstR[i] = (vr / Math.sqrt(1.0 + vr * vr * 0.9)) * maxPeak;
    }
  }

  fadeLoopBoundary(dstL, bufferSampleRate);
  fadeLoopBoundary(dstR, bufferSampleRate);

  ambientLoopCache.set(cacheKey, { sourceRef: raw, loopBuffer: loopBuf });
  return loopBuf;
}

/**
 * Releases derived Ambient loop buffers on engine disposal while preserving user raw entries.
 */
export function clearDerivedAmbientLoopCache(): void {
  ambientLoopCache.clear();
}

// ============================================================================
// IndexedDB Persistence Layer (Graceful No-Op Fallback)
// ============================================================================

function openCustomAudioDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function persistRecordToIndexedDb(record: PersistedCustomAudioRecord): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openCustomAudioDb();
    if (!db) return;
    await new Promise<void>(resolve => {
      try {
        const tx = db!.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const countReq = store.count();
        countReq.onsuccess = () => {
          if (countReq.result >= MAX_PERSISTED_CUSTOM_SAMPLES) {
            return;
          }
          try {
            store.put({
              ...record,
              rawBytes: record.rawBytes.slice(0)
            });
          } catch {
            // Quota or structured clone error ignored
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Graceful fallback when storage is unavailable
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export async function hydrateCustomAudioFromStorage(
  registerFn: (
    ctx: BaseAudioContext,
    fileName: string,
    buffer: AudioBuffer,
    options?: RegisterCustomAudioOptions
  ) => unknown = registerCustomAudioEntry
): Promise<void> {
  if (hydrationPromise) return hydrationPromise;
  if (typeof indexedDB === 'undefined' || typeof window === 'undefined') {
    return;
  }
  const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxClass) return;

  hydrationPromise = (async () => {
    let db: IDBDatabase | null = null;
    let tempCtx: AudioContext | null = null;
    try {
      db = await openCustomAudioDb();
      if (!db) return;

      const records = await new Promise<PersistedCustomAudioRecord[]>(resolve => {
        try {
          const tx = db!.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const req = store.getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });

      if (records.length === 0) return;
      tempCtx = new AudioCtxClass();

      for (const rec of records) {
        if (!rec || typeof rec.id !== 'string' || !SAFE_CUSTOM_ID_RE.test(rec.id)) continue;
        if (entriesMap.has(rec.id)) continue;
        if (rec.contentHash && hashToIdMap.has(rec.contentHash)) continue;
        if (!(rec.rawBytes instanceof ArrayBuffer) || rec.rawBytes.byteLength <= 0) continue;
        if (rec.rawBytes.byteLength > MAX_IMPORTED_AUDIO_BYTES) continue;

        try {
          const decoded = await tempCtx.decodeAudioData(rec.rawBytes.slice(0));
          registerFn(tempCtx, rec.fileName || 'custom.wav', decoded, {
            id: rec.id,
            contentHash: rec.contentHash,
            skipPersist: true
          });
        } catch {
          // Skip corrupted or unsupported persisted records without blocking startup
        }
      }
    } catch {
      // Graceful fallback
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
      if (tempCtx) {
        void tempCtx.close().catch(() => {});
      }
    }
  })();

  return hydrationPromise;
}

/**
 * Shared decode + deduplicate + register workflow used by all custom audio import UI triggers.
 */
export async function importCustomAudioFile(
  file: File,
  options: {
    registerSample: (
      ctx: BaseAudioContext,
      fileName: string,
      buffer: AudioBuffer,
      opts?: RegisterCustomAudioOptions
    ) => { id: string };
    isMounted?: () => boolean;
    onContextCreated?: (ctx: AudioContext) => void;
    closeContext?: (ctx: AudioContext) => void;
  }
): Promise<string | null> {
  const validationError = validateAudioImportFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const AudioCtxClass =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtxClass) {
    throw new Error('当前环境不支持音频导入。');
  }

  const arrayBuffer = await file.arrayBuffer();
  if (options.isMounted && !options.isMounted()) return null;

  const contentHash = isEligibleForFingerprintDedup(arrayBuffer)
    ? computeAudioBytesFingerprint(arrayBuffer)
    : undefined;
  const existing = contentHash ? findCustomAudioByFingerprint(contentHash) : undefined;
  if (existing) {
    return existing.id;
  }

  let tempCtx: AudioContext | null = null;
  try {
    tempCtx = new AudioCtxClass();
    options.onContextCreated?.(tempCtx);
    const decodedBuffer = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
    if (options.isMounted && !options.isMounted()) return null;

    const registered = options.registerSample(tempCtx, file.name, decodedBuffer, {
      contentHash,
      rawBytes: arrayBuffer
    });
    return registered.id;
  } catch (err) {
    if (err instanceof Error && !(err instanceof DOMException)) {
      throw err;
    }
    throw new Error('无法读取该音频，请检查文件后重试。');
  } finally {
    if (tempCtx) {
      if (options.closeContext) {
        options.closeContext(tempCtx);
      } else {
        void tempCtx.close().catch(() => {});
      }
    }
  }
}

/**
 * Resets custom audio store state (strictly for deterministic unit test isolation).
 */
export function resetCustomAudioStoreForTests(): void {
  entriesMap.clear();
  hashToIdMap.clear();
  ambientLoopCache.clear();
  totalCustomPcmBytes = 0;
  customSampleSequence = 0;
  hydrationPromise = null;
  notifyListeners();
}
