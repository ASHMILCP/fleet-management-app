export type OfflineActionKind =
  | 'START_DUTY'
  | 'END_DUTY'
  | 'ADD_TRIP'
  | 'ADD_FUEL'
  | 'UPDATE_FUEL'
  | 'DELETE_FUEL'
  | 'ADD_ODOMETER'
  | 'DELETE_ODOMETER'
  | 'ADD_UBER_EARNING'
  | 'UPDATE_UBER_EARNING'
  | 'DELETE_UBER_EARNING'
  | 'ADD_EXPENSE'
  | 'UPDATE_EXPENSE'
  | 'DELETE_EXPENSE'
  | 'ADD_SERVICE_ISSUE';

export interface OfflineQueueItem {
  id: string;
  kind: OfflineActionKind;
  localEntityId: string;
  driverId: string;
  createdAt: string; // UTC ISO
  payload: Record<string, any>;
  lastError?: string;
}

export const OFFLINE_QUEUE_KEY = 'fleet_offline_queue_v1';

function emitQueueChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fleet-offline-queue-changed'));
  }
}

export function getOfflineQueue(): OfflineQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function setOfflineQueue(items: OfflineQueueItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
    emitQueueChange();
  } catch (err) {
    console.warn('Could not persist offline queue:', err);
  }
}

export function enqueueOfflineAction(item: Omit<OfflineQueueItem, 'createdAt'>): OfflineQueueItem {
  const existing = getOfflineQueue();
  const filtered = existing.filter((i) => !(i.kind === item.kind && i.localEntityId === item.localEntityId));
  const nextItem: OfflineQueueItem = {
    ...item,
    createdAt: new Date().toISOString(),
  };
  filtered.push(nextItem);
  setOfflineQueue(filtered);
  return nextItem;
}

export function removeOfflineAction(id: string): void {
  const remaining = getOfflineQueue().filter((i) => i.id !== id);
  setOfflineQueue(remaining);
}

export function updateOfflineActionError(id: string, errorMsg: string): void {
  const items = getOfflineQueue().map((i) => (i.id === id ? { ...i, lastError: errorMsg } : i));
  setOfflineQueue(items);
}

export function isDeviceOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}
