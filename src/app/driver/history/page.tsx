'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { FleetStore, canDriverModifyEntry } from '@/lib/store';
import { Trip, Profile, UberEarning } from '@/types';
import { formatDateIST, formatTripTime, isTodayOrYesterdayIST } from '@/lib/timezone';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { AddUberEarningsDialog } from '@/components/driver/AddUberEarningsDialog';
import { EditUberDailyKmDialog } from '@/components/driver/EditUberDailyKmDialog';
import {
  Building2,
  FileText,
  RefreshCw,
  Download,
  Edit2,
  Car,
  Filter,
  Lock,
  PlusCircle,
} from 'lucide-react';

export default function DriverHistoryPage() {
  const router = useRouter();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [editingUber, setEditingUber] = useState<UberEarning | null>(null);
  const [isUberDialogOpen, setIsUberDialogOpen] = useState(false);
  const [editingKmTrip, setEditingKmTrip] = useState<Trip | null>(null);
  const [isEditKmOpen, setIsEditKmOpen] = useState(false);
  const [filterType, setFilterType] = useState<'ALL' | 'NAVY' | 'UBER'>('ALL');

  const loadTrips = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await FleetStore.syncWithSupabase();
      const user = FleetStore.getCurrentUser();
      if (!user || !user.id) {
        router.push('/login');
        return;
      }
      setCurrentUser(user);
      const all = await FleetStore.fetchTripsAsync();
      setTrips(all.filter((t) => t.driver_id === user.id));
    } catch (err) {
      console.error('Error loading trips:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, [router]);

  useEffect(() => {
    loadTrips();
  }, [loadTrips]);

  const companies = FleetStore.getCompanies();
  const companyMap = new Map(companies.map((c) => [c.id, c.name]));

  // Separate corporate KM from Uber entries
  const corporateTrips = useMemo(() => {
    return trips.filter(
      (t) => !t.notes?.includes('[UBER_EARNINGS:') && !companyMap.get(t.company_id)?.toLowerCase().includes('uber') && !t.id.startsWith('uber-')
    );
  }, [trips, companyMap]);

  const uberTrips = useMemo(() => {
    return trips.filter(
      (t) => Boolean(
        (t.notes && t.notes.includes('[UBER_EARNINGS:')) ||
        (companyMap.get(t.company_id) || '').toLowerCase().includes('uber') ||
        t.id.startsWith('uber-')
      )
    );
  }, [trips, companyMap]);

  const filteredTrips = useMemo(() => {
    if (filterType === 'NAVY') return corporateTrips;
    if (filterType === 'UBER') return uberTrips;
    return trips;
  }, [filterType, trips, corporateTrips, uberTrips]);

  const totalKm = useMemo(() => {
    return filteredTrips.reduce((sum, t) => {
      if (t.notes && t.notes.includes('[UBER_EARNINGS:')) return sum;
      return sum + Number(t.total_km || 0);
    }, 0);
  }, [filteredTrips]);

  const handleExportCsv = () => {
    if (filteredTrips.length === 0) {
      alert('No trips available to export');
      return;
    }
    const headers = ['Date', 'Time', 'Duty / Company', 'Type', 'One-Side KM', 'Multiplier', 'Total KM', 'Uber Amount (INR)', 'Notes'];
    const rows = filteredTrips.map((t) => {
      const isUberMoney = Boolean(t.notes && t.notes.includes('[UBER_EARNINGS:'));
      let uberAmt = '';
      let cleanNotes = t.notes || '';
      if (isUberMoney && t.notes) {
        try {
          const m = t.notes.match(/\[UBER_EARNINGS:(.*?)\]/);
          if (m?.[1]) {
            const p = JSON.parse(m[1]);
            uberAmt = String(p.amount || 0);
            cleanNotes = p.notes || '';
          }
        } catch {}
      }
      return [
        t.trip_date,
        formatTripTime(t),
        `"${companyMap.get(t.company_id) || 'Corporate Client'}"`,
        t.trip_type,
        isUberMoney ? 0 : t.one_side_km,
        isUberMoney ? '-' : `x${t.multiplier}`,
        isUberMoney ? 0 : t.total_km,
        uberAmt,
        `"${cleanNotes.replace(/"/g, '""')}"`,
      ];
    });
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `my-trips-${filterType.toLowerCase()}-${currentUser?.full_name || 'driver'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            My Trip History &amp; Distance
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Complete record of your completed Navy duty trips, Uber shift records, and daily KM
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              FleetStore.markDataChanged();
              loadTrips();
            }}
            isLoading={isRefreshing}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />}
          >
            Sync
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            disabled={filteredTrips.length === 0}
            leftIcon={<Download className="w-3.5 h-3.5 text-blue-600" />}
          >
            Export CSV
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditingUber(null);
              setIsUberDialogOpen(true);
            }}
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
            leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
          >
            Add Uber (Today/Yesterday)
          </Button>
          <div className="px-4 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-right">
            <div className="text-[10px] font-bold text-emerald-700 uppercase">Filtered Distance</div>
            <div className="text-lg font-black text-emerald-950 font-mono">{totalKm.toFixed(1)} KM</div>
          </div>
          <div className="px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-right">
            <div className="text-[10px] font-bold text-slate-600 uppercase">Total Entries</div>
            <div className="text-lg font-black text-slate-900 font-mono">{filteredTrips.length}</div>
          </div>
        </div>
      </div>

      {/* LINK TO OTHER RECORDS (moved off the home screen) */}
      <button
        type="button"
        onClick={() => router.push('/driver?view=records')}
        className="w-full min-h-[52px] rounded-2xl bg-white border border-slate-200 px-4 py-3 flex items-center justify-between text-left text-sm font-semibold text-slate-800"
      >
        <span>Fuel, expenses, car problems &amp; odometer records</span>
        <span className="font-extrabold text-blue-700">Open →</span>
      </button>

      {/* FILTER PILLS */}
      <div className="flex items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200/80 shadow-xs overflow-x-auto">
        <span className="text-xs font-bold text-slate-400 uppercase tracking-wider pl-3 pr-2 flex items-center gap-1">
          <Filter className="w-3.5 h-3.5" />
          <span>Filter:</span>
        </span>
        <button
          type="button"
          onClick={() => setFilterType('ALL')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            filterType === 'ALL'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          All Records ({trips.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterType('NAVY')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            filterType === 'NAVY'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-blue-50'
          }`}
        >
          Navy / Legacy History ({corporateTrips.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterType('UBER')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            filterType === 'UBER'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-emerald-50'
          }`}
        >
          Uber Shifts &amp; Daily KM ({uberTrips.length})
        </button>
      </div>

      {/* DATA TABLE */}
      <Card>
        {filteredTrips.length === 0 ? (
          <div className="text-center py-12 text-slate-400">
            <FileText className="w-12 h-12 mx-auto mb-2 opacity-30 stroke-[1.5]" />
            <p className="text-base font-semibold text-slate-600">No records found for this filter</p>
            <p className="text-xs text-slate-400 mt-1">
              Your logged trips and daily total KM will appear here with timestamps.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Duty / Platform</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Rides / One-Side</th>
                  <th className="py-3 px-4 text-center">Multiplier</th>
                  <th className="py-3 px-4 text-right">Total KM / Amount</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTrips.map((trip) => {
                  const companyName = companyMap.get(trip.company_id) || 'Corporate Client';
                  const isUber = Boolean(
                    (trip.notes && trip.notes.includes('[UBER_EARNINGS:')) ||
                    companyName.toLowerCase().includes('uber') ||
                    trip.id.startsWith('uber-')
                  );

                  let uberAmount = 0;
                  let uberRides: number | null = null;
                  let uberCategory: 'UBER_EARNINGS' | 'UBER_RENT' = 'UBER_EARNINGS';
                  let uberNotes = trip.notes || '-';

                  if (isUber && trip.notes && trip.notes.includes('[UBER_EARNINGS:')) {
                    try {
                      const match = trip.notes.match(/\[UBER_EARNINGS:(.*?)\]/);
                      if (match && match[1]) {
                        const parsed = JSON.parse(match[1]);
                        if (parsed.amount) uberAmount = Number(parsed.amount);
                        if (parsed.rides) uberRides = Number(parsed.rides);
                        if (parsed.category === 'UBER_RENT') uberCategory = 'UBER_RENT';
                        if (parsed.notes) uberNotes = parsed.notes;
                      }
                    } catch {
                      // fallback
                    }
                  }

                  const isDailyKmEntry = trip.notes?.includes('Daily Total KM Run');

                  return (
                    <tr key={trip.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                          <span>{formatDateIST(trip.trip_date)}</span>
                          {(trip.source === 'regularised' ||
                            Boolean(trip.regularisation_request_id) ||
                            String(trip.notes || '').includes('Regularised')) && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              Regularised
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono">{formatTripTime(trip)}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        {isUber ? (
                          <div className="flex items-center gap-2">
                            <Car className={`w-4 h-4 ${uberCategory === 'UBER_RENT' ? 'text-indigo-600' : 'text-emerald-600'}`} />
                            <span className="font-bold text-slate-900">
                              {isDailyKmEntry ? 'Uber Daily KM' : (uberCategory === 'UBER_RENT' ? 'Uber Rent' : 'Uber Earnings')}
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-blue-500" />
                            <span className="font-medium text-slate-800">{companyName}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {isUber ? (
                          isDailyKmEntry ? (
                            <Badge variant="success" size="sm">
                              DAILY KM
                            </Badge>
                          ) : (
                            <Badge variant={uberCategory === 'UBER_RENT' ? 'purple' : 'success'} size="sm">
                              {uberCategory === 'UBER_RENT' ? 'UBER RENT' : 'UBER EARNINGS'}
                            </Badge>
                          )
                        ) : (
                          <Badge
                            variant={trip.trip_type === 'TWO_SIDE' ? 'purple' : 'info'}
                            size="sm"
                          >
                            {trip.trip_type === 'TWO_SIDE' ? '2-SIDE' : '1-SIDE'}
                          </Badge>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-medium text-slate-700">
                        {isUber ? (uberRides ? `${uberRides} rides` : '-') : `${trip.one_side_km} km`}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono font-bold text-slate-500">
                        {isUber ? '-' : `x${trip.multiplier}`}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900">
                        {isUber && !isDailyKmEntry && uberAmount > 0 ? (
                          <span className={uberCategory === 'UBER_RENT' ? 'text-indigo-700 font-black' : 'text-emerald-700 font-black'}>
                            ₹{uberAmount.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="text-slate-900 font-black">{trip.total_km} km</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 max-w-xs truncate">
                        {isUber ? uberNotes : (trip.notes || '-')}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isUber && canDriverModifyEntry(trip.created_at, trip.driver_id, currentUser?.id) ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              if (!isDailyKmEntry && trip.notes?.includes('[UBER_EARNINGS:')) {
                                setEditingUber({
                                  id: trip.id,
                                  driver_id: trip.driver_id,
                                  vehicle_id: trip.vehicle_id,
                                  duty_session_id: trip.duty_session_id,
                                  amount: uberAmount,
                                  rides_count: uberRides,
                                  category: uberCategory,
                                  earnings_date: trip.trip_date,
                                  notes: uberNotes === '-' ? undefined : uberNotes,
                                  created_at: trip.created_at,
                                });
                                setIsUberDialogOpen(true);
                              } else {
                                setEditingKmTrip(trip);
                                setIsEditKmOpen(true);
                              }
                            }}
                            className="h-7 px-2.5 text-xs text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 border-emerald-200"
                            leftIcon={<Edit2 className="w-3 h-3" />}
                          >
                            Edit
                          </Button>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] text-slate-400 font-medium px-2 py-1 rounded-md bg-slate-50"
                            title="Read-only after 24 hours"
                          >
                            <Lock className="w-3 h-3" />
                            <span>Locked (&gt;24h)</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ADD / EDIT UBER DIALOG (Today or Yesterday only) */}
      {currentUser && (
        <>
          <AddUberEarningsDialog
            driverId={currentUser.id}
            editingUber={editingUber}
            isOpen={isUberDialogOpen}
            onClose={() => {
              setIsUberDialogOpen(false);
              setEditingUber(null);
            }}
            onUberEarningAdded={loadTrips}
          />
          <EditUberDailyKmDialog
            trip={editingKmTrip}
            driverId={currentUser.id}
            isOpen={isEditKmOpen}
            onClose={() => {
              setIsEditKmOpen(false);
              setEditingKmTrip(null);
            }}
            onSaved={loadTrips}
          />
        </>
      )}
    </div>
  );
}
