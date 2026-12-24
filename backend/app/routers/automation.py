import asyncio
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import User
from app.security import get_optional_user
from app.services.audit import record_audit
from app.services.automation import wcs_engine
from app.services.copilot import handle_copilot_query

router = APIRouter(tags=["automation"])

PRIVILEGED_ROLES = {"admin", "warehouse_manager", "operator"}


def _enforce_automation_role(user: User | None, allow_operator: bool = True) -> None:
    """When signed in, enforce RBAC on hardware/facility controls (Viewers/Analysts blocked)."""
    if user is None:
        return
    allowed = PRIVILEGED_ROLES if allow_operator else {"admin", "warehouse_manager"}
    if user.role not in allowed:
        raise HTTPException(
            status_code=403,
            detail=f"Role '{user.role}' cannot modify facility controls.",
        )


class ControlRequest(BaseModel):
    action: str  # start, pause, speed, estop, release_estop, reset
    speed: float | None = Field(default=None, ge=0.5, le=10.0)
    warehouse_id: int | None = None


class BlockAisleRequest(BaseModel):
    node_code: str
    blocked: bool = True


class ExceptionInjectRequest(BaseModel):
    kind: str  # blocked_aisle, temp_spike, weight_mismatch, heartbeat_timeout


class SystemsUpdateRequest(BaseModel):
    lights_on: bool | None = None
    lights_mode: str | None = None
    lights_brightness: int | None = Field(default=None, ge=0, le=100)
    conveyor_on: bool | None = None
    conveyor_speed: float | None = Field(default=None, ge=0.0, le=3.0)
    scanner_gate_on: bool | None = None
    dock_01_open: bool | None = None
    dock_02_open: bool | None = None
    dock_02_trailer_locked: bool | None = None
    hvac_on: bool | None = None
    cold_setpoint_c: float | None = Field(default=None, ge=2.0, le=8.0)
    charging_enabled: bool | None = None
    auto_charge_threshold_pct: int | None = Field(default=None, ge=15, le=45)
    auto_wave_enabled: bool | None = None
    traffic_mode: str | None = None
    fire_containment: bool | None = None
    zone_lights: dict[str, bool] | None = None
    override_interlock: bool = False


class CopilotQueryRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    warehouse_id: int = 1


class RobotControlRequest(BaseModel):
    action: str  # pause, resume, charge


@router.get("/automation/state")
def get_automation_state(warehouse_id: int | None = None):
    wcs_engine.ensure_initialized(warehouse_id or wcs_engine.warehouse_id)
    return wcs_engine.get_state()


@router.get("/automation/handover")
def get_shift_handover(warehouse_id: int | None = None):
    wcs_engine.ensure_initialized(warehouse_id or wcs_engine.warehouse_id)
    return wcs_engine.get_shift_handover()


@router.post("/automation/control")
def control_automation(
    payload: ControlRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user, allow_operator=(payload.action in {"estop", "pause", "start"}))
    if payload.warehouse_id:
        wcs_engine.ensure_initialized(payload.warehouse_id)
    else:
        wcs_engine.ensure_initialized(wcs_engine.warehouse_id)
    res = wcs_engine.set_control(payload.action, speed=payload.speed)
    if "error" in res:
        raise HTTPException(status_code=400, detail=res["error"])
    record_audit(
        db,
        f"automation.{payload.action}",
        "automation",
        wcs_engine.warehouse_id,
        user.id if user else None,
        {"speed": payload.speed},
    )
    db.commit()
    return res


@router.post("/automation/auto-wave")
def trigger_auto_wave(
    batch_size: int = 4,
    warehouse_id: int | None = None,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user)
    wcs_engine.ensure_initialized(warehouse_id or wcs_engine.warehouse_id)
    res = wcs_engine.dispatch_auto_wave(batch_size=max(1, min(20, batch_size)))
    record_audit(db, "automation.wave", "automation", wcs_engine.warehouse_id, user.id if user else None, res)
    db.commit()
    return res


@router.post("/automation/block-aisle")
def toggle_blocked_aisle(
    payload: BlockAisleRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user)
    res = wcs_engine.block_aisle(payload.node_code, blocked=payload.blocked)
    record_audit(db, "automation.block_aisle", "node", 0, user.id if user else None, payload.model_dump())
    db.commit()
    return res


@router.post("/automation/inject-exception")
def inject_exception(payload: ExceptionInjectRequest):
    return wcs_engine.inject_exception(payload.kind)


@router.post("/automation/exceptions/{exc_id}/resolve")
def resolve_exception(
    exc_id: str,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user)
    res = wcs_engine.resolve_exception(exc_id)
    if not res:
        raise HTTPException(status_code=404, detail="Exception not found")
    record_audit(db, "automation.exception_resolved", "exception", 0, user.id if user else None, {"exc_id": exc_id})
    db.commit()
    return res


@router.post("/automation/systems")
def update_facility_systems(
    payload: SystemsUpdateRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user, allow_operator=(not payload.override_interlock))
    raw = payload.model_dump(exclude_none=True)
    override = bool(raw.pop("override_interlock", False))
    res = wcs_engine.update_systems(raw, override_interlock=override)
    if "error" in res:
        raise HTTPException(status_code=409, detail=res["error"])
    record_audit(
        db,
        "automation.systems",
        "facility",
        wcs_engine.warehouse_id,
        user.id if user else None,
        {"updates": raw, "override": override},
    )
    db.commit()
    return res


@router.post("/automation/robot/{vehicle_code}")
def control_single_robot(
    vehicle_code: str,
    payload: RobotControlRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    _enforce_automation_role(user)
    res = wcs_engine.control_robot(vehicle_code, payload.action)
    if not res:
        raise HTTPException(status_code=404, detail=f"Robot '{vehicle_code}' not found")
    record_audit(
        db,
        f"automation.robot_{payload.action}",
        "vehicle",
        0,
        user.id if user else None,
        {"vehicle_code": vehicle_code},
    )
    db.commit()
    return res


@router.get("/automation/vda5050/{vehicle_code}")
def get_vda5050_payload(vehicle_code: str):
    data = wcs_engine.get_vda5050_state(vehicle_code)
    if not data:
        raise HTTPException(status_code=404, detail=f"Robot '{vehicle_code}' not found")
    return data


@router.post("/copilot/query")
def query_ops_copilot(
    payload: CopilotQueryRequest,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    return handle_copilot_query(payload.message, payload.warehouse_id, db, user=user)


@router.get("/automation/replay")
def get_replay_frames():
    wcs_engine.ensure_initialized(wcs_engine.warehouse_id)
    return {"frames": list(wcs_engine.replay_buffer)}


@router.websocket("/ws/automation")
async def automation_websocket(websocket: WebSocket):
    await websocket.accept()
    wcs_engine.ensure_initialized(wcs_engine.warehouse_id)
    wcs_engine.ensure_loop_running()
    queue: asyncio.Queue = asyncio.Queue(maxsize=4)
    wcs_engine._subscribers.add(queue)
    try:
        await websocket.send_json(wcs_engine.get_state())
        while True:
            try:
                data = await asyncio.wait_for(queue.get(), timeout=2.0)
                await websocket.send_json(data)
            except asyncio.TimeoutError:
                await websocket.send_json(wcs_engine.get_state())
    except WebSocketDisconnect:
        pass
    finally:
        wcs_engine._subscribers.discard(queue)
