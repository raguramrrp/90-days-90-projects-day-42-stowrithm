import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  DoorOpen,
  Download,
  FileText,
  Lock,
  Package,
  Truck,
  Unlock,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useToast } from '../components/ToastProvider';

export const YardDocksPage: React.FC = () => {
  const { selectedWarehouseId } = useAppStore();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'yard' | 'inbound' | 'outbound'>('yard');
  const [statusFilter, setStatusFilter] = useState('all');
  const [manifest, setManifest] = useState<any | null>(null);
  const [qtyMap, setQtyMap] = useState<Record<number, number>>({});

  const { data: yard } = useQuery({
    queryKey: ['dock-yard', selectedWarehouseId],
    queryFn: () => apiFetch<any>(`/dock/yard?warehouse_id=${selectedWarehouseId}`),
    refetchInterval: 5000,
  });

  const { data: inbound } = useQuery({
    queryKey: ['dock-inbound', selectedWarehouseId],
    queryFn: () => apiFetch<any>(`/dock/inbound?warehouse_id=${selectedWarehouseId}`),
  });

  const { data: outbound } = useQuery({
    queryKey: ['dock-outbound', statusFilter],
    queryFn: () => apiFetch<any>(`/dock/outbound?status=${statusFilter}&limit=50`),
  });

  const sysMut = useMutation({
    mutationFn: (patch: Record<string, any>) =>
      apiFetch('/automation/systems', { method: 'POST', body: JSON.stringify(patch) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dock-yard'] });
      toast.push('Dock state updated', { kind: 'success' });
    },
    onError: (e: any) => {
      toast.push('Blocked by safety interlock', { kind: 'warning', detail: e?.message });
    },
  });

  const receiveMut = useMutation({
    mutationFn: (body: { product_id: number; quantity: number; location_id?: number | null }) =>
      apiFetch<any>('/dock/inbound/receive', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_id: selectedWarehouseId,
          product_id: body.product_id,
          quantity: body.quantity,
          location_id: body.location_id || null,
          dock_code: 'DOCK-02',
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['dock-inbound'] });
      qc.invalidateQueries({ queryKey: ['dock-yard'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
      toast.push(`Received ${res.quantity}× ${res.sku}`, {
        kind: 'success',
        detail: `Auto-slotted to ${res.location_code} (${res.reference_id})`,
      });
    },
    onError: (e: any) => toast.push('Receive failed', { kind: 'error', detail: e?.message }),
  });

  const advanceMut = useMutation({
    mutationFn: ({ orderId, status }: { orderId: number; status: string }) =>
      apiFetch<any>(`/dock/outbound/${orderId}/advance`, {
        method: 'POST',
        body: JSON.stringify({ status, dock_code: 'DOCK-01' }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['dock-outbound'] });
      qc.invalidateQueries({ queryKey: ['dock-yard'] });
      toast.push(`Order ${res.order_number} → ${res.status}`, { kind: 'success' });
    },
    onError: (e: any) => toast.push('Status update failed', { kind: 'error', detail: e?.message }),
  });

  const openManifest = async (orderId: number) => {
    const data = await apiFetch<any>(`/dock/outbound/${orderId}/manifest`);
    setManifest(data);
  };

  const downloadManifest = () => {
    if (!manifest) return;
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.manifest_id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const nextAction = (status: string): { label: string; to: string } | null => {
    if (status === 'pending') return { label: 'Release Wave', to: 'picking' };
    if (status === 'picking') return { label: 'Mark Packed', to: 'packed' };
    if (status === 'packed') return { label: 'Dispatch', to: 'dispatched' };
    if (status === 'dispatched') return { label: 'Complete', to: 'completed' };
    return null;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Truck className="w-5 h-5 text-amber-400" /> Yard, Inbound & Outbound Docks
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Manage trailer restraints, receive ASNs with constraint-aware auto-putaway, release outbound waves, and export shipping manifests.
          </p>
        </div>

        <div className="seg-group">
          {([
            { id: 'yard', label: 'Dock Yard', icon: DoorOpen },
            { id: 'inbound', label: 'Inbound ASN', icon: ArrowDownToLine },
            { id: 'outbound', label: 'Outbound Orders', icon: ArrowUpFromLine },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors ${
                tab === id ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="glass-card rounded-xl p-3.5">
          <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">Active Outbound</div>
          <div className="mono-num text-xl font-bold text-amber-300 mt-0.5">{yard?.summary?.active_outbound_orders ?? 0}</div>
        </div>
        <div className="glass-card rounded-xl p-3.5">
          <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">Dispatched / Done</div>
          <div className="mono-num text-xl font-bold text-emerald-400 mt-0.5">{yard?.summary?.completed_outbound_orders ?? 0}</div>
        </div>
        <div className="glass-card rounded-xl p-3.5">
          <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">SKUs Needing ASN</div>
          <div className="mono-num text-xl font-bold text-sky-300 mt-0.5">{yard?.summary?.low_stock_skus_needing_asn ?? 0}</div>
        </div>
      </div>

      {tab === 'yard' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(yard?.docks || []).map((d: any) => {
            const isD2 = d.dock_code === 'DOCK-02';
            return (
              <div key={d.dock_code} className="glass-card rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="mono-num text-lg font-extrabold text-white">{d.dock_code}</div>
                    <div className="text-xs text-slate-400">{d.role}</div>
                  </div>
                  <span className={`mono-num px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    d.door_open
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}>
                    {d.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-500 uppercase">Trailer</div>
                    <div className="mono-num font-bold text-white mt-0.5">{d.trailer_id}</div>
                  </div>
                  <div className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-500 uppercase">Carrier</div>
                    <div className="font-semibold text-slate-200 mt-0.5 truncate">{d.carrier}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => sysMut.mutate(isD2 ? { dock_02_open: !d.door_open } : { dock_01_open: !d.door_open })}
                    className={`h-9 px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                      d.door_open
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25'
                    }`}
                  >
                    <DoorOpen className="w-3.5 h-3.5" /> {d.door_open ? 'Shut Roll-Up Door' : 'Open Roll-Up Door'}
                  </button>
                  {isD2 && (
                    <button
                      type="button"
                      onClick={() => sysMut.mutate({ dock_02_trailer_locked: !d.trailer_locked })}
                      className={`h-9 px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border ${
                        d.trailer_locked
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      {d.trailer_locked ? <><Lock className="w-3.5 h-3.5" /> Release Restraint</> : <><Unlock className="w-3.5 h-3.5" /> Lock Trailer</>}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'inbound' && (
        <div className="space-y-4">
          <div className="glass-card rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Package className="w-4 h-4 text-amber-400" /> Smart Inbound Putaway Queue
              </h2>
              <span className="text-[11px] text-slate-400">Auto-assigns closest constraint-compatible bin</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080f1c] text-slate-500 uppercase text-[10px]">
                  <tr>
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5">Product</th>
                    <th className="px-4 py-2.5">On Hand / Reorder</th>
                    <th className="px-4 py-2.5">Auto-Putaway Bin</th>
                    <th className="px-4 py-2.5">Receive Qty</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {(inbound?.candidates || []).slice(0, 18).map((c: any) => {
                    const qty = qtyMap[c.product_id] ?? c.suggested_receive_qty;
                    return (
                      <tr key={c.product_id} className="hover:bg-slate-800/35">
                        <td className="px-4 py-2.5 mono-num text-amber-300 font-bold">{c.sku}</td>
                        <td className="px-4 py-2.5">
                          <div className="text-white font-medium">{c.name}</div>
                          <div className="text-[10px] text-slate-500 capitalize">{c.storage_requirements}</div>
                        </td>
                        <td className="px-4 py-2.5 mono-num">
                          <span className={c.needs_restock ? 'text-rose-400 font-bold' : 'text-slate-200'}>{c.on_hand}</span>
                          <span className="text-slate-500"> / {c.reorder_point}</span>
                        </td>
                        <td className="px-4 py-2.5 mono-num text-emerald-400 font-semibold">
                          {c.recommended_location_code || 'No compatible bin'}
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={qty}
                            onChange={(e) => setQtyMap((m) => ({ ...m, [c.product_id]: Math.max(1, Number(e.target.value)) }))}
                            className="w-20 h-7 px-2 rounded bg-[#080f1c] border border-slate-700 mono-num text-white"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={!c.recommended_location_id || receiveMut.isPending}
                            onClick={() =>
                              receiveMut.mutate({
                                product_id: c.product_id,
                                quantity: qty,
                                location_id: c.recommended_location_id,
                              })
                            }
                            className="amber-btn px-3 h-7 rounded text-[11px] disabled:opacity-40"
                          >
                            Receive & Slot
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {(inbound?.recent_receipts || []).length > 0 && (
            <div className="glass-card rounded-xl p-4 space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Recent Dock Receipts</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {inbound.recent_receipts.slice(0, 6).map((r: any) => (
                  <div key={r.id} className="rounded-lg bg-[#080f1c] border border-slate-800 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="mono-num text-amber-300 font-bold">{r.quantity}× {r.sku} → {r.destination_code}</div>
                      <div className="mono-num text-[10px] text-slate-500 truncate">{r.reference_id}</div>
                    </div>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'outbound' && (
        <div className="glass-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">Outbound Fulfillment & Dispatch Queue</h2>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="picking">Picking</option>
              <option value="packed">Packed</option>
              <option value="dispatched">Dispatched</option>
              <option value="completed">Completed</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#080f1c] text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-4 py-2.5">Order #</th>
                  <th className="px-4 py-2.5">Priority</th>
                  <th className="px-4 py-2.5">Lines / Units</th>
                  <th className="px-4 py-2.5">Stock Ready</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Workflow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {(outbound?.orders || []).map((o: any) => {
                  const act = nextAction(o.status);
                  return (
                    <tr key={o.id} className="hover:bg-slate-800/35">
                      <td className="px-4 py-2.5 mono-num text-white font-bold">{o.order_number}</td>
                      <td className="px-4 py-2.5 capitalize text-slate-300">{o.priority}</td>
                      <td className="px-4 py-2.5 mono-num text-slate-300">{o.line_count} lines • {o.total_units} pcs</td>
                      <td className="px-4 py-2.5">
                        <span className={`text-[10.5px] font-bold ${o.stock_ready ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {o.stock_ready ? 'Ready' : 'Shortage'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="mono-num px-2 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-slate-200 uppercase">
                          {o.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openManifest(o.id)}
                          className="text-sky-400 hover:underline inline-flex items-center gap-1 font-semibold"
                        >
                          <FileText className="w-3 h-3" /> Manifest
                        </button>
                        {act && (
                          <button
                            type="button"
                            onClick={() => advanceMut.mutate({ orderId: o.id, status: act.to })}
                            className="amber-btn px-2.5 h-7 rounded text-[11px]"
                          >
                            {act.label}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {manifest && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setManifest(null)}>
          <div className="glass-card rounded-xl max-w-xl w-full p-5 border border-slate-600 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white mono-num">{manifest.manifest_id}</h3>
                <div className="text-[11px] text-slate-400">{manifest.carrier} • {manifest.dock_code} • Trailer {manifest.trailer_id}</div>
              </div>
              <button type="button" onClick={() => setManifest(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-500">Units</div>
                <div className="mono-num font-bold text-white">{manifest.total_units}</div>
              </div>
              <div className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-500">Total Weight</div>
                <div className="mono-num font-bold text-white">{manifest.total_weight_kg} kg</div>
              </div>
              <div className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-500">Cube Volume</div>
                <div className="mono-num font-bold text-white">{manifest.total_volume_m3} m³</div>
              </div>
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-800 text-xs">
              {manifest.lines.map((l: any) => (
                <div key={l.sku} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-white font-semibold">{l.name}</div>
                    <div className="mono-num text-[10px] text-slate-400">{l.sku} • {l.barcode}</div>
                  </div>
                  <div className="mono-num text-amber-300 font-bold">{l.quantity} pcs ({l.weight_kg} kg)</div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setManifest(null)} className="px-3 h-8 rounded-lg border border-slate-700 text-xs text-slate-300">Close</button>
              <button type="button" onClick={downloadManifest} className="amber-btn px-3.5 h-8 rounded-lg text-xs flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> Export JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
