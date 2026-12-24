import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, Boxes, Search, Plus } from 'lucide-react';
import { apiFetch } from '../api';

export const InventoryPage: React.FC = () => {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [moveError, setMoveError] = useState('');
  const [form, setForm] = useState({
    product_id: '',
    quantity: 10,
    transaction_type: 'receipt',
    source_location_id: '',
    destination_location_id: '',
    notes: '',
  });

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['inventory', search, zone, lowOnly],
    queryFn: () =>
      apiFetch<any[]>(
        `/inventory?search=${encodeURIComponent(search)}&zone_code=${zone}&low_stock_only=${lowOnly}`
      ),
  });

  const { data: productsData } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiFetch<{ items: any[] }>('/products?limit=200'),
  });
  const { data: locations = [] } = useQuery({
    queryKey: ['locations-all'],
    queryFn: () => apiFetch<any[]>('/locations'),
  });
  const { data: txs = [] } = useQuery({
    queryKey: ['inv-transactions'],
    queryFn: () => apiFetch<any[]>('/inventory/transactions/list?limit=15'),
  });

  const moveMut = useMutation({
    mutationFn: () =>
      apiFetch('/inventory/move', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(form.product_id),
          quantity: Number(form.quantity),
          transaction_type: form.transaction_type,
          source_location_id: form.source_location_id ? Number(form.source_location_id) : null,
          destination_location_id: form.destination_location_id ? Number(form.destination_location_id) : null,
          notes: form.notes,
        }),
      }),
    onSuccess: () => {
      setMoveError('');
      setShowMove(false);
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['inv-transactions'] });
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
    },
    onError: (err: any) => setMoveError(err.message || 'Movement failed'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Boxes className="w-6 h-6 text-amber-400" /> Inventory Ledger
          </h1>
          <p className="text-xs text-slate-400">Real-time persisted stock positions, reservations, and validated warehouse movements.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowMove((v) => !v)}
          className="amber-btn px-4 h-10 rounded-xl text-xs flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Record Movement
        </button>
      </div>

      {showMove && (
        <div className="glass-card rounded-2xl p-4 border border-amber-500/30 space-y-3">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-amber-400" /> Execute Inventory Transaction
          </div>
          {moveError && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">{moveError}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <select
              value={form.transaction_type}
              onChange={(e) => setForm({ ...form, transaction_type: e.target.value })}
              className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
            >
              <option value="receipt">Receipt</option>
              <option value="transfer">Transfer</option>
              <option value="relocate">Relocate</option>
              <option value="reserve">Reserve</option>
              <option value="release">Release</option>
              <option value="issue">Issue</option>
              <option value="return">Return</option>
              <option value="adjust">Adjust</option>
            </select>
            <select
              value={form.product_id}
              onChange={(e) => setForm({ ...form, product_id: e.target.value })}
              className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
            >
              <option value="">Select Product...</option>
              {(productsData?.items || []).map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
              className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
              placeholder="Quantity"
            />
            <select
              value={form.source_location_id}
              onChange={(e) => setForm({ ...form, source_location_id: e.target.value })}
              className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
            >
              <option value="">Source Location...</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.location_code}</option>
              ))}
            </select>
            <select
              value={form.destination_location_id}
              onChange={(e) => setForm({ ...form, destination_location_id: e.target.value })}
              className="h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white"
            >
              <option value="">Destination Location...</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.location_code} ({l.status})</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => moveMut.mutate()}
              disabled={!form.product_id || moveMut.isPending}
              className="amber-btn h-9 rounded-lg text-xs disabled:opacity-50"
            >
              {moveMut.isPending ? 'Saving...' : 'Commit Transaction'}
            </button>
          </div>
          <input
            type="text"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Operational reference note..."
            className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          />
        </div>
      )}

      {/* Filters */}
      <div className="glass-card rounded-2xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter SKU, product name, or bin..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-900/90 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500/60"
          />
        </div>
        <select
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
        >
          <option value="">All Zones</option>
          <option value="A">Zone A</option>
          <option value="B">Zone B</option>
          <option value="C">Zone C</option>
          <option value="D">Zone D</option>
        </select>
        <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} className="accent-amber-500" />
          Low Stock Only
        </label>
      </div>

      {/* Table */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase tracking-wider text-[10.5px]">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Zone</th>
                <th className="px-4 py-3 text-right">On-Hand</th>
                <th className="px-4 py-3 text-right">Reserved</th>
                <th className="px-4 py-3 text-right">Available</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {isLoading ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">Loading inventory...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">No inventory records match filters.</td></tr>
              ) : (
                items.map((it) => {
                  const low = it.available_quantity < it.reorder_point;
                  return (
                    <tr key={it.id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">
                        <Link to={`/inventory/${it.id}`} className="hover:underline">{it.sku}</Link>
                      </td>
                      <td className="px-4 py-2.5 text-white font-medium">{it.product_name}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-200">{it.location_code}</td>
                      <td className="px-4 py-2.5"><span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200">{it.zone_code}</span></td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-white">{it.quantity_on_hand}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-400">{it.reserved_quantity}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-400">{it.available_quantity}</td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${low ? 'bg-rose-500/15 text-rose-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
                          {low ? 'Below Reorder' : 'Healthy'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent movement ledger */}
      <div className="glass-card rounded-2xl p-4">
        <h2 className="text-sm font-bold text-white mb-3">Recent Inventory Transactions</h2>
        <div className="space-y-1.5 max-h-60 overflow-y-auto">
          {txs.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-900/60 px-3 py-2 rounded-lg">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-semibold uppercase text-[10px]">{t.transaction_type}</span>
                <span className="font-mono text-amber-300">{t.sku}</span>
                <span className="text-slate-300">{t.quantity} u</span>
                <span className="text-slate-400">{t.source_location || 'Inbound'} → {t.destination_location || 'Outbound'}</span>
              </div>
              <span className="text-[11px] text-slate-500">{t.notes}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
