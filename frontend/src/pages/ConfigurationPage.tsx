import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { apiFetch } from '../api';

export const ConfigurationPage: React.FC = () => {
  const loc = useLocation();
  const initialTab = loc.pathname.endsWith('/zones')
    ? 'zones'
    : loc.pathname.endsWith('/racks')
    ? 'racks'
    : loc.pathname.endsWith('/locations')
    ? 'locations'
    : 'warehouse';
  const [tab, setTab] = useState<'warehouse' | 'zones' | 'racks' | 'locations' | 'audit'>(initialTab);
  const [auditFilter, setAuditFilter] = useState('');

  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => apiFetch<any[]>('/warehouses') });
  const { data: zones = [] } = useQuery({ queryKey: ['zones'], queryFn: () => apiFetch<any[]>('/zones') });
  const { data: racks = [] } = useQuery({ queryKey: ['racks'], queryFn: () => apiFetch<any[]>('/racks') });
  const { data: locations = [] } = useQuery({ queryKey: ['locations-all'], queryFn: () => apiFetch<any[]>('/locations') });
  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs', auditFilter],
    queryFn: () => apiFetch<any[]>(`/audit-logs?limit=100${auditFilter ? `&action=${encodeURIComponent(auditFilter)}` : ''}`),
    enabled: tab === 'audit',
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
            <Settings className="w-6 h-6 text-amber-400" /> Warehouse Configuration
          </h1>
          <p className="text-xs text-slate-400">Facility geometry, storage zones, rack specifications, and location constraints.</p>
        </div>
        <Link to="/users" className="px-3.5 h-9 rounded-xl bg-slate-800 border border-slate-600/50 text-xs font-semibold text-slate-200 flex items-center hover:border-amber-400/50">
          Manage Accounts & RBAC
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'warehouse', label: 'Facility', to: '/configuration/warehouse' },
          { id: 'zones', label: `Zones (${zones.length})`, to: '/configuration/zones' },
          { id: 'racks', label: `Racks (${racks.length})`, to: '/configuration/racks' },
          { id: 'locations', label: `Locations (${locations.length})`, to: '/configuration/locations' },
          { id: 'audit', label: 'Audit Trail', to: '/configuration' },
        ].map((t) => (
          <Link
            key={t.id}
            to={t.to}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold ${
              tab === t.id ? 'nav-active' : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === 'warehouse' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {warehouses.map((w) => (
            <div key={w.id} className="glass-card rounded-2xl p-5 space-y-2 text-xs">
              <div className="text-[11px] font-mono text-amber-400 font-bold">{w.code}</div>
              <div className="text-lg font-extrabold text-white">{w.name}</div>
              <div className="text-slate-300">{w.address}</div>
              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-800">
                <div><span className="text-slate-400 block">Dimensions</span><strong className="text-white">{w.width_m}×{w.depth_m}×{w.height_m}m</strong></div>
                <div><span className="text-slate-400 block">Hours</span><strong className="text-white">{w.operating_hours}</strong></div>
                <div><span className="text-slate-400 block">Timezone</span><strong className="text-white">{w.timezone}</strong></div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'zones' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {zones.map((z) => (
            <div key={z.id} className="glass-card rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: z.color_hex }} />
                  {z.name}
                </span>
                <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">{z.zone_type}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-slate-300">
                <div>Temp: <strong className="text-white">{z.temperature_min}–{z.temperature_max}°C</strong></div>
                <div>Priority: <strong className="text-amber-300">P{z.picking_priority}</strong></div>
                <div>Occupancy: <strong className="text-emerald-400">{z.occupied_count}/{z.location_count}</strong></div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'racks' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 text-slate-400 uppercase text-[10.5px]">
              <tr>
                <th className="px-4 py-3">Rack</th>
                <th className="px-4 py-3">Zone</th>
                <th className="px-4 py-3">Aisle</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Levels</th>
                <th className="px-4 py-3 text-right">Load Cap</th>
                <th className="px-4 py-3 text-right">Bins</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {racks.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-mono text-amber-300 font-semibold">{r.rack_code}</td>
                  <td className="px-4 py-2.5 text-white">{r.zone_code}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-300">{r.aisle_code}</td>
                  <td className="px-4 py-2.5 capitalize text-slate-300">{r.rack_type.replace('_', ' ')}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-white">{r.level_count}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-300">{r.weight_capacity} kg</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-emerald-400 font-semibold">{r.location_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'locations' && (
        <div className="glass-card rounded-2xl overflow-hidden">
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900 text-slate-400 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Zone</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Pick Dist</th>
                  <th className="px-4 py-3 text-right">Weight Cap</th>
                  <th className="px-4 py-3 text-right">Volume Cap</th>
                  <th className="px-4 py-3">Temp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {locations.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-amber-300">{l.location_code}</td>
                    <td className="px-4 py-2 text-slate-200">{l.zone_code}</td>
                    <td className="px-4 py-2 capitalize text-slate-300">{l.status.replace('_', ' ')}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-emerald-400">{l.distance_to_pick_m} m</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{l.weight_capacity} kg</td>
                    <td className="px-4 py-2 text-right tabular-nums text-slate-300">{l.volume_capacity} m³</td>
                    <td className="px-4 py-2 text-slate-300">{l.temperature_min}–{l.temperature_max}°C</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="glass-card rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">Immutable System & Facility Audit Log</h2>
            <input
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter action (e.g. dock, automation, auth)..."
              className="h-8 px-3 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white placeholder:text-slate-500 w-64"
            />
          </div>
          <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#080f1c] text-slate-500 uppercase text-[10px] sticky top-0">
                <tr>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">User</th>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {auditLogs.map((log: any) => (
                  <tr key={log.id} className="hover:bg-slate-800/35">
                    <td className="px-4 py-2 mono-num text-slate-400 whitespace-nowrap">
                      {log.created_at ? log.created_at.replace('T', ' ').slice(0, 19) : '—'}
                    </td>
                    <td className="px-4 py-2 mono-num text-amber-300 font-semibold whitespace-nowrap">{log.action}</td>
                    <td className="px-4 py-2 text-slate-200 whitespace-nowrap">{log.user_name}</td>
                    <td className="px-4 py-2 mono-num text-slate-400 whitespace-nowrap">{log.entity_type} #{log.entity_id}</td>
                    <td className="px-4 py-2 mono-num text-[10.5px] text-slate-400 max-w-md truncate">
                      {log.details ? JSON.stringify(log.details) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
