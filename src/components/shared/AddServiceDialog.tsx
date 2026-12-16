'use client';

import React, { useState, useEffect } from 'react';
import { EntrySource, ServiceLogType, Vehicle, VehicleServiceLog } from '@/types';
import { FleetStore } from '@/lib/store';
import {
  computeNextServiceMilestone,
  computeVehicleServiceStatus,
  DEFAULT_SERVICE_INTERVAL_KM,
  DEFAULT_20K_SERVICE_COST,
} from '@/lib/service';
import { AI_HIGHLIGHT_INPUT_CLASS, mapScannedToServiceLogType, ServiceScanData } from '@/lib/scan';
import { getTodayDateIST } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import {
  Wrench,
  Calendar,
  Car,
  Gauge,
  IndianRupee,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';

interface AddServiceDialogProps {
  mode?: 'ADMIN' | 'DRIVER';
  driverId?: string | null;
  defaultVehicleId?: string;
  editingLog?: VehicleServiceLog | null;
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export const SERVICE_TYPE_LABELS: Record<ServiceLogType, string> = {
  PERIODIC_20K: '20K Periodic Service',
  OIL_FILTER: 'Engine Oil & Filter',
  BRAKES_TIRES: 'Brakes & Tires',
  REPAIR: 'Repair / Spare Parts',
  OTHER: 'General Checkup / Other',
};

export const AddServiceDialog: React.FC<AddServiceDialogProps> = ({
  mode = 'ADMIN',
  driverId,
  defaultVehicleId,
  editingLog,
  isOpen,
  onClose,
  onSaved,
}) => {
  const todayStr = getTodayDateIST();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState<string>('');
  const [serviceDate, setServiceDate] = useState<string>(todayStr);
  const [serviceOdometer, setServiceOdometer] = useState<string>('');
  const [nextDueOdometer, setNextDueOdometer] = useState<string>('');
  const [billAmount, setBillAmount] = useState<string>('');
  const [serviceType, setServiceType] = useState<ServiceLogType>('PERIODIC_20K');
  const [resetCycle, setResetCycle] = useState<boolean>(true);
  const [workshopName, setWorkshopName] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setAiScannedFields(new Set());
    setEntrySource(editingLog?.entry_source || 'manual');

    const allVehicles = FleetStore.getVehicles();
    const activeVehicles = allVehicles.filter((v) => v.is_active);
    const listToShow = activeVehicles.length > 0 ? activeVehicles : allVehicles;
    setVehicles(listToShow);

    if (editingLog) {
      setVehicleId(editingLog.vehicle_id);
      setServiceDate(editingLog.service_date);
      setServiceOdometer(String(editingLog.service_odometer));
      setNextDueOdometer(
        editingLog.next_due_odometer != null ? String(editingLog.next_due_odometer) : ''
      );
      setBillAmount(String(editingLog.bill_amount));
      setServiceType(editingLog.service_type || 'PERIODIC_20K');
      setResetCycle(editingLog.reset_service_cycle !== false);
      setWorkshopName(editingLog.workshop_name || '');
      setNotes(editingLog.notes || '');
      return;
    }

    let resolvedVehId = defaultVehicleId || '';
    if (!resolvedVehId && driverId) {
      const activeDuty = FleetStore.getActiveDutySession(driverId);
      const drv = FleetStore.getDrivers().find((d) => d.id === driverId) || FleetStore.getCurrentUser();
      resolvedVehId = activeDuty?.vehicle_id || drv?.assigned_vehicle_id || '';
    }
    if (!resolvedVehId && listToShow.length > 0) {
      resolvedVehId = listToShow[0].id;
    }

    const veh = listToShow.find((v) => v.id === resolvedVehId);
    const curOdo = veh?.current_odometer ?? 0;
    const interval = Number(veh?.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM);

    setVehicleId(resolvedVehId);
    setServiceDate(todayStr);
    setServiceType('PERIODIC_20K');
    setResetCycle(true);
    setServiceOdometer(curOdo > 0 ? String(curOdo) : '');
    setNextDueOdometer(curOdo > 0 ? String(computeNextServiceMilestone(curOdo, interval)) : String(interval));
    setBillAmount(String(DEFAULT_20K_SERVICE_COST));
    setWorkshopName('');
    setNotes('');
  }, [isOpen, editingLog, defaultVehicleId, driverId, todayStr]);

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId) || null;
  const currentInterval = Number(selectedVehicle?.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM);
  const currentStatus = selectedVehicle ? computeVehicleServiceStatus(selectedVehicle) : null;

  const handleVehicleChange = (nextVehId: string) => {
    setVehicleId(nextVehId);
    setErrorMsg('');
    if (editingLog) return;
    const veh = vehicles.find((v) => v.id === nextVehId);
    if (veh) {
      const odo = veh.current_odometer ?? 0;
      const interval = Number(veh.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM);
      setServiceOdometer(odo > 0 ? String(odo) : '');
      if (resetCycle) {
        setNextDueOdometer(odo > 0 ? String(computeNextServiceMilestone(odo, interval)) : String(interval));
      }
    }
  };

  const handleServiceTypeChange = (nextType: ServiceLogType) => {
    setServiceType(nextType);
    const shouldReset = nextType === 'PERIODIC_20K' || nextType === 'OIL_FILTER';
    setResetCycle(shouldReset);
    if (nextType === 'PERIODIC_20K' && !billAmount.trim()) {
      setBillAmount(String(DEFAULT_20K_SERVICE_COST));
    }
    if (shouldReset && serviceOdometer && !isNaN(parseFloat(serviceOdometer))) {
      setNextDueOdometer(
        String(computeNextServiceMilestone(parseFloat(serviceOdometer), currentInterval))
      );
    }
  };

  const handleOdometerChange = (val: string) => {
    setServiceOdometer(val);
    setErrorMsg('');
    const parsed = parseFloat(val);
    if (resetCycle && !isNaN(parsed) && parsed > 0 && !editingLog) {
      setNextDueOdometer(String(computeNextServiceMilestone(parsed, currentInterval)));
    }
  };

  const handleAiScanned = (data: ServiceScanData) => {
    const filled = new Set<string>();
    const mappedType = mapScannedToServiceLogType(data.service_type);
    if (mappedType) {
      handleServiceTypeChange(mappedType);
      filled.add('service_type');
    }
    if (data.odometer !== null) {
      handleOdometerChange(String(data.odometer));
      filled.add('odometer');
    }
    if (data.amount !== null) {
      setBillAmount(String(data.amount));
      filled.add('amount');
    }
    if (data.workshop !== null) {
      setWorkshopName(data.workshop);
      filled.add('workshop');
    }
    if (data.date !== null) {
      setServiceDate(data.date);
      filled.add('date');
    }
    const noteText = [data.bill_no ? `Bill#: ${data.bill_no}` : '', data.notes || '']
      .filter(Boolean)
      .join(' | ');
    if (noteText) {
      setNotes(noteText);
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

    const parsedOdo = parseFloat(serviceOdometer);
    const parsedBill = parseFloat(billAmount);
    const parsedNextDue = nextDueOdometer.trim() ? parseFloat(nextDueOdometer) : null;

    if (!vehicleId) {
      setErrorMsg('Please select a vehicle');
      return;
    }
    if (isNaN(parsedOdo) || parsedOdo <= 0) {
      setErrorMsg('Please enter the odometer reading at service');
      return;
    }
    if (isNaN(parsedBill) || parsedBill <= 0) {
      setErrorMsg('Please enter a valid service bill amount (greater than ₹0)');
      return;
    }
    if (resetCycle && parsedNextDue !== null && (isNaN(parsedNextDue) || parsedNextDue <= parsedOdo)) {
      setErrorMsg('Next service due odometer must be greater than current service odometer');
      return;
    }

    setIsSubmitting(true);
    try {
      const currentUser = FleetStore.getCurrentUser();
      await FleetStore.recordVehicleServiceAsync({
        id: editingLog?.id,
        vehicle_id: vehicleId,
        driver_id: driverId ?? currentUser?.id ?? null,
        logged_by_id: currentUser?.id ?? null,
        logged_by_name: currentUser?.full_name || (mode === 'ADMIN' ? 'Admin' : 'Driver'),
        logged_by_role: mode,
        service_date: serviceDate,
        service_odometer: parsedOdo,
        next_due_odometer: resetCycle ? parsedNextDue : null,
        bill_amount: parsedBill,
        service_type: serviceType,
        reset_service_cycle: resetCycle,
        workshop_name: workshopName.trim() || undefined,
        notes: notes.trim() || undefined,
        entry_source: entrySource,
      });

      onClose();
      if (onSaved) onSaved();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save vehicle service record');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingLog ? 'Edit Vehicle Service Record' : 'Mark Vehicle Service Done'}
      subtitle="Record completed maintenance bill & update next 20,000 KM service milestone"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType="service"
          onScanned={handleAiScanned}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${editingLog?.id || 'new'}`}
        />

        {/* VEHICLE */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Car className="w-3.5 h-3.5 text-slate-500" />
            <span>Vehicle *</span>
          </label>
          <select
            value={vehicleId}
            onChange={(e) => handleVehicleChange(e.target.value)}
            disabled={Boolean(editingLog)}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-70"
            required
          >
            {vehicles.length === 0 ? (
              <option value="">No vehicles available</option>
            ) : (
              vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number} — {v.model}
                </option>
              ))
            )}
          </select>
          {currentStatus && (
            <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-500">
                Current Meter: <strong className="font-mono text-slate-900">{currentStatus.currentOdometer.toLocaleString()} km</strong>
              </span>
              <span
                className={`font-bold font-mono ${
                  currentStatus.status === 'OVERDUE'
                    ? 'text-rose-700'
                    : currentStatus.status === 'DUE_SOON'
                    ? 'text-amber-700'
                    : 'text-emerald-700'
                }`}
              >
                Next Due: {currentStatus.nextDueOdometer.toLocaleString()} km
              </span>
            </div>
          )}
        </div>

        {/* SERVICE TYPE */}
        <div className={aiScannedFields.has('service_type') ? 'p-2 rounded-2xl bg-amber-50 border border-amber-400' : ''}>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-slate-500" />
            <span>Service Type *</span>
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {(Object.keys(SERVICE_TYPE_LABELS) as ServiceLogType[]).map((typeKey) => (
              <button
                key={typeKey}
                type="button"
                onClick={() => handleServiceTypeChange(typeKey)}
                className={`p-2.5 rounded-xl border text-xs font-bold transition-all text-center ${
                  serviceType === typeKey
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {SERVICE_TYPE_LABELS[typeKey]}
              </button>
            ))}
          </div>
        </div>

        {/* SERVICE DATE & BILL AMOUNT */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>Service Date *</span>
            </label>
            <input
              type="date"
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
              max={todayStr}
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('date') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-black text-slate-800 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <IndianRupee className="w-3.5 h-3.5 text-emerald-600" />
              <span>Total Bill Amount (₹) *</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="1"
              value={billAmount}
              onChange={(e) => {
                setBillAmount(e.target.value);
                setErrorMsg('');
              }}
              placeholder="e.g. 6500"
              className={`w-full px-3.5 py-2.5 bg-slate-50 border-2 border-emerald-500/30 focus:border-emerald-600 rounded-xl text-slate-900 font-mono font-extrabold text-base focus:ring-2 focus:ring-emerald-500/20 focus:outline-none ${aiScannedFields.has('amount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
              autoFocus
            />
          </div>
        </div>

        {/* SERVICE ODOMETER & NEXT DUE MILESTONE */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-blue-600" />
              <span>Odometer at Service (KM) *</span>
            </label>
            <input
              type="number"
              step="0.1"
              min="1"
              value={serviceOdometer}
              onChange={(e) => handleOdometerChange(e.target.value)}
              placeholder="e.g. 20590"
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('odometer') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-emerald-600" />
              <span>Next service at (auto, every 20,000 km)</span>
            </label>
            <input
              type="number"
              step="100"
              min="1"
              value={nextDueOdometer}
              readOnly
              title="Services are every 20,000 km (20k, 40k, 60k...). Worked out from the service odometer."
              disabled={!resetCycle}
              placeholder="e.g. 40000"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono font-bold text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:opacity-50"
            />
          </div>
        </div>

        {/* RESET 20K CYCLE CHECKBOX */}
        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-200 cursor-pointer">
          <input
            type="checkbox"
            checked={resetCycle}
            onChange={(e) => {
              const checked = e.target.checked;
              setResetCycle(checked);
              if (checked && serviceOdometer && !isNaN(parseFloat(serviceOdometer))) {
                setNextDueOdometer(
                  String(computeNextServiceMilestone(parseFloat(serviceOdometer), currentInterval))
                );
              }
            }}
            className="mt-0.5 w-4 h-4 rounded text-blue-600 border-slate-300 focus:ring-blue-500"
          />
          <div className="text-xs">
            <span className="font-bold text-blue-950 block">
              Mark 20,000 KM Service Cycle Completed
            </span>
            <span className="text-blue-700">
              Updates vehicle&apos;s next service milestone (e.g. 20,590 km done &rarr; next due at 40,000 km). Uncheck for small minor repairs.
            </span>
          </div>
        </label>

        {/* WORKSHOP & NOTES */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Service Center / Garage (Optional)
            </label>
            <input
              type="text"
              value={workshopName}
              onChange={(e) => setWorkshopName(e.target.value)}
              placeholder="e.g. Indus Motors / Local Garage"
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('workshop') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Work Summary / Bill Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Oil filter, air filter, wheel alignment"
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('notes') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            leftIcon={<CheckCircle2 className="w-4 h-4" />}
          >
            {editingLog ? 'Update Service' : 'Save Service & Bill'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
