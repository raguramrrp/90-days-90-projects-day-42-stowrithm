import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { AlertTriangle, Boxes, Camera, Package } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { InventoryPage } from './InventoryPage';
import { ProductsPage } from './ProductsPage';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';

export const StockProductsPage: React.FC = () => {
  const loc = useLocation();
  const { selectedWarehouseId, setGlobalSearch } = useAppStore();
  const initialTab = loc.pathname.startsWith('/products') ? 'products' : 'shelves';
  const [tab, setTab] = useState<'shelves' | 'products' | 'expiring'>(initialTab);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [unknownCode, setUnknownCode] = useState('');

  const { data: expiring = [] } = useQuery({
    queryKey: ['expiring-stock', selectedWarehouseId],
    queryFn: () => apiFetch<any[]>(`/inventory/expiring?warehouse_id=${selectedWarehouseId}&days_horizon=180`),
  });

  const handleBarcode = async (code: string) => {
    try {
      const res = await apiFetch<any>(`/products/barcode/${encodeURIComponent(code)}`);
      setUnknownCode('');
      setScanMsg(`Matched: ${res.sku} — ${res.name}`);
      setGlobalSearch(res.sku);
      setTab('products');
    } catch {
      setUnknownCode(code);
      setScanMsg(`Scanned "${code}" — not registered in STOWRITHM yet.`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('shelves')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'shelves' ? 'nav-active' : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" /> On Shelves
          </button>
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'products' ? 'nav-active' : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Package className="w-3.5 h-3.5" /> Product List
          </button>
          <button
            type="button"
            onClick={() => setTab('expiring')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
              tab === 'expiring' ? 'nav-active' : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> Expiring Soon ({expiring.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => setScanOpen(true)}
          className="px-3.5 h-9 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 flex items-center gap-1.5"
        >
          <Camera className="w-3.5 h-3.5" /> Scan Barcode
        </button>
      </div>

      {scanMsg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-sky-500/35 text-xs text-sky-200 flex flex-wrap items-center justify-between gap-2">
          <span>{scanMsg}</span>
          {unknownCode && (
            <button
              type="button"
              onClick={() => {
                setGlobalSearch('');
                setTab('products');
                setUnknownCode('');
                setScanMsg(`Open "Register SKU" and use barcode ${unknownCode} to add it.`);
              }}
              className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 font-semibold hover:bg-amber-500/30"
            >
              + Add Product
            </button>
          )}
        </div>
      )}

      {tab === 'shelves' && <InventoryPage />}
      {tab === 'products' && <ProductsPage />}
      {tab === 'expiring' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 text-xs text-slate-300">
            Ship these cold-chain shelves first to avoid spoilage.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Shelf</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3">Expiry Date</th>
                  <th className="px-4 py-3">Urgency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {expiring.length === 0 ? (
                  <tr><td colSpan={6} className="p-6 text-center text-slate-400">No items expiring in the next 180 days for this warehouse.</td></tr>
                ) : (
                  expiring.map((it) => (
                    <tr key={it.inventory_id} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">{it.sku}</td>
                      <td className="px-4 py-2.5 text-white font-medium">{it.product_name}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">{it.location_code}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-white font-semibold">{it.quantity}</td>
                      <td className="px-4 py-2.5 text-slate-300">{it.expiry_date}</td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                          it.status === 'expired' || it.status === 'critical'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}>
                          {it.days_to_expiry < 0 ? 'Expired' : `${it.days_to_expiry} days left`}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <BarcodeScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onScan={handleBarcode} />
    </div>
  );
};
