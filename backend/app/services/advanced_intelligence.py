"""Advanced warehouse intelligence: slotting drift, ML forecast benchmark, demand surge simulator, FEFO expiry, aisle traffic."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any
import numpy as np
from sklearn.ensemble import RandomForestRegressor
from sqlalchemy.orm import Session

from app.models import (
    AisleGraphEdge,
    AisleGraphNode,
    DemandMetric,
    Inventory,
    Location,
    Order,
    OrderItem,
    Product,
    Zone,
)
from app.services.optimizer import run_slot_optimization


def compute_expiring_stock(db: Session, warehouse_id: int | None = None, days_horizon: int = 90) -> list[dict[str, Any]]:
    """Return FEFO (First Expired, First Out) alerts from persisted expiry dates."""
    today = date.today()
    locs_q = db.query(Location)
    if warehouse_id:
        zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
        locs_q = locs_q.filter(Location.zone_id.in_(zids))
    locs = {l.id: l for l in locs_q.all()}
    zones = {z.id: z.code for z in db.query(Zone).all()}

    prods = {
        p.id: p
        for p in db.query(Product).filter(Product.expiry_date != None).all()  # noqa: E711
    }
    if not prods:
        return []

    alerts: list[dict[str, Any]] = []
    for inv in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all():
        p = prods.get(inv.product_id)
        loc = locs.get(inv.location_id)
        if not p or not loc or not p.expiry_date:
            continue
        days_left = (p.expiry_date - today).days
        if days_left > days_horizon:
            continue
        status = "expired" if days_left < 0 else ("critical" if days_left <= 30 else "soon")
        alerts.append({
            "inventory_id": inv.id,
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "location_id": loc.id,
            "location_code": loc.location_code,
            "zone_code": zones.get(loc.zone_id, ""),
            "quantity": inv.available_quantity,
            "expiry_date": p.expiry_date.isoformat(),
            "days_to_expiry": days_left,
            "status": status,
        })

    alerts.sort(key=lambda a: (a["days_to_expiry"], -a["quantity"]))
    return alerts


def compute_slotting_drift(db: Session, warehouse_id: int | None = None, recent_days: int = 21) -> list[dict[str, Any]]:
    """Detect SKUs whose recent order velocity jumped or dropped vs prior baseline period."""
    now = datetime.now(timezone.utc)
    recent_start = now - timedelta(days=recent_days)
    prior_start = now - timedelta(days=90)

    orders = db.query(Order).filter(Order.order_date >= prior_start, Order.status != "cancelled").all()
    if not orders:
        return []

    recent_order_ids = {o.id for o in orders if o.order_date.replace(tzinfo=timezone.utc) >= recent_start}
    prior_order_ids = {o.id for o in orders if o.id not in recent_order_ids}

    recent_counts: dict[int, int] = defaultdict(int)
    prior_counts: dict[int, int] = defaultdict(int)
    for item in db.query(OrderItem).filter(OrderItem.order_id.in_([o.id for o in orders])).all():
        if item.order_id in recent_order_ids:
            recent_counts[item.product_id] += 1
        elif item.order_id in prior_order_ids:
            prior_counts[item.product_id] += 1

    locs_q = db.query(Location)
    if warehouse_id:
        zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
        locs_q = locs_q.filter(Location.zone_id.in_(zids))
    locs = {l.id: l for l in locs_q.all()}
    zones = {z.id: z.code for z in db.query(Zone).all()}

    primary_loc: dict[int, Location] = {}
    best_qty: dict[int, int] = {}
    for inv in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all():
        loc = locs.get(inv.location_id)
        if loc and inv.quantity_on_hand >= best_qty.get(inv.product_id, -1):
            primary_loc[inv.product_id] = loc
            best_qty[inv.product_id] = inv.quantity_on_hand

    prior_days = max(1, 90 - recent_days)
    items: list[dict[str, Any]] = []
    for p in db.query(Product).all():
        r_rate = recent_counts[p.id] / float(recent_days) * 7.0  # orders/week
        p_rate = prior_counts[p.id] / float(prior_days) * 7.0
        if r_rate < 0.4 and p_rate < 0.4:
            continue
        change_pct = ((r_rate - p_rate) / max(0.25, p_rate)) * 100.0
        loc = primary_loc.get(p.id)
        zone_code = zones.get(loc.zone_id, "—") if loc else "—"
        if change_pct >= 20.0 and zone_code in {"B", "C"}:
            signal = "move_closer"
            advice = f"Orders jumped +{change_pct:.0f}% — consider moving from Zone {zone_code} to Zone A."
        elif change_pct <= -25.0 and zone_code == "A":
            signal = "move_back"
            advice = f"Orders slowed {change_pct:.0f}% — consider freeing this Zone A shelf."
        elif abs(change_pct) >= 20.0:
            signal = "rising" if change_pct > 0 else "cooling"
            advice = f"Demand shifted {change_pct:+.0f}% vs prior baseline."
        else:
            signal = "stable"
            advice = "Order pace matches current placement."

        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "current_location_code": loc.location_code if loc else "—",
            "zone_code": zone_code,
            "recent_weekly_orders": round(r_rate, 2),
            "prior_weekly_orders": round(p_rate, 2),
            "change_pct": round(change_pct, 1),
            "signal": signal,
            "advice": advice,
        })

    items.sort(key=lambda x: (0 if x["signal"] == "move_closer" else (1 if x["signal"] == "move_back" else 2), -abs(x["change_pct"])))
    return items


def benchmark_forecast_models(db: Session, top_n: int = 8) -> dict[str, Any]:
    """Chronological 70d train / 20d test benchmark comparing MA-7, Exp Smoothing, and Random Forest."""
    now = datetime.now(timezone.utc).date()
    days = 90
    start_day = now - timedelta(days=days - 1)
    train_len = 70

    orders = db.query(Order).filter(Order.order_date >= datetime.combine(start_day, datetime.min.time(), tzinfo=timezone.utc), Order.status != "cancelled").all()
    order_day = {o.id: o.order_date.date() for o in orders}
    daily_by_pid: dict[int, np.ndarray] = defaultdict(lambda: np.zeros(days, dtype=float))
    for item in db.query(OrderItem).filter(OrderItem.order_id.in_(list(order_day.keys()))).all():
        d_idx = (order_day[item.order_id] - start_day).days
        if 0 <= d_idx < days:
            daily_by_pid[item.product_id][d_idx] += float(item.quantity)

    top_demand = db.query(DemandMetric).order_by(DemandMetric.order_frequency.desc()).limit(top_n).all()
    prods = {p.id: p for p in db.query(Product).all()}

    per_sku: list[dict[str, Any]] = []
    agg_errors: dict[str, list[float]] = {"moving_avg_7d": [], "exp_smoothing": [], "random_forest": []}
    agg_abs: dict[str, float] = {"moving_avg_7d": 0.0, "exp_smoothing": 0.0, "random_forest": 0.0}
    total_actual = 0.0

    for dm in top_demand:
        p = prods.get(dm.product_id)
        if not p:
            continue
        series = daily_by_pid[p.id]
        train = series[:train_len]
        test = series[train_len:]
        actual_sum = float(np.sum(test))
        if actual_sum < 1.0:
            continue
        total_actual += actual_sum

        # 1. 7-day Moving Average forecast (recursive mean of last 7 days)
        ma_pred = np.full(len(test), float(np.mean(train[-7:])), dtype=float)
        ma_mae = float(np.mean(np.abs(test - ma_pred)))

        # 2. Simple Exponential Smoothing (alpha = 0.25)
        level = float(train[0])
        for v in train[1:]:
            level = 0.25 * float(v) + 0.75 * level
        es_pred = np.full(len(test), level, dtype=float)
        es_mae = float(np.mean(np.abs(test - es_pred)))

        # 3. Random Forest Regressor (lag-1, lag-7, rolling-7 mean, day-of-week)
        X_train, y_train = [], []
        for t in range(7, train_len):
            dow = (start_day + timedelta(days=t)).weekday()
            X_train.append([series[t - 1], series[t - 7], float(np.mean(series[t - 7 : t])), float(dow)])
            y_train.append(series[t])
        rf = RandomForestRegressor(n_estimators=40, max_depth=5, random_state=42)
        rf.fit(np.array(X_train), np.array(y_train))

        history = list(train)
        rf_preds = []
        for h in range(len(test)):
            t = train_len + h
            dow = (start_day + timedelta(days=t)).weekday()
            feat = np.array([[history[-1], history[-7], float(np.mean(history[-7:])), float(dow)]])
            pred = max(0.0, float(rf.predict(feat)[0]))
            rf_preds.append(pred)
            history.append(pred)
        rf_pred = np.array(rf_preds, dtype=float)
        rf_mae = float(np.mean(np.abs(test - rf_pred)))

        agg_errors["moving_avg_7d"].append(ma_mae)
        agg_errors["exp_smoothing"].append(es_mae)
        agg_errors["random_forest"].append(rf_mae)
        agg_abs["moving_avg_7d"] += float(np.sum(np.abs(test - ma_pred)))
        agg_abs["exp_smoothing"] += float(np.sum(np.abs(test - es_pred)))
        agg_abs["random_forest"] += float(np.sum(np.abs(test - rf_pred)))

        scores = {"7-Day Average": ma_mae, "Exp. Smoothing": es_mae, "Random Forest": rf_mae}
        winner = min(scores, key=lambda k: scores[k])

        per_sku.append({
            "sku": p.sku,
            "product_name": p.name,
            "actual_20d_units": round(actual_sum, 0),
            "moving_avg_mae": round(ma_mae, 2),
            "exp_smoothing_mae": round(es_mae, 2),
            "random_forest_mae": round(rf_mae, 2),
            "best_model": winner,
        })

    models_summary = [
        {
            "model": "7-Day Average",
            "avg_mae": round(float(np.mean(agg_errors["moving_avg_7d"])), 2) if agg_errors["moving_avg_7d"] else 0.0,
            "wape_pct": round(agg_abs["moving_avg_7d"] / max(1.0, total_actual) * 100.0, 1),
        },
        {
            "model": "Exp. Smoothing",
            "avg_mae": round(float(np.mean(agg_errors["exp_smoothing"])), 2) if agg_errors["exp_smoothing"] else 0.0,
            "wape_pct": round(agg_abs["exp_smoothing"] / max(1.0, total_actual) * 100.0, 1),
        },
        {
            "model": "Random Forest",
            "avg_mae": round(float(np.mean(agg_errors["random_forest"])), 2) if agg_errors["random_forest"] else 0.0,
            "wape_pct": round(agg_abs["random_forest"] / max(1.0, total_actual) * 100.0, 1),
        },
    ]
    best_overall = min(models_summary, key=lambda m: m["avg_mae"])["model"] if models_summary else "—"
    return {
        "split": {"train_days": train_len, "test_days": days - train_len, "leakage_free": True},
        "best_overall": best_overall,
        "models": models_summary,
        "per_sku": per_sku,
        "note": "Chronological split: trained on first 70 days, tested on held-out last 20 days. Lower error is better.",
    }


def simulate_demand_surge(
    db: Session,
    warehouse_id: int,
    multipliers: dict[str, float],
    relocation_budget: int = 18,
) -> dict[str, Any]:
    """Simulate a category demand spike non-destructively and compute capacity/walking impacts."""
    baseline = run_slot_optimization(db, warehouse_id=warehouse_id, strategy="balanced", relocation_budget=relocation_budget, persist=False)

    # Temporarily scale demand frequencies inside session using no_autoflush, then roll back
    prods = db.query(Product).all()
    p_cat = {p.id: p.category for p in prods}
    metrics = db.query(DemandMetric).all()
    saved_freqs: list[tuple[DemandMetric, int]] = []
    overflow_skus: list[dict[str, Any]] = []

    stock_by_pid: dict[int, int] = defaultdict(int)
    zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
    wh_loc_ids = {l.id for l in db.query(Location).filter(Location.zone_id.in_(zids)).all()}
    for inv in db.query(Inventory).filter(Inventory.location_id.in_(list(wh_loc_ids))).all():
        stock_by_pid[inv.product_id] += inv.available_quantity

    try:
        for dm in metrics:
            cat = p_cat.get(dm.product_id, "")
            mult = float(multipliers.get(cat, 1.0))
            if abs(mult - 1.0) > 1e-4:
                saved_freqs.append((dm, dm.order_frequency))
                dm.order_frequency = max(1, int(round(dm.order_frequency * mult)))
                # Check if 30d surged demand exceeds available stock
                proj_30d = dm.average_monthly_demand * mult
                avail = stock_by_pid.get(dm.product_id, 0)
                if avail > 0 and proj_30d > avail:
                    prod = next((p for p in prods if p.id == dm.product_id), None)
                    if prod:
                        overflow_skus.append({
                            "sku": prod.sku,
                            "product_name": prod.name,
                            "category": cat,
                            "available": avail,
                            "projected_30d": round(proj_30d),
                            "shortfall": round(proj_30d - avail),
                        })
        db.flush()
        surged = run_slot_optimization(db, warehouse_id=warehouse_id, strategy="demand_priority", relocation_budget=relocation_budget, persist=False)
    finally:
        for dm, old_freq in saved_freqs:
            dm.order_frequency = old_freq
        db.rollback()

    return {
        "multipliers": multipliers,
        "baseline_distance_m": baseline["total_distance_before_m"],
        "baseline_after_m": baseline["total_distance_after_m"],
        "surge_before_m": surged["total_distance_before_m"],
        "surge_after_m": surged["total_distance_after_m"],
        "surge_reduction_pct": surged["expected_reduction_pct"],
        "extra_moves_needed": surged["relocations_recommended"],
        "stockout_risks": sorted(overflow_skus, key=lambda s: -s["shortfall"])[:8],
        "note": "Non-destructive simulation — no warehouse records or stock counts were modified.",
    }


def compute_aisle_traffic(db: Session, warehouse_id: int) -> list[dict[str, Any]]:
    """Compute real predicted floor traffic intensity per aisle node from 90-day order frequencies."""
    zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
    locs = db.query(Location).filter(Location.zone_id.in_(zids)).all()
    nodes = {n.id: n for n in db.query(AisleGraphNode).filter(AisleGraphNode.warehouse_id == warehouse_id).all()}
    demand_by_pid = {d.product_id: d.order_frequency for d in db.query(DemandMetric).all()}

    loc_ids = {l.id for l in locs}
    loc_by_id = {l.id: l for l in locs}
    node_hits: dict[int, float] = defaultdict(float)

    for inv in db.query(Inventory).filter(Inventory.quantity_on_hand > 0).all():
        if inv.location_id not in loc_ids:
            continue
        loc = loc_by_id[inv.location_id]
        if loc.access_node_id:
            node_hits[loc.access_node_id] += float(demand_by_pid.get(inv.product_id, 1))

    max_hits = max(node_hits.values(), default=1.0) or 1.0
    out = []
    for nid, hits in node_hits.items():
        n = nodes.get(nid)
        if not n:
            continue
        out.append({
            "node_code": n.node_code,
            "x": round(n.x_coordinate, 2),
            "z": round(n.y_coordinate, 2),
            "hits": round(hits),
            "intensity": round(min(1.0, hits / max_hits), 2),
        })
    return out
