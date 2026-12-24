import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Battery, Truck } from 'lucide-react';
import { apiFetch } from '../api';

export const FleetPage: React.FC = () => {
  const { id } = useParams();
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({ vehicle_id: '', task_type: 'pallet_move', load_weight_kg: 120, priority: 'medium', source_location_id: '', destination_location_id: '' });

  const { data: vehicles = [] } = useQuery({
    queryKey: ['vehicles'],
    queryFn: () => apiFetch<any[]>('/vehicles'),
  });
  const { data: locations = [] } = useQuery({
    queryKey: ['locations-all'],
    queryFn: () => apiFetch<any[]>('/locations'),
  });
  const { data: detail } = useQuery({
    queryKey: ['vehicle-detail', id],
    queryFn: () => apiFetch(`/vehicles/${id}`),
    enabled: Boolean(id),
  });

  const taskMut = useMutation({
    mutationFn: () =>
      apiFetch('/vehicles/tasks', {
        method: 'POST',
        body: JSON.stringify({
          vehicle_id: Number(form.vehicle_id || vehicles[0]?.id),
          task_type: form.task_type,
          load_weight_kg: Number(form.load_weight_kg),
          priority: form.priority,
          source_location_id: form.source_location_id ? Number(form.source_location_id) : null,
          destination_location_id: form.destination_location_id ? Number(form.destination_location_id) : null,
        }),
      }),
    onSuccess: (res) => {
      setMsg(`Planned task #${res.id} assigned to ${res.vehicle_code}.`);
      qc.invalidateQueries({ queryKey: ['vehicles'] });
      qc.invalidateQueries({ queryKey: ['vehicle-detail'] });
    },
    onError: (e: any) => setMsg(e.message),
  });

  const statusMut = useMutation({
    mutationFn: ({ tid, status }: { tid: number; status: string }) =>
      apiFetch(`/vehicles/tasks/${tid}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vehicles'] });
      qc.invalidateQueries({ queryKey: ['vehicle-detail'] });
    },
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
          <Truck className="w-6 h-6 text-amber-400" /> Fleet Operations
        </h1>
        <p className="text-xs text-slate-400">
          Manage warehouse equipment, load capacities, and scheduled floor tasks.
        </p>
      </div>

      {msg && <div className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/35 text-xs text-amber-200">{msg}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {vehicles.map((v) => (
          <Link
            key={v.id}
            to={`/fleet/${v.id}`}
            className="glass-card glass-card-hover rounded-2xl p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="font-mono text-xs font-bold text-amber-400">{v.vehicle_code}</div>
                <div className="text-sm font-bold text-white">{v.model_name}</div>
                <div className="text-[11px] text-slate-400 capitalize">{v.vehicle_type.replace('_', ' ')}</div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${
                v.status === 'available' ? 'bg-emerald-500/15 text-emerald-300' : v.status === 'assigned' ? 'bg-sky-500/15 text-sky-300' : 'bg-amber-500/15 text-amber-300'
              }`}>
                {v.status}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[11px] pt-2 border-t border-slate-800">
              <div><div className="text-slate-400">Capacity</div><div className="font-bold text-white">{v.capacity_kg} kg</div></div>
              <div><div className="text-slate-400">Max Level</div><div className="font-bold text-white">L{v.max_lift_level}</div></div>
              <div><div className="text-slate-400 flex items-center gap-1"><Battery className="w-3 h-3" /> Charge</div><div className="font-bold text-emerald-300">{v.battery_pct}%</div></div>
            </div>
            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>Node: <span className="font-mono text-slate-200">{v.current_node}</span></span>
              <span>Active Tasks: <strong className="text-white">{v.active_tasks}</strong></span>
            </div>
          </Link>
        ))}
      </div>

      {/* Assign planned task */}
      <div className="glass-card rounded-2xl p-4 space-y-3">
        <h2 className="text-sm font-bold text-white">Assign Planned Vehicle Task</h2>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs">
          <select value={form.vehicle_id} onChange={(e) => setForm({ ...form, vehicle_id: e.target.value })} className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.vehicle_code} ({v.capacity_kg}kg)</option>)}
          </select>
          <select value={form.task_type} onChange={(e) => setForm({ ...form, task_type: e.target.value })} className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="pallet_move">Pallet Move</option>
            <option value="relocation">Relocation</option>
            <option value="replenishment">Replenishment</option>
            <option value="dispatch_transfer">Dispatch Transfer</option>
            <option value="inspection">Inspection</option>
          </select>
          <input type="number" value={form.load_weight_kg} onChange={(e) => setForm({ ...form, load_weight_kg: Number(e.target.value) })} className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white" placeholder="Load kg" />
          <select value={form.source_location_id} onChange={(e) => setForm({ ...form, source_location_id: e.target.value })} className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="">Source Bin...</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.location_code}</option>)}
          </select>
          <select value={form.destination_location_id} onChange={(e) => setForm({ ...form, destination_location_id: e.target.value })} className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="">Dest Bin...</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.location_code}</option>)}
          </select>
          <button type="button" onClick={() => taskMut.mutate()} className="amber-btn h-9 rounded-lg text-xs">
            Assign Task
          </button>
        </div>
      </div>

      {detail && (
        <div className="glass-card rounded-2xl p-4 space-y-2.5">
          <h3 className="text-sm font-bold text-white">Task History — {detail.vehicle_code} ({detail.model_name})</h3>
          {detail.tasks.length === 0 ? (
            <p className="text-xs text-slate-400">No tasks assigned to this vehicle yet.</p>
          ) : (
            detail.tasks.map((t: any) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-900/70 rounded-xl px-3 py-2">
                <div>
                  <span className="font-semibold text-amber-300 capitalize">{t.task_type.replace('_', ' ')}</span>
                  <span className="ml-2 text-slate-300">{t.source || '—'} → {t.destination || '—'} ({t.load_weight_kg} kg)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 capitalize">{t.status}</span>
                  {t.status !== 'completed' && t.status !== 'cancelled' && (
                    <>
                      <button type="button" onClick={() => statusMut.mutate({ tid: t.id, status: 'completed' })} className="text-emerald-400 hover:underline font-semibold">Complete</button>
                      <button type="button" onClick={() => statusMut.mutate({ tid: t.id, status: 'cancelled' })} className="text-rose-400 hover:underline font-semibold">Cancel</button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
