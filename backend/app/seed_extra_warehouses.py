"""Idempotent seeding for additional STOWRITHM regional warehouses.

Ensures existing installations seamlessly receive Warehouses #2 and #3 with
realistic racks, locations, aisle graphs, inventory, vehicles, and baseline plans.
"""
from __future__ import annotations

import math
import random
from sqlalchemy.orm import Session
from app.models import (
    Aisle,
    AisleGraphEdge,
    AisleGraphNode,
    Inventory,
    Location,
    Product,
    Rack,
    User,
    Vehicle,
    Warehouse,
    Zone,
)
from app.services.optimizer import run_slot_optimization
from app.services.routing import recompute_location_distances


def _build_facility(
    db: Session,
    rng: random.Random,
    code: str,
    name: str,
    address: str,
    width_m: float,
    depth_m: float,
    zone_defs: list[tuple],
    rack_specs: list[tuple],
    lane_x: list[float],
    vehicle_defs: list[tuple],
    product_filter_fn,
    analyst_id: int | None,
) -> Warehouse | None:
    if db.query(Warehouse).filter(Warehouse.code == code).first():
        return None

    wh = Warehouse(
        name=name,
        code=code,
        address=address,
        width_m=width_m,
        depth_m=depth_m,
        height_m=10.0,
        dimensions={"width_m": width_m, "depth_m": depth_m, "height_m": 10.0},
        operating_hours="06:00-22:00",
        restrictions={"max_speed_kmh": 12},
        timezone="Asia/Kolkata",
    )
    db.add(wh)
    db.flush()

    zones: dict[str, Zone] = {}
    for zcode, zname, ztype, tmin, tmax, hum, prio, color, restr in zone_defs:
        z = Zone(
            warehouse_id=wh.id,
            code=zcode,
            name=zname,
            zone_type=ztype,
            temperature_min=tmin,
            temperature_max=tmax,
            humidity_max=hum,
            picking_priority=prio,
            color_hex=color,
            restrictions=restr,
        )
        db.add(z)
        db.flush()
        zones[zcode] = z

    row_z = {"N": -9.5, "M": -2.0, "S": 5.5, "D": 11.0}
    node_map: dict[str, AisleGraphNode] = {}
    for r_key, z_val in row_z.items():
        for i, x_val in enumerate(lane_x):
            nc = f"{code[-2:]}-{r_key}{i:02d}"
            n = AisleGraphNode(
                warehouse_id=wh.id,
                node_code=nc,
                x_coordinate=x_val,
                y_coordinate=z_val,
                node_type="cross_aisle" if r_key in {"N", "S", "D"} else "aisle",
            )
            db.add(n)
            db.flush()
            node_map[f"N-{r_key}{i:02d}"] = n

    mid_x = lane_x[len(lane_x) // 2]
    stations = [
        ("RECV-01", lane_x[0] + 1.5, 13.5, "receiving"),
        ("PICK-01", lane_x[max(1, len(lane_x) // 4)], 12.8, "pick_station"),
        ("PACK-01", mid_x - 3.0, 12.8, "packing"),
        ("DISP-01", mid_x + 6.0, 13.2, "dispatch"),
        ("DOCK-01", lane_x[-1] - 2.0, 14.5, "dock"),
    ]
    for sc, sx, sz, stype in stations:
        n = AisleGraphNode(
            warehouse_id=wh.id,
            node_code=sc,
            x_coordinate=sx,
            y_coordinate=sz,
            node_type=stype,
        )
        db.add(n)
        db.flush()
        node_map[sc] = n

    def connect(a_k: str, b_k: str, cong: float = 1.0):
        a = node_map[a_k]
        b = node_map[b_k]
        d = round(math.hypot(a.x_coordinate - b.x_coordinate, a.y_coordinate - b.y_coordinate), 2)
        db.add(
            AisleGraphEdge(
                source_node_id=a.id,
                target_node_id=b.id,
                distance=d,
                direction="bidirectional",
                vehicle_restrictions=[],
                congestion_factor=cong,
                status="open",
            )
        )

    for r_key in ["N", "S", "D"]:
        for i in range(len(lane_x) - 1):
            connect(f"N-{r_key}{i:02d}", f"N-{r_key}{i+1:02d}")
    for i in range(len(lane_x)):
        connect(f"N-N{i:02d}", f"N-M{i:02d}")
        connect(f"N-M{i:02d}", f"N-S{i:02d}")
        connect(f"N-S{i:02d}", f"N-D{i:02d}")
    connect("RECV-01", "N-D00")
    connect("PICK-01", f"N-D{max(1, len(lane_x)//4):02d}")
    connect("PACK-01", f"N-D{len(lane_x)//2:02d}")
    connect("DISP-01", f"N-D{min(len(lane_x)-1, len(lane_x)//2+1):02d}")
    connect("DOCK-01", f"N-D{len(lane_x)-1:02d}")
    connect("PICK-01", "PACK-01")
    connect("PACK-01", "DISP-01")
    connect("DISP-01", "DOCK-01")

    aisle_objs: dict[str, Aisle] = {}
    all_locs: list[Location] = []
    bin_z_offsets = [-5.6, -3.2, -0.8, 1.6]
    level_y_heights = [0.65, 2.25, 3.85, 5.45]

    for z_code, r_code, a_code, rx, lane_idx, rtype, tmin, tmax, haz, food, wcap in rack_specs:
        z_obj = zones[z_code]
        if a_code not in aisle_objs:
            a = Aisle(
                warehouse_id=wh.id,
                zone_id=z_obj.id,
                aisle_code=f"{code[-2:]}-{a_code}",
                width=2.8,
                direction="bidirectional",
                vehicle_restrictions=[],
            )
            db.add(a)
            db.flush()
            aisle_objs[a_code] = a

        rack = Rack(
            zone_id=z_obj.id,
            aisle_id=aisle_objs[a_code].id,
            rack_code=r_code,
            rack_type=rtype,
            dimensions={"width_m": 1.25, "depth_m": 9.8, "height_m": 6.6},
            weight_capacity=wcap * 16,
            level_count=4,
            x_origin=rx,
            z_origin=-2.0,
            orientation=0.0,
        )
        db.add(rack)
        db.flush()

        for lvl in range(1, 5):
            for b in range(1, 5):
                row_tag = "N" if b == 1 else ("M" if b in {2, 3} else "S")
                acc_node = node_map[f"N-{row_tag}{min(lane_idx, len(lane_x)-1):02d}"]
                loc_code = f"{code[-2:]}-{r_code}-L{lvl}-B{b}"
                loc = Location(
                    rack_id=rack.id,
                    zone_id=z_obj.id,
                    access_node_id=acc_node.id,
                    location_code=loc_code,
                    level=lvl,
                    bin=b,
                    dimensions={"width_m": 1.25, "height_m": 1.45, "depth_m": 2.1},
                    weight_capacity=wcap,
                    volume_capacity=3.8,
                    accessibility="manual_and_forklift" if lvl <= 2 else "reach_truck",
                    status="available",
                    is_pick_face=(lvl == 1 and z_code in {"A", "B"}),
                    x_coordinate=rx,
                    y_coordinate=level_y_heights[lvl - 1],
                    z_coordinate=bin_z_offsets[b - 1],
                    temperature_min=tmin,
                    temperature_max=tmax,
                    hazmat_allowed=haz,
                    food_allowed=food,
                    fragile_allowed=(lvl <= 2),
                    congestion_index=round(0.24 if z_code == "A" else 0.14, 2),
                )
                db.add(loc)
                db.flush()
                all_locs.append(loc)

    recompute_location_distances(db, wh.id)

    # Stock this facility with matching products
    products = [p for p in db.query(Product).order_by(Product.sku).all() if product_filter_fn(p)]
    rng.shuffle(all_locs)
    for loc in all_locs[: int(len(all_locs) * 0.58)]:
        compat = [
            p for p in products
            if (p.storage_requirements != "cold" or loc.temperature_max <= 10.0)
            and (not p.hazard_class or loc.hazmat_allowed)
            and (not p.fragile or loc.level <= 2)
            and (p.handling_requirements != "heavy" or loc.level <= 2)
        ]
        if not compat:
            continue
        ep = rng.choice(compat)
        max_fit = max(10, min(int(loc.volume_capacity * 0.65 / max(0.002, ep.volume)), int(loc.weight_capacity * 0.65 / max(0.1, ep.weight)), 110))
        qty = rng.randint(max(8, max_fit // 3), max_fit)
        db.add(Inventory(product_id=ep.id, location_id=loc.id, quantity_on_hand=qty, reserved_quantity=rng.randint(0, qty // 6)))
        fill = (qty * ep.volume) / max(0.01, loc.volume_capacity)
        loc.status = "full" if fill >= 0.88 else ("near_capacity" if fill >= 0.62 else "occupied")

    # Vehicles for this facility
    for vcode, vtype, mname, cap, mlvl, batt, st, nkey in vehicle_defs:
        db.add(
            Vehicle(
                warehouse_id=wh.id,
                vehicle_code=vcode,
                vehicle_type=vtype,
                model_name=mname,
                capacity_kg=cap,
                max_lift_level=mlvl,
                battery_pct=batt,
                status=st,
                current_node_id=node_map[nkey].id,
                telemetry_source="planned_only",
            )
        )
    db.commit()

    # Baseline optimization run for this facility
    run_slot_optimization(
        db,
        warehouse_id=wh.id,
        strategy="balanced",
        relocation_budget=12,
        run_name=f"{name} Baseline Plan",
        created_by=analyst_id,
        persist=True,
    )
    return wh


def ensure_additional_warehouses(db: Session) -> list[str]:
    rng = random.Random(202642)
    analyst = db.query(User).filter(User.role == "analyst").first()
    created: list[str] = []

    # Warehouse 2: Cold-Chain Regional Depot (Bengaluru)
    w2 = _build_facility(
        db=db,
        rng=rng,
        code="WH-COLD-02",
        name="Cold-Chain Regional Depot",
        address="Peenya Logistics Zone, Bengaluru",
        width_m=52.0,
        depth_m=30.0,
        zone_defs=[
            ("A", "Zone A — Chilled Fast Pick", "fast_pick", 2.0, 8.0, 55.0, 1, "#10b981", {"hazmat_allowed": False, "food_allowed": True}),
            ("B", "Zone B — Cold Reserve", "cold", 2.0, 8.0, 55.0, 2, "#38bdf8", {"hazmat_allowed": False, "food_allowed": True}),
            ("C", "Zone C — Ambient Staging", "standard", 15.0, 25.0, 60.0, 3, "#f59e0b", {"hazmat_allowed": False, "food_allowed": True}),
        ],
        rack_specs=[
            ("A", "A-R01", "AS-A1", -16.0, 0, "cold_storage", 2.0, 8.0, False, True, 1000.0),
            ("A", "A-R02", "AS-A2", -12.0, 1, "cold_storage", 2.0, 8.0, False, True, 1000.0),
            ("B", "B-R01", "AS-B1", -3.0, 3, "cold_storage", 2.0, 8.0, False, True, 1100.0),
            ("B", "B-R02", "AS-B2", 1.0, 4, "cold_storage", 2.0, 8.0, False, True, 1100.0),
            ("C", "C-R01", "AS-C1", 10.0, 6, "selective_pallet", 15.0, 25.0, False, True, 1300.0),
            ("C", "C-R02", "AS-C2", 14.0, 7, "selective_pallet", 15.0, 25.0, False, True, 1300.0),
        ],
        lane_x=[-18.0, -14.0, -10.0, -5.0, -1.0, 3.0, 8.0, 12.0, 16.0],
        vehicle_defs=[
            ("BLR-FLT-01", "counterbalance_forklift", "Linde E20 Cold-Spec", 2000.0, 4, 92, "available", "N-S01"),
            ("BLR-RCH-02", "reach_truck", "Crown ESR 1000", 1600.0, 4, 81, "assigned", "N-M04"),
            ("BLR-AGV-03", "agv", "STOWRITHM AGV-C400", 600.0, 1, 95, "available", "N-D06"),
        ],
        product_filter_fn=lambda p: p.storage_requirements in {"cold", "ambient"} and not p.hazard_class,
        analyst_id=analyst.id if analyst else None,
    )
    if w2:
        created.append(w2.code)

    # Warehouse 3: Express Fulfilment Center (Mumbai)
    w3 = _build_facility(
        db=db,
        rng=rng,
        code="WH-EXPRESS-03",
        name="Express Fulfilment Center",
        address="Bhiwandi Fulfilment Corridor, Mumbai",
        width_m=56.0,
        depth_m=32.0,
        zone_defs=[
            ("A", "Zone A — Priority Express", "fast_pick", 15.0, 25.0, 60.0, 1, "#10b981", {"hazmat_allowed": False, "food_allowed": True}),
            ("B", "Zone B — Electronics Bay", "standard", 15.0, 25.0, 50.0, 2, "#3b82f6", {"hazmat_allowed": False, "food_allowed": True}),
            ("C", "Zone C — High-Density Bulk", "bulk", 15.0, 25.0, 65.0, 3, "#f59e0b", {"hazmat_allowed": False, "food_allowed": True}),
            ("D", "Zone D — Regulated Safety", "hazmat", 15.0, 25.0, 60.0, 4, "#ef4444", {"hazmat_allowed": True, "food_allowed": False}),
        ],
        rack_specs=[
            ("A", "A-R01", "AS-A1", -20.0, 0, "selective_pallet", 15.0, 25.0, False, True, 950.0),
            ("A", "A-R02", "AS-A2", -16.0, 1, "selective_pallet", 15.0, 25.0, False, True, 950.0),
            ("B", "B-R01", "AS-B1", -7.5, 3, "selective_pallet", 15.0, 25.0, False, True, 1000.0),
            ("B", "B-R02", "AS-B2", -3.5, 4, "selective_pallet", 15.0, 25.0, False, True, 1000.0),
            ("C", "C-R01", "AS-C1", 5.0, 6, "heavy_bulk", 15.0, 25.0, False, True, 1500.0),
            ("C", "C-R02", "AS-C2", 9.0, 7, "heavy_bulk", 15.0, 25.0, False, True, 1500.0),
            ("D", "D-R01", "AS-D1", 17.5, 9, "hazmat_segregated", 15.0, 25.0, True, False, 1200.0),
            ("D", "D-R02", "AS-D2", 21.5, 10, "hazmat_segregated", 15.0, 25.0, True, False, 1200.0),
        ],
        lane_x=[-22.0, -18.0, -14.0, -9.5, -5.5, -1.5, 3.0, 7.0, 11.0, 15.5, 19.5, 23.5],
        vehicle_defs=[
            ("MUM-FLT-01", "counterbalance_forklift", "Toyota 8FBE20", 2000.0, 4, 86, "available", "N-S02"),
            ("MUM-OPK-02", "order_picker", "Jungheinrich EKS 215", 1000.0, 3, 79, "assigned", "N-M04"),
            ("MUM-AMR-03", "amr", "STOWRITHM AMR-X600", 500.0, 2, 88, "available", "N-D07"),
            ("MUM-PLJ-04", "pallet_jack", "Raymond 8250", 1800.0, 1, 93, "available", "N-D02"),
        ],
        product_filter_fn=lambda p: p.storage_requirements in {"ambient", "hazmat"},
        analyst_id=analyst.id if analyst else None,
    )
    if w3:
        created.append(w3.code)

    return created
