import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ChevronLeft, ChevronRight, Eye, Grid2x2, X } from 'lucide-react';
import { WAREHOUSE_CAMERAS, type WarehouseCamera } from './cameras';

/** Physical 3D mounted CCTV bullet camera housing with swivel mount, lens & blinking REC LED */
const SingleCameraHousing: React.FC<{
  cam: WarehouseCamera;
  active: boolean;
  onSelect: (id: string) => void;
}> = ({ cam, active, onSelect }) => {
  const ledRef = useRef<THREE.MeshStandardMaterial>(null);

  const headQuat = useMemo(() => {
    const m = new THREE.Matrix4();
    m.lookAt(
      new THREE.Vector3(...cam.position),
      new THREE.Vector3(...cam.target),
      new THREE.Vector3(0, 1, 0)
    );
    return new THREE.Quaternion().setFromRotationMatrix(m);
  }, [cam.position, cam.target]);

  useFrame((state) => {
    if (ledRef.current) {
      const blink = Math.sin(state.clock.elapsedTime * 4.5 + cam.position[0]) > 0;
      ledRef.current.emissiveIntensity = active ? 2.6 : blink ? 1.8 : 0.25;
    }
  });

  return (
    <group
      position={cam.position}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
      onClick={(e) => {
        if (e.delta > 6) return;
        e.stopPropagation();
        onSelect(cam.id);
      }}
    >
      {/* Wall/ceiling steel mount stem */}
      {cam.mount === 'pole' ? (
        <mesh position={[0, -4.4, 0]}>
          <cylinderGeometry args={[0.09, 0.13, 8.8, 8]} />
          <meshStandardMaterial color="#334155" metalness={0.75} roughness={0.4} />
        </mesh>
      ) : (
        <mesh position={[0, cam.mount === 'ceiling' ? 0.5 : 0.15, 0]}>
          <cylinderGeometry args={[0.06, 0.08, cam.mount === 'ceiling' ? 1.0 : 0.35, 8]} />
          <meshStandardMaterial color="#475569" metalness={0.75} roughness={0.35} />
        </mesh>
      )}

      {/* Angled camera head aimed straight at target */}
      <group quaternion={headQuat}>
        {/* Main bullet housing */}
        <mesh castShadow>
          <boxGeometry args={[0.32, 0.26, 0.58]} />
          <meshStandardMaterial color={active ? '#f59e0b' : '#e2e8f0'} roughness={0.35} metalness={0.45} />
        </mesh>
        {/* Top weather hood visor */}
        <mesh position={[0, 0.15, -0.08]}>
          <boxGeometry args={[0.36, 0.04, 0.68]} />
          <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.6} />
        </mesh>
        {/* Front glass optics ring */}
        <mesh position={[0, 0, -0.3]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.06, 14]} />
          <meshStandardMaterial color="#0b1220" roughness={0.1} metalness={0.95} />
        </mesh>
        {/* Blinking REC status LED */}
        <mesh position={[0.1, 0.08, -0.295]}>
          <sphereGeometry args={[0.028, 8, 8]} />
          <meshStandardMaterial
            ref={ledRef}
            color={active ? '#22c55e' : '#ef4444'}
            emissive={active ? '#22c55e' : '#ef4444'}
            emissiveIntensity={1.6}
          />
        </mesh>
      </group>
    </group>
  );
};

export const CctvCameraModels: React.FC<{
  activeCamId: string | null;
  onSelect: (id: string) => void;
}> = React.memo(({ activeCamId, onSelect }) => (
  <>
    {WAREHOUSE_CAMERAS.map((cam) => (
      <SingleCameraHousing key={cam.id} cam={cam} active={activeCamId === cam.id} onSelect={onSelect} />
    ))}
  </>
));

/**
 * Renders 4 (2×2 Quad) or 8 (4×2 Wall) simultaneous REAL live angled 3D camera feeds
 * from a SINGLE scene graph and SINGLE WebGL context using scissor viewports!
 */
export const MultiCamScissorRenderer: React.FC<{
  cameras: WarehouseCamera[];
  cols: number;
  rows: number;
}> = ({ cameras, cols, rows }) => {
  const { gl, scene, size } = useThree();

  const camObjs = useMemo(() => {
    return cameras.map((cfg) => {
      const p = new THREE.PerspectiveCamera(cfg.fov, 16 / 9, 0.4, 240);
      p.position.set(...cfg.position);
      p.lookAt(...cfg.target);
      return p;
    });
  }, [cameras]);

  useEffect(() => {
    return () => {
      gl.setScissorTest(false);
    };
  }, [gl]);

  useFrame(() => {
    const prevAutoClear = gl.autoClear;
    gl.autoClear = false;
    gl.setScissorTest(true);

    const w = size.width;
    const h = size.height;
    const cellW = w / cols;
    const cellH = h / rows;

    gl.clear();

    for (let i = 0; i < camObjs.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = Math.floor(col * cellW);
      // WebGL Y origin is bottom-left!
      const y = Math.floor(h - (row + 1) * cellH);
      const cw = Math.ceil(cellW);
      const ch = Math.ceil(cellH);

      const cam = camObjs[i];
      cam.aspect = Math.max(0.1, cw / Math.max(1, ch));
      cam.updateProjectionMatrix();

      gl.setViewport(x, y, cw, ch);
      gl.setScissor(x, y, cw, ch);
      gl.clearDepth();
      gl.render(scene, cam);
    }

    gl.setScissorTest(false);
    gl.setViewport(0, 0, w, h);
    gl.autoClear = prevAutoClear;
  }, 1);

  return null;
};

/** Authentic industrial CCTV OSD overlay for active single angled camera view */
export const CctvOsdOverlay: React.FC<{
  camera: WarehouseCamera;
  nightVision: boolean;
  onToggleNightVision: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
  onOpenWall?: () => void;
}> = ({ camera, nightVision, onToggleNightVision, onPrev, onNext, onExit, onOpenWall }) => {
  const [clock, setClock] = useState(() => new Date().toTimeString().slice(0, 8));
  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date().toTimeString().slice(0, 8)), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* Subtle Night-Vision / IR green tint when enabled */}
      {nightVision && (
        <div
          className="absolute inset-0"
          style={{
            background: 'radial-gradient(circle, rgba(16,185,129,0.08) 0%, rgba(2,24,14,0.42) 100%)',
            mixBlendMode: 'screen',
          }}
        />
      )}

      {/* Corner camera reticle brackets */}
      <div className="absolute top-14 left-4 w-6 h-6 border-t-2 border-l-2 border-amber-400/70" />
      <div className="absolute top-14 right-4 w-6 h-6 border-t-2 border-r-2 border-amber-400/70" />
      <div className="absolute bottom-14 left-4 w-6 h-6 border-b-2 border-l-2 border-amber-400/70" />
      <div className="absolute bottom-14 right-4 w-6 h-6 border-b-2 border-r-2 border-amber-400/70" />

      {/* Top-left REC + camera identity */}
      <div className="absolute top-16 left-7 flex items-center gap-2 px-2.5 py-1 rounded bg-black/65 border border-white/15 backdrop-blur-sm">
        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
        <span className="mono-num text-[11px] font-bold text-white">{camera.id}</span>
        <span className="text-[10.5px] text-slate-300 font-medium">{camera.label}</span>
      </div>

      {/* Top-right live timestamp + mode */}
      <div className="absolute top-16 right-7 flex items-center gap-2 px-2.5 py-1 rounded bg-black/65 border border-white/15 backdrop-blur-sm mono-num text-[10.5px] text-emerald-300">
        <span className="text-amber-300">FIXED</span>
        <span className="text-slate-500">|</span>
        <span>{nightVision ? 'IR NIGHT' : 'COLOR HD'}</span>
        <span className="text-slate-500">|</span>
        <span className="text-white">{clock}</span>
      </div>

      {/* Bottom control strip (clickable) */}
      <div className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-[#070c16]/90 border border-slate-700/80 backdrop-blur-md shadow-2xl">
        <button
          type="button"
          onClick={onPrev}
          className="h-7 px-2 rounded-md text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-0.5"
          title="Previous camera"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Prev
        </button>
        <button
          type="button"
          onClick={onToggleNightVision}
          className={`h-7 px-2.5 rounded-md text-[10.5px] font-bold flex items-center gap-1 border ${
            nightVision
              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
              : 'border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          <Eye className="w-3 h-3" /> IR Mode
        </button>
        {onOpenWall && (
          <button
            type="button"
            onClick={onOpenWall}
            className="h-7 px-2.5 rounded-md text-[10.5px] font-bold text-amber-300 hover:bg-amber-500/15 border border-amber-500/40 flex items-center gap-1"
          >
            <Grid2x2 className="w-3 h-3" /> All 8 Wall
          </button>
        )}
        <button
          type="button"
          onClick={onNext}
          className="h-7 px-2 rounded-md text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-0.5"
          title="Next camera"
        >
          Next <ChevronRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onExit}
          className="h-7 px-2 rounded-md text-xs text-rose-300 hover:bg-rose-500/20 flex items-center gap-0.5"
          title="Exit camera feed"
        >
          <X className="w-3.5 h-3.5" /> Exit
        </button>
      </div>
    </div>
  );
};
