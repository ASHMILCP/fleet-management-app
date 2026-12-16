'use client';

import React, { useState, useEffect } from 'react';
import { EntrySource, ServiceIssueType, Vehicle } from '@/types';
import { FleetStore } from '@/lib/store';
import { PreviousOdometerResult } from '@/lib/odometer';
import { AI_HIGHLIGHT_INPUT_CLASS, mapScannedToServiceIssueType, ServiceScanData } from '@/lib/scan';
import { useDriverLang } from '@/lib/i18n/driver';
import { getTodayDateIST, getDateISTFromTimestamp } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { Wrench, Disc, BatteryCharging, Volume2, ShieldAlert, Gauge, AlertTriangle, CheckCircle2 } from 'lucide-react';

interface ReportServiceIssueDialogProps {
  driverId: string;
  defaultVehicleId?: string;
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

const ISSUE_OPTIONS: { value: ServiceIssueType; icon: React.ReactNode }[] = [
  { value: 'SERVICE_DONE', icon: <Wrench className="w-4 h-4" /> },
  { value: 'TYRE', icon: <Disc className="w-4 h-4" /> },
  { value: 'BATTERY', icon: <BatteryCharging className="w-4 h-4" /> },
  { value: 'NOISE_PROBLEM', icon: <Volume2 className="w-4 h-4" /> },
  { value: 'ACCIDENT', icon: <ShieldAlert className="w-4 h-4" /> },
];

export const ReportServiceIssueDialog: React.FC<ReportServiceIssueDialogProps> = ({
  driverId,
  defaultVehicleId,
  isOpen,
  onClose,
  onSaved,
}) => {
  const { t } = useDriverLang();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState<string>('');
  const [issueType, setIssueType] = useState<ServiceIssueType>('SERVICE_DONE');
  const [odometer, setOdometer] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [reportDate, setReportDate] = useState<string>(getTodayDateIST());
  const [previousOdo, setPreviousOdo] = useState<PreviousOdometerResult | null>(null);
  const [confirmLargeJump, setConfirmLargeJump] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const labelForIssue = (type: ServiceIssueType): string => {
    switch (type) {
      case 'SERVICE_DONE':
        return t.issServiceDone;
      case 'TYRE':
        return t.issTyre;
      case 'BATTERY':
        return t.issBattery;
      case 'NOISE_PROBLEM':
        return t.issNoiseProblem;
      case 'ACCIDENT':
        return t.issAccident;
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setConfirmLargeJump(false);
    setAiScannedFields(new Set());
    setEntrySource('manual');
    const activeVehicles = FleetStore.getActiveVehicles();
    const list = activeVehicles.length > 0 ? activeVehicles : FleetStore.getVehicles();
    setVehicles(list);

    const activeDuty = FleetStore.getActiveDutySession(driverId);
    const drv = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
    const resolvedVeh = defaultVehicleId || activeDuty?.vehicle_id || drv?.assigned_vehicle_id || list[0]?.id || '';
    const vObj = list.find((v) => v.id === resolvedVeh);

    setVehicleId(resolvedVeh);
    setIssueType('SERVICE_DONE');
    setOdometer(vObj?.current_odometer ? String(vObj.current_odometer) : '');
    setNote('');
    setReportDate(activeDuty?.start_time ? getDateISTFromTimestamp(activeDuty.start_time) : getTodayDateIST());
  }, [isOpen, defaultVehicleId, driverId]);

  useEffect(() => {
    if (!isOpen || !vehicleId) return;
    let cancelled = false;
    FleetStore.getPreviousVehicleOdometerAsync(vehicleId, reportDate).then((prev) => {
      if (!cancelled) setPreviousOdo(prev);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, vehicleId, reportDate]);

  const parsedOdo = parseFloat(odometer);
  const jumpKm =
    previousOdo && !isNaN(parsedOdo) && parsedOdo > 0
      ? parseFloat((parsedOdo - previousOdo.reading).toFixed(1))
      : 0;
  const hasLargeJump = jumpKm > 600;

  const handleAiScanned = (data: ServiceScanData) => {
    const filled = new Set<string>();
    const mappedIssue = mapScannedToServiceIssueType(data.service_type);
    if (mappedIssue) {
      setIssueType(mappedIssue);
      filled.add('service_type');
    }
    if (data.odometer !== null) {
      setOdometer(String(data.odometer));
      filled.add('odometer');
    }
    if (data.date !== null) {
      setReportDate(data.date);
      filled.add('date');
    }
    const extraParts = [
      data.workshop ? `Workshop: ${data.workshop}` : '',
      data.bill_no ? `Bill#: ${data.bill_no}` : '',
      data.amount !== null ? `Est. Bill: ₹${data.amount}` : '',
      data.notes || '',
    ].filter(Boolean);
    if (extraParts.length > 0) {
      setNote((prev) => {
        const scanned = extraParts.join(' | ');
        return prev && prev.trim() ? `${prev.trim()} | ${scanned}` : scanned;
      });
      filled.add('notes');
    }
    if (filled.size > 0) {
      setAiScannedFields(filled);
      setEntrySource('ai_scan');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!vehicleId) {
      setErrorMsg('Please select a vehicle');
      return;
    }
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setErrorMsg('Please enter current odometer reading');
      return;
    }
    if (previousOdo && parsedOdo < previousOdo.reading) {
      setErrorMsg(
        `Odometer (${parsedOdo.toLocaleString()} km) cannot be less than previous reading (${previousOdo.reading.toLocaleString()} km)`
      );
      return;
    }
    if (hasLargeJump && !confirmLargeJump) {
      setErrorMsg(t.jumpOver600Warn);
      return;
    }

    setIsSubmitting(true);
    try {
      const activeDuty = FleetStore.getActiveDutySession(driverId);
      await FleetStore.reportServiceIssueAsync({
        vehicle_id: vehicleId,
        driver_id: driverId,
        duty_session_id: activeDuty?.id || null,
        report_date: reportDate,
        issue_type: issueType,
        odometer: parsedOdo,
        note: note.trim() || null,
        entry_source: entrySource,
      });

      onClose();
      if (onSaved) onSaved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not report service / issue');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t.issueDialogTitle}
      subtitle={t.issueDialogSubtitle}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType="service"
          onScanned={handleAiScanned}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={isOpen}
        />

        {/* VEHICLE */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            Vehicle
          </label>
          <select
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            className="w-full min-h-[46px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_number} — {v.model}
              </option>
            ))}
          </select>
        </div>

        {/* ISSUE TYPE CHIPS */}
        <div className={aiScannedFields.has('service_type') ? 'p-2 rounded-2xl bg-amber-50 border border-amber-400' : ''}>
          <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-2">
            {t.issueTypeLabel}
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ISSUE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setIssueType(opt.value)}
                className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-95 ${
                  issueType === opt.value
                    ? opt.value === 'ACCIDENT'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-md ring-2 ring-rose-300'
                      : opt.value === 'SERVICE_DONE'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-md ring-2 ring-emerald-300'
                        : 'bg-amber-600 text-white border-amber-600 shadow-md ring-2 ring-amber-300'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.icon}
                <span>{labelForIssue(opt.value)}</span>
              </button>
            ))}
          </div>
          {issueType === 'SERVICE_DONE' && (
            <p className="mt-2 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              Standard 20,000 km service cost is pre-configured at ₹5,500 when Admin logs the bill.
            </p>
          )}
        </div>

        {/* ODOMETER + DATE */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <Gauge className="w-4 h-4 text-blue-600" />
              <span>{t.issueOdoLabel}</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min="1"
              value={odometer}
              onChange={(e) => {
                setOdometer(e.target.value);
                setConfirmLargeJump(false);
                setErrorMsg('');
              }}
              placeholder={previousOdo ? `>= ${previousOdo.reading}` : 'e.g. 20590'}
              className={`w-full min-h-[48px] px-4 py-2.5 bg-slate-50 border-2 border-slate-300 focus:border-blue-600 rounded-xl text-slate-900 font-mono font-extrabold text-lg focus:outline-none ${aiScannedFields.has('odometer') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
            {previousOdo && (
              <p className="text-[11px] text-slate-500 mt-1 font-mono">
                Last: {previousOdo.reading.toLocaleString()} km
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Report Date (IST)
            </label>
            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className={`w-full min-h-[48px] px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
          </div>
        </div>

        {hasLargeJump && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2">
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{t.jumpOver600Warn} (+{jumpKm.toLocaleString()} km)</span>
            </div>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={confirmLargeJump}
                onChange={(e) => setConfirmLargeJump(e.target.checked)}
                className="w-4 h-4 rounded border-amber-400 text-amber-600"
              />
              <span>{t.confirmJump600Checkbox}</span>
            </label>
          </div>
        )}

        {/* NOTE */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
            {t.issueNoteLabel}
          </label>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Describe what happened or service details..."
            className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('notes') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
          />
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" size="lg" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            leftIcon={<CheckCircle2 className="w-4 h-4" />}
          >
            {t.submitIssue}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
