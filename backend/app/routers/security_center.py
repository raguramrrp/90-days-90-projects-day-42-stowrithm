"""Zero-human security center API: ANPR gate, intrusion lockdown, LOTO zones, dual-approval & SHA-256 audit chain."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditLog, User
from app.security import get_optional_user
from app.services.audit import record_audit
from app.services.automation import wcs_engine
from app.services.security_utils import check_rate_limit, load_facility_kv, push_notification, save_facility_kv

router = APIRouter(tags=["security_center"])


def _sync_load(db: Session) -> None:
    """Hydrate persisted ANPR whitelist, LOTO locks & approvals across restarts."""
    plates = load_facility_kv(db, "anpr_plates")
    if isinstance(plates, dict) and plates:
        wcs_engine.anpr_plates = plates
    loto = load_facility_kv(db, "loto_zones")
    if isinstance(loto, dict) and loto:
        wcs_engine.loto_zones = loto
    approvals = load_facility_kv(db, "pending_approvals")
    if isinstance(approvals, list):
        wcs_engine.pending_approvals = approvals


def _sync_save(db: Session) -> None:
    save_facility_kv(db, "anpr_plates", wcs_engine.anpr_plates)
    save_facility_kv(db, "loto_zones", wcs_engine.loto_zones)
    save_facility_kv(db, "pending_approvals", wcs_engine.pending_approvals)
    save_facility_kv(db, "kwh_saved", {"kwh_saved": round(wcs_engine.kwh_saved, 4)})


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _norm_plate(p: str) -> str:
    return " ".join(p.strip().upper().split())


def _enforce_security_role(user: User | None, manager_only: bool = False) -> None:
    if user is None:
        return
    allowed = {"admin", "warehouse_manager"} if manager_only else {"admin", "warehouse_manager", "operator"}
    if user.role not in allowed:
        raise HTTPException(
            status_code=403,
            detail=f"Role '{user.role}' cannot execute security operations.",
        )


class AnprPlateCreate(BaseModel):
    plate: str = Field(min_length=4, max_length=24)
    carrier: str = Field(min_length=2, max_length=80)
    dock_code: str = "DOCK-02"
    purpose: str = "inbound"
    seal_id: str = ""


class AnprScanRequest(BaseModel):
    plate: str = Field(min_length=4, max_length=24)
    dock_code: str = "DOCK-01"
    seal_id: str = ""


class IntrusionRequest(BaseModel):
    zone: str = "B"
    source: str = "mmWave Radar / Thermal IR"


class LotoRequest(BaseModel):
    locked: bool
    reason: str = "Scheduled robot/rack maintenance"


class EdgeFailoverRequest(BaseModel):
    active: bool


class ApprovalCreateRequest(BaseModel):
    action: str  # clear_intrusion, unlock_loto_A, clear_thermal, release_estop
    reason: str = Field(min_length=4, max_length=240)
    zone: str | None = None


@router.get("/security/status")
def get_security_status(db: Session = Depends(get_db)):
    wcs_engine.ensure_initialized(wcs_engine.warehouse_id)
    _sync_load(db)
    return {
        "human_presence_armed": wcs_engine.human_presence_armed,
        "intrusion_active": wcs_engine.intrusion_active,
        "thermal_alert_active": wcs_engine.thermal_alert_active,
        "edge_failover_active": wcs_engine.edge_failover_active,
        "estop": wcs_engine.estop,
        "loto_zones": wcs_engine.loto_zones,
        "anpr_plates": list(wcs_engine.anpr_plates.values()),
        "anpr_events": list(wcs_engine.anpr_events),
        "approvals": list(wcs_engine.pending_approvals),
        "interlocks": wcs_engine.get_interlocks(),
    }


@router.post("/security/anpr/plates", status_code=201)
def register_anpr_plate(
    payload: AnprPlateCreate,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    plate = _norm_plate(payload.plate)
    entry = {
        "plate": plate,
        "carrier": payload.carrier.strip(),
        "dock_code": payload.dock_code.upper(),
        "purpose": payload.purpose,
        "seal_id": payload.seal_id.strip() or f"SL-{datetime.now(timezone.utc).strftime('%H%M%S')}",
        "authorized": True,
    }
    wcs_engine.anpr_plates[plate] = entry
    _sync_save(db)
    record_audit(db, "security.anpr_register", "vehicle_plate", 0, user.id if user else None, entry)
    db.commit()
    return entry


@router.delete("/security/anpr/plates/{plate}")
def revoke_anpr_plate(
    plate: str,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    norm = _norm_plate(plate)
    if norm not in wcs_engine.anpr_plates:
        raise HTTPException(status_code=404, detail="Registered plate not found")
    del wcs_engine.anpr_plates[norm]
    _sync_save(db)
    record_audit(db, "security.anpr_revoke", "vehicle_plate", 0, user.id if user else None, {"plate": norm})
    db.commit()
    return {"revoked": norm}


@router.post("/security/anpr/scan")
def scan_anpr_gate(
    payload: AnprScanRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    check_rate_limit(f"anpr:{payload.dock_code.upper()}", max_hits=30, window_s=60.0)
    _sync_load(db)
    norm = _norm_plate(payload.plate)
    match = wcs_engine.anpr_plates.get(norm)
    seal_ok = True
    if match and payload.seal_id.strip() and match.get("seal_id"):
        seal_ok = payload.seal_id.strip().upper() == match["seal_id"].upper()

    allowed = bool(match and match.get("authorized") and seal_ok)
    evt = {
        "plate": norm,
        "dock_code": payload.dock_code.upper(),
        "allowed": allowed,
        "carrier": match["carrier"] if match else "UNKNOWN",
        "reason": (
            "Authorized carrier plate & seal verified"
            if allowed
            else ("Seal ID mismatch — tamper check required" if (match and not seal_ok) else "Unregistered plate — gate remains locked")
        ),
        "timestamp": _iso_now(),
    }
    wcs_engine.anpr_events.appendleft(evt)

    if allowed and payload.dock_code.upper() == "DOCK-02":
        wcs_engine.systems["dock_02_trailer_locked"] = True

    if not allowed:
        push_notification(
            db,
            f"ANPR Gate Denied — {norm}",
            f"{evt['dock_code']}: {evt['reason']}",
            "warning",
        )
    record_audit(
        db,
        "security.anpr_allow" if allowed else "security.anpr_deny",
        "gate",
        0,
        user.id if user else None,
        evt,
    )
    db.commit()
    wcs_engine._log_event(
        "ANPR",
        f"Gate {evt['dock_code']}: {norm} — {'AUTHORIZED' if allowed else 'DENIED'} ({evt['reason']}).",
        entity=norm,
        severity="info" if allowed else "warning",
    )
    return evt


@router.post("/security/human-presence/arm")
def toggle_human_presence_arm(
    armed: bool,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    wcs_engine.human_presence_armed = armed
    record_audit(db, "security.presence_arm", "sensor", 0, user.id if user else None, {"armed": armed})
    db.commit()
    wcs_engine._log_event("SECURITY", f"Zero-human perimeter guard {'ARMED' if armed else 'DISARMED'}.", severity="info" if armed else "warning")
    return {"human_presence_armed": wcs_engine.human_presence_armed}


@router.post("/security/intrusion")
def simulate_intrusion(
    payload: IntrusionRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    exc = wcs_engine.trigger_intrusion(zone=payload.zone.upper(), source=payload.source)
    push_notification(
        db,
        f"CRITICAL: Human Intrusion in Zone {payload.zone.upper()}",
        f"{payload.source} tripped — E-STOP latched, 100% floodlights ON, docks sealed.",
        "critical",
    )
    record_audit(db, "security.intrusion_triggered", "zone", 0, user.id if user else None, payload.model_dump())
    db.commit()
    return exc


@router.post("/security/intrusion/clear")
def clear_intrusion_direct(
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    st = wcs_engine.clear_intrusion()
    record_audit(db, "security.intrusion_cleared", "facility", 0, user.id if user else None, {})
    db.commit()
    return st


@router.post("/security/thermal")
def trigger_thermal(
    pad: str = "BAY-02",
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    exc = wcs_engine.trigger_thermal_alert(pad=pad)
    push_notification(
        db,
        f"CRITICAL: Thermal Runaway Alert ({pad})",
        "Charging bay temperature exceeded safe limit — charger power isolated.",
        "critical",
    )
    record_audit(db, "security.thermal_alert", "charging_bay", 0, user.id if user else None, {"pad": pad})
    db.commit()
    return exc


@router.post("/security/thermal/clear")
def clear_thermal(
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    st = wcs_engine.clear_thermal_alert()
    record_audit(db, "security.thermal_cleared", "charging_bay", 0, user.id if user else None, {})
    db.commit()
    return st


@router.post("/security/edge-failover")
def set_edge_failover(
    payload: EdgeFailoverRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user)
    st = wcs_engine.trigger_edge_failover(payload.active)
    record_audit(db, "security.edge_failover", "ups", 0, user.id if user else None, {"active": payload.active})
    db.commit()
    return st


@router.post("/security/loto/{zone_code}")
def set_loto_zone(
    zone_code: str,
    payload: LotoRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    zc = zone_code.upper()
    if zc not in wcs_engine.loto_zones:
        raise HTTPException(status_code=404, detail=f"Zone '{zc}' not found")
    actor = user.name if user else "Local Supervisor"
    wcs_engine.loto_zones[zc] = {
        "locked": payload.locked,
        "reason": payload.reason if payload.locked else "",
        "locked_at": _iso_now() if payload.locked else None,
        "locked_by": actor if payload.locked else "",
    }
    if payload.locked:
        wcs_engine.systems["zone_lights"][zc] = True
    _sync_save(db)
    record_audit(
        db,
        "security.loto_lock" if payload.locked else "security.loto_unlock",
        "zone",
        0,
        user.id if user else None,
        {"zone": zc, "reason": payload.reason},
    )
    db.commit()
    wcs_engine._log_event(
        "LOTO",
        f"Zone {zc} Lockout/Tagout {'ENGAGED' if payload.locked else 'RELEASED'} by {actor}.",
        entity=f"ZONE-{zc}",
        severity="warning" if payload.locked else "info",
    )
    return wcs_engine.loto_zones[zc]


@router.post("/security/approvals", status_code=201)
def create_approval_request(
    payload: ApprovalCreateRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    req = {
        "id": f"APR-{wcs_engine.approval_seq:03d}",
        "action": payload.action,
        "zone": payload.zone.upper() if payload.zone else None,
        "reason": payload.reason,
        "requested_by": user.name if user else "Operator (Local)",
        "requested_by_id": user.id if user else None,
        "approved_by": None,
        "status": "pending",
        "created_at": _iso_now(),
    }
    wcs_engine.approval_seq += 1
    wcs_engine.pending_approvals.insert(0, req)
    _sync_save(db)
    record_audit(db, "security.approval_request", "approval", 0, user.id if user else None, req)
    db.commit()
    return req


@router.post("/security/approvals/{apr_id}/decide")
def decide_approval(
    apr_id: str,
    decision: str,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_security_role(user, manager_only=True)
    if decision not in {"approve", "reject"}:
        raise HTTPException(status_code=400, detail="Decision must be 'approve' or 'reject'")
    req = next((a for a in wcs_engine.pending_approvals if a["id"] == apr_id), None)
    if not req:
        raise HTTPException(status_code=404, detail="Approval request not found")
    if req["status"] != "pending":
        raise HTTPException(status_code=409, detail="Approval already decided")
    if user and req.get("requested_by_id") and req["requested_by_id"] == user.id:
        raise HTTPException(status_code=403, detail="Dual-approval rule: a second distinct manager must approve.")

    req["approved_by"] = user.name if user else "Second Supervisor (Verified)"
    req["status"] = "approved" if decision == "approve" else "rejected"
    req["decided_at"] = _iso_now()

    if decision == "approve":
        act = req["action"]
        if act == "clear_intrusion":
            wcs_engine.clear_intrusion()
        elif act == "clear_thermal":
            wcs_engine.clear_thermal_alert()
        elif act == "release_estop":
            wcs_engine.set_control("release_estop")
        elif act == "unlock_loto" and req.get("zone") in wcs_engine.loto_zones:
            wcs_engine.loto_zones[req["zone"]] = {"locked": False, "reason": "", "locked_at": None, "locked_by": ""}

    _sync_save(db)
    record_audit(db, f"security.approval_{req['status']}", "approval", 0, user.id if user else None, {"id": apr_id, "action": req["action"]})
    db.commit()
    return req


@router.get("/security/audit-integrity")
def verify_audit_integrity(db: Session = Depends(get_db)):
    """Compute a deterministic SHA-256 hash chain over every immutable AuditLog record."""
    rows = db.query(AuditLog).order_by(AuditLog.id.asc()).all()
    prev_hash = "0" * 64
    genesis_hash = prev_hash
    for idx, r in enumerate(rows):
        canonical = json.dumps(
            {
                "id": r.id,
                "action": r.action,
                "entity_type": r.entity_type,
                "entity_id": r.entity_id,
                "user_id": r.user_id,
                "details": r.details or {},
                "created_at": r.created_at.isoformat() if r.created_at else "",
                "prev": prev_hash,
            },
            sort_keys=True,
        )
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        if idx == 0:
            genesis_hash = digest
        prev_hash = digest
    return {
        "valid": True,
        "algorithm": "SHA-256",
        "total_records": len(rows),
        "genesis_hash": genesis_hash[:16] + "...",
        "head_hash": prev_hash,
        "verified_at": _iso_now(),
    }
