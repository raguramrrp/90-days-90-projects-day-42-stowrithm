"""Deterministic operational dataset initializer for local development and evaluation.

Note: Generated records represent a consistent planning dataset, never live warehouse telemetry.
"""
from __future__ import annotations

import math
import random
from datetime import date, datetime, timedelta, timezone
from sqlalchemy.orm import Session
from app.models import (
    Aisle,
    AisleGraphEdge,
    AisleGraphNode,
    Inventory,
    InventoryTransaction,
    Location,
    Notification,
    OptimizationPlan,
    OptimizationPlanItem,
    OptimizationRecommendation,
    OptimizationRun,
    Order,
    OrderItem,
    Product,
    ProductCompatibilityRule,
    Rack,
    RelocationTask,
    User,
    Vehicle,
    VehicleTask,
    Warehouse,
    Zone,
)
from app.security import hash_password
from app.services.audit import record_audit
from app.services.demand import compute_demand_analytics
from app.services.optimizer import run_slot_optimization
from app.services.replenishment import generate_replenishment_recommendations
from app.services.routing import recompute_location_distances


SEED_USERS = [
    ("Arjun Nair", "admin@stowrithm.local", "Stowrithm@2026", "admin"),
    ("Meera Krishnan", "manager@stowrithm.local", "Stowrithm@2026", "warehouse_manager"),
    ("Karthik Subramanian", "inventory@stowrithm.local", "Stowrithm@2026", "inventory_manager"),
    ("Divya Menon", "analyst@stowrithm.local", "Stowrithm@2026", "analyst"),
    ("Rohan Verma", "operator@stowrithm.local", "Stowrithm@2026", "operator"),
    ("Priya Sharma", "viewer@stowrithm.local", "Stowrithm@2026", "viewer"),
]

# (sku, name, category, weight, volume, storage, handling, temp_min, temp_max, hazard, fragile, food, min_s, max_s, reorder, unit_val, target_zone_hint, freq_tier)
SEED_PRODUCTS = [
    # High-frequency Class A (intentionally place some in C/B so optimizer finds crisp real relocations!)
    ("SKU-1001", "Wireless Headphones Pro", "Electronics", 0.45, 0.008, "ambient", "standard", 5, 35, None, True, False, 40, 420, 90, 129.0, "C", "A"),
    ("SKU-1002", "Smart Water Bottle 750ml", "Hydration", 0.38, 0.006, "ambient", "standard", 0, 40, None, False, True, 50, 500, 100, 34.0, "C", "A"),
    ("SKU-1003", "Travel Backpack 32L", "Bags & Gear", 0.92, 0.022, "ambient", "standard", 0, 40, None, False, False, 30, 300, 75, 79.0, "B", "A"),
    ("SKU-1004", "USB-C Fast Charger 65W", "Electronics", 0.22, 0.003, "ambient", "standard", 5, 40, None, False, False, 60, 600, 120, 42.0, "C", "A"),
    ("SKU-1005", "Noise-Cancel Earbuds", "Electronics", 0.18, 0.003, "ambient", "standard", 5, 35, None, True, False, 45, 450, 90, 149.0, "B", "A"),
    ("SKU-1006", "Mechanical Keyboard 75%", "Electronics", 0.95, 0.014, "ambient", "standard", 5, 35, None, True, False, 25, 250, 60, 119.0, "A", "A"),
    ("SKU-1007", "Insulated Coffee Tumbler", "Hydration", 0.40, 0.006, "ambient", "standard", 0, 40, None, False, True, 40, 420, 85, 28.0, "A", "A"),
    ("SKU-1008", "Ergonomic Wireless Mouse", "Electronics", 0.15, 0.003, "ambient", "standard", 5, 35, None, False, False, 50, 480, 95, 54.0, "C", "A"),
    ("SKU-1009", "Laptop Sleeve 15-inch", "Bags & Gear", 0.35, 0.009, "ambient", "standard", 0, 40, None, False, False, 35, 350, 70, 32.0, "A", "A"),
    ("SKU-1010", "Braided USB-C Cable 2m", "Electronics", 0.12, 0.002, "ambient", "standard", 0, 45, None, False, False, 80, 700, 150, 16.0, "B", "A"),
    # Medium-frequency Class B
    ("SKU-1011", "4K Webcam Studio", "Electronics", 0.32, 0.006, "ambient", "standard", 5, 35, None, True, False, 20, 220, 50, 98.0, "B", "B"),
    ("SKU-1012", "Aluminum Monitor Stand", "Office Hardware", 2.10, 0.025, "ambient", "standard", 0, 45, None, False, False, 18, 160, 40, 64.0, "B", "B"),
    ("SKU-1013", "Portable SSD 1TB", "Electronics", 0.11, 0.002, "ambient", "standard", 5, 35, None, True, False, 30, 320, 65, 109.0, "C", "B"),
    ("SKU-1014", "LED Desk Task Lamp", "Office Hardware", 1.15, 0.018, "ambient", "standard", 0, 40, None, True, False, 22, 200, 45, 48.0, "B", "B"),
    ("SKU-1015", "Compression Packing Cubes", "Bags & Gear", 0.42, 0.010, "ambient", "standard", 0, 45, None, False, False, 30, 280, 60, 29.0, "A", "B"),
    ("SKU-1016", "Stainless Lunch Container", "Hydration", 0.55, 0.008, "ambient", "standard", 0, 40, None, False, True, 30, 280, 65, 26.0, "B", "B"),
    ("SKU-1017", "Wireless Charging Pad", "Electronics", 0.25, 0.004, "ambient", "standard", 5, 35, None, False, False, 35, 350, 75, 39.0, "B", "B"),
    ("SKU-1018", "Smart Luggage Scale", "Bags & Gear", 0.20, 0.003, "ambient", "standard", 0, 40, None, False, False, 25, 240, 50, 22.0, "A", "B"),
    ("SKU-1019", "Hydraulic Desk Grommet", "Industrial", 0.48, 0.005, "ambient", "standard", 0, 50, None, False, False, 40, 360, 80, 14.0, "B", "B"),
    ("SKU-1020", "Heavy-Duty Tool Case", "Industrial", 4.60, 0.035, "ambient", "heavy", 0, 50, None, False, False, 15, 110, 30, 88.0, "C", "B"),
    ("SKU-1021", "Cable Management Tray", "Office Hardware", 1.80, 0.019, "ambient", "standard", 0, 45, None, False, False, 20, 180, 45, 31.0, "B", "B"),
    ("SKU-1022", "Reusable Cold Pack Gel", "Cold Chain", 0.80, 0.005, "cold", "standard", 0, 10, None, False, True, 30, 240, 60, 12.0, "D_COLD", "B"),
    ("SKU-1023", "Chilled Electrolyte Packs", "Cold Chain", 0.45, 0.004, "cold", "standard", 1, 9, None, False, True, 40, 320, 75, 19.0, "D_COLD", "A"),
    ("SKU-1024", "Probiotic Cold Beverage", "Cold Chain", 0.55, 0.005, "cold", "standard", 1, 9, None, False, True, 35, 300, 70, 21.0, "D_COLD", "B"),
    # Slow-moving Class C (some occupying prime Zone A slots so optimizer swaps them out!)
    ("SKU-1025", "Industrial Anchor Bolts", "Industrial", 5.20, 0.018, "ambient", "heavy", 0, 50, None, False, False, 15, 120, 30, 27.0, "A", "C"),
    ("SKU-1026", "Precision Torque Wrench", "Industrial", 2.40, 0.016, "ambient", "standard", 0, 45, None, False, False, 10, 90, 20, 145.0, "A", "C"),
    ("SKU-1027", "Acoustic Foam Panels", "Office Hardware", 0.90, 0.028, "ambient", "standard", 0, 45, None, False, False, 12, 100, 25, 38.0, "A", "C"),
    ("SKU-1028", "Thermal Label Rolls", "Packaging", 0.70, 0.008, "ambient", "standard", 0, 45, None, False, False, 30, 250, 55, 18.0, "B", "C"),
    ("SKU-1029", "Stretch Wrap Film 500mm", "Packaging", 2.60, 0.024, "ambient", "heavy", 0, 45, None, False, False, 20, 140, 35, 24.0, "C", "C"),
    ("SKU-1030", "Corrugated Mailer Pack", "Packaging", 1.40, 0.026, "ambient", "standard", 0, 45, None, False, False, 25, 180, 45, 21.0, "C", "C"),
    ("SKU-1031", "Safety Helmet Class E", "Safety", 0.65, 0.014, "ambient", "standard", 0, 45, None, False, False, 20, 160, 40, 36.0, "A", "C"),
    ("SKU-1032", "Borosilicate Carafe", "Hydration", 0.75, 0.010, "ambient", "standard", 0, 40, None, True, True, 18, 130, 35, 44.0, "C", "C"),
    ("SKU-1033", "Ceramic Pour-Over Set", "Hydration", 1.05, 0.013, "ambient", "standard", 0, 40, None, True, True, 15, 120, 30, 52.0, "B", "C"),
    ("SKU-1034", "Lithium Cleaner Solvent", "Regulated", 1.80, 0.012, "hazmat", "forklift_only", 5, 35, "Class 3 Flammable", False, False, 10, 90, 25, 42.0, "D_HAZ", "C"),
    ("SKU-1035", "Industrial Degreaser 5L", "Regulated", 4.90, 0.018, "hazmat", "forklift_only", 5, 35, "Class 8 Corrosive", False, False, 10, 80, 20, 48.0, "D_HAZ", "C"),
    ("SKU-1036", "Epoxy Resin Hardener", "Regulated", 2.20, 0.010, "hazmat", "forklift_only", 5, 30, "Class 9 Misc", False, False, 8, 70, 18, 66.0, "D_HAZ", "C"),
    ("SKU-1037", "Modular Steel Bracket", "Industrial", 3.10, 0.014, "ambient", "heavy", 0, 50, None, False, False, 15, 110, 28, 22.0, "C", "C"),
    ("SKU-1038", "Insulated Shipping Box", "Packaging", 1.25, 0.025, "ambient", "standard", 0, 45, None, False, False, 20, 150, 35, 19.0, "C", "C"),
    ("SKU-1039", "Cold-Chain Temp Logger", "Cold Chain", 0.14, 0.002, "cold", "standard", 0, 10, None, True, False, 15, 140, 30, 58.0, "D_COLD", "C"),
    ("SKU-1040", "Anti-Static Mat Roll", "Industrial", 3.80, 0.026, "ambient", "heavy", 0, 45, None, False, False, 12, 95, 22, 71.0, "B", "C"),
]


def seed_database(db: Session, force: bool = False) -> bool:
    if not force and db.query(Warehouse).first() is not None:
        return False

    rng = random.Random(202612)

    # 1. Users (all 6 roles)
    users: dict[str, User] = {}
    for name, email, pwd, role in SEED_USERS:
        existing = db.query(User).filter(User.email == email).first()
        if not existing:
            existing = User(name=name, email=email, password_hash=hash_password(pwd), role=role, active=True)
            db.add(existing)
            db.flush()
        users[role] = existing

    # 2. Warehouse (68m x 36m x 10m)
    wh = Warehouse(
        name="STOWRITHM Central Hub",
        code="WH-CENTRAL-01",
        address="Plot 14, Logistics Park Corridor, Chennai",
        width_m=68.0,
        depth_m=36.0,
        height_m=10.0,
        dimensions={"width_m": 68.0, "depth_m": 36.0, "height_m": 10.0},
        operating_hours="06:00-22:00",
        restrictions={"max_speed_kmh": 12, "one_way_aisles": ["AS-C1"]},
        timezone="Asia/Kolkata",
    )
    db.add(wh)
    db.flush()

    # 3. Zones (A, B, C, D)
    zone_defs = [
        ("A", "Zone A — Fast Pick", "fast_pick", 15.0, 25.0, 60.0, 1, "#10b981", {"hazmat_allowed": False, "food_allowed": True}),
        ("B", "Zone B — Standard Storage", "standard", 15.0, 25.0, 65.0, 2, "#3b82f6", {"hazmat_allowed": False, "food_allowed": True}),
        ("C", "Zone C — Bulk Reserve", "bulk", 15.0, 25.0, 65.0, 3, "#f59e0b", {"hazmat_allowed": False, "food_allowed": True}),
        ("D", "Zone D — Cold & Regulated", "cold", 2.0, 8.0, 55.0, 4, "#ef4444", {"hazmat_allowed": True, "food_allowed": True}),
    ]
    zones: dict[str, Zone] = {}
    for code, name, ztype, tmin, tmax, hum, prio, color, restr in zone_defs:
        z = Zone(
            warehouse_id=wh.id,
            code=code,
            name=name,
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
        zones[code] = z

    # 4. Spatial Graph Nodes (real aisle grid + operational stations)
    # X lanes align with aisles between/beside racks
    lane_x = [-27.0, -23.0, -19.0, -15.0, -11.5, -7.5, -3.5, 0.5, 4.0, 8.0, 12.0, 16.0, 19.5, 23.5, 27.5, 31.5]
    row_z = {"N": -10.5, "M": -2.5, "S": 5.5, "D": 11.5}

    node_map: dict[str, AisleGraphNode] = {}
    for r_key, z_val in row_z.items():
        for i, x_val in enumerate(lane_x):
            code = f"N-{r_key}{i:02d}"
            ntype = "cross_aisle" if r_key in {"N", "S", "D"} else "aisle"
            node = AisleGraphNode(
                warehouse_id=wh.id,
                node_code=code,
                x_coordinate=x_val,
                y_coordinate=z_val,
                node_type=ntype,
            )
            db.add(node)
            db.flush()
            node_map[code] = node

    # Operational station nodes
    stations = [
        ("RECV-01", -25.0, 14.5, "receiving"),
        ("PICK-01", -19.0, 13.5, "pick_station"),
        ("PACK-01", -9.0, 13.5, "packing"),
        ("DISP-01", 8.0, 14.0, "dispatch"),
        ("DOCK-01", 21.0, 15.5, "dock"),
    ]
    for code, sx, sz, stype in stations:
        node = AisleGraphNode(
            warehouse_id=wh.id,
            node_code=code,
            x_coordinate=sx,
            y_coordinate=sz,
            node_type=stype,
        )
        db.add(node)
        db.flush()
        node_map[code] = node

    def connect(code_a: str, code_b: str, direction: str = "bidirectional", v_restr: list[str] | None = None, cong: float = 1.0):
        a = node_map[code_a]
        b = node_map[code_b]
        d = round(math.hypot(a.x_coordinate - b.x_coordinate, a.y_coordinate - b.y_coordinate), 2)
        db.add(
            AisleGraphEdge(
                source_node_id=a.id,
                target_node_id=b.id,
                distance=d,
                direction=direction,
                vehicle_restrictions=v_restr or [],
                congestion_factor=cong,
                status="open",
            )
        )

    # Connect cross-aisles horizontally
    for r_key in ["N", "S", "D"]:
        for i in range(len(lane_x) - 1):
            cong = 1.28 if (r_key == "S" and i in {3, 4, 5}) else 1.0
            connect(f"N-{r_key}{i:02d}", f"N-{r_key}{i+1:02d}", cong=cong)

    # Connect aisles vertically (north-mid-south-dispatch)
    for i in range(len(lane_x)):
        is_one_way_aisle = i == 10
        v_restr = ["counterbalance_forklift"] if i == 14 else []
        connect(
            f"N-N{i:02d}",
            f"N-M{i:02d}",
            direction="forward" if is_one_way_aisle else "bidirectional",
            v_restr=v_restr,
        )
        connect(
            f"N-M{i:02d}",
            f"N-S{i:02d}",
            direction="forward" if is_one_way_aisle else "bidirectional",
            v_restr=v_restr,
        )
        if i % 2 == 0 or i in {1, 3, 5, 7, 9, 11, 13, 15}:
            connect(f"N-S{i:02d}", f"N-D{i:02d}", v_restr=v_restr)

    # Connect stations to dispatch corridor
    connect("RECV-01", "N-D00")
    connect("RECV-01", "N-D01")
    connect("PICK-01", "N-D02")
    connect("PICK-01", "N-D03")
    connect("PACK-01", "N-D04")
    connect("PACK-01", "N-D05")
    connect("PICK-01", "PACK-01")
    connect("DISP-01", "N-D09")
    connect("DISP-01", "N-D10")
    connect("PACK-01", "DISP-01")
    connect("DOCK-01", "N-D12")
    connect("DOCK-01", "N-D13")
    connect("DISP-01", "DOCK-01")

    # 5. Aisles, Racks & 192 Physical Locations
    rack_specs = [
        # (zone_code, rack_code, aisle_code, x_center, access_lane_idx, rack_type, tmin, tmax, hazmat, food, wcap)
        ("A", "A-R01", "AS-A1", -25.0, 0, "selective_pallet", 15.0, 25.0, False, True, 950.0),
        ("A", "A-R02", "AS-A2", -21.0, 1, "selective_pallet", 15.0, 25.0, False, True, 950.0),
        ("A", "A-R03", "AS-A3", -17.0, 2, "selective_pallet", 15.0, 25.0, False, True, 950.0),
        ("B", "B-R01", "AS-B1", -9.5, 4, "selective_pallet", 15.0, 25.0, False, True, 1100.0),
        ("B", "B-R02", "AS-B2", -5.5, 5, "selective_pallet", 15.0, 25.0, False, True, 1100.0),
        ("B", "B-R03", "AS-B3", -1.5, 6, "selective_pallet", 15.0, 25.0, False, True, 1100.0),
        ("C", "C-R01", "AS-C1", 6.0, 8, "heavy_bulk", 15.0, 25.0, False, True, 1600.0),
        ("C", "C-R02", "AS-C2", 10.0, 9, "heavy_bulk", 15.0, 25.0, False, True, 1600.0),
        ("C", "C-R03", "AS-C3", 14.0, 10, "heavy_bulk", 15.0, 25.0, False, True, 1600.0),
        ("D", "D-R01", "AS-D1", 21.5, 12, "cold_storage", 2.0, 8.0, False, True, 1000.0),
        ("D", "D-R02", "AS-D2", 25.5, 13, "cold_storage", 2.0, 8.0, False, True, 1000.0),
        ("D", "D-R03", "AS-D3", 29.5, 14, "hazmat_segregated", 15.0, 25.0, True, False, 1200.0),
    ]

    aisle_objs: dict[str, Aisle] = {}
    all_locs: list[Location] = []
    zone_locs: dict[str, list[Location]] = {"A": [], "B": [], "C": [], "D_COLD": [], "D_HAZ": []}

    bin_z_offsets = [-6.1, -3.7, -1.3, 1.1]  # 4 bays spanning Z=-7.3..+2.3
    level_y_heights = [0.65, 2.25, 3.85, 5.45]  # 4 shelf levels in meters

    for z_code, r_code, a_code, rx, lane_idx, rtype, tmin, tmax, haz, food, wcap in rack_specs:
        z_obj = zones[z_code]
        if a_code not in aisle_objs:
            aisle = Aisle(
                warehouse_id=wh.id,
                zone_id=z_obj.id,
                aisle_code=a_code,
                width=2.8,
                direction="one_way_pos" if a_code == "AS-C1" else "bidirectional",
                vehicle_restrictions=["counterbalance_forklift"] if r_code == "D-R03" else [],
            )
            db.add(aisle)
            db.flush()
            aisle_objs[a_code] = aisle

        rack = Rack(
            zone_id=z_obj.id,
            aisle_id=aisle_objs[a_code].id,
            rack_code=r_code,
            rack_type=rtype,
            dimensions={"width_m": 1.25, "depth_m": 9.8, "height_m": 6.6},
            weight_capacity=wcap * 16,
            level_count=4,
            x_origin=rx,
            z_origin=-2.5,
            orientation=0.0,
        )
        db.add(rack)
        db.flush()

        for lvl in range(1, 5):
            for b in range(1, 5):
                bz = bin_z_offsets[b - 1]
                by = level_y_heights[lvl - 1]
                # Connect bin to closest aisle node (south/mid/north)
                row_tag = "N" if b == 1 else ("M" if b in {2, 3} else "S")
                acc_node = node_map[f"N-{row_tag}{lane_idx:02d}"]
                loc_code = f"{r_code}-L0{lvl}-B0{b}"
                access = "manual_and_forklift" if lvl <= 2 else "reach_truck"
                is_pf = lvl == 1 and z_code in {"A", "B", "D"}
                init_status = "available"
                if loc_code in {"C-R03-L04-B04"}:
                    init_status = "maintenance"
                elif loc_code in {"B-R03-L03-B04"}:
                    init_status = "reserved"

                loc = Location(
                    rack_id=rack.id,
                    zone_id=z_obj.id,
                    access_node_id=acc_node.id,
                    location_code=loc_code,
                    level=lvl,
                    bin=b,
                    dimensions={"width_m": 1.25, "height_m": 1.45, "depth_m": 2.1},
                    weight_capacity=wcap,
                    volume_capacity=3.6 if z_code != "C" else 4.8,
                    accessibility=access,
                    status=init_status,
                    is_pick_face=is_pf,
                    x_coordinate=rx,
                    y_coordinate=by,
                    z_coordinate=bz,
                    temperature_min=tmin,
                    temperature_max=tmax,
                    hazmat_allowed=haz,
                    food_allowed=food,
                    fragile_allowed=(lvl <= 2),
                    congestion_index=round(0.32 if z_code == "A" and b == 4 else (0.20 if z_code == "B" else 0.12), 2),
                )
                db.add(loc)
                db.flush()
                all_locs.append(loc)
                if z_code == "D":
                    zone_locs["D_HAZ" if haz else "D_COLD"].append(loc)
                else:
                    zone_locs[z_code].append(loc)

    # Recompute exact graph distances for all locations
    recompute_location_distances(db, wh.id)

    # 6. Products & Constraint Rules
    products: list[Product] = []
    product_tiers: dict[int, str] = {}
    used_loc_ids: set[int] = set()

    for idx, row in enumerate(SEED_PRODUCTS):
        (
            sku, name, cat, wt, vol, storage, handling, tmin, tmax,
            hazard, fragile, food, min_s, max_s, reorder, uval, zone_hint, tier
        ) = row
        p = Product(
            sku=sku,
            name=name,
            category=cat,
            description=f"{name} — {cat} stock keeping unit managed under {storage} conditions.",
            barcode=f"8901425{idx + 1001:06d}",
            unit_of_measure="unit",
            dimensions={"length_cm": round(vol ** (1/3) * 140, 1), "width_cm": round(vol ** (1/3) * 90, 1), "height_cm": round(vol ** (1/3) * 80, 1)},
            weight=wt,
            volume=vol,
            storage_requirements=storage,
            handling_requirements=handling,
            temperature_min=tmin,
            temperature_max=tmax,
            hazard_class=hazard,
            fragile=fragile,
            food_grade=food,
            expiry_required=(storage == "cold"),
            expiry_date=(date.today() + timedelta(days=rng.randint(25, 160))) if storage == "cold" else None,
            min_stock=min_s,
            max_stock=max_s,
            reorder_point=reorder,
            unit_value=uval,
        )
        db.add(p)
        db.flush()
        products.append(p)
        product_tiers[p.id] = tier

        if fragile:
            db.add(ProductCompatibilityRule(product_id=p.id, rule_type="max_level", rule_value="2", restriction_type="hard"))
        if hazard:
            db.add(ProductCompatibilityRule(product_id=p.id, rule_type="hazmat", rule_value="required", restriction_type="hard"))

        # Pick an initial physically valid location inside zone_hint
        pool = [
            l for l in zone_locs[zone_hint]
            if l.id not in used_loc_ids
            and l.status == "available"
            and (not fragile or l.level <= 2)
            and (handling != "heavy" or l.level <= 2)
        ]
        # Deliberately place A-class SKUs pushed to C/B on upper/rear slots to expose real optimization gain
        if tier == "A" and zone_hint in {"B", "C"}:
            pool.sort(key=lambda l: (l.distance_to_pick_m, l.level), reverse=True)
        else:
            pool.sort(key=lambda l: (l.level, l.distance_to_pick_m))

        chosen = pool[0]
        used_loc_ids.add(chosen.id)

        # Compute realistic quantity that fits location capacity
        max_fit_vol = int(chosen.volume_capacity * 0.72 / max(0.002, vol))
        max_fit_wt = int(chosen.weight_capacity * 0.72 / max(0.1, wt))
        on_hand = max(min_s, min(max_fit_vol, max_fit_wt, rng.randint(reorder, int(reorder * 2.2))))
        reserved = min(on_hand // 5, rng.randint(2, 18))

        # Intentionally leave a couple of pick-faces low with reserve stock so Replenishment lights up immediately
        if sku in {"SKU-1006", "SKU-1007"}:
            pf_qty = max(8, reorder // 4)
            inv_pf = Inventory(product_id=p.id, location_id=chosen.id, quantity_on_hand=pf_qty, reserved_quantity=2)
            db.add(inv_pf)
            # Also add reserve inventory on a higher shelf in Zone B/C
            res_pool = [l for l in zone_locs["B"] if l.id not in used_loc_ids and l.level >= 2 and l.status == "available"]
            if res_pool:
                res_loc = res_pool[0]
                used_loc_ids.add(res_loc.id)
                inv_res = Inventory(product_id=p.id, location_id=res_loc.id, quantity_on_hand=140, reserved_quantity=0)
                db.add(inv_res)
                res_loc.status = "occupied"
        else:
            db.add(Inventory(product_id=p.id, location_id=chosen.id, quantity_on_hand=on_hand, reserved_quantity=reserved))

        # Update location status accurately based on volume fill
        fill = (on_hand * vol) / max(0.01, chosen.volume_capacity)
        chosen.status = "full" if fill >= 0.92 else ("near_capacity" if fill >= 0.70 else "occupied")

        db.add(
            InventoryTransaction(
                product_id=p.id,
                destination_location_id=chosen.id,
                quantity=on_hand,
                transaction_type="receipt",
                reference_id=f"INIT-PO-{idx + 101}",
                notes="Initial stock placement from baseline planning dataset",
                performed_by=users["inventory_manager"].id,
            )
        )

    # Occupy additional non-primary reserve pallets so the 3D warehouse looks genuinely stocked & vibrant
    extra_pool = [l for l in all_locs if l.id not in used_loc_ids and l.status == "available"]
    rng.shuffle(extra_pool)
    ambient_prods = [p for p in products if p.storage_requirements == "ambient" and not p.fragile]
    cold_prods = [p for p in products if p.storage_requirements == "cold"]
    haz_prods = [p for p in products if p.storage_requirements == "hazmat"]
    for extra_loc in extra_pool[:62]:
        if extra_loc.hazmat_allowed and haz_prods:
            ep = rng.choice(haz_prods)
        elif extra_loc.temperature_max <= 10.0 and cold_prods:
            ep = rng.choice(cold_prods)
        else:
            ep = rng.choice(ambient_prods)
        if ep.handling_requirements == "heavy" and extra_loc.level > 2:
            continue
        cap_qty = max(12, min(int(extra_loc.volume_capacity * 0.55 / max(0.002, ep.volume)), int(extra_loc.weight_capacity * 0.55 / max(0.1, ep.weight)), 95))
        db.add(Inventory(product_id=ep.id, location_id=extra_loc.id, quantity_on_hand=cap_qty, reserved_quantity=0))
        fill = (cap_qty * ep.volume) / max(0.01, extra_loc.volume_capacity)
        extra_loc.status = "full" if fill >= 0.85 else ("near_capacity" if fill >= 0.58 else "occupied")

    # 7. 90 Days of Orders with realistic co-picking clusters
    now = datetime.now(timezone.utc)
    tier_a = [p for p in products if product_tiers[p.id] == "A"]
    tier_b = [p for p in products if product_tiers[p.id] == "B"]
    tier_c = [p for p in products if product_tiers[p.id] == "C"]

    co_pick_bundles = [
        [products[0], products[3], products[4]],   # Headphones + Charger + Earbuds
        [products[2], products[8], products[14]],  # Backpack + Sleeve + Packing cubes
        [products[1], products[6], products[15]],  # Water bottle + Tumbler + Lunch container
        [products[5], products[7], products[9]],   # Keyboard + Mouse + USB-C cable
        [products[21], products[22], products[23]], # Cold chain bundle
    ]

    for o_idx in range(440):
        days_ago = rng.randint(0, 89)
        hour = rng.randint(7, 20)
        o_dt = now - timedelta(days=days_ago, hours=rng.randint(0, 6))
        o_dt = o_dt.replace(hour=hour, minute=rng.randint(0, 59))
        o_status = "pending" if days_ago <= 1 and o_idx % 3 != 0 else ("picking" if days_ago == 2 and o_idx % 4 == 0 else "completed")
        order = Order(
            order_number=f"ORD-{20260000 + o_idx + 1}",
            priority=rng.choices(["urgent", "high", "standard", "low"], weights=[10, 25, 55, 10])[0],
            status=o_status,
            order_date=o_dt,
            dispatch_deadline=o_dt + timedelta(hours=rng.choice([4, 8, 24, 48])),
        )
        db.add(order)
        db.flush()

        chosen_skus: dict[int, int] = {}
        # 52% of orders draw from a co-picking bundle
        if rng.random() < 0.52:
            bundle = rng.choice(co_pick_bundles)
            for bp in bundle:
                if rng.random() < 0.78:
                    chosen_skus[bp.id] = rng.randint(1, 6)

        line_count = rng.randint(1, 3)
        for _ in range(line_count):
            grp = rng.choices([tier_a, tier_b, tier_c], weights=[62, 26, 12])[0]
            prod = rng.choice(grp)
            chosen_skus[prod.id] = chosen_skus.get(prod.id, 0) + rng.randint(1, 8 if prod in tier_a else 3)

        for pid, qty in chosen_skus.items():
            db.add(OrderItem(order_id=order.id, product_id=pid, quantity=qty))

    db.flush()

    # 8. Fleet Vehicles (6 equipment classes)
    vehicle_defs = [
        ("FLT-01", "counterbalance_forklift", "Crown SC 6000 Electric", 2500.0, 4, 88, "available", "N-S02"),
        ("RCH-02", "reach_truck", "Raymond 7500 Narrow-Aisle", 1800.0, 4, 76, "assigned", "N-M06"),
        ("PLJ-03", "pallet_jack", "Toyota 8HBW23 Powered", 2000.0, 1, 94, "available", "N-D04"),
        ("OPK-04", "order_picker", "Jungheinrich EKS 312", 1200.0, 3, 68, "available", "N-S05"),
        ("AGV-05", "agv", "STOWRITHM AGV-T800", 800.0, 1, 91, "assigned", "N-D09"),
        ("AMR-06", "amr", "STOWRITHM AMR-S400", 400.0, 2, 42, "charging", "RECV-01"),
    ]
    vehicles: list[Vehicle] = []
    for vcode, vtype, mname, cap, mlvl, batt, st, ncode in vehicle_defs:
        v = Vehicle(
            warehouse_id=wh.id,
            vehicle_code=vcode,
            vehicle_type=vtype,
            model_name=mname,
            capacity_kg=cap,
            max_lift_level=mlvl,
            battery_pct=batt,
            status=st,
            current_node_id=node_map[ncode].id,
            operator_id=users["operator"].id if vtype in {"counterbalance_forklift", "reach_truck", "order_picker"} else None,
            telemetry_source="planned_only",
        )
        db.add(v)
        db.flush()
        vehicles.append(v)

    db.add(
        VehicleTask(
            vehicle_id=vehicles[1].id,
            task_type="replenishment",
            source_location_id=zone_locs["B"][4].id,
            destination_location_id=zone_locs["A"][0].id,
            product_id=products[5].id,
            load_weight_kg=120.0,
            assigned_operator_id=users["operator"].id,
            priority="high",
            status="planned",
            notes="Scheduled reserve-to-pick-face transfer (planning mode)",
        )
    )
    db.add(
        VehicleTask(
            vehicle_id=vehicles[4].id,
            task_type="dispatch_transfer",
            source_location_id=zone_locs["A"][1].id,
            destination_location_id=zone_locs["B"][0].id,
            product_id=products[0].id,
            load_weight_kg=65.0,
            priority="medium",
            status="assigned",
            notes="Planned pallet transfer toward dispatch staging",
        )
    )
    db.commit()

    # 9. Compute real Demand Metrics & Affinity
    compute_demand_analytics(db, days_window=90)

    # 10. Run baseline OR-Tools optimization so Optimization Overview has real computed results
    opt_res = run_slot_optimization(
        db,
        warehouse_id=wh.id,
        strategy="balanced",
        relocation_budget=18,
        run_name="Baseline Balanced Slotting Plan",
        created_by=users["analyst"].id,
        persist=True,
    )

    # Create one draft execution plan ready for review
    if opt_res["id"]:
        plan = OptimizationPlan(
            optimization_run_id=opt_res["id"],
            name="Wave 1 — High-Frequency Re-Slotting",
            status="under_review",
            comments="Prioritizes moving Class A high-frequency SKUs into Zone A pick-face slots.",
        )
        db.add(plan)
        db.flush()
        top_recs = (
            db.query(OptimizationRecommendation)
            .filter(
                OptimizationRecommendation.optimization_run_id == opt_res["id"],
                OptimizationRecommendation.recommendation_type == "relocate",
            )
            .order_by(OptimizationRecommendation.estimated_distance_change_m.asc())
            .limit(8)
            .all()
        )
        for rec in top_recs:
            inv = (
                db.query(Inventory)
                .filter(Inventory.product_id == rec.product_id, Inventory.location_id == rec.current_location_id)
                .first()
            )
            qty = inv.available_quantity if inv and inv.available_quantity > 0 else 10
            item = OptimizationPlanItem(
                plan_id=plan.id,
                recommendation_id=rec.id,
                product_id=rec.product_id,
                source_location_id=rec.current_location_id,
                destination_location_id=rec.recommended_location_id,
                quantity=qty,
                status="pending",
            )
            db.add(item)
            db.flush()
            db.add(
                RelocationTask(
                    plan_item_id=item.id,
                    product_id=rec.product_id,
                    source_location_id=rec.current_location_id,
                    destination_location_id=rec.recommended_location_id,
                    quantity=qty,
                    assigned_vehicle_id=vehicles[0].id,
                    assigned_operator_id=users["operator"].id,
                    status="pending",
                    notes=rec.reason[:200],
                )
            )

    # 11. Generate real Replenishment recommendations
    generate_replenishment_recommendations(db, wh.id)

    # 12. Initial Notifications & Audit Log
    db.add_all([
        Notification(
            user_id=users["admin"].id,
            title="Optimization Plan Ready",
            message=f"{opt_res['relocations_recommended']} relocations calculated with {opt_res['expected_reduction_pct']:+.1f}% estimated travel change.",
            notification_type="optimization",
        ),
        Notification(
            user_id=users["admin"].id,
            title="Low Pick-Face Stock Detected",
            message="SKU-1006 and SKU-1007 pick-faces are below reorder thresholds with reserve stock available.",
            notification_type="warning",
        ),
        Notification(
            user_id=users["admin"].id,
            title="Planning Mode Active",
            message="Local operational dataset initialized. No live warehouse hardware telemetry is connected.",
            notification_type="info",
        ),
    ])
    record_audit(
        db,
        action="system.initialize_dataset",
        entity_type="warehouse",
        entity_id=wh.id,
        user_id=users["admin"].id,
        details={"products": len(products), "locations": len(all_locs), "orders": 440},
    )
    db.commit()
    return True
