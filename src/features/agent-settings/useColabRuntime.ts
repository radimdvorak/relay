import { useContext, useEffect, useRef, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import {
  COLAB_G4_BURN_RATE,
  isColabBilling,
  type ColabGpuStartOptions,
  type ColabGpuState,
} from "../../../shared/colab-gpu";
import { api } from "../../lib/api";

export function formatColabElapsed(startedAt: number, now: number): string {
  const total = Math.max(0, Math.floor((now - startedAt) / 1000));
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}m ${secs}s`;
}

export function estimateColabBurn(startedAt: number, now: number): string {
  const hours = Math.max(0, (now - startedAt) / 3_600_000);
  return (hours * COLAB_G4_BURN_RATE).toFixed(2);
}

/** Tracks the managed Google Colab G4 runtime state from the main process. */
export function useColabRuntime() {
  const qc = useContext(QueryClientContext);
  const [gpu, setGpu] = useState<ColabGpuState>({ status: "idle" });
  const [error, setError] = useState<unknown>();
  const [now, setNow] = useState(() => Date.now());
  const lastStatus = useRef<ColabGpuState["status"]>("idle");

  useEffect(() => {
    let alive = true;
    void api
      .colabGpuState()
      .then((initial) => {
        if (!alive) return;
        lastStatus.current = initial.status;
        setGpu(initial);
      })
      .catch(() => {});
    const off = api.onColabGpuState((next) => {
      if (!alive) return;
      const prev = lastStatus.current;
      lastStatus.current = next.status;
      setGpu(next);
      if (
        prev !== next.status &&
        (next.status === "running" || next.status === "idle")
      ) {
        void qc?.invalidateQueries({ queryKey: ["agent-models", "opencode"] });
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, [qc]);

  const billing = isColabBilling(gpu);

  useEffect(() => {
    if (!billing) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [billing]);

  async function start(options: ColabGpuStartOptions) {
    setError(undefined);
    try {
      setGpu(await api.colabStartGpu(options));
    } catch (e) {
      setError(e);
    }
  }

  async function stop() {
    setError(undefined);
    try {
      setGpu(await api.colabStopGpu());
    } catch (e) {
      setError(e);
    }
  }

  async function reconnect() {
    setError(undefined);
    try {
      setGpu(await api.colabReconnectTunnel());
    } catch (e) {
      setError(e);
    }
  }

  return { gpu, now, error, start, stop, reconnect };
}

export type ColabRuntimeController = ReturnType<typeof useColabRuntime>;
