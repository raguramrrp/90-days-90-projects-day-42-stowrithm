"""Local zero-dependency Operations Copilot backed by real DB records & live WCS controls."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.models import DemandMetric, Inventory, Location, Order, Product, User
from app.services.audit import record_audit
from app.services.automation import wcs_engine


def handle_copilot_query(
    message: str,
    warehouse_id: int,
    db: Session,
    user: User | None = None,
) -> dict[str, Any]:
    q = (message or "").strip().lower()
    wcs_engine.ensure_initialized(warehouse_id)

    def _can_control() -> bool:
        return user is None or user.role in {"admin", "warehouse_manager", "operator"}

    # --- Action intents (real WCS mutations respecting RBAC & safety interlocks) ---
    if any(k in q for k in ["lights out", "lights-out", "turn off light", "dark mode", "lights off"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot change facility lighting.", "kind": "warning", "action": None}
        res = wcs_engine.update_systems({"lights_mode": "lights_out", "lights_on": False})
        record_audit(db, "copilot.lights_out", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        en = res["energy"]
        return {
            "reply": f"Lights-Out mode enabled. Power load dropped to {en['power_kw']} kW ({en['savings_pct']}% below baseline).",
            "kind": "action",
            "action": "lights_out",
            "metrics": en,
        }

    if any(k in q for k in ["lights on", "normal light", "turn on light", "full bright"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot change facility lighting.", "kind": "warning", "action": None}
        res = wcs_engine.update_systems({"lights_mode": "normal", "lights_on": True, "lights_brightness": 100})
        record_audit(db, "copilot.lights_on", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        return {
            "reply": f"High-bay lights restored to 100% brightness ({res['energy']['power_kw']} kW draw).",
            "kind": "action",
            "action": "lights_on",
        }

    if any(k in q for k in ["stop conveyor", "pause conveyor", "belt off", "stop belt"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot stop conveyor.", "kind": "warning", "action": None}
        wcs_engine.update_systems({"conveyor_on": False})
        record_audit(db, "copilot.conveyor_stop", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        return {"reply": "Conveyor belt stopped cleanly. Laser scan gate holding cartons in queue.", "kind": "action", "action": "conveyor_stop"}

    if any(k in q for k in ["start conveyor", "run conveyor", "belt on", "start belt"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot start conveyor.", "kind": "warning", "action": None}
        wcs_engine.update_systems({"conveyor_on": True})
        record_audit(db, "copilot.conveyor_start", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        return {"reply": "Conveyor belt running at configured speed.", "kind": "action", "action": "conveyor_start"}

    if any(k in q for k in ["dispatch wave", "start wave", "new wave", "release wave"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot dispatch waves.", "kind": "warning", "action": None}
        w = wcs_engine.dispatch_auto_wave(5)
        record_audit(db, "copilot.dispatch_wave", "automation", warehouse_id, user.id if user else None, w)
        db.commit()
        return {"reply": f"Auto-wave #{w['wave']} dispatched ({w['queued']} pick jobs queued; {w['pending_total']} total pending).", "kind": "action", "action": "dispatch_wave"}

    if any(k in q for k in ["open dock 2", "open dock 02", "open dock two"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot operate dock doors.", "kind": "warning", "action": None}
        res = wcs_engine.update_systems({"dock_02_open": True})
        if "error" in res:
            return {"reply": res["error"], "kind": "warning", "action": "interlock_blocked"}
        record_audit(db, "copilot.open_dock_02", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        return {"reply": "Dock Door 02 opened (trailer lock verified).", "kind": "action", "action": "open_dock_02"}

    if any(k in q for k in ["lock dock 2", "lock dock 02", "lock trailer"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot lock dock restraints.", "kind": "warning", "action": None}
        wcs_engine.update_systems({"dock_02_trailer_locked": True})
        record_audit(db, "copilot.lock_dock_02", "facility", warehouse_id, user.id if user else None, {"query": message})
        db.commit()
        return {"reply": "Dock 02 trailer restraint engaged. Door is now cleared to open.", "kind": "action", "action": "lock_dock_02"}

    if any(k in q for k in ["start fleet", "auto run", "auto-run", "start robots", "resume fleet"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot control the fleet.", "kind": "warning", "action": None}
        res = wcs_engine.set_control("start", speed=3.0)
        if "error" in res:
            return {"reply": res["error"], "kind": "warning", "action": "estop_blocked"}
        return {"reply": "Autonomous fleet started at 3× speed.", "kind": "action", "action": "start_fleet"}

    if any(k in q for k in ["pause fleet", "stop fleet", "stop robots", "halt fleet"]):
        if not _can_control():
            return {"reply": f"Blocked: role '{user.role}' cannot control the fleet.", "kind": "warning", "action": None}
        wcs_engine.set_control("pause")
        return {"reply": "Autonomous fleet paused cleanly.", "kind": "action", "action": "pause_fleet"}

    # --- Analytical read intents (real DB + live WCS queries) ---
    if any(k in q for k in ["expir", "fefo", "shelf life", "bad stock"]):
        horizon = date.today() + timedelta(days=90)
        rows = db.query(Product).filter(Product.expiry_date.isnot(None), Product.expiry_date <= horizon).order_by(Product.expiry_date.asc()).limit(6).all()
        if not rows:
            return {"reply": "No SKUs are expiring within the next 90 days.", "kind": "info", "items": []}
        items = [f"{p.sku} ({p.name}) — expires {p.expiry_date.isoformat()}" for p in rows]
        return {"reply": f"Found {len(rows)} SKU(s) expiring within 90 days (FEFO priority):", "kind": "info", "items": items}

    if any(k in q for k in ["low stock", "reorder", "restock", "shortage", "empty"]):
        low = []
        for p in db.query(Product).all():
            oh = sum(i.quantity_on_hand for i in p.inventory_records)
            if oh < p.reorder_point:
                low.append((oh - p.reorder_point, f"{p.sku} — {oh} on hand vs {p.reorder_point} reorder"))
        low.sort(key=lambda x: x[0])
        if not low:
            return {"reply": "All SKUs are currently above their reorder points.", "kind": "info", "items": []}
        return {"reply": f"{len(low)} SKU(s) are below reorder point:", "kind": "info", "items": [x[1] for x in low[:6]]}

    if any(k in q for k in ["temp", "cold", "energy", "power", "kw", "kwh", "zone d", "hvac"]):
        en = wcs_engine.compute_energy()
        return {
            "reply": (
                f"Zone D cold chain is at {wcs_engine.zone_d_temp_c:.1f}°C ({wcs_engine.zone_d_humidity:.1f}% RH, limit 8.0°C). "
                f"Current facility draw is {en['power_kw']} kW vs {en['baseline_kw']} kW baseline ({en['savings_pct']}% savings, {en['kwh_saved']:.2f} kWh saved)."
            ),
            "kind": "info",
            "items": [
                f"Lights: {en['lights_kw']} kW ({wcs_engine.systems['lights_mode']})",
                f"HVAC/Chiller: {en['hvac_kw']} kW ({'ON' if wcs_engine.systems['hvac_on'] else 'OFF'})",
                f"Conveyor: {en['conveyor_kw']} kW ({'RUN' if wcs_engine.systems['conveyor_on'] else 'STOP'})",
                f"Chargers: {en['charging_kw']} kW",
            ],
        }

    if any(k in q for k in ["interlock", "dock", "safe", "blocked", "fault", "alert"]):
        ils = wcs_engine.get_interlocks()
        open_exc = [e for e in wcs_engine.exceptions if e["status"] == "open"]
        return {
            "reply": f"{sum(1 for i in ils if not i['ok'])} interlock alert(s) and {len(open_exc)} open fault(s).",
            "kind": "info",
            "items": [f"[{'OK' if i['ok'] else 'TRIP'}] {i['label']}: {i['detail']}" for i in ils],
        }

    if any(k in q for k in ["fast", "move", "slot", "misplac", "zone a"]):
        a_metrics = (
            db.query(DemandMetric)
            .filter(DemandMetric.abc_class == "A")
            .order_by(DemandMetric.order_frequency.desc())
            .limit(20)
            .all()
        )
        misplaced = []
        for m in a_metrics:
            inv = db.query(Inventory).filter(Inventory.product_id == m.product_id, Inventory.quantity_on_hand > 0).first()
            if inv:
                loc = db.query(Location).filter(Location.id == inv.location_id).first()
                if loc and loc.distance_to_pick_m > 18.0:
                    misplaced.append(f"{m.product.sku} ({m.order_frequency} orders) at {loc.location_code} — {loc.distance_to_pick_m:.1f} m from packing")
        if not misplaced:
            return {"reply": "Top A-class movers are already positioned near packing stations.", "kind": "info", "items": []}
        return {"reply": f"{len(misplaced)} high-demand SKU(s) are far from packing:", "kind": "info", "items": misplaced[:6]}

    if any(k in q for k in ["shift", "handover", "summary", "status", "report"]):
        ho = wcs_engine.get_shift_handover()
        pending_ord = db.query(Order).filter(Order.status.in_(["pending", "picking", "packed"])).count()
        return {
            "reply": (
                f"Shift snapshot: {ho['completed_orders']} autonomous picks completed, {ho['pending_jobs']} queued robot jobs, "
                f"{pending_ord} active outbound orders, avg battery {ho['avg_battery_pct']}%, Zone D {ho['zone_d_temp_c']:.1f}°C, "
                f"power {ho['energy']['power_kw']} kW."
            ),
            "kind": "info",
            "items": [
                f"Open faults: {ho['open_exceptions']} • Resolved: {ho['resolved_exceptions']}",
                f"Maintenance due: {', '.join(ho['maintenance_due']) if ho['maintenance_due'] else 'None'}",
            ],
        }

    return {
        "reply": "Try asking live operational questions or commands:",
        "kind": "info",
        "items": [
            "Show low stock items",
            "Which SKUs are expiring soon?",
            "Show Zone D temp and energy draw",
            "Why is Dock 02 blocked?",
            "Enable lights-out mode",
            "Dispatch wave",
            "Generate shift summary",
        ],
    }
