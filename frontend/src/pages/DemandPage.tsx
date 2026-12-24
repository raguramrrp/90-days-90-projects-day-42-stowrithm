import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { Activity, AlertTriangle, BrainCircuit, Lightbulb, RefreshCw, TrendingUp } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

const CustomDemandTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-[#0b1322] border border-slate-600/60 px-3.5 py-2.5 text-xs shadow-2xl space-y-1">
      <div className="font-bold text-white">{d.fullName}</div>
      <div className="text-[11px] font-mono text-amber-300">{d.sku} • Shelf: {d.shelf}</div>
      <div className="text-sky-300 font-semibold">{d.orders} customer orders (last 90 days)</div>
      <div className="text-slate-300">{d.units} total units picked • {d.speed}</div>
    </div>
  );
};

export const DemandPage: React.FC = () => {
  const location = useLocation();
  const qc = useQueryClient();
  const { selectedWarehouseId } = useAppStore();
  const initialTab = location.pathname.endsWith('/affinity')
    ? 'affinity'
    : location.pathname.endsWith('/abc-xyz')
    ? 'matrix'
    : 'overview';
  const [tab, setTab] = useState<'overview' | 'matrix' | 'affinity' | 'drift' | 'forecast'>(initialTab);
  const [abcFilter, setAbcFilter] = useState('');
  const [xyzFilter, setXyzFilter] = useState('');

  const { data: demand } = useQuery({
    queryKey: ['demand-metrics', abcFilter, xyzFilter],
    queryFn: () =>
      apiFetch<{ items: any[]; matrix: Record<string, number>; total: number }>(
        `/demand/metrics?abc_class=${abcFilter}&xyz_class=${xyzFilter}`
      ),
  });

  const { data: affinity = [] } = useQuery({
    queryKey: ['demand-affinity'],
    queryFn: () => apiFetch<any[]>('/demand/affinity?min_lift=1.0'),
  });

  const { data: driftData } = useQuery({
    queryKey: ['demand-drift', selectedWarehouseId],
    queryFn: () => apiFetch<{ items: any[] }>(`/demand/drift?warehouse_id=${selectedWarehouseId}`),
    enabled: tab === 'drift',
  });

  const { data: forecastData, isLoading: loadingForecast } = useQuery({
    queryKey: ['forecast-benchmark'],
    queryFn: () => apiFetch<any>('/demand/forecast-benchmark?top_n=8'),
    enabled: tab === 'forecast',
  });

  const recomputeMut = useMutation({
    mutationFn: () => apiFetch('/demand/recompute', { method: 'POST', body: JSON.stringify({ days_window: 90 }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['demand-metrics'] });
      qc.invalidateQueries({ queryKey: ['demand-affinity'] });
      qc.invalidateQueries({ queryKey: ['demand-drift'] });
    },
  });

  const chartData = (demand?.items || []).slice(0, 10).map((d) => ({
    name: d.short_name || d.name,
    fullName: d.name,
    sku: d.sku,
    shelf: d.current_location_code || 'Unassigned',
    orders: d.order_frequency,
    units: d.unit_demand,
    speed: d.speed_label || (d.abc_class === 'A' ? 'Fast Mover' : d.abc_class === 'B' ? 'Steady Mover' : 'Slow Mover'),
    abc: d.abc_class,
  }));

  const topItem = chartData[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Activity className="w-6 h-6 text-amber-400" /> Product Demand Insights
          </h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Track top-selling products, order jumps, bought-together pairs, and real forecast model accuracy.
          </p>
        </div>
        <button
          type="button"
          onClick={() => recomputeMut.mutate()}
          disabled={recomputeMut.isPending}
          className="amber-btn px-4 h-9 rounded-xl text-xs flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${recomputeMut.isPending ? 'animate-spin' : ''}`} />
          Refresh Numbers
        </button>
      </div>

      {/* Staff-friendly tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'overview', label: 'Most Ordered Items' },
          { id: 'matrix', label: 'Speed & Consistency' },
          { id: 'affinity', label: 'Bought Together' },
          { id: 'drift', label: 'Demand Drift Alerts' },
          { id: 'forecast', label: 'Forecast Accuracy' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
              tab === t.id ? 'nav-active' : 'bg-slate-900/80 border border-slate-700/60 text-slate-300 hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <>
          <div className="glass-card rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[15px] font-bold text-white">Top 10 Most Frequently Ordered Products (Last 90 Days)</h2>
                <p className="text-[11.5px] text-slate-400">Hover any bar to see the product's shelf, total units sold, and speed rating</p>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1.5 text-emerald-300"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Fast Mover</span>
                <span className="flex items-center gap-1.5 text-sky-300"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> Steady Mover</span>
                <span className="flex items-center gap-1.5 text-amber-300"><span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Slow Mover</span>
              </div>
            </div>
            <div className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 64, left: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="fullName"
                    width={185}
                    interval={0}
                    tick={{ fill: '#e2e8f0', fontSize: 11.5 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<CustomDemandTooltip />} cursor={{ fill: 'rgba(148,163,184,0.08)' }} />
                  <Bar dataKey="orders" radius={[0, 6, 6, 0]} maxBarSize={22}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.abc === 'A' ? '#10b981' : entry.abc === 'B' ? '#38bdf8' : '#f59e0b'} />
                    ))}
                    <LabelList
                      dataKey="orders"
                      position="right"
                      formatter={(v: number) => `${v} orders`}
                      style={{ fill: '#f1f5f9', fontSize: 11, fontWeight: 600 }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            {topItem && (
              <div className="mt-2 pt-3 border-t border-slate-800 flex items-start gap-2 text-xs text-slate-300">
                <Lightbulb className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Most requested product: <strong className="text-white">{topItem.fullName}</strong> ({topItem.orders} orders, currently at{' '}
                  <strong className="text-amber-300 font-mono">{topItem.shelf}</strong>). Keep Fast Movers on Zone A ground shelves to save walking time.
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select value={abcFilter} onChange={(e) => setAbcFilter(e.target.value)} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
              <option value="">All Sales Speeds</option>
              <option value="A">Fast Movers (A)</option>
              <option value="B">Steady Movers (B)</option>
              <option value="C">Slow Movers (C)</option>
            </select>
            <select value={xyzFilter} onChange={(e) => setXyzFilter(e.target.value)} className="h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
              <option value="">All Order Patterns</option>
              <option value="X">Steady Orders (X)</option>
              <option value="Y">Changing Orders (Y)</option>
              <option value="Z">Unpredictable (Z)</option>
            </select>
          </div>

          <div className="glass-card rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
                  <tr>
                    <th className="px-3.5 py-3">SKU</th>
                    <th className="px-3.5 py-3">Product</th>
                    <th className="px-3.5 py-3">Current Shelf</th>
                    <th className="px-3.5 py-3">Sales Speed</th>
                    <th className="px-3.5 py-3">Order Pattern</th>
                    <th className="px-3.5 py-3 text-right">Orders</th>
                    <th className="px-3.5 py-3 text-right">Units Sold</th>
                    <th className="px-3.5 py-3 text-right">Est. Next 30d</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {(demand?.items || []).map((d) => (
                    <tr key={d.id} className="hover:bg-slate-800/40">
                      <td className="px-3.5 py-2.5 font-mono text-amber-300 font-semibold whitespace-nowrap">
                        <Link to={`/products/${d.product_id}`} className="hover:underline">{d.sku}</Link>
                      </td>
                      <td className="px-3.5 py-2.5 text-white font-medium">{d.name}</td>
                      <td className="px-3.5 py-2.5 font-mono text-slate-300 whitespace-nowrap">{d.current_location_code || '—'}</td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                          d.abc_class === 'A' ? 'bg-emerald-500/15 text-emerald-300' : d.abc_class === 'B' ? 'bg-sky-500/15 text-sky-300' : 'bg-amber-500/15 text-amber-300'
                        }`}>
                          {d.speed_label || d.abc_class}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-300 whitespace-nowrap">{d.consistency_label || d.xyz_class}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-white font-semibold">{d.order_frequency}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-300">{d.unit_demand}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-sky-300 whitespace-nowrap">
                        {d.forecast_next_30d ? `~${Math.round(d.forecast_next_30d)} pcs` : 'Need more orders'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'matrix' && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-[15px] font-bold text-white">Speed & Order Consistency Grid</h2>
            <p className="text-xs text-slate-400">Click any box to see the matching products. Fast + Steady items belong right next to packing.</p>
          </div>
          <div className="grid grid-cols-4 gap-3 text-xs">
            <div />
            <div className="text-center font-bold text-emerald-400">Steady Orders (X)</div>
            <div className="text-center font-bold text-amber-400">Changing Orders (Y)</div>
            <div className="text-center font-bold text-rose-400">Unpredictable (Z)</div>
            {[
              { c: 'A', label: 'Fast Movers (A)' },
              { c: 'B', label: 'Steady Movers (B)' },
              { c: 'C', label: 'Slow Movers (C)' },
            ].map(({ c, label }) => (
              <React.Fragment key={c}>
                <div className="flex items-center justify-center text-center font-extrabold text-xs sm:text-sm text-white bg-slate-900/70 rounded-xl px-2">
                  {label}
                </div>
                {['X', 'Y', 'Z'].map((x) => {
                  const key = `${c}${x}`;
                  const count = demand?.matrix?.[key] || 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setAbcFilter(c);
                        setXyzFilter(x);
                        setTab('overview');
                      }}
                      className="h-24 rounded-xl bg-slate-900/90 border border-slate-700/60 hover:border-amber-400/60 flex flex-col items-center justify-center gap-1 transition-colors"
                    >
                      <span className="text-[11px] font-bold text-slate-400">{key}</span>
                      <span className="text-3xl font-extrabold text-white tabular-nums">{count}</span>
                      <span className="text-[10px] text-slate-400">products</span>
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {tab === 'affinity' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 text-xs text-slate-300">
            Items that customers frequently buy together in the same order — placing close pairs nearby saves picking steps.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">First Product</th>
                  <th className="px-4 py-3">Often Ordered With</th>
                  <th className="px-4 py-3 text-right">Times Together</th>
                  <th className="px-4 py-3 text-right">Order Share</th>
                  <th className="px-4 py-3 text-right">Pairing Strength</th>
                  <th className="px-4 py-3 text-right">Distance Apart</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {affinity.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 text-white font-medium">{a.product_a_name} <span className="font-mono text-[10.5px] text-amber-300 block">{a.product_a_sku}</span></td>
                    <td className="px-4 py-2.5 text-white font-medium">{a.product_b_name} <span className="font-mono text-[10.5px] text-sky-300 block">{a.product_b_sku}</span></td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-white font-semibold">{a.co_occurrence_count} orders</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{(a.support * 100).toFixed(1)}%</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-bold text-emerald-400">{a.lift}× stronger</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{a.current_distance_m} m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'drift' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 text-xs text-slate-300 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-amber-400" />
            Compares the last 21 days against prior 69 days to catch items suddenly surging or slowing down.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Current Shelf</th>
                  <th className="px-4 py-3 text-right">Prior / wk</th>
                  <th className="px-4 py-3 text-right">Recent / wk</th>
                  <th className="px-4 py-3 text-right">Change</th>
                  <th className="px-4 py-3">Suggested Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {(driftData?.items || []).map((it) => (
                  <tr key={it.product_id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 text-white font-medium">
                      {it.product_name} <span className="font-mono text-[10px] text-amber-300 ml-1">{it.sku}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-300">{it.current_location_code}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-400">{it.prior_weekly_orders}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-white font-bold">{it.recent_weekly_orders}</td>
                    <td className={`px-4 py-2.5 text-right tabular-nums font-bold ${it.change_pct >= 20 ? 'text-emerald-400' : it.change_pct <= -25 ? 'text-amber-400' : 'text-slate-300'}`}>
                      {it.change_pct > 0 ? `+${it.change_pct}%` : `${it.change_pct}%`}
                    </td>
                    <td className="px-4 py-2.5 text-slate-200">
                      <span className="inline-flex items-center gap-1.5">
                        {it.signal === 'move_closer' && <AlertTriangle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                        {it.advice}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'forecast' && (
        <div className="space-y-4">
          {loadingForecast || !forecastData ? (
            <div className="glass-card rounded-2xl p-8 text-center text-xs text-slate-400">Comparing forecast models on recent order history...</div>
          ) : (
            <>
              <div className="glass-card rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-bold text-white flex items-center gap-2">
                      <BrainCircuit className="w-4 h-4 text-sky-400" /> Forecast Model Comparison
                    </h2>
                    <p className="text-[11.5px] text-slate-400">{forecastData.note}</p>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-xs font-bold text-emerald-300">
                    Best Overall: {forecastData.best_overall}
                  </span>
                </div>
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={forecastData.models} margin={{ top: 18, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                      <XAxis dataKey="model" tick={{ fill: '#e2e8f0', fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip cursor={{ fill: 'rgba(148,163,184,0.08)' }} contentStyle={{ backgroundColor: '#0b1322', borderColor: '#334155', borderRadius: 10, fontSize: 12 }} />
                      <Bar dataKey="avg_mae" name="Avg Daily Error (units)" fill="#38bdf8" radius={[8, 8, 0, 0]} maxBarSize={72}>
                        <LabelList dataKey="avg_mae" position="top" style={{ fill: '#f8fafc', fontSize: 12, fontWeight: 700 }} />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="glass-card rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
                      <tr>
                        <th className="px-4 py-3">SKU</th>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3 text-right">Actual 20d Units</th>
                        <th className="px-4 py-3 text-right">7-Day Avg MAE</th>
                        <th className="px-4 py-3 text-right">Exp. Smooth MAE</th>
                        <th className="px-4 py-3 text-right">Random Forest MAE</th>
                        <th className="px-4 py-3">Best Model</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {forecastData.per_sku.map((row: any) => (
                        <tr key={row.sku} className="hover:bg-slate-800/40">
                          <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">{row.sku}</td>
                          <td className="px-4 py-2.5 text-white">{row.product_name}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">{row.actual_20d_units}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{row.moving_avg_mae}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{row.exp_smoothing_mae}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{row.random_forest_mae}</td>
                          <td className="px-4 py-2.5 font-semibold text-emerald-300">{row.best_model}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
