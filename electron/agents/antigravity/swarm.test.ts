import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readSwarm } from "./swarm";

it("scopes workers to the session and follows appended events and reassignment", async () => {
  const home = await mkdtemp(join(tmpdir(), "swarm-"));
  try {
    const session = randomUUID();
    const id = randomUUID();
    const brain = join(home, "antigravity-acp", "brain");
    const dir = join(brain, session, ".system_generated", "swarm");
    const logs = join(brain, id, ".system_generated", "logs");
    await mkdir(dir, { recursive: true });
    await mkdir(logs, { recursive: true });
    expect(await readSwarm(home, session)).toBeNull();
    await writeFile(
      join(dir, "members.json"),
      JSON.stringify({
        members: {
          coordinator: { conversation_id: session, phase: "RUNNING" },
          invalid: { conversation_id: "../other", phase: "RUNNING" },
          editor: { conversation_id: id, phase: "RUNNING" },
        },
      }),
    );
    const board = join(dir, "board.jsonl");
    await writeFile(
      board,
      JSON.stringify({
        agent: "editor",
        seq: 1,
        time: "2026-12-21 13:15:00",
        text: "@coordinator [done] Report",
      }) + "\n",
    );
    const log = join(logs, "transcript.jsonl");
    const row = (t: number) =>
      JSON.stringify({
        created_at: new Date(t).toISOString(),
        content: "not for display",
        tool_calls: [
          { name: "read_file", args: { Path: '"/project/src/index.ts"' } },
          { name: "run_command", args: { CommandLine: "private command" } },
        ],
      });
    await writeFile(
      log,
      [row(1000), row(3000), row(90000).slice(0, 12)].join("\n"),
    );
    expect((await readSwarm(home, session))?.workers).toMatchObject([
      { name: "editor", state: "done", spans: [[1000, 3000]] },
    ]);
    const snapshot = await readSwarm(home, session);
    expect(snapshot?.posts).toEqual([
      { seq: 1, time: "13:15", agent: "editor", text: "Report" },
    ]);
    expect(snapshot?.workers[0].steps.slice(-2)).toEqual([
      { label: "Read index.ts", time: 3000 },
      { label: "run command", time: 3000 },
    ]);
    expect(JSON.stringify(snapshot)).not.toMatch(
      /private command|not for display|project\/src/,
    );
    await appendFile(
      board,
      JSON.stringify({ agent: "coordinator", text: "@editor verify again" }),
    );
    await appendFile(log, row(90000).slice(12));
    expect((await readSwarm(home, session))?.workers).toMatchObject([
      {
        name: "editor",
        state: "running",
        spans: [
          [1000, 3000],
          [90000, 90000],
        ],
      },
    ]);
    expect(await readSwarm(home, "../" + session)).toBeNull();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("uses wake_mode, non-coordinator [done] handoffs, and drops passive monitor check-ins", async () => {
  const home = await mkdtemp(join(tmpdir(), "swarm-wake-"));
  try {
    const session = randomUUID();
    const workerId = randomUUID();
    const monitorId = randomUUID();
    const activeId = randomUUID();
    const brain = join(home, "antigravity-acp", "brain");
    const dir = join(brain, session, ".system_generated", "swarm");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "members.json"),
      JSON.stringify({
        members: {
          coordinator: {
            conversation_id: session,
            phase: "RUNNING",
            wake_mode: "mentions",
          },
          worker: {
            conversation_id: workerId,
            phase: "RUNNING",
            wake_mode: "mentions",
            killed: false,
          },
          monitor: {
            conversation_id: monitorId,
            phase: "RUNNING",
            wake_mode: "mentions",
            killed: false,
          },
          active: {
            conversation_id: activeId,
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
          },
        },
      }),
    );

    await writeFile(
      join(dir, "board.jsonl"),
      [
        JSON.stringify({
          agent: "worker",
          seq: 1,
          time: "2026-12-29 15:58:00",
          text: "@verifier [done] Handed off to verifier",
        }),
        JSON.stringify({
          agent: "active",
          seq: 2,
          time: "2026-12-29 15:46:00",
          text: "@coordinator [done] Earlier milestone",
        }),
      ].join("\n") + "\n",
    );

    const writeLog = async (id: string, entries: unknown[]) => {
      const logs = join(brain, id, ".system_generated", "logs");
      await mkdir(logs, { recursive: true });
      await writeFile(
        join(logs, "transcript.jsonl"),
        entries.map((entry) => JSON.stringify(entry)).join("\n"),
      );
    };

    const ts = (minutes: number, seconds = 0) =>
      new Date(Date.UTC(2026, 11, 29, 14, minutes, seconds)).toISOString();

    await writeLog(workerId, [
      {
        created_at: ts(55, 0),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "edit_file" }],
      },
      {
        created_at: ts(56, 0),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "post_message" }, { name: "swarm_wait" }],
      },
    ]);

    await writeLog(monitorId, [
      {
        created_at: ts(5, 0),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "schedule" }, { name: "swarm_wait" }],
      },
      { created_at: ts(59, 0), type: "SYSTEM_MESSAGE", tool_calls: [] },
      {
        created_at: ts(59, 1),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "read_board" }],
      },
      {
        created_at: ts(59, 5),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "swarm_wait" }],
      },
      { created_at: ts(62, 0), type: "SYSTEM_MESSAGE", tool_calls: [] },
    ]);

    await writeLog(activeId, [
      {
        created_at: ts(55, 10),
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "run_command" }],
      },
    ]);

    const snapshot = await readSwarm(home, session);
    const byName = new Map(snapshot?.workers.map((w) => [w.name, w]));

    expect(byName.get("worker")?.state).toBe("done");
    expect(byName.get("monitor")?.state).toBe("sleeping");
    expect(byName.get("active")?.state).toBe("running");

    // Monitor's passive read_board/swarm_wait timer tick and bare SYSTEM_MESSAGE
    // wakeup must not add timeline spans past real work.
    expect(byName.get("monitor")?.spans).toEqual([
      [Date.parse(ts(5, 0)), Date.parse(ts(5, 0))],
    ]);
    expect(byName.get("worker")?.spans).toEqual([
      [Date.parse(ts(55, 0)), Date.parse(ts(56, 0))],
    ]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
