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
        <mesh castShadow>
          <boxGeometry args={[0.32, 0.26, 0.58]} />
          <meshStandardMaterial color={active ? '#f59e0b' : '#e2e8f0'} roughness={0.35} metalness={0.45} />
        </mesh>
        <mesh position={[0, 0.15, -0.08]}>
          <boxGeometry args={[0.36, 0.04, 0.68]} />
          <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.6} />
        </mesh>
        <mesh position={[0, 0, -0.3]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.06, 14]} />
          <meshStandardMaterial color="#0b1220" roughness={0.1} metalness={0.95} />
        </mesh>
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
 * Round-robin time-sliced multi-camera renderer:
 * Renders ONE angled camera tile per frame into its scissor rect (with preserveDrawingBuffer=true),
 * delivering smooth real-time 4-cam or 8-cam security feeds at 8× lower GPU/CPU cost!
 */
export const MultiCamScissorRenderer: React.FC<{
  cameras: WarehouseCamera[];
  cols: number;
  rows: number;
}> = ({ cameras, cols, rows }) => {
  const { gl, scene, size } = useThree();
  const rrIndex = useRef(0);
  const initialized = useRef(false);

  const camObjs = useMemo(() => {
    return cameras.map((cfg) => {
      const p = new THREE.PerspectiveCamera(cfg.fov, 16 / 9, 0.4, 240);
      p.position.set(...cfg.position);
      p.lookAt(...cfg.target);
      p.updateMatrixWorld(true);
      return p;
    });
  }, [cameras]);

  useEffect(() => {
    initialized.current = false;
    rrIndex.current = 0;
    return () => {
      gl.setScissorTest(false);
      gl.setViewport(0, 0, size.width, size.height);
    };
  }, [gl, size.width, size.height, cols, rows]);

  useFrame(() => {
    if (camObjs.length === 0) return;
    const prevAutoClear = gl.autoClear;
    const prevShadowAuto = gl.shadowMap.autoUpdate;
    gl.autoClear = false;
    gl.setClearColor('#08101d', 1);

    const w = Math.max(1, size.width);
    const h = Math.max(1, size.height);
    const cellW = w / cols;
    const cellH = h / rows;

    if (!initialized.current) {
      initialized.current = true;
      gl.setScissorTest(false);
      gl.setViewport(0, 0, w, h);
      gl.clear(true, true, true);
    }

    const i = rrIndex.current % camObjs.length;
    rrIndex.current = (i + 1) % camObjs.length;

    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = Math.floor(col * cellW);
    const y = Math.floor(h - (row + 1) * cellH);
    const cw = Math.max(1, Math.ceil(cellW));
    const ch = Math.max(1, Math.ceil(cellH));

    const cam = camObjs[i];
    cam.aspect = Math.max(0.1, cw / ch);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    // Refresh shadows only on CAM-01 cycle for smooth throughput
    gl.shadowMap.autoUpdate = i === 0 ? prevShadowAuto : false;
    gl.setScissorTest(true);
    gl.setViewport(x, y, cw, ch);
    gl.setScissor(x, y, cw, ch);
    gl.clear(true, true, false);
    gl.render(scene, cam);

    gl.shadowMap.autoUpdate = prevShadowAuto;
    gl.setScissorTest(false);
    gl.setViewport(0, 0, w, h);
    gl.autoClear = prevAutoClear;
  }, 1);

  return null;
};

/** Authentic industrial CCTV OSD overlay for active single fixed angled camera view */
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
      {nightVision && (
        <div
          className="absolute inset-0"
          style={{
            background: 'radial-gradient(circle, rgba(16,185,129,0.08) 0%, rgba(2,24,14,0.42) 100%)',
            mixBlendMode: 'screen',
          }}
        />
      )}

      <div className="absolute top-14 left-4 w-6 h-6 border-t-2 border-l-2 border-amber-400/70" />
      <div className="absolute top-14 right-4 w-6 h-6 border-t-2 border-r-2 border-amber-400/70" />
      <div className="absolute bottom-14 left-4 w-6 h-6 border-b-2 border-l-2 border-amber-400/70" />
      <div className="absolute bottom-14 right-4 w-6 h-6 border-b-2 border-r-2 border-amber-400/70" />

      <div className="absolute top-16 left-7 flex items-center gap-2 px-2.5 py-1 rounded bg-black/65 border border-white/15 backdrop-blur-sm">
        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
        <span className="mono-num text-[11px] font-bold text-white">{camera.id}</span>
        <span className="text-[10.5px] text-slate-300 font-medium">{camera.label}</span>
      </div>

      <div className="absolute top-16 right-7 flex items-center gap-2 px-2.5 py-1 rounded bg-black/65 border border-white/15 backdrop-blur-sm mono-num text-[10.5px] text-emerald-300">
        <span className="text-amber-300">FIXED</span>
        <span className="text-slate-500">|</span>
        <span>{nightVision ? 'IR NIGHT' : 'COLOR HD'}</span>
        <span className="text-slate-500">|</span>
        <span className="text-white">{clock}</span>
      </div>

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
