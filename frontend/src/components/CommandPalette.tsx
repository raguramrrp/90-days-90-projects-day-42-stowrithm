import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Boxes,
  ClipboardCheck,
  Cpu,
  Home,
  Lightbulb,
  MapPin,
  Minimize2,
  Play,
  Route as RouteIcon,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Truck,
  Video,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useToast } from './ToastProvider';

interface CommandItem {
  id: string;
  group: 'Navigation' | 'Actions' | 'Locations & SKUs';
  label: string;
  hint?: string;
  icon: React.FC<{ className?: string }>;
  onRun: () => void;
}

export const CommandPalette: React.FC = () => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    selectedWarehouseId,
    setFocusLocationId,
    toggleDensity,
    density,
  } = useAppStore();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const { data: scene } = useQuery({
    queryKey: ['warehouse-scene', selectedWarehouseId],
    queryFn: () => apiFetch<any>(`/warehouse/scene?warehouse_id=${selectedWarehouseId}`),
    enabled: commandPaletteOpen,
    staleTime: 30_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
      } else if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('');
      setCursor(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [commandPaletteOpen]);

  const items = useMemo<CommandItem[]>(() => {
    const navs: CommandItem[] = [
      { id: 'nav-wh', group: 'Navigation', label: 'Warehouse Overview', hint: '/warehouse', icon: Home, onRun: () => navigate('/warehouse') },
      { id: 'nav-auto', group: 'Navigation', label: 'Automation Control Center', hint: '/automation', icon: Cpu, onRun: () => navigate('/automation') },
      { id: 'nav-cams', group: 'Navigation', label: 'Live Security Camera Wall (8 Cams)', hint: '/cameras', icon: Video, onRun: () => navigate('/cameras') },
      { id: 'nav-sec', group: 'Navigation', label: 'Zero-Human Security Center', hint: '/security', icon: ShieldCheck, onRun: () => navigate('/security') },
      { id: 'nav-docks', group: 'Navigation', label: 'Yard, Inbound & Outbound Docks', hint: '/docks', icon: Truck, onRun: () => navigate('/docks') },
      { id: 'nav-tasks', group: 'Navigation', label: 'Move Tasks & Fleet', hint: '/tasks', icon: ClipboardCheck, onRun: () => navigate('/tasks') },
      { id: 'nav-paths', group: 'Navigation', label: 'Pick Paths', hint: '/pick-paths', icon: RouteIcon, onRun: () => navigate('/pick-paths') },
      { id: 'nav-stock', group: 'Navigation', label: 'Stock & Products', hint: '/stock', icon: Boxes, onRun: () => navigate('/stock') },
      { id: 'nav-demand', group: 'Navigation', label: 'Demand Analysis', hint: '/demand', icon: Activity, onRun: () => navigate('/demand') },
      { id: 'nav-opt', group: 'Navigation', label: 'Smart Placement', hint: '/optimization', icon: Sparkles, onRun: () => navigate('/optimization') },
      { id: 'nav-rep', group: 'Navigation', label: 'Reports & Analytics', hint: '/analytics', icon: BarChart3, onRun: () => navigate('/analytics') },
      { id: 'nav-cfg', group: 'Navigation', label: 'Settings', hint: '/configuration', icon: Settings, onRun: () => navigate('/configuration') },
    ];

    const actions: CommandItem[] = [
      {
        id: 'act-start',
        group: 'Actions',
        label: 'Start Autonomous Fleet',
        hint: 'WCS Auto-Run',
        icon: Play,
        onRun: async () => {
          await apiFetch('/automation/control', { method: 'POST', body: JSON.stringify({ action: 'start', speed: 3, warehouse_id: selectedWarehouseId }) });
          toast.push('Autonomous fleet started', { kind: 'success', detail: 'Dispatched at 3× speed' });
        },
      },
      {
        id: 'act-pause',
        group: 'Actions',
        label: 'Pause Autonomous Fleet',
        hint: 'Standby',
        icon: Square,
        onRun: async () => {
          await apiFetch('/automation/control', { method: 'POST', body: JSON.stringify({ action: 'pause', warehouse_id: selectedWarehouseId }) });
          toast.push('Autonomous fleet paused', { kind: 'info' });
        },
      },
      {
        id: 'act-dark',
        group: 'Actions',
        label: 'Enable Lights-Out Mode',
        hint: 'Energy save',
        icon: Lightbulb,
        onRun: async () => {
          await apiFetch('/automation/systems', { method: 'POST', body: JSON.stringify({ lights_mode: 'lights_out', lights_on: false }) });
          toast.push('Lights-Out mode enabled', { kind: 'success', detail: 'High-bay lighting powered down' });
        },
      },
      {
        id: 'act-lights',
        group: 'Actions',
        label: 'Restore Normal Lighting',
        hint: '100% brightness',
        icon: Lightbulb,
        onRun: async () => {
          await apiFetch('/automation/systems', { method: 'POST', body: JSON.stringify({ lights_mode: 'normal', lights_on: true, lights_brightness: 100 }) });
          toast.push('High-bay lights restored', { kind: 'info' });
        },
      },
      {
        id: 'act-opt',
        group: 'Actions',
        label: 'Run Slot Optimization',
        hint: 'Balanced strategy',
        icon: Sparkles,
        onRun: async () => {
          toast.push('Running slot optimization...', { kind: 'info' });
          const res = await apiFetch<any>('/optimization/run', {
            method: 'POST',
            body: JSON.stringify({ warehouse_id: selectedWarehouseId, strategy: 'balanced', relocation_budget: 18, persist: true }),
          });
          qc.invalidateQueries({ queryKey: ['dashboard-overview'] });
          toast.push('Optimization complete', { kind: 'success', detail: `${res.recommendations_count ?? 0} moves identified` });
          navigate(`/optimization/${res.id}`);
        },
      },
      {
        id: 'act-density',
        group: 'Actions',
        label: density === 'compact' ? 'Switch to Comfortable Density' : 'Switch to Compact Density',
        hint: 'UI spacing',
        icon: Minimize2,
        onRun: () => {
          toggleDensity();
          toast.push(`Density: ${density === 'compact' ? 'Comfortable' : 'Compact'}`, { kind: 'info' });
        },
      },
      {
        id: 'act-estop',
        group: 'Actions',
        label: 'Trigger Facility Emergency Stop',
        hint: 'Halt all robots',
        icon: AlertOctagon,
        onRun: async () => {
          await apiFetch('/automation/control', { method: 'POST', body: JSON.stringify({ action: 'estop', warehouse_id: selectedWarehouseId }) });
          toast.push('Emergency Stop Activated', { kind: 'error', detail: 'All drive motors interlocked to zero velocity' });
        },
      },
    ];

    const q = query.trim().toLowerCase();
    const locMatches: CommandItem[] = q.length >= 2
      ? (scene?.locations || [])
          .filter((loc: any) => {
            if (loc.location_code.toLowerCase().includes(q)) return true;
            return (loc.items || []).some(
              (it: any) => it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q)
            );
          })
          .slice(0, 6)
          .map((loc: any) => {
            const first = loc.items?.[0];
            return {
              id: `loc-${loc.id}`,
              group: 'Locations & SKUs' as const,
              label: first ? `${first.name} (${first.sku})` : `Shelf ${loc.location_code}`,
              hint: `${loc.location_code} • Zone ${loc.zone_code}`,
              icon: MapPin,
              onRun: () => {
                setFocusLocationId(loc.id);
                navigate('/warehouse');
              },
            };
          })
      : [];

    const all = [...locMatches, ...actions, ...navs];
    if (!q) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.hint || '').toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [query, scene, selectedWarehouseId, density, navigate, qc, setFocusLocationId, toggleDensity, toast]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!commandPaletteOpen) return null;

  const execute = (item: CommandItem) => {
    setCommandPaletteOpen(false);
    item.onRun();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(items.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter' && items[cursor]) {
      e.preventDefault();
      execute(items[cursor]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#0c1424] border border-slate-600/40 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 h-12 border-b border-slate-800">
          <Search className="w-4 h-4 text-amber-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Jump to page, SKU, shelf, or run facility command..."
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(false)}
            className="p-1 text-slate-400 hover:text-white"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">No matching commands or locations.</div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === cursor;
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              return (
                <React.Fragment key={item.id}>
                  {prevGroup !== item.group && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setCursor(idx)}
                    onClick={() => execute(item)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left text-[12.5px] transition-colors ${
                      active ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30' : 'text-slate-200 border border-transparent hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-400'}`} />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    {item.hint && <span className="mono-num text-[10.5px] text-slate-500 shrink-0">{item.hint}</span>}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800 flex items-center justify-between text-[10.5px] text-slate-500">
          <span>↑↓ Navigate • Enter Execute • Esc Close</span>
          <span className="mono-num">Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
