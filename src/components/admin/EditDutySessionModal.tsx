'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { DutySessionReportItem, DutyType } from '@/types';
import { FleetStore, calculateNavyContractRevenue } from '@/lib/store';
import { AI_HIGHLIGHT_INPUT_CLASS, OdometerScanData } from '@/lib/scan';
import { formatCurrencyINR, formatDurationMinutes, DEFAULT_TIMEZONE } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ScanButton } from '@/components/shared/ScanButton';
import { Clock, Save, Trash2, AlertCircle, ShieldCheck, Car, Gauge } from 'lucide-react';

interface EditDutySessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  session: DutySessionReportItem | null;
  onSaved: () => void;
}

function toISTDateTimeLocal(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const datePart = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  const timePart = new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${datePart}T${timePart}`;
}

function istDateTimeLocalToIso(val: string): string {
  // val is YYYY-MM-DDTHH:mm in Asia/Kolkata (+05:30)
  return new Date(`${val}:00+05:30`).toISOString();
}

export const EditDutySessionModal: React.FC<EditDutySessionModalProps> = ({
  isOpen,
  onClose,
  session,
  onSaved,
}) => {
  const [dutyType, setDutyType] = useState<DutyType>('NAVY');
  const [startLocal, setStartLocal] = useState<string>('');
  const [endLocal, setEndLocal] = useState<string>('');
  const [isActiveShift, setIsActiveShift] = useState<boolean>(false);
  const [totalKm, setTotalKm] = useState<string>('0');
  const [notes, setNotes] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (isOpen && session) {
      setAiScannedFields(new Set());
      setDutyType(session.duty_type || 'NAVY');
      setStartLocal(toISTDateTimeLocal(session.start_time));
      setEndLocal(session.end_time ? toISTDateTimeLocal(session.end_time) : '');
      setIsActiveShift(!session.end_time);
      setTotalKm(String(session.total_km || 0));
      setNotes(session.notes || '');
      setErrorMessage(null);
    }
  }, [isOpen, session]);

  const previewStats = useMemo(() => {
    if (!startLocal) return null;
    const startMs = new Date(`${startLocal}:00+05:30`).getTime();
    const endMs = isActiveShift
      ? Date.now()
      : endLocal
      ? new Date(`${endLocal}:00+05:30`).getTime()
      : Date.now();
    if (isNaN(startMs) || isNaN(endMs) || endMs < startMs) return null;

    const totalMinutes = Math.floor((endMs - startMs) / (1000 * 60));
    const settings = FleetStore.getNavyContractSettings();
    const navy = dutyType === 'NAVY' ? calculateNavyContractRevenue(totalMinutes, settings) : null;

    return {
      totalMinutes,
      durationText: formatDurationMinutes(totalMinutes),
      navy,
      settings,
    };
  }, [startLocal, endLocal, isActiveShift, dutyType]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setErrorMessage(null);

    if (!startLocal) {
      setErrorMessage('Start time is required.');
      return;
    }

    const startIso = istDateTimeLocalToIso(startLocal);
    let endIso: string | null = null;

    if (!isActiveShift) {
      if (!endLocal) {
        setErrorMessage('Please specify an End Time or mark the shift as Still Active.');
        return;
      }
      endIso = istDateTimeLocalToIso(endLocal);
      if (new Date(endIso).getTime() < new Date(startIso).getTime()) {
        setErrorMessage('End time cannot be earlier than Start time.');
        return;
      }
    }

    setIsSaving(true);
    try {
      await FleetStore.updateDutySessionAsync(session.id, {
        duty_type: dutyType,
        start_time: startIso,
        end_time: endIso,
        total_km: parseFloat(totalKm) || 0,
        notes: notes.trim(),
      });
      onSaved();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to update duty session.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!session) return;
    if (!window.confirm(`Delete this ${session.duty_type || 'NAVY'} duty shift for ${session.driver_name}?`)) return;
    setIsDeleting(true);
    try {
      await FleetStore.deleteDutySessionAsync(session.id);
      onSaved();
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to delete duty session.');
    } finally {
      setIsDeleting(false);
    }
  };

  if (!session) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Driver Duty Shift"
      subtitle={`Adjust shift times, mode, or close unclosed shifts for ${session.driver_name}`}
    >
      <form onSubmit={handleSave} className="space-y-4">
        <ScanButton
          formType="odometer"
          onScanned={(data: OdometerScanData) => {
            if (data.reading !== null) {
              setTotalKm(String(data.reading));
              setAiScannedFields(new Set(['totalKm']));
            }
          }}
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${session?.id || 'edit'}`}
        />

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Duty Mode */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Duty Mode
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDutyType('NAVY')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-2 transition-all ${
                dutyType === 'NAVY'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Navy Contract Duty</span>
            </button>
            <button
              type="button"
              onClick={() => setDutyType('UBER')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-2 transition-all ${
                dutyType === 'UBER'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <Car className="w-4 h-4" />
              <span>Uber Duty</span>
            </button>
          </div>
        </div>

        {/* Start & End Time (IST) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Start Time (IST)
            </label>
            <input
              type="datetime-local"
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-mono text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              required
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
                End Time (IST)
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActiveShift}
                  onChange={(e) => {
                    const active = e.target.checked;
                    setIsActiveShift(active);
                    if (!active && !endLocal) {
                      setEndLocal(toISTDateTimeLocal(new Date().toISOString()));
                    }
                  }}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Still Active</span>
              </label>
            </div>
            <input
              type="datetime-local"
              value={isActiveShift ? '' : endLocal}
              disabled={isActiveShift}
              onChange={(e) => setEndLocal(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-mono text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none disabled:opacity-50"
            />
          </div>
        </div>

        {/* Total KM & Notes */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1">
              <Gauge className="w-3.5 h-3.5 text-slate-500" />
              <span>Total KM</span>
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              value={totalKm}
              onChange={(e) => setTotalKm(e.target.value)}
              className={`w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('totalKm') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Shift Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks..."
              className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm text-slate-900 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Live Navy Revenue Calculation Preview */}
        {previewStats && (
          <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-blue-900 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                Shift Duration:
              </span>
              <span className="font-mono font-black text-blue-950">{previewStats.durationText}</span>
            </div>
            {previewStats.navy && (
              <>
                <div className="flex items-center justify-between text-blue-800">
                  <span>Base ({previewStats.settings.baseHours}h min):</span>
                  <span className="font-mono font-bold">{formatCurrencyINR(previewStats.navy.baseRevenue)}</span>
                </div>
                <div className="flex items-center justify-between text-blue-800">
                  <span>
                    Extra Hours ({previewStats.navy.extraHoursText} @ ₹{previewStats.settings.extraHourRate}/hr):
                  </span>
                  <span className="font-mono font-bold">{formatCurrencyINR(previewStats.navy.extraRevenue)}</span>
                </div>
                <div className="pt-1 border-t border-blue-200 flex items-center justify-between font-black text-emerald-800">
                  <span>Calculated Session Navy Revenue:</span>
                  <span className="font-mono text-sm">{formatCurrencyINR(previewStats.navy.totalRevenue)}</span>
                </div>
              </>
            )}
          </div>
        )}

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
              variant="primary"
              isLoading={isSaving}
              leftIcon={<Save className="w-4 h-4" />}
            >
              Save Shift
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

