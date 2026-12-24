import React from 'react';
import { DoorOpen, Fan, Lightbulb, Lock, SlidersHorizontal, Unlock, X, Zap } from 'lucide-react';
import type { EnergyTelemetry, FacilitySystems } from '../../hooks/useAutomationWS';

interface FacilityControlsDrawerProps {
  systems: FacilitySystems;
  energy?: EnergyTelemetry;
  onUpdate: (patch: Partial<FacilitySystems>) => void;
  onClose: () => void;
}

export const FacilityControlsDrawer: React.FC<FacilityControlsDrawerProps> = ({
  systems,
  energy,
  onUpdate,
  onClose,
}) => {
  return (
    <div className="absolute bottom-11 left-3 z-20 w-[298px] max-w-[calc(100%-24px)] rounded-xl bg-[#090f1c]/95 backdrop-blur-md border border-slate-700 p-3.5 shadow-2xl space-y-2.5 text-[11px]">
      <div className="flex items-center justify-between">
        <div className="font-bold text-white flex items-center gap-1.5 text-[12px]">
          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" /> Facility Controls
        </div>
        <div className="flex items-center gap-2">
          {energy && (
            <span className="mono-num text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              {energy.power_kw} kW
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 rounded text-slate-400 hover:text-white"
            aria-label="Close controls"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* High-Bay Lights */}
      <div className="space-y-1.5 bg-[#0d1526] border border-slate-800 rounded-lg p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-200 font-semibold flex items-center gap-1.5">
            <Lightbulb className={`w-3.5 h-3.5 ${systems.lights_on && systems.lights_mode !== 'lights_out' ? 'text-amber-400' : 'text-slate-500'}`} />
            High-Bay Lights
          </span>
          <button
            type="button"
            onClick={() => onUpdate({ lights_on: !systems.lights_on })}
            className={`px-2 py-0.5 rounded mono-num text-[9.5px] font-bold ${systems.lights_on ? 'bg-amber-500 text-slate-950' : 'bg-slate-700 text-slate-300'}`}
          >
            {systems.lights_on ? 'ON' : 'OFF'}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {([
            { id: 'normal', label: 'Normal' },
            { id: 'dim', label: 'Dim' },
            { id: 'lights_out', label: 'Dark (L)' },
          ] as const).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onUpdate({ lights_on: m.id !== 'lights_out', lights_mode: m.id })}
              className={`py-1 rounded text-[10px] font-semibold border transition-colors ${
                systems.lights_mode === m.id
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-[#090f1c] border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={20}
            max={130}
            step={5}
            value={systems.lights_brightness}
            onChange={(e) => onUpdate({ lights_brightness: Math.min(100, Number(e.target.value)), lights_on: true, lights_mode: 'normal' })}
            className="w-full accent-amber-400 h-1"
            aria-label="Lighting brightness"
          />
          <span className="mono-num text-[9.5px] text-slate-400 w-8 text-right">{systems.lights_brightness}%</span>
        </div>
      </div>

      {/* Conveyor Belt & Laser Gate */}
      <div className="space-y-1.5 bg-[#0d1526] border border-slate-800 rounded-lg p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-200 font-semibold">Conveyor Belt</span>
          <button
            type="button"
            onClick={() => onUpdate({ conveyor_on: !systems.conveyor_on })}
            className={`px-2 py-0.5 rounded mono-num text-[9.5px] font-bold ${systems.conveyor_on ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500/25 text-rose-300'}`}
          >
            {systems.conveyor_on ? 'RUN' : 'STOP'}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400 shrink-0">Speed</span>
          <input
            type="range"
            min={0.3}
            max={2.5}
            step={0.1}
            value={systems.conveyor_speed}
            onChange={(e) => onUpdate({ conveyor_speed: Number(e.target.value) })}
            className="w-full accent-emerald-400 h-1"
            aria-label="Conveyor speed"
          />
          <span className="mono-num text-[10px] text-emerald-300 w-8 text-right">{systems.conveyor_speed.toFixed(1)}×</span>
        </div>
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[10px] text-slate-400">Laser Scan Gate</span>
          <button
            type="button"
            onClick={() => onUpdate({ scanner_gate_on: !systems.scanner_gate_on })}
            className={`px-2 py-0.5 rounded mono-num text-[9.5px] font-bold ${systems.scanner_gate_on ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}
          >
            {systems.scanner_gate_on ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {/* Dock Doors + Safety Trailer Lock + HVAC + Charging */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onUpdate({ dock_01_open: !systems.dock_01_open })}
          className={`rounded-lg p-2 border text-left transition-colors ${systems.dock_01_open ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200' : 'bg-[#0d1526] border-slate-800 text-slate-400'}`}
        >
          <div className="flex items-center justify-between">
            <DoorOpen className="w-3.5 h-3.5" />
            <span className="mono-num text-[9.5px] font-bold">{systems.dock_01_open ? 'OPEN' : 'SHUT'}</span>
          </div>
          <div className="text-[10px] font-semibold mt-0.5">Dock Door 01</div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ dock_02_open: !systems.dock_02_open })}
          className={`rounded-lg p-2 border text-left transition-colors ${systems.dock_02_open ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200' : 'bg-[#0d1526] border-slate-800 text-slate-400'}`}
        >
          <div className="flex items-center justify-between">
            <DoorOpen className="w-3.5 h-3.5" />
            <span className="mono-num text-[9.5px] font-bold">{systems.dock_02_open ? 'OPEN' : 'SHUT'}</span>
          </div>
          <div className="text-[10px] font-semibold mt-0.5">Dock Door 02</div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ dock_02_trailer_locked: !systems.dock_02_trailer_locked })}
          className={`col-span-2 rounded-lg px-2.5 py-1.5 border flex items-center justify-between text-[10px] font-semibold transition-colors ${
            systems.dock_02_trailer_locked
              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
          title="Safety interlock required before opening Dock Door 02"
        >
          <span className="flex items-center gap-1.5">
            {systems.dock_02_trailer_locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            Dock 02 Trailer Lock (Interlock)
          </span>
          <span className="mono-num text-[9.5px] font-bold">{systems.dock_02_trailer_locked ? 'LOCKED' : 'OPEN'}</span>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ hvac_on: !systems.hvac_on })}
          className={`rounded-lg p-2 border text-left transition-colors ${systems.hvac_on ? 'bg-sky-500/12 border-sky-500/35 text-sky-200' : 'bg-[#0d1526] border-slate-800 text-slate-400'}`}
        >
          <div className="flex items-center justify-between">
            <Fan className="w-3.5 h-3.5" />
            <span className="mono-num text-[9.5px] font-bold">{systems.hvac_on ? 'ON' : 'OFF'}</span>
          </div>
          <div className="text-[10px] font-semibold mt-0.5">HVAC / Chiller</div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ charging_enabled: !systems.charging_enabled })}
          className={`rounded-lg p-2 border text-left transition-colors ${systems.charging_enabled ? 'bg-amber-500/12 border-amber-500/35 text-amber-200' : 'bg-[#0d1526] border-slate-800 text-slate-400'}`}
        >
          <div className="flex items-center justify-between">
            <Zap className="w-3.5 h-3.5" />
            <span className="mono-num text-[9.5px] font-bold">{systems.charging_enabled ? 'LIVE' : 'OFF'}</span>
          </div>
          <div className="text-[10px] font-semibold mt-0.5">Charging Pads</div>
        </button>
      </div>

      {energy && (
        <div className="pt-1 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-400">
          <span>Energy Savings</span>
          <span className="mono-num text-emerald-400 font-semibold">
            {energy.savings_pct}% vs baseline • {energy.kwh_saved.toFixed(2)} kWh saved
          </span>
        </div>
      )}
    </div>
  );
};
