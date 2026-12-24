"""Persistence helpers, DB critical alert dispatch, and lightweight sliding-window rate limiter."""
from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import FacilityStateKV, Notification

_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)


def check_rate_limit(key: str, max_hits: int = 20, window_s: float = 60.0) -> None:
    now = time.time()
    q = _RATE_BUCKETS[key]
    while q and now - q[0] > window_s:
        q.popleft()
    if len(q) >= max_hits:
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded for '{key}' ({max_hits}/{int(window_s)}s). Please wait and retry.",
        )
    q.append(now)


def save_facility_kv(db: Session, key: str, value: Any) -> None:
    row = db.query(FacilityStateKV).filter(FacilityStateKV.key == key).first()
    if row:
        row.value = value
    else:
        db.add(FacilityStateKV(key=key, value=value))


def load_facility_kv(db: Session, key: str, default: Any = None) -> Any:
    row = db.query(FacilityStateKV).filter(FacilityStateKV.key == key).first()
    return row.value if row is not None else default


def push_notification(
    db: Session,
    title: str,
    message: str,
    notification_type: str = "critical",
) -> None:
    db.add(
        Notification(
            user_id=None,
            title=title[:120],
            message=message,
            notification_type=notification_type,
        )
    )
