import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye, Grid2x2, LayoutGrid, Maximize2, Pause, Play, Repeat, Video } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useAutomationWS } from '../hooks/useAutomationWS';
import { Warehouse3D, type SceneData } from '../components/Warehouse3D';
import { WAREHOUSE_CAMERAS } from '../components/warehouse3d/cameras';

export const CamerasPage: React.FC = () => {
  const { selectedWarehouseId, setSelectedLocationId } = useAppStore();
  const { state: autoState, setState } = useAutomationWS(true);
  const [layout, setLayout] = useState<'wall' | 'quad' | 'single'>('wall');
  const [selectedCamId, setSelectedCamId] = useState<string>('CAM-01');
  const [nightVision, setNightVision] = useState(false);
  const [patrol, setPatrol] = useState(false);

  // Auto-Patrol mode cycles fixed angled cameras every 8s for unattended wall monitors
  useEffect(() => {
    if (!patrol) return;
    setLayout('single');
    const id = window.setInterval(() => {
      setSelectedCamId((prev) => {
        const idx = WAREHOUSE_CAMERAS.findIndex((c) => c.id === prev);
        return WAREHOUSE_CAMERAS[(idx + 1) % WAREHOUSE_CAMERAS.length].id;
      });
    }, 8000);
    return () => clearInterval(id);
  }, [patrol]);

  const { data: scene, isLoading } = useQuery({
    queryKey: ['warehouse-scene', selectedWarehouseId],
    queryFn: () => apiFetch<SceneData>(`/warehouse/scene?warehouse_id=${selectedWarehouseId}`),
  });

  const toggleFleet = async () => {
    const action = autoState?.running ? 'pause' : 'start';
    const res = await apiFetch<any>('/automation/control', {
      method: 'POST',
      body: JSON.stringify({ action, speed: 3, warehouse_id: selectedWarehouseId }),
    });
    setState(res);
  };

  const handleSelectCam = (id: string | null) => {
    if (!id) {
      setLayout('wall');
      return;
    }
    setSelectedCamId(id);
    setLayout('single');
  };

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Video className="w-5 h-5 text-amber-400" /> Live Security Camera Wall
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            8 angled live feeds from physical cameras mounted across every zone, packing line, dock bay, and exterior truck yard.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="seg-group">
            <button
              type="button"
              onClick={() => setLayout('wall')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 ${
                layout === 'wall' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> All 8 Wall
            </button>
            <button
              type="button"
              onClick={() => setLayout('quad')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 ${
                layout === 'quad' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" /> Quad 2×2
            </button>
            <button
              type="button"
              onClick={() => setLayout('single')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 ${
                layout === 'single' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" /> Angled Focus
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPatrol((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
              patrol
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#0d1526] border-slate-700 text-slate-300 hover:text-white'
            }`}
            title="Auto-rotate angled focus camera every 8 seconds"
          >
            <Repeat className="w-3.5 h-3.5" /> {patrol ? 'Patrol ON (8s)' : 'Auto-Patrol'}
          </button>

          <button
            type="button"
            onClick={() => setNightVision((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
              nightVision
                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                : 'bg-[#0d1526] border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" /> IR Night
          </button>

          <button
            type="button"
            onClick={toggleFleet}
            className={`h-8 px-3 rounded-lg text-xs font-bold border flex items-center gap-1.5 ${
              autoState?.running
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-[#0d1526] border-emerald-500/40 text-emerald-300'
            }`}
          >
            {autoState?.running ? <><Pause className="w-3.5 h-3.5" /> Pause Fleet</> : <><Play className="w-3.5 h-3.5" /> Auto-Run</>}
          </button>
        </div>
      </div>

      {/* Live Single-Context Multi-Angle WebGL Camera Wall */}
      <div className="glass-card rounded-xl p-1.5 overflow-hidden">
        {isLoading || !scene ? (
          <div className="h-[520px] flex items-center justify-center text-sm text-slate-400">
            Initializing 8 live angled camera feeds...
          </div>
        ) : (
          <Warehouse3D
            scene={scene}
            selectedLocationId={null}
            onSelectLocation={(loc) => setSelectedLocationId(loc.id)}
            highlightRecs={false}
            showZoneLabels={false}
            hideToolbar
            cameraWallMode={layout === 'single' ? null : layout}
            selectedCamId={layout === 'single' ? selectedCamId : null}
            onSelectCamId={handleSelectCam}
            nightVision={nightVision}
            onToggleNightVision={() => setNightVision((v) => !v)}
            className="h-[500px] lg:h-[580px]"
          />
        )}
      </div>

      {/* Quick Camera Selector Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {WAREHOUSE_CAMERAS.map((cam) => {
          const active = layout === 'single' && selectedCamId === cam.id;
          return (
            <button
              key={cam.id}
              type="button"
              onClick={() => handleSelectCam(cam.id)}
              className={`rounded-lg p-2.5 border text-left transition-colors ${
                active
                  ? 'bg-amber-500/18 border-amber-400 text-amber-200'
                  : 'bg-[#0c1424] border-slate-800 hover:border-slate-600 text-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="mono-num text-[10.5px] font-bold text-white">{cam.id}</span>
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
              </div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">{cam.area}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
