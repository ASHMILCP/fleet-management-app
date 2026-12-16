'use client';

import React, { useState, useEffect } from 'react';
import { DetailedReportItem, EntrySource, Profile, Company, Vehicle, TripType } from '@/types';
import { FleetStore } from '@/lib/store';
import { AI_HIGHLIGHT_INPUT_CLASS, IncomeScanData, OdometerScanData, UberSummaryScanData } from '@/lib/scan';
import { updateTripAction, deleteTripAction } from '@/actions/trips';
import { createClient, isLiveSupabaseConfigured } from '@/lib/supabase/client';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ScanButton } from '@/components/shared/ScanButton';
import { formatCurrencyINR, getTodayDateIST, getCurrentTime24IST, formatTimeIST } from '@/lib/timezone';
import {
  Navigation,
  User,
  Building2,
  Car,
  Calendar,
  Clock,
  Layers,
  Calculator,
  Trash2,
  CheckCircle,
  AlertCircle,
  Save,
  ArrowRight,
  TrendingUp,
} from 'lucide-react';

interface EditTripModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: DetailedReportItem | null;
  onSaved: () => void;
}

export const EditTripModal: React.FC<EditTripModalProps> = ({
  isOpen,
  onClose,
  item,
  onSaved,
}) => {
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);

  // Form states
  const [driverId, setDriverId] = useState<string>('');
  const [companyId, setCompanyId] = useState<string>('');
  const [vehicleId, setVehicleId] = useState<string>('');
  const [tripDate, setTripDate] = useState<string>('');
  const [tripTime, setTripTime] = useState<string>('');
  const [tripType, setTripType] = useState<TripType>('ONE_SIDE');
  const [oneSideKm, setOneSideKm] = useState<string>('');
  const [customTotalKm, setCustomTotalKm] = useState<string>('');
  const [isCustomTotal, setIsCustomTotal] = useState<boolean>(false);
  const [notes, setNotes] = useState<string>('');

  // Uber entry specific states
  const [uberAmount, setUberAmount] = useState<string>('');
  const [uberRides, setUberRides] = useState<string>('');
  const [uberCategory, setUberCategory] = useState<'UBER_EARNINGS' | 'UBER_RENT'>('UBER_EARNINGS');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [aiScannedFields, setAiScannedFields] = useState<Set<string>>(new Set());
  const [entrySource, setEntrySource] = useState<EntrySource>('manual');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isUber = Boolean(
    item && (
      item.company_name === 'Uber Platform' ||
      item.company_name === 'Uber Rent' ||
      item.uber_category ||
      item.id.startsWith('uber-') ||
      (item.notes && item.notes.includes('[UBER_EARNINGS:'))
    )
  );

  // Load lists from local cache and sync fresh from live Supabase
  useEffect(() => {
    if (!isOpen) return;

    // 1. Initial immediate populate
    setDrivers(FleetStore.getDrivers());
    setCompanies(FleetStore.getCompanies());
    setVehicles(FleetStore.getVehicles());
    setErrorMessage(null);

    // 2. Fetch fresh live records directly from Supabase
    if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
      const supabase = createClient();
      Promise.all([
        supabase.from('profiles').select('*').eq('role', 'DRIVER'),
        supabase.from('companies').select('*'),
        supabase.from('vehicles').select('*'),
      ]).then(([pRes, cRes, vRes]) => {
        if (pRes.data && Array.isArray(pRes.data)) {
          const cloudDrivers: Profile[] = pRes.data.map((r: any) => ({
            id: r.id,
            role: 'DRIVER' as const,
            full_name: r.full_name || r.name || 'Driver',
            phone: r.phone || '',
            username: r.username,
            is_active: r.status ? r.status === 'ACTIVE' : true,
            created_at: r.created_at || new Date().toISOString(),
          }));
          if (cloudDrivers.length > 0) setDrivers(cloudDrivers);
        }

        if (cRes.data && Array.isArray(cRes.data)) {
          const cloudCompanies: Company[] = cRes.data.map((r: any) => {
            let rate = 0;
            if (r.notes && !isNaN(parseFloat(r.notes))) {
              rate = parseFloat(r.notes);
            } else if (r.billing_rate_per_km !== undefined) {
              rate = Number(r.billing_rate_per_km) || 0;
            }
            return {
              id: r.id,
              name: r.company_name || r.name || 'Company',
              billing_rate_per_km: rate,
              is_active: r.status ? r.status === 'ACTIVE' : true,
              created_at: r.created_at || new Date().toISOString(),
            };
          });
          if (cloudCompanies.length > 0) setCompanies(cloudCompanies);
        }

        if (vRes.data && Array.isArray(vRes.data)) {
          const cloudVehicles: Vehicle[] = vRes.data.map((r: any) => ({
            id: r.id,
            registration_number: r.registration_number,
            model: r.model || '',
            fuel_type: r.fuel_type || 'CNG',
            is_active: r.status ? r.status === 'ACTIVE' : true,
            created_at: r.created_at || new Date().toISOString(),
          }));
          if (cloudVehicles.length > 0) setVehicles(cloudVehicles);
        }
      }).catch((err) => console.error('Error fetching fresh lists for edit modal:', err));
    }
  }, [isOpen]);

  // Pre-fill form when item changes
  useEffect(() => {
    if (isOpen && item) {
      setAiScannedFields(new Set());
      setEntrySource(item.entry_source || 'manual');
      const allDrivers = FleetStore.getDrivers();
      const allCompanies = FleetStore.getCompanies();
      const allVehicles = FleetStore.getVehicles();

      // Find matched driver
      let matchedDriverId = item.driver_id || '';
      if (!matchedDriverId) {
        const found = allDrivers.find(
          (d) => d.full_name?.toLowerCase() === item.driver_name?.toLowerCase()
        );
        matchedDriverId = found?.id || '';
      }
      setDriverId(matchedDriverId);

      // Find matched company
      let matchedCompanyId = item.company_id || '';
      if (!matchedCompanyId) {
        const found = allCompanies.find(
          (c) => c.name?.toLowerCase() === item.company_name?.toLowerCase()
        );
        matchedCompanyId = found?.id || '';
      }
      setCompanyId(matchedCompanyId);

      // Find matched vehicle
      let matchedVehicleId = item.vehicle_id || '';
      if (!matchedVehicleId && item.vehicle_reg) {
        const found = allVehicles.find(
          (v) => v.registration_number?.toLowerCase() === item.vehicle_reg?.toLowerCase()
        );
        matchedVehicleId = found?.id || '';
      }
      setVehicleId(matchedVehicleId);

      // Clean formatted date YYYY-MM-DD
      const rawDate = item.trip_date || (item.created_at ? item.created_at.split('T')[0] : getTodayDateIST());
      setTripDate(rawDate.split('T')[0]);
      const rawTime = (item as any)?.trip_time
        ? (item as any).trip_time.slice(0, 5)
        : (item.created_at ? formatTimeIST(item.created_at) : getCurrentTime24IST());
      setTripTime(rawTime);

      // Check if Uber entry
      if (
        item.company_name === 'Uber Platform' ||
        item.company_name === 'Uber Rent' ||
        item.uber_category ||
        item.id.startsWith('uber-') ||
        (item.notes && item.notes.includes('[UBER_EARNINGS:'))
      ) {
        let amount = String(
          item.uber_rent_amount ||
            item.earnings ||
            (item.net_profit !== undefined && item.net_profit < 0 ? Math.abs(item.net_profit) : 0) ||
            item.total_km ||
            ''
        );
        let rides = '';
        let cleanNotes = item.notes || '';
        let category: 'UBER_EARNINGS' | 'UBER_RENT' =
          item.uber_category || (item.company_name === 'Uber Rent' ? 'UBER_RENT' : 'UBER_EARNINGS');

        if (item.notes && item.notes.includes('[UBER_EARNINGS:')) {
          try {
            const match = item.notes.match(/\[UBER_EARNINGS:(.*?)\]/);
            if (match && match[1]) {
              const parsed = JSON.parse(match[1]);
              if (parsed.amount) amount = String(parsed.amount);
              if (parsed.rides) rides = String(parsed.rides);
              if (parsed.notes) cleanNotes = parsed.notes;
              if (parsed.category === 'UBER_RENT') category = 'UBER_RENT';
            }
          } catch {
            // fallback
          }
        }
        setUberAmount(amount);
        setUberRides(rides);
        setUberCategory(category);
        setNotes(cleanNotes);
      } else {
        setTripType(item.trip_type || 'ONE_SIDE');
        const mult = (item.trip_type === 'ONE_SIDE' || !item.trip_type) ? 2 : 1;
        const oneSide = item.one_side_km || (item.total_km ? (mult === 2 ? item.total_km / 2 : item.total_km) : 0);
        setOneSideKm(oneSide ? String(oneSide) : '');
        setCustomTotalKm(item.total_km ? String(item.total_km) : '');
        const expected = parseFloat(((oneSide || 0) * mult).toFixed(2));
        const hasCustomOverride = Boolean(item.total_km && Math.abs(Number(item.total_km) - expected) > 0.05);
        setIsCustomTotal(hasCustomOverride);
        setNotes(item.notes || '');
      }
    }
  }, [isOpen, item]);

  // Auto calculate multiplier and total
  const multiplier = tripType === 'ONE_SIDE' ? 2 : 1;
  const parsedKm = parseFloat(oneSideKm) || 0;
  const calculatedTotalKm = parseFloat((parsedKm * multiplier).toFixed(2));
  const effectiveTotalKm = isCustomTotal && customTotalKm !== '' ? parseFloat(customTotalKm) || 0 : calculatedTotalKm;

  // Selected company rate
  const selectedCompany = companies.find((c) => c.id === companyId);
  const billingRate = selectedCompany?.billing_rate_per_km || item?.billing_rate_per_km || 0;
  const estimatedEarnings = parseFloat((effectiveTotalKm * billingRate).toFixed(2));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;

    if (!driverId) {
      setErrorMessage('Please select a driver for this entry');
      return;
    }

    const cleanTripId = item.id.startsWith('uber-') ? item.id.replace('uber-', '') : item.id;
    const cleanVehicleId = vehicleId && vehicleId.trim() && vehicleId !== 'null' && vehicleId !== 'undefined' ? vehicleId : null;
    const cleanNotes = notes.trim() ? notes.trim() : null;

    if (isUber) {
      const parsedAmount = parseFloat(uberAmount);
      if (isNaN(parsedAmount) || parsedAmount <= 0) {
        setErrorMessage('Please enter a valid Uber payout amount (₹) greater than 0');
        return;
      }

      setIsSaving(true);
      setErrorMessage(null);

      try {
        const parsedRides = uberRides ? parseInt(uberRides, 10) : null;
        const uberPayload = {
          amount: parsedAmount,
          rides: parsedRides && !isNaN(parsedRides) ? parsedRides : null,
          category: uberCategory,
          notes: cleanNotes || undefined,
        };
        const encodedNotes = `[UBER_EARNINGS:${JSON.stringify(uberPayload)}]`;

        // 1. Update in local store & cloud via FleetStore
        await Promise.all([
          FleetStore.updateTripAsync(cleanTripId, {
            driver_id: driverId,
            vehicle_id: cleanVehicleId || undefined,
            one_side_km: parsedRides || 1,
            trip_type: 'ONE_SIDE',
            multiplier: 1,
            total_km: parsedAmount,
            trip_date: tripDate,
            entry_source: entrySource,
            notes: encodedNotes,
          }),
          FleetStore.updateUberEarningAsync(cleanTripId, {
            driver_id: driverId,
            vehicle_id: cleanVehicleId,
            earnings_date: tripDate,
            amount: parsedAmount,
            rides_count: parsedRides,
            category: uberCategory,
            entry_source: entrySource,
            notes: cleanNotes,
          }),
        ]);

        // 2. Also ensure cloud Supabase is directly updated
        if (typeof window !== 'undefined' && isLiveSupabaseConfigured()) {
          const supabase = createClient();
          await Promise.all([
            supabase
              .from('trips')
              .update({
                driver_id: driverId,
                vehicle_id: cleanVehicleId,
                entered_km: parsedRides || 1,
                km_multiplier: 1,
                total_km: parsedAmount,
                trip_date: tripDate,
                notes: encodedNotes,
              })
              .eq('id', cleanTripId),
            supabase
              .from('uber_earnings')
              .update({
                driver_id: driverId,
                vehicle_id: cleanVehicleId,
                earnings_date: tripDate,
                amount: parsedAmount,
                rides_count: parsedRides && !isNaN(parsedRides) ? parsedRides : null,
                notes: cleanNotes,
              })
              .eq('id', cleanTripId)
              .then(() => null, () => null),
          ]);
        }

        onSaved();
        onClose();
      } catch (err: any) {
        console.error('Error updating Uber entry:', err);
        setErrorMessage(err.message || 'Failed to update entry in database');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    // REGULAR TRIP VALIDATION & SAVE
    if (parsedKm <= 0 && effectiveTotalKm <= 0) {
      setErrorMessage('Please enter a distance greater than 0 KM');
      return;
    }

    if (!companyId) {
      setErrorMessage('Please select a client company for this trip');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);

    try {
      const formattedTripTime = tripTime ? (tripTime.length === 5 ? `${tripTime}:00` : tripTime) : undefined;

      // 1. Update in FleetStore (local + browser Supabase client)
      await FleetStore.updateTripAsync(cleanTripId, {
        driver_id: driverId,
        company_id: companyId,
        vehicle_id: cleanVehicleId || undefined,
        one_side_km: parsedKm,
        trip_type: tripType,
        multiplier,
        total_km: effectiveTotalKm,
        trip_date: tripDate,
        trip_time: formattedTripTime,
        notes: cleanNotes || undefined,
      });

      // 2. Also execute server action for server-side Supabase update & revalidation
      const res = await updateTripAction({
        id: cleanTripId,
        driverId,
        companyId: companyId,
        vehicleId: cleanVehicleId || undefined,
        oneSideKm: parsedKm,
        tripType,
        multiplier,
        totalKm: effectiveTotalKm,
        tripDate,
        tripTime: formattedTripTime,
        notes: cleanNotes || undefined,
      });

      if (res && !res.success) {
        console.warn('Server action update warning:', res.error);
      }

      onSaved();
      onClose();
    } catch (err: any) {
      console.error('Error updating driver trip entry:', err);
      setErrorMessage(err.message || 'Failed to update entry in database');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    const itemLabel = isUber ? 'Uber Payout Entry' : 'Trip Entry';
    const confirmDelete = window.confirm(
      `Are you sure you want to permanently delete this ${itemLabel} (${item.driver_name} - ${isUber ? `₹${uberAmount}` : `${item.total_km} KM`})?\n\nThis will remove it from the database and recalculate fleet statistics.`
    );
    if (!confirmDelete) return;

    setIsDeleting(true);
    setErrorMessage(null);

    try {
      const cleanTripId = item.id.startsWith('uber-') ? item.id.replace('uber-', '') : item.id;

      await Promise.all([
        FleetStore.deleteTripAsync(cleanTripId),
        FleetStore.deleteUberEarningAsync(cleanTripId),
        deleteTripAction(cleanTripId),
      ]);

      onSaved();
      onClose();
    } catch (err: any) {
      console.error('Error deleting trip entry:', err);
      setErrorMessage(err.message || 'Failed to delete entry');
    } finally {
      setIsDeleting(false);
    }
  };

  if (!item) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isUber ? 'Edit Uber Platform Entry' : 'Edit Driver Trip Entry'}
      subtitle="Modify details and re-sync across the cloud database"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ScanButton
          formType={isUber ? 'uber_summary' : 'income'}
          allowGallery={isUber}
          onScanned={(data: UberSummaryScanData | IncomeScanData) => {
            const filled = new Set<string>();
            if ('earnings' in data) {
              if (data.earnings !== null) {
                setUberAmount(String(data.earnings));
                filled.add('uberAmount');
              }
              if (data.trips !== null) {
                setUberRides(String(data.trips));
                filled.add('uberRides');
              }
              if (data.date !== null) {
                setTripDate(data.date);
                filled.add('tripDate');
              }
            } else {
              if (data.date !== null) {
                setTripDate(data.date);
                filled.add('tripDate');
              }
              const extra = [data.source, data.reference_no ? `Ref: ${data.reference_no}` : '', data.amount !== null ? `₹${data.amount}` : '']
                .filter(Boolean)
                .join(' | ');
              if (extra) {
                setNotes(extra);
                filled.add('notes');
              }
            }
            if (filled.size > 0) {
              setAiScannedFields(filled);
              setEntrySource('ai_scan');
            }
          }}
          secondaryScan={
            !isUber
              ? {
                  formType: 'odometer',
                  buttonLabel: 'Scan Meter KM',
                  onScanned: (d: OdometerScanData) => {
                    if (d.reading !== null) {
                      setOneSideKm(String(d.reading));
                      setAiScannedFields((prev) => new Set(prev).add('oneSideKm'));
                      setEntrySource('ai_scan');
                    }
                  },
                }
              : undefined
          }
          hasScannedValues={aiScannedFields.size > 0}
          resetKey={`${isOpen}-${item?.id || 'edit'}`}
        />

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* UBER ENTRY BANNER */}
        {isUber && (
          <div className="p-3.5 rounded-xl bg-slate-900 text-white flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Car className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Uber Partner Shift Payout
              </div>
              <p className="text-[11px] text-slate-300">
                Editing will recalculate driver shift earnings &amp; update Uber records in cloud database.
              </p>
            </div>
          </div>
        )}

        {/* 1. DRIVER SELECTION */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-blue-600" />
            <span>Assigned Driver *</span>
          </label>
          <select
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-medium"
            required
          >
            <option value="">-- Select Driver --</option>
            {driverId && !drivers.some((d) => d.id === driverId) && (
              <option value={driverId}>
                {item.driver_name || 'Current Driver'} ({driverId.slice(0, 8)})
              </option>
            )}
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name} {d.username ? `(@${d.username})` : ''} {d.phone ? `• ${d.phone}` : ''}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-slate-400 mt-1">
            Reassigning will credit this trip and its revenue to the newly chosen driver.
          </p>
        </div>

        {/* 2. COMPANY & VEHICLE ROW (For Regular Trips) */}
        {!isUber ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                <span>Client Company *</span>
              </label>
              <select
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                required
              >
                <option value="">-- Select Company --</option>
                {companyId && !companies.some((c) => c.id === companyId) && (
                  <option value={companyId}>
                    {item.company_name || 'Current Company'}
                  </option>
                )}
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.billing_rate_per_km ? `(₹${c.billing_rate_per_km}/km)` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <Car className="w-3.5 h-3.5 text-emerald-600" />
                <span>Fleet Vehicle</span>
              </label>
              <select
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono"
              >
                <option value="">-- No vehicle selected --</option>
                {vehicleId && !vehicles.some((v) => v.id === vehicleId) && (
                  <option value={vehicleId}>
                    {item.vehicle_reg || 'Current Vehicle'}
                  </option>
                )}
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.registration_number} ({v.model} - {v.fuel_type})
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Car className="w-3.5 h-3.5 text-emerald-600" />
              <span>Fleet Vehicle Assigned</span>
            </label>
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono"
            >
              <option value="">-- No vehicle selected --</option>
              {vehicleId && !vehicles.some((v) => v.id === vehicleId) && (
                <option value={vehicleId}>
                  {item.vehicle_reg || 'Current Vehicle'}
                </option>
              )}
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_number} ({v.model} - {v.fuel_type})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 3. OPERATIONAL DATE & TIME */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-purple-600" />
              <span>Operational Date *</span>
            </label>
            <input
              type="date"
              value={tripDate}
              onChange={(e) => setTripDate(e.target.value)}
              className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono ${aiScannedFields.has('tripDate') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-purple-600" />
              <span>Trip Time (IST)</span>
            </label>
            <input
              type="time"
              value={tripTime}
              onChange={(e) => setTripTime(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none font-mono"
            />
          </div>
        </div>

        {/* 4. UBER FINANCIALS (If Uber) */}
        {isUber ? (
          <div className="space-y-3 p-3.5 bg-slate-50 rounded-2xl border border-slate-200">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1.5 uppercase tracking-wider flex items-center justify-between">
                <span>Uber Option Type *</span>
                <Badge variant={uberCategory === 'UBER_RENT' ? 'purple' : 'success'} size="sm">
                  {uberCategory === 'UBER_RENT' ? 'UBER RENT' : 'UBER EARNINGS'}
                </Badge>
              </label>
              <select
                value={uberCategory}
                onChange={(e) => setUberCategory(e.target.value as 'UBER_EARNINGS' | 'UBER_RENT')}
                className={`w-full px-3.5 py-2.5 bg-white border rounded-xl text-slate-900 text-sm font-bold focus:ring-2 focus:outline-none transition-colors ${
                  uberCategory === 'UBER_RENT'
                    ? 'border-indigo-300 focus:ring-indigo-500 text-indigo-950'
                    : 'border-emerald-300 focus:ring-emerald-500 text-emerald-950'
                }`}
              >
                <option value="UBER_EARNINGS">Uber Earnings</option>
                <option value="UBER_RENT">Uber Rent</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1 uppercase tracking-wider">
                  {uberCategory === 'UBER_RENT' ? 'Uber Rent Amount (₹) *' : 'Uber Earnings Amount (₹) *'}
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-sm font-bold text-slate-400">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    value={uberAmount}
                    onChange={(e) => setUberAmount(e.target.value)}
                    placeholder="e.g. 1450"
                    className={`w-full pl-7 pr-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-base font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('uberAmount') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1 uppercase tracking-wider">
                  Completed Rides (Optional)
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={uberRides}
                  onChange={(e) => setUberRides(e.target.value)}
                  placeholder="e.g. 6"
                  className={`w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 text-base font-mono font-bold focus:ring-2 focus:ring-emerald-500 focus:outline-none ${aiScannedFields.has('uberRides') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                />
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* 4. TRIP TYPE SELECTOR */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-blue-600" />
                <span>Trip Journey Type *</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTripType('ONE_SIDE')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    tripType === 'ONE_SIDE'
                      ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-500 text-blue-900'
                      : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs uppercase">1-Side Trip</span>
                    <Badge variant="info" size="sm">
                      x2 Return
                    </Badge>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Multiplies KM by 2 for round-trip return billing</div>
                </button>

                <button
                  type="button"
                  onClick={() => setTripType('TWO_SIDE')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    tripType === 'TWO_SIDE'
                      ? 'border-purple-600 bg-purple-50/70 ring-1 ring-purple-500 text-purple-900'
                      : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs uppercase">2-Side Trip</span>
                    <Badge variant="purple" size="sm">
                      x1 Actual
                    </Badge>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">Both pickup &amp; drop included (multiplier 1)</div>
                </button>
              </div>
            </div>

            {/* 5. DISTANCE CALCULATOR */}
            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1 uppercase tracking-wider">
                    1-Way Entered KM *
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={oneSideKm}
                    onChange={(e) => setOneSideKm(e.target.value)}
                    placeholder="e.g. 25.5"
                    className={`w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 text-sm font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('oneSideKm') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1 uppercase tracking-wider flex items-center justify-between">
                    <span>Calculated Total Distance</span>
                    <button
                      type="button"
                      onClick={() => setIsCustomTotal(!isCustomTotal)}
                      className="text-[10px] text-blue-600 hover:underline capitalize"
                    >
                      {isCustomTotal ? 'Use Auto Calculation' : 'Override Total'}
                    </button>
                  </label>

                  {isCustomTotal ? (
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={customTotalKm}
                      onChange={(e) => setCustomTotalKm(e.target.value)}
                      placeholder="Custom Total KM"
                      className="w-full px-3.5 py-2.5 bg-white border border-blue-400 rounded-xl text-slate-900 text-sm font-mono font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                  ) : (
                    <div className="w-full px-3.5 py-2.5 bg-blue-50/70 border border-blue-200 rounded-xl text-blue-950 font-mono font-black text-sm flex items-center justify-between">
                      <span>{calculatedTotalKm} KM</span>
                      <span className="text-[11px] font-normal text-blue-600">
                        ({parsedKm} × {multiplier})
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* FINANCIAL PREVIEW */}
              {billingRate > 0 && (
                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Rate: <strong>₹{billingRate}/KM</strong>
                  </span>
                  <span className="text-emerald-700 font-bold font-mono">
                    Est. Revenue: {formatCurrencyINR(estimatedEarnings)}
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        {/* 6. NOTES */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider">
            Notes / Route Remarks (Optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Airport Transfer, Toll paid, Verified by Admin"
            className={`w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none ${aiScannedFields.has('notes') ? AI_HIGHLIGHT_INPUT_CLASS : ''}`}
          />
        </div>

        {/* 7. ACTIONS FOOTER */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDelete}
            disabled={isSaving || isDeleting}
            leftIcon={<Trash2 className="w-4 h-4 text-rose-500" />}
            className="text-rose-600 border-rose-200 hover:bg-rose-50 order-2 sm:order-1"
          >
            {isDeleting ? 'Deleting...' : 'Delete Entry'}
          </Button>

          <div className="flex items-center justify-end gap-2 order-1 sm:order-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isSaving || isDeleting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isSaving || isDeleting}
              leftIcon={<Save className="w-4 h-4" />}
            >
              {isSaving ? 'Saving to Database...' : 'Save & Rechange Database'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
