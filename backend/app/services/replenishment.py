"""Replenishment planning and dynamic re-slotting detection services."""
from __future__ import annotations

from sqlalchemy.orm import Session
from app.models import DemandMetric, Inventory, Location, Product, ReplenishmentTask, Vehicle
from app.services.routing import load_warehouse_graph


def generate_replenishment_recommendations(db: Session, warehouse_id: int) -> list[dict]:
    """Identify low pick-face stock with compatible reserve stock and create non-duplicate recommended tasks."""
    products = db.query(Product).all()
    locs = {l.id: l for l in db.query(Location).all()}
    graph = load_warehouse_graph(db, warehouse_id)
    available_vehicles = (
        db.query(Vehicle)
        .filter(Vehicle.warehouse_id == warehouse_id, Vehicle.status == "available")
        .all()
    )
    existing_open = {
        (t.product_id, t.destination_location_id)
        for t in db.query(ReplenishmentTask)
        .filter(ReplenishmentTask.status.in_(["recommended", "scheduled", "in_progress"]))
        .all()
    }
    demand_by_pid = {d.product_id: d for d in db.query(DemandMetric).all()}

    inv_by_pid: dict[int, list[Inventory]] = {}
    for inv in db.query(Inventory).all():
        inv_by_pid.setdefault(inv.product_id, []).append(inv)

    created_summary = []
    for p in products:
        records = inv_by_pid.get(p.id, [])
        if not records:
            continue
        pick_records = [r for r in records if locs.get(r.location_id) and locs[r.location_id].is_pick_face]
        reserve_records = [r for r in records if locs.get(r.location_id) and not locs[r.location_id].is_pick_face]

        total_avail = sum(r.available_quantity for r in records)
        # If no explicit pick-face exists, evaluate lowest-quantity active slot
        if not pick_records:
            primary = min(records, key=lambda r: r.available_quantity)
            if primary.available_quantity >= p.reorder_point:
                continue
            pick_records = [primary]

        for pf in pick_records:
            pf_loc = locs.get(pf.location_id)
            if not pf_loc:
                continue
            threshold = max(p.min_stock, p.reorder_point)
            if pf.available_quantity >= threshold:
                continue
            if (p.id, pf.location_id) in existing_open:
                continue

            # Find compatible reserve record with available stock
            reserve_candidates = [
                r for r in reserve_records if r.available_quantity > 0 and r.location_id != pf.location_id
            ]
            reserve_candidates.sort(key=lambda r: r.available_quantity, reverse=True)
            source = reserve_candidates[0] if reserve_candidates else None

            deficit = max(1, p.reorder_point * 2 - pf.available_quantity)
            max_cap_units = int(max(1, pf_loc.volume_capacity // max(0.005, float(p.volume))))
            target_qty = min(deficit, max_cap_units)
            if source:
                transfer_qty = min(target_qty, source.available_quantity)
                src_loc = locs.get(source.location_id)
                dist = 0.0
                if src_loc and src_loc.access_node_id and pf_loc.access_node_id:
                    d_val, _ = graph.shortest_path(src_loc.access_node_id, pf_loc.access_node_id)
                    dist = 0.0 if d_val == float("inf") else round(d_val, 2)
                reason = (
                    f"Pick-face {pf_loc.location_code} at {pf.available_quantity} units (threshold {threshold}). "
                    f"Transfer {transfer_qty} from reserve {src_loc.location_code if src_loc else 'reserve'}."
                )
            else:
                transfer_qty = target_qty
                src_loc = None
                dist = 0.0
                reason = (
                    f"Pick-face {pf_loc.location_code} at {pf.available_quantity} units (total stock {total_avail}). "
                    "No reserve stock available — inbound purchase replenishment required."
                )

            dem = demand_by_pid.get(p.id)
            abc = dem.abc_class if dem else "C"
            priority = "critical" if pf.available_quantity == 0 else ("high" if abc == "A" else "medium")

            vehicle = None
            for v in available_vehicles:
                if v.capacity_kg >= transfer_qty * p.weight and v.max_lift_level >= pf_loc.level:
                    vehicle = v
                    break

            task = ReplenishmentTask(
                product_id=p.id,
                source_location_id=src_loc.id if src_loc else None,
                destination_location_id=pf_loc.id,
                required_quantity=transfer_qty,
                assigned_vehicle_id=vehicle.id if vehicle else None,
                route_distance_m=dist,
                priority=priority,
                status="recommended",
                reason=reason,
            )
            db.add(task)
            db.flush()
            existing_open.add((p.id, pf.location_id))
            created_summary.append({
                "id": task.id,
                "sku": p.sku,
                "product_name": p.name,
                "priority": priority,
                "required_quantity": transfer_qty,
                "source_location_code": src_loc.location_code if src_loc else None,
                "destination_location_code": pf_loc.location_code,
            })

    db.commit()
    return created_summary
