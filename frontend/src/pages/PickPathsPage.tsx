import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Eye, Navigation, Route as RouteIcon } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

export const PickPathsPage: React.FC = () => {
  const navigate = useNavigate();
  const { setActiveRoute } = useAppStore();
  const [selectedLocs, setSelectedLocs] = useState<number[]>([]);
  const [startNode, setStartNode] = useState('PICK-01');
  const [endNode, setEndNode] = useState('PACK-01');
  const [algorithm, setAlgorithm] = useState('astar');
  const [vehicleType, setVehicleType] = useState('');
  const [result, setResult] = useState<any | null>(null);

  const { data: locations = [] } = useQuery({
    queryKey: ['locations-occupied'],
    queryFn: () => apiFetch<any[]>('/locations'),
  });

  const routeMut = useMutation({
    mutationFn: () =>
      apiFetch('/routes/pick-plan', {
        method: 'POST',
        body: JSON.stringify({
          start_node_code: startNode,
          end_node_code: endNode,
          location_ids: selectedLocs,
          algorithm,
          vehicle_type: vehicleType || null,
          use_congestion: true,
        }),
      }),
    onSuccess: (res) => {
      setResult(res);
      if (!res.unreachable && res.route_coords?.length) {
        setActiveRoute({
          coords: res.route_coords,
          stops: res.stops || [],
          label: `${algorithm.toUpperCase()} Pick Route`,
          distance_m: res.total_distance_m,
        });
      }
    },
  });

  const toggleLoc = (id: number) => {
    setSelectedLocs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const quickSelectBatch = () => {
    const occ = locations.filter((l) => l.status === 'occupied').slice(0, 6);
    setSelectedLocs(occ.map((l) => l.id));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <RouteIcon className="w-6 h-6 text-amber-400" /> Pick-Path Route Optimizer
          </h1>
          <p className="text-xs text-slate-400">
            Real aisle-graph routing (A* / Dijkstra) respecting one-way aisles, vehicle restrictions, congestion weights, and 2-opt multi-stop ordering.
          </p>
        </div>
        <button type="button" onClick={quickSelectBatch} className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600/50 text-xs text-slate-200 hover:border-amber-400/50">
          Select 6 Active Bins
        </button>
      </div>

      <div className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs">
        <div>
          <label className="text-slate-400 block mb-1">Start Station</label>
          <select value={startNode} onChange={(e) => setStartNode(e.target.value)} className="w-full h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="PICK-01">PICK-01</option>
            <option value="RECV-01">RECV-01</option>
            <option value="PACK-01">PACK-01</option>
          </select>
        </div>
        <div>
          <label className="text-slate-400 block mb-1">Destination</label>
          <select value={endNode} onChange={(e) => setEndNode(e.target.value)} className="w-full h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="PACK-01">PACK-01</option>
            <option value="DISP-01">DISP-01</option>
            <option value="DOCK-01">DOCK-01</option>
          </select>
        </div>
        <div>
          <label className="text-slate-400 block mb-1">Algorithm</label>
          <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value)} className="w-full h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="astar">A* Search</option>
            <option value="dijkstra">Dijkstra Shortest Path</option>
          </select>
        </div>
        <div>
          <label className="text-slate-400 block mb-1">Equipment Filter</label>
          <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} className="w-full h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-white">
            <option value="">Manual Picker</option>
            <option value="counterbalance_forklift">Counterbalance Forklift</option>
            <option value="reach_truck">Reach Truck</option>
            <option value="agv">AGV</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => routeMut.mutate()}
          disabled={selectedLocs.length === 0 || routeMut.isPending}
          className="amber-btn h-9 rounded-xl text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <Navigation className="w-3.5 h-3.5" /> Compute Route ({selectedLocs.length})
        </button>
      </div>

      {result && (
        <div className="glass-card rounded-2xl p-4 border border-sky-500/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">Route Comparison (Actual Warehouse Graph Distances)</h2>
            <button
              type="button"
              onClick={() => navigate('/warehouse/layout')}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 text-xs font-semibold text-sky-300 flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" /> View in 3D Warehouse
            </button>
          </div>
          {result.unreachable ? (
            <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/30 rounded-xl p-3">
              One or more selected destinations are unreachable with the current vehicle/aisle restrictions.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-900/75 rounded-xl p-3">
                <div className="text-slate-400">Sequential Order</div>
                <div className="text-2xl font-extrabold text-slate-200 tabular-nums">{result.comparison.sequential.distance_m} m</div>
              </div>
              <div className="bg-slate-900/75 rounded-xl p-3">
                <div className="text-slate-400">Nearest Neighbor</div>
                <div className="text-2xl font-extrabold text-amber-300 tabular-nums">{result.comparison.nearest_neighbor.distance_m} m</div>
              </div>
              <div className="bg-emerald-500/15 border border-emerald-500/30 rounded-xl p-3">
                <div className="text-emerald-300">2-Opt Optimized</div>
                <div className="text-2xl font-extrabold text-emerald-400 tabular-nums">
                  {result.comparison.optimized.distance_m} m
                  <span className="text-xs ml-2">(-{result.savings_vs_sequential_pct}%)</span>
                </div>
              </div>
            </div>
          )}
          <div className="text-[11px] text-slate-300">
            Sequence: <span className="font-mono text-sky-300">{result.route_node_codes?.join(' → ')}</span>
          </div>
        </div>
      )}

      <div className="glass-card rounded-2xl p-4">
        <h3 className="text-sm font-bold text-white mb-3">Select Picking Stop Locations</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2 max-h-80 overflow-y-auto pr-1">
          {locations.filter((l) => l.level <= 2).map((l) => {
            const checked = selectedLocs.includes(l.id);
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => toggleLoc(l.id)}
                className={`px-2.5 py-2 rounded-lg text-[11px] font-mono border text-left transition-colors ${
                  checked
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-slate-900/70 border-slate-700/60 text-slate-300 hover:border-amber-400/40'
                }`}
              >
                <div className="font-bold">{l.location_code}</div>
                <div className="text-[10px] text-slate-400">{l.distance_to_pick_m} m • {l.status}</div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
