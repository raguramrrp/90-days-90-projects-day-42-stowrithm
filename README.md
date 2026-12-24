# STOWRITHM — Intelligent Warehouse Slotting & Fulfilment Optimization Platform

**Day 42** of the **90 Days – 90 Projects Challenge**

STOWRITHM is a full-stack warehouse intelligence, optimization, and execution platform that solves a real industrial operations problem: **poor SKU placement increases picking travel distance, fulfilment time, labour cost, and congestion**.

Using real order-line history, inventory availability, physical storage constraints, and a directed warehouse aisle graph, STOWRITHM computes globally optimal product-to-bin assignments with **Google OR-Tools CP-SAT**, visualizes the facility in an interactive **Three.js 3D Warehouse Command View**, plans shortest pick paths using **A\* / Dijkstra + 2-opt**, and executes approved relocations transactionally with full audit logging.

> **Operational Telemetry Note:** When no physical warehouse equipment or WMS hardware is connected, STOWRITHM runs in **Planning Mode** against its local database dataset. All calculated distance reductions, pick times, and vehicle task plans are clearly distinguished from live telemetry.

---

## Key Features

- **Interactive 3D Warehouse Command View** — Fully enclosed 4-wall + roof Three.js facility (`Exterior`, `Cutaway`, wall-clamped `Inside`, `Dock`, `Top`), live 60fps autonomous robot fleet with A\* path ribbons, scrolling rubber belt conveyor + laser scan arch, motorized animated roll-up dock doors, rooftop HVAC turbines, docked carrier **`TN 72 CA 0514`**, WebGL-to-2D fallback, and keyboard shortcuts (`Space`, `L`, `R`, `Ctrl+K`, `Alt+A`).
- **Live 8-Camera Fixed Angled CCTV Wall (`/cameras`)** — 8 physical mounted security cameras (`CAM-01`–`CAM-08`) rendered simultaneously via a single shared WebGL context (`All 8 Wall 4×2`, `Quad 2×2`, fixed `Angled Focus`, `IR Night` mode, and `Auto-Patrol 8s`).
- **Autonomous WCS Control Center (`/automation`)** — Real-time WebSocket fleet dispatch, VDA 5050 v2.0 payloads, facility controls (lights/Lights-Out, conveyor speed, laser scan gate, Dock 01/02, HVAC/chiller, charging pads, per-zone lighting, auto-charge threshold, traffic mode, fire containment), live energy telemetry (`kW` & `kWh saved`), safety interlocks, shift replay scrubber, and shift handover export.
- **Zero-Human Security & Resilience Center (`/security`)** — Persistent ANPR carrier plate & seal verification (`TN 72 CA 0514`), human-presence intrusion lockdown, lithium-ion thermal charging protection, Edge UPS failover, per-zone Lockout/Tagout (LOTO), dual-approval overrides, rate limiting on login/ANPR endpoints, automatic critical DB notification push, and **SHA-256 tamper-evident audit hash-chain verifier**.
- **Yard, Inbound ASN & Outbound Dispatch (`/docks`)** — Constraint-aware smart inbound putaway directly into DB inventory, outbound order lifecycle (`pending → picking → packed → dispatched → completed`), autonomous wave release, and downloadable JSON shipping manifests.
- **Local Operations Copilot (`Alt+A`) & Command Palette (`Ctrl+K`)** — Zero-paid-API natural-language operational query and guarded WCS command drawer backed by live database tables and RBAC.
- **OR-Tools CP-SAT Slot Optimization Engine** — Global integer assignment balancing demand frequency, picking/dispatch proximity, capacity fit, accessibility, congestion, and relocation disruption across 4 strategies plus non-destructive **What-If Comparison**.
- **Demand Intelligence, Pick-Path Routing & Inventory** — ABC × XYZ matrix, market-basket affinity (Support, Confidence, Lift), exponential smoothing forecasts, **A\* / Dijkstra + 2-opt** routing, barcode scanner, atomic relocation transactions, and 6-role JWT RBAC.

---

## Screenshot

![STOWRITHM Warehouse Command View](screenshots/dashboard.png)

---

## Architecture Overview

```
Browser (React 18 + TypeScript + Vite + Tailwind + Three.js/R3F + Recharts)
        │  REST / JSON + JWT Bearer Auth
        ▼
FastAPI Backend (Python 3.12 + Pydantic v2 + SQLAlchemy 2.0 + Alembic)
        ├── Optimization Engine  (Google OR-Tools CP-SAT)
        ├── Routing Engine       (A* / Dijkstra / 2-Opt on Aisle Graph)
        ├── Demand Intelligence  (ABC/XYZ, Affinity Lift, Exp. Smoothing)
        └── Inventory & Audit    (Atomic DB Transactions)
        │
        ▼
SQLite (local zero-config) / PostgreSQL (production via DATABASE_URL)
```

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS, React Router v7, TanStack Query, Zustand, Recharts, Lucide Icons
- **3D Visualization:** Three.js, React Three Fiber, Drei
- **Backend:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic, PyJWT
- **Optimization & Analytics:** Google OR-Tools 9.15, NumPy, Pandas, SciPy, scikit-learn
- **Database:** SQLite (default local) / PostgreSQL (Docker Compose included)
- **Testing:** Pytest, HTTPX, TypeScript strict build (`tsc -b && vite build`)

---

## Directory Structure

```
90-days-90-projects-day-42-stowrithm/
├── backend/
│   ├── alembic/                  # Alembic migration environment
│   ├── app/
│   │   ├── routers/              # auth, warehouse, inventory, intelligence, operations
│   │   ├── services/             # optimizer, routing, demand, inventory_service, replenishment, audit
│   │   ├── config.py             # Environment configuration
│   │   ├── database.py           # SQLAlchemy engine (SQLite + PostgreSQL)
│   │   ├── main.py               # FastAPI entrypoint & lifespan seeding
│   │   ├── models.py             # Full relational schema (24+ tables)
│   │   ├── security.py           # scrypt hashing + JWT + RBAC guards
│   │   └── seed.py               # Deterministic planning dataset initializer
│   ├── tests/
│   │   └── test_stowrithm.py     # 11 automated backend tests
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/           # Layout, Warehouse3D, WarehouseMap2D
│   │   ├── pages/                # 14 complete pages covering all 28 routes
│   │   ├── api.ts                # Fetch client with JWT injection
│   │   ├── store.ts              # Zustand global state
│   │   └── App.tsx               # React Router configuration
│   ├── Dockerfile
│   └── package.json
├── docs/                         # Technical documentation suite
├── data/README.md                # Dataset provenance & schema notes
├── setup.bat                     # Automated Windows setup
├── run.bat                       # Windows launcher (API + UI)
├── test.bat                      # Automated test runner
├── docker-compose.yml            # PostgreSQL + FastAPI + Nginx stack
├── .env.example
├── QUICKSTART.md
├── DEMO_SCRIPT.md
└── LICENSE
```

---

## Windows Installation & Quick Start

See [QUICKSTART.md](QUICKSTART.md) for full details.

```powershell
# 1. Run automated setup
.\setup.bat

# 2. Launch API (8000) and UI (5173)
.\run.bat

# 3. Run automated verification suite
.\test.bat
```

---

## Environment Variables

Copy `.env.example` to `.env`:
- `DATABASE_URL` — Defaults to SQLite (`sqlite:///./data/stowrithm.db`). Switch to PostgreSQL (`postgresql+psycopg2://...`) for production.
- `SECRET_KEY` — Replace with a strong random secret before deployment.
- `CORS_ORIGINS` — Allowed frontend origins.
- `ALLOW_AUTO_SEED` — Initializes the deterministic planning dataset on first launch if database is empty.

---

## Verified Baseline Results (Local Dataset)

Measured from the deterministic seeded dataset (`40 SKUs`, `192 storage locations`, `440 orders`, `90-day window`):
- **Solver:** Google OR-Tools CP-SAT (`seed=42`, reproducible)
- **Relocations Recommended:** `18`
- **Hard Constraint Violations Prevented:** `2,632`
- **Weighted Weekly Pick Travel (Est.):** `4,027.7 m` → `2,400.5 m` (**40.4% estimated reduction**)
- **Unassigned SKUs:** `0`

---

## Testing Status

| Check | Command | Status |
|-------|---------|--------|
| Backend pytest suite (11 tests) | `backend\.venv\Scripts\pytest.exe` | **PASS (11/11)** |
| Frontend Vitest suite (1 test) | `npm test` | **PASS (1/1)** |
| Frontend TypeScript + Vite production build | `npm run build` | **PASS** |
| Database seed & OR-Tools baseline verification | Python CLI verification | **PASS** |
| Live FastAPI HTTP probe (`/health`, `/dashboard/overview`) | In-process uvicorn probe | **PASS** |

---

## Known Limitations

- No live WMS, barcode scanner, or PLC/AGV telemetry hardware is connected; all fleet tasks operate in `planned_only` mode.
- Local SQLite database is used by default for zero-config Windows launch; PostgreSQL is provided via `docker-compose.yml`.
- 3D vehicles and racks use detailed procedural Three.js engineering geometry rather than external licensed GLB/GLTF files.

---

## Resume Keywords & Learning Outcomes

`Operations Research` · `Google OR-Tools CP-SAT` · `FastAPI` · `React Three Fiber` · `Three.js` · `A* Pathfinding` · `2-Opt Routing` · `ABC/XYZ Analysis` · `Market-Basket Affinity` · `SQLAlchemy 2.0` · `PostgreSQL` · `RBAC / JWT` · `Docker` · `Transactional Inventory Systems`

---

## License

MIT License — see [LICENSE](LICENSE).
