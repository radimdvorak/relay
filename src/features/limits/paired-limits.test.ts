import { describe, expect, it } from "vitest";
import type { PairedComputer } from "../../../shared/handoff";
import { SESSION_MS, type ProviderUsage } from "../../../shared/provider-usage";
import {
  buildLimitsEntries,
  summarizeLimits,
  type LimitsComputer,
} from "./limits-model";
import {
  buildPairedLimits,
  buildPairedTargets,
  isQueryablePairedComputer,
} from "./paired-limits";

const now = new Date(2026, 9, 14, 14, 20).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const computer = (
  id: string,
  name: string,
  patch: Partial<PairedComputer> = {},
): PairedComputer => ({
  id,
  name,
  status: "online",
  ...patch,
});

describe("paired-limits", () => {
  it("never queries sleeping WSL, stopped WSL, connecting, denied or offline computers", () => {
    const paired: PairedComputer[] = [
      computer("online", "Workstation"),
      computer("asleep", "Ubuntu", { status: "online", asleep: true }),
      computer("stopped", "WSL", { status: "offline", stopped: true }),
      computer("connecting", "Lab", { status: "connecting" }),
      computer("denied", "Shared", { status: "denied" }),
      computer("offline", "Build server", { status: "offline" }),
    ];

    expect(paired.filter(isQueryablePairedComputer).map((c) => c.id)).toEqual([
      "online",
    ]);
    const targets = buildPairedTargets(paired);
    expect(new Set(targets.map((t) => t.computerId))).toEqual(
      new Set(["online"]),
    );
  });

  it("collapses old-Relay update messages into one group-level note", () => {
    const paired = [computer("old", "Office desktop")];
    const updateMsg = "Update Relay on the other computer to see its limits";

    const result = buildPairedLimits({
      paired,
      readingOf: (_id, provider) => ({
        data: { provider, windows: [], message: updateMsg },
        dataUpdatedAt: now,
        isError: false,
        staleSince: undefined,
      }),
      cachedOf: () => undefined,
      seenWithWindows: new Set(),
      now,
    });

    expect(result.computers).toEqual([
      {
        id: "old",
        name: "Office desktop",
        local: false,
        state: "needs-update",
        statusNote: "Update Relay there to see limits",
      },
    ]);
    expect(result.sources).toEqual([]);
  });

  it("keeps cached readings for offline computers as stale and marks past resets", () => {
    const paired = [
      computer("srv", "Build server", { status: "offline" }),
      computer("wsl", "Ubuntu", { status: "offline", stopped: true }),
      computer("lap", "Laptop", { status: "online", asleep: true }),
      computer("rev", "Shared", { status: "denied" }),
    ];
    const cachedCodex: ProviderUsage = {
      provider: "codex",
      message: null,
      windows: [
        {
          kind: "session",
          usedPercent: 56,
          resetsAt: now - 25 * MINUTE,
          periodMs: SESSION_MS,
        },
      ],
    };

    const result = buildPairedLimits({
      paired,
      readingOf: () => undefined,
      cachedOf: (id, provider) =>
        (id === "srv" || id === "rev") && provider === "codex"
          ? { data: cachedCodex, dataUpdatedAt: now - 2 * HOUR }
          : undefined,
      seenWithWindows: new Set(),
      now,
    });

    expect(result.computers.map((c) => [c.name, c.state, c.statusNote])).toEqual([
      ["Build server", "offline", "Offline · checked 2h ago"],
      ["Ubuntu", "wsl-stopped", "WSL stopped"],
      ["Laptop", "asleep", "Asleep"],
      ["Shared", "revoked", "No longer accepts this computer"],
    ]);
    // Revoked computer's cached readings are dropped; offline server keeps its stale reading.
    expect(result.sources.map((s) => s.computerId)).toEqual(["srv"]);

    const local: LimitsComputer = {
      id: "local",
      name: "This computer",
      local: true,
      state: "online",
    };
    const entries = buildLimitsEntries(
      result.sources,
      [local, ...result.computers],
      now,
    );
    expect(entries[0]!.meters[0]).toMatchObject({
      stale: true,
      hasResetSince: true,
      resetLabel: "Has reset since",
      paceLeftPercent: null,
    });
    // Remote entries never drive the local urgent dot or roomiest ranking.
    expect(
      summarizeLimits([local, ...result.computers], entries).urgentReason,
    ).toBeUndefined();
  });
});
