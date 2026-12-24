# Dataset Documentation (`data/`)

## Provenance

When running locally without an external WMS database or CSV import, `backend/app/seed.py` deterministically generates (`random.Random(202612)`) a consistent operational planning dataset stored in `data/stowrithm.db` (ignored by Git).

These records are strictly for local development, algorithm evaluation, and portfolio demonstration — **never live connected warehouse telemetry**.

## Generated Entities

| Entity | Count | Notes |
|--------|-------|-------|
| Warehouse | 1 | `STOWRITHM Central Hub` (`68m × 36m × 10m`) |
| Zones | 4 | A (Fast Pick), B (Standard), C (Bulk Reserve), D (Cold 2–8°C & Hazmat segregated) |
| Racks | 12 | 3 racks per zone, 4 vertical levels, 4 bays per level |
| Storage Locations | 192 | Exact `(x, y, z)` coordinates, graph access node, capacities, temp/hazmat flags |
| Aisle Graph Nodes | 69 | Cross-aisles, mid-aisles, receiving, picking, packing, dispatch, dock |
| Products (SKUs) | 40 | Electronics, Hydration, Bags & Gear, Office Hardware, Industrial, Packaging, Safety, Cold Chain, Regulated Hazmat |
| Historical Orders | 440 | 90-day history with 5 co-picking bundles for affinity analysis |
| Fleet Vehicles | 6 | Forklift, Reach Truck, Pallet Jack, Order Picker, AGV, AMR (`planned_only`) |
| Local Users | 6 | One account per RBAC role (see `QUICKSTART.md`) |

## CSV Import Schema

Products can also be imported via `POST /api/v1/import/products-csv` or the **Import CSV** button on `/products`:
- Required columns: `sku`, `name`
- Optional columns: `category`, `barcode`, `weight`, `volume`, `storage_requirements`, `min_stock`, `max_stock`, `reorder_point`
