export type ScanFormType =
  | 'fuel'
  | 'uber_summary'
  | 'odometer'
  | 'expense'
  | 'service'
  | 'income';

export interface FuelScanData {
  fuel_type: 'CNG' | 'PETROL' | null;
  amount: number | null;
  quantity: number | null;
  station: string | null;
  bill_no: string | null;
  date: string | null;
}

export interface UberSummaryScanData {
  earnings: number | null;
  trips: number | null;
  cash_collected: number | null;
  date: string | null;
}

export interface OdometerScanData {
  reading: number | null;
}

export interface ExpenseScanData {
  type: 'TOLL' | 'PARKING' | 'CAR_WASH' | 'SMALL_REPAIR' | 'OTHER' | null;
  amount: number | null;
  bill_no: string | null;
  date: string | null;
}

export interface ServiceScanData {
  service_type: string | null;
  odometer: number | null;
  amount: number | null;
  workshop: string | null;
  bill_no: string | null;
  date: string | null;
  notes: string | null;
}

export interface IncomeScanData {
  source: string | null;
  amount: number | null;
  reference_no: string | null;
  date: string | null;
}

export interface ScanResultMap {
  fuel: FuelScanData;
  uber_summary: UberSummaryScanData;
  odometer: OdometerScanData;
  expense: ExpenseScanData;
  service: ServiceScanData;
  income: IncomeScanData;
}

export const SCAN_UNAVAILABLE_MESSAGE = 'Scan not available, please enter manually';
export const CHECK_VALUES_MESSAGE = 'Check these values';

export const VALID_SCAN_FORM_TYPES: readonly ScanFormType[] = [
  'fuel',
  'uber_summary',
  'odometer',
  'expense',
  'service',
  'income',
];

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s]/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toNullableInt(val: unknown): number | null {
  const n = toNullableNumber(val);
  if (n === null) return null;
  return Math.round(n);
}

function toNullableString(val: unknown): string | null {
  if (typeof val !== 'string') {
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return null;
  }
  const trimmed = val.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'n/a') {
    return null;
  }
  return trimmed;
}

function toNullableDate(val: unknown): string | null {
  const s = toNullableString(val);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // Handle DD/MM/YYYY or DD-MM-YYYY (common on Indian fuel/service bills) before JS Date US parsing
  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const mon = parseInt(dmyMatch[2], 10);
    let yr = parseInt(dmyMatch[3], 10);
    if (yr < 100) yr += 2000;
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    // Format in Asia/Kolkata rather than UTC to avoid shifting early-morning IST timestamps backward by 1 day
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  }
  return null;
}

function normalizeFuelType(val: unknown): 'CNG' | 'PETROL' | null {
  const s = toNullableString(val)?.toUpperCase();
  if (!s) return null;
  if (s.includes('CNG')) return 'CNG';
  if (s.includes('PETROL') || s.includes('MS') || s.includes('GASOLINE')) return 'PETROL';
  return null;
}

function normalizeExpenseType(
  val: unknown
): 'TOLL' | 'PARKING' | 'CAR_WASH' | 'SMALL_REPAIR' | 'OTHER' | null {
  const s = toNullableString(val)?.toUpperCase().replace(/[\s-]+/g, '_');
  if (!s) return null;
  if (s.includes('TOLL') || s.includes('FASTAG')) return 'TOLL';
  if (s.includes('PARK')) return 'PARKING';
  if (s.includes('WASH') || s.includes('CLEAN')) return 'CAR_WASH';
  if (s.includes('REPAIR') || s.includes('PUNCTURE') || s.includes('MECHANIC')) return 'SMALL_REPAIR';
  if (s.includes('OTHER')) return 'OTHER';
  return 'OTHER';
}

/**
 * Validates and normalizes raw JSON returned by Gemini for a given formType.
 * Every missing or unparseable field strictly resolves to `null`.
 */
export function normalizeScanResponse<T extends ScanFormType>(
  formType: T,
  raw: unknown
): ScanResultMap[T] {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  switch (formType) {
    case 'fuel': {
      const out: FuelScanData = {
        fuel_type: normalizeFuelType(obj.fuel_type),
        amount: toNullableNumber(obj.amount),
        quantity: toNullableNumber(obj.quantity),
        station: toNullableString(obj.station),
        bill_no: toNullableString(obj.bill_no),
        date: toNullableDate(obj.date),
      };
      return out as ScanResultMap[T];
    }
    case 'uber_summary': {
      const out: UberSummaryScanData = {
        earnings: toNullableNumber(obj.earnings),
        trips: toNullableInt(obj.trips),
        cash_collected: toNullableNumber(obj.cash_collected),
        date: toNullableDate(obj.date),
      };
      return out as ScanResultMap[T];
    }
    case 'odometer': {
      const out: OdometerScanData = {
        reading: toNullableNumber(obj.reading),
      };
      return out as ScanResultMap[T];
    }
    case 'expense': {
      const out: ExpenseScanData = {
        type: normalizeExpenseType(obj.type),
        amount: toNullableNumber(obj.amount),
        bill_no: toNullableString(obj.bill_no),
        date: toNullableDate(obj.date),
      };
      return out as ScanResultMap[T];
    }
    case 'service': {
      const out: ServiceScanData = {
        service_type: toNullableString(obj.service_type),
        odometer: toNullableNumber(obj.odometer),
        amount: toNullableNumber(obj.amount),
        workshop: toNullableString(obj.workshop),
        bill_no: toNullableString(obj.bill_no),
        date: toNullableDate(obj.date),
        notes: toNullableString(obj.notes),
      };
      return out as ScanResultMap[T];
    }
    case 'income': {
      const out: IncomeScanData = {
        source: toNullableString(obj.source),
        amount: toNullableNumber(obj.amount),
        reference_no: toNullableString(obj.reference_no),
        date: toNullableDate(obj.date),
      };
      return out as ScanResultMap[T];
    }
  }
}

/**
 * Maps extracted service_type text from Gemini to ServiceLogType (AddServiceDialog).
 */
export function mapScannedToServiceLogType(
  raw: string | null | undefined
): 'PERIODIC_20K' | 'OIL_FILTER' | 'BRAKES_TIRES' | 'REPAIR' | 'OTHER' | null {
  const s = (raw || '').toUpperCase();
  if (!s) return null;
  if (s.includes('20K') || s.includes('PERIODIC') || s.includes('SERVICE_DONE')) return 'PERIODIC_20K';
  if (s.includes('OIL') || s.includes('FILTER')) return 'OIL_FILTER';
  if (s.includes('BRAKE') || s.includes('TYRE') || s.includes('TIRE')) return 'BRAKES_TIRES';
  if (s.includes('REPAIR') || s.includes('BATTERY') || s.includes('ACCIDENT') || s.includes('NOISE')) return 'REPAIR';
  return 'OTHER';
}

/**
 * Maps extracted service_type text from Gemini to ServiceIssueType (ReportServiceIssueDialog).
 */
export function mapScannedToServiceIssueType(
  raw: string | null | undefined
): 'SERVICE_DONE' | 'TYRE' | 'BATTERY' | 'NOISE_PROBLEM' | 'ACCIDENT' | null {
  const s = (raw || '').toUpperCase();
  if (!s) return null;
  if (s.includes('TYRE') || s.includes('TIRE') || s.includes('PUNCTURE')) return 'TYRE';
  if (s.includes('BATTERY')) return 'BATTERY';
  if (s.includes('NOISE') || s.includes('SOUND') || s.includes('PROBLEM')) return 'NOISE_PROBLEM';
  if (s.includes('ACCIDENT') || s.includes('DAMAGE') || s.includes('DENT')) return 'ACCIDENT';
  if (s.includes('SERVICE') || s.includes('20K') || s.includes('OIL') || s.includes('PERIODIC')) return 'SERVICE_DONE';
  return null;
}

/**
 * Resizes an image File in the browser to max 1000px wide JPEG (~200 KB).
 * Returns raw base64 string (without data: prefix) and mimeType ('image/jpeg').
 * Never persists the image anywhere.
 */
export async function resizeImageForScan(
  file: File,
  maxWidth = 1000,
  targetBytes = 200 * 1024
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read image'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width || 1000;
    const height = img.naturalHeight || img.height || 1000;
    const scale = width > maxWidth ? maxWidth / width : 1;
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas not supported');
    ctx.drawImage(img, 0, 0, outW, outH);

    // Step down JPEG quality gently until <= ~200 KB (floor at 0.5)
    let quality = 0.8;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let base64 = dataUrl.split(',')[1] || '';

    while (base64.length * 0.75 > targetBytes && quality > 0.5) {
      quality = Math.max(0.5, Number((quality - 0.1).toFixed(2)));
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      base64 = dataUrl.split(',')[1] || '';
    }

    // Clear canvas buffer immediately
    ctx.clearRect(0, 0, outW, outH);
    canvas.width = 0;
    canvas.height = 0;

    return { base64, mimeType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Utility class string for highlighting AI-filled fields for human review.
 */
export const AI_HIGHLIGHT_INPUT_CLASS =
  '!bg-amber-50 !border-amber-400 ring-2 ring-amber-300/60 focus:!border-amber-500';
