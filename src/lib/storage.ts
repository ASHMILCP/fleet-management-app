import { createClient, isLiveSupabaseConfigured } from '@/lib/supabase/client';

export type PhotoFolder =
  | 'meter-start'
  | 'meter-end'
  | 'navy-end'
  | 'fuel'
  | 'expense'
  | 'service'
  | 'uber-summary';

export const STORAGE_BUCKET = 'fleet-uploads';

function makePhotoId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Compresses a browser image File via Canvas (max 1280px, JPEG 0.78) to a data URL.
 * Works cleanly on slow 4G and allows safe local caching while offline.
 */
export async function compressImageFileToDataUrl(file: File, maxDimension = 1280, quality = 0.78): Promise<string> {
  if (typeof window === 'undefined') return '';

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read photo file'));
    reader.readAsDataURL(file);
  });

  if (!rawDataUrl || !rawDataUrl.startsWith('data:image')) {
    return rawDataUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Invalid image'));
      i.src = rawDataUrl;
    });

    const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const compressed = canvas.toDataURL('image/jpeg', quality);
    return compressed && compressed.length > 0 ? compressed : rawDataUrl;
  } catch {
    return rawDataUrl;
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(parts[1] || '');
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    array[i] = binary.charCodeAt(i);
  }
  return new Blob([array], { type: mime });
}

export function isOfflineDataUrl(url?: string | null): boolean {
  return Boolean(url && url.startsWith('data:'));
}

/**
 * Uploads a compressed data URL to Supabase Storage bucket `fleet-uploads`.
 * Returns null if offline or upload fails so callers can keep it queued.
 */
export async function uploadDataUrlToStorage(
  dataUrl: string,
  opts: { driverId: string; folder: PhotoFolder }
): Promise<string | null> {
  if (typeof window === 'undefined' || !isLiveSupabaseConfigured()) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl || null;

  try {
    const supabase = createClient();
    const blob = dataUrlToBlob(dataUrl);
    const filePath = `${opts.driverId}/${opts.folder}/${makePhotoId()}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(filePath, blob, {
        contentType: blob.type || 'image/jpeg',
        upsert: false,
      });

    if (uploadError) {
      console.warn('Supabase storage upload fallback to local dataUrl:', uploadError.message);
      return null;
    }

    const { data: pubData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(filePath);
    return pubData?.publicUrl || null;
  } catch (err) {
    console.warn('Storage upload exception (offline fallback):', err);
    return null;
  }
}

/**
 * Accepts a File or existing data/URL string, compresses if File, and uploads to Supabase Storage
 * when online, falling back to compressed data URL when offline.
 */
export async function uploadPhotoOrDefer(
  source: File | string,
  opts: { driverId: string; folder: PhotoFolder }
): Promise<{ url: string; pendingOffline: boolean }> {
  const dataUrl = typeof source === 'string' ? source : await compressImageFileToDataUrl(source);
  if (!dataUrl) {
    throw new Error('Could not process photo');
  }
  if (!dataUrl.startsWith('data:')) {
    return { url: dataUrl, pendingOffline: false };
  }
  const uploadedUrl = await uploadDataUrlToStorage(dataUrl, opts);
  if (uploadedUrl) {
    return { url: uploadedUrl, pendingOffline: false };
  }
  return { url: dataUrl, pendingOffline: true };
}
