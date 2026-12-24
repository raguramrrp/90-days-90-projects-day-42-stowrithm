import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Printer,
  RefreshCw,
  RotateCcw,
  Truck,
} from 'lucide-react';
import { apiFetch } from '../api';
import { ReplenishmentPage } from './ReplenishmentPage';
import { FleetPage } from './FleetPage';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';

export const MoveTasksPage: React.FC = () => {
  const loc = useLocation();
  const qc = useQueryClient();
  const initialTab = loc.pathname.startsWith('/replenishment')
    ? 'restock'
    : loc.pathname.startsWith('/fleet')
    ? 'equipment'
    : 'checklist';
  const [tab, setTab] = useState<'checklist' | 'restock' | 'completed' | 'equipment'>(initialTab);
  const [msg, setMsg] = useState('');
  const [scanOpen, setScanOpen] = useState(false);

  const { data: plans = [] } = useQuery({
    queryKey: ['execution-plans'],
    queryFn: () => apiFetch<any[]>('/execution/plans'),
  });
  const activePlanId = plans[0]?.id;

  const { data: detail } = useQuery({
    queryKey: ['execution-plan', activePlanId],
    queryFn: () => apiFetch(`/execution/plans/${activePlanId}`),
    enabled: Boolean(activePlanId),
  });

  const confirmMut = useMutation({
    mutationFn: (taskId: number) =>
      apiFetch(`/execution/relocations/${taskId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ source_confirmed: true, destination_confirmed: true, notes: 'Completed from Move Checklist' }),
      }),
    onSuccess: () => {
      setMsg('Shelf move saved! Inventory updated.');
      qc.invalidateQueries({ queryKey: ['execution-plan'] });
      qc.invalidateQueries({ queryKey: ['execution-plans'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
    },
    onError: (e: any) => setMsg(e.message),
  });

  const undoMut = useMutation({
    mutationFn: (taskId: number) => apiFetch(`/execution/relocations/${taskId}/undo`, { method: 'POST' }),
    onSuccess: () => {
      setMsg('Move reversed safely. Stock returned to its original shelf.');
      qc.invalidateQueries({ queryKey: ['execution-plan'] });
      qc.invalidateQueries({ queryKey: ['execution-plans'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
    },
    onError: (e: any) => setMsg(e.message),
  });

  const approveMut = useMutation({
    mutationFn: () => apiFetch(`/execution/plans/${activePlanId}/action`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) }),
    onSuccess: () => {
      setMsg('Plan approved and ready for floor staff.');
      qc.invalidateQueries({ queryKey: ['execution-plan'] });
      qc.invalidateQueries({ queryKey: ['execution-plans'] });
    },
  });

  const handleBarcodeConfirm = (code: string) => {
    const match = (detail?.items || []).find(
      (it: any) => it.status !== 'completed' && (it.sku.toLowerCase() === code.toLowerCase() || it.destination_location_code?.toLowerCase() === code.toLowerCase())
    );
    if (match) {
      confirmMut.mutate(match.relocation_task_id);
      setMsg(`Confirmed ${match.sku} via barcode scan!`);
    } else {
      setMsg(`No pending move matched barcode "${code}".`);
    }
  };

  const pendingItems = (detail?.items || []).filter((it: any) => it.status !== 'completed' && it.status !== 'cancelled');
  const completedItems = (detail?.items || []).filter((it: any) => it.status === 'completed');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <ClipboardCheck className="w-6 h-6 text-amber-400" /> Move Tasks
          </h1>
          <p className="text-xs text-slate-300 mt-0.5">
            One unified queue for shelf moves, low-stock restocking, safe Undo, and equipment.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            className="px-3.5 h-9 rounded-xl bg-amber-500/15 border border-amber-400/40 text-xs font-semibold text-amber-200 flex items-center gap-1.5"
          >
            <Camera className="w-3.5 h-3.5" /> Scan to Confirm
          </button>
          {activePlanId && (
            <a
              href={`/api/v1/execution/plans/${activePlanId}/csv`}
              className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600 text-xs font-semibold text-slate-200 flex items-center gap-1.5 hover:border-emerald-400/50"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" /> Move Sheet CSV
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600 text-xs font-semibold text-slate-200 flex items-center gap-1.5 hover:border-sky-400/50"
          >
            <Printer className="w-3.5 h-3.5 text-sky-400" /> Print Sheet
          </button>
        </div>
      </div>

      {msg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-amber-500/35 text-xs text-amber-200">{msg}</div>
      )}

      {/* Unified Tabs */}
      <div className="flex flex-wrap gap-2 print:hidden">
        {[
          { id: 'checklist', label: `Move Checklist (${pendingItems.length})`, icon: ClipboardCheck },
          { id: 'restock', label: 'Restock Low Shelves', icon: RefreshCw },
          { id: 'completed', label: `Completed & Undo (${completedItems.length})`, icon: RotateCcw },
          { id: 'equipment', label: 'Equipment', icon: Truck },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id as any)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
              tab === id ? 'nav-active' : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>

      {tab === 'checklist' && (
        <div className="space-y-3">
          {detail && (detail.status === 'draft' || detail.status === 'under_review') && (
            <div className="glass-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 border border-amber-500/30">
              <span className="text-xs text-amber-200">Plan <strong>{detail.name}</strong> is awaiting approval before floor execution.</span>
              <button type="button" onClick={() => approveMut.mutate()} className="amber-btn px-4 h-8 rounded-lg text-xs">
                Approve Move Plan
              </button>
            </div>
          )}

          {pendingItems.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-sm text-emerald-300">
              All scheduled shelf moves are done!
            </div>
          ) : (
            pendingItems.map((it: any, idx: number) => (
              <div key={it.id} className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-300 font-extrabold text-sm flex items-center justify-center shrink-0">
                    {idx + 1}
                  </div>
                  <div className="text-xs space-y-0.5">
                    <div className="text-sm font-bold text-white">{it.product_name} <span className="font-mono text-amber-300 text-xs">({it.sku})</span></div>
                    <div className="text-slate-300">
                      Go to <strong className="font-mono text-white">{it.source_location_code}</strong> → Pick <strong className="text-amber-300">{it.quantity} pcs</strong> → Place on <strong className="font-mono text-emerald-400">{it.destination_location_code}</strong>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => confirmMut.mutate(it.relocation_task_id)}
                  disabled={confirmMut.isPending}
                  className="px-4 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-xs font-bold text-emerald-300 hover:bg-emerald-500/30 flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" /> Mark Done
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'restock' && <ReplenishmentPage />}

      {tab === 'completed' && (
        <div className="space-y-2.5">
          {completedItems.length === 0 ? (
            <div className="glass-card rounded-2xl p-6 text-center text-xs text-slate-400">No completed moves yet.</div>
          ) : (
            completedItems.map((it: any) => (
              <div key={it.id} className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-white">{it.product_name} ({it.sku}) — {it.quantity} pcs</div>
                  <div className="text-slate-400 font-mono">{it.source_location_code} → {it.destination_location_code}</div>
                </div>
                <button
                  type="button"
                  onClick={() => undoMut.mutate(it.relocation_task_id)}
                  disabled={undoMut.isPending}
                  className="px-3.5 h-8 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 hover:bg-rose-500/25 font-semibold flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Undo Move
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'equipment' && <FleetPage />}

      <BarcodeScannerModal open={scanOpen} title="Scan SKU or Shelf Barcode" onClose={() => setScanOpen(false)} onScan={handleBarcodeConfirm} />
    </div>
  );
};
