import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, ClipboardPlus, Flame, Scale, ShieldCheck, Sparkles, X } from 'lucide-react';
import { Bar, BarChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

export const OptimizationPage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { selectedWarehouseId } = useAppStore();
  const [strategy, setStrategy] = useState('balanced');
  const [budget, setBudget] = useState(18);
  const [runName, setRunName] = useState('');
  const [selectedRec, setSelectedRec] = useState<any | null>(null);
  const [filterType, setFilterType] = useState('relocate');
  const [scenarios, setScenarios] = useState<any[] | null>(null);
  const [planMsg, setPlanMsg] = useState('');
  const [showTech, setShowTech] = useState(false);
  const [showSurge, setShowSurge] = useState(false);
  const [surgeResult, setSurgeResult] = useState<any | null>(null);
  const [surgeMults, setSurgeMults] = useState({ Electronics: 1.35, Hydration: 1.2, 'Cold Chain': 1.4, 'Bags & Gear': 1.15 });

  const surgeMut = useMutation({
    mutationFn: () =>
      apiFetch('/optimization/surge-simulate', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_id: selectedWarehouseId,
          multipliers: surgeMults,
          relocation_budget: budget,
        }),
      }),
    onSuccess: (res) => setSurgeResult(res),
  });

  const { data: runs = [] } = useQuery({
    queryKey: ['optimization-runs', selectedWarehouseId],
    queryFn: () => apiFetch<any[]>(`/optimization/runs?warehouse_id=${selectedWarehouseId}`),
  });

  const activeRunId = id ? Number(id) : runs[0]?.id;

  const { data: runDetail, isLoading } = useQuery({
    queryKey: ['optimization-run', activeRunId],
    queryFn: () => apiFetch(`/optimization/runs/${activeRunId}`),
    enabled: Boolean(activeRunId),
  });

  const runMut = useMutation({
    mutationFn: () =>
      apiFetch('/optimization/run', {
        method: 'POST',
        body: JSON.stringify({
          warehouse_id: selectedWarehouseId,
          strategy,
          relocation_budget: budget,
          name: runName || undefined,
          persist: true,
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['optimization-runs'] });
      qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
      qc.invalidateQueries({ queryKey: ['warehouse-scene'] });
      navigate(`/optimization/${res.id}`);
    },
  });

  const compareMut = useMutation({
    mutationFn: () => apiFetch(`/optimization/compare?warehouse_id=${selectedWarehouseId}&relocation_budget=${budget}`, { method: 'POST' }),
    onSuccess: (res) => setScenarios(res.scenarios),
  });

  const createPlanMut = useMutation({
    mutationFn: () =>
      apiFetch('/execution/plans', {
        method: 'POST',
        body: JSON.stringify({
          optimization_run_id: activeRunId,
          name: `Plan from ${runDetail?.name || `Run #${activeRunId}`}`,
          comments: 'Created from recommended shelf moves.',
        }),
      }),
    onSuccess: (res) => {
      setPlanMsg(`Execution plan #${res.id} created.`);
      qc.invalidateQueries({ queryKey: ['execution-plans'] });
      navigate(`/execution/${res.id}`);
    },
    onError: (e: any) => setPlanMsg(e.message),
  });

  const filteredRecs = (runDetail?.recommendations || []).filter(
    (r: any) => filterType === 'all' || r.recommendation_type === filterType
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-amber-400" /> Smart Shelf Placement
          </h1>
          <p className="text-xs text-slate-300">
            Recommends the best open shelf for each product so staff walk less — while keeping cold, fragile, and heavy stock safe.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSurge((v) => !v)}
            className="px-3.5 h-9 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 flex items-center gap-1.5"
          >
            <Flame className="w-3.5 h-3.5" /> Demand Surge Simulator
          </button>
          <button
            type="button"
            onClick={() => compareMut.mutate()}
            disabled={compareMut.isPending}
            className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600/50 text-xs font-semibold text-slate-200 hover:border-sky-400/50 flex items-center gap-1.5"
          >
            <Scale className="w-3.5 h-3.5 text-sky-400" />
            {compareMut.isPending ? 'Comparing...' : 'What-If Compare'}
          </button>
          <button
            type="button"
            onClick={() => createPlanMut.mutate()}
            disabled={!activeRunId || createPlanMut.isPending}
            className="px-3.5 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30 flex items-center gap-1.5"
          >
            <ClipboardPlus className="w-3.5 h-3.5" /> Create Execution Plan
          </button>
        </div>
      </div>

      {planMsg && <div className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/30 text-xs text-amber-200">{planMsg}</div>}

      {/* Solver controls */}
      <div className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label className="text-[11px] text-slate-400 block mb-1">Run Name (optional)</label>
          <input
            value={runName}
            onChange={(e) => setRunName(e.target.value)}
            placeholder="Peak Season Re-Slot"
            className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          />
        </div>
        <div className="md:col-span-3">
          <label className="text-[11px] text-slate-400 block mb-1">Objective Strategy</label>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value)} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
            <option value="balanced">Balanced (Demand + Distance)</option>
            <option value="demand_priority">Demand Frequency Priority</option>
            <option value="distance_priority">Travel Distance Priority</option>
            <option value="minimal_disruption">Minimal Disruption</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label className="text-[11px] text-slate-400 block mb-1">Max Relocation Budget: <strong className="text-amber-300">{budget}</strong></label>
          <input type="range" min={4} max={36} value={budget} onChange={(e) => setBudget(Number(e.target.value))} className="w-full accent-amber-500" />
        </div>
        <div className="md:col-span-3">
          <button
            type="button"
            onClick={() => runMut.mutate()}
            disabled={runMut.isPending}
            className="amber-btn w-full h-9 rounded-xl text-xs flex items-center justify-center gap-1.5"
          >
            {runMut.isPending ? 'Solving...' : 'Execute Optimization'} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* What-If Comparison Panel */}
      {scenarios && (
        <div className="glass-card rounded-2xl p-4 border border-sky-500/30">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-white">Strategy Comparison</h2>
            <button type="button" onClick={() => setScenarios(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-center">
            <div className="h-[190px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={scenarios}>
                  <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 10, fontSize: 12 }} cursor={{ fill: 'rgba(148,163,184,0.08)' }} />
                  <Legend />
                  <Bar dataKey="expected_reduction_pct" name="Est. Reduction %" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="relocations_recommended" name="Moves" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2 text-xs">
              {scenarios.map((s) => (
                <div key={s.strategy} className="flex items-center justify-between bg-slate-900/75 rounded-xl px-3 py-2">
                  <span className="font-semibold text-white">{s.label}</span>
                  <span className="text-emerald-400 font-bold tabular-nums">
                    {s.expected_reduction_pct > 0 ? '+' : ''}{Number(s.expected_reduction_pct).toFixed(1)}% est.
                  </span>
                  <span className="text-amber-300 tabular-nums">{s.relocations_recommended} moves</span>
                  <span className="text-slate-400 tabular-nums">{s.total_distance_after_m} m/wk</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showSurge && (
        <div className="glass-card rounded-2xl p-4 border border-rose-500/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-rose-400" /> Festival / Peak Demand Surge Simulator
              </h2>
              <p className="text-[11px] text-slate-400">Test how your shelves handle order spikes before peak season hits.</p>
            </div>
            <button type="button" onClick={() => surgeMut.mutate()} disabled={surgeMut.isPending} className="amber-btn px-4 h-8 rounded-lg text-xs">
              {surgeMut.isPending ? 'Simulating...' : 'Simulate Spike'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {Object.entries(surgeMults).map(([cat, mult]) => (
              <div key={cat} className="bg-slate-900/75 rounded-xl p-2.5">
                <div className="flex justify-between mb-1">
                  <span className="text-slate-200 font-semibold">{cat}</span>
                  <span className="text-amber-300 font-bold">+{Math.round((mult - 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={2.2}
                  step={0.05}
                  value={mult}
                  onChange={(e) => setSurgeMults({ ...surgeMults, [cat]: Number(e.target.value) })}
                  className="w-full accent-rose-500"
                />
              </div>
            ))}
          </div>
          {surgeResult && (
            <div className="space-y-2 pt-2 border-t border-slate-800 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div className="bg-slate-900 rounded-lg p-2"><span className="text-slate-400 block text-[10px]">Normal Walking</span><strong className="text-white">{(surgeResult.baseline_after_m / 1000).toFixed(2)} km/wk</strong></div>
                <div className="bg-slate-900 rounded-lg p-2"><span className="text-slate-400 block text-[10px]">Surge Walking</span><strong className="text-amber-300">{(surgeResult.surge_after_m / 1000).toFixed(2)} km/wk</strong></div>
                <div className="bg-slate-900 rounded-lg p-2"><span className="text-slate-400 block text-[10px]">Moves Needed</span><strong className="text-emerald-400">{surgeResult.extra_moves_needed} shelves</strong></div>
                <div className="bg-slate-900 rounded-lg p-2"><span className="text-slate-400 block text-[10px]">Stockout Risks</span><strong className="text-rose-400">{surgeResult.stockout_risks.length} products</strong></div>
              </div>
              {surgeResult.stockout_risks.length > 0 && (
                <div className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/25 rounded-lg p-2.5">
                  <strong>Reorder before surge:</strong>{' '}
                  {surgeResult.stockout_risks.map((s: any) => `${s.product_name} (short ${s.shortfall} pcs)`).join(' • ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Active run summary KPIs */}
      {runDetail && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { l: 'Products Checked', v: runDetail.products_evaluated, c: 'text-white' },
              { l: 'Recommended Moves', v: runDetail.relocations_recommended, c: 'text-amber-400' },
              { l: 'Less Walking (Est.)', v: `${runDetail.expected_reduction_pct}%`, c: 'text-emerald-400' },
              { l: 'Weekly Walking', v: `${(runDetail.total_distance_before_m / 1000).toFixed(1)} → ${(runDetail.total_distance_after_m / 1000).toFixed(1)} km`, c: 'text-sky-300' },
            ].map((k) => (
              <div key={k.l} className="glass-card rounded-xl px-3.5 py-3">
                <div className="text-[10.5px] text-slate-400">{k.l}</div>
                <div className={`text-lg font-extrabold tabular-nums mt-0.5 ${k.c}`}>{k.v}</div>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowTech((v) => !v)}
            className="text-[11.5px] text-slate-400 hover:text-amber-300 flex items-center gap-1 font-semibold"
          >
            {showTech ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            How this was calculated (technical solver details)
          </button>
          {showTech && (
            <div className="glass-card rounded-xl p-3.5 text-[11.5px] text-slate-300 grid grid-cols-2 md:grid-cols-4 gap-3 border border-slate-700/50">
              <div><span className="text-slate-400 block">Solver</span><strong className="text-white">{runDetail.solver_name}</strong></div>
              <div><span className="text-slate-400 block">Locations Evaluated</span><strong className="text-white">{runDetail.locations_evaluated}</strong></div>
              <div><span className="text-slate-400 block">Hard Constraints Blocked</span><strong className="text-violet-300">{runDetail.constraints_prevented}</strong></div>
              <div><span className="text-slate-400 block">Unassigned SKUs</span><strong className="text-emerald-400">{runDetail.unassigned_count}</strong></div>
            </div>
          )}
        </div>
      )}

      {/* Run selector + Recommendation filter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {runs.slice(0, 5).map((r) => (
            <Link
              key={r.id}
              to={`/optimization/${r.id}`}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                r.id === activeRunId ? 'bg-amber-500/20 border border-amber-400/50 text-amber-300' : 'bg-slate-900 border border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              #{r.id} {r.name}
            </Link>
          ))}
        </div>
        <select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="h-8 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white">
          <option value="relocate">Relocations Only</option>
          <option value="retain">Retained Slots</option>
          <option value="unassigned">Unassigned</option>
          <option value="all">All SKUs</option>
        </select>
      </div>

      {/* Recommendation Table */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Class</th>
                <th className="px-4 py-3">Current → Recommended</th>
                <th className="px-4 py-3 text-right">Pick Δ</th>
                <th className="px-4 py-3 text-right">Score</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {isLoading ? (
                <tr><td colSpan={8} className="p-6 text-center text-slate-400">Loading optimization plan...</td></tr>
              ) : (
                filteredRecs.map((rec: any) => (
                  <tr key={rec.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">{rec.sku}</td>
                    <td className="px-4 py-2.5 text-white font-medium">{rec.product_name}</td>
                    <td className="px-4 py-2.5 font-bold text-emerald-300">{rec.demand_class}</td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                      <span className="text-slate-400">{rec.current_location_code || '—'}</span>
                      <span className="mx-1.5 text-amber-400">→</span>
                      <span className="text-emerald-400 font-semibold">{rec.recommended_location_code || 'Unassigned'}</span>
                    </td>
                    <td className={`px-4 py-2.5 text-right tabular-nums font-bold ${rec.estimated_distance_change_m < 0 ? 'text-emerald-400' : 'text-slate-300'}`}>
                      {rec.estimated_distance_change_m > 0 ? `+${rec.estimated_distance_change_m}` : rec.estimated_distance_change_m} m
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-amber-300 font-bold">{rec.placement_score}</td>
                    <td className="px-4 py-2.5 text-slate-300 max-w-xs truncate">{rec.reason}</td>
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setSelectedRec(rec)}
                        className="text-sky-400 hover:underline font-semibold"
                      >
                        Explain
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explainability Modal */}
      {selectedRec && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setSelectedRec(null)}>
          <div className="glass-card rounded-2xl max-w-xl w-full p-5 border border-amber-500/35 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[11px] font-bold text-amber-400">PLACEMENT EXPLANATION</div>
                <h3 className="text-lg font-extrabold text-white">{selectedRec.sku} — {selectedRec.product_name}</h3>
              </div>
              <button type="button" onClick={() => setSelectedRec(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
            </div>
            <div className="text-xs text-slate-200 flex items-start gap-2 bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-3">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{selectedRec.reason}</span>
            </div>
            {selectedRec.score_breakdown && Object.keys(selectedRec.score_breakdown).length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-400 mb-2">Normalized Score Breakdown (0–100)</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  {Object.entries(selectedRec.score_breakdown).map(([k, v]: [string, any]) => (
                    <div key={k} className="bg-slate-900 rounded-lg p-2">
                      <div className="text-[10px] text-slate-400 capitalize">{k.replace(/_/g, ' ')}</div>
                      <div className="text-sm font-bold text-white tabular-nums">{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {selectedRec.competing_candidates?.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-400 mb-1.5">Top Competing Feasible Slots</div>
                <div className="space-y-1 text-xs">
                  {selectedRec.competing_candidates.map((c: any) => (
                    <div key={c.location_code} className={`flex justify-between px-3 py-1.5 rounded-lg ${c.is_selected ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-200' : 'bg-slate-900 text-slate-300'}`}>
                      <span className="font-mono">{c.location_code} (L{c.level}) {c.is_selected ? '• SELECTED' : ''}</span>
                      <span className="tabular-nums">{c.distance_to_pick_m} m • Score {c.score}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {selectedRec.rejected_constraints?.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-rose-300 flex items-center gap-1 mb-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> Example Hard-Constraint Rejections
                </div>
                <div className="space-y-1 text-[11px] text-slate-300">
                  {selectedRec.rejected_constraints.slice(0, 3).map((rc: any) => (
                    <div key={rc.location_code} className="bg-rose-500/10 border border-rose-500/20 rounded-lg px-2.5 py-1.5">
                      <span className="font-mono text-rose-300">{rc.location_code}:</span> {rc.reasons.join('; ')}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
