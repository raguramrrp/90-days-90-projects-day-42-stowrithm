# STOWRITHM — Quick Start Guide (Windows)

## Option 1: One-Click Windows Setup

1. Double-click `setup.bat` (creates Python 3.12 virtualenv, installs backend & frontend dependencies, copies `.env.example` to `.env`, and initializes the database).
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

## Role-Based Access Control (RBAC)

Configure `SECRET_KEY`, `DATABASE_URL`, and account credentials in your local `.env` file before deploying beyond localhost. Six role tiers are supported:

| Role | Access Scope |
|------|--------------|
| Administrator | Full facility, configuration, security, and user administration |
| Warehouse Manager | Approve plans, manage zones, racks, LOTO locks, and dual approvals |
| Inventory Manager | Register products, manage stock, ASN receipts, and replenishment |
| Optimization Analyst | Demand analytics, OR-Tools optimization, what-if comparisons |
| Warehouse Operator | Confirm relocations, complete tasks, operate standard controls |
| Viewer | Read-only operational access |

## Automated Verification
```powershell
test.bat
```
