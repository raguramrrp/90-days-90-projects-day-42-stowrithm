import csv
import io
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import (
    DemandMetric,
    Inventory,
    InventoryTransaction,
    Location,
    OptimizationRecommendation,
    PlacementHistory,
    Product,
    User,
    Zone,
)
from app.security import get_optional_user, require_roles
from app.services.advanced_intelligence import compute_expiring_stock
from app.services.audit import record_audit
from app.services.inventory_service import execute_inventory_movement

router = APIRouter(tags=["inventory"])


class ProductCreate(BaseModel):
    sku: str = Field(min_length=2, max_length=40)
    name: str = Field(min_length=2, max_length=160)
    category: str = "General"
    description: str = ""
    barcode: str | None = None
    weight: float = Field(default=1.0, gt=0)
    volume: float = Field(default=0.02, gt=0)
    storage_requirements: str = "ambient"
    handling_requirements: str = "standard"
    temperature_min: float = 10.0
    temperature_max: float = 30.0
    hazard_class: str | None = None
    fragile: bool = False
    food_grade: bool = False
    min_stock: int = Field(default=20, ge=0)
    max_stock: int = Field(default=500, ge=1)
    reorder_point: int = Field(default=50, ge=0)
    unit_value: float = Field(default=25.0, ge=0)
    initial_location_id: int | None = None
    initial_quantity: int = Field(default=0, ge=0)


class ProductUpdate(BaseModel):
    name: str | None = None
    category: str | None = None
    description: str | None = None
    weight: float | None = Field(default=None, gt=0)
    volume: float | None = Field(default=None, gt=0)
    storage_requirements: str | None = None
    handling_requirements: str | None = None
    fragile: bool | None = None
    min_stock: int | None = Field(default=None, ge=0)
    max_stock: int | None = Field(default=None, ge=1)
    reorder_point: int | None = Field(default=None, ge=0)
    unit_value: float | None = Field(default=None, ge=0)


class InventoryMoveRequest(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)
    transaction_type: str
    source_location_id: int | None = None
    destination_location_id: int | None = None
    reference_id: str | None = None
    notes: str = ""


@router.get("/products")
def list_products(
    search: str | None = None,
    category: str | None = None,
    abc_class: str | None = None,
    storage: str | None = None,
    limit: int = Query(default=100, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    q = db.query(Product)
    if search:
        s = f"%{search}%"
        q = q.filter((Product.sku.ilike(s)) | (Product.name.ilike(s)) | (Product.barcode.ilike(s)) | (Product.category.ilike(s)))
    if category:
        q = q.filter(Product.category == category)
    if storage:
        q = q.filter(Product.storage_requirements == storage)

    all_prods = q.order_by(Product.sku).all()
    demand_map = {d.product_id: d for d in db.query(DemandMetric).all()}
    loc_map = {l.id: l for l in db.query(Location).all()}
    zone_map = {z.id: z.code for z in db.query(Zone).all()}

    inv_by_pid: dict[int, list[Inventory]] = {}
    for inv in db.query(Inventory).all():
        inv_by_pid.setdefault(inv.product_id, []).append(inv)

    rec_by_pid: dict[int, OptimizationRecommendation] = {}
    for rec in db.query(OptimizationRecommendation).order_by(OptimizationRecommendation.id.desc()).all():
        if rec.product_id not in rec_by_pid:
            rec_by_pid[rec.product_id] = rec

    results = []
    for p in all_prods:
        dm = demand_map.get(p.id)
        if abc_class and (not dm or dm.abc_class != abc_class):
            continue
        invs = inv_by_pid.get(p.id, [])
        on_hand = sum(i.quantity_on_hand for i in invs)
        reserved = sum(i.reserved_quantity for i in invs)
        damaged = sum(i.damaged_quantity for i in invs)
        avail = max(0, on_hand - reserved - damaged)
        primary = max(invs, key=lambda i: i.quantity_on_hand) if invs else None
        p_loc = loc_map.get(primary.location_id) if primary else None
        rec = rec_by_pid.get(p.id)
        rec_loc = loc_map.get(rec.recommended_location_id) if (rec and rec.recommended_location_id) else None

        results.append({
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "category": p.category,
            "barcode": p.barcode,
            "weight": p.weight,
            "volume": p.volume,
            "storage_requirements": p.storage_requirements,
            "handling_requirements": p.handling_requirements,
            "hazard_class": p.hazard_class,
            "fragile": p.fragile,
            "food_grade": p.food_grade,
            "min_stock": p.min_stock,
            "max_stock": p.max_stock,
            "reorder_point": p.reorder_point,
            "unit_value": p.unit_value,
            "on_hand": on_hand,
            "reserved": reserved,
            "available": avail,
            "current_location_id": p_loc.id if p_loc else None,
            "current_location_code": p_loc.location_code if p_loc else None,
            "current_zone": zone_map.get(p_loc.zone_id) if p_loc else None,
            "abc_class": dm.abc_class if dm else "C",
            "xyz_class": dm.xyz_class if dm else "Z",
            "order_frequency": dm.order_frequency if dm else 0,
            "unit_demand": dm.unit_demand if dm else 0,
            "recommended_location_code": rec_loc.location_code if rec_loc else None,
            "placement_score": rec.placement_score if rec else None,
            "recommendation_type": rec.recommendation_type if rec else None,
        })

    return {"total": len(results), "items": results[offset : offset + limit]}


@router.get("/products/barcode/{barcode}")
def lookup_barcode(barcode: str, db: Session = Depends(get_db)):
    p = db.query(Product).filter((Product.barcode == barcode) | (Product.sku == barcode)).first()
    if not p:
        raise HTTPException(status_code=404, detail="No product matched that barcode or SKU")
    return {"id": p.id, "sku": p.sku, "name": p.name, "barcode": p.barcode}


@router.get("/products/{product_id}")
def get_product_detail(product_id: int, db: Session = Depends(get_db)):
    p = db.query(Product).filter(Product.id == product_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Product not found")
    invs = db.query(Inventory).filter(Inventory.product_id == p.id).all()
    locs = {l.id: l for l in db.query(Location).all()}
    zones = {z.id: z.code for z in db.query(Zone).all()}
    dm = db.query(DemandMetric).filter(DemandMetric.product_id == p.id).first()
    rec = (
        db.query(OptimizationRecommendation)
        .filter(OptimizationRecommendation.product_id == p.id)
        .order_by(OptimizationRecommendation.id.desc())
        .first()
    )
    txs = (
        db.query(InventoryTransaction)
        .filter(InventoryTransaction.product_id == p.id)
        .order_by(InventoryTransaction.created_at.desc())
        .limit(20)
        .all()
    )
    history = (
        db.query(PlacementHistory)
        .filter(PlacementHistory.product_id == p.id)
        .order_by(PlacementHistory.moved_at.desc())
        .limit(15)
        .all()
    )
    return {
        "product": {
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "category": p.category,
            "description": p.description,
            "barcode": p.barcode,
            "weight": p.weight,
            "volume": p.volume,
            "dimensions": p.dimensions,
            "storage_requirements": p.storage_requirements,
            "handling_requirements": p.handling_requirements,
            "temperature_min": p.temperature_min,
            "temperature_max": p.temperature_max,
            "hazard_class": p.hazard_class,
            "fragile": p.fragile,
            "food_grade": p.food_grade,
            "expiry_date": p.expiry_date.isoformat() if p.expiry_date else None,
            "min_stock": p.min_stock,
            "max_stock": p.max_stock,
            "reorder_point": p.reorder_point,
            "unit_value": p.unit_value,
        },
        "placements": [
            {
                "inventory_id": i.id,
                "location_id": i.location_id,
                "location_code": locs[i.location_id].location_code if i.location_id in locs else "",
                "zone_code": zones.get(locs[i.location_id].zone_id, "") if i.location_id in locs else "",
                "is_pick_face": locs[i.location_id].is_pick_face if i.location_id in locs else False,
                "quantity_on_hand": i.quantity_on_hand,
                "reserved_quantity": i.reserved_quantity,
                "damaged_quantity": i.damaged_quantity,
                "available_quantity": i.available_quantity,
            }
            for i in invs
        ],
        "demand": {
            "order_frequency": dm.order_frequency,
            "order_line_frequency": dm.order_line_frequency,
            "unit_demand": dm.unit_demand,
            "average_daily_demand": dm.average_daily_demand,
            "average_weekly_demand": dm.average_weekly_demand,
            "variability": dm.variability,
            "abc_class": dm.abc_class,
            "xyz_class": dm.xyz_class,
            "velocity_label": dm.velocity_label,
            "forecast_next_30d": dm.forecast_next_30d,
            "forecast_method": dm.forecast_method,
            "forecast_mape": dm.forecast_mape,
        } if dm else None,
        "recommendation": {
            "current_location_code": locs[rec.current_location_id].location_code if rec.current_location_id in locs else None,
            "recommended_location_code": locs[rec.recommended_location_id].location_code if rec.recommended_location_id in locs else None,
            "current_score": rec.current_score,
            "placement_score": rec.placement_score,
            "score_breakdown": rec.score_breakdown,
            "estimated_distance_change_m": rec.estimated_distance_change_m,
            "recommendation_type": rec.recommendation_type,
            "reason": rec.reason,
        } if rec else None,
        "transactions": [
            {
                "id": t.id,
                "transaction_type": t.transaction_type,
                "quantity": t.quantity,
                "source": locs[t.source_location_id].location_code if t.source_location_id in locs else None,
                "destination": locs[t.destination_location_id].location_code if t.destination_location_id in locs else None,
                "reference_id": t.reference_id,
                "notes": t.notes,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in txs
        ],
        "placement_history": [
            {
                "id": h.id,
                "previous": locs[h.previous_location_id].location_code if h.previous_location_id in locs else None,
                "new": locs[h.new_location_id].location_code if h.new_location_id in locs else None,
                "quantity": h.quantity,
                "reason": h.reason,
                "moved_at": h.moved_at.isoformat() if h.moved_at else None,
            }
            for h in history
        ],
    }


@router.post("/products", status_code=201)
def create_product(
    payload: ProductCreate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager", "inventory_manager")),
):
    sku = payload.sku.strip().upper()
    if db.query(Product).filter(Product.sku == sku).first():
        raise HTTPException(status_code=409, detail=f"SKU '{sku}' already exists")
    barcode = payload.barcode or f"890999{db.query(Product).count() + 1001:06d}"
    p = Product(
        sku=sku,
        name=payload.name.strip(),
        category=payload.category.strip(),
        description=payload.description,
        barcode=barcode,
        weight=payload.weight,
        volume=payload.volume,
        storage_requirements=payload.storage_requirements,
        handling_requirements=payload.handling_requirements,
        temperature_min=payload.temperature_min,
        temperature_max=payload.temperature_max,
        hazard_class=payload.hazard_class,
        fragile=payload.fragile,
        food_grade=payload.food_grade,
        min_stock=payload.min_stock,
        max_stock=payload.max_stock,
        reorder_point=payload.reorder_point,
        unit_value=payload.unit_value,
    )
    db.add(p)
    db.flush()
    if payload.initial_location_id and payload.initial_quantity > 0:
        execute_inventory_movement(
            db,
            product_id=p.id,
            quantity=payload.initial_quantity,
            transaction_type="receipt",
            destination_location_id=payload.initial_location_id,
            reference_id=f"NEW-{sku}",
            notes="Initial stock receipt on product registration",
            user_id=current.id,
            commit=False,
        )
    record_audit(db, "product.create", "product", p.id, current.id, {"sku": sku})
    db.commit()
    db.refresh(p)
    return {"id": p.id, "sku": p.sku, "name": p.name}


@router.patch("/products/{product_id}")
def update_product(
    product_id: int,
    payload: ProductUpdate,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager", "inventory_manager")),
):
    p = db.query(Product).filter(Product.id == product_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Product not found")
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(p, k, v)
    record_audit(db, "product.update", "product", p.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    return {"id": p.id, "sku": p.sku, "name": p.name}


@router.get("/inventory")
def list_inventory(
    search: str | None = None,
    zone_code: str | None = None,
    low_stock_only: bool = False,
    db: Session = Depends(get_db),
):
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l for l in db.query(Location).all()}
    zones = {z.id: z.code for z in db.query(Zone).all()}

    rows = db.query(Inventory).order_by(Inventory.updated_at.desc()).all()
    items = []
    for inv in rows:
        p = prods.get(inv.product_id)
        l = locs.get(inv.location_id)
        if not p or not l:
            continue
        zc = zones.get(l.zone_id, "")
        if zone_code and zc != zone_code:
            continue
        if search and search.lower() not in f"{p.sku} {p.name} {l.location_code}".lower():
            continue
        if low_stock_only and inv.available_quantity >= p.reorder_point:
            continue
        items.append({
            "id": inv.id,
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category,
            "location_id": l.id,
            "location_code": l.location_code,
            "zone_code": zc,
            "is_pick_face": l.is_pick_face,
            "quantity_on_hand": inv.quantity_on_hand,
            "reserved_quantity": inv.reserved_quantity,
            "damaged_quantity": inv.damaged_quantity,
            "available_quantity": inv.available_quantity,
            "reorder_point": p.reorder_point,
            "min_stock": p.min_stock,
            "updated_at": inv.updated_at.isoformat() if inv.updated_at else None,
        })
    return items


@router.get("/inventory/expiring")
def list_expiring_stock(warehouse_id: int | None = None, days_horizon: int = Query(default=90, ge=7, le=365), db: Session = Depends(get_db)):
    return compute_expiring_stock(db, warehouse_id=warehouse_id, days_horizon=days_horizon)


@router.get("/inventory/{inventory_id}")
def get_inventory_detail(inventory_id: int, db: Session = Depends(get_db)):
    inv = db.query(Inventory).filter(Inventory.id == inventory_id).first()
    if not inv:
        raise HTTPException(status_code=404, detail="Inventory record not found")
    p = db.query(Product).filter(Product.id == inv.product_id).first()
    l = db.query(Location).filter(Location.id == inv.location_id).first()
    txs = (
        db.query(InventoryTransaction)
        .filter(InventoryTransaction.product_id == inv.product_id)
        .order_by(InventoryTransaction.created_at.desc())
        .limit(20)
        .all()
    )
    locs = {loc.id: loc.location_code for loc in db.query(Location).all()}
    return {
        "id": inv.id,
        "product": {"id": p.id, "sku": p.sku, "name": p.name, "reorder_point": p.reorder_point},
        "location": {"id": l.id, "location_code": l.location_code, "level": l.level, "status": l.status},
        "quantity_on_hand": inv.quantity_on_hand,
        "reserved_quantity": inv.reserved_quantity,
        "damaged_quantity": inv.damaged_quantity,
        "available_quantity": inv.available_quantity,
        "transactions": [
            {
                "id": t.id,
                "transaction_type": t.transaction_type,
                "quantity": t.quantity,
                "source": locs.get(t.source_location_id),
                "destination": locs.get(t.destination_location_id),
                "notes": t.notes,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in txs
        ],
    }


@router.post("/inventory/move", status_code=201)
def move_inventory(
    payload: InventoryMoveRequest,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager", "inventory_manager", "operator")),
):
    tx = execute_inventory_movement(
        db,
        product_id=payload.product_id,
        quantity=payload.quantity,
        transaction_type=payload.transaction_type,
        source_location_id=payload.source_location_id,
        destination_location_id=payload.destination_location_id,
        reference_id=payload.reference_id,
        notes=payload.notes,
        user_id=current.id,
        commit=True,
    )
    return {
        "id": tx.id,
        "transaction_type": tx.transaction_type,
        "quantity": tx.quantity,
        "status": "completed",
    }


@router.get("/inventory/transactions/list")
def list_transactions(limit: int = 60, db: Session = Depends(get_db)):
    rows = db.query(InventoryTransaction).order_by(InventoryTransaction.created_at.desc()).limit(min(limit, 200)).all()
    prods = {p.id: p for p in db.query(Product).all()}
    locs = {l.id: l.location_code for l in db.query(Location).all()}
    return [
        {
            "id": t.id,
            "sku": prods[t.product_id].sku if t.product_id in prods else "",
            "product_name": prods[t.product_id].name if t.product_id in prods else "",
            "transaction_type": t.transaction_type,
            "quantity": t.quantity,
            "source_location": locs.get(t.source_location_id),
            "destination_location": locs.get(t.destination_location_id),
            "reference_id": t.reference_id,
            "notes": t.notes,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }
        for t in rows
    ]


@router.post("/import/products-csv")
async def import_products_csv(
    file: UploadFile = File(...),
    commit_import: bool = Query(default=False),
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin", "warehouse_manager", "inventory_manager")),
):
    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV file must be UTF-8 encoded")

    reader = csv.DictReader(io.StringIO(text))
    required = {"sku", "name"}
    headers = set(reader.fieldnames or [])
    if not required.issubset(headers):
        raise HTTPException(status_code=400, detail=f"CSV missing required columns: {sorted(required - headers)}")

    existing_skus = {p.sku for p in db.query(Product).all()}
    preview = []
    errors = []
    imported = 0

    for idx, row in enumerate(reader, start=2):
        sku = (row.get("sku") or "").strip().upper()
        name = (row.get("name") or "").strip()
        if not sku or not name:
            errors.append(f"Row {idx}: missing sku or name")
            continue
        is_dup = sku in existing_skus
        preview.append({"row": idx, "sku": sku, "name": name, "category": row.get("category") or "General", "duplicate": is_dup})
        if commit_import and not is_dup:
            try:
                wt = float(row.get("weight") or 1.0)
                vol = float(row.get("volume") or 0.02)
            except ValueError:
                errors.append(f"Row {idx}: invalid numeric weight/volume")
                continue
            p = Product(
                sku=sku,
                name=name,
                category=(row.get("category") or "General").strip(),
                barcode=(row.get("barcode") or f"890777{idx:06d}").strip(),
                weight=max(0.01, wt),
                volume=max(0.001, vol),
                storage_requirements=(row.get("storage_requirements") or "ambient").strip(),
                min_stock=int(row.get("min_stock") or 20),
                max_stock=int(row.get("max_stock") or 400),
                reorder_point=int(row.get("reorder_point") or 50),
            )
            db.add(p)
            existing_skus.add(sku)
            imported += 1

    if commit_import:
        record_audit(db, "import.products_csv", "product", None, current.id, {"imported": imported, "errors": len(errors)})
        db.commit()

    return {
        "filename": file.filename,
        "columns": list(reader.fieldnames or []),
        "total_rows": len(preview),
        "duplicates": sum(1 for r in preview if r["duplicate"]),
        "imported": imported,
        "errors": errors,
        "preview": preview[:25],
    }
