import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Box,
  CheckCircle2,
  Clock,
  Cpu,
  Info,
  Package,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Warehouse as WarehouseIcon,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useAutomationWS } from '../hooks/useAutomationWS';
import { useToast } from '../components/ToastProvider';
import { Warehouse3D, type SceneData, type SceneLocation } from '../components/Warehouse3D';
import { WarehouseMap2D } from '../components/WarehouseMap2D';

export const WarehousePage: React.FC = () => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { selectedWarehouseId, selectedLocationId, setSelectedLocationId, activeRoute } = useAppStore();
  const { state: autoState } = useAutomationWS(true);

  const { data: overview, isLoading: loadingOv } = useQuery({
    queryKey: ['dashboard-overview', selectedWarehouseId],
    queryFn: () => apiFetch<any>(`/dashboard/overview?warehouse_id=${selectedWarehouseId}&days=7`),
  });

  const { data: expiring = [] } = useQuery({
    queryKey: ['expiring-stock', selectedWarehouseId],
    queryFn: () => apiFetch<any[]>(`/inventory/expiring?warehouse_id=${selectedWarehouseId}&days_horizon=90`),
  });

  const { data: drift } = useQuery({
    queryKey: ['demand-drift', selectedWarehouseId],
    queryFn: () => apiFetch<{ items: any[] }>(`/demand/drift?warehouse_id=${selectedWarehouseId}`),
  });

  const { data: scene, isLoading: loadingScene } = useQuery({
    queryKey: ['warehouse-scene', selectedWarehouseId],
    queryFn: () => apiFetch<SceneData>(`/warehouse/scene?warehouse_id=${selectedWarehouseId}`),
  });

  const runOptMut = useMutation({
    mutationFn: () =>
      apiFetch<any>('/optimization/run', {
        method: 'POST',
        body: JSON.stringify({ warehouse_id: selectedWarehouseId, strategy: 'balanced', relocation_budget: 18, persist: true }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
      qc.invalidateQueries({ queryKey: ['optimization-runs'] });
      toast.push('Optimization plan ready', {
        kind: 'success',
        detail: `${res.relocations_recommended ?? 0} shelf moves proposed`,
      });
      navigate(`/optimization/${res.id}`);
    },
    onError: (err: any) => {
      toast.push('Optimization failed', { kind: 'error', detail: err?.message });
    },
  });

  const kpis = overview?.kpis;
  const slotStatus = overview?.slot_status || { optimal: 0, good: 0, needs_review: 0, overloaded: 0 };
  const latestOpt = overview?.latest_optimization;
  const reductionVal = Math.max(0, Math.round(latestOpt?.expected_reduction_pct || 0));

  // Real Before vs After weekly travel distance bars (never synthetic placeholder bars)
  const beforeDist = Math.round(latestOpt?.distance_before_m || 0);
  const afterDist = Math.round(latestOpt?.distance_after_m || 0);
  const compareBars = beforeDist > 0
    ? [
        { label: 'Current', dist: beforeDist, color: '#475569' },
        { label: 'Optimized', dist: afterDist, color: '#10b981' },
      ]
    : [
        { label: 'Optimal', dist: slotStatus.optimal || 0, color: '#10b981' },
        { label: 'Review', dist: (slotStatus.needs_review || 0) + (slotStatus.overloaded || 0), color: '#f59e0b' },
      ];

  const totalLocs = Math.max(1, kpis?.total_locations || 1);
  const totalOrders = Math.max(1, kpis?.total_orders || 1);
  const activeRobots = (autoState?.robots || []).filter((r) => r.state !== 'idle' && r.state !== 'estop').length;
  const totalRobots = autoState?.robots?.length || 0;
  const energy = (autoState as any)?.energy;
  const interlocks = ((autoState as any)?.interlocks || []) as Array<{ id: string; ok: boolean }>;
  const interlockOk = interlocks.length === 0 || interlocks.every((x) => x.ok);

  const handleSelectBin = (loc: SceneLocation) => setSelectedLocationId(loc.id);
  const handleSelectBinById = (id: number) => setSelectedLocationId(id);

  return (
    <div className="space-y-3.5">
      {/* Facility Operations Header (no marketing fluff) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[19px] font-extrabold tracking-tight text-white">
              {scene?.warehouse?.name || 'Warehouse Operations'}
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 mono-num text-[10px] font-semibold text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              {autoState?.estop ? 'E-STOP' : autoState?.running ? 'AUTO ACTIVE' : 'STANDBY'}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Cpu className="w-3 h-3 text-slate-500" />
              Fleet <strong className="mono-num text-slate-200">{activeRobots}/{totalRobots}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <Zap className="w-3 h-3 text-amber-400" />
              Load <strong className="mono-num text-slate-200">{energy ? `${energy.power_kw} kW` : '—'}</strong>
              {energy && energy.savings_pct > 0 && (
                <span className="text-emerald-400 mono-num">(-{energy.savings_pct}%)</span>
              )}
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className={`w-3 h-3 ${interlockOk ? 'text-emerald-400' : 'text-amber-400'}`} />
              Interlocks <strong className={interlockOk ? 'text-emerald-300' : 'text-amber-300'}>{interlockOk ? 'Clear' : 'Alert'}</strong>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/automation"
            className="h-9 px-3 rounded-lg bg-[#0d1526] border border-slate-700 hover:border-slate-500 text-[12px] font-semibold text-slate-200 flex items-center gap-1.5 transition-colors"
          >
            <Cpu className="w-3.5 h-3.5 text-amber-400" /> Control Center
          </Link>
          <button
            type="button"
            onClick={() => runOptMut.mutate()}
            disabled={runOptMut.isPending}
            className="amber-btn h-9 px-3.5 rounded-lg text-[12px] flex items-center gap-1.5 disabled:opacity-60"
          >
            {runOptMut.isPending ? 'Optimizing...' : 'Run Optimization'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Real-Data KPI Strip (matte surfaces, single accent, real ratios only) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Total Products',
            value: kpis?.total_products ?? 0,
            sub: `${kpis?.available_locations ?? 0} empty bins`,
            icon: Box,
            ratio: Math.min(100, Math.round(((kpis?.occupied_locations || 0) / totalLocs) * 100)),
            barColor: 'bg-slate-400',
          },
          {
            label: 'Pending Orders',
            value: kpis?.pending_orders ?? 0,
            sub: `${kpis?.total_orders ?? 0} total orders`,
            icon: ShoppingCart,
            ratio: Math.min(100, Math.round(((kpis?.pending_orders || 0) / totalOrders) * 100)),
            barColor: 'bg-amber-500',
          },
          {
            label: 'Est. Pick Time',
            value: `${kpis?.avg_pick_time_min ?? 0} min`,
            sub: 'Avg per order',
            icon: Clock,
            ratio: Math.min(100, Math.max(8, Math.round((1 - Math.min(1, (kpis?.avg_pick_time_min || 0) / 8)) * 100))),
            barColor: 'bg-emerald-500',
          },
          {
            label: 'Space Utilization',
            value: `${kpis?.space_utilization_pct ?? 0}%`,
            sub: `${kpis?.occupied_locations ?? 0}/${kpis?.total_locations ?? 0} bins`,
            icon: WarehouseIcon,
            ratio: Math.min(100, Math.round(kpis?.space_utilization_pct || 0)),
            barColor: (kpis?.space_utilization_pct || 0) > 88 ? 'bg-rose-500' : 'bg-sky-500',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="glass-card rounded-xl px-3.5 py-3 flex flex-col justify-between min-w-0">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold truncate">
                    {card.label}
                  </div>
                  {loadingOv ? (
                    <div className="skeleton h-7 w-20 mt-1" />
                  ) : (
                    <div className="mono-num text-[22px] font-bold text-white leading-tight mt-0.5">
                      {card.value}
                    </div>
                  )}
                </div>
                <Icon className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              </div>
              <div className="mt-2.5 flex items-center gap-2">
                <div className="flex-1 h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div className={`h-full rounded-full ${card.barColor}`} style={{ width: `${loadingOv ? 0 : card.ratio}%` }} />
                </div>
                <span className="mono-num text-[10px] text-slate-400 whitespace-nowrap">{card.sub}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Central Interactive 3D Warehouse Workspace */}
      <div className="relative isolate">
        {loadingScene || !scene ? (
          <div className="h-[430px] rounded-xl glass-card flex items-center justify-center">
            <div className="space-y-2 text-center">
              <div className="skeleton h-5 w-48 mx-auto" />
              <div className="text-xs text-slate-500">Loading warehouse geometry...</div>
            </div>
          </div>
        ) : (
          <Warehouse3D
            scene={scene}
            selectedLocationId={selectedLocationId}
            onSelectLocation={handleSelectBin}
            highlightRecs
            routeOverlay={activeRoute}
            rightInsetPx={252}
            className="h-[420px] lg:h-[465px]"
          />
        )}

        {/* Slot Status compact overlay (bottom-left) */}
        <div className="hidden lg:block absolute bottom-3 left-3 w-[196px] rounded-xl bg-[#090f1c]/90 backdrop-blur-md p-3 z-10 border border-slate-700/60">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">Slot Status</span>
            <Link to="/warehouse/layout" className="text-[10px] text-amber-400 hover:underline">
              2D Map
            </Link>
          </div>
          <div className="space-y-1.5 text-[11.5px]">
            {[
              { label: 'Optimal', pct: slotStatus.optimal, dot: 'bg-emerald-400' },
              { label: 'Good', pct: slotStatus.good, dot: 'bg-sky-400' },
              { label: 'Review', pct: slotStatus.needs_review, dot: 'bg-amber-400' },
              { label: 'Overloaded', pct: slotStatus.overloaded, dot: 'bg-rose-500' },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-slate-300">
                  <span className={`w-2 h-2 rounded-full ${row.dot}`} />
                  {row.label}
                </span>
                <span className="mono-num font-semibold text-white">{row.pct}%</span>
              </div>
            ))}
          </div>
        </div>

        {/* Optimization Impact Card (right overlay — real before/after data) */}
        <div className="hidden lg:flex flex-col justify-between absolute top-3 right-3 bottom-3 w-[238px] rounded-xl bg-[#090f1c]/92 backdrop-blur-md p-3.5 z-10 border border-slate-700/70">
          <div>
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-300">
              <span className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" /> Slotting Gain
              </span>
              <span className="mono-num text-[10px] text-slate-500">m/wk</span>
            </div>
            <div className="mt-2 flex items-baseline gap-1">
              <span className="mono-num text-[38px] font-bold leading-none text-emerald-400">
                {reductionVal}%
              </span>
              <ArrowUpRight className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="mt-1 text-[11px] text-slate-400 leading-snug">
              {beforeDist > 0
                ? `${beforeDist.toLocaleString()} → ${afterDist.toLocaleString()} m/wk estimated travel.`
                : 'Run optimization to compare layouts.'}
            </p>
          </div>

          <div className="h-[118px] w-full my-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={compareBars} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
                <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(148,163,184,0.08)' }}
                  contentStyle={{ backgroundColor: '#0c1424', border: '1px solid #334155', borderRadius: 8, fontSize: 11 }}
                  formatter={(v: any) => [beforeDist > 0 ? `${v} m/wk` : `${v}%`, 'Value']}
                />
                <Bar dataKey="dist" radius={[4, 4, 0, 0]}>
                  {compareBars.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => runOptMut.mutate()}
              disabled={runOptMut.isPending}
              className="amber-btn w-full h-10 rounded-lg text-[12.5px] flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {runOptMut.isPending ? 'Optimizing...' : 'Run Optimization'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <div className="mono-num text-[10px] text-center text-slate-400">
              {latestOpt?.relocations_recommended ?? 0} moves • {latestOpt?.constraints_prevented ?? 0} checks
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 4-Panel Operational Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3.5">
        <div className="xl:col-span-3 glass-card rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-amber-400" /> Shift Actions
            </h2>
            <Link to="/tasks" className="text-[11px] font-semibold text-amber-400 hover:underline">
              Queue
            </Link>
          </div>
          <div className="space-y-2 flex-1 text-xs">
            {[
              { to: '/tasks', label: 'Pending shelf moves', val: kpis?.pending_relocations ?? 0, tone: 'text-amber-300' },
              { to: '/stock', label: 'Expiring soon (FEFO)', val: expiring.length, tone: expiring.length > 0 ? 'text-rose-400' : 'text-slate-300' },
              { to: '/demand', label: 'Surging demand SKUs', val: (drift?.items || []).filter((d) => d.signal === 'move_closer').length, tone: 'text-emerald-400' },
              { to: '/replenishment', label: 'Low shelves to restock', val: kpis?.pending_replenishments ?? 0, tone: 'text-sky-300' },
            ].map((row) => (
              <Link
                key={row.label}
                to={row.to}
                className="flex items-center justify-between rounded-lg bg-[#080f1c] border border-slate-800 px-3 py-2 hover:border-slate-600 transition-colors"
              >
                <span className="text-slate-300">{row.label}</span>
                <strong className={`mono-num font-bold ${row.tone}`}>{row.val}</strong>
              </Link>
            ))}
          </div>
        </div>

        <div className="xl:col-span-3 glass-card rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200">Top Products</h2>
            <Link to="/products" className="text-[11px] font-semibold text-amber-400 hover:underline flex items-center gap-0.5">
              All <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="space-y-2.5 flex-1">
            {loadingOv ? (
              <div className="space-y-2.5">
                <div className="skeleton h-10 w-full" />
                <div className="skeleton h-10 w-full" />
                <div className="skeleton h-10 w-full" />
              </div>
            ) : (
              (overview?.top_products || []).slice(0, 3).map((p: any, i: number) => (
                <Link key={p.id} to={`/products/${p.id}`} className="flex items-center gap-2.5 group">
                  <span className="mono-num text-[11px] font-bold text-slate-500 w-4">{i + 1}</span>
                  <div className="w-8 h-8 rounded-lg bg-[#080f1c] border border-slate-800 flex items-center justify-center shrink-0 group-hover:border-amber-500/40">
                    <Package className="w-3.5 h-3.5 text-amber-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-semibold text-white truncate group-hover:text-amber-300">
                      {p.name}
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="mono-num text-[10px] text-slate-400 whitespace-nowrap">
                        {p.order_frequency} orders
                      </span>
                      <div className="flex-1 h-1 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${Math.max(8, p.share_pct)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>

        <div className="xl:col-span-3 glass-card rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200">Floor Map</h2>
            <Link to="/warehouse/layout" className="text-[11px] text-slate-400 hover:text-amber-400">
              Expand
            </Link>
          </div>
          <div className="flex-1 flex flex-col justify-center">
            <WarehouseMap2D
              locations={scene?.locations || []}
              selectedLocationId={selectedLocationId}
              onSelectLocation={handleSelectBinById}
            />
          </div>
        </div>

        <div className="xl:col-span-3 glass-card rounded-xl p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" /> Insights
            </h2>
          </div>
          <div className="space-y-2.5 flex-1">
            {(overview?.insights || []).map((ins: any, idx: number) => {
              const Icon =
                ins.severity === 'optimal'
                  ? CheckCircle2
                  : ins.severity === 'warning' || ins.severity === 'critical'
                  ? AlertTriangle
                  : Info;
              const cls =
                ins.severity === 'optimal'
                  ? 'text-emerald-400'
                  : ins.severity === 'critical'
                  ? 'text-rose-400'
                  : ins.severity === 'warning'
                  ? 'text-amber-400'
                  : 'text-sky-400';
              return (
                <div key={idx} className="flex items-start gap-2 text-[11.5px] leading-snug text-slate-300">
                  <Icon className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${cls}`} />
                  <span>{ins.text}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3 pt-2 border-t border-slate-800 flex items-center justify-between text-[11px]">
            <span className="mono-num text-slate-500">Queue: {kpis?.pending_relocations ?? 0}</span>
            <Link to="/execution" className="text-amber-400 font-semibold hover:underline">
              Execution →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
