import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Package, Plus, Search, Upload } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

export const ProductsPage: React.FC = () => {
  const qc = useQueryClient();
  const { globalSearch } = useAppStore();
  const [search, setSearch] = useState(globalSearch);
  const [abc, setAbc] = useState('');
  const [storage, setStorage] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [msg, setMsg] = useState('');
  const [newProd, setNewProd] = useState({
    sku: '',
    name: '',
    category: 'Electronics',
    weight: 0.5,
    volume: 0.01,
    storage_requirements: 'ambient',
    reorder_point: 50,
    unit_value: 45,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['products', search, abc, storage],
    queryFn: () =>
      apiFetch<{ total: number; items: any[] }>(
        `/products?search=${encodeURIComponent(search)}&abc_class=${abc}&storage=${storage}&limit=100`
      ),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/products', { method: 'POST', body: JSON.stringify(newProd) }),
    onSuccess: () => {
      setShowAdd(false);
      setMsg('Product registered successfully.');
      setNewProd({ sku: '', name: '', category: 'Electronics', weight: 0.5, volume: 0.01, storage_requirements: 'ambient', reorder_point: 50, unit_value: 45 });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (e: any) => setMsg(e.message),
  });

  const handleCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiFetch('/import/products-csv?commit_import=true', { method: 'POST', body: fd });
      setMsg(`CSV import complete: ${res.imported} added, ${res.duplicates} duplicates skipped.`);
      qc.invalidateQueries({ queryKey: ['products'] });
    } catch (err: any) {
      setMsg(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Package className="w-6 h-6 text-amber-400" /> Product Catalog
          </h1>
          <p className="text-xs text-slate-400">{data?.total ?? 0} SKUs with storage rules, demand class, and recommended placements.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="px-3.5 h-10 rounded-xl bg-slate-800 border border-slate-600/40 hover:border-amber-500/40 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-amber-400" /> Import CSV
            <input type="file" accept=".csv" onChange={handleCsv} className="hidden" />
          </label>
          <button type="button" onClick={() => setShowAdd((v) => !v)} className="amber-btn px-4 h-10 rounded-xl text-xs flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> Register SKU
          </button>
        </div>
      </div>

      {msg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-amber-500/35 text-xs text-amber-200">{msg}</div>
      )}

      {showAdd && (
        <div className="glass-card rounded-2xl p-4 border border-amber-500/30 grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
          <input placeholder="SKU (e.g. SKU-2001)" value={newProd.sku} onChange={(e) => setNewProd({ ...newProd, sku: e.target.value })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <input placeholder="Product name" value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <input placeholder="Category" value={newProd.category} onChange={(e) => setNewProd({ ...newProd, category: e.target.value })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <select value={newProd.storage_requirements} onChange={(e) => setNewProd({ ...newProd, storage_requirements: e.target.value })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="ambient">Ambient</option>
            <option value="cold">Cold Storage</option>
            <option value="hazmat">Hazmat</option>
          </select>
          <input type="number" step="0.1" placeholder="Weight kg" value={newProd.weight} onChange={(e) => setNewProd({ ...newProd, weight: Number(e.target.value) })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <input type="number" step="0.001" placeholder="Volume m³" value={newProd.volume} onChange={(e) => setNewProd({ ...newProd, volume: Number(e.target.value) })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <input type="number" placeholder="Reorder point" value={newProd.reorder_point} onChange={(e) => setNewProd({ ...newProd, reorder_point: Number(e.target.value) })} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
          <button type="button" onClick={() => createMut.mutate()} disabled={!newProd.sku || !newProd.name} className="amber-btn h-9 rounded-lg text-xs disabled:opacity-50">
            Save Product
          </button>
        </div>
      )}

      <div className="glass-card rounded-2xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, name, barcode, or category..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500/60"
          />
        </div>
        <select value={abc} onChange={(e) => setAbc(e.target.value)} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
          <option value="">All ABC Classes</option>
          <option value="A">Class A (High)</option>
          <option value="B">Class B (Medium)</option>
          <option value="C">Class C (Low)</option>
        </select>
        <select value={storage} onChange={(e) => setStorage(e.target.value)} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
          <option value="">All Storage Types</option>
          <option value="ambient">Ambient</option>
          <option value="cold">Cold</option>
          <option value="hazmat">Hazmat</option>
        </select>
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase tracking-wider text-[10.5px]">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Class</th>
                <th className="px-4 py-3 text-right">Orders</th>
                <th className="px-4 py-3 text-right">Available</th>
                <th className="px-4 py-3">Current</th>
                <th className="px-4 py-3">Recommended</th>
                <th className="px-4 py-3 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {isLoading ? (
                <tr><td colSpan={9} className="p-6 text-center text-slate-400">Loading products...</td></tr>
              ) : (
                (data?.items || []).map((p) => (
                  <tr key={p.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">
                      <Link to={`/products/${p.id}`} className="hover:underline">{p.sku}</Link>
                    </td>
                    <td className="px-4 py-2.5 text-white font-medium">
                      <Link to={`/products/${p.id}`} className="hover:text-amber-300">{p.name}</Link>
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{p.category}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded font-bold text-[10.5px] ${
                        p.abc_class === 'A' ? 'bg-emerald-500/15 text-emerald-300' : p.abc_class === 'B' ? 'bg-sky-500/15 text-sky-300' : 'bg-slate-700/70 text-slate-300'
                      }`}>
                        {p.abc_class}{p.xyz_class}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-white">{p.order_frequency}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-emerald-300 font-semibold">{p.available}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-300">{p.current_location_code || '—'}</td>
                    <td className="px-4 py-2.5 font-mono text-emerald-400 font-semibold">{p.recommended_location_code || '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-amber-300 font-bold">{p.placement_score ?? '—'}</td>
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
