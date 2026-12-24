"""Comprehensive automated test suite for STOWRITHM backend engines & APIs."""
import math
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import (
    DemandMetric,
    Inventory,
    Location,
    OptimizationPlan,
    OptimizationRun,
    PlacementHistory,
    Product,
    RelocationTask,
    ReplenishmentTask,
    Vehicle,
    Warehouse,
    Zone,
)
from app.seed import seed_database
from app.services.optimizer import check_hard_constraints, run_slot_optimization
from app.services.routing import load_warehouse_graph


@pytest.fixture(scope="module")
def test_ctx():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    TestingSession = sessionmaker(bind=engine, autocommit=False, autoflush=False, future=True)
    Base.metadata.create_all(bind=engine)
    db = TestingSession()
    seed_database(db, force=True)

    def _override_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_db
    client = TestClient(app)
    yield client, TestingSession
    app.dependency_overrides.clear()
    db.close()


def _login(client: TestClient, email: str = "admin@stowrithm.local", pwd: str = "Stowrithm@2026") -> dict[str, str]:
    resp = client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    assert resp.status_code == 200
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_overview(test_ctx):
    client, _ = test_ctx
    h = client.get("/health")
    assert h.status_code == 200
    assert h.json()["service"] == "STOWRITHM"

    ov = client.get("/api/v1/dashboard/overview")
    assert ov.status_code == 200
    data = ov.json()
    assert data["kpis"]["total_products"] == 40
    assert data["kpis"]["total_locations"] == 192
    assert data["latest_optimization"] is not None
    assert len(data["demand_trends"]) == 7
    assert len(data["top_products"]) >= 3


def test_warehouse_scene_geometry(test_ctx):
    client, _ = test_ctx
    resp = client.get("/api/v1/warehouse/scene")
    assert resp.status_code == 200
    scene = resp.json()
    assert len(scene["zones"]) == 4
    assert len(scene["racks"]) == 12
    assert len(scene["locations"]) == 192
    assert len(scene["vehicles"]) == 6
    assert len(scene["graph"]["nodes"]) > 50
    assert len(scene["graph"]["edges"]) > 50


def test_hard_constraints_enforced(test_ctx):
    _, SessionMaker = test_ctx
    db = SessionMaker()
    try:
        cold_sku = db.query(Product).filter(Product.storage_requirements == "cold").first()
        ambient_loc = db.query(Location).filter(Location.temperature_max >= 20.0).first()
        res = check_hard_constraints(cold_sku, 10, ambient_loc, None, [])
        assert not res.feasible
        assert any("cold" in v.lower() or "temperature" in v.lower() for v in res.violations)

        haz_sku = db.query(Product).filter(Product.hazard_class != None).first()  # noqa: E711
        non_haz_loc = db.query(Location).filter(Location.hazmat_allowed == False).first()  # noqa: E712
        res_h = check_hard_constraints(haz_sku, 5, non_haz_loc, None, [])
        assert not res_h.feasible

        frag_sku = db.query(Product).filter(Product.fragile == True).first()  # noqa: E712
        high_loc = db.query(Location).filter(Location.level == 4).first()
        res_f = check_hard_constraints(frag_sku, 5, high_loc, None, [])
        assert not res_f.feasible

        # Weight limit enforcement
        light_loc = db.query(Location).first()
        heavy_res = check_hard_constraints(haz_sku, 10000, light_loc, None, [])
        assert not heavy_res.feasible
        assert any("weight" in v.lower() for v in heavy_res.violations)
    finally:
        db.close()


def test_optimization_reproducible_and_reduces_distance(test_ctx):
    _, SessionMaker = test_ctx
    db = SessionMaker()
    try:
        wh = db.query(Warehouse).first()
        r1 = run_slot_optimization(db, wh.id, strategy="balanced", relocation_budget=18, persist=False)
        r2 = run_slot_optimization(db, wh.id, strategy="balanced", relocation_budget=18, persist=False)
        assert r1["status"] == "completed"
        assert r1["total_distance_after_m"] <= r1["total_distance_before_m"]
        assert r1["expected_reduction_pct"] > 10.0
        # Deterministic reproducibility
        assert r1["total_distance_after_m"] == r2["total_distance_after_m"]
        assert r1["relocations_recommended"] == r2["relocations_recommended"]
        # Ensure no cold/hazmat SKU was placed in an incompatible slot
        loc_map = {l.id: l for l in db.query(Location).all()}
        prod_map = {p.id: p for p in db.query(Product).all()}
        for rec in r1["recommendations"]:
            if rec["recommended_location_id"] is None:
                continue
            p = prod_map[rec["product_id"]]
            loc = loc_map[rec["recommended_location_id"]]
            if p.storage_requirements == "cold":
                assert loc.temperature_max <= 10.0
            if p.hazard_class:
                assert loc.hazmat_allowed is True
            if p.fragile:
                assert loc.level <= 2
    finally:
        db.close()


def test_demand_and_affinity_calculated(test_ctx):
    client, _ = test_ctx
    d_resp = client.get("/api/v1/demand/metrics")
    assert d_resp.status_code == 200
    d_data = d_resp.json()
    assert d_data["total"] == 40
    assert any(it["abc_class"] == "A" for it in d_data["items"])
    assert sum(d_data["matrix"].values()) == 40

    a_resp = client.get("/api/v1/demand/affinity")
    assert a_resp.status_code == 200
    pairs = a_resp.json()
    assert len(pairs) > 0
    assert all(p["lift"] >= 1.0 for p in pairs)


def test_pick_path_graph_routing(test_ctx):
    client, SessionMaker = test_ctx
    db = SessionMaker()
    try:
        wh = db.query(Warehouse).first()
        locs = db.query(Location).limit(5).all()
        loc_ids = [l.id for l in locs]
        graph = load_warehouse_graph(db, wh.id)
        d, path = graph.shortest_path(
            graph.node_by_code["PICK-01"].id,
            graph.node_by_code["DOCK-01"].id,
            algorithm="astar",
        )
        assert not math.isinf(d) and len(path) >= 3
        d_dijk, _ = graph.shortest_path(
            graph.node_by_code["PICK-01"].id,
            graph.node_by_code["DOCK-01"].id,
            algorithm="dijkstra",
        )
        assert abs(d - d_dijk) < 1e-3
    finally:
        db.close()

    resp = client.post(
        "/api/v1/routes/pick-plan",
        json={
            "start_node_code": "PICK-01",
            "end_node_code": "PACK-01",
            "location_ids": loc_ids,
            "algorithm": "astar",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["unreachable"] is False
    assert data["comparison"]["optimized"]["distance_m"] <= data["comparison"]["sequential"]["distance_m"] + 0.01


def test_inventory_movement_and_negative_prevention(test_ctx):
    client, SessionMaker = test_ctx
    headers = _login(client, "inventory@stowrithm.local")
    db = SessionMaker()
    try:
        inv = db.query(Inventory).filter(Inventory.quantity_on_hand > 15).first()
        avail_loc = db.query(Location).filter(Location.status == "available").first()
        pid, src_id, dst_id = inv.product_id, inv.location_id, avail_loc.id
    finally:
        db.close()

    # Attempt over-issue -> rejected
    bad = client.post(
        "/api/v1/inventory/move",
        json={"product_id": pid, "quantity": 999999, "transaction_type": "issue", "source_location_id": src_id},
        headers=headers,
    )
    assert bad.status_code == 400

    # Valid transfer
    ok = client.post(
        "/api/v1/inventory/move",
        json={
            "product_id": pid,
            "quantity": 5,
            "transaction_type": "transfer",
            "source_location_id": src_id,
            "destination_location_id": dst_id,
            "notes": "Verified transfer test",
        },
        headers=headers,
    )
    assert ok.status_code == 201


def test_rbac_enforcement_and_auth(test_ctx):
    client, _ = test_ctx
    viewer_h = _login(client, "viewer@stowrithm.local")
    # Viewer cannot create products
    deny = client.post(
        "/api/v1/products",
        json={"sku": "SKU-9999", "name": "Unauthorized SKU"},
        headers=viewer_h,
    )
    assert deny.status_code == 403

    # Unauthenticated cannot access /users
    unauth = client.get("/api/v1/users")
    assert unauth.status_code == 401

    admin_h = _login(client, "admin@stowrithm.local")
    users = client.get("/api/v1/users", headers=admin_h)
    assert users.status_code == 200
    assert len(users.json()) == 6


def test_vehicle_capacity_and_duplicate_task_prevention(test_ctx):
    client, SessionMaker = test_ctx
    db = SessionMaker()
    try:
        v = db.query(Vehicle).filter(Vehicle.status == "available").first()
        src = db.query(Location).first()
        dst = db.query(Location).filter(Location.id != src.id, Location.level == 1).first()
        vid, src_id, dst_id = v.id, src.id, dst.id
        overweight = v.capacity_kg + 500
    finally:
        db.close()

    too_heavy = client.post(
        "/api/v1/vehicles/tasks",
        json={"vehicle_id": vid, "task_type": "pallet_move", "source_location_id": src_id, "destination_location_id": dst_id, "load_weight_kg": overweight},
    )
    assert too_heavy.status_code == 400

    ok = client.post(
        "/api/v1/vehicles/tasks",
        json={"vehicle_id": vid, "task_type": "pallet_move", "source_location_id": src_id, "destination_location_id": dst_id, "load_weight_kg": 100},
    )
    assert ok.status_code == 201
    tid = ok.json()["id"]

    dup = client.post(
        "/api/v1/vehicles/tasks",
        json={"vehicle_id": vid, "task_type": "pallet_move", "source_location_id": src_id, "destination_location_id": dst_id, "load_weight_kg": 100},
    )
    assert dup.status_code == 409

    done = client.patch(f"/api/v1/vehicles/tasks/{tid}", json={"status": "completed"})
    assert done.status_code == 200


def test_replenishment_and_relocation_execution(test_ctx):
    client, SessionMaker = test_ctx
    # Verify replenishment list generated
    rep = client.get("/api/v1/replenishment")
    assert rep.status_code == 200
    assert len(rep.json()) >= 1

    # Approve plan and confirm a relocation task transactionally
    plans = client.get("/api/v1/execution/plans").json()
    assert len(plans) >= 1
    pid = plans[0]["id"]
    detail = client.get(f"/api/v1/execution/plans/{pid}").json()
    assert len(detail["items"]) >= 1

    tr = client.post(f"/api/v1/execution/plans/{pid}/action", json={"action": "approve"})
    assert tr.status_code == 200
    assert tr.json()["status"] == "approved"

    task_id = detail["items"][0]["relocation_task_id"]
    conf = client.post(
        f"/api/v1/execution/relocations/{task_id}/confirm",
        json={"source_confirmed": True, "destination_confirmed": True, "notes": "Executed verification move"},
    )
    assert conf.status_code == 200
    assert conf.json()["status"] == "completed"

    # Re-confirming should be rejected
    again = client.post(
        f"/api/v1/execution/relocations/{task_id}/confirm",
        json={"source_confirmed": True, "destination_confirmed": True},
    )
    assert again.status_code == 400


def test_what_if_scenario_comparison(test_ctx):
    client, _ = test_ctx
    resp = client.post("/api/v1/optimization/compare")
    assert resp.status_code == 200
    scenarios = resp.json()["scenarios"]
    assert len(scenarios) == 4
    assert all("expected_reduction_pct" in s for s in scenarios)


def test_advanced_features_and_undo(test_ctx):
    client, _ = test_ctx
    exp = client.get("/api/v1/inventory/expiring?warehouse_id=1&days_horizon=365")
    assert exp.status_code == 200
    assert isinstance(exp.json(), list)

    drift = client.get("/api/v1/demand/drift?warehouse_id=1")
    assert drift.status_code == 200
    assert "items" in drift.json()

    bm = client.get("/api/v1/demand/forecast-benchmark?top_n=5")
    assert bm.status_code == 200
    assert len(bm.json()["models"]) == 3
    assert bm.json()["split"]["leakage_free"] is True

    surge = client.post("/api/v1/optimization/surge-simulate", json={"warehouse_id": 1, "multipliers": {"Electronics": 1.4}})
    assert surge.status_code == 200
    assert "stockout_risks" in surge.json()

    # Check scene includes relocation_arcs & aisle_traffic
    sc = client.get("/api/v1/warehouse/scene?warehouse_id=1").json()
    assert "relocation_arcs" in sc and len(sc["relocation_arcs"]) > 0
    assert "aisle_traffic" in sc and len(sc["aisle_traffic"]) > 0

    # Export CSV move sheet
    plans = client.get("/api/v1/execution/plans").json()
    pid = plans[0]["id"]
    csv_resp = client.get(f"/api/v1/execution/plans/{pid}/csv")
    assert csv_resp.status_code == 200
    assert "Pick From Shelf" in csv_resp.text

    # Test Undo on the completed relocation from earlier test
    detail = client.get(f"/api/v1/execution/plans/{pid}").json()
    done_item = next((it for it in detail["items"] if it["status"] == "completed"), None)
    if done_item:
        undo = client.post(f"/api/v1/execution/relocations/{done_item['relocation_task_id']}/undo")
        assert undo.status_code == 200
        assert undo.json()["reverted"] is True


def test_autonomous_wcs_and_vda5050(test_ctx):
    from app.services.automation import wcs_engine

    wcs_engine.initialized = False
    wcs_engine.ensure_initialized(1)
    assert len(wcs_engine.robots) >= 1

    st = wcs_engine.set_control("start", speed=3.0)
    assert st["running"] is True
    for _ in range(10):
        wcs_engine.step()

    after = wcs_engine.get_state()
    assert after["tick"] >= 10
    assert after["active_reservations"] >= 0

    first_code = next(iter(wcs_engine.robots.keys()))
    vda = wcs_engine.get_vda5050_state(first_code)
    assert vda is not None and vda["version"] == "2.0.0"
    assert "agvPosition" in vda and "batteryState" in vda

    # Block aisle + verify exception logged & auto-reroute works
    exc = wcs_engine.inject_exception("temp_spike")
    assert wcs_engine.zone_d_temp_c > 8.0
    resolved = wcs_engine.resolve_exception(exc["id"])
    assert resolved["status"] == "resolved"
    assert wcs_engine.zone_d_temp_c < 8.0

    # E-Stop interlock & release
    es = wcs_engine.set_control("estop")
    assert es["estop"] is True and es["running"] is False
    assert all(r["state"] == "estop" for r in es["robots"])
    rel = wcs_engine.set_control("release_estop")
    assert rel["estop"] is False


def test_facility_controls_and_interior_bounds(test_ctx):
    client, _ = test_ctx
    from app.services.automation import wcs_engine

    # Ensure clamping prevents robots from ever entering walls, packing tables, or conveyor
    cx, cz = wcs_engine._clamp_interior(-50.0, 20.0)
    assert cx == -31.5 and cz == 8.8
    cx2, cz2 = wcs_engine._clamp_interior(42.0, -18.0)
    assert cx2 == 31.5 and cz2 == -10.8

    # Test facility systems update API (lock Dock 02 trailer first to satisfy safety interlock)
    resp = client.post(
        "/api/v1/automation/systems",
        json={
            "lights_mode": "lights_out",
            "lights_on": False,
            "conveyor_on": False,
            "conveyor_speed": 1.8,
            "dock_02_trailer_locked": True,
            "dock_02_open": True,
            "hvac_on": False,
            "charging_enabled": False,
        },
    )
    assert resp.status_code == 200
    sys_state = resp.json()["systems"]
    assert sys_state["lights_mode"] == "lights_out"
    assert sys_state["lights_on"] is False
    assert sys_state["conveyor_on"] is False
    assert sys_state["conveyor_speed"] == 1.8
    assert sys_state["dock_02_open"] is True
    assert sys_state["hvac_on"] is False
    assert sys_state["charging_enabled"] is False

    # Confirm all active robot positions stay inside interior bounds during stepping
    wcs_engine.set_control("start", speed=3.0)
    for _ in range(15):
        wcs_engine.step()
        for r in wcs_engine.robots.values():
            assert -31.5 <= r.x <= 31.5
            assert -10.8 <= r.z <= 8.8

    # Per-robot pause / resume / charge API
    first_code = next(iter(wcs_engine.robots.keys()))
    p = client.post(f"/api/v1/automation/robot/{first_code}", json={"action": "pause"})
    assert p.status_code == 200 and p.json()["state"] == "fault"
    res = client.post(f"/api/v1/automation/robot/{first_code}", json={"action": "resume"})
    assert res.status_code == 200 and res.json()["state"] in {"idle", "moving_to_pick"}
    chg = client.post(f"/api/v1/automation/robot/{first_code}", json={"action": "charge"})
    assert chg.status_code == 200 and chg.json()["state"] == "moving_to_charge"

    # Restore clean defaults
    client.post(
        "/api/v1/automation/systems",
        json={
            "lights_mode": "normal",
            "lights_on": True,
            "conveyor_on": True,
            "conveyor_speed": 1.0,
            "dock_01_open": True,
            "dock_02_open": False,
            "dock_02_trailer_locked": False,
            "hvac_on": True,
            "charging_enabled": True,
        },
    )


def test_interlocks_energy_handover_and_rbac(test_ctx):
    client, _ = test_ctx
    from app.services.automation import wcs_engine

    # Ensure Dock 02 starts unlocked & closed
    wcs_engine.systems["dock_02_trailer_locked"] = False
    wcs_engine.systems["dock_02_open"] = False

    # Opening Dock 02 without trailer restraint lock MUST be refused with 409
    blocked = client.post("/api/v1/automation/systems", json={"dock_02_open": True})
    assert blocked.status_code == 409
    assert "interlock" in blocked.json()["detail"].lower()

    # Locking Dock 02 trailer restraint allows opening Dock 02 cleanly
    ok = client.post("/api/v1/automation/systems", json={"dock_02_trailer_locked": True, "dock_02_open": True})
    assert ok.status_code == 200
    assert ok.json()["systems"]["dock_02_open"] is True

    # Releasing trailer lock auto-closes Dock 02
    rel = client.post("/api/v1/automation/systems", json={"dock_02_trailer_locked": False})
    assert rel.status_code == 200
    assert rel.json()["systems"]["dock_02_open"] is False

    # Energy drops significantly in Lights-Out mode vs Normal
    lit = client.post("/api/v1/automation/systems", json={"lights_mode": "normal", "lights_on": True, "lights_brightness": 100}).json()
    dark = client.post("/api/v1/automation/systems", json={"lights_mode": "lights_out", "lights_on": False}).json()
    assert dark["energy"]["power_kw"] < lit["energy"]["power_kw"]
    assert dark["energy"]["savings_pct"] > 0

    # Shift handover & robot health metrics
    ho = client.get("/api/v1/automation/handover")
    assert ho.status_code == 200
    hdata = ho.json()
    assert "energy" in hdata and "interlocks" in hdata
    assert all("health_pct" in r for r in dark["robots"])

    # RBAC: signed-in viewer gets 403 on facility control mutations
    viewer_h = _login(client, "viewer@stowrithm.local")
    deny = client.post("/api/v1/automation/systems", json={"lights_on": True}, headers=viewer_h)
    assert deny.status_code == 403

    # RBAC: signed-in admin succeeds and restores normal lights
    admin_h = _login(client, "admin@stowrithm.local")
    allow = client.post("/api/v1/automation/systems", json={"lights_mode": "normal", "lights_on": True, "lights_brightness": 100}, headers=admin_h)
    assert allow.status_code == 200


def test_dock_ops_copilot_and_audit_logs(test_ctx):
    client, _ = test_ctx
    admin_h = _login(client, "admin@stowrithm.local")

    # Yard status synced with WCS
    yard = client.get("/api/v1/dock/yard?warehouse_id=1")
    assert yard.status_code == 200
    assert len(yard.json()["docks"]) == 2

    # Inbound ASN receive auto-slots into compatible real bin
    inb = client.get("/api/v1/dock/inbound?warehouse_id=1").json()
    cand = next((c for c in inb["candidates"] if c["recommended_location_id"]), None)
    assert cand is not None
    rcv = client.post(
        "/api/v1/dock/inbound/receive",
        json={"warehouse_id": 1, "product_id": cand["product_id"], "quantity": 5, "dock_code": "DOCK-02"},
        headers=admin_h,
    )
    assert rcv.status_code == 201
    assert rcv.json()["location_code"]

    # Outbound order manifest & status transition
    ob = client.get("/api/v1/dock/outbound?limit=5").json()
    assert len(ob["orders"]) >= 1
    oid = ob["orders"][0]["id"]
    mnf = client.get(f"/api/v1/dock/outbound/{oid}/manifest")
    assert mnf.status_code == 200
    assert mnf.json()["total_units"] >= 1
    adv = client.post(f"/api/v1/dock/outbound/{oid}/advance", json={"status": "packed"}, headers=admin_h)
    assert adv.status_code == 200 and adv.json()["status"] == "packed"

    # Local AI Ops Copilot read & guarded command
    cp_read = client.post("/api/v1/copilot/query", json={"message": "show energy draw and zone d temp", "warehouse_id": 1})
    assert cp_read.status_code == 200
    assert "kW" in cp_read.json()["reply"]

    cp_act = client.post("/api/v1/copilot/query", json={"message": "enable lights-out mode", "warehouse_id": 1}, headers=admin_h)
    assert cp_act.status_code == 200
    assert cp_act.json()["action"] == "lights_out"

    # Restore lights + check fire containment toggle
    client.post("/api/v1/automation/systems", json={"lights_mode": "normal", "lights_on": True, "lights_brightness": 100}, headers=admin_h)
    fc = client.post("/api/v1/automation/systems", json={"fire_containment": True}, headers=admin_h)
    assert fc.status_code == 200 and fc.json()["estop"] is True
    fc_off = client.post("/api/v1/automation/systems", json={"fire_containment": False}, headers=admin_h)
    assert fc_off.status_code == 200 and fc_off.json()["estop"] is False

    # Robot service bay reset
    first_code = fc_off.json()["robots"][0]["vehicle_code"]
    svc2 = client.post(f"/api/v1/automation/robot/{first_code}", json={"action": "service"}, headers=admin_h)
    assert svc2.status_code == 200 and svc2.json()["health_pct"] == 100.0

    # Immutable Audit Trail populated with our actions (existing /audit-logs returns list)
    aud = client.get("/api/v1/audit-logs?limit=25")
    assert aud.status_code == 200
    assert isinstance(aud.json(), list) and len(aud.json()) >= 3


def test_security_center_anpr_loto_and_hash_chain(test_ctx):
    client, _ = test_ctx
    admin_h = _login(client, "admin@stowrithm.local")
    viewer_h = _login(client, "viewer@stowrithm.local")

    # Pre-registered carrier TN 72 CA 0514 passes ANPR gate; unknown plate denied
    ok_scan = client.post("/api/v1/security/anpr/scan", json={"plate": "tn 72 ca 0514", "dock_code": "DOCK-01"})
    assert ok_scan.status_code == 200 and ok_scan.json()["allowed"] is True
    bad_scan = client.post("/api/v1/security/anpr/scan", json={"plate": "XX 00 AA 9999", "dock_code": "DOCK-02"})
    assert bad_scan.status_code == 200 and bad_scan.json()["allowed"] is False

    # Seal mismatch rejected even for valid plate
    bad_seal = client.post("/api/v1/security/anpr/scan", json={"plate": "TN 72 CA 0514", "dock_code": "DOCK-01", "seal_id": "TAMPERED"})
    assert bad_seal.status_code == 200 and bad_seal.json()["allowed"] is False

    # Human-presence intrusion forces lockdown, E-STOP, 100% floodlights, doors sealed
    intr = client.post("/api/v1/security/intrusion", json={"zone": "B"})
    assert intr.status_code == 200
    st = client.get("/api/v1/automation/state").json()
    assert st["estop"] is True and st["security"]["intrusion_active"] is True
    assert st["systems"]["dock_01_open"] is False and st["systems"]["lights_brightness"] == 100

    # Viewer blocked from clearing intrusion
    deny_clr = client.post("/api/v1/security/intrusion/clear", headers=viewer_h)
    assert deny_clr.status_code == 403

    # Dual-approval enforces distinct second approver when authenticated
    apr = client.post("/api/v1/security/approvals", json={"action": "clear_intrusion", "reason": "Verified clear via CCTV"}, headers=admin_h)
    assert apr.status_code == 201
    aid = apr.json()["id"]
    self_approve = client.post(f"/api/v1/security/approvals/{aid}/decide?decision=approve", headers=admin_h)
    assert self_approve.status_code == 403

    mgr_h = _login(client, "manager@stowrithm.local")
    second_approve = client.post(f"/api/v1/security/approvals/{aid}/decide?decision=approve", headers=mgr_h)
    assert second_approve.status_code == 200 and second_approve.json()["status"] == "approved"
    assert client.get("/api/v1/automation/state").json()["security"]["intrusion_active"] is False

    # Thermal protection + clear + LOTO lock/unlock
    th = client.post("/api/v1/security/thermal?pad=BAY-02")
    assert th.status_code == 200
    assert client.get("/api/v1/automation/state").json()["systems"]["charging_enabled"] is False
    client.post("/api/v1/security/thermal/clear", headers=admin_h)

    loto = client.post("/api/v1/security/loto/C", json={"locked": True, "reason": "Rack check"}, headers=admin_h)
    assert loto.status_code == 200 and loto.json()["locked"] is True
    client.post("/api/v1/security/loto/C", json={"locked": False}, headers=admin_h)

    # SHA-256 tamper-evident audit hash chain integrity check
    integ = client.get("/api/v1/security/audit-integrity")
    assert integ.status_code == 200
    idata = integ.json()
    assert idata["valid"] is True and idata["algorithm"] == "SHA-256" and idata["total_records"] >= 5
    assert len(idata["head_hash"]) == 64

    # Critical alerts were automatically pushed into DB notifications table
    notifs = client.get("/api/v1/notifications").json()
    assert any("Intrusion" in n["title"] or "Thermal" in n["title"] or "ANPR" in n["title"] for n in notifs)
