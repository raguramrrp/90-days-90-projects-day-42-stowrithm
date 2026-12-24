"""Transactional inventory service enforcing stock integrity, capacity, and audit logging."""
from __future__ import annotations

from datetime import datetime, timezone
from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from app.models import (
    Inventory,
    InventoryTransaction,
    Location,
    PlacementHistory,
    Product,
)
from app.services.audit import record_audit


def _refresh_location_status(db: Session, location: Location) -> None:
    if location.status in {"restricted", "maintenance", "reserved"}:
        return
    invs = db.query(Inventory).filter(Inventory.location_id == location.id, Inventory.quantity_on_hand > 0).all()
    if not invs:
        location.status = "available"
        return
    used_vol = 0.0
    for inv in invs:
        prod = db.query(Product).filter(Product.id == inv.product_id).first()
        if prod:
            used_vol += float(prod.volume) * inv.quantity_on_hand
    ratio = used_vol / max(0.01, float(location.volume_capacity))
    if ratio >= 0.96:
        location.status = "full"
    elif ratio >= 0.80:
        location.status = "near_capacity"
    else:
        location.status = "occupied"


def _get_or_create_inv(db: Session, product_id: int, location_id: int) -> Inventory:
    inv = (
        db.query(Inventory)
        .filter(Inventory.product_id == product_id, Inventory.location_id == location_id)
        .first()
    )
    if not inv:
        inv = Inventory(
            product_id=product_id,
            location_id=location_id,
            quantity_on_hand=0,
            reserved_quantity=0,
            allocated_quantity=0,
            damaged_quantity=0,
        )
        db.add(inv)
        db.flush()
    return inv


def execute_inventory_movement(
    db: Session,
    product_id: int,
    quantity: int,
    transaction_type: str,
    source_location_id: int | None = None,
    destination_location_id: int | None = None,
    reference_id: str | None = None,
    notes: str = "",
    user_id: int | None = None,
    commit: bool = True,
) -> InventoryTransaction:
    """Perform a single validated, atomic inventory operation."""
    if quantity <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Quantity must be positive")

    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")

    src_loc = db.query(Location).filter(Location.id == source_location_id).first() if source_location_id else None
    dst_loc = db.query(Location).filter(Location.id == destination_location_id).first() if destination_location_id else None

    if transaction_type == "receipt":
        if not dst_loc:
            raise HTTPException(status_code=400, detail="Destination location required for receipt")
        if dst_loc.status in {"restricted", "maintenance"}:
            raise HTTPException(status_code=400, detail=f"Destination location is {dst_loc.status}")
        inv = _get_or_create_inv(db, product.id, dst_loc.id)
        projected_vol = (inv.quantity_on_hand + quantity) * float(product.volume)
        if projected_vol > float(dst_loc.volume_capacity) * 1.05:
            raise HTTPException(
                status_code=400,
                detail=f"Receipt exceeds location {dst_loc.location_code} volume capacity",
            )
        inv.quantity_on_hand += quantity
        _refresh_location_status(db, dst_loc)

    elif transaction_type in {"issue", "damaged"}:
        if not src_loc:
            raise HTTPException(status_code=400, detail="Source location required")
        inv = (
            db.query(Inventory)
            .filter(Inventory.product_id == product.id, Inventory.location_id == src_loc.id)
            .first()
        )
        if not inv or inv.available_quantity < quantity:
            raise HTTPException(status_code=400, detail="Insufficient available stock at source location")
        if transaction_type == "issue":
            inv.quantity_on_hand -= quantity
        else:
            inv.damaged_quantity += quantity
        _refresh_location_status(db, src_loc)

    elif transaction_type == "reserve":
        if not src_loc:
            raise HTTPException(status_code=400, detail="Location required for reservation")
        inv = (
            db.query(Inventory)
            .filter(Inventory.product_id == product.id, Inventory.location_id == src_loc.id)
            .first()
        )
        if not inv or inv.available_quantity < quantity:
            raise HTTPException(status_code=400, detail="Insufficient available stock to reserve")
        inv.reserved_quantity += quantity

    elif transaction_type == "release":
        if not src_loc:
            raise HTTPException(status_code=400, detail="Location required for reservation release")
        inv = (
            db.query(Inventory)
            .filter(Inventory.product_id == product.id, Inventory.location_id == src_loc.id)
            .first()
        )
        if not inv or inv.reserved_quantity < quantity:
            raise HTTPException(status_code=400, detail="Cannot release more than reserved quantity")
        inv.reserved_quantity -= quantity

    elif transaction_type == "return":
        if not dst_loc:
            raise HTTPException(status_code=400, detail="Destination location required for return")
        inv = _get_or_create_inv(db, product.id, dst_loc.id)
        inv.quantity_on_hand += quantity
        _refresh_location_status(db, dst_loc)

    elif transaction_type in {"adjust", "reconcile"}:
        loc = dst_loc or src_loc
        if not loc:
            raise HTTPException(status_code=400, detail="Location required for stock adjustment")
        inv = _get_or_create_inv(db, product.id, loc.id)
        inv.quantity_on_hand = quantity
        if inv.reserved_quantity > inv.quantity_on_hand:
            inv.reserved_quantity = inv.quantity_on_hand
        _refresh_location_status(db, loc)

    elif transaction_type in {"transfer", "relocate", "replenish"}:
        if not src_loc or not dst_loc:
            raise HTTPException(status_code=400, detail="Source and destination locations required")
        if src_loc.id == dst_loc.id:
            raise HTTPException(status_code=400, detail="Source and destination must differ")
        if dst_loc.status in {"restricted", "maintenance"}:
            raise HTTPException(status_code=400, detail=f"Destination location is {dst_loc.status}")

        src_inv = (
            db.query(Inventory)
            .filter(Inventory.product_id == product.id, Inventory.location_id == src_loc.id)
            .first()
        )
        if not src_inv or src_inv.quantity_on_hand < quantity:
            raise HTTPException(status_code=400, detail="Insufficient on-hand quantity at source location")
        if src_inv.quantity_on_hand - quantity < src_inv.reserved_quantity:
            raise HTTPException(status_code=400, detail="Transfer would violate reserved stock commitment")

        # Validate physical capacity at destination
        dst_inv = _get_or_create_inv(db, product.id, dst_loc.id)
        new_vol = (dst_inv.quantity_on_hand + quantity) * float(product.volume)
        new_weight = (dst_inv.quantity_on_hand + quantity) * float(product.weight)
        if new_vol > float(dst_loc.volume_capacity) * 1.05:
            raise HTTPException(
                status_code=400,
                detail=f"Transfer exceeds volume capacity of {dst_loc.location_code}",
            )
        if new_weight > float(dst_loc.weight_capacity) * 1.05:
            raise HTTPException(
                status_code=400,
                detail=f"Transfer exceeds weight limit of {dst_loc.location_code}",
            )

        src_inv.quantity_on_hand -= quantity
        dst_inv.quantity_on_hand += quantity
        dst_inv.updated_at = datetime.now(timezone.utc)
        src_inv.updated_at = datetime.now(timezone.utc)
        _refresh_location_status(db, src_loc)
        _refresh_location_status(db, dst_loc)

        db.add(
            PlacementHistory(
                product_id=product.id,
                previous_location_id=src_loc.id,
                new_location_id=dst_loc.id,
                quantity=quantity,
                reason=notes or f"{transaction_type.title()} operation",
                moved_by=user_id,
            )
        )
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported transaction type '{transaction_type}'")

    tx = InventoryTransaction(
        product_id=product.id,
        source_location_id=source_location_id,
        destination_location_id=destination_location_id,
        quantity=quantity,
        transaction_type=transaction_type,
        reference_id=reference_id,
        notes=notes,
        performed_by=user_id,
    )
    db.add(tx)
    db.flush()
    record_audit(
        db,
        action=f"inventory.{transaction_type}",
        entity_type="inventory_transaction",
        entity_id=tx.id,
        user_id=user_id,
        details={
            "sku": product.sku,
            "quantity": quantity,
            "source_location_id": source_location_id,
            "destination_location_id": destination_location_id,
            "reference_id": reference_id,
        },
    )
    if commit:
        db.commit()
        db.refresh(tx)
    return tx
