import { useEffect, useRef, useState } from 'react';
import {
  importCustomAudioFile,
  validateAudioImportFile
} from '../../audio/customAudioStore';
import { registerCustomAudioSample } from '../../audio/nodes/GranularSampleLibrary';

export interface UseCustomAudioImportOptions {
  onImported?: (sampleId: string) => void;
}

/**
 * Shared React hook for importing local audio files with single-flight locking,
 * unmount safety, and deterministic AudioContext cleanup.
 */
export function useCustomAudioImport({ onImported }: UseCustomAudioImportOptions = {}) {
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);
  const importContextRef = useRef<AudioContext | null>(null);
  const onImportedRef = useRef(onImported);
  onImportedRef.current = onImported;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const ctx = importContextRef.current;
      importContextRef.current = null;
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  const clearImportError = () => setImportError(null);

  const importFiles = async (files: FileList | File[] | null | undefined): Promise<string | null> => {
    if (!files || files.length === 0) return null;
    if (importingRef.current) return null;

    const fileList = Array.from(files);
    for (const f of fileList) {
      const precheckErr = validateAudioImportFile(f);
      if (precheckErr) {
        setImportError(precheckErr);
        return null;
      }
    }

    importingRef.current = true;
    setIsImporting(true);
    setImportError(null);

    let lastImportedId: string | null = null;
    try {
      for (const file of fileList) {
        if (!mountedRef.current) break;
        const importedId = await importCustomAudioFile(file, {
          registerSample: registerCustomAudioSample,
          isMounted: () => mountedRef.current,
          onContextCreated: ctx => {
            importContextRef.current = ctx;
          },
          closeContext: ctx => {
            if (importContextRef.current === ctx) {
              importContextRef.current = null;
              void ctx.close().catch(() => {});
            }
          }
        });
        if (importedId) {
          lastImportedId = importedId;
        }
      }
      if (lastImportedId && mountedRef.current) {
        onImportedRef.current?.(lastImportedId);
      }
      return lastImportedId;
    } catch (err) {
      if (mountedRef.current) {
        setImportError(err instanceof Error ? err.message : '无法读取该音频，请检查文件后重试。');
      }
      return null;
    } finally {
      importingRef.current = false;
      if (mountedRef.current) {
        setIsImporting(false);
      }
    }
  };

  return {
    isImporting,
    importError,
    clearImportError,
    importFiles
  };
}
