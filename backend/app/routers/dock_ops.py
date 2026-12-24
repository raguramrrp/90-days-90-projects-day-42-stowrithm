"""Inbound Receiving, Outbound Dispatch, Carrier Yard & Immutable Audit Log API."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AuditLog,
    Inventory,
    InventoryTransaction,
    Location,
    Order,
    OrderItem,
    Product,
    User,
    Zone,
)
from app.security import get_optional_user
from app.services.audit import record_audit
from app.services.automation import wcs_engine

router = APIRouter(tags=["dock_ops"])


def _enforce_ops_role(user: User | None) -> None:
    if user is None:
        return
    if user.role in {"viewer", "analyst"}:
        raise HTTPException(
            status_code=403,
            detail=f"Role '{user.role}' cannot execute dock or inventory mutations.",
        )


def _best_putaway_bin(db: Session, warehouse_id: int, product: Product, qty: int) -> Location | None:
    """Select closest compatible available/partially-filled bin respecting hard physical constraints."""
    zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
    if not zids:
        return None
    locs = (
        db.query(Location)
        .filter(Location.zone_id.in_(zids), Location.status.in_(["available", "occupied", "near_capacity"]))
        .order_by(Location.distance_to_pick_m.asc(), Location.level.asc())
        .all()
    )
    add_vol = float(product.volume or 0.02) * qty
    add_wt = float(product.weight or 1.0) * qty
    is_cold = (product.storage_requirements or "") == "cold"
    is_haz = (product.storage_requirements or "") == "hazmat" or bool(product.hazard_class)

    for loc in locs:
        if is_haz and not loc.hazmat_allowed:
            continue
        if is_cold and loc.temperature_max > 10.0:
            continue
        if not is_cold and loc.temperature_max <= 10.0 and product.storage_requirements == "ambient":
            continue
        if product.fragile and not loc.fragile_allowed:
            continue
        existing = db.query(Inventory).filter(Inventory.location_id == loc.id).all()
        used_vol = sum(
            (i.quantity_on_hand * float(i.product.volume or 0.02))
            for i in existing
            if i.product
        )
        used_wt = sum(
            (i.quantity_on_hand * float(i.product.weight or 1.0))
            for i in existing
            if i.product
        )
        if used_vol + add_vol > float(loc.volume_capacity):
            continue
        if used_wt + add_wt > float(loc.weight_capacity):
            continue
        return loc
    return None


class ReceiveInboundRequest(BaseModel):
    warehouse_id: int = 1
    product_id: int
    quantity: int = Field(ge=1, le=5000)
    location_id: int | None = None
    dock_code: str = "DOCK-01"
    reference_id: str | None = None
    batch_code: str | None = None


class AdvanceOrderRequest(BaseModel):
    status: str  # picking, packed, dispatched, completed, cancelled
    dock_code: str = "DOCK-01"


@router.get("/dock/yard")
def get_yard_status(warehouse_id: int = 1, db: Session = Depends(get_db)):
    wcs_engine.ensure_initialized(warehouse_id)
    sys = wcs_engine.systems
    pending_out = db.query(Order).filter(Order.status.in_(["pending", "picking", "packed"])).count()
    dispatched_today = db.query(Order).filter(Order.status.in_(["dispatched", "completed"])).count()
    low_stock_skus = 0
    for p in db.query(Product).all():
        on_hand = sum(i.quantity_on_hand for i in p.inventory_records)
        if on_hand < p.reorder_point:
            low_stock_skus += 1

    return {
        "warehouse_id": warehouse_id,
        "docks": [
            {
                "dock_code": "DOCK-01",
                "role": "Primary Outbound & Express",
                "door_open": bool(sys.get("dock_01_open", True)),
                "trailer_id": "TN 72 CA 0514",
                "carrier": "STOWRITHM Freight",
                "trailer_locked": True,
                "status": "loading" if sys.get("dock_01_open", True) else "sealed",
            },
            {
                "dock_code": "DOCK-02",
                "role": "Inbound ASN & Reserve",
                "door_open": bool(sys.get("dock_02_open", False)),
                "trailer_id": "TR-518" if sys.get("dock_02_trailer_locked") else "UNASSIGNED",
                "carrier": "ColdLine Logistics" if sys.get("dock_02_trailer_locked") else "—",
                "trailer_locked": bool(sys.get("dock_02_trailer_locked", False)),
                "status": (
                    "receiving"
                    if sys.get("dock_02_open")
                    else "locked_ready"
                    if sys.get("dock_02_trailer_locked")
                    else "awaiting_lock"
                ),
            },
        ],
        "summary": {
            "active_outbound_orders": pending_out,
            "completed_outbound_orders": dispatched_today,
            "low_stock_skus_needing_asn": low_stock_skus,
        },
    }


@router.get("/dock/inbound")
def get_inbound_queue(warehouse_id: int = 1, db: Session = Depends(get_db)):
    products = db.query(Product).order_by(Product.sku.asc()).all()
    zids = [z.id for z in db.query(Zone).filter(Zone.warehouse_id == warehouse_id).all()]
    loc_ids = {l.id for l in db.query(Location.id).filter(Location.zone_id.in_(zids)).all()} if zids else set()

    items: list[dict[str, Any]] = []
    for p in products:
        wh_qty = sum(i.quantity_on_hand for i in p.inventory_records if i.location_id in loc_ids)
        need_qty = max(0, int(p.reorder_point) * 2 - wh_qty) if wh_qty < p.reorder_point else 0
        rec_bin = _best_putaway_bin(db, warehouse_id, p, max(10, need_qty or 20))
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "name": p.name,
            "category": p.category,
            "storage_requirements": p.storage_requirements,
            "on_hand": wh_qty,
            "reorder_point": p.reorder_point,
            "suggested_receive_qty": need_qty if need_qty > 0 else 25,
            "needs_restock": wh_qty < p.reorder_point,
            "recommended_location_id": rec_bin.id if rec_bin else None,
            "recommended_location_code": rec_bin.location_code if rec_bin else None,
        })

    items.sort(key=lambda r: (not r["needs_restock"], r["on_hand"] - r["reorder_point"]))
    recent_receipts = (
        db.query(InventoryTransaction)
        .filter(InventoryTransaction.transaction_type == "receipt")
        .order_by(desc(InventoryTransaction.created_at))
        .limit(12)
        .all()
    )
    prod_map = {p.id: p for p in products}
    loc_map = {l.id: l.location_code for l in db.query(Location).all()}
    return {
        "candidates": items,
        "recent_receipts": [
            {
                "id": t.id,
                "sku": prod_map[t.product_id].sku if t.product_id in prod_map else f"#{t.product_id}",
                "product_name": prod_map[t.product_id].name if t.product_id in prod_map else "",
                "quantity": t.quantity,
                "destination_code": loc_map.get(t.destination_location_id, "—"),
                "reference_id": t.reference_id,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in recent_receipts
        ],
    }


@router.post("/dock/inbound/receive", status_code=201)
def receive_inbound_asn(
    payload: ReceiveInboundRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_ops_role(user)
    prod = db.query(Product).filter(Product.id == payload.product_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found")

    if payload.location_id:
        loc = db.query(Location).filter(Location.id == payload.location_id).first()
        if not loc:
            raise HTTPException(status_code=404, detail="Destination location not found")
    else:
        loc = _best_putaway_bin(db, payload.warehouse_id, prod, payload.quantity)
        if not loc:
            raise HTTPException(
                status_code=409,
                detail=f"No constraint-compatible storage bin available for {prod.sku} ({prod.storage_requirements}).",
            )

    inv = (
        db.query(Inventory)
        .filter(Inventory.product_id == prod.id, Inventory.location_id == loc.id)
        .first()
    )
    if inv:
        inv.quantity_on_hand = int(inv.quantity_on_hand) + payload.quantity
        if payload.batch_code:
            inv.batch_code = payload.batch_code
    else:
        inv = Inventory(
            product_id=prod.id,
            location_id=loc.id,
            quantity_on_hand=payload.quantity,
            reserved_quantity=0,
            damaged_quantity=0,
            batch_code=payload.batch_code or f"ASN-{datetime.now(timezone.utc).strftime('%m%d')}",
        )
        db.add(inv)

    # Update location status based on fill ratio
    db.flush()
    all_here = db.query(Inventory).filter(Inventory.location_id == loc.id).all()
    used_vol = sum(i.quantity_on_hand * float(i.product.volume or 0.02) for i in all_here if i.product)
    ratio = used_vol / max(0.1, float(loc.volume_capacity))
    loc.status = "full" if ratio >= 0.95 else "near_capacity" if ratio >= 0.78 else "occupied"

    ref = payload.reference_id or f"ASN-{payload.dock_code}-{datetime.now(timezone.utc).strftime('%H%M%S')}"
    tx = InventoryTransaction(
        product_id=prod.id,
        source_location_id=None,
        destination_location_id=loc.id,
        quantity=payload.quantity,
        transaction_type="receipt",
        reference_id=ref,
        notes=f"Received at {payload.dock_code} and auto-slotted to {loc.location_code}.",
        performed_by=user.id if user else None,
    )
    db.add(tx)
    record_audit(
        db,
        "dock.inbound_receive",
        "inventory",
        loc.id,
        user.id if user else None,
        {"sku": prod.sku, "qty": payload.quantity, "location": loc.location_code, "dock": payload.dock_code, "ref": ref},
    )
    db.commit()

    wcs_engine._log_event("RECEIVING", f"Received {payload.quantity}× {prod.sku} at {payload.dock_code} → {loc.location_code}.", entity=prod.sku)
    return {
        "reference_id": ref,
        "sku": prod.sku,
        "quantity": payload.quantity,
        "location_code": loc.location_code,
        "location_status": loc.status,
    }


@router.get("/dock/outbound")
def get_outbound_orders(
    status: str | None = Query(default=None),
    limit: int = Query(default=40, ge=1, le=200),
    db: Session = Depends(get_db),
):
    q = db.query(Order).order_by(desc(Order.order_date))
    if status and status != "all":
        q = q.filter(Order.status == status)
    orders = q.limit(limit).all()
    prods = {p.id: p for p in db.query(Product).all()}
    on_hand_map: dict[int, int] = {}
    for inv in db.query(Inventory).all():
        on_hand_map[inv.product_id] = on_hand_map.get(inv.product_id, 0) + inv.available_quantity

    out = []
    for o in orders:
        units = sum(it.quantity for it in o.items)
        short = any(on_hand_map.get(it.product_id, 0) < it.quantity for it in o.items)
        out.append({
            "id": o.id,
            "order_number": o.order_number,
            "priority": o.priority,
            "status": o.status,
            "line_count": len(o.items),
            "total_units": units,
            "stock_ready": not short,
            "order_date": o.order_date.isoformat() if o.order_date else None,
            "dispatch_deadline": o.dispatch_deadline.isoformat() if o.dispatch_deadline else None,
            "items": [
                {
                    "sku": prods[it.product_id].sku if it.product_id in prods else f"#{it.product_id}",
                    "name": prods[it.product_id].name if it.product_id in prods else "",
                    "quantity": it.quantity,
                }
                for it in o.items
            ],
        })
    return {"orders": out}


@router.post("/dock/outbound/{order_id}/advance")
def advance_outbound_order(
    order_id: int,
    payload: AdvanceOrderRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_ops_role(user)
    valid = {"pending", "picking", "packed", "dispatched", "completed", "cancelled"}
    if payload.status not in valid:
        raise HTTPException(status_code=400, detail=f"Invalid order status '{payload.status}'")
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    prev = order.status
    order.status = payload.status
    record_audit(
        db,
        f"dock.order_{payload.status}",
        "order",
        order.id,
        user.id if user else None,
        {"order_number": order.order_number, "from": prev, "to": payload.status, "dock": payload.dock_code},
    )
    db.commit()

    if payload.status == "picking":
        wcs_engine.dispatch_auto_wave(batch_size=max(1, min(6, len(order.items) or 1)))
        wcs_engine._log_event("DISPATCH", f"Order {order.order_number} released to autonomous picking fleet.", entity=order.order_number)
    elif payload.status == "dispatched":
        wcs_engine._log_event("DOCK", f"Order {order.order_number} dispatched via {payload.dock_code}.", entity=order.order_number)

    return {"id": order.id, "order_number": order.order_number, "previous_status": prev, "status": order.status}


@router.get("/dock/outbound/{order_id}/manifest")
def get_shipping_manifest(order_id: int, db: Session = Depends(get_db)):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    prods = {p.id: p for p in db.query(Product).all()}
    lines = []
    total_weight = 0.0
    total_volume = 0.0
    for it in order.items:
        p = prods.get(it.product_id)
        if not p:
            continue
        lw = round(float(p.weight or 0) * it.quantity, 2)
        lv = round(float(p.volume or 0) * it.quantity, 3)
        total_weight += lw
        total_volume += lv
        lines.append({
            "sku": p.sku,
            "barcode": p.barcode,
            "name": p.name,
            "quantity": it.quantity,
            "weight_kg": lw,
            "volume_m3": lv,
            "storage_requirements": p.storage_requirements,
        })
    return {
        "manifest_id": f"MNF-{order.order_number}",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "order_number": order.order_number,
        "status": order.status,
        "priority": order.priority,
        "carrier": "STOWRITHM Freight",
        "dock_code": "DOCK-01",
        "trailer_id": "TN 72 CA 0514",
        "total_lines": len(lines),
        "total_units": sum(l["quantity"] for l in lines),
        "total_weight_kg": round(total_weight, 2),
        "total_volume_m3": round(total_volume, 3),
        "lines": lines,
    }
