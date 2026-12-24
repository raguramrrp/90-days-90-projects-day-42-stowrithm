# STOWRITHM — Quick Start Guide (Windows)

## Option 1: One-Click Windows Setup

1. Double-click `setup.bat` (creates Python 3.12 virtualenv, installs backend & frontend dependencies, initializes database & baseline planning dataset).
2. Double-click `run.bat` (starts FastAPI backend on `http://127.0.0.1:8000` and Vite frontend on `http://localhost:5173`).
3. Open `http://localhost:5173` in your browser.

## Option 2: Manual Setup

### Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### Frontend (new terminal)
```powershell
cd frontend
npm install
npm run dev -- --port 5173
```

## Local Accounts (RBAC)

Password for all local seeded accounts: `Stowrithm@2026`

| Role | Email | Permissions |
|------|-------|-------------|
| Administrator | `admin@stowrithm.local` | Full facility, configuration, and user administration |
| Warehouse Manager | `manager@stowrithm.local` | Approve plans, manage zones, racks, and capacity |
| Inventory Manager | `inventory@stowrithm.local` | Register products, manage stock and replenishment |
| Optimization Analyst | `analyst@stowrithm.local` | Demand analytics, run OR-Tools optimization, what-if comparisons |
| Warehouse Operator | `operator@stowrithm.local` | Confirm relocations and complete vehicle tasks |
| Viewer | `viewer@stowrithm.local` | Read-only operational access |

> Change credentials and `SECRET_KEY` before deploying outside local development.

## Automated Tests
```powershell
test.bat
```
