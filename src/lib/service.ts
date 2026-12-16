import { Vehicle, VehicleServiceStatus } from '@/types';

export const DEFAULT_SERVICE_INTERVAL_KM = 20000;
export const DEFAULT_20K_SERVICE_COST = 5500;
export const SERVICE_DUE_SOON_THRESHOLD_KM = 1000;

/**
 * Computes the next 20k-km periodic service milestone after a completed service.
 * Examples (interval = 20,000 km):
 * - Serviced at 20,590 km -> rounds nearest milestone (20,000) + 20,000 = 40,000 km
 * - Serviced at 19,800 km -> rounds nearest milestone (20,000) + 20,000 = 40,000 km
 * - Serviced at 40,250 km -> rounds nearest milestone (40,000) + 20,000 = 60,000 km
 */
export function computeNextServiceMilestone(
  serviceOdometer: number,
  intervalKm: number = DEFAULT_SERVICE_INTERVAL_KM
): number {
  const safeInterval = intervalKm > 0 ? intervalKm : DEFAULT_SERVICE_INTERVAL_KM;
  const safeOdo = Math.max(0, Number(serviceOdometer) || 0);
  const nearestMilestone = Math.round(safeOdo / safeInterval) * safeInterval;
  const candidate = nearestMilestone + safeInterval;
  return candidate > safeOdo ? candidate : nearestMilestone + safeInterval * 2;
}

export function computeVehicleServiceStatus(vehicle: Vehicle): VehicleServiceStatus {
  const intervalKm =
    vehicle.service_interval_km && vehicle.service_interval_km > 0
      ? Number(vehicle.service_interval_km)
      : DEFAULT_SERVICE_INTERVAL_KM;

  const currentOdometer =
    vehicle.current_odometer !== null && vehicle.current_odometer !== undefined
      ? Number(vehicle.current_odometer)
      : 0;

  // Services fall on fixed marks (every intervalKm: 20k, 40k, 60k...).
  // Prefer the mark after the last service; a stored "next" is only trusted if it is a sane value.
  let nextDueOdometer: number;
  const storedNext = Number(vehicle.next_service_odometer || 0);
  const lastSvc = Number(vehicle.last_service_odometer || 0);
  if (lastSvc > 0) {
    nextDueOdometer = computeNextServiceMilestone(lastSvc, intervalKm);
  } else if (storedNext > 0 && storedNext <= currentOdometer + intervalKm) {
    nextDueOdometer = storedNext;
  } else {
    nextDueOdometer = (Math.floor(currentOdometer / intervalKm) + 1) * intervalKm;
  }

  const lastServiceOdometer =
    vehicle.last_service_odometer !== null && vehicle.last_service_odometer !== undefined
      ? Number(vehicle.last_service_odometer)
      : Math.max(0, nextDueOdometer - intervalKm);

  const kmRemaining = parseFloat((nextDueOdometer - currentOdometer).toFixed(1));
  const cycleSpan = Math.max(1, nextDueOdometer - lastServiceOdometer);
  const cycleCovered = Math.max(0, currentOdometer - lastServiceOdometer);
  const progressPercent = Math.min(100, Math.max(0, Math.round((cycleCovered / cycleSpan) * 100)));

  let status: 'OK' | 'DUE_SOON' | 'OVERDUE' = 'OK';
  if (kmRemaining <= 0) {
    status = 'OVERDUE';
  } else if (kmRemaining <= SERVICE_DUE_SOON_THRESHOLD_KM) {
    status = 'DUE_SOON';
  }

  return {
    intervalKm,
    currentOdometer,
    lastServiceOdometer,
    nextDueOdometer,
    kmRemaining,
    progressPercent,
    status,
  };
}
