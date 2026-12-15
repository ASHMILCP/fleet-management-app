import { VehicleOdometerLog } from '@/types';

export interface PreviousOdometerResult {
  reading: number;
  date: string | null;
  source: 'PREVIOUS_LOG' | 'EXISTING_OPENING' | 'VEHICLE_BASELINE';
}

/**
 * Finds the previous closing odometer reading for a vehicle prior to `targetDate`.
 * Priority:
 * 1. Most recent odometer log strictly before `targetDate` (handles yesterday & rest-day gaps).
 * 2. Preserved `opening_odometer` if editing an existing baseline entry on `targetDate`.
 * 3. Vehicle's `current_odometer` (Admin baseline) when the vehicle has no odometer logs yet.
 */
export function findPreviousVehicleOdometer(params: {
  vehicleId: string;
  targetDate: string;
  logs: VehicleOdometerLog[];
  vehicleCurrentOdometer?: number | null;
}): PreviousOdometerResult | null {
  const { vehicleId, targetDate, logs, vehicleCurrentOdometer } = params;
  if (!vehicleId) return null;

  const vehicleLogs = (logs || []).filter((l) => l && l.vehicle_id === vehicleId);

  const priorLogs = vehicleLogs
    .filter((l) => l.log_date < targetDate)
    .sort((a, b) => (b.log_date > a.log_date ? 1 : b.log_date < a.log_date ? -1 : 0));

  if (priorLogs.length > 0) {
    return {
      reading: Number(priorLogs[0].closing_odometer),
      date: priorLogs[0].log_date,
      source: 'PREVIOUS_LOG',
    };
  }

  const existingTarget = vehicleLogs.find((l) => l.log_date === targetDate);
  if (
    existingTarget &&
    existingTarget.opening_odometer !== null &&
    existingTarget.opening_odometer !== undefined &&
    !isNaN(Number(existingTarget.opening_odometer))
  ) {
    return {
      reading: Number(existingTarget.opening_odometer),
      date: null,
      source: 'EXISTING_OPENING',
    };
  }

  if (
    vehicleLogs.length === 0 &&
    vehicleCurrentOdometer !== null &&
    vehicleCurrentOdometer !== undefined &&
    !isNaN(Number(vehicleCurrentOdometer)) &&
    Number(vehicleCurrentOdometer) > 0
  ) {
    return {
      reading: Number(vehicleCurrentOdometer),
      date: null,
      source: 'VEHICLE_BASELINE',
    };
  }

  return null;
}

export function computeDailyKmFromOdometer(
  closingOdometer: number,
  openingOdometer?: number | null
): number {
  if (openingOdometer === null || openingOdometer === undefined || isNaN(Number(openingOdometer))) {
    return 0;
  }
  const diff = Number(closingOdometer) - Number(openingOdometer);
  return diff > 0 ? parseFloat(diff.toFixed(1)) : 0;
}

/**
 * Recalculates opening_odometer & daily_km chronologically for a single vehicle's logs
 * so backfilling or editing yesterday's reading automatically updates subsequent days.
 */
export function recalculateOdometerChain(vehicleLogs: VehicleOdometerLog[]): {
  updatedLogs: VehicleOdometerLog[];
  changedLogs: VehicleOdometerLog[];
  latestClosingOdometer: number | null;
} {
  const sortedAsc = [...vehicleLogs].sort((a, b) =>
    a.log_date > b.log_date ? 1 : a.log_date < b.log_date ? -1 : 0
  );

  const changedLogs: VehicleOdometerLog[] = [];
  const updatedAsc: VehicleOdometerLog[] = [];

  for (let i = 0; i < sortedAsc.length; i++) {
    const current = sortedAsc[i];
    const closing = parseFloat(Number(current.closing_odometer).toFixed(1));
    const expectedOpening =
      i === 0
        ? current.opening_odometer !== null &&
          current.opening_odometer !== undefined &&
          !isNaN(Number(current.opening_odometer))
          ? parseFloat(Number(current.opening_odometer).toFixed(1))
          : null
        : parseFloat(Number(updatedAsc[i - 1].closing_odometer).toFixed(1));

    const expectedDailyKm = computeDailyKmFromOdometer(closing, expectedOpening);

    const prevOpening =
      current.opening_odometer !== null && current.opening_odometer !== undefined
        ? Number(current.opening_odometer)
        : null;
    const prevDailyKm = Number(current.daily_km || 0);

    const nextLog: VehicleOdometerLog = {
      ...current,
      closing_odometer: closing,
      opening_odometer: expectedOpening,
      daily_km: expectedDailyKm,
    };

    if (prevOpening !== expectedOpening || prevDailyKm !== expectedDailyKm) {
      changedLogs.push(nextLog);
    }

    updatedAsc.push(nextLog);
  }

  const latestClosingOdometer =
    updatedAsc.length > 0 ? Number(updatedAsc[updatedAsc.length - 1].closing_odometer) : null;

  return {
    updatedLogs: updatedAsc.reverse(), // newest date first
    changedLogs,
    latestClosingOdometer,
  };
}

