# STOWRITHM — Autonomous Warehouse Slotting, 3D Digital Twin & Security WCS

STOWRITHM is a full-stack warehouse intelligence, optimization, and autonomous control platform designed to minimize picking travel distance, automate zero-human operations, enforce physical/operational safety interlocks, and monitor facilities across 8 live fixed-angle security camera feeds.

---

## Platform Showcase (16:9)

### 1. Operations Cockpit & 3D Cutaway Twin (`/warehouse`)
![STOWRITHM Operations Cockpit and 3D Warehouse Twin](screenshots/01-warehouse-overview.png)

### 2. Live 8-Camera Fixed Angled CCTV Wall (`/cameras`)
![STOWRITHM Live 8-Camera Fixed Angled CCTV Wall](screenshots/02-live-cameras.png)

### 3. Autonomous WCS Control Center (`/automation`)
![STOWRITHM Autonomous WCS Control Center](screenshots/03-automation-wcs.png)

### 4. Zero-Human Security & Resilience Center (`/security`)
![STOWRITHM Zero-Human Security Center](screenshots/04-security-center.png)

### 5. Yard, Inbound ASN & Outbound Docks (`/docks`)
![STOWRITHM Yard and Docks Management](screenshots/05-yard-docks.png)

### 6. OR-Tools CP-SAT Smart Placement (`/optimization`)
![STOWRITHM OR-Tools Slot Optimization](screenshots/06-optimization.png)

---

## Core Capabilities

- **Interactive 3D Digital Twin (`/warehouse`):** Enclosed 4-wall + roof Three.js facility (`Exterior`, `Cutaway`, wall-clamped `Inside`, `Dock`, `Top`), 60fps autonomous robot fleet with A\* path ribbons, scrolling rubber belt conveyor with laser scan arch, smoothly animated roll-up dock doors, rooftop HVAC turbines, docked carrier **`TN 72 CA 0514`**, WebGL-to-2D fallback, and keyboard shortcuts (`Space`, `L`, `R`, `Ctrl+K`, `Alt+A`).
- **Live 8-Camera Fixed Angled CCTV Wall (`/cameras`):** 8 physical mounted security cameras (`CAM-01`–`CAM-08`) rendered simultaneously via a single shared WebGL context (`All 8 Wall 4×2`, `Quad 2×2`, fixed `Angled Focus`, `IR Night` mode, and `Auto-Patrol 8s`).
- **Autonomous WCS Control Center (`/automation`):** Real-time WebSocket dispatch, VDA 5050 v2.0 payloads, lighting/Lights-Out controls, conveyor speed & laser gate, Dock 01/02, HVAC/chiller, charging pads, per-zone lighting, auto-charge threshold, traffic mode, fire containment, live energy telemetry (`kW` & `kWh saved`), safety interlocks, shift replay scrubber, and shift handover JSON export.
- **Zero-Human Security & Resilience Center (`/security`):** Persistent ANPR plate & seal verification (`TN 72 CA 0514`), human-presence intrusion lockdown, lithium-ion thermal charging protection, Edge UPS failover, per-zone Lockout/Tagout (LOTO), dual-approval overrides, sliding-window rate limiting on login/ANPR endpoints, automatic critical DB notifications, and **SHA-256 tamper-evident audit hash-chain verification**.
- **Yard, Inbound ASN & Outbound Dispatch (`/docks`):** Constraint-aware auto-putaway into DB inventory, full outbound order lifecycle (`pending → picking → packed → dispatched → completed`), autonomous wave release, and downloadable JSON shipping manifests.
- **Local Operations Copilot (`Alt+A`) & Command Palette (`Ctrl+K`):** Zero-paid-API operational query and guarded WCS command interface backed by live database tables and RBAC.
- **Optimization, Demand & Routing Engines:** Deterministic **Google OR-Tools CP-SAT** slot optimization, hard-constraint checks (weight, volume, temperature, hazmat, fragile), ABC × XYZ segmentation, market-basket affinity, exponential smoothing forecasts, **A\* / Dijkstra + 2-opt** pick-path routing, barcode scanning, and atomic relocation execution.

---

## Architecture

```text
Browser (React 18 · TypeScript · Vite · Tailwind · Three.js/R3F · Recharts)
        │  REST / JSON + WebSocket (/api/v1/ws/automation) + JWT Auth
        ▼
FastAPI Backend (Python 3.12 · Pydantic v2 · SQLAlchemy 2.0 · Alembic)
        ├── Optimization Engine   (Google OR-Tools CP-SAT)
        ├── Autonomous WCS Engine (VDA 5050 v2.0 · Interlocks · Energy)
        ├── Security Center       (ANPR · LOTO · Dual-Approval · SHA-256 Chain)
        ├── Routing Engine        (A* / Dijkstra / 2-Opt on Aisle Graph)
        ├── Ops Copilot           (Local Live-DB Query & Command Engine)
        └── Dock & Inventory      (Atomic Transactions · Audit Trail)
        │
        ▼
SQLite (local zero-config) / PostgreSQL (production via DATABASE_URL)
```

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS, React Router v7, TanStack Query, Zustand, Recharts, Lucide Icons, `html5-qrcode`
- **3D & Vision Wall:** Three.js, React Three Fiber, Drei (single-context scissor multi-camera rendering)
- **Backend:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic, PyJWT, WebSockets
- **Optimization & Analytics:** Google OR-Tools, NumPy, Pandas, SciPy, scikit-learn
- **Infrastructure:** Docker, Docker Compose, PostgreSQL / SQLite

---

## Quick Start (Windows)

See [QUICKSTART.md](QUICKSTART.md) for manual instructions.

```powershell
# 1. Setup virtual environment, dependencies & .env
.\setup.bat

# 2. Launch API (8000) and UI (5173)
.\run.bat

# 3. Run automated tests
.\test.bat
```

## Environment Variables

Copy `.env.example` to `.env` and configure securely before non-local deployment:
- `DATABASE_URL` — SQLite local default or PostgreSQL DSN for production.
- `SECRET_KEY` — Strong random JWT signing key (never commit real secrets).
- `CORS_ORIGINS` — Allowed frontend origins.
- `ALLOW_AUTO_SEED` — Initializes baseline dataset on first empty DB start.

---

## Verification Status

| Check | Status |
|-------|--------|
| Backend `pytest` suite (`17` tests) | **PASS (17/17)** |
| Frontend Vitest suite (`1` test) | **PASS (1/1)** |
| Frontend `tsc -b && vite build` | **PASS** |
| High-resolution 16:9 UI screenshots (`6` captures) | **PASS** |

---

## License

MIT License — see [LICENSE](LICENSE).
