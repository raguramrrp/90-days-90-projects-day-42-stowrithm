import React, { useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Html, Line, OrbitControls, QuadraticBezierLine, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import {
  Eye,
  Layers,
  MapPin,
  X,
  Truck,
  Box,
  Warehouse as WhIcon,
  PackageCheck,
  AlertTriangle,
} from 'lucide-react';
import { useAppStore, type RouteOverlay } from '../store';
import type { AutomationState, EnergyTelemetry, FacilitySystems } from '../hooks/useAutomationWS';
import { LiveConveyorSystem, LiveRobotFleet, LiveRoofFans } from './LiveWarehouseActors';
import { WarehouseToolbar } from './warehouse3d/WarehouseToolbar';
import { FacilityControlsDrawer } from './warehouse3d/FacilityControlsDrawer';
import { WebGLErrorBoundary } from './warehouse3d/WebGLErrorBoundary';
import { CctvCameraModels, CctvOsdOverlay, MultiCamScissorRenderer } from './warehouse3d/CctvRig';
import { WAREHOUSE_CAMERAS } from './warehouse3d/cameras';
import { WarehouseMap2D } from './WarehouseMap2D';
import { useToast } from './ToastProvider';
import { apiFetch } from '../api';
import { useNavigate } from 'react-router-dom';

export interface SceneLocation {
  id: number;
  location_code: string;
  zone_code: string;
  rack_code: string;
  level: number;
  bin: number;
  x: number;
  y: number;
  z: number;
  status: string;
  is_recommended_target: boolean;
  is_pending_source: boolean;
  is_pick_face: boolean;
  weight_capacity: number;
  volume_capacity: number;
  used_volume: number;
  used_weight: number;
  distance_to_pick_m: number;
  distance_to_dispatch_m: number;
  accessibility: string;
  hazmat_allowed: boolean;
  temperature_min: number;
  temperature_max: number;
  items: Array<{
    sku: string;
    name: string;
    category?: string;
    quantity_on_hand: number;
    available_quantity: number;
    abc_class: string;
    storage_requirements?: string;
    fragile?: boolean;
    expiry_date?: string | null;
    days_to_expiry?: number | null;
    expiry_status?: 'expired' | 'critical' | 'soon' | null;
  }>;
}

export interface SceneRack {
  id: number;
  rack_code: string;
  zone_code: string;
  x_origin: number;
  z_origin: number;
  level_count: number;
}

export interface SceneVehicle {
  id: number;
  vehicle_code: string;
  vehicle_type: string;
  model_name?: string;
  capacity_kg?: number;
  max_lift_level?: number;
  operator_name?: string | null;
  status: string;
  battery_pct: number;
  x: number;
  z: number;
}

export interface SceneZone {
  code: string;
  name: string;
  color_hex: string;
  zone_type: string;
  temperature_min?: number;
  temperature_max?: number;
}

export interface RelocationArc {
  id: number;
  sku: string;
  product_name: string;
  from_code: string;
  to_code: string;
  from: [number, number, number];
  to: [number, number, number];
  saved_m: number;
}

export interface AisleTrafficPoint {
  node_code: string;
  x: number;
  z: number;
  hits: number;
  intensity: number;
}

export interface SceneData {
  warehouse: { id?: number; width_m: number; depth_m: number; height_m: number; name: string };
  zones: SceneZone[];
  racks: SceneRack[];
  locations: SceneLocation[];
  vehicles: SceneVehicle[];
  relocation_arcs?: RelocationArc[];
  aisle_traffic?: AisleTrafficPoint[];
}

export type InspectedEntity =
  | { kind: 'location'; data: SceneLocation }
  | { kind: 'vehicle'; data: SceneVehicle }
  | { kind: 'zone'; data: SceneZone; total: number; occupied: number; units: number }
  | { kind: 'station'; title: string; role: string; detail: string };

function getBinColor(loc: SceneLocation, highlightRecs: boolean): string {
  if (highlightRecs && loc.is_recommended_target) return '#22c55e';
  if (highlightRecs && loc.is_pending_source) return '#f59e0b';
  switch (loc.status) {
    case 'full':
    case 'restricted':
    case 'maintenance':
      return '#ef4444';
    case 'near_capacity':
    case 'reserved':
      return '#f59e0b';
    case 'occupied':
      return loc.is_pick_face ? '#10b981' : '#3b82f6';
    default:
      return '#475569';
  }
}

const setPointer = (active: boolean) => {
  document.body.style.cursor = active ? 'pointer' : 'auto';
};

/** Lightweight crisp canvas signage texture that AUTO-FITS text so labels never clip */
function useSignTexture(text: string, bg: string, fg: string, width = 1024, height = 160, fontSize = 64) {
  return useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = 'rgba(255,255,255,0.24)';
      ctx.lineWidth = Math.max(4, Math.round(height * 0.04));
      ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, width - ctx.lineWidth, height - ctx.lineWidth);
      ctx.fillStyle = fg;
      let sz = fontSize;
      ctx.font = `bold ${sz}px Inter, system-ui, sans-serif`;
      const maxTextW = width * 0.88;
      while (sz > 18 && ctx.measureText(text).width > maxTextW) {
        sz -= 2;
        ctx.font = `bold ${sz}px Inter, system-ui, sans-serif`;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, width / 2, height / 2 + 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }, [text, bg, fg, width, height, fontSize]);
}

const SignBoard: React.FC<{
  text: string;
  bg: string;
  fg: string;
  position: [number, number, number];
  rotation?: [number, number, number];
  size: [number, number];
  fontSize?: number;
}> = ({ text, bg, fg, position, rotation = [0, 0, 0], size, fontSize = 72 }) => {
  const aspect = size[0] / Math.max(0.1, size[1]);
  const cw = Math.max(512, Math.min(1536, Math.round(160 * aspect)));
  const tex = useSignTexture(text, bg, fg, cw, 160, fontSize);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={size} />
      <meshStandardMaterial map={tex} roughness={0.45} metalness={0.12} />
    </mesh>
  );
};

/** Subtle procedural concrete expansion-joint floor texture */
function useConcreteTexture() {
  return useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#202b3e';
      ctx.fillRect(0, 0, 512, 512);
      // subtle mottling
      for (let i = 0; i < 2200; i++) {
        const x = (i * 73) % 512;
        const y = (i * 151) % 512;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.04)';
        ctx.fillRect(x, y, 4, 4);
      }
      // expansion joint lines
      ctx.strokeStyle = 'rgba(10,16,28,0.55)';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, 256, 256);
      ctx.strokeRect(256, 0, 256, 256);
      ctx.strokeRect(0, 256, 256, 256);
      ctx.strokeRect(256, 256, 256, 256);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(9, 5);
    return tex;
  }, []);
}

/** Wooden Euro pallet base with slats and stringer blocks */
const EuroPallet: React.FC<{ y?: number }> = ({ y = -0.44 }) => (
  <group position={[0, y, 0]}>
    {[-0.42, 0, 0.42].map((sx, i) => (
      <mesh key={i} position={[sx, -0.05, 0]}>
        <boxGeometry args={[0.1, 0.09, 1.72]} />
        <meshStandardMaterial color="#734b26" roughness={0.9} />
      </mesh>
    ))}
    {[-0.72, -0.36, 0, 0.36, 0.72].map((sz, i) => (
      <mesh key={i} position={[0, 0.015, sz]} castShadow receiveShadow>
        <boxGeometry args={[1.08, 0.035, 0.24]} />
        <meshStandardMaterial color="#a67542" roughness={0.86} />
      </mesh>
    ))}
  </group>
);

/** Realistic category-specific pallet load */
const StockLoadMesh: React.FC<{ loc: SceneLocation; hovered: boolean; selected: boolean }> = ({ loc, hovered, selected }) => {
  const firstItem = loc.items[0];
  const req = firstItem?.storage_requirements || 'ambient';
  const cat = (firstItem?.category || '').toLowerCase();
  const fillRatio = Math.min(1, loc.used_volume / Math.max(0.1, loc.volume_capacity));
  const glow = selected ? '#ffffff' : hovered ? '#fbbf24' : '#000000';
  const glowInt = selected ? 0.35 : hovered ? 0.22 : 0;

  if (req === 'hazmat' || loc.hazmat_allowed) {
    return (
      <group>
        <EuroPallet />
        {[[-0.24, -0.42], [0.24, -0.42], [-0.24, 0.26], [0.24, 0.26]].map(([dx, dz], i) => (
          <group key={i} position={[dx, -0.02, dz]}>
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.21, 0.21, 0.78, 14]} />
              <meshStandardMaterial color={i % 2 === 0 ? '#dc2626' : '#f59e0b'} roughness={0.38} metalness={0.45} emissive={glow} emissiveIntensity={glowInt} />
            </mesh>
            <mesh position={[0, 0.16, 0]}>
              <cylinderGeometry args={[0.22, 0.22, 0.05, 14]} />
              <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.6} />
            </mesh>
            <mesh position={[0, -0.16, 0]}>
              <cylinderGeometry args={[0.22, 0.22, 0.05, 14]} />
              <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.6} />
            </mesh>
          </group>
        ))}
      </group>
    );
  }

  if (req === 'cold' || loc.temperature_max <= 10) {
    return (
      <group>
        <EuroPallet />
        {[[0, -0.18, -0.36], [0, -0.18, 0.38], [0, 0.26, -0.36], [0, 0.26, 0.38]]
          .slice(0, fillRatio > 0.45 ? 4 : 2)
          .map(([bx, by, bz], i) => (
            <group key={i} position={[bx, by, bz]}>
              <RoundedBox args={[0.92, 0.4, 0.68]} radius={0.04} smoothness={2} castShadow receiveShadow>
                <meshStandardMaterial color="#0284c7" roughness={0.35} metalness={0.18} emissive={glow} emissiveIntensity={glowInt} />
              </RoundedBox>
              <mesh position={[0, 0.21, 0]}>
                <boxGeometry args={[0.96, 0.045, 0.72]} />
                <meshStandardMaterial color="#e0f2fe" roughness={0.4} />
              </mesh>
            </group>
          ))}
      </group>
    );
  }

  if (cat.includes('electronic') || cat.includes('office')) {
    return (
      <group>
        <EuroPallet />
        <mesh position={[0, -0.17, -0.4]} castShadow receiveShadow>
          <boxGeometry args={[0.94, 0.44, 0.76]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.52} emissive={glow} emissiveIntensity={glowInt} />
        </mesh>
        <mesh position={[0, -0.17, 0.42]} castShadow receiveShadow>
          <boxGeometry args={[0.94, 0.44, 0.76]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.55} emissive={glow} emissiveIntensity={glowInt} />
        </mesh>
        {fillRatio > 0.32 && (
          <>
            <mesh position={[-0.22, 0.22, -0.35]} castShadow>
              <boxGeometry args={[0.45, 0.32, 0.66]} />
              <meshStandardMaterial color="#334155" roughness={0.45} emissive={glow} emissiveIntensity={glowInt} />
            </mesh>
            <mesh position={[0.25, 0.22, -0.35]} castShadow>
              <boxGeometry args={[0.43, 0.32, 0.66]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.48} />
            </mesh>
          </>
        )}
        {fillRatio > 0.52 && (
          <mesh position={[0, 0.23, 0.4]} castShadow>
            <boxGeometry args={[0.88, 0.34, 0.68]} />
            <meshStandardMaterial color="#1e293b" roughness={0.45} />
          </mesh>
        )}
        <mesh position={[0.475, -0.12, 0.42]}>
          <boxGeometry args={[0.015, 0.14, 0.2]} />
          <meshStandardMaterial color="#f8fafc" />
        </mesh>
        <mesh position={[-0.475, -0.12, -0.4]}>
          <boxGeometry args={[0.015, 0.14, 0.2]} />
          <meshStandardMaterial color="#38bdf8" />
        </mesh>
      </group>
    );
  }

  const boxColors = ['#c99660', '#b8824d', '#d1a16d', '#a87443'];
  const layers = fillRatio > 0.6 ? 2 : 1;
  return (
    <group>
      <EuroPallet />
      {[
        [-0.24, -0.16, -0.42, 0.46, 0.46, 0.72, 0],
        [0.24, -0.16, -0.42, 0.46, 0.46, 0.72, 1],
        [-0.24, -0.16, 0.4, 0.46, 0.46, 0.72, 2],
        [0.24, -0.16, 0.4, 0.46, 0.46, 0.72, 3],
      ].map(([bx, by, bz, bw, bh, bd, ci], i) => (
        <group key={i} position={[bx, by, bz]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[bw, bh, bd]} />
            <meshStandardMaterial color={boxColors[ci]} roughness={0.82} emissive={glow} emissiveIntensity={glowInt} />
          </mesh>
          <mesh position={[0, bh / 2 + 0.005, 0]}>
            <boxGeometry args={[0.09, 0.01, bd - 0.04]} />
            <meshStandardMaterial color="#f5e1c0" roughness={0.6} />
          </mesh>
          <mesh position={[0, 0.04, bz > 0 ? bd / 2 + 0.006 : -(bd / 2 + 0.006)]}>
            <boxGeometry args={[0.18, 0.12, 0.01]} />
            <meshStandardMaterial color="#f8fafc" />
          </mesh>
        </group>
      ))}
      {layers === 2 && (
        <group>
          <mesh position={[-0.22, 0.27, -0.25]} castShadow>
            <boxGeometry args={[0.45, 0.38, 0.9]} />
            <meshStandardMaterial color="#be8954" roughness={0.84} emissive={glow} emissiveIntensity={glowInt} />
          </mesh>
          <mesh position={[0.25, 0.25, 0.2]} castShadow>
            <boxGeometry args={[0.44, 0.34, 0.85]} />
            <meshStandardMaterial color="#cf9f6c" roughness={0.82} />
          </mesh>
          {fillRatio > 0.8 && (
            <mesh position={[0, 0.05, 0]}>
              <boxGeometry args={[1.02, 0.9, 1.66]} />
              <meshStandardMaterial color="#e2e8f0" opacity={0.14} transparent roughness={0.12} metalness={0.1} />
            </mesh>
          )}
        </group>
      )}
    </group>
  );
};

/** Full steel ceiling roof trusses, complete exterior roof decking, skylights, and rooftop HVAC units */
const WarehouseRoofStructure: React.FC<{
  width: number;
  showRoof: boolean;
  liveRef: React.MutableRefObject<AutomationState | null>;
  lightsIntensity: number;
}> = ({ width, showRoof, liveRef, lightsIntensity }) => {
  const halfW = width / 2;
  const trussXs = [-32, -24, -16, -8, 0, 8, 16, 24, 32].filter((x) => Math.abs(x) <= halfW + 4);
  return (
    <group>
      {/* Steel roof trusses spanning full interior ceiling */}
      {trussXs.map((tx, i) => (
        <group key={i} position={[tx, 11.4, -1.25]}>
          <mesh>
            <boxGeometry args={[0.24, 0.24, 31.1]} />
            <meshStandardMaterial color="#334155" roughness={0.42} metalness={0.72} />
          </mesh>
          <mesh position={[0, 0.95, 0]}>
            <boxGeometry args={[0.26, 0.24, 31.1]} />
            <meshStandardMaterial color="#475569" roughness={0.42} metalness={0.72} />
          </mesh>
          {[-14, -9, -4, 1, 6, 11, 14].map((sz, j) => (
            <mesh key={j} position={[0, 0.48, sz]}>
              <boxGeometry args={[0.14, 0.95, 0.14]} />
              <meshStandardMaterial color="#475569" roughness={0.5} metalness={0.68} />
            </mesh>
          ))}
        </group>
      ))}
      {/* Longitudinal purlins */}
      {[-13, -7, -1, 5, 11].map((pz, i) => (
        <mesh key={i} position={[0, 12.25, pz]}>
          <boxGeometry args={[76, 0.18, 0.2]} />
          <meshStandardMaterial color="#2c3a50" roughness={0.48} metalness={0.65} />
        </mesh>
      ))}
      {/* Fully Enclosed Roof Deck + Standing Seams + Rooftop HVAC & Skylights */}
      {showRoof && (
        <group>
          <mesh position={[0, 12.55, -1.25]} castShadow receiveShadow>
            <boxGeometry args={[76.6, 0.34, 32.0]} />
            <meshStandardMaterial color="#1f293b" roughness={0.68} metalness={0.42} />
          </mesh>
          {/* Parapet coping edge trim around all 4 sides */}
          <mesh position={[0, 12.95, 14.55]}><boxGeometry args={[76.8, 0.52, 0.55]} /><meshStandardMaterial color="#334155" roughness={0.45} metalness={0.55} /></mesh>
          <mesh position={[0, 12.95, -17.05]}><boxGeometry args={[76.8, 0.52, 0.55]} /><meshStandardMaterial color="#334155" roughness={0.45} metalness={0.55} /></mesh>
          <mesh position={[-38.1, 12.95, -1.25]}><boxGeometry args={[0.55, 0.52, 32.1]} /><meshStandardMaterial color="#334155" roughness={0.45} metalness={0.55} /></mesh>
          <mesh position={[38.1, 12.95, -1.25]}><boxGeometry args={[0.55, 0.52, 32.1]} /><meshStandardMaterial color="#334155" roughness={0.45} metalness={0.55} /></mesh>
          {/* Standing-seam roof ridges */}
          {Array.from({ length: 19 }).map((_, i) => (
            <mesh key={i} position={[-35 + i * 3.9, 12.74, -1.25]}>
              <boxGeometry args={[0.14, 0.08, 31.4]} />
              <meshStandardMaterial color="#334155" metalness={0.6} roughness={0.5} />
            </mesh>
          ))}
          {/* Rooftop Skylights */}
          {[-20, -6, 8, 22].map((sx, i) => (
            <group key={i} position={[sx, 12.78, -5.5]}>
              <mesh>
                <boxGeometry args={[6.8, 0.2, 4.4]} />
                <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.6} />
              </mesh>
              <mesh position={[0, 0.12, 0]}>
                <boxGeometry args={[6.2, 0.08, 3.8]} />
                <meshStandardMaterial color="#bae6fd" emissive="#7dd3fc" emissiveIntensity={0.45} opacity={0.78} transparent />
              </mesh>
            </group>
          ))}
          {/* Spinning Rooftop HVAC Units & Exhaust Turbines */}
          <LiveRoofFans liveRef={liveRef} />
        </group>
      )}
      {/* Suspended High-Bay Industrial LED Light Fixtures */}
      {[-21, -7, 7, 21].map((lx) =>
        [-8.5, 2.5, 10.2].map((lz) => (
          <group key={`${lx}-${lz}`} position={[lx, 9.7, lz]}>
            <mesh position={[0, 0.85, 0]}>
              <cylinderGeometry args={[0.025, 0.025, 1.7, 6]} />
              <meshStandardMaterial color="#475569" />
            </mesh>
            <mesh>
              <boxGeometry args={[2.8, 0.12, 0.72]} />
              <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.7} />
            </mesh>
            <mesh position={[0, -0.07, 0]}>
              <boxGeometry args={[2.55, 0.03, 0.58]} />
              <meshStandardMaterial
                color={lightsIntensity > 0.08 ? '#f0f9ff' : '#1e293b'}
                emissive={lightsIntensity > 0.08 ? '#e0f2fe' : '#000000'}
                emissiveIntensity={lightsIntensity * 2.0}
              />
            </mesh>
          </group>
        ))
      )}
    </group>
  );
};

/** Realistic packing desk with steel legs, laminate top, dual glowing monitors, scanner & boxes */
const PackingTableUnit: React.FC<{ position: [number, number, number]; onSelect: () => void }> = ({ position, onSelect }) => (
  <group
    position={position}
    onPointerOver={(e) => { e.stopPropagation(); setPointer(true); }}
    onPointerOut={() => setPointer(false)}
    onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); onSelect(); }}
  >
    {/* Wood/laminate workbench top */}
    <mesh position={[0, 0.92, 0]} castShadow receiveShadow>
      <boxGeometry args={[2.3, 0.09, 1.05]} />
      <meshStandardMaterial color="#a67c52" roughness={0.62} />
    </mesh>
    {/* Steel frame legs */}
    {[[-1.05, -0.44], [1.05, -0.44], [-1.05, 0.44], [1.05, 0.44]].map(([lx, lz], i) => (
      <mesh key={i} position={[lx, 0.46, lz]} castShadow>
        <boxGeometry args={[0.08, 0.92, 0.08]} />
        <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.7} />
      </mesh>
    ))}
    {/* Lower shelf */}
    <mesh position={[0, 0.28, 0]}>
      <boxGeometry args={[2.1, 0.05, 0.88]} />
      <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.55} />
    </mesh>
    {/* Overhead carton shelf riser */}
    {[-1.05, 1.05].map((rx, i) => (
      <mesh key={i} position={[rx, 1.55, -0.42]}>
        <boxGeometry args={[0.07, 1.25, 0.07]} />
        <meshStandardMaterial color="#1e293b" metalness={0.7} />
      </mesh>
    ))}
    <mesh position={[0, 1.98, -0.34]}>
      <boxGeometry args={[2.25, 0.06, 0.48]} />
      <meshStandardMaterial color="#334155" metalness={0.6} />
    </mesh>
    {/* Flat cardboard box stack on overhead shelf */}
    <mesh position={[-0.4, 2.15, -0.32]} castShadow>
      <boxGeometry args={[0.85, 0.26, 0.4]} />
      <meshStandardMaterial color="#c4925d" roughness={0.85} />
    </mesh>
    {/* Dual glowing computer monitors */}
    <group position={[0.42, 1.32, -0.26]}>
      <mesh position={[0, -0.22, 0]}><boxGeometry args={[0.08, 0.28, 0.08]} /><meshStandardMaterial color="#0f172a" /></mesh>
      <mesh><boxGeometry args={[0.62, 0.36, 0.04]} /><meshStandardMaterial color="#0f172a" /></mesh>
      <mesh position={[0, 0, 0.025]}><planeGeometry args={[0.56, 0.3]} /><meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={1.1} /></mesh>
    </group>
    {/* Weight scale & shipping carton */}
    <mesh position={[-0.48, 0.99, 0.1]}>
      <boxGeometry args={[0.52, 0.05, 0.44]} />
      <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.3} />
    </mesh>
    <mesh position={[-0.48, 1.22, 0.1]} castShadow>
      <boxGeometry args={[0.42, 0.4, 0.36]} />
      <meshStandardMaterial color="#be8954" roughness={0.82} />
    </mesh>
    {/* Service stool on inner rack-facing side (clear of conveyor) */}
    <mesh position={[0, 0.32, -0.78]}>
      <cylinderGeometry args={[0.04, 0.25, 0.56, 10]} />
      <meshStandardMaterial color="#0f172a" metalness={0.6} />
    </mesh>
    <mesh position={[0, 0.62, -0.78]}>
      <cylinderGeometry args={[0.22, 0.22, 0.08, 14]} />
      <meshStandardMaterial color="#1e293b" roughness={0.8} />
    </mesh>
  </group>
);

/** Raised glass-walled Warehouse Supervisor Office Mezzanine */
const SupervisorOffice: React.FC<{ position: [number, number, number]; onSelect: () => void }> = ({ position, onSelect }) => (
  <group
    position={position}
    onPointerOver={(e) => { e.stopPropagation(); setPointer(true); }}
    onPointerOut={() => setPointer(false)}
    onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); onSelect(); }}
  >
    {/* Steel frame base */}
    <mesh position={[0, 0.12, 0]} receiveShadow>
      <boxGeometry args={[7.4, 0.24, 5.2]} />
      <meshStandardMaterial color="#334155" roughness={0.55} metalness={0.6} />
    </mesh>
    {/* Roof slab */}
    <mesh position={[0, 3.4, 0]} castShadow>
      <boxGeometry args={[7.6, 0.26, 5.4]} />
      <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.65} />
    </mesh>
    {/* Solid back walls */}
    <mesh position={[0, 1.75, -2.5]}>
      <boxGeometry args={[7.4, 3.1, 0.16]} />
      <meshStandardMaterial color="#253249" roughness={0.7} />
    </mesh>
    <mesh position={[-3.62, 1.75, 0]}>
      <boxGeometry args={[0.16, 3.1, 5.2]} />
      <meshStandardMaterial color="#253249" roughness={0.7} />
    </mesh>
    {/* Glass front & side curtain walls */}
    <mesh position={[0, 1.9, 2.52]}>
      <boxGeometry args={[7.2, 2.2, 0.08]} />
      <meshStandardMaterial color="#7dd3fc" opacity={0.28} transparent roughness={0.08} metalness={0.4} />
    </mesh>
    <mesh position={[3.62, 1.9, 0]}>
      <boxGeometry args={[0.08, 2.2, 5.0]} />
      <meshStandardMaterial color="#7dd3fc" opacity={0.28} transparent roughness={0.08} metalness={0.4} />
    </mesh>
    {/* Interior desk & glowing dashboards */}
    <mesh position={[-1.2, 0.9, -1.0]}>
      <boxGeometry args={[2.8, 0.1, 1.0]} />
      <meshStandardMaterial color="#9a6b3e" roughness={0.6} />
    </mesh>
    <mesh position={[-1.2, 1.4, -1.25]}>
      <boxGeometry args={[1.1, 0.55, 0.05]} />
      <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={1.2} />
    </mesh>
    {/* Interior office warm ceiling light */}
    <mesh position={[0, 3.22, 0]}>
      <boxGeometry args={[3.4, 0.06, 0.8]} />
      <meshStandardMaterial color="#fef3c7" emissive="#fde68a" emissiveIntensity={1.5} />
    </mesh>
    {/* Signboard */}
    <SignBoard text="OPERATIONS OFFICE" bg="#0f172a" fg="#fbbf24" position={[0, 3.8, 2.7]} size={[4.2, 0.85]} fontSize={44} />
  </group>
);

/** Battery Charging Bay with industrial charger cabinets */
const ChargingStation: React.FC<{
  position: [number, number, number];
  enabled: boolean;
  onSelect: () => void;
}> = ({ position, enabled, onSelect }) => (
  <group
    position={position}
    onPointerOver={(e) => { e.stopPropagation(); setPointer(true); }}
    onPointerOut={() => setPointer(false)}
    onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); onSelect(); }}
  >
    {/* Painted charging pad */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
      <planeGeometry args={[7.2, 3.8]} />
      <meshStandardMaterial color={enabled ? '#eab308' : '#334155'} opacity={0.18} transparent />
    </mesh>
    {[-2.2, 0, 2.2].map((cx, i) => (
      <group key={i} position={[cx, 0, -1.4]}>
        <mesh position={[0, 0.85, 0]} castShadow>
          <boxGeometry args={[0.95, 1.7, 0.72]} />
          <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.65} />
        </mesh>
        <mesh position={[0, 1.35, 0.37]}>
          <boxGeometry args={[0.52, 0.24, 0.03]} />
          <meshStandardMaterial
            color={!enabled ? '#475569' : i === 1 ? '#f59e0b' : '#22c55e'}
            emissive={!enabled ? '#000000' : i === 1 ? '#f59e0b' : '#10b981'}
            emissiveIntensity={enabled ? 1.4 : 0}
          />
        </mesh>
      </group>
    ))}
    <SignBoard text="BATTERY CHARGING" bg="#0f172a" fg={enabled ? '#4ade80' : '#94a3b8'} position={[0, 2.4, -1.72]} size={[3.6, 0.7]} fontSize={42} />
  </group>
);

/** Smoothly animated motorized roll-up dock door */
const AnimatedDockDoor: React.FC<{
  open: boolean;
  width: number;
  height: number;
  zOffset?: number;
  hasWindow?: boolean;
}> = ({ open, width, height, zOffset = 0.1, hasWindow = false }) => {
  const doorRef = useRef<THREE.Group>(null);
  const currentY = useRef(open ? height * 0.96 : 0);
  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const targetY = open ? height * 0.96 : 0;
    currentY.current += (targetY - currentY.current) * (1 - Math.exp(-5.0 * dt));
    if (doorRef.current) {
      doorRef.current.position.y = currentY.current;
      // Scale cleanly into header pocket as door rises so it never pokes through roof
      const openRatio = Math.max(0.04, 1 - currentY.current / height);
      doorRef.current.scale.y = openRatio;
      doorRef.current.visible = openRatio > 0.06;
    }
  });
  return (
    <group ref={doorRef}>
      <mesh position={[0, height / 2, zOffset]}>
        <boxGeometry args={[width, height, 0.22]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.45} metalness={0.55} />
      </mesh>
      {[0.6, 1.3, 2.0, 2.7, 3.4, 4.1].filter((ry) => ry < height).map((ry, i) => (
        <mesh key={i} position={[0, ry, zOffset + 0.13]}>
          <boxGeometry args={[width - 0.1, 0.06, 0.04]} />
          <meshStandardMaterial color="#475569" />
        </mesh>
      ))}
      {hasWindow && (
        <mesh position={[0, 2.6, zOffset + 0.14]}>
          <boxGeometry args={[1.4, 0.35, 0.03]} />
          <meshStandardMaterial color="#0f172a" roughness={0.15} metalness={0.85} />
        </mesh>
      )}
    </group>
  );
};

/** Realistic Dock Bay Wall with smoothly animated motorized doors for Dock 01 & Dock 02 */
const LoadingDockWall: React.FC<{
  dock1Open: boolean;
  dock2Open: boolean;
  onSelect: () => void;
}> = ({ dock1Open, dock2Open, onSelect }) => (
  <group
    position={[19.5, 0, 14.3]}
    onPointerOver={(e) => { e.stopPropagation(); setPointer(true); }}
    onPointerOut={() => setPointer(false)}
    onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); onSelect(); }}
  >
    {/* Exterior asphalt truck apron */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-6, -0.02, 8.6]} receiveShadow>
      <planeGeometry args={[52, 16.5]} />
      <meshStandardMaterial color="#141821" roughness={0.95} />
    </mesh>
    {/* Yellow truck backing lane stripes */}
    {[-1.8, 1.8].map((lx, i) => (
      <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[lx, 0.0, 6.2]}>
        <planeGeometry args={[0.16, 11.5]} />
        <meshStandardMaterial color="#eab308" opacity={0.8} transparent />
      </mesh>
    ))}
    {/* Solid concrete dock facade flanking Dock 01 and Dock 02 */}
    <mesh position={[-5.2, 2.75, 0]}>
      <boxGeometry args={[6.4, 5.5, 0.36]} />
      <meshStandardMaterial color="#253249" roughness={0.82} />
    </mesh>
    <mesh position={[3.25, 2.75, 0]}>
      <boxGeometry args={[2.9, 5.5, 0.36]} />
      <meshStandardMaterial color="#253249" roughness={0.82} />
    </mesh>
    <mesh position={[10.8, 2.75, 0]}>
      <boxGeometry args={[5.0, 5.5, 0.36]} />
      <meshStandardMaterial color="#253249" roughness={0.82} />
    </mesh>
    <mesh position={[1.4, 4.95, 0]}>
      <boxGeometry args={[22.0, 1.8, 0.42]} />
      <meshStandardMaterial color="#1f2c42" roughness={0.82} />
    </mesh>
    {/* Dock 1 portal frame (OPEN bay for trailer!) */}
    {[-1.85, 1.85].map((px, i) => (
      <mesh key={i} position={[px, 2.15, 0]} castShadow>
        <boxGeometry args={[0.42, 4.3, 0.55]} />
        <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.5} />
      </mesh>
    ))}
    <mesh position={[0, 4.2, 0]}>
      <boxGeometry args={[4.1, 0.45, 0.58]} />
      <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.5} />
    </mesh>
    {/* Black rubber dock bumpers */}
    {[-1.3, 1.3].map((bx, i) => (
      <mesh key={i} position={[bx, 0.9, 0.36]}>
        <boxGeometry args={[0.4, 0.65, 0.25]} />
        <meshStandardMaterial color="#090c12" roughness={0.95} />
      </mesh>
    ))}
    {/* Dock seal cushion foam */}
    <mesh position={[0, 2.4, 0.3]}>
      <boxGeometry args={[3.2, 3.0, 0.14]} />
      <meshStandardMaterial color="#0f172a" opacity={0.35} transparent />
    </mesh>
    {/* Hydraulic steel dock leveler ramp */}
    <mesh position={[0, 0.56, 0.15]} rotation={[0.08, 0, 0]}>
      <boxGeometry args={[2.3, 0.09, 2.5]} />
      <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.8} />
    </mesh>
    {/* Dock 1 motorized roll-up door */}
    <AnimatedDockDoor open={dock1Open} width={3.5} height={4.1} zOffset={0.1} />
    {/* Dock safety light (Green = Open/Active, Red = Shut/Sealed) */}
    <mesh position={[2.25, 2.9, 0.35]}>
      <cylinderGeometry args={[0.14, 0.14, 0.12, 12]} />
      <meshStandardMaterial
        color={dock1Open ? '#22c55e' : '#ef4444'}
        emissive={dock1Open ? '#10b981' : '#dc2626'}
        emissiveIntensity={1.8}
      />
    </mesh>
    <SignBoard text="DOCK 01" bg="#0f172a" fg="#38bdf8" position={[0, 4.9, 0.32]} size={[2.8, 0.72]} fontSize={58} />

    {/* Dock 2 (Smoothly animated sectional roll-up door!) */}
    <group position={[6.5, 0, 0]}>
      <AnimatedDockDoor open={dock2Open} width={3.9} height={4.5} zOffset={0.0} hasWindow />
      <mesh position={[2.1, 2.9, 0.32]}>
        <cylinderGeometry args={[0.14, 0.14, 0.12, 12]} />
        <meshStandardMaterial
          color={dock2Open ? '#22c55e' : '#ef4444'}
          emissive={dock2Open ? '#10b981' : '#dc2626'}
          emissiveIntensity={1.6}
        />
      </mesh>
      <SignBoard text="DOCK 02" bg="#0f172a" fg="#f59e0b" position={[0, 4.95, 0.32]} size={[2.8, 0.72]} fontSize={68} />
    </group>
  </group>
);

/** Symmetrical truck wheel with chrome rim, axle hub, and 8 lug nuts on BOTH faces */
const TruckWheel: React.FC<{ pos: [number, number, number]; dual?: boolean }> = ({ pos, dual = false }) => {
  const rimY = dual ? 0.22 : 0.14;
  return (
    <group position={pos} rotation={[0, 0, Math.PI / 2]}>
      <mesh castShadow>
        <cylinderGeometry args={[0.53, 0.53, dual ? 0.44 : 0.28, 22]} />
        <meshStandardMaterial color="#11151d" roughness={0.92} metalness={0.05} />
      </mesh>
      {[1, -1].map((side) => (
        <group key={side}>
          {/* Chrome outer rim */}
          <mesh position={[0, rimY * side, 0]}>
            <cylinderGeometry args={[0.31, 0.31, 0.05, 18]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.18} metalness={0.92} />
          </mesh>
          {/* Hub axle cap */}
          <mesh position={[0, (rimY + 0.03) * side, 0]}>
            <cylinderGeometry args={[0.12, 0.14, 0.07, 12]} />
            <meshStandardMaterial color="#64748b" roughness={0.3} metalness={0.85} />
          </mesh>
          {/* Lug nuts ring */}
          {Array.from({ length: 8 }).map((_, li) => {
            const a = (li / 8) * Math.PI * 2;
            return (
              <mesh key={li} position={[Math.cos(a) * 0.21, (rimY + 0.025) * side, Math.sin(a) * 0.21]}>
                <cylinderGeometry args={[0.022, 0.022, 0.04, 6]} />
                <meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.15} />
              </mesh>
            );
          })}
        </group>
      ))}
    </group>
  );
};

const DockTrailer: React.FC<{ position: [number, number, number]; onSelect: () => void }> = ({ position, onSelect }) => (
  <group
    position={position}
    onPointerOver={(e) => { e.stopPropagation(); setPointer(true); }}
    onPointerOut={() => setPointer(false)}
    onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); onSelect(); }}
  >
    {/* ===== 53ft Refrigerated Box Trailer ===== */}
    <group position={[0, 0, -0.6]}>
      {/* Main insulated white body */}
      <mesh position={[0, 2.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.6, 2.78, 9.4]} />
        <meshStandardMaterial color="#f1f5f9" roughness={0.36} metalness={0.18} />
      </mesh>
      {/* Brushed aluminum corner extrusion rails */}
      {[[-1.31, 1.15], [1.31, 1.15], [-1.31, 3.9], [1.31, 3.9]].map(([rx, ry], i) => (
        <mesh key={i} position={[rx, ry, 0]}>
          <boxGeometry args={[0.08, 0.08, 9.45]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.28} metalness={0.8} />
        </mesh>
      ))}
      {/* Subtle vertical side panel seams */}
      {Array.from({ length: 11 }).map((_, i) => (
        <group key={i}>
          <mesh position={[-1.305, 2.52, -4.0 + i * 0.8]}>
            <boxGeometry args={[0.015, 2.66, 0.03]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.3} />
          </mesh>
          <mesh position={[1.305, 2.52, -4.0 + i * 0.8]}>
            <boxGeometry args={[0.015, 2.66, 0.03]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.3} />
          </mesh>
        </group>
      ))}
      {/* Aerodynamic lower side skirts */}
      {[-1.24, 1.24].map((sx, i) => (
        <mesh key={i} position={[sx, 0.82, 0.4]} castShadow>
          <boxGeometry args={[0.06, 0.62, 4.9]} />
          <meshStandardMaterial color="#1e293b" roughness={0.48} metalness={0.35} />
        </mesh>
      ))}
      {/* Amber LED side marker lights */}
      {[-3.8, -1.2, 1.4, 3.9].map((lz, i) => (
        <group key={i}>
          <mesh position={[-1.32, 1.18, lz]}><boxGeometry args={[0.02, 0.08, 0.16]} /><meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={1.6} /></mesh>
          <mesh position={[1.32, 1.18, lz]}><boxGeometry args={[0.02, 0.08, 0.16]} /><meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={1.6} /></mesh>
        </group>
      ))}
      {/* Trailer orange livery stripes */}
      {[-1.31, 1.31].map((sx, i) => (
        <mesh key={i} position={[sx, 1.62, 0]}>
          <boxGeometry args={[0.02, 0.24, 9.0]} />
          <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.2} />
        </mesh>
      ))}
      {/* Livery brand signage on both sides */}
      <SignBoard text="STOWRITHM LOGISTICS" bg="#0f172a" fg="#fbbf24" position={[-1.32, 2.55, 0]} rotation={[0, -Math.PI / 2, 0]} size={[5.8, 0.92]} fontSize={40} />
      <SignBoard text="STOWRITHM LOGISTICS" bg="#0f172a" fg="#fbbf24" position={[1.32, 2.55, 0]} rotation={[0, Math.PI / 2, 0]} size={[5.8, 0.92]} fontSize={40} />
      {/* Front nose refrigeration unit (Thermo-King style) */}
      <group position={[0, 2.85, 4.92]}>
        <RoundedBox args={[1.65, 1.55, 0.56]} radius={0.1} smoothness={2} castShadow>
          <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.3} />
        </RoundedBox>
        <mesh position={[0, 0.15, 0.29]}>
          <boxGeometry args={[1.28, 0.82, 0.04]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} metalness={0.6} />
        </mesh>
        <mesh position={[0.58, -0.46, 0.29]}>
          <boxGeometry args={[0.14, 0.1, 0.03]} />
          <meshStandardMaterial color="#22c55e" emissive="#10b981" emissiveIntensity={1.6} />
        </mesh>
      </group>
      {/* Steel undercarriage chassis beams & landing gear legs */}
      <mesh position={[0, 1.04, 0]}><boxGeometry args={[1.8, 0.18, 8.8]} /><meshStandardMaterial color="#111827" roughness={0.6} metalness={0.6} /></mesh>
      {[-0.85, 0.85].map((gx, i) => (
        <mesh key={i} position={[gx, 0.62, 2.75]}><boxGeometry args={[0.14, 0.86, 0.14]} /><meshStandardMaterial color="#1e293b" metalness={0.7} /></mesh>
      ))}
      {/* Rear mudflaps & tandem trailer dual axles */}
      {[-1.18, 1.18].map((mx, i) => (
        <mesh key={i} position={[mx, 0.42, -4.35]}>
          <boxGeometry args={[0.52, 0.62, 0.04]} />
          <meshStandardMaterial color="#0b0f18" roughness={0.95} />
        </mesh>
      ))}
      <TruckWheel pos={[-1.18, 0.53, -2.55]} dual />
      <TruckWheel pos={[1.18, 0.53, -2.55]} dual />
      <TruckWheel pos={[-1.18, 0.53, -3.75]} dual />
      <TruckWheel pos={[1.18, 0.53, -3.75]} dual />
    </group>

    {/* ===== Heavy-Duty Tractor Cab (Long-Hood Sleeper) ===== */}
    <group position={[0, 0, 5.9]}>
      {/* Steel ladder frame rails */}
      {[-0.45, 0.45].map((fx, i) => (
        <mesh key={i} position={[fx, 0.84, -0.35]}><boxGeometry args={[0.14, 0.24, 5.0]} /><meshStandardMaterial color="#111827" metalness={0.7} roughness={0.5} /></mesh>
      ))}
      {/* Fifth-wheel hitch plate */}
      <mesh position={[0, 1.05, -1.6]}><cylinderGeometry args={[0.52, 0.52, 0.12, 16]} /><meshStandardMaterial color="#334155" metalness={0.8} roughness={0.4} /></mesh>
      {/* Main Sleeper Cab shell */}
      <RoundedBox args={[2.38, 2.02, 2.25]} radius={0.14} smoothness={3} position={[0, 2.15, -0.15]} castShadow>
        <meshStandardMaterial color="#f8fafc" roughness={0.28} metalness={0.32} />
      </RoundedBox>
      {/* Aerodynamic Roof Fairing smoothly bridging to trailer height */}
      <mesh position={[0, 3.45, -0.35]} rotation={[0.28, 0, 0]} castShadow>
        <boxGeometry args={[2.34, 0.88, 1.95]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.28} metalness={0.3} />
      </mesh>
      {/* Cab side dark accent stripe */}
      {[-1.2, 1.2].map((sx, i) => (
        <mesh key={i} position={[sx, 1.62, -0.15]}>
          <boxGeometry args={[0.02, 0.22, 2.15]} />
          <meshStandardMaterial color="#f59e0b" />
        </mesh>
      ))}
      {/* 5 Glowing Amber Roof Clearance Marker Lights */}
      {[-0.78, -0.39, 0, 0.39, 0.78].map((rx, i) => (
        <mesh key={i} position={[rx, 3.22, 0.92]}>
          <boxGeometry args={[0.14, 0.06, 0.08]} />
          <meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={2.0} />
        </mesh>
      ))}
      {/* Wrap-around sloped dark windshield + wipers */}
      <mesh position={[0, 2.48, 0.97]} rotation={[-0.14, 0, 0]}>
        <boxGeometry args={[2.08, 0.82, 0.06]} />
        <meshStandardMaterial color="#0b1220" roughness={0.08} metalness={0.92} />
      </mesh>
      {[-0.42, 0.42].map((wx, i) => (
        <mesh key={i} position={[wx, 2.16, 1.04]} rotation={[0, 0, -0.22]}>
          <boxGeometry args={[0.62, 0.035, 0.02]} />
          <meshStandardMaterial color="#0f172a" />
        </mesh>
      ))}
      {/* Side cab windows */}
      {[-1.2, 1.2].map((sx, i) => (
        <mesh key={i} position={[sx, 2.42, 0.26]}>
          <boxGeometry args={[0.03, 0.68, 0.96]} />
          <meshStandardMaterial color="#0b1220" roughness={0.1} metalness={0.9} />
        </mesh>
      ))}
      {/* Aerodynamic Engine Hood */}
      <RoundedBox args={[1.92, 1.18, 1.95]} radius={0.16} smoothness={3} position={[0, 1.56, 1.65]} castShadow>
        <meshStandardMaterial color="#f8fafc" roughness={0.28} metalness={0.34} />
      </RoundedBox>
      {/* Front wheel fenders */}
      {[-1.08, 1.08].map((fx, i) => (
        <RoundedBox key={i} args={[0.52, 0.66, 1.48]} radius={0.18} position={[fx, 1.08, 1.72]} castShadow>
          <meshStandardMaterial color="#f8fafc" roughness={0.3} metalness={0.3} />
        </RoundedBox>
      ))}
      {/* Chrome Grille Frame + Horizontal Slats */}
      <mesh position={[0, 1.54, 2.63]}>
        <boxGeometry args={[1.38, 0.88, 0.06]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.16} metalness={0.92} />
      </mesh>
      <mesh position={[0, 1.54, 2.65]}>
        <boxGeometry args={[1.24, 0.74, 0.04]} />
        <meshStandardMaterial color="#0f172a" roughness={0.6} />
      </mesh>
      {[-0.24, -0.08, 0.08, 0.24].map((gy, i) => (
        <mesh key={i} position={[0, 1.54 + gy, 2.67]}>
          <boxGeometry args={[1.22, 0.045, 0.03]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.15} metalness={0.95} />
        </mesh>
      ))}
      {/* Heavy Chrome Front Bumper + Commercial Registration Plate + Fog Lights */}
      <RoundedBox args={[2.52, 0.44, 0.34]} radius={0.06} position={[0, 0.72, 2.62]} castShadow>
        <meshStandardMaterial color="#cbd5e1" roughness={0.18} metalness={0.92} />
      </RoundedBox>
      <SignBoard text="TN 72 CA 0514" bg="#facc15" fg="#0f172a" position={[0, 0.72, 2.81]} size={[0.88, 0.22]} fontSize={44} />
      {[-0.9, 0.9].map((hx, i) => (
        <group key={i}>
          {/* Projector headlights */}
          <mesh position={[hx, 1.24, 2.62]}>
            <boxGeometry args={[0.36, 0.2, 0.06]} />
            <meshStandardMaterial color="#fef9c3" emissive="#fef08a" emissiveIntensity={2.2} />
          </mesh>
          {/* Bumper fog lamps */}
          <mesh position={[hx, 0.72, 2.8]}>
            <boxGeometry args={[0.2, 0.1, 0.04]} />
            <meshStandardMaterial color="#e0f2fe" emissive="#7dd3fc" emissiveIntensity={1.6} />
          </mesh>
        </group>
      ))}
      {/* Dual Vertical Chrome Exhaust Stacks behind cab */}
      {[-1.24, 1.24].map((ex, i) => (
        <group key={i} position={[ex, 2.35, -1.08]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.075, 0.075, 2.6, 12]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.14} metalness={0.95} />
          </mesh>
          <mesh position={[0, 1.32, -0.05]} rotation={[-0.4, 0, 0]}>
            <cylinderGeometry args={[0.075, 0.075, 0.28, 12]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.14} metalness={0.95} />
          </mesh>
        </group>
      ))}
      {/* Cylindrical Chrome Diesel Fuel Tanks & Entry Steps */}
      {[-1.12, 1.12].map((tx, i) => (
        <group key={i}>
          <mesh position={[tx, 0.76, -0.25]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.28, 0.28, 1.35, 16]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.22} metalness={0.9} />
          </mesh>
          <mesh position={[tx > 0 ? 1.2 : -1.2, 0.62, 0.72]}>
            <boxGeometry args={[0.24, 0.06, 0.52]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.8} />
          </mesh>
        </group>
      ))}
      {/* West-Coast Chrome Side Mirrors on Brackets */}
      {[-1.46, 1.46].map((mx, i) => (
        <group key={i} position={[mx, 2.34, 0.66]}>
          <mesh><boxGeometry args={[0.14, 0.62, 0.1]} /><meshStandardMaterial color="#1e293b" metalness={0.6} /></mesh>
          <mesh position={[mx > 0 ? -0.18 : 0.18, 0.22, 0]}><boxGeometry args={[0.32, 0.04, 0.04]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} /></mesh>
          <mesh position={[mx > 0 ? -0.18 : 0.18, -0.22, 0]}><boxGeometry args={[0.32, 0.04, 0.04]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} /></mesh>
        </group>
      ))}
      {/* 6 Tractor Wheels (2 Steer + 4 Dual Drive) */}
      <TruckWheel pos={[-1.18, 0.53, 1.72]} />
      <TruckWheel pos={[1.18, 0.53, 1.72]} />
      <TruckWheel pos={[-1.18, 0.53, -1.05]} dual />
      <TruckWheel pos={[1.18, 0.53, -1.05]} dual />
      <TruckWheel pos={[-1.18, 0.53, -2.25]} dual />
      <TruckWheel pos={[1.18, 0.53, -2.25]} dual />
    </group>
  </group>
);

const RackFrame: React.FC<{ rack: SceneRack }> = ({ rack }) => {
  const levels = [0.15, 1.72, 3.32, 4.92, 6.5];
  const halfLen = 4.9;
  const halfW = 0.62;
  const posts = [
    [-halfW, -halfLen],
    [halfW, -halfLen],
    [-halfW, 0],
    [halfW, 0],
    [-halfW, halfLen],
    [halfW, halfLen],
  ];
  const uprightColor = rack.zone_code === 'D' ? '#38bdf8' : rack.zone_code === 'C' ? '#4f46e5' : '#2563eb';

  return (
    <group position={[rack.x_origin, 0, rack.z_origin]}>
      {/* Safety yellow corner bollards */}
      {[[-0.78, halfLen + 0.16], [0.78, halfLen + 0.16]].map(([bx, bz], bi) => (
        <mesh key={bi} position={[bx, 0.48, bz]}>
          <cylinderGeometry args={[0.075, 0.085, 0.96, 10]} />
          <meshStandardMaterial color="#f59e0b" roughness={0.4} metalness={0.4} />
        </mesh>
      ))}
      {posts.map(([px, pz], idx) => (
        <mesh key={idx} position={[px, 3.35, pz]} castShadow>
          <boxGeometry args={[0.11, 6.7, 0.11]} />
          <meshStandardMaterial color={uprightColor} roughness={0.42} metalness={0.62} />
        </mesh>
      ))}
      {levels.map((ly, li) => (
        <group key={li} position={[0, ly, 0]}>
          {[-halfW, halfW].map((bx, bi) => (
            <mesh key={bi} position={[bx, 0, 0]}>
              <boxGeometry args={[0.09, 0.1, 9.9]} />
              <meshStandardMaterial color="#ea580c" roughness={0.45} metalness={0.5} />
            </mesh>
          ))}
          {li < 4 && (
            <mesh position={[0, -0.02, 0]} receiveShadow>
              <boxGeometry args={[1.22, 0.04, 9.75]} />
              <meshStandardMaterial color="#1e293b" roughness={0.7} metalness={0.35} />
            </mesh>
          )}
        </group>
      ))}
      {/* Diagonal end-frame cross bracing */}
      <mesh position={[0, 2.5, halfLen]} rotation={[0, 0, 0.72]}>
        <boxGeometry args={[1.65, 0.06, 0.06]} />
        <meshStandardMaterial color={uprightColor} metalness={0.6} />
      </mesh>
      <mesh position={[0, 4.1, halfLen]} rotation={[0, 0, -0.72]}>
        <boxGeometry args={[1.65, 0.06, 0.06]} />
        <meshStandardMaterial color={uprightColor} metalness={0.6} />
      </mesh>
      {/* Crisp rack code sign plate */}
      <SignBoard text={rack.rack_code} bg="#0f172a" fg="#f8fafc" position={[0, 6.95, halfLen + 0.08]} size={[1.45, 0.42]} fontSize={72} />
    </group>
  );
};

/** Strict interior bounding box kept inside all 4 walls, floor & steel ceiling trusses */
function clampCameraInside(camera: THREE.Camera, controls: any) {
  // Inner wall faces: X = ±37.22, back Z = -16.52, front Z = +14.05, floor Y = 0, trusses Y = 11.4
  camera.position.x = Math.max(-35.6, Math.min(35.6, camera.position.x));
  camera.position.y = Math.max(1.15, Math.min(10.35, camera.position.y));
  camera.position.z = Math.max(-15.0, Math.min(12.7, camera.position.z));
  if (controls) {
    controls.target.x = Math.max(-32.5, Math.min(32.5, controls.target.x));
    controls.target.y = Math.max(0.4, Math.min(8.2, controls.target.y));
    controls.target.z = Math.max(-13.5, Math.min(11.4, controls.target.z));
  }
}

const CameraRig: React.FC<{
  preset: string;
  activeCamId: string | null;
  controlsRef: React.RefObject<any>;
  warehouseId?: number;
  focusTarget: [number, number, number] | null;
}> = ({ preset, activeCamId, controlsRef, warehouseId, focusTarget }) => {
  const { camera } = useThree();
  const activeCam = activeCamId ? WAREHOUSE_CAMERAS.find((c) => c.id === activeCamId) : null;
  const isInside = activeCam ? !activeCam.outdoor : preset === 'inside' || preset === 'zoneA' || preset === 'zoneD';

  React.useEffect(() => {
    if (activeCam) {
      camera.position.set(...activeCam.position);
      if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        (camera as THREE.PerspectiveCamera).fov = activeCam.fov;
        (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
      }
      if (controlsRef.current) {
        controlsRef.current.target.set(...activeCam.target);
        controlsRef.current.update();
      }
      camera.lookAt(...activeCam.target);
      return;
    }
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      (camera as THREE.PerspectiveCamera).fov = 40;
      (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
    }
    if (focusTarget) {
      const [fx, fy, fz] = focusTarget;
      camera.position.set(fx - 7, fy + 6.5, fz + 11);
      if (controlsRef.current) {
        controlsRef.current.target.set(fx, fy, fz);
        clampCameraInside(camera, controlsRef.current);
        controlsRef.current.update();
      }
      return;
    }
    const map: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
      overview: { pos: [38, 17, 48], target: [4, 4.5, 4] },
      cutaway: { pos: [26, 21, 39], target: [2, 3.0, 1] },
      inside: { pos: [-29, 7.6, 11.4], target: [4, 2.2, -1] },
      top: { pos: [0, 56, 5], target: [0, 0, 1] },
      dock: { pos: [31, 4.8, 34], target: [19.5, 2.1, 20] },
      zoneA: { pos: [-28, 7.2, 11], target: [-20, 2.4, -2.5] },
      zoneD: { pos: [33, 7.2, 11], target: [24, 2.4, -2.5] },
    };
    const cfg = map[preset] || map.overview;
    camera.position.set(...cfg.pos);
    if (controlsRef.current) {
      controlsRef.current.target.set(...cfg.target);
      if (isInside) clampCameraInside(camera, controlsRef.current);
      controlsRef.current.update();
    }
  }, [preset, activeCam, camera, controlsRef, warehouseId, focusTarget, isInside]);

  // Lock fixed CCTV cameras strictly to their mounted position/angle; clamp Inside free camera within walls
  useFrame(() => {
    if (activeCam) {
      camera.position.set(...activeCam.position);
      camera.lookAt(...activeCam.target);
      return;
    }
    if (isInside) {
      clampCameraInside(camera, controlsRef.current);
    }
  });

  return null;
};

interface Warehouse3DProps {
  scene: SceneData;
  selectedLocationId: number | null;
  onSelectLocation: (loc: SceneLocation) => void;
  highlightRecs?: boolean;
  routeOverlay?: RouteOverlay | null;
  showZoneLabels?: boolean;
  rightInsetPx?: number;
  className?: string;
  cameraWallMode?: 'quad' | 'wall' | null;
  selectedCamId?: string | null;
  onSelectCamId?: (id: string | null) => void;
  nightVision?: boolean;
  onToggleNightVision?: () => void;
  hideToolbar?: boolean;
}

export const Warehouse3D: React.FC<Warehouse3DProps> = ({
  scene,
  selectedLocationId,
  onSelectLocation,
  highlightRecs = true,
  routeOverlay = null,
  showZoneLabels = true,
  rightInsetPx = 0,
  className = 'h-[420px] md:h-[460px]',
  cameraWallMode = null,
  selectedCamId = null,
  onSelectCamId,
  nightVision = false,
  onToggleNightVision,
  hideToolbar = false,
}) => {
  const navigate = useNavigate();
  const controlsRef = useRef<any>(null);
  const concreteTex = useConcreteTexture();
  const toast = useToast();
  const { focusLocationId, setFocusLocationId } = useAppStore();
  // Zero-re-render WebSocket telemetry ref for true 60fps Three.js animation!
  const liveWcsRef = useRef<AutomationState | null>(null);
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoEstop, setAutoEstop] = useState(false);
  const [blockedNodes, setBlockedNodes] = useState<string[]>([]);
  const [showControls, setShowControls] = useState(false);
  const [showCameraPicker, setShowCameraPicker] = useState(false);
  const [internalCamId, setInternalCamId] = useState<string | null>(null);
  const [internalIR, setInternalIR] = useState(false);
  const activeCamId = selectedCamId !== undefined && onSelectCamId ? selectedCamId : internalCamId;
  const setActiveCamId = onSelectCamId ?? setInternalCamId;
  const effectiveIR = onToggleNightVision ? nightVision : internalIR;
  const toggleIR = onToggleNightVision ?? (() => setInternalIR((v) => !v));
  const activeCam = activeCamId ? WAREHOUSE_CAMERAS.find((c) => c.id === activeCamId) || null : null;
  const [energy, setEnergy] = useState<EnergyTelemetry | undefined>(undefined);
  const [systems, setSystems] = useState<FacilitySystems>({
    lights_on: true,
    lights_mode: 'normal',
    lights_brightness: 100,
    conveyor_on: true,
    conveyor_speed: 1.0,
    scanner_gate_on: true,
    dock_01_open: true,
    dock_02_open: false,
    dock_02_trailer_locked: false,
    hvac_on: true,
    cold_setpoint_c: 4.5,
    charging_enabled: true,
  });

  React.useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnect: number | null = null;
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${protocol}://${window.location.host}/api/v1/ws/automation`;

    const applyPayload = (data: AutomationState) => {
      liveWcsRef.current = data;
      setAutoRunning((prev) => (prev === data.running ? prev : data.running));
      setAutoEstop((prev) => (prev === data.estop ? prev : data.estop));
      setBlockedNodes((prev) => {
        const next = data.blocked_nodes || [];
        return prev.join(',') === next.join(',') ? prev : next;
      });
      if (data.systems) {
        const incoming = data.systems;
        setSystems((prev) => (JSON.stringify(prev) === JSON.stringify(incoming) ? prev : incoming));
      }
      if (data.energy) {
        const nextE = data.energy;
        setEnergy((prev) => (prev && prev.power_kw === nextE.power_kw && prev.savings_pct === nextE.savings_pct ? prev : nextE));
      }
    };

    const connect = () => {
      try {
        ws = new WebSocket(url);
        ws.onmessage = (evt) => {
          if (cancelled) return;
          try {
            applyPayload(JSON.parse(evt.data) as AutomationState);
          } catch {
            // ignore bad frame
          }
        };
        ws.onclose = () => {
          if (!cancelled) reconnect = window.setTimeout(connect, 2500);
        };
      } catch {
        // ignore WS constructor error
      }
    };
    connect();
    return () => {
      cancelled = true;
      if (reconnect) clearTimeout(reconnect);
      ws?.close();
    };
  }, []);

  const toggleAutoRun = async () => {
    const action = autoRunning ? 'pause' : 'start';
    try {
      const res = await apiFetch<AutomationState>('/automation/control', {
        method: 'POST',
        body: JSON.stringify({ action, speed: 3, warehouse_id: scene.warehouse.id }),
      });
      liveWcsRef.current = res;
      setAutoRunning(res.running);
      setAutoEstop(res.estop);
      toast.push(res.running ? 'Autonomous fleet running' : 'Autonomous fleet paused', {
        kind: res.running ? 'success' : 'info',
      });
    } catch (e: any) {
      toast.push('Fleet command blocked', { kind: 'warning', detail: e?.message });
    }
  };

  const updateSystem = async (patch: Partial<FacilitySystems>) => {
    const previous = systems;
    setSystems((prev) => ({ ...prev, ...patch }));
    if (liveWcsRef.current?.systems) {
      liveWcsRef.current = {
        ...liveWcsRef.current,
        systems: { ...liveWcsRef.current.systems, ...patch },
      };
    }
    try {
      const res = await apiFetch<AutomationState>('/automation/systems', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      liveWcsRef.current = res;
      if (res.systems) setSystems(res.systems);
      if (res.energy) setEnergy(res.energy);
    } catch (e: any) {
      setSystems(previous);
      if (liveWcsRef.current) liveWcsRef.current = { ...liveWcsRef.current, systems: previous };
      toast.push('Safety interlock or permission blocked change', {
        kind: 'warning',
        detail: e?.message || 'Action refused by facility rules',
      });
    }
  };

  const brightnessNorm = Math.max(0.15, Math.min(1.3, (systems.lights_brightness ?? 100) / 100));
  const lightFactor = !systems.lights_on || systems.lights_mode === 'lights_out'
    ? 0.04
    : systems.lights_mode === 'dim'
      ? Math.max(0.18, brightnessNorm * 0.35)
      : brightnessNorm;
  const [preset, setPreset] = useState('overview');
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [inspected, setInspected] = useState<InspectedEntity | null>(null);
  const [showMoveArrows, setShowMoveArrows] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showRoof, setShowRoof] = useState(true);
  const [focusTarget, setFocusTarget] = useState<[number, number, number] | null>(null);
  const isCutaway = preset === 'cutaway';

  // Control-room keyboard shortcuts (Space: run/pause, R: reset, L: lights-out, Esc: close panels)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        void toggleAutoRun();
      } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
        setFocusTarget(null);
        setShowRoof(true);
        setPreset('overview');
      } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) {
        const nextDark = systems.lights_mode !== 'lights_out';
        void updateSystem({ lights_on: !nextDark, lights_mode: nextDark ? 'lights_out' : 'normal' });
        toast.push(nextDark ? 'Lights-Out enabled' : 'Lights restored', { kind: 'info' });
      } else if (e.key === 'Escape') {
        setShowControls(false);
        setInspected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  React.useEffect(() => {
    if (!focusLocationId) return;
    const loc = scene.locations.find((l) => l.id === focusLocationId);
    if (loc) {
      setPreset('inside');
      setFocusTarget([loc.x, loc.y, loc.z]);
      setInspected({ kind: 'location', data: loc });
      onSelectLocation(loc);
    }
    setFocusLocationId(null);
  }, [focusLocationId, scene.locations, onSelectLocation, setFocusLocationId]);

  const routePoints = useMemo(() => {
    if (!routeOverlay || routeOverlay.coords.length < 2) return null;
    return routeOverlay.coords.map((c) => new THREE.Vector3(c.x, 0.35, c.z));
  }, [routeOverlay]);

  const zoneVisuals = useMemo(() => {
    const palette: Record<string, string> = {
      A: 'bg-emerald-500/95 border-emerald-300/60 text-slate-950',
      B: 'bg-sky-500/95 border-sky-300/60 text-white',
      C: 'bg-amber-500/95 border-amber-300/60 text-slate-950',
      D: 'bg-rose-500/95 border-rose-300/60 text-white',
    };
    return scene.zones.map((z) => {
      const zRacks = scene.racks.filter((r) => r.zone_code === z.code);
      const zLocs = scene.locations.filter((l) => l.zone_code === z.code);
      const xs = zRacks.map((r) => r.x_origin);
      const minX = xs.length ? Math.min(...xs) - 2.1 : -10;
      const maxX = xs.length ? Math.max(...xs) + 2.1 : 10;
      const centerX = (minX + maxX) / 2;
      const width = Math.max(6, maxX - minX);
      const occupied = zLocs.filter((l) => l.items.length > 0).length;
      const units = zLocs.reduce((acc, l) => acc + l.items.reduce((s, it) => s + it.quantity_on_hand, 0), 0);
      return {
        zone: z,
        centerX,
        width,
        total: zLocs.length,
        occupied,
        units,
        badgeCls: palette[z.code] || palette.B,
      };
    });
  }, [scene]);

  const showInsideBadges = preset === 'inside' || preset === 'top' || !showRoof;

  const handleBinClick = (loc: SceneLocation) => {
    setInspected({ kind: 'location', data: loc });
    onSelectLocation(loc);
  };

  return (
    <div className={`relative isolate z-0 w-full rounded-xl overflow-hidden bg-[#080f1c] border border-slate-700/50 ${className}`}>
      <WebGLErrorBoundary
        fallback={
          <WarehouseMap2D
            locations={scene.locations}
            selectedLocationId={selectedLocationId}
            onSelectLocation={(id) => {
              const loc = scene.locations.find((l) => l.id === id);
              if (loc) handleBinClick(loc);
            }}
          />
        }
      >
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [38, 17, 48], fov: 40, near: 0.5, far: 260 }}
        gl={{ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }}
        onPointerMissed={() => setInspected(null)}
      >
        <color attach="background" args={['#08101d']} />
        <fog attach="fog" args={['#08101d', 64, 155]} />

        {/* Architectural studio + controllable high-bay industrial lighting */}
        <ambientLight intensity={0.12 + lightFactor * 0.43} color="#d6e6ff" />
        <hemisphereLight args={['#c2dafb', '#1e293b', 0.1 + lightFactor * 0.68]} />
        {/* Shadow map tuned to 1024x1024 for buttery 60fps performance */}
        <directionalLight
          position={[-28, 38, 26]}
          intensity={0.15 + lightFactor * 1.75}
          color="#fff4e0"
          castShadow
          shadow-mapSize={[1024, 1024]}
          shadow-camera-left={-44}
          shadow-camera-right={44}
          shadow-camera-top={34}
          shadow-camera-bottom={-34}
        />
        <directionalLight position={[32, 24, -18]} intensity={0.1 + lightFactor * 0.75} color="#7dd3fc" />
        <pointLight position={[-18, 9.0, 9]} intensity={lightFactor * 20} distance={34} color="#fde68a" />
        <pointLight position={[4, 9.0, 8]} intensity={lightFactor * 18} distance={34} color="#e0f2fe" />
        <pointLight position={[20, 9.0, 12]} intensity={lightFactor * 18} distance={34} color="#bfdbfe" />

        <Environment preset="warehouse" />
        {/* Disable orbiting entirely on fixed CCTV security cameras — only free views are rotatable */}
        {!cameraWallMode && !activeCam && (
          <OrbitControls
            ref={controlsRef}
            makeDefault
            enableDamping
            dampingFactor={0.07}
            minPolarAngle={preset === 'inside' || preset === 'zoneA' || preset === 'zoneD' ? 0.35 : 0.05}
            maxPolarAngle={preset === 'inside' || preset === 'zoneA' || preset === 'zoneD' ? Math.PI / 2.02 : Math.PI / 2.06}
            minDistance={preset === 'inside' || preset === 'zoneA' || preset === 'zoneD' ? 3 : 9}
            maxDistance={preset === 'inside' || preset === 'zoneA' || preset === 'zoneD' ? 38 : 105}
            target={[4, 4.5, 4]}
            onChange={(e) => {
              if (preset === 'inside' || preset === 'zoneA' || preset === 'zoneD') {
                const ctrl = e?.target;
                if (ctrl?.object) clampCameraInside(ctrl.object, ctrl);
              }
            }}
          />
        )}
        {!cameraWallMode && (
          <CameraRig preset={preset} activeCamId={activeCamId} controlsRef={controlsRef} warehouseId={scene.warehouse.id} focusTarget={focusTarget} />
        )}
        {cameraWallMode && (
          <MultiCamScissorRenderer
            cameras={cameraWallMode === 'quad' ? WAREHOUSE_CAMERAS.slice(0, 4) : WAREHOUSE_CAMERAS}
            cols={cameraWallMode === 'quad' ? 2 : 4}
            rows={2}
          />
        )}
        {/* Physical 3D mounted CCTV security cameras at every key area */}
        <CctvCameraModels
          activeCamId={activeCamId}
          onSelect={(id) => {
            setShowCameraPicker(false);
            setActiveCamId(id);
          }}
        />

        {/* Full Concrete Interior Floor with expansion joints */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -1]} receiveShadow>
          <planeGeometry args={[76, 32]} />
          <meshStandardMaterial map={concreteTex} roughness={0.78} metalness={0.1} />
        </mesh>

        {/* Green Pedestrian Safety Walkway with zebra stripes */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-6, 0.018, 10.2]}>
          <planeGeometry args={[52, 1.3]} />
          <meshStandardMaterial color="#10b981" opacity={0.28} transparent />
        </mesh>
        {[-22, -16, -10, -4, 2, 8].map((wx, i) => (
          <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[wx, 0.022, 10.2]}>
            <planeGeometry args={[0.9, 1.1]} />
            <meshStandardMaterial color="#e2e8f0" opacity={0.55} transparent />
          </mesh>
        ))}

        {/* Safety yellow cross-aisle stripes */}
        {[-10.5, 5.5, 11.4].map((sz, i) => (
          <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, sz]}>
            <planeGeometry args={[68, 0.16]} />
            <meshStandardMaterial color="#f59e0b" opacity={0.7} transparent />
          </mesh>
        ))}

        {/* Zone safety floor zones */}
        {zoneVisuals.map((zv) => (
          <mesh
            key={zv.zone.code}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[zv.centerX, 0.014, -2.2]}
            onClick={(e) => {
              if (e.delta > 6) return;
              e.stopPropagation();
              setInspected({ kind: 'zone', data: zv.zone, total: zv.total, occupied: zv.occupied, units: zv.units });
            }}
          >
            <planeGeometry args={[zv.width, 12.2]} />
            <meshStandardMaterial color={zv.zone.color_hex} opacity={0.11} transparent />
          </mesh>
        ))}

        {/* Aisle Traffic Heatmap Overlay */}
        {showHeatmap &&
          (scene.aisle_traffic || []).map((pt) => {
            const color = pt.intensity > 0.65 ? '#ef4444' : pt.intensity > 0.35 ? '#f59e0b' : '#22c55e';
            const radius = 1.6 + pt.intensity * 1.9;
            return (
              <mesh key={pt.node_code} rotation={[-Math.PI / 2, 0, 0]} position={[pt.x, 0.04, pt.z]}>
                <circleGeometry args={[radius, 24]} />
                <meshBasicMaterial color={color} transparent opacity={0.22 + pt.intensity * 0.28} depthWrite={false} />
              </mesh>
            );
          })}

        {/* Curved Before → After Relocation Move Arrows */}
        {showMoveArrows &&
          (scene.relocation_arcs || []).slice(0, 12).map((arc) => {
            const mid: [number, number, number] = [
              (arc.from[0] + arc.to[0]) / 2,
              Math.max(arc.from[1], arc.to[1]) + 4.2,
              (arc.from[2] + arc.to[2]) / 2,
            ];
            return (
              <QuadraticBezierLine
                key={arc.id}
                start={arc.from}
                end={arc.to}
                mid={mid}
                color="#10b981"
                lineWidth={2.8}
                dashed={false}
              />
            );
          })}

        {/* Building Architectural Walls (Back + Left + Right with corrugated ribs & concrete dado) */}
        <group>
          {/* Back wall */}
          <mesh position={[0, 5.8, -16.8]} receiveShadow>
            <boxGeometry args={[76, 11.6, 0.55]} />
            <meshStandardMaterial color="#1f2c42" roughness={0.82} metalness={0.18} />
          </mesh>
          {/* Concrete dado wainscoting */}
          <mesh position={[0, 1.0, -16.48]}>
            <boxGeometry args={[75.8, 2.0, 0.14]} />
            <meshStandardMaterial color="#334155" roughness={0.9} />
          </mesh>
          {/* Vertical steel panel ribs along back wall */}
          {Array.from({ length: 18 }).map((_, i) => (
            <mesh key={i} position={[-34 + i * 4, 6.2, -16.48]}>
              <boxGeometry args={[0.18, 9.2, 0.1]} />
              <meshStandardMaterial color="#2a3a54" metalness={0.4} roughness={0.6} />
            </mesh>
          ))}
          {/* Back-wall H-beam columns */}
          {[-34, -22, -10, 2, 14, 26, 34].map((cx, i) => (
            <mesh key={i} position={[cx, 5.8, -16.3]}>
              <boxGeometry args={[0.48, 11.6, 0.48]} />
              <meshStandardMaterial color="#3b4d68" roughness={0.4} metalness={0.7} />
            </mesh>
          ))}
          {/* Left wall */}
          <mesh position={[-37.5, 5.8, -1]} receiveShadow>
            <boxGeometry args={[0.55, 11.6, 32]} />
            <meshStandardMaterial color="#182338" roughness={0.85} />
          </mesh>
          {/* Right wall */}
          <mesh position={[37.5, 5.8, -1]} receiveShadow>
            <boxGeometry args={[0.55, 11.6, 32]} />
            <meshStandardMaterial color="#182338" roughness={0.85} />
          </mesh>
          {/* Fire extinguisher cabinets */}
          {[-10, 14].map((fx, i) => (
            <mesh key={i} position={[fx, 1.5, -16.32]}>
              <boxGeometry args={[0.46, 0.88, 0.22]} />
              <meshStandardMaterial color="#dc2626" roughness={0.35} />
            </mesh>
          ))}
          {/* Painted zone wall banners */}
          {zoneVisuals.map((zv) => (
            <SignBoard
              key={`wall-${zv.zone.code}`}
              text={zv.zone.name.toUpperCase()}
              bg="#0f172a"
              fg={zv.zone.color_hex}
              position={[zv.centerX, 7.6, -16.42]}
              size={[7.8, 1.1]}
              fontSize={36}
            />
          ))}
        </group>

        {/* Full Steel Roof Trusses, Complete Exterior Roof Decking, Skylights & HVAC */}
        <WarehouseRoofStructure
          width={scene.warehouse.width_m || 68}
          showRoof={showRoof}
          liveRef={liveWcsRef}
          lightsIntensity={lightFactor}
        />

        {/* Fully Finished Front Exterior Wall (translucent glass cutaway when Cutaway mode is active!) */}
        <group position={[0, 0, 14.3]}>
          {/* Main left-to-center exterior wall spanning X = -37.5 .. +11.3 */}
          <mesh position={[-13.1, 6.3, 0]} castShadow={!isCutaway} receiveShadow>
            <boxGeometry args={[48.8, 12.6, 0.5]} />
            <meshStandardMaterial
              color="#1f2c42"
              roughness={0.78}
              metalness={0.22}
              transparent={isCutaway}
              opacity={isCutaway ? 0.14 : 1}
              depthWrite={!isCutaway}
            />
          </mesh>
          {/* Upper wall above loading dock facade (X = +11.3 .. +37.5, Y = 5.5 .. 12.6) */}
          <mesh position={[24.4, 9.05, 0]} castShadow={!isCutaway} receiveShadow>
            <boxGeometry args={[26.2, 7.1, 0.5]} />
            <meshStandardMaterial
              color="#1f2c42"
              roughness={0.78}
              metalness={0.22}
              transparent={isCutaway}
              opacity={isCutaway ? 0.14 : 1}
              depthWrite={!isCutaway}
            />
          </mesh>
          {/* Rightmost corner exterior wall flanking Dock 02 (X = +32.8 .. +37.5) */}
          <mesh position={[35.15, 2.75, 0]} castShadow={!isCutaway}>
            <boxGeometry args={[4.7, 5.5, 0.5]} />
            <meshStandardMaterial
              color="#1f2c42"
              roughness={0.78}
              metalness={0.22}
              transparent={isCutaway}
              opacity={isCutaway ? 0.2 : 1}
              depthWrite={!isCutaway}
            />
          </mesh>
          {/* Concrete architectural base dado */}
          <mesh position={[-13.1, 1.0, 0.3]}>
            <boxGeometry args={[48.8, 2.0, 0.14]} />
            <meshStandardMaterial color="#334155" roughness={0.9} transparent={isCutaway} opacity={isCutaway ? 0.22 : 1} />
          </mesh>
          {/* Amber exterior brand accent stripe around front fascia */}
          <mesh position={[0, 11.4, 0.3]}>
            <boxGeometry args={[75.6, 0.38, 0.12]} />
            <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.25} />
          </mesh>
          {/* Vertical exterior cladding ribs */}
          {!isCutaway && Array.from({ length: 16 }).map((_, i) => (
            <mesh key={i} position={[-35 + i * 3.0, 6.2, 0.28]}>
              <boxGeometry args={[0.14, 12.2, 0.08]} />
              <meshStandardMaterial color="#2a3a54" metalness={0.42} roughness={0.58} />
            </mesh>
          ))}
          {/* Glazed Clerestory Upper Ribbon Windows */}
          {[-28, -16, -4, 8, 20].map((wx, i) => (
            <mesh key={i} position={[wx, 9.6, 0.3]}>
              <boxGeometry args={[8.5, 1.6, 0.08]} />
              <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.35} opacity={0.7} transparent roughness={0.12} metalness={0.85} />
            </mesh>
          ))}
          {/* Bold Exterior Building Fascia Sign */}
          <SignBoard text="STOWRITHM • DISTRIBUTION HUB" bg="#0b1220" fg="#fbbf24" position={[-10, 7.6, 0.38]} size={[22.0, 2.2]} fontSize={68} />
          {/* Exterior Personnel Entry Door + Canopy Overhang */}
          <group position={[-28, 0, 0.32]}>
            <mesh position={[0, 1.35, 0.04]}><boxGeometry args={[2.8, 2.7, 0.12]} /><meshStandardMaterial color="#0f172a" metalness={0.7} /></mesh>
            <mesh position={[-0.68, 1.3, 0.1]}><boxGeometry args={[1.15, 2.3, 0.04]} /><meshStandardMaterial color="#7dd3fc" opacity={0.55} transparent roughness={0.1} metalness={0.9} /></mesh>
            <mesh position={[0.68, 1.3, 0.1]}><boxGeometry args={[1.15, 2.3, 0.04]} /><meshStandardMaterial color="#7dd3fc" opacity={0.55} transparent roughness={0.1} metalness={0.9} /></mesh>
            <mesh position={[0, 3.05, 1.1]} castShadow><boxGeometry args={[4.8, 0.22, 2.2]} /><meshStandardMaterial color="#334155" metalness={0.6} roughness={0.4} /></mesh>
            <mesh position={[0, 2.9, 1.1]}><boxGeometry args={[3.4, 0.05, 0.4]} /><meshStandardMaterial color="#fef08a" emissive="#fde047" emissiveIntensity={1.6} /></mesh>
          </group>
          {/* Exterior Yard Lighting Poles (clear of Dock 01 / trailer sightlines) */}
          {[-26, 2, 36.5].map((px, i) => (
            <group key={i} position={[px, 0, i === 2 ? 12.2 : 13.5]}>
              <mesh position={[0, 4.2, 0]}><cylinderGeometry args={[0.12, 0.16, 8.4, 10]} /><meshStandardMaterial color="#334155" metalness={0.7} /></mesh>
              <mesh position={[0, 8.45, -0.6]}><boxGeometry args={[0.9, 0.18, 1.3]} /><meshStandardMaterial color="#e0f2fe" emissive="#bae6fd" emissiveIntensity={2.0} /></mesh>
            </group>
          ))}
        </group>

        {/* Supervisor Operations Office Mezzanine (back-left) */}
        <SupervisorOffice
          position={[-31.5, 0, -13.0]}
          onSelect={() =>
            setInspected({
              kind: 'station',
              title: 'Operations Office',
              role: 'Dispatch & Shift Desk',
              detail: 'Glass-walled supervisor office overseeing picking lanes, dispatch waves, and safety signage.',
            })
          }
        />

        {/* Battery Charging Station (back-right) */}
        <ChargingStation
          position={[31.0, 0, -13.8]}
          enabled={systems.charging_enabled}
          onSelect={() =>
            setInspected({
              kind: 'station',
              title: 'Battery Charging Bay',
              role: systems.charging_enabled ? 'Power Active' : 'Power Off',
              detail: 'Dedicated safety-marked charging pads for electric forklifts, reach trucks, and autonomous units.',
            })
          }
        />

        {/* Pallet Racks */}
        {scene.racks.map((rack) => (
          <RackFrame key={rack.id} rack={rack} />
        ))}

        {/* Interactive storage bins & realistic category-specific stock loads */}
        {scene.locations.map((loc) => {
          const isSelected = loc.id === selectedLocationId || (inspected?.kind === 'location' && inspected.data.id === loc.id);
          const isHovered = hoveredId === loc.id;
          const hasStock = loc.items.length > 0;
          const color = getBinColor(loc, highlightRecs);

          return (
            <group
              key={loc.id}
              position={[loc.x, loc.y, loc.z]}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredId(loc.id);
                setPointer(true);
              }}
              onPointerOut={(e) => {
                e.stopPropagation();
                setHoveredId((prev) => (prev === loc.id ? null : prev));
                setPointer(false);
              }}
              onClick={(e) => {
                if (e.delta > 6) return;
                e.stopPropagation();
                handleBinClick(loc);
              }}
            >
              {hasStock ? (
                <StockLoadMesh loc={loc} hovered={isHovered} selected={isSelected} />
              ) : (
                <mesh>
                  <boxGeometry args={[0.92, 0.18, 1.5]} />
                  <meshStandardMaterial
                    color={isHovered ? '#fbbf24' : color}
                    emissive={isSelected ? '#ffffff' : highlightRecs && loc.is_recommended_target ? '#10b981' : '#000000'}
                    emissiveIntensity={isSelected ? 0.55 : highlightRecs && loc.is_recommended_target ? 0.65 : 0}
                    opacity={isSelected || isHovered ? 0.8 : 0.36}
                    transparent
                  />
                </mesh>
              )}
              <mesh position={[0, hasStock ? 0.45 : 0.12, 0.82]}>
                <boxGeometry args={[0.96, 0.085, 0.04]} />
                <meshStandardMaterial
                  color={isSelected ? '#ffffff' : color}
                  emissive={isSelected ? '#fbbf24' : color}
                  emissiveIntensity={isSelected ? 1.6 : loc.is_recommended_target ? 1.1 : 0.55}
                />
              </mesh>
              <mesh visible={false}>
                <boxGeometry args={[1.18, 1.05, 1.85]} />
                <meshBasicMaterial />
              </mesh>
            </group>
          );
        })}

        {/* 3 Realistic Packing Tables (positioned cleanly clear of conveyor at Z=12.6!) + Scrolling Rubber Conveyor */}
        <group>
          <PackingTableUnit
            position={[-12.5, 0, 10.6]}
            onSelect={() =>
              setInspected({
                kind: 'station',
                title: 'Packing Workstation 1',
                role: 'Order Sealing & Labels',
                detail: 'Automated packing bench with scale, dual monitors, carton dispenser, and barcode label printer.',
              })
            }
          />
          <PackingTableUnit
            position={[-9.2, 0, 10.6]}
            onSelect={() =>
              setInspected({
                kind: 'station',
                title: 'Packing Workstation 2',
                role: 'Order Sealing & Labels',
                detail: 'Secondary high-speed packing station connected to the outbound rubber belt conveyor.',
              })
            }
          />
          <PackingTableUnit
            position={[-5.9, 0, 10.6]}
            onSelect={() =>
              setInspected({
                kind: 'station',
                title: 'Packing Workstation 3',
                role: 'Express Orders Bench',
                detail: 'Priority packing table positioned near Zone A for rapid dispatch.',
              })
            }
          />
          {/* Smooth 60fps scrolling rubber belt conveyor + overhead barcode laser scan gate */}
          <LiveConveyorSystem liveRef={liveWcsRef} />
          <SignBoard text="PACKING & CONVEYOR" bg="#0f172a" fg="#38bdf8" position={[-9.2, 3.2, 10.2]} size={[4.2, 0.72]} fontSize={40} />
        </group>

        {/* Staging pallet stack near forklift */}
        {[[-15.2, 0.42, 8.6], [-13.6, 0.42, 8.6], [-14.4, 1.25, 8.6]].map(([px, py, pz], i) => (
          <mesh key={i} position={[px, py, pz]} castShadow>
            <boxGeometry args={[1.05, 0.82, 1.05]} />
            <meshStandardMaterial color={i === 2 ? '#d0a270' : '#b98653'} roughness={0.82} />
          </mesh>
        ))}

        {/* Receiving Staging Area (front-left) */}
        <group position={[-25.5, 0, 12.5]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
            <planeGeometry args={[8.2, 4.4]} />
            <meshStandardMaterial color="#3b82f6" opacity={0.14} transparent />
          </mesh>
          <SignBoard text="RECEIVING" bg="#0f172a" fg="#fbbf24" position={[0, 2.2, -1.8]} size={[3.2, 0.7]} fontSize={52} />
          {[-2.2, -0.6, 1.0].map((px, i) => (
            <group key={i} position={[px, 0.48, 0.4]}>
              <EuroPallet y={-0.44} />
              <mesh castShadow><boxGeometry args={[0.96, 0.78, 1.05]} /><meshStandardMaterial color={i === 1 ? '#d4a373' : '#b8824d'} roughness={0.84} /></mesh>
            </group>
          ))}
        </group>

        {/* Loading Dock Wall (2 controllable rolling bays + asphalt apron + bumpers + traffic lights) */}
        <LoadingDockWall
          dock1Open={systems.dock_01_open}
          dock2Open={systems.dock_02_open}
          onSelect={() =>
            setInspected({
              kind: 'station',
              title: 'Outbound Loading Docks',
              role: `Dock 01 (${systems.dock_01_open ? 'Open' : 'Shut'}) • Dock 02 (${systems.dock_02_open ? 'Open' : 'Shut'})`,
              detail: 'Truck trailer backed cleanly into Dock 01 with hydraulic leveler ramp, rubber bumpers, and motorized roll-up doors.',
            })
          }
        />

        {/* Semi-Truck & Trailer backed squarely into Dock 01 */}
        <DockTrailer
          position={[19.5, 0, 19.8]}
          onSelect={() =>
            setInspected({
              kind: 'station',
              title: 'Docked Vehicle — TN 72 CA 0514',
              role: 'STOWRITHM Logistics Carrier (Dock 01)',
              detail: 'Registered carrier vehicle TN 72 CA 0514 docked and interlocked at Dock 01 for automated loading.',
            })
          }
        />

        {/* ALL 6 Autonomous Robots animated at native 60fps via mutable ref! */}
        <LiveRobotFleet
          vehicles={scene.vehicles}
          liveRef={liveWcsRef}
          showBadge={showInsideBadges}
          onSelect={(code) => {
            const v = scene.vehicles.find((x) => x.vehicle_code === code);
            const live = liveWcsRef.current?.robots.find((r) => r.vehicle_code === code);
            if (v) {
              setInspected({
                kind: 'vehicle',
                data: live
                  ? { ...v, battery_pct: Math.round(live.battery_pct), status: live.state.replace(/_/g, ' ') }
                  : v,
              });
            }
          }}
        />
        {/* Emergency Stop Flashing Floor Halo */}
        {autoEstop && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, -1]}>
            <planeGeometry args={[74, 30]} />
            <meshBasicMaterial color="#ef4444" transparent opacity={0.18} depthWrite={false} />
          </mesh>
        )}
        {/* Live Blocked Aisle Safety Cones */}
        {blockedNodes.map((nc) => {
          const hit = scene.aisle_traffic?.find((t) => t.node_code === nc);
          if (!hit) return null;
          return (
            <group key={nc} position={[hit.x, 0, hit.z]}>
              <mesh position={[0, 0.55, 0]}>
                <coneGeometry args={[0.45, 1.1, 12]} />
                <meshStandardMaterial color="#f97316" emissive="#ef4444" emissiveIntensity={1.4} />
              </mesh>
            </group>
          );
        })}

        {/* Highlighted pick/replenishment route */}
        {routePoints && <Line points={routePoints} color="#38bdf8" lineWidth={4} dashed={false} />}

        {/* Clickable Zone Callout Badges (visible inside, cutaway, or when roof is lifted) */}
        {showZoneLabels &&
          (preset === 'inside' || preset === 'cutaway' || preset === 'top' || !showRoof || showMoveArrows || showHeatmap) &&
          zoneVisuals.map((zv) => (
            <Html key={zv.zone.code} position={[zv.centerX, 8.2, -2.2]} center distanceFactor={36} zIndexRange={[6, 0]}>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setInspected({ kind: 'zone', data: zv.zone, total: zv.total, occupied: zv.occupied, units: zv.units });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setInspected({ kind: 'zone', data: zv.zone, total: zv.total, occupied: zv.occupied, units: zv.units });
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-extrabold shadow-lg whitespace-nowrap cursor-pointer hover:scale-105 transition-transform ${zv.badgeCls}`}
              >
                <MapPin className="w-3 h-3" />
                {zv.zone.code}-01
              </button>
            </Html>
          ))}
      </Canvas>
      </WebGLErrorBoundary>

      {!hideToolbar && !cameraWallMode && (
      <WarehouseToolbar
        preset={preset}
        showRoof={showRoof}
        showMoveArrows={showMoveArrows}
        showHeatmap={showHeatmap}
        autoRunning={autoRunning}
        showControls={showControls}
        showCameras={showCameraPicker || Boolean(activeCamId)}
        onSelectPreset={(id) => {
          setActiveCamId(null);
          setFocusTarget(null);
          if (id === 'top' || id === 'cutaway') setShowRoof(false);
          if (id === 'overview') setShowRoof(true);
          setPreset(id);
        }}
        onToggleRoof={() => setShowRoof((v) => !v)}
        onResetCamera={() => {
          setActiveCamId(null);
          setFocusTarget(null);
          setShowRoof(true);
          setPreset('overview');
        }}
        onToggleAutoRun={() => void toggleAutoRun()}
        onToggleMoveArrows={() =>
          setShowMoveArrows((v) => {
            const next = !v;
            if (next && preset === 'overview') setShowRoof(false);
            return next;
          })
        }
        onToggleHeatmap={() =>
          setShowHeatmap((v) => {
            const next = !v;
            if (next && preset === 'overview') setShowRoof(false);
            return next;
          })
        }
        onToggleControls={() => {
          setShowCameraPicker(false);
          setShowControls((v) => !v);
        }}
        onToggleCameras={() => {
          setShowControls(false);
          setShowCameraPicker((v) => !v);
        }}
      />
      )}

      {/* Docked Angled CCTV Camera Picker */}
      {showCameraPicker && !cameraWallMode && (
        <div className="absolute top-12 left-3 z-20 w-[274px] max-w-[calc(100%-24px)] rounded-xl bg-[#090f1c]/95 backdrop-blur-md border border-slate-700 p-3 shadow-2xl space-y-2 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="font-bold text-white flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" /> Security Cameras (8)
            </span>
            <button
              type="button"
              onClick={() => navigate('/cameras')}
              className="text-[10.5px] font-bold text-amber-400 hover:underline"
            >
              All 8 Wall →
            </button>
          </div>
          <div className="grid grid-cols-1 gap-1 max-h-[260px] overflow-y-auto">
            {WAREHOUSE_CAMERAS.map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => {
                  setActiveCamId(cam.id);
                  setShowCameraPicker(false);
                }}
                className={`px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between transition-colors ${
                  activeCamId === cam.id
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                    : 'bg-[#0d1526] border-slate-800 text-slate-300 hover:border-slate-600'
                }`}
              >
                <span className="truncate">
                  <strong className="mono-num text-white mr-1.5">{cam.id}</strong>
                  {cam.label}
                </span>
                <span className="mono-num text-[9.5px] text-emerald-400 shrink-0">LIVE</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Camera Scissor Grid Clickable Labels Overlay */}
      {cameraWallMode && (
        <div
          className={`absolute inset-0 z-10 grid ${
            cameraWallMode === 'quad' ? 'grid-cols-2 grid-rows-2' : 'grid-cols-2 sm:grid-cols-4 grid-rows-4 sm:grid-rows-2'
          }`}
        >
          {(cameraWallMode === 'quad' ? WAREHOUSE_CAMERAS.slice(0, 4) : WAREHOUSE_CAMERAS).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => setActiveCamId(cam.id)}
              className="relative border border-slate-700/80 hover:border-amber-400 transition-colors text-left group cursor-pointer bg-transparent"
              style={effectiveIR ? { backgroundColor: 'rgba(6, 78, 59, 0.14)' } : undefined}
              title={`Open angled feed ${cam.id} (${cam.label})`}
            >
              <div className="absolute top-2 left-2 flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/70 border border-white/10 backdrop-blur-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                <span className="mono-num text-[10px] font-bold text-white">{cam.id}</span>
                <span className="text-[9.5px] text-slate-300 hidden md:inline">{cam.label}</span>
              </div>
              <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/65 mono-num text-[9px] text-amber-300 opacity-0 group-hover:opacity-100 transition-opacity">
                Click to Focus →
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Active Single Angled Camera OSD */}
      {activeCam && !cameraWallMode && (
        <CctvOsdOverlay
          camera={activeCam}
          nightVision={effectiveIR}
          onToggleNightVision={toggleIR}
          onPrev={() => {
            const idx = WAREHOUSE_CAMERAS.findIndex((c) => c.id === activeCam.id);
            setActiveCamId(WAREHOUSE_CAMERAS[(idx - 1 + WAREHOUSE_CAMERAS.length) % WAREHOUSE_CAMERAS.length].id);
          }}
          onNext={() => {
            const idx = WAREHOUSE_CAMERAS.findIndex((c) => c.id === activeCam.id);
            setActiveCamId(WAREHOUSE_CAMERAS[(idx + 1) % WAREHOUSE_CAMERAS.length].id);
          }}
          onExit={() => {
            setActiveCamId(null);
            setPreset('inside');
          }}
          onOpenWall={hideToolbar ? undefined : () => navigate('/cameras')}
        />
      )}

      {showControls && (
        <FacilityControlsDrawer
          systems={systems}
          energy={energy}
          onUpdate={(patch) => void updateSystem(patch)}
          onClose={() => setShowControls(false)}
        />
      )}

      {/* Compact keyboard hint badge */}
      {!cameraWallMode && !activeCam && (
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 hidden xl:flex items-center gap-2 px-3 py-1 rounded-lg bg-[#090f1c]/88 border border-slate-700/60 text-[10px] text-slate-400 backdrop-blur-md pointer-events-none whitespace-nowrap">
        <Layers className="w-3 h-3 text-amber-400" />
        <span>
          <strong className="mono-num text-slate-200">Space</strong> Run/Pause •{' '}
          <strong className="mono-num text-slate-200">L</strong> Lights-Out •{' '}
          <strong className="mono-num text-slate-200">R</strong> Reset
        </span>
      </div>
      )}

      {routeOverlay && (
        <div className="absolute top-12 left-3 flex items-center gap-2 px-3 py-1 rounded-lg bg-sky-500/20 border border-sky-400/50 text-[11px] font-semibold text-sky-200 backdrop-blur-md whitespace-nowrap">
          <Eye className="w-3.5 h-3.5" />
          {routeOverlay.label} ({routeOverlay.distance_m} m)
        </div>
      )}

      {/* Built-in Universal Inspector Card */}
      {inspected && (
        <div
          className="absolute top-14 w-[290px] max-w-[calc(100%-24px)] z-20 rounded-2xl glass-card p-4 border border-amber-400/50 shadow-2xl"
          style={{ right: `${Math.max(12, rightInsetPx + 12)}px` }}
        >
          <div className="flex items-start justify-between gap-2 mb-2.5">
            <div className="min-w-0">
              <div className="text-[10px] font-bold text-amber-400 tracking-wider uppercase flex items-center gap-1">
                {inspected.kind === 'vehicle' && <><Truck className="w-3 h-3" /> Equipment</>}
                {inspected.kind === 'location' && <><Box className="w-3 h-3" /> Storage Shelf</>}
                {inspected.kind === 'zone' && <><WhIcon className="w-3 h-3" /> Storage Zone</>}
                {inspected.kind === 'station' && <><PackageCheck className="w-3 h-3" /> Work Area</>}
              </div>
              <div className="text-[15px] font-extrabold text-white truncate">
                {inspected.kind === 'location' && inspected.data.location_code}
                {inspected.kind === 'vehicle' && `${inspected.data.vehicle_code} — ${inspected.data.model_name || inspected.data.vehicle_type.replace('_', ' ')}`}
                {inspected.kind === 'zone' && inspected.data.name}
                {inspected.kind === 'station' && inspected.title}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInspected(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
              aria-label="Close details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {inspected.kind === 'location' && (
            <div className="space-y-2.5 text-[11.5px]">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Zone & Height</div>
                  <div className="font-semibold text-white">Zone {inspected.data.zone_code} • Shelf {inspected.data.level}</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Walk to Packing</div>
                  <div className="font-semibold text-emerald-300 tabular-nums">{inspected.data.distance_to_pick_m} m</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Space Used</div>
                  <div className="font-semibold text-white tabular-nums">
                    {Math.round((inspected.data.used_volume / Math.max(0.1, inspected.data.volume_capacity)) * 100)}% full
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Room Temp</div>
                  <div className="font-semibold text-sky-300">{inspected.data.temperature_min}–{inspected.data.temperature_max}°C</div>
                </div>
              </div>
              <div className="text-[11px] font-semibold text-slate-300">Items on This Shelf</div>
              {inspected.data.items.length === 0 ? (
                <div className="rounded-lg bg-slate-900/60 px-3 py-2 text-slate-400">Empty — ready for new stock.</div>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {inspected.data.items.map((it) => (
                    <div key={it.sku} className="bg-slate-900/75 rounded-lg px-2.5 py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">{it.name}</div>
                          <div className="text-[10px] text-slate-400">{it.sku} • {it.abc_class === 'A' ? 'Fast Mover' : it.abc_class === 'B' ? 'Steady' : 'Slow'}</div>
                        </div>
                        <div className="font-bold text-amber-300 tabular-nums shrink-0">{it.quantity_on_hand} pcs</div>
                      </div>
                      {it.expiry_status && (
                        <div className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                          it.expiry_status === 'expired' || it.expiry_status === 'critical'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}>
                          <AlertTriangle className="w-2.5 h-2.5" />
                          {it.days_to_expiry != null && it.days_to_expiry < 0
                            ? 'Expired — remove from shelf'
                            : `Expires in ${it.days_to_expiry} days`}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {inspected.kind === 'vehicle' && (
            <div className="space-y-2 text-[11.5px]">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Status</div>
                  <div className="font-semibold text-emerald-300 capitalize">{inspected.data.status}</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Battery</div>
                  <div className="font-semibold text-white tabular-nums">{inspected.data.battery_pct}%</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Max Load</div>
                  <div className="font-semibold text-white">{inspected.data.capacity_kg ?? '—'} kg</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Max Shelf</div>
                  <div className="font-semibold text-white">Level {inspected.data.max_lift_level ?? '—'}</div>
                </div>
              </div>
              <div className="text-[10.5px] text-slate-400 bg-slate-900/60 rounded-lg p-2">
                {inspected.data.operator_name ? `Operator: ${inspected.data.operator_name}` : 'Autonomous unit'}
              </div>
            </div>
          )}

          {inspected.kind === 'zone' && (
            <div className="space-y-2 text-[11.5px]">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Shelves Filled</div>
                  <div className="font-semibold text-white tabular-nums">{inspected.occupied} / {inspected.total}</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2">
                  <div className="text-slate-400 text-[10px]">Total Units</div>
                  <div className="font-semibold text-emerald-300 tabular-nums">{inspected.units.toLocaleString()} pcs</div>
                </div>
                <div className="rounded-lg bg-slate-900/75 p-2 col-span-2">
                  <div className="text-slate-400 text-[10px]">Storage Condition</div>
                  <div className="font-semibold text-sky-300 capitalize">
                    {inspected.data.zone_type.replace('_', ' ')} • {inspected.data.temperature_min ?? 15}–{inspected.data.temperature_max ?? 25}°C
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-300">
                {inspected.data.code === 'A' && 'Best area for your fastest-selling items — shortest walk to packing.'}
                {inspected.data.code === 'B' && 'Balanced middle area for steady everyday orders.'}
                {inspected.data.code === 'C' && 'Heavy and bulk reserve items that are picked less often.'}
                {inspected.data.code === 'D' && 'Special temperature-controlled and safety-separated storage.'}
              </p>
            </div>
          )}

          {inspected.kind === 'station' && (
            <div className="space-y-2 text-[11.5px]">
              <div className="text-amber-300 font-semibold">{inspected.role}</div>
              <p className="text-slate-300 leading-relaxed">{inspected.detail}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
