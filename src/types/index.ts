export type UserRole = 'ADMIN' | 'DRIVER';
export type FuelType = 'CNG' | 'PETROL';
export type TripType = 'ONE_SIDE' | 'TWO_SIDE';
export type DutyStatus = 'ACTIVE' | 'COMPLETED';
export type DutyType = 'NAVY' | 'UBER';
export type NavyOvertimeMode = 'PRO_RATA' | 'HALF_HOUR' | 'FULL_HOUR';
export type EntrySource = 'ai_scan' | 'manual';

export interface NavyContractSettings {
  baseHours: number; // default 10
  baseRevenue: number; // default 1800
  extraHourRate: number; // default 200
  overtimeMode: NavyOvertimeMode; // default 'PRO_RATA'
  updatedAt?: string;
}

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  username?: string;
  phone?: string;
  license_number?: string;
  assigned_vehicle_id?: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
  // joined fields
  assigned_vehicle?: Vehicle;
}

export interface Vehicle {
  id: string;
  registration_number: string;
  model: string;
  fuel_type: FuelType;
  is_active: boolean;
  current_odometer?: number | null;
  service_interval_km?: number | null;
  last_service_odometer?: number | null;
  next_service_odometer?: number | null;
  last_service_date?: string | null;
  created_at: string;
}

export interface EditHistoryEntry {
  edited_at: string; // UTC ISO string
  edited_by: string;
  edited_by_name?: string;
  edited_by_role: UserRole;
  summary: string;
  previous?: Record<string, unknown>;
}

export type ServiceLogType =
  | 'PERIODIC_20K'
  | 'OIL_FILTER'
  | 'BRAKES_TIRES'
  | 'REPAIR'
  | 'OTHER';

export interface VehicleServiceLog {
  id: string;
  vehicle_id: string;
  driver_id?: string | null;
  logged_by_id?: string | null;
  logged_by_name?: string;
  logged_by_role?: UserRole;
  service_date: string; // YYYY-MM-DD (IST)
  service_odometer: number;
  next_due_odometer?: number | null;
  bill_amount: number;
  service_type: ServiceLogType;
  reset_service_cycle: boolean;
  workshop_name?: string;
  notes?: string;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  updated_at?: string;
  vehicle?: Vehicle;
}

export interface VehicleServiceStatus {
  intervalKm: number;
  currentOdometer: number;
  lastServiceOdometer: number;
  nextDueOdometer: number;
  kmRemaining: number;
  progressPercent: number;
  status: 'OK' | 'DUE_SOON' | 'OVERDUE';
}

export interface ServiceReportRow {
  id: string;
  service_date: string;
  vehicle_id: string;
  vehicle_reg: string;
  vehicle_model?: string;
  service_type: ServiceLogType;
  service_odometer: number;
  next_due_odometer: number | null;
  bill_amount: number;
  reset_service_cycle: boolean;
  logged_by_name: string;
  logged_by_role: UserRole;
  workshop_name?: string;
  notes?: string;
  entry_source?: EntrySource;
  raw: VehicleServiceLog;
}

export type OdometerLogSource = 'LOGOUT' | 'MANUAL' | 'ADMIN' | 'SHIFT_START' | 'NAVY_END' | 'REGULARISED';

export interface VehicleOdometerLog {
  id: string;
  vehicle_id: string;
  driver_id?: string | null;
  duty_session_id?: string | null;
  log_date: string; // YYYY-MM-DD (IST)
  opening_odometer?: number | null; // Previous / Yesterday closing odometer
  closing_odometer: number; // Today closing odometer
  daily_km: number; // closing_odometer - opening_odometer (0 if baseline/first reading)
  source?: OdometerLogSource;
  regularisation_request_id?: string | null;
  entry_source?: EntrySource;
  notes?: string;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  updated_at?: string;
  vehicle?: Vehicle;
  driver?: Profile;
}

export interface OdometerReportRow {
  id: string;
  log_date: string;
  vehicle_id: string;
  vehicle_reg: string;
  vehicle_model?: string;
  driver_id?: string | null;
  driver_name: string;
  opening_odometer: number | null;
  closing_odometer: number;
  daily_km: number;
  cng_amount: number;
  petrol_amount: number;
  fuel_amount: number;
  fuel_cost_per_km: number;
  renter_km?: number; // night rent km in this reading (renter paid fuel, not costed)
  source?: OdometerLogSource;
  entry_source?: EntrySource;
  notes?: string;
  raw: VehicleOdometerLog;
}

export interface Company {
  id: string;
  name: string;
  contact_person?: string;
  phone?: string;
  email?: string;
  billing_rate_per_km?: number;
  notes?: string;
  is_active: boolean;
  created_at: string;
}

export interface DutySession {
  id: string;
  driver_id: string;
  vehicle_id?: string;
  duty_type?: DutyType;
  session_date?: string;
  start_time: string;
  end_time?: string | null;
  status: DutyStatus;
  total_km?: number;
  odometer_start?: number | null;
  odometer_end?: number | null;
  total_working_minutes?: number;
  base_revenue?: number;
  extra_minutes?: number;
  extra_revenue?: number;
  total_revenue?: number;
  notes?: string;
  source?: string;
  regularisation_request_id?: string | null;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  // joined fields
  driver?: Profile;
  vehicle?: Vehicle;
}

export interface Trip {
  id: string;
  driver_id: string;
  company_id: string;
  vehicle_id?: string;
  duty_session_id?: string | null;
  one_side_km: number;
  trip_type: TripType;
  multiplier: 1 | 2;
  total_km: number;
  trip_date: string; // YYYY-MM-DD
  trip_time?: string; // HH:MM:SS or HH:MM AM/PM
  notes?: string;
  source?: string;
  regularisation_request_id?: string | null;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  // joined fields
  company?: Company;
  driver?: Profile;
  vehicle?: Vehicle;
}

export interface FuelLog {
  id: string;
  driver_id: string;
  vehicle_id?: string;
  duty_session_id?: string | null;
  fuel_type: FuelType;
  amount: number;
  liters_or_kg?: number | null;
  odometer_reading?: number | null;
  fuel_station_name?: string | null;
  bill_number?: string | null;
  log_date: string; // YYYY-MM-DD
  log_time?: string; // HH:MM:SS or HH:MM
  notes?: string;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  // joined fields
  driver?: Profile;
  vehicle?: Vehicle;
}

export type UberEntryType = 'UBER_EARNINGS' | 'UBER_RENT';

export interface UberEarning {
  id: string;
  driver_id: string;
  vehicle_id?: string;
  duty_session_id?: string | null;
  amount: number;
  cash_collected?: number;
  no_trips_today?: boolean;
  rides_count?: number | null;
  earnings_date: string; // YYYY-MM-DD
  category?: UberEntryType;
  notes?: string;
  source?: string;
  regularisation_request_id?: string | null;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  // joined fields
  driver?: Profile;
  vehicle?: Vehicle;
}

export type ExpenseType = 'TOLL' | 'PARKING' | 'CAR_WASH' | 'SMALL_REPAIR' | 'OTHER';
export type ExpenseStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface DriverExpense {
  id: string;
  driver_id: string;
  vehicle_id?: string | null;
  duty_session_id?: string | null;
  expense_date: string; // YYYY-MM-DD (IST)
  expense_type: ExpenseType;
  amount: number;
  bill_number?: string | null;
  note?: string | null;
  status: ExpenseStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  updated_at?: string;
  driver?: Profile;
  vehicle?: Vehicle;
}

export type ServiceIssueType = 'SERVICE_DONE' | 'TYRE' | 'BATTERY' | 'NOISE_PROBLEM' | 'ACCIDENT';
export type ServiceIssueStatus = 'REPORTED' | 'RESOLVED';

export interface ServiceIssueReport {
  id: string;
  vehicle_id: string;
  driver_id: string;
  duty_session_id?: string | null;
  report_date: string; // YYYY-MM-DD (IST)
  issue_type: ServiceIssueType;
  odometer: number;
  note?: string | null;
  status: ServiceIssueStatus;
  cost_amount?: number | null;
  linked_service_log_id?: string | null;
  resolved_by?: string | null;
  resolved_at?: string | null;
  entry_source?: EntrySource;
  edit_history?: EditHistoryEntry[];
  created_at: string;
  updated_at?: string;
  vehicle?: Vehicle;
  driver?: Profile;
}

export interface DriverTodaySummary {
  dutySession: DutySession | null;
  navyDutySession?: DutySession | null;
  uberDutySession?: DutySession | null;
  startTime: string | null;
  endTime: string | null;
  workingHoursText: string;
  navyWorkingHoursText?: string;
  uberWorkingHoursText?: string;
  workingHoursDecimal: number;
  totalTrips: number;
  totalKm: number;
  todayOdometerClosing?: number | null;
  previousOdometerReading?: number | null;
  previousOdometerDate?: string | null;
  fuelExpense: number;
  fuelCostPerKm: number; // fuelExpense / totalKm
  uberEarnings: number;
  uberRent: number;
  tripEarnings: number;
  totalEarnings: number;
  netEarnings: number;
}

export interface AdminSummaryMetrics {
  totalDrivers: number;
  activeDrivers: number;
  onDutyDrivers: number;
  onDutyNavyDrivers?: number;
  onDutyUberDrivers?: number;
  todayTrips: number;
  todayShifts?: number;
  todayNavyShifts?: number;
  todayUberShifts?: number;
  todayKm: number;
  todayOdometerCount?: number;
  todayFuelExpense: number;
  todayCngExpense?: number;
  todayPetrolExpense?: number;
  todayCngKg?: number;
  todayPetrolLiters?: number;
  todayFuelCostPerKm: number;
  todayNavyRevenue?: number;
  todayNavyExtraHoursText?: string;
  todayUberEarnings?: number;
  todayUberRent?: number;
  todayTotalEarnings?: number;
}

export interface ReportFilterCriteria {
  startDate: string;
  endDate: string;
  driverId: string; // 'ALL' or UUID
  companyId: string; // 'ALL' | 'NAVY' | 'UBER' | 'LEGACY' | company UUID
  dutyType?: 'ALL' | DutyType;
}

export interface DetailedReportItem {
  id: string;
  driver_id?: string;
  company_id?: string;
  vehicle_id?: string;
  trip_date: string;
  driver_name: string;
  driver_phone?: string;
  vehicle_reg?: string;
  company_name: string;
  duty_type?: DutyType;
  trip_type: TripType;
  one_side_km: number;
  multiplier: number;
  total_km: number;
  billing_rate_per_km: number;
  earnings: number;
  uber_rent_amount?: number;
  fuel_amount: number;
  fuel_cost_per_km?: number; // fuel_amount / total_km
  net_profit?: number;
  created_at: string;
  notes?: string;
  entry_source?: EntrySource;
  uber_category?: UberEntryType;
  is_regularised?: boolean;
  working_minutes?: number;
  working_hours_text?: string;
  extra_minutes?: number;
  extra_hours_text?: string;
  base_revenue?: number;
  extra_revenue?: number;
  child_items?: DetailedReportItem[];
}

export interface DutySessionReportItem {
  id: string;
  driver_id: string;
  duty_type?: DutyType;
  driver_name: string;
  driver_username?: string;
  driver_phone?: string;
  session_date: string;
  start_time: string;
  end_time?: string | null;
  total_minutes: number;
  formatted_duration: string;
  vehicle_reg?: string;
  vehicle_model?: string;
  status: DutyStatus;
  trips_count: number;
  total_km?: number;
  notes?: string;
  created_at?: string;
  extra_minutes?: number;
  extra_hours_text?: string;
  base_revenue?: number;
  extra_revenue?: number;
  navy_revenue?: number;
  is_combined_split_shift?: boolean;
  is_regularised?: boolean;
}

export interface LoginAuditItem {
  id: string;
  user_id: string;
  username: string;
  full_name: string;
  role: UserRole;
  login_time: string;
  device_info: string;
  status: 'SUCCESS' | 'FAILED';
  ip_address?: string;
  phone?: string;
}

export interface DutyNotification {
  id: string;
  type: 'DUTY_STARTED' | 'DUTY_ENDED';
  duty_type?: DutyType;
  driver_id: string;
  driver_name: string;
  driver_username?: string;
  driver_phone?: string;
  vehicle_reg?: string;
  session_id?: string;
  timestamp: string;
  duration_text?: string;
  notes?: string;
  total_km?: number;
  odometer_end?: number;
  read?: boolean;
}

export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveDayType = 'paid' | 'lop';

export interface LeaveRequestRecord {
  id: string;
  driver_id: string;
  from_date: string; // YYYY-MM-DD
  to_date: string; // YYYY-MM-DD
  days: number;
  reason: string;
  status: LeaveRequestStatus;
  leave_type: LeaveDayType;
  paid_days?: number;
  lop_days?: number;
  decided_by?: string | null;
  decided_at?: string | null;
  admin_note?: string | null;
  created_at: string;
  updated_at?: string;
  driver?: {
    id: string;
    full_name: string;
    username: string;
  };
}

export type RegularisationReason = 'forgot_start' | 'forgot_logout' | 'app_problem' | 'other';
export type RegularisationStatus = 'pending' | 'approved' | 'rejected';

export interface RegularisationRequestRecord {
  id: string;
  driver_id: string;
  work_date: string; // YYYY-MM-DD
  reason: RegularisationReason;
  duty_type: 'navy' | 'uber';
  start_time: string; // HH:MM or ISO
  end_time: string; // HH:MM or ISO
  start_odometer: number;
  end_odometer: number;
  uber_earnings?: number | null;
  cash_collected?: number | null;
  fuel_amount?: number | null;
  notes?: string | null;
  entry_source?: EntrySource;
  existing_session_id?: string | null;
  vehicle_id?: string | null;
  status: RegularisationStatus;
  decided_by?: string | null;
  decided_at?: string | null;
  admin_note?: string | null;
  created_at: string;
  updated_at?: string;
  driver?: {
    id: string;
    full_name: string;
    username: string;
  };
}



