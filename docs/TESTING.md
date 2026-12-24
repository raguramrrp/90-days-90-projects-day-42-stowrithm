# Development Notes & Testing Report

## Design Decisions

1. **Google OR-Tools CP-SAT over Greedy Heuristics:** Greedy placement puts every fast-moving SKU into the nearest slot without resolving competition or respecting relocation budgets. CP-SAT enforces binary exclusivity and relocation budget constraints globally with deterministic seed `42`.
2. **Graph Distances over Euclidean Distance:** `WarehouseGraph` calculates travel distances along real aisle edges with directional (`one_way_pos`) and vehicle restriction checks so routes never cut through racks.
3. **scrypt Password Hashing (stdlib):** Avoids C-extension wheel fragility on Windows Python 3.12 while maintaining strong memory-hard hashing.
4. **Procedural Multi-Part 3D Models:** Detailed industrial rack frames, counterbalance forklift, AGV, and docked semi-trailer render immediately without external asset CDN failures or licensing ambiguity.

## Testing Summary

Run `test.bat` to execute both backend pytest and frontend production build:
- **Backend (`pytest`):** 11/11 passed (health/overview, 3D scene geometry, hard constraints, reproducible optimization, demand & affinity, A*/Dijkstra/2-opt routing, negative stock prevention, RBAC/auth, vehicle capacity & duplicate task prevention, replenishment & atomic relocation execution, what-if scenario comparison).
- **Frontend (`tsc -b && vite build`):** Passed cleanly with zero TypeScript errors.
