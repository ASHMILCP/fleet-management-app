'use server';

import { createClient } from '@/lib/supabase/server';
import { requireActiveUserSession } from '@/lib/supabase/admin';
import { FuelType } from '@/types';
import { getTodayDateIST } from '@/lib/timezone';
import { revalidatePath } from 'next/cache';

export async function createFuelLogAction(params: {
  driverId: string;
  vehicleId?: string;
  dutySessionId?: string;
  fuelType: FuelType;
  amount: number;
  litersOrKg?: number;
  logDate?: string;
  notes?: string;
}) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) return { success: false, error: gate.error };

    const targetDriverId =
      gate.user.role === 'ADMIN' && params.driverId ? params.driverId : gate.user.userId;

    const supabase = await createClient();
    const cleanNotes = params.notes
      ? (params.litersOrKg ? `${params.litersOrKg} L/Kg | ${params.notes}` : params.notes)
      : (params.litersOrKg ? `${params.litersOrKg} L/Kg` : null);

    const { data, error } = await supabase
      .from('fuel_expenses')
      .insert({
        driver_id: targetDriverId,
        vehicle_id: params.vehicleId || null,
        fuel_type: params.fuelType || 'CNG',
        amount: params.amount,
        expense_date: params.logDate || getTodayDateIST(),
        created_at: new Date().toISOString(),
        notes: cleanNotes,
      })
      .select()
      .single();

    if (error) throw error;
    revalidatePath('/driver');
    revalidatePath('/admin');
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export async function deleteFuelLogAction(fuelId: string) {
  try {
    const gate = await requireActiveUserSession();
    if (!gate.ok) return { success: false, error: gate.error };

    const supabase = await createClient();
    const cleanId = fuelId.startsWith('fuel-') ? fuelId.replace('fuel-', '') : fuelId;

    const { data: existing } = await supabase
      .from('fuel_expenses')
      .select('id, driver_id, created_at')
      .eq('id', cleanId)
      .maybeSingle();

    if (!existing) {
      return { success: false, error: 'Fuel log not found' };
    }
    if (gate.user.role !== 'ADMIN') {
      if (existing.driver_id !== gate.user.userId) {
        return { success: false, error: 'Forbidden' };
      }
      if (existing.created_at && Date.now() - Date.parse(existing.created_at) > 24 * 3600 * 1000) {
        return { success: false, error: 'Drivers can only delete entries within 24 hours' };
      }
    }

    const { error } = await supabase.from('fuel_expenses').delete().eq('id', cleanId);
    if (error) throw error;

    revalidatePath('/driver');
    revalidatePath('/driver/history');
    revalidatePath('/admin');
    revalidatePath('/admin/reports');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
