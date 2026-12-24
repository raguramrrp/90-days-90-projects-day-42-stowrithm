# Project Overview

**Problem:** Sub-optimal SKU placement in multi-zone warehouses forces pickers and forklifts to travel unnecessarily long distances, slows order fulfilment, increases aisle congestion, and risks violating storage safety constraints.

**Goal:** STOWRITHM analyzes real order-line frequency, stock availability, and actual aisle-graph travel distance to recommend globally optimal, constraint-verified storage placements and execute them safely.

**Intended Users:** Warehouse managers, inventory controllers, industrial engineering analysts, floor operators, and logistics system administrators.

**Scope Boundaries:** Full-stack local planning platform with PostgreSQL-ready ORM schema, OR-Tools optimization, A*/Dijkstra graph routing, and interactive 3D visualization. Live PLC/AGV/scanner hardware integrations are outside local MVP scope and explicitly flagged as `planned_only`.
