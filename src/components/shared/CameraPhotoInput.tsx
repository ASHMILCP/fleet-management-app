'use client';

import React, { useRef, useState } from 'react';
import { Camera, RefreshCw, X, CheckCircle2, Image as ImageIcon } from 'lucide-react';
import { compressImageFileToDataUrl } from '@/lib/storage';

interface CameraPhotoInputProps {
  label: string;
  required?: boolean;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  tapText?: string;
  retakeText?: string;
  removeText?: string;
  readyText?: string;
  captureMode?: 'environment' | 'user' | 'gallery';
}

export const CameraPhotoInput: React.FC<CameraPhotoInputProps> = ({
  label,
  required = false,
  value,
  onChange,
  tapText = 'Tap to Open Camera',
  retakeText = 'Retake Photo',
  removeText = 'Remove',
  readyText = 'Photo attached',
  captureMode = 'environment',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalError(null);
    setIsProcessing(true);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      if (!compressed) {
        setLocalError('Could not load photo. Please try again.');
        return;
      }
      onChange(compressed);
    } catch {
      setLocalError('Failed to process image. Please retake.');
    } finally {
      setIsProcessing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
        {captureMode === 'gallery' ? (
          <ImageIcon className="w-4 h-4 text-emerald-600" />
        ) : (
          <Camera className="w-4 h-4 text-blue-600" />
        )}
        <span>{label}</span>
        {required && <span className="text-rose-600">*</span>}
      </label>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        {...(captureMode !== 'gallery' ? { capture: captureMode } : {})}
        onChange={handleFileChange}
        className="hidden"
      />

      {!value ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isProcessing}
          className="w-full min-h-[60px] py-4 px-4 rounded-2xl border-2 border-dashed border-blue-400 bg-blue-50/70 hover:bg-blue-100/70 active:scale-[0.99] transition-all flex items-center justify-center gap-3 text-blue-900 font-bold text-sm"
        >
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            {captureMode === 'gallery' ? <ImageIcon className="w-5 h-5" /> : <Camera className="w-5 h-5" />}
          </div>
          <span>{isProcessing ? 'Processing photo...' : tapText}</span>
        </button>
      ) : (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50/40 p-2.5 space-y-2">
          <div className="relative w-full h-36 rounded-xl overflow-hidden bg-slate-900">
            <img src={value} alt={label} className="w-full h-full object-contain" />
            <div className="absolute top-2 left-2 px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1 shadow">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{readyText}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-slate-50 active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{retakeText}</span>
            </button>
            <button
              type="button"
              onClick={() => onChange(null)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-center gap-1 hover:bg-rose-100 active:scale-95"
            >
              <X className="w-3.5 h-3.5" />
              <span>{removeText}</span>
            </button>
          </div>
        </div>
      )}

      {localError && (
        <p className="text-xs font-semibold text-rose-600">{localError}</p>
      )}
    </div>
  );
};
