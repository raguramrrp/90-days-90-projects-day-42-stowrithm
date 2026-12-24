import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, MapPin, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../api';

export const ProductDetailPage: React.FC = () => {
  const { id } = useParams();
  const { data, isLoading } = useQuery({
    queryKey: ['product-detail', id],
    queryFn: () => apiFetch(`/products/${id}`),
  });

  if (isLoading) return <div className="p-8 text-center text-slate-400">Loading product record...</div>;
  if (!data) return <div className="p-8 text-center text-rose-300">Product not found.</div>;

  const { product: p, placements, demand, recommendation: rec, transactions, placement_history } = data;

  return (
    <div className="space-y-4">
      <Link to="/products" className="text-xs text-slate-400 hover:text-amber-400 flex items-center gap-1">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Products
      </Link>

      <div className="glass-card rounded-2xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="font-mono text-xs font-bold text-amber-400">{p.sku} • {p.barcode}</div>
          <h1 className="text-2xl font-extrabold text-white mt-0.5">{p.name}</h1>
          <p className="text-xs text-slate-300 mt-1">{p.description}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-200">{p.category}</span>
          <span className="px-3 py-1.5 rounded-xl bg-sky-500/15 text-sky-300 capitalize">{p.storage_requirements}</span>
          {p.fragile && <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-300">Fragile (L1–L2)</span>}
          {p.hazard_class && (
            <span className="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-300 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" /> {p.hazard_class}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Recommendation Card */}
        <div className="lg:col-span-2 glass-card rounded-2xl p-5 border border-emerald-500/25">
          <h2 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
            <MapPin className="w-4 h-4 text-emerald-400" /> Slot Placement Recommendation
          </h2>
          {rec ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <div className="px-3 py-2 rounded-xl bg-slate-900">
                  <div className="text-[10px] text-slate-400">Current Location</div>
                  <div className="font-mono font-bold text-slate-200">{rec.current_location_code || 'Unassigned'}</div>
                </div>
                <span className="text-amber-400 font-bold">→</span>
                <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30">
                  <div className="text-[10px] text-emerald-300">Recommended Slot</div>
                  <div className="font-mono font-bold text-emerald-300">{rec.recommended_location_code || 'None'}</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-slate-900">
                  <div className="text-[10px] text-slate-400">Score</div>
                  <div className="font-bold text-amber-300">{rec.current_score} → {rec.placement_score}</div>
                </div>
              </div>
              <p className="text-xs text-slate-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                {rec.reason}
              </p>
              {rec.score_breakdown && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-2">
                  {Object.entries(rec.score_breakdown).map(([k, v]: [string, any]) => (
                    <div key={k} className="bg-slate-900/70 rounded-lg p-2">
                      <div className="text-[10px] text-slate-400 capitalize">{k.replace(/_/g, ' ')}</div>
                      <div className="text-sm font-bold text-white tabular-nums">{v}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Run slot optimization to generate placement score details.</p>
          )}
        </div>

        {/* Demand Stats */}
        <div className="glass-card rounded-2xl p-5">
          <h2 className="text-sm font-bold text-white mb-3">Demand Profile (90d)</h2>
          {demand ? (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-slate-400">Classification</span><strong className="text-emerald-300">{demand.abc_class}{demand.xyz_class} ({demand.velocity_label})</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">Order Frequency</span><strong className="text-white">{demand.order_frequency} orders</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">Total Units</span><strong className="text-white">{demand.unit_demand}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">Avg Weekly</span><strong className="text-white">{demand.average_weekly_demand}</strong></div>
              <div className="flex justify-between"><span className="text-slate-400">Variability (CV)</span><strong className="text-white">{demand.variability}</strong></div>
              <div className="flex justify-between pt-2 border-t border-slate-700/50">
                <span className="text-slate-400">30d Forecast</span>
                <strong className="text-sky-300">{demand.forecast_next_30d ? `${demand.forecast_next_30d} u` : 'Insufficient history'}</strong>
              </div>
              {demand.forecast_mape && <div className="flex justify-between"><span className="text-slate-400">Forecast MAPE</span><strong className="text-slate-200">{demand.forecast_mape}%</strong></div>}
            </div>
          ) : <p className="text-xs text-slate-400">No demand metrics recorded.</p>}
        </div>
      </div>

      {/* Placements & History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-4">
          <h3 className="text-sm font-bold text-white mb-2">Current Storage Locations</h3>
          <div className="space-y-2 text-xs">
            {placements.map((pl: any) => (
              <div key={pl.inventory_id} className="flex items-center justify-between bg-slate-900/70 rounded-xl px-3 py-2">
                <div>
                  <span className="font-mono font-bold text-amber-300">{pl.location_code}</span>
                  <span className="ml-2 text-slate-400">Zone {pl.zone_code} {pl.is_pick_face ? '• Pick Face' : '• Reserve'}</span>
                </div>
                <div className="text-white font-semibold tabular-nums">{pl.available_quantity} avail / {pl.quantity_on_hand} total</div>
              </div>
            ))}
          </div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <h3 className="text-sm font-bold text-white mb-2">Recent Transactions ({transactions.length})</h3>
          <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
            {transactions.map((t: any) => (
              <div key={t.id} className="flex justify-between bg-slate-900/70 rounded-lg px-3 py-1.5">
                <span className="text-sky-300 font-semibold uppercase text-[10px]">{t.transaction_type}</span>
                <span className="text-white">{t.quantity} u</span>
                <span className="text-slate-400">{t.source || 'In'} → {t.destination || 'Out'}</span>
              </div>
            ))}
          </div>
          {placement_history.length > 0 && (
            <div className="mt-3 pt-2 border-t border-slate-700/50 text-[11px] text-slate-400">
              Latest relocation: {placement_history[0].previous} → {placement_history[0].new} ({placement_history[0].quantity} u)
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
