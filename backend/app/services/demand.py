"""Demand intelligence: frequency, ABC/XYZ, velocity classification, market-basket affinity, and forecasting."""
from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from itertools import combinations
import numpy as np
from sqlalchemy.orm import Session
from app.models import (
    DemandMetric,
    Inventory,
    Location,
    Order,
    OrderItem,
    Product,
    ProductAffinity,
)


def _exponential_smoothing_forecast(series: np.ndarray, alpha: float = 0.35, horizon: int = 30) -> tuple[float, float | None]:
    if len(series) < 6:
        return float(np.mean(series) * horizon), None
    level = float(series[0])
    preds = []
    actuals = []
    for t in range(1, len(series)):
        preds.append(level)
        actuals.append(float(series[t]))
        level = alpha * float(series[t]) + (1.0 - alpha) * level
    # Calculate WAPE / bounded MAPE on non-zero periods
    nz_errors = [abs(a - p) / a for a, p in zip(actuals, preds) if a > 0]
    mape = round(min(99.9, float(np.mean(nz_errors) * 100.0)), 1) if nz_errors else None
    return round(max(0.0, level * horizon), 1), mape


def compute_demand_analytics(
    db: Session,
    days_window: int = 90,
    abc_a_threshold: float = 0.70,
    abc_b_threshold: float = 0.90,
    xyz_x_cv: float = 0.50,
    xyz_y_cv: float = 1.00,
) -> dict:
    """Recompute DemandMetric and ProductAffinity rows from real persisted orders."""
    now = datetime.now(timezone.utc)
    period_end_dt = now
    period_start_dt = now - timedelta(days=days_window)
    period_start = period_start_dt.date()
    period_end = period_end_dt.date()

    products = db.query(Product).all()
    if not products:
        return {"products_analyzed": 0, "affinity_pairs": 0}

    orders = (
        db.query(Order)
        .filter(Order.order_date >= period_start_dt, Order.status != "cancelled")
        .all()
    )
    order_map = {o.id: o for o in orders}
    order_ids = list(order_map.keys())
    items = (
        db.query(OrderItem).filter(OrderItem.order_id.in_(order_ids)).all()
        if order_ids
        else []
    )

    product_orders: dict[int, set[int]] = defaultdict(set)
    product_lines: dict[int, int] = defaultdict(int)
    product_units: dict[int, int] = defaultdict(int)
    product_daily: dict[int, dict[date, int]] = defaultdict(lambda: defaultdict(int))
    order_products: dict[int, set[int]] = defaultdict(set)

    for item in items:
        order = order_map[item.order_id]
        o_date = order.order_date.date() if isinstance(order.order_date, datetime) else order.order_date
        product_orders[item.product_id].add(item.order_id)
        product_lines[item.product_id] += 1
        product_units[item.product_id] += int(item.quantity)
        product_daily[item.product_id][o_date] += int(item.quantity)
        order_products[item.order_id].add(item.product_id)

    weeks = max(1.0, days_window / 7.0)
    months = max(1.0, days_window / 30.0)

    # Clear existing demand metrics for clean recalculation
    db.query(DemandMetric).delete()

    metrics_staging: list[dict] = []
    for p in products:
        o_freq = len(product_orders[p.id])
        line_freq = product_lines[p.id]
        units = product_units[p.id]
        avg_daily = units / float(days_window)
        avg_weekly = units / weeks
        avg_monthly = units / months

        # Construct weekly buckets for stability / CV calculation
        num_weeks = max(2, int(round(weeks)))
        weekly_series = np.zeros(num_weeks, dtype=float)
        for d_val, qty in product_daily[p.id].items():
            idx = min(num_weeks - 1, max(0, (d_val - period_start).days // 7))
            weekly_series[idx] += qty

        mean_w = float(np.mean(weekly_series))
        std_w = float(np.std(weekly_series))
        cv = (std_w / mean_w) if mean_w > 0.01 else 0.0

        # Trend slope (second half minus first half normalized)
        half = max(1, num_weeks // 2)
        first_avg = float(np.mean(weekly_series[:half]))
        second_avg = float(np.mean(weekly_series[half:]))
        trend_slope = ((second_avg - first_avg) / max(1.0, first_avg)) if (first_avg > 0 or second_avg > 0) else 0.0

        # Daily series for forecasting (require >= 8 non-zero days for reliable forecast)
        active_days = len(product_daily[p.id])
        daily_series = np.array(
            [float(product_daily[p.id].get(period_start + timedelta(days=i), 0)) for i in range(days_window)],
            dtype=float,
        )
        if active_days >= 8:
            forecast_30d, mape = _exponential_smoothing_forecast(daily_series, alpha=0.25, horizon=30)
            forecast_method = "exponential_smoothing"
        else:
            forecast_30d, mape = None, None
            forecast_method = "insufficient_history"

        # Impact value combines pick-line frequency and unit demand value
        demand_value = round(o_freq * 18.0 + units * max(1.0, float(p.unit_value)) * 0.15, 2)

        # XYZ classification
        if active_days < 4:
            xyz_class = "Z"
        elif cv <= xyz_x_cv:
            xyz_class = "X"
        elif cv <= xyz_y_cv:
            xyz_class = "Y"
        else:
            xyz_class = "Z"

        # Velocity behavior label
        if o_freq / weeks >= 4.0:
            velocity = "frequent"
        elif units / weeks >= 28.0:
            velocity = "high_volume"
        elif cv > xyz_y_cv and o_freq >= 3:
            velocity = "irregular"
        elif abs(trend_slope) > 0.45 and o_freq >= 5:
            velocity = "seasonal"
        else:
            velocity = "slow"

        metrics_staging.append({
            "product": p,
            "order_frequency": o_freq,
            "order_line_frequency": line_freq,
            "unit_demand": units,
            "average_daily_demand": round(avg_daily, 3),
            "average_weekly_demand": round(avg_weekly, 2),
            "average_monthly_demand": round(avg_monthly, 2),
            "variability": round(cv, 3),
            "trend_slope": round(trend_slope, 3),
            "demand_value": demand_value,
            "xyz_class": xyz_class,
            "velocity_label": velocity,
            "forecast_next_30d": forecast_30d,
            "forecast_method": forecast_method,
            "forecast_mape": mape,
        })

    # ABC classification via cumulative demand value share
    metrics_staging.sort(key=lambda m: m["demand_value"], reverse=True)
    total_val = sum(m["demand_value"] for m in metrics_staging) or 1.0
    cum_share = 0.0
    for m in metrics_staging:
        share = m["demand_value"] / total_val
        if cum_share < abc_a_threshold:
            abc_class = "A"
        elif cum_share < abc_b_threshold:
            abc_class = "B"
        else:
            abc_class = "C"
        cum_share += share

        db.add(
            DemandMetric(
                product_id=m["product"].id,
                period_start=period_start,
                period_end=period_end,
                order_frequency=m["order_frequency"],
                order_line_frequency=m["order_line_frequency"],
                unit_demand=m["unit_demand"],
                average_daily_demand=m["average_daily_demand"],
                average_weekly_demand=m["average_weekly_demand"],
                average_monthly_demand=m["average_monthly_demand"],
                variability=m["variability"],
                trend_slope=m["trend_slope"],
                demand_value=m["demand_value"],
                abc_class=abc_class,
                xyz_class=m["xyz_class"],
                velocity_label=m["velocity_label"],
                forecast_next_30d=m["forecast_next_30d"],
                forecast_method=m["forecast_method"],
                forecast_mape=m["forecast_mape"],
            )
        )

    # Co-picking association analysis (Support, Confidence, Lift)
    db.query(ProductAffinity).delete()
    total_orders = len(order_products) or 1
    sku_counts = Counter({pid: len(oids) for pid, oids in product_orders.items()})
    pair_counts: Counter[tuple[int, int]] = Counter()
    for _oid, pids in order_products.items():
        if len(pids) < 2:
            continue
        for a, b in combinations(sorted(pids), 2):
            pair_counts[(a, b)] += 1

    # Map each product to its primary storage location coordinate for current distance
    inv_rows = db.query(Inventory).all()
    locs = {l.id: l for l in db.query(Location).all()}
    primary_loc: dict[int, Location] = {}
    best_qty: dict[int, int] = {}
    for inv in inv_rows:
        if inv.quantity_on_hand >= best_qty.get(inv.product_id, -1):
            loc = locs.get(inv.location_id)
            if loc:
                primary_loc[inv.product_id] = loc
                best_qty[inv.product_id] = inv.quantity_on_hand

    affinity_created = 0
    for (a_id, b_id), cnt in pair_counts.most_common(60):
        if cnt < 2:
            continue
        support = cnt / total_orders
        p_a = sku_counts[a_id] / total_orders
        p_b = sku_counts[b_id] / total_orders
        confidence = cnt / max(1, sku_counts[a_id])
        lift = (support / max(1e-9, p_a * p_b))
        if lift < 1.05 and cnt < 4:
            continue

        loc_a = primary_loc.get(a_id)
        loc_b = primary_loc.get(b_id)
        if loc_a and loc_b:
            dist = round(
                abs(loc_a.x_coordinate - loc_b.x_coordinate)
                + abs(loc_a.z_coordinate - loc_b.z_coordinate),
                2,
            )
        else:
            dist = 0.0

        db.add(
            ProductAffinity(
                product_a_id=a_id,
                product_b_id=b_id,
                co_occurrence_count=cnt,
                support=round(support, 4),
                confidence=round(confidence, 4),
                lift=round(lift, 2),
                current_distance_m=dist,
            )
        )
        affinity_created += 1

    db.commit()
    return {
        "products_analyzed": len(metrics_staging),
        "affinity_pairs": affinity_created,
        "orders_analyzed": len(orders),
    }
