'use client';

import React, { useEffect, useState } from 'react';
import { Vehicle } from '@/types';
import { FleetStore } from '@/lib/store';
import { getTodayDateIST } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import type { VehicleRental } from '@/lib/rentals/types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  defaultDate?: string;
  editing?: VehicleRental | null;
}

const field =
  'w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm focus:ring-2 focus:ring-indigo-500 focus:outline-none';
const label = 'block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider';

/** Admin: record night rent (vehicle rented to another driver). All of it is company income. */
export function NightRentDialog({ isOpen, onClose, onSaved, defaultDate, editing }: Props) {
  const today = getTodayDateIST();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [date, setDate] = useState(defaultDate || today);
  const [amount, setAmount] = useState('');
  const [renterName, setRenterName] = useState('');
  const [renterPhone, setRenterPhone] = useState('');
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [payment, setPayment] = useState('cash');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const vs = FleetStore.getVehicles();
    setVehicles(vs);
    setError('');
    if (editing) {
      setVehicleId(editing.vehicle_id || vs[0]?.id || '');
      setDate(editing.rental_date);
      setAmount(String(editing.amount ?? ''));
      setRenterName(editing.renter_name || '');
      setRenterPhone(editing.renter_phone || '');
      setStartOdo(editing.start_odometer != null ? String(editing.start_odometer) : '');
      setEndOdo(editing.end_odometer != null ? String(editing.end_odometer) : '');
      setPayment(editing.payment_method || 'cash');
      setNotes(editing.notes || '');
    } else {
      setVehicleId(vs[0]?.id || '');
      setDate(defaultDate || today);
      setAmount('');
      setRenterName('');
      setRenterPhone('');
      setStartOdo('');
      setEndOdo('');
      setPayment('cash');
      setNotes('');
    }
  }, [isOpen, editing, defaultDate, today]);

  const km =
    startOdo !== '' && endOdo !== '' && Number(endOdo) >= Number(startOdo)
      ? Math.round((Number(endOdo) - Number(startOdo)) * 10) / 10
      : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!(Number(amount) > 0)) return setError('Enter the rent amount.');
    if (date > today) return setError('The date cannot be in the future.');
    if (startOdo !== '' && endOdo !== '' && Number(endOdo) < Number(startOdo))
      return setError('End odometer must be the same or more than the start odometer.');
    setSaving(true);
    try {
      const res = await fetch('/api/admin/rentals', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editing?.id,
          vehicle_id: vehicleId || null,
          rental_date: date,
          amount: Number(amount),
          renter_name: renterName,
          renter_phone: renterPhone,
          start_odometer: startOdo === '' ? null : Number(startOdo),
          end_odometer: endOdo === '' ? null : Number(endOdo),
          payment_method: payment,
          notes,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not save');
      FleetStore.markDataChanged();
      onSaved?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!window.confirm(`Delete the night rent of ₹${editing.amount} on ${editing.rental_date}?`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/rentals?id=${encodeURIComponent(editing.id)}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not delete');
      FleetStore.markDataChanged();
      onSaved?.();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Could not delete');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editing ? 'Edit night rent' : 'Add night rent'}
      subtitle="Car rented to another driver. All of it is company income; the renter pays for fuel."
    >
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Date (rental start) *</label>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={field} required />
          </div>
          <div>
            <label className={label}>Rent (₹) *</label>
            <input type="number" inputMode="decimal" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} placeholder="500" required />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {[300, 400, 500, 600, 800, 1000].map((v) => (
            <button key={v} type="button" onClick={() => setAmount(String(v))} className="px-3 py-1 rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-bold">
              ₹{v}
            </button>
          ))}
        </div>
        <div>
          <label className={label}>Vehicle</label>
          <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={field}>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_number}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Renter name</label>
            <input value={renterName} onChange={(e) => setRenterName(e.target.value)} className={field} placeholder="Name" />
          </div>
          <div>
            <label className={label}>Renter phone</label>
            <input type="tel" value={renterPhone} onChange={(e) => setRenterPhone(e.target.value)} className={field} placeholder="98xxxxxxxx" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Odometer when given</label>
            <input type="number" inputMode="numeric" value={startOdo} onChange={(e) => setStartOdo(e.target.value)} className={field} />
          </div>
          <div>
            <label className={label}>Odometer when returned</label>
            <input type="number" inputMode="numeric" value={endOdo} onChange={(e) => setEndOdo(e.target.value)} className={field} />
          </div>
        </div>
        <p className="text-xs text-slate-500 -mt-2">
          {km !== null
            ? `Renter drove ${km} km. These km count for distance and service, but not in our fuel cost per km.`
            : 'Add both readings to track the renter’s km (used for mileage and service).'}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>Paid by</label>
            <select value={payment} onChange={(e) => setPayment(e.target.value)} className={field}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="bank">Bank transfer</option>
            </select>
          </div>
          <div>
            <label className={label}>Note</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} placeholder="Optional" />
          </div>
        </div>
        {error && <p className="text-sm font-semibold text-rose-600">{error}</p>}
        <div className="flex gap-2 pt-1">
          {editing && (
            <Button type="button" variant="outline" onClick={remove} disabled={deleting || saving} className="text-rose-600">
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          )}
          <Button type="submit" disabled={saving || deleting} className="flex-1">
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add night rent'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
