# STOWRITHM — 90-Second Demonstration Script

1. **0:00–0:15 — Warehouse Command View (`/warehouse`)**
   - Point out the live dark-slate control dashboard, 4 KPI cards (40 SKUs, pending orders, calculated pick time, utilization), and **Planning Mode** indicator.
   - Orbit the interactive 3D warehouse: show Zone A (Green), B (Blue), C (Amber), D (Red), counterbalance forklift `FLT-01`, AGV `AGV-05`, and docked trailer.
   - Click any storage bin to open the **Location Inspector** showing exact graph distance, volume usage, and stored SKUs.

2. **0:15–0:35 — Run OR-Tools Slot Optimization (`/optimization`)**
   - Click **Run Optimization →** on the right overlay card.
   - Highlight the CP-SAT solver results: weighted weekly travel dropping ~40% with **2,632 hard-constraint violations prevented** and zero unassigned SKUs.
   - Click **Explain** on a recommended relocation to show the normalized score breakdown, competing bins, and rejected constraint checks.
   - Click **What-If Compare** to compare Balanced, Demand Priority, Distance Priority, and Minimal Disruption strategies without altering live stock.

3. **0:35–0:55 — Demand & Affinity Intelligence (`/demand`)**
   - Open **ABC / XYZ Matrix** to show SKU segmentation and click a cell to filter.
   - Open **Co-Picking Affinity** to inspect high-lift pairs (Support, Confidence, Lift).

4. **0:55–1:10 — Aisle-Graph Pick Paths (`/pick-paths`)**
   - Click **Select 6 Active Bins** → **Compute Route**.
   - Compare **Sequential vs Nearest Neighbor vs 2-Opt Optimized** distances on the real warehouse graph.
   - Click **View in 3D Warehouse** to render the blue route tube right over the aisles!

5. **1:10–1:30 — Atomic Relocation Execution (`/execution`)**
   - Approve the execution plan and click **Confirm Move** on a relocation task.
   - Show that inventory balances, location status, placement history, and audit logs update atomically.
