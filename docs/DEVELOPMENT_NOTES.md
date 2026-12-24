# Development Notes

## Assumptions & Trade-Offs

- **Single-SKU Primary Slotting per Bin:** For clarity and deterministic execution, the CP-SAT solver assigns at most one evaluated primary SKU per candidate bin while validating total weight, volume, temperature, hazmat, fragile, and level rules.
- **Co-Picking Context:** Market-basket affinity (Support, Confidence, Lift) is computed from actual order lines and displayed on `/demand/affinity`; hard storage compatibility rules always take precedence over co-location.
- **SQLite Default, PostgreSQL Ready:** Local execution uses SQLite in WAL mode with foreign keys enforced. Changing `DATABASE_URL` to a PostgreSQL URI enables multi-user deployment with `docker-compose.yml`.
- **Reproducible Seed:** `seed.py` uses `random.Random(202612)` and OR-Tools uses `random_seed=42` so baseline metrics and test assertions remain identical across machines.
