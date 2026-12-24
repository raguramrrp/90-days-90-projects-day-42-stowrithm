import React from 'react';
import {
  Building2,
  Eye,
  Flame,
  GitBranch,
  Home,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Truck,
  Video,
} from 'lucide-react';

interface WarehouseToolbarProps {
  preset: string;
  showRoof: boolean;
  showMoveArrows: boolean;
  showHeatmap: boolean;
  autoRunning: boolean;
  showControls: boolean;
  showCameras?: boolean;
  onSelectPreset: (id: string) => void;
  onToggleRoof: () => void;
  onResetCamera: () => void;
  onToggleAutoRun: () => void;
  onToggleMoveArrows: () => void;
  onToggleHeatmap: () => void;
  onToggleControls: () => void;
  onToggleCameras?: () => void;
}

export const WarehouseToolbar: React.FC<WarehouseToolbarProps> = ({
  preset,
  showRoof,
  showMoveArrows,
  showHeatmap,
  autoRunning,
  showControls,
  showCameras = false,
  onSelectPreset,
  onToggleRoof,
  onResetCamera,
  onToggleAutoRun,
  onToggleMoveArrows,
  onToggleHeatmap,
  onToggleControls,
  onToggleCameras,
}) => {
  const views = [
    { id: 'overview', label: 'Exterior', icon: Building2 },
    { id: 'cutaway', label: 'Cutaway', icon: Eye },
    { id: 'inside', label: 'Inside', icon: Home },
    { id: 'dock', label: 'Dock', icon: Truck },
    { id: 'top', label: 'Top', icon: Layers },
  ];

  const btnBase = 'px-2 py-1 rounded-md text-[10.5px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap';
  const btnIdle = 'text-slate-300 hover:text-white hover:bg-slate-800/80';

  return (
    <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 z-10 max-w-[calc(100%-268px)]">
      {/* Group 1: Camera Views */}
      <div className="seg-group" role="group" aria-label="Camera views">
        {views.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelectPreset(id)}
            className={`${btnBase} ${preset === id ? 'bg-amber-500 text-slate-950 font-bold' : btnIdle}`}
          >
            <Icon className="w-3 h-3" /> {label}
          </button>
        ))}
        <button
          type="button"
          onClick={onResetCamera}
          className="px-1.5 py-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80"
          title="Reset camera (R)"
          aria-label="Reset camera"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* Group 2: Scene Overlays */}
      <div className="seg-group" role="group" aria-label="Overlays">
        <button
          type="button"
          onClick={onToggleRoof}
          className={`${btnBase} ${!showRoof ? 'bg-sky-500 text-slate-950 font-bold' : btnIdle}`}
        >
          {showRoof ? 'Roof' : 'Roof Off'}
        </button>
        <button
          type="button"
          onClick={onToggleMoveArrows}
          className={`${btnBase} ${showMoveArrows ? 'bg-emerald-500 text-slate-950 font-bold' : btnIdle}`}
        >
          <GitBranch className="w-3 h-3" /> Moves
        </button>
        <button
          type="button"
          onClick={onToggleHeatmap}
          className={`${btnBase} ${showHeatmap ? 'bg-rose-500 text-white font-bold' : btnIdle}`}
        >
          <Flame className="w-3 h-3" /> Traffic
        </button>
      </div>

      {/* Group 3: Operations */}
      <div className="seg-group" role="group" aria-label="Fleet and facility operations">
        <button
          type="button"
          onClick={onToggleAutoRun}
          className={`${btnBase} ${autoRunning ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-emerald-300 hover:bg-emerald-500/15'}`}
          title="Play/Pause autonomous fleet (Space)"
        >
          {autoRunning ? <><Pause className="w-3 h-3" /> Pause</> : <><Play className="w-3 h-3" /> Auto-Run</>}
        </button>
        <button
          type="button"
          onClick={onToggleControls}
          className={`${btnBase} ${showControls ? 'bg-amber-500 text-slate-950 font-bold' : 'text-amber-300 hover:bg-amber-500/15'}`}
          title="Facility controls (lights, belt, doors, HVAC, chargers)"
        >
          <SlidersHorizontal className="w-3 h-3" /> Controls
        </button>
        {onToggleCameras && (
          <button
            type="button"
            onClick={onToggleCameras}
            className={`${btnBase} ${showCameras ? 'bg-sky-500 text-slate-950 font-bold' : 'text-sky-300 hover:bg-sky-500/15'}`}
            title="Live CCTV angled camera feeds"
          >
            <Video className="w-3 h-3" /> Cameras
          </button>
        )}
      </div>
    </div>
  );
};
