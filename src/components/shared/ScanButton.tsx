'use client';

import React, { useRef, useState, useEffect } from 'react';
import {
  CHECK_VALUES_MESSAGE,
  resizeImageForScan,
  SCAN_UNAVAILABLE_MESSAGE,
  ScanFormType,
  ScanResultMap,
} from '@/lib/scan';
import { useDriverLang } from '@/lib/i18n/driver';
import { Camera, Loader2, AlertTriangle, Sparkles, Upload } from 'lucide-react';

export interface SecondaryScanConfig<S extends ScanFormType = ScanFormType> {
  formType: S;
  buttonLabel: string;
  onScanned: (data: ScanResultMap[S]) => void;
}

interface ScanButtonProps<T extends ScanFormType = ScanFormType> {
  formType: T;
  onScanned: (data: ScanResultMap[T]) => void;
  hasScannedValues?: boolean;
  /** Optional trigger value that resets scan notice/mode when modal reopens */
  resetKey?: string | number | boolean;
  /** Optional override label for primary scan button */
  primaryScanLabel?: string;
  /** Allow gallery upload alongside direct camera (useful for Uber app screenshots) */
  allowGallery?: boolean;
  /** Optional secondary scan target in the same modal (e.g., Odometer alongside Uber Summary) */
  secondaryScan?: SecondaryScanConfig<any>;
  /** Optional callback fired whenever scan fails or falls back to manual */
  onFallbackToManual?: () => void;
}

export function ScanButton<T extends ScanFormType = ScanFormType>({
  formType,
  onScanned,
  hasScannedValues = false,
  resetKey,
  primaryScanLabel,
  // Photo gallery upload is offered on every form (a bill or screenshot already on the phone)
  allowGallery = true,
  secondaryScan,
  onFallbackToManual,
}: ScanButtonProps<T>) {
  const { lang } = useDriverLang();
  const L = (en: string, ml: string) => (lang === 'ml' ? ml : en);
  // AI scan is the default way to enter data; manual is the fallback (offline, scan failed, or driver's choice)
  const defaultMode = (): 'manual' | 'scan' =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'manual' : 'scan';
  const [mode, setMode] = useState<'manual' | 'scan'>(defaultMode);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string>('');

  const primaryCameraInputRef = useRef<HTMLInputElement | null>(null);
  const primaryGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const secondaryCameraInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMode(defaultMode());
    setIsScanning(false);
    setScanError('');
  }, [resetKey]);

  const handleUnavailableFallback = () => {
    setScanError(SCAN_UNAVAILABLE_MESSAGE);
    setMode('manual');
    if (onFallbackToManual) onFallbackToManual();
  };

  const executeScan = async <F extends ScanFormType>(
    file: File | undefined,
    targetFormType: F,
    callback: (data: ScanResultMap[F]) => void
  ) => {
    if (!file) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      handleUnavailableFallback();
      return;
    }

    setScanError('');
    setIsScanning(true);

    try {
      const { base64, mimeType } = await resizeImageForScan(file, 1000, 200 * 1024);

      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formType: targetFormType,
          imageBase64: base64,
          mimeType,
        }),
      });

      if (!res.ok) {
        handleUnavailableFallback();
        return;
      }

      const json = await res.json();
      if (!json || !json.data) {
        handleUnavailableFallback();
        return;
      }

      const values = Object.values(json.data as Record<string, unknown>);
      const anyNonNull = values.some((v) => v !== null && v !== undefined && v !== '');
      if (!anyNonNull) {
        setScanError('Could not read fields clearly from the photo — please enter values manually.');
        setMode('manual');
        return;
      }

      callback(json.data as ScanResultMap[F]);
      // Keep Scan panel open if a secondaryScan button (e.g., Odometer Meter) exists and primary was just scanned
      if (!(secondaryScan && (targetFormType as string) === (formType as string))) {
        setMode('manual');
      }
    } catch {
      handleUnavailableFallback();
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Top 2-way selector: Scan with AI (default) vs Enter manually */}
      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 border border-slate-200">
        <button
          type="button"
          onClick={() => {
            setMode('scan');
            setScanError('');
          }}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
            mode === 'scan'
              ? 'bg-amber-500 text-slate-950 shadow-sm border border-amber-600'
              : 'text-slate-700 hover:bg-amber-50 hover:text-amber-900'
          }`}
        >
          <span>{L('📷 Scan with AI', '📷 AI വഴി സ്കാൻ ചെയ്യുക')}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('manual');
            setScanError('');
          }}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
            mode === 'manual'
              ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <span>{L('✏️ Enter manually', '✏️ നേരിട്ട് നൽകുക')}</span>
        </button>
      </div>

      {/* Camera / Upload Panel when "Scan with AI" is active */}
      {mode === 'scan' && (
        <div className="p-3.5 rounded-2xl bg-amber-50/80 border-2 border-dashed border-amber-400 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
              <span>AI photo scan — image is discarded immediately, never stored</span>
            </span>
          </div>

          {/* Primary Camera Input (accept="image/*" capture="environment") */}
          <input
            ref={primaryCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              executeScan(file, formType, onScanned);
            }}
          />

          {/* Optional Gallery Picker Input (for saved screenshots) */}
          {allowGallery && (
            <input
              ref={primaryGalleryInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                executeScan(file, formType, onScanned);
              }}
            />
          )}

          {/* Optional Secondary Camera Input */}
          {secondaryScan && (
            <input
              ref={secondaryCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                executeScan(file, secondaryScan.formType, secondaryScan.onScanned);
              }}
            />
          )}

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              disabled={isScanning}
              onClick={() => primaryCameraInputRef.current?.click()}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-[0.98] text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-60"
            >
              {isScanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{L('Scanning with AI...', 'AI വഴി സ്കാൻ ചെയ്യുന്നു...')}</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" />
                  <span>{primaryScanLabel || L('Open Camera & Scan', 'ക്യാമറ തുറന്ന് സ്കാൻ ചെയ്യുക')}</span>
                </>
              )}
            </button>

            {allowGallery && (
              <button
                type="button"
                disabled={isScanning}
                onClick={() => primaryGalleryInputRef.current?.click()}
                className="min-h-[48px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
              >
                <Upload className="w-4 h-4" />
                <span>{L('Choose from gallery', 'ഗാലറിയിൽ നിന്ന് എടുക്കുക')}</span>
              </button>
            )}

            {secondaryScan && (
              <button
                type="button"
                disabled={isScanning}
                onClick={() => secondaryCameraInputRef.current?.click()}
                className="min-h-[48px] px-3.5 py-2.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                <span>{secondaryScan.buttonLabel}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Failure Fallback Message */}
      {scanError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {/* Highlight Prompt After Scan Success */}
      {!scanError && hasScannedValues && (
        <div className="p-2.5 rounded-xl bg-amber-100 border border-amber-400 text-amber-950 text-xs font-extrabold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />
          <span>{CHECK_VALUES_MESSAGE} — edit any highlighted field before saving</span>
        </div>
      )}
    </div>
  );
}
