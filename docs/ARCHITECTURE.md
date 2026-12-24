# STOWRITHM — Architecture Documentation

```mermaid
flowchart LR
    UI["React + TypeScript + Vite\n(Three.js 3D + Recharts)"]
    API["FastAPI Backend\n(REST + JWT RBAC)"]
    OPT["OR-Tools CP-SAT\nSlot Optimizer"]
    RT["Aisle-Graph Router\n(A* / Dijkstra / 2-Opt)"]
    DM["Demand Engine\n(ABC/XYZ + Affinity + Forecast)"]
    DB[("SQLite / PostgreSQL\nSQLAlchemy 2.0")]

    UI -->|JSON / JWT| API
    API --> OPT
    API --> RT
    API --> DM
    OPT --> DB
    RT --> DB
    DM --> DB
    API --> DB
```

## Backend API Groups (`/api/v1`)

- **Auth & Admin:** `POST /auth/login`, `GET /auth/me`, `GET/POST/PATCH /users`, `GET/POST /notifications`, `GET /audit-logs`
- **Warehouse & Scene:** `GET/PATCH /warehouses`, `GET /dashboard/overview`, `GET /warehouse/scene`, `GET/POST/PATCH /zones`, `GET /racks`, `GET/PATCH /locations`, `PATCH /graph/edges/{id}`
- **Inventory & Products:** `GET/POST/PATCH /products`, `GET /products/{id}`, `GET /products/barcode/{code}`, `GET /inventory`, `POST /inventory/move`, `GET /inventory/transactions/list`, `POST /import/products-csv`
- **Demand & Optimization:** `GET /demand/metrics`, `POST /demand/recompute`, `GET /demand/affinity`, `POST /optimization/run`, `POST /optimization/compare`, `GET /optimization/runs`, `GET /optimization/runs/{id}`
- **Operations & Analytics:** `POST /routes/pick-plan`, `GET /vehicles`, `POST/PATCH /vehicles/tasks`, `GET/POST /replenishment`, `GET/POST /execution/plans`, `POST /execution/plans/{id}/action`, `POST /execution/relocations/{id}/confirm`, `GET /analytics/summary`
