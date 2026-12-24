from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ============================================================
# Warehouse & Spatial Graph Tables
# ============================================================

class Warehouse(Base):
    __tablename__ = "warehouses"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False, unique=True)
    code = Column(String(32), nullable=False, unique=True)
    address = Column(String(255), nullable=False, default="")
    width_m = Column(Float, nullable=False, default=60.0)
    depth_m = Column(Float, nullable=False, default=36.0)
    height_m = Column(Float, nullable=False, default=10.0)
    dimensions = Column(JSON, nullable=False, default=dict)
    operating_hours = Column(String(120), nullable=False, default="06:00-22:00")
    restrictions = Column(JSON, nullable=False, default=dict)
    timezone = Column(String(64), nullable=False, default="UTC")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    zones = relationship("Zone", back_populates="warehouse", cascade="all, delete-orphan")
    aisles = relationship("Aisle", back_populates="warehouse", cascade="all, delete-orphan")
    graph_nodes = relationship("AisleGraphNode", back_populates="warehouse", cascade="all, delete-orphan")
    vehicles = relationship("Vehicle", back_populates="warehouse", cascade="all, delete-orphan")


class Zone(Base):
    __tablename__ = "zones"
    __table_args__ = (UniqueConstraint("warehouse_id", "code", name="uq_zone_warehouse_code"),)

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    code = Column(String(16), nullable=False)
    name = Column(String(100), nullable=False)
    zone_type = Column(String(40), nullable=False, default="storage")  # fast_pick, standard, bulk, cold, hazmat, staging
    temperature_min = Column(Float, nullable=False, default=15.0)
    temperature_max = Column(Float, nullable=False, default=25.0)
    humidity_max = Column(Float, nullable=False, default=65.0)
    picking_priority = Column(Integer, nullable=False, default=2)  # 1=highest
    color_hex = Column(String(16), nullable=False, default="#3b82f6")
    restrictions = Column(JSON, nullable=False, default=dict)  # hazmat_allowed, food_allowed, fragile_only, etc.

    warehouse = relationship("Warehouse", back_populates="zones")
    aisles = relationship("Aisle", back_populates="zone")
    racks = relationship("Rack", back_populates="zone", cascade="all, delete-orphan")
    locations = relationship("Location", back_populates="zone")


class Aisle(Base):
    __tablename__ = "aisles"
    __table_args__ = (UniqueConstraint("warehouse_id", "aisle_code", name="uq_aisle_warehouse_code"),)

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    zone_id = Column(Integer, ForeignKey("zones.id", ondelete="SET NULL"), nullable=True, index=True)
    aisle_code = Column(String(24), nullable=False)
    width = Column(Float, nullable=False, default=3.2)
    direction = Column(String(24), nullable=False, default="bidirectional")  # bidirectional, one_way_pos, one_way_neg
    vehicle_restrictions = Column(JSON, nullable=False, default=list)
    pedestrian_restricted = Column(Boolean, nullable=False, default=False)
    restrictions = Column(JSON, nullable=False, default=dict)

    warehouse = relationship("Warehouse", back_populates="aisles")
    zone = relationship("Zone", back_populates="aisles")
    racks = relationship("Rack", back_populates="aisle")


class Rack(Base):
    __tablename__ = "racks"
    __table_args__ = (UniqueConstraint("zone_id", "rack_code", name="uq_rack_zone_code"),)

    id = Column(Integer, primary_key=True, index=True)
    zone_id = Column(Integer, ForeignKey("zones.id", ondelete="CASCADE"), nullable=False, index=True)
    aisle_id = Column(Integer, ForeignKey("aisles.id", ondelete="SET NULL"), nullable=True, index=True)
    rack_code = Column(String(24), nullable=False)
    rack_type = Column(String(40), nullable=False, default="selective_pallet")
    dimensions = Column(JSON, nullable=False, default=dict)  # width, depth, height
    weight_capacity = Column(Float, nullable=False, default=8000.0)
    level_count = Column(Integer, nullable=False, default=4)
    x_origin = Column(Float, nullable=False, default=0.0)
    z_origin = Column(Float, nullable=False, default=0.0)
    orientation = Column(Float, nullable=False, default=0.0)  # radians

    zone = relationship("Zone", back_populates="racks")
    aisle = relationship("Aisle", back_populates="racks")
    locations = relationship("Location", back_populates="rack", cascade="all, delete-orphan")


class AisleGraphNode(Base):
    __tablename__ = "aisle_graph_nodes"
    __table_args__ = (UniqueConstraint("warehouse_id", "node_code", name="uq_node_warehouse_code"),)

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    node_code = Column(String(32), nullable=False)
    x_coordinate = Column(Float, nullable=False)
    y_coordinate = Column(Float, nullable=False)  # floor Z coordinate in 3D space
    node_type = Column(String(32), nullable=False, default="aisle")  # aisle, pick_station, packing, dispatch, receiving, dock, cross_aisle

    warehouse = relationship("Warehouse", back_populates="graph_nodes")


class AisleGraphEdge(Base):
    __tablename__ = "aisle_graph_edges"

    id = Column(Integer, primary_key=True, index=True)
    source_node_id = Column(Integer, ForeignKey("aisle_graph_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    target_node_id = Column(Integer, ForeignKey("aisle_graph_nodes.id", ondelete="CASCADE"), nullable=False, index=True)
    distance = Column(Float, nullable=False)
    direction = Column(String(24), nullable=False, default="bidirectional")  # bidirectional, forward
    vehicle_restrictions = Column(JSON, nullable=False, default=list)  # restricted vehicle types
    congestion_factor = Column(Float, nullable=False, default=1.0)
    status = Column(String(24), nullable=False, default="open")  # open, blocked, restricted


class Location(Base):
    __tablename__ = "locations"
    __table_args__ = (
        Index("ix_locations_zone_status", "zone_id", "status"),
        Index("ix_locations_coords", "x_coordinate", "z_coordinate"),
    )

    id = Column(Integer, primary_key=True, index=True)
    rack_id = Column(Integer, ForeignKey("racks.id", ondelete="CASCADE"), nullable=False, index=True)
    zone_id = Column(Integer, ForeignKey("zones.id", ondelete="CASCADE"), nullable=False, index=True)
    access_node_id = Column(Integer, ForeignKey("aisle_graph_nodes.id", ondelete="SET NULL"), nullable=True, index=True)
    location_code = Column(String(40), nullable=False, unique=True, index=True)
    level = Column(Integer, nullable=False)  # 1 = ground
    bin = Column(Integer, nullable=False)
    dimensions = Column(JSON, nullable=False, default=dict)  # w, h, d in meters
    weight_capacity = Column(Float, nullable=False, default=1000.0)  # kg
    volume_capacity = Column(Float, nullable=False, default=2.2)  # m3
    accessibility = Column(String(32), nullable=False, default="manual_and_forklift")  # manual, manual_and_forklift, reach_truck, agv
    status = Column(String(32), nullable=False, default="available")  # available, occupied, reserved, restricted, maintenance, near_capacity, full
    is_pick_face = Column(Boolean, nullable=False, default=False)
    x_coordinate = Column(Float, nullable=False)
    y_coordinate = Column(Float, nullable=False)  # vertical height in 3D
    z_coordinate = Column(Float, nullable=False)  # floor depth in 3D
    temperature_min = Column(Float, nullable=False, default=15.0)
    temperature_max = Column(Float, nullable=False, default=25.0)
    hazmat_allowed = Column(Boolean, nullable=False, default=False)
    food_allowed = Column(Boolean, nullable=False, default=True)
    fragile_allowed = Column(Boolean, nullable=False, default=True)
    distance_to_pick_m = Column(Float, nullable=False, default=0.0)
    distance_to_dispatch_m = Column(Float, nullable=False, default=0.0)
    congestion_index = Column(Float, nullable=False, default=0.1)

    rack = relationship("Rack", back_populates="locations")
    zone = relationship("Zone", back_populates="locations")
    inventory_records = relationship("Inventory", back_populates="location")


# ============================================================
# Products & Inventory Tables
# ============================================================

class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        Index("ix_products_category", "category"),
        Index("ix_products_sku_name", "sku", "name"),
    )

    id = Column(Integer, primary_key=True, index=True)
    sku = Column(String(40), nullable=False, unique=True, index=True)
    name = Column(String(160), nullable=False)
    category = Column(String(80), nullable=False, default="General")
    description = Column(Text, nullable=False, default="")
    barcode = Column(String(64), nullable=False, unique=True, index=True)
    unit_of_measure = Column(String(24), nullable=False, default="unit")
    dimensions = Column(JSON, nullable=False, default=dict)  # length_cm, width_cm, height_cm
    weight = Column(Float, nullable=False, default=1.0)  # kg per unit
    volume = Column(Float, nullable=False, default=0.02)  # m3 per unit
    storage_requirements = Column(String(40), nullable=False, default="ambient")  # ambient, cold, hazmat, dry
    handling_requirements = Column(String(40), nullable=False, default="standard")  # standard, heavy, delicate, forklift_only
    temperature_min = Column(Float, nullable=False, default=10.0)
    temperature_max = Column(Float, nullable=False, default=30.0)
    hazard_class = Column(String(32), nullable=True)
    fragile = Column(Boolean, nullable=False, default=False)
    food_grade = Column(Boolean, nullable=False, default=False)
    expiry_required = Column(Boolean, nullable=False, default=False)
    expiry_date = Column(Date, nullable=True)
    min_stock = Column(Integer, nullable=False, default=20)
    max_stock = Column(Integer, nullable=False, default=500)
    reorder_point = Column(Integer, nullable=False, default=60)
    unit_value = Column(Float, nullable=False, default=25.0)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    inventory_records = relationship("Inventory", back_populates="product", cascade="all, delete-orphan")
    compatibility_rules = relationship("ProductCompatibilityRule", back_populates="product", cascade="all, delete-orphan")
    demand_metrics = relationship("DemandMetric", back_populates="product", cascade="all, delete-orphan")


class Inventory(Base):
    __tablename__ = "inventory"
    __table_args__ = (
        UniqueConstraint("product_id", "location_id", name="uq_inventory_product_location"),
        Index("ix_inventory_product", "product_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    location_id = Column(Integer, ForeignKey("locations.id", ondelete="CASCADE"), nullable=False, index=True)
    quantity_on_hand = Column(Integer, nullable=False, default=0)
    reserved_quantity = Column(Integer, nullable=False, default=0)
    allocated_quantity = Column(Integer, nullable=False, default=0)
    damaged_quantity = Column(Integer, nullable=False, default=0)
    in_transit_quantity = Column(Integer, nullable=False, default=0)
    batch_code = Column(String(48), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    product = relationship("Product", back_populates="inventory_records")
    location = relationship("Location", back_populates="inventory_records")

    @property
    def available_quantity(self) -> int:
        return max(0, int(self.quantity_on_hand) - int(self.reserved_quantity) - int(self.damaged_quantity))


class InventoryTransaction(Base):
    __tablename__ = "inventory_transactions"
    __table_args__ = (Index("ix_inv_tx_product_created", "product_id", "created_at"),)

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    source_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    destination_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    quantity = Column(Integer, nullable=False)
    transaction_type = Column(String(32), nullable=False)  # receipt, reserve, release, adjust, transfer, relocate, issue, return, reconcile, replenish
    reference_id = Column(String(64), nullable=True)
    notes = Column(Text, nullable=False, default="")
    performed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class ProductCompatibilityRule(Base):
    __tablename__ = "product_compatibility_rules"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    rule_type = Column(String(40), nullable=False)  # temperature, hazmat, fragile, max_level, zone_restrict, food_separation
    rule_value = Column(String(80), nullable=False)
    restriction_type = Column(String(24), nullable=False, default="hard")  # hard, soft

    product = relationship("Product", back_populates="compatibility_rules")


# ============================================================
# Orders, Demand & Affinity Tables
# ============================================================

class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (Index("ix_orders_date_status", "order_date", "status"),)

    id = Column(Integer, primary_key=True, index=True)
    order_number = Column(String(48), nullable=False, unique=True, index=True)
    priority = Column(String(24), nullable=False, default="standard")  # urgent, high, standard, low
    status = Column(String(24), nullable=False, default="completed")  # pending, picking, packed, dispatched, completed, cancelled
    order_date = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    dispatch_deadline = Column(DateTime(timezone=True), nullable=True)

    items = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (Index("ix_order_items_product", "product_id"),)

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    quantity = Column(Integer, nullable=False)

    order = relationship("Order", back_populates="items")


class DemandMetric(Base):
    __tablename__ = "demand_metrics"
    __table_args__ = (Index("ix_demand_product_period", "product_id", "period_end"),)

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    period_start = Column(Date, nullable=False)
    period_end = Column(Date, nullable=False)
    order_frequency = Column(Integer, nullable=False, default=0)  # distinct orders containing SKU
    order_line_frequency = Column(Integer, nullable=False, default=0)
    unit_demand = Column(Integer, nullable=False, default=0)
    average_daily_demand = Column(Float, nullable=False, default=0.0)
    average_weekly_demand = Column(Float, nullable=False, default=0.0)
    average_monthly_demand = Column(Float, nullable=False, default=0.0)
    variability = Column(Float, nullable=False, default=0.0)  # coefficient of variation
    trend_slope = Column(Float, nullable=False, default=0.0)
    demand_value = Column(Float, nullable=False, default=0.0)
    abc_class = Column(String(4), nullable=False, default="C")
    xyz_class = Column(String(4), nullable=False, default="Z")
    velocity_label = Column(String(32), nullable=False, default="slow")  # frequent, high_volume, irregular, slow, seasonal
    forecast_next_30d = Column(Float, nullable=True)
    forecast_method = Column(String(40), nullable=True)
    forecast_mape = Column(Float, nullable=True)

    product = relationship("Product", back_populates="demand_metrics")


class ProductAffinity(Base):
    __tablename__ = "product_affinity"
    __table_args__ = (UniqueConstraint("product_a_id", "product_b_id", name="uq_affinity_pair"),)

    id = Column(Integer, primary_key=True, index=True)
    product_a_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    product_b_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    co_occurrence_count = Column(Integer, nullable=False, default=0)
    support = Column(Float, nullable=False, default=0.0)
    confidence = Column(Float, nullable=False, default=0.0)
    lift = Column(Float, nullable=False, default=0.0)
    current_distance_m = Column(Float, nullable=False, default=0.0)


# ============================================================
# Optimization Tables
# ============================================================

class OptimizationRun(Base):
    __tablename__ = "optimization_runs"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(120), nullable=False, default="Slotting Optimization Run")
    strategy = Column(String(40), nullable=False, default="balanced")  # balanced, demand_priority, distance_priority, custom
    objective_configuration = Column(JSON, nullable=False, default=dict)
    solver_name = Column(String(64), nullable=False, default="OR-Tools CP-SAT")
    status = Column(String(32), nullable=False, default="completed")  # running, completed, infeasible, failed
    products_evaluated = Column(Integer, nullable=False, default=0)
    locations_evaluated = Column(Integer, nullable=False, default=0)
    relocations_recommended = Column(Integer, nullable=False, default=0)
    unassigned_count = Column(Integer, nullable=False, default=0)
    constraints_prevented = Column(Integer, nullable=False, default=0)
    total_distance_before_m = Column(Float, nullable=False, default=0.0)
    total_distance_after_m = Column(Float, nullable=False, default=0.0)
    expected_reduction_pct = Column(Float, nullable=False, default=0.0)
    estimated_pick_time_before_min = Column(Float, nullable=False, default=0.0)
    estimated_pick_time_after_min = Column(Float, nullable=False, default=0.0)
    capacity_utilization_before = Column(Float, nullable=False, default=0.0)
    capacity_utilization_after = Column(Float, nullable=False, default=0.0)
    summary_notes = Column(Text, nullable=False, default="")
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    started_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    recommendations = relationship("OptimizationRecommendation", back_populates="run", cascade="all, delete-orphan")
    plans = relationship("OptimizationPlan", back_populates="run", cascade="all, delete-orphan")


class OptimizationRecommendation(Base):
    __tablename__ = "optimization_recommendations"
    __table_args__ = (Index("ix_opt_rec_run_status", "optimization_run_id", "status"),)

    id = Column(Integer, primary_key=True, index=True)
    optimization_run_id = Column(Integer, ForeignKey("optimization_runs.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    current_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    recommended_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    demand_class = Column(String(8), nullable=False, default="C")
    picking_frequency_weekly = Column(Float, nullable=False, default=0.0)
    current_distance_m = Column(Float, nullable=False, default=0.0)
    recommended_distance_m = Column(Float, nullable=False, default=0.0)
    current_score = Column(Float, nullable=False, default=0.0)
    placement_score = Column(Float, nullable=False, default=0.0)
    score_breakdown = Column(JSON, nullable=False, default=dict)
    competing_candidates = Column(JSON, nullable=False, default=list)
    rejected_constraints = Column(JSON, nullable=False, default=list)
    estimated_distance_change_m = Column(Float, nullable=False, default=0.0)
    recommendation_type = Column(String(32), nullable=False, default="relocate")  # relocate, retain, unassigned
    priority = Column(String(16), nullable=False, default="medium")  # high, medium, low
    reason = Column(Text, nullable=False, default="")
    status = Column(String(24), nullable=False, default="proposed")  # proposed, approved, rejected, executed

    run = relationship("OptimizationRun", back_populates="recommendations")


class OptimizationPlan(Base):
    __tablename__ = "optimization_plans"

    id = Column(Integer, primary_key=True, index=True)
    optimization_run_id = Column(Integer, ForeignKey("optimization_runs.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(140), nullable=False)
    status = Column(String(32), nullable=False, default="draft")  # draft, under_review, approved, scheduled, in_progress, partially_completed, completed, cancelled
    comments = Column(Text, nullable=False, default="")
    scheduled_for = Column(DateTime(timezone=True), nullable=True)
    approved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    run = relationship("OptimizationRun", back_populates="plans")
    items = relationship("OptimizationPlanItem", back_populates="plan", cascade="all, delete-orphan")


class OptimizationPlanItem(Base):
    __tablename__ = "optimization_plan_items"

    id = Column(Integer, primary_key=True, index=True)
    plan_id = Column(Integer, ForeignKey("optimization_plans.id", ondelete="CASCADE"), nullable=False, index=True)
    recommendation_id = Column(Integer, ForeignKey("optimization_recommendations.id", ondelete="SET NULL"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    source_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    destination_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    quantity = Column(Integer, nullable=False, default=1)
    status = Column(String(24), nullable=False, default="pending")  # pending, approved, scheduled, in_progress, completed, rejected, cancelled
    notes = Column(Text, nullable=False, default="")

    plan = relationship("OptimizationPlan", back_populates="items")


# ============================================================
# Vehicles, Routes, Replenishment & Execution Tables
# ============================================================

class Vehicle(Base):
    __tablename__ = "vehicles"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    vehicle_code = Column(String(32), nullable=False, unique=True, index=True)
    vehicle_type = Column(String(40), nullable=False)  # counterbalance_forklift, reach_truck, pallet_jack, order_picker, agv, amr
    model_name = Column(String(80), nullable=False, default="")
    capacity_kg = Column(Float, nullable=False, default=1500.0)
    max_lift_level = Column(Integer, nullable=False, default=4)
    battery_pct = Column(Integer, nullable=False, default=90)
    status = Column(String(32), nullable=False, default="available")  # available, assigned, in_maintenance, charging
    maintenance_status = Column(String(32), nullable=False, default="operational")
    current_node_id = Column(Integer, ForeignKey("aisle_graph_nodes.id", ondelete="SET NULL"), nullable=True)
    operator_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    telemetry_source = Column(String(32), nullable=False, default="planned_only")  # planned_only (no live hardware attached)

    warehouse = relationship("Warehouse", back_populates="vehicles")
    tasks = relationship("VehicleTask", back_populates="vehicle")


class VehicleTask(Base):
    __tablename__ = "vehicle_tasks"

    id = Column(Integer, primary_key=True, index=True)
    vehicle_id = Column(Integer, ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True, index=True)
    task_type = Column(String(40), nullable=False)  # relocation, pallet_move, replenishment, receiving_transfer, dispatch_transfer, inspection
    source_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    destination_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    load_weight_kg = Column(Float, nullable=False, default=50.0)
    assigned_operator_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    priority = Column(String(24), nullable=False, default="medium")
    status = Column(String(24), nullable=False, default="planned")  # planned, assigned, in_progress, completed, cancelled
    notes = Column(Text, nullable=False, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    vehicle = relationship("Vehicle", back_populates="tasks")
    routes = relationship("Route", back_populates="task", cascade="all, delete-orphan")


class Route(Base):
    __tablename__ = "routes"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(Integer, ForeignKey("vehicle_tasks.id", ondelete="CASCADE"), nullable=True, index=True)
    route_type = Column(String(32), nullable=False, default="pick")  # pick, replenishment, relocation, vehicle
    algorithm = Column(String(32), nullable=False, default="astar")
    route_nodes = Column(JSON, nullable=False, default=list)
    route_coords = Column(JSON, nullable=False, default=list)
    stops = Column(JSON, nullable=False, default=list)
    total_distance = Column(Float, nullable=False, default=0.0)
    estimated_duration = Column(Float, nullable=False, default=0.0)  # seconds
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    task = relationship("VehicleTask", back_populates="routes")


class ReplenishmentTask(Base):
    __tablename__ = "replenishment_tasks"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    source_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    destination_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    required_quantity = Column(Integer, nullable=False)
    assigned_vehicle_id = Column(Integer, ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True)
    assigned_operator_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    route_distance_m = Column(Float, nullable=False, default=0.0)
    priority = Column(String(24), nullable=False, default="medium")  # critical, high, medium, low
    status = Column(String(24), nullable=False, default="recommended")  # recommended, scheduled, in_progress, completed, cancelled
    reason = Column(Text, nullable=False, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)


class RelocationTask(Base):
    __tablename__ = "relocation_tasks"

    id = Column(Integer, primary_key=True, index=True)
    plan_item_id = Column(Integer, ForeignKey("optimization_plan_items.id", ondelete="SET NULL"), nullable=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    source_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    destination_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    quantity = Column(Integer, nullable=False)
    assigned_vehicle_id = Column(Integer, ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True)
    assigned_operator_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    source_confirmed = Column(Boolean, nullable=False, default=False)
    destination_confirmed = Column(Boolean, nullable=False, default=False)
    status = Column(String(24), nullable=False, default="pending")  # pending, scheduled, in_progress, completed, cancelled
    notes = Column(Text, nullable=False, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)


class PlacementHistory(Base):
    __tablename__ = "placement_history"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    previous_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    new_location_id = Column(Integer, ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    quantity = Column(Integer, nullable=False)
    reason = Column(Text, nullable=False, default="")
    moved_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    moved_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


# ============================================================
# Administration & Audit Tables
# ============================================================

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(160), nullable=False, unique=True, index=True)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(32), nullable=False, default="viewer")  # admin, warehouse_manager, inventory_manager, analyst, operator, viewer
    active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_entity", "entity_type", "entity_id"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action = Column(String(80), nullable=False)
    entity_type = Column(String(64), nullable=False)
    entity_id = Column(String(64), nullable=True)
    details = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    title = Column(String(120), nullable=False, default="System Notice")
    message = Column(Text, nullable=False)
    notification_type = Column(String(32), nullable=False, default="info")  # info, warning, critical, optimization
    read_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class FacilityStateKV(Base):
    """Persistent key-value store for ANPR plates, LOTO locks, dual approvals & energy counters."""
    __tablename__ = "facility_state_kv"

    key = Column(String(64), primary_key=True, index=True)
    value = Column(JSON, nullable=False, default=dict)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
