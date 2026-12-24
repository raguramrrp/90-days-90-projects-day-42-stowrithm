from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import AuditLog, Notification, User
from app.security import (
    create_access_token,
    get_current_user,
    get_optional_user,
    hash_password,
    require_roles,
    verify_password,
)
from app.services.audit import record_audit
from app.services.security_utils import check_rate_limit

router = APIRouter(tags=["auth"])


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=4)


class UserCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8)
    role: str = Field(default="viewer")


class UserUpdateRequest(BaseModel):
    name: str | None = None
    role: str | None = None
    active: bool | None = None


VALID_ROLES = {"admin", "warehouse_manager", "inventory_manager", "analyst", "operator", "viewer"}


def _serialize_user(u: User) -> dict:
    return {
        "id": u.id,
        "name": u.name,
        "email": u.email,
        "role": u.role,
        "active": u.active,
        "created_at": u.created_at.isoformat() if u.created_at else None,
    }


@router.post("/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    check_rate_limit(f"login:{payload.email.lower().strip()}", max_hits=15, window_s=60.0)
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if not user or not user.active or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    token = create_access_token(subject=str(user.id), role=user.role, extra={"name": user.name})
    record_audit(db, "auth.login", "user", user.id, user.id, {"email": user.email})
    db.commit()
    return {"access_token": token, "token_type": "bearer", "user": _serialize_user(user)}


@router.get("/auth/me")
def get_me(user: User = Depends(get_current_user)):
    return _serialize_user(user)


@router.get("/users")
def list_users(
    db: Session = Depends(get_db),
    _current: User = Depends(require_roles("admin", "warehouse_manager")),
):
    rows = db.query(User).order_by(User.id).all()
    return [_serialize_user(u) for u in rows]


@router.post("/users", status_code=201)
def create_user(
    payload: UserCreateRequest,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin")),
):
    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=400, detail="Invalid role specified")
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="Account email already exists")
    u = User(
        name=payload.name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        active=True,
    )
    db.add(u)
    db.flush()
    record_audit(db, "user.create", "user", u.id, current.id, {"email": email, "role": payload.role})
    db.commit()
    db.refresh(u)
    return _serialize_user(u)


@router.patch("/users/{user_id}")
def update_user(
    user_id: int,
    payload: UserUpdateRequest,
    db: Session = Depends(get_db),
    current: User = Depends(require_roles("admin")),
):
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found")
    if payload.name is not None:
        u.name = payload.name.strip()
    if payload.role is not None:
        if payload.role not in VALID_ROLES:
            raise HTTPException(status_code=400, detail="Invalid role")
        u.role = payload.role
    if payload.active is not None:
        u.active = payload.active
    record_audit(db, "user.update", "user", u.id, current.id, payload.model_dump(exclude_none=True))
    db.commit()
    db.refresh(u)
    return _serialize_user(u)


@router.get("/notifications")
def list_notifications(db: Session = Depends(get_db), current: User | None = Depends(get_optional_user)):
    q = db.query(Notification)
    if current:
        q = q.filter((Notification.user_id == current.id) | (Notification.user_id == None))  # noqa: E711
    rows = q.order_by(Notification.created_at.desc()).limit(50).all()
    return [
        {
            "id": n.id,
            "title": n.title,
            "message": n.message,
            "notification_type": n.notification_type,
            "read": n.read_at is not None,
            "read_at": n.read_at.isoformat() if n.read_at else None,
            "created_at": n.created_at.isoformat() if n.created_at else None,
        }
        for n in rows
    ]


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int, db: Session = Depends(get_db)):
    n = db.query(Notification).filter(Notification.id == notif_id).first()
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found")
    n.read_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": n.id, "read": True}


@router.post("/notifications/read-all")
def mark_all_read(db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    db.query(Notification).filter(Notification.read_at == None).update({"read_at": now})  # noqa: E711
    db.commit()
    return {"status": "ok"}


@router.get("/audit-logs")
def list_audit_logs(limit: int = 80, action: str | None = None, db: Session = Depends(get_db)):
    q = db.query(AuditLog)
    if action:
        q = q.filter(AuditLog.action.ilike(f"%{action}%"))
    rows = q.order_by(AuditLog.created_at.desc()).limit(min(limit, 200)).all()
    users = {u.id: u.name for u in db.query(User).all()}
    return [
        {
            "id": a.id,
            "user_name": users.get(a.user_id, "System / Local"),
            "action": a.action,
            "entity_type": a.entity_type,
            "entity_id": a.entity_id,
            "details": a.details,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in rows
    ]
