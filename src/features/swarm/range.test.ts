import { describe, expect, it } from "vitest";
import type { SwarmSnapshot, SwarmWorker } from "../../../shared/swarm";
import { minute, swarmPollInterval } from "./range";

function snapshotWith(workers: Partial<SwarmWorker>[]): SwarmSnapshot {
  return {
    posts: [],
    workers: workers.map((worker, i) => ({
      name: `worker-${i}`,
      state: "done",
      steps: [],
      spans: [],
      ...worker,
    })),
  };
}

describe("swarmPollInterval", () => {
  it("polls every 5s while the turn or any worker is actively running", () => {
    const done = snapshotWith([{ state: "done", spans: [[1000, 2000]] }]);

    expect(swarmPollInterval(true, done, 100 * minute)).toBe(5000);
    expect(
      swarmPollInterval(
        false,
        snapshotWith([{ state: "running", spans: [[1000, 2000]] }]),
        100 * minute,
      ),
    ).toBe(5000);
  });

  it("stops polling when all workers are done or sleeping past the grace window", () => {
    const now = 20 * minute;
    const doneOnly = snapshotWith([{ state: "done", spans: [[1000, now]] }]);

    expect(swarmPollInterval(false, doneOnly, now)).toBe(false);

    const staleSleeping = snapshotWith([
      { state: "done", spans: [[1000, now - 6 * minute]] },
      { state: "sleeping", spans: [[1000, now - 10 * minute]] },
    ]);

    expect(swarmPollInterval(false, staleSleeping, now)).toBe(false);
  });

  it("keeps a 30s poll briefly after recent activity when a worker is sleeping", () => {
    const now = 20 * minute;
    const recentHandoff = snapshotWith([
      { state: "done", spans: [[1000, now - 10_000]] },
      { state: "sleeping", spans: [[1000, now - 2 * minute]] },
    ]);

    expect(swarmPollInterval(false, recentHandoff, now)).toBe(30000);
  });
});
