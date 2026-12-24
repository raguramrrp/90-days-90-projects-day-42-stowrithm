# STOWRITHM — 90-Second Demonstration Walkthrough

1. **0:00–0:20 — Warehouse Operations Cockpit (`/warehouse`)**
   - Review real-time facility KPIs, Slot Status, Slotting Gain (`Before vs After m/wk`), and live energy load.
   - Switch between **Exterior**, **Cutaway**, wall-clamped **Inside**, **Dock**, and **Top** views, or click any shelf bin to inspect inventory and exact graph travel distance.

2. **0:20–0:35 — Live 8-Camera Fixed Angled CCTV Wall (`/cameras`)**
   - View all 8 mounted fixed security cameras (`CAM-01`–`CAM-08`) simultaneously from a single WebGL context (`All 8 Wall`, `Quad 2×2`, `Angled Focus`, `IR Night`, and `Auto-Patrol 8s`).

3. **0:35–0:50 — Autonomous WCS Control Center (`/automation`)**
   - Start **Auto-Run** to observe collision-free robot dispatch, live path ribbons, scrolling rubber conveyor, energy telemetry (`kW` / `kWh saved`), safety interlocks, per-zone lighting, Cold-Chain monitor, and Shift Replay Scrubber.

4. **0:50–1:05 — Zero-Human Security Center (`/security`)**
   - Scan carrier plate **`TN 72 CA 0514`** at the ANPR gate, review LOTO zone locks, dual-approval override rules, and click **Verify Audit Chain** for SHA-256 tamper-evident integrity verification.

5. **1:05–1:20 — Yard & Docks (`/docks`) & Ops Copilot (`Alt+A`)**
   - Receive inbound ASNs with automatic constraint-compatible bin selection, advance outbound orders, export shipping manifests, and ask live operational questions via **Ops Copilot**.

6. **1:20–1:30 — OR-Tools Optimization (`/optimization`) & Pick Paths (`/pick-paths`)**
   - Run deterministic CP-SAT slotting optimization, inspect constraint explanations, and compare Sequential vs Nearest Neighbor vs 2-Opt routes.
