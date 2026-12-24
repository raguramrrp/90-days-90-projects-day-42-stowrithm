import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  BatteryCharging,
  CheckCircle2,
  Flame,
  Hash,
  Lock,
  Plus,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserX,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useToast } from '../components/ToastProvider';

export const SecurityCenterPage: React.FC = () => {
  const qc = useQueryClient();
  const toast = useToast();
  const [scanPlate, setScanPlate] = useState('TN 72 CA 0514');
  const [scanDock, setScanDock] = useState('DOCK-01');
  const [scanSeal, setScanSeal] = useState('');
  const [newPlate, setNewPlate] = useState('');
  const [newCarrier, setNewCarrier] = useState('');
  const [newDock, setNewDock] = useState('DOCK-02');
  const [aprAction, setAprAction] = useState('clear_intrusion');
  const [aprReason, setAprReason] = useState('');
  const [aprZone, setAprZone] = useState('B');
  const [integrity, setIntegrity] = useState<any | null>(null);
  const [showSimTests, setShowSimTests] = useState(false);

  const { data: sec } = useQuery({
    queryKey: ['security-status'],
    queryFn: () => apiFetch<any>('/security/status'),
    refetchInterval: 3000,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['security-status'] });

  const scanMut = useMutation({
    mutationFn: () =>
      apiFetch<any>('/security/anpr/scan', {
        method: 'POST',
        body: JSON.stringify({ plate: scanPlate, dock_code: scanDock, seal_id: scanSeal }),
      }),
    onSuccess: (res) => {
      refresh();
      toast.push(`ANPR ${res.plate}: ${res.allowed ? 'AUTHORIZED' : 'DENIED'}`, {
        kind: res.allowed ? 'success' : 'error',
        detail: res.reason,
      });
    },
    onError: (e: any) => toast.push('Scan failed', { kind: 'error', detail: e?.message }),
  });

  const regMut = useMutation({
    mutationFn: () =>
      apiFetch<any>('/security/anpr/plates', {
        method: 'POST',
        body: JSON.stringify({ plate: newPlate, carrier: newCarrier, dock_code: newDock, purpose: 'inbound' }),
      }),
    onSuccess: (res) => {
      refresh();
      setNewPlate('');
      setNewCarrier('');
      toast.push(`Registered ${res.plate}`, { kind: 'success', detail: `Seal: ${res.seal_id}` });
    },
    onError: (e: any) => toast.push('Register blocked', { kind: 'warning', detail: e?.message }),
  });

  const revokeMut = useMutation({
    mutationFn: (plate: string) => apiFetch(`/security/anpr/plates/${encodeURIComponent(plate)}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast.push('Plate revoked', { kind: 'info' });
    },
  });

  const armMut = useMutation({
    mutationFn: (armed: boolean) => apiFetch(`/security/human-presence/arm?armed=${armed}`, { method: 'POST' }),
    onSuccess: () => refresh(),
    onError: (e: any) => toast.push('Action blocked', { kind: 'warning', detail: e?.message }),
  });

  const intrusionMut = useMutation({
    mutationFn: (clear: boolean) =>
      clear
        ? apiFetch('/security/intrusion/clear', { method: 'POST' })
        : apiFetch('/security/intrusion', { method: 'POST', body: JSON.stringify({ zone: 'B' }) }),
    onSuccess: (_, clear) => {
      refresh();
      toast.push(clear ? 'Intrusion cleared' : 'INTRUSION LOCKDOWN ACTIVE', {
        kind: clear ? 'success' : 'error',
        detail: clear ? 'Perimeter verified clear' : 'Fleet halted • 100% floodlights ON • Docks sealed',
      });
    },
    onError: (e: any) => toast.push('Action blocked', { kind: 'warning', detail: e?.message }),
  });

  const thermalMut = useMutation({
    mutationFn: (clear: boolean) =>
      clear ? apiFetch('/security/thermal/clear', { method: 'POST' }) : apiFetch('/security/thermal?pad=BAY-02', { method: 'POST' }),
    onSuccess: (_, clear) => {
      refresh();
      toast.push(clear ? 'Thermal alert cleared' : 'THERMAL RUNAWAY ALERT', {
        kind: clear ? 'success' : 'error',
        detail: clear ? 'Chargers re-energized' : 'Charger power cut • Fleet halted',
      });
    },
    onError: (e: any) => toast.push('Action blocked', { kind: 'warning', detail: e?.message }),
  });

  const failoverMut = useMutation({
    mutationFn: (active: boolean) =>
      apiFetch('/security/edge-failover', { method: 'POST', body: JSON.stringify({ active }) }),
    onSuccess: (_, active) => {
      refresh();
      toast.push(active ? 'Edge UPS Failover Active' : 'Grid Link Restored', {
        kind: active ? 'warning' : 'success',
        detail: active ? 'Robots recalling to charging bays' : 'Normal dispatch resumed',
      });
    },
  });

  const lotoMut = useMutation({
    mutationFn: ({ zc, locked }: { zc: string; locked: boolean }) =>
      apiFetch(`/security/loto/${zc}`, {
        method: 'POST',
        body: JSON.stringify({ locked, reason: 'Maintenance Lockout/Tagout' }),
      }),
    onSuccess: (_, vars) => {
      refresh();
      toast.push(`Zone ${vars.zc} LOTO ${vars.locked ? 'Engaged' : 'Released'}`, {
        kind: vars.locked ? 'warning' : 'success',
      });
    },
    onError: (e: any) => toast.push('LOTO blocked', { kind: 'warning', detail: e?.message }),
  });

  const aprCreateMut = useMutation({
    mutationFn: () =>
      apiFetch('/security/approvals', {
        method: 'POST',
        body: JSON.stringify({ action: aprAction, reason: aprReason, zone: aprAction === 'unlock_loto' ? aprZone : null }),
      }),
    onSuccess: () => {
      refresh();
      setAprReason('');
      toast.push('Dual-approval request filed', { kind: 'info' });
    },
  });

  const aprDecideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiFetch(`/security/approvals/${id}/decide?decision=${decision}`, { method: 'POST' }),
    onSuccess: (_, vars) => {
      refresh();
      toast.push(`Request ${vars.id}: ${vars.decision}d`, { kind: vars.decision === 'approve' ? 'success' : 'info' });
    },
    onError: (e: any) => toast.push('Approval denied', { kind: 'warning', detail: e?.message }),
  });

  const verifyChain = async () => {
    const res = await apiFetch<any>('/security/audit-integrity');
    setIntegrity(res);
    toast.push('Audit chain verified', {
      kind: res.valid ? 'success' : 'error',
      detail: `${res.total_records} immutable records hashed (${res.algorithm})`,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-400" /> Zero-Human Security & Resilience Center
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            ANPR gate verification, human-presence lockdown, thermal charging protection, LOTO zones, dual-approval overrides, and SHA-256 audit integrity.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void verifyChain()}
          className="h-9 px-3.5 rounded-lg bg-[#0d1526] border border-emerald-500/40 text-xs font-bold text-emerald-300 hover:bg-emerald-500/15 flex items-center gap-1.5"
        >
          <Hash className="w-3.5 h-3.5" /> Verify Audit Chain
        </button>
      </div>

      {/* Security KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            l: 'Perimeter Guard',
            v: sec?.intrusion_active ? 'LOCKDOWN' : sec?.human_presence_armed ? 'ARMED' : 'DISARMED',
            cls: sec?.intrusion_active ? 'text-rose-400' : sec?.human_presence_armed ? 'text-emerald-400' : 'text-amber-300',
          },
          {
            l: 'Battery Thermal',
            v: sec?.thermal_alert_active ? 'ALERT' : 'NOMINAL',
            cls: sec?.thermal_alert_active ? 'text-rose-400' : 'text-emerald-400',
          },
          {
            l: 'Authorized Plates',
            v: `${(sec?.anpr_plates || []).length}`,
            cls: 'text-white',
          },
          {
            l: 'Audit Integrity',
            v: integrity ? `${integrity.valid ? 'VALID' : 'TAMPER'} (${integrity.total_records})` : 'UNCHECKED',
            cls: integrity?.valid ? 'text-emerald-400' : 'text-slate-300',
          },
        ].map((k) => (
          <div key={k.l} className="glass-card rounded-xl p-3.5">
            <div className="text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">{k.l}</div>
            <div className={`mono-num text-lg font-bold mt-0.5 ${k.cls}`}>{k.v}</div>
          </div>
        ))}
      </div>

      {/* Integrity Proof Banner */}
      {integrity && (
        <div className="glass-card rounded-xl p-3 border border-emerald-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 text-emerald-300 font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            {integrity.algorithm} chain intact across {integrity.total_records} immutable records
          </div>
          <div className="mono-num text-slate-400 truncate max-w-md" title={integrity.head_hash}>
            HEAD: {integrity.head_hash}
          </div>
        </div>
      )}

      {/* ANPR Gate Scanner & Whitelist */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 glass-card rounded-xl p-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <ScanLine className="w-4 h-4 text-amber-400" /> ANPR Gate Verification & Carrier Whitelist
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              value={scanPlate}
              onChange={(e) => setScanPlate(e.target.value)}
              placeholder="Plate (e.g. TN 72 CA 0514)"
              className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#080f1c] border border-slate-700 mono-num text-xs text-white uppercase"
            />
            <select
              value={scanDock}
              onChange={(e) => setScanDock(e.target.value)}
              className="h-9 px-2.5 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white"
            >
              <option value="DOCK-01">DOCK-01</option>
              <option value="DOCK-02">DOCK-02</option>
            </select>
            <button
              type="button"
              onClick={() => scanMut.mutate()}
              className="amber-btn h-9 rounded-lg text-xs"
            >
              Scan Plate
            </button>
          </div>
          <input
            value={scanSeal}
            onChange={(e) => setScanSeal(e.target.value)}
            placeholder="Optional Seal ID check (leave blank to verify plate only)..."
            className="w-full h-8 px-3 rounded-lg bg-[#080f1c] border border-slate-800 mono-num text-[11px] text-slate-200"
          />

          <div className="divide-y divide-slate-800 text-xs max-h-40 overflow-y-auto">
            {(sec?.anpr_plates || []).map((p: any) => (
              <div key={p.plate} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="mono-num font-bold text-amber-300">{p.plate}</span>
                  <span className="text-slate-400 ml-2">{p.carrier} • {p.dock_code} • Seal {p.seal_id}</span>
                </div>
                <button
                  type="button"
                  onClick={() => revokeMut.mutate(p.plate)}
                  className="text-slate-500 hover:text-rose-400"
                  title="Revoke plate"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              value={newPlate}
              onChange={(e) => setNewPlate(e.target.value)}
              placeholder="New plate..."
              className="h-8 px-2.5 rounded-lg bg-[#080f1c] border border-slate-800 mono-num text-xs text-white uppercase"
            />
            <input
              value={newCarrier}
              onChange={(e) => setNewCarrier(e.target.value)}
              placeholder="Carrier name..."
              className="h-8 px-2.5 rounded-lg bg-[#080f1c] border border-slate-800 text-xs text-white"
            />
            <select
              value={newDock}
              onChange={(e) => setNewDock(e.target.value)}
              className="h-8 px-2 rounded-lg bg-[#080f1c] border border-slate-800 text-xs text-white"
            >
              <option value="DOCK-01">DOCK-01</option>
              <option value="DOCK-02">DOCK-02</option>
            </select>
            <button
              type="button"
              disabled={!newPlate.trim() || !newCarrier.trim()}
              onClick={() => regMut.mutate()}
              className="h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center justify-center gap-1 disabled:opacity-40"
            >
              <Plus className="w-3 h-3" /> Whitelist
            </button>
          </div>
        </div>

        {/* Zero-Human Intrusion, Thermal & UPS Failover */}
        <div className="xl:col-span-5 glass-card rounded-xl p-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-rose-400" /> Lockdown & Resilience Controls
          </h2>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => armMut.mutate(!sec?.human_presence_armed)}
              className={`w-full px-3 py-2.5 rounded-lg border flex items-center justify-between text-xs font-bold ${
                sec?.human_presence_armed
                  ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-200'
                  : 'bg-[#080f1c] border-slate-700 text-slate-400'
              }`}
            >
              <span className="flex items-center gap-2"><UserX className="w-4 h-4" /> Zero-Human Presence Sensors</span>
              <span className="mono-num">{sec?.human_presence_armed ? 'ARMED' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSimTests((v) => !v)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-700 bg-[#080f1c] text-[10.5px] font-semibold text-slate-400 hover:text-amber-300"
            >
              {showSimTests ? 'Hide Simulation Tests' : 'Show Simulation Tests'}
            </button>

            {(showSimTests || sec?.intrusion_active || sec?.thermal_alert_active || sec?.edge_failover_active) && (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => intrusionMut.mutate(Boolean(sec?.intrusion_active))}
                  className={`w-full px-3 py-2.5 rounded-lg border flex items-center justify-between text-xs font-bold ${
                    sec?.intrusion_active
                      ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                      : 'bg-rose-500/10 border-rose-500/35 text-rose-300 hover:bg-rose-500/20'
                  }`}
                >
                  <span className="flex items-center gap-2"><AlertOctagon className="w-4 h-4" /> {sec?.intrusion_active ? 'Clear Intrusion Lockdown' : 'Trigger Intrusion (Zone B)'}</span>
                  <span className="mono-num">{sec?.intrusion_active ? 'ACTIVE' : 'SIM'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => thermalMut.mutate(Boolean(sec?.thermal_alert_active))}
                  className={`w-full px-3 py-2.5 rounded-lg border flex items-center justify-between text-xs font-bold ${
                    sec?.thermal_alert_active
                      ? 'bg-amber-600 border-amber-400 text-white animate-pulse'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <span className="flex items-center gap-2"><Flame className="w-4 h-4" /> {sec?.thermal_alert_active ? 'Clear Thermal Runaway' : 'Thermal Protection Check'}</span>
                  <span className="mono-num">{sec?.thermal_alert_active ? 'TRIPPED' : 'SIM'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => failoverMut.mutate(!sec?.edge_failover_active)}
                  className={`w-full px-3 py-2.5 rounded-lg border flex items-center justify-between text-xs font-bold ${
                    sec?.edge_failover_active
                      ? 'bg-sky-600 border-sky-400 text-white'
                      : 'bg-sky-500/10 border-sky-500/35 text-sky-200 hover:bg-sky-500/20'
                  }`}
                >
                  <span className="flex items-center gap-2"><WifiOff className="w-4 h-4" /> {sec?.edge_failover_active ? 'Restore Grid / Cloud Link' : 'Edge UPS Failover (Recall Fleet)'}</span>
                  <span className="mono-num">{sec?.edge_failover_active ? 'UPS' : 'GRID'}</span>
                </button>
              </div>
            )}
          </div>
          <div className="text-[10.5px] text-slate-400 pt-1 flex items-center gap-1.5">
            <BatteryCharging className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            All lockdown states reflect immediately inside the 3D warehouse & 8-camera live wall.
          </div>
        </div>
      </div>

      {/* Zone Lockout/Tagout (LOTO) & Dual-Approval Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-xl p-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-amber-400" /> Zone Lockout / Tagout (LOTO)
          </h2>
          <div className="grid grid-cols-2 gap-2.5">
            {(['A', 'B', 'C', 'D'] as const).map((zc) => {
              const info = sec?.loto_zones?.[zc];
              const locked = Boolean(info?.locked);
              return (
                <button
                  key={zc}
                  type="button"
                  onClick={() => lotoMut.mutate({ zc, locked: !locked })}
                  className={`rounded-lg p-3 border text-left transition-colors ${
                    locked
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                      : 'bg-[#080f1c] border-slate-800 hover:border-slate-600 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="mono-num font-bold text-white">ZONE {zc}</span>
                    {locked ? <Lock className="w-3.5 h-3.5 text-amber-400" /> : <Unlock className="w-3.5 h-3.5 text-slate-500" />}
                  </div>
                  <div className="text-[10.5px] mt-1">{locked ? 'LOCKED — Maintenance' : 'Autonomous Active'}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="glass-card rounded-xl p-4 space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">Dual-Approval Override Queue</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={aprAction}
              onChange={(e) => setAprAction(e.target.value)}
              className="h-8 px-2 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white"
            >
              <option value="clear_intrusion">Clear Intrusion</option>
              <option value="clear_thermal">Clear Thermal</option>
              <option value="release_estop">Release E-STOP</option>
              <option value="unlock_loto">Unlock LOTO Zone</option>
            </select>
            {aprAction === 'unlock_loto' && (
              <select
                value={aprZone}
                onChange={(e) => setAprZone(e.target.value)}
                className="h-8 px-2 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white"
              >
                <option value="A">Zone A</option>
                <option value="B">Zone B</option>
                <option value="C">Zone C</option>
                <option value="D">Zone D</option>
              </select>
            )}
            <input
              value={aprReason}
              onChange={(e) => setAprReason(e.target.value)}
              placeholder="Justification..."
              className="h-8 px-2.5 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white sm:col-span-1"
            />
            <button
              type="button"
              disabled={aprReason.trim().length < 4}
              onClick={() => aprCreateMut.mutate()}
              className="amber-btn h-8 rounded-lg text-xs disabled:opacity-40"
            >
              Request
            </button>
          </div>
          <div className="space-y-2 max-h-40 overflow-y-auto text-xs">
            {(sec?.approvals || []).length === 0 ? (
              <div className="text-slate-500 py-4 text-center">No pending override requests.</div>
            ) : (
              (sec?.approvals || []).map((a: any) => (
                <div key={a.id} className="rounded-lg bg-[#080f1c] border border-slate-800 px-3 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="mono-num font-bold text-white">{a.id} • {a.action} {a.zone ? `(Z${a.zone})` : ''}</div>
                    <div className="text-[10.5px] text-slate-400 truncate">{a.reason} — {a.status}</div>
                  </div>
                  {a.status === 'pending' && (
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => aprDecideMut.mutate({ id: a.id, decision: 'approve' })}
                        className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => aprDecideMut.mutate({ id: a.id, decision: 'reject' })}
                        className="px-2 py-1 rounded bg-rose-500/20 text-rose-300 font-bold text-[10px]"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent ANPR Scans Log */}
      {(sec?.anpr_events || []).length > 0 && (
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Recent ANPR Gate Events</h3>
          <div className="space-y-1 text-xs mono-num max-h-40 overflow-y-auto">
            {sec.anpr_events.map((ev: any, i: number) => (
              <div key={i} className="flex items-center justify-between bg-[#080f1c] border border-slate-800 px-3 py-1.5 rounded-lg">
                <span>
                  <strong className={ev.allowed ? 'text-emerald-400' : 'text-rose-400'}>{ev.allowed ? 'ALLOW' : 'DENY '}</strong>{' '}
                  <span className="text-white">{ev.plate}</span> @ {ev.dock_code}
                </span>
                <span className="text-slate-400 font-sans truncate max-w-sm">{ev.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
