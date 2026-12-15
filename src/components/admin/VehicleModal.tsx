'use client';

import React, { useState, useEffect } from 'react';
import { Vehicle, FuelType } from '@/types';
import { FleetStore } from '@/lib/store';
import { computeNextServiceMilestone, DEFAULT_SERVICE_INTERVAL_KM } from '@/lib/service';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';

interface VehicleModalProps {
  isOpen: boolean;
  onClose: () => void;
  vehicle?: Vehicle | null;
  onSave: () => void;
}

export const VehicleModal: React.FC<VehicleModalProps> = ({
  isOpen,
  onClose,
  vehicle,
  onSave,
}) => {
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [model, setModel] = useState('');
  const [fuelType, setFuelType] = useState<FuelType>('CNG');
  const [currentOdometer, setCurrentOdometer] = useState<string>('');
  const [serviceIntervalKm, setServiceIntervalKm] = useState<string>('20000');
  const [lastServiceOdometer, setLastServiceOdometer] = useState<string>('');
  const [nextServiceOdometer, setNextServiceOdometer] = useState<string>('20000');
  const [lastServiceDate, setLastServiceDate] = useState<string>('');
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    if (isOpen) {
      if (vehicle) {
        setRegistrationNumber(vehicle.registration_number);
        setModel(vehicle.model);
        setFuelType(vehicle.fuel_type);
        setCurrentOdometer(
          vehicle.current_odometer !== null && vehicle.current_odometer !== undefined
            ? String(vehicle.current_odometer)
            : ''
        );
        const interval = vehicle.service_interval_km || DEFAULT_SERVICE_INTERVAL_KM;
        setServiceIntervalKm(String(interval));
        setLastServiceOdometer(
          vehicle.last_service_odometer !== null && vehicle.last_service_odometer !== undefined
            ? String(vehicle.last_service_odometer)
            : ''
        );
        setNextServiceOdometer(
          vehicle.next_service_odometer !== null && vehicle.next_service_odometer !== undefined
            ? String(vehicle.next_service_odometer)
            : String(interval)
        );
        setLastServiceDate(vehicle.last_service_date || '');
        setIsActive(vehicle.is_active);
      } else {
        setRegistrationNumber('');
        setModel('');
        setFuelType('CNG');
        setCurrentOdometer('');
        setServiceIntervalKm('20000');
        setLastServiceOdometer('');
        setNextServiceOdometer('20000');
        setLastServiceDate('');
        setIsActive(true);
      }
    }
  }, [isOpen, vehicle]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!registrationNumber.trim() || !model.trim()) {
      alert('Please enter registration number and vehicle model');
      return;
    }

    const parsedOdo = currentOdometer.trim() ? parseFloat(currentOdometer) : null;
    if (parsedOdo !== null && (isNaN(parsedOdo) || parsedOdo < 0)) {
      alert('Please enter a valid odometer reading');
      return;
    }

    const parsedInterval = serviceIntervalKm.trim() ? parseFloat(serviceIntervalKm) : DEFAULT_SERVICE_INTERVAL_KM;
    const parsedLastSvc = lastServiceOdometer.trim() ? parseFloat(lastServiceOdometer) : null;
    const parsedNextSvc = nextServiceOdometer.trim() ? parseFloat(nextServiceOdometer) : null;

    FleetStore.saveVehicle({
      id: vehicle?.id,
      registration_number: registrationNumber.toUpperCase().trim(),
      model: model.trim(),
      fuel_type: fuelType,
      current_odometer: parsedOdo,
      service_interval_km: parsedInterval > 0 ? parsedInterval : DEFAULT_SERVICE_INTERVAL_KM,
      last_service_odometer: parsedLastSvc,
      next_service_odometer: parsedNextSvc,
      last_service_date: lastServiceDate.trim() || null,
      is_active: isActive,
    });

    onSave();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={vehicle ? 'Edit Vehicle' : 'Add New Vehicle'}
      subtitle="Configure vehicle specifications and fuel category"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Registration Plate Number *
          </label>
          <input
            type="text"
            value={registrationNumber}
            onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
            placeholder="e.g. DL-01-AB-1234"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Vehicle Make &amp; Model *
          </label>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. Maruti Suzuki Dzire Tour S"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Primary Fuel Type
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setFuelType('CNG')}
              className={`p-3 rounded-xl border text-sm font-bold flex items-center justify-center transition-all ${
                fuelType === 'CNG'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-500 ring-2 ring-emerald-500/20'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              CNG (Natural Gas)
            </button>
            <button
              type="button"
              onClick={() => setFuelType('PETROL')}
              className={`p-3 rounded-xl border text-sm font-bold flex items-center justify-center transition-all ${
                fuelType === 'PETROL'
                  ? 'bg-amber-50 text-amber-700 border-amber-500 ring-2 ring-amber-500/20'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              PETROL
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5 uppercase tracking-wider">
            Current / Starting Odometer (KM)
          </label>
          <input
            type="number"
            step="0.1"
            min="0"
            value={currentOdometer}
            onChange={(e) => setCurrentOdometer(e.target.value)}
            placeholder="e.g. 48520 (Optional starting meter reading)"
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Used as baseline to auto-calculate Day 1 KM. Automatically updates on driver logout.
          </p>
        </div>

        {/* 20K PERIODIC SERVICE SCHEDULE */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="text-xs font-bold text-slate-800 uppercase tracking-wider">
            Periodic Service Schedule (Every 20,000 KM)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase">
                Service Interval (KM)
              </label>
              <input
                type="number"
                step="1000"
                min="1000"
                value={serviceIntervalKm}
                onChange={(e) => setServiceIntervalKm(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-xs font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase">
                Last Service Odometer (KM)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={lastServiceOdometer}
                onChange={(e) => {
                  const val = e.target.value;
                  setLastServiceOdometer(val);
                  const num = parseFloat(val);
                  const intv = parseFloat(serviceIntervalKm) || DEFAULT_SERVICE_INTERVAL_KM;
                  if (!isNaN(num) && num >= 0) {
                    setNextServiceOdometer(String(computeNextServiceMilestone(num, intv)));
                  }
                }}
                placeholder="e.g. 20590"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-xs font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase">
                Next Service Due (KM)
              </label>
              <input
                type="number"
                step="100"
                min="0"
                value={nextServiceOdometer}
                onChange={(e) => setNextServiceOdometer(e.target.value)}
                placeholder="e.g. 40000"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-xs font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase">
                Last Service Date
              </label>
              <input
                type="date"
                value={lastServiceDate}
                onChange={(e) => setLastServiceDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-xs font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <input
            type="checkbox"
            id="vehicle-active-check"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300"
          />
          <label htmlFor="vehicle-active-check" className="text-sm font-medium text-slate-700">
            Active in Fleet (Available for duty shifts)
          </label>
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            {vehicle ? 'Update Vehicle' : 'Save Vehicle'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
