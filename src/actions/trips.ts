'use server';

import { createClient } from '@/lib/supabase/server';
import { requireActiveUserSession } from '@/lib/supabase/admin';
import { TripType } from '@/types';
import { getTodayDateIST, getCurrentTime24IST } from '@/lib/timezone';
import { revalidatePath } from 'next/cache';

export async function createTripAction(params: {
  driverId: string;
  companyId: string;
  vehicleId?: string;
  dutySessionId?: string;
  oneSideKm: number;
  tripType: TripType;
  tripDate?: string;
  tripTime?: string;
  notes?: string;
}) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) return { success: false, error: gate.error };

    const targetDriverId =
      gate.user.role === 'ADMIN' && params.driverId ? params.driverId : gate.user.userId;

    const supabase = await createClient();
    const multiplier = params.tripType === 'ONE_SIDE' ? 2 : 1;
    const totalKm = parseFloat((params.oneSideKm * multiplier).toFixed(2));
    const cleanVehicleId = params.vehicleId && params.vehicleId !== 'null' && params.vehicleId !== 'undefined' ? params.vehicleId : null;
    const cleanNotes = params.notes && params.notes.trim() ? params.notes.trim() : null;

    const payload: Record<string, any> = {
      driver_id: targetDriverId,
      company_id: params.companyId,
      vehicle_id: cleanVehicleId,
      entered_km: params.oneSideKm,
      trip_type: params.tripType,
      km_multiplier: multiplier,
      total_km: totalKm,
      trip_date: params.tripDate || getTodayDateIST(),
      trip_time: params.tripTime || getCurrentTime24IST(),
      created_at: new Date().toISOString(),
      notes: cleanNotes,
    };

    let { data, error } = await supabase
      .from('trips')
      .insert(payload)
      .select()
      .single();

    if (error && (error.message?.includes('entered_km') || error.message?.includes('km_multiplier'))) {
      const fallbackPayload: Record<string, any> = { ...payload };
      fallbackPayload.one_side_km = fallbackPayload.entered_km;
      fallbackPayload.multiplier = fallbackPayload.km_multiplier;
      delete fallbackPayload.entered_km;
      delete fallbackPayload.km_multiplier;
      const retry = await supabase
        .from('trips')
        .insert(fallbackPayload)
        .select()
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    revalidatePath('/driver');
    revalidatePath('/driver/history');
    revalidatePath('/admin');
    revalidatePath('/admin/reports');
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function updateTripAction(params: {
  id: string;
  driverId: string;
  companyId: string;
  vehicleId?: string;
  oneSideKm: number;
  tripType: TripType;
  multiplier?: 1 | 2;
  totalKm?: number;
  tripDate?: string;
  tripTime?: string;
  notes?: string;
}) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) return { success: false, error: gate.error };

    const supabase = await createClient();
    const cleanId = params.id.startsWith('uber-') ? params.id.replace('uber-', '') : params.id;

    const { data: existing } = await supabase
      .from('trips')
      .select('id, driver_id, created_at')
      .eq('id', cleanId)
      .maybeSingle();

    if (!existing) {
      return { success: false, error: 'Trip not found' };
    }
    if (gate.user.role !== 'ADMIN') {
      if (existing.driver_id !== gate.user.userId) {
        return { success: false, error: 'Forbidden' };
      }
      if (existing.created_at && Date.now() - Date.parse(existing.created_at) > 24 * 3600 * 1000) {
        return { success: false, error: 'Drivers can only edit entries within 24 hours' };
      }
    }

    const targetDriverId =
      gate.user.role === 'ADMIN' && params.driverId ? params.driverId : existing.driver_id;

    const multiplier = params.multiplier || (params.tripType === 'ONE_SIDE' ? 2 : 1);
    const totalKm = params.totalKm !== undefined ? params.totalKm : parseFloat((params.oneSideKm * multiplier).toFixed(2));
    const tripDate = params.tripDate || getTodayDateIST();
    const cleanVehicleId = params.vehicleId && params.vehicleId !== 'null' && params.vehicleId !== 'undefined' ? params.vehicleId : null;
    const cleanNotes = params.notes && params.notes.trim() ? params.notes.trim() : null;

    const payload: Record<string, any> = {
      driver_id: targetDriverId,
      company_id: params.companyId,
      vehicle_id: cleanVehicleId,
      entered_km: params.oneSideKm,
      trip_type: params.tripType,
      km_multiplier: multiplier,
      total_km: totalKm,
      trip_date: tripDate,
      notes: cleanNotes,
    };
    if (params.tripTime) {
      payload.trip_time = params.tripTime;
    }

    let { data, error } = await supabase
      .from('trips')
      .update(payload)
      .eq('id', cleanId)
      .select()
      .maybeSingle();

    if (error && (error.message?.includes('entered_km') || error.message?.includes('km_multiplier'))) {
      const fallbackPayload: Record<string, any> = { ...payload };
      fallbackPayload.one_side_km = fallbackPayload.entered_km;
      fallbackPayload.multiplier = fallbackPayload.km_multiplier;
      delete fallbackPayload.entered_km;
      delete fallbackPayload.km_multiplier;
      const retry = await supabase
        .from('trips')
        .update(fallbackPayload)
        .eq('id', cleanId)
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;

    try {
      await supabase
        .from('uber_earnings')
        .update({
          driver_id: targetDriverId,
          vehicle_id: cleanVehicleId,
          earnings_date: tripDate,
          amount: totalKm,
          notes: cleanNotes,
        })
        .eq('id', cleanId);
    } catch {
      // non-critical
    }

    revalidatePath('/driver');
    revalidatePath('/driver/history');
    revalidatePath('/admin');
    revalidatePath('/admin/reports');
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function deleteTripAction(tripId: string) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) return { success: false, error: gate.error };

    const supabase = await createClient();
    const cleanId = tripId.startsWith('uber-') ? tripId.replace('uber-', '') : tripId;

    const { data: existing } = await supabase
      .from('trips')
      .select('id, driver_id, created_at')
      .eq('id', cleanId)
      .maybeSingle();

    if (!existing) {
      return { success: false, error: 'Trip not found' };
    }
    if (gate.user.role !== 'ADMIN') {
      if (existing.driver_id !== gate.user.userId) {
        return { success: false, error: 'Forbidden' };
      }
      if (existing.created_at && Date.now() - Date.parse(existing.created_at) > 24 * 3600 * 1000) {
        return { success: false, error: 'Drivers can only delete entries within 24 hours' };
      }
    }

    const { error: tripErr } = await supabase.from('trips').delete().eq('id', cleanId);
    if (tripErr) {
      return { success: false, error: tripErr.message };
    }
    await supabase.from('uber_earnings').delete().eq('id', cleanId).then(() => null, () => null);

    revalidatePath('/driver');
    revalidatePath('/driver/history');
    revalidatePath('/admin');
    revalidatePath('/admin/reports');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
