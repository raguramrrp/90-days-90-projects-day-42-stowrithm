import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertOctagon,
  AlertTriangle,
  Battery,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  FileText,
  History,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Unlock,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useAutomationWS } from '../hooks/useAutomationWS';
import { useToast } from '../components/ToastProvider';

export const AutomationPage: React.FC = () => {
  const { selectedWarehouseId } = useAppStore();
  const toast = useToast();
  const { state, connected, setState } = useAutomationWS(true);
  const [vdaCode, setVdaCode] = useState<string | null>(null);
  const [vdaJson, setVdaJson] = useState<any | null>(null);
  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [handover, setHandover] = useState<any | null>(null);
  const [showSimTools, setShowSimTools] = useState(false);

  const { data: replayData } = useQuery({
    queryKey: ['automation-replay'],
    queryFn: () => apiFetch<{ frames: any[] }>('/automation/replay'),
    refetchInterval: state?.running ? 2500 : false,
    staleTime: 2000,
    placeholderData: (prev) => prev,
  });

  const ctrlMut = useMutation({
    mutationFn: (body: { action: string; speed?: number }) =>
      apiFetch('/automation/control', {
        method: 'POST',
        body: JSON.stringify({ ...body, warehouse_id: selectedWarehouseId }),
      }),
    onSuccess: (res) => setState(res),
  });

  const waveMut = useMutation({
    mutationFn: () =>
      apiFetch(`/automation/auto-wave?batch_size=5&warehouse_id=${selectedWarehouseId}`, { method: 'POST' }),
  });

  const faultMut = useMutation({
    mutationFn: (kind: string) =>
      apiFetch('/automation/inject-exception', {
        method: 'POST',
        body: JSON.stringify({ kind }),
      }),
  });

  const resolveMut = useMutation({
    mutationFn: (excId: string) => apiFetch(`/automation/exceptions/${excId}/resolve`, { method: 'POST' }),
  });

  const sysMut = useMutation({
    mutationFn: (patch: Record<string, any>) =>
      apiFetch<any>('/automation/systems', { method: 'POST', body: JSON.stringify(patch) }),
    onSuccess: (res) => setState(res),
    onError: (err: any) => {
      toast.push('Action blocked', { kind: 'warning', detail: err?.message || 'Interlock or permission refused' });
    },
  });

  const robotMut = useMutation({
    mutationFn: ({ code, action }: { code: string; action: string }) =>
      apiFetch(`/automation/robot/${code}`, { method: 'POST', body: JSON.stringify({ action }) }),
    onSuccess: (_, vars) => {
      toast.push(`${vars.code}: ${vars.action}`, { kind: 'info' });
    },
    onError: (err: any) => {
      toast.push('Robot command failed', { kind: 'error', detail: err?.message });
    },
  });

  const openHandover = async () => {
    const data = await apiFetch(`/automation/handover?warehouse_id=${selectedWarehouseId}`);
    setHandover(data);
  };

  const downloadHandover = () => {
    if (!handover) return;
    const blob = new Blob([JSON.stringify(handover, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shift-handover-wh${selectedWarehouseId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openVda = async (code: string) => {
    setVdaCode(code);
    const json = await apiFetch(`/automation/vda5050/${code}`);
    setVdaJson(json);
  };

  const frames = replayData?.frames || [];
  const activeFrame = replayIdx !== null && frames[replayIdx] ? frames[replayIdx] : null;
  const displayRobots = activeFrame ? activeFrame.robots : state?.robots || [];

  const stateBadge = (s: string) => {
    if (s === 'estop' || s === 'fault') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    if (s === 'charging' || s === 'moving_to_charge') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    if (s.startsWith('moving')) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    if (s === 'picking' || s === 'unloading') return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    return 'bg-slate-800 text-slate-300 border-slate-700';
  };

  return (
    <div className="space-y-4">
      {/* Header + Live Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Cpu className="w-6 h-6 text-amber-400" /> Autonomous Control Center
          </h1>
          <p className="text-xs text-slate-300 mt-0.5">
            Multi-robot dispatch, collision-free aisle reservation, auto-charging, environmental monitoring, and VDA 5050 protocol stream.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${connected ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' : 'bg-slate-800 text-slate-400 border-slate-700'}`}>
            {connected ? 'WebSocket Connected' : 'Connecting...'}
          </span>
          {!state?.estop ? (
            <>
              <button
                type="button"
                onClick={() => ctrlMut.mutate({ action: state?.running ? 'pause' : 'start' })}
                className="amber-btn px-4 h-9 rounded-xl text-xs flex items-center gap-1.5"
              >
                {state?.running ? <><Pause className="w-3.5 h-3.5" /> Pause</> : <><Play className="w-3.5 h-3.5" /> Start Auto-Run</>}
              </button>
              <select
                value={state?.speed || 1}
                onChange={(e) => ctrlMut.mutate({ action: 'speed', speed: Number(e.target.value) })}
                aria-label="Simulation speed"
                className="h-9 px-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
              >
                <option value={1}>1× Speed</option>
                <option value={3}>3× Speed</option>
                <option value={6}>6× Speed</option>
                <option value={10}>10× Speed</option>
              </select>
              <button
                type="button"
                onClick={() => waveMut.mutate()}
                className="px-3.5 h-9 rounded-xl bg-sky-500/20 border border-sky-400/40 text-xs font-semibold text-sky-200 flex items-center gap-1.5 hover:bg-sky-500/30"
              >
                <Waves className="w-3.5 h-3.5" /> Dispatch Wave
              </button>
              <button
                type="button"
                onClick={() => ctrlMut.mutate({ action: 'estop' })}
                className="px-3.5 h-9 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                <AlertOctagon className="w-3.5 h-3.5" /> E-STOP
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => ctrlMut.mutate({ action: 'release_estop' })}
              className="px-4 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> Release E-STOP
            </button>
          )}
          <button
            type="button"
            onClick={openHandover}
            className="px-3 h-9 rounded-lg bg-[#0d1526] border border-slate-700 text-xs font-semibold text-slate-200 hover:border-slate-500 flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5 text-amber-400" /> Handover
          </button>
          <button
            type="button"
            onClick={() => {
              setReplayIdx(null);
              ctrlMut.mutate({ action: 'reset' });
            }}
            className="p-2 h-9 w-9 rounded-lg bg-[#0d1526] border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center"
            title="Reset engine"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { l: 'Active Robots', v: `${(state?.robots || []).filter((r) => r.state !== 'idle' && r.state !== 'estop').length}/${state?.robots?.length || 0}`, c: 'text-emerald-400' },
          { l: 'Queued Jobs', v: state?.pending_jobs ?? 0, c: 'text-amber-300' },
          { l: 'Auto-Completed', v: state?.completed_orders ?? 0, c: 'text-sky-300' },
          { l: 'Zone D Temp', v: `${state?.zone_d_temp_c ?? 4.6}°C`, c: (state?.zone_d_temp_c || 0) > 8 ? 'text-rose-400' : 'text-emerald-400' },
          { l: 'Open Faults', v: state?.open_exceptions ?? 0, c: (state?.open_exceptions || 0) > 0 ? 'text-rose-400' : 'text-white' },
        ].map((k) => (
          <div key={k.l} className="glass-card rounded-xl p-3.5">
            <div className="text-[11px] text-slate-400">{k.l}</div>
            <div className={`text-xl font-extrabold tabular-nums mt-0.5 ${k.c}`}>{k.v}</div>
          </div>
        ))}
      </div>

      {/* Live Fleet Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {displayRobots.map((r: any) => (
          <div key={r.vehicle_code} className="glass-card rounded-2xl p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono text-sm font-extrabold text-amber-300">{r.vehicle_code}</div>
                <div className="text-[11px] text-slate-400">{r.model_name || r.vehicle_type?.replace('_', ' ')}</div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase ${stateBadge(r.state)}`}>
                {r.state.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Battery className={`w-3.5 h-3.5 ${r.battery_pct < 25 ? 'text-rose-400' : 'text-emerald-400'}`} />
              <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${r.battery_pct < 25 ? 'bg-rose-500' : r.battery_pct < 50 ? 'bg-amber-400' : 'bg-emerald-500'}`}
                  style={{ width: `${Math.min(100, Math.round(r.battery_pct))}%` }}
                />
              </div>
              <span className="mono-num text-white font-semibold w-10 text-right">{Math.round(r.battery_pct)}%</span>
            </div>
            {typeof r.health_pct === 'number' && (
              <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                <span>Health / Wear</span>
                <span className={`mono-num font-semibold ${r.maintenance_due ? 'text-amber-400' : 'text-emerald-400'}`}>
                  {r.health_pct.toFixed(1)}%{r.maintenance_due ? ' • Service Soon' : ''}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between text-[11px] text-slate-300 pt-1 border-t border-slate-800 gap-2">
              <span className="truncate">
                {r.carrying_sku ? `Load: ${r.carrying_sku}` : r.current_node_code ? `At ${r.current_node_code}` : 'Standby'}
              </span>
              {!activeFrame && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => robotMut.mutate({ code: r.vehicle_code, action: r.state === 'fault' ? 'resume' : 'pause' })}
                    className="text-amber-300 hover:underline font-semibold"
                  >
                    {r.state === 'fault' ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={() => robotMut.mutate({ code: r.vehicle_code, action: 'charge' })}
                    className="text-emerald-400 hover:underline font-semibold"
                  >
                    Charge
                  </button>
                  <button
                    type="button"
                    onClick={() => robotMut.mutate({ code: r.vehicle_code, action: 'service' })}
                    className="text-slate-300 hover:text-amber-300 font-semibold"
                    title="Reset maintenance wear counters"
                  >
                    Service
                  </button>
                  <button
                    type="button"
                    onClick={() => openVda(r.vehicle_code)}
                    className="text-sky-400 hover:underline flex items-center gap-1 font-semibold"
                  >
                    <Code2 className="w-3 h-3" /> VDA
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Facility Systems Control Panel (Lights, Conveyor, Docks, HVAC, Chargers) */}
      {state?.systems && (
        <div className="glass-card rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <button
            type="button"
            onClick={() => sysMut.mutate({ lights_mode: state.systems!.lights_mode === 'lights_out' ? 'normal' : 'lights_out', lights_on: true })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.lights_mode === 'lights_out' ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200' : 'bg-amber-500/15 border-amber-400/40 text-amber-200'}`}
          >
            <div className="text-[10px] opacity-75">High-Bay Lights</div>
            <div>{!state.systems.lights_on ? 'OFF' : state.systems.lights_mode === 'lights_out' ? 'Lights-Out' : 'Full Bright'}</div>
          </button>
          <button
            type="button"
            onClick={() => sysMut.mutate({ conveyor_on: !state.systems!.conveyor_on })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.conveyor_on ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200' : 'bg-slate-900 border-slate-700 text-slate-400'}`}
          >
            <div className="text-[10px] opacity-75">Conveyor Belt</div>
            <div>{state.systems.conveyor_on ? `Running (${state.systems.conveyor_speed}×)` : 'Stopped'}</div>
          </button>
          <button
            type="button"
            onClick={() => sysMut.mutate({ scanner_gate_on: !state.systems!.scanner_gate_on })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.scanner_gate_on ? 'bg-sky-500/15 border-sky-400/40 text-sky-200' : 'bg-slate-900 border-slate-700 text-slate-400'}`}
          >
            <div className="text-[10px] opacity-75">Laser Scan Gate</div>
            <div>{state.systems.scanner_gate_on ? 'Active' : 'Disabled'}</div>
          </button>
          <button
            type="button"
            onClick={() => sysMut.mutate({ dock_01_open: !state.systems!.dock_01_open })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.dock_01_open ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200' : 'bg-rose-500/15 border-rose-400/35 text-rose-200'}`}
          >
            <div className="text-[10px] opacity-75">Dock Door 01</div>
            <div>{state.systems.dock_01_open ? 'Open' : 'Closed'}</div>
          </button>
          <button
            type="button"
            onClick={() => sysMut.mutate({ dock_02_open: !state.systems!.dock_02_open })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.dock_02_open ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200' : 'bg-rose-500/15 border-rose-400/35 text-rose-200'}`}
          >
            <div className="text-[10px] opacity-75">Dock Door 02</div>
            <div>{state.systems.dock_02_open ? 'Open' : 'Closed'}</div>
          </button>
          <button
            type="button"
            onClick={() => sysMut.mutate({ hvac_on: !state.systems!.hvac_on })}
            className={`px-3 py-2.5 rounded-xl border font-bold text-left ${state.systems.hvac_on ? 'bg-sky-500/15 border-sky-400/40 text-sky-200' : 'bg-slate-900 border-slate-700 text-slate-400'}`}
          >
            <div className="text-[10px] opacity-75">HVAC / Chiller</div>
            <div>{state.systems.hvac_on ? `${state.systems.cold_setpoint_c}°C Auto` : 'OFF'}</div>
          </button>
        </div>
      )}

      {/* Energy & Safety Interlocks Row */}
      {state?.systems && (
        <div className="glass-card rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 text-xs items-center">
          {/* Auto-Charge Threshold */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300 font-semibold">Auto-Charge Threshold</span>
              <span className="mono-num text-amber-300 font-bold">{state.systems.auto_charge_threshold_pct ?? 25}%</span>
            </div>
            <input
              type="range"
              min={15}
              max={45}
              step={5}
              value={state.systems.auto_charge_threshold_pct ?? 25}
              onChange={(e) => sysMut.mutate({ auto_charge_threshold_pct: Number(e.target.value) })}
              className="w-full accent-amber-400 h-1.5"
              aria-label="Auto-charge battery threshold"
            />
          </div>

          {/* Traffic Policy Mode */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-300 font-semibold">Fleet Traffic Mode</div>
            <div className="grid grid-cols-3 gap-1">
              {(['strict', 'standard', 'express'] as const).map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => sysMut.mutate({ traffic_mode: tm })}
                  className={`py-1 rounded text-[10px] font-bold uppercase border ${
                    (state.systems!.traffic_mode || 'standard') === tm
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                      : 'bg-[#080f1c] border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {tm}
                </button>
              ))}
            </div>
          </div>

          {/* Zone-by-Zone Lighting Matrix */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-300 font-semibold">Per-Zone Lighting</div>
            <div className="grid grid-cols-4 gap-1">
              {(['A', 'B', 'C', 'D'] as const).map((zc) => {
                const on = state.systems!.zone_lights?.[zc] ?? true;
                return (
                  <button
                    key={zc}
                    type="button"
                    onClick={() =>
                      sysMut.mutate({
                        zone_lights: { ...(state.systems!.zone_lights || { A: true, B: true, C: true, D: true }), [zc]: !on },
                      })
                    }
                    className={`py-1 rounded mono-num text-[10px] font-bold border ${
                      on ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-[#080f1c] border-slate-800 text-slate-500'
                    }`}
                  >
                    Z{zc} {on ? 'ON' : 'OFF'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Auto-Wave Scheduler & Fire Containment */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => sysMut.mutate({ auto_wave_enabled: !(state.systems!.auto_wave_enabled ?? true) })}
              className={`flex-1 h-9 rounded-lg border text-[10.5px] font-bold ${
                (state.systems.auto_wave_enabled ?? true)
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                  : 'bg-[#080f1c] border-slate-700 text-slate-400'
              }`}
            >
              Auto-Wave: {(state.systems.auto_wave_enabled ?? true) ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => sysMut.mutate({ fire_containment: !state.systems!.fire_containment })}
              className={`flex-1 h-9 rounded-lg border text-[10.5px] font-bold ${
                state.systems.fire_containment
                  ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                  : 'bg-rose-500/10 border-rose-500/35 text-rose-300 hover:bg-rose-500/20'
              }`}
            >
              {state.systems.fire_containment ? 'Clear Fire Lock' : 'Fire Contain'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {/* Live Energy & Sustainability Telemetry */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" /> Facility Energy Load
            </h2>
            <span className="mono-num text-xs font-bold text-emerald-400">
              {state?.energy ? `${state.energy.power_kw} kW / ${state.energy.baseline_kw} kW` : '—'}
            </span>
          </div>
          {state?.energy ? (
            <>
              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Lights', v: state.energy.lights_kw, cls: 'text-amber-300' },
                  { label: 'HVAC', v: state.energy.hvac_kw, cls: 'text-sky-300' },
                  { label: 'Belt', v: state.energy.conveyor_kw, cls: 'text-emerald-300' },
                  { label: 'Chargers', v: state.energy.charging_kw, cls: 'text-slate-200' },
                ].map((c) => (
                  <div key={c.label} className="rounded-lg bg-[#080f1c] border border-slate-800 py-2 px-1">
                    <div className="text-[9.5px] text-slate-500 uppercase">{c.label}</div>
                    <div className={`mono-num text-xs font-bold mt-0.5 ${c.cls}`}>{c.v} kW</div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
                <span>Savings vs full-lit baseline</span>
                <span className="mono-num text-emerald-400 font-semibold">
                  {state.energy.savings_pct}% • {state.energy.kwh_saved.toFixed(2)} kWh saved
                </span>
              </div>
            </>
          ) : (
            <div className="skeleton h-16 w-full" />
          )}
        </div>

        {/* Safety Interlocks Engine */}
        <div className="glass-card rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[12.5px] font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Safety Interlocks
            </h2>
            {state?.systems && (
              <button
                type="button"
                onClick={() => sysMut.mutate({ dock_02_trailer_locked: !state.systems!.dock_02_trailer_locked })}
                className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold border flex items-center gap-1 ${
                  state.systems.dock_02_trailer_locked
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                }`}
              >
                {state.systems.dock_02_trailer_locked ? <><Lock className="w-3 h-3" /> Dock 02 Locked</> : <><Unlock className="w-3 h-3" /> Lock Dock 02 Trailer</>}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(state?.interlocks || []).map((il) => (
              <div
                key={il.id}
                className={`rounded-lg px-2.5 py-2 border text-[11px] ${
                  il.ok ? 'bg-[#080f1c] border-slate-800' : 'bg-rose-500/10 border-rose-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold text-white">
                  <span className="truncate">{il.label}</span>
                  <span className={`mono-num text-[9.5px] font-bold ${il.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {il.ok ? 'OK' : 'TRIP'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{il.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Shift Replay Scrubber (always mounted to prevent layout jump / flicker) */}
      <div className="glass-card rounded-xl p-4 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-white flex items-center gap-1.5">
            <History className="w-4 h-4 text-sky-400" /> Shift Replay Scrubber
          </span>
          <span className="mono-num text-slate-400">
            {activeFrame
              ? `Viewing Tick #${activeFrame.tick} (${activeFrame.completed_orders} orders done)`
              : `Live (Tick #${state?.tick ?? 0})`}
            {replayIdx !== null && (
              <button
                type="button"
                onClick={() => setReplayIdx(null)}
                className="ml-3 text-amber-400 font-semibold hover:underline font-sans"
              >
                Return to Live
              </button>
            )}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(1, frames.length - 1)}
          disabled={frames.length < 2}
          value={frames.length < 2 ? 0 : Math.min(frames.length - 1, replayIdx ?? frames.length - 1)}
          onChange={(e) => setReplayIdx(Number(e.target.value))}
          className="w-full accent-sky-400 disabled:opacity-40"
          aria-label="Shift replay timeline"
        />
      </div>

      {/* Bottom Grid: Cold-Chain Sensors + Fault Injector & Event Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Zone D Sensors */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Thermometer className="w-4 h-4 text-sky-400" /> Zone D Cold-Chain Monitor
            </h2>
            <span className={`mono-num text-xs font-bold ${((state?.zone_d_temp_c || 0) > 8) ? 'text-rose-400' : 'text-emerald-400'}`}>
              {(state?.zone_d_temp_c ?? 4.6).toFixed(2)}°C / {(state?.zone_d_humidity ?? 48).toFixed(1)}% RH
            </span>
          </div>
          <div className="h-[190px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={state?.sensors || []} margin={{ top: 14, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis
                  dataKey="tick"
                  tick={{ fill: '#64748b', fontSize: 10 }}
                  allowDecimals={false}
                  minTickGap={22}
                />
                <YAxis domain={[0, 14]} tick={{ fill: '#94a3b8', fontSize: 10 }} tickFormatter={(v) => `${v}°`} />
                <Tooltip
                  isAnimationActive={false}
                  contentStyle={{ backgroundColor: '#0b1322', borderColor: '#334155', borderRadius: 10, fontSize: 12 }}
                />
                <ReferenceLine
                  y={8}
                  stroke="#ef4444"
                  strokeDasharray="4 4"
                  label={{ value: '8°C Max', position: 'insideTopRight', fill: '#f87171', fontSize: 10, dy: -4 }}
                />
                <Line
                  type="monotone"
                  dataKey="temp_c"
                  name="Temp (°C)"
                  stroke="#38bdf8"
                  strokeWidth={2.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Fault Injector + Recovery Queue */}
        <div className="glass-card rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-400" /> Fault Recovery Queue
            </h2>
            <button
              type="button"
              onClick={() => setShowSimTools((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-[10.5px] font-semibold border border-slate-700 bg-[#080f1c] text-slate-300 hover:text-amber-300"
            >
              {showSimTools ? 'Hide Simulation Tools' : 'Simulation Tools'}
            </button>
          </div>
          {showSimTools && (
            <div className="flex flex-wrap gap-1.5 text-[10.5px] p-2 rounded-lg bg-[#080f1c] border border-slate-800">
              <button type="button" onClick={() => faultMut.mutate('blocked_aisle')} className="px-2 py-1 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25">Block Aisle</button>
              <button type="button" onClick={() => faultMut.mutate('temp_spike')} className="px-2 py-1 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25">Temp Spike</button>
              <button type="button" onClick={() => faultMut.mutate('weight_mismatch')} className="px-2 py-1 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25">Weight Error</button>
              <button type="button" onClick={() => faultMut.mutate('heartbeat_timeout')} className="px-2 py-1 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30 hover:bg-violet-500/25">Drop Signal</button>
            </div>
          )}
          <div className="space-y-2 max-h-[190px] overflow-y-auto">
            {(state?.exceptions || []).length === 0 ? (
              <div className="text-xs text-slate-400 py-8 text-center">No active faults — all aisles clear.</div>
            ) : (
              (state?.exceptions || []).map((exc) => (
                <div key={exc.id} className={`rounded-xl p-2.5 text-xs flex items-start justify-between gap-2 border ${exc.status === 'resolved' ? 'bg-slate-900/50 border-slate-800 opacity-60' : 'bg-rose-500/10 border-rose-500/30'}`}>
                  <div>
                    <div className="font-bold text-white flex items-center gap-1.5">
                      <AlertTriangle className={`w-3.5 h-3.5 ${exc.status === 'resolved' ? 'text-slate-500' : 'text-rose-400'}`} />
                      {exc.title}
                    </div>
                    <div className="text-[11px] text-slate-300 mt-0.5">{exc.auto_action}</div>
                  </div>
                  {exc.status === 'open' && (
                    <button
                      type="button"
                      onClick={() => resolveMut.mutate(exc.id)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-semibold shrink-0 hover:bg-emerald-500/30"
                    >
                      Auto-Recover
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Immutable Audit / Digital Passport Event Stream */}
      <div className="glass-card rounded-2xl p-4 space-y-2">
        <h2 className="text-sm font-bold text-white">Event Timeline & Traceability Log</h2>
        <div className="max-h-56 overflow-y-auto space-y-1 text-xs font-mono">
          {(state?.events || []).map((ev) => (
            <div key={ev.id} className="flex items-start gap-2.5 bg-slate-900/65 px-3 py-1.5 rounded-lg">
              <span className="text-slate-500 shrink-0">T{ev.tick}</span>
              <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0 ${
                ev.severity === 'critical' ? 'bg-rose-500/20 text-rose-300' : ev.severity === 'warning' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/20 text-sky-300'
              }`}>{ev.kind}</span>
              <span className="text-slate-200 font-sans">{ev.message}</span>
            </div>
          ))}
        </div>
      </div>

      {/* VDA 5050 Protocol JSON Inspector Modal */}
      {vdaCode && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setVdaCode(null)}>
          <div className="glass-card rounded-2xl max-w-xl w-full p-5 border border-sky-500/40 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Code2 className="w-4 h-4 text-sky-400" /> VDA 5050 v2.0 State Payload — {vdaCode}
              </h3>
              <button type="button" onClick={() => setVdaCode(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <pre className="bg-slate-950 rounded-xl p-3 text-[11px] text-emerald-300 overflow-auto max-h-96 border border-slate-800">
              {vdaJson ? JSON.stringify(vdaJson, null, 2) : 'Loading...'}
            </pre>
          </div>
        </div>
      )}

      {/* Shift Handover Report Modal */}
      {handover && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setHandover(null)}>
          <div className="glass-card rounded-2xl max-w-lg w-full p-5 border border-amber-500/40 space-y-3.5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" /> Shift Handover Summary
              </h3>
              <button type="button" onClick={() => setHandover(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {[
                { l: 'Orders Done', v: handover.completed_orders },
                { l: 'Queued Jobs', v: handover.pending_jobs },
                { l: 'Avg Battery', v: `${handover.avg_battery_pct}%` },
                { l: 'Zone D Temp', v: `${handover.zone_d_temp_c}°C` },
                { l: 'Open Faults', v: handover.open_exceptions },
                { l: 'Energy Draw', v: `${handover.energy?.power_kw} kW` },
              ].map((m) => (
                <div key={m.l} className="rounded-lg bg-[#080f1c] border border-slate-800 p-2.5">
                  <div className="text-[10px] text-slate-500 uppercase">{m.l}</div>
                  <div className="mono-num text-sm font-bold text-white mt-0.5">{m.v}</div>
                </div>
              ))}
            </div>
            <div className="text-[11px] text-slate-300 bg-[#080f1c] border border-slate-800 rounded-lg p-2.5">
              <div><strong>Maintenance Due:</strong> {handover.maintenance_due?.length ? handover.maintenance_due.join(', ') : 'None'}</div>
              <div className="mt-1"><strong>Energy Saved:</strong> <span className="mono-num text-emerald-400">{handover.energy?.kwh_saved?.toFixed(2)} kWh</span> ({handover.energy?.savings_pct}% vs baseline)</div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setHandover(null)} className="px-3 h-9 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white">
                Close
              </button>
              <button type="button" onClick={downloadHandover} className="amber-btn px-3.5 h-9 rounded-lg text-xs flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> Export JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
