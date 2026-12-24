"""Autonomous Warehouse Control System (WCS) engine.

Provides:
- Discrete-event multi-robot simulation on the real aisle graph
- Time-expanded MAPF node reservation table (collision/deadlock prevention)
- Autonomous battery drain & auto-charging dispatch
- Dynamic obstacle detouring (blocked aisles)
- Exception queue (temp excursion, weight mismatch, heartbeat timeout, blocked aisle)
- Auto-wave order dispatch
- VDA 5050 v2.0 compatible state/order JSON payloads
- Rolling Zone D cold-chain sensor time-series
- Append-only event timeline & shift replay buffer
"""
from __future__ import annotations

import asyncio
import math
import random
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import Location, Order, Product, Vehicle, Warehouse, Zone
from app.services.routing import WarehouseGraph, load_warehouse_graph


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class RobotState:
    vehicle_code: str
    vehicle_type: str
    model_name: str
    capacity_kg: float
    x: float
    z: float
    heading: float = 0.0
    target_x: float = 0.0
    target_z: float = 0.0
    battery_pct: float = 90.0
    state: str = "idle"  # idle, moving_to_pick, picking, moving_to_pack, unloading, moving_to_charge, charging, estop, fault
    speed_mps: float = 2.2
    current_node_id: int | None = None
    current_node_code: str = ""
    path_nodes: list[dict[str, Any]] = field(default_factory=list)
    path_index: int = 0
    carrying_sku: str | None = None
    carrying_name: str | None = None
    active_job_id: str | None = None
    target_loc_code: str | None = None
    dwell_ticks: int = 0
    last_heartbeat: float = field(default_factory=time.time)
    distance_traveled_m: float = 0.0
    jobs_completed: int = 0
    order_id_vda: str = ""
    vda_sequence_id: int = 0

    def to_dict(self) -> dict[str, Any]:
        health_pct = max(55.0, round(100.0 - self.distance_traveled_m * 0.04, 1))
        return {
            "vehicle_code": self.vehicle_code,
            "vehicle_type": self.vehicle_type,
            "model_name": self.model_name,
            "capacity_kg": self.capacity_kg,
            "x": round(self.x, 2),
            "z": round(self.z, 2),
            "heading": round(self.heading, 3),
            "battery_pct": round(self.battery_pct, 1),
            "state": self.state,
            "current_node_code": self.current_node_code,
            "carrying_sku": self.carrying_sku,
            "carrying_name": self.carrying_name,
            "active_job_id": self.active_job_id,
            "target_loc_code": self.target_loc_code,
            "distance_traveled_m": round(self.distance_traveled_m, 1),
            "jobs_completed": self.jobs_completed,
            "health_pct": health_pct,
            "maintenance_due": health_pct < 75.0,
            "remaining_waypoints": max(0, len(self.path_nodes) - self.path_index),
            "path_preview": self.path_nodes[self.path_index : self.path_index + 12],
        }


class AutonomousWCSEngine:
    def __init__(self) -> None:
        self.initialized: bool = False
        self.warehouse_id: int = 1
        self.running: bool = False
        self.estop: bool = False
        self.speed: float = 1.0
        self.tick_count: int = 0
        self.rng = random.Random(202699)

        self.graph: WarehouseGraph | None = None
        self.robots: dict[str, RobotState] = {}
        self.blocked_nodes: set[str] = set()
        self.reservations: dict[tuple[str, int], str] = {}  # (node_code, tick_bucket) -> vehicle_code
        self.charge_node_code: str = "N-D14"
        self.pack_node_code: str = "PACK-01"

        self.pick_pool: list[dict[str, Any]] = []
        self.pending_jobs: deque[dict[str, Any]] = deque()
        self.active_wave_count: int = 0
        self.completed_orders: int = 0
        self.job_seq: int = 100

        self.exceptions: list[dict[str, Any]] = []
        self.exc_seq: int = 1
        self.events: deque[dict[str, Any]] = deque(maxlen=120)
        self.replay_buffer: deque[dict[str, Any]] = deque(maxlen=120)
        self.sensors: deque[dict[str, Any]] = deque(maxlen=40)
        self.zone_d_temp_c: float = 4.6
        self.zone_d_humidity: float = 48.0
        self.temp_spike_active: bool = False
        # Full human-free facility automation subsystems
        self.systems: dict[str, Any] = {
            "lights_on": True,
            "lights_mode": "normal",  # normal, dim, lights_out
            "lights_brightness": 100,
            "conveyor_on": True,
            "conveyor_speed": 1.0,
            "scanner_gate_on": True,
            "dock_01_open": True,
            "dock_02_open": False,
            "dock_02_trailer_locked": False,
            "hvac_on": True,
            "cold_setpoint_c": 4.5,
            "charging_enabled": True,
            "auto_charge_threshold_pct": 25,
            "auto_wave_enabled": True,
            "traffic_mode": "standard",  # standard, strict, express
            "fire_containment": False,
            "zone_lights": {"A": True, "B": True, "C": True, "D": True},
        }
        self.kwh_saved: float = 0.0
        # Zero-human security & resilience state
        self.human_presence_armed: bool = True
        self.intrusion_active: bool = False
        self.thermal_alert_active: bool = False
        self.edge_failover_active: bool = False
        self.loto_zones: dict[str, dict[str, Any]] = {
            z: {"locked": False, "reason": "", "locked_at": None, "locked_by": ""}
            for z in ("A", "B", "C", "D")
        }
        self.anpr_plates: dict[str, dict[str, Any]] = {
            "TN 72 CA 0514": {
                "plate": "TN 72 CA 0514",
                "carrier": "STOWRITHM Freight",
                "dock_code": "DOCK-01",
                "purpose": "outbound",
                "seal_id": "SL-88412",
                "authorized": True,
            },
        }
        self.anpr_events: deque[dict[str, Any]] = deque(maxlen=30)
        self.pending_approvals: list[dict[str, Any]] = []
        self.approval_seq: int = 1
        self.conveyor_items: list[dict[str, Any]] = [
            {"id": "CV-1", "sku": "SKU-1001", "progress": 0.15},
            {"id": "CV-2", "sku": "SKU-1004", "progress": 0.52},
            {"id": "CV-3", "sku": "SKU-1008", "progress": 0.84},
        ]
        self._bg_task: asyncio.Task | None = None
        self._subscribers: set[asyncio.Queue] = set()

    def _log_event(self, kind: str, message: str, entity: str = "SYSTEM", severity: str = "info") -> None:
        self.events.appendleft({
            "id": f"EV-{self.tick_count}-{len(self.events)}",
            "tick": self.tick_count,
            "timestamp": _iso_now(),
            "kind": kind,
            "entity": entity,
            "severity": severity,
            "message": message,
        })

    def ensure_initialized(self, warehouse_id: int = 1) -> None:
        if self.initialized and self.warehouse_id == warehouse_id:
            return
        db: Session = SessionLocal()
        try:
            wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first() or db.query(Warehouse).order_by(Warehouse.id).first()
            if not wh:
                return
            self.warehouse_id = wh.id
            self.graph = load_warehouse_graph(db, wh.id)
            self.blocked_nodes.clear()
            self.reservations.clear()
            self.robots.clear()
            self.exceptions.clear()
            self.events.clear()
            self.replay_buffer.clear()
            self.sensors.clear()
            self.pending_jobs.clear()
            self.tick_count = 0
            self.completed_orders = 0
            self.estop = False
            self.temp_spike_active = False
            self.zone_d_temp_c = 4.6

            # Pick charging & packing nodes dynamically
            if "PACK-01" in self.graph.node_by_code:
                self.pack_node_code = "PACK-01"
            else:
                self.pack_node_code = next(iter(self.graph.node_by_code.keys()), "")
            charge_cands = sorted(
                self.graph.node_by_code.values(),
                key=lambda n: (-n.x_coordinate, n.y_coordinate),
            )
            if charge_cands:
                self.charge_node_code = charge_cands[0].node_code

            vehicles = db.query(Vehicle).filter(Vehicle.warehouse_id == wh.id).order_by(Vehicle.vehicle_code).all()
            safe_slots = [
                (-23.0, 5.5), (-11.5, 5.5), (0.5, 5.5), (12.0, 5.5), (23.5, 5.5), (29.0, -10.5),
            ]
            for idx_v, v in enumerate(vehicles):
                n = self.graph.nodes.get(v.current_node_id) if v.current_node_id else None
                if not n and self.graph.nodes:
                    n = next(iter(self.graph.nodes.values()))
                sx, sz = self._clamp_interior(n.x_coordinate, n.y_coordinate) if n else safe_slots[idx_v % len(safe_slots)]
                self.robots[v.vehicle_code] = RobotState(
                    vehicle_code=v.vehicle_code,
                    vehicle_type=v.vehicle_type,
                    model_name=v.model_name,
                    capacity_kg=v.capacity_kg,
                    x=sx,
                    z=sz,
                    battery_pct=float(v.battery_pct),
                    current_node_id=n.id if n else None,
                    current_node_code=n.node_code if n else "",
                    speed_mps=2.8 if v.vehicle_type in {"agv", "amr"} else 2.2,
                )

            # Build real pick targets from stocked locations in this warehouse
            zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == wh.id).all()]
            locs = db.query(Location).filter(Location.zone_id.in_(zids), Location.status.in_(["occupied", "near_capacity", "full"])).all()
            prods = {p.id: p for p in db.query(Product).all()}
            from app.models import Inventory
            invs = db.query(Inventory).filter(Inventory.location_id.in_([l.id for l in locs]), Inventory.quantity_on_hand > 0).all() if locs else []
            loc_map = {l.id: l for l in locs}
            self.pick_pool = []
            for inv in invs:
                loc = loc_map.get(inv.location_id)
                prod = prods.get(inv.product_id)
                if loc and prod and loc.access_node_id in self.graph.nodes:
                    self.pick_pool.append({
                        "loc_id": loc.id,
                        "loc_code": loc.location_code,
                        "node_id": loc.access_node_id,
                        "node_code": self.graph.nodes[loc.access_node_id].node_code,
                        "sku": prod.sku,
                        "name": prod.name,
                    })

            # Seed initial sensor history
            for i in range(15):
                self.sensors.append({
                    "tick": -15 + i,
                    "timestamp": _iso_now(),
                    "temp_c": round(4.5 + math.sin(i * 0.4) * 0.35, 2),
                    "humidity_pct": round(48.0 + math.cos(i * 0.3) * 1.4, 1),
                    "status": "normal",
                })

            self._log_event("SYSTEM", f"WCS initialized for {wh.name} with {len(self.robots)} autonomous units.")
            self.initialized = True
        finally:
            db.close()

    @staticmethod
    def _clamp_interior(x: float, z: float) -> tuple[float, float]:
        """Keep every robot strictly inside clear interior floor lanes — never entering walls, tables, or conveyor."""
        cx = max(-31.5, min(31.5, float(x)))
        # Keep Z clear of back wall (-16.8), office (-13), packing tables (+11), conveyor (+12.8), front wall (+14.3)
        cz = max(-10.8, min(8.8, float(z)))
        return round(cx, 2), round(cz, 2)

    def _plan_collision_free_path(self, robot: RobotState, target_node_id: int) -> list[dict[str, Any]]:
        if not self.graph or robot.current_node_id is None:
            return []
        start_id = robot.current_node_id
        import heapq
        blocked_ids = {self.graph.node_by_code[c].id for c in self.blocked_nodes if c in self.graph.node_by_code}
        if target_node_id in blocked_ids:
            return []

        pq: list[tuple[float, float, int]] = [(0.0, 0.0, start_id)]
        best_g: dict[int, float] = {start_id: 0.0}
        came_from: dict[int, int] = {}

        while pq:
            _f, g, cur = heapq.heappop(pq)
            if cur == target_node_id:
                ids = [cur]
                while cur in came_from:
                    cur = came_from[cur]
                    ids.append(cur)
                ids.reverse()
                waypoints = []
                for step_i, nid in enumerate(ids):
                    n = self.graph.nodes[nid]
                    # Reserve node time slot in MAPF table
                    self.reservations[(n.node_code, self.tick_count + step_i)] = robot.vehicle_code
                    wx, wz = self._clamp_interior(n.x_coordinate, n.y_coordinate)
                    waypoints.append({
                        "node_id": n.id,
                        "node_code": n.node_code,
                        "x": wx,
                        "z": wz,
                    })
                return waypoints
            for nxt, dist, _vr, cong, status in self.graph.adj.get(cur, []):
                if status == "blocked" or nxt in blocked_ids:
                    continue
                # MAPF conflict penalty if another robot reserved this node at the same tick step
                step_bucket = self.tick_count + len(came_from) % 8
                res_owner = self.reservations.get((self.graph.nodes[nxt].node_code, step_bucket))
                conflict_pen = 6.5 if (res_owner and res_owner != robot.vehicle_code) else 0.0
                ng = g + dist * cong + conflict_pen
                if ng < best_g.get(nxt, math.inf) - 1e-6:
                    best_g[nxt] = ng
                    came_from[nxt] = cur
                    t_n = self.graph.nodes[target_node_id]
                    c_n = self.graph.nodes[nxt]
                    h = math.hypot(c_n.x_coordinate - t_n.x_coordinate, c_n.y_coordinate - t_n.y_coordinate)
                    heapq.heappush(pq, (ng + h, ng, nxt))
        return []

    def dispatch_auto_wave(self, batch_size: int = 4) -> dict[str, Any]:
        self.ensure_initialized(self.warehouse_id)
        if not self.pick_pool:
            return {"queued": 0, "wave": self.active_wave_count}
        self.active_wave_count += 1
        added = 0
        for _ in range(batch_size):
            tgt = self.rng.choice(self.pick_pool)
            self.job_seq += 1
            job = {
                "job_id": f"WAV-{self.active_wave_count}-J{self.job_seq}",
                "wave": self.active_wave_count,
                "sku": tgt["sku"],
                "name": tgt["name"],
                "loc_code": tgt["loc_code"],
                "node_id": tgt["node_id"],
                "node_code": tgt["node_code"],
                "created_at": _iso_now(),
            }
            self.pending_jobs.append(job)
            added += 1
        self._log_event("WAVE", f"Auto-wave #{self.active_wave_count} queued {added} autonomous pick jobs.")
        return {"queued": added, "wave": self.active_wave_count, "pending_total": len(self.pending_jobs)}

    def block_aisle(self, node_code: str, blocked: bool = True) -> dict[str, Any]:
        self.ensure_initialized(self.warehouse_id)
        if blocked:
            self.blocked_nodes.add(node_code)
            self._log_event("SAFETY", f"Obstacle detected at {node_code} — rerouting robots.", entity=node_code, severity="warning")
            self._add_exception("blocked_aisle", f"Aisle obstacle at {node_code}", node_code, "high", "Active robots automatically detoured via alternate aisle edges.")
            # Reroute any robot whose upcoming path hits this node
            for r in self.robots.values():
                if any(w["node_code"] == node_code for w in r.path_nodes[r.path_index:]):
                    if r.path_nodes:
                        dest_id = r.path_nodes[-1]["node_id"]
                        r.path_nodes = self._plan_collision_free_path(r, dest_id)
                        r.path_index = 0
                        self._log_event("REROUTE", f"{r.vehicle_code} dynamically rerouted around {node_code}.", entity=r.vehicle_code)
        else:
            self.blocked_nodes.discard(node_code)
            self._log_event("SAFETY", f"Aisle {node_code} cleared and reopened.", entity=node_code)
        return {"blocked_nodes": sorted(self.blocked_nodes)}

    def _add_exception(self, kind: str, title: str, entity: str, severity: str, auto_action: str) -> dict[str, Any]:
        exc = {
            "id": f"EX-{self.exc_seq:03d}",
            "kind": kind,
            "title": title,
            "entity": entity,
            "severity": severity,
            "auto_action": auto_action,
            "status": "open",
            "created_at": _iso_now(),
        }
        self.exc_seq += 1
        self.exceptions.insert(0, exc)
        return exc

    def inject_exception(self, kind: str) -> dict[str, Any]:
        self.ensure_initialized(self.warehouse_id)
        if kind == "temp_spike":
            self.temp_spike_active = True
            self.zone_d_temp_c = 11.4
            exc = self._add_exception("temp_spike", "Cold Zone D above safe limit (11.4°C)", "ZONE-D", "critical", "Inbound cold picks paused; refrigeration alert raised.")
            self._log_event("SENSOR", "Zone D temperature excursion (11.4°C > 8°C max) — stock quarantined.", entity="ZONE-D", severity="critical")
            return exc
        if kind == "weight_mismatch":
            r = next(iter(self.robots.values()), None)
            ent = r.vehicle_code if r else "PACK-01"
            exc = self._add_exception("weight_mismatch", "Check-weigher variance on outbound carton (-0.42 kg)", ent, "high", "Diverted tote to re-pick verification lane automatically.")
            self._log_event("QC", f"Check-weigher caught mismatch on {ent} — diverted for re-pick.", entity=ent, severity="warning")
            return exc
        if kind == "heartbeat_timeout":
            r = next((rb for rb in self.robots.values() if rb.state != "estop"), None)
            if r:
                r.state = "fault"
                exc = self._add_exception("heartbeat_timeout", f"{r.vehicle_code} heartbeat timeout (>2.0s)", r.vehicle_code, "critical", f"Safety interlock paused {r.vehicle_code} in aisle.")
                self._log_event("SAFETY", f"{r.vehicle_code} heartbeat lost — unit paused safely.", entity=r.vehicle_code, severity="critical")
                return exc
        # default blocked aisle
        cand = next((n.node_code for n in (self.graph.nodes.values() if self.graph else []) if n.node_type == "aisle" and n.node_code not in self.blocked_nodes), "N-M04")
        self.block_aisle(cand, True)
        return self.exceptions[0]

    def resolve_exception(self, exc_id: str) -> dict[str, Any] | None:
        for exc in self.exceptions:
            if exc["id"] == exc_id:
                exc["status"] = "resolved"
                exc["resolved_at"] = _iso_now()
                if exc["kind"] == "temp_spike":
                    self.temp_spike_active = False
                    self.zone_d_temp_c = 4.6
                elif exc["kind"] == "blocked_aisle":
                    self.blocked_nodes.discard(exc["entity"])
                elif exc["kind"] == "heartbeat_timeout":
                    r = self.robots.get(exc["entity"])
                    if r and r.state == "fault":
                        r.state = "idle"
                        r.last_heartbeat = time.time()
                self._log_event("RECOVERY", f"Auto-recovery completed for {exc['id']} ({exc['title']}).", entity=exc["entity"])
                return exc
        return None

    def compute_energy(self) -> dict[str, Any]:
        """Compute live facility power draw (kW) vs full-lit baseline."""
        mode = self.systems.get("lights_mode", "normal")
        bright = float(self.systems.get("lights_brightness", 100)) / 100.0
        if not self.systems.get("lights_on", True) or mode == "lights_out":
            lights_kw = 0.8  # Emergency egress strips only
        elif mode == "dim":
            lights_kw = round(18.0 * max(0.2, bright * 0.35), 1)
        else:
            lights_kw = round(18.0 * max(0.2, bright), 1)

        if self.systems.get("hvac_on", True):
            sp = float(self.systems.get("cold_setpoint_c", 4.5))
            # Lower setpoint demands more chiller power
            hvac_kw = round(24.0 + max(0.0, (6.0 - sp) * 1.8), 1)
        else:
            hvac_kw = 1.2  # Standby controls

        if self.systems.get("conveyor_on", True) and not self.estop:
            c_spd = float(self.systems.get("conveyor_speed", 1.0))
            conveyor_kw = round(6.5 * max(0.3, c_spd), 1)
        else:
            conveyor_kw = 0.3

        charging_count = sum(1 for r in self.robots.values() if r.state == "charging")
        charging_kw = round(charging_count * 4.5 if self.systems.get("charging_enabled", True) else 0.0, 1)

        baseline_kw = 51.2  # Full high-bay lights + HVAC + conveyor @ 1.0x
        power_kw = round(lights_kw + hvac_kw + conveyor_kw + charging_kw, 1)
        savings_pct = round(max(0.0, ((baseline_kw - power_kw) / baseline_kw) * 100.0), 1)
        return {
            "power_kw": power_kw,
            "baseline_kw": baseline_kw,
            "savings_pct": savings_pct,
            "kwh_saved": round(self.kwh_saved, 2),
            "lights_kw": lights_kw,
            "hvac_kw": hvac_kw,
            "conveyor_kw": conveyor_kw,
            "charging_kw": charging_kw,
        }

    def trigger_intrusion(self, zone: str = "B", source: str = "mmWave Radar / Thermal IR") -> dict[str, Any]:
        """Zero-human rule: any detected human silhouette halts fleet, turns on 100% floodlights, seals doors."""
        self.ensure_initialized(self.warehouse_id)
        self.intrusion_active = True
        self.estop = True
        self.running = False
        self.systems["lights_on"] = True
        self.systems["lights_mode"] = "normal"
        self.systems["lights_brightness"] = 100
        self.systems["conveyor_on"] = False
        self.systems["dock_01_open"] = False
        self.systems["dock_02_open"] = False
        for r in self.robots.values():
            r.state = "estop"
        exc = self._add_exception(
            "intrusion",
            f"Unauthorized human presence detected in Zone {zone}",
            f"ZONE-{zone}",
            "critical",
            f"{source}: E-STOP latched, 100% floodlights activated, all dock doors sealed.",
        )
        self._log_event("SECURITY", f"INTRUSION in Zone {zone} ({source}) — building locked down.", entity=f"ZONE-{zone}", severity="critical")
        return exc

    def clear_intrusion(self) -> dict[str, Any]:
        self.intrusion_active = False
        if not self.systems.get("fire_containment") and not self.thermal_alert_active:
            self.estop = False
            for r in self.robots.values():
                if r.state == "estop":
                    r.state = "idle"
        self._log_event("SECURITY", "Intrusion alarm cleared after dual-verified inspection.", entity="FACILITY")
        return self.get_state()

    def trigger_thermal_alert(self, pad: str = "BAY-02") -> dict[str, Any]:
        """Lithium-ion thermal runaway protection: kill charging power & halt nearby robots."""
        self.ensure_initialized(self.warehouse_id)
        self.thermal_alert_active = True
        self.systems["charging_enabled"] = False
        self.estop = True
        self.running = False
        for r in self.robots.values():
            r.state = "estop"
        exc = self._add_exception(
            "thermal_runaway",
            f"Charging bay thermal excursion at {pad} (>68°C)",
            pad,
            "critical",
            "Charger power isolated immediately; fleet halted and suppression alert dispatched.",
        )
        self._log_event("SAFETY", f"THERMAL ALERT on {pad} — charging pads isolated.", entity=pad, severity="critical")
        return exc

    def clear_thermal_alert(self) -> dict[str, Any]:
        self.thermal_alert_active = False
        self.systems["charging_enabled"] = True
        if not self.systems.get("fire_containment") and not self.intrusion_active:
            self.estop = False
            for r in self.robots.values():
                if r.state == "estop":
                    r.state = "idle"
        self._log_event("SAFETY", "Thermal alert cleared — charging pads re-energized.", entity="POWER")
        return self.get_state()

    def trigger_edge_failover(self, active: bool) -> dict[str, Any]:
        """Simulate grid/cloud link loss: park all robots safely at charging bays under local UPS."""
        self.ensure_initialized(self.warehouse_id)
        self.edge_failover_active = active
        if active and self.graph:
            charge_node = self.graph.node_by_code.get(self.charge_node_code)
            if charge_node:
                for r in self.robots.values():
                    if r.state not in {"estop", "fault", "charging"}:
                        r.state = "moving_to_charge"
                        r.path_nodes = self._plan_collision_free_path(r, charge_node.id)
                        r.path_index = 0
            self.systems["lights_mode"] = "dim"
            self._log_event("RESILIENCE", "Edge UPS failover active — robots recalling to charging bays.", entity="UPS", severity="warning")
        else:
            self.systems["lights_mode"] = "normal"
            self._log_event("RESILIENCE", "Grid/cloud link restored — normal autonomous dispatch resumed.", entity="UPS")
        return self.get_state()

    def get_interlocks(self) -> list[dict[str, Any]]:
        return [
            {
                "id": "estop_clear",
                "label": "Emergency Stop Loop",
                "ok": not self.estop,
                "detail": "Hardwired E-STOP latched — fleet halted." if self.estop else "Safety loop closed and healthy.",
            },
            {
                "id": "dock_02_lock",
                "label": "Dock 02 Trailer Restraint",
                "ok": bool(self.systems.get("dock_02_trailer_locked")) or not bool(self.systems.get("dock_02_open")),
                "detail": (
                    "Dock 02 unlocked — opening blocked by safety interlock."
                    if not self.systems.get("dock_02_trailer_locked")
                    else "Trailer locked at Dock 02 — door cleared to open."
                ),
            },
            {
                "id": "cold_chain",
                "label": "Zone D Cold-Chain Limit",
                "ok": self.zone_d_temp_c <= 8.0,
                "detail": f"Zone D at {self.zone_d_temp_c:.1f}°C (limit 8.0°C).",
            },
            {
                "id": "aisles_clear",
                "label": "Aisle Obstacle Interlock",
                "ok": len(self.blocked_nodes) == 0,
                "detail": "All robot lanes unobstructed." if not self.blocked_nodes else f"Blocked nodes: {', '.join(sorted(self.blocked_nodes))}",
            },
            {
                "id": "zero_human",
                "label": "Zero-Human Perimeter Guard",
                "ok": not self.intrusion_active,
                "detail": (
                    "CRITICAL: Unauthorized human presence detected — lockdown active."
                    if self.intrusion_active
                    else ("Armed — mmWave/IR sensors clear." if self.human_presence_armed else "Disarmed (maintenance mode).")
                ),
            },
            {
                "id": "thermal_bay",
                "label": "Battery Thermal Protection",
                "ok": not self.thermal_alert_active,
                "detail": "Thermal excursion — charger power isolated." if self.thermal_alert_active else "All charging pads within safe temp.",
            },
        ]

    def get_shift_handover(self) -> dict[str, Any]:
        robots = [r.to_dict() for r in self.robots.values()]
        avg_bat = round(sum(r["battery_pct"] for r in robots) / max(1, len(robots)), 1)
        maint_due = [r["vehicle_code"] for r in robots if r["maintenance_due"]]
        return {
            "generated_at": _iso_now(),
            "warehouse_id": self.warehouse_id,
            "tick": self.tick_count,
            "completed_orders": self.completed_orders,
            "pending_jobs": len(self.pending_jobs),
            "active_waves": self.active_wave_count,
            "fleet_count": len(robots),
            "avg_battery_pct": avg_bat,
            "maintenance_due": maint_due,
            "open_exceptions": sum(1 for e in self.exceptions if e["status"] == "open"),
            "resolved_exceptions": sum(1 for e in self.exceptions if e["status"] == "resolved"),
            "zone_d_temp_c": self.zone_d_temp_c,
            "energy": self.compute_energy(),
            "interlocks": self.get_interlocks(),
            "systems": dict(self.systems),
        }

    def update_systems(self, updates: dict[str, Any], override_interlock: bool = False) -> dict[str, Any]:
        self.ensure_initialized(self.warehouse_id)
        # Hard safety interlock: cannot open Dock Door 02 unless trailer restraint is locked
        will_lock = updates.get("dock_02_trailer_locked", self.systems.get("dock_02_trailer_locked", False))
        if updates.get("dock_02_open") is True and not will_lock and not override_interlock:
            self._log_event(
                "INTERLOCK",
                "Blocked opening Dock Door 02 — engage Dock 02 Trailer Lock first.",
                entity="DOCK-02",
                severity="warning",
            )
            return {
                "error": "Safety interlock: lock the trailer restraint at Dock 02 before opening Dock Door 02.",
                "code": "INTERLOCK_DOCK_02",
            }
        # Auto-close Dock 02 if trailer lock is disengaged while door is open
        if updates.get("dock_02_trailer_locked") is False and self.systems.get("dock_02_open") and not updates.get("dock_02_open"):
            self.systems["dock_02_open"] = False
            self._log_event("INTERLOCK", "Dock Door 02 auto-shut after trailer lock released.", entity="DOCK-02")

        # Hard safety containment mode: latch E-STOP, seal all doors, kill HVAC & main lights
        if updates.get("fire_containment") is True:
            self.estop = True
            self.running = False
            self.systems["fire_containment"] = True
            self.systems["dock_01_open"] = False
            self.systems["dock_02_open"] = False
            self.systems["hvac_on"] = False
            self.systems["conveyor_on"] = False
            self.systems["lights_mode"] = "dim"
            for r in self.robots.values():
                r.state = "estop"
            self._log_event("SAFETY", "FIRE CONTAINMENT engaged — doors sealed, HVAC & conveyor off, fleet halted.", entity="FACILITY", severity="critical")
            self._add_exception("fire_containment", "Fire Containment Mode Active", "FACILITY", "critical", "All doors sealed, HVAC shutdown, egress lighting active.")
            return self.get_state()
        if updates.get("fire_containment") is False and self.systems.get("fire_containment"):
            self.systems["fire_containment"] = False
            self.estop = False
            for r in self.robots.values():
                if r.state == "estop":
                    r.state = "idle"
            self._log_event("SAFETY", "Fire Containment cleared — systems ready for restart.", entity="FACILITY")

        allowed = {
            "lights_on", "lights_mode", "lights_brightness",
            "conveyor_on", "conveyor_speed", "scanner_gate_on",
            "dock_01_open", "dock_02_open", "dock_02_trailer_locked",
            "hvac_on", "cold_setpoint_c", "charging_enabled",
            "auto_charge_threshold_pct", "auto_wave_enabled", "traffic_mode", "zone_lights",
        }
        changed = []
        for k, v in updates.items():
            if k in allowed and v is not None:
                self.systems[k] = v
                changed.append(f"{k}={v}")
        if changed:
            self._log_event("SYSTEM", f"Facility controls updated: {', '.join(changed)}.")
        return self.get_state()

    def control_robot(self, vehicle_code: str, action: str) -> dict[str, Any] | None:
        self.ensure_initialized(self.warehouse_id)
        r = self.robots.get(vehicle_code)
        if not r:
            return None
        if action == "pause":
            r.state = "fault"
            self._log_event("ROBOT", f"{vehicle_code} manually paused by operator.", entity=vehicle_code, severity="warning")
        elif action == "resume":
            r.state = "idle" if not r.path_nodes else "moving_to_pick"
            self._log_event("ROBOT", f"{vehicle_code} resumed autonomous dispatch.", entity=vehicle_code)
        elif action == "charge" and self.graph:
            charge_node = self.graph.node_by_code.get(self.charge_node_code)
            if charge_node:
                r.state = "moving_to_charge"
                r.path_nodes = self._plan_collision_free_path(r, charge_node.id)
                r.path_index = 0
                self._log_event("POWER", f"{vehicle_code} recalled to Battery Charging Bay.", entity=vehicle_code)
        elif action == "service":
            r.distance_traveled_m = 0.0
            r.battery_pct = 100.0
            r.state = "idle"
            self._log_event("MAINT", f"{vehicle_code} preventive maintenance completed — wear counters reset.", entity=vehicle_code)
        return r.to_dict()

    def set_control(self, action: str, speed: float | None = None) -> dict[str, Any]:
        self.ensure_initialized(self.warehouse_id)
        if action == "start":
            if self.estop:
                return {"error": "Release Emergency Stop before starting"}
            self.running = True
            if not self.pending_jobs:
                self.dispatch_auto_wave(4)
            self._log_event("CONTROL", f"Autonomous WCS started ({self.speed}× speed).")
        elif action == "pause":
            self.running = False
            self._log_event("CONTROL", "Autonomous WCS paused.")
        elif action == "speed" and speed:
            self.speed = max(0.5, min(10.0, float(speed)))
            self._log_event("CONTROL", f"Simulation speed set to {self.speed}×.")
        elif action == "estop":
            self.estop = True
            self.running = False
            for r in self.robots.values():
                r.state = "estop"
            self._log_event("SAFETY", "EMERGENCY STOP triggered — all robots halted.", severity="critical")
            self._add_exception("estop", "Facility Emergency Stop activated", "ALL-FLEET", "critical", "All autonomous drive motors interlocked to zero velocity.")
        elif action == "release_estop":
            self.estop = False
            for r in self.robots.values():
                if r.state == "estop":
                    r.state = "idle"
            self._log_event("SAFETY", "Emergency Stop released — fleet ready.")
        elif action == "reset":
            self.initialized = False
            self.running = False
            self.ensure_initialized(self.warehouse_id)
        return self.get_state()

    def step(self) -> None:
        if not self.running or self.estop or not self.graph:
            return
        self.tick_count += 1
        dt = 0.22 * self.speed

        # Advance moving cartons along steel roller conveyor when conveyor power is ON
        if self.systems.get("conveyor_on", True):
            c_spd = float(self.systems.get("conveyor_speed", 1.0))
            for item in self.conveyor_items:
                item["progress"] = (item["progress"] + 0.015 * self.speed * c_spd) % 1.0

        # Accumulate real energy savings (kWh) during lights-out / dim / energy-saving ticks
        en = self.compute_energy()
        if en["power_kw"] < en["baseline_kw"]:
            self.kwh_saved += (en["baseline_kw"] - en["power_kw"]) * (dt / 3600.0) * 12.0

        # Prune stale MAPF reservations
        self.reservations = {k: v for k, v in self.reservations.items() if k[1] >= self.tick_count - 1}

        # Update Zone D cold-chain sensors driven by HVAC setpoint & power
        target_temp = float(self.systems.get("cold_setpoint_c", 4.5))
        if self.temp_spike_active:
            self.zone_d_temp_c = round(min(13.2, self.zone_d_temp_c + self.rng.uniform(-0.1, 0.25)), 2)
        elif not self.systems.get("hvac_on", True):
            self.zone_d_temp_c = round(min(12.0, self.zone_d_temp_c + 0.12), 2)
        else:
            desired = target_temp + math.sin(self.tick_count * 0.2) * 0.35
            self.zone_d_temp_c = round(self.zone_d_temp_c + (desired - self.zone_d_temp_c) * 0.25, 2)
        self.zone_d_humidity = round(48.0 + math.cos(self.tick_count * 0.15) * 1.6, 1)
        self.sensors.append({
            "tick": self.tick_count,
            "timestamp": _iso_now(),
            "temp_c": self.zone_d_temp_c,
            "humidity_pct": self.zone_d_humidity,
            "status": "critical" if self.zone_d_temp_c > 8.0 else "normal",
        })

        # Keep work flowing in lights-out mode when auto-wave scheduler is enabled
        if self.systems.get("auto_wave_enabled", True) and len(self.pending_jobs) < 2 and self.pick_pool and self.tick_count % 8 == 0:
            self.dispatch_auto_wave(3)

        pack_node = self.graph.node_by_code.get(self.pack_node_code)
        charge_node = self.graph.node_by_code.get(self.charge_node_code)

        for r in self.robots.values():
            if r.state in {"estop", "fault"}:
                continue
            r.last_heartbeat = time.time()

            if r.state == "charging":
                if self.systems.get("charging_enabled", True):
                    r.battery_pct = min(100.0, r.battery_pct + 3.5 * dt)
                if r.battery_pct >= 95.0:
                    r.state = "idle"
                    self._log_event("POWER", f"{r.vehicle_code} charged to {r.battery_pct:.0f}% — back online.", entity=r.vehicle_code)
                continue

            if r.state == "picking":
                r.dwell_ticks -= 1
                if r.dwell_ticks <= 0 and pack_node:
                    r.state = "moving_to_pack"
                    r.path_nodes = self._plan_collision_free_path(r, pack_node.id)
                    r.path_index = 0
                    self._log_event("PICK", f"{r.vehicle_code} picked {r.carrying_sku} from {r.target_loc_code} → heading to Packing.", entity=r.vehicle_code)
                continue

            if r.state == "unloading":
                r.dwell_ticks -= 1
                if r.dwell_ticks <= 0:
                    r.jobs_completed += 1
                    self.completed_orders += 1
                    sku_done = r.carrying_sku
                    r.carrying_sku = None
                    r.carrying_name = None
                    r.active_job_id = None
                    r.target_loc_code = None
                    r.state = "idle"
                    self._log_event("COMPLETE", f"{r.vehicle_code} delivered {sku_done} to conveyor → dock staging.", entity=r.vehicle_code)
                continue

            if r.state == "idle":
                # Auto-charge if battery drops below configurable threshold
                chg_thresh = float(self.systems.get("auto_charge_threshold_pct", 25.0))
                if r.battery_pct < chg_thresh and charge_node:
                    r.state = "moving_to_charge"
                    r.path_nodes = self._plan_collision_free_path(r, charge_node.id)
                    r.path_index = 0
                    self._log_event("POWER", f"{r.vehicle_code} low battery ({r.battery_pct:.0f}% < {chg_thresh:.0f}%) — auto-routing to Charging Bay.", entity=r.vehicle_code, severity="warning")
                    continue
                if self.pending_jobs:
                    job = self.pending_jobs.popleft()
                    r.active_job_id = job["job_id"]
                    r.carrying_sku = job["sku"]
                    r.carrying_name = job["name"]
                    r.target_loc_code = job["loc_code"]
                    r.order_id_vda = job["job_id"]
                    r.vda_sequence_id += 1
                    r.path_nodes = self._plan_collision_free_path(r, job["node_id"])
                    r.path_index = 0
                    if r.path_nodes:
                        r.state = "moving_to_pick"
                        self._log_event("DISPATCH", f"Assigned {r.vehicle_code} → {job['sku']} ({job['loc_code']}).", entity=r.vehicle_code)
                continue

            # Advance robot smoothly along waypoints
            if r.path_nodes and r.path_index < len(r.path_nodes):
                wp = r.path_nodes[r.path_index]
                dx = wp["x"] - r.x
                dz = wp["z"] - r.z
                dist = math.hypot(dx, dz)
                traffic_mult = 1.28 if self.systems.get("traffic_mode") == "express" else 0.72 if self.systems.get("traffic_mode") == "strict" else 1.0
                step_dist = r.speed_mps * traffic_mult * dt
                if dist <= step_dist or dist < 0.08:
                    r.x, r.z = wp["x"], wp["z"]
                    r.current_node_id = wp["node_id"]
                    r.current_node_code = wp["node_code"]
                    r.distance_traveled_m += dist
                    r.battery_pct = max(5.0, r.battery_pct - dist * 0.08)
                    r.path_index += 1
                else:
                    r.x += (dx / dist) * step_dist
                    r.z += (dz / dist) * step_dist
                    r.heading = math.atan2(dx, dz)
                    r.distance_traveled_m += step_dist
                    r.battery_pct = max(5.0, r.battery_pct - step_dist * 0.08)

                if r.path_index >= len(r.path_nodes):
                    if r.state == "moving_to_pick":
                        r.state = "picking"
                        r.dwell_ticks = max(1, int(round(3 / max(1.0, self.speed / 2))))
                    elif r.state == "moving_to_pack":
                        r.state = "unloading"
                        r.dwell_ticks = max(1, int(round(2 / max(1.0, self.speed / 2))))
                    elif r.state == "moving_to_charge":
                        r.state = "charging"

        # Save lightweight snapshot into replay buffer
        self.replay_buffer.append({
            "tick": self.tick_count,
            "timestamp": _iso_now(),
            "completed_orders": self.completed_orders,
            "zone_d_temp_c": self.zone_d_temp_c,
            "robots": [
                {"vehicle_code": r.vehicle_code, "x": round(r.x, 2), "z": round(r.z, 2), "state": r.state, "battery_pct": round(r.battery_pct, 1)}
                for r in self.robots.values()
            ],
        })

    def get_vda5050_state(self, vehicle_code: str) -> dict[str, Any] | None:
        r = self.robots.get(vehicle_code)
        if not r:
            return None
        return {
            "headerId": self.tick_count,
            "timestamp": _iso_now(),
            "version": "2.0.0",
            "manufacturer": "STOWRITHM",
            "serialNumber": r.vehicle_code,
            "orderId": r.order_id_vda or "",
            "orderUpdateId": r.vda_sequence_id,
            "lastNodeId": r.current_node_code,
            "lastNodeSequenceId": r.path_index,
            "driving": r.state.startswith("moving"),
            "paused": r.state in {"estop", "fault"},
            "agvPosition": {
                "x": round(r.x, 3),
                "y": round(r.z, 3),
                "theta": round(r.heading, 4),
                "mapId": f"WH-{self.warehouse_id}",
                "positionInitialized": True,
            },
            "batteryState": {
                "batteryCharge": round(r.battery_pct, 1),
                "charging": r.state == "charging",
            },
            "loads": [{"loadId": r.carrying_sku, "loadType": "PALLET"}] if r.carrying_sku else [],
            "nodeStates": [
                {"nodeId": w["node_code"], "sequenceId": i, "released": True}
                for i, w in enumerate(r.path_nodes[r.path_index : r.path_index + 5])
            ],
            "safetyState": {
                "eStop": "MANUAL" if self.estop else "NONE",
                "fieldViolation": r.state == "fault",
            },
        }

    def get_state(self) -> dict[str, Any]:
        return {
            "warehouse_id": self.warehouse_id,
            "running": self.running,
            "estop": self.estop,
            "speed": self.speed,
            "tick": self.tick_count,
            "active_waves": self.active_wave_count,
            "pending_jobs": len(self.pending_jobs),
            "completed_orders": self.completed_orders,
            "blocked_nodes": sorted(self.blocked_nodes),
            "zone_d_temp_c": self.zone_d_temp_c,
            "zone_d_humidity": self.zone_d_humidity,
            "active_reservations": len(self.reservations),
            "systems": dict(self.systems),
            "energy": self.compute_energy(),
            "interlocks": self.get_interlocks(),
            "security": {
                "human_presence_armed": self.human_presence_armed,
                "intrusion_active": self.intrusion_active,
                "thermal_alert_active": self.thermal_alert_active,
                "edge_failover_active": self.edge_failover_active,
                "loto_zones": self.loto_zones,
            },
            "robots": [r.to_dict() for r in self.robots.values()],
            "conveyor_items": self.conveyor_items,
            "exceptions": self.exceptions[:20],
            "open_exceptions": sum(1 for e in self.exceptions if e["status"] == "open"),
            "events": list(self.events)[:35],
            "sensors": list(self.sensors)[-25:],
        }

    def ensure_loop_running(self) -> None:
        if self._bg_task is None or self._bg_task.done():
            self._bg_task = asyncio.create_task(self._loop())

    async def _loop(self) -> None:
        while True:
            await asyncio.sleep(0.18)
            if self.running and not self.estop:
                self.step()
                payload = self.get_state()
                stale = []
                for q in list(self._subscribers):
                    try:
                        if q.full():
                            q.get_nowait()
                        q.put_nowait(payload)
                    except Exception:
                        stale.append(q)
                for q in stale:
                    self._subscribers.discard(q)


wcs_engine = AutonomousWCSEngine()
