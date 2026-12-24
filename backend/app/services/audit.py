from sqlalchemy.orm import Session
from app.models import AuditLog, Notification


def record_audit(
    db: Session,
    action: str,
    entity_type: str,
    entity_id: str | int | None = None,
    user_id: int | None = None,
    details: dict | None = None,
) -> AuditLog:
    entry = AuditLog(
        user_id=user_id,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details=details or {},
    )
    db.add(entry)
    return entry


def push_notification(
    db: Session,
    title: str,
    message: str,
    notification_type: str = "info",
    user_id: int | None = None,
) -> Notification:
    note = Notification(
        user_id=user_id,
        title=title,
        message=message,
        notification_type=notification_type,
    )
    db.add(note)
    return note
