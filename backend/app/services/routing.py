"""Warehouse aisle-graph routing service (Dijkstra, A*, nearest-neighbor, multi-stop 2-opt)."""
from __future__ import annotations

import heapq
import math
from typing import Any
from sqlalchemy.orm import Session
from app.models import AisleGraphEdge, AisleGraphNode, Location


class WarehouseGraph:
    def __init__(self, nodes: list[AisleGraphNode], edges: list[AisleGraphEdge]):
        self.nodes: dict[int, AisleGraphNode] = {n.id: n for n in nodes}
        self.node_by_code: dict[str, AisleGraphNode] = {n.node_code: n for n in nodes}
        self.edges: list[AisleGraphEdge] = edges
        self.adj: dict[int, list[tuple[int, float, list[str], float, str]]] = {n.id: [] for n in nodes}
        for e in edges:
            v_restrict = list(e.vehicle_restrictions or [])
            cong = float(e.congestion_factor or 1.0)
            self.adj.setdefault(e.source_node_id, []).append(
                (e.target_node_id, float(e.distance), v_restrict, cong, e.status)
            )
            if e.direction == "bidirectional":
                self.adj.setdefault(e.target_node_id, []).append(
                    (e.source_node_id, float(e.distance), v_restrict, cong, e.status)
                )

    def _heuristic(self, a_id: int, b_id: int) -> float:
        a = self.nodes.get(a_id)
        b = self.nodes.get(b_id)
        if not a or not b:
            return 0.0
        return math.hypot(a.x_coordinate - b.x_coordinate, a.y_coordinate - b.y_coordinate)

    def shortest_path(
        self,
        start_node_id: int,
        goal_node_id: int,
        algorithm: str = "astar",
        vehicle_type: str | None = None,
        use_congestion: bool = False,
    ) -> tuple[float, list[int]]:
        """Return (distance_m, [node_ids]) or (inf, []) if unreachable."""
        if start_node_id == goal_node_id:
            return 0.0, [start_node_id]
        if start_node_id not in self.nodes or goal_node_id not in self.nodes:
            return math.inf, []

        pq: list[tuple[float, float, int]] = [(0.0, 0.0, start_node_id)]
        best_g: dict[int, float] = {start_node_id: 0.0}
        came_from: dict[int, int] = {}

        while pq:
            _f, g, current = heapq.heappop(pq)
            if g > best_g.get(current, math.inf) + 1e-9:
                continue
            if current == goal_node_id:
                path = [current]
                while current in came_from:
                    current = came_from[current]
                    path.append(current)
                path.reverse()
                return round(g, 3), path

            for nxt, dist, v_restrict, cong, status in self.adj.get(current, []):
                if status == "blocked":
                    continue
                if vehicle_type and vehicle_type in v_restrict:
                    continue
                weight = dist * (cong if use_congestion else 1.0)
                tentative_g = g + weight
                if tentative_g < best_g.get(nxt, math.inf) - 1e-9:
                    best_g[nxt] = tentative_g
                    came_from[nxt] = current
                    h = self._heuristic(nxt, goal_node_id) if algorithm == "astar" else 0.0
                    heapq.heappush(pq, (tentative_g + h, tentative_g, nxt))

        return math.inf, []

    def multi_source_distances(
        self,
        source_node_ids: list[int],
        vehicle_type: str | None = None,
    ) -> dict[int, float]:
        """Compute minimum graph distance from any source node to every node using reverse/bidirectional Dijkstra."""
        # Build reverse adjacency for exact directed distances to destination nodes.
        rev_adj: dict[int, list[tuple[int, float]]] = {nid: [] for nid in self.nodes}
        for e in self.edges:
            if e.status == "blocked":
                continue
            if vehicle_type and vehicle_type in (e.vehicle_restrictions or []):
                continue
            rev_adj.setdefault(e.target_node_id, []).append((e.source_node_id, float(e.distance)))
            if e.direction == "bidirectional":
                rev_adj.setdefault(e.source_node_id, []).append((e.target_node_id, float(e.distance)))

        dist: dict[int, float] = {}
        pq: list[tuple[float, int]] = []
        for s in source_node_ids:
            if s in self.nodes:
                dist[s] = 0.0
                heapq.heappush(pq, (0.0, s))

        while pq:
            d, u = heapq.heappop(pq)
            if d > dist.get(u, math.inf) + 1e-9:
                continue
            for v, w in rev_adj.get(u, []):
                nd = d + w
                if nd < dist.get(v, math.inf) - 1e-9:
                    dist[v] = nd
                    heapq.heappush(pq, (nd, v))
        return {k: round(v, 3) for k, v in dist.items()}

    def node_coords(self, node_ids: list[int]) -> list[dict[str, Any]]:
        out = []
        for nid in node_ids:
            n = self.nodes.get(nid)
            if n:
                out.append({
                    "id": n.id,
                    "node_code": n.node_code,
                    "x": round(n.x_coordinate, 2),
                    "y": 0.15,
                    "z": round(n.y_coordinate, 2),
                    "node_type": n.node_type,
                })
        return out

    def optimize_pick_sequence(
        self,
        start_node_id: int,
        end_node_id: int,
        stop_node_ids: list[int],
        algorithm: str = "astar",
        vehicle_type: str | None = None,
        use_congestion: bool = True,
    ) -> dict[str, Any]:
        """Compare sequential, nearest-neighbor, and 2-opt optimized multi-stop pick routes."""
        unique_stops: list[int] = []
        for s in stop_node_ids:
            if s not in unique_stops:
                unique_stops.append(s)

        if not unique_stops:
            d, path = self.shortest_path(start_node_id, end_node_id, algorithm, vehicle_type, use_congestion)
            return {
                "unreachable": math.isinf(d),
                "comparison": {
                    "sequential": {"distance_m": round(d, 2) if not math.isinf(d) else None, "sequence": []},
                    "nearest_neighbor": {"distance_m": round(d, 2) if not math.isinf(d) else None, "sequence": []},
                    "optimized": {"distance_m": round(d, 2) if not math.isinf(d) else None, "sequence": []},
                },
                "route_nodes": path,
                "route_coords": self.node_coords(path),
                "total_distance_m": 0.0 if math.isinf(d) else round(d, 2),
                "estimated_duration_s": 0.0 if math.isinf(d) else round(d / 1.4, 1),
            }

        all_nodes = [start_node_id, *unique_stops, end_node_id]
        dist_cache: dict[tuple[int, int], tuple[float, list[int]]] = {}

        def get_leg(a: int, b: int) -> tuple[float, list[int]]:
            key = (a, b)
            if key not in dist_cache:
                dist_cache[key] = self.shortest_path(a, b, algorithm, vehicle_type, use_congestion)
            return dist_cache[key]

        def eval_sequence(seq: list[int]) -> tuple[float, list[int], bool]:
            total = 0.0
            full_path: list[int] = [start_node_id]
            prev = start_node_id
            for target in [*seq, end_node_id]:
                leg_d, leg_p = get_leg(prev, target)
                if math.isinf(leg_d):
                    return math.inf, [], True
                total += leg_d
                full_path.extend(leg_p[1:])
                prev = target
            return round(total, 2), full_path, False

        # 1. Existing/given order
        seq_dist, seq_path, seq_unreach = eval_sequence(unique_stops)

        # 2. Nearest neighbor greedy
        remaining = list(unique_stops)
        nn_seq: list[int] = []
        curr = start_node_id
        unreachable = False
        while remaining:
            best_s = None
            best_d = math.inf
            for s in remaining:
                ld, _ = get_leg(curr, s)
                if ld < best_d:
                    best_d = ld
                    best_s = s
            if best_s is None or math.isinf(best_d):
                unreachable = True
                break
            nn_seq.append(best_s)
            remaining.remove(best_s)
            curr = best_s
        if not unreachable:
            nn_dist, nn_path, nn_unreach = eval_sequence(nn_seq)
            unreachable = nn_unreach
        else:
            nn_dist, nn_path = math.inf, []

        # 3. 2-opt improvement on top of best feasible route
        opt_seq = list(nn_seq) if not unreachable else list(unique_stops)
        opt_dist, opt_path, opt_unreach = (nn_dist, nn_path, unreachable)
        if not opt_unreach and len(opt_seq) >= 3:
            improved = True
            iterations = 0
            while improved and iterations < 40:
                improved = False
                iterations += 1
                for i in range(len(opt_seq) - 1):
                    for j in range(i + 1, len(opt_seq)):
                        cand = opt_seq[:i] + opt_seq[i : j + 1][::-1] + opt_seq[j + 1 :]
                        cd, cp, cu = eval_sequence(cand)
                        if not cu and cd + 1e-6 < opt_dist:
                            opt_seq, opt_dist, opt_path = cand, cd, cp
                            improved = True
                            break
                    if improved:
                        break

        # Detect congestion points traversed
        congestion_points: list[str] = []
        for i in range(len(opt_path) - 1):
            a, b = opt_path[i], opt_path[i + 1]
            for nxt, _d, _vr, cong, _st in self.adj.get(a, []):
                if nxt == b and cong > 1.15:
                    nc = self.nodes[b].node_code
                    if nc not in congestion_points:
                        congestion_points.append(nc)

        speed_mps = 1.4 if not vehicle_type else (2.4 if vehicle_type in {"counterbalance_forklift", "reach_truck"} else 1.6)
        pick_dwell_s = len(unique_stops) * 14.0
        est_duration = 0.0 if opt_unreach else round(opt_dist / speed_mps + pick_dwell_s, 1)

        return {
            "unreachable": opt_unreach,
            "algorithm": algorithm,
            "vehicle_type": vehicle_type,
            "comparison": {
                "sequential": {
                    "distance_m": None if seq_unreach else seq_dist,
                    "sequence": [self.nodes[s].node_code for s in unique_stops if s in self.nodes],
                },
                "nearest_neighbor": {
                    "distance_m": None if unreachable else nn_dist,
                    "sequence": [self.nodes[s].node_code for s in nn_seq if s in self.nodes],
                },
                "optimized": {
                    "distance_m": None if opt_unreach else opt_dist,
                    "sequence": [self.nodes[s].node_code for s in opt_seq if s in self.nodes],
                },
            },
            "optimized_stop_node_ids": opt_seq,
            "route_nodes": opt_path,
            "route_node_codes": [self.nodes[n].node_code for n in opt_path if n in self.nodes],
            "route_coords": self.node_coords(opt_path),
            "total_distance_m": None if opt_unreach else opt_dist,
            "estimated_duration_s": None if opt_unreach else est_duration,
            "savings_vs_sequential_m": (
                round(seq_dist - opt_dist, 2) if not (seq_unreach or opt_unreach) else 0.0
            ),
            "savings_vs_sequential_pct": (
                round((seq_dist - opt_dist) / seq_dist * 100.0, 1)
                if not (seq_unreach or opt_unreach) and seq_dist > 0
                else 0.0
            ),
            "congestion_points": congestion_points,
        }


def load_warehouse_graph(db: Session, warehouse_id: int) -> WarehouseGraph:
    nodes = db.query(AisleGraphNode).filter(AisleGraphNode.warehouse_id == warehouse_id).all()
    node_ids = [n.id for n in nodes]
    edges = (
        db.query(AisleGraphEdge)
        .filter(AisleGraphEdge.source_node_id.in_(node_ids))
        .all()
        if node_ids
        else []
    )
    return WarehouseGraph(nodes, edges)


def recompute_location_distances(db: Session, warehouse_id: int) -> int:
    """Recompute exact graph distances from every storage location to nearest pick station and dispatch dock."""
    graph = load_warehouse_graph(db, warehouse_id)
    pick_nodes = [n.id for n in graph.nodes.values() if n.node_type in {"pick_station", "packing"}]
    dispatch_nodes = [n.id for n in graph.nodes.values() if n.node_type in {"dispatch", "dock"}]
    if not pick_nodes:
        pick_nodes = list(graph.nodes.keys())[:1]
    if not dispatch_nodes:
        dispatch_nodes = pick_nodes

    pick_dists = graph.multi_source_distances(pick_nodes)
    dispatch_dists = graph.multi_source_distances(dispatch_nodes)

    locations = (
        db.query(Location)
        .filter(Location.access_node_id.in_(list(graph.nodes.keys())))
        .all()
    )
    updated = 0
    for loc in locations:
        if loc.access_node_id is None:
            continue
        dp = pick_dists.get(loc.access_node_id)
        dd = dispatch_dists.get(loc.access_node_id)
        node = graph.nodes.get(loc.access_node_id)
        if node:
            offset = math.hypot(loc.x_coordinate - node.x_coordinate, loc.z_coordinate - node.y_coordinate)
        else:
            offset = 0.0
        # Add subtle vertical lift penalty so level 1 pick faces accurately beat high shelves
        vertical_penalty = (loc.level - 1) * 0.85
        if dp is not None:
            loc.distance_to_pick_m = round(dp + offset + vertical_penalty, 2)
        if dd is not None:
            loc.distance_to_dispatch_m = round(dd + offset + vertical_penalty, 2)
        updated += 1
    db.flush()
    return updated
