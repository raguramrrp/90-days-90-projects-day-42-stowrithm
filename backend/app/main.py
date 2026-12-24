from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import get_settings
from app.database import Base, SessionLocal, engine
from app.routers import auth, automation, dock_ops, intelligence, inventory, operations, security_center, warehouse
from app.seed import seed_database
from app.seed_extra_warehouses import ensure_additional_warehouses

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    if settings.ALLOW_AUTO_SEED:
        db = SessionLocal()
        try:
            seed_database(db, force=False)
            ensure_additional_warehouses(db)
        finally:
            db.close()
    yield


app = FastAPI(
    title="STOWRITHM API",
    version=settings.APP_VERSION,
    description="Intelligent Warehouse Slotting, Inventory Placement & Fulfilment Optimization Platform",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "STOWRITHM",
        "version": settings.APP_VERSION,
        "database": "sqlite" if settings.is_sqlite else "postgresql",
        "telemetry_mode": "planning_dataset",
    }


prefix = settings.API_V1_PREFIX
app.include_router(auth.router, prefix=prefix)
app.include_router(warehouse.router, prefix=prefix)
app.include_router(inventory.router, prefix=prefix)
app.include_router(intelligence.router, prefix=prefix)
app.include_router(operations.router, prefix=prefix)
app.include_router(automation.router, prefix=prefix)
app.include_router(dock_ops.router, prefix=prefix)
app.include_router(security_center.router, prefix=prefix)
