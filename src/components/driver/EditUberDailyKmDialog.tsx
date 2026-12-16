'use client';

import React, { useState, useEffect } from 'react';
import { EntrySource, Trip } from '@/types';
import { FleetStore } from '@/lib/store';
import { AI_HIGHLIGHT_INPUT_CLASS, OdometerScanData } from '@/lib/scan';
import { updateTripAction, deleteTripAction } from '@/actions/trips';
import { getTodayDateIST, getYesterdayDateIST, isTodayOrYesterdayIST } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ScanButton } from '@/components/shared/ScanButton';
import { Gauge, Save, Trash2, AlertCircle } from 'lucide-react';

interface EditUberDailyKmDialogProps {
  trip: Trip | null;
  driverId: string;
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export const EditUberDailyKmDialog: React.FC<EditUberDailyKmDialogProps> = ({
  trip,
  driverId,
  isOpen,
  onClose,
  onSaved,
}) => {
  const todayIST = getTodayDateIST();
  const yesterdayIST = getYesterdayDateIST();

  const [totalKm, setTotalKm] = useState<string>('');
  const [tripDate, setTripDate] = useState<string>(todayIST);
  const [notes, setNotes] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');

  useEffect(() => {
    if (isOpen && trip) {
      setAiScannedFields(new Set());
      setEntrySource(trip.entry_source || 'manual');
      setTotalKm(trip.total_km ? String(trip.total_km) : '');
      const d = trip.trip_date || todayIST;
      setTripDate(isTodayOrYesterdayIST(d) ? d : todayIST);
      setNotes(trip.notes || '');
      setErrorMessage(null);
    }
  }, [isOpen, trip, todayIST]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trip) return;
    setErrorMessage(null);

    const parsedKm = parseFloat(totalKm);
    if (isNaN(parsedKm) || parsedKm <= 0) {
      setErrorMessage('Please enter a valid Daily Total KM greater than 0.');
      return;
    }

    if (!isTodayOrYesterdayIST(tripDate)) {
      setErrorMessage(`Drivers can only customize entries for Today (${todayIST}) or Yesterday (${yesterdayIST}).`);
      return;
    }

    setIsSaving(true);
    try {
      const effectiveDriverId = trip.driver_id || driverId;
      await FleetStore.updateTripAsync(trip.id, {
        driver_id: effectiveDriverId,
        company_id: trip.company_id,
        vehicle_id: trip.vehicle_id,
        one_side_km: parsedKm,
        trip_type: 'ONE_SIDE',
        multiplier: 1,
        total_km: parsedKm,
        trip_date: tripDate,
        entry_source: entrySource,
        notes: notes.trim() || undefined,
      });

      await updateTripAction({
        id: trip.id,
        driverId: effectiveDriverId,
        companyId: trip.company_id,
        vehicleId: trip.vehicle_id,
        oneSideKm: parsedKm,
        tripType: 'ONE_SIDE',
        multiplier: 1,
        totalKm: parsedKm,
        tripDate,
        notes: notes.trim() || undefined,
      });

      if (trip.duty_session_id) {
        await FleetStore.updateDutySessionAsync(trip.duty_session_id, {
          total_km: parsedKm,
        });
      }

      if (trip.vehicle_id) {
        const odoForDate = FleetStore.getOdometerLogs().find(
          (l) => l.vehicle_id === trip.vehicle_id && l.log_date === tripDate
        );
        if (odoForDate && odoForDate.opening_odometer != null) {
          const updatedClosing = parseFloat((Number(odoForDate.opening_odometer) + parsedKm).toFixed(1));
          await FleetStore.recordVehicleOdometerAsync({
            vehicle_id: trip.vehicle_id,
            driver_id: effectiveDriverId,
            duty_session_id: trip.duty_session_id || null,
            log_date: tripDate,
            closing_odometer: updatedClosing,
            source: 'MANUAL',
            entry_source: entrySource,
            notes: notes.trim() || `Synced from Daily KM edit (${parsedKm} km)`,
          }).catch(() => null);
        }
      }

      if (onSaved) onSaved();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to update Uber Daily KM.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!trip) return;
    if (!window.confirm(`Delete this Uber Daily KM record (${trip.total_km} KM)?`)) return;

    setIsDeleting(true);
    try {
      await Promise.all([
        FleetStore.deleteTripAsync(trip.id),
        deleteTripAction(trip.id),
      ]);
      if (onSaved) onSaved();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to delete entry.');
    } finally {
      setIsDeleting(false);
    }
  };

  if (!trip) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Uber Daily Total KM"
      subtitle="Update odometer / trip meter KM for Today or Yesterday"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <ScanButton
          formType="odometer"
          onScanned={(data: OdometerScanData) => {
            if (data.reading !== null) {
              setTotalKm(String(data.reading));
              setAiScannedFields(new Set(['totalKm']));
              setEntrySource('ai_scan');
            }
          }}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${trip?.id || 'edit'}`}
        />

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Date (Today / Yesterday Only)
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTripDate(todayIST)}
              className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                tripDate === todayIST
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Today ({todayIST})
            </button>
            <button
              type="button"
              onClick={() => setTripDate(yesterdayIST)}
              className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                tripDate === yesterdayIST
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              Yesterday ({yesterdayIST})
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-emerald-600" />
            <span>Daily Total KM *</span>
          </label>
          <input
            type="number"
            inputMode="decimal"
            step="0.1"
            min="0.1"
            value={totalKm}
            onChange={(e) => setTotalKm(e.target.value)}
            className={`w-full px-4 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono text-lg font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('totalKm') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            required
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Notes (Optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          <Button
            type="button"
            variant="danger"
            onClick={handleDelete}
            isLoading={isDeleting}
            leftIcon={<Trash2 className="w-4 h-4" />}
          >
            Delete
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="success"
              isLoading={isSaving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              leftIcon={<Save className="w-4 h-4" />}
            >
              Update KM
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

