from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import (
    DemandMetric,
    Inventory,
    Location,
    OptimizationRecommendation,
    OptimizationRun,
    Product,
    ProductAffinity,
    User,
    Warehouse,
)
from app.security import get_optional_user, require_roles
from app.services.advanced_intelligence import (
    benchmark_forecast_models,
    compute_slotting_drift,
    simulate_demand_surge,
)
from app.services.audit import push_notification, record_audit
from app.services.demand import compute_demand_analytics
from app.services.optimizer import DEFAULT_WEIGHTS, run_slot_optimization

router = APIRouter(tags=["intelligence"])


class DemandRecomputeRequest(BaseModel):
    days_window: int = Field(default=90, ge=7, le=365)
    abc_a_threshold: float = Field(default=0.70, gt=0.1, lt=0.95)
    abc_b_threshold: float = Field(default=0.90, gt=0.3, lt=0.99)


class OptimizationRequest(BaseModel):
    warehouse_id: int | None = None
    name: str | None = None
    strategy: str = "balanced"
    custom_weights: dict[str, float] | None = None
    zone_codes: list[str] | None = None
    categories: list[str] | None = None
    skus: list[str] | None = None
    relocation_budget: int = Field(default=20, ge=0, le=200)
    persist: bool = True


@router.get("/demand/metrics")
def get_demand_metrics(
    abc_class: str | None = None,
    xyz_class: str | None = None,
    velocity: str | None = None,
    db: Session = Depends(get_db),
):
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l for l in db.query(Location).all()}
    primary_loc_by_pid: dict[int, str] = {}
    best_qty: dict[int, int] = {}
    for inv in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all():
        if inv.quantity_on_hand >= best_qty.get(inv.product_id, -1) and inv.location_id in locs:
            primary_loc_by_pid[inv.product_id] = locs[inv.location_id].location_code
            best_qty[inv.product_id] = inv.quantity_on_hand
    rows = db.query(DemandMetric).order_by(DemandMetric.order_frequency.desc(), DemandMetric.demand_value.desc()).all()
    consistency_map = {"X": "Steady", "Y": "Changing", "Z": "Unpredictable"}
    speed_map = {"A": "Fast Mover", "B": "Steady Mover", "C": "Slow Mover"}
    out = []
    for d in rows:
        p = prods.get(d.product_id)
        if not p:
            continue
        if abc_class and d.abc_class != abc_class:
            continue
        if xyz_class and d.xyz_class != xyz_class:
            continue
        if velocity and d.velocity_label != velocity:
            continue
        out.append({
            "id": d.id,
            "product_id": p.id,
            "sku": p.sku,
            "name": p.name,
            "short_name": p.name if len(p.name) <= 18 else p.name[:16].strip() + "…",
            "category": p.category,
            "current_location_code": primary_loc_by_pid.get(p.id, "—"),
            "order_frequency": d.order_frequency,
            "order_line_frequency": d.order_line_frequency,
            "unit_demand": d.unit_demand,
            "average_daily_demand": d.average_daily_demand,
            "average_weekly_demand": d.average_weekly_demand,
            "average_monthly_demand": d.average_monthly_demand,
            "variability": d.variability,
            "consistency_label": consistency_map.get(d.xyz_class, "Unpredictable"),
            "speed_label": speed_map.get(d.abc_class, "Slow Mover"),
            "trend_slope": d.trend_slope,
            "demand_value": d.demand_value,
            "abc_class": d.abc_class,
            "xyz_class": d.xyz_class,
            "velocity_label": d.velocity_label,
            "forecast_next_30d": d.forecast_next_30d,
            "forecast_method": d.forecast_method,
            "forecast_mape": d.forecast_mape,
        })

    # Matrix counts for ABC-XYZ
    matrix: dict[str, int] = {}
    for d in rows:
        k = f"{d.abc_class}{d.xyz_class}"
        matrix[k] = matrix.get(k, 0) + 1

    return {"items": out, "matrix": matrix, "total": len(out)}


@router.post("/demand/recompute")
def recompute_demand(
    payload: DemandRecomputeRequest,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager", "analyst")),
):
    res = compute_demand_analytics(
        db,
        days_window=payload.days_window,
        abc_a_threshold=payload.abc_a_threshold,
        abc_b_threshold=payload.abc_b_threshold,
    )
    record_audit(db, "demand.recompute", "demand_metric", None, current.id, res)
    db.commit()
    return res


@router.get("/demand/affinity")
def get_product_affinity(
    min_lift: float = Query(default=1.0, ge=0.0),
    db: Session = Depends(get_db),
):
    prods = {p.id: p for p in db.query(Product).all()}
    rows = (
        db.query(ProductAffinity)
        .filter(ProductAffinity.lift >= min_lift)
        .order_by(ProductAffinity.lift.desc(), ProductAffinity.co_occurrence_count.desc())
        .all()
    )
    return [
        {
            "id": a.id,
            "product_a_id": a.product_a_id,
            "product_a_sku": prods[a.product_a_id].sku if a.product_a_id in prods else "",
            "product_a_name": prods[a.product_a_id].name if a.product_a_id in prods else "",
            "product_b_id": a.product_b_id,
            "product_b_sku": prods[a.product_b_id].sku if a.product_b_id in prods else "",
            "product_b_name": prods[a.product_b_id].name if a.product_b_id in prods else "",
            "co_occurrence_count": a.co_occurrence_count,
            "support": a.support,
            "confidence": a.confidence,
            "lift": a.lift,
            "current_distance_m": a.current_distance_m,
        }
        for a in rows
    ]


class SurgeRequest(BaseModel):
    warehouse_id: int | None = None
    multipliers: dict[str, float] = Field(default_factory=dict)
    relocation_budget: int = Field(default=18, ge=0, le=100)


@router.get("/demand/drift")
def get_slotting_drift(warehouse_id: int | None = None, recent_days: int = Query(default=21, ge=7, le=45), db: Session = Depends(get_db)):
    return {"items": compute_slotting_drift(db, warehouse_id=warehouse_id, recent_days=recent_days), "recent_days": recent_days}


@router.get("/demand/forecast-benchmark")
def get_forecast_benchmark(top_n: int = Query(default=8, ge=3, le=20), db: Session = Depends(get_db)):
    return benchmark_forecast_models(db, top_n=top_n)


@router.post("/optimization/surge-simulate")
def run_surge_simulation(payload: SurgeRequest, db: Session = Depends(get_db)):
    wh = db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id).first() if payload.warehouse_id else db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    return simulate_demand_surge(db, warehouse_id=wh.id, multipliers=payload.multipliers, relocation_budget=payload.relocation_budget)


@router.get("/optimization/weights")
def get_strategy_weights():
    return DEFAULT_WEIGHTS


@router.post("/optimization/run")
def execute_optimization(
    payload: OptimizationRequest,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_optional_user),
):
    wh = db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id).first() if payload.warehouse_id else db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")

    result = run_slot_optimization(
        db,
        warehouse_id=wh.id,
        strategy=payload.strategy,
        custom_weights=payload.custom_weights,
        zone_codes=payload.zone_codes,
        categories=payload.categories,
        skus=payload.skus,
        relocation_budget=payload.relocation_budget,
        run_name=payload.name,
        created_by=current.id if current else None,
        persist=payload.persist,
    )
    if payload.persist and result["id"]:
        record_audit(
            db,
            "optimization.run",
            "optimization_run",
            result["id"],
            current.id if current else None,
            {
                "strategy": payload.strategy,
                "relocations": result["relocations_recommended"],
                "reduction_pct": result["expected_reduction_pct"],
            },
        )
        push_notification(
            db,
            title="Optimization Run Completed",
            message=f"{result['name']}: {result['relocations_recommended']} relocations, {result['expected_reduction_pct']:+.1f}% est. travel change.",
            notification_type="optimization",
            user_id=current.id if current else None,
        )
        db.commit()
    return result


@router.post("/optimization/compare")
def compare_strategies(warehouse_id: int | None = None, relocation_budget: int = 18, db: Session = Depends(get_db)):
    """What-if scenario comparison without mutating live warehouse records."""
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first() if warehouse_id else db.query(Warehouse).order_by(Warehouse.id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found")
    scenarios = []
    for strat in ["balanced", "demand_priority", "distance_priority", "minimal_disruption"]:
        res = run_slot_optimization(
            db,
            warehouse_id=wh.id,
            strategy=strat,
            relocation_budget=relocation_budget,
            persist=False,
        )
        scenarios.append({
            "strategy": strat,
            "label": strat.replace("_", " ").title(),
            "relocations_recommended": res["relocations_recommended"],
            "unassigned_count": res["unassigned_count"],
            "total_distance_before_m": res["total_distance_before_m"],
            "total_distance_after_m": res["total_distance_after_m"],
            "expected_reduction_pct": res["expected_reduction_pct"],
            "estimated_pick_time_after_min": res["estimated_pick_time_after_min"],
            "constraints_prevented": res["constraints_prevented"],
        })
    return {"warehouse_id": wh.id, "scenarios": scenarios, "note": "Calculated scenario estimates; no warehouse records altered."}


@router.get("/optimization/runs")
def list_optimization_runs(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    q = db.query(OptimizationRun)
    if warehouse_id:
        q = q.filter(OptimizationRun.warehouse_id == warehouse_id)
    runs = q.order_by(OptimizationRun.id.desc()).all()
    return [
        {
            "id": r.id,
            "name": r.name,
            "strategy": r.strategy,
            "solver_name": r.solver_name,
            "status": r.status,
            "products_evaluated": r.products_evaluated,
            "locations_evaluated": r.locations_evaluated,
            "relocations_recommended": r.relocations_recommended,
            "unassigned_count": r.unassigned_count,
            "constraints_prevented": r.constraints_prevented,
            "total_distance_before_m": r.total_distance_before_m,
            "total_distance_after_m": r.total_distance_after_m,
            "expected_reduction_pct": r.expected_reduction_pct,
            "estimated_pick_time_before_min": r.estimated_pick_time_before_min,
            "estimated_pick_time_after_min": r.estimated_pick_time_after_min,
            "capacity_utilization_before": r.capacity_utilization_before,
            "capacity_utilization_after": r.capacity_utilization_after,
            "summary_notes": r.summary_notes,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "completed_at": r.completed_at.isoformat() if r.completed_at else None,
        }
        for r in runs
    ]


@router.get("/optimization/runs/{run_id}")
def get_optimization_run_detail(run_id: int, db: Session = Depends(get_db)):
    run = db.query(OptimizationRun).filter(OptimizationRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Optimization run not found")
    recs = (
        db.query(OptimizationRecommendation)
        .filter(OptimizationRecommendation.optimization_run_id == run.id)
        .order_by(OptimizationRecommendation.estimated_distance_change_m.asc())
        .all()
    )
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l for l in db.query(Location).all()}
    inv_qty: dict[tuple[int, int], int] = {
        (i.product_id, i.location_id): i.available_quantity for i in db.query(Inventory).all()
    }
    return {
        "id": run.id,
        "name": run.name,
        "strategy": run.strategy,
        "solver_name": run.solver_name,
        "objective_configuration": run.objective_configuration,
        "status": run.status,
        "products_evaluated": run.products_evaluated,
        "locations_evaluated": run.locations_evaluated,
        "relocations_recommended": run.relocations_recommended,
        "unassigned_count": run.unassigned_count,
        "constraints_prevented": run.constraints_prevented,
        "total_distance_before_m": run.total_distance_before_m,
        "total_distance_after_m": run.total_distance_after_m,
        "expected_reduction_pct": run.expected_reduction_pct,
        "estimated_pick_time_before_min": run.estimated_pick_time_before_min,
        "estimated_pick_time_after_min": run.estimated_pick_time_after_min,
        "capacity_utilization_before": run.capacity_utilization_before,
        "capacity_utilization_after": run.capacity_utilization_after,
        "summary_notes": run.summary_notes,
        "completed_at": run.completed_at.isoformat() if run.completed_at else None,
        "recommendations": [
            {
                "id": rc.id,
                "product_id": rc.product_id,
                "sku": prods[rc.product_id].sku if rc.product_id in prods else "",
                "product_name": prods[rc.product_id].name if rc.product_id in prods else "",
                "available_stock": inv_qty.get((rc.product_id, rc.current_location_id), 0) if rc.current_location_id else 0,
                "current_location_id": rc.current_location_id,
                "current_location_code": locs[rc.current_location_id].location_code if rc.current_location_id in locs else None,
                "recommended_location_id": rc.recommended_location_id,
                "recommended_location_code": locs[rc.recommended_location_id].location_code if rc.recommended_location_id in locs else None,
                "demand_class": rc.demand_class,
                "picking_frequency_weekly": rc.picking_frequency_weekly,
                "current_distance_m": rc.current_distance_m,
                "recommended_distance_m": rc.recommended_distance_m,
                "current_score": rc.current_score,
                "placement_score": rc.placement_score,
                "score_breakdown": rc.score_breakdown,
                "competing_candidates": rc.competing_candidates,
                "rejected_constraints": rc.rejected_constraints,
                "estimated_distance_change_m": rc.estimated_distance_change_m,
                "recommendation_type": rc.recommendation_type,
                "priority": rc.priority,
                "reason": rc.reason,
                "status": rc.status,
            }
            for rc in recs
        ],
    }
