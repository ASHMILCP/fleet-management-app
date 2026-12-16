import { buildDayByDayExport, DAY_BY_DAY_HEADERS } from './dayByDay';
import { DetailedReportItem, DutySessionReportItem, LoginAuditItem, OdometerReportRow, ServiceReportRow } from '@/types';
import { formatDateTimeIST } from '@/lib/timezone';
import * as XLSX from 'xlsx';

export function exportToExcel(items: DetailedReportItem[], filename: string = 'fleet-report.xlsx') {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }
  const { rows, totals } = buildDayByDayExport(items);
  const H = DAY_BY_DAY_HEADERS;
  const dataRows: Record<string, string | number>[] = rows.map((r) => ({
    [H[0]]: r.date,
    [H[1]]: r.driver,
    [H[2]]: r.vehicle,
    [H[3]]: r.type,
    [H[4]]: Number(r.km.toFixed(1)),
    [H[5]]: Number(r.income.toFixed(2)),
    [H[6]]: Number(r.fuel.toFixed(2)),
    [H[7]]: Number(r.margin.toFixed(2)),
    [H[8]]: r.notes,
  }));
  dataRows.push({
    [H[0]]: 'TOTAL',
    [H[1]]: '',
    [H[2]]: '',
    [H[3]]: '',
    [H[4]]: Number(totals.km.toFixed(1)),
    [H[5]]: Number(totals.income.toFixed(2)),
    [H[6]]: Number(totals.fuel.toFixed(2)),
    [H[7]]: Number(totals.margin.toFixed(2)),
    [H[8]]: '',
  });
  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  worksheet['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 14 }, { wch: 12 }, { wch: 26 }, { wch: 50 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Day by day');
  XLSX.writeFile(workbook, filename);
}

export function exportWorkingHoursToExcel(
  items: DutySessionReportItem[],
  filename: string = 'working-hours-report.xlsx'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const dataRows = items.map((item) => ({
    'Shift Date': item.session_date,
    'Duty Type': item.duty_type === 'UBER' ? 'Uber Duty' : 'Navy Duty',
    'Driver Name': item.driver_name,
    'Driver Username': item.driver_username ? `@${item.driver_username}` : '',
    'Phone': item.driver_phone || '',
    'Vehicle Plate': item.vehicle_reg || 'Unassigned',
    'Vehicle Model': item.vehicle_model || '',
    'Shift Start (IST)': formatDateTimeIST(item.start_time),
    'Shift End (IST)': item.end_time ? formatDateTimeIST(item.end_time) : 'Active / On Duty',
    'Working Duration': item.formatted_duration,
    'Total Minutes': item.total_minutes,
    'Extra Hours (>10h)': item.duty_type === 'NAVY' ? (item.extra_hours_text || '0h 00m') : '-',
    'Navy Revenue (₹)': item.duty_type === 'NAVY' ? (item.navy_revenue ?? 0) : '',
    'Trips Completed': item.trips_count,
    'Distance Covered (KM)': item.total_km || 0,
    'Status': item.status,
    'Notes': item.notes || '',
  }));

  // Summary Row
  const totalMins = items.reduce((sum, item) => sum + item.total_minutes, 0);
  const totalHours = Math.floor(totalMins / 60);
  const totalRemainingMins = totalMins % 60;
  const totalExtraMins = items.reduce((sum, item) => sum + (item.extra_minutes || 0), 0);
  const totalNavyRevenue = items.reduce((sum, item) => sum + (item.navy_revenue || 0), 0);
  const totalKm = items.reduce((sum, item) => sum + (item.total_km || 0), 0);
  const totalTrips = items.reduce((sum, item) => sum + item.trips_count, 0);

  dataRows.push({
    'Shift Date': 'TOTAL',
    'Duty Type': '',
    'Driver Name': '',
    'Driver Username': '',
    'Phone': '',
    'Vehicle Plate': '',
    'Vehicle Model': '',
    'Shift Start (IST)': '',
    'Shift End (IST)': '',
    'Working Duration': `${totalHours}h ${totalRemainingMins.toString().padStart(2, '0')}m`,
    'Total Minutes': totalMins as any,
    'Extra Hours (>10h)': `${Math.floor(totalExtraMins / 60)}h ${(totalExtraMins % 60).toString().padStart(2, '0')}m`,
    'Navy Revenue (₹)': totalNavyRevenue as any,
    'Trips Completed': totalTrips as any,
    'Distance Covered (KM)': totalKm as any,
    'Status': '' as any,
    'Notes': `Total Shifts: ${items.length}`,
  });

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Working Hours');
  XLSX.writeFile(workbook, filename);
}

export function exportLoginDetailsToExcel(
  items: LoginAuditItem[],
  filename: string = 'login-details-report.xlsx'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const dataRows = items.map((item) => ({
    'Login Date & Time (IST)': formatDateTimeIST(item.login_time),
    'Full Name': item.full_name,
    'Username': `@${item.username}`,
    'Role': item.role,
    'Phone': item.phone || '',
    'Device & Platform': item.device_info,
    'IP / Session Ref': item.ip_address || '',
    'Status': item.status,
  }));

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Login Details');
  XLSX.writeFile(workbook, filename);
}

export function exportOdometerLogsToExcel(
  items: OdometerReportRow[],
  filename: string = 'odometer-daily-km-report.xlsx'
) {
  if (!items || items.length === 0) {
    alert('No odometer logs available to export');
    return;
  }

  const dataRows = items.map((item) => ({
    'Date': item.log_date,
    'Vehicle Plate': item.vehicle_reg || 'Unassigned',
    'Driver Name': item.driver_name || 'N/A',
    'Previous Odometer (KM)':
      item.opening_odometer !== null && item.opening_odometer !== undefined
        ? item.opening_odometer
        : 'Baseline',
    'Closing Odometer (KM)': item.closing_odometer,
    'Daily Running KM': item.daily_km,
    'CNG Expense (₹)': item.cng_amount || 0,
    'Petrol Expense (₹)': item.petrol_amount || 0,
    'Total Fuel (₹)': item.fuel_amount,
    'Fuel Cost / KM (₹)': item.fuel_cost_per_km,
    'Source': item.source || 'LOGOUT',
    'Notes': item.notes || '',
  }));

  const totalKm = items.reduce((s, r) => s + Number(r.daily_km || 0), 0);
  const totalCng = items.reduce((s, r) => s + Number(r.cng_amount || 0), 0);
  const totalPetrol = items.reduce((s, r) => s + Number(r.petrol_amount || 0), 0);
  const totalFuel = items.reduce((s, r) => s + Number(r.fuel_amount || 0), 0);

  dataRows.push({
    'Date': 'TOTAL',
    'Vehicle Plate': '',
    'Driver Name': `${items.length} Entries`,
    'Previous Odometer (KM)': '',
    'Closing Odometer (KM)': '' as any,
    'Daily Running KM': parseFloat(totalKm.toFixed(1)),
    'CNG Expense (₹)': parseFloat(totalCng.toFixed(2)),
    'Petrol Expense (₹)': parseFloat(totalPetrol.toFixed(2)),
    'Total Fuel (₹)': parseFloat(totalFuel.toFixed(2)),
    'Fuel Cost / KM (₹)': totalKm > 0 ? parseFloat((totalFuel / totalKm).toFixed(2)) : 0,
    'Source': '' as any,
    'Notes': '',
  });

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Odometer & Daily KM');
  XLSX.writeFile(workbook, filename);
}

export function exportServiceLogsToExcel(
  items: ServiceReportRow[],
  filename: string = 'vehicle-service-history.xlsx'
) {
  if (!items || items.length === 0) {
    alert('No service records available to export');
    return;
  }

  const dataRows = items.map((item) => ({
    'Service Date': item.service_date,
    'Vehicle Plate': item.vehicle_reg || 'Unassigned',
    'Service Type': item.service_type,
    'Odometer at Service (KM)': item.service_odometer,
    'Next Due (KM)': item.next_due_odometer ?? '',
    'Bill Amount (₹)': item.bill_amount,
    'Resets 20K Cycle': item.reset_service_cycle ? 'Yes' : 'No',
    'Workshop / Garage': item.workshop_name || '',
    'Logged By': `${item.logged_by_name} (${item.logged_by_role})`,
    'Notes': item.notes || '',
  }));

  const totalBill = items.reduce((s, r) => s + Number(r.bill_amount || 0), 0);

  dataRows.push({
    'Service Date': 'TOTAL',
    'Vehicle Plate': `${items.length} Services`,
    'Service Type': '' as any,
    'Odometer at Service (KM)': '' as any,
    'Next Due (KM)': '',
    'Bill Amount (₹)': parseFloat(totalBill.toFixed(2)),
    'Resets 20K Cycle': '',
    'Workshop / Garage': '',
    'Logged By': '',
    'Notes': '',
  });

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Service History');
  XLSX.writeFile(workbook, filename);
}




export function exportDriverExpensesToExcel(
  items: Array<{
    expense_date: string;
    driver_name: string;
    vehicle_reg: string;
    category: string;
    amount: number;
    status: string;
    bill_number?: string | null;
    notes?: string | null;
  }>,
  filename: string = 'driver-expenses-report.xlsx'
) {
  if (!items || items.length === 0) {
    alert('No driver expense records available to export');
    return;
  }
  const rows = items.map((e) => ({
    Date: e.expense_date,
    Driver: e.driver_name,
    Vehicle: e.vehicle_reg,
    Category: e.category,
    'Amount (₹)': Number(e.amount || 0),
    Status: e.status,
    'Bill Ref': e.bill_number || '',
    Notes: e.notes || '',
  }));
  rows.push({
    Date: 'TOTAL',
    Driver: `${items.length} Records`,
    Vehicle: '',
    Category: '',
    'Amount (₹)': items.reduce((s, e) => s + Number(e.amount || 0), 0),
    Status: '',
    'Bill Ref': '',
    Notes: '',
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 22 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 12 },
    { wch: 18 },
    { wch: 30 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Driver Expenses');
  XLSX.writeFile(wb, filename);
}
