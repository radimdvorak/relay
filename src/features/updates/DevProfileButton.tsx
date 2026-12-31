import { useState } from "react";
import { Activity } from "lucide-react";

interface ReactonProfileResult {
  path: string;
  summary: string;
}

type ReactonProfiler = (options?: {
  seconds?: number;
  settleMs?: number;
  onPhase?: (phase: "arming" | "recording") => void;
}) => Promise<ReactonProfileResult>;

function getProfiler(): ReactonProfiler | undefined {
  const fn = (window as unknown as { __reactonProfile?: unknown })
    .__reactonProfile;
  return typeof fn === "function" ? (fn as ReactonProfiler) : undefined;
}

/**
 * Dev-only titlebar trigger exposed by Reacton's host to capture a 5s idle/live
 * GPU + CPU + Reacton frame profile without perturbing the window during capture.
 */
export function DevProfileButton() {
  const profiler = getProfiler();
  const [phase, setPhase] = useState<
    "idle" | "arming" | "recording" | "saved" | "error"
  >("idle");
  const [detail, setDetail] = useState<string>("");

  if (!profiler) return null;

  const busy = phase === "arming" || phase === "recording";
  const label =
    phase === "arming"
      ? "Wait…"
      : phase === "recording"
        ? "Rec 5s"
        : phase === "saved"
          ? "Saved"
          : phase === "error"
            ? "Err"
            : "Profile";

  const title = detail
    ? `${detail} (click to profile again)`
    : "Record a 5s GPU, CPU & Reacton frame snapshot to /tmp/reacton-profile-latest.json";

  return (
    <button
      type="button"
      className="sb-update sb-dev-profile"
      aria-label="Profile Relay"
      disabled={busy}
      title={title}
      onClick={() => {
        if (busy) return;
        setDetail("");
        void profiler({
          seconds: 5,
          settleMs: 1000,
          onPhase: (p) => setPhase(p),
        })
          .then((res) => {
            setDetail(`${res.summary} · ${res.path}`);
            setPhase("saved");
            void navigator.clipboard?.writeText(res.path).catch(() => {});
          })
          .catch((e) => {
            setDetail(String(e));
            setPhase("error");
          });
      }}
    >
      <Activity size={12} />
      <span>{label}</span>
    </button>
  );
}
