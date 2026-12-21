'use client';

import {
  Profile,
  Vehicle,
  Company,
  DutySession,
  DutyType,
  EntrySource,
  Trip,
  TripType,
  FuelLog,
  UberEarning,
  UberEntryType,
  VehicleOdometerLog,
  OdometerLogSource,
  VehicleServiceLog,
  ServiceLogType,
  DriverExpense,
  ExpenseType,
  ExpenseStatus,
  ServiceIssueReport,
  ServiceIssueType,
  ServiceIssueStatus,
  EditHistoryEntry,
  DriverTodaySummary,
  AdminSummaryMetrics,
  DetailedReportItem,
  DutySessionReportItem,
  LoginAuditItem,
  ReportFilterCriteria,
  NavyContractSettings,
} from '@/types';
import {
  INITIAL_DRIVERS,
  INITIAL_VEHICLES,
  INITIAL_COMPANIES,
  INITIAL_DUTY_SESSIONS,
  INITIAL_TRIPS,
  INITIAL_FUEL_LOGS,
  INITIAL_UBER_EARNINGS,
  INITIAL_ADMIN,
} from './mockData';
import {
  getTodayDateIST,
  getYesterdayDateIST,
  getDateISTFromTimestamp,
  formatDurationMinutes,
  getCurrentTime24IST,
  getCurrentTimeIST,
  calculateWorkingHours,
  formatTimeIST,
  formatTripTime,
} from './timezone';
import {
  findPreviousVehicleOdometer,
  computeDailyKmFromOdometer,
  recalculateOdometerChain,
  PreviousOdometerResult,
} from './odometer';
import {
  computeNextServiceMilestone,
  DEFAULT_SERVICE_INTERVAL_KM,
  DEFAULT_20K_SERVICE_COST,
} from './service';
import { createClient, isLiveSupabaseConfigured } from './supabase/client';
import {
  enqueueOfflineAction,
  getOfflineQueue,
  removeOfflineAction,
  updateOfflineActionError,
  isDeviceOnline,
} from './offlineQueue';

export const DEFAULT_NAVY_CONTRACT_SETTINGS: NavyContractSettings = {
  baseHours: 10,
  baseRevenue: 1800,
  extraHourRate: 200,
  overtimeMode: 'PRO_RATA',
};

export function calculateNavyContractRevenue(
  totalMinutes: number,
  settings: NavyContractSettings = DEFAULT_NAVY_CONTRACT_SETTINGS
): {
  baseRevenue: number;
  extraMinutes: number;
  extraHoursText: string;
  extraRevenue: number;
  totalRevenue: number;
} {
  const safeBaseHours = Number(settings.baseHours) > 0 ? Number(settings.baseHours) : 10;
  const safeBaseRevenue = Number(settings.baseRevenue) >= 0 ? Number(settings.baseRevenue) : 1800;
  const safeExtraRate = Number(settings.extraHourRate) >= 0 ? Number(settings.extraHourRate) : 200;
  const baseMinutes = Math.round(safeBaseHours * 60);
  const safeTotalMins = Math.max(0, Math.floor(totalMinutes || 0));
  const extraMinutes = Math.max(0, safeTotalMins - baseMinutes);

  let extraHoursDecimal = extraMinutes / 60;
  if (settings.overtimeMode === 'HALF_HOUR') {
    extraHoursDecimal = Math.ceil(extraMinutes / 30) * 0.5;
  } else if (settings.overtimeMode === 'FULL_HOUR') {
    extraHoursDecimal = Math.ceil(extraMinutes / 60);
  }

  const extraRevenue = parseFloat((extraHoursDecimal * safeExtraRate).toFixed(2));
  const totalRevenue = parseFloat((safeBaseRevenue + extraRevenue).toFixed(2));

  return {
    baseRevenue: parseFloat(safeBaseRevenue.toFixed(2)),
    extraMinutes,
    extraHoursText: formatDurationMinutes(extraMinutes),
    extraRevenue,
    totalRevenue,
  };
}

const STORAGE_KEYS = {
  DRIVERS: 'fleet_drivers_v1',
  VEHICLES: 'fleet_vehicles_v1',
  COMPANIES: 'fleet_companies_v1',
  DUTY_SESSIONS: 'fleet_duty_sessions_v1',
  TRIPS: 'fleet_trips_v1',
  FUEL_LOGS: 'fleet_fuel_logs_v1',
  UBER_EARNINGS: 'fleet_uber_earnings_v1',
  ODOMETER_LOGS: 'fleet_odometer_logs_v1',
  SERVICE_LOGS: 'fleet_vehicle_service_logs_v1',
  DRIVER_EXPENSES: 'fleet_driver_expenses_v1',
  SERVICE_ISSUES: 'fleet_service_issues_v1',
  CURRENT_USER: 'fleet_current_user_v1',
  INITIALIZED: 'fleet_initialized_v1',
  DELETED_DRIVERS: 'fleet_deleted_drivers_v1',
  DELETED_ENTITY_IDS: 'fleet_deleted_entity_ids_v1',
  ADMIN_PROFILE: 'fleet_admin_profile_v1',
  LOGIN_AUDITS: 'fleet_login_audits_v1',
  NAVY_CONTRACT_SETTINGS: 'fleet_navy_contract_settings_v1',
};

const MIGRATION_KEYS = {
  UBER_AND_LOGIN: 'fleet_migrated_uber_login_v1',
  UBER_EARNINGS: 'fleet_migrated_uber_earnings_v1',
  LOGIN_AUDITS: 'fleet_migrated_login_audits_v1',
};

export const DRIVER_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

function triggerLedgerSync(payload: {
  source_table: 'fuel_expenses' | 'uber_earnings' | 'navy_duty_day' | 'vehicle_service_logs' | 'driver_expenses';
  source_id?: string;
  driver_id?: string;
  day_ist?: string;
  start_time?: string;
}) {
  if (typeof window === 'undefined' || !isDeviceOnline()) return;
  fetch('/api/accounts/ledger-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => null);
}

export function isWithin24Hours(createdAt?: string | null): boolean {
  if (!createdAt) return false;
  const ts = new Date(createdAt).getTime();
  if (isNaN(ts)) return false;
  return Date.now() - ts < DRIVER_EDIT_WINDOW_MS;
}

export function canDriverModifyEntry(
  createdAt?: string | null,
  ownerDriverId?: string | null,
  currentDriverId?: string | null
): boolean {
  if (!ownerDriverId || !currentDriverId || ownerDriverId !== currentDriverId) return false;
  return isWithin24Hours(createdAt);
}

export function appendEditHistory(
  existing: EditHistoryEntry[] | undefined,
  entry: Omit<EditHistoryEntry, 'edited_at'>
): EditHistoryEntry[] {
  const base = Array.isArray(existing) ? existing : [];
  return [
    ...base,
    {
      edited_at: new Date().toISOString(),
      ...entry,
    },
  ];
}

export function isDailyTotalKmNote(notes?: string | null): boolean {
  return Boolean(notes && String(notes).toLowerCase().includes('daily total km run'));
}

export function resolveEffectiveDailyKm(t: any): number {
  if (!t) return 0;
  const entered = Number(t.entered_km || t.one_side_km || 0);
  if (isDailyTotalKmNote(t.notes) && Number(t.km_multiplier) === 2 && entered > 0) {
    return entered;
  }
  return Number(t.total_km || t.entered_km || t.one_side_km || 0);
}

/**
 * Merges a driver's daily Uber rows (Uber Daily KM, Uber Earnings, Uber Rent,
 * and fuel on that day) into ONE combined daily summary row per driver/vehicle/date.
 */
export function groupDailyUberReportItems(items: DetailedReportItem[]): DetailedReportItem[] {
  const isUberItem = (item: DetailedReportItem) =>
    item.duty_type === 'UBER' ||
    item.company_name === 'Uber Platform' ||
    item.company_name === 'Uber Rent' ||
    item.company_name === 'Uber Daily KM' ||
    item.company_name === 'Uber' ||
    Boolean(item.uber_category);

  const nonUber: DetailedReportItem[] = [];
  const uberItems: DetailedReportItem[] = [];
  for (const item of items) {
    if (isUberItem(item)) {
      uberItems.push(item);
    } else {
      nonUber.push(item);
    }
  }

  // Track how many distinct vehicles each (driver, date) has in Uber items
  const vehiclesByDriverDate = new Map<string, Set<string>>();
  for (const u of uberItems) {
    const ddKey = `${u.driver_id || u.driver_name}_${u.trip_date}`;
    const vKey = u.vehicle_id || u.vehicle_reg || '';
    if (!vehiclesByDriverDate.has(ddKey)) {
      vehiclesByDriverDate.set(ddKey, new Set());
    }
    if (vKey) {
      vehiclesByDriverDate.get(ddKey)!.add(vKey);
    }
  }

  const groupedMap = new Map<string, DetailedReportItem[]>();
  for (const u of uberItems) {
    const ddKey = `${u.driver_id || u.driver_name}_${u.trip_date}`;
    const distinctVehicles = vehiclesByDriverDate.get(ddKey);
    const splitByVehicle = distinctVehicles && distinctVehicles.size > 1;
    const vSuffix = splitByVehicle ? `_${u.vehicle_id || u.vehicle_reg || 'unassigned'}` : '';
    const gKey = `${ddKey}${vSuffix}`;
    const bucket = groupedMap.get(gKey) || [];
    bucket.push(u);
    groupedMap.set(gKey, bucket);
  }

  const mergedUber: DetailedReportItem[] = [];
  for (const [gKey, bucket] of groupedMap.entries()) {
    if (bucket.length === 1) {
      mergedUber.push(bucket[0]);
      continue;
    }

    const first = bucket[0];
    const vehicleReg = bucket.find((b) => b.vehicle_reg)?.vehicle_reg;
    const vehicleId = bucket.find((b) => b.vehicle_id)?.vehicle_id;
    const totalKm = parseFloat(bucket.reduce((s, b) => s + Number(b.total_km || 0), 0).toFixed(2));
    const earnings = parseFloat(
      bucket
        .reduce(
          (s, b) =>
            s + (b.company_name === 'Uber Rent' || b.uber_category === 'UBER_RENT' ? 0 : Number(b.earnings || 0)),
          0
        )
        .toFixed(2)
    );
    const fuelAmount = parseFloat(bucket.reduce((s, b) => s + Number(b.fuel_amount || 0), 0).toFixed(2));
    const rentAmount = parseFloat(
      bucket
        .reduce(
          (s, b) =>
            s +
            Number(
              b.uber_rent_amount ??
                (b.company_name === 'Uber Rent' || b.uber_category === 'UBER_RENT'
                  ? b.net_profit !== undefined && b.net_profit < 0
                    ? Math.abs(b.net_profit)
                    : b.earnings || 0
                  : 0)
            ),
          0
        )
        .toFixed(2)
    );
    const netProfit = parseFloat((earnings - fuelAmount - rentAmount).toFixed(2));
    const fuelCostPerKm = totalKm > 0 && fuelAmount > 0 ? parseFloat((fuelAmount / totalKm).toFixed(2)) : 0;

    const noteParts = Array.from(
      new Set(
        bucket
          .map((b) => (b.notes || '').trim())
          .filter((n) => n && n !== 'Uber Platform Earnings' && n !== 'Uber Vehicle Rent')
      )
    );

    const latestCreatedAt = bucket.reduce(
      (latest, b) => (b.created_at > latest ? b.created_at : latest),
      first.created_at
    );

    mergedUber.push({
      id: `uber-day-${gKey}`,
      driver_id: first.driver_id,
      company_id: first.company_id,
      vehicle_id: vehicleId,
      trip_date: first.trip_date,
      driver_name: first.driver_name,
      driver_phone: first.driver_phone,
      vehicle_reg: vehicleReg,
      company_name: 'Uber',
      duty_type: 'UBER',
      trip_type: 'TWO_SIDE',
      one_side_km: totalKm,
      multiplier: 1,
      total_km: totalKm,
      billing_rate_per_km: 0,
      earnings,
      uber_rent_amount: rentAmount,
      fuel_amount: fuelAmount,
      fuel_cost_per_km: fuelCostPerKm,
      net_profit: netProfit,
      created_at: latestCreatedAt,
      notes: noteParts.join(' | ') || undefined,
      is_regularised: bucket.some((b) => Boolean(b.is_regularised)),
      child_items: bucket,
    });
  }

  return [...nonUber, ...mergedUber].sort((a, b) => {
    if (a.trip_date !== b.trip_date) {
      return b.trip_date > a.trip_date ? 1 : -1;
    }
    return b.created_at.localeCompare(a.created_at);
  });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCHEMA_VERSION_KEY = 'fleet_schema_version_v2';
const CURRENT_SCHEMA_VERSION = '2026-10-16-v2';

// Auto-purge stale client caches on boot
if (typeof window !== 'undefined') {
  try {
    const savedVersion = localStorage.getItem(SCHEMA_VERSION_KEY);
    if (savedVersion !== CURRENT_SCHEMA_VERSION) {
      localStorage.removeItem(STORAGE_KEYS.TRIPS);
      localStorage.removeItem(STORAGE_KEYS.UBER_EARNINGS);
      localStorage.removeItem(STORAGE_KEYS.FUEL_LOGS);
      localStorage.removeItem(STORAGE_KEYS.INITIALIZED);
      localStorage.setItem(SCHEMA_VERSION_KEY, CURRENT_SCHEMA_VERSION);
    }
  } catch (err) {
    console.warn('Storage schema reset error:', err);
  }
}

export function getDeletedEntityIds(): Set<string> {
  const list = getItem<string[]>(STORAGE_KEYS.DELETED_ENTITY_IDS, []);
  return new Set(list);
}

export function markEntityDeleted(id: string): void {
  if (!id) return;
  const cleanId = id.startsWith('uber-')
    ? id.replace('uber-', '')
    : (id.startsWith('fuel-') ? id.replace('fuel-', '') : id);
  const current = getItem<string[]>(STORAGE_KEYS.DELETED_ENTITY_IDS, []);
  let changed = false;
  if (!current.includes(cleanId)) {
    current.push(cleanId);
    changed = true;
  }
  if (!current.includes(id)) {
    current.push(id);
    changed = true;
  }
  if (changed) {
    setItem(STORAGE_KEYS.DELETED_ENTITY_IDS, current.slice(-500));
  }
}

// Safe LocalStorage helpers
function getItem<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const isInitialized = localStorage.getItem(STORAGE_KEYS.INITIALIZED);
    const data = localStorage.getItem(key);
    if (data !== null) {
      const parsed = JSON.parse(data);
      if (Array.isArray(fallback) && !Array.isArray(parsed)) {
        return fallback;
      }
      return parsed;
    }
    return isInitialized === 'true' && Array.isArray(fallback) ? ([] as unknown as T) : fallback;
  } catch {
    return fallback;
  }
}

function setItem<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`Error saving to localStorage ${key}:`, err);
  }
}

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function parseUberTrip(trip: any): UberEarning | null {
  if (!trip) return null;
  const rawNotes = trip.notes ? String(trip.notes) : '';
  const isUberNote = rawNotes.includes('[UBER_EARNINGS:');
  const compName = (trip.company?.company_name || trip.company?.name || '').toLowerCase();
  const isUberComp = compName.includes('uber') || trip.company_id === '9047dffb-994d-459f-a221-334cb5296a38';

  if (!isUberNote && !isUberComp) return null;
  // Daily Total KM Run entries are odometer distance logs, NOT monetary Uber earnings
  if (!isUberNote && rawNotes.toLowerCase().includes('daily total km run')) return null;

  let amount = 0;
  let cash_collected = 0;
  let no_trips_today = false;
  let rides_count: number | null = null;
  let cleanNotes = rawNotes;
  let category: UberEntryType = 'UBER_EARNINGS';

  if (isUberNote) {
    const match = rawNotes.match(/\[UBER_EARNINGS:(\{.*?\})\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[1]);
        amount = Number(parsed.amount || 0);
        cash_collected = Number(parsed.cash_collected || 0);
        no_trips_today = Boolean(parsed.no_trips_today);
        rides_count = parsed.rides !== undefined ? parsed.rides : null;
        cleanNotes = parsed.notes || '';
        if (parsed.category === 'CASH_COLLECTED') {
          return null;
        }
        if (parsed.category === 'UBER_RENT' || parsed.category === 'UBER_EARNINGS') {
          category = parsed.category;
        } else if (cleanNotes.toLowerCase().includes('rent') || rawNotes.toLowerCase().includes('rent')) {
          category = 'UBER_RENT';
        }
      } catch {
        // fallback
      }
    }
  } else if (rawNotes.toLowerCase().includes('rent')) {
    category = 'UBER_RENT';
  }

  if (amount <= 0 && !no_trips_today) {
    amount = Number(trip.earnings || trip.total_km || trip.entered_km || 0);
  }

  return {
    id: trip.id,
    driver_id: trip.driver_id,
    vehicle_id: trip.vehicle_id,
    duty_session_id: trip.duty_session_id,
    amount: amount,
    cash_collected,
    no_trips_today,
    rides_count: no_trips_today
      ? 0
      : rides_count !== null
      ? rides_count
      : Number(trip.entered_km) > 0
      ? Number(trip.entered_km)
      : null,
    category,
    earnings_date: trip.trip_date || (trip.created_at ? trip.created_at.split('T')[0] : getTodayDateIST()),
    notes: cleanNotes || undefined,
    edit_history: Array.isArray(trip.edit_history) ? trip.edit_history : undefined,
    created_at: trip.created_at || new Date().toISOString(),
  };
}

export class FleetStore {
  // Current User Session
  static getCurrentUser(): Profile | null {
    if (typeof window === 'undefined') return null;
    const stored = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
    if (!stored) return null;
    try {
      return JSON.parse(stored) as Profile;
    } catch {
      return null;
    }
  }

  static setCurrentUser(profile: Profile): void {
    const safeProfile: Profile = {
      id: profile.id,
      role: profile.role,
      full_name: profile.full_name,
      username: profile.username,
      phone: profile.phone,
      license_number: profile.license_number,
      assigned_vehicle_id: profile.assigned_vehicle_id,
      is_active: profile.is_active,
      created_at: profile.created_at,
      updated_at: profile.updated_at,
    };
    setItem(STORAGE_KEYS.CURRENT_USER, safeProfile);
  }

  static logout(): void {
    if (typeof window !== 'undefined') {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('fleet_')) {
            keysToRemove.push(key);
          }
        }
        Object.values(STORAGE_KEYS).forEach((k) => {
          if (!keysToRemove.includes(k)) keysToRemove.push(k);
        });
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch {
        Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
        localStorage.removeItem(SCHEMA_VERSION_KEY);
      }
      const pastDate = 'Thu, 01 Jan 1970 00:00:00 GMT';
      const cookieNames = ['fleet_demo_role', 'sb-access-token', 'sb-refresh-token'];
      try {
        document.cookie.split(';').forEach((c) => {
          const name = c.split('=')[0]?.trim();
          if (name && (name.startsWith('sb-') || name.startsWith('fleet_'))) {
            cookieNames.push(name);
          }
        });
      } catch {
        // ignore cookie parse error
      }
      Array.from(new Set(cookieNames)).forEach((name) => {
        document.cookie = `${name}=; path=/; expires=${pastDate}; max-age=0`;
        document.cookie = `${name}=; path=/driver; expires=${pastDate}; max-age=0`;
        document.cookie = `${name}=; path=/admin; expires=${pastDate}; max-age=0`;
      });
      if (isLiveSupabaseConfigured()) {
        createClient()
          .auth.signOut()
          .catch(() => null);
      }
    }
  }

  // Admin Profile Management
  static getAdminProfile(): Profile {
    return getItem<Profile>(STORAGE_KEYS.ADMIN_PROFILE, INITIAL_ADMIN);
  }

  static updateAdminProfile(updates: Partial<Profile>): Profile {
    const current = this.getAdminProfile();
    const updated: Profile = {
      ...current,
      ...updates,
      id: current.id || INITIAL_ADMIN.id,
      role: 'ADMIN',
      is_active: true,
    };
    setItem(STORAGE_KEYS.ADMIN_PROFILE, updated);

    // If currently logged in as Admin, update current user
    const currentUser = this.getCurrentUser();
    if (currentUser && currentUser.role === 'ADMIN') {
      this.setCurrentUser(updated);
    }

    // Sync to Supabase cloud if configured
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      supabase
        .from('profiles')
        .upsert({
          id: updated.id,
          role: 'ADMIN',
          username: updated.username,
          name: updated.full_name,
          full_name: updated.full_name,
          phone: updated.phone || '9999999999',
          status: 'ACTIVE',
        })
        .then(({ error }) => {
          if (error) console.error('Supabase admin profile update error:', error);
        });
    }

    return updated;
  }

  static clearAllDemoData(): void {
    if (typeof window === 'undefined') return;
    setItem(STORAGE_KEYS.INITIALIZED, 'true');
    setItem(STORAGE_KEYS.DRIVERS, []);
    setItem(STORAGE_KEYS.VEHICLES, []);
    setItem(STORAGE_KEYS.COMPANIES, []);
    setItem(STORAGE_KEYS.DUTY_SESSIONS, []);
    setItem(STORAGE_KEYS.TRIPS, []);
    setItem(STORAGE_KEYS.FUEL_LOGS, []);
    setItem(STORAGE_KEYS.UBER_EARNINGS, []);
    setItem(STORAGE_KEYS.ODOMETER_LOGS, []);
    setItem(STORAGE_KEYS.SERVICE_LOGS, []);

    const current = this.getCurrentUser();
    if (current && current.role === 'DRIVER') {
      this.logout();
    }

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      Promise.all([
        supabase.from('trips').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        supabase.from('fuel_expenses').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        supabase.from('uber_earnings').delete().neq('id', '00000000-0000-0000-0000-000000000000').then(r => r, () => null),
        supabase.from('vehicle_odometer_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000').then(r => r, () => null),
        supabase.from('vehicle_service_logs').delete().neq('id', '00000000-0000-0000-0000-000000000000').then(r => r, () => null),
        supabase.from('duty_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        supabase.from('profiles').delete().neq('role', 'ADMIN'),
        supabase.from('vehicles').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        supabase.from('companies').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
      ]).catch((err) => console.error('Error clearing Supabase demo tables:', err));
    }
  }

  static importFleetData(data: {
    drivers?: Profile[];
    vehicles?: Vehicle[];
    companies?: Company[];
    duty_sessions?: DutySession[];
    trips?: Trip[];
    fuel_logs?: FuelLog[];
    uber_earnings?: UberEarning[];
  }): void {
    if (typeof window === 'undefined') return;
    if (data.drivers && Array.isArray(data.drivers)) setItem(STORAGE_KEYS.DRIVERS, data.drivers);
    if (data.vehicles && Array.isArray(data.vehicles)) setItem(STORAGE_KEYS.VEHICLES, data.vehicles);
    if (data.companies && Array.isArray(data.companies)) setItem(STORAGE_KEYS.COMPANIES, data.companies);
    if (data.duty_sessions && Array.isArray(data.duty_sessions)) setItem(STORAGE_KEYS.DUTY_SESSIONS, data.duty_sessions);
    if (data.trips && Array.isArray(data.trips)) setItem(STORAGE_KEYS.TRIPS, data.trips);
    if (data.fuel_logs && Array.isArray(data.fuel_logs)) setItem(STORAGE_KEYS.FUEL_LOGS, data.fuel_logs);
    if (data.uber_earnings && Array.isArray(data.uber_earnings)) setItem(STORAGE_KEYS.UBER_EARNINGS, data.uber_earnings);
    setItem(STORAGE_KEYS.INITIALIZED, 'true');
  }

  static async migrateLocalUberAndLoginAuditsOnceAsync(): Promise<void> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured()) return;
    try {
      if (localStorage.getItem(MIGRATION_KEYS.UBER_AND_LOGIN) === 'true') return;

      const supabase = createClient();
      const deletedIds = getDeletedEntityIds();

      // 1. Migrate fleet_uber_earnings_v1 -> public.uber_earnings once
      let uberDone = localStorage.getItem(MIGRATION_KEYS.UBER_EARNINGS) === 'true';
      if (!uberDone) {
        const probeUber = await supabase.from('uber_earnings').select('id').limit(1);
        if (!probeUber.error) {
          const rawUber = localStorage.getItem(STORAGE_KEYS.UBER_EARNINGS);
          let localUber: UberEarning[] = [];
          if (rawUber) {
            try {
              const parsed = JSON.parse(rawUber);
              if (Array.isArray(parsed)) localUber = parsed;
            } catch {
              localUber = [];
            }
          }
          const rowsToMigrate = localUber
            .filter((u) => u && u.id && UUID_REGEX.test(u.id) && !deletedIds.has(u.id))
            .map((u) => ({
              id: u.id,
              driver_id: u.driver_id,
              vehicle_id: u.vehicle_id || null,
              duty_session_id: u.duty_session_id || null,
              amount: Number(u.amount || 0),
              rides_count: u.rides_count || null,
              category: u.category || (u.notes && String(u.notes).toLowerCase().includes('rent') ? 'UBER_RENT' : 'UBER_EARNINGS'),
              earnings_date: u.earnings_date || getTodayDateIST(),
              notes: u.notes || null,
              created_at: u.created_at || new Date().toISOString(),
            }));

          if (rowsToMigrate.length === 0) {
            uberDone = true;
            localStorage.setItem(MIGRATION_KEYS.UBER_EARNINGS, 'true');
          } else {
            const { error: upsertErr } = await supabase
              .from('uber_earnings')
              .upsert(rowsToMigrate, { onConflict: 'id' });
            if (!upsertErr) {
              uberDone = true;
              localStorage.setItem(MIGRATION_KEYS.UBER_EARNINGS, 'true');
            } else {
              console.warn('uber_earnings localStorage migration warning:', upsertErr.message);
            }
          }
        }
      }

      // 2. Migrate fleet_login_audits_v1 -> public.login_audits once
      let loginDone = localStorage.getItem(MIGRATION_KEYS.LOGIN_AUDITS) === 'true';
      if (!loginDone) {
        const probeLogin = await supabase.from('login_audits').select('id').limit(1);
        if (!probeLogin.error) {
          const rawAudits = localStorage.getItem(STORAGE_KEYS.LOGIN_AUDITS);
          let localAudits: LoginAuditItem[] = [];
          if (rawAudits) {
            try {
              const parsed = JSON.parse(rawAudits);
              if (Array.isArray(parsed)) localAudits = parsed;
            } catch {
              localAudits = [];
            }
          }
          const rowsToMigrate = localAudits
            .filter((a) => a && a.id && UUID_REGEX.test(a.id))
            .map((a) => ({
              id: a.id,
              user_id: a.user_id && UUID_REGEX.test(a.user_id) ? a.user_id : null,
              username: a.username || 'user',
              full_name: a.full_name || 'User',
              role: a.role || 'DRIVER',
              login_time: a.login_time || new Date().toISOString(),
              device_info: a.device_info || 'Web Browser',
              status: a.status || 'SUCCESS',
              phone: a.phone || null,
              ip_address: a.ip_address || 'Direct Session',
            }));

          if (rowsToMigrate.length === 0) {
            loginDone = true;
            localStorage.setItem(MIGRATION_KEYS.LOGIN_AUDITS, 'true');
          } else {
            const { error: upsertErr } = await supabase
              .from('login_audits')
              .upsert(rowsToMigrate, { onConflict: 'id' });
            if (!upsertErr) {
              loginDone = true;
              localStorage.setItem(MIGRATION_KEYS.LOGIN_AUDITS, 'true');
            } else {
              console.warn('login_audits localStorage migration warning:', upsertErr.message);
            }
          }
        }
      }

      if (uberDone && loginDone) {
        localStorage.setItem(MIGRATION_KEYS.UBER_AND_LOGIN, 'true');
      }
    } catch (err) {
      console.warn('Local migration check error:', err);
    }
  }

  // ---- Sync throttle: one shared sync at a time, reuse a fresh one for a short while ----
  private static syncInFlight: Promise<void> | null = null;
  private static offlineSyncInFlight: Promise<{ synced: number; remaining: number }> | null = null;
  private static lastSyncAt = 0;
  private static readonly SYNC_FRESH_MS = 20000;

  /** Call after any change so the next sync fetches fresh data. */
  static markDataChanged(): void {
    FleetStore.lastSyncAt = 0;
  }

  static async syncWithSupabase(options?: { force?: boolean }): Promise<void> {
    if (FleetStore.syncInFlight) return FleetStore.syncInFlight;
    if (!options?.force && Date.now() - FleetStore.lastSyncAt < FleetStore.SYNC_FRESH_MS) return;
    FleetStore.syncInFlight = FleetStore.syncWithSupabaseNow()
      .then((didRunOnline) => {
        if (didRunOnline) {
          FleetStore.lastSyncAt = Date.now();
        }
      })
      .finally(() => {
        FleetStore.syncInFlight = null;
      });
    return FleetStore.syncInFlight;
  }

  private static async syncWithSupabaseNow(): Promise<boolean> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured()) return false;
    if (!isDeviceOnline()) return false;
    try {
      await this.syncOfflineQueueAsync();
      await this.migrateLocalUberAndLoginAuditsOnceAsync();
      const supabase = createClient();
      const [vRes, cRes, pRes, dRes, tRes, fRes, drvRes, uRes, odoRes, svcRes, expRes, issRes] = await Promise.all([
        supabase.from('vehicles').select('*'),
        supabase.from('companies').select('*'),
        supabase.from('profiles').select('*'),
        supabase.from('duty_sessions').select('*'),
        supabase.from('trips').select('*'),
        supabase.from('fuel_expenses').select('*'),
        supabase.from('drivers').select('*'),
        supabase.from('uber_earnings').select('*').then((r) => r, () => ({ data: [] })),
        supabase.from('vehicle_odometer_logs').select('*').order('log_date', { ascending: false }).then((r) => r, () => ({ data: null })),
        supabase.from('vehicle_service_logs').select('*').order('service_date', { ascending: false }).then((r) => r, () => ({ data: null })),
        supabase.from('driver_expenses').select('*').order('expense_date', { ascending: false }).then((r) => r, () => ({ data: null })),
        supabase.from('service_issues').select('*').order('report_date', { ascending: false }).then((r) => r, () => ({ data: null })),
      ]);

      // 1. VEHICLES SYNC
      if (Array.isArray(vRes.data)) {
        const localVehiclesMap = new Map(this.getVehicles().map((v) => [v.id, v]));
        const seenRegs = new Set<string>();
        const seenIds = new Set<string>();
        const cloudVehicles: Vehicle[] = [];

        for (const row of vRes.data) {
          if (!row || !row.id || !row.registration_number) continue;
          const cleanReg = row.registration_number.toUpperCase().replace(/\s+/g, '');
          if (!seenIds.has(row.id) && !seenRegs.has(cleanReg)) {
            seenIds.add(row.id);
            seenRegs.add(cleanReg);
            const localV = localVehiclesMap.get(row.id);
            const curOdo =
              row.current_odometer !== null && row.current_odometer !== undefined && !isNaN(Number(row.current_odometer))
                ? Number(row.current_odometer)
                : localV?.current_odometer ?? null;
            const isKL84Initial20kDone =
              cleanReg === 'KL84F7331' &&
              row.next_service_odometer == null &&
              localV?.next_service_odometer == null &&
              (curOdo ?? 0) >= 20000;

            cloudVehicles.push({
              id: row.id,
              registration_number: row.registration_number.toUpperCase().trim(),
              model: row.model || '',
              fuel_type: row.fuel_type || 'CNG',
              is_active: row.status ? row.status === 'ACTIVE' : (row.is_active !== undefined ? row.is_active : true),
              current_odometer: curOdo,
              service_interval_km:
                row.service_interval_km !== null && row.service_interval_km !== undefined
                  ? Number(row.service_interval_km)
                  : localV?.service_interval_km ?? DEFAULT_SERVICE_INTERVAL_KM,
              last_service_odometer:
                row.last_service_odometer !== null && row.last_service_odometer !== undefined
                  ? Number(row.last_service_odometer)
                  : isKL84Initial20kDone
                  ? Number(curOdo || 20590)
                  : localV?.last_service_odometer ?? null,
              next_service_odometer:
                row.next_service_odometer !== null && row.next_service_odometer !== undefined
                  ? Number(row.next_service_odometer)
                  : isKL84Initial20kDone
                  ? 40000
                  : localV?.next_service_odometer ?? null,
              last_service_date: row.last_service_date || localV?.last_service_date || null,
              created_at: row.created_at || new Date().toISOString(),
            });
          }
        }
        // Supabase is the single source of truth for vehicles. Never auto-upload local duplicates!
        setItem(STORAGE_KEYS.VEHICLES, cloudVehicles);
      }

      // 2. COMPANIES SYNC
      if (Array.isArray(cRes.data)) {
        const seenNames = new Set<string>();
        const seenIds = new Set<string>();
        const cloudCompanies: Company[] = [];

        for (const row of cRes.data) {
          if (!row || !row.id) continue;
          const rawName = row.company_name || row.name || '';
          if (!rawName.trim()) continue;
          const cleanName = rawName.trim().toLowerCase();
          if (!seenIds.has(row.id) && !seenNames.has(cleanName)) {
            seenIds.add(row.id);
            seenNames.add(cleanName);
            let rate = 0;
            if (row.notes && !isNaN(parseFloat(row.notes))) {
              rate = parseFloat(row.notes);
            } else if (row.billing_rate_per_km !== undefined) {
              rate = Number(row.billing_rate_per_km) || 0;
            }
            cloudCompanies.push({
              id: row.id,
              name: rawName.trim(),
              contact_person: row.contact_person || '',
              phone: row.phone || '',
              email: row.email || '',
              billing_rate_per_km: rate,
              is_active: row.status ? row.status === 'ACTIVE' : (row.is_active !== undefined ? row.is_active : true),
              created_at: row.created_at || new Date().toISOString(),
            });
          }
        }
        // Supabase is the single source of truth for companies. Never auto-upload local duplicates!
        setItem(STORAGE_KEYS.COMPANIES, cloudCompanies);
      }

      // 3. PROFILES / DRIVERS SYNC
      const localDrivers = this.getDrivers();
      
      // Build a map of driver ID/user_id to vehicle_id from Supabase drivers table
      const driverVehicleMap = new Map<string, string | null>();
      if (Array.isArray(drvRes.data)) {
        for (const drv of drvRes.data) {
          if (drv.id) driverVehicleMap.set(drv.id, drv.vehicle_id || null);
          if (drv.user_id) driverVehicleMap.set(drv.user_id, drv.vehicle_id || null);
        }
      }

      if (Array.isArray(pRes.data)) {
        // Sync cloud admin if present
        const adminRow = pRes.data.find((row: any) => row.role === 'ADMIN' || row.id === INITIAL_ADMIN.id);
        if (adminRow) {
          const currentAdmin = this.getAdminProfile();
          const syncedAdmin: Profile = {
            id: adminRow.id || currentAdmin.id,
            role: 'ADMIN',
            full_name: adminRow.full_name || adminRow.name || currentAdmin.full_name,
            phone: adminRow.phone || currentAdmin.phone || '9999999999',
            username: adminRow.username || currentAdmin.username || 'admin',
            is_active: true,
            created_at: adminRow.created_at || currentAdmin.created_at,
          };
          setItem(STORAGE_KEYS.ADMIN_PROFILE, syncedAdmin);
        }

        const seenUsernames = new Set<string>();
        const seenIds = new Set<string>();
        const cloudProfiles: Profile[] = [];

        for (const row of pRes.data) {
          if (!row || !row.id) continue;
          if (row.role && row.role !== 'DRIVER') continue;
          const rawUser = row.username ? row.username.trim().toLowerCase() : row.id;
          if (!seenIds.has(row.id) && !seenUsernames.has(rawUser)) {
            seenIds.add(row.id);
            seenUsernames.add(rawUser);
            const existingLocal = localDrivers.find((d) => d.id === row.id || (row.username && d.username === row.username));
            
            // Resolve assigned vehicle:
            // 1. Check Supabase drivers table mapping by id or user_id
            // 2. Check row.assigned_vehicle_id or row.vehicle_id
            // 3. Fallback to existing local driver assignment
            let resolvedVehicleId: string | undefined = undefined;
            if (driverVehicleMap.has(row.id)) {
              resolvedVehicleId = driverVehicleMap.get(row.id) || undefined;
            } else if (row.user_id && driverVehicleMap.has(row.user_id)) {
              resolvedVehicleId = driverVehicleMap.get(row.user_id) || undefined;
            } else if (row.assigned_vehicle_id) {
              resolvedVehicleId = row.assigned_vehicle_id;
            } else if (row.vehicle_id) {
              resolvedVehicleId = row.vehicle_id;
            } else if (existingLocal?.assigned_vehicle_id) {
              resolvedVehicleId = existingLocal.assigned_vehicle_id;
            }

            cloudProfiles.push({
              id: row.id,
              role: 'DRIVER' as const,
              full_name: row.full_name || row.name || 'Unnamed Driver',
              phone: row.phone || existingLocal?.phone || '',
              username: row.username || existingLocal?.username || (row.name ? row.name.toLowerCase().replace(/\s+/g, '') : undefined),
              license_number: row.license_number || existingLocal?.license_number,
              assigned_vehicle_id: resolvedVehicleId,
              is_active: row.status ? row.status === 'ACTIVE' : (row.is_active !== undefined ? row.is_active : true),
              created_at: row.created_at || existingLocal?.created_at || new Date().toISOString(),
            });
          }
        }
        setItem(STORAGE_KEYS.DRIVERS, cloudProfiles);

        // Keep session profile synced cleanly with Supabase Auth user
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));

        if (!authUser) {
          localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
        } else {
          const authProfileRow = pRes.data.find((p: any) => p.id === authUser.id);
          if (!authProfileRow || (authProfileRow.status && authProfileRow.status !== 'ACTIVE')) {
            this.logout();
          } else if (authProfileRow.role === 'ADMIN') {
            this.setCurrentUser({
              id: authProfileRow.id,
              role: 'ADMIN',
              full_name: authProfileRow.full_name || authProfileRow.name || 'Fleet Administrator',
              username: authProfileRow.username || 'admin',
              phone: authProfileRow.phone || undefined,
              is_active: true,
              created_at: authProfileRow.created_at || new Date().toISOString(),
            });
          } else {
            const matchedProfile = cloudProfiles.find((d) => d.id === authUser.id && d.is_active);
            if (!matchedProfile) {
              this.logout();
            } else {
              this.setCurrentUser(matchedProfile);
            }
          }
        }
      }

      // 4. DUTY SESSIONS SYNC & MERGE
      const localSessions = this.getDutySessions();
      if (Array.isArray(dRes.data)) {
        const deletedIds = getDeletedEntityIds();
        const cloudSessions: DutySession[] = dRes.data
          .filter((row: any) => !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            driver_id: row.driver_id,
            vehicle_id: row.vehicle_id || localDrivers.find((d) => d.id === row.driver_id)?.assigned_vehicle_id,
            duty_type: (row.duty_type as DutyType) || 'NAVY',
            session_date: row.session_date || getDateISTFromTimestamp(row.start_time),
            start_time: row.start_time,
            end_time: row.end_time || null,
            status: row.end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: row.total_km !== null && row.total_km !== undefined ? Number(row.total_km) : 0,
            odometer_start:
              row.odometer_start !== null && row.odometer_start !== undefined ? Number(row.odometer_start) : null,
            odometer_end: row.odometer_end !== null && row.odometer_end !== undefined ? Number(row.odometer_end) : null,
            total_working_minutes: row.total_working_minutes ? Number(row.total_working_minutes) : undefined,
            notes: row.notes,
            source: row.source || undefined,
            regularisation_request_id: row.regularisation_request_id || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || row.start_time || new Date().toISOString(),
          }));
        setItem(STORAGE_KEYS.DUTY_SESSIONS, cloudSessions);
      }

      // 5. TRIPS SYNC & MERGE (Supabase is single source of truth)
      if (Array.isArray(tRes.data)) {
        const deletedIds = getDeletedEntityIds();
        const seenSignatures = new Set<string>();
        const cloudTrips: Trip[] = [];
        for (const row of tRes.data) {
          if (deletedIds.has(row.id)) continue;
          const isUber = row.notes && String(row.notes).includes('[UBER_EARNINGS:');
          const sig = isUber
            ? `uber_${row.driver_id}_${row.trip_date}_${row.notes}`
            : `trip_${row.driver_id}_${row.company_id}_${row.trip_date}_${row.trip_time}_${row.entered_km}`;
          if (seenSignatures.has(sig)) continue;
          seenSignatures.add(sig);

          cloudTrips.push({
            id: row.id,
            driver_id: row.driver_id,
            company_id: row.company_id,
            vehicle_id: row.vehicle_id,
            duty_session_id: row.duty_session_id,
            one_side_km: Number(row.entered_km || row.one_side_km || (row.total_km ? (row.trip_type === 'ONE_SIDE' ? row.total_km / 2 : row.total_km) : 0)),
            trip_type: row.trip_type || 'ONE_SIDE',
            multiplier: (Number(row.km_multiplier) === 1 || row.trip_type === 'TWO_SIDE' ? 1 : 2) as (1 | 2),
            total_km: Number(row.total_km || 0),
            trip_date: row.trip_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST()),
            trip_time: row.trip_time || undefined,
            notes: row.notes,
            source: row.source || undefined,
            regularisation_request_id: row.regularisation_request_id || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            created_at: row.created_at || new Date().toISOString(),
          });
        }
        setItem(STORAGE_KEYS.TRIPS, cloudTrips);
      }

      // 6. FUEL LOGS SYNC & MERGE (Supabase is single source of truth)
      if (Array.isArray(fRes.data)) {
        const deletedIds = getDeletedEntityIds();
        const seenFuelSignatures = new Set<string>();
        const cloudFuel: FuelLog[] = [];
        for (const row of fRes.data) {
          if (deletedIds.has(row.id)) continue;
          let liters = row.liters_or_kg || row.quantity;
          let cleanNotes = row.notes;
          if (!liters && row.notes) {
            const lMatch = String(row.notes).match(/^([\d.]+)\s*(?:L|Kg|L\/Kg)\s*(?:\|\s*(.*))?$/i);
            if (lMatch) {
              liters = parseFloat(lMatch[1]);
              cleanNotes = lMatch[2] || undefined;
            }
          }
          const fDate = row.expense_date || row.log_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST());
          const fAmt = Number(row.amount || 0);
          const fSig = `${row.driver_id}_${fDate}_${row.fuel_type}_${fAmt}`;
          if (seenFuelSignatures.has(fSig)) continue;
          seenFuelSignatures.add(fSig);

          cloudFuel.push({
            id: row.id,
            driver_id: row.driver_id,
            vehicle_id: row.vehicle_id,
            duty_session_id: row.duty_session_id,
            fuel_type: row.fuel_type || 'CNG',
            amount: fAmt,
            liters_or_kg: liters || null,
            odometer_reading:
              row.odometer_reading !== null && row.odometer_reading !== undefined
                ? Number(row.odometer_reading)
                : null,
            fuel_station_name: row.fuel_station_name || null,
            bill_number: row.bill_number || null,
            log_date: fDate,
            notes: cleanNotes,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || new Date().toISOString(),
          });
        }
        setItem(STORAGE_KEYS.FUEL_LOGS, cloudFuel);
      }

      // 7. UBER EARNINGS SYNC & MERGE (Supabase cloud trips is authoritative)
      let uberComp = (cRes.data || []).find((c: any) => (c.company_name || c.name || '').toLowerCase().includes('uber'));
      const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';
      const deletedIds = getDeletedEntityIds();

      const cloudUberMap = new Map<string, UberEarning>();
      const seenUberSignatures = new Set<string>();

      // 7a. Parse Uber records from Supabase trips table
      const tripsData = Array.isArray(tRes.data) ? tRes.data : [];
      for (const t of tripsData) {
        if (deletedIds.has(t.id)) continue;
        const isUber = t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'));
        if (isUber) {
          const parsed = parseUberTrip(t);
          if (parsed && !deletedIds.has(parsed.id)) {
            const sig = `${parsed.driver_id}_${parsed.earnings_date}_${parsed.category}_${parsed.amount}`;
            if (!seenUberSignatures.has(sig)) {
              seenUberSignatures.add(sig);
              cloudUberMap.set(parsed.id, parsed);
            }
          }
        }
      }

      // 7b. Parse from uber_earnings table if present
      if (uRes && Array.isArray(uRes.data)) {
        for (const row of uRes.data) {
          if (!row || !row.id || deletedIds.has(row.id)) continue;
          if (String(row.category || '').toUpperCase() === 'CASH_COLLECTED') continue;
          const isRent = (row.notes && String(row.notes).toLowerCase().includes('rent')) || row.category === 'UBER_RENT';
          const cat = (row.category || (isRent ? 'UBER_RENT' : 'UBER_EARNINGS')) as UberEntryType;
          const amt = Number(row.amount || 0);
          const eDate = row.earnings_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST());
          const sig = `${row.driver_id}_${eDate}_${cat}_${amt}`;
          if (!seenUberSignatures.has(sig)) {
            seenUberSignatures.add(sig);
            cloudUberMap.set(row.id, {
              id: row.id,
              driver_id: row.driver_id,
              vehicle_id: row.vehicle_id,
              duty_session_id: row.duty_session_id,
              amount: amt,
              cash_collected: row.cash_collected !== undefined && row.cash_collected !== null ? Number(row.cash_collected) : 0,
              no_trips_today: Boolean(row.no_trips_today),
              rides_count: row.rides_count || null,
              category: cat,
              earnings_date: eDate,
              notes: row.notes,
              source: row.source || undefined,
              regularisation_request_id: row.regularisation_request_id || null,
              entry_source: (row.entry_source as EntrySource) || 'manual',
              edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
              created_at: row.created_at || new Date().toISOString(),
            });
          }
        }
      }

      // Save authoritative list without re-inserting deleted items
      const mergedUber = Array.from(cloudUberMap.values());
      setItem(STORAGE_KEYS.UBER_EARNINGS, mergedUber);

      // 8. VEHICLE ODOMETER LOGS SYNC
      if (odoRes && Array.isArray(odoRes.data)) {
        const cloudOdo: VehicleOdometerLog[] = odoRes.data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id || null,
            duty_session_id: row.duty_session_id || null,
            log_date: row.log_date,
            opening_odometer:
              row.opening_odometer !== null && row.opening_odometer !== undefined
                ? Number(row.opening_odometer)
                : null,
            closing_odometer: Number(row.closing_odometer || 0),
            daily_km: Number(row.daily_km || 0),
            source: (row.source as OdometerLogSource) || 'LOGOUT',
            regularisation_request_id: row.regularisation_request_id || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            notes: row.notes || undefined,
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.ODOMETER_LOGS, cloudOdo);
      }

      // 9. VEHICLE SERVICE LOGS SYNC
      if (svcRes && Array.isArray(svcRes.data)) {
        const deletedIds = getDeletedEntityIds();
        const cloudService: VehicleServiceLog[] = svcRes.data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id || null,
            logged_by_id: row.logged_by_id || null,
            logged_by_name: row.logged_by_name || undefined,
            logged_by_role: row.logged_by_role || 'ADMIN',
            service_date: row.service_date,
            service_odometer: Number(row.service_odometer || 0),
            next_due_odometer:
              row.next_due_odometer !== null && row.next_due_odometer !== undefined
                ? Number(row.next_due_odometer)
                : null,
            bill_amount: Number(row.bill_amount || 0),
            service_type: (row.service_type as ServiceLogType) || 'PERIODIC_20K',
            reset_service_cycle: row.reset_service_cycle !== false,
            workshop_name: row.workshop_name || undefined,
            notes: row.notes || undefined,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.SERVICE_LOGS, cloudService);
      }

      // 10. DRIVER EXPENSES SYNC
      if (expRes && Array.isArray(expRes.data)) {
        const cloudExpenses: DriverExpense[] = expRes.data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            driver_id: row.driver_id,
            vehicle_id: row.vehicle_id || null,
            duty_session_id: row.duty_session_id || null,
            expense_date: row.expense_date || getDateISTFromTimestamp(row.created_at),
            expense_type: (row.expense_type as ExpenseType) || 'OTHER',
            amount: Number(row.amount || 0),
            bill_number: row.bill_number || null,
            note: row.note || null,
            status: (row.status as ExpenseStatus) || 'PENDING',
            reviewed_by: row.reviewed_by || null,
            reviewed_at: row.reviewed_at || null,
            rejection_reason: row.rejection_reason || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.DRIVER_EXPENSES, cloudExpenses);
      }

      // 11. SERVICE ISSUES SYNC
      if (issRes && Array.isArray(issRes.data)) {
        const cloudIssues: ServiceIssueReport[] = issRes.data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id,
            duty_session_id: row.duty_session_id || null,
            report_date: row.report_date || getDateISTFromTimestamp(row.created_at),
            issue_type: (row.issue_type as ServiceIssueType) || 'NOISE_PROBLEM',
            odometer: Number(row.odometer || 0),
            note: row.note || null,
            status: (row.status as ServiceIssueStatus) || 'REPORTED',
            cost_amount: row.cost_amount !== null && row.cost_amount !== undefined ? Number(row.cost_amount) : null,
            linked_service_log_id: row.linked_service_log_id || null,
            resolved_by: row.resolved_by || null,
            resolved_at: row.resolved_at || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.SERVICE_ISSUES, cloudIssues);
      }

      setItem(STORAGE_KEYS.INITIALIZED, 'true');
      return true;
    } catch (err) {
      console.error('Error syncing with Supabase:', err);
      return false;
    }
  }

  // Vehicles
  static getVehicles(): Vehicle[] {
    const raw = getItem<Vehicle[]>(STORAGE_KEYS.VEHICLES, INITIAL_VEHICLES);
    const seenRegs = new Set<string>();
    const seenIds = new Set<string>();
    const deduplicated: Vehicle[] = [];
    for (const v of raw) {
      if (!v || !v.id || !v.registration_number) continue;
      const cleanReg = v.registration_number.toUpperCase().replace(/\s+/g, '');
      if (!seenIds.has(v.id) && !seenRegs.has(cleanReg)) {
        seenIds.add(v.id);
        seenRegs.add(cleanReg);
        deduplicated.push(v);
      }
    }
    return deduplicated;
  }

  static getActiveVehicles(): Vehicle[] {
    return this.getVehicles().filter((v) => v.is_active);
  }

  static saveVehicle(vehicle: Partial<Vehicle> & { registration_number: string; model: string }): Vehicle {
    const vehicles = this.getVehicles();
    let targetVehicle: Vehicle;
    const cleanReg = vehicle.registration_number.toUpperCase().trim();
    const normReg = cleanReg.replace(/\s+/g, '');

    const existingById = vehicle.id ? vehicles.find((v) => v.id === vehicle.id) : null;
    const existingByReg = !vehicle.id ? vehicles.find((v) => v.registration_number.toUpperCase().replace(/\s+/g, '') === normReg) : null;
    const target = existingById || existingByReg;

    const nextOdometer =
      vehicle.current_odometer !== undefined
        ? vehicle.current_odometer === null || isNaN(Number(vehicle.current_odometer))
          ? null
          : parseFloat(Number(vehicle.current_odometer).toFixed(1))
        : target?.current_odometer ?? null;

    const nextIntervalKm =
      vehicle.service_interval_km !== undefined
        ? vehicle.service_interval_km === null || isNaN(Number(vehicle.service_interval_km))
          ? DEFAULT_SERVICE_INTERVAL_KM
          : Number(vehicle.service_interval_km)
        : target?.service_interval_km ?? DEFAULT_SERVICE_INTERVAL_KM;

    const nextLastServiceOdo =
      vehicle.last_service_odometer !== undefined
        ? vehicle.last_service_odometer === null || isNaN(Number(vehicle.last_service_odometer))
          ? null
          : parseFloat(Number(vehicle.last_service_odometer).toFixed(1))
        : target?.last_service_odometer ?? null;

    const nextDueServiceOdo =
      vehicle.next_service_odometer !== undefined
        ? vehicle.next_service_odometer === null || isNaN(Number(vehicle.next_service_odometer))
          ? null
          : parseFloat(Number(vehicle.next_service_odometer).toFixed(1))
        : target?.next_service_odometer ?? null;

    const nextLastServiceDate =
      vehicle.last_service_date !== undefined
        ? vehicle.last_service_date
        : target?.last_service_date ?? null;

    if (target) {
      const idx = vehicles.findIndex((v) => v.id === target.id);
      targetVehicle = {
        ...target,
        ...vehicle,
        id: target.id,
        registration_number: cleanReg,
        model: vehicle.model ? vehicle.model.trim() : target.model,
        fuel_type: vehicle.fuel_type || target.fuel_type,
        is_active: vehicle.is_active !== undefined ? vehicle.is_active : target.is_active,
        current_odometer: nextOdometer,
        service_interval_km: nextIntervalKm,
        last_service_odometer: nextLastServiceOdo,
        next_service_odometer: nextDueServiceOdo,
        last_service_date: nextLastServiceDate,
      };
      if (idx !== -1) {
        vehicles[idx] = targetVehicle;
      } else {
        vehicles.unshift(targetVehicle);
      }
    } else {
      targetVehicle = {
        id: generateUUID(),
        registration_number: cleanReg,
        model: vehicle.model.trim(),
        fuel_type: vehicle.fuel_type || 'CNG',
        is_active: vehicle.is_active !== undefined ? vehicle.is_active : true,
        current_odometer: nextOdometer,
        service_interval_km: nextIntervalKm,
        last_service_odometer: nextLastServiceOdo,
        next_service_odometer: nextDueServiceOdo,
        last_service_date: nextLastServiceDate,
        created_at: new Date().toISOString(),
      };
      vehicles.unshift(targetVehicle);
    }

    setItem(STORAGE_KEYS.VEHICLES, vehicles);

    // Direct Supabase Cloud write (with fallback if odometer/service columns are not added yet)
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      const basePayload = {
        id: targetVehicle.id,
        registration_number: targetVehicle.registration_number,
        model: targetVehicle.model,
        fuel_type: targetVehicle.fuel_type,
        status: targetVehicle.is_active ? 'ACTIVE' : 'INACTIVE',
      };
      const odoPayload =
        targetVehicle.current_odometer !== null && targetVehicle.current_odometer !== undefined
          ? { ...basePayload, current_odometer: targetVehicle.current_odometer }
          : basePayload;
      const fullPayload: Record<string, any> = {
        ...odoPayload,
        service_interval_km: targetVehicle.service_interval_km ?? DEFAULT_SERVICE_INTERVAL_KM,
        last_service_odometer: targetVehicle.last_service_odometer ?? null,
        next_service_odometer: targetVehicle.next_service_odometer ?? null,
        last_service_date: targetVehicle.last_service_date ?? null,
      };

      supabase
        .from('vehicles')
        .upsert(fullPayload)
        .then(async ({ error }) => {
          if (error) {
            const { error: odoErr } = await supabase.from('vehicles').upsert(odoPayload);
            if (odoErr) {
              const { error: fallbackErr } = await supabase.from('vehicles').upsert(basePayload);
              if (fallbackErr) console.error('Supabase direct vehicle save error:', fallbackErr);
            }
          }
          FleetStore.markDataChanged();
        });
    }

    FleetStore.markDataChanged();
    return targetVehicle;
  }

  static toggleVehicleStatus(id: string): void {
    const vehicles = this.getVehicles();
    const idx = vehicles.findIndex((v) => v.id === id);
    if (idx !== -1) {
      vehicles[idx].is_active = !vehicles[idx].is_active;
      setItem(STORAGE_KEYS.VEHICLES, vehicles);
      FleetStore.markDataChanged();

      if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
        const supabase = createClient();
        supabase.from('vehicles').update({ status: vehicles[idx].is_active ? 'ACTIVE' : 'INACTIVE', is_active: vehicles[idx].is_active }).eq('id', id).then(async ({ error }) => {
          if (error) {
            await supabase.from('vehicles').update({ status: vehicles[idx].is_active ? 'ACTIVE' : 'INACTIVE' }).eq('id', id);
          }
          FleetStore.markDataChanged();
        });
      }
    }
  }

  static deleteVehicle(id: string): void {
    const vehicles = this.getVehicles();
    const filtered = vehicles.filter((v) => v.id !== id);
    setItem(STORAGE_KEYS.VEHICLES, filtered);
    markEntityDeleted(id);
    FleetStore.markDataChanged();

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      supabase.from('vehicles').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('Supabase vehicle delete error:', error);
        FleetStore.markDataChanged();
      });
    }
  }

  // Companies
  static getCompanies(): Company[] {
    const raw = getItem<Company[]>(STORAGE_KEYS.COMPANIES, INITIAL_COMPANIES);
    const seenNames = new Set<string>();
    const seenIds = new Set<string>();
    const deduplicated: Company[] = [];
    for (const c of raw) {
      if (!c || !c.id || !c.name) continue;
      const cleanName = c.name.trim().toLowerCase();
      if (!seenIds.has(c.id) && !seenNames.has(cleanName)) {
        seenIds.add(c.id);
        seenNames.add(cleanName);
        deduplicated.push(c);
      }
    }
    return deduplicated;
  }

  static getActiveCompanies(): Company[] {
    return this.getCompanies().filter((c) => c.is_active);
  }

  static saveCompany(company: Partial<Company> & { name: string }): Company {
    const companies = this.getCompanies();
    let targetCompany: Company;
    const cleanName = company.name.trim();
    const lowerName = cleanName.toLowerCase();

    // Check if updating by ID, or if a company with this name already exists
    const existingById = company.id ? companies.find((c) => c.id === company.id) : null;
    const existingByName = !company.id ? companies.find((c) => c.name.trim().toLowerCase() === lowerName) : null;
    const target = existingById || existingByName;

    if (target) {
      const idx = companies.findIndex((c) => c.id === target.id);
      targetCompany = {
        ...target,
        ...company,
        id: target.id,
        name: cleanName,
        billing_rate_per_km: company.billing_rate_per_km !== undefined ? company.billing_rate_per_km : target.billing_rate_per_km,
        is_active: company.is_active !== undefined ? company.is_active : target.is_active,
      };
      if (idx !== -1) {
        companies[idx] = targetCompany;
      } else {
        companies.unshift(targetCompany);
      }
    } else {
      targetCompany = {
        id: generateUUID(),
        name: cleanName,
        contact_person: company.contact_person?.trim(),
        phone: company.phone?.trim(),
        email: company.email?.trim(),
        billing_rate_per_km: company.billing_rate_per_km || 0,
        is_active: company.is_active !== undefined ? company.is_active : true,
        created_at: new Date().toISOString(),
      };
      companies.unshift(targetCompany);
    }

    setItem(STORAGE_KEYS.COMPANIES, companies);

    // Direct Supabase Cloud write
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      supabase.from('companies').upsert({
        id: targetCompany.id,
        company_name: targetCompany.name,
        contact_person: targetCompany.contact_person || null,
        phone: targetCompany.phone || null,
        email: targetCompany.email || null,
        status: targetCompany.is_active ? 'ACTIVE' : 'INACTIVE',
        notes: targetCompany.billing_rate_per_km ? String(targetCompany.billing_rate_per_km) : null,
      }).then(({ error }) => {
        if (error) console.error('Supabase direct company save error:', error);
        FleetStore.markDataChanged();
      });
    }

    FleetStore.markDataChanged();
    return targetCompany;
  }

  static toggleCompanyStatus(id: string): void {
    const companies = this.getCompanies();
    const idx = companies.findIndex((c) => c.id === id);
    if (idx !== -1) {
      companies[idx].is_active = !companies[idx].is_active;
      setItem(STORAGE_KEYS.COMPANIES, companies);
      FleetStore.markDataChanged();

      if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
        const supabase = createClient();
        supabase.from('companies').update({ status: companies[idx].is_active ? 'ACTIVE' : 'INACTIVE' }).eq('id', id).then(({ error }) => {
          if (error) console.error('Supabase toggle company status error:', error);
          FleetStore.markDataChanged();
        });
      }
    }
  }

  static deleteCompany(id: string): void {
    const companies = this.getCompanies();
    const filtered = companies.filter((c) => c.id !== id);
    setItem(STORAGE_KEYS.COMPANIES, filtered);
    markEntityDeleted(id);
    FleetStore.markDataChanged();

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      supabase.from('companies').delete().eq('id', id).then(({ error }) => {
        if (error) console.error('Supabase company delete error:', error);
        FleetStore.markDataChanged();
      });
    }
  }

  // Drivers
  static getDrivers(): Profile[] {
    const raw = getItem<Profile[]>(STORAGE_KEYS.DRIVERS, INITIAL_DRIVERS);
    const seenUsernames = new Set<string>();
    const seenIds = new Set<string>();
    const deduplicated: Profile[] = [];
    for (const d of raw) {
      if (!d || !d.id) continue;
      const cleanUser = d.username ? d.username.trim().toLowerCase() : d.id;
      if (!seenIds.has(d.id) && !seenUsernames.has(cleanUser)) {
        seenIds.add(d.id);
        seenUsernames.add(cleanUser);
        deduplicated.push(d);
      }
    }
    return deduplicated;
  }

  static getActiveDrivers(): Profile[] {
    return this.getDrivers().filter((d) => d.is_active);
  }

  static async saveDriverAsync(driver: Partial<Profile> & { full_name: string }): Promise<Profile> {
    FleetStore.markDataChanged();
    const drivers = this.getDrivers();
    let resultDriver: Profile;
    const cleanUser = driver.username?.trim().toLowerCase();

    const existingById = driver.id ? drivers.find((d) => d.id === driver.id) : null;
    const existingByUser = !driver.id && cleanUser ? drivers.find((d) => d.username?.toLowerCase() === cleanUser) : null;
    const target = existingById || existingByUser;
    const isNew = !target;

    if (target) {
      const idx = drivers.findIndex((d) => d.id === target.id);
      const updateData: Partial<Profile> = { ...driver, id: target.id };
      resultDriver = { ...target, ...updateData } as Profile;
      if (idx !== -1) {
        drivers[idx] = resultDriver;
      } else {
        drivers.unshift(resultDriver);
      }
    } else {
      resultDriver = {
        id: driver.id || generateUUID(),
        role: 'DRIVER',
        full_name: driver.full_name.trim(),
        username: driver.username?.trim(),
        phone: driver.phone?.trim(),
        license_number: driver.license_number?.trim(),
        assigned_vehicle_id: driver.assigned_vehicle_id,
        is_active: driver.is_active !== undefined ? driver.is_active : true,
        created_at: new Date().toISOString(),
      };
      drivers.unshift(resultDriver);
    }
    setItem(STORAGE_KEYS.DRIVERS, drivers);

    // If current logged-in user is this driver, keep session updated immediately
    const current = this.getCurrentUser();
    if (current && current.id === resultDriver.id) {
      this.setCurrentUser({
        ...current,
        ...resultDriver,
      });
    }

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const targetId = resultDriver.id;

        const payload: Record<string, any> = {
          id: targetId,
          name: resultDriver.full_name,
          phone: resultDriver.phone || null,
          role: 'DRIVER',
          status: resultDriver.is_active ? 'ACTIVE' : 'INACTIVE',
        };
        if (resultDriver.username) payload.username = resultDriver.username;

        const { error: pErr } = await supabase.from('profiles').upsert(payload);
        if (pErr) console.error('Supabase direct profile save error:', pErr);

        const rawCode = (resultDriver.username || resultDriver.full_name || '001')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 10);
        const driverCode = 'DRV-' + (rawCode || targetId.slice(0, 6).toUpperCase());
        const targetVehId = resultDriver.assigned_vehicle_id || null;

        // Upsert to drivers table with vehicle_id
        const { error: dErr } = await supabase.from('drivers').upsert({
          id: targetId,
          user_id: targetId,
          driver_id_code: driverCode,
          vehicle_id: targetVehId,
          status: resultDriver.is_active ? 'ACTIVE' : 'INACTIVE',
        });
        if (dErr) console.error('Supabase direct drivers upsert error:', dErr);

        // Also run direct update on drivers table to guarantee vehicle_id is written regardless of primary keying
        await supabase.from('drivers').update({
          vehicle_id: targetVehId,
          status: resultDriver.is_active ? 'ACTIVE' : 'INACTIVE',
        }).or(`id.eq.${targetId},user_id.eq.${targetId}`);

        // Try updating profiles.assigned_vehicle_id if column exists
        try {
          await supabase.from('profiles').update({
            assigned_vehicle_id: targetVehId,
          }).eq('id', targetId);
        } catch {
          // profiles.assigned_vehicle_id column optional
        }
      } catch (err) {
        console.error('Supabase saveDriverAsync error:', err);
      }
    }

    return resultDriver;
  }

  static saveDriver(driver: Partial<Profile> & { full_name: string }): Profile {
    const drivers = this.getDrivers();
    let resultDriver: Profile;
    const cleanUser = driver.username?.trim().toLowerCase();

    const existingById = driver.id ? drivers.find((d) => d.id === driver.id) : null;
    const existingByUser = !driver.id && cleanUser ? drivers.find((d) => d.username?.toLowerCase() === cleanUser) : null;
    const target = existingById || existingByUser;

    if (target) {
      const idx = drivers.findIndex((d) => d.id === target.id);
      const updateData: Partial<Profile> = { ...driver, id: target.id };
      resultDriver = { ...target, ...updateData } as Profile;
      if (idx !== -1) {
        drivers[idx] = resultDriver;
      } else {
        drivers.unshift(resultDriver);
      }
    } else {
      resultDriver = {
        id: driver.id || generateUUID(),
        role: 'DRIVER',
        full_name: driver.full_name.trim(),
        username: driver.username?.trim(),
        phone: driver.phone?.trim(),
        license_number: driver.license_number?.trim(),
        assigned_vehicle_id: driver.assigned_vehicle_id,
        is_active: driver.is_active !== undefined ? driver.is_active : true,
        created_at: new Date().toISOString(),
      };
      drivers.unshift(resultDriver);
    }
    setItem(STORAGE_KEYS.DRIVERS, drivers);

    // Call async persistence in background
    this.saveDriverAsync(driver).catch((e) => console.error('saveDriver background error:', e));

    return resultDriver;
  }

  static async deleteDriverAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    const drivers = this.getDrivers();
    const filteredDrivers = drivers.filter((d) => d.id !== id);
    setItem(STORAGE_KEYS.DRIVERS, filteredDrivers);

    // Track deleted driver ID so syncWithSupabase never restores it
    const deleted = getItem<string[]>(STORAGE_KEYS.DELETED_DRIVERS, []);
    if (!deleted.includes(id)) {
      deleted.push(id);
      setItem(STORAGE_KEYS.DELETED_DRIVERS, deleted);
    }

    const sessions = this.getDutySessions();
    const filteredSessions = sessions.filter((s) => s.driver_id !== id);
    setItem(STORAGE_KEYS.DUTY_SESSIONS, filteredSessions);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      try {
        // First delete child records that might cause foreign key blocks
        await Promise.allSettled([
          supabase.from('fuel_expenses').delete().eq('driver_id', id),
          supabase.from('trips').delete().eq('driver_id', id),
          supabase.from('duty_sessions').delete().eq('driver_id', id),
          supabase.from('drivers').delete().eq('user_id', id),
          supabase.from('drivers').delete().eq('id', id),
        ]);
        const { error } = await supabase.from('profiles').delete().eq('id', id);
        if (error) {
          console.error('Supabase direct profile delete error:', error);
          return false;
        }
      } catch (err) {
        console.error('Supabase deleteDriverAsync error:', err);
      }
    }

    const current = this.getCurrentUser();
    if (current && current.id === id) {
      this.logout();
    }
    return true;
  }

  static deleteDriver(id: string): void {
    this.deleteDriverAsync(id);
  }

  /**
   * Switch a driver on/off and wait until the server has saved it.
   * (The old fire-and-forget version let the page re-sync before the save landed,
   * so the badge kept showing the old status until a manual reload.)
   */
  static async toggleDriverStatusAsync(id: string): Promise<{ ok: boolean; isActive: boolean; error?: string }> {
    const drivers = this.getDrivers();
    const idx = drivers.findIndex((d) => d.id === id);
    if (idx === -1) return { ok: false, isActive: false, error: 'Driver not found' };
    const nextActive = !drivers[idx].is_active;
    try {
      const res = await fetch('/api/admin/drivers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, isActive: nextActive }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, isActive: !nextActive, error: json.error || 'Could not change driver status' };
    } catch (e: any) {
      return { ok: false, isActive: !nextActive, error: e?.message || 'Network error' };
    }
    const updated = drivers.map((d) => (d.id === id ? { ...d, is_active: nextActive } : d));
    setItem(STORAGE_KEYS.DRIVERS, updated);
    FleetStore.markDataChanged();
    return { ok: true, isActive: nextActive };
  }

  static toggleDriverStatus(id: string): void {
    const drivers = this.getDrivers();
    const idx = drivers.findIndex((d) => d.id === id);
    if (idx !== -1) {
      drivers[idx].is_active = !drivers[idx].is_active;
      setItem(STORAGE_KEYS.DRIVERS, drivers);
      FleetStore.markDataChanged();

      if (typeof window !== 'undefined') {
        const nextActive = Boolean(drivers[idx].is_active);
        fetch('/api/admin/drivers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, isActive: nextActive }),
        })
          .then(() => FleetStore.markDataChanged())
          .catch(() => null);
      }
    }
  }

  // Navy Contract Settings (10h base = ₹1,800 min, extra = ₹200/hr)
  static getNavyContractSettings(): NavyContractSettings {
    const raw = getItem<NavyContractSettings>(
      STORAGE_KEYS.NAVY_CONTRACT_SETTINGS,
      DEFAULT_NAVY_CONTRACT_SETTINGS
    );
    return {
      baseHours: Number(raw?.baseHours) > 0 ? Number(raw.baseHours) : 10,
      baseRevenue: Number(raw?.baseRevenue) >= 0 ? Number(raw.baseRevenue) : 1800,
      extraHourRate: Number(raw?.extraHourRate) >= 0 ? Number(raw.extraHourRate) : 200,
      overtimeMode: raw?.overtimeMode || 'PRO_RATA',
      updatedAt: raw?.updatedAt,
    };
  }

  static async fetchNavyContractSettingsAsync(): Promise<NavyContractSettings> {
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('navy_contract_settings')
          .select('*')
          .eq('id', 1)
          .maybeSingle();

        if (!error && data) {
          const settings: NavyContractSettings = {
            baseHours: Number(data.base_hours) > 0 ? Number(data.base_hours) : 10,
            baseRevenue: Number(data.base_revenue) >= 0 ? Number(data.base_revenue) : 1800,
            extraHourRate: Number(data.extra_hour_rate) >= 0 ? Number(data.extra_hour_rate) : 200,
            overtimeMode: (data.overtime_mode as NavyContractSettings['overtimeMode']) || 'PRO_RATA',
            updatedAt: data.updated_at,
          };
          setItem(STORAGE_KEYS.NAVY_CONTRACT_SETTINGS, settings);
          return settings;
        }
      } catch {
        // Fallback to localStorage defaults if table is not created yet
      }
    }
    return this.getNavyContractSettings();
  }

  static async saveNavyContractSettingsAsync(
    settings: NavyContractSettings
  ): Promise<NavyContractSettings> {
    FleetStore.markDataChanged();
    const clean: NavyContractSettings = {
      baseHours: Number(settings.baseHours) > 0 ? Number(settings.baseHours) : 10,
      baseRevenue: Number(settings.baseRevenue) >= 0 ? Number(settings.baseRevenue) : 1800,
      extraHourRate: Number(settings.extraHourRate) >= 0 ? Number(settings.extraHourRate) : 200,
      overtimeMode: settings.overtimeMode || 'PRO_RATA',
      updatedAt: new Date().toISOString(),
    };

    setItem(STORAGE_KEYS.NAVY_CONTRACT_SETTINGS, clean);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        await supabase.from('navy_contract_settings').upsert({
          id: 1,
          base_hours: clean.baseHours,
          base_revenue: clean.baseRevenue,
          extra_hour_rate: clean.extraHourRate,
          overtime_mode: clean.overtimeMode,
          updated_at: clean.updatedAt,
        });
      } catch {
        // Safe local persistence if SQL migration hasn't been executed yet
      }
    }

    return clean;
  }

  // Duty Sessions
  static async fetchDutySessionsAsync(): Promise<DutySession[]> {
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('duty_sessions')
          .select('*')
          .order('start_time', { ascending: false });

        if (!error && Array.isArray(data)) {
          const deletedIds = getDeletedEntityIds();
          const sessions: DutySession[] = data
            .filter((d: any) => !deletedIds.has(d.id))
            .map((d: any) => ({
              id: d.id,
              driver_id: d.driver_id,
              vehicle_id: d.vehicle_id,
              duty_type: (d.duty_type as DutyType) || 'NAVY',
              session_date: d.session_date || getDateISTFromTimestamp(d.start_time),
              start_time: d.start_time,
              end_time: d.end_time,
              status: !d.end_time ? 'ACTIVE' : 'COMPLETED',
              total_km: Number(d.total_km || 0),
              total_working_minutes: d.total_working_minutes ? Number(d.total_working_minutes) : undefined,
              base_revenue: d.base_revenue !== undefined && d.base_revenue !== null ? Number(d.base_revenue) : undefined,
              extra_minutes: d.extra_minutes !== undefined && d.extra_minutes !== null ? Number(d.extra_minutes) : undefined,
              extra_revenue: d.extra_revenue !== undefined && d.extra_revenue !== null ? Number(d.extra_revenue) : undefined,
              total_revenue: d.total_revenue !== undefined && d.total_revenue !== null ? Number(d.total_revenue) : undefined,
              odometer_start: d.odometer_start !== undefined && d.odometer_start !== null ? Number(d.odometer_start) : null,
              odometer_end: d.odometer_end !== undefined && d.odometer_end !== null ? Number(d.odometer_end) : null,
              notes: d.notes,
              created_at: d.created_at || d.start_time,
            }));
          setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
          return sessions;
        }
      } catch (err) {
        console.error('Supabase fetchDutySessionsAsync error:', err);
      }
    }
    return this.getDutySessions();
  }

  static getDutySessions(): DutySession[] {
    const deletedIds = getDeletedEntityIds();
    const raw = getItem<DutySession[]>(STORAGE_KEYS.DUTY_SESSIONS, INITIAL_DUTY_SESSIONS);
    return raw
      .filter((s) => s && !deletedIds.has(s.id))
      .map((s) => ({
        ...s,
        duty_type: s.duty_type || 'NAVY',
        session_date: s.session_date || getDateISTFromTimestamp(s.start_time),
        total_km: Number(s.total_km || 0),
      }));
  }

  static async getActiveDutySessionAsync(driverId: string): Promise<DutySession | null> {
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('duty_sessions')
          .select('*')
          .eq('driver_id', driverId)
          .is('end_time', null)
          .order('start_time', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!error && data) {
          return {
            id: data.id,
            driver_id: data.driver_id,
            vehicle_id: data.vehicle_id,
            duty_type: (data.duty_type as DutyType) || 'NAVY',
            session_date: data.session_date || getDateISTFromTimestamp(data.start_time),
            start_time: data.start_time,
            end_time: data.end_time,
            status: 'ACTIVE',
            total_km: Number(data.total_km || 0),
            odometer_start:
              data.odometer_start !== undefined && data.odometer_start !== null
                ? Number(data.odometer_start)
                : null,
            notes: data.notes,
            created_at: data.created_at || data.start_time,
          };
        } else if (!error && !data) {
          return null;
        }
      } catch (err) {
        console.error('Supabase getActiveDutySessionAsync error:', err);
      }
    }
    return this.getActiveDutySession(driverId);
  }

  static getActiveDutySession(driverId: string): DutySession | null {
    const sessions = this.getDutySessions();
    return (
      sessions.find((s) => s.driver_id === driverId && s.status === 'ACTIVE') || null
    );
  }

  static async startDutyAsync(
    driverId: string,
    vehicleId?: string,
    notes?: string,
    dutyType: DutyType = 'NAVY',
    opts?: {
      odometerStart?: number;
      navyEndOdometer?: number;
      entrySource?: EntrySource;
      navyEndEntrySource?: EntrySource;
    }
  ): Promise<DutySession> {
    FleetStore.markDataChanged();
    const nowIso = new Date().toISOString();
    const startIstDate = getDateISTFromTimestamp(nowIso);
    const parsedStartOdo =
      opts?.odometerStart !== undefined && opts?.odometerStart !== null && !isNaN(Number(opts.odometerStart))
        ? parseFloat(Number(opts.odometerStart).toFixed(1))
        : undefined;
    const parsedNavyEndOdo =
      opts?.navyEndOdometer !== undefined && opts?.navyEndOdometer !== null && !isNaN(Number(opts.navyEndOdometer))
        ? parseFloat(Number(opts.navyEndOdometer).toFixed(1))
        : undefined;

    const driverObj = this.getDrivers().find((d) => d.id === driverId);
    const resolvedVehId = vehicleId || driverObj?.assigned_vehicle_id;

    // Validate odometer against last closing reading for that vehicle
    if (resolvedVehId && (parsedStartOdo !== undefined || parsedNavyEndOdo !== undefined)) {
      const lastPrev = await this.getPreviousVehicleOdometerAsync(resolvedVehId, startIstDate);
      const activeLocalNow = this.getActiveDutySession(driverId);
      const sameDayLog = this.getOdometerLogs().find(
        (l) => l.vehicle_id === resolvedVehId && l.log_date === startIstDate
      );
      const minAllowed = Math.max(
        lastPrev?.reading ?? 0,
        Number(sameDayLog?.closing_odometer ?? 0),
        Number(activeLocalNow?.odometer_start ?? 0)
      );
      if (parsedNavyEndOdo !== undefined && minAllowed > 0 && parsedNavyEndOdo < minAllowed) {
        throw new Error(
          `Navy end odometer (${parsedNavyEndOdo.toLocaleString()} km) cannot be less than previous reading (${minAllowed.toLocaleString()} km)`
        );
      }
      if (parsedStartOdo !== undefined && minAllowed > 0 && parsedStartOdo < minAllowed) {
        throw new Error(
          `Start odometer (${parsedStartOdo.toLocaleString()} km) cannot be less than previous reading (${minAllowed.toLocaleString()} km)`
        );
      }
    }

    const effectiveStartOdo = parsedStartOdo !== undefined ? parsedStartOdo : parsedNavyEndOdo;

    const newSession: DutySession = {
      id: generateUUID(),
      driver_id: driverId,
      vehicle_id: resolvedVehId,
      duty_type: dutyType,
      session_date: startIstDate,
      start_time: nowIso,
      end_time: null,
      status: 'ACTIVE',
      total_km: 0,
      odometer_start: effectiveStartOdo ?? null,
      notes: notes || undefined,
      entry_source: opts?.entrySource || 'manual',
      created_at: nowIso,
    };

    const closeOpenNavySession = async (
      open: { id: string; start_time?: string; notes?: string | null; vehicle_id?: string | null; odometer_start?: number | null },
      navyEndVal?: number
    ) => {
      const diffMs = open.start_time ? new Date(nowIso).getTime() - new Date(open.start_time).getTime() : 0;
      const totalMinutes = Math.max(0, Math.floor(diffMs / (1000 * 60)));
      const navyStartDate = open.start_time ? getDateISTFromTimestamp(open.start_time) : startIstDate;
      const targetVeh = open.vehicle_id || resolvedVehId;
      let navyKm = 0;
      if (navyEndVal !== undefined && navyEndVal > 0) {
        let baseStart = open.odometer_start != null && Number(open.odometer_start) > 0
          ? Number(open.odometer_start)
          : null;
        if (baseStart === null && targetVeh) {
          const prev = await this.getPreviousVehicleOdometerAsync(targetVeh, navyStartDate);
          baseStart = prev ? prev.reading : null;
        }
        navyKm = baseStart !== null ? Math.max(0, parseFloat((navyEndVal - baseStart).toFixed(1))) : 0;

        if (targetVeh) {
          await this.recordVehicleOdometerAsync({
            vehicle_id: targetVeh,
            driver_id: driverId,
            duty_session_id: open.id,
            log_date: navyStartDate,
            closing_odometer: navyEndVal,
            source: 'NAVY_END',
            entry_source: opts?.navyEndEntrySource || opts?.entrySource || 'manual',
            notes: `Navy End Odometer (Switched to Uber at ${formatTimeIST(nowIso)})`,
          });
        }
      }
      const navyRev = calculateNavyContractRevenue(totalMinutes, this.getNavyContractSettings());
      let autoNote = open.notes || '';
      autoNote = (autoNote ? `${autoNote} | ` : '') + `[Auto-ended: Switched to Uber at ${formatTimeIST(nowIso)}]`;
      return {
        totalMinutes,
        navyKm,
        navyRev,
        autoNote,
        navyEndVal,
      };
    };

    let queuedOffline = false;

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();
          // Ensure driver exists in drivers table
          const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', driverId).maybeSingle();
          if (!drvCheck) {
            const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', driverId).maybeSingle();
            if (!drvUserCheck) {
              await supabase.from('drivers').insert({
                id: driverId,
                user_id: driverId,
                driver_id_code: 'DRV-' + driverId.slice(0, 6).toUpperCase(),
                status: 'ACTIVE',
              });
            }
          }

          // Fetch any currently active sessions for this driver to guard against duplicates or unclosed Uber shifts
          const { data: openSessions } = await supabase
            .from('duty_sessions')
            .select('id, driver_id, vehicle_id, start_time, duty_type, session_date, odometer_start, notes, created_at')
            .eq('driver_id', driverId)
            .is('end_time', null);

          if (openSessions && openSessions.length > 0) {
            const existingSame = openSessions.find((o: any) => (o.duty_type || 'NAVY') === dutyType);
            if (existingSame) {
              return {
                id: existingSame.id,
                driver_id: existingSame.driver_id,
                vehicle_id: existingSame.vehicle_id,
                duty_type: (existingSame.duty_type as DutyType) || dutyType,
                session_date: existingSame.session_date || getDateISTFromTimestamp(existingSame.start_time),
                start_time: existingSame.start_time,
                end_time: null,
                status: 'ACTIVE',
                total_km: 0,
                odometer_start:
                  existingSame.odometer_start !== undefined && existingSame.odometer_start !== null
                    ? Number(existingSame.odometer_start)
                    : null,
                notes: existingSame.notes,
                created_at: existingSame.created_at || existingSame.start_time,
              };
            }

            for (const open of openSessions) {
              const prevType = open.duty_type || 'NAVY';
              if (prevType === 'UBER' && dutyType === 'NAVY') {
                throw new Error('Please logout your active Uber shift with a closing odometer before starting Navy duty.');
              }
              const closed = await closeOpenNavySession(open, parsedNavyEndOdo);
              const fullClosePayload: Record<string, any> = {
                end_time: nowIso,
                total_working_minutes: closed.totalMinutes,
                total_km: closed.navyKm,
                base_revenue: closed.navyRev.baseRevenue,
                extra_minutes: closed.navyRev.extraMinutes,
                extra_revenue: closed.navyRev.extraRevenue,
                total_revenue: closed.navyRev.totalRevenue,
                notes: closed.autoNote || undefined,
              };
              if (closed.navyEndVal !== undefined) fullClosePayload.odometer_end = closed.navyEndVal;

              const { error: updErr } = await supabase
                .from('duty_sessions')
                .update(fullClosePayload)
                .eq('id', open.id);
              if (updErr) {
                await supabase
                  .from('duty_sessions')
                  .update({
                    end_time: nowIso,
                    total_working_minutes: closed.totalMinutes,
                    total_km: closed.navyKm,
                    notes: closed.autoNote || undefined,
                  })
                  .eq('id', open.id);
              }
            }
          }

          const coreInsert = {
            id: newSession.id,
            driver_id: newSession.driver_id,
            vehicle_id: newSession.vehicle_id,
            duty_type: newSession.duty_type,
            session_date: startIstDate,
            start_time: newSession.start_time,
            end_time: null,
            notes: newSession.notes,
          };
          const fullInsert: Record<string, any> = {
            ...coreInsert,
            entry_source: newSession.entry_source || 'manual',
            ...(effectiveStartOdo !== undefined ? { odometer_start: effectiveStartOdo } : {}),
          };

          let { data, error } = await supabase.from('duty_sessions').insert(fullInsert).select().single();
          if (error) {
            const retry = await supabase.from('duty_sessions').insert(coreInsert).select().single();
            data = retry.data;
            error = retry.error;
          }

          if (error) {
            console.error('Supabase start duty insert error:', error);
            // A refusal from the database (it answered with an error code) is not "no internet":
            // queuing it offline would hide the problem and leave the shift only on this phone.
            if ((error as any).code) {
              throw new Error(`Could not start duty: the server refused it (${error.message}). Please tell the admin.`);
            }
            queuedOffline = true;
          } else if (data) {
            newSession.id = data.id;
          }

          if (resolvedVehId && effectiveStartOdo !== undefined && effectiveStartOdo > 0) {
            const vehObj = this.getVehicles().find((v) => v.id === resolvedVehId);
            if (vehObj && effectiveStartOdo > Number(vehObj.current_odometer || 0)) {
              await supabase
                .from('vehicles')
                .update({ current_odometer: effectiveStartOdo })
                .eq('id', resolvedVehId)
                .then(() => null, () => null);
            }
          }
        } catch (err: any) {
          if (
            err?.message?.includes('closing odometer') ||
            err?.message?.includes('cannot be less than previous') ||
            err?.message?.startsWith('Could not start duty')
          ) {
            throw err;
          }
          console.error('Supabase startDutyAsync error:', err);
          queuedOffline = true;
        }
      }
    }

    const sessions = this.getDutySessions();
    const existingLocalSame = sessions.find(
      (s) => s.driver_id === driverId && s.status === 'ACTIVE' && (s.duty_type || 'NAVY') === dutyType
    );
    if (existingLocalSame) {
      return existingLocalSame;
    }
    const existingLocalUber = sessions.find(
      (s) => s.driver_id === driverId && s.status === 'ACTIVE' && s.duty_type === 'UBER'
    );
    if (existingLocalUber && dutyType === 'NAVY') {
      throw new Error('Please logout your active Uber shift with a closing odometer before starting Navy duty.');
    }

    const offlineClosedNavyPayloads: Array<{ sessionId: string; driverId: string; payload: Record<string, any> }> = [];

    for (const s of sessions) {
      if (s.driver_id === driverId && s.status === 'ACTIVE') {
        s.status = 'COMPLETED';
        s.end_time = nowIso;
        const prevType = s.duty_type || 'NAVY';
        const diffMs = s.start_time ? new Date(nowIso).getTime() - new Date(s.start_time).getTime() : 0;
        const mins = Math.max(0, Math.floor(diffMs / (1000 * 60)));
        s.total_working_minutes = mins;
        if (prevType === 'NAVY' && dutyType === 'UBER') {
          const rev = calculateNavyContractRevenue(mins, this.getNavyContractSettings());
          s.base_revenue = rev.baseRevenue;
          s.extra_minutes = rev.extraMinutes;
          s.extra_revenue = rev.extraRevenue;
          s.total_revenue = rev.totalRevenue;
          if (parsedNavyEndOdo !== undefined) {
            s.odometer_end = parsedNavyEndOdo;
            if (s.odometer_start != null) {
              s.total_km = Math.max(0, parseFloat((parsedNavyEndOdo - Number(s.odometer_start)).toFixed(1)));
            }
            if (resolvedVehId && queuedOffline) {
              await this.recordVehicleOdometerAsync({
                vehicle_id: resolvedVehId,
                driver_id: driverId,
                duty_session_id: s.id,
                log_date: getDateISTFromTimestamp(s.start_time),
                closing_odometer: parsedNavyEndOdo,
                source: 'NAVY_END',
                entry_source: opts?.navyEndEntrySource || opts?.entrySource || 'manual',
                notes: `Navy End Odometer (Switched to Uber at ${formatTimeIST(nowIso)})`,
              });
            }
          }
          s.notes = (s.notes ? `${s.notes} | ` : '') + `[Auto-ended: Switched to Uber at ${formatTimeIST(nowIso)}]`;
          if (queuedOffline) {
            offlineClosedNavyPayloads.push({
              sessionId: s.id,
              driverId,
              payload: {
                sessionId: s.id,
                dutyType: 'NAVY',
                startTime: s.start_time,
                endTime: nowIso,
                totalMinutes: mins,
                totalKm: s.total_km || 0,
                odometerEnd: parsedNavyEndOdo,
                notes: s.notes,
                navyRev: rev,
              },
            });
          }
        }
      }
    }

    if (resolvedVehId && effectiveStartOdo !== undefined && effectiveStartOdo > 0) {
      const vehicles = this.getVehicles();
      const vIdx = vehicles.findIndex((v) => v.id === resolvedVehId);
      if (vIdx !== -1 && effectiveStartOdo > Number(vehicles[vIdx].current_odometer || 0)) {
        vehicles[vIdx] = { ...vehicles[vIdx], current_odometer: effectiveStartOdo };
        setItem(STORAGE_KEYS.VEHICLES, vehicles);
      }
    }

    sessions.unshift(newSession);
    setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);

    if (queuedOffline) {
      for (const closedNavy of offlineClosedNavyPayloads) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'END_DUTY',
          localEntityId: closedNavy.sessionId,
          driverId: closedNavy.driverId,
          payload: closedNavy.payload,
        });
      }
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'START_DUTY',
        localEntityId: newSession.id,
        driverId,
        payload: {
          vehicleId: resolvedVehId,
          notes,
          dutyType,
          startTime: nowIso,
          sessionDate: startIstDate,
          opts,
        },
      });
    }

    return newSession;
  }

  static startDuty(
    driverId: string,
    vehicleId?: string,
    notes?: string,
    dutyType: DutyType = 'NAVY'
  ): DutySession {
    this.startDutyAsync(driverId, vehicleId, notes, dutyType);
    const sessions = this.getDutySessions();
    return sessions[0] || {
      id: generateUUID(),
      driver_id: driverId,
      vehicle_id: vehicleId,
      duty_type: dutyType,
      start_time: new Date().toISOString(),
      end_time: null,
      status: 'ACTIVE',
      total_km: 0,
      notes,
      created_at: new Date().toISOString(),
    };
  }

  static async endDutyAsync(
    driverId: string,
    totalKm?: number,
    notes?: string,
    odometerReading?: number,
    entrySource?: EntrySource
  ): Promise<DutySession | null> {
    FleetStore.markDataChanged();
    const sessions = this.getDutySessions();
    let active = sessions.find((s) => s.driver_id === driverId && s.status === 'ACTIVE');
    if (!active && isDeviceOnline()) {
      const cloudActive = await this.getActiveDutySessionAsync(driverId);
      if (cloudActive) {
        active = cloudActive;
        sessions.unshift(cloudActive);
        setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
      }
    }
    const nowIso = new Date().toISOString();
    const today = getTodayDateIST();
    // Anchor shift odometer & Uber Daily KM to shift START date (IST), so post-midnight logouts count on the shift's start day
    const shiftDate = active?.start_time ? getDateISTFromTimestamp(active.start_time) : today;
    const parsedOdo =
      odometerReading !== undefined && odometerReading !== null && !isNaN(Number(odometerReading))
        ? parseFloat(Number(odometerReading).toFixed(1))
        : undefined;
    let parsedKm =
      totalKm !== undefined && totalKm !== null && !isNaN(Number(totalKm))
        ? Number(totalKm)
        : undefined;

    const driver = this.getDrivers().find((d) => d.id === driverId);
    const vehicleId = active?.vehicle_id || driver?.assigned_vehicle_id;

    if (active?.duty_type === 'UBER' && (parsedOdo === undefined || parsedOdo <= 0)) {
      throw new Error('Closing odometer reading is required to end Uber duty.');
    }

    const diffMs = active?.start_time ? new Date(nowIso).getTime() - new Date(active.start_time).getTime() : 0;
    const totalMinutes = Math.max(0, Math.floor(diffMs / (1000 * 60)));

    // Validation before saving odometer or Uber Daily KM
    const previousOdo = vehicleId ? await this.getPreviousVehicleOdometerAsync(vehicleId, shiftDate) : null;
    const activeStartOdo =
      active?.odometer_start !== undefined && active?.odometer_start !== null && Number(active.odometer_start) > 0
        ? Number(active.odometer_start)
        : null;
    const sameDayOdo = vehicleId
      ? this.getOdometerLogs().find((l) => l.vehicle_id === vehicleId && l.log_date === shiftDate)
      : undefined;
    const minBaselineReading = Math.max(
      previousOdo?.reading ?? 0,
      activeStartOdo ?? 0,
      Number(sameDayOdo?.closing_odometer ?? 0)
    );
    if (minBaselineReading > 0 && parsedOdo !== undefined && parsedOdo < minBaselineReading) {
      throw new Error(
        `Closing odometer (${parsedOdo.toLocaleString()} km) cannot be less than previous reading (${minBaselineReading.toLocaleString()} km)`
      );
    }

    // Separate Navy KM vs evening Uber KM when active shift has its own odometer_start
    const shiftBaselineForKm = activeStartOdo !== null ? activeStartOdo : (previousOdo ? previousOdo.reading : null);
    let candidateDailyKm = parsedKm;
    if (candidateDailyKm === undefined && parsedOdo !== undefined) {
      candidateDailyKm = shiftBaselineForKm !== null
        ? Math.max(0, parseFloat((parsedOdo - shiftBaselineForKm).toFixed(1)))
        : 0;
    }

    // Rule 1: Block if km > (closing odometer - baseline odometer)
    if (parsedKm !== undefined && parsedKm > 0) {
      let odoDiff: number | null = null;
      if (parsedOdo !== undefined && shiftBaselineForKm !== null) {
        odoDiff = Math.max(0, parseFloat((parsedOdo - shiftBaselineForKm).toFixed(1)));
      } else if (sameDayOdo && sameDayOdo.opening_odometer !== null && sameDayOdo.opening_odometer !== undefined) {
        odoDiff = Math.max(0, parseFloat((Number(sameDayOdo.closing_odometer) - Number(sameDayOdo.opening_odometer)).toFixed(1)));
      }
      if (odoDiff !== null && parsedKm > odoDiff + 0.01) {
        throw new Error(
          `Daily KM (${parsedKm.toFixed(1)} km) cannot exceed odometer difference (${odoDiff.toFixed(1)} km).`
        );
      }
    }

    // Rule 2: Block if a shift under 10 minutes has more than 5 km
    if (active && totalMinutes < 10 && candidateDailyKm !== undefined && candidateDailyKm > 5) {
      throw new Error(
        `Cannot save ${candidateDailyKm.toFixed(1)} km for a ${totalMinutes}-minute shift. Shifts under 10 minutes allow at most 5 km.`
      );
    }

    // Rule 3: For multiple Uber shifts on the same vehicle + date, only block if the SAME session already logged Daily KM;
    // if a second Uber shift closes later the same day, update the vehicle's existing Daily KM trip instead of trapping the driver open
    let existingDailyTripToUpdate: Trip | null = null;
    if (
      active?.duty_type === 'UBER' &&
      vehicleId &&
      (parsedOdo !== undefined || (parsedKm !== undefined && parsedKm > 0))
    ) {
      const deletedIds = getDeletedEntityIds();
      const sameDayDailyTrips = this.getTrips().filter(
        (t) =>
          !deletedIds.has(t.id) &&
          t.vehicle_id === vehicleId &&
          t.trip_date === shiftDate &&
          isDailyTotalKmNote(t.notes)
      );
      const exactSameSessionDup = sameDayDailyTrips.find((t) => t.duty_session_id === active.id);
      if (exactSameSessionDup) {
        throw new Error(
          `A Daily KM entry already exists for this shift on ${shiftDate}. Edit the existing entry instead.`
        );
      }
      if (sameDayDailyTrips.length > 0) {
        existingDailyTripToUpdate = sameDayDailyTrips[0];
      }
    }

    // Record daily vehicle odometer & calculate total day KM (closing - yesterday closing),
    // while keeping shift-level parsedKm separated for Navy vs Uber!
    if (parsedOdo !== undefined && vehicleId) {
      const odoResult = await this.recordVehicleOdometerAsync({
        vehicle_id: vehicleId,
        driver_id: driverId,
        duty_session_id: active?.id || null,
        log_date: shiftDate,
        closing_odometer: parsedOdo,
        source: 'LOGOUT',
        entry_source: entrySource || 'manual',
        notes: notes || `${(active?.duty_type || 'NAVY') === 'UBER' ? 'Uber' : 'Navy'} Final Logout Odometer`,
      });
      if (parsedKm === undefined) {
        if (activeStartOdo !== null) {
          parsedKm = Math.max(0, parseFloat((parsedOdo - activeStartOdo).toFixed(1)));
        } else if (odoResult.dailyKm > 0) {
          parsedKm = odoResult.dailyKm;
        }
      }
    }

    const isNavy = (active?.duty_type || 'NAVY') === 'NAVY';
    const navyRev = isNavy ? calculateNavyContractRevenue(totalMinutes, this.getNavyContractSettings()) : null;
    let queuedOffline = false;

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();

          const updatedNotes = notes
            ? (active?.notes ? `${active.notes} | ${notes}` : notes)
            : active?.notes;

          const corePayload: Record<string, any> = {
            end_time: nowIso,
            total_working_minutes: totalMinutes,
          };
          if (parsedKm !== undefined) corePayload.total_km = parsedKm;
          if (updatedNotes) corePayload.notes = updatedNotes;

          const fullPayload: Record<string, any> = { ...corePayload };
          if (parsedOdo !== undefined) fullPayload.odometer_end = parsedOdo;
          if (entrySource) fullPayload.entry_source = entrySource;
          if (navyRev) {
            fullPayload.base_revenue = navyRev.baseRevenue;
            fullPayload.extra_minutes = navyRev.extraMinutes;
            fullPayload.extra_revenue = navyRev.extraRevenue;
            fullPayload.total_revenue = navyRev.totalRevenue;
          }

          const runUpdate = async (payload: Record<string, any>) => {
            if (active?.id) {
              return supabase.from('duty_sessions').update(payload).eq('id', active.id);
            }
            return supabase.from('duty_sessions').update(payload).eq('driver_id', driverId).is('end_time', null);
          };

          const { error } = await runUpdate(fullPayload);
          if (error) {
            const retry = await runUpdate(corePayload);
            if (retry.error) {
              console.error('Supabase end duty update error:', retry.error);
              if ((retry.error as any).code) {
                throw new Error(`Could not end duty: the server refused it (${retry.error.message}). Please tell the admin.`);
              }
              queuedOffline = true;
            }
          }
        } catch (err: any) {
          if (err?.message?.startsWith('Could not end duty')) throw err;
          console.error('Supabase endDutyAsync error:', err);
          queuedOffline = true;
        }
      }
    }

    if (active) {
      active.status = 'COMPLETED';
      active.end_time = nowIso;
      active.total_working_minutes = totalMinutes;
      if (navyRev) {
        active.base_revenue = navyRev.baseRevenue;
        active.extra_minutes = navyRev.extraMinutes;
        active.extra_revenue = navyRev.extraRevenue;
        active.total_revenue = navyRev.totalRevenue;
      }
      if (parsedKm !== undefined) active.total_km = parsedKm;
      if (parsedOdo !== undefined) active.odometer_end = parsedOdo;
      if (entrySource === 'ai_scan') active.entry_source = 'ai_scan';
      if (notes) active.notes = active.notes ? `${active.notes} | ${notes}` : notes;
      setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);

      if (queuedOffline) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'END_DUTY',
          localEntityId: active.id,
          driverId,
          payload: {
            sessionId: active.id,
            endTime: nowIso,
            totalMinutes,
            totalKm: parsedKm,
            odometerEnd: parsedOdo,
            notes: active.notes,
            navyRev,
          },
        });
      }

      // If logging out of Uber with calculated shift KM run, record or update the Daily Total KM trip log
      if (active.duty_type === 'UBER' && parsedKm && parsedKm > 0) {
        const companies = this.getCompanies();
        const uberComp = companies.find((c) => (c.name || '').toLowerCase().includes('uber'));
        const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';
        const dailyNote = `Daily Total KM Run (Uber Shift: ${formatTimeIST(active.start_time)} - ${formatTimeIST(nowIso)})` + (parsedOdo !== undefined ? ` | Odo: ${parsedOdo}` : '') + (notes ? ` | ${notes}` : '');

        try {
          if (existingDailyTripToUpdate) {
            const odoDayLog = vehicleId
              ? this.getOdometerLogs().find((l) => l.vehicle_id === vehicleId && l.log_date === shiftDate)
              : undefined;
            const mergedKm =
              odoDayLog && odoDayLog.opening_odometer != null
                ? Math.max(Number(odoDayLog.daily_km || 0), Number(existingDailyTripToUpdate.total_km || 0) + parsedKm)
                : parseFloat((Number(existingDailyTripToUpdate.total_km || 0) + parsedKm).toFixed(1));
            await this.updateTripAsync(existingDailyTripToUpdate.id, {
              one_side_km: mergedKm,
              trip_type: 'TWO_SIDE',
              multiplier: 1,
              total_km: mergedKm,
              notes: dailyNote,
            });
          } else {
            await this.addTripAsync({
              driver_id: driverId,
              company_id: uberCompId,
              vehicle_id: active.vehicle_id,
              duty_session_id: active.id,
              one_side_km: parsedKm,
              // Pass TWO_SIDE + multiplier 1 because Supabase's trips trigger doubles ONE_SIDE rows (km_multiplier=2)
              trip_type: 'TWO_SIDE',
              multiplier: 1,
              total_km: parsedKm,
              trip_date: shiftDate,
              entry_source: entrySource || 'manual',
              notes: dailyNote,
            });
          }
        } catch (err) {
          console.warn('Auto-log Uber daily KM error:', err);
        }
      }
    }
    if (active && (active.duty_type || 'NAVY') === 'NAVY') {
      triggerLedgerSync({
        source_table: 'navy_duty_day',
        driver_id: active.driver_id,
        day_ist: shiftDate,
      });
    }
    return active || null;
  }

  static async updateDutySessionAsync(
    sessionId: string,
    updates: {
      duty_type?: DutyType;
      vehicle_id?: string | null;
      start_time?: string;
      end_time?: string | null;
      total_km?: number;
      notes?: string;
    }
  ): Promise<DutySession | null> {
    FleetStore.markDataChanged();
    const sessions = this.getDutySessions();
    const idx = sessions.findIndex((s) => s.id === sessionId);
    const existing = idx !== -1 ? sessions[idx] : undefined;

    const nextDutyType: DutyType = updates.duty_type || existing?.duty_type || 'NAVY';
    const nextStart = updates.start_time || existing?.start_time || new Date().toISOString();
    const nextEnd = updates.end_time !== undefined ? updates.end_time : (existing?.end_time || null);
    const nextSessionDate = getDateISTFromTimestamp(nextStart);
    const nextVehicleId = updates.vehicle_id !== undefined ? (updates.vehicle_id || undefined) : existing?.vehicle_id;
    const calc = calculateWorkingHours(nextStart, nextEnd);
    const totalMinutes = calc.totalMinutes;
    const navyRev = nextDutyType === 'NAVY' ? calculateNavyContractRevenue(totalMinutes, this.getNavyContractSettings()) : null;

    if (idx !== -1) {
      sessions[idx] = {
        ...sessions[idx],
        duty_type: nextDutyType,
        vehicle_id: nextVehicleId,
        start_time: nextStart,
        end_time: nextEnd,
        session_date: nextSessionDate,
        status: nextEnd ? 'COMPLETED' : 'ACTIVE',
        total_working_minutes: totalMinutes,
        total_km: updates.total_km !== undefined ? Number(updates.total_km) : sessions[idx].total_km,
        notes: updates.notes !== undefined ? updates.notes : sessions[idx].notes,
        base_revenue: navyRev ? navyRev.baseRevenue : undefined,
        extra_minutes: navyRev ? navyRev.extraMinutes : undefined,
        extra_revenue: navyRev ? navyRev.extraRevenue : undefined,
        total_revenue: navyRev ? navyRev.totalRevenue : undefined,
      };
      setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
    }

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const corePayload: Record<string, any> = {
          duty_type: nextDutyType,
          start_time: nextStart,
          end_time: nextEnd,
          session_date: nextSessionDate,
          total_working_minutes: totalMinutes,
        };
        if (updates.vehicle_id !== undefined) corePayload.vehicle_id = updates.vehicle_id || null;
        if (updates.total_km !== undefined) corePayload.total_km = Number(updates.total_km);
        if (updates.notes !== undefined) corePayload.notes = updates.notes || null;

        const fullPayload: Record<string, any> = {
          ...corePayload,
          base_revenue: navyRev ? navyRev.baseRevenue : null,
          extra_minutes: navyRev ? navyRev.extraMinutes : 0,
          extra_revenue: navyRev ? navyRev.extraRevenue : 0,
          total_revenue: navyRev ? navyRev.totalRevenue : null,
        };

        const { error } = await supabase.from('duty_sessions').update(fullPayload).eq('id', sessionId);
        if (error) {
          await supabase.from('duty_sessions').update(corePayload).eq('id', sessionId);
        }
      } catch (err) {
        console.error('Supabase updateDutySessionAsync error:', err);
      }
    }

    if (existing?.driver_id && existing.start_time) {
      triggerLedgerSync({
        source_table: 'navy_duty_day',
        driver_id: existing.driver_id,
        start_time: existing.start_time,
      });
    }
    if (idx !== -1 && sessions[idx]?.driver_id) {
      triggerLedgerSync({
        source_table: 'navy_duty_day',
        driver_id: sessions[idx].driver_id,
        day_ist: nextSessionDate,
      });
    }

    return idx !== -1 ? sessions[idx] : null;
  }

  static async createManualDutySessionAsync(params: {
    driver_id: string;
    vehicle_id?: string | null;
    duty_type?: DutyType;
    session_date: string; // YYYY-MM-DD (IST)
    start_time: string; // ISO string
    end_time: string; // ISO string
    total_km?: number;
    notes?: string;
  }): Promise<DutySession> {
    FleetStore.markDataChanged();
    const dutyType: DutyType = params.duty_type || 'NAVY';
    const calc = calculateWorkingHours(params.start_time, params.end_time);
    const totalMinutes = calc.totalMinutes;
    const navyRev = dutyType === 'NAVY' ? calculateNavyContractRevenue(totalMinutes, this.getNavyContractSettings()) : null;

    const newSession: DutySession = {
      id: generateUUID(),
      driver_id: params.driver_id,
      vehicle_id: params.vehicle_id || undefined,
      duty_type: dutyType,
      session_date: params.session_date,
      start_time: params.start_time,
      end_time: params.end_time,
      status: 'COMPLETED',
      total_km: Number(params.total_km || 0),
      total_working_minutes: totalMinutes,
      base_revenue: navyRev ? navyRev.baseRevenue : undefined,
      extra_minutes: navyRev ? navyRev.extraMinutes : undefined,
      extra_revenue: navyRev ? navyRev.extraRevenue : undefined,
      total_revenue: navyRev ? navyRev.totalRevenue : undefined,
      notes: params.notes?.trim() || undefined,
      created_at: new Date().toISOString(),
    };

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        // Ensure driver exists in drivers table to avoid FK failures
        const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', params.driver_id).maybeSingle();
        if (!drvCheck) {
          const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', params.driver_id).maybeSingle();
          if (!drvUserCheck) {
            await supabase.from('drivers').insert({
              id: params.driver_id,
              user_id: params.driver_id,
              driver_id_code: 'DRV-' + params.driver_id.slice(0, 6).toUpperCase(),
              status: 'ACTIVE',
            }).then(() => null, () => null);
          }
        }

        const payload: Record<string, any> = {
          id: newSession.id,
          driver_id: newSession.driver_id,
          vehicle_id: newSession.vehicle_id || null,
          duty_type: newSession.duty_type,
          session_date: newSession.session_date,
          start_time: newSession.start_time,
          end_time: newSession.end_time,
          total_working_minutes: newSession.total_working_minutes,
          total_km: newSession.total_km,
          notes: newSession.notes || null,
          base_revenue: navyRev ? navyRev.baseRevenue : null,
          extra_minutes: navyRev ? navyRev.extraMinutes : 0,
          extra_revenue: navyRev ? navyRev.extraRevenue : 0,
          total_revenue: navyRev ? navyRev.totalRevenue : null,
        };

        const { data, error } = await supabase.from('duty_sessions').insert(payload).select().single();
        if (error) {
          throw new Error(error.message || 'Failed to save Navy duty session to cloud');
        }
        if (data?.id) newSession.id = data.id;
      } catch (err) {
        console.error('Supabase createManualDutySessionAsync error:', err);
        throw err;
      }
    }

    const sessions = this.getDutySessions();
    sessions.unshift(newSession);
    setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
    if (newSession.duty_type === 'NAVY') {
      triggerLedgerSync({
        source_table: 'navy_duty_day',
        driver_id: newSession.driver_id,
        day_ist: newSession.session_date || getDateISTFromTimestamp(newSession.start_time),
      });
    }
    return newSession;
  }

  static async deleteDutySessionAsync(sessionId: string): Promise<void> {
    FleetStore.markDataChanged();
    const prevSession = this.getDutySessions().find((s) => s.id === sessionId);
    markEntityDeleted(sessionId);
    const sessions = this.getDutySessions().filter((s) => s.id !== sessionId);
    setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        await supabase.from('duty_sessions').delete().eq('id', sessionId);
      } catch (err) {
        console.warn('Supabase deleteDutySessionAsync error:', err);
      }
    }
    if (prevSession && (prevSession.duty_type || 'NAVY') === 'NAVY') {
      triggerLedgerSync({
        source_table: 'navy_duty_day',
        driver_id: prevSession.driver_id,
        start_time: prevSession.start_time,
      });
    }
  }

  static endDuty(driverId: string, totalKm?: number, notes?: string): DutySession | null {
    this.endDutyAsync(driverId, totalKm, notes);
    const sessions = this.getDutySessions();
    const active = sessions.find((s) => s.driver_id === driverId && s.status === 'ACTIVE');
    if (active) {
      active.status = 'COMPLETED';
      active.end_time = new Date().toISOString();
      if (totalKm !== undefined && !isNaN(Number(totalKm))) active.total_km = Number(totalKm);
      setItem(STORAGE_KEYS.DUTY_SESSIONS, sessions);
    }
    return active || null;
  }

  // Trips (Cloud-First)
  static getTrips(): Trip[] {
    const deletedIds = getDeletedEntityIds();
    const trips = getItem<Trip[]>(STORAGE_KEYS.TRIPS, INITIAL_TRIPS);
    const seen = new Set<string>();
    return trips.filter((t) => {
      if (deletedIds.has(t.id)) return false;
      const isUber = t.notes && String(t.notes).includes('[UBER_EARNINGS:');
      const sig = isUber
        ? `uber_${t.driver_id}_${t.trip_date}_${t.notes}`
        : `trip_${t.driver_id}_${t.company_id}_${t.trip_date}_${t.trip_time}_${t.one_side_km}`;
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
  }

  static async fetchTripsAsync(): Promise<Trip[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getTrips();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase.from('trips').select('*').order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const seenSignatures = new Set<string>();
        const cloudTrips: Trip[] = [];
        for (const row of data) {
          if (deletedIds.has(row.id)) continue;
          const isUber = row.notes && String(row.notes).includes('[UBER_EARNINGS:');
          const sig = isUber
            ? `uber_${row.driver_id}_${row.trip_date}_${row.notes}`
            : `trip_${row.driver_id}_${row.company_id}_${row.trip_date}_${row.trip_time}_${row.entered_km}`;
          if (seenSignatures.has(sig)) continue;
          seenSignatures.add(sig);

          cloudTrips.push({
            id: row.id,
            driver_id: row.driver_id,
            company_id: row.company_id,
            vehicle_id: row.vehicle_id,
            duty_session_id: row.duty_session_id,
            one_side_km: Number(row.entered_km || row.one_side_km || 0),
            trip_type: row.trip_type || 'ONE_SIDE',
            multiplier: (Number(row.km_multiplier) === 1 || row.trip_type === 'TWO_SIDE' ? 1 : 2) as (1 | 2),
            total_km: Number(row.total_km || 0),
            trip_date: row.trip_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST()),
            trip_time: row.trip_time || undefined,
            notes: row.notes,
            source: row.source || undefined,
            regularisation_request_id: row.regularisation_request_id || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            created_at: row.created_at || new Date().toISOString(),
          });
        }
        setItem(STORAGE_KEYS.TRIPS, cloudTrips);
        return cloudTrips;
      }
    } catch (err) {
      console.error('Supabase fetchTripsAsync error:', err);
    }
    return this.getTrips();
  }

  /**
   * Resolves the YYYY-MM-DD shift START date in Asia/Kolkata from a duty_session_id
   * or an active shift for driverId, falling back to today's IST date.
   */
  private static resolveShiftDateIST(driverId?: string | null, dutySessionId?: string | null): string {
    const sessions = this.getDutySessions();
    const matched = dutySessionId
      ? sessions.find((s) => s.id === dutySessionId)
      : driverId
        ? sessions.find((s) => s.driver_id === driverId && s.status === 'ACTIVE')
        : undefined;
    return matched?.start_time ? getDateISTFromTimestamp(matched.start_time) : getTodayDateIST();
  }

  static async addTripAsync(trip: Omit<Trip, 'id' | 'created_at'> & { created_at?: string }): Promise<Trip> {
    FleetStore.markDataChanged();
    const newId = generateUUID();
    const today = trip.trip_date || this.resolveShiftDateIST(trip.driver_id, trip.duty_session_id);
    const currentTime24 = trip.trip_time || getCurrentTime24IST();
    const nowIso = new Date().toISOString();
    const isDailyKmEntry = isDailyTotalKmNote(trip.notes);
    const effectiveTripKm = Number(trip.total_km ?? trip.one_side_km ?? 0);

    if (isDailyKmEntry && trip.vehicle_id) {
      const deletedIds = getDeletedEntityIds();
      const sameDayOdo = this.getOdometerLogs().find(
        (l) => l.vehicle_id === trip.vehicle_id && l.log_date === today
      );
      if (sameDayOdo && sameDayOdo.opening_odometer !== null && sameDayOdo.opening_odometer !== undefined) {
        const odoDiff = Math.max(
          0,
          parseFloat((Number(sameDayOdo.closing_odometer) - Number(sameDayOdo.opening_odometer)).toFixed(1))
        );
        if (effectiveTripKm > odoDiff + 0.01) {
          throw new Error(
            `Daily KM (${effectiveTripKm.toFixed(1)} km) cannot exceed odometer difference (${odoDiff.toFixed(1)} km).`
          );
        }
      }

      const hasLocalDuplicate = this.getTrips().some(
        (t) =>
          !deletedIds.has(t.id) &&
          t.vehicle_id === trip.vehicle_id &&
          t.trip_date === today &&
          isDailyTotalKmNote(t.notes)
      );
      if (hasLocalDuplicate) {
        throw new Error(
          `A Daily KM entry already exists for this vehicle on ${today}. Delete or edit the existing entry instead of logging a second one.`
        );
      }

      if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
        const supabaseCheck = createClient();
        const { data: existingDailyRows } = await supabaseCheck
          .from('trips')
          .select('id, notes')
          .eq('vehicle_id', trip.vehicle_id)
          .eq('trip_date', today);
        const hasCloudDuplicate = (existingDailyRows || []).some(
          (row: any) => !deletedIds.has(row.id) && isDailyTotalKmNote(row.notes)
        );
        if (hasCloudDuplicate) {
          throw new Error(
            `A Daily KM entry already exists for this vehicle on ${today}. Delete or edit the existing entry instead of logging a second one.`
          );
        }
      }
    }

    const newTrip: Trip = {
      ...trip,
      id: newId,
      entry_source: trip.entry_source || 'manual',
      trip_date: today,
      trip_time: currentTime24,
      created_at: trip.created_at || nowIso,
    };

    let queuedTripOffline = false;
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedTripOffline = true;
      } else {
        try {
          const supabase = createClient();

          // Ensure driver exists in drivers table to satisfy foreign key constraint
          const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', newTrip.driver_id).maybeSingle();
          if (!drvCheck) {
            const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', newTrip.driver_id).maybeSingle();
            if (!drvUserCheck) {
              await supabase.from('drivers').insert({
                id: newTrip.driver_id,
                user_id: newTrip.driver_id,
                driver_id_code: 'DRV-' + newTrip.driver_id.slice(0, 6).toUpperCase(),
                status: 'ACTIVE',
              }).then(() => null, () => null);
            }
          }

          const coreTripInsert = {
            id: newTrip.id,
            driver_id: newTrip.driver_id,
            company_id: newTrip.company_id,
            vehicle_id: newTrip.vehicle_id || null,
            entered_km: newTrip.one_side_km,
            trip_type: newTrip.trip_type,
            km_multiplier: newTrip.multiplier || (newTrip.trip_type === 'TWO_SIDE' ? 1 : 2),
            total_km: newTrip.total_km,
            trip_date: today,
            trip_time: currentTime24,
            created_at: nowIso,
            notes: newTrip.notes || null,
          };
          let { data, error } = await supabase
            .from('trips')
            .insert({ ...coreTripInsert, entry_source: newTrip.entry_source || 'manual' })
            .select()
            .single();
          if (error) {
            const retryTrip = await supabase.from('trips').insert(coreTripInsert).select().single();
            data = retryTrip.data;
            error = retryTrip.error;
          }

          if (error) {
            console.warn('Supabase trip insert queued offline:', error.message);
            queuedTripOffline = true;
          } else if (data) {
            newTrip.id = data.id;
            newTrip.trip_time = data.trip_time || newTrip.trip_time;
            newTrip.created_at = data.created_at || newTrip.created_at;
          }
        } catch (err) {
          console.warn('Supabase addTripAsync offline fallback:', err);
          queuedTripOffline = true;
        }
      }
    }

    const trips = this.getTrips();
    trips.unshift(newTrip);
    setItem(STORAGE_KEYS.TRIPS, trips);

    if (queuedTripOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_TRIP',
        localEntityId: newTrip.id,
        driverId: newTrip.driver_id,
        payload: { trip: newTrip },
      });
    }

    return newTrip;
  }

  static addTrip(trip: Omit<Trip, 'id' | 'created_at'> & { created_at?: string }): Trip {
    this.addTripAsync(trip).catch((err) => console.error('addTrip fallback error:', err));
    const trips = this.getTrips();
    const newTrip: Trip = {
      ...trip,
      id: generateUUID(),
      trip_time: trip.trip_time || getCurrentTime24IST(),
      created_at: new Date().toISOString(),
    };
    trips.unshift(newTrip);
    setItem(STORAGE_KEYS.TRIPS, trips);
    return newTrip;
  }

  static async updateTripAsync(
    tripId: string,
    updates: {
      driver_id?: string;
      company_id?: string;
      vehicle_id?: string;
      one_side_km?: number;
      trip_type?: TripType;
      multiplier?: 1 | 2;
      total_km?: number;
      trip_date?: string;
      trip_time?: string;
      entry_source?: EntrySource;
      notes?: string;
    }
  ): Promise<Trip | null> {
    FleetStore.markDataChanged();
    const cleanId = tripId.startsWith('uber-') ? tripId.replace('uber-', '') : tripId;
    const trips = this.getTrips();
    const idx = trips.findIndex((t) => t.id === cleanId || t.id === tripId);

    let updatedTrip: Trip | null = null;
    if (idx !== -1) {
      const current = trips[idx];
      const newMultiplier = (updates.multiplier ?? (updates.trip_type ? (updates.trip_type === 'ONE_SIDE' ? 2 : 1) : current.multiplier)) as (1 | 2);
      const newOneSide = updates.one_side_km !== undefined ? updates.one_side_km : current.one_side_km;
      const newTotalKm = updates.total_km !== undefined
        ? updates.total_km
        : parseFloat((newOneSide * newMultiplier).toFixed(2));

      updatedTrip = {
        ...current,
        ...updates,
        multiplier: newMultiplier,
        one_side_km: newOneSide,
        total_km: newTotalKm,
      };
      trips[idx] = updatedTrip;
      setItem(STORAGE_KEYS.TRIPS, trips);
    } else {
      const multiplier = (updates.multiplier ?? (updates.trip_type ? (updates.trip_type === 'ONE_SIDE' ? 2 : 1) : 2)) as (1 | 2);
      const oneSide = updates.one_side_km ?? 0;
      const totalKm = updates.total_km !== undefined ? updates.total_km : parseFloat((oneSide * multiplier).toFixed(2));
      updatedTrip = {
        id: cleanId,
        driver_id: updates.driver_id || '',
        company_id: updates.company_id || '',
        vehicle_id: updates.vehicle_id,
        one_side_km: oneSide,
        trip_type: updates.trip_type || 'ONE_SIDE',
        multiplier,
        total_km: totalKm,
        trip_date: updates.trip_date || getTodayDateIST(),
        notes: updates.notes,
        created_at: new Date().toISOString(),
      };
      trips.unshift(updatedTrip);
      setItem(STORAGE_KEYS.TRIPS, trips);
    }

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const multiplier = updates.multiplier ?? (updates.trip_type ? (updates.trip_type === 'ONE_SIDE' ? 2 : 1) : undefined);
        const enteredKm = updates.one_side_km;
        const totalKm = updates.total_km !== undefined
          ? updates.total_km
          : (enteredKm !== undefined && multiplier !== undefined ? parseFloat((enteredKm * multiplier).toFixed(2)) : undefined);

        // Ensure driver exists in drivers table to avoid foreign key violation
        if (updates.driver_id) {
          const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', updates.driver_id).maybeSingle();
          if (!drvCheck) {
            const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', updates.driver_id).maybeSingle();
            if (!drvUserCheck) {
              await supabase.from('drivers').insert({
                id: updates.driver_id,
                user_id: updates.driver_id,
                driver_id_code: 'DRV-' + updates.driver_id.slice(0, 6).toUpperCase(),
                status: 'ACTIVE',
              });
            }
          }
        }

        const cleanVehicleId = updates.vehicle_id && updates.vehicle_id !== 'null' && updates.vehicle_id !== 'undefined' ? updates.vehicle_id : null;
        const cleanNotes = updates.notes && updates.notes.trim() ? updates.notes.trim() : null;

        const payload: Record<string, any> = {};
        if (updates.driver_id) payload.driver_id = updates.driver_id;
        if (updates.company_id) payload.company_id = updates.company_id;
        if (updates.vehicle_id !== undefined) payload.vehicle_id = cleanVehicleId;
        if (enteredKm !== undefined) {
          payload.entered_km = enteredKm;
        }
        if (updates.trip_type) payload.trip_type = updates.trip_type;
        if (multiplier !== undefined) {
          payload.km_multiplier = multiplier;
        }
        if (totalKm !== undefined) payload.total_km = totalKm;
        if (updates.trip_date) payload.trip_date = updates.trip_date;
        if (updates.trip_time) payload.trip_time = updates.trip_time;
        if (updates.entry_source) payload.entry_source = updates.entry_source;
        if (updates.notes !== undefined) payload.notes = cleanNotes;

        let { error } = await supabase.from('trips').update(payload).eq('id', cleanId);
        if (error && (error.message?.includes('entered_km') || error.message?.includes('km_multiplier') || error.message?.includes('entry_source'))) {
          // Graceful fallback for alternative schemas with one_side_km / multiplier / no entry_source
          const fallbackPayload: Record<string, any> = { ...payload };
          delete fallbackPayload.entry_source;
          if ('entered_km' in fallbackPayload) {
            fallbackPayload.one_side_km = fallbackPayload.entered_km;
            delete fallbackPayload.entered_km;
          }
          if ('km_multiplier' in fallbackPayload) {
            fallbackPayload.multiplier = fallbackPayload.km_multiplier;
            delete fallbackPayload.km_multiplier;
          }
          const retry = await supabase.from('trips').update(fallbackPayload).eq('id', cleanId);
          error = retry.error;
        }

        if (error) {
          console.error('Supabase updateTripAsync error:', error);
          throw error;
        }

        // Also check if this was an uber_earnings entry
        try {
          const { data: uCheck } = await supabase.from('uber_earnings').select('id').eq('id', cleanId).maybeSingle();
          if (uCheck) {
            const uPayload: Record<string, any> = {};
            if (updates.driver_id) uPayload.driver_id = updates.driver_id;
            if (updates.vehicle_id !== undefined) uPayload.vehicle_id = cleanVehicleId;
            if (updates.trip_date) uPayload.earnings_date = updates.trip_date;
            if (updates.total_km !== undefined) uPayload.amount = updates.total_km;
            if (updates.notes !== undefined) uPayload.notes = cleanNotes;
            await supabase.from('uber_earnings').update(uPayload).eq('id', cleanId);
          }
        } catch {
          // ignore non-critical uber table check
        }

        // Keep local uber earnings in sync if this was an Uber entry
        const ubers = this.getUberEarnings();
        const uIdx = ubers.findIndex((u) => u.id === cleanId || u.id === tripId);
        if (uIdx !== -1) {
          ubers[uIdx] = {
            ...ubers[uIdx],
            driver_id: updates.driver_id || ubers[uIdx].driver_id,
            vehicle_id: cleanVehicleId || undefined,
            earnings_date: updates.trip_date || ubers[uIdx].earnings_date,
            amount: updates.total_km !== undefined ? updates.total_km : ubers[uIdx].amount,
            notes: cleanNotes || undefined,
          };
          setItem(STORAGE_KEYS.UBER_EARNINGS, ubers);
        }
      } catch (err) {
        console.error('Failed to update trip in cloud:', err);
        throw err;
      }
    }

    return updatedTrip;
  }

  static async deleteTripAsync(tripId: string): Promise<boolean> {
    FleetStore.markDataChanged();
    const cleanId = tripId.startsWith('uber-') ? tripId.replace('uber-', '') : (tripId.startsWith('fuel-') ? tripId.replace('fuel-', '') : tripId);
    markEntityDeleted(cleanId);
    markEntityDeleted(tripId);
    const trips = this.getTrips().filter((t) => t.id !== cleanId && t.id !== tripId);
    setItem(STORAGE_KEYS.TRIPS, trips);

    const ubers = this.getUberEarnings().filter((u) => u.id !== cleanId && u.id !== tripId);
    setItem(STORAGE_KEYS.UBER_EARNINGS, ubers);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        await Promise.all([
          supabase.from('trips').delete().eq('id', cleanId),
          supabase.from('uber_earnings').delete().eq('id', cleanId).then(() => null, () => null),
        ]);
        return true;
      } catch (err) {
        console.error('Supabase deleteTripAsync error:', err);
        return false;
      }
    }
    return true;
  }

  // Fuel Logs (Cloud-First)
  static getFuelLogs(): FuelLog[] {
    const deletedIds = getDeletedEntityIds();
    const fuels = getItem<FuelLog[]>(STORAGE_KEYS.FUEL_LOGS, INITIAL_FUEL_LOGS);
    const seen = new Set<string>();
    return fuels.filter((f) => {
      if (deletedIds.has(f.id)) return false;
      const sig = `${f.driver_id}_${f.log_date}_${f.fuel_type}_${f.amount}`;
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
  }

  static async fetchFuelLogsAsync(): Promise<FuelLog[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getFuelLogs();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase.from('fuel_expenses').select('*').order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const cloudFuel: FuelLog[] = data
          .filter((row: any) => !deletedIds.has(row.id))
          .map((row: any) => {
            let liters = row.liters_or_kg || row.quantity;
            let cleanNotes = row.notes;
            if (!liters && row.notes) {
              const lMatch = String(row.notes).match(/^([\d.]+)\s*(?:L|Kg|L\/Kg)\s*(?:\|\s*(.*))?$/i);
              if (lMatch) {
                liters = parseFloat(lMatch[1]);
                cleanNotes = lMatch[2] || undefined;
              }
            }
            return {
              id: row.id,
              driver_id: row.driver_id,
              vehicle_id: row.vehicle_id,
              duty_session_id: row.duty_session_id,
              fuel_type: row.fuel_type || 'CNG',
              amount: Number(row.amount || 0),
              liters_or_kg: liters || null,
              odometer_reading:
                row.odometer_reading !== null && row.odometer_reading !== undefined
                  ? Number(row.odometer_reading)
                  : null,
              fuel_station_name: row.fuel_station_name || null,
              bill_number: row.bill_number || null,
              log_date: row.expense_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST()),
              notes: cleanNotes,
              entry_source: (row.entry_source as EntrySource) || 'manual',
              edit_history: Array.isArray(row.edit_history) ? row.edit_history : undefined,
              created_at: row.created_at || new Date().toISOString(),
            };
          });
        setItem(STORAGE_KEYS.FUEL_LOGS, cloudFuel);
        return cloudFuel;
      }
    } catch (err) {
      console.error('Supabase fetchFuelLogsAsync error:', err);
    }
    return this.getFuelLogs();
  }

  static async addFuelLogAsync(fuel: Omit<FuelLog, 'id' | 'created_at'> & { created_at?: string }): Promise<FuelLog> {
    FleetStore.markDataChanged();
    const newId = generateUUID();
    const today = fuel.log_date || this.resolveShiftDateIST(fuel.driver_id, fuel.duty_session_id);
    const parsedOdo =
      fuel.odometer_reading !== undefined && fuel.odometer_reading !== null && !isNaN(Number(fuel.odometer_reading))
        ? parseFloat(Number(fuel.odometer_reading).toFixed(1))
        : null;

    if (parsedOdo !== null && parsedOdo > 0 && fuel.vehicle_id) {
      const prevOdo = await this.getPreviousVehicleOdometerAsync(fuel.vehicle_id, today);
      const veh = this.getVehicles().find((v) => v.id === fuel.vehicle_id);
      const allVehLogs = this.getOdometerLogs().filter((l) => l.vehicle_id === fuel.vehicle_id);
      const sameDayLog = allVehLogs.find((l) => l.log_date === today);
      const hasNewerLogs = allVehLogs.some((l) => l.log_date > today);
      const minReading = Math.max(
        prevOdo?.reading ?? 0,
        Number(sameDayLog?.closing_odometer ?? 0),
        hasNewerLogs ? 0 : Number(veh?.current_odometer ?? 0)
      );
      if (minReading > 0 && parsedOdo < minReading) {
        throw new Error(
          `Odometer at fill (${parsedOdo.toLocaleString()} km) cannot be less than last reading (${minReading.toLocaleString()} km)`
        );
      }
      const nextLogs = allVehLogs
        .filter((l) => l.log_date > today)
        .sort((a, b) => (a.log_date > b.log_date ? 1 : -1));
      if (nextLogs.length > 0 && parsedOdo > Number(nextLogs[0].closing_odometer)) {
        throw new Error(
          `Odometer at fill (${parsedOdo.toLocaleString()} km) cannot exceed next day (${nextLogs[0].log_date}) reading (${Number(nextLogs[0].closing_odometer).toLocaleString()} km)`
        );
      }
    }

    const newFuel: FuelLog = {
      ...fuel,
      id: newId,
      odometer_reading: parsedOdo,
      fuel_station_name: fuel.fuel_station_name?.trim() || null,
      bill_number: fuel.bill_number?.trim() || null,
      entry_source: fuel.entry_source || 'manual',
      edit_history: fuel.edit_history || [],
      log_date: today,
      created_at: fuel.created_at || new Date().toISOString(),
    };

    let queuedOffline = false;
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();

          // Ensure driver exists in drivers table
          const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', newFuel.driver_id).maybeSingle();
          if (!drvCheck) {
            const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', newFuel.driver_id).maybeSingle();
            if (!drvUserCheck) {
              await supabase.from('drivers').insert({
                id: newFuel.driver_id,
                user_id: newFuel.driver_id,
                driver_id_code: 'DRV-' + newFuel.driver_id.slice(0, 6).toUpperCase(),
                status: 'ACTIVE',
              });
            }
          }

          const stationAndBill = [
            newFuel.fuel_station_name ? `Station: ${newFuel.fuel_station_name}` : '',
            newFuel.bill_number ? `Bill#: ${newFuel.bill_number}` : '',
            newFuel.notes || '',
          ]
            .filter(Boolean)
            .join(' | ');
          const cleanNotes = newFuel.liters_or_kg
            ? (stationAndBill ? `${newFuel.liters_or_kg} L/Kg | ${stationAndBill}` : `${newFuel.liters_or_kg} L/Kg`)
            : (stationAndBill || null);

          const coreInsert = {
            id: newFuel.id,
            driver_id: newFuel.driver_id,
            vehicle_id: newFuel.vehicle_id || null,
            fuel_type: newFuel.fuel_type || 'CNG',
            amount: newFuel.amount,
            expense_date: today,
            created_at: newFuel.created_at,
            notes: cleanNotes,
          };
          const fullInsert: Record<string, any> = {
            ...coreInsert,
            entry_source: newFuel.entry_source || 'manual',
            ...(parsedOdo !== null ? { odometer_reading: parsedOdo } : {}),
            ...(newFuel.fuel_station_name ? { fuel_station_name: newFuel.fuel_station_name } : {}),
            ...(newFuel.bill_number ? { bill_number: newFuel.bill_number } : {}),
          };

          let { data, error } = await supabase.from('fuel_expenses').insert(fullInsert).select().single();
          if (error) {
            const retry = await supabase.from('fuel_expenses').insert(coreInsert).select().single();
            data = retry.data;
            error = retry.error;
          }

          if (error) {
            console.error('Supabase direct fuel insert error:', error);
            queuedOffline = true;
          } else if (data) {
            newFuel.id = data.id;
            newFuel.created_at = data.created_at || newFuel.created_at;
          }
        } catch (err) {
          console.warn('Supabase addFuelLogAsync offline fallback:', err);
          queuedOffline = true;
        }
      }
    }

    const fuelLogs = this.getFuelLogs();
    fuelLogs.unshift(newFuel);
    setItem(STORAGE_KEYS.FUEL_LOGS, fuelLogs);

    if (queuedOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_FUEL',
        localEntityId: newFuel.id,
        driverId: newFuel.driver_id,
        payload: { fuel: newFuel },
      });
    }

    if (!queuedOffline) {
      triggerLedgerSync({ source_table: 'fuel_expenses', source_id: newFuel.id });
    }

    return newFuel;
  }

  static async updateFuelLogAsync(
    id: string,
    updates: Partial<FuelLog>,
    editor?: { id: string; name?: string; role: 'ADMIN' | 'DRIVER' }
  ): Promise<FuelLog | null> {
    FleetStore.markDataChanged();
    const cleanId = id.startsWith('fuel-') ? id.replace('fuel-', '') : id;
    const all = this.getFuelLogs();
    const idx = all.findIndex((f) => f.id === cleanId || f.id === id);
    if (idx === -1) return null;
    const existing = all[idx];

    if (editor?.role === 'DRIVER' && !canDriverModifyEntry(existing.created_at, existing.driver_id, editor.id)) {
      throw new Error('Entries older than 24 hours are read-only for drivers.');
    }

    const nextHistory = appendEditHistory(existing.edit_history, {
      edited_by: editor?.id || existing.driver_id,
      edited_by_name: editor?.name,
      edited_by_role: editor?.role || 'DRIVER',
      summary: `Updated fuel (${updates.fuel_type ?? existing.fuel_type}, ₹${updates.amount ?? existing.amount})`,
      previous: {
        fuel_type: existing.fuel_type,
        amount: existing.amount,
        liters_or_kg: existing.liters_or_kg,
        odometer_reading: existing.odometer_reading,
      },
    });

    const updated: FuelLog = {
      ...existing,
      ...updates,
      edit_history: nextHistory,
    };
    all[idx] = updated;
    setItem(STORAGE_KEYS.FUEL_LOGS, all);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'UPDATE_FUEL',
          localEntityId: cleanId,
          driverId: updated.driver_id,
          payload: { fuel: updated },
        });
      } else {
        try {
          const supabase = createClient();
          const cleanNotes = updated.liters_or_kg
            ? (updated.notes ? `${updated.liters_or_kg} L/Kg | ${updated.notes}` : `${updated.liters_or_kg} L/Kg`)
            : (updated.notes || null);
          const corePayload = {
            fuel_type: updated.fuel_type,
            amount: updated.amount,
            expense_date: updated.log_date,
            notes: cleanNotes,
          };
          const fullPayload = {
            ...corePayload,
            odometer_reading: updated.odometer_reading ?? null,
            fuel_station_name: updated.fuel_station_name ?? null,
            bill_number: updated.bill_number ?? null,
            entry_source: updated.entry_source || 'manual',
            edit_history: nextHistory,
          };
          const { error } = await supabase.from('fuel_expenses').update(fullPayload).eq('id', cleanId);
          if (error) {
            await supabase.from('fuel_expenses').update(corePayload).eq('id', cleanId);
          }
          triggerLedgerSync({ source_table: 'fuel_expenses', source_id: cleanId });
        } catch (err) {
          console.warn('Supabase updateFuelLogAsync offline fallback:', err);
          enqueueOfflineAction({
            id: generateUUID(),
            kind: 'UPDATE_FUEL',
            localEntityId: cleanId,
            driverId: updated.driver_id,
            payload: { fuel: updated },
          });
        }
      }
    }
    return updated;
  }

  static addFuelLog(fuel: Omit<FuelLog, 'id' | 'created_at'> & { created_at?: string }): FuelLog {
    this.addFuelLogAsync(fuel).catch((err) => console.error('addFuelLog fallback error:', err));
    const fuelLogs = this.getFuelLogs();
    const newFuel: FuelLog = {
      ...fuel,
      id: generateUUID(),
      created_at: fuel.created_at || new Date().toISOString(),
    };
    fuelLogs.unshift(newFuel);
    setItem(STORAGE_KEYS.FUEL_LOGS, fuelLogs);

    return newFuel;
  }

  static async deleteFuelLogAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    const cleanId = id.startsWith('fuel-') ? id.replace('fuel-', '') : id;
    markEntityDeleted(cleanId);
    markEntityDeleted(id);
    const fuelLogs = this.getFuelLogs().filter((f) => f.id !== cleanId && f.id !== id);
    setItem(STORAGE_KEYS.FUEL_LOGS, fuelLogs);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_FUEL',
          localEntityId: cleanId,
          driverId: '',
          payload: { id: cleanId },
        });
        return true;
      }
      try {
        const supabase = createClient();
        if (cleanId.includes('_')) {
          const [drvId, expDate] = cleanId.split('_');
          await supabase.from('fuel_expenses').delete().eq('driver_id', drvId).eq('expense_date', expDate);
        } else {
          await supabase.from('fuel_expenses').delete().eq('id', cleanId);
          triggerLedgerSync({ source_table: 'fuel_expenses', source_id: cleanId });
        }
        return true;
      } catch (err) {
        console.error('Supabase deleteFuelLogAsync error:', err);
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_FUEL',
          localEntityId: cleanId,
          driverId: '',
          payload: { id: cleanId },
        });
        return false;
      }
    }
    return true;
  }

  // ==========================================
  // VEHICLE ODOMETER LOGS & DAILY KM TRACKING
  // ==========================================
  static getOdometerLogs(): VehicleOdometerLog[] {
    const deletedIds = getDeletedEntityIds();
    const logs = getItem<VehicleOdometerLog[]>(STORAGE_KEYS.ODOMETER_LOGS, []);
    const byVehicleDate = new Map<string, VehicleOdometerLog>();
    for (const l of logs) {
      if (!l || !l.id || deletedIds.has(l.id) || !l.vehicle_id || !l.log_date) continue;
      const key = `${l.vehicle_id}_${l.log_date}`;
      const existing = byVehicleDate.get(key);
      if (!existing || (l.updated_at || l.created_at) >= (existing.updated_at || existing.created_at)) {
        byVehicleDate.set(key, l);
      }
    }
    return Array.from(byVehicleDate.values()).sort((a, b) =>
      b.log_date > a.log_date ? 1 : b.log_date < a.log_date ? -1 : 0
    );
  }

  static async fetchOdometerLogsAsync(): Promise<VehicleOdometerLog[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getOdometerLogs();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('vehicle_odometer_logs')
        .select('*')
        .order('log_date', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const mapped: VehicleOdometerLog[] = data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id || null,
            duty_session_id: row.duty_session_id || null,
            log_date: row.log_date,
            opening_odometer:
              row.opening_odometer !== null && row.opening_odometer !== undefined
                ? Number(row.opening_odometer)
                : null,
            closing_odometer: Number(row.closing_odometer || 0),
            daily_km: Number(row.daily_km || 0),
            source: (row.source as OdometerLogSource) || 'LOGOUT',
            regularisation_request_id: row.regularisation_request_id || null,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            notes: row.notes || undefined,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.ODOMETER_LOGS, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('Supabase fetchOdometerLogsAsync fallback to local:', err);
    }
    return this.getOdometerLogs();
  }

  static getPreviousVehicleOdometer(
    vehicleId: string,
    targetDate: string = getTodayDateIST()
  ): PreviousOdometerResult | null {
    const vehicle = this.getVehicles().find((v) => v.id === vehicleId);
    const logs = this.getOdometerLogs();
    return findPreviousVehicleOdometer({
      vehicleId,
      targetDate,
      logs,
      vehicleCurrentOdometer: vehicle?.current_odometer ?? null,
    });
  }

  static async getPreviousVehicleOdometerAsync(
    vehicleId: string,
    targetDate: string = getTodayDateIST()
  ): Promise<PreviousOdometerResult | null> {
    if (!vehicleId) return null;
    const logs = await this.fetchOdometerLogsAsync();
    let vehicle = this.getVehicles().find((v) => v.id === vehicleId);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const { data } = await supabase.from('vehicles').select('*').eq('id', vehicleId).maybeSingle();
        if (data && data.id) {
          vehicle = {
            id: data.id,
            registration_number: data.registration_number,
            model: data.model || '',
            fuel_type: data.fuel_type || 'CNG',
            is_active: data.status ? data.status === 'ACTIVE' : true,
            current_odometer:
              data.current_odometer !== null && data.current_odometer !== undefined
                ? Number(data.current_odometer)
                : vehicle?.current_odometer ?? null,
            created_at: data.created_at || new Date().toISOString(),
          };
          const localVehicles = this.getVehicles();
          const idx = localVehicles.findIndex((v) => v.id === vehicleId);
          if (idx !== -1) {
            localVehicles[idx] = vehicle;
            setItem(STORAGE_KEYS.VEHICLES, localVehicles);
          }
        }
      } catch {
        // fallback to cached vehicle
      }
    }

    return findPreviousVehicleOdometer({
      vehicleId,
      targetDate,
      logs,
      vehicleCurrentOdometer: vehicle?.current_odometer ?? null,
    });
  }

  static async recordVehicleOdometerAsync(params: {
    vehicle_id: string;
    driver_id?: string | null;
    duty_session_id?: string | null;
    log_date?: string;
    closing_odometer: number;
    source?: OdometerLogSource;
    entry_source?: EntrySource;
    notes?: string;
    rejectDuplicate?: boolean;
    editorRole?: 'ADMIN' | 'DRIVER';
    editorId?: string;
    editorName?: string;
  }): Promise<{ log: VehicleOdometerLog; dailyKm: number; previousOdometer: number | null }> {
    FleetStore.markDataChanged();
    const logDate = params.log_date || this.resolveShiftDateIST(params.driver_id, params.duty_session_id);
    const closingOdo = parseFloat(Number(params.closing_odometer).toFixed(1));
    if (isNaN(closingOdo) || closingOdo <= 0) {
      throw new Error('Please enter a valid odometer reading greater than 0');
    }

    const previous = await this.getPreviousVehicleOdometerAsync(params.vehicle_id, logDate);
    if (previous && closingOdo < previous.reading) {
      throw new Error(
        `Closing odometer (${closingOdo.toLocaleString()} km) cannot be less than previous reading (${previous.reading.toLocaleString()} km)`
      );
    }

    const allLogs = this.getOdometerLogs();
    const nextLogs = allLogs
      .filter((l) => l.vehicle_id === params.vehicle_id && l.log_date > logDate)
      .sort((a, b) => (a.log_date > b.log_date ? 1 : -1));
    if (nextLogs.length > 0 && closingOdo > Number(nextLogs[0].closing_odometer)) {
      throw new Error(
        `Closing odometer (${closingOdo.toLocaleString()} km) cannot exceed next day's (${nextLogs[0].log_date}) reading (${Number(nextLogs[0].closing_odometer).toLocaleString()} km)`
      );
    }

    const existingForDate = allLogs.find(
      (l) => l.vehicle_id === params.vehicle_id && l.log_date === logDate
    );
    if (params.rejectDuplicate && existingForDate) {
      throw new Error(
        `An odometer / Daily KM entry already exists for this vehicle on ${logDate}. Edit the existing entry instead.`
      );
    }
    if (
      existingForDate &&
      params.source === 'MANUAL' &&
      params.editorRole === 'DRIVER' &&
      !isWithin24Hours(existingForDate.created_at)
    ) {
      throw new Error('Entries older than 24 hours are read-only for drivers.');
    }

    const openingOdo = previous ? parseFloat(Number(previous.reading).toFixed(1)) : null;
    const dailyKm = computeDailyKmFromOdometer(closingOdo, openingOdo);
    const nowIso = new Date().toISOString();

    const nextEditHistory = existingForDate
      ? appendEditHistory(existingForDate.edit_history, {
          edited_by: params.editorId || params.driver_id || 'system',
          edited_by_name: params.editorName,
          edited_by_role: params.editorRole || (params.source === 'ADMIN' ? 'ADMIN' : 'DRIVER'),
          summary: `Updated odometer to ${closingOdo.toLocaleString()} km`,
          previous: { closing_odometer: existingForDate.closing_odometer, daily_km: existingForDate.daily_km },
        })
      : [];

    const targetLog: VehicleOdometerLog = {
      id: existingForDate?.id || generateUUID(),
      vehicle_id: params.vehicle_id,
      driver_id: params.driver_id !== undefined ? params.driver_id : existingForDate?.driver_id || null,
      duty_session_id:
        params.duty_session_id !== undefined
          ? params.duty_session_id
          : existingForDate?.duty_session_id || null,
      log_date: logDate,
      opening_odometer: openingOdo,
      closing_odometer: closingOdo,
      daily_km: dailyKm,
      source: params.source || existingForDate?.source || 'MANUAL',
      entry_source: params.entry_source || existingForDate?.entry_source || 'manual',
      notes: params.notes !== undefined ? params.notes : existingForDate?.notes,
      edit_history: nextEditHistory,
      created_at: existingForDate?.created_at || nowIso,
      updated_at: nowIso,
    };

    const otherVehicleLogs = allLogs.filter((l) => l.vehicle_id !== params.vehicle_id);
    const thisVehicleLogs = allLogs
      .filter((l) => l.vehicle_id === params.vehicle_id && !(l.log_date === logDate))
      .concat([targetLog]);

    const chain = recalculateOdometerChain(thisVehicleLogs);
    const finalTargetLog = chain.updatedLogs.find((l) => l.log_date === logDate) || targetLog;

    // Persist locally
    setItem(STORAGE_KEYS.ODOMETER_LOGS, [...chain.updatedLogs, ...otherVehicleLogs]);

    // Update vehicle current_odometer locally
    const vehicles = this.getVehicles();
    const vIdx = vehicles.findIndex((v) => v.id === params.vehicle_id);
    if (vIdx !== -1 && chain.latestClosingOdometer !== null) {
      vehicles[vIdx] = { ...vehicles[vIdx], current_odometer: chain.latestClosingOdometer };
      setItem(STORAGE_KEYS.VEHICLES, vehicles);
    }

    let queuedOffline = false;

    // Sync target log, any affected subsequent days, and vehicle current_odometer to Supabase
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();
          const logsToSyncMap = new Map<string, VehicleOdometerLog>();
          logsToSyncMap.set(finalTargetLog.id, finalTargetLog);
          for (const c of chain.changedLogs) {
            logsToSyncMap.set(c.id, c);
          }

          const coreUpsertRows = Array.from(logsToSyncMap.values()).map((l) => ({
            id: l.id,
            vehicle_id: l.vehicle_id,
            driver_id: l.driver_id || null,
            duty_session_id: l.duty_session_id || null,
            log_date: l.log_date,
            opening_odometer: l.opening_odometer ?? null,
            closing_odometer: l.closing_odometer,
            daily_km: l.daily_km,
            source: l.source || 'MANUAL',
            notes: l.notes || null,
            created_at: l.created_at,
            updated_at: l.updated_at || nowIso,
          }));
          const fullUpsertRows = Array.from(logsToSyncMap.values()).map((l, idx) => ({
            ...coreUpsertRows[idx],
            entry_source: l.entry_source || 'manual',
            edit_history: l.edit_history || [],
          }));

          const { error: upErr } = await supabase
            .from('vehicle_odometer_logs')
            .upsert(fullUpsertRows, { onConflict: 'vehicle_id,log_date' });
          if (upErr) {
            const retry = await supabase
              .from('vehicle_odometer_logs')
              .upsert(coreUpsertRows, { onConflict: 'vehicle_id,log_date' });
            if (retry.error) {
              console.warn('Supabase vehicle_odometer_logs upsert queued offline:', retry.error.message);
              queuedOffline = true;
            }
          }

          if (chain.latestClosingOdometer !== null) {
            await supabase
              .from('vehicles')
              .update({ current_odometer: chain.latestClosingOdometer })
              .eq('id', params.vehicle_id)
              .then(() => null, () => null);
          }

          if (params.source !== 'LOGOUT' && params.source !== 'NAVY_END' && params.driver_id) {
            if (finalTargetLog.duty_session_id) {
              await supabase
                .from('duty_sessions')
                .update({ odometer_end: finalTargetLog.closing_odometer, total_km: finalTargetLog.daily_km })
                .eq('id', finalTargetLog.duty_session_id)
                .then(() => null, () => null);
            } else {
              await supabase
                .from('duty_sessions')
                .update({ odometer_end: finalTargetLog.closing_odometer, total_km: finalTargetLog.daily_km })
                .eq('driver_id', params.driver_id)
                .eq('session_date', logDate)
                .eq('duty_type', 'UBER')
                .gte('total_working_minutes', 10)
                .then(() => null, () => null);
            }
          }
        } catch (err) {
          console.warn('Supabase recordVehicleOdometerAsync cloud sync warning:', err);
          queuedOffline = true;
        }
      }
    }

    if (queuedOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_ODOMETER',
        localEntityId: finalTargetLog.id,
        driverId: params.driver_id || '',
        payload: { log: finalTargetLog },
      });
    }

    return {
      log: finalTargetLog,
      dailyKm: finalTargetLog.daily_km,
      previousOdometer: finalTargetLog.opening_odometer ?? null,
    };
  }

  static async deleteOdometerLogAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    markEntityDeleted(id);
    const allLogs = this.getOdometerLogs();
    const target = allLogs.find((l) => l.id === id);
    const remaining = allLogs.filter((l) => l.id !== id);

    if (target) {
      const otherVehicleLogs = remaining.filter((l) => l.vehicle_id !== target.vehicle_id);
      const thisVehicleLogs = remaining.filter((l) => l.vehicle_id === target.vehicle_id);
      const chain = recalculateOdometerChain(thisVehicleLogs);
      setItem(STORAGE_KEYS.ODOMETER_LOGS, [...chain.updatedLogs, ...otherVehicleLogs]);

      const vehicles = this.getVehicles();
      const vIdx = vehicles.findIndex((v) => v.id === target.vehicle_id);
      if (vIdx !== -1) {
        vehicles[vIdx] = { ...vehicles[vIdx], current_odometer: chain.latestClosingOdometer ?? null };
        setItem(STORAGE_KEYS.VEHICLES, vehicles);
      }

      if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
        if (!isDeviceOnline()) {
          enqueueOfflineAction({
            id: generateUUID(),
            kind: 'DELETE_ODOMETER',
            localEntityId: id,
            driverId: target.driver_id || '',
            payload: {
              id,
              vehicle_id: target.vehicle_id,
              changedLogs: chain.changedLogs,
              latestClosingOdometer: chain.latestClosingOdometer ?? null,
            },
          });
          return true;
        }
        try {
          const supabase = createClient();
          await supabase.from('vehicle_odometer_logs').delete().eq('id', id);
          if (chain.changedLogs.length > 0) {
            await supabase
              .from('vehicle_odometer_logs')
              .upsert(
                chain.changedLogs.map((l) => ({
                  id: l.id,
                  vehicle_id: l.vehicle_id,
                  driver_id: l.driver_id || null,
                  duty_session_id: l.duty_session_id || null,
                  log_date: l.log_date,
                  opening_odometer: l.opening_odometer ?? null,
                  closing_odometer: l.closing_odometer,
                  daily_km: l.daily_km,
                  source: l.source || 'MANUAL',
                  notes: l.notes || null,
                  created_at: l.created_at,
                  updated_at: new Date().toISOString(),
                })),
                { onConflict: 'vehicle_id,log_date' }
              )
              .then(() => null, () => null);
          }
          await supabase
            .from('vehicles')
            .update({ current_odometer: chain.latestClosingOdometer ?? null })
            .eq('id', target.vehicle_id)
            .then(() => null, () => null);
          return true;
        } catch (err) {
          console.error('Supabase deleteOdometerLogAsync error:', err);
          return false;
        }
      }
    } else {
      setItem(STORAGE_KEYS.ODOMETER_LOGS, remaining);
    }
    return true;
  }

  // ==========================================
  // VEHICLE SERVICE HISTORY & 20K INTERVAL TRACKING
  // ==========================================
  static getServiceLogs(): VehicleServiceLog[] {
    const deletedIds = getDeletedEntityIds();
    const raw = getItem<VehicleServiceLog[]>(STORAGE_KEYS.SERVICE_LOGS, []);
    const seen = new Set<string>();
    return raw
      .filter((s) => {
        if (!s || !s.id || deletedIds.has(s.id) || !s.vehicle_id) return false;
        if (seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      })
      .sort((a, b) =>
        b.service_date !== a.service_date
          ? b.service_date > a.service_date
            ? 1
            : -1
          : (b.created_at || '').localeCompare(a.created_at || '')
      );
  }

  static async fetchServiceLogsAsync(): Promise<VehicleServiceLog[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getServiceLogs();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('vehicle_service_logs')
        .select('*')
        .order('service_date', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const mapped: VehicleServiceLog[] = data
          .filter((row: any) => row && row.id && !deletedIds.has(row.id))
          .map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id || null,
            logged_by_id: row.logged_by_id || null,
            logged_by_name: row.logged_by_name || undefined,
            logged_by_role: row.logged_by_role || 'ADMIN',
            service_date: row.service_date,
            service_odometer: Number(row.service_odometer || 0),
            next_due_odometer:
              row.next_due_odometer !== null && row.next_due_odometer !== undefined
                ? Number(row.next_due_odometer)
                : null,
            bill_amount: Number(row.bill_amount || 0),
            service_type: (row.service_type as ServiceLogType) || 'PERIODIC_20K',
            reset_service_cycle: row.reset_service_cycle !== false,
            workshop_name: row.workshop_name || undefined,
            notes: row.notes || undefined,
            entry_source: (row.entry_source as EntrySource) || 'manual',
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.SERVICE_LOGS, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('Supabase fetchServiceLogsAsync fallback to local:', err);
    }
    return this.getServiceLogs();
  }

  static async recordVehicleServiceAsync(params: {
    id?: string;
    vehicle_id: string;
    driver_id?: string | null;
    logged_by_id?: string | null;
    logged_by_name?: string;
    logged_by_role?: 'ADMIN' | 'DRIVER';
    service_date?: string;
    service_odometer: number;
    next_due_odometer?: number | null;
    bill_amount: number;
    service_type?: ServiceLogType;
    reset_service_cycle?: boolean;
    workshop_name?: string;
    notes?: string;
    entry_source?: EntrySource;
  }): Promise<VehicleServiceLog> {
    FleetStore.markDataChanged();
    const vehicles = this.getVehicles();
    const vehicle = vehicles.find((v) => v.id === params.vehicle_id);
    if (!vehicle) {
      throw new Error('Selected vehicle not found');
    }

    const serviceOdo = parseFloat(Number(params.service_odometer).toFixed(1));
    if (isNaN(serviceOdo) || serviceOdo < 0) {
      throw new Error('Please enter a valid odometer reading');
    }
    const billAmt = parseFloat(Number(params.bill_amount).toFixed(2));
    if (isNaN(billAmt) || billAmt < 0) {
      throw new Error('Please enter a valid bill amount');
    }

    const interval = Number(vehicle.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM);
    const resetCycle = params.reset_service_cycle !== undefined ? params.reset_service_cycle : true;
    // Services fall on fixed 20,000 km marks (20k, 40k, 60k...). The next due is always the next mark
    // after this service: never taken from a typed or AI-scanned value (a bill once scanned as 4,00,001 km).
    const computedNextDue = resetCycle
      ? computeNextServiceMilestone(serviceOdo, interval)
      : vehicle.next_service_odometer ?? computeNextServiceMilestone(serviceOdo, interval);

    const nowIso = new Date().toISOString();
    const serviceDate = params.service_date || getTodayDateIST();
    const existingLogs = this.getServiceLogs();
    const existing = params.id ? existingLogs.find((s) => s.id === params.id) : undefined;

    const record: VehicleServiceLog = {
      id: existing?.id || params.id || generateUUID(),
      vehicle_id: params.vehicle_id,
      driver_id: params.driver_id !== undefined ? params.driver_id : existing?.driver_id || null,
      logged_by_id: params.logged_by_id !== undefined ? params.logged_by_id : existing?.logged_by_id || null,
      logged_by_name: params.logged_by_name || existing?.logged_by_name || 'Staff',
      logged_by_role: params.logged_by_role || existing?.logged_by_role || 'ADMIN',
      service_date: serviceDate,
      service_odometer: serviceOdo,
      next_due_odometer: computedNextDue,
      bill_amount: billAmt,
      service_type: params.service_type || existing?.service_type || 'PERIODIC_20K',
      reset_service_cycle: resetCycle,
      workshop_name: params.workshop_name !== undefined ? params.workshop_name : existing?.workshop_name,
      notes: params.notes !== undefined ? params.notes : existing?.notes,
      entry_source: params.entry_source || existing?.entry_source || 'manual',
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    const nextLogs = [record, ...existingLogs.filter((s) => s.id !== record.id)];
    setItem(STORAGE_KEYS.SERVICE_LOGS, nextLogs);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const coreSvcRow = {
          id: record.id,
          vehicle_id: record.vehicle_id,
          driver_id: record.driver_id || null,
          logged_by_id: record.logged_by_id || null,
          logged_by_name: record.logged_by_name || null,
          logged_by_role: record.logged_by_role || 'ADMIN',
          service_date: record.service_date,
          service_odometer: record.service_odometer,
          next_due_odometer: record.next_due_odometer ?? null,
          bill_amount: record.bill_amount,
          service_type: record.service_type,
          reset_service_cycle: record.reset_service_cycle,
          workshop_name: record.workshop_name || null,
          notes: record.notes || null,
          created_at: record.created_at,
          updated_at: record.updated_at || nowIso,
        };
        let { error } = await supabase
          .from('vehicle_service_logs')
          .upsert({ ...coreSvcRow, entry_source: record.entry_source || 'manual' });
        if (error) {
          const retrySvc = await supabase.from('vehicle_service_logs').upsert(coreSvcRow);
          error = retrySvc.error;
        }
        if (error) console.warn('Supabase vehicle_service_logs upsert skipped/error:', error.message);
        else triggerLedgerSync({ source_table: 'vehicle_service_logs', source_id: record.id });
      } catch (err) {
        console.warn('Supabase recordVehicleServiceAsync warning:', err);
      }
    }

    // Update vehicle service milestones (and current odometer if service odometer is higher)
    if (resetCycle) {
      const latestResettingLog = nextLogs
        .filter((s) => s.vehicle_id === params.vehicle_id && s.reset_service_cycle)
        .sort((a, b) =>
          b.service_odometer !== a.service_odometer
            ? b.service_odometer - a.service_odometer
            : b.service_date > a.service_date
            ? 1
            : -1
        )[0];

      const effectiveLastLog = latestResettingLog || record;
      this.saveVehicle({
        id: vehicle.id,
        registration_number: vehicle.registration_number,
        model: vehicle.model,
        fuel_type: vehicle.fuel_type,
        is_active: vehicle.is_active,
        current_odometer: Math.max(Number(vehicle.current_odometer || 0), serviceOdo),
        service_interval_km: interval,
        last_service_odometer: effectiveLastLog.service_odometer,
        next_service_odometer: computeNextServiceMilestone(effectiveLastLog.service_odometer, interval),
        last_service_date: effectiveLastLog.service_date,
      });
    } else if (serviceOdo > Number(vehicle.current_odometer || 0)) {
      this.saveVehicle({
        id: vehicle.id,
        registration_number: vehicle.registration_number,
        model: vehicle.model,
        fuel_type: vehicle.fuel_type,
        is_active: vehicle.is_active,
        current_odometer: serviceOdo,
      });
    }

    return record;
  }

  static async deleteServiceLogAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    markEntityDeleted(id);
    const allLogs = this.getServiceLogs();
    const target = allLogs.find((s) => s.id === id);
    const remaining = allLogs.filter((s) => s.id !== id);
    setItem(STORAGE_KEYS.SERVICE_LOGS, remaining);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        await supabase.from('vehicle_service_logs').delete().eq('id', id);
        triggerLedgerSync({ source_table: 'vehicle_service_logs', source_id: id });
      } catch (err) {
        console.warn('Supabase deleteServiceLogAsync error:', err);
      }
    }

    if (target && target.reset_service_cycle) {
      const vehicle = this.getVehicles().find((v) => v.id === target.vehicle_id);
      if (vehicle) {
        const prevResetLog = remaining
          .filter((s) => s.vehicle_id === target.vehicle_id && s.reset_service_cycle)
          .sort((a, b) =>
            b.service_odometer !== a.service_odometer
              ? b.service_odometer - a.service_odometer
              : b.service_date > a.service_date
              ? 1
              : -1
          )[0];

        if (prevResetLog) {
          this.saveVehicle({
            id: vehicle.id,
            registration_number: vehicle.registration_number,
            model: vehicle.model,
            fuel_type: vehicle.fuel_type,
            is_active: vehicle.is_active,
            last_service_odometer: prevResetLog.service_odometer,
            next_service_odometer:
              prevResetLog.next_due_odometer ??
              computeNextServiceMilestone(
                prevResetLog.service_odometer,
                Number(vehicle.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM)
              ),
            last_service_date: prevResetLog.service_date,
          });
        }
      }
    }

    return true;
  }

  // Uber Earnings (Cloud-First with Dual-Layer Persistence)
  static getUberEarnings(): UberEarning[] {
    const deletedIds = getDeletedEntityIds();
    const ubers = getItem<UberEarning[]>(STORAGE_KEYS.UBER_EARNINGS, INITIAL_UBER_EARNINGS);
    const seen = new Set<string>();
    return ubers.filter((u) => {
      if (deletedIds.has(u.id)) return false;
      const sig = `${u.driver_id}_${u.earnings_date}_${u.category}_${u.amount}`;
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
  }

  static async fetchUberEarningsAsync(): Promise<UberEarning[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getUberEarnings();
    }

    try {
      const supabase = createClient();
      const [uRes, tRes, cRes] = await Promise.all([
        supabase.from('uber_earnings').select('*').order('earnings_date', { ascending: false }).then((r) => r, () => ({ data: [] })),
        supabase.from('trips').select('*').order('trip_date', { ascending: false }),
        supabase.from('companies').select('id, company_name'),
      ]);

      const uberComp = (cRes.data || []).find((c: any) => (c.company_name || c.name || '').toLowerCase().includes('uber'));
      const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';
      const deletedIds = getDeletedEntityIds();

      const cloudMap = new Map<string, UberEarning>();
      const seenUberSignatures = new Set<string>();

      // 1. From trips table (authoritative)
      if (Array.isArray(tRes.data)) {
        for (const t of tRes.data) {
          if (deletedIds.has(t.id)) continue;
          if (t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'))) {
            const parsed = parseUberTrip(t);
            if (parsed && !deletedIds.has(parsed.id)) {
              const sig = `${parsed.driver_id}_${parsed.earnings_date}_${parsed.category}_${parsed.amount}`;
              if (!seenUberSignatures.has(sig)) {
                seenUberSignatures.add(sig);
                cloudMap.set(parsed.id, parsed);
              }
            }
          }
        }
      }

      // 2. From uber_earnings table if present
      if (uRes && Array.isArray(uRes.data)) {
        for (const row of uRes.data) {
          if (!row || !row.id || deletedIds.has(row.id)) continue;
          if (String(row.category || '').toUpperCase() === 'CASH_COLLECTED') continue;
          const isRent = (row.notes && String(row.notes).toLowerCase().includes('rent')) || row.category === 'UBER_RENT';
          const cat = (row.category || (isRent ? 'UBER_RENT' : 'UBER_EARNINGS')) as UberEntryType;
          const amt = Number(row.amount || 0);
          const eDate = row.earnings_date || (row.created_at ? row.created_at.split('T')[0] : getTodayDateIST());
          const sig = `${row.driver_id}_${eDate}_${cat}_${amt}`;
          if (!seenUberSignatures.has(sig)) {
            seenUberSignatures.add(sig);
            cloudMap.set(row.id, {
              id: row.id,
              driver_id: row.driver_id,
              vehicle_id: row.vehicle_id,
              duty_session_id: row.duty_session_id,
              amount: amt,
              rides_count: row.rides_count || null,
              category: cat,
              earnings_date: eDate,
              notes: row.notes,
              source: row.source || undefined,
              regularisation_request_id: row.regularisation_request_id || null,
              entry_source: (row.entry_source as EntrySource) || 'manual',
              created_at: row.created_at || new Date().toISOString(),
            });
          }
        }
      }

      // Cloud data is authoritative: save directly to storage without re-inserting deleted items
      const merged = Array.from(cloudMap.values()).sort((a, b) => (b.earnings_date > a.earnings_date ? 1 : -1));
      setItem(STORAGE_KEYS.UBER_EARNINGS, merged);
      return merged;
    } catch (err) {
      console.warn('Supabase fetchUberEarningsAsync error:', err);
    }

    return this.getUberEarnings();
  }

  static async addUberEarningAsync(earning: Omit<UberEarning, 'id' | 'created_at'>): Promise<UberEarning> {
    FleetStore.markDataChanged();
    const newId = generateUUID();
    const today = earning.earnings_date || this.resolveShiftDateIST(earning.driver_id, earning.duty_session_id);
    const category: UberEntryType = earning.category || 'UBER_EARNINGS';
    const cashCollected = parseFloat(Number(earning.cash_collected || 0).toFixed(2));
    const noTripsToday = Boolean(earning.no_trips_today);
    const newUber: UberEarning = {
      ...earning,
      id: newId,
      cash_collected: cashCollected,
      no_trips_today: noTripsToday,
      entry_source: earning.entry_source || 'manual',
      edit_history: earning.edit_history || [],
      category,
      earnings_date: today,
      created_at: new Date().toISOString(),
    };

    let uberCompanyId = '9047dffb-994d-459f-a221-334cb5296a38';
    const encodedNotes = `[UBER_EARNINGS:${JSON.stringify({
      amount: newUber.amount,
      cash_collected: cashCollected,
      no_trips_today: noTripsToday,
      rides: newUber.rides_count || (noTripsToday ? 0 : 1),
      category: newUber.category,
      notes: newUber.notes || (newUber.category === 'UBER_RENT' ? 'Uber Rent' : noTripsToday ? 'No trips today (₹0)' : 'Uber Earnings'),
    })}]`;

    let queuedOffline = false;

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();

          // Ensure driver exists in drivers table to avoid foreign key violation
          if (newUber.driver_id) {
            const { data: drvCheck } = await supabase.from('drivers').select('id').eq('id', newUber.driver_id).maybeSingle();
            if (!drvCheck) {
              const { data: drvUserCheck } = await supabase.from('drivers').select('id').eq('user_id', newUber.driver_id).maybeSingle();
              if (!drvUserCheck) {
                await supabase.from('drivers').insert({
                  id: newUber.driver_id,
                  user_id: newUber.driver_id,
                  driver_id_code: 'DRV-' + newUber.driver_id.slice(0, 6).toUpperCase(),
                  status: 'ACTIVE',
                }).then(() => null, () => null);
              }
            }
          }

          // Ensure Uber Platform company exists in Supabase
          const { data: compList } = await supabase.from('companies').select('id, company_name').ilike('company_name', '%uber%').limit(1);
          if (compList && compList.length > 0) {
            uberCompanyId = compList[0].id;
          } else {
            const { data: newComp } = await supabase.from('companies').insert({
              id: uberCompanyId,
              company_name: 'Uber Platform',
              status: 'ACTIVE',
              notes: 'UBER_PLATFORM',
            }).select().single();
            if (newComp) uberCompanyId = newComp.id;
          }

          // 1. Persist to trips table in Supabase WITHOUT duty_session_id (immediate cloud visibility across all devices)
          const coreTripPayload = {
            id: newUber.id,
            driver_id: newUber.driver_id,
            company_id: uberCompanyId,
            vehicle_id: newUber.vehicle_id || null,
            trip_date: today,
            trip_time: getCurrentTimeIST(),
            created_at: newUber.created_at,
            entered_km: noTripsToday ? 0 : (newUber.rides_count && newUber.rides_count > 0 ? newUber.rides_count : 1),
            trip_type: 'TWO_SIDE',
            km_multiplier: 1,
            total_km: newUber.amount,
            notes: encodedNotes,
          };

          const { error: tripError } = await supabase.from('trips').upsert(coreTripPayload);
          if (tripError) {
            console.error('Supabase trips uber insert error:', tripError.message);
            queuedOffline = true;
          }

          // 2. Also persist directly into dedicated uber_earnings table
          const coreUberPayload = {
            id: newUber.id,
            driver_id: newUber.driver_id,
            vehicle_id: newUber.vehicle_id || null,
            duty_session_id: newUber.duty_session_id || null,
            amount: newUber.amount,
            rides_count: newUber.rides_count || null,
            category: newUber.category,
            earnings_date: today,
            notes: encodedNotes,
          };
          const fullUberPayload = {
            ...coreUberPayload,
            cash_collected: cashCollected,
            no_trips_today: noTripsToday,
            entry_source: newUber.entry_source || 'manual',
          };

          let { error: uberErr } = await supabase.from('uber_earnings').upsert(fullUberPayload, { onConflict: 'id' });
          if (uberErr && uberErr.code !== 'PGRST205' && uberErr.code !== '42P01') {
            const retryU = await supabase.from('uber_earnings').upsert(coreUberPayload, { onConflict: 'id' });
            uberErr = retryU.error;
          }
          if (uberErr && uberErr.code !== 'PGRST205' && uberErr.code !== '42P01') {
            console.warn('Supabase uber_earnings upsert warning:', uberErr.message);
          }
        } catch (cloudErr) {
          console.warn('Supabase addUberEarningAsync offline fallback:', cloudErr);
          queuedOffline = true;
        }
      }
    }

    // 1. Update local storage UBER_EARNINGS
    const all = this.getUberEarnings().filter((u) => u.id !== newUber.id);
    all.unshift(newUber);
    setItem(STORAGE_KEYS.UBER_EARNINGS, all);

    // 2. Also update local storage TRIPS so all trip-based views and getTrips() reflect it immediately
    const trips = this.getTrips().filter((t) => t.id !== newUber.id);
    const uberTrip: Trip = {
      id: newUber.id,
      driver_id: newUber.driver_id,
      company_id: uberCompanyId,
      vehicle_id: newUber.vehicle_id,
      duty_session_id: newUber.duty_session_id,
      one_side_km: noTripsToday ? 0 : (newUber.rides_count || 1),
      trip_type: 'ONE_SIDE',
      multiplier: 1,
      total_km: newUber.amount,
      trip_date: today,
      entry_source: newUber.entry_source || 'manual',
      notes: encodedNotes,
      created_at: newUber.created_at,
    };
    trips.unshift(uberTrip);
    setItem(STORAGE_KEYS.TRIPS, trips);

    if (queuedOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_UBER_EARNING',
        localEntityId: newUber.id,
        driverId: newUber.driver_id,
        payload: { earning: newUber, uberCompanyId },
      });
    }

    if (!queuedOffline) {
      triggerLedgerSync({ source_table: 'uber_earnings', source_id: newUber.id });
    }

    return newUber;
  }

  static addUberEarning(earning: Omit<UberEarning, 'id' | 'created_at'>): UberEarning {
    this.addUberEarningAsync(earning).catch((err) => console.error('addUberEarning fallback error:', err));
    const all = this.getUberEarnings();
    const newUber: UberEarning = {
      ...earning,
      id: generateUUID(),
      category: earning.category || 'UBER_EARNINGS',
      created_at: new Date().toISOString(),
    };
    all.unshift(newUber);
    setItem(STORAGE_KEYS.UBER_EARNINGS, all);

    return newUber;
  }

  static async updateUberEarningAsync(
    id: string,
    updates: {
      driver_id?: string;
      vehicle_id?: string | null;
      earnings_date?: string;
      amount?: number;
      cash_collected?: number;
      no_trips_today?: boolean;
      rides_count?: number | null;
      category?: UberEntryType;
      entry_source?: EntrySource;
      notes?: string | null;
    },
    editor?: { id: string; name?: string; role: 'ADMIN' | 'DRIVER' }
  ): Promise<UberEarning | null> {
    FleetStore.markDataChanged();
    const cleanId = id.startsWith('uber-') ? id.replace('uber-', '') : id;
    const all = this.getUberEarnings();
    const idx = all.findIndex((u) => u.id === cleanId || u.id === id);
    let updated: UberEarning | null = null;
    if (idx !== -1) {
      const existing = all[idx];
      if (editor?.role === 'DRIVER' && !canDriverModifyEntry(existing.created_at, existing.driver_id, editor.id)) {
        throw new Error('Entries older than 24 hours are read-only for drivers.');
      }
      const nextHistory = appendEditHistory(existing.edit_history, {
        edited_by: editor?.id || existing.driver_id,
        edited_by_name: editor?.name,
        edited_by_role: editor?.role || 'DRIVER',
        summary: `Updated Uber ${updates.category || existing.category || 'UBER_EARNINGS'} (₹${updates.amount ?? existing.amount})`,
        previous: {
          amount: existing.amount,
          cash_collected: existing.cash_collected ?? 0,
          earnings_date: existing.earnings_date,
        },
      });
      updated = {
        ...existing,
        ...updates,
        amount: updates.amount !== undefined ? updates.amount : existing.amount,
        cash_collected:
          updates.cash_collected !== undefined ? updates.cash_collected : existing.cash_collected ?? 0,
        no_trips_today:
          updates.no_trips_today !== undefined ? updates.no_trips_today : Boolean(existing.no_trips_today),
        category: updates.category || existing.category || 'UBER_EARNINGS',
        vehicle_id: updates.vehicle_id !== undefined ? (updates.vehicle_id || undefined) : existing.vehicle_id,
        notes: updates.notes !== undefined ? (updates.notes || undefined) : existing.notes,
        edit_history: nextHistory,
      };
      all[idx] = updated;
      setItem(STORAGE_KEYS.UBER_EARNINGS, all);
    }

    const encodedNotes = `[UBER_EARNINGS:${JSON.stringify({
      amount: updates.amount ?? updated?.amount,
      cash_collected: updates.cash_collected ?? updated?.cash_collected ?? 0,
      no_trips_today: updates.no_trips_today ?? updated?.no_trips_today ?? false,
      rides: updates.rides_count ?? updated?.rides_count,
      category: updates.category ?? updated?.category ?? 'UBER_EARNINGS',
      notes: updates.notes ?? updated?.notes,
    })}]`;

    // Also update local trips
    const trips = this.getTrips();
    const tIdx = trips.findIndex((t) => t.id === cleanId || t.id === id);
    if (tIdx !== -1) {
      trips[tIdx] = {
        ...trips[tIdx],
        driver_id: updates.driver_id || trips[tIdx].driver_id,
        vehicle_id: updates.vehicle_id !== undefined ? (updates.vehicle_id || undefined) : trips[tIdx].vehicle_id,
        trip_date: updates.earnings_date || trips[tIdx].trip_date,
        total_km: updates.amount !== undefined ? updates.amount : trips[tIdx].total_km,
        entry_source: updates.entry_source || trips[tIdx].entry_source,
        notes: encodedNotes,
      };
      setItem(STORAGE_KEYS.TRIPS, trips);
    }

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'UPDATE_UBER_EARNING',
          localEntityId: cleanId,
          driverId: updates.driver_id || updated?.driver_id || '',
          payload: { id: cleanId, updates, encodedNotes },
        });
        return updated;
      }
      try {
        const supabase = createClient();
        const payload: Record<string, any> = {};
        if (updates.driver_id) payload.driver_id = updates.driver_id;
        if (updates.vehicle_id !== undefined) payload.vehicle_id = updates.vehicle_id || null;
        if (updates.earnings_date) payload.earnings_date = updates.earnings_date;
        if (updates.amount !== undefined) payload.amount = updates.amount;
        if (updates.rides_count !== undefined) payload.rides_count = updates.rides_count;
        if (updates.category) payload.category = updates.category;
        if (updates.entry_source) payload.entry_source = updates.entry_source;
        if (updates.notes !== undefined || updates.category) payload.notes = encodedNotes;
        payload.updated_at = new Date().toISOString();

        const tripPayload: Record<string, any> = {
          notes: encodedNotes,
        };
        if (updates.driver_id) tripPayload.driver_id = updates.driver_id;
        if (updates.vehicle_id !== undefined) tripPayload.vehicle_id = updates.vehicle_id || null;
        if (updates.earnings_date) tripPayload.trip_date = updates.earnings_date;
        if (updates.amount !== undefined) tripPayload.total_km = updates.amount;
        if (updates.entry_source) tripPayload.entry_source = updates.entry_source;

        const [uUpd, tUpd] = await Promise.all([
          supabase.from('uber_earnings').update(payload).eq('id', cleanId),
          supabase.from('trips').update(tripPayload).eq('id', cleanId),
        ]);
        if (uUpd.error && uUpd.error.code !== 'PGRST205' && uUpd.error.code !== '42P01') {
          console.warn('Supabase uber_earnings update warning:', uUpd.error.message);
        }
        if (tUpd.error) {
          console.warn('Supabase trips uber update warning:', tUpd.error.message);
        }
        triggerLedgerSync({ source_table: 'uber_earnings', source_id: cleanId });
      } catch (err) {
        console.warn('Supabase updateUberEarningAsync offline fallback:', err);
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'UPDATE_UBER_EARNING',
          localEntityId: cleanId,
          driverId: updates.driver_id || updated?.driver_id || '',
          payload: { id: cleanId, updates, encodedNotes },
        });
      }
    }
    return updated;
  }

  static async deleteUberEarningAsync(id: string): Promise<void> {
    FleetStore.markDataChanged();
    const cleanId = id.startsWith('uber-') ? id.replace('uber-', '') : id;
    markEntityDeleted(cleanId);
    markEntityDeleted(id);
    const all = this.getUberEarnings().filter((u) => u.id !== cleanId && u.id !== id);
    setItem(STORAGE_KEYS.UBER_EARNINGS, all);

    const trips = this.getTrips().filter((t) => t.id !== cleanId && t.id !== id);
    setItem(STORAGE_KEYS.TRIPS, trips);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_UBER_EARNING',
          localEntityId: cleanId,
          driverId: '',
          payload: { id: cleanId },
        });
        return;
      }
      try {
        const supabase = createClient();
        const [uDel, tDel] = await Promise.all([
          supabase.from('uber_earnings').delete().eq('id', cleanId),
          supabase.from('trips').delete().eq('id', cleanId),
        ]);
        if (uDel.error && uDel.error.code !== 'PGRST205' && uDel.error.code !== '42P01') {
          console.warn('Supabase uber_earnings delete warning:', uDel.error.message);
        }
        if (tDel.error) {
          console.warn('Supabase trips uber delete warning:', tDel.error.message);
        }
        triggerLedgerSync({ source_table: 'uber_earnings', source_id: cleanId });
      } catch (err) {
        console.warn('Supabase deleteUberEarningAsync offline fallback:', err);
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_UBER_EARNING',
          localEntityId: cleanId,
          driverId: '',
          payload: { id: cleanId },
        });
      }
    }
  }

  // Today's Driver Summary (Cloud-First)
  static async fetchDriverTodaySummaryAsync(driverId: string): Promise<DriverTodaySummary> {
    const today = getTodayDateIST();
    const deletedIds = getDeletedEntityIds();

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured() && isDeviceOnline()) {
      try {
        const supabase = createClient();
        const cachedDrivers = this.getDrivers();
        const cachedDriver = cachedDrivers.find((d) => d.id === driverId);
        const [dRes, tRes, fRes, uRes, cRes, odoRes, vRes] = await Promise.all([
          supabase.from('duty_sessions').select('*').eq('driver_id', driverId),
          supabase.from('trips').select('*').eq('driver_id', driverId).eq('trip_date', today),
          supabase.from('fuel_expenses').select('*').eq('driver_id', driverId).eq('expense_date', today),
          supabase.from('uber_earnings').select('*').eq('driver_id', driverId).eq('earnings_date', today).then((r) => r, () => ({ data: [] })),
          supabase.from('companies').select('*'),
          supabase.from('vehicle_odometer_logs').select('*').order('log_date', { ascending: false }).then((r) => r, () => ({ data: [] })),
          supabase.from('vehicles').select('*'),
        ]);

        const rawSessions = Array.isArray(dRes.data) ? dRes.data : [];
        const sessions = rawSessions.filter((s: any) => !deletedIds.has(s.id));
        const activeSession = sessions.find((s: any) => !s.end_time);
        const todaySessions = sessions.filter((s: any) => s.session_date === today || (s.start_time && String(s.start_time).startsWith(today)));
        const primarySession = activeSession || todaySessions[0] || null;
        const driverVehicleId = primarySession?.vehicle_id || cachedDriver?.assigned_vehicle_id || '';

        const mappedOdoLogs: VehicleOdometerLog[] = Array.isArray(odoRes?.data)
          ? odoRes.data
              .filter((row: any) => row && row.id && !deletedIds.has(row.id))
              .map((row: any) => ({
                id: row.id,
                vehicle_id: row.vehicle_id,
                driver_id: row.driver_id || null,
                duty_session_id: row.duty_session_id || null,
                log_date: row.log_date,
                opening_odometer:
                  row.opening_odometer !== null && row.opening_odometer !== undefined
                    ? Number(row.opening_odometer)
                    : null,
                closing_odometer: Number(row.closing_odometer || 0),
                daily_km: Number(row.daily_km || 0),
                source: (row.source as OdometerLogSource) || 'LOGOUT',
                notes: row.notes || undefined,
                created_at: row.created_at || new Date().toISOString(),
                updated_at: row.updated_at || undefined,
              }))
          : this.getOdometerLogs();

        const todayOdometerLog = mappedOdoLogs.find(
          (l) => l.log_date === today && (l.vehicle_id === driverVehicleId || l.driver_id === driverId)
        );
        const effectiveVehicleId = driverVehicleId || todayOdometerLog?.vehicle_id || '';
        const vehicleRow = Array.isArray(vRes?.data)
          ? vRes.data.find((v: any) => v.id === effectiveVehicleId)
          : undefined;
        const prevOdo = effectiveVehicleId
          ? findPreviousVehicleOdometer({
              vehicleId: effectiveVehicleId,
              targetDate: today,
              logs: mappedOdoLogs,
              vehicleCurrentOdometer:
                vehicleRow?.current_odometer !== null && vehicleRow?.current_odometer !== undefined
                  ? Number(vehicleRow.current_odometer)
                  : this.getVehicles().find((v) => v.id === effectiveVehicleId)?.current_odometer ?? null,
            })
          : null;

        const startTime = primarySession ? primarySession.start_time : null;
        const endTime = primarySession?.end_time || null;
        const working = calculateWorkingHours(startTime, endTime);

        // Separate Navy and Uber sessions
        const navySessions = todaySessions.filter((s: any) => (s.duty_type || 'NAVY') === 'NAVY');
        const uberSessions = todaySessions.filter((s: any) => s.duty_type === 'UBER');

        const activeNavy = navySessions.find((s: any) => !s.end_time) || null;
        const activeUber = uberSessions.find((s: any) => !s.end_time) || null;

        const navyMinutes = navySessions.reduce((sum: number, s: any) => {
          const w = calculateWorkingHours(s.start_time, s.end_time);
          return sum + (s.total_working_minutes ? Number(s.total_working_minutes) : w.totalMinutes);
        }, 0);
        const navyWorkingHoursText = `${Math.floor(navyMinutes / 60)}h ${(navyMinutes % 60).toString().padStart(2, '0')}m`;

        const uberMinutes = uberSessions.reduce((sum: number, s: any) => {
          const w = calculateWorkingHours(s.start_time, s.end_time);
          return sum + (s.total_working_minutes ? Number(s.total_working_minutes) : w.totalMinutes);
        }, 0);
        const uberWorkingHoursText = `${Math.floor(uberMinutes / 60)}h ${(uberMinutes % 60).toString().padStart(2, '0')}m`;

        const totalCombinedMinutes = navyMinutes + uberMinutes;
        const combinedWorkingHoursText = totalCombinedMinutes > 0
          ? `${Math.floor(totalCombinedMinutes / 60)}h ${(totalCombinedMinutes % 60).toString().padStart(2, '0')}m`
          : (working?.text || '0h 00m');

        const rawTrips = Array.isArray(tRes.data) ? tRes.data : [];
        const trips = rawTrips.filter((t: any) => !deletedIds.has(t.id));
        const totalTrips = trips.length;
        const distanceTrips = trips.filter((t: any) => !(t.notes && String(t.notes).includes('[UBER_EARNINGS:')));
        const dailyKmTripsKm = distanceTrips
          .filter((t: any) => isDailyTotalKmNote(t.notes))
          .reduce((sum: number, t: any) => sum + resolveEffectiveDailyKm(t), 0);
        const otherTripsKm = distanceTrips
          .filter((t: any) => !isDailyTotalKmNote(t.notes))
          .reduce((sum: number, t: any) => sum + Number(t.total_km || 0), 0);
        const sessionsKm = todaySessions.reduce((sum: number, s: any) => sum + Number(s.total_km || 0), 0);
        // Prefer calculated Odometer daily_km when Today & Previous reading exist; fall back cleanly otherwise without double-counting
        const hasOdoDiff =
          todayOdometerLog &&
          todayOdometerLog.opening_odometer !== null &&
          todayOdometerLog.opening_odometer !== undefined;
        const totalKm = hasOdoDiff
          ? parseFloat(Number(todayOdometerLog.daily_km || 0).toFixed(2))
          : parseFloat((otherTripsKm + Math.max(dailyKmTripsKm, sessionsKm)).toFixed(2));

        const rawFuel = Array.isArray(fRes.data) ? fRes.data : [];
        const fuel = rawFuel.filter((f: any) => !deletedIds.has(f.id));
        const fuelExpense = fuel.reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
        const fuelCostPerKm = totalKm > 0 ? parseFloat((fuelExpense / totalKm).toFixed(2)) : 0;

        // Uber Earnings & Uber Rent Today (From trips + uber_earnings table)
        const uberComp = (cRes.data || []).find((c: any) => (c.company_name || c.name || '').toLowerCase().includes('uber'));
        const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';

        let uberEarningsToday = 0;
        let uberRentToday = 0;
        const seenTodayUber = new Set<string>();

        // 1. From trips
        const corporateTrips: any[] = [];
        for (const t of trips) {
          const isUber = t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'));
          if (isUber) {
            seenTodayUber.add(t.id);
            const parsed = parseUberTrip(t);
            if (!parsed) continue;
            const amt = parsed.amount || 0;
            if (parsed.category === 'UBER_RENT') {
              uberRentToday += amt;
            } else {
              uberEarningsToday += amt;
            }
          } else {
            corporateTrips.push(t);
          }
        }

        // 2. From uber_earnings table
        if (uRes && Array.isArray(uRes.data)) {
          for (const u of uRes.data) {
            if (!deletedIds.has(u.id) && !seenTodayUber.has(u.id)) {
              seenTodayUber.add(u.id);
              if (String(u.category || '').toUpperCase() === 'CASH_COLLECTED') continue;
              const amt = Number(u.amount || 0);
              const isRent = (u.notes && String(u.notes).toLowerCase().includes('rent')) || u.category === 'UBER_RENT';
              if (isRent) {
                uberRentToday += amt;
              } else {
                uberEarningsToday += amt;
              }
            }
          }
        }

        // Corporate Trips Earnings Today
        const companies = Array.isArray(cRes.data) ? cRes.data : this.getCompanies();
        const companyMap = new Map(companies.map((c: any) => [c.id, c]));
        const tripEarnings = corporateTrips.reduce((sum: number, t: any) => {
          const comp = companyMap.get(t.company_id);
          let rate = 0;
          if (comp?.notes && !isNaN(parseFloat(comp.notes))) {
            rate = parseFloat(comp.notes);
          } else if (comp?.billing_rate_per_km !== undefined) {
            rate = Number(comp.billing_rate_per_km) || 0;
          }
          return sum + (Number(t.total_km || 0) * rate);
        }, 0);

        const totalEarnings = parseFloat((tripEarnings + uberEarningsToday).toFixed(2));
        const netEarnings = parseFloat((totalEarnings - fuelExpense - uberRentToday).toFixed(2));

        return {
          dutySession: primarySession ? {
            id: primarySession.id,
            driver_id: primarySession.driver_id,
            vehicle_id: primarySession.vehicle_id,
            duty_type: (primarySession.duty_type as DutyType) || 'NAVY',
            start_time: primarySession.start_time,
            end_time: primarySession.end_time,
            status: primarySession.end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: Number(primarySession.total_km || 0),
            notes: primarySession.notes,
            created_at: primarySession.created_at || primarySession.start_time,
          } : null,
          navyDutySession: activeNavy ? {
            id: activeNavy.id,
            driver_id: activeNavy.driver_id,
            vehicle_id: activeNavy.vehicle_id,
            duty_type: 'NAVY',
            start_time: activeNavy.start_time,
            end_time: activeNavy.end_time,
            status: activeNavy.end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: Number(activeNavy.total_km || 0),
            notes: activeNavy.notes,
            created_at: activeNavy.created_at || activeNavy.start_time,
          } : (navySessions[0] ? {
            id: navySessions[0].id,
            driver_id: navySessions[0].driver_id,
            vehicle_id: navySessions[0].vehicle_id,
            duty_type: 'NAVY',
            start_time: navySessions[0].start_time,
            end_time: navySessions[0].end_time,
            status: navySessions[0].end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: Number(navySessions[0].total_km || 0),
            notes: navySessions[0].notes,
            created_at: navySessions[0].created_at || navySessions[0].start_time,
          } : null),
          uberDutySession: activeUber ? {
            id: activeUber.id,
            driver_id: activeUber.driver_id,
            vehicle_id: activeUber.vehicle_id,
            duty_type: 'UBER',
            start_time: activeUber.start_time,
            end_time: activeUber.end_time,
            status: activeUber.end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: Number(activeUber.total_km || 0),
            notes: activeUber.notes,
            created_at: activeUber.created_at || activeUber.start_time,
          } : (uberSessions[0] ? {
            id: uberSessions[0].id,
            driver_id: uberSessions[0].driver_id,
            vehicle_id: uberSessions[0].vehicle_id,
            duty_type: 'UBER',
            start_time: uberSessions[0].start_time,
            end_time: uberSessions[0].end_time,
            status: uberSessions[0].end_time ? 'COMPLETED' : 'ACTIVE',
            total_km: Number(uberSessions[0].total_km || 0),
            notes: uberSessions[0].notes,
            created_at: uberSessions[0].created_at || uberSessions[0].start_time,
          } : null),
          startTime,
          endTime,
          workingHoursText: combinedWorkingHoursText,
          navyWorkingHoursText,
          uberWorkingHoursText,
          workingHoursDecimal: parseFloat((totalCombinedMinutes / 60).toFixed(2)),
          totalTrips,
          totalKm,
          todayOdometerClosing: todayOdometerLog ? Number(todayOdometerLog.closing_odometer) : null,
          previousOdometerReading:
            prevOdo?.reading ??
            (todayOdometerLog?.opening_odometer !== null && todayOdometerLog?.opening_odometer !== undefined
              ? Number(todayOdometerLog.opening_odometer)
              : null),
          previousOdometerDate: prevOdo?.date ?? null,
          fuelExpense,
          fuelCostPerKm,
          uberEarnings: parseFloat(uberEarningsToday.toFixed(2)),
          uberRent: parseFloat(uberRentToday.toFixed(2)),
          tripEarnings: parseFloat(tripEarnings.toFixed(2)),
          totalEarnings,
          netEarnings,
        };
      } catch (err) {
        console.error('Supabase fetchDriverTodaySummaryAsync error:', err);
      }
    }

    return this.getDriverTodaySummary(driverId);
  }

  static getDriverTodaySummary(driverId: string): DriverTodaySummary {
    const today = getTodayDateIST();
    const allSessions = this.getDutySessions();
    const sessions = Array.isArray(allSessions)
      ? allSessions.filter(
          (s) => s && s.driver_id === driverId && (s.session_date || getDateISTFromTimestamp(s.start_time)) === today
        )
      : [];

    const currentActive = this.getActiveDutySession(driverId);
    const primarySession = currentActive || sessions[0] || null;

    const startTime = primarySession ? primarySession.start_time : null;
    const endTime = primarySession?.end_time || null;
    const working = calculateWorkingHours(startTime, endTime);

    // Separate Navy and Uber sessions
    const navySessions = sessions.filter((s) => (s.duty_type || 'NAVY') === 'NAVY');
    const uberSessions = sessions.filter((s) => s.duty_type === 'UBER');

    const activeNavy = navySessions.find((s) => s.status === 'ACTIVE') || null;
    const activeUber = uberSessions.find((s) => s.status === 'ACTIVE') || null;

    const navyMinutes = navySessions.reduce((sum, s) => {
      const w = calculateWorkingHours(s.start_time, s.end_time);
      return sum + (s.total_working_minutes ? Number(s.total_working_minutes) : w.totalMinutes);
    }, 0);
    const navyWorkingHoursText = `${Math.floor(navyMinutes / 60)}h ${(navyMinutes % 60).toString().padStart(2, '0')}m`;

    const uberMinutes = uberSessions.reduce((sum, s) => {
      const w = calculateWorkingHours(s.start_time, s.end_time);
      return sum + (s.total_working_minutes ? Number(s.total_working_minutes) : w.totalMinutes);
    }, 0);
    const uberWorkingHoursText = `${Math.floor(uberMinutes / 60)}h ${(uberMinutes % 60).toString().padStart(2, '0')}m`;

    const totalCombinedMinutes = navyMinutes + uberMinutes;
    const combinedWorkingHoursText = totalCombinedMinutes > 0
      ? `${Math.floor(totalCombinedMinutes / 60)}h ${(totalCombinedMinutes % 60).toString().padStart(2, '0')}m`
      : (working?.text || '0h 00m');

    const allTrips = this.getTrips();
    const driverTripsToday = Array.isArray(allTrips)
      ? allTrips.filter((t) => t && t.driver_id === driverId && t.trip_date === today)
      : [];
    const totalTrips = driverTripsToday.length;
    const distanceTrips = driverTripsToday.filter((t) => !(t.notes && String(t.notes).includes('[UBER_EARNINGS:')));
    const dailyKmTripsKm = distanceTrips
      .filter((t) => isDailyTotalKmNote(t.notes))
      .reduce((sum, t) => sum + resolveEffectiveDailyKm(t), 0);
    const otherTripsKm = distanceTrips
      .filter((t) => !isDailyTotalKmNote(t.notes))
      .reduce((sum, t) => sum + Number(t.total_km || 0), 0);
    const sessionKm = sessions.reduce((sum, s) => sum + Number(s.total_km || 0), 0);
    const driverObj = this.getDrivers().find((d) => d.id === driverId);
    const driverVehicleId = primarySession?.vehicle_id || driverObj?.assigned_vehicle_id || '';
    const allOdoLogs = this.getOdometerLogs();
    const todayOdometerLog = allOdoLogs.find(
      (l) => l.log_date === today && (l.vehicle_id === driverVehicleId || l.driver_id === driverId)
    );
    const effectiveVehicleId = driverVehicleId || todayOdometerLog?.vehicle_id || '';
    const prevOdo = effectiveVehicleId ? this.getPreviousVehicleOdometer(effectiveVehicleId, today) : null;
    const hasOdoDiff =
      todayOdometerLog &&
      todayOdometerLog.opening_odometer !== null &&
      todayOdometerLog.opening_odometer !== undefined;
    const totalKm = hasOdoDiff
      ? parseFloat(Number(todayOdometerLog.daily_km || 0).toFixed(2))
      : parseFloat((otherTripsKm + Math.max(dailyKmTripsKm, sessionKm)).toFixed(2));

    const allFuel = this.getFuelLogs();
    const driverFuelToday = Array.isArray(allFuel)
      ? allFuel.filter((f) => f && f.driver_id === driverId && f.log_date === today)
      : [];
    const fuelExpense = driverFuelToday.reduce((sum, f) => sum + Number(f.amount || 0), 0);

    const fuelCostPerKm = totalKm > 0 ? parseFloat((fuelExpense / totalKm).toFixed(2)) : 0;

    // Uber Earnings & Uber Rent Today
    const allUber = this.getUberEarnings();
    const driverUberToday = Array.isArray(allUber)
      ? allUber.filter((u) => u && u.driver_id === driverId && u.earnings_date === today)
      : [];
    let uberEarnings = 0;
    let uberRent = 0;
    for (const u of driverUberToday) {
      const amt = Number(u.amount || 0);
      if (u.category === 'UBER_RENT') {
        uberRent += amt;
      } else {
        uberEarnings += amt;
      }
    }

    // Corporate Trip Earnings Today
    const companies = this.getCompanies();
    const companyMap = new Map(companies.map((c) => [c.id, c]));
    const tripEarnings = driverTripsToday.reduce((sum, t) => {
      const comp = companyMap.get(t.company_id);
      let rate = 0;
      if (comp?.notes && !isNaN(parseFloat(comp.notes))) {
        rate = parseFloat(comp.notes);
      } else if (comp?.billing_rate_per_km !== undefined) {
        rate = Number(comp.billing_rate_per_km) || 0;
      }
      return sum + (Number(t.total_km || 0) * rate);
    }, 0);

    const totalEarnings = parseFloat((tripEarnings + uberEarnings).toFixed(2));
    const netEarnings = parseFloat((totalEarnings - fuelExpense - uberRent).toFixed(2));

    return {
      dutySession: primarySession,
      navyDutySession: activeNavy || navySessions[0] || null,
      uberDutySession: activeUber || uberSessions[0] || null,
      startTime,
      endTime,
      workingHoursText: combinedWorkingHoursText,
      navyWorkingHoursText,
      uberWorkingHoursText,
      workingHoursDecimal: parseFloat((totalCombinedMinutes / 60).toFixed(2)),
      totalTrips,
      totalKm,
      todayOdometerClosing: todayOdometerLog ? Number(todayOdometerLog.closing_odometer) : null,
      previousOdometerReading:
        prevOdo?.reading ??
        (todayOdometerLog?.opening_odometer !== null && todayOdometerLog?.opening_odometer !== undefined
          ? Number(todayOdometerLog.opening_odometer)
          : null),
      previousOdometerDate: prevOdo?.date ?? null,
      fuelExpense,
      fuelCostPerKm,
      uberEarnings: parseFloat(uberEarnings.toFixed(2)),
      uberRent: parseFloat(uberRent.toFixed(2)),
      tripEarnings: parseFloat(tripEarnings.toFixed(2)),
      totalEarnings,
      netEarnings,
    };
  }

  // Helper: Compute daily Navy Contract revenue grouped by driver for a given IST date
  private static _computeNavyMetricsForDate(
    sessions: any[],
    targetDate: string,
    settings: NavyContractSettings,
    deletedIds: Set<string> = new Set()
  ): { totalRevenue: number; totalExtraMinutes: number; extraHoursText: string } {
    const minutesByDriver = new Map<string, number>();

    for (const s of sessions) {
      if (!s || deletedIds.has(s.id)) continue;
      const dType: DutyType = (s.duty_type as DutyType) || 'NAVY';
      if (dType !== 'NAVY') continue;
      const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
      if (sDate !== targetDate) continue;

      const calc = calculateWorkingHours(s.start_time, s.end_time);
      const mins = s.total_working_minutes ? Number(s.total_working_minutes) : calc.totalMinutes;
      minutesByDriver.set(s.driver_id, (minutesByDriver.get(s.driver_id) || 0) + mins);
    }

    let totalRevenue = 0;
    let totalExtraMinutes = 0;
    minutesByDriver.forEach((mins) => {
      const rev = calculateNavyContractRevenue(mins, settings);
      totalRevenue += rev.totalRevenue;
      totalExtraMinutes += rev.extraMinutes;
    });

    return {
      totalRevenue: parseFloat(totalRevenue.toFixed(2)),
      totalExtraMinutes,
      extraHoursText: formatDurationMinutes(totalExtraMinutes),
    };
  }

  // Helper: Synthesize daily Navy Contract ledger items from duty sessions
  private static _buildNavyLedgerItems(
    sessions: any[],
    filters: ReportFilterCriteria,
    driverMap: Map<string, any>,
    vehicleMap: Map<string, any>,
    fuelLogs: any[],
    deletedIds: Set<string>,
    assignedFuelDates: Set<string>,
    settings: NavyContractSettings,
    odometerLogs: any[] = [],
    trips: any[] = [],
    fuelShare: (dateKey: string) => number = () => 1
  ): DetailedReportItem[] {
    if (filters.dutyType === 'UBER') return [];
    if (filters.companyId !== 'ALL' && filters.companyId !== 'NAVY') return [];

    interface DayBucket {
      driver_id: string;
      session_date: string;
      vehicle_id?: string;
      total_minutes: number;
      total_km: number;
      created_at: string;
      notesList: string[];
      hasActive: boolean;
    }

    const buckets = new Map<string, DayBucket>();

    for (const s of sessions) {
      if (!s || deletedIds.has(s.id)) continue;
      const dType: DutyType = (s.duty_type as DutyType) || 'NAVY';
      if (dType !== 'NAVY') continue;

      const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
      if (filters.startDate && sDate < filters.startDate) continue;
      if (filters.endDate && sDate > filters.endDate) continue;
      if (filters.driverId !== 'ALL' && s.driver_id !== filters.driverId) continue;

      const calc = calculateWorkingHours(s.start_time, s.end_time);
      const mins = s.total_working_minutes ? Number(s.total_working_minutes) : calc.totalMinutes;
      const key = `${s.driver_id}_${sDate}`;
      const existing = buckets.get(key);

      if (existing) {
        existing.total_minutes += mins;
        existing.total_km += Number(s.total_km || 0);
        if (!existing.vehicle_id && s.vehicle_id) existing.vehicle_id = s.vehicle_id;
        if (!s.end_time) existing.hasActive = true;
        if (s.notes) existing.notesList.push(String(s.notes));
      } else {
        buckets.set(key, {
          driver_id: s.driver_id,
          session_date: sDate,
          vehicle_id: s.vehicle_id,
          total_minutes: mins,
          total_km: Number(s.total_km || 0),
          created_at: s.start_time || s.created_at || new Date().toISOString(),
          notesList: s.notes ? [String(s.notes)] : [],
          hasActive: !s.end_time,
        });
      }
    }

    const items: DetailedReportItem[] = [];
    buckets.forEach((b, key) => {
      const driver = driverMap.get(b.driver_id);
      const vehicleId = b.vehicle_id || driver?.assigned_vehicle_id;
      const vehicle = vehicleId ? vehicleMap.get(vehicleId) : undefined;
      const rev = calculateNavyContractRevenue(b.total_minutes, settings);

      let fuelOnDate = 0;
      if (!assignedFuelDates.has(key)) {
        fuelOnDate = fuelLogs
          .filter(
            (f: any) =>
              !deletedIds.has(f.id) &&
              f.driver_id === b.driver_id &&
              (f.expense_date === b.session_date || f.log_date === b.session_date)
          )
          .reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
        assignedFuelDates.add(key);
        fuelOnDate = fuelOnDate * fuelShare(key);
      }

      const durText = formatDurationMinutes(b.total_minutes);
      // On Navy-only days (no non-earnings trip row already carrying KM for this driver+date), attach vehicle odometer daily KM
      const hasDistanceTripForDay = trips.some(
        (t: any) =>
          t &&
          !deletedIds.has(t.id) &&
          t.driver_id === b.driver_id &&
          t.trip_date === b.session_date &&
          !(t.notes && String(t.notes).includes('[UBER_EARNINGS:')) &&
          Number(t.total_km || 0) > 0
      );
      const matchingOdo = odometerLogs.find(
        (o: any) =>
          o &&
          !deletedIds.has(o.id) &&
          o.log_date === b.session_date &&
          (o.vehicle_id === vehicleId || o.driver_id === b.driver_id)
      );
      const resolvedKm =
        b.total_km > 0
          ? b.total_km
          : !hasDistanceTripForDay && matchingOdo
          ? Number(matchingOdo.daily_km || 0)
          : 0;
      const rateSummary =
        rev.extraMinutes > 0
          ? `Navy ${durText} (Base ₹${rev.baseRevenue} + Extra ${rev.extraHoursText} ₹${rev.extraRevenue})`
          : `Navy ${durText} (Min Base ₹${rev.baseRevenue})`;
      const fullNotes = b.notesList.length > 0 ? `${rateSummary} | ${b.notesList.join(' ; ')}` : rateSummary;

      items.push({
        id: `navy-${key}`,
        driver_id: b.driver_id,
        vehicle_id: vehicleId,
        trip_date: b.session_date,
        driver_name: driver?.name || driver?.full_name || 'Driver',
        driver_phone: driver?.phone,
        vehicle_reg: vehicle?.registration_number,
        company_name: b.hasActive ? 'Navy Contract (Active)' : 'Navy Contract',
        duty_type: 'NAVY',
        billing_rate_per_km: 0,
        trip_type: 'ONE_SIDE',
        one_side_km: resolvedKm,
        multiplier: 1,
        total_km: parseFloat(resolvedKm.toFixed(2)),
        earnings: rev.totalRevenue,
        fuel_amount: parseFloat(fuelOnDate.toFixed(2)),
        fuel_cost_per_km: resolvedKm > 0 && fuelOnDate > 0 ? parseFloat((fuelOnDate / resolvedKm).toFixed(2)) : 0,
        net_profit: parseFloat((rev.totalRevenue - fuelOnDate).toFixed(2)),
        created_at: b.created_at,
        notes: fullNotes,
        working_minutes: b.total_minutes,
        working_hours_text: durText,
        extra_minutes: rev.extraMinutes,
        extra_hours_text: rev.extraHoursText,
        base_revenue: rev.baseRevenue,
        extra_revenue: rev.extraRevenue,
      });
    });

    return items;
  }

  // Helper: Summarize CNG vs Petrol spend & quantity across a list of fuel rows
  private static _summarizeFuelLogsByType(fuelRows: any[]): {
    totalExpense: number;
    cngExpense: number;
    petrolExpense: number;
    cngKg: number;
    petrolLiters: number;
  } {
    let totalExpense = 0;
    let cngExpense = 0;
    let petrolExpense = 0;
    let cngKg = 0;
    let petrolLiters = 0;

    for (const f of fuelRows) {
      if (!f) continue;
      const amt = Number(f.amount || 0);
      totalExpense += amt;

      let qty = Number(f.liters_or_kg || f.quantity || 0);
      if (!qty && f.notes) {
        const match = String(f.notes).match(/^([\d.]+)\s*(?:L|Kg|L\/Kg)\b/i);
        if (match) qty = parseFloat(match[1]) || 0;
      }

      if ((f.fuel_type || 'CNG').toUpperCase() === 'PETROL') {
        petrolExpense += amt;
        petrolLiters += qty;
      } else {
        cngExpense += amt;
        cngKg += qty;
      }
    }

    return {
      totalExpense: parseFloat(totalExpense.toFixed(2)),
      cngExpense: parseFloat(cngExpense.toFixed(2)),
      petrolExpense: parseFloat(petrolExpense.toFixed(2)),
      cngKg: parseFloat(cngKg.toFixed(2)),
      petrolLiters: parseFloat(petrolLiters.toFixed(2)),
    };
  }

  // Admin Metrics (Cloud-First)
  static async fetchAdminMetricsAsync(): Promise<AdminSummaryMetrics> {
    const today = getTodayDateIST();
    const navySettings = await this.fetchNavyContractSettingsAsync();

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const [pRes, dRes, tRes, fRes, uRes, cRes, odoRes] = await Promise.all([
          supabase.from('profiles').select('*').eq('role', 'DRIVER'),
          supabase.from('duty_sessions').select('*'),
          supabase.from('trips').select('*').eq('trip_date', today),
          supabase.from('fuel_expenses').select('*').eq('expense_date', today),
          supabase.from('uber_earnings').select('*').eq('earnings_date', today).then((r) => r, () => ({ data: [] })),
          supabase.from('companies').select('*'),
          supabase.from('vehicle_odometer_logs').select('*').eq('log_date', today).then((r) => r, () => ({ data: [] })),
        ]);

        const drivers = Array.isArray(pRes.data) ? pRes.data : [];
        const totalDrivers = drivers.length;
        const activeDrivers = drivers.filter((d: any) => (d.status ? d.status === 'ACTIVE' : d.is_active !== false)).length;

        const deletedIds = getDeletedEntityIds();
        const rawDuty = Array.isArray(dRes.data) ? dRes.data : [];
        const duty = rawDuty.filter((s: any) => !deletedIds.has(s.id));
        const activeDutySessions = duty.filter((s: any) => !s.end_time);
        const onDutyDrivers = activeDutySessions.length;
        const onDutyNavyDrivers = activeDutySessions.filter((s: any) => (s.duty_type || 'NAVY') === 'NAVY').length;
        const onDutyUberDrivers = activeDutySessions.filter((s: any) => s.duty_type === 'UBER').length;
        const todayDutySessions = duty.filter(
          (s: any) => (s.session_date || getDateISTFromTimestamp(s.start_time)) === today
        );
        const todayNavyShifts = todayDutySessions.filter((s: any) => (s.duty_type || 'NAVY') === 'NAVY').length;
        const todayUberShifts = todayDutySessions.filter((s: any) => s.duty_type === 'UBER').length;
        const todayShifts = todayNavyShifts + todayUberShifts;

        const navyToday = this._computeNavyMetricsForDate(duty, today, navySettings, deletedIds);

        const rawTrips = Array.isArray(tRes.data) ? tRes.data : [];
        const trips = rawTrips.filter((t: any) => !deletedIds.has(t.id));
        const todayTrips = trips.length;
        const uberComp = (cRes.data || []).find((c: any) => (c.company_name || c.name || '').toLowerCase().includes('uber'));
        const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';

        const rawTodayOdo = Array.isArray(odoRes?.data) ? odoRes.data : [];
        const todayOdoLogs = rawTodayOdo.filter((o: any) => o && !deletedIds.has(o.id));
        const todayOdometerCount = todayOdoLogs.length;

        // Track vehicles & drivers whose Today KM is already computed from Odometer Closing - Yesterday Closing
        const odoVehicleIds = new Set<string>();
        const odoDriverIds = new Set<string>();
        let odometerDailyKm = 0;
        for (const o of todayOdoLogs) {
          if (o.opening_odometer !== null && o.opening_odometer !== undefined) {
            odometerDailyKm += Number(o.daily_km || 0);
            if (o.vehicle_id) odoVehicleIds.add(o.vehicle_id);
            if (o.driver_id) odoDriverIds.add(o.driver_id);
          }
        }

        // Exclude UBER_EARNINGS pseudo-KM rows and avoid double-counting vehicles/drivers already counted by Odometer
        const fallbackTripsKm = trips.reduce((sum: number, t: any) => {
          const isUberMoneyRow = t.notes && String(t.notes).includes('[UBER_EARNINGS:');
          if (isUberMoneyRow) return sum;
          if ((t.vehicle_id && odoVehicleIds.has(t.vehicle_id)) || (t.driver_id && odoDriverIds.has(t.driver_id))) {
            return sum;
          }
          return sum + Number(t.total_km || 0);
        }, 0);
        const todayKm = parseFloat((odometerDailyKm + fallbackTripsKm).toFixed(2));

        const rawFuel = Array.isArray(fRes.data) ? fRes.data : [];
        const fuel = rawFuel.filter((f: any) => !deletedIds.has(f.id));
        const fuelSummary = this._summarizeFuelLogsByType(fuel);
        const todayFuelExpense = fuelSummary.totalExpense;
        const todayFuelCostPerKm = todayKm > 0 ? parseFloat((todayFuelExpense / todayKm).toFixed(2)) : 0;

        let todayUberEarnings = 0;
        let todayUberRent = 0;
        const seenTodayUber = new Set<string>();

        // 1. From trips
        const corporateTrips: any[] = [];
        for (const t of trips) {
          const isUber = t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'));
          if (isUber) {
            seenTodayUber.add(t.id);
            const parsed = parseUberTrip(t);
            const amt = parsed?.amount || 0;
            if (parsed) {
              if (parsed.category === 'UBER_RENT') {
                todayUberRent += amt;
              } else {
                todayUberEarnings += amt;
              }
            }
          } else {
            corporateTrips.push(t);
          }
        }

        // 2. From uber_earnings table
        if (uRes && Array.isArray(uRes.data)) {
          for (const u of uRes.data) {
            if (!deletedIds.has(u.id) && !seenTodayUber.has(u.id)) {
              seenTodayUber.add(u.id);
              if (String(u.category || '').toUpperCase() === 'CASH_COLLECTED') continue;
              const amt = Number(u.amount || 0);
              const isRent = (u.notes && String(u.notes).toLowerCase().includes('rent')) || u.category === 'UBER_RENT';
              if (isRent) {
                todayUberRent += amt;
              } else {
                todayUberEarnings += amt;
              }
            }
          }
        }

        const companies = Array.isArray(cRes.data) ? cRes.data : this.getCompanies();
        const companyMap = new Map(companies.map((c: any) => [c.id, c]));
        const todayTripEarnings = corporateTrips.reduce((sum: number, t: any) => {
          const comp = companyMap.get(t.company_id);
          let rate = 0;
          if (comp?.notes && !isNaN(parseFloat(comp.notes))) {
            rate = parseFloat(comp.notes);
          } else if (comp?.billing_rate_per_km !== undefined) {
            rate = Number(comp.billing_rate_per_km) || 0;
          }
          return sum + (Number(t.total_km || 0) * rate);
        }, 0);

        const todayTotalEarnings = parseFloat(
          (navyToday.totalRevenue + todayTripEarnings + todayUberEarnings).toFixed(2)
        );

        return {
          totalDrivers,
          activeDrivers,
          onDutyDrivers,
          onDutyNavyDrivers,
          onDutyUberDrivers,
          todayTrips,
          todayShifts,
          todayNavyShifts,
          todayUberShifts,
          todayKm,
          todayOdometerCount,
          todayFuelExpense,
          todayCngExpense: fuelSummary.cngExpense,
          todayPetrolExpense: fuelSummary.petrolExpense,
          todayCngKg: fuelSummary.cngKg,
          todayPetrolLiters: fuelSummary.petrolLiters,
          todayFuelCostPerKm,
          todayNavyRevenue: navyToday.totalRevenue,
          todayNavyExtraHoursText: navyToday.extraHoursText,
          todayUberEarnings: parseFloat(todayUberEarnings.toFixed(2)),
          todayUberRent: parseFloat(todayUberRent.toFixed(2)),
          todayTotalEarnings,
        };
      } catch (err) {
        console.error('Supabase fetchAdminMetricsAsync error:', err);
      }
    }

    return this.getAdminMetrics();
  }

  static getAdminMetrics(): AdminSummaryMetrics {
    const today = getTodayDateIST();
    const navySettings = this.getNavyContractSettings();
    const drivers = this.getDrivers();
    const activeDriverIds = new Set(drivers.filter((d) => d.is_active).map((d) => d.id));
    const totalDrivers = drivers.length;
    const activeDrivers = activeDriverIds.size;

    const allSessions = this.getDutySessions();
    const activeSessions = allSessions.filter(
      (s) => s.status === 'ACTIVE' && activeDriverIds.has(s.driver_id)
    );
    const onDutyDrivers = activeSessions.length;
    const onDutyNavyDrivers = activeSessions.filter((s) => (s.duty_type || 'NAVY') === 'NAVY').length;
    const onDutyUberDrivers = activeSessions.filter((s) => s.duty_type === 'UBER').length;
    const todayDutySessions = allSessions.filter(
      (s) => (s.session_date || getDateISTFromTimestamp(s.start_time)) === today
    );
    const todayNavyShifts = todayDutySessions.filter((s) => (s.duty_type || 'NAVY') === 'NAVY').length;
    const todayUberShifts = todayDutySessions.filter((s) => s.duty_type === 'UBER').length;
    const todayShifts = todayNavyShifts + todayUberShifts;

    const navyToday = this._computeNavyMetricsForDate(allSessions, today, navySettings);

    const todayOdoLogs = this.getOdometerLogs().filter((o) => o.log_date === today);
    const todayOdometerCount = todayOdoLogs.length;
    const odoVehicleIds = new Set<string>();
    const odoDriverIds = new Set<string>();
    let odometerDailyKm = 0;
    for (const o of todayOdoLogs) {
      if (o.opening_odometer !== null && o.opening_odometer !== undefined) {
        odometerDailyKm += Number(o.daily_km || 0);
        if (o.vehicle_id) odoVehicleIds.add(o.vehicle_id);
        if (o.driver_id) odoDriverIds.add(o.driver_id);
      }
    }

    const tripsToday = this.getTrips().filter((t) => t.trip_date === today);
    const todayTrips = tripsToday.length;
    const fallbackTripsKm = tripsToday.reduce((sum, t) => {
      const isUberMoneyRow = t.notes && String(t.notes).includes('[UBER_EARNINGS:');
      if (isUberMoneyRow) return sum;
      if ((t.vehicle_id && odoVehicleIds.has(t.vehicle_id)) || (t.driver_id && odoDriverIds.has(t.driver_id))) {
        return sum;
      }
      return sum + Number(t.total_km || 0);
    }, 0);
    const todayKm = parseFloat((odometerDailyKm + fallbackTripsKm).toFixed(2));

    const fuelToday = this.getFuelLogs().filter((f) => f.log_date === today);
    const fuelSummary = this._summarizeFuelLogsByType(fuelToday);
    const todayFuelExpense = fuelSummary.totalExpense;

    const todayFuelCostPerKm = todayKm > 0 ? parseFloat((todayFuelExpense / todayKm).toFixed(2)) : 0;

    const uberToday = this.getUberEarnings().filter((u) => u.earnings_date === today);
    let todayUberEarnings = 0;
    let todayUberRent = 0;
    for (const u of uberToday) {
      const amt = Number(u.amount || 0);
      if (u.category === 'UBER_RENT') {
        todayUberRent += amt;
      } else {
        todayUberEarnings += amt;
      }
    }

    const companies = this.getCompanies();
    const companyMap = new Map(companies.map((c) => [c.id, c]));
    const todayTripEarnings = tripsToday.reduce((sum, t) => {
      if (t.notes && String(t.notes).includes('[UBER_EARNINGS:')) return sum;
      const comp = companyMap.get(t.company_id);
      if ((comp?.name || '').toLowerCase().includes('uber')) return sum;
      let rate = 0;
      if (comp?.notes && !isNaN(parseFloat(comp.notes))) {
        rate = parseFloat(comp.notes);
      } else if (comp?.billing_rate_per_km !== undefined) {
        rate = Number(comp.billing_rate_per_km) || 0;
      }
      return sum + (Number(t.total_km || 0) * rate);
    }, 0);

    const todayTotalEarnings = parseFloat(
      (navyToday.totalRevenue + todayTripEarnings + todayUberEarnings).toFixed(2)
    );

    return {
      totalDrivers,
      activeDrivers,
      onDutyDrivers,
      onDutyNavyDrivers,
      onDutyUberDrivers,
      todayTrips,
      todayShifts,
      todayNavyShifts,
      todayUberShifts,
      todayKm,
      todayOdometerCount,
      todayFuelExpense,
      todayCngExpense: fuelSummary.cngExpense,
      todayPetrolExpense: fuelSummary.petrolExpense,
      todayCngKg: fuelSummary.cngKg,
      todayPetrolLiters: fuelSummary.petrolLiters,
      todayFuelCostPerKm,
      todayNavyRevenue: navyToday.totalRevenue,
      todayNavyExtraHoursText: navyToday.extraHoursText,
      todayUberEarnings: parseFloat(todayUberEarnings.toFixed(2)),
      todayUberRent: parseFloat(todayUberRent.toFixed(2)),
      todayTotalEarnings,
    };
  }

  // Shared report assembly used by both cloud-first and local detailed reports
  private static _assembleDetailedReportItems(params: {
    trips: any[];
    fuelLogs: any[];
    drivers: any[];
    companies: any[];
    vehicles: any[];
    uberRows: any[];
    dutySessions: any[];
    odometerLogs?: any[];
    filters: ReportFilterCriteria;
    deletedIds: Set<string>;
    navySettings: NavyContractSettings;
  }): DetailedReportItem[] {
    const {
      trips,
      fuelLogs,
      drivers,
      companies,
      vehicles,
      uberRows,
      dutySessions,
      odometerLogs = [],
      filters,
      deletedIds,
      navySettings,
    } = params;

    const driverMap = new Map(drivers.map((d: any) => [d.id, d]));
    const companyMap = new Map(companies.map((c: any) => [c.id, c]));
    const vehicleMap = new Map(vehicles.map((v: any) => [v.id, v]));

    const uberComp = companies.find((c: any) => (c.company_name || c.name || '').toLowerCase().includes('uber'));
    const uberCompId = uberComp?.id || '9047dffb-994d-459f-a221-334cb5296a38';

    const assignedFuelDates = new Set<string>();
    // When showing Navy only or Uber only, a mixed day's fuel is shared by the hours worked in each,
    // so Navy-only fuel + Uber-only fuel adds up to the real total (no double counting).
    const onlyType: 'NAVY' | 'UBER' | null =
      filters.dutyType === 'NAVY' || filters.companyId === 'NAVY'
        ? 'NAVY'
        : filters.dutyType === 'UBER' || filters.companyId === 'UBER'
        ? 'UBER'
        : null;
    const dayTypeMinutes = new Map<string, { NAVY: number; UBER: number }>();
    for (const ds of dutySessions || []) {
      if (!ds || deletedIds.has(ds.id) || !ds.end_time) continue;
      const dsDate = ds.session_date || getDateISTFromTimestamp(ds.start_time);
      const k = `${ds.driver_id}_${dsDate}`;
      const mins = ds.total_working_minutes ? Number(ds.total_working_minutes) : calculateWorkingHours(ds.start_time, ds.end_time).totalMinutes;
      if (mins < 5) continue;
      const cur = dayTypeMinutes.get(k) || { NAVY: 0, UBER: 0 };
      if ((ds.duty_type || 'NAVY') === 'UBER') cur.UBER += mins;
      else cur.NAVY += mins;
      dayTypeMinutes.set(k, cur);
    }
    const fuelShare = (dateKey: string): number => {
      if (!onlyType) return 1;
      const m = dayTypeMinutes.get(dateKey);
      if (!m || m.NAVY + m.UBER <= 0) return 1;
      return m[onlyType] / (m.NAVY + m.UBER);
    };
    const items: DetailedReportItem[] = [];

    // 1. Navy Contract Duty Sessions -> Daily Navy Revenue entries
    const navyItems = this._buildNavyLedgerItems(
      dutySessions,
      filters,
      driverMap,
      vehicleMap,
      fuelLogs,
      deletedIds,
      assignedFuelDates,
      navySettings,
      odometerLogs,
      trips,
      fuelShare
    );
    items.push(...navyItems);

    // 2. Trips (Uber Earnings/Rent, Uber Daily KM, and Historical Corporate Trips)
    const filteredTrips = trips.filter((t: any) => {
      if (!t || deletedIds.has(t.id)) return false;
      if (filters.startDate && t.trip_date < filters.startDate) return false;
      if (filters.endDate && t.trip_date > filters.endDate) return false;
      if (filters.driverId !== 'ALL' && t.driver_id !== filters.driverId) return false;

      const isUberTrip = t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'));

      if (filters.dutyType === 'NAVY') return false;
      if (filters.dutyType === 'UBER' && !isUberTrip) return false;

      if (filters.companyId === 'NAVY') return false;
      if (filters.companyId === 'UBER' || filters.companyId === uberCompId) {
        return isUberTrip;
      }
      if (filters.companyId === 'LEGACY') {
        return !isUberTrip;
      }
      if (filters.companyId !== 'ALL') {
        return !isUberTrip && t.company_id === filters.companyId;
      }
      return true;
    });

    const seenUberIds = new Set<string>();
    const seenUberSignatures = new Set<string>();
    const seenTripSignatures = new Set<string>();

    for (const t of filteredTrips) {
      const isUber = t.company_id === uberCompId || (t.notes && String(t.notes).includes('[UBER_EARNINGS:'));
      const driver = driverMap.get(t.driver_id);
      const vehicle = t.vehicle_id ? vehicleMap.get(t.vehicle_id) : undefined;

      if (isUber) {
        seenUberIds.add(t.id);
        const parsed = parseUberTrip(t);

        if (parsed) {
          const amt = parsed.amount || 0;
          const isRent = parsed.category === 'UBER_RENT';
          const cat = parsed.category || (isRent ? 'UBER_RENT' : 'UBER_EARNINGS');
          const uberSig = `${t.driver_id}_${t.trip_date}_${cat}_${amt}_${t.id}`;
          if (seenUberSignatures.has(uberSig)) continue;
          seenUberSignatures.add(uberSig);

          items.push({
            id: `uber-${t.id}`,
            driver_id: t.driver_id,
            company_id: t.company_id,
            vehicle_id: t.vehicle_id,
            trip_date: t.trip_date,
            driver_name: driver?.name || driver?.full_name || 'Driver',
            driver_phone: driver?.phone,
            vehicle_reg: vehicle?.registration_number,
            company_name: isRent ? 'Uber Rent' : 'Uber Platform',
            duty_type: 'UBER',
            billing_rate_per_km: 0,
            trip_type: 'ONE_SIDE',
            one_side_km: 0,
            multiplier: 1,
            total_km: 0,
            earnings: isRent ? 0 : amt,
            uber_rent_amount: isRent ? amt : 0,
            fuel_amount: 0,
            fuel_cost_per_km: 0,
            net_profit: isRent ? parseFloat((-amt).toFixed(2)) : amt,
            created_at: t.created_at || new Date().toISOString(),
            notes:
              parsed.notes ||
              (parsed.rides_count
                ? `${parsed.rides_count} rides logged`
                : isRent
                ? 'Uber Vehicle Rent'
                : 'Uber Platform Earnings'),
            uber_category: cat,
            entry_source: t.entry_source || 'manual',
            is_regularised: t.source === 'regularised' || Boolean(t.regularisation_request_id) || String(t.notes || '').includes('[Regularised]'),
          });
        } else {
          // Uber Daily Total KM entry logged on Uber logout
          const totalKm = resolveEffectiveDailyKm(t);
          const dateKey = `${t.driver_id}_${t.trip_date}`;
          let fuelOnDate = 0;
          if (!assignedFuelDates.has(dateKey)) {
            fuelOnDate = fuelLogs
              .filter(
                (f: any) =>
                  !deletedIds.has(f.id) &&
                  f.driver_id === t.driver_id &&
                  (f.expense_date === t.trip_date || f.log_date === t.trip_date)
              )
              .reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
            assignedFuelDates.add(dateKey);
            fuelOnDate = fuelOnDate * fuelShare(dateKey);
          }

          items.push({
            id: t.id,
            driver_id: t.driver_id,
            company_id: t.company_id,
            vehicle_id: t.vehicle_id,
            trip_date: t.trip_date,
            driver_name: driver?.name || driver?.full_name || 'Driver',
            driver_phone: driver?.phone,
            vehicle_reg: vehicle?.registration_number,
            company_name: 'Uber Daily KM',
            duty_type: 'UBER',
            billing_rate_per_km: 0,
            trip_type: 'ONE_SIDE',
            one_side_km: totalKm,
            multiplier: 1,
            total_km: totalKm,
            earnings: 0,
            fuel_amount: parseFloat(fuelOnDate.toFixed(2)),
            fuel_cost_per_km: totalKm > 0 && fuelOnDate > 0 ? parseFloat((fuelOnDate / totalKm).toFixed(2)) : 0,
            net_profit: parseFloat((-fuelOnDate).toFixed(2)),
            created_at: t.created_at || new Date().toISOString(),
            notes: t.notes || 'Uber Daily Total KM Run',
            entry_source: t.entry_source || 'manual',
            is_regularised: t.source === 'regularised' || Boolean(t.regularisation_request_id) || String(t.notes || '').includes('Regularised'),
          });
        }
      } else {
        const enteredKm = Number(t.entered_km ?? t.one_side_km ?? 0);
        const tripSig = `${t.driver_id}_${t.company_id}_${t.trip_date}_${t.trip_time}_${enteredKm}`;
        if (seenTripSignatures.has(tripSig)) continue;
        seenTripSignatures.add(tripSig);

        const company = companyMap.get(t.company_id);
        const dateKey = `${t.driver_id}_${t.trip_date}`;
        let fuelOnDate = 0;
        if (!assignedFuelDates.has(dateKey)) {
          fuelOnDate = fuelLogs
            .filter(
              (f: any) =>
                !deletedIds.has(f.id) &&
                f.driver_id === t.driver_id &&
                (f.expense_date === t.trip_date || f.log_date === t.trip_date)
            )
            .reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
          assignedFuelDates.add(dateKey);
          fuelOnDate = fuelOnDate * fuelShare(dateKey);
        }

        let ratePerKm = 0;
        if (company?.notes && !isNaN(parseFloat(company.notes))) {
          ratePerKm = parseFloat(company.notes);
        } else if (company?.billing_rate_per_km !== undefined) {
          ratePerKm = Number(company.billing_rate_per_km) || 0;
        }

        const totalKm = Number(t.total_km || 0);
        const earnings = parseFloat((totalKm * ratePerKm).toFixed(2));
        const netProfit = parseFloat((earnings - fuelOnDate).toFixed(2));
        const fuelCostPerKm = totalKm > 0 && fuelOnDate > 0 ? parseFloat((fuelOnDate / totalKm).toFixed(2)) : 0;

        items.push({
          id: t.id,
          driver_id: t.driver_id,
          company_id: t.company_id,
          vehicle_id: t.vehicle_id,
          trip_date: t.trip_date,
          driver_name: driver?.name || driver?.full_name || 'Driver',
          driver_phone: driver?.phone,
          vehicle_reg: vehicle?.registration_number,
          company_name: company?.company_name || company?.name || 'Client (Legacy)',
          billing_rate_per_km: ratePerKm,
          trip_type: t.trip_type || 'ONE_SIDE',
          one_side_km: enteredKm,
          multiplier: Number(t.km_multiplier || t.multiplier || (t.trip_type === 'TWO_SIDE' ? 1 : 2)),
          total_km: totalKm,
          earnings,
          fuel_amount: parseFloat(fuelOnDate.toFixed(2)),
          fuel_cost_per_km: fuelCostPerKm,
          net_profit: netProfit,
          created_at: t.created_at || new Date().toISOString(),
          notes: t.notes,
          entry_source: t.entry_source || 'manual',
        });
      }
    }

    // 3. Standalone Uber earnings from uber_earnings table not already in trips
    const allowUber =
      filters.dutyType !== 'NAVY' &&
      (filters.companyId === 'ALL' || filters.companyId === 'UBER' || filters.companyId === uberCompId);

    if (allowUber) {
      const allUberMap = new Map<string, any>();
      for (const u of uberRows) {
        if (u && u.id && !seenUberIds.has(u.id) && !deletedIds.has(u.id)) {
          if (String(u.category || '').toUpperCase() === 'CASH_COLLECTED') continue;
          allUberMap.set(u.id, u);
        }
      }

      const filteredUber = Array.from(allUberMap.values()).filter((u: any) => {
        const uDate = u.earnings_date || (u.created_at ? u.created_at.split('T')[0] : '');
        if (filters.startDate && uDate < filters.startDate) return false;
        if (filters.endDate && uDate > filters.endDate) return false;
        if (filters.driverId !== 'ALL' && u.driver_id !== filters.driverId) return false;
        return true;
      });

      for (const u of filteredUber) {
        const driver = driverMap.get(u.driver_id);
        const vehicle = u.vehicle_id ? vehicleMap.get(u.vehicle_id) : undefined;
        const amt = Number(u.amount || 0);
        const uDate = u.earnings_date || (u.created_at ? u.created_at.split('T')[0] : getTodayDateIST());
        const isRent = (u.notes && String(u.notes).toLowerCase().includes('rent')) || u.category === 'UBER_RENT';
        const cat: UberEntryType = u.category || (isRent ? 'UBER_RENT' : 'UBER_EARNINGS');
        const sig = `${u.driver_id}_${uDate}_${cat}_${amt}_${u.id}`;
        if (seenUberSignatures.has(sig)) continue;
        seenUberSignatures.add(sig);

        items.push({
          id: `uber-${u.id}`,
          driver_id: u.driver_id,
          company_id: uberCompId,
          vehicle_id: u.vehicle_id,
          trip_date: uDate,
          driver_name: driver?.name || driver?.full_name || 'Driver',
          driver_phone: driver?.phone,
          vehicle_reg: vehicle?.registration_number,
          company_name: isRent ? 'Uber Rent' : 'Uber Platform',
          duty_type: 'UBER',
          billing_rate_per_km: 0,
          trip_type: 'ONE_SIDE',
          one_side_km: 0,
          multiplier: 1,
          total_km: 0,
          earnings: isRent ? 0 : amt,
          uber_rent_amount: isRent ? amt : 0,
          fuel_amount: 0,
          fuel_cost_per_km: 0,
          net_profit: isRent ? parseFloat((-amt).toFixed(2)) : amt,
          created_at: u.created_at || new Date().toISOString(),
          notes: u.notes || (u.rides_count ? `${u.rides_count} rides logged` : isRent ? 'Uber Vehicle Rent' : 'Uber Platform Earnings'),
          uber_category: cat,
          entry_source: u.entry_source || 'manual',
          is_regularised: u.source === 'regularised' || Boolean(u.regularisation_request_id) || String(u.notes || '').includes('[Regularised]'),
        });
      }
    }

    // 3b. Navy-only / Uber-only view: a day whose share of fuel had no km row to sit on (e.g. an Uber
    // earnings-only evening after a Navy shift) puts its share on that day's first row of the shown type,
    // so the filtered totals still add up to the real fuel bought.
    if (onlyType) {
      for (const it of items) {
        const dk = `${it.driver_id}_${it.trip_date}`;
        if (assignedFuelDates.has(dk)) continue;
        const share = fuelShare(dk);
        if (share <= 0) continue;
        const dayFuel = fuelLogs
          .filter(
            (f: any) =>
              !deletedIds.has(f.id) &&
              f.driver_id === it.driver_id &&
              (f.expense_date === it.trip_date || f.log_date === it.trip_date) &&
              (!filters.startDate || it.trip_date >= filters.startDate) &&
              (!filters.endDate || it.trip_date <= filters.endDate)
          )
          .reduce((sum: number, f: any) => sum + Number(f.amount || 0), 0);
        assignedFuelDates.add(dk);
        if (dayFuel <= 0) continue;
        const add = parseFloat((dayFuel * share).toFixed(2));
        it.fuel_amount = parseFloat((Number(it.fuel_amount || 0) + add).toFixed(2));
        it.net_profit = parseFloat((Number(it.net_profit || 0) - add).toFixed(2));
      }
    }

    // 4. Standalone fuel expenses on days where no Navy/UberKM/Legacy trip claimed that dateKey
    if (filters.companyId === 'ALL' && (!filters.dutyType || filters.dutyType === 'ALL')) {
      const filteredFuel = fuelLogs.filter((f: any) => {
        if (!f || deletedIds.has(f.id)) return false;
        const fDate = f.expense_date || f.log_date;
        if (filters.startDate && fDate < filters.startDate) return false;
        if (filters.endDate && fDate > filters.endDate) return false;
        if (filters.driverId !== 'ALL' && f.driver_id !== filters.driverId) return false;
        const dateKey = `${f.driver_id}_${fDate}`;
        return !assignedFuelDates.has(dateKey);
      });

      const standaloneMap = new Map<
        string,
        { id: string; driver_id: string; log_date: string; amount: number; notes?: string; vehicle_id?: string }
      >();
      for (const f of filteredFuel) {
        const fDate = f.expense_date || f.log_date;
        const key = `${f.driver_id}_${fDate}`;
        const existing = standaloneMap.get(key);
        if (existing) {
          existing.amount += Number(f.amount || 0);
        } else {
          standaloneMap.set(key, {
            id: f.id,
            driver_id: f.driver_id,
            log_date: fDate,
            amount: Number(f.amount || 0),
            notes: f.notes,
            vehicle_id: f.vehicle_id,
          });
        }
      }

      standaloneMap.forEach((entry, key) => {
        const driver = driverMap.get(entry.driver_id);
        const vehicle = entry.vehicle_id ? vehicleMap.get(entry.vehicle_id) : undefined;
        items.push({
          id: `fuel-${entry.id || key}`,
          trip_date: entry.log_date,
          driver_name: driver?.name || driver?.full_name || 'Driver',
          driver_phone: driver?.phone,
          vehicle_reg: vehicle?.registration_number,
          company_name: 'Fuel Log (Direct)',
          billing_rate_per_km: 0,
          trip_type: 'ONE_SIDE',
          one_side_km: 0,
          multiplier: 1,
          total_km: 0,
          earnings: 0,
          fuel_amount: parseFloat(entry.amount.toFixed(2)),
          fuel_cost_per_km: 0,
          net_profit: parseFloat((-entry.amount).toFixed(2)),
          created_at: entry.log_date + 'T12:00:00.000Z',
          notes: entry.notes || 'Fuel Purchase',
        });
      });
    }

    return items.sort((a, b) => (b.trip_date > a.trip_date ? 1 : b.trip_date < a.trip_date ? -1 : 0));
  }

  // Filtered Reports Data (Cloud-First)
  static async fetchDetailedReportsAsync(filters: ReportFilterCriteria): Promise<DetailedReportItem[]> {
    const navySettings = await this.fetchNavyContractSettingsAsync();
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const [tRes, fRes, pRes, cRes, vRes, uRes, dRes, odoRes] = await Promise.all([
          supabase.from('trips').select('*'),
          supabase.from('fuel_expenses').select('*'),
          supabase.from('profiles').select('*'),
          supabase.from('companies').select('*'),
          supabase.from('vehicles').select('*'),
          supabase.from('uber_earnings').select('*').then((r) => r, () => ({ data: [] })),
          supabase.from('duty_sessions').select('*'),
          supabase.from('vehicle_odometer_logs').select('*').then((r) => r, () => ({ data: [] })),
        ]);

        return this._assembleDetailedReportItems({
          trips: Array.isArray(tRes.data) ? tRes.data : [],
          fuelLogs: Array.isArray(fRes.data) ? fRes.data : [],
          drivers: Array.isArray(pRes.data) ? pRes.data : [],
          companies: Array.isArray(cRes.data) ? cRes.data : [],
          vehicles: Array.isArray(vRes.data) ? vRes.data : [],
          uberRows: Array.isArray(uRes.data) ? uRes.data : [],
          dutySessions: Array.isArray(dRes.data) ? dRes.data : [],
          odometerLogs: Array.isArray(odoRes?.data) ? odoRes.data : [],
          filters,
          deletedIds: getDeletedEntityIds(),
          navySettings,
        });
      } catch (err) {
        console.error('Supabase fetchDetailedReportsAsync error:', err);
      }
    }

    return this.getDetailedReports(filters);
  }

  static getDetailedReports(filters: ReportFilterCriteria): DetailedReportItem[] {
    return this._assembleDetailedReportItems({
      trips: this.getTrips(),
      fuelLogs: this.getFuelLogs(),
      drivers: this.getDrivers(),
      companies: this.getCompanies(),
      vehicles: this.getVehicles(),
      uberRows: this.getUberEarnings(),
      dutySessions: this.getDutySessions(),
      odometerLogs: this.getOdometerLogs(),
      filters,
      deletedIds: getDeletedEntityIds(),
      navySettings: this.getNavyContractSettings(),
    });
  }

  // ==========================================
  // WORKING HOURS & DUTY REPORTS
  // ==========================================
  static async fetchWorkingHoursReportsAsync(filters: ReportFilterCriteria): Promise<DutySessionReportItem[]> {
    const navySettings = await this.fetchNavyContractSettingsAsync();
    let rawSessions: any[] = [];
    let drivers: Profile[] = this.getDrivers();
    let vehicles: Vehicle[] = this.getVehicles();
    let trips: Trip[] = this.getTrips();
    let odometerLogs: VehicleOdometerLog[] = this.getOdometerLogs();

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const [dRes, pRes, vRes, tRes, drvRes, odoRes] = await Promise.all([
          supabase.from('duty_sessions').select('*').order('start_time', { ascending: false }),
          supabase.from('profiles').select('*'),
          supabase.from('vehicles').select('*'),
          supabase.from('trips').select('*'),
          supabase.from('drivers').select('*'),
          supabase.from('vehicle_odometer_logs').select('*').then((r) => r, () => ({ data: [] })),
        ]);

        if (Array.isArray(odoRes?.data)) {
          odometerLogs = odoRes.data.map((row: any) => ({
            id: row.id,
            vehicle_id: row.vehicle_id,
            driver_id: row.driver_id || null,
            duty_session_id: row.duty_session_id || null,
            log_date: row.log_date,
            opening_odometer: row.opening_odometer != null ? Number(row.opening_odometer) : null,
            closing_odometer: Number(row.closing_odometer || 0),
            daily_km: Number(row.daily_km || 0),
            source: (row.source as OdometerLogSource) || 'LOGOUT',
            entry_source: (row.entry_source as EntrySource) || 'manual',
            notes: row.notes || undefined,
            created_at: row.created_at || new Date().toISOString(),
          }));
        }

        const drvMap = new Map<string, string | null>();
        if (Array.isArray(drvRes.data)) {
          for (const drv of drvRes.data) {
            if (drv.id) drvMap.set(drv.id, drv.vehicle_id || null);
            if (drv.user_id) drvMap.set(drv.user_id, drv.vehicle_id || null);
          }
        }

        if (Array.isArray(dRes.data)) rawSessions = dRes.data;
        if (Array.isArray(pRes.data)) {
          drivers = pRes.data.map((p: any) => ({
            id: p.id,
            role: (p.role as 'ADMIN' | 'DRIVER') || 'DRIVER',
            full_name: p.full_name || p.name || 'Driver',
            username: p.username,
            phone: p.phone,
            license_number: p.license_number,
            assigned_vehicle_id: drvMap.get(p.id) || drvMap.get(p.user_id) || p.assigned_vehicle_id || undefined,
            is_active: p.status ? p.status === 'ACTIVE' : true,
            created_at: p.created_at || new Date().toISOString(),
          }));
        }
        if (Array.isArray(vRes.data)) {
          vehicles = vRes.data.map((v: any) => ({
            id: v.id,
            registration_number: v.registration_number,
            model: v.model,
            fuel_type: v.fuel_type || 'CNG',
            is_active: v.status ? v.status === 'ACTIVE' : true,
            created_at: v.created_at || new Date().toISOString(),
          }));
        }
        if (Array.isArray(tRes.data)) {
          trips = tRes.data.map((t: any) => ({
            id: t.id,
            driver_id: t.driver_id,
            company_id: t.company_id,
            vehicle_id: t.vehicle_id,
            duty_session_id: t.duty_session_id,
            one_side_km: Number(t.entered_km || t.one_side_km || 0),
            trip_type: t.trip_type || 'ONE_SIDE',
            multiplier: (Number(t.km_multiplier) === 1 || t.trip_type === 'TWO_SIDE' ? 1 : 2) as (1 | 2),
            total_km: Number(t.total_km || 0),
            trip_date: t.trip_date || (t.created_at ? t.created_at.split('T')[0] : getTodayDateIST()),
            notes: t.notes,
            created_at: t.created_at,
          }));
        }
      } catch (err) {
        console.error('Supabase fetchWorkingHoursReportsAsync error:', err);
      }
    }

    if (rawSessions.length === 0) {
      rawSessions = this.getDutySessions();
    }

    const deletedIds = getDeletedEntityIds();
    // Ignore accidental shifts shorter than 5 minutes (e.g. a 1-minute Uber start before switching to Navy)
    const isTinyShift = (x: DutySession) => {
      if (!x.end_time) return false;
      const mins = x.total_working_minutes ? Number(x.total_working_minutes) : calculateWorkingHours(x.start_time, x.end_time).totalMinutes;
      return mins < 5;
    };
    const validSessions = rawSessions.filter((s) => s && !deletedIds.has(s.id) && !isTinyShift(s));

    // A day's odometer km belongs to the whole day: give it to the day's LAST shift only (no double counting)
    const lastSessionOfDay = new Map<string, DutySession>();
    for (const x of validSessions) {
      const xDate = x.session_date || getDateISTFromTimestamp(x.start_time);
      const xDrv = drivers.find((d) => d.id === x.driver_id);
      const xVeh = x.vehicle_id || xDrv?.assigned_vehicle_id || '';
      const k = `${xVeh}_${xDate}`;
      const cur = lastSessionOfDay.get(k);
      const endT = (y: DutySession) => new Date(y.end_time || y.start_time).getTime();
      if (!cur || endT(x) > endT(cur)) lastSessionOfDay.set(k, x);
    }

    // Pre-sum daily Navy minutes per (driver_id, sessionDate) so split Navy shifts on the same day never double-count ₹1,800
    const navyDailyMinutesMap = new Map<string, number>();
    for (const s of validSessions) {
      const sDuty: DutyType = (s.duty_type as DutyType) || 'NAVY';
      if (sDuty !== 'NAVY') continue;
      const sDate = s.session_date || getDateISTFromTimestamp(s.start_time);
      const calc = calculateWorkingHours(s.start_time, s.end_time);
      const mins = s.total_working_minutes ? Number(s.total_working_minutes) : calc.totalMinutes;
      const key = `${s.driver_id}_${sDate}`;
      navyDailyMinutesMap.set(key, (navyDailyMinutesMap.get(key) || 0) + mins);
    }

    const claimedNavyRevenueKeys = new Set<string>();
    const driverMap = new Map(drivers.map((d) => [d.id, d]));
    const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));

    // Sort newest first; we iterate oldest->newest or claim revenue on the primary/first session of each day
    const sortedSessions = [...validSessions].sort((a, b) => {
      const tA = new Date(a.start_time).getTime();
      const tB = new Date(b.start_time).getTime();
      return tB - tA;
    });

    const items: DutySessionReportItem[] = [];

    for (const s of sortedSessions) {
      const driver = driverMap.get(s.driver_id);
      const vehicleId = s.vehicle_id || driver?.assigned_vehicle_id;
      const vehicle = vehicleId ? vehicleMap.get(vehicleId) : undefined;
      const sessionDate = s.session_date || getDateISTFromTimestamp(s.start_time);

      // Filter by date
      if (filters.startDate && sessionDate < filters.startDate) continue;
      if (filters.endDate && sessionDate > filters.endDate) continue;

      // Filter by driver
      if (filters.driverId !== 'ALL' && s.driver_id !== filters.driverId) continue;

      const sessionDutyType: DutyType = (s.duty_type as DutyType) || 'NAVY';

      // Filter by duty type (NAVY vs UBER)
      if (filters.dutyType && filters.dutyType !== 'ALL' && sessionDutyType !== filters.dutyType) continue;

      const duration = calculateWorkingHours(s.start_time, s.end_time);
      const totalMinutes = s.total_working_minutes ? Number(s.total_working_minutes) : duration.totalMinutes;
      const formattedDuration = formatDurationMinutes(totalMinutes);

      // Find distance trips related to this session/driver on this date (exclude UBER_EARNINGS rupee pseudo-KM rows)
      const matchingTrips = trips.filter((t) => {
        if (t.notes && String(t.notes).includes('[UBER_EARNINGS:')) return false;
        return t.duty_session_id === s.id || (t.driver_id === s.driver_id && t.trip_date === sessionDate);
      });
      const tripsKm = matchingTrips.reduce((sum, t) => sum + (t.total_km || 0), 0);
      const explicitSessionKm = Number(s.total_km || 0);
      const dayOdoKm = odometerLogs
        .filter((o) => o && !deletedIds.has(o.id) && o.log_date === sessionDate && o.vehicle_id === vehicleId)
        .reduce((sum, o) => sum + Number(o.daily_km || 0), 0);
      const isLastOfDay = lastSessionOfDay.get(`${vehicleId || ''}_${sessionDate}`)?.id === s.id;
      // Same rule as Day-by-day: km come from the day's odometer reading (closing − previous closing),
      // shown once per day on its last shift. Without a reading, fall back to the shift's own km if sane.
      const finalTotalKm = dayOdoKm > 0
        ? isLastOfDay
          ? dayOdoKm
          : 0
        : explicitSessionKm > 0 && explicitSessionKm < 1000
        ? explicitSessionKm
        : tripsKm;

      // Navy Contract Revenue attribution
      let baseRevenue: number | undefined;
      let extraMinutes: number | undefined;
      let extraHoursText: string | undefined;
      let extraRevenue: number | undefined;
      let navyRevenue: number | undefined;
      let isCombinedSplitShift = false;

      if (sessionDutyType === 'NAVY') {
        const dayKey = `${s.driver_id}_${sessionDate}`;
        if (!claimedNavyRevenueKeys.has(dayKey)) {
          claimedNavyRevenueKeys.add(dayKey);
          const dayTotalMins = navyDailyMinutesMap.get(dayKey) ?? totalMinutes;
          const rev = calculateNavyContractRevenue(dayTotalMins, navySettings);
          baseRevenue = rev.baseRevenue;
          extraMinutes = rev.extraMinutes;
          extraHoursText = rev.extraHoursText;
          extraRevenue = rev.extraRevenue;
          navyRevenue = rev.totalRevenue;
        } else {
          isCombinedSplitShift = true;
          baseRevenue = 0;
          extraMinutes = 0;
          extraHoursText = '0h 00m';
          extraRevenue = 0;
          navyRevenue = 0;
        }
      }

      items.push({
        id: s.id,
        driver_id: s.driver_id,
        duty_type: sessionDutyType,
        driver_name: driver?.full_name || 'Driver',
        driver_username: driver?.username,
        driver_phone: driver?.phone,
        session_date: sessionDate,
        start_time: s.start_time,
        end_time: s.end_time || null,
        total_minutes: totalMinutes,
        formatted_duration: formattedDuration,
        vehicle_reg: vehicle?.registration_number,
        vehicle_model: vehicle?.model,
        status: s.end_time ? 'COMPLETED' : 'ACTIVE',
        trips_count: matchingTrips.length,
        total_km: finalTotalKm,
        notes: s.notes,
        created_at: s.created_at || s.start_time,
        base_revenue: baseRevenue,
        extra_minutes: extraMinutes,
        extra_hours_text: extraHoursText,
        extra_revenue: extraRevenue,
        navy_revenue: navyRevenue,
        is_combined_split_shift: isCombinedSplitShift,
        is_regularised: s.source === 'regularised' || Boolean(s.regularisation_request_id) || String(s.notes || '').includes('[Regularised]'),
      });
    }

    return items;
  }

  // ==========================================
  // LOGIN DETAILS & AUDIT TRACKING
  // ==========================================
  static async recordLoginAuditAsync(
    user: Profile,
    details?: { device?: string; ip?: string; method?: string }
  ): Promise<void> {
    const auditItem: LoginAuditItem = {
      id: generateUUID(),
      user_id: user.id,
      username: user.username || user.full_name.toLowerCase().replace(/\s+/g, ''),
      full_name: user.full_name,
      role: user.role,
      login_time: new Date().toISOString(),
      device_info: details?.device || 'Web Browser',
      status: 'SUCCESS',
      phone: user.phone || '',
      ip_address: details?.ip || 'Direct Session',
    };

    const localAudits = getItem<LoginAuditItem[]>(STORAGE_KEYS.LOGIN_AUDITS, []);
    localAudits.unshift(auditItem);
    setItem(STORAGE_KEYS.LOGIN_AUDITS, localAudits.slice(0, 200));

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        const supabase = createClient();
        const { error: insertErr } = await supabase.from('login_audits').insert({
          id: auditItem.id,
          user_id: UUID_REGEX.test(auditItem.user_id) ? auditItem.user_id : null,
          username: auditItem.username,
          full_name: auditItem.full_name,
          role: auditItem.role,
          login_time: auditItem.login_time,
          device_info: auditItem.device_info,
          status: auditItem.status,
          phone: auditItem.phone || null,
          ip_address: auditItem.ip_address,
        });
        if (insertErr && insertErr.code !== 'PGRST205' && insertErr.code !== '42P01') {
          console.warn('Supabase login_audits insert warning:', insertErr.message);
        }
      } catch (err) {
        console.warn('Supabase recordLoginAuditAsync exception:', err);
      }
    }
  }

  static async fetchLoginAuditsAsync(filters: ReportFilterCriteria): Promise<LoginAuditItem[]> {
    let audits = getItem<LoginAuditItem[]>(STORAGE_KEYS.LOGIN_AUDITS, []);
    let drivers: Profile[] = this.getDrivers();
    let dutySessions: any[] = [];

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      try {
        await this.migrateLocalUberAndLoginAuditsOnceAsync();
        const supabase = createClient();
        const [aRes, pRes, dRes, drvRes] = await Promise.all([
          supabase.from('login_audits').select('*').order('login_time', { ascending: false }),
          supabase.from('profiles').select('*'),
          supabase.from('duty_sessions').select('*').order('start_time', { ascending: false }),
          supabase.from('drivers').select('*'),
        ]);

        const drvMap = new Map<string, string | null>();
        if (Array.isArray(drvRes.data)) {
          for (const drv of drvRes.data) {
            if (drv.id) drvMap.set(drv.id, drv.vehicle_id || null);
            if (drv.user_id) drvMap.set(drv.user_id, drv.vehicle_id || null);
          }
        }

        if (Array.isArray(aRes.data) && aRes.data.length > 0) {
          audits = aRes.data.map((a: any) => ({
            id: a.id,
            user_id: a.user_id,
            username: a.username,
            full_name: a.full_name,
            role: a.role as 'ADMIN' | 'DRIVER',
            login_time: a.login_time,
            device_info: a.device_info || 'Web Portal',
            status: a.status || 'SUCCESS',
            phone: a.phone || '',
            ip_address: a.ip_address,
          }));
        }

        if (Array.isArray(pRes.data)) {
          drivers = pRes.data.map((p: any) => ({
            id: p.id,
            role: (p.role as 'ADMIN' | 'DRIVER') || 'DRIVER',
            full_name: p.full_name || p.name || 'Driver',
            username: p.username,
            phone: p.phone,
            license_number: p.license_number,
            assigned_vehicle_id: drvMap.get(p.id) || drvMap.get(p.user_id) || p.assigned_vehicle_id || undefined,
            is_active: p.status ? p.status === 'ACTIVE' : true,
            created_at: p.created_at || new Date().toISOString(),
          }));
        }

        if (Array.isArray(dRes.data)) {
          dutySessions = dRes.data;
        }
      } catch (err) {
        console.error('Supabase fetchLoginAuditsAsync error:', err);
      }
    }

    if (dutySessions.length === 0) {
      dutySessions = this.getDutySessions();
    }

    const driverMap = new Map(drivers.map((d) => [d.id, d]));

    // Synthesize verified login timestamps from duty sessions (each clock-in is a login event)
    const syntheticDutyLogins: LoginAuditItem[] = [];
    for (const ds of dutySessions) {
      const driver = driverMap.get(ds.driver_id);
      if (ds.start_time) {
        syntheticDutyLogins.push({
          id: `duty-login-${ds.id}`,
          user_id: ds.driver_id,
          username: driver?.username || (driver?.full_name ? driver.full_name.toLowerCase().replace(/\s+/g, '') : 'driver'),
          full_name: driver?.full_name || 'Driver',
          role: 'DRIVER',
          login_time: ds.start_time,
          device_info: 'Mobile PWA App • Shift Clock-In',
          status: 'SUCCESS',
          phone: driver?.phone || '',
          ip_address: 'Active Fleet Session',
        });
      }
    }

    // Synthesize profile registration / initial login events
    const registrationLogins: LoginAuditItem[] = [];
    for (const d of drivers) {
      if (d.created_at) {
        registrationLogins.push({
          id: `reg-login-${d.id}`,
          user_id: d.id,
          username: d.username || d.full_name.toLowerCase().replace(/\s+/g, ''),
          full_name: d.full_name,
          role: d.role,
          login_time: d.created_at,
          device_info: d.role === 'ADMIN' ? 'Admin Account Provisioned' : 'Driver Account Created',
          status: 'SUCCESS',
          phone: d.phone || '',
          ip_address: 'System Onboarding',
        });
      }
    }

    // Combine all and de-duplicate
    const allCombined = [...audits, ...syntheticDutyLogins, ...registrationLogins];
    const seen = new Set<string>();
    const deduplicated: LoginAuditItem[] = [];

    for (const item of allCombined) {
      const key = `${item.user_id}_${item.login_time.slice(0, 16)}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduplicated.push(item);
      }
    }

    // Filter using IST calendar date
    const filtered = deduplicated.filter((item) => {
      const dateStr = item.login_time ? getDateISTFromTimestamp(item.login_time) : '';
      if (filters.startDate && dateStr && dateStr < filters.startDate) return false;
      if (filters.endDate && dateStr && dateStr > filters.endDate) return false;
      if (filters.driverId !== 'ALL' && item.user_id !== filters.driverId) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      const tA = new Date(a.login_time).getTime();
      const tB = new Date(b.login_time).getTime();
      return tB - tA;
    });
  }

  // ============================================================================
  // DRIVER EXPENSES (TOLL, PARKING, CAR WASH, SMALL REPAIR, OTHER) & REIMBURSEMENTS
  // ============================================================================
  static getDriverExpenses(): DriverExpense[] {
    const deletedIds = getDeletedEntityIds();
    const raw = getItem<DriverExpense[]>(STORAGE_KEYS.DRIVER_EXPENSES, []);
    const seen = new Set<string>();
    return raw
      .filter((e) => {
        if (!e || !e.id || deletedIds.has(e.id)) return false;
        if (seen.has(e.id)) return false;
        seen.add(e.id);
        return true;
      })
      .sort((a, b) =>
        b.expense_date !== a.expense_date
          ? b.expense_date > a.expense_date
            ? 1
            : -1
          : (b.created_at || '').localeCompare(a.created_at || '')
      );
  }

  static async fetchDriverExpensesAsync(): Promise<DriverExpense[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getDriverExpenses();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('driver_expenses')
        .select('*')
        .order('expense_date', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const mapped: DriverExpense[] = data
          .filter((r: any) => r && r.id && !deletedIds.has(r.id))
          .map((r: any) => ({
            id: r.id,
            driver_id: r.driver_id,
            vehicle_id: r.vehicle_id || null,
            duty_session_id: r.duty_session_id || null,
            expense_date: r.expense_date || getDateISTFromTimestamp(r.created_at),
            expense_type: (r.expense_type as ExpenseType) || 'OTHER',
            amount: Number(r.amount || 0),
            bill_number: r.bill_number || null,
            note: r.note || null,
            status: (r.status as ExpenseStatus) || 'PENDING',
            reviewed_by: r.reviewed_by || null,
            reviewed_at: r.reviewed_at || null,
            rejection_reason: r.rejection_reason || null,
            entry_source: (r.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(r.edit_history) ? r.edit_history : undefined,
            created_at: r.created_at || new Date().toISOString(),
            updated_at: r.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.DRIVER_EXPENSES, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('Supabase fetchDriverExpensesAsync fallback:', err);
    }
    return this.getDriverExpenses();
  }

  static async addDriverExpenseAsync(params: {
    driver_id: string;
    vehicle_id?: string | null;
    duty_session_id?: string | null;
    expense_date?: string;
    expense_type: ExpenseType;
    amount: number;
    bill_number?: string | null;
    note?: string | null;
    entry_source?: EntrySource;
  }): Promise<DriverExpense> {
    FleetStore.markDataChanged();
    const parsedAmt = parseFloat(Number(params.amount).toFixed(2));
    if (isNaN(parsedAmt) || parsedAmt <= 0) {
      throw new Error('Please enter a valid expense amount greater than ₹0');
    }
    const nowIso = new Date().toISOString();
    const expenseDate = params.expense_date || this.resolveShiftDateIST(params.driver_id, params.duty_session_id);
    const activeDuty = params.duty_session_id
      ? this.getDutySessions().find((s) => s.id === params.duty_session_id)
      : this.getActiveDutySession(params.driver_id);

    const record: DriverExpense = {
      id: generateUUID(),
      driver_id: params.driver_id,
      vehicle_id: params.vehicle_id !== undefined ? params.vehicle_id : activeDuty?.vehicle_id || null,
      duty_session_id: params.duty_session_id !== undefined ? params.duty_session_id : activeDuty?.id || null,
      expense_date: expenseDate,
      expense_type: params.expense_type,
      amount: parsedAmt,
      bill_number: params.bill_number?.trim() || null,
      note: params.note?.trim() || null,
      status: 'PENDING',
      entry_source: params.entry_source || 'manual',
      edit_history: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    let queuedOffline = false;
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();
          const coreExpInsert = {
            id: record.id,
            driver_id: record.driver_id,
            vehicle_id: record.vehicle_id,
            duty_session_id: record.duty_session_id,
            expense_date: record.expense_date,
            expense_type: record.expense_type,
            amount: record.amount,
            bill_number: record.bill_number,
            note: record.note,
            status: 'PENDING',
            created_at: record.created_at,
            updated_at: record.updated_at,
          };
          let { data, error } = await supabase
            .from('driver_expenses')
            .insert({ ...coreExpInsert, entry_source: record.entry_source || 'manual' })
            .select()
            .single();
          if (error) {
            const retryExp = await supabase.from('driver_expenses').insert(coreExpInsert).select().single();
            data = retryExp.data;
            error = retryExp.error;
          }
          if (error) {
            console.warn('Supabase driver_expenses insert fallback/error:', error.message);
            queuedOffline = true;
          } else if (data) {
            record.id = data.id;
            record.created_at = data.created_at || record.created_at;
          }
        } catch (err) {
          console.warn('Supabase addDriverExpenseAsync offline fallback:', err);
          queuedOffline = true;
        }
      }
    }

    const list = [record, ...this.getDriverExpenses().filter((e) => e.id !== record.id)];
    setItem(STORAGE_KEYS.DRIVER_EXPENSES, list);

    if (queuedOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_EXPENSE',
        localEntityId: record.id,
        driverId: record.driver_id,
        payload: { expense: record },
      });
    }

    return record;
  }

  static async updateDriverExpenseAsync(
    id: string,
    updates: Partial<Pick<DriverExpense, 'expense_type' | 'amount' | 'note' | 'bill_number' | 'expense_date' | 'status'>>,
    editor: { id: string; name?: string; role: 'ADMIN' | 'DRIVER' }
  ): Promise<DriverExpense | null> {
    FleetStore.markDataChanged();
    const list = this.getDriverExpenses();
    const idx = list.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const existing = list[idx];

    if (editor.role === 'DRIVER') {
      if (existing.status !== 'PENDING') {
        throw new Error('Reviewed expenses cannot be edited by drivers.');
      }
      if (!canDriverModifyEntry(existing.created_at, existing.driver_id, editor.id)) {
        throw new Error('Entries older than 24 hours are read-only for drivers.');
      }
    }

    const nowIso = new Date().toISOString();
    const nextHistory = appendEditHistory(existing.edit_history, {
      edited_by: editor.id,
      edited_by_name: editor.name,
      edited_by_role: editor.role,
      summary: `Edited expense (${updates.expense_type ?? existing.expense_type}, ₹${updates.amount ?? existing.amount})`,
      previous: {
        expense_type: existing.expense_type,
        amount: existing.amount,
        note: existing.note,
        status: existing.status,
      },
    });

    const updated: DriverExpense = {
      ...existing,
      ...updates,
      edit_history: nextHistory,
      updated_at: nowIso,
    };
    list[idx] = updated;
    setItem(STORAGE_KEYS.DRIVER_EXPENSES, list);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'UPDATE_EXPENSE',
          localEntityId: id,
          driverId: updated.driver_id,
          payload: { expense: updated },
        });
      } else {
        try {
          const supabase = createClient();
          await supabase
            .from('driver_expenses')
            .update({
              expense_type: updated.expense_type,
              amount: updated.amount,
              note: updated.note,
              bill_number: updated.bill_number || null,
              expense_date: updated.expense_date,
              status: updated.status,
              edit_history: nextHistory,
              updated_at: nowIso,
            })
            .eq('id', id);
        } catch (err) {
          console.warn('Supabase updateDriverExpenseAsync offline fallback:', err);
          enqueueOfflineAction({
            id: generateUUID(),
            kind: 'UPDATE_EXPENSE',
            localEntityId: id,
            driverId: updated.driver_id,
            payload: { expense: updated },
          });
        }
      }
    }
    return updated;
  }

  static async reviewDriverExpenseAsync(
    id: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewer: { id: string; name?: string },
    rejectionReason?: string
  ): Promise<DriverExpense | null> {
    FleetStore.markDataChanged();
    const list = this.getDriverExpenses();
    const idx = list.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const existing = list[idx];
    const nowIso = new Date().toISOString();

    const nextHistory = appendEditHistory(existing.edit_history, {
      edited_by: reviewer.id,
      edited_by_name: reviewer.name || 'Admin',
      edited_by_role: 'ADMIN',
      summary: `${decision === 'APPROVED' ? 'Approved' : 'Rejected'} expense${rejectionReason ? `: ${rejectionReason}` : ''}`,
      previous: { status: existing.status },
    });

    const updated: DriverExpense = {
      ...existing,
      status: decision,
      reviewed_by: reviewer.id,
      reviewed_at: nowIso,
      rejection_reason: decision === 'REJECTED' ? (rejectionReason?.trim() || 'Rejected by admin') : null,
      edit_history: nextHistory,
      updated_at: nowIso,
    };
    list[idx] = updated;
    setItem(STORAGE_KEYS.DRIVER_EXPENSES, list);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured() && isDeviceOnline()) {
      try {
        const supabase = createClient();
        await supabase
          .from('driver_expenses')
          .update({
            status: decision,
            reviewed_by: reviewer.id,
            reviewed_at: nowIso,
            rejection_reason: updated.rejection_reason,
            edit_history: nextHistory,
            updated_at: nowIso,
          })
          .eq('id', id);
        triggerLedgerSync({ source_table: 'driver_expenses', source_id: id });
      } catch (err) {
        console.warn('Supabase reviewDriverExpenseAsync warning:', err);
      }
    }
    return updated;
  }

  static async deleteDriverExpenseAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    markEntityDeleted(id);
    setItem(
      STORAGE_KEYS.DRIVER_EXPENSES,
      this.getDriverExpenses().filter((e) => e.id !== id)
    );
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_EXPENSE',
          localEntityId: id,
          driverId: '',
          payload: { id },
        });
        return true;
      }
      try {
        const supabase = createClient();
        await supabase.from('driver_expenses').delete().eq('id', id);
        triggerLedgerSync({ source_table: 'driver_expenses', source_id: id });
      } catch {
        enqueueOfflineAction({
          id: generateUUID(),
          kind: 'DELETE_EXPENSE',
          localEntityId: id,
          driverId: '',
          payload: { id },
        });
      }
    }
    return true;
  }

  static getMonthlyApprovedReimbursements(
    monthPrefix: string,
    driverId: string = 'ALL'
  ): { totalApproved: number; totalPending: number; byDriver: Map<string, number> } {
    const byDriver = new Map<string, number>();
    let totalApproved = 0;
    let totalPending = 0;
    for (const e of this.getDriverExpenses()) {
      if (!e.expense_date || !e.expense_date.startsWith(monthPrefix)) continue;
      if (driverId !== 'ALL' && e.driver_id !== driverId) continue;
      if (e.status === 'APPROVED') {
        const amt = Number(e.amount || 0);
        totalApproved += amt;
        byDriver.set(e.driver_id, (byDriver.get(e.driver_id) || 0) + amt);
      } else if (e.status === 'PENDING') {
        totalPending += Number(e.amount || 0);
      }
    }
    return {
      totalApproved: parseFloat(totalApproved.toFixed(2)),
      totalPending: parseFloat(totalPending.toFixed(2)),
      byDriver,
    };
  }

  // ============================================================================
  // SERVICE & ISSUE REPORTS (SERVICE DONE ₹5,500/20K, TYRE, BATTERY, NOISE, ACCIDENT)
  // ============================================================================
  static getServiceIssues(): ServiceIssueReport[] {
    const deletedIds = getDeletedEntityIds();
    const raw = getItem<ServiceIssueReport[]>(STORAGE_KEYS.SERVICE_ISSUES, []);
    const seen = new Set<string>();
    return raw
      .filter((i) => {
        if (!i || !i.id || deletedIds.has(i.id)) return false;
        if (seen.has(i.id)) return false;
        seen.add(i.id);
        return true;
      })
      .sort((a, b) =>
        b.report_date !== a.report_date
          ? b.report_date > a.report_date
            ? 1
            : -1
          : (b.created_at || '').localeCompare(a.created_at || '')
      );
  }

  static async fetchServiceIssuesAsync(): Promise<ServiceIssueReport[]> {
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return this.getServiceIssues();
    }
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('service_issues')
        .select('*')
        .order('report_date', { ascending: false });
      if (!error && Array.isArray(data)) {
        const deletedIds = getDeletedEntityIds();
        const mapped: ServiceIssueReport[] = data
          .filter((r: any) => r && r.id && !deletedIds.has(r.id))
          .map((r: any) => ({
            id: r.id,
            vehicle_id: r.vehicle_id,
            driver_id: r.driver_id,
            duty_session_id: r.duty_session_id || null,
            report_date: r.report_date || getDateISTFromTimestamp(r.created_at),
            issue_type: (r.issue_type as ServiceIssueType) || 'NOISE_PROBLEM',
            odometer: Number(r.odometer || 0),
            note: r.note || null,
            status: (r.status as ServiceIssueStatus) || 'REPORTED',
            cost_amount: r.cost_amount !== null && r.cost_amount !== undefined ? Number(r.cost_amount) : null,
            linked_service_log_id: r.linked_service_log_id || null,
            resolved_by: r.resolved_by || null,
            resolved_at: r.resolved_at || null,
            entry_source: (r.entry_source as EntrySource) || 'manual',
            edit_history: Array.isArray(r.edit_history) ? r.edit_history : undefined,
            created_at: r.created_at || new Date().toISOString(),
            updated_at: r.updated_at || undefined,
          }));
        setItem(STORAGE_KEYS.SERVICE_ISSUES, mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('Supabase fetchServiceIssuesAsync fallback:', err);
    }
    return this.getServiceIssues();
  }

  static async reportServiceIssueAsync(params: {
    vehicle_id: string;
    driver_id: string;
    duty_session_id?: string | null;
    report_date?: string;
    issue_type: ServiceIssueType;
    odometer: number;
    note?: string | null;
    entry_source?: EntrySource;
  }): Promise<ServiceIssueReport> {
    FleetStore.markDataChanged();
    const parsedOdo = parseFloat(Number(params.odometer).toFixed(1));
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      throw new Error('Please enter a valid odometer reading');
    }
    const reportDate = params.report_date || this.resolveShiftDateIST(params.driver_id, params.duty_session_id);
    const prevOdo = await this.getPreviousVehicleOdometerAsync(params.vehicle_id, reportDate);
    const veh = this.getVehicles().find((v) => v.id === params.vehicle_id);
    const minReading = Math.max(prevOdo?.reading ?? 0, Number(veh?.current_odometer ?? 0));
    if (minReading > 0 && parsedOdo < minReading) {
      throw new Error(
        `Odometer (${parsedOdo.toLocaleString()} km) cannot be less than last reading (${minReading.toLocaleString()} km)`
      );
    }

    const nowIso = new Date().toISOString();
    const activeDuty = params.duty_session_id
      ? this.getDutySessions().find((s) => s.id === params.duty_session_id)
      : this.getActiveDutySession(params.driver_id);

    const record: ServiceIssueReport = {
      id: generateUUID(),
      vehicle_id: params.vehicle_id,
      driver_id: params.driver_id,
      duty_session_id: params.duty_session_id !== undefined ? params.duty_session_id : activeDuty?.id || null,
      report_date: reportDate,
      issue_type: params.issue_type,
      odometer: parsedOdo,
      note: params.note?.trim() || null,
      status: 'REPORTED',
      entry_source: params.entry_source || 'manual',
      edit_history: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    let queuedOffline = false;
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      if (!isDeviceOnline()) {
        queuedOffline = true;
      } else {
        try {
          const supabase = createClient();
          const coreIssInsert = {
            id: record.id,
            vehicle_id: record.vehicle_id,
            driver_id: record.driver_id,
            duty_session_id: record.duty_session_id,
            report_date: record.report_date,
            issue_type: record.issue_type,
            odometer: record.odometer,
            note: record.note,
            status: 'REPORTED',
            created_at: record.created_at,
            updated_at: record.updated_at,
          };
          let { data, error } = await supabase
            .from('service_issues')
            .insert({ ...coreIssInsert, entry_source: record.entry_source || 'manual' })
            .select()
            .single();
          if (error) {
            const retryIss = await supabase.from('service_issues').insert(coreIssInsert).select().single();
            data = retryIss.data;
            error = retryIss.error;
          }
          if (error) {
            console.warn('Supabase service_issues insert fallback/error:', error.message);
            queuedOffline = true;
          } else if (data) {
            record.id = data.id;
            record.created_at = data.created_at || record.created_at;
          }
        } catch (err) {
          console.warn('Supabase reportServiceIssueAsync offline fallback:', err);
          queuedOffline = true;
        }
      }
    }

    const list = [record, ...this.getServiceIssues().filter((i) => i.id !== record.id)];
    setItem(STORAGE_KEYS.SERVICE_ISSUES, list);

    if (queuedOffline) {
      enqueueOfflineAction({
        id: generateUUID(),
        kind: 'ADD_SERVICE_ISSUE',
        localEntityId: record.id,
        driverId: record.driver_id,
        payload: { issue: record },
      });
    }

    return record;
  }

  static async resolveServiceIssueAsync(params: {
    issueId: string;
    costAmount?: number;
    workshopName?: string;
    notes?: string;
    adminId: string;
    adminName?: string;
    entry_source?: EntrySource;
  }): Promise<{ issue: ServiceIssueReport; serviceLog: VehicleServiceLog } | null> {
    FleetStore.markDataChanged();
    const list = this.getServiceIssues();
    const idx = list.findIndex((i) => i.id === params.issueId);
    if (idx === -1) return null;
    const issue = list[idx];

    const defaultCost = issue.issue_type === 'SERVICE_DONE' ? DEFAULT_20K_SERVICE_COST : 0;
    const costAmt = parseFloat(
      Number(params.costAmount !== undefined ? params.costAmount : defaultCost).toFixed(2)
    );
    if (isNaN(costAmt) || costAmt < 0) {
      throw new Error('Please enter a valid cost amount');
    }

    const mappedServiceType: ServiceLogType =
      issue.issue_type === 'SERVICE_DONE'
        ? 'PERIODIC_20K'
        : issue.issue_type === 'TYRE'
          ? 'BRAKES_TIRES'
          : issue.issue_type === 'BATTERY' || issue.issue_type === 'ACCIDENT' || issue.issue_type === 'NOISE_PROBLEM'
            ? 'REPAIR'
            : 'OTHER';

    const serviceLog = await this.recordVehicleServiceAsync({
      id: issue.linked_service_log_id || undefined,
      vehicle_id: issue.vehicle_id,
      driver_id: issue.driver_id,
      logged_by_id: params.adminId,
      logged_by_name: params.adminName || 'Admin',
      logged_by_role: 'ADMIN',
      service_date: issue.report_date,
      service_odometer: issue.odometer,
      bill_amount: costAmt,
      service_type: mappedServiceType,
      reset_service_cycle: issue.issue_type === 'SERVICE_DONE',
      workshop_name: params.workshopName?.trim() || `Driver Report (${issue.issue_type.replace('_', ' ')})`,
      notes: params.notes?.trim() || issue.note || undefined,
      entry_source: params.entry_source || issue.entry_source || 'manual',
    });

    const nowIso = new Date().toISOString();
    const nextHistory = appendEditHistory(issue.edit_history, {
      edited_by: params.adminId,
      edited_by_name: params.adminName || 'Admin',
      edited_by_role: 'ADMIN',
      summary: `Resolved with cost ₹${costAmt.toLocaleString()} and updated vehicle service log`,
      previous: { status: issue.status, cost_amount: issue.cost_amount ?? null },
    });

    const updatedIssue: ServiceIssueReport = {
      ...issue,
      status: 'RESOLVED',
      cost_amount: costAmt,
      linked_service_log_id: serviceLog.id,
      resolved_by: params.adminId,
      resolved_at: nowIso,
      edit_history: nextHistory,
      updated_at: nowIso,
    };

    list[idx] = updatedIssue;
    setItem(STORAGE_KEYS.SERVICE_ISSUES, list);

    if (typeof window !== 'undefined' && isLiveSupabaseConfigured() && isDeviceOnline()) {
      try {
        const supabase = createClient();
        await supabase
          .from('service_issues')
          .update({
            status: 'RESOLVED',
            cost_amount: costAmt,
            linked_service_log_id: serviceLog.id,
            resolved_by: params.adminId,
            resolved_at: nowIso,
            edit_history: nextHistory,
            updated_at: nowIso,
          })
          .eq('id', issue.id);
      } catch (err) {
        console.warn('Supabase resolveServiceIssueAsync warning:', err);
      }
    }

    return { issue: updatedIssue, serviceLog };
  }

  static async deleteServiceIssueAsync(id: string): Promise<boolean> {
    FleetStore.markDataChanged();
    markEntityDeleted(id);
    setItem(
      STORAGE_KEYS.SERVICE_ISSUES,
      this.getServiceIssues().filter((i) => i.id !== id)
    );
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured() && isDeviceOnline()) {
      try {
        const supabase = createClient();
        await supabase.from('service_issues').delete().eq('id', id);
      } catch {
        // ignore offline delete warning
      }
    }
    return true;
  }

  // ============================================================================
  // OFFLINE QUEUE REPLAY (WITH CONCURRENCY MUTEX, LEDGER SYNC & EDIT/DELETE SUPPORT)
  // ============================================================================
  static async syncOfflineQueueAsync(): Promise<{ synced: number; remaining: number }> {
    if (FleetStore.offlineSyncInFlight) return FleetStore.offlineSyncInFlight;
    if (typeof window === 'undefined' || !isLiveSupabaseConfigured() || !isDeviceOnline()) {
      return { synced: 0, remaining: getOfflineQueue().length };
    }
    const initialQueue = getOfflineQueue();
    if (initialQueue.length === 0) return { synced: 0, remaining: 0 };

    FleetStore.offlineSyncInFlight = (async () => {
      const queue = getOfflineQueue();
      const supabase = createClient();
      let synced = 0;

      for (const item of queue) {
        try {
          if (item.kind === 'START_DUTY') {
            const p = item.payload || {};
            const opts = { ...(p.opts || {}) };
            const coreInsert = {
              id: item.localEntityId,
              driver_id: item.driverId,
              vehicle_id: p.vehicleId || null,
              duty_type: p.dutyType || 'NAVY',
              session_date: p.sessionDate || getDateISTFromTimestamp(p.startTime),
              start_time: p.startTime,
              end_time: null,
              status: 'ACTIVE',
              notes: p.notes || null,
            };
            const fullInsert = {
              ...coreInsert,
              ...(opts.entrySource ? { entry_source: opts.entrySource } : {}),
              ...(opts.odometerStart !== undefined ? { odometer_start: opts.odometerStart } : {}),
            };
            let { error } = await supabase.from('duty_sessions').upsert(fullInsert, { onConflict: 'id' });
            if (error) {
              const retry = await supabase.from('duty_sessions').upsert(coreInsert, { onConflict: 'id' });
              error = retry.error;
            }
            if (error) throw new Error(error.message);
          } else if (item.kind === 'END_DUTY') {
            const p = item.payload || {};
            // duty_sessions has no status column: a finished shift is one with end_time
            const coreUpd: Record<string, any> = {
              end_time: p.endTime,
              total_working_minutes: p.totalMinutes || 0,
              ...(p.totalKm !== undefined ? { total_km: p.totalKm } : {}),
              ...(p.notes ? { notes: p.notes } : {}),
            };
            const fullUpd: Record<string, any> = {
              ...coreUpd,
              ...(p.odometerEnd !== undefined ? { odometer_end: p.odometerEnd } : {}),
              ...(p.navyRev
                ? {
                    base_revenue: p.navyRev.baseRevenue,
                    extra_minutes: p.navyRev.extraMinutes,
                    extra_revenue: p.navyRev.extraRevenue,
                    total_revenue: p.navyRev.totalRevenue,
                  }
                : {}),
            };
            let { error } = await supabase.from('duty_sessions').update(fullUpd).eq('id', p.sessionId);
            if (error) {
              const retry = await supabase.from('duty_sessions').update(coreUpd).eq('id', p.sessionId);
              error = retry.error;
            }
            if (error) throw new Error(error.message);
            if (p.dutyType === 'NAVY' || p.navyRev) {
              triggerLedgerSync({
                source_table: 'navy_duty_day',
                driver_id: item.driverId,
                start_time: p.startTime || p.endTime,
              });
            }
          } else if (item.kind === 'ADD_TRIP') {
            const t: Trip = item.payload.trip;
            const coreTrip = {
              id: t.id,
              driver_id: t.driver_id,
              company_id: t.company_id,
              vehicle_id: t.vehicle_id || null,
              entered_km: t.one_side_km,
              trip_type: t.trip_type,
              km_multiplier: t.multiplier || (t.trip_type === 'TWO_SIDE' ? 1 : 2),
              total_km: t.total_km,
              trip_date: t.trip_date,
              trip_time: t.trip_time || getCurrentTime24IST(),
              created_at: t.created_at,
              notes: t.notes || null,
            };
            let { error } = await supabase
              .from('trips')
              .upsert({ ...coreTrip, entry_source: t.entry_source || 'manual' }, { onConflict: 'id' });
            if (error) {
              const retry = await supabase.from('trips').upsert(coreTrip, { onConflict: 'id' });
              error = retry.error;
            }
            if (error) throw new Error(error.message);
          } else if (item.kind === 'ADD_FUEL' || item.kind === 'UPDATE_FUEL') {
            const fuel: FuelLog = item.payload.fuel;
            const stationAndBill = [
              fuel.fuel_station_name ? `Station: ${fuel.fuel_station_name}` : '',
              fuel.bill_number ? `Bill#: ${fuel.bill_number}` : '',
              fuel.notes || '',
            ]
              .filter(Boolean)
              .join(' | ');
            const cleanNotes = fuel.liters_or_kg
              ? (stationAndBill ? `${fuel.liters_or_kg} L/Kg | ${stationAndBill}` : `${fuel.liters_or_kg} L/Kg`)
              : (stationAndBill || null);
            const coreFuel = {
              id: fuel.id,
              driver_id: fuel.driver_id,
              vehicle_id: fuel.vehicle_id || null,
              fuel_type: fuel.fuel_type || 'CNG',
              amount: fuel.amount,
              expense_date: fuel.log_date,
              created_at: fuel.created_at,
              notes: cleanNotes,
            };
            const fullFuel = {
              ...coreFuel,
              entry_source: fuel.entry_source || 'manual',
              ...(fuel.odometer_reading != null ? { odometer_reading: fuel.odometer_reading } : {}),
              ...(fuel.fuel_station_name ? { fuel_station_name: fuel.fuel_station_name } : {}),
              ...(fuel.bill_number ? { bill_number: fuel.bill_number } : {}),
            };
            let { error } = await supabase.from('fuel_expenses').upsert(fullFuel, { onConflict: 'id' });
            if (error) {
              const retry = await supabase.from('fuel_expenses').upsert(coreFuel, { onConflict: 'id' });
              error = retry.error;
            }
            if (error) throw new Error(error.message);
            triggerLedgerSync({ source_table: 'fuel_expenses', source_id: fuel.id });
          } else if (item.kind === 'DELETE_FUEL') {
            const cleanId = item.payload.id || item.localEntityId;
            await supabase.from('fuel_expenses').delete().eq('id', cleanId);
            triggerLedgerSync({ source_table: 'fuel_expenses', source_id: cleanId });
          } else if (item.kind === 'ADD_ODOMETER') {
            const l: VehicleOdometerLog = item.payload.log;
            const coreRow = {
              id: l.id,
              vehicle_id: l.vehicle_id,
              driver_id: l.driver_id || null,
              duty_session_id: l.duty_session_id || null,
              log_date: l.log_date,
              opening_odometer: l.opening_odometer ?? null,
              closing_odometer: l.closing_odometer,
              daily_km: l.daily_km,
              source: l.source || 'MANUAL',
              notes: l.notes || null,
              created_at: l.created_at,
              updated_at: l.updated_at || new Date().toISOString(),
            };
            const fullRow = { ...coreRow, entry_source: l.entry_source || 'manual' };
            let { error } = await supabase.from('vehicle_odometer_logs').upsert(fullRow, { onConflict: 'vehicle_id,log_date' });
            if (error) {
              const retry = await supabase.from('vehicle_odometer_logs').upsert(coreRow, { onConflict: 'vehicle_id,log_date' });
              error = retry.error;
            }
            if (error) throw new Error(error.message);
            await supabase
              .from('vehicles')
              .update({ current_odometer: l.closing_odometer })
              .eq('id', l.vehicle_id)
              .then(() => null, () => null);
          } else if (item.kind === 'DELETE_ODOMETER') {
            const delId = item.payload.id || item.localEntityId;
            await supabase.from('vehicle_odometer_logs').delete().eq('id', delId);
            const changed: VehicleOdometerLog[] = Array.isArray(item.payload.changedLogs) ? item.payload.changedLogs : [];
            if (changed.length > 0) {
              await supabase.from('vehicle_odometer_logs').upsert(
                changed.map((l) => ({
                  id: l.id,
                  vehicle_id: l.vehicle_id,
                  driver_id: l.driver_id || null,
                  duty_session_id: l.duty_session_id || null,
                  log_date: l.log_date,
                  opening_odometer: l.opening_odometer ?? null,
                  closing_odometer: l.closing_odometer,
                  daily_km: l.daily_km,
                  source: l.source || 'MANUAL',
                  notes: l.notes || null,
                  created_at: l.created_at,
                  updated_at: new Date().toISOString(),
                })),
                { onConflict: 'vehicle_id,log_date' }
              );
            }
            if (item.payload.vehicle_id) {
              await supabase
                .from('vehicles')
                .update({ current_odometer: item.payload.latestClosingOdometer ?? null })
                .eq('id', item.payload.vehicle_id)
                .then(() => null, () => null);
            }
          } else if (item.kind === 'ADD_UBER_EARNING') {
            const u: UberEarning = item.payload.earning;
            const compId = item.payload.uberCompanyId || '9047dffb-994d-459f-a221-334cb5296a38';
            const encodedNotes = `[UBER_EARNINGS:${JSON.stringify({
              amount: u.amount,
              cash_collected: u.cash_collected || 0,
              no_trips_today: Boolean(u.no_trips_today),
              rides: u.rides_count || (u.no_trips_today ? 0 : 1),
              category: u.category,
              notes: u.notes || (u.category === 'UBER_RENT' ? 'Uber Rent' : 'Uber Earnings'),
            })}]`;
            const origTripTime = u.created_at ? formatTimeIST(u.created_at) : getCurrentTimeIST();
            const { error: tErr } = await supabase.from('trips').upsert({
              id: u.id,
              driver_id: u.driver_id,
              company_id: compId,
              vehicle_id: u.vehicle_id || null,
              trip_date: u.earnings_date,
              trip_time: origTripTime,
              created_at: u.created_at,
              entered_km: u.no_trips_today ? 0 : (u.rides_count && u.rides_count > 0 ? u.rides_count : 1),
              trip_type: 'TWO_SIDE',
              km_multiplier: 1,
              total_km: u.amount,
              entry_source: u.entry_source || 'manual',
              notes: encodedNotes,
            });
            if (tErr) throw new Error(tErr.message);
            await supabase
              .from('uber_earnings')
              .upsert({
                id: u.id,
                driver_id: u.driver_id,
                vehicle_id: u.vehicle_id || null,
                duty_session_id: u.duty_session_id || null,
                amount: u.amount,
                cash_collected: u.cash_collected || 0,
                no_trips_today: Boolean(u.no_trips_today),
                rides_count: u.no_trips_today ? 0 : (u.rides_count || null),
                category: u.category,
                earnings_date: u.earnings_date,
                entry_source: u.entry_source || 'manual',
                notes: encodedNotes,
              }, { onConflict: 'id' })
              .then(() => null, () => null);
            triggerLedgerSync({ source_table: 'uber_earnings', source_id: u.id });
          } else if (item.kind === 'UPDATE_UBER_EARNING') {
            const cleanId = item.payload.id || item.localEntityId;
            const updates = item.payload.updates || {};
            const encodedNotes = item.payload.encodedNotes;
            await Promise.all([
              supabase.from('uber_earnings').update({
                ...(updates.earnings_date ? { earnings_date: updates.earnings_date } : {}),
                ...(updates.amount !== undefined ? { amount: updates.amount } : {}),
                ...(updates.category ? { category: updates.category } : {}),
                ...(encodedNotes ? { notes: encodedNotes } : {}),
                updated_at: new Date().toISOString(),
              }).eq('id', cleanId),
              supabase.from('trips').update({
                ...(updates.earnings_date ? { trip_date: updates.earnings_date } : {}),
                ...(updates.amount !== undefined ? { total_km: updates.amount } : {}),
                ...(encodedNotes ? { notes: encodedNotes } : {}),
              }).eq('id', cleanId),
            ]);
            triggerLedgerSync({ source_table: 'uber_earnings', source_id: cleanId });
          } else if (item.kind === 'DELETE_UBER_EARNING') {
            const cleanId = item.payload.id || item.localEntityId;
            await Promise.all([
              supabase.from('uber_earnings').delete().eq('id', cleanId),
              supabase.from('trips').delete().eq('id', cleanId),
            ]);
            triggerLedgerSync({ source_table: 'uber_earnings', source_id: cleanId });
          } else if (item.kind === 'ADD_EXPENSE' || item.kind === 'UPDATE_EXPENSE') {
            const e: DriverExpense = item.payload.expense;
            const { error } = await supabase.from('driver_expenses').upsert({
              id: e.id,
              driver_id: e.driver_id,
              vehicle_id: e.vehicle_id || null,
              duty_session_id: e.duty_session_id || null,
              expense_date: e.expense_date,
              expense_type: e.expense_type,
              amount: e.amount,
              bill_number: e.bill_number || null,
              note: e.note || null,
              status: e.status,
              entry_source: e.entry_source || 'manual',
              edit_history: e.edit_history || [],
              created_at: e.created_at,
              updated_at: e.updated_at || new Date().toISOString(),
            }, { onConflict: 'id' });
            if (error) throw new Error(error.message);
          } else if (item.kind === 'DELETE_EXPENSE') {
            const delId = item.payload.id || item.localEntityId;
            await supabase.from('driver_expenses').delete().eq('id', delId);
            triggerLedgerSync({ source_table: 'driver_expenses', source_id: delId });
          } else if (item.kind === 'ADD_SERVICE_ISSUE') {
            const iss: ServiceIssueReport = item.payload.issue;
            const { error } = await supabase.from('service_issues').upsert({
              id: iss.id,
              vehicle_id: iss.vehicle_id,
              driver_id: iss.driver_id,
              duty_session_id: iss.duty_session_id || null,
              report_date: iss.report_date,
              issue_type: iss.issue_type,
              odometer: iss.odometer,
              note: iss.note || null,
              status: iss.status,
              entry_source: iss.entry_source || 'manual',
              created_at: iss.created_at,
              updated_at: iss.updated_at || new Date().toISOString(),
            }, { onConflict: 'id' });
            if (error) throw new Error(error.message);
          }

          removeOfflineAction(item.id);
          synced += 1;
        } catch (err: any) {
          updateOfflineActionError(item.id, err?.message || 'Sync error');
        }
      }

      return { synced, remaining: getOfflineQueue().length };
    })().finally(() => {
      FleetStore.offlineSyncInFlight = null;
    });

    return FleetStore.offlineSyncInFlight;
  }
}


