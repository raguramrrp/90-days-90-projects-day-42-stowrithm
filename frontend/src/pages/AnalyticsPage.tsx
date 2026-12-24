import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Lightbulb } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

const CustomZoneTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-[#0b1322] border border-slate-600/60 px-3.5 py-2.5 text-xs shadow-2xl">
      <div className="font-bold text-white mb-1">{d.label}</div>
      <div className="text-emerald-400 font-semibold">{d.utilization_pct}% full</div>
      <div className="text-slate-300 mt-0.5">{d.occupied} occupied • {d.available} free shelves</div>
    </div>
  );
};

const CustomAbcTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-[#0b1322] border border-slate-600/60 px-3.5 py-2.5 text-xs shadow-2xl max-w-[220px]">
      <div className="font-bold text-white">{d.label}</div>
      <div className="text-amber-300 font-semibold mt-0.5">{d.count} products ({d.pct}%)</div>
      <div className="text-slate-300 text-[11px] mt-1">{d.tip}</div>
    </div>
  );
};

const CustomPlanTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-[#0b1322] border border-slate-600/60 px-3.5 py-2.5 text-xs shadow-2xl">
      <div className="font-bold text-white mb-1">{d.name}</div>
      <div className="text-slate-300">Before: <strong className="text-white">{(d.distance_before_m / 1000).toFixed(2)} km / wk</strong></div>
      <div className="text-emerald-400">After: <strong>{(d.distance_after_m / 1000).toFixed(2)} km / wk</strong></div>
      <div className="text-amber-300 font-semibold mt-1">
        Saves {(d.saved_m / 1000).toFixed(2)} km walking ({d.reduction_pct}% less)
      </div>
    </div>
  );
};

export const AnalyticsPage: React.FC = () => {
  const { selectedWarehouseId } = useAppStore();
  const { data, isLoading } = useQuery({
    queryKey: ['analytics-summary', selectedWarehouseId],
    queryFn: () => apiFetch(`/analytics/summary?warehouse_id=${selectedWarehouseId}`),
  });

  if (isLoading || !data) return <div className="p-8 text-center text-slate-400">Loading warehouse report...</div>;

  const abcColors = ['#10b981', '#3b82f6', '#f59e0b'];
  const zoneData: any[] = data.warehouse.zone_utilization || [];
  const fullest = [...zoneData].sort((a, b) => b.utilization_pct - a.utilization_pct)[0];
  const freest = [...zoneData].sort((a, b) => a.utilization_pct - b.utilization_pct)[0];
  const latestOpt = data.optimization_history?.[data.optimization_history.length - 1];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-amber-400" /> Warehouse Summary Report
        </h1>
        <p className="text-xs text-slate-300 mt-1">
          <strong className="text-amber-300">{data.warehouse.name}</strong> — Live stock summary and projected walking savings.
        </p>
      </div>

      {/* Plain-English KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { l: 'Shelves Filled', v: `${data.warehouse.utilization_pct}%`, s: `${data.warehouse.available_locations} open shelves left` },
          { l: 'Items Ordered (90d)', v: data.picking.total_order_lines.toLocaleString(), s: `Across ${data.picking.total_orders} orders` },
          { l: 'Total Stock Units', v: data.inventory.total_units_on_hand.toLocaleString(), s: `${data.inventory.low_stock_skus} need restock soon` },
          { l: 'Vehicles Ready', v: `${data.operations.vehicles_available} of ${data.operations.vehicles_total}`, s: `${data.operations.relocations_completed} moves completed` },
        ].map((k) => (
          <div key={k.l} className="glass-card rounded-2xl p-4">
            <div className="text-xs text-slate-400">{k.l}</div>
            <div className="text-2xl font-extrabold text-white tabular-nums mt-1">{k.v}</div>
            <div className="text-[11px] text-slate-300/80 mt-1">{k.s}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Zone Utilization Chart */}
        <div className="glass-card rounded-2xl p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="text-[15px] font-bold text-white">How Full Is Each Storage Zone?</h2>
            <p className="text-[11.5px] text-slate-400">Percentage of shelves currently holding stock</p>
          </div>
          <div className="h-[245px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={zoneData} margin={{ top: 22, right: 12, left: -12, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#cbd5e1', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: string) => v.replace('Zone ', '').split(':')[0] + ' • ' + (v.split(':')[1]?.trim().split(' ')[0] || '')}
                />
                <YAxis
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                />
                <Tooltip content={<CustomZoneTooltip />} cursor={{ fill: 'rgba(148,163,184,0.08)' }} />
                <Bar dataKey="utilization_pct" radius={[8, 8, 0, 0]} maxBarSize={68}>
                  {zoneData.map((entry: any) => (
                    <Cell key={entry.zone} fill={entry.color} />
                  ))}
                  <LabelList
                    dataKey="utilization_pct"
                    position="top"
                    formatter={(v: number) => `${Math.round(v)}%`}
                    style={{ fill: '#f8fafc', fontSize: 12, fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {fullest && freest && (
            <div className="mt-2 pt-3 border-t border-slate-800 flex items-start gap-2 text-xs text-slate-300">
              <Lightbulb className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{fullest.label}</strong> is fullest ({fullest.utilization_pct}%, {fullest.available} free shelves).{' '}
                <strong>{freest.label}</strong> has the most open space ({freest.available} free shelves).
              </span>
            </div>
          )}
        </div>

        {/* Product Moving Speed Donut */}
        <div className="glass-card rounded-2xl p-5 flex flex-col">
          <div className="mb-3">
            <h2 className="text-[15px] font-bold text-white">Product Sales Speed Breakdown</h2>
            <p className="text-[11.5px] text-slate-400">How many products sell fast, steady, or slowly</p>
          </div>
          <div className="h-[245px] grid grid-cols-1 sm:grid-cols-2 items-center gap-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.inventory.abc_distribution}
                  dataKey="count"
                  nameKey="label"
                  innerRadius={52}
                  outerRadius={82}
                  paddingAngle={4}
                  label={({ pct }) => `${Math.round(pct)}%`}
                >
                  {data.inventory.abc_distribution.map((_: any, i: number) => (
                    <Cell key={i} fill={abcColors[i % abcColors.length]} />
                  ))}
                </Pie>
                <Tooltip content={<CustomAbcTooltip />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-2.5 text-xs pr-2">
              {data.inventory.abc_distribution.map((item: any, i: number) => (
                <div key={item.class} className="rounded-xl bg-slate-900/75 p-2.5 border border-slate-700/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-bold text-white">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: abcColors[i % abcColors.length] }} />
                      {item.label}
                    </span>
                    <span className="font-extrabold text-white tabular-nums">{item.count} items</span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1">{item.tip}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Walking Distance Saved Chart */}
      <div className="glass-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="text-[15px] font-bold text-white">Weekly Walking Distance: Current vs Re-Slotted Plan</h2>
            <p className="text-[11.5px] text-slate-400">Shorter walking distance means faster order packing and less fatigue for staff</p>
          </div>
          {latestOpt && (
            <div className="px-3.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs font-bold text-emerald-300">
              Latest Plan Saves {(latestOpt.saved_m / 1000).toFixed(2)} km / week ({latestOpt.reduction_pct}% less)
            </div>
          )}
        </div>
        <div className="h-[245px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.optimization_history}
              layout="vertical"
              margin={{ top: 8, right: 64, left: 20, bottom: 8 }}
              barGap={8}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${(v / 1000).toFixed(1)} km`}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={170}
                tick={{ fill: '#e2e8f0', fontSize: 11.5 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomPlanTooltip />} cursor={{ fill: 'rgba(148,163,184,0.08)' }} />
              <Legend formatter={(v) => (v === 'distance_before_m' ? 'Current Walking / Week' : 'After Moving Items')} />
              <Bar dataKey="distance_before_m" fill="#64748b" radius={[0, 6, 6, 0]} maxBarSize={28}>
                <LabelList
                  dataKey="distance_before_m"
                  position="right"
                  formatter={(v: number) => `${(v / 1000).toFixed(2)} km`}
                  style={{ fill: '#cbd5e1', fontSize: 11, fontWeight: 600 }}
                />
              </Bar>
              <Bar dataKey="distance_after_m" fill="#10b981" radius={[0, 6, 6, 0]} maxBarSize={28}>
                <LabelList
                  dataKey="distance_after_m"
                  position="right"
                  formatter={(v: number) => `${(v / 1000).toFixed(2)} km`}
                  style={{ fill: '#34d399', fontSize: 11, fontWeight: 700 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};
