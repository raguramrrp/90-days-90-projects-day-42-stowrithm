import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import type { AutomationState, LiveRobot } from '../hooks/useAutomationWS';

const STATE_COLOR: Record<string, string> = {
  moving_to_pick: '#22c55e',
  moving_to_pack: '#10b981',
  picking: '#38bdf8',
  unloading: '#38bdf8',
  moving_to_charge: '#f59e0b',
  charging: '#facc15',
  estop: '#ef4444',
  fault: '#ef4444',
  idle: '#64748b',
};

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

// Strict safe interior floor parking (clear of walls, office, packing tables & conveyor)
const DEFAULT_PARKING: Record<string, [number, number, number]> = {
  'FLT-01': [-17.2, 6.4, 0.85],
  'RCH-02': [-4.0, 4.2, 0.0],
  'PLJ-03': [-12.0, 7.6, 1.57],
  'OPK-04': [3.5, 5.2, 0.0],
  'AGV-05': [9.5, 7.6, -1.57],
  'AMR-06': [24.5, -9.8, 3.14],
};

interface SingleActorProps {
  code: string;
  vType: string;
  liveRef: React.MutableRefObject<AutomationState | null>;
  showBadge: boolean;
  onSelect: (code: string) => void;
}

/** 60fps zero-re-render autonomous warehouse vehicle with hydraulic mast, spinning wheels, strobe beacon & LiDAR arc */
const AnimatedRobotActor: React.FC<SingleActorProps> = React.memo(({ code, vType, liveRef, showBadge, onSelect }) => {
  const groupRef = useRef<THREE.Group>(null);
  const wheelRefs = useRef<Array<THREE.Object3D | null>>([]);
  const beaconRef = useRef<THREE.MeshStandardMaterial>(null);
  const mastCarriageRef = useRef<THREE.Group>(null);
  const cargoRef = useRef<THREE.Group>(null);
  const lidarRef = useRef<THREE.Mesh>(null);
  const pathLineRef = useRef<THREE.Line>(null);
  const pathLineObj = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array(12 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.65 });
    return new THREE.Line(geo, mat);
  }, []);
  const wheelSpin = useRef(0);
  const curPos = useRef<{ x: number; z: number; h: number }>({
    x: (DEFAULT_PARKING[code]?.[0]) ?? 0,
    z: (DEFAULT_PARKING[code]?.[1]) ?? 8,
    h: (DEFAULT_PARKING[code]?.[2]) ?? 0,
  });

  const isForklift = vType === 'counterbalance_forklift' || vType === 'reach_truck' || vType === 'order_picker';
  const isPalletJack = vType === 'pallet_jack';
  const bodyColor =
    vType === 'counterbalance_forklift'
      ? '#f59e0b'
      : vType === 'reach_truck'
      ? '#0ea5e9'
      : vType === 'order_picker'
      ? '#f97316'
      : vType === 'pallet_jack'
      ? '#eab308'
      : vType === 'amr'
      ? '#8b5cf6'
      : '#1e293b';

  useFrame((clockState, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const t = clockState.clock.elapsedTime;
    const auto = liveRef.current;
    const robot: LiveRobot | undefined = auto?.robots.find((r) => r.vehicle_code === code);
    const grp = groupRef.current;
    if (!grp) return;

    const rawX = robot && (auto?.running || auto?.tick) ? robot.x : (DEFAULT_PARKING[code]?.[0] ?? 0);
    const rawZ = robot && (auto?.running || auto?.tick) ? robot.z : (DEFAULT_PARKING[code]?.[1] ?? 6);
    // Double-enforce interior wall/table clearance bounds in 3D too
    const targetX = Math.max(-31.5, Math.min(31.5, rawX));
    const targetZ = Math.max(-10.8, Math.min(8.6, rawZ));
    const targetH = robot && (auto?.running || auto?.tick) ? robot.heading : (DEFAULT_PARKING[code]?.[2] ?? 0);

    const smooth = 1 - Math.exp(-7.5 * dt);
    const prevX = curPos.current.x;
    const prevZ = curPos.current.z;
    curPos.current.x += (targetX - curPos.current.x) * smooth;
    curPos.current.z += (targetZ - curPos.current.z) * smooth;
    curPos.current.h = lerpAngle(curPos.current.h, targetH, 1 - Math.exp(-8.5 * dt));

    grp.position.set(curPos.current.x, 0, curPos.current.z);
    grp.rotation.y = curPos.current.h;

    // Spin wheels proportionally to true displacement velocity
    const step = Math.hypot(curPos.current.x - prevX, curPos.current.z - prevZ);
    if (step > 0.0005) {
      wheelSpin.current += step * 3.1;
      for (const w of wheelRefs.current) {
        if (w) w.rotation.x = wheelSpin.current;
      }
    }

    // Beacon pulse & state color
    const st = robot?.state || 'idle';
    const colHex = STATE_COLOR[st] || '#64748b';
    if (beaconRef.current) {
      const pulse = st === 'estop' || st === 'fault' ? (Math.sin(t * 14) > 0 ? 3.2 : 0.2) : 1.0 + Math.sin(t * 6.5) * 0.7;
      beaconRef.current.color.set(colHex);
      beaconRef.current.emissive.set(colHex);
      beaconRef.current.emissiveIntensity = pulse;
    }

    // Hydraulic mast carriage raises smoothly while picking/unloading or carrying
    if (mastCarriageRef.current) {
      const targetLift = st === 'picking' ? 1.45 : st === 'unloading' ? 0.85 : robot?.carrying_sku ? 0.42 : 0.0;
      mastCarriageRef.current.position.y += (targetLift - mastCarriageRef.current.position.y) * (1 - Math.exp(-5 * dt));
    }

    // Show carried pallet/carton only when robot actually carries stock
    if (cargoRef.current) {
      cargoRef.current.visible = Boolean(robot?.carrying_sku);
    }

    // Breathing LiDAR floor safety cone for autonomous units
    if (lidarRef.current) {
      const activeMove = st.startsWith('moving') || st === 'picking';
      lidarRef.current.visible = activeMove;
      const mat = lidarRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.16 + Math.sin(t * 4.2) * 0.07;
      mat.color.set(colHex);
    }

    // Live on-floor A* path preview ribbon (zero React re-renders!)
    if (pathLineRef.current) {
      const preview = robot?.path_preview || [];
      const geo = pathLineObj.geometry as THREE.BufferGeometry;
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      const maxPts = Math.min(11, preview.length);
      if (maxPts > 0 && st.startsWith('moving')) {
        attr.setXYZ(0, curPos.current.x, 0.09, curPos.current.z);
        for (let i = 0; i < maxPts; i++) {
          const px = Math.max(-31.5, Math.min(31.5, preview[i].x));
          const pz = Math.max(-10.8, Math.min(8.6, preview[i].z));
          attr.setXYZ(i + 1, px, 0.09, pz);
        }
        attr.needsUpdate = true;
        geo.setDrawRange(0, maxPts + 1);
        (pathLineObj.material as THREE.LineBasicMaterial).color.set(colHex);
      } else {
        geo.setDrawRange(0, 0);
      }
    }
  });

  return (
    <>
    <primitive object={pathLineObj} ref={pathLineRef} />
    <group
      ref={groupRef}
      onClick={(e) => {
        if (e.delta > 6) return;
        e.stopPropagation();
        onSelect(code);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      {/* Projected LiDAR floor safety zone ahead of vehicle */}
      <mesh ref={lidarRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 1.55]} visible={false}>
        <circleGeometry args={[1.35, 24, -Math.PI * 0.42, Math.PI * 0.84]} />
        <meshBasicMaterial color="#22c55e" transparent opacity={0.18} depthWrite={false} />
      </mesh>

      {isForklift ? (
        <group scale={[1.02, 1.02, 1.02]}>
          {/* Chassis */}
          <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
            <boxGeometry args={[1.12, 0.28, 1.95]} />
            <meshStandardMaterial color="#111827" roughness={0.6} metalness={0.48} />
          </mesh>
          {/* Painted counterweight body */}
          <RoundedBox args={[1.18, 0.78, 1.44]} radius={0.12} smoothness={3} position={[0, 0.78, -0.32]} castShadow>
            <meshStandardMaterial color={bodyColor} roughness={0.3} metalness={0.35} />
          </RoundedBox>
          <mesh position={[0, 0.72, -0.36]}>
            <boxGeometry args={[1.22, 0.14, 1.28]} />
            <meshStandardMaterial color="#0f172a" roughness={0.5} />
          </mesh>
          {/* Overhead guard cage */}
          {[[-0.48, 1.55, -0.8], [0.48, 1.55, -0.8], [-0.48, 1.55, 0.3], [0.48, 1.55, 0.3]].map((pos, i) => (
            <mesh key={i} position={pos as [number, number, number]} castShadow>
              <boxGeometry args={[0.075, 1.15, 0.075]} />
              <meshStandardMaterial color="#1e293b" roughness={0.38} metalness={0.65} />
            </mesh>
          ))}
          <mesh position={[0, 2.12, -0.25]} castShadow>
            <boxGeometry args={[1.08, 0.08, 1.22]} />
            <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.62} />
          </mesh>
          {/* Pulsing state strobe beacon */}
          <mesh position={[0, 2.25, -0.62]}>
            <cylinderGeometry args={[0.075, 0.095, 0.18, 14]} />
            <meshStandardMaterial ref={beaconRef} color="#22c55e" emissive="#22c55e" emissiveIntensity={1.6} />
          </mesh>
          {/* Twin steel mast rails */}
          {[-0.36, 0.36].map((mx, i) => (
            <mesh key={i} position={[mx, 1.72, 0.86]} castShadow>
              <boxGeometry args={[0.1, 3.15, 0.14]} />
              <meshStandardMaterial color="#334155" roughness={0.32} metalness={0.78} />
            </mesh>
          ))}
          <mesh position={[0, 1.42, 0.86]}>
            <cylinderGeometry args={[0.052, 0.052, 2.25, 10]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.18} metalness={0.92} />
          </mesh>
          {/* Hydraulic moving fork carriage + load */}
          <group ref={mastCarriageRef}>
            <mesh position={[0, 0.56, 0.98]}>
              <boxGeometry args={[0.92, 0.42, 0.08]} />
              <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.7} />
            </mesh>
            {[-0.26, 0.26].map((fx, i) => (
              <mesh key={i} position={[fx, 0.32, 1.56]} castShadow>
                <boxGeometry args={[0.12, 0.05, 1.18]} />
                <meshStandardMaterial color="#64748b" roughness={0.3} metalness={0.82} />
              </mesh>
            ))}
            <group ref={cargoRef} visible={false} position={[0, 0.4, 1.58]}>
              <mesh castShadow><boxGeometry args={[1.05, 0.1, 1.0]} /><meshStandardMaterial color="#9a6b3e" roughness={0.86} /></mesh>
              <mesh position={[0, 0.46, 0]} castShadow><boxGeometry args={[0.92, 0.82, 0.86]} /><meshStandardMaterial color="#c99660" roughness={0.82} /></mesh>
            </group>
          </group>
          {/* Spinning wheels */}
          {[[-0.58, 0.33, 0.62, 0.33], [0.58, 0.33, 0.62, 0.33], [-0.54, 0.26, -0.76, 0.26], [0.54, 0.26, -0.76, 0.26]].map(([wx, wy, wz, r], i) => (
            <group key={i} position={[wx, wy, wz]} ref={(el) => { wheelRefs.current[i] = el; }}>
              <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                <cylinderGeometry args={[r, r, 0.22, 16]} />
                <meshStandardMaterial color="#0b101b" roughness={0.92} />
              </mesh>
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[r * 0.46, r * 0.46, 0.24, 12]} />
                <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.62} />
              </mesh>
            </group>
          ))}
          {/* LED headlights */}
          {[-0.36, 0.36].map((lx, i) => (
            <mesh key={i} position={[lx, 1.18, 0.44]}>
              <boxGeometry args={[0.14, 0.08, 0.08]} />
              <meshStandardMaterial color="#fef08a" emissive="#fef08a" emissiveIntensity={2.2} />
            </mesh>
          ))}
        </group>
      ) : isPalletJack ? (
        <group>
          <RoundedBox args={[0.85, 0.72, 0.78]} radius={0.08} position={[0, 0.48, -0.45]} castShadow>
            <meshStandardMaterial color={bodyColor} roughness={0.35} metalness={0.3} />
          </RoundedBox>
          <mesh position={[0, 0.92, -0.45]}>
            <cylinderGeometry args={[0.06, 0.075, 0.14, 12]} />
            <meshStandardMaterial ref={beaconRef} color="#22c55e" emissive="#22c55e" emissiveIntensity={1.5} />
          </mesh>
          <group ref={mastCarriageRef}>
            {[-0.24, 0.24].map((fx, i) => (
              <mesh key={i} position={[fx, 0.16, 0.52]} castShadow>
                <boxGeometry args={[0.16, 0.08, 1.35]} />
                <meshStandardMaterial color="#475569" metalness={0.75} roughness={0.35} />
              </mesh>
            ))}
            <group ref={cargoRef} visible={false} position={[0, 0.55, 0.55]}>
              <mesh castShadow><boxGeometry args={[0.92, 0.72, 0.9]} /><meshStandardMaterial color="#c99660" roughness={0.82} /></mesh>
            </group>
          </group>
        </group>
      ) : (
        /* Sleek autonomous AGV / AMR unit */
        <group>
          <RoundedBox args={[1.38, 0.28, 1.72]} radius={0.09} smoothness={3} position={[0, 0.2, 0]} castShadow>
            <meshStandardMaterial color={bodyColor} roughness={0.32} metalness={0.7} />
          </RoundedBox>
          {/* Glowing LED chassis light ring */}
          <mesh position={[0, 0.35, 0]}>
            <boxGeometry args={[1.4, 0.055, 1.74]} />
            <meshStandardMaterial ref={beaconRef} color="#0ea5e9" emissive="#0ea5e9" emissiveIntensity={1.7} />
          </mesh>
          {/* LiDAR dome turret */}
          <mesh position={[0, 0.42, 0.62]}>
            <cylinderGeometry args={[0.16, 0.18, 0.14, 16]} />
            <meshStandardMaterial color="#0f172a" roughness={0.12} metalness={0.9} />
          </mesh>
          <group ref={cargoRef} visible={false} position={[0, 0.74, -0.05]}>
            <mesh castShadow><boxGeometry args={[0.96, 0.7, 0.98]} /><meshStandardMaterial color="#d1a16d" roughness={0.8} /></mesh>
            <mesh position={[0, 0.36, 0]}><boxGeometry args={[0.14, 0.02, 0.94]} /><meshStandardMaterial color="#f5e1c0" /></mesh>
          </group>
          {[[-0.64, 0.16, 0.5], [0.64, 0.16, 0.5], [-0.64, 0.16, -0.5], [0.64, 0.16, -0.5]].map(([wx, wy, wz], i) => (
            <group key={i} position={[wx, wy, wz]} ref={(el) => { wheelRefs.current[i] = el; }}>
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.16, 0.16, 0.12, 12]} />
                <meshStandardMaterial color="#0b101b" roughness={0.9} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {showBadge && (
        <Html position={[0, isForklift ? 2.75 : 1.55, 0]} center distanceFactor={28} zIndexRange={[5, 0]}>
          <button
            type="button"
            onPointerDown={(e) => { e.stopPropagation(); onSelect(code); }}
            onClick={(e) => { e.stopPropagation(); onSelect(code); }}
            className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-amber-400/60 text-[9px] font-bold text-amber-200 whitespace-nowrap hover:bg-amber-500 hover:text-slate-950 cursor-pointer"
          >
            {code}
          </button>
        </Html>
      )}
    </group>
    </>
  );
});

export const LiveRobotFleet: React.FC<{
  vehicles: Array<{ vehicle_code: string; vehicle_type: string }>;
  liveRef: React.MutableRefObject<AutomationState | null>;
  showBadge: boolean;
  onSelect: (code: string) => void;
}> = React.memo(({ vehicles, liveRef, showBadge, onSelect }) => (
  <>
    {vehicles.map((v) => (
      <AnimatedRobotActor
        key={v.vehicle_code}
        code={v.vehicle_code}
        vType={v.vehicle_type}
        liveRef={liveRef}
        showBadge={showBadge}
        onSelect={onSelect}
      />
    ))}
  </>
));

/** Realistic scrolling rubber conveyor belt with gliding cartons, true axle-rolling end drums & laser scan arch */
export const LiveConveyorSystem: React.FC<{
  liveRef: React.MutableRefObject<AutomationState | null>;
}> = React.memo(({ liveRef }) => {
  const boxRefs = useRef<Array<THREE.Mesh | null>>([]);
  const rollerRefs = useRef<Array<THREE.Mesh | null>>([]);
  const laserMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const progressRef = useRef([0.08, 0.36, 0.64, 0.9]);

  // Procedural textured dark rubber conveyor belt with white chevron guide cleats
  const beltTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#141922';
      ctx.fillRect(0, 0, 256, 128);
      for (let x = 0; x < 256; x += 32) {
        ctx.fillStyle = '#263042';
        ctx.fillRect(x, 6, 4, 116);
      }
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 0, 256, 5);
      ctx.fillRect(0, 123, 256, 5);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.repeat.set(9, 1);
    return t;
  }, []);

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const auto = liveRef.current;
    const sys = auto?.systems;
    const beltOn = sys ? sys.conveyor_on : true;
    const scanOn = sys ? sys.scanner_gate_on : true;
    const cMult = sys ? sys.conveyor_speed : 1.0;
    const speedFactor = auto?.estop || !beltOn ? 0 : 0.14 * cMult * (auto?.running ? Math.max(0.8, (auto.speed || 1) * 0.5) : 0.7);

    // Scroll rubber belt texture cleanly along +X
    beltTex.offset.x -= speedFactor * dt * 9.0;

    let scanning = false;
    for (let i = 0; i < progressRef.current.length; i++) {
      progressRef.current[i] = (progressRef.current[i] + speedFactor * dt) % 1.0;
      const x = -6.8 + progressRef.current[i] * 13.6;
      const m = boxRefs.current[i];
      if (m) m.position.x = x;
      if (Math.abs(x - 1.6) < 0.45) scanning = true;
    }

    // Rotate cylindrical rollers strictly around their OWN cylinder axle (local Y inside X-rotated cylinder)!
    for (const r of rollerRefs.current) {
      if (r) r.rotation.y -= speedFactor * dt * 22;
    }

    if (laserMatRef.current) {
      if (!scanOn) {
        laserMatRef.current.opacity = 0;
      } else {
        laserMatRef.current.color.set(scanning ? '#22c55e' : '#ef4444');
        laserMatRef.current.opacity = scanning ? 0.72 : 0.25;
      }
    }
  });

  return (
    <group position={[-4.5, 0, 12.6]}>
      {/* Steel side frame rails */}
      <mesh position={[0, 0.58, -0.5]} castShadow><boxGeometry args={[14.6, 0.16, 0.08]} /><meshStandardMaterial color="#334155" roughness={0.4} metalness={0.75} /></mesh>
      <mesh position={[0, 0.58, 0.5]} castShadow><boxGeometry args={[14.6, 0.16, 0.08]} /><meshStandardMaterial color="#334155" roughness={0.4} metalness={0.75} /></mesh>
      {/* Support legs */}
      {[-6.5, -2.2, 2.2, 6.5].map((lx, i) => (
        <group key={i} position={[lx, 0.29, 0]}>
          <mesh position={[0, 0, -0.44]}><boxGeometry args={[0.1, 0.58, 0.1]} /><meshStandardMaterial color="#1e293b" metalness={0.7} /></mesh>
          <mesh position={[0, 0, 0.44]}><boxGeometry args={[0.1, 0.58, 0.1]} /><meshStandardMaterial color="#1e293b" metalness={0.7} /></mesh>
        </group>
      ))}
      {/* Continuous scrolling dark rubber conveyor belt */}
      <mesh position={[0, 0.65, 0]} receiveShadow>
        <boxGeometry args={[14.4, 0.06, 0.88]} />
        <meshStandardMaterial map={beltTex} roughness={0.72} metalness={0.08} />
      </mesh>
      {/* Two steel drive end-drums spinning around their true Z axle */}
      {[-7.22, 7.22].map((dx, i) => (
        <mesh
          key={i}
          ref={(el) => { rollerRefs.current[i] = el; }}
          position={[dx, 0.63, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry args={[0.08, 0.08, 0.92, 16]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.2} />
        </mesh>
      ))}
      {/* Continuous 60fps gliding cartons */}
      {[0, 1, 2, 3].map((i) => (
        <mesh
          key={i}
          ref={(el) => { boxRefs.current[i] = el; }}
          position={[-6.8 + i * 3.4, 0.92, 0]}
          castShadow
        >
          <boxGeometry args={[0.62, i % 2 === 0 ? 0.48 : 0.4, 0.54]} />
          <meshStandardMaterial color={i === 1 ? '#e2e8f0' : i === 2 ? '#c99660' : '#b8824d'} roughness={0.76} />
        </mesh>
      ))}
      {/* Overhead Auto-Scan Laser Barcode Arch */}
      <group position={[1.6, 0, 0]}>
        <mesh position={[0, 1.32, -0.58]}><boxGeometry args={[0.14, 1.65, 0.14]} /><meshStandardMaterial color="#1e293b" metalness={0.7} /></mesh>
        <mesh position={[0, 1.32, 0.58]}><boxGeometry args={[0.14, 1.65, 0.14]} /><meshStandardMaterial color="#1e293b" metalness={0.7} /></mesh>
        <mesh position={[0, 2.12, 0]}><boxGeometry args={[0.38, 0.18, 1.32]} /><meshStandardMaterial color="#0f172a" metalness={0.75} /></mesh>
        <mesh position={[0, 1.36, 0]}>
          <planeGeometry args={[0.06, 1.35]} />
          <meshBasicMaterial ref={laserMatRef} color="#ef4444" transparent opacity={0.28} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
});

/** Continuously spinning rooftop HVAC exhaust turbines controlled by systems.hvac_on */
export const LiveRoofFans: React.FC<{
  liveRef?: React.MutableRefObject<AutomationState | null>;
}> = React.memo(({ liveRef }) => {
  const fanRefs = useRef<Array<THREE.Group | null>>([]);
  const fanSpeed = useRef(5.0);
  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const hvacOn = liveRef?.current?.systems ? liveRef.current.systems.hvac_on : true;
    const target = hvacOn ? 5.2 : 0.0;
    fanSpeed.current += (target - fanSpeed.current) * (1 - Math.exp(-3.0 * dt));
    for (let i = 0; i < fanRefs.current.length; i++) {
      const f = fanRefs.current[i];
      if (f) f.rotation.y += dt * (fanSpeed.current + (hvacOn ? i * 0.5 : 0));
    }
  });
  return (
    <>
      {[-24, 2, 24].map((hx, i) => (
        <group key={i} position={[hx, 13.45, -12.2]}>
          <mesh castShadow>
            <boxGeometry args={[4.4, 1.5, 2.8]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.45} metalness={0.55} />
          </mesh>
          <mesh position={[0, 0.78, 0]}>
            <cylinderGeometry args={[0.62, 0.62, 0.16, 16]} />
            <meshStandardMaterial color="#0f172a" metalness={0.8} roughness={0.3} />
          </mesh>
          <group ref={(el) => { fanRefs.current[i] = el; }} position={[0, 0.89, 0]}>
            <mesh><boxGeometry args={[1.05, 0.03, 0.16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} /></mesh>
            <mesh rotation={[0, Math.PI / 2, 0]}><boxGeometry args={[1.05, 0.03, 0.16]} /><meshStandardMaterial color="#cbd5e1" metalness={0.9} /></mesh>
          </group>
        </group>
      ))}
    </>
  );
});
