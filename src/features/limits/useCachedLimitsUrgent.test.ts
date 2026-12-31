// @vitest-environment happy-dom
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { SESSION_MS, WEEK_MS } from "../../../shared/provider-usage";
import { usageKey } from "../agents/provider-usage";
import { readCachedLocalUrgent } from "./useCachedLimitsUrgent";

const now = new Date(2026, 9, 14, 14, 20).getTime();
const HOUR = 3_600_000;

describe("readCachedLocalUrgent", () => {
  it("returns undefined when cache is empty and never triggers fetches", () => {
    const qc = new QueryClient();
    expect(readCachedLocalUrgent(qc, undefined, now)).toBeUndefined();
    expect(qc.isFetching()).toBe(0);
  });

  it("reports a blocked local pool and ignores remote or credited pools", () => {
    const qc = new QueryClient();
    // Remote blocked pool should be ignored.
    qc.setQueryData(
      usageKey("claude", "default", { computerId: "workstation" }),
      {
        provider: "claude",
        message: null,
        windows: [
          {
            kind: "session",
            usedPercent: 100,
            resetsAt: now + HOUR,
            periodMs: SESSION_MS,
          },
        ],
      },
    );
    // Local Codex on credits should not light up.
    qc.setQueryData(usageKey("codex", "default"), {
      provider: "codex",
      message: null,
      windows: [
        {
          kind: "session",
          usedPercent: 100,
          resetsAt: now + HOUR,
          periodMs: SESSION_MS,
        },
      ],
      credits: { balance: 5000, unlimited: false },
    });
    expect(readCachedLocalUrgent(qc, undefined, now)).toBeUndefined();

    // Local blocked Claude without credits lights up the dot.
    qc.setQueryData(usageKey("claude", "default"), {
      provider: "claude",
      message: null,
      windows: [
        {
          kind: "session",
          usedPercent: 100,
          resetsAt: now + HOUR,
          periodMs: SESSION_MS,
        },
        {
          kind: "weekly",
          usedPercent: 40,
          resetsAt: now + 48 * HOUR,
          periodMs: WEEK_MS,
        },
      ],
    });
    expect(readCachedLocalUrgent(qc, undefined, now)).toBe(
      "Claude reached its limit",
    );
    expect(qc.isFetching()).toBe(0);
  });
});
