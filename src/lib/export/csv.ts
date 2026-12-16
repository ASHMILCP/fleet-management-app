import { DetailedReportItem, DutySessionReportItem, LoginAuditItem, OdometerReportRow, ServiceReportRow } from '@/types';
import { formatDateTimeIST } from '@/lib/timezone';

export function exportToCSV(items: DetailedReportItem[], filename: string = 'fleet-report.csv') {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const headers = [
    'Trip Date',
    'Driver Name',
    'Phone',
    'Vehicle Reg No',
    'Company Name',
    'Trip Type',
    'One-Side KM',
    'Multiplier',
    'Total KM',
    'Rate/KM (₹)',
    'Gross Earnings (₹)',
    'Fuel Amount (₹)',
    'Uber Rent (₹)',
    'KM Cost (₹/km)',
    'Net Margin (Earnings - Fuel - Uber Rent) (₹)',
    'Notes',
  ];

  const rows = items.map((item) => {
    const rate = item.billing_rate_per_km || 0;
    const isRent = item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT';
    const earnings = isRent ? 0 : (item.earnings || 0);
    const rentAmt =
      item.uber_rent_amount ??
      (isRent ? (item.net_profit !== undefined && item.net_profit < 0 ? Math.abs(item.net_profit) : item.earnings || 0) : 0);
    const net = item.net_profit ?? (earnings - item.fuel_amount - rentAmt);
    const kmCost = item.total_km > 0 && item.fuel_amount > 0 ? (item.fuel_amount / item.total_km).toFixed(2) : '0.00';
    return [
      item.trip_date,
      `"${item.driver_name.replace(/"/g, '""')}"`,
      `"${(item.driver_phone || '').replace(/"/g, '""')}"`,
      `"${(item.vehicle_reg || '').replace(/"/g, '""')}"`,
      `"${item.company_name.replace(/"/g, '""')}"`,
      item.trip_type,
      item.one_side_km,
      item.multiplier,
      item.total_km,
      rate,
      earnings.toFixed(2),
      item.fuel_amount.toFixed(2),
      rentAmt.toFixed(2),
      kmCost,
      net.toFixed(2),
      `"${(item.notes || '').replace(/"/g, '""')}"`,
    ];
  });

  // Calculate totals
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
  const avgCostPerKm = totalKm > 0 ? (totalFuel / totalKm).toFixed(2) : '0.00';

  const totalRow = [
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    totalKm.toFixed(2),
    '',
    totalEarnings.toFixed(2),
    totalFuel.toFixed(2),
    totalUberRent.toFixed(2),
    avgCostPerKm,
    totalNet.toFixed(2),
    '',
  ];

  const csvContent =
    '\uFEFF' + // UTF-8 BOM for Excel
    [headers.join(','), ...rows.map((r) => r.join(',')), totalRow.join(',')].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}


export function exportWorkingHoursToCSV(
  items: DutySessionReportItem[],
  filename: string = 'working-hours-report.csv'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const headers = [
    'Shift Date',
    'Duty Type',
    'Driver Name',
    'Username',
    'Phone',
    'Vehicle Plate',
    'Shift Start (IST)',
    'Shift End (IST)',
    'Working Duration',
    'Total Minutes',
    'Extra Hours (>10h)',
    'Navy Revenue (₹)',
    'Trips Completed',
    'Total KM',
    'Status',
    'Notes',
  ];

  const rows = items.map((item) => [
    item.session_date,
    item.duty_type === 'UBER' ? 'Uber Duty' : 'Navy Duty',
    `"${item.driver_name.replace(/"/g, '""')}"`,
    `"${(item.driver_username ? '@' + item.driver_username : '').replace(/"/g, '""')}"`,
    `"${(item.driver_phone || '').replace(/"/g, '""')}"`,
    `"${(item.vehicle_reg || 'Unassigned').replace(/"/g, '""')}"`,
    `"${formatDateTimeIST(item.start_time).replace(/"/g, '""')}"`,
    `"${(item.end_time ? formatDateTimeIST(item.end_time) : 'Active / On Duty').replace(/"/g, '""')}"`,
    `"${item.formatted_duration.replace(/"/g, '""')}"`,
    item.total_minutes,
    `"${item.duty_type === 'NAVY' ? (item.extra_hours_text || '0h 00m') : '-'}"`,
    item.duty_type === 'NAVY' ? (item.navy_revenue ?? 0).toFixed(2) : '',
    item.trips_count,
    (item.total_km || 0).toFixed(1),
    item.status,
    `"${(item.notes || '').replace(/"/g, '""')}"`,
  ]);

  const totalMins = items.reduce((sum, item) => sum + item.total_minutes, 0);
  const totalHours = Math.floor(totalMins / 60);
  const totalRemainingMins = totalMins % 60;
  const totalExtraMins = items.reduce((sum, item) => sum + (item.extra_minutes || 0), 0);
  const totalNavyRev = items.reduce((sum, item) => sum + (item.navy_revenue || 0), 0);
  const totalKm = items.reduce((sum, item) => sum + (item.total_km || 0), 0);
  const totalTrips = items.reduce((sum, item) => sum + item.trips_count, 0);

  const totalRow = [
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    `"${totalHours}h ${totalRemainingMins.toString().padStart(2, '0')}m"`,
    totalMins,
    `"${Math.floor(totalExtraMins / 60)}h ${(totalExtraMins % 60).toString().padStart(2, '0')}m"`,
    totalNavyRev.toFixed(2),
    totalTrips,
    totalKm.toFixed(1),
    `"${items.length} Shifts"`,
    '',
  ];

  const csvContent =
    '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(',')), totalRow.join(',')].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}


export function exportLoginDetailsToCSV(
  items: LoginAuditItem[],
  filename: string = 'login-details-report.csv'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const headers = [
    'Login Date & Time (IST)',
    'Driver / User',
    'Username',
    'Role',
    'Phone',
    'Device & Platform',
    'IP / Session Ref',
    'Status',
  ];

  const rows = items.map((item) => [
    `"${formatDateTimeIST(item.login_time).replace(/"/g, '""')}"`,
    `"${item.full_name.replace(/"/g, '""')}"`,
    `"@${item.username.replace(/"/g, '""')}"`,
    item.role,
    `"${(item.phone || '').replace(/"/g, '""')}"`,
    `"${item.device_info.replace(/"/g, '""')}"`,
    `"${(item.ip_address || '').replace(/"/g, '""')}"`,
    item.status,
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportOdometerLogsToCSV(
  items: OdometerReportRow[],
  filename: string = 'odometer-daily-km-report.csv'
) {
  if (!items || items.length === 0) {
    alert('No odometer logs available to export');
    return;
  }

  const headers = [
    'Date',
    'Vehicle Plate',
    'Driver Name',
    'Previous Odometer (KM)',
    'Closing Odometer (KM)',
    'Daily Running KM',
    'CNG Expense (₹)',
    'Petrol Expense (₹)',
    'Total Fuel (₹)',
    'Fuel Cost / KM (₹)',
    'Source',
    'Notes',
  ];

  const rows = items.map((item) => [
    item.log_date,
    `"${(item.vehicle_reg || 'Unassigned').replace(/"/g, '""')}"`,
    `"${(item.driver_name || 'N/A').replace(/"/g, '""')}"`,
    item.opening_odometer !== null && item.opening_odometer !== undefined
      ? item.opening_odometer.toFixed(1)
      : 'Baseline',
    item.closing_odometer.toFixed(1),
    item.daily_km.toFixed(1),
    (item.cng_amount || 0).toFixed(2),
    (item.petrol_amount || 0).toFixed(2),
    item.fuel_amount.toFixed(2),
    item.fuel_cost_per_km.toFixed(2),
    item.source || 'LOGOUT',
    `"${(item.notes || '').replace(/"/g, '""')}"`,
  ]);

  const totalKm = items.reduce((s, r) => s + Number(r.daily_km || 0), 0);
  const totalCng = items.reduce((s, r) => s + Number(r.cng_amount || 0), 0);
  const totalPetrol = items.reduce((s, r) => s + Number(r.petrol_amount || 0), 0);
  const totalFuel = items.reduce((s, r) => s + Number(r.fuel_amount || 0), 0);
  const avgFuelPerKm = totalKm > 0 ? (totalFuel / totalKm).toFixed(2) : '0.00';

  const totalRow = [
    'TOTAL',
    '',
    `"${items.length} Entries"`,
    '',
    '',
    totalKm.toFixed(1),
    totalCng.toFixed(2),
    totalPetrol.toFixed(2),
    totalFuel.toFixed(2),
    avgFuelPerKm,
    '',
    '',
  ];

  const csvContent =
    '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(',')), totalRow.join(',')].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportServiceLogsToCSV(
  items: ServiceReportRow[],
  filename: string = 'vehicle-service-history.csv'
) {
  if (!items || items.length === 0) {
    alert('No service records available to export');
    return;
  }

  const headers = [
    'Service Date',
    'Vehicle Plate',
    'Service Type',
    'Odometer at Service (KM)',
    'Next Due (KM)',
    'Bill Amount (₹)',
    'Resets 20K Cycle',
    'Workshop / Garage',
    'Logged By',
    'Notes',
  ];

  const rows = items.map((item) => [
    item.service_date,
    `"${(item.vehicle_reg || 'Unassigned').replace(/"/g, '""')}"`,
    item.service_type,
    item.service_odometer.toFixed(1),
    item.next_due_odometer !== null && item.next_due_odometer !== undefined
      ? item.next_due_odometer.toFixed(1)
      : '-',
    item.bill_amount.toFixed(2),
    item.reset_service_cycle ? 'Yes' : 'No',
    `"${(item.workshop_name || '').replace(/"/g, '""')}"`,
    `"${item.logged_by_name.replace(/"/g, '""')} (${item.logged_by_role})"`,
    `"${(item.notes || '').replace(/"/g, '""')}"`,
  ]);

  const totalBill = items.reduce((s, r) => s + Number(r.bill_amount || 0), 0);
  const totalRow = [
    'TOTAL',
    `"${items.length} Services"`,
    '',
    '',
    '',
    totalBill.toFixed(2),
    '',
    '',
    '',
    '',
  ];

  const csvContent =
    '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(',')), totalRow.join(',')].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}




export function exportDriverExpensesToCSV(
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
  filename: string = 'driver-expenses-report.csv'
) {
  if (!items || items.length === 0) {
    alert('No driver expense records available to export');
    return;
  }
  const headers = ['Date', 'Driver', 'Vehicle', 'Category', 'Amount (₹)', 'Status', 'Bill Ref', 'Notes'];
  const rows = items.map((e) => [
    e.expense_date,
    `"${(e.driver_name || '').replace(/"/g, '""')}"`,
    `"${(e.vehicle_reg || '').replace(/"/g, '""')}"`,
    e.category,
    Number(e.amount || 0).toFixed(2),
    e.status,
    `"${(e.bill_number || '').replace(/"/g, '""')}"`,
    `"${(e.notes || '').replace(/"/g, '""')}"`,
  ]);
  const totalAmt = items.reduce((s, e) => s + Number(e.amount || 0), 0);
  const totalRow = ['TOTAL', `${items.length} Records`, '', '', totalAmt.toFixed(2), '', '', ''];
  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(',')), totalRow.join(',')].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
