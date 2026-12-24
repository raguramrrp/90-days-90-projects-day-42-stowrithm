import { useEffect, useState } from 'react';
import { apiFetch } from '../api';

export interface LiveRobot {
  vehicle_code: string;
  vehicle_type: string;
  model_name: string;
  capacity_kg: number;
  x: number;
  z: number;
  heading: number;
  battery_pct: number;
  state: string;
  current_node_code: string;
  carrying_sku: string | null;
  carrying_name: string | null;
  active_job_id: string | null;
  target_loc_code: string | null;
  distance_traveled_m: number;
  jobs_completed: number;
  health_pct?: number;
  maintenance_due?: boolean;
  path_preview: Array<{ x: number; z: number; node_code: string }>;
}

export interface FacilitySystems {
  lights_on: boolean;
  lights_mode: 'normal' | 'dim' | 'lights_out';
  lights_brightness: number;
  conveyor_on: boolean;
  conveyor_speed: number;
  scanner_gate_on: boolean;
  dock_01_open: boolean;
  dock_02_open: boolean;
  dock_02_trailer_locked: boolean;
  hvac_on: boolean;
  cold_setpoint_c: number;
  charging_enabled: boolean;
  auto_charge_threshold_pct?: number;
  auto_wave_enabled?: boolean;
  traffic_mode?: 'standard' | 'strict' | 'express';
  fire_containment?: boolean;
  zone_lights?: Record<string, boolean>;
}

export interface EnergyTelemetry {
  power_kw: number;
  baseline_kw: number;
  savings_pct: number;
  kwh_saved: number;
  lights_kw: number;
  hvac_kw: number;
  conveyor_kw: number;
  charging_kw: number;
}

export interface SafetyInterlock {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface AutomationState {
  warehouse_id: number;
  running: boolean;
  estop: boolean;
  speed: number;
  tick: number;
  active_waves: number;
  pending_jobs: number;
  completed_orders: number;
  blocked_nodes: string[];
  zone_d_temp_c: number;
  zone_d_humidity: number;
  active_reservations: number;
  systems?: FacilitySystems;
  energy?: EnergyTelemetry;
  interlocks?: SafetyInterlock[];
  robots: LiveRobot[];
  conveyor_items: Array<{ id: string; sku: string; progress: number }>;
  exceptions: Array<{
    id: string;
    kind: string;
    title: string;
    entity: string;
    severity: string;
    auto_action: string;
    status: string;
    created_at: string;
  }>;
  open_exceptions: number;
  events: Array<{
    id: string;
    tick: number;
    timestamp: string;
    kind: string;
    entity: string;
    severity: string;
    message: string;
  }>;
  sensors: Array<{
    tick: number;
    temp_c: number;
    humidity_pct: number;
    status: string;
  }>;
}

export function useAutomationWS(enabled = true) {
  const [state, setState] = useState<AutomationState | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let cancelled = false;
    let pollTimer: number | null = null;

    // Seed immediately via REST so UI paints with zero delay
    apiFetch<AutomationState>('/automation/state')
      .then((d) => {
        if (!cancelled) setState(d);
      })
      .catch(() => undefined);

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${protocol}://${window.location.host}/api/v1/ws/automation`;

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          if (!cancelled) setConnected(true);
        };
        ws.onmessage = (evt) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse(evt.data) as AutomationState;
            setState(payload);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          if (cancelled) return;
          setConnected(false);
          // Graceful fallback poll if WS closes
          pollTimer = window.setTimeout(() => {
            if (!cancelled) connect();
          }, 2500);
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        setConnected(false);
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      ws?.close();
    };
  }, [enabled]);

  return { state, connected, setState };
}
