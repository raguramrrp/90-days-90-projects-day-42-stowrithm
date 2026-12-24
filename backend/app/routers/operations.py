import csv
import io
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import (
    AisleGraphNode,
    DemandMetric,
    Inventory,
    Location,
    OptimizationPlan,
    OptimizationPlanItem,
    OptimizationRecommendation,
    OptimizationRun,
    Order,
    Product,
    RelocationTask,
    ReplenishmentTask,
    User,
    Vehicle,
    VehicleTask,
    Warehouse,
    Zone,
)
from app.security import get_optional_user, require_roles
from app.services.audit import push_notification, record_audit
from app.services.inventory_service import execute_inventory_movement
from app.services.replenishment import generate_replenishment_recommendations
from app.services.routing import load_warehouse_graph

router = APIRouter(tags=["operations"])


class PickRouteRequest(BaseModel):
    warehouse_id: int | None = None
    start_node_code: str = "PICK-01"
    end_node_code: str = "PACK-01"
    location_ids: list[int] = Field(min_length=1)
    algorithm: str = "astar"
    vehicle_type: str | None = None
    use_congestion: bool = True


class VehicleTaskCreate(BaseModel):
    vehicle_id: int
    task_type: str
    source_location_id: int | None = None
    destination_location_id: int | None = None
    product_id: int | None = None
    load_weight_kg: float = Field(default=50.0, gt=0)
    priority: str = "medium"
    notes: str = ""


class VehicleTaskStatusUpdate(BaseModel):
    status: str


class CreatePlanRequest(BaseModel):
    optimization_run_id: int
    name: str = Field(min_length=2, max_length=140)
    recommendation_ids: list[int] | None = None
    comments: str = ""


class PlanActionRequest(BaseModel):
    action: str  # approve, schedule, start, cancel
    comments: str | None = None


class RelocationConfirmRequest(BaseModel):
    source_confirmed: bool = True
    destination_confirmed: bool = True
    notes: str = ""


@router.post("/routes/pick-plan")
def calculate_pick_route(payload: PickRouteRequest, db: Session = Depends(get_db)):
    wh = db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id).first() if payload.warehouse_id else db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    graph = load_warehouse_graph(db, wh.id)
    start_node = graph.node_by_code.get(payload.start_node_code)
    end_node = graph.node_by_code.get(payload.end_node_code)
    if not start_node or not end_node:
        raise HTTPException(status_code=400, detail="Start or end station node not found")

    locs = db.query(Location).filter(Location.id.in_(payload.location_ids)).all()
    if not locs:
        raise HTTPException(status_code=400, detail="No valid storage locations supplied")

    stop_nodes = [l.access_node_id for l in locs if l.access_node_id is not None]
    result = graph.optimize_pick_sequence(
        start_node_id=start_node.id,
        end_node_id=end_node.id,
        stop_node_ids=stop_nodes,
        algorithm=payload.algorithm,
        vehicle_type=payload.vehicle_type,
        use_congestion=payload.use_congestion,
    )
    result["stops"] = [
        {
            "location_id": l.id,
            "location_code": l.location_code,
            "node_code": graph.nodes[l.access_node_id].node_code if l.access_node_id in graph.nodes else None,
            "x": l.x_coordinate,
            "y": l.y_coordinate,
            "z": l.z_coordinate,
        }
        for l in locs
    ]
    result["start_node"] = payload.start_node_code
    result["end_node"] = payload.end_node_code
    return result


@router.get("/vehicles")
def list_vehicles(db: Session = Depends(get_db)):
    vehicles = db.query(Vehicle).order_by(Vehicle.vehicle_code).all()
    nodes = {n.id: n for n in db.query(AisleGraphNode).all()}
    users = {u.id: u.name for u in db.query(User).all()}
    open_tasks = {}
    for t in db.query(VehicleTask).filter(VehicleTask.status.in_(["planned", "assigned", "in_progress"])).all():
        open_tasks[t.vehicle_id] = open_tasks.get(t.vehicle_id, 0) + 1
    return [
        {
            "id": v.id,
            "vehicle_code": v.vehicle_code,
            "vehicle_type": v.vehicle_type,
            "model_name": v.model_name,
            "capacity_kg": v.capacity_kg,
            "max_lift_level": v.max_lift_level,
            "battery_pct": v.battery_pct,
            "status": v.status,
            "maintenance_status": v.maintenance_status,
            "current_node": nodes[v.current_node_id].node_code if v.current_node_id in nodes else None,
            "operator_name": users.get(v.operator_id),
            "active_tasks": open_tasks.get(v.id, 0),
            "telemetry_source": v.telemetry_source,
        }
        for v in vehicles
    ]


@router.get("/vehicles/{vehicle_id}")
def get_vehicle_detail(vehicle_id: int, db: Session = Depends(get_db)):
    v = db.query(Vehicle).filter(Vehicle.id == vehicle_id).first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    nodes = {n.id: n.node_code for n in db.query(AisleGraphNode).all()}
    locs = {l.id: l.location_code for l in db.query(Location).all()}
    tasks = db.query(VehicleTask).filter(VehicleTask.vehicle_id == v.id).order_by(VehicleTask.created_at.desc()).all()
    return {
        "id": v.id,
        "vehicle_code": v.vehicle_code,
        "vehicle_type": v.vehicle_type,
        "model_name": v.model_name,
        "capacity_kg": v.capacity_kg,
        "max_lift_level": v.max_lift_level,
        "battery_pct": v.battery_pct,
        "status": v.status,
        "maintenance_status": v.maintenance_status,
        "current_node": nodes.get(v.current_node_id),
        "telemetry_source": v.telemetry_source,
        "tasks": [
            {
                "id": t.id,
                "task_type": t.task_type,
                "source": locs.get(t.source_location_id),
                "destination": locs.get(t.destination_location_id),
                "load_weight_kg": t.load_weight_kg,
                "priority": t.priority,
                "status": t.status,
                "notes": t.notes,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in tasks
        ],
    }


@router.post("/vehicles/tasks", status_code=201)
def create_vehicle_task(
    payload: VehicleTaskCreate,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    v = db.query(Vehicle).filter(Vehicle.id == payload.vehicle_id).first()
    if not v:
        raise HTTPException(status_code=404, detail="Vehicle not found")
    if v.status == "in_maintenance":
        raise HTTPException(status_code=400, detail=f"Vehicle {v.vehicle_code} is in maintenance")
    if payload.load_weight_kg > v.capacity_kg:
        raise HTTPException(
            status_code=400,
            detail=f"Load {payload.load_weight_kg} kg exceeds vehicle {v.vehicle_code} capacity ({v.capacity_kg} kg)",
        )
    if payload.destination_location_id:
        dst = db.query(Location).filter(Location.id == payload.destination_location_id).first()
        if dst and dst.level > v.max_lift_level:
            raise HTTPException(
                status_code=400,
                detail=f"Destination level {dst.level} exceeds {v.vehicle_code} max lift level {v.max_lift_level}",
            )
    dup = (
        db.query(VehicleTask)
        .filter(
            VehicleTask.vehicle_id == v.id,
            VehicleTask.source_location_id == payload.source_location_id,
            VehicleTask.destination_location_id == payload.destination_location_id,
            VehicleTask.status.in_(["planned", "assigned", "in_progress"]),
        )
        .first()
    )
    if dup:
        raise HTTPException(status_code=409, detail="An identical active task is already assigned to this vehicle")

    t = VehicleTask(
        vehicle_id=v.id,
        task_type=payload.task_type,
        source_location_id=payload.source_location_id,
        destination_location_id=payload.destination_location_id,
        product_id=payload.product_id,
        load_weight_kg=payload.load_weight_kg,
        priority=payload.priority,
        status="assigned",
        notes=payload.notes or "Planned operation (no live telemetry)",
    )
    v.status = "assigned"
    db.add(t)
    db.flush()
    record_audit(db, "vehicle_task.create", "vehicle_task", t.id, current.id if current else None, {"vehicle": v.vehicle_code})
    db.commit()
    return {"id": t.id, "vehicle_code": v.vehicle_code, "status": t.status}


@router.patch("/vehicles/tasks/{task_id}")
def update_vehicle_task(
    task_id: int,
    payload: VehicleTaskStatusUpdate,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    t = db.query(VehicleTask).filter(VehicleTask.id == task_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Vehicle task not found")
    if payload.status not in {"planned", "assigned", "in_progress", "completed", "cancelled"}:
        raise HTTPException(status_code=400, detail="Invalid task status")
    t.status = payload.status
    if payload.status == "completed":
        t.completed_at = datetime.now(timezone.utc)
    if payload.status in {"completed", "cancelled"} and t.vehicle_id:
        rem = (
            db.query(VehicleTask)
            .filter(
                VehicleTask.vehicle_id == t.vehicle_id,
                VehicleTask.id != t.id,
                VehicleTask.status.in_(["assigned", "in_progress"]),
            )
            .count()
        )
        if rem == 0:
            v = db.query(Vehicle).filter(Vehicle.id == t.vehicle_id).first()
            if v:
                v.status = "available"
    record_audit(db, "vehicle_task.status", "vehicle_task", t.id, current.id if current else None, {"status": payload.status})
    db.commit()
    return {"id": t.id, "status": t.status}


@router.get("/replenishment")
def list_replenishment(db: Session = Depends(get_db)):
    rows = db.query(ReplenishmentTask).order_by(ReplenishmentTask.id.desc()).all()
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l.location_code for l in db.query(Location).all()}
    vehicles = {v.id: v.vehicle_code for v in db.query(Vehicle).all()}
    return [
        {
            "id": r.id,
            "product_id": r.product_id,
            "sku": prods[r.product_id].sku if r.product_id in prods else "",
            "product_name": prods[r.product_id].name if r.product_id in prods else "",
            "source_location_code": locs.get(r.source_location_id),
            "destination_location_code": locs.get(r.destination_location_id),
            "required_quantity": r.required_quantity,
            "vehicle_code": vehicles.get(r.assigned_vehicle_id),
            "route_distance_m": r.route_distance_m,
            "priority": r.priority,
            "status": r.status,
            "reason": r.reason,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


@router.post("/replenishment/generate")
def run_replenishment_scan(
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    wh = db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    created = generate_replenishment_recommendations(db, wh.id)
    record_audit(db, "replenishment.generate", "replenishment_task", None, current.id if current else None, {"created": len(created)})
    db.commit()
    return {"created": len(created), "tasks": created}


@router.post("/replenishment/{task_id}/complete")
def complete_replenishment(
    task_id: int,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    t = db.query(ReplenishmentTask).filter(ReplenishmentTask.id == task_id).first()
    if not t:
        raise HTTPException(status_code=404, detail="Replenishment task not found")
    if t.status == "completed":
        raise HTTPException(status_code=400, detail="Task already completed")
    if not t.source_location_id or not t.destination_location_id:
        raise HTTPException(status_code=400, detail="Task lacks source reserve stock; receive inbound stock first")

    execute_inventory_movement(
        db,
        product_id=t.product_id,
        quantity=t.required_quantity,
        transaction_type="replenish",
        source_location_id=t.source_location_id,
        destination_location_id=t.destination_location_id,
        reference_id=f"REPL-{t.id}",
        notes=f"Confirmed pick-face replenishment task #{t.id}",
        user_id=current.id if current else None,
        commit=False,
    )
    t.status = "completed"
    t.completed_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": t.id, "status": "completed"}


@router.get("/execution/plans")
def list_plans(db: Session = Depends(get_db)):
    plans = db.query(OptimizationPlan).order_by(OptimizationPlan.id.desc()).all()
    out = []
    for pl in plans:
        items = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id).all()
        done = sum(1 for i in items if i.status == "completed")
        out.append({
            "id": pl.id,
            "optimization_run_id": pl.optimization_run_id,
            "name": pl.name,
            "status": pl.status,
            "comments": pl.comments,
            "total_items": len(items),
            "completed_items": done,
            "approved_at": pl.approved_at.isoformat() if pl.approved_at else None,
            "created_at": pl.created_at.isoformat() if pl.created_at else None,
        })
    return out


@router.post("/execution/plans", status_code=201)
def create_plan(
    payload: CreatePlanRequest,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    run = db.query(OptimizationRun).filter(OptimizationRun.id == payload.optimization_run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Optimization run not found")
    q = db.query(OptimizationRecommendation).filter(
        OptimizationRecommendation.optimization_run_id == run.id,
        OptimizationRecommendation.recommendation_type == "relocate",
    )
    if payload.recommendation_ids:
        q = q.filter(OptimizationRecommendation.id.in_(payload.recommendation_ids))
    recs = q.all()
    if not recs:
        raise HTTPException(status_code=400, detail="No relocation recommendations selected")

    plan = OptimizationPlan(
        optimization_run_id=run.id,
        name=payload.name.strip(),
        status="under_review",
        comments=payload.comments,
    )
    db.add(plan)
    db.flush()

    default_vehicle = db.query(Vehicle).order_by(Vehicle.id).first()
    for rc in recs:
        inv = (
            db.query(Inventory)
            .filter(Inventory.product_id == rc.product_id, Inventory.location_id == rc.current_location_id)
            .first()
        )
        qty = inv.available_quantity if (inv and inv.available_quantity > 0) else 0
        if qty <= 0:
            continue
        item = OptimizationPlanItem(
            plan_id=plan.id,
            recommendation_id=rc.id,
            product_id=rc.product_id,
            source_location_id=rc.current_location_id,
            destination_location_id=rc.recommended_location_id,
            quantity=qty,
            status="pending",
        )
        db.add(item)
        db.flush()
        db.add(
            RelocationTask(
                plan_item_id=item.id,
                product_id=rc.product_id,
                source_location_id=rc.current_location_id,
                destination_location_id=rc.recommended_location_id,
                quantity=qty,
                assigned_vehicle_id=default_vehicle.id if default_vehicle else None,
                status="pending",
                notes=rc.reason[:200],
            )
        )
    record_audit(db, "plan.create", "optimization_plan", plan.id, current.id if current else None, {"items": len(recs)})
    db.commit()
    return {"id": plan.id, "name": plan.name, "status": plan.status}


@router.get("/execution/plans/{plan_id}")
def get_plan_detail(plan_id: int, db: Session = Depends(get_db)):
    pl = db.query(OptimizationPlan).filter(OptimizationPlan.id == plan_id).first()
    if not pl:
        raise HTTPException(status_code=404, detail="Execution plan not found")
    items = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id).all()
    item_ids = [i.id for i in items]
    tasks = {
        t.plan_item_id: t
        for t in db.query(RelocationTask).filter(RelocationTask.plan_item_id.in_(item_ids)).all()
    } if item_ids else {}
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l.location_code for l in db.query(Location).all()}
    vehicles = {v.id: v.vehicle_code for v in db.query(Vehicle).all()}
    return {
        "id": pl.id,
        "name": pl.name,
        "status": pl.status,
        "comments": pl.comments,
        "optimization_run_id": pl.optimization_run_id,
        "approved_at": pl.approved_at.isoformat() if pl.approved_at else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "sku": prods[it.product_id].sku if it.product_id in prods else "",
                "product_name": prods[it.product_id].name if it.product_id in prods else "",
                "source_location_code": locs.get(it.source_location_id),
                "destination_location_code": locs.get(it.destination_location_id),
                "quantity": it.quantity,
                "status": it.status,
                "relocation_task_id": tasks[it.id].id if it.id in tasks else None,
                "relocation_status": tasks[it.id].status if it.id in tasks else None,
                "vehicle_code": vehicles.get(tasks[it.id].assigned_vehicle_id) if it.id in tasks else None,
            }
            for it in items
        ],
    }


@router.post("/execution/plans/{plan_id}/action")
def transition_plan(
    plan_id: int,
    payload: PlanActionRequest,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    pl = db.query(OptimizationPlan).filter(OptimizationPlan.id == plan_id).first()
    if not pl:
        raise HTTPException(status_code=404, detail="Plan not found")
    if payload.action == "approve":
        pl.status = "approved"
        pl.approved_by = current.id if current else None
        pl.approved_at = datetime.now(timezone.utc)
        for it in db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id, OptimizationPlanItem.status == "pending").all():
            it.status = "approved"
    elif payload.action == "schedule":
        pl.status = "scheduled"
        pl.scheduled_for = datetime.now(timezone.utc)
    elif payload.action == "start":
        pl.status = "in_progress"
    elif payload.action == "cancel":
        pl.status = "cancelled"
        for it in db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id, OptimizationPlanItem.status != "completed").all():
            it.status = "cancelled"
    else:
        raise HTTPException(status_code=400, detail="Unknown plan action")
    if payload.comments:
        pl.comments = payload.comments
    record_audit(db, f"plan.{payload.action}", "optimization_plan", pl.id, current.id if current else None, {"status": pl.status})
    db.commit()
    return {"id": pl.id, "status": pl.status}


@router.post("/execution/relocations/{task_id}/confirm")
def confirm_relocation(
    task_id: int,
    payload: RelocationConfirmRequest,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    """Atomic transactional relocation execution updating source, destination, stock & audit logs."""
    task = db.query(RelocationTask).filter(RelocationTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Relocation task not found")
    if task.status == "completed":
        raise HTTPException(status_code=400, detail="Relocation already completed")
    if not (payload.source_confirmed and payload.destination_confirmed):
        raise HTTPException(status_code=400, detail="Both source and destination confirmations are required")

    try:
        execute_inventory_movement(
            db,
            product_id=task.product_id,
            quantity=task.quantity,
            transaction_type="relocate",
            source_location_id=task.source_location_id,
            destination_location_id=task.destination_location_id,
            reference_id=f"RELOC-{task.id}",
            notes=payload.notes or f"Confirmed relocation task #{task.id}",
            user_id=current.id if current else None,
            commit=False,
        )
        task.source_confirmed = True
        task.destination_confirmed = True
        task.status = "completed"
        task.completed_at = datetime.now(timezone.utc)

        if task.plan_item_id:
            item = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.id == task.plan_item_id).first()
            if item:
                item.status = "completed"
                if item.recommendation_id:
                    rec = db.query(OptimizationRecommendation).filter(OptimizationRecommendation.id == item.recommendation_id).first()
                    if rec:
                        rec.status = "executed"
                pl = db.query(OptimizationPlan).filter(OptimizationPlan.id == item.plan_id).first()
                if pl:
                    siblings = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id).all()
                    done = sum(1 for s in siblings if s.status == "completed")
                    pl.status = "completed" if done == len(siblings) else "partially_completed"
        push_notification(
            db,
            title="Relocation Executed",
            message=f"Relocation task #{task.id} moved {task.quantity} units and updated inventory records.",
            notification_type="info",
            user_id=current.id if current else None,
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Relocation rolled back: {exc}")

    return {"id": task.id, "status": "completed"}


@router.post("/execution/relocations/{task_id}/undo")
def undo_relocation(
    task_id: int,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    """Safely reverse a completed relocation in an atomic database transaction."""
    task = db.query(RelocationTask).filter(RelocationTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Relocation task not found")
    if task.status != "completed":
        raise HTTPException(status_code=400, detail="Only completed relocations can be undone")

    try:
        execute_inventory_movement(
            db,
            product_id=task.product_id,
            quantity=task.quantity,
            transaction_type="relocate",
            source_location_id=task.destination_location_id,
            destination_location_id=task.source_location_id,
            reference_id=f"UNDO-RELOC-{task.id}",
            notes=f"Reverted relocation task #{task.id}",
            user_id=current.id if current else None,
            commit=False,
        )
        task.status = "pending"
        task.source_confirmed = False
        task.destination_confirmed = False
        task.completed_at = None
        if task.plan_item_id:
            item = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.id == task.plan_item_id).first()
            if item:
                item.status = "approved"
                pl = db.query(OptimizationPlan).filter(OptimizationPlan.id == item.plan_id).first()
                if pl:
                    siblings = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id).all()
                    done = sum(1 for s in siblings if s.status == "completed")
                    pl.status = "partially_completed" if done > 0 else "approved"
        record_audit(db, "relocation.undo", "relocation_task", task.id, current.id if current else None, {"quantity": task.quantity})
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {"id": task.id, "status": "pending", "reverted": True}


@router.get("/execution/plans/{plan_id}/csv")
def export_plan_csv(plan_id: int, db: Session = Depends(get_db)):
    """Export a clean printable/Excel Move Checklist CSV for warehouse floor staff."""
    pl = db.query(OptimizationPlan).filter(OptimizationPlan.id == plan_id).first()
    if not pl:
        raise HTTPException(status_code=404, detail="Plan not found")
    items = db.query(OptimizationPlanItem).filter(OptimizationPlanItem.plan_id == pl.id).all()
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l.location_code for l in db.query(Location).all()}

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Step", "SKU", "Product", "Pick From Shelf", "Quantity", "Place On Shelf", "Status", "Staff Check"])
    for idx, it in enumerate(items, start=1):
        p = prods.get(it.product_id)
        writer.writerow([
            idx,
            p.sku if p else "",
            p.name if p else "",
            locs.get(it.source_location_id, ""),
            it.quantity,
            locs.get(it.destination_location_id, ""),
            it.status,
            "[ ]" if it.status != "completed" else "[x]",
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="stowrithm-move-sheet-plan-{plan_id}.csv"'},
    )


@router.get("/analytics/summary")
def get_analytics_summary(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first() if warehouse_id else db.query(Warehouse).order_by(Warehouse.id).first()
    zones = db.query(Zone).filter(Zone.warehouse_id == wh.id).order_by(Zone.code).all() if wh else db.query(Zone).order_by(Zone.code).all()
    zone_ids = [z.id for z in zones]
    locs = db.query(Location).filter(Location.zone_id.in_(zone_ids)).all() if zone_ids else []
    loc_ids = {l.id for l in locs}
    inv_rows = [r for r in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all() if r.location_id in loc_ids]
    occ_ids = {r.location_id for r in inv_rows}
    products = db.query(Product).all()
    demand = db.query(DemandMetric).all()
    orders = db.query(Order).all()
    vehicles = db.query(Vehicle).filter(Vehicle.warehouse_id == wh.id).all() if wh else db.query(Vehicle).all()
    repl_tasks = db.query(ReplenishmentTask).all()
    reloc_tasks = db.query(RelocationTask).all()
    runs_q = db.query(OptimizationRun)
    if wh:
        runs_q = runs_q.filter(OptimizationRun.warehouse_id == wh.id)
    runs = runs_q.order_by(OptimizationRun.id.desc()).limit(10).all()

    zone_util = []
    for z in zones:
        z_locs = [l for l in locs if l.zone_id == z.id]
        z_occ = sum(1 for l in z_locs if l.id in occ_ids)
        short_name = z.name.split("—")[-1].strip() if "—" in z.name else z.name
        zone_util.append({
            "zone": z.code,
            "label": f"Zone {z.code}: {short_name}",
            "short_label": f"Zone {z.code}\n{short_name.split()[0]}",
            "name": z.name,
            "total": len(z_locs),
            "occupied": z_occ,
            "available": len(z_locs) - z_occ,
            "utilization_pct": round(z_occ / max(1, len(z_locs)) * 100.0, 1),
            "color": z.color_hex,
        })

    abc_dist = {"A": 0, "B": 0, "C": 0}
    for d in demand:
        abc_dist[d.abc_class] = abc_dist.get(d.abc_class, 0) + 1
    total_skus_abc = max(1, sum(abc_dist.values()))
    abc_labels = {
        "A": "Fast Movers (A)",
        "B": "Steady Movers (B)",
        "C": "Slow Movers (C)",
    }
    abc_tips = {
        "A": "Order frequently — keep closest to packing",
        "B": "Moderate orders — store in mid-warehouse",
        "C": "Rare orders — store in upper or back shelves",
    }

    stock_by_pid: dict[int, int] = {}
    for r in inv_rows:
        stock_by_pid[r.product_id] = stock_by_pid.get(r.product_id, 0) + r.available_quantity

    low_stock = sum(1 for p in products if stock_by_pid.get(p.id, 0) < p.reorder_point)
    overstocked = sum(1 for p in products if stock_by_pid.get(p.id, 0) > p.max_stock)

    return {
        "warehouse": {
            "id": wh.id if wh else None,
            "name": wh.name if wh else "All Facilities",
            "total_locations": len(locs),
            "occupied_locations": len(occ_ids),
            "available_locations": len(locs) - len(occ_ids),
            "reserved_locations": sum(1 for l in locs if l.status == "reserved"),
            "utilization_pct": round(len(occ_ids) / max(1, len(locs)) * 100.0, 1),
            "zone_utilization": zone_util,
        },
        "picking": {
            "total_orders": len(orders),
            "completed_orders": sum(1 for o in orders if o.status == "completed"),
            "pending_orders": sum(1 for o in orders if o.status in {"pending", "picking"}),
            "total_order_lines": sum(d.order_line_frequency for d in demand),
            "avg_distance_m": round(sum(l.distance_to_pick_m for l in locs if l.id in occ_ids) / max(1, len(occ_ids)), 1),
        },
        "inventory": {
            "total_skus": len(products),
            "low_stock_skus": low_stock,
            "overstocked_skus": overstocked,
            "abc_distribution": [
                {
                    "class": k,
                    "label": abc_labels[k],
                    "tip": abc_tips[k],
                    "count": v,
                    "pct": round(v / total_skus_abc * 100.0, 1),
                }
                for k, v in abc_dist.items()
            ],
            "total_units_on_hand": sum(r.quantity_on_hand for r in inv_rows),
        },
        "operations": {
            "vehicles_total": len(vehicles),
            "vehicles_available": sum(1 for v in vehicles if v.status == "available"),
            "replenishment_open": sum(1 for r in repl_tasks if r.status != "completed"),
            "relocations_pending": sum(1 for r in reloc_tasks if r.status != "completed"),
            "relocations_completed": sum(1 for r in reloc_tasks if r.status == "completed"),
        },
        "optimization_history": [
            {
                "id": r.id,
                "name": r.name,
                "strategy": r.strategy,
                "distance_before_m": r.total_distance_before_m,
                "distance_after_m": r.total_distance_after_m,
                "saved_m": round(max(0.0, r.total_distance_before_m - r.total_distance_after_m), 1),
                "reduction_pct": r.expected_reduction_pct,
                "relocations": r.relocations_recommended,
            }
            for r in reversed(runs)
        ],
        "measurement_note": "Stock counts and orders come directly from your warehouse records; walking savings are estimated before moving items.",
    }
