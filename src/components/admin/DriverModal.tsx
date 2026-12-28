'use client';

import React, { useState, useEffect } from 'react';
import { Profile, Vehicle } from '@/types';
import { FleetStore } from '@/lib/store';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Eye, EyeOff, KeyRound } from 'lucide-react';

interface DriverModalProps {
  isOpen: boolean;
  onClose: () => void;
  driver?: Profile | null;
  onSave: () => void;
}

export const DriverModal: React.FC<DriverModalProps> = ({
  isOpen,
  onClose,
  driver,
  onSave,
}) => {
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [phone, setPhone] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [assignedVehicleId, setAssignedVehicleId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  // Last working day of a driver who left (pay is counted only up to this day)
  const [lastWorkingDay, setLastWorkingDay] = useState('');
  const [initialLastWorkingDay, setInitialLastWorkingDay] = useState('');

  useEffect(() => {
    if (isOpen) {
      setVehicles(FleetStore.getActiveVehicles());
      setShowPassword(false);
      setPassword('');
      if (driver) {
        setFullName(driver.full_name);
        setUsername(driver.username || '');
        setPhone(driver.phone || '');
        setLicenseNumber(driver.license_number || '');
        setAssignedVehicleId(driver.assigned_vehicle_id || '');
        setIsActive(driver.is_active);
        setLastWorkingDay('');
        setInitialLastWorkingDay('');
        fetch(`/api/admin/drivers/last-day?driver_id=${encodeURIComponent(driver.id)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const v = j?.last_working_day || '';
            setLastWorkingDay(v);
            setInitialLastWorkingDay(v);
          })
          .catch(() => null);
      } else {
        setFullName('');
        setUsername('');
        setPhone('');
        setLicenseNumber('');
        setAssignedVehicleId('');
        setIsActive(true);
      }
    }
  }, [isOpen, driver]);

  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      alert('Please enter the driver full name');
      return;
    }

    if (!driver && (!username.trim() || password.trim().length < 6)) {
      alert('Please specify a Username and a Password (minimum 6 characters) for the new driver');
      return;
    }

    if (driver && password.trim() && password.trim().length < 6) {
      alert('New password must be at least 6 characters');
      return;
    }

    setIsSaving(true);
    try {
      const res = await fetch('/api/admin/drivers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: driver?.id,
          fullName: fullName.trim(),
          username: username.trim() || undefined,
          password: password.trim() || undefined,
          phone: phone.trim() || undefined,
          licenseNumber: licenseNumber.trim() || undefined,
          assignedVehicleId: assignedVehicleId || undefined,
          isActive,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save driver account');
      }

      if (driver && lastWorkingDay !== initialLastWorkingDay) {
        const r2 = await fetch('/api/admin/drivers/last-day', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ driver_id: driver.id, last_working_day: lastWorkingDay || null }),
        });
        const j2 = await r2.json().catch(() => ({}));
        if (!r2.ok) throw new Error(j2.error || 'Could not save the last working day');
      }

      await FleetStore.syncWithSupabase();
      FleetStore.markDataChanged();
      onSave();
      onClose();
    } catch (err: any) {
      alert(`Error saving driver: ${err.message || 'Unknown error'}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={driver ? 'Edit Driver Account' : 'Add New Driver & Login Account'}
      subtitle="Manage driver details, vehicle assignment, and Supabase Auth login"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Full Name *
          </label>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Driver full name"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
            required
          />
        </div>

        {/* LOGIN CREDENTIALS SECTION */}
        <div className="p-3.5 bg-slate-100/80 rounded-2xl border border-slate-200/80 space-y-3">
          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-blue-600" />
            Login Account (Hashed in Supabase Auth)
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wider">
                Username or Email {!driver && '*'}
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().trim())}
                placeholder="Username or email"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                required={!driver}
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wider">
                {driver ? 'Set New Password (Optional)' : 'Password *'}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={driver ? 'Leave blank to keep' : 'Min 6 characters'}
                  minLength={driver ? undefined : 6}
                  className="w-full pl-3 pr-9 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  required={!driver}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Phone Number
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
              Driving License No
            </label>
            <input
              type="text"
              value={licenseNumber}
              onChange={(e) => setLicenseNumber(e.target.value)}
              placeholder="e.g. DL-0420180012345"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Assigned Vehicle (Optional)
          </label>
          <select
            value={assignedVehicleId}
            onChange={(e) => setAssignedVehicleId(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
          >
            <option value="">-- No vehicle assigned --</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_number} ({v.model} - {v.fuel_type})
              </option>
            ))}
          </select>
        </div>

        {driver && (
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
              Last working day (if the driver left)
            </label>
            <div className="flex gap-2">
              <input
                type="date"
                value={lastWorkingDay}
                onChange={(e) => setLastWorkingDay(e.target.value)}
                className="flex-1 px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 font-semibold text-sm"
              />
              {lastWorkingDay && (
                <Button type="button" variant="outline" onClick={() => setLastWorkingDay('')}>
                  Clear
                </Button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Pay counts only up to this day. Later days are not counted at all: no salary and no LOP.
            </p>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2">
          <input
            type="checkbox"
            id="driver-active-check"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300"
          />
          <label htmlFor="driver-active-check" className="text-sm font-medium text-slate-700">
            Active Driver (Eligible to log shifts and trips)
          </label>
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={isSaving}>
            {isSaving ? 'Saving...' : driver ? 'Update Driver' : 'Save Driver'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
