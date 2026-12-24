"""Constraint-aware warehouse slot optimization engine using OR-Tools CP-SAT."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from ortools.sat.python import cp_model
from sqlalchemy.orm import Session
from app.models import (
    DemandMetric,
    Inventory,
    Location,
    OptimizationRecommendation,
    OptimizationRun,
    Product,
    ProductAffinity,
    ProductCompatibilityRule,
    Zone,
)

DEFAULT_WEIGHTS: dict[str, dict[str, float]] = {
    "balanced": {
        "demand": 0.30,
        "pick_proximity": 0.25,
        "dispatch_proximity": 0.14,
        "availability": 0.12,
        "capacity": 0.08,
        "accessibility": 0.06,
        "congestion": 0.05,
        "relocation_penalty": 0.08,
    },
    "demand_priority": {
        "demand": 0.42,
        "pick_proximity": 0.24,
        "dispatch_proximity": 0.10,
        "availability": 0.10,
        "capacity": 0.05,
        "accessibility": 0.05,
        "congestion": 0.04,
        "relocation_penalty": 0.06,
    },
    "distance_priority": {
        "demand": 0.22,
        "pick_proximity": 0.36,
        "dispatch_proximity": 0.20,
        "availability": 0.08,
        "capacity": 0.05,
        "accessibility": 0.05,
        "congestion": 0.04,
        "relocation_penalty": 0.05,
    },
    "minimal_disruption": {
        "demand": 0.26,
        "pick_proximity": 0.22,
        "dispatch_proximity": 0.10,
        "availability": 0.12,
        "capacity": 0.08,
        "accessibility": 0.06,
        "congestion": 0.04,
        "relocation_penalty": 0.22,
    },
}


@dataclass
class ConstraintCheckResult:
    feasible: bool
    violations: list[str] = field(default_factory=list)


def check_hard_constraints(
    product: Product,
    quantity: int,
    location: Location,
    zone: Zone | None,
    rules: list[ProductCompatibilityRule],
    allow_current_location: bool = False,
) -> ConstraintCheckResult:
    violations: list[str] = []

    if location.status in {"restricted", "maintenance"}:
        violations.append(f"Location status is '{location.status}'")

    if location.status == "reserved" and not allow_current_location:
        violations.append("Location is reserved")

    # Physical weight & volume limits
    total_weight = float(product.weight) * max(1, quantity)
    total_volume = float(product.volume) * max(1, quantity)
    if total_weight > float(location.weight_capacity) + 1e-6:
        violations.append(
            f"Weight {total_weight:.1f} kg exceeds limit {location.weight_capacity:.1f} kg"
        )
    if total_volume > float(location.volume_capacity) + 1e-6:
        violations.append(
            f"Volume {total_volume:.2f} m3 exceeds capacity {location.volume_capacity:.2f} m3"
        )

    # Temperature range compatibility: location temperature must lie within product safe range
    if location.temperature_min < product.temperature_min - 0.5 or location.temperature_max > product.temperature_max + 0.5:
        violations.append(
            f"Temperature {location.temperature_min:.0f}-{location.temperature_max:.0f}C incompatible with required {product.temperature_min:.0f}-{product.temperature_max:.0f}C"
        )

    # Cold chain requirement: cold products must go to cold zones (max <= 10C)
    if product.storage_requirements == "cold" and location.temperature_max > 10.0:
        violations.append("Cold-storage product requires refrigerated location")

    # Hazardous materials segregation
    if product.hazard_class or product.storage_requirements == "hazmat":
        if not location.hazmat_allowed:
            violations.append("Hazardous material not permitted in this location")
    elif location.hazmat_allowed and product.food_grade:
        violations.append("Food-grade item must be segregated from hazmat bays")

    # Fragile handling constraints (prefer ground/low level, enforce fragile_allowed)
    if product.fragile:
        if not location.fragile_allowed:
            violations.append("Fragile goods restricted in this location")
        if location.level > 2:
            violations.append(f"Fragile goods restricted above level 2 (target level {location.level})")

    # Heavy goods ground/low rack safety
    if product.handling_requirements == "heavy" and location.level > 2:
        violations.append("Heavy goods restricted above level 2")

    # Explicit per-product compatibility rules
    for rule in rules:
        if rule.restriction_type != "hard":
            continue
        if rule.rule_type == "max_level":
            try:
                max_lvl = int(rule.rule_value)
                if location.level > max_lvl:
                    violations.append(f"Product rule limits placement to level <= {max_lvl}")
            except ValueError:
                pass
        elif rule.rule_type == "zone_restrict" and zone and zone.code != rule.rule_value:
            violations.append(f"Product restricted to zone {rule.rule_value}")
        elif rule.rule_type == "hazmat" and rule.rule_value == "required" and not location.hazmat_allowed:
            violations.append("Product rule requires hazmat-certified location")

    return ConstraintCheckResult(feasible=len(violations) == 0, violations=violations)


def score_candidate(
    product: Product,
    demand: DemandMetric | None,
    quantity: int,
    location: Location,
    max_pick_dist: float,
    max_dispatch_dist: float,
    max_order_freq: float,
    weights: dict[str, float],
    is_current: bool = False,
) -> tuple[float, dict[str, float]]:
    """Compute transparent normalized 0-100 placement score and factor breakdown."""
    order_freq = float(demand.order_frequency) if demand else 0.0
    freq_norm = min(1.0, order_freq / max(1.0, max_order_freq))
    pick_prox = 1.0 - min(1.0, float(location.distance_to_pick_m) / max(1.0, max_pick_dist))
    disp_prox = 1.0 - min(1.0, float(location.distance_to_dispatch_m) / max(1.0, max_dispatch_dist))

    # Demand suitability rewards placing frequent items in prime low-distance pick faces
    if freq_norm >= 0.45:
        demand_suit = 0.65 * pick_prox + 0.35 * (1.0 if location.is_pick_face else 0.35)
    elif freq_norm >= 0.15:
        demand_suit = 0.7 * (1.0 - abs(pick_prox - 0.55)) + 0.3 * disp_prox
    else:
        # Slow movers belong in deeper/higher reserve slots so prime slots stay open
        demand_suit = 0.65 * (1.0 - pick_prox) + 0.35 * (0.85 if not location.is_pick_face else 0.35)

    # Availability & capacity fit
    avail_score = 1.0 if (is_current or location.status == "available") else 0.65
    used_vol = float(product.volume) * max(1, quantity)
    fill_ratio = used_vol / max(0.01, float(location.volume_capacity))
    # Ideal fill ratio between 0.25 and 0.85
    if 0.20 <= fill_ratio <= 0.88:
        cap_score = 1.0 - abs(fill_ratio - 0.58) * 0.4
    elif fill_ratio < 0.20:
        cap_score = 0.60 + fill_ratio
    else:
        cap_score = max(0.25, 1.0 - (fill_ratio - 0.88) * 3.0)

    # Accessibility score matches picking frequency to manual/forklift reach
    if freq_norm >= 0.45:
        acc_score = 1.0 if (location.level == 1 and "manual" in location.accessibility) else (0.72 if location.level == 2 else 0.32)
    else:
        acc_score = 0.85 if location.level >= 2 else 0.75

    cong_score = max(0.0, 1.0 - float(location.congestion_index or 0.1))

    w_sum = (
        weights.get("demand", 0.30)
        + weights.get("pick_proximity", 0.25)
        + weights.get("dispatch_proximity", 0.14)
        + weights.get("availability", 0.12)
        + weights.get("capacity", 0.08)
        + weights.get("accessibility", 0.06)
        + weights.get("congestion", 0.05)
    ) or 1.0

    raw = (
        weights.get("demand", 0.30) * demand_suit
        + weights.get("pick_proximity", 0.25) * pick_prox
        + weights.get("dispatch_proximity", 0.14) * disp_prox
        + weights.get("availability", 0.12) * avail_score
        + weights.get("capacity", 0.08) * cap_score
        + weights.get("accessibility", 0.06) * acc_score
        + weights.get("congestion", 0.05) * cong_score
    ) / w_sum

    score = round(raw * 100.0, 1)
    breakdown = {
        "demand_suitability": round(demand_suit * 100.0, 1),
        "picking_proximity": round(pick_prox * 100.0, 1),
        "dispatch_proximity": round(disp_prox * 100.0, 1),
        "availability": round(avail_score * 100.0, 1),
        "capacity_fit": round(cap_score * 100.0, 1),
        "accessibility": round(acc_score * 100.0, 1),
        "congestion_relief": round(cong_score * 100.0, 1),
    }
    return score, breakdown


def run_slot_optimization(
    db: Session,
    warehouse_id: int,
    strategy: str = "balanced",
    custom_weights: dict[str, float] | None = None,
    zone_codes: list[str] | None = None,
    categories: list[str] | None = None,
    skus: list[str] | None = None,
    relocation_budget: int = 25,
    run_name: str | None = None,
    created_by: int | None = None,
    persist: bool = True,
) -> dict[str, Any]:
    """Run global constraint-aware slot assignment using OR-Tools CP-SAT."""
    weights = dict(DEFAULT_WEIGHTS.get(strategy, DEFAULT_WEIGHTS["balanced"]))
    if custom_weights:
        for k, v in custom_weights.items():
            if k in weights and v is not None:
                weights[k] = max(0.0, float(v))

    zones = db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()
    zone_by_id = {z.id: z for z in zones}
    zone_ids_filter = {z.id for z in zones if not zone_codes or z.code in zone_codes}

    all_locations = (
        db.query(Location)
        .filter(Location.zone_id.in_(list(zone_by_id.keys())))
        .all()
    )
    if not all_locations:
        raise ValueError("No storage locations configured for this warehouse")

    products_q = db.query(Product)
    if categories:
        products_q = products_q.filter(Product.category.in_(categories))
    if skus:
        products_q = products_q.filter(Product.sku.in_(skus))
    products = products_q.order_by(Product.sku).all()

    # Load inventory records strictly belonging to this warehouse's locations
    wh_loc_ids = {l.id for l in all_locations}
    inv_records = db.query(Inventory).filter(Inventory.location_id.in_(list(wh_loc_ids))).all()
    product_primary_inv: dict[int, Inventory] = {}
    location_occupied_by: dict[int, set[int]] = {l.id: set() for l in all_locations}
    for inv in inv_records:
        if inv.quantity_on_hand > 0:
            location_occupied_by.setdefault(inv.location_id, set()).add(inv.product_id)
        prev = product_primary_inv.get(inv.product_id)
        if prev is None or inv.quantity_on_hand > prev.quantity_on_hand:
            product_primary_inv[inv.product_id] = inv

    # When evaluating a whole warehouse without explicit SKU filter, focus on SKUs stocked in this facility
    if not skus:
        stocked_in_wh = {pid for pid, inv in product_primary_inv.items() if inv.quantity_on_hand > 0}
        if stocked_in_wh:
            products = [p for p in products if p.id in stocked_in_wh]

    # Latest demand metric per product
    demand_rows = db.query(DemandMetric).all()
    demand_by_pid = {d.product_id: d for d in demand_rows}

    # Compatibility rules
    rules_by_pid: dict[int, list[ProductCompatibilityRule]] = {}
    for r in db.query(ProductCompatibilityRule).all():
        rules_by_pid.setdefault(r.product_id, []).append(r)

    # Co-picking affinity lookup (used to display context in reasons)
    affinity_rows = db.query(ProductAffinity).order_by(ProductAffinity.lift.desc()).all()
    affinity_partners: dict[int, list[int]] = {}
    for af in affinity_rows[:30]:
        affinity_partners.setdefault(af.product_a_id, []).append(af.product_b_id)
        affinity_partners.setdefault(af.product_b_id, []).append(af.product_a_id)

    loc_by_id = {l.id: l for l in all_locations}
    max_pick_dist = max((float(l.distance_to_pick_m) for l in all_locations), default=1.0) or 1.0
    max_dispatch_dist = max((float(l.distance_to_dispatch_m) for l in all_locations), default=1.0) or 1.0
    max_order_freq = max((float(d.order_frequency) for d in demand_rows), default=1.0) or 1.0

    # Candidate pool: available locations OR currently occupied by an evaluated product (allowing swaps)
    evaluated_pids = {p.id for p in products}
    candidate_locations: list[Location] = []
    for loc in all_locations:
        if loc.zone_id not in zone_ids_filter:
            continue
        occupants = location_occupied_by.get(loc.id, set())
        if loc.status in {"restricted", "maintenance", "reserved"}:
            # Keep if occupied by one of our products so we know its current state
            if occupants & evaluated_pids:
                candidate_locations.append(loc)
            continue
        if len(occupants) == 0 or (occupants & evaluated_pids):
            candidate_locations.append(loc)

    # Precompute feasible (p_idx, l_idx) pairs and scores
    feasible_map: dict[int, list[tuple[int, float, dict[str, float]]]] = {}
    rejected_summary: dict[int, list[dict[str, Any]]] = {}
    constraints_prevented = 0

    for p_idx, p in enumerate(products):
        inv = product_primary_inv.get(p.id)
        qty = max(1, int(inv.quantity_on_hand) if inv else int(p.min_stock))
        curr_loc_id = inv.location_id if inv else None
        demand = demand_by_pid.get(p.id)
        rules = rules_by_pid.get(p.id, [])

        feas_list: list[tuple[int, float, dict[str, float]]] = []
        rej_list: list[dict[str, Any]] = []
        for l_idx, loc in enumerate(candidate_locations):
            is_curr = loc.id == curr_loc_id
            chk = check_hard_constraints(
                p, qty, loc, zone_by_id.get(loc.zone_id), rules, allow_current_location=is_curr
            )
            if not chk.feasible:
                constraints_prevented += 1
                if len(rej_list) < 5:
                    rej_list.append({
                        "location_code": loc.location_code,
                        "distance_to_pick_m": loc.distance_to_pick_m,
                        "reasons": chk.violations,
                    })
                continue
            sc, brk = score_candidate(
                p, demand, qty, loc, max_pick_dist, max_dispatch_dist, max_order_freq, weights, is_current=is_curr
            )
            feas_list.append((l_idx, sc, brk))

        feasible_map[p_idx] = feas_list
        rejected_summary[p_idx] = rej_list

    # Build OR-Tools CP-SAT model
    model = cp_model.CpModel()
    x_vars: dict[tuple[int, int], cp_model.IntVar] = {}
    objective_terms = []
    relocation_vars = []

    reloc_pen_weight = weights.get("relocation_penalty", 0.08)

    for p_idx, p in enumerate(products):
        inv = product_primary_inv.get(p.id)
        curr_loc_id = inv.location_id if inv else None
        demand = demand_by_pid.get(p.id)
        freq = float(demand.order_frequency) if demand else 0.5
        weekly_freq = round(freq / 12.85, 2)
        p_vars = []
        for l_idx, sc, _brk in feasible_map[p_idx]:
            loc = candidate_locations[l_idx]
            var = model.NewBoolVar(f"x_{p_idx}_{l_idx}")
            x_vars[(p_idx, l_idx)] = var
            p_vars.append(var)

            # Scale score + demand-weighted travel benefit into integer CP-SAT coefficient
            dist_term = (max_pick_dist - float(loc.distance_to_pick_m)) * max(0.4, freq) * 1.6
            is_move = 0 if loc.id == curr_loc_id else 1
            reloc_cost = int(round(reloc_pen_weight * 260.0)) if is_move else 0
            # Strongly reward assigning every product to a feasible slot
            coeff = 5000 + int(round(sc * 18.0 + dist_term * 8.0)) - reloc_cost
            objective_terms.append(coeff * var)
            if is_move:
                relocation_vars.append(var)

        if p_vars:
            model.Add(sum(p_vars) <= 1)

    # One product per storage bin (capacity exclusivity for clean pick-face slotting)
    for l_idx in range(len(candidate_locations)):
        col_vars = [x_vars[(p_idx, l_idx)] for p_idx in range(len(products)) if (p_idx, l_idx) in x_vars]
        if col_vars:
            model.Add(sum(col_vars) <= 1)

    # Enforce relocation budget if specified
    if relocation_budget is not None and relocation_budget >= 0 and relocation_vars:
        model.Add(sum(relocation_vars) <= int(relocation_budget))

    model.Maximize(sum(objective_terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 5.0
    solver.parameters.random_seed = 42  # reproducible optimization
    status = solver.Solve(model)

    solver_feasible = status in {cp_model.OPTIMAL, cp_model.FEASIBLE}

    total_dist_before = 0.0
    total_dist_after = 0.0
    relocations = 0
    unassigned = 0
    rec_payloads: list[dict[str, Any]] = []

    for p_idx, p in enumerate(products):
        inv = product_primary_inv.get(p.id)
        qty = max(1, int(inv.quantity_on_hand) if inv else int(p.min_stock))
        curr_loc = loc_by_id.get(inv.location_id) if inv else None
        demand = demand_by_pid.get(p.id)
        order_freq = float(demand.order_frequency) if demand else 0.0
        weekly_freq = round(order_freq / 12.85, 2) if order_freq > 0 else 0.0
        abc = demand.abc_class if demand else "C"

        curr_dist = float(curr_loc.distance_to_pick_m) if curr_loc else 0.0
        if curr_loc:
            curr_score, _ = score_candidate(
                p, demand, qty, curr_loc, max_pick_dist, max_dispatch_dist, max_order_freq, weights, is_current=True
            )
        else:
            curr_score = 0.0

        chosen_l_idx = None
        if solver_feasible:
            for l_idx, _sc, _brk in feasible_map[p_idx]:
                if solver.Value(x_vars[(p_idx, l_idx)]) == 1:
                    chosen_l_idx = l_idx
                    break

        total_dist_before += curr_dist * max(1.0, weekly_freq)

        if chosen_l_idx is None:
            unassigned += 1
            total_dist_after += curr_dist * max(1.0, weekly_freq)
            rej = rejected_summary[p_idx]
            reason_txt = (
                "No feasible available slot matched hard constraints: "
                + (rej[0]["reasons"][0] if rej else "all candidate locations occupied or outside scope")
            )
            rec_payloads.append({
                "product_id": p.id,
                "sku": p.sku,
                "product_name": p.name,
                "current_location_id": curr_loc.id if curr_loc else None,
                "current_location_code": curr_loc.location_code if curr_loc else None,
                "recommended_location_id": None,
                "recommended_location_code": None,
                "demand_class": abc,
                "picking_frequency_weekly": weekly_freq,
                "current_distance_m": round(curr_dist, 2),
                "recommended_distance_m": round(curr_dist, 2),
                "current_score": curr_score,
                "placement_score": 0.0,
                "score_breakdown": {},
                "competing_candidates": [],
                "rejected_constraints": rej,
                "estimated_distance_change_m": 0.0,
                "recommendation_type": "unassigned",
                "priority": "high",
                "reason": reason_txt,
                "status": "proposed",
                "quantity": qty,
            })
            continue

        rec_loc = candidate_locations[chosen_l_idx]
        rec_score, rec_breakdown = next((sc, brk) for li, sc, brk in feasible_map[p_idx] if li == chosen_l_idx)
        rec_dist = float(rec_loc.distance_to_pick_m)
        total_dist_after += rec_dist * max(1.0, weekly_freq)
        dist_delta = round(rec_dist - curr_dist, 2)

        # Build competing candidates list for explainability
        sorted_cands = sorted(feasible_map[p_idx], key=lambda item: item[1], reverse=True)
        competing = [
            {
                "location_code": candidate_locations[li].location_code,
                "distance_to_pick_m": candidate_locations[li].distance_to_pick_m,
                "score": sc,
                "level": candidate_locations[li].level,
                "is_selected": li == chosen_l_idx,
            }
            for li, sc, _ in sorted_cands[:4]
        ]

        is_move = curr_loc is None or rec_loc.id != curr_loc.id
        if is_move:
            relocations += 1
            rec_type = "relocate"
            priority = "high" if (abc == "A" or dist_delta <= -8.0) else ("medium" if dist_delta <= -3.0 else "low")
            reason_parts = []
            if abc == "A":
                reason_parts.append(f"High picking frequency ({weekly_freq:.1f} lines/wk, Class A)")
            elif abc == "C":
                reason_parts.append("Low-velocity item freeing prime pick-face slot")
            else:
                reason_parts.append(f"Moderate demand velocity ({weekly_freq:.1f} lines/wk, Class B)")
            if dist_delta < -0.5:
                reason_parts.append(f"Reduces graph travel by {abs(dist_delta):.1f} m per pick")
            elif dist_delta > 0.5:
                reason_parts.append("Releases closer slot for higher-frequency SKU")
            if rec_loc.level == 1 and rec_loc.is_pick_face:
                reason_parts.append("Ground-level ergonomic pick-face access")
            if p.storage_requirements == "cold":
                reason_parts.append("Verified refrigerated storage compatibility")
            if p.hazard_class:
                reason_parts.append("Compliant hazmat-segregated bay")
            reason_txt = "; ".join(reason_parts) + "."
        else:
            rec_type = "retain"
            priority = "low"
            reason_txt = f"Current slot {rec_loc.location_code} remains optimal (score {rec_score:.1f}/100, {rec_dist:.1f} m to pick)."

        rec_payloads.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "current_location_id": curr_loc.id if curr_loc else None,
            "current_location_code": curr_loc.location_code if curr_loc else None,
            "recommended_location_id": rec_loc.id,
            "recommended_location_code": rec_loc.location_code,
            "demand_class": abc,
            "picking_frequency_weekly": weekly_freq,
            "current_distance_m": round(curr_dist, 2),
            "recommended_distance_m": round(rec_dist, 2),
            "current_score": curr_score,
            "placement_score": rec_score,
            "score_breakdown": rec_breakdown,
            "competing_candidates": competing,
            "rejected_constraints": rejected_summary[p_idx],
            "estimated_distance_change_m": dist_delta,
            "recommendation_type": rec_type,
            "priority": priority,
            "reason": reason_txt,
            "status": "proposed",
            "quantity": qty,
        })

    reduction_pct = (
        round((total_dist_before - total_dist_after) / total_dist_before * 100.0, 1)
        if total_dist_before > 0
        else 0.0
    )
    # Estimate weekly pick travel time at 1.4 m/s walking speed
    time_before = round(total_dist_before / 1.4 / 60.0, 1)
    time_after = round(total_dist_after / 1.4 / 60.0, 1)

    total_locs = len(all_locations) or 1
    occ_before = sum(1 for l in all_locations if len(location_occupied_by.get(l.id, set())) > 0)
    cap_before = round(occ_before / total_locs * 100.0, 1)
    cap_after = round((occ_before - sum(1 for r in rec_payloads if r["recommendation_type"] == "unassigned")) / total_locs * 100.0, 1)

    run_status = "completed" if solver_feasible else "infeasible"
    summary_notes = (
        f"Evaluated {len(products)} SKUs across {len(candidate_locations)} candidate locations using OR-Tools CP-SAT. "
        f"Recommended {relocations} relocations; prevented {constraints_prevented} constraint violations. "
        f"Estimated weighted weekly pick distance change: {reduction_pct:+.1f}% (calculated plan, not live telemetry)."
    )

    run_id = None
    if persist:
        run = OptimizationRun(
            warehouse_id=warehouse_id,
            name=run_name or f"{strategy.replace('_', ' ').title()} Slotting Plan",
            strategy=strategy,
            objective_configuration={
                "weights": weights,
                "zone_codes": zone_codes or [],
                "categories": categories or [],
                "relocation_budget": relocation_budget,
            },
            solver_name="OR-Tools CP-SAT",
            status=run_status,
            products_evaluated=len(products),
            locations_evaluated=len(candidate_locations),
            relocations_recommended=relocations,
            unassigned_count=unassigned,
            constraints_prevented=constraints_prevented,
            total_distance_before_m=round(total_dist_before, 1),
            total_distance_after_m=round(total_dist_after, 1),
            expected_reduction_pct=reduction_pct,
            estimated_pick_time_before_min=time_before,
            estimated_pick_time_after_min=time_after,
            capacity_utilization_before=cap_before,
            capacity_utilization_after=cap_after,
            summary_notes=summary_notes,
            created_by=created_by,
            started_at=datetime.now(timezone.utc),
            completed_at=datetime.now(timezone.utc),
        )
        db.add(run)
        db.flush()
        run_id = run.id
        for rec in rec_payloads:
            db.add(
                OptimizationRecommendation(
                    optimization_run_id=run.id,
                    product_id=rec["product_id"],
                    current_location_id=rec["current_location_id"],
                    recommended_location_id=rec["recommended_location_id"],
                    demand_class=rec["demand_class"],
                    picking_frequency_weekly=rec["picking_frequency_weekly"],
                    current_distance_m=rec["current_distance_m"],
                    recommended_distance_m=rec["recommended_distance_m"],
                    current_score=rec["current_score"],
                    placement_score=rec["placement_score"],
                    score_breakdown=rec["score_breakdown"],
                    competing_candidates=rec["competing_candidates"],
                    rejected_constraints=rec["rejected_constraints"],
                    estimated_distance_change_m=rec["estimated_distance_change_m"],
                    recommendation_type=rec["recommendation_type"],
                    priority=rec["priority"],
                    reason=rec["reason"],
                    status=rec["status"],
                )
            )
        db.commit()

    return {
        "id": run_id,
        "name": run_name or f"{strategy.replace('_', ' ').title()} Slotting Plan",
        "strategy": strategy,
        "solver_name": "OR-Tools CP-SAT",
        "status": run_status,
        "products_evaluated": len(products),
        "locations_evaluated": len(candidate_locations),
        "relocations_recommended": relocations,
        "unassigned_count": unassigned,
        "constraints_prevented": constraints_prevented,
        "total_distance_before_m": round(total_dist_before, 1),
        "total_distance_after_m": round(total_dist_after, 1),
        "expected_reduction_pct": reduction_pct,
        "estimated_pick_time_before_min": time_before,
        "estimated_pick_time_after_min": time_after,
        "capacity_utilization_before": cap_before,
        "capacity_utilization_after": cap_after,
        "summary_notes": summary_notes,
        "recommendations": rec_payloads,
    }
