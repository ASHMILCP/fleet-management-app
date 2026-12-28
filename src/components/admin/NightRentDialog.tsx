'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Profile, Vehicle } from '@/types';
import { FleetStore } from '@/lib/store';
import { getTodayDateIST, getDateISTFromTimestamp, formatTimeIST, formatDateIST, formatCurrencyINR } from '@/lib/timezone';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import {
  daysBetweenInclusive,
  RentalType,
  rentalTotal,
  rentalTypeOf,
  type VehicleRental,
} from '@/lib/rentals/types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  defaultDate?: string;
  defaultType?: RentalType;
  editing?: VehicleRental | null;
}

const field =
  'w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm focus:ring-2 focus:ring-indigo-500 focus:outline-none';
const label = 'block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider';

const TYPE_INFO: Record<RentalType, { title: string; icon: string; help: string }> = {
  NIGHT: { title: 'Night rent', icon: '🌙', help: 'Car rented to another driver for a night. Renter pays fuel; his km are not costed.' },
  PACKAGE: {
    title: 'Package trip',
    icon: '🧳',
    help: 'Trip package over one or more days. Our driver drives (worked days for him) and we pay fuel.',
  },
  DAILY: {
    title: 'Daily rent',
    icon: '🚗',
    help: 'Car rented to another driver by the day. Renter pays fuel. Our driver of this car is off but paid. Stays open until you mark the car returned.',
  },
};

/** Admin: add or edit a rental (night rent, package trip, daily rent). All of it is company income. */
export function NightRentDialog({ isOpen, onClose, onSaved, defaultDate, defaultType, editing }: Props) {
  const today = getTodayDateIST();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [type, setType] = useState<RentalType>('NIGHT');
  const [vehicleId, setVehicleId] = useState('');
  const [date, setDate] = useState(defaultDate || today);
  const [endDate, setEndDate] = useState('');
  const [amount, setAmount] = useState('');
  const [dailyRate, setDailyRate] = useState('');
  const [driverId, setDriverId] = useState('');
  const [fuelPaidBy, setFuelPaidBy] = useState<'renter' | 'company'>('renter');
  const [renterName, setRenterName] = useState('');
  const [renterPhone, setRenterPhone] = useState('');
  const [startOdo, setStartOdo] = useState('');
  const [endOdo, setEndOdo] = useState('');
  const [payment, setPayment] = useState('cash');
  const [notes, setNotes] = useState('');
  const [returning, setReturning] = useState(false); // DAILY: "Car returned" step
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [autoNote, setAutoNote] = useState('');
  // Odometer readings were filled in automatically (cleared when the admin types their own)
  const [autoFilled, setAutoFilled] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const vs = FleetStore.getVehicles();
    const ds = FleetStore.getDrivers();
    setVehicles(vs);
    setDrivers(ds);
    setError('');
    setAutoNote('');
    setReturning(false);
    if (editing) {
      const t = rentalTypeOf(editing);
      setType(t);
      setVehicleId(editing.vehicle_id || vs[0]?.id || '');
      setDate(editing.rental_date);
      setEndDate(t === 'NIGHT' ? '' : editing.end_date || '');
      setAmount(String(editing.amount ?? ''));
      setDailyRate(editing.daily_rate != null ? String(editing.daily_rate) : '');
      setDriverId(editing.driver_id || '');
      setFuelPaidBy((editing.fuel_paid_by as any) || (t === 'PACKAGE' ? 'company' : 'renter'));
      setRenterName(editing.renter_name || '');
      setRenterPhone(editing.renter_phone || '');
      setStartOdo(editing.start_odometer != null ? String(editing.start_odometer) : '');
      setEndOdo(editing.end_odometer != null ? String(editing.end_odometer) : '');
      setPayment(editing.payment_method || 'cash');
      setNotes(editing.notes || '');
      setAutoFilled(false);
    } else {
      const t = defaultType || 'NIGHT';
      setType(t);
      setAutoFilled(true); // allow auto-fill for a new entry
      setVehicleId(vs[0]?.id || '');
      setDate(defaultDate || today);
      setEndDate('');
      setAmount('');
      setDailyRate('');
      // Default driver for a package: the driver assigned to the first car (else the first driver)
      const assigned = ds.find((d) => d.assigned_vehicle_id && d.assigned_vehicle_id === vs[0]?.id);
      setDriverId(assigned?.id || ds[0]?.id || '');
      setFuelPaidBy(t === 'PACKAGE' ? 'company' : 'renter');
      setRenterName('');
      setRenterPhone('');
      setStartOdo('');
      setEndOdo('');
      setPayment(t === 'PACKAGE' ? 'bank' : 'cash');
      setNotes('');
    }
  }, [isOpen, editing, defaultDate, defaultType, today]);

  const changeType = (t: RentalType) => {
    setType(t);
    setFuelPaidBy(t === 'PACKAGE' ? 'company' : 'renter');
    if (!editing) setPayment(t === 'PACKAGE' ? 'bank' : 'cash');
    if (!editing) {
      setAutoFilled(true);
      setStartOdo('');
      setEndOdo('');
    }
    setError('');
  };

  /**
   * Auto-fill odometer readings from what the drivers already entered:
   *   NIGHT   given = car's logout reading on the date; returned = next shift start after it
   *   PACKAGE given = last reading before the first day; returned = logout reading on the last day
   *   DAILY   given = last reading on or before the start date; returned (when marking returned) = next shift start after the return date
   */
  useEffect(() => {
    if (!isOpen || !date || !vehicleId) return;
    if (editing && !returning) return;
    if (!autoFilled && (startOdo !== '' || endOdo !== '')) return; // admin typed their own: leave it
    let alive = true;
    (async () => {
      const [logs, sessions] = await Promise.all([
        FleetStore.fetchOdometerLogsAsync().catch(() => [] as any[]),
        FleetStore.fetchDutySessionsAsync().catch(() => [] as any[]),
      ]);
      if (!alive) return;
      const ds = FleetStore.getDrivers();
      const nameOf = (id?: string | null) => ds.find((d) => d.id === id)?.full_name || 'driver';
      const carLogs = (logs as any[])
        .filter((l) => l.vehicle_id === vehicleId && Number(l.closing_odometer) > 0)
        .sort((a, b) => (a.log_date < b.log_date ? -1 : 1));
      const nextStartAfter = (d: string) =>
        (sessions as any[])
          .filter((x) => x.vehicle_id === vehicleId && x.odometer_start != null && Number(x.odometer_start) > 0 && getDateISTFromTimestamp(x.start_time) > d)
          .sort((a, b) => (a.start_time < b.start_time ? -1 : 1))[0];

      let given: number | null = null;
      let returned: number | null = null;
      const parts: string[] = [];

      if (type === 'NIGHT') {
        const log = carLogs.find((l) => l.log_date === date);
        const endedThatDay = (sessions as any[])
          .filter((x) => x.vehicle_id === vehicleId && x.end_time && x.odometer_end && getDateISTFromTimestamp(x.start_time) === date)
          .sort((a, b) => (a.end_time < b.end_time ? 1 : -1))[0];
        given = log ? Number(log.closing_odometer) : endedThatDay ? Number(endedThatDay.odometer_end) : null;
        if (given !== null) parts.push(`given = ${nameOf(log?.driver_id || endedThatDay?.driver_id)}'s logout reading on ${formatDateIST(date)}`);
        const next = nextStartAfter(date);
        if (next && (given === null || Number(next.odometer_start) >= given)) {
          returned = Number(next.odometer_start);
          parts.push(`returned = ${nameOf(next.driver_id)}'s start reading ${formatDateIST(getDateISTFromTimestamp(next.start_time))} ${formatTimeIST(next.start_time)}`);
        }
      } else if (type === 'PACKAGE') {
        const before = [...carLogs].reverse().find((l) => l.log_date < date);
        if (before) {
          given = Number(before.closing_odometer);
          parts.push(`start = last reading before the trip (${formatDateIST(before.log_date)})`);
        }
        if (endDate) {
          const last = carLogs.find((l) => l.log_date === endDate);
          if (last && (given === null || Number(last.closing_odometer) >= given)) {
            returned = Number(last.closing_odometer);
            parts.push(`end = logout reading on ${formatDateIST(endDate)}`);
          }
        }
      } else {
        const before = [...carLogs].reverse().find((l) => l.log_date <= date);
        if (before) {
          given = Number(before.closing_odometer);
          parts.push(`handover = last known reading (${formatDateIST(before.log_date)})`);
        }
        if (returning && endDate) {
          const next = nextStartAfter(endDate);
          if (next) {
            returned = Number(next.odometer_start);
            parts.push(`returned = ${nameOf(next.driver_id)}'s next start reading`);
          }
        }
      }

      if (!editing || !startOdo) setStartOdo(given !== null ? String(given) : '');
      if (returned !== null || !editing) setEndOdo(returned !== null ? String(returned) : '');
      setAutoFilled(true);
      setAutoNote(
        parts.length
          ? `Filled automatically: ${parts.join('; ')}. You can change them or leave them blank.`
          : 'No saved reading to fill in. Enter the odometer if you have it, or leave it blank.'
      );
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editing, date, endDate, vehicleId, type, returning, autoFilled]);

  const km =
    startOdo !== '' && endOdo !== '' && Number(endOdo) >= Number(startOdo)
      ? Math.round((Number(endOdo) - Number(startOdo)) * 10) / 10
      : null;

  const dailyPreview = useMemo(() => {
    if (type !== 'DAILY' || !(Number(dailyRate) > 0) || !date) return null;
    const probe = {
      rental_type: 'DAILY',
      rental_date: date,
      end_date: endDate || null,
      daily_rate: Number(dailyRate),
      amount: 0,
      status: 'approved',
    } as any as VehicleRental;
    const end = endDate || (today >= date ? today : date);
    return { days: daysBetweenInclusive(date, end), total: rentalTotal(probe, today), open: !endDate };
  }, [type, dailyRate, date, endDate, today]);

  const packageDays = type === 'PACKAGE' && date && endDate && endDate >= date ? daysBetweenInclusive(date, endDate) : 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (date > today && type !== 'DAILY') return setError('The date cannot be in the future.');
    if (type === 'NIGHT' && !(Number(amount) > 0)) return setError('Enter the rent amount.');
    if (type === 'PACKAGE') {
      if (!endDate) return setError('Pick the last day of the package.');
      if (endDate < date) return setError('The last day cannot be before the first day.');
      if (!(Number(amount) > 0)) return setError('Enter the package amount.');
      if (!driverId) return setError('Pick the driver who drove the package.');
    }
    if (type === 'DAILY') {
      if (!(Number(dailyRate) > 0)) return setError('Enter the rent per day.');
      if (endDate && endDate < date) return setError('The return date cannot be before the start date.');
      if (endDate && endDate > today) return setError('The return date cannot be in the future.');
    }
    if (startOdo !== '' && endOdo !== '' && Number(endOdo) < Number(startOdo))
      return setError('End odometer must be the same or more than the start odometer.');
    setSaving(true);
    try {
      const res = await fetch('/api/admin/rentals', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editing?.id,
          rental_type: type,
          vehicle_id: vehicleId || null,
          rental_date: date,
          end_date: type === 'NIGHT' ? date : endDate || null,
          amount: type === 'DAILY' ? undefined : Number(amount),
          daily_rate: type === 'DAILY' ? Number(dailyRate) : null,
          driver_id: type === 'PACKAGE' ? driverId : null,
          fuel_paid_by: fuelPaidBy,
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
    const what = TYPE_INFO[rentalTypeOf(editing)].title.toLowerCase();
    if (!window.confirm(`Delete this ${what} (₹${editing.amount}, from ${editing.rental_date})? Its income is removed from reports and accounts.`)) return;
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

  const odoInput = (value: string, set: (v: string) => void) => (
    <input
      type="number"
      inputMode="numeric"
      value={value}
      onChange={(e) => {
        set(e.target.value);
        setAutoFilled(false);
        setAutoNote('');
      }}
      className={field}
    />
  );

  const isOpenDaily = Boolean(editing && type === 'DAILY' && !editing.end_date);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editing ? `Edit ${TYPE_INFO[type].title.toLowerCase()}` : 'Add rental or package'}
      subtitle={TYPE_INFO[type].help}
    >
      <form onSubmit={save} className="space-y-4">
        {/* TYPE */}
        <div className="grid grid-cols-3 gap-2">
          {(['NIGHT', 'PACKAGE', 'DAILY'] as RentalType[]).map((t) => (
            <button
              key={t}
              type="button"
              disabled={Boolean(editing)}
              onClick={() => changeType(t)}
              className={`px-2 py-2 rounded-xl border text-xs font-bold disabled:opacity-60 ${
                type === t ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {TYPE_INFO[t].icon} {TYPE_INFO[t].title}
            </button>
          ))}
        </div>

        {/* DATES + MONEY */}
        {type === 'NIGHT' && (
          <>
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
          </>
        )}

        {type === 'PACKAGE' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>First day *</label>
                <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={field} required />
              </div>
              <div>
                <label className={label}>Last day *</label>
                <input type="date" value={endDate} min={date} max={today} onChange={(e) => setEndDate(e.target.value)} className={field} required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Total amount (₹) *</label>
                <input type="number" inputMode="decimal" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} placeholder="7000" required />
              </div>
              <div>
                <label className={label}>Driven by *</label>
                <select value={driverId} onChange={(e) => setDriverId(e.target.value)} className={field}>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name || d.username}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {packageDays > 0 && Number(amount) > 0 && (
              <p className="text-xs font-semibold text-sky-800 -mt-1">
                {packageDays} day{packageDays > 1 ? 's' : ''} · about {formatCurrencyINR(Number(amount) / packageDays)} a day in reports. These are worked days for the driver.
              </p>
            )}
          </>
        )}

        {type === 'DAILY' && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Rented from *</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} required />
              </div>
              <div>
                <label className={label}>Rent per day (₹) *</label>
                <input type="number" inputMode="decimal" min="1" step="0.01" value={dailyRate} onChange={(e) => setDailyRate(e.target.value)} className={field} placeholder="1200" required />
              </div>
            </div>
            {(returning || (editing && editing.end_date) || (!editing && endDate)) && (
              <div>
                <label className={label}>Returned on (last rented day)</label>
                <input type="date" value={endDate} min={date} max={today} onChange={(e) => setEndDate(e.target.value)} className={field} />
              </div>
            )}
            {dailyPreview && (
              <p className="text-xs font-semibold text-teal-800 -mt-1">
                {dailyPreview.days} day{dailyPreview.days > 1 ? 's' : ''} × {formatCurrencyINR(Number(dailyRate))} = {formatCurrencyINR(dailyPreview.total)}
                {dailyPreview.open ? ' so far. It adds a day every day until you mark the car returned.' : ''}
              </p>
            )}
            {isOpenDaily && !returning && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setReturning(true);
                  setEndDate(today);
                  setAutoFilled(true);
                }}
              >
                🔑 Car returned…
              </Button>
            )}
          </>
        )}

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
            <label className={label}>{type === 'PACKAGE' ? 'Customer name' : 'Renter name'}</label>
            <input value={renterName} onChange={(e) => setRenterName(e.target.value)} className={field} placeholder="Name" />
          </div>
          <div>
            <label className={label}>Phone</label>
            <input type="tel" value={renterPhone} onChange={(e) => setRenterPhone(e.target.value)} className={field} placeholder="98xxxxxxxx" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label}>{type === 'PACKAGE' ? 'Odometer at start' : 'Odometer when given'}</label>
            {odoInput(startOdo, setStartOdo)}
          </div>
          <div>
            <label className={label}>{type === 'PACKAGE' ? 'Odometer at end' : 'Odometer when returned'}</label>
            {odoInput(endOdo, setEndOdo)}
          </div>
        </div>
        {autoNote && <p className="text-xs font-semibold text-indigo-700 -mt-2">{autoNote}</p>}
        <p className="text-xs text-slate-500 -mt-2">
          {km !== null
            ? fuelPaidBy === 'renter'
              ? `${km} km. Renter pays fuel: these km count for distance and service, not in our fuel cost per km.`
              : `${km} km on our fuel: counted in our fuel cost per km.`
            : 'Odometer readings are optional.'}
        </p>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className={label}>Fuel paid by</label>
            <select value={fuelPaidBy} onChange={(e) => setFuelPaidBy(e.target.value as any)} className={field}>
              <option value="renter">{type === 'PACKAGE' ? 'Customer' : 'Renter'}</option>
              <option value="company">Us</option>
            </select>
          </div>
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
            {saving ? 'Saving…' : returning ? 'Save: car returned' : editing ? 'Save changes' : `Add ${TYPE_INFO[type].title.toLowerCase()}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export const RentalDialog = NightRentDialog;
