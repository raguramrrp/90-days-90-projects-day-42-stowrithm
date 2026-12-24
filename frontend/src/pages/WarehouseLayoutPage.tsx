import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Layers } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { Warehouse3D, type SceneData, type SceneLocation } from '../components/Warehouse3D';
import { WarehouseMap2D } from '../components/WarehouseMap2D';

export const WarehouseLayoutPage: React.FC = () => {
  const { selectedWarehouseId, selectedLocationId, setSelectedLocationId, activeRoute } = useAppStore();
  const [highlightRecs, setHighlightRecs] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [zoneFilter, setZoneFilter] = useState('ALL');
  const [selected, setSelected] = useState<SceneLocation | null>(null);

  const { data: scene, isLoading } = useQuery({
    queryKey: ['warehouse-scene', selectedWarehouseId],
    queryFn: () => apiFetch<SceneData>(`/warehouse/scene?warehouse_id=${selectedWarehouseId}`),
  });

  const filteredLocs =
    scene?.locations.filter((l) => zoneFilter === 'ALL' || l.zone_code === zoneFilter) || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/warehouse" className="text-xs text-slate-400 hover:text-amber-400 flex items-center gap-1 mb-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Warehouse Overview
          </Link>
          <h1 className="text-xl font-extrabold text-white">Interactive 3D Warehouse Layout</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="h-9 px-3 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
          >
            <option value="ALL">All Zones</option>
            <option value="A">Zone A — Fast Pick</option>
            <option value="B">Zone B — Standard</option>
            <option value="C">Zone C — Bulk Reserve</option>
            <option value="D">Zone D — Cold & Regulated</option>
          </select>
          <label className="flex items-center gap-2 px-3 h-9 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 cursor-pointer">
            <input type="checkbox" checked={highlightRecs} onChange={(e) => setHighlightRecs(e.target.checked)} className="accent-amber-500" />
            Highlight Recommendations
          </label>
          <label className="flex items-center gap-2 px-3 h-9 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 cursor-pointer">
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} className="accent-amber-500" />
            Zone Callouts
          </label>
        </div>
      </div>

      {isLoading || !scene ? (
        <div className="h-[520px] glass-card rounded-2xl flex items-center justify-center text-slate-400">Loading 3D geometry...</div>
      ) : (
        <Warehouse3D
          scene={{ ...scene, locations: filteredLocs }}
          selectedLocationId={selectedLocationId}
          onSelectLocation={(loc) => {
            setSelectedLocationId(loc.id);
            setSelected(loc);
          }}
          highlightRecs={highlightRecs}
          showZoneLabels={showLabels}
          routeOverlay={activeRoute}
          className="h-[520px]"
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 glass-card rounded-2xl p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white mb-3">
            <Layers className="w-4 h-4 text-amber-400" /> Level 1 Floorplan Matrix
          </div>
          <WarehouseMap2D
            locations={scene?.locations || []}
            selectedLocationId={selectedLocationId}
            onSelectLocation={(id) => {
              setSelectedLocationId(id);
              setSelected(scene?.locations.find((l) => l.id === id) || null);
            }}
          />
        </div>
        <div className="glass-card rounded-2xl p-4">
          <h3 className="text-sm font-bold text-white mb-2">Selected Bin Specification</h3>
          {selected ? (
            <div className="space-y-2 text-xs">
              <div className="text-lg font-extrabold text-amber-400">{selected.location_code}</div>
              <div className="grid grid-cols-2 gap-2 text-slate-300">
                <div>Zone: <strong className="text-white">{selected.zone_code}</strong></div>
                <div>Level / Bin: <strong className="text-white">L{selected.level}-B{selected.bin}</strong></div>
                <div>Status: <strong className="text-white capitalize">{selected.status}</strong></div>
                <div>Pick Dist: <strong className="text-emerald-400">{selected.distance_to_pick_m} m</strong></div>
                <div>Dispatch Dist: <strong className="text-sky-400">{selected.distance_to_dispatch_m} m</strong></div>
                <div>Temp: <strong className="text-white">{selected.temperature_min}–{selected.temperature_max}°C</strong></div>
                <div>Weight Cap: <strong className="text-white">{selected.weight_capacity} kg</strong></div>
                <div>Hazmat: <strong className="text-white">{selected.hazmat_allowed ? 'Allowed' : 'No'}</strong></div>
              </div>
              <div className="pt-2 border-t border-slate-700/50">
                <div className="font-semibold text-slate-400 mb-1">Contents ({selected.items.length})</div>
                {selected.items.length === 0 ? (
                  <p className="text-slate-400">Empty available slot.</p>
                ) : (
                  selected.items.map((it) => (
                    <div key={it.sku} className="flex justify-between py-1">
                      <span className="text-white">{it.sku} — {it.name}</span>
                      <span className="text-amber-300 font-bold">{it.quantity_on_hand}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">Select any rack bin in the 3D view or 2D floorplan to inspect capacity, restrictions, and stored inventory.</p>
          )}
        </div>
      </div>
    </div>
  );
};
