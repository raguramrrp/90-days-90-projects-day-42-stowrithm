import React, { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Cpu,
  Home,
  MapPin,
  Menu,
  Minimize2,
  Maximize2,
  Route as RouteIcon,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Truck,
  User as UserIcon,
  Video,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../api';
import { useAppStore } from '../store';
import { useAutomationWS } from '../hooks/useAutomationWS';
import { CommandPalette } from './CommandPalette';
import { CopilotDrawer } from './CopilotDrawer';
import { useToast } from './ToastProvider';

const NAV_GROUPS = [
  {
    label: 'Operations',
    items: [
      { to: '/warehouse', label: 'Warehouse', icon: Home, match: ['/warehouse'] },
      { to: '/automation', label: 'Automation', icon: Cpu, match: ['/automation'] },
      { to: '/cameras', label: 'Live Cameras', icon: Video, match: ['/cameras'] },
      { to: '/security', label: 'Security Center', icon: ShieldCheck, match: ['/security'] },
      { to: '/docks', label: 'Yard & Docks', icon: Truck, match: ['/docks'] },
      { to: '/tasks', label: 'Move Tasks', icon: ClipboardCheck, match: ['/tasks', '/execution', '/replenishment', '/fleet'] },
      { to: '/pick-paths', label: 'Pick Paths', icon: RouteIcon, match: ['/pick-paths'] },
    ],
  },
  {
    label: 'Inventory & AI',
    items: [
      { to: '/stock', label: 'Stock & Products', icon: Boxes, match: ['/stock', '/inventory', '/products'] },
      { to: '/demand', label: 'Demand', icon: Activity, match: ['/demand'] },
      { to: '/optimization', label: 'Smart Placement', icon: Sparkles, match: ['/optimization'] },
      { to: '/analytics', label: 'Reports', icon: BarChart3, match: ['/analytics'] },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/configuration', label: 'Settings', icon: Settings, match: ['/configuration', '/users'] },
    ],
  },
];

export const BrandLogo: React.FC = () => (
  <Link to="/warehouse" className="flex items-center gap-2.5 group">
    <div className="w-8 h-8 rounded-lg bg-amber-500 flex items-center justify-center shrink-0">
      <svg viewBox="0 0 28 28" className="w-4.5 h-4.5" fill="none">
        <path
          d="M14 3L24 8.5V19.5L14 25L4 19.5V8.5L14 3Z"
          stroke="#090e19"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <path d="M9 12.5H19M9 16.5H15.5" stroke="#090e19" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </div>
    <div className="leading-tight">
      <div className="text-[15.5px] font-extrabold tracking-wide text-white">STOWRITHM</div>
      <div className="mono-num text-[9.5px] font-medium text-amber-400/85 tracking-wider uppercase">WCS • Slotting</div>
    </div>
  </Link>
);

/** Persistent real-time WCS status & guarded E-STOP module replacing decorative sidebar art */
const SidebarSystemModule: React.FC<{ warehouseId: number }> = ({ warehouseId }) => {
  const { state, connected, setState } = useAutomationWS(true);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const activeRobots = (state?.robots || []).filter((r) => r.state !== 'idle' && r.state !== 'estop').length;
  const totalRobots = state?.robots?.length || 0;
  const beltOn = state?.systems?.conveyor_on ?? true;
  const lightsMode = state?.systems?.lights_mode || 'normal';
  const tempC = state?.zone_d_temp_c ?? 4.6;
  const estop = Boolean(state?.estop);

  const triggerEstop = async () => {
    setBusy(true);
    try {
      const action = estop ? 'release_estop' : 'estop';
      const res = await apiFetch<any>('/automation/control', {
        method: 'POST',
        body: JSON.stringify({ action, warehouse_id: warehouseId }),
      });
      setState(res);
      toast.push(
        estop ? 'Emergency Stop Released' : 'Emergency Stop Activated',
        { kind: estop ? 'success' : 'error', detail: estop ? 'Fleet cleared to resume dispatch' : 'All autonomous robots interlocked to halt' }
      );
    } catch (e: any) {
      toast.push('Control failed', { kind: 'error', detail: e?.message || 'Permission denied' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-xl border p-3 space-y-2.5 ${estop ? 'bg-rose-950/40 border-rose-500/50' : 'bg-[#080f1c] border-slate-800'}`}>
      <div className="flex items-center justify-between text-[10.5px]">
        <span className="flex items-center gap-1.5 font-semibold text-slate-300">
          <span className={`w-2 h-2 rounded-full ${estop ? 'bg-rose-500 animate-pulse' : connected ? 'bg-emerald-400' : 'bg-slate-600'}`} />
          {estop ? 'E-STOP LATCHED' : connected ? 'WCS Online' : 'Connecting'}
        </span>
        <span className="mono-num text-[10px] text-slate-500">
          {lightsMode === 'lights_out' ? 'DARK' : lightsMode === 'dim' ? 'DIM' : 'LIT'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5 text-center">
        <div className="rounded-lg bg-[#0c1424] border border-slate-800/80 py-1.5 px-1">
          <div className="text-[9px] text-slate-500 uppercase">Fleet</div>
          <div className="mono-num text-[11px] font-bold text-white">{activeRobots}/{totalRobots}</div>
        </div>
        <div className="rounded-lg bg-[#0c1424] border border-slate-800/80 py-1.5 px-1">
          <div className="text-[9px] text-slate-500 uppercase">Cold D</div>
          <div className={`mono-num text-[11px] font-bold ${tempC > 8 ? 'text-rose-400' : 'text-emerald-400'}`}>{tempC.toFixed(1)}°</div>
        </div>
        <div className="rounded-lg bg-[#0c1424] border border-slate-800/80 py-1.5 px-1">
          <div className="text-[9px] text-slate-500 uppercase">Belt</div>
          <div className={`mono-num text-[11px] font-bold ${beltOn && !estop ? 'text-emerald-400' : 'text-slate-500'}`}>
            {beltOn && !estop ? 'RUN' : 'OFF'}
          </div>
        </div>
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={triggerEstop}
        className={`w-full h-8 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 ${
          estop
            ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
            : 'bg-rose-600/20 hover:bg-rose-600 border border-rose-500/45 text-rose-300 hover:text-white'
        }`}
      >
        {estop ? <><CheckCircle2 className="w-3.5 h-3.5" /> Release E-STOP</> : <><AlertOctagon className="w-3.5 h-3.5" /> Emergency Stop</>}
      </button>
    </div>
  );
};

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    user,
    globalSearch,
    setGlobalSearch,
    mobileNavOpen,
    setMobileNavOpen,
    selectedWarehouseId,
    setSelectedWarehouseId,
    setFocusLocationId,
    density,
    toggleDensity,
    setCommandPaletteOpen,
  } = useAppStore();
  const [searchFocused, setSearchFocused] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setCopilotOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiFetch<any[]>('/warehouses'),
  });

  const { data: sceneSearch } = useQuery({
    queryKey: ['warehouse-scene', selectedWarehouseId],
    queryFn: () => apiFetch<any>(`/warehouse/scene?warehouse_id=${selectedWarehouseId}`),
    staleTime: 30_000,
  });

  const q = globalSearch.trim().toLowerCase();
  const searchMatches = q.length >= 2
    ? (sceneSearch?.locations || [])
        .filter((loc: any) => {
          if (loc.location_code.toLowerCase().includes(q)) return true;
          return (loc.items || []).some(
            (it: any) =>
              it.name.toLowerCase().includes(q) ||
              it.sku.toLowerCase().includes(q) ||
              (it.category || '').toLowerCase().includes(q)
          );
        })
        .slice(0, 6)
    : [];

  const handleFlyTo = (locId: number) => {
    setFocusLocationId(locId);
    setSearchFocused(false);
    navigate('/warehouse');
  };

  const { data: notifData } = useQuery({
    queryKey: ['notifications-count'],
    queryFn: () => apiFetch<any[]>('/notifications'),
    refetchInterval: 30000,
  });
  const unreadCount = (notifData || []).filter((n) => !n.read).length;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchMatches.length > 0) {
      handleFlyTo(searchMatches[0].id);
    } else if (globalSearch.trim()) {
      navigate('/stock');
    }
  };

  return (
    <div data-density={density} className="min-h-screen app-bg flex text-slate-100">
      <CommandPalette />
      <CopilotDrawer open={copilotOpen} onClose={() => setCopilotOpen(false)} />

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-[224px] shrink-0 flex flex-col justify-between bg-[#090f1c] border-r border-slate-800/90 px-3 py-4 transition-transform duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          <div className="flex items-center justify-between px-1.5 mb-5">
            <BrandLogo />
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="space-y-4 overflow-y-auto pr-0.5 flex-1" aria-label="Primary navigation">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.items.map(({ to, label, icon: Icon, match }) => {
                    const isActive = match.some((prefix) =>
                      location.pathname === prefix || location.pathname.startsWith(`${prefix}/`)
                    );
                    return (
                      <NavLink
                        key={to}
                        to={to}
                        onClick={() => setMobileNavOpen(false)}
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium border border-transparent transition-colors ${
                          isActive
                            ? 'nav-active'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-500'}`} />
                        <span className="truncate">{label}</span>
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        <div className="pt-3 border-t border-slate-800/80">
          <SidebarSystemModule warehouseId={selectedWarehouseId} />
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-40 h-[58px] shrink-0 flex items-center justify-between gap-3 px-4 md:px-5 bg-[#090f1c]/95 backdrop-blur-md border-b border-slate-800/90">
          <div className="flex items-center gap-2.5 flex-1 max-w-xl">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg bg-slate-800/70 text-slate-200 hover:bg-slate-700"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <form onSubmit={handleSearchSubmit} className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={globalSearch}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search SKU or shelf code..."
                className="w-full h-9 pl-9 pr-16 rounded-lg bg-[#0d1526] border border-slate-800 text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
              />
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="hidden sm:flex items-center gap-1 absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 mono-num text-[10px] text-slate-400 hover:text-amber-300"
                title="Open command palette (Ctrl+K)"
              >
                Ctrl+K
              </button>
              {searchFocused && searchMatches.length > 0 && (
                <div className="absolute top-10 left-0 right-0 z-50 rounded-xl bg-[#0c1424] border border-slate-700 shadow-2xl overflow-hidden divide-y divide-slate-800/80">
                  {searchMatches.map((loc: any) => {
                    const first = loc.items?.[0];
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleFlyTo(loc.id);
                        }}
                        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-800/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {first ? first.name : `Empty Shelf ${loc.location_code}`}
                          </div>
                          <div className="mono-num text-[10.5px] text-slate-400">
                            {first ? `${first.sku} • ` : ''}{loc.location_code} • Z{loc.zone_code} L{loc.level}
                          </div>
                        </div>
                        <span className="shrink-0 flex items-center gap-1 text-[10.5px] font-semibold text-amber-400">
                          <MapPin className="w-3 h-3" /> Locate
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </form>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {warehouses.length > 0 && (
              <select
                value={selectedWarehouseId}
                onChange={(e) => setSelectedWarehouseId(Number(e.target.value))}
                aria-label="Active warehouse"
                className="hidden md:block h-9 w-auto shrink-0 whitespace-nowrap px-3 rounded-lg bg-[#0d1526] border border-slate-700 text-[12px] font-semibold text-slate-100 focus:outline-none focus:border-amber-500 cursor-pointer"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id} className="bg-slate-900 text-white">
                    {w.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setCopilotOpen((v) => !v)}
              className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-semibold flex items-center gap-1.5 transition-colors ${
                copilotOpen
                  ? 'bg-amber-500 border-amber-400 text-slate-950'
                  : 'bg-[#0d1526] border-slate-700 text-amber-300 hover:border-amber-500/60'
              }`}
              title="Open Ops Copilot (Alt+A)"
            >
              <Bot className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Copilot</span>
            </button>

            <button
              type="button"
              onClick={toggleDensity}
              className="hidden sm:flex h-9 w-9 items-center justify-center rounded-lg bg-[#0d1526] border border-slate-800 text-slate-400 hover:text-white hover:border-slate-600 transition-colors"
              title={`Density: ${density} (click to switch)`}
              aria-label="Toggle layout density"
            >
              {density === 'compact' ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
            </button>

            <Link
              to="/notifications"
              className="relative h-9 w-9 flex items-center justify-center rounded-lg bg-[#0d1526] border border-slate-800 text-slate-400 hover:text-white hover:border-slate-600 transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 mono-num text-[9.5px] font-bold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </Link>

            <Link
              to={user ? '/profile' : '/login'}
              className="flex items-center gap-2 pl-1.5 pr-2.5 h-9 rounded-lg bg-[#0d1526] border border-slate-800 hover:border-slate-600 transition-colors"
            >
              <div className="w-6 h-6 rounded bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 text-[11px] font-bold">
                {user ? user.name.slice(0, 1).toUpperCase() : <UserIcon className="w-3.5 h-3.5" />}
              </div>
              <div className="hidden sm:block text-left leading-none">
                <div className="text-[11.5px] font-semibold text-white">{user ? user.name.split(' ')[0] : 'Sign In'}</div>
                <div className="text-[9.5px] text-slate-500 capitalize mt-0.5">{user ? user.role.replace('_', ' ') : 'Account'}</div>
              </div>
              <ChevronDown className="w-3 h-3 text-slate-500 hidden sm:block" />
            </Link>
          </div>
        </header>

        {/* Page body */}
        <main className="flex-1 p-4 md:p-5 min-w-0">{children}</main>
      </div>
    </div>
  );
};
