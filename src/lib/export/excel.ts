import { DetailedReportItem, DutySessionReportItem, LoginAuditItem, OdometerReportRow, ServiceReportRow } from '@/types';
import { formatDateTimeIST } from '@/lib/timezone';
import * as XLSX from 'xlsx';

export function exportToExcel(items: DetailedReportItem[], filename: string = 'fleet-report.xlsx') {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const dataRows = items.map((item) => {
    const rate = item.billing_rate_per_km || 0;
    const isRent = item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT';
    const earnings = isRent ? 0 : (item.earnings || 0);
    const rentAmt =
      item.uber_rent_amount ??
      (isRent ? (item.net_profit !== undefined && item.net_profit < 0 ? Math.abs(item.net_profit) : item.earnings || 0) : 0);
    const net = item.net_profit ?? (earnings - item.fuel_amount - rentAmt);
    const kmCost = item.total_km > 0 && item.fuel_amount > 0 ? (item.fuel_amount / item.total_km).toFixed(2) : '0.00';
    return {
      'Trip Date': item.trip_date,
      'Driver Name': item.driver_name,
      'Driver Phone': item.driver_phone || '',
      'Vehicle Reg': item.vehicle_reg || '',
      'Company': item.company_name,
      'Trip Type': item.trip_type,
      'One-Side KM': item.one_side_km,
      'Multiplier': item.multiplier,
      'Total KM': item.total_km,
      'Rate/KM (₹)': rate,
      'Gross Earnings (₹)': earnings,
      'Fuel Amount (₹)': item.fuel_amount,
      'Uber Rent (₹)': rentAmt,
      'Fuel Cost/KM (₹)': kmCost,
      'Net Margin (Earnings - Fuel - Uber Rent) (₹)': net,
      'Notes': item.notes || '',
    };
  });

  // Add Summary Row
  const totalKm = items.reduce((sum, item) => sum + item.total_km, 0);
  const totalEarnings = items.reduce(
    (sum, item) =>
      sum + (item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT' ? 0 : (item.earnings || 0)),
    0
  );
  const totalFuel = items.reduce((sum, item) => sum + item.fuel_amount, 0);
  const totalUberRent = items.reduce(
    (sum, item) =>
      sum +
      (item.uber_rent_amount ??
        (item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT'
          ? item.net_profit !== undefined && item.net_profit < 0
            ? Math.abs(item.net_profit)
            : item.earnings || 0
          : 0)),
    0
  );
  const totalNet = totalEarnings - totalFuel - totalUberRent;
  const costPerKm = totalKm > 0 ? (totalFuel / totalKm).toFixed(2) : '0.00';

  dataRows.push({
    'Trip Date': 'TOTAL',
    'Driver Name': '',
    'Driver Phone': '',
    'Vehicle Reg': '',
    'Company': '',
    'Trip Type': '' as any,
    'One-Side KM': '' as any,
    'Multiplier': '' as any,
    'Total KM': totalKm as any,
    'Rate/KM (₹)': '' as any,
    'Gross Earnings (₹)': totalEarnings as any,
    'Fuel Amount (₹)': totalFuel as any,
    'Uber Rent (₹)': totalUberRent as any,
    'Fuel Cost/KM (₹)': costPerKm as any,
    'Net Margin (Earnings - Fuel - Uber Rent) (₹)': totalNet as any,
    'Notes': `Fleet Avg Cost: ₹${costPerKm}/KM`,
  });

  const worksheet = XLSX.utils.json_to_sheet(dataRows);

  // Set column widths
  worksheet['!cols'] = [
    { wch: 14 }, // Trip Date
    { wch: 22 }, // Driver Name
    { wch: 16 }, // Driver Phone
    { wch: 16 }, // Vehicle Reg
    { wch: 28 }, // Company
    { wch: 12 }, // Trip Type
    { wch: 14 }, // One-Side KM
    { wch: 12 }, // Multiplier
    { wch: 12 }, // Total KM
    { wch: 14 }, // Rate/KM
    { wch: 18 }, // Gross Earnings
    { wch: 16 }, // Fuel Amount (₹)
    { wch: 16 }, // Uber Rent (₹)
    { wch: 16 }, // Fuel Cost/KM (₹)
    { wch: 24 }, // Net Margin (₹)
    { wch: 30 }, // Notes
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Fleet Report');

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
