import React from 'react';
import { MapPin } from 'lucide-react';

interface BinItem {
  id: number;
  location_code: string;
  zone_code: string;
  rack_code: string;
  level: number;
  bin: number;
  status: string;
  is_pick_face: boolean;
  is_recommended_target?: boolean;
}

interface Props {
  locations: BinItem[];
  onSelectLocation?: (id: number) => void;
  selectedLocationId?: number | null;
}

const getCellColor = (loc: BinItem) => {
  if (loc.is_recommended_target) return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]';
  if (loc.status === 'full' || loc.status === 'restricted' || loc.status === 'maintenance') return 'bg-rose-500/90';
  if (loc.status === 'near_capacity' || loc.status === 'reserved') return 'bg-amber-400/90';
  if (loc.status === 'occupied' && loc.is_pick_face) return 'bg-emerald-500/85';
  if (loc.status === 'occupied') return 'bg-sky-500/75';
  return 'bg-slate-700/70';
};

export const WarehouseMap2D: React.FC<Props> = ({ locations, onSelectLocation, selectedLocationId }) => {
  // Show Level 1 floorplan dynamically grouped by actual facility zones
  const zones = Array.from(new Set(locations.map((l) => l.zone_code))).sort();
  const floorBins = locations.filter((l) => l.level === 1);

  return (
    <div className="relative rounded-xl bg-[#0a1220] border border-slate-700/40 p-3">
      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 mb-2.5">
        <div className="flex items-center gap-2.5 whitespace-nowrap">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400" /> Optimal
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-400" /> Rebalance
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-500" /> Critical
          </span>
        </div>
        <span className="font-mono text-slate-500 whitespace-nowrap">L1 Map</span>
      </div>

      <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${Math.max(1, zones.length)}, minmax(0, 1fr))` }}>
        {zones.map((zc) => {
          const zBins = floorBins.filter((b) => b.zone_code === zc);
          const racks = Array.from(new Set(zBins.map((b) => b.rack_code))).sort();
          return (
            <div key={zc} className="space-y-1">
              <div className="text-[10px] font-semibold text-slate-400 text-center tracking-wider">ZONE {zc}</div>
              <div className="grid grid-cols-3 gap-1">
                {racks.map((rk) => (
                  <div key={rk} className="flex flex-col gap-1">
                    {zBins
                      .filter((b) => b.rack_code === rk)
                      .sort((a, b) => a.bin - b.bin)
                      .map((bin) => (
                        <button
                          key={bin.id}
                          type="button"
                          onClick={() => onSelectLocation?.(bin.id)}
                          title={`${bin.location_code} (${bin.status})`}
                          className={`h-4 rounded-[3px] transition-transform hover:scale-110 ${getCellColor(bin)} ${
                            selectedLocationId === bin.id ? 'ring-2 ring-white scale-110' : ''
                          }`}
                        />
                      ))}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Subtle dispatch pin marker like reference image */}
      <div className="mt-2 pt-2 border-t border-slate-700/40 flex items-center justify-between text-[10px] text-slate-400">
        <span>Receiving</span>
        <span className="flex items-center gap-1 text-sky-400 font-semibold">
          <MapPin className="w-3 h-3" /> Packing & Dispatch
        </span>
        <span>Dock</span>
      </div>
    </div>
  );
};
