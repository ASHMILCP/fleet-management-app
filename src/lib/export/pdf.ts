import { DetailedReportItem, DutySessionReportItem, LoginAuditItem, OdometerReportRow, ServiceReportRow, ReportFilterCriteria } from '@/types';
import { formatDateTimeIST } from '@/lib/timezone';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';


export function exportToPDF(
  items: DetailedReportItem[],
  filters?: ReportFilterCriteria,
  filename: string = 'fleet-report.pdf'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  // Create A4 Landscape PDF
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  // Calculate aggregates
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

  // Title Header
  doc.setFontSize(18);
  doc.setTextColor(30, 41, 59); // Slate 800
  doc.text('FLEET MANAGEMENT - ACTIVITY & EXPENSE REPORT', 40, 40);

  // Subheader & Metadata
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139); // Slate 500
  const dateRangeStr = filters
    ? `Date Range: ${filters.startDate} to ${filters.endDate} | Timezone: Asia/Kolkata (IST)`
    : 'Timezone: Asia/Kolkata (IST)';
  doc.text(dateRangeStr, 40, 58);

  // Summary Metrics Box
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(40, 70, 762, 45, 4, 4, 'FD');

  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42); // Slate 900
  doc.text(`Total Records: ${items.length}`, 50, 97);
  doc.text(`Distance: ${totalKm.toFixed(1)} KM`, 150, 97);
  doc.text(`Earnings: ₹${totalEarnings.toFixed(2)}`, 265, 97);
  doc.text(`Fuel: ₹${totalFuel.toFixed(2)}`, 390, 97);
  doc.text(`Uber Rent: ₹${totalUberRent.toFixed(2)}`, 495, 97);
  doc.text(`Avg KM Cost: ₹${costPerKm}`, 605, 97);
  doc.text(`Net Margin: ₹${totalNet.toFixed(2)}`, 705, 97);

  // Prepare table data
  const tableData = items.map((item) => {
    const rate = item.billing_rate_per_km || 0;
    const isRent = item.company_name === 'Uber Rent' || item.uber_category === 'UBER_RENT';
    const earnings = isRent ? 0 : (item.earnings || 0);
    const rentAmt =
      item.uber_rent_amount ??
      (isRent ? (item.net_profit !== undefined && item.net_profit < 0 ? Math.abs(item.net_profit) : item.earnings || 0) : 0);
    const net = item.net_profit ?? (earnings - item.fuel_amount - rentAmt);
    const kmCost = item.total_km > 0 && item.fuel_amount > 0 ? `₹${(item.fuel_amount / item.total_km).toFixed(2)}` : '-';
    return [
      item.trip_date,
      item.driver_name,
      item.vehicle_reg || 'N/A',
      item.company_name,
      item.trip_type,
      `${item.one_side_km} km`,
      `x${item.multiplier}`,
      `${item.total_km} km`,
      rate > 0 ? `₹${rate}` : '-',
      `₹${earnings.toFixed(2)}`,
      `₹${item.fuel_amount.toFixed(2)}`,
      `₹${rentAmt.toFixed(2)}`,
      kmCost,
      `₹${net.toFixed(2)}`,
      item.notes || '-',
    ];
  });

  // Append Total Row
  tableData.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    '',
    `${totalKm.toFixed(1)} km`,
    '',
    `₹${totalEarnings.toFixed(2)}`,
    `₹${totalFuel.toFixed(2)}`,
    `₹${totalUberRent.toFixed(2)}`,
    `₹${costPerKm}/km`,
    `₹${totalNet.toFixed(2)}`,
    `Fleet Avg: ₹${costPerKm}/KM`,
  ]);

  autoTable(doc, {
    startY: 125,
    head: [
      [
        'Date',
        'Driver',
        'Vehicle Reg',
        'Company',
        'Trip Type',
        '1-Side KM',
        'Multi',
        'Total KM',
        'Rate/KM',
        'Gross (₹)',
        'Fuel (₹)',
        'Rent (₹)',
        'Cost/KM',
        'Net (₹)',
        'Notes',
      ],
    ],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [37, 99, 235], // Blue 600
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [51, 65, 85],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    footStyles: {
      fillColor: [241, 245, 249],
      fontStyle: 'bold',
      textColor: [15, 23, 42],
    },
    margin: { left: 40, right: 40 },
    didParseCell: function (data) {
      if (data.row.index === tableData.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });

  doc.save(filename);
}

export function exportWorkingHoursToPDF(
  items: DutySessionReportItem[],
  filters?: ReportFilterCriteria,
  filename: string = 'working-hours-report.pdf'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  const totalMins = items.reduce((sum, item) => sum + item.total_minutes, 0);
  const totalHours = Math.floor(totalMins / 60);
  const remainingMins = totalMins % 60;
  const totalExtraMins = items.reduce((sum, item) => sum + (item.extra_minutes || 0), 0);
  const totalNavyRev = items.reduce((sum, item) => sum + (item.navy_revenue || 0), 0);
  const totalTrips = items.reduce((sum, item) => sum + item.trips_count, 0);
  const totalKm = items.reduce((sum, item) => sum + (item.total_km || 0), 0);

  // Title Header
  doc.setFontSize(18);
  doc.setTextColor(30, 41, 59);
  doc.text('FLEET MANAGEMENT - DRIVER WORKING HOURS REPORT', 40, 40);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  const dateRangeStr = filters
    ? `Date Range: ${filters.startDate} to ${filters.endDate} | Timezone: Asia/Kolkata (IST)`
    : 'Timezone: Asia/Kolkata (IST)';
  doc.text(dateRangeStr, 40, 58);

  // Metrics Box
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(40, 70, 762, 45, 4, 4, 'FD');

  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total Shifts: ${items.length}`, 50, 97);
  doc.text(`Working Time: ${totalHours}h ${remainingMins.toString().padStart(2, '0')}m`, 165, 97);
  doc.text(`Extra Hrs: ${Math.floor(totalExtraMins / 60)}h ${(totalExtraMins % 60).toString().padStart(2, '0')}m`, 335, 97);
  doc.text(`Navy Revenue: ₹${totalNavyRev.toFixed(2)}`, 465, 97);
  doc.text(`Total KM: ${totalKm.toFixed(1)} KM`, 650, 97);

  const tableData = items.map((item) => [
    item.session_date,
    item.duty_type === 'UBER' ? 'Uber' : 'Navy',
    item.driver_name + (item.driver_username ? ` (@${item.driver_username})` : ''),
    item.vehicle_reg || 'Unassigned',
    formatDateTimeIST(item.start_time),
    item.end_time ? formatDateTimeIST(item.end_time) : 'Active / On Duty',
    item.formatted_duration,
    item.duty_type === 'NAVY' ? (item.extra_hours_text || '0h 00m') : '-',
    item.duty_type === 'NAVY' ? `₹${(item.navy_revenue ?? 0).toFixed(0)}` : '-',
    `${(item.total_km || 0).toFixed(1)} km`,
    item.status,
    item.notes || '-',
  ]);

  tableData.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    '',
    `${totalHours}h ${remainingMins.toString().padStart(2, '0')}m`,
    `${Math.floor(totalExtraMins / 60)}h ${(totalExtraMins % 60).toString().padStart(2, '0')}m`,
    `₹${totalNavyRev.toFixed(2)}`,
    `${totalKm.toFixed(1)} km`,
    `${items.length} Shifts (${totalTrips} entries)`,
    '',
  ]);

  autoTable(doc, {
    startY: 125,
    head: [
      [
        'Shift Date',
        'Duty',
        'Driver',
        'Vehicle Plate',
        'Shift Start (IST)',
        'Shift End (IST)',
        'Duration',
        'Extra Hrs',
        'Navy Rev',
        'Total KM',
        'Status',
        'Notes',
      ],
    ],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [147, 51, 234], // Purple 600
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [51, 65, 85],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 40, right: 40 },
    didParseCell: function (data) {
      if (data.row.index === tableData.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });

  doc.save(filename);
}

export function exportLoginDetailsToPDF(
  items: LoginAuditItem[],
  filters?: ReportFilterCriteria,
  filename: string = 'login-details-report.pdf'
) {
  if (!items || items.length === 0) {
    alert('No data available to export');
    return;
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFontSize(18);
  doc.setTextColor(30, 41, 59);
  doc.text('FLEET MANAGEMENT - LOGIN & AUDIT REPORT', 40, 40);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  const dateRangeStr = filters
    ? `Date Range: ${filters.startDate} to ${filters.endDate} | Timezone: Asia/Kolkata (IST)`
    : 'Timezone: Asia/Kolkata (IST)';
  doc.text(dateRangeStr, 40, 58);

  const tableData = items.map((item) => [
    formatDateTimeIST(item.login_time),
    item.full_name,
    `@${item.username}`,
    item.role,
    item.device_info,
    item.status,
  ]);

  autoTable(doc, {
    startY: 80,
    head: [
      [
        'Login Timestamp (IST)',
        'Full Name',
        'Username',
        'Role',
        'Device & Platform',
        'Status',
      ],
    ],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [59, 130, 246], // Blue 500
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [51, 65, 85],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 40, right: 40 },
  });

  doc.save(filename);
}

export function exportOdometerLogsToPDF(
  items: OdometerReportRow[],
  filters?: ReportFilterCriteria,
  filename: string = 'odometer-daily-km-report.pdf'
) {
  if (!items || items.length === 0) {
    alert('No odometer logs available to export');
    return;
  }

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('Vehicle Odometer & Daily KM Report', 40, 45);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  const dateRange = filters ? `Date Range: ${filters.startDate} to ${filters.endDate}` : 'All Dates';
  doc.text(dateRange, 40, 65);
  doc.text(`Generated: ${formatDateTimeIST(new Date().toISOString())} (IST)`, 40, 80);

  const totalKm = items.reduce((s, r) => s + Number(r.daily_km || 0), 0);
  const totalCng = items.reduce((s, r) => s + Number(r.cng_amount || 0), 0);
  const totalPetrol = items.reduce((s, r) => s + Number(r.petrol_amount || 0), 0);
  const totalFuel = items.reduce((s, r) => s + Number(r.fuel_amount || 0), 0);
  const costPerKm = totalKm > 0 ? totalFuel / totalKm : 0;

  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text(
    `Entries: ${items.length}   |   Odometer KM: ${totalKm.toFixed(1)} km   |   CNG: ₹${totalCng.toLocaleString('en-IN')}   |   Petrol: ₹${totalPetrol.toLocaleString('en-IN')}   |   Total Fuel: ₹${totalFuel.toLocaleString('en-IN')}   |   Fuel/KM: ₹${costPerKm.toFixed(2)}`,
    40,
    102
  );

  const tableData = items.map((item) => [
    item.log_date,
    item.vehicle_reg || 'Unassigned',
    item.driver_name || 'N/A',
    item.opening_odometer !== null && item.opening_odometer !== undefined
      ? item.opening_odometer.toLocaleString()
      : 'Baseline',
    item.closing_odometer.toLocaleString(),
    `${item.daily_km.toFixed(1)} km`,
    (item.cng_amount || 0) > 0 ? `₹${(item.cng_amount || 0).toFixed(0)}` : '₹0',
    (item.petrol_amount || 0) > 0 ? `₹${(item.petrol_amount || 0).toFixed(0)}` : '₹0',
    item.fuel_amount > 0 ? `₹${item.fuel_amount.toFixed(0)}` : '₹0',
    item.fuel_cost_per_km > 0 ? `₹${item.fuel_cost_per_km.toFixed(2)}` : '-',
    item.source || 'LOGOUT',
    item.notes || '-',
  ]);

  tableData.push([
    'TOTAL',
    '',
    `${items.length} Logs`,
    '',
    '',
    `${totalKm.toFixed(1)} km`,
    `₹${totalCng.toFixed(2)}`,
    `₹${totalPetrol.toFixed(2)}`,
    `₹${totalFuel.toFixed(2)}`,
    `₹${costPerKm.toFixed(2)}`,
    '',
    '',
  ]);

  autoTable(doc, {
    startY: 118,
    head: [
      [
        'Date',
        'Vehicle',
        'Driver',
        'Prev Odo',
        'Closing Odo',
        'Daily KM',
        'CNG (₹)',
        'Petrol (₹)',
        'Total Fuel',
        'Cost/KM',
        'Source',
        'Notes',
      ],
    ],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [37, 99, 235],
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [51, 65, 85],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 40, right: 40 },
    didParseCell: function (data) {
      if (data.row.index === tableData.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });

  doc.save(filename);
}

export function exportServiceLogsToPDF(
  items: ServiceReportRow[],
  filters?: ReportFilterCriteria,
  filename: string = 'vehicle-service-history.pdf'
) {
  if (!items || items.length === 0) {
    alert('No service records available to export');
    return;
  }

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text('Vehicle Service History & 20K Maintenance Bills', 40, 45);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  const dateRange = filters ? `Date Range: ${filters.startDate} to ${filters.endDate}` : 'All Dates';
  doc.text(dateRange, 40, 65);
  doc.text(`Generated: ${formatDateTimeIST(new Date().toISOString())} (IST)`, 40, 80);

  const totalBill = items.reduce((s, r) => s + Number(r.bill_amount || 0), 0);

  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text(
    `Services Logged: ${items.length}   |   Total Service Bills: ₹${totalBill.toLocaleString('en-IN')}`,
    40,
    102
  );

  const tableData = items.map((item) => [
    item.service_date,
    item.vehicle_reg || 'Unassigned',
    item.service_type,
    `${item.service_odometer.toLocaleString()} km`,
    item.next_due_odometer ? `${item.next_due_odometer.toLocaleString()} km` : '-',
    `₹${item.bill_amount.toLocaleString('en-IN')}`,
    item.workshop_name || '-',
    `${item.logged_by_name} (${item.logged_by_role})`,
    item.notes || '-',
  ]);

  tableData.push([
    'TOTAL',
    `${items.length} Services`,
    '',
    '',
    '',
    `₹${totalBill.toFixed(2)}`,
    '',
    '',
    '',
  ]);

  autoTable(doc, {
    startY: 118,
    head: [
      [
        'Date',
        'Vehicle',
        'Type',
        'Odometer',
        'Next Due',
        'Bill Amount',
        'Workshop',
        'Logged By',
        'Notes',
      ],
    ],
    body: tableData,
    theme: 'grid',
    headStyles: {
      fillColor: [16, 185, 129],
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [51, 65, 85],
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 40, right: 40 },
    didParseCell: function (data) {
      if (data.row.index === tableData.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });

  doc.save(filename);
}




export function exportDriverExpensesToPDF(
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
  filters?: ReportFilterCriteria,
  filename: string = 'driver-expenses-report.pdf'
) {
  if (!items || items.length === 0) {
    alert('No driver expense records available to export');
    return;
  }
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(16);
  doc.setTextColor(30, 41, 59);
  doc.text('FLEET MANAGEMENT - DRIVER EXPENSES REPORT', 40, 40);
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(
    filters ? `Date Range: ${filters.startDate} to ${filters.endDate} | Timezone: Asia/Kolkata (IST)` : 'Timezone: Asia/Kolkata (IST)',
    40,
    58
  );
  const totalAmt = items.reduce((s, e) => s + Number(e.amount || 0), 0);
  const tableData = items.map((e) => [
    e.expense_date,
    e.driver_name,
    e.vehicle_reg,
    e.category,
    `₹${Number(e.amount || 0).toFixed(2)}`,
    e.status,
    e.bill_number || '-',
    e.notes || '-',
  ]);
  tableData.push(['TOTAL', `${items.length} Records`, '', '', `₹${totalAmt.toFixed(2)}`, '', '', '']);
  autoTable(doc, {
    startY: 75,
    head: [['Date', 'Driver', 'Vehicle', 'Category', 'Amount (₹)', 'Status', 'Bill Ref', 'Notes']],
    body: tableData,
    theme: 'grid',
    headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 8, textColor: [51, 65, 85] },
    margin: { left: 40, right: 40 },
    didParseCell: function (data) {
      if (data.row.index === tableData.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });
  doc.save(filename);
}
