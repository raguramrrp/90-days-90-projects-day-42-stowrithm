import { create } from 'zustand';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: string;
  active: boolean;
}

export interface RouteOverlay {
  coords: Array<{ x: number; y: number; z: number; node_code: string }>;
  stops: Array<{ location_code: string; x: number; y: number; z: number }>;
  label: string;
  distance_m: number;
}

interface AppState {
  user: AuthUser | null;
  token: string | null;
  globalSearch: string;
  mobileNavOpen: boolean;
  selectedWarehouseId: number;
  selectedLocationId: number | null;
  focusLocationId: number | null;
  activeRoute: RouteOverlay | null;
  density: 'comfortable' | 'compact';
  commandPaletteOpen: boolean;
  setAuth: (user: AuthUser | null, token: string | null) => void;
  logout: () => void;
  setGlobalSearch: (q: string) => void;
  setMobileNavOpen: (open: boolean) => void;
  setSelectedWarehouseId: (id: number) => void;
  setSelectedLocationId: (id: number | null) => void;
  setFocusLocationId: (id: number | null) => void;
  setActiveRoute: (route: RouteOverlay | null) => void;
  setDensity: (d: 'comfortable' | 'compact') => void;
  toggleDensity: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
}

const savedUserRaw = typeof window !== 'undefined' ? localStorage.getItem('stowrithm_user') : null;
const savedToken = typeof window !== 'undefined' ? localStorage.getItem('stowrithm_token') : null;
const savedDensity =
  typeof window !== 'undefined' && localStorage.getItem('stowrithm_density') === 'compact'
    ? 'compact'
    : 'comfortable';

export const useAppStore = create<AppState>((set) => ({
  user: savedUserRaw ? (JSON.parse(savedUserRaw) as AuthUser) : null,
  token: savedToken,
  globalSearch: '',
  mobileNavOpen: false,
  selectedWarehouseId: 1,
  selectedLocationId: null,
  focusLocationId: null,
  activeRoute: null,
  density: savedDensity,
  commandPaletteOpen: false,
  setAuth: (user, token) => {
    if (token && user) {
      localStorage.setItem('stowrithm_token', token);
      localStorage.setItem('stowrithm_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('stowrithm_token');
      localStorage.removeItem('stowrithm_user');
    }
    set({ user, token });
  },
  logout: () => {
    localStorage.removeItem('stowrithm_token');
    localStorage.removeItem('stowrithm_user');
    set({ user: null, token: null });
  },
  setGlobalSearch: (globalSearch) => set({ globalSearch }),
  setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
  setSelectedWarehouseId: (selectedWarehouseId) =>
    set({ selectedWarehouseId, selectedLocationId: null, focusLocationId: null, activeRoute: null }),
  setSelectedLocationId: (selectedLocationId) => set({ selectedLocationId }),
  setFocusLocationId: (focusLocationId) => set({ focusLocationId, selectedLocationId: focusLocationId }),
  setActiveRoute: (activeRoute) => set({ activeRoute }),
  setDensity: (density) => {
    if (typeof window !== 'undefined') localStorage.setItem('stowrithm_density', density);
    set({ density });
  },
  toggleDensity: () =>
    set((s) => {
      const next = s.density === 'compact' ? 'comfortable' : 'compact';
      if (typeof window !== 'undefined') localStorage.setItem('stowrithm_density', next);
      return { density: next };
    }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
}));
