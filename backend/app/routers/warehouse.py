from datetime import date, datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import (
    Aisle,
    AisleGraphEdge,
    AisleGraphNode,
    DemandMetric,
    Inventory,
    InventoryTransaction,
    Location,
    Notification,
    OptimizationRecommendation,
    OptimizationRun,
    Order,
    OrderItem,
    Product,
    Rack,
    RelocationTask,
    ReplenishmentTask,
    User,
    Vehicle,
    Warehouse,
    Zone,
)
from app.security import get_optional_user, require_roles
from app.services.advanced_intelligence import compute_aisle_traffic
from app.services.audit import record_audit
from app.services.routing import recompute_location_distances

router = APIRouter(tags=["warehouse"])


class WarehouseUpdate(BaseModel):
    name: str | None = None
    address: str | None = None
    operating_hours: str | None = None
    width_m: float | None = Field(default=None, gt=10)
    depth_m: float | None = Field(default=None, gt=10)
    height_m: float | None = Field(default=None, gt=3)


class ZoneCreate(BaseModel):
    warehouse_id: int
    code: str = Field(min_length=1, max_length=16)
    name: str = Field(min_length=2, max_length=100)
    zone_type: str = "standard"
    temperature_min: float = 15.0
    temperature_max: float = 25.0
    picking_priority: int = 2
    color_hex: str = "#3b82f6"


class ZoneUpdate(BaseModel):
    name: str | None = None
    zone_type: str | None = None
    temperature_min: float | None = None
    temperature_max: float | None = None
    picking_priority: int | None = None
    color_hex: str | None = None


class LocationUpdate(BaseModel):
    status: str | None = None
    weight_capacity: float | None = Field(default=None, gt=0)
    volume_capacity: float | None = Field(default=None, gt=0)
    accessibility: str | None = None
    hazmat_allowed: bool | None = None
    fragile_allowed: bool | None = None
    congestion_index: float | None = Field(default=None, ge=0, le=1)


class EdgeUpdate(BaseModel):
    status: str | None = None
    direction: str | None = None
    congestion_factor: float | None = Field(default=None, ge=0.5, le=5.0)
    vehicle_restrictions: list[str] | None = None


def _get_default_wh(db: Session, warehouse_id: int | None = None) -> Warehouse:
    if warehouse_id:
        wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first()
    else:
        wh = db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    return wh


@router.get("/warehouses")
def list_warehouses(db: Session = Depends(get_db)):
    rows = db.query(Warehouse).order_by(Warehouse.id).all()
    return [
        {
            "id": w.id,
            "name": w.name,
            "code": w.code,
            "address": w.address,
            "width_m": w.width_m,
            "depth_m": w.depth_m,
            "height_m": w.height_m,
            "operating_hours": w.operating_hours,
            "timezone": w.timezone,
            "restrictions": w.restrictions,
        }
        for w in rows
    ]


@router.patch("/warehouses/{warehouse_id}")
def update_warehouse(
    warehouse_id: int,
    payload: WarehouseUpdate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    wh = _get_default_wh(db, warehouse_id)
    for field, val in payload.model_dump(exclude_none=True).items():
        setattr(wh, field, val)
    wh.dimensions = {"width_m": wh.width_m, "depth_m": wh.depth_m, "height_m": wh.height_m}
    record_audit(db, "warehouse.update", "warehouse", wh.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    db.refresh(wh)
    return {"id": wh.id, "name": wh.name, "address": wh.address, "operating_hours": wh.operating_hours}


@router.get("/dashboard/overview")
def get_dashboard_overview(
    warehouse_id: int | None = None,
    days: int = Query(default=7, ge=7, le=90),
    db: Session = Depends(get_db),
):
    wh = _get_default_wh(db, warehouse_id)
    zones = db.query(Zone).filter(Zone.warehouse_id == wh.id).order_by(Zone.code).all()
    zone_ids = [z.id for z in zones]
    locations = db.query(Location).filter(Location.zone_id.in_(zone_ids)).all()
    total_locs = len(locations) or 1

    products = db.query(Product).all()
    inv_rows = db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all()
    loc_id_set = {l.id for l in locations}
    loc_has_stock = {r.location_id for r in inv_rows if r.location_id in loc_id_set}

    status_counts = {"optimal": 0, "good": 0, "needs_review": 0, "overloaded": 0}
    for loc in locations:
        if loc.status in {"restricted", "maintenance", "full"}:
            status_counts["overloaded"] += 1
        elif loc.status == "near_capacity" or loc.congestion_index > 0.28:
            status_counts["needs_review"] += 1
        elif loc.status == "occupied" and loc.is_pick_face:
            status_counts["optimal"] += 1
        else:
            status_counts["good"] += 1

    slot_status_pct = {
        k: round(v / total_locs * 100.0) for k, v in status_counts.items()
    }
    occupied_count = len(loc_has_stock)
    utilization_pct = round(occupied_count / total_locs * 100.0, 1)

    pending_orders = db.query(Order).filter(Order.status.in_(["pending", "picking"])).count()
    total_orders = db.query(Order).count()

    latest_run = (
        db.query(OptimizationRun)
        .filter(OptimizationRun.warehouse_id == wh.id)
        .order_by(OptimizationRun.id.desc())
        .first()
    )

    avg_dist = round(sum(l.distance_to_pick_m for l in locations if l.id in loc_has_stock) / max(1, occupied_count), 1)
    avg_pick_time_min = round(max(1.2, (avg_dist * 2.0) / 1.4 / 60.0 + 0.9), 1)

    # Demand trend series from actual persisted orders
    now = datetime.now(timezone.utc)
    start_dt = now - timedelta(days=days - 1)
    recent_orders = (
        db.query(Order)
        .filter(Order.order_date >= start_dt.replace(hour=0, minute=0, second=0, microsecond=0))
        .all()
    )
    order_ids = [o.id for o in recent_orders]
    order_day = {o.id: o.order_date.date() for o in recent_orders}
    items_by_day: dict = {}
    orders_by_day: dict = {}
    for o in recent_orders:
        d = o.order_date.date()
        orders_by_day[d] = orders_by_day.get(d, 0) + 1
    if order_ids:
        for oi in db.query(OrderItem).filter(OrderItem.order_id.in_(order_ids)).all():
            d = order_day[oi.order_id]
            items_by_day[d] = items_by_day.get(d, 0) + oi.quantity

    trend_series = []
    for i in range(days):
        d = (start_dt + timedelta(days=i)).date()
        label = d.strftime("%a") if days <= 7 else d.strftime("%b %d")
        trend_series.append({
            "date": d.isoformat(),
            "label": label,
            "orders": orders_by_day.get(d, 0),
            "units": items_by_day.get(d, 0),
        })

    # Top products from real DemandMetric rows
    top_demand = (
        db.query(DemandMetric)
        .order_by(DemandMetric.order_frequency.desc(), DemandMetric.unit_demand.desc())
        .limit(5)
        .all()
    )
    prod_map = {p.id: p for p in products}
    max_freq = top_demand[0].order_frequency if top_demand else 1
    top_products = [
        {
            "id": dm.product_id,
            "sku": prod_map[dm.product_id].sku,
            "name": prod_map[dm.product_id].name,
            "category": prod_map[dm.product_id].category,
            "order_frequency": dm.order_frequency,
            "unit_demand": dm.unit_demand,
            "abc_class": dm.abc_class,
            "share_pct": round(dm.order_frequency / max(1, max_freq) * 100),
        }
        for dm in top_demand
        if dm.product_id in prod_map
    ]

    # Insights generated directly from real DB state
    insights = []
    if latest_run and latest_run.relocations_recommended > 0:
        insights.append({
            "severity": "optimal",
            "text": f"Relocate {latest_run.relocations_recommended} SKUs to cut weighted pick travel by {latest_run.expected_reduction_pct:+.1f}%.",
        })
    low_repl = db.query(ReplenishmentTask).filter(ReplenishmentTask.status.in_(["recommended", "scheduled"])).count()
    if low_repl > 0:
        insights.append({
            "severity": "warning",
            "text": f"{low_repl} pick-face locations require replenishment from reserve stock.",
        })
    overloaded_zones = []
    for z in zones:
        z_locs = [l for l in locations if l.zone_id == z.id]
        occ = sum(1 for l in z_locs if l.id in loc_has_stock)
        if z_locs and (occ / len(z_locs)) > 0.72:
            overloaded_zones.append(z.code)
    if overloaded_zones:
        insights.append({
            "severity": "critical",
            "text": f"High occupancy in Zone {', '.join(overloaded_zones)} — review capacity balance.",
        })
    else:
        insights.append({
            "severity": "info",
            "text": "Storage zones remain below 75% occupancy headroom across all aisles.",
        })
    pending_relocs = db.query(RelocationTask).filter(RelocationTask.status.in_(["pending", "scheduled", "in_progress"])).count()

    # Recent movements
    recent_tx = (
        db.query(InventoryTransaction)
        .order_by(InventoryTransaction.created_at.desc())
        .limit(6)
        .all()
    )
    loc_code_map = {l.id: l.location_code for l in locations}

    unread_notes = db.query(Notification).filter(Notification.read_at == None).count()  # noqa: E711

    return {
        "warehouse": {
            "id": wh.id,
            "name": wh.name,
            "code": wh.code,
            "width_m": wh.width_m,
            "depth_m": wh.depth_m,
            "height_m": wh.height_m,
            "telemetry_mode": "planning_dataset",
        },
        "kpis": {
            "total_products": len(products),
            "pending_orders": pending_orders,
            "total_orders": total_orders,
            "avg_pick_time_min": avg_pick_time_min,
            "space_utilization_pct": utilization_pct,
            "occupied_locations": occupied_count,
            "total_locations": len(locations),
            "available_locations": sum(1 for l in locations if l.status == "available"),
            "pending_relocations": pending_relocs,
            "pending_replenishments": low_repl,
            "unread_notifications": unread_notes,
        },
        "slot_status": slot_status_pct,
        "slot_status_counts": status_counts,
        "latest_optimization": {
            "id": latest_run.id,
            "name": latest_run.name,
            "expected_reduction_pct": latest_run.expected_reduction_pct,
            "relocations_recommended": latest_run.relocations_recommended,
            "products_evaluated": latest_run.products_evaluated,
            "locations_evaluated": latest_run.locations_evaluated,
            "constraints_prevented": latest_run.constraints_prevented,
            "total_distance_before_m": latest_run.total_distance_before_m,
            "total_distance_after_m": latest_run.total_distance_after_m,
            "status": latest_run.status,
        } if latest_run else None,
        "demand_trends": trend_series,
        "top_products": top_products,
        "insights": insights,
        "recent_movements": [
            {
                "id": tx.id,
                "sku": prod_map[tx.product_id].sku if tx.product_id in prod_map else f"#{tx.product_id}",
                "product_name": prod_map[tx.product_id].name if tx.product_id in prod_map else "",
                "type": tx.transaction_type,
                "quantity": tx.quantity,
                "source": loc_code_map.get(tx.source_location_id),
                "destination": loc_code_map.get(tx.destination_location_id),
                "created_at": tx.created_at.isoformat() if tx.created_at else None,
            }
            for tx in recent_tx
        ],
    }


@router.get("/warehouse/scene")
def get_warehouse_scene(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    """Full 3D scene data: warehouse geometry, zones, racks, bins, inventory, vehicles, graph, recommended moves."""
    wh = _get_default_wh(db, warehouse_id)
    zones = db.query(Zone).filter(Zone.warehouse_id == wh.id).order_by(Zone.code).all()
    zone_ids = [z.id for z in zones]
    racks = db.query(Rack).filter(Rack.zone_id.in_(zone_ids)).order_by(Rack.rack_code).all()
    locations = db.query(Location).filter(Location.zone_id.in_(zone_ids)).order_by(Location.location_code).all()

    products = {p.id: p for p in db.query(Product).all()}
    demand_map = {d.product_id: d for d in db.query(DemandMetric).all()}
    today = date.today()
    inv_by_loc: dict[int, list[dict]] = {}
    for inv in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all():
        p = products.get(inv.product_id)
        if not p:
            continue
        dm = demand_map.get(p.id)
        days_left = (p.expiry_date - today).days if p.expiry_date else None
        exp_status = None
        if days_left is not None:
            exp_status = "expired" if days_left < 0 else ("critical" if days_left <= 30 else ("soon" if days_left <= 60 else None))
        inv_by_loc.setdefault(inv.location_id, []).append({
            "inventory_id": inv.id,
            "product_id": p.id,
            "sku": p.sku,
            "name": p.name,
            "category": p.category,
            "quantity_on_hand": inv.quantity_on_hand,
            "reserved_quantity": inv.reserved_quantity,
            "available_quantity": inv.available_quantity,
            "volume_used": round(inv.quantity_on_hand * p.volume, 2),
            "weight_used": round(inv.quantity_on_hand * p.weight, 1),
            "abc_class": dm.abc_class if dm else "C",
            "order_frequency": dm.order_frequency if dm else 0,
            "storage_requirements": p.storage_requirements,
            "fragile": p.fragile,
            "expiry_date": p.expiry_date.isoformat() if p.expiry_date else None,
            "days_to_expiry": days_left,
            "expiry_status": exp_status,
        })

    # Latest optimization highlights & curved relocation arcs
    latest_run = (
        db.query(OptimizationRun)
        .filter(OptimizationRun.warehouse_id == wh.id)
        .order_by(OptimizationRun.id.desc())
        .first()
    )
    loc_by_id = {l.id: l for l in locations}
    recommended_dest_ids: set[int] = set()
    pending_source_ids: set[int] = set()
    relocation_arcs: list[dict] = []
    if latest_run:
        for rec in db.query(OptimizationRecommendation).filter(
            OptimizationRecommendation.optimization_run_id == latest_run.id,
            OptimizationRecommendation.recommendation_type == "relocate",
        ).all():
            if rec.recommended_location_id:
                recommended_dest_ids.add(rec.recommended_location_id)
            if rec.current_location_id:
                pending_source_ids.add(rec.current_location_id)
            src = loc_by_id.get(rec.current_location_id)
            dst = loc_by_id.get(rec.recommended_location_id)
            prod = products.get(rec.product_id)
            if src and dst and prod:
                relocation_arcs.append({
                    "id": rec.id,
                    "sku": prod.sku,
                    "product_name": prod.name,
                    "from_code": src.location_code,
                    "to_code": dst.location_code,
                    "from": [src.x_coordinate, src.y_coordinate + 0.5, src.z_coordinate],
                    "to": [dst.x_coordinate, dst.y_coordinate + 0.5, dst.z_coordinate],
                    "saved_m": round(abs(rec.estimated_distance_change_m), 1) if rec.estimated_distance_change_m < 0 else 0.0,
                })

    aisle_traffic = compute_aisle_traffic(db, wh.id)

    nodes = db.query(AisleGraphNode).filter(AisleGraphNode.warehouse_id == wh.id).all()
    node_map = {n.id: n for n in nodes}
    edges = db.query(AisleGraphEdge).filter(AisleGraphEdge.source_node_id.in_(list(node_map.keys()))).all() if nodes else []
    vehicles = db.query(Vehicle).filter(Vehicle.warehouse_id == wh.id).all()
    users = {u.id: u.name for u in db.query(User).all()}

    zone_code_map = {z.id: z.code for z in zones}
    rack_code_map = {r.id: r.rack_code for r in racks}

    return {
        "warehouse": {
            "id": wh.id,
            "name": wh.name,
            "code": wh.code,
            "width_m": wh.width_m,
            "depth_m": wh.depth_m,
            "height_m": wh.height_m,
            "telemetry_mode": "planning_dataset",
        },
        "zones": [
            {
                "id": z.id,
                "code": z.code,
                "name": z.name,
                "zone_type": z.zone_type,
                "color_hex": z.color_hex,
                "temperature_min": z.temperature_min,
                "temperature_max": z.temperature_max,
                "picking_priority": z.picking_priority,
            }
            for z in zones
        ],
        "racks": [
            {
                "id": r.id,
                "zone_id": r.zone_id,
                "zone_code": zone_code_map.get(r.zone_id, ""),
                "rack_code": r.rack_code,
                "rack_type": r.rack_type,
                "x_origin": r.x_origin,
                "z_origin": r.z_origin,
                "level_count": r.level_count,
                "dimensions": r.dimensions,
            }
            for r in racks
        ],
        "locations": [
            {
                "id": l.id,
                "location_code": l.location_code,
                "zone_id": l.zone_id,
                "zone_code": zone_code_map.get(l.zone_id, ""),
                "rack_id": l.rack_id,
                "rack_code": rack_code_map.get(l.rack_id, ""),
                "level": l.level,
                "bin": l.bin,
                "x": l.x_coordinate,
                "y": l.y_coordinate,
                "z": l.z_coordinate,
                "status": l.status,
                "is_recommended_target": l.id in recommended_dest_ids,
                "is_pending_source": l.id in pending_source_ids,
                "is_pick_face": l.is_pick_face,
                "weight_capacity": l.weight_capacity,
                "volume_capacity": l.volume_capacity,
                "accessibility": l.accessibility,
                "temperature_min": l.temperature_min,
                "temperature_max": l.temperature_max,
                "hazmat_allowed": l.hazmat_allowed,
                "fragile_allowed": l.fragile_allowed,
                "distance_to_pick_m": l.distance_to_pick_m,
                "distance_to_dispatch_m": l.distance_to_dispatch_m,
                "congestion_index": l.congestion_index,
                "used_volume": round(sum(item["volume_used"] for item in inv_by_loc.get(l.id, [])), 2),
                "used_weight": round(sum(item["weight_used"] for item in inv_by_loc.get(l.id, [])), 1),
                "items": inv_by_loc.get(l.id, []),
            }
            for l in locations
        ],
        "stations": [
            {
                "id": n.id,
                "node_code": n.node_code,
                "node_type": n.node_type,
                "x": n.x_coordinate,
                "z": n.y_coordinate,
            }
            for n in nodes
            if n.node_type in {"pick_station", "packing", "dispatch", "dock", "receiving"}
        ],
        "vehicles": [
            {
                "id": v.id,
                "vehicle_code": v.vehicle_code,
                "vehicle_type": v.vehicle_type,
                "model_name": v.model_name,
                "capacity_kg": v.capacity_kg,
                "max_lift_level": v.max_lift_level,
                "operator_name": users.get(v.operator_id),
                "status": v.status,
                "battery_pct": v.battery_pct,
                "telemetry_source": v.telemetry_source,
                "x": node_map[v.current_node_id].x_coordinate if v.current_node_id in node_map else 0.0,
                "z": node_map[v.current_node_id].y_coordinate if v.current_node_id in node_map else 11.5,
            }
            for v in vehicles
        ],
        "relocation_arcs": relocation_arcs,
        "aisle_traffic": aisle_traffic,
        "graph": {
            "nodes": [
                {"id": n.id, "node_code": n.node_code, "x": n.x_coordinate, "z": n.y_coordinate, "node_type": n.node_type}
                for n in nodes
            ],
            "edges": [
                {
                    "id": e.id,
                    "source_node_id": e.source_node_id,
                    "target_node_id": e.target_node_id,
                    "distance": e.distance,
                    "direction": e.direction,
                    "congestion_factor": e.congestion_factor,
                    "status": e.status,
                    "vehicle_restrictions": e.vehicle_restrictions,
                }
                for e in edges
            ],
        },
    }


@router.get("/zones")
def list_zones(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    wh = _get_default_wh(db, warehouse_id)
    zones = db.query(Zone).filter(Zone.warehouse_id == wh.id).order_by(Zone.code).all()
    counts = dict(db.query(Location.zone_id, func.count(Location.id)).group_by(Location.zone_id).all())
    occ_counts = dict(
        db.query(Location.zone_id, func.count(func.distinct(Inventory.location_id)))
        .join(Inventory, Inventory.location_id == Location.id)
        .filter(Inventory.quantity_on_hand > 0)
        .group_by(Location.zone_id)
        .all()
    )
    return [
        {
            "id": z.id,
            "warehouse_id": z.warehouse_id,
            "code": z.code,
            "name": z.name,
            "zone_type": z.zone_type,
            "temperature_min": z.temperature_min,
            "temperature_max": z.temperature_max,
            "humidity_max": z.humidity_max,
            "picking_priority": z.picking_priority,
            "color_hex": z.color_hex,
            "restrictions": z.restrictions,
            "location_count": counts.get(z.id, 0),
            "occupied_count": occ_counts.get(z.id, 0),
        }
        for z in zones
    ]


@router.post("/zones", status_code=201)
def create_zone(
    payload: ZoneCreate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    z = Zone(**payload.model_dump())
    db.add(z)
    db.flush()
    record_audit(db, "zone.create", "zone", z.id, current.id, payload.model_dump())
    db.commit()
    db.refresh(z)
    return {"id": z.id, "code": z.code, "name": z.name}


@router.patch("/zones/{zone_id}")
def update_zone(
    zone_id: int,
    payload: ZoneUpdate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    z = db.query(Zone).filter(Zone.id == zone_id).first()
    if not z:
        raise HTTPException(status_code=404, detail="Zone not found")
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(z, k, v)
    record_audit(db, "zone.update", "zone", z.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    return {"id": z.id, "code": z.code, "name": z.name}


@router.get("/racks")
def list_racks(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    wh = _get_default_wh(db, warehouse_id)
    zones = {z.id: z for z in db.query(Zone).filter(Zone.warehouse_id == wh.id).all()}
    aisles = {a.id: a for a in db.query(Aisle).filter(Aisle.warehouse_id == wh.id).all()}
    racks = db.query(Rack).filter(Rack.zone_id.in_(list(zones.keys()))).order_by(Rack.rack_code).all()
    counts = dict(db.query(Location.rack_id, func.count(Location.id)).group_by(Location.rack_id).all())
    return [
        {
            "id": r.id,
            "rack_code": r.rack_code,
            "rack_type": r.rack_type,
            "zone_code": zones[r.zone_id].code if r.zone_id in zones else "",
            "aisle_code": aisles[r.aisle_id].aisle_code if r.aisle_id in aisles else "",
            "level_count": r.level_count,
            "weight_capacity": r.weight_capacity,
            "dimensions": r.dimensions,
            "x_origin": r.x_origin,
            "z_origin": r.z_origin,
            "location_count": counts.get(r.id, 0),
        }
        for r in racks
    ]


@router.get("/locations")
def list_locations(
    zone_code: str | None = None,
    status: str | None = None,
    search: str | None = None,
    db: Session = Depends(get_db),
):
    zones = {z.id: z for z in db.query(Zone).all()}
    racks = {r.id: r for r in db.query(Rack).all()}
    q = db.query(Location)
    if zone_code:
        zids = [zid for zid, z in zones.items() if z.code == zone_code]
        q = q.filter(Location.zone_id.in_(zids))
    if status:
        q = q.filter(Location.status == status)
    if search:
        q = q.filter(Location.location_code.ilike(f"%{search}%"))
    rows = q.order_by(Location.location_code).all()
    return [
        {
            "id": l.id,
            "location_code": l.location_code,
            "zone_code": zones[l.zone_id].code if l.zone_id in zones else "",
            "rack_code": racks[l.rack_id].rack_code if l.rack_id in racks else "",
            "level": l.level,
            "bin": l.bin,
            "status": l.status,
            "is_pick_face": l.is_pick_face,
            "weight_capacity": l.weight_capacity,
            "volume_capacity": l.volume_capacity,
            "accessibility": l.accessibility,
            "temperature_min": l.temperature_min,
            "temperature_max": l.temperature_max,
            "hazmat_allowed": l.hazmat_allowed,
            "fragile_allowed": l.fragile_allowed,
            "distance_to_pick_m": l.distance_to_pick_m,
            "distance_to_dispatch_m": l.distance_to_dispatch_m,
            "congestion_index": l.congestion_index,
        }
        for l in rows
    ]


@router.patch("/locations/{location_id}")
def update_location(
    location_id: int,
    payload: LocationUpdate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    loc = db.query(Location).filter(Location.id == location_id).first()
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(loc, k, v)
    record_audit(db, "location.update", "location", loc.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    return {"id": loc.id, "location_code": loc.location_code, "status": loc.status}


@router.patch("/graph/edges/{edge_id}")
def update_edge(
    edge_id: int,
    payload: EdgeUpdate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    edge = db.query(AisleGraphEdge).filter(AisleGraphEdge.id == edge_id).first()
    if not edge:
        raise HTTPException(status_code=404, detail="Graph edge not found")
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(edge, k, v)
    db.flush()
    src = db.query(AisleGraphNode).filter(AisleGraphNode.id == edge.source_node_id).first()
    if src:
        recompute_location_distances(db, src.warehouse_id)
    record_audit(db, "graph_edge.update", "aisle_graph_edge", edge.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    return {"id": edge.id, "status": edge.status, "direction": edge.direction}
