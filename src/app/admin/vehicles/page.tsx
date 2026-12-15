'use client';

import React, { useState, useEffect } from 'react';
import { FleetStore } from '@/lib/store';
import { Vehicle } from '@/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { VehicleModal } from '@/components/admin/VehicleModal';
import { AddServiceDialog } from '@/components/shared/AddServiceDialog';
import { computeVehicleServiceStatus } from '@/lib/service';
import {
  Truck,
  Plus,
  Fuel,
  Edit2,
  Power,
  Trash2,
  Search,
  CheckCircle2,
  Wrench,
} from 'lucide-react';

export default function AdminVehiclesPage() {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [isServiceDialogOpen, setIsServiceDialogOpen] = useState(false);
  const [serviceVehicleId, setServiceVehicleId] = useState<string | undefined>(undefined);

  const loadData = async () => {
    setVehicles(FleetStore.getVehicles());
    await FleetStore.syncWithSupabase();
    setVehicles(FleetStore.getVehicles());
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleOpenAdd = () => {
    setEditingVehicle(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (vehicle: Vehicle) => {
    setEditingVehicle(vehicle);
    setIsModalOpen(true);
  };

  const handleToggleStatus = (id: string) => {
    FleetStore.toggleVehicleStatus(id);
    loadData();
  };

  const handleDeleteVehicle = (vehicle: Vehicle) => {
    if (confirm(`Are you sure you want to delete vehicle "${vehicle.registration_number}"?`)) {
      FleetStore.deleteVehicle(vehicle.id);
      loadData();
    }
  };

  const filteredVehicles = vehicles.filter((v) => {
    if (!v) return false;
    const query = searchQuery.toLowerCase();
    const reg = v.registration_number || '';
    const model = v.model || '';
    const fuel = v.fuel_type || '';
    return (
      reg.toLowerCase().includes(query) ||
      model.toLowerCase().includes(query) ||
      fuel.toLowerCase().includes(query)
    );
  });

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <Truck className="w-6 h-6 text-emerald-600" />
            <span>Fleet Vehicle Management</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Register cars, track registration numbers, set fuel types, and manage fleet readiness
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={handleOpenAdd}
          leftIcon={<Plus className="w-4 h-4" />}
          className="w-full sm:w-auto"
        >
          Add New Vehicle
        </Button>
      </div>

      {/* FILTER & STATS BAR */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by plate number, make or model..."
            className="w-full pl-10 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
          <span>Showing {filteredVehicles.length} of {vehicles.length} fleet vehicles</span>
        </div>
      </div>

      {/* VEHICLES LIST / TABLE */}
      <Card>
        {/* DESKTOP TABLE VIEW (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs uppercase font-bold tracking-wider border-b border-slate-200">
              <tr>
                <th className="py-3.5 px-4">Registration Plate</th>
                <th className="py-3.5 px-4">Vehicle Model</th>
                <th className="py-3.5 px-4">Fuel Type</th>
                <th className="py-3.5 px-4 text-right">Current Odometer</th>
                <th className="py-3.5 px-4">Next 20K Service</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredVehicles.map((vehicle) => {
                const svc = computeVehicleServiceStatus(vehicle);
                return (
                <tr key={vehicle.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-4 px-4 font-bold text-slate-900 font-mono text-sm">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-900">
                      <Truck className="w-4 h-4 text-slate-500" />
                      <span>{vehicle.registration_number}</span>
                    </div>
                  </td>

                  <td className="py-4 px-4 font-semibold text-slate-800">
                    {vehicle.model}
                  </td>

                  <td className="py-4 px-4">
                    <Badge
                      variant={vehicle.fuel_type === 'CNG' ? 'success' : 'warning'}
                      size="sm"
                    >
                      <Fuel className="w-3 h-3" />
                      {vehicle.fuel_type}
                    </Badge>
                  </td>

                  <td className="py-4 px-4 text-right font-mono text-xs font-bold text-slate-800">
                    {vehicle.current_odometer !== null && vehicle.current_odometer !== undefined
                      ? `${Number(vehicle.current_odometer).toLocaleString()} km`
                      : <span className="text-slate-400 font-normal italic">Not set</span>}
                  </td>

                  <td className="py-4 px-4 min-w-[170px]">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="font-bold text-slate-800">
                          {svc.nextDueOdometer.toLocaleString()} km
                        </span>
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            svc.status === 'OVERDUE'
                              ? 'bg-rose-100 text-rose-800'
                              : svc.status === 'DUE_SOON'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {svc.status === 'OVERDUE'
                            ? `-${Math.abs(svc.kmRemaining).toLocaleString()} km`
                            : `${svc.kmRemaining.toLocaleString()} left`}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            svc.status === 'OVERDUE'
                              ? 'bg-rose-500'
                              : svc.status === 'DUE_SOON'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${svc.progressPercent}%` }}
                        />
                      </div>
                    </div>
                  </td>

                  <td className="py-4 px-4 text-center">
                    <Badge variant={vehicle.is_active ? 'success' : 'neutral'} size="sm">
                      {vehicle.is_active ? 'In Service' : 'Deactivated'}
                    </Badge>
                  </td>

                  <td className="py-4 px-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setServiceVehicleId(vehicle.id);
                          setIsServiceDialogOpen(true);
                        }}
                        title="Mark Service Done & Log Bill"
                        className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors"
                      >
                        <Wrench className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleOpenEdit(vehicle)}
                        title="Edit Vehicle"
                        className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleToggleStatus(vehicle.id)}
                        title={vehicle.is_active ? 'Deactivate Vehicle' : 'Activate Vehicle'}
                        className={`p-1.5 rounded-lg transition-colors ${
                          vehicle.is_active
                            ? 'text-slate-400 hover:text-amber-600 hover:bg-amber-50'
                            : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
                        }`}
                      >
                        <Power className="w-4 h-4" />
                      </button>

                      <button
                        onClick={() => handleDeleteVehicle(vehicle)}
                        title="Delete Vehicle"
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* MOBILE CARDS VIEW (< md) */}
        <div className="block md:hidden divide-y divide-slate-100">
          {filteredVehicles.map((vehicle) => (
            <div key={vehicle.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-900 font-bold font-mono text-sm">
                  <Truck className="w-4 h-4 text-slate-500" />
                  <span>{vehicle.registration_number}</span>
                </div>
                <Badge variant={vehicle.is_active ? 'success' : 'neutral'} size="sm">
                  {vehicle.is_active ? 'In Service' : 'Deactivated'}
                </Badge>
              </div>

              <div className="flex items-center justify-between gap-3 text-sm">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Model</span>
                  <span className="font-semibold text-slate-800">{vehicle.model}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Odometer</span>
                  <span className="font-mono text-xs font-bold text-slate-800">
                    {vehicle.current_odometer !== null && vehicle.current_odometer !== undefined
                      ? `${Number(vehicle.current_odometer).toLocaleString()} km`
                      : 'Not set'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block text-right">Fuel</span>
                  <Badge
                    variant={vehicle.fuel_type === 'CNG' ? 'success' : 'warning'}
                    size="sm"
                  >
                    <Fuel className="w-3 h-3" />
                    {vehicle.fuel_type}
                  </Badge>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-200/70 font-mono">
                <span className="text-slate-500 font-sans">
                  Next 20K Service: <strong className="font-mono text-slate-900">{computeVehicleServiceStatus(vehicle).nextDueOdometer.toLocaleString()} km</strong>
                </span>
                <span className="font-bold text-emerald-700">
                  {computeVehicleServiceStatus(vehicle).kmRemaining >= 0
                    ? `${computeVehicleServiceStatus(vehicle).kmRemaining.toLocaleString()} km left`
                    : `Overdue ${Math.abs(computeVehicleServiceStatus(vehicle).kmRemaining).toLocaleString()} km`}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-50">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setServiceVehicleId(vehicle.id);
                    setIsServiceDialogOpen(true);
                  }}
                  className="text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                  leftIcon={<Wrench className="w-3.5 h-3.5" />}
                >
                  Service
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenEdit(vehicle)}
                  leftIcon={<Edit2 className="w-3.5 h-3.5" />}
                >
                  Edit
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleToggleStatus(vehicle.id)}
                  leftIcon={<Power className="w-3.5 h-3.5" />}
                  className={vehicle.is_active ? 'text-amber-700 hover:bg-amber-50' : 'text-emerald-700 hover:bg-emerald-50'}
                >
                  {vehicle.is_active ? 'Deactivate' : 'Activate'}
                </Button>
                <button
                  onClick={() => handleDeleteVehicle(vehicle)}
                  title="Delete Vehicle"
                  className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors border border-slate-200 hover:border-rose-200"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {filteredVehicles.length === 0 && (
          <div className="p-8 text-center space-y-3">
            <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto text-slate-400">
              <Truck className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-slate-700">No Vehicles Found</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Your fleet vehicle directory is empty. Click &quot;Add New Vehicle&quot; above to register your cars.
            </p>
            <Button variant="primary" size="sm" onClick={handleOpenAdd} leftIcon={<Plus className="w-3.5 h-3.5" />}>
              Add First Vehicle
            </Button>
          </div>
        )}
      </Card>

      <VehicleModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        vehicle={editingVehicle}
        onSave={loadData}
      />

      <AddServiceDialog
        mode="ADMIN"
        defaultVehicleId={serviceVehicleId}
        isOpen={isServiceDialogOpen}
        onClose={() => {
          setIsServiceDialogOpen(false);
          setServiceVehicleId(undefined);
        }}
        onSaved={loadData}
      />
    </div>
  );
}
