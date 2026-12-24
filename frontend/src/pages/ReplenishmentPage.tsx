import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api';

export const ReplenishmentPage: React.FC = () => {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ['replenishment'],
    queryFn: () => apiFetch<any[]>('/replenishment'),
  });

  const scanMut = useMutation({
    mutationFn: () => apiFetch('/replenishment/generate', { method: 'POST' }),
    onSuccess: (res) => {
      setMsg(`Replenishment scan complete: ${res.created} new recommendations created.`);
      qc.invalidateQueries({ queryKey: ['replenishment'] });
    },
  });

  const completeMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/replenishment/${id}/complete`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Replenishment transfer confirmed and inventory updated.');
      qc.invalidateQueries({ queryKey: ['replenishment'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
    },
    onError: (e: any) => setMsg(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <RefreshCw className="w-6 h-6 text-amber-400" /> Replenishment Planning
          </h1>
          <p className="text-xs text-slate-400">Low pick-face stock detection with compatible reserve-to-pick transfer execution.</p>
        </div>
        <button type="button" onClick={() => scanMut.mutate()} disabled={scanMut.isPending} className="amber-btn px-4 h-9 rounded-xl text-xs flex items-center gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${scanMut.isPending ? 'animate-spin' : ''}`} /> Run Low-Stock Scan
        </button>
      </div>

      {msg && <div className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/35 text-xs text-amber-200">{msg}</div>}

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Reserve → Pick Face</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3 text-right">Route Dist</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {isLoading ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">Loading tasks...</td></tr>
              ) : tasks.length === 0 ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">All pick-faces meet reorder thresholds.</td></tr>
              ) : (
                tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">{t.sku}</td>
                    <td className="px-4 py-2.5 text-white font-medium">{t.product_name}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-300">
                      {t.source_location_code || 'Inbound PO'} → <span className="text-emerald-400">{t.destination_location_code}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-white font-bold">{t.required_quantity}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{t.route_distance_m} m</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        t.priority === 'critical' ? 'bg-rose-500/20 text-rose-300' : t.priority === 'high' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/20 text-sky-300'
                      }`}>{t.priority}</span>
                    </td>
                    <td className="px-4 py-2.5 capitalize text-slate-300">{t.status}</td>
                    <td className="px-4 py-2.5">
                      {t.status === 'completed' ? (
                        <span className="text-emerald-400 flex items-center gap-1 font-semibold"><CheckCircle2 className="w-3.5 h-3.5" /> Done</span>
                      ) : t.source_location_code ? (
                        <button type="button" onClick={() => completeMut.mutate(t.id)} className="px-3 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 font-semibold">
                          Execute Transfer
                        </button>
                      ) : (
                        <span className="text-slate-500 text-[11px]">Await Inbound</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
