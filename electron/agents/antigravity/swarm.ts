import { open, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  SwarmSnapshot,
  SwarmWorker,
  SwarmPost,
} from "../../../shared/swarm";
import { appDataDir } from "./account";

const member = z.object({
  conversation_id: z.uuid(),
  phase: z.string(),
  wake_mode: z.string().optional(),
  model: z.string().optional(),
  workspace_mode: z.string().optional(),
  killed: z.boolean().optional(),
});

const roster = z.object({ members: z.record(z.string(), z.unknown()) });

const post = z.object({
  agent: z.string(),
  text: z.string(),
  seq: z.int().optional(),
  time: z.string().optional(),
});

const tool = z.object({
  name: z.string(),
  args: z.object({ Path: z.string().optional() }).optional().catch(undefined),
});

const event = z.object({
  created_at: z.string(),
  type: z.string().optional(),
  tool_calls: z.array(tool).optional().catch(undefined),
});

const PASSIVE_TOOLS = new Set(["read_board", "swarm_wait"]);

interface Burst {
  start: number;
  end: number;
  hasAnyTool: boolean;
  hasActiveTool: boolean;
  onlySystem: boolean;
}

// Timer check-ins and unhandled wakeups (read_board + swarm_wait only) must
// not extend the timeline once real work has stopped.
function burstHasWork(burst: Burst) {
  if (burst.hasActiveTool) return true;
  if (burst.hasAnyTool) return false;
  return !burst.onlySystem;
}

// Show what ran without exposing command arguments, file contents or model reasoning.
function toolLabel(call: z.infer<typeof tool>) {
  const file = call.args?.Path?.replace(/^"(.*)"$/, "$1")
    .split(/[\\/]/)
    .at(-1);
  if (call.name === "read_file" && file) return "Read " + file.slice(0, 120);
  return call.name.replaceAll("_", " ").slice(0, 100);
}

async function optionalFile(path: string) {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

// The engine appends JSONL while Relay is reading. Ignore incomplete records.
async function records(path: string, consume: (row: unknown) => void) {
  const file = await open(path, "r");
  try {
    for await (const line of file.readLines()) {
      if (!line) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      consume(value);
    }
  } finally {
    await file.close();
  }
}

type Activity = Pick<SwarmWorker, "spans" | "steps">;
const cache = new Map<
  string,
  { mtime: number; size: number; data: Activity }
>();

async function activity(path: string): Promise<Activity> {
  const info = await optionalFile(path);
  const data: Activity = { spans: [], steps: [] };
  if (!info?.isFile()) return data;
  const previous = cache.get(path);
  if (previous?.mtime === info.mtimeMs && previous.size === info.size)
    return previous.data;
  const { spans, steps } = data;
  const bursts: Burst[] = [];

  await records(path, (row) => {
    const step = event.safeParse(row).data;
    if (!step) return;
    const time = Date.parse(step.created_at);
    if (!Number.isFinite(time)) return;
    const calls = step.tool_calls ?? [];

    for (const call of calls) {
      steps.push({ time, label: toolLabel(call) });
      if (steps.length > 6) steps.shift();
    }

    let burst = bursts.at(-1);

    // Quiet minutes separate bursts. A timestamp alone isn't a running timer.
    if (!burst || time - burst.end > 60_000) {
      burst = {
        start: time,
        end: time,
        hasAnyTool: false,
        hasActiveTool: false,
        onlySystem: true,
      };
      bursts.push(burst);
    } else {
      burst.end = Math.max(burst.end, time);
    }

    if (step.type !== "SYSTEM_MESSAGE") burst.onlySystem = false;

    for (const call of calls) {
      burst.hasAnyTool = true;
      if (!PASSIVE_TOOLS.has(call.name)) burst.hasActiveTool = true;
    }
  });

  for (const burst of bursts) {
    if (burstHasWork(burst)) spans.push([burst.start, burst.end]);
  }
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(path, { mtime: info.mtimeMs, size: info.size, data });
  return data;
}

async function reports(path: string) {
  const done = new Set<string>();
  const posts: SwarmPost[] = [];
  if (!(await optionalFile(path))?.isFile()) return { done, posts };
  await records(path, (row) => {
    const message = post.safeParse(row).data;
    if (!message) return;
    if (message.agent === "coordinator") {
      for (const [, name] of message.text.matchAll(/@([\w-]+)/g))
        done.delete(name!);
      return;
    }
    const reported = /^(?:@[\w-]+\s+)*\[done\]/i.test(message.text);
    if (reported) done.add(message.agent);
    else done.delete(message.agent);
    if (message.seq === undefined) return;
    const body = message.text.replace(
      /^(?:@coordinator\s+)?(?:\[done\]\s*)?/i,
      "",
    );
    posts.push({
      seq: message.seq,
      agent: message.agent,
      time: message.time?.match(/\d{2}:\d{2}/)?.[0] ?? "",
      text: body.length > 4000 ? body.slice(0, 4000) + "…" : body,
    });
    if (posts.length > 50) posts.shift();
  });
  return { done, posts };
}

function status(
  m: z.infer<typeof member>,
  reported: boolean,
): SwarmWorker["state"] {
  if (m.phase === "FAILED" || m.phase === "ERROR") return "failed";
  // Live workers keep phase "RUNNING" even while asleep on the board;
  // wake_mode is "working" only during an active turn.
  if (m.phase === "RUNNING" && !m.killed && m.wake_mode === "working")
    return "running";
  if (reported || m.phase === "DONE") return "done";
  if (m.killed || m.phase === "KILLED") return "stopped";
  if (m.phase === "RUNNING") return m.wake_mode ? "sleeping" : "running";
  return "sleeping";
}

export async function readSwarm(
  home: string,
  session: string,
): Promise<SwarmSnapshot | null> {
  if (!z.uuid().safeParse(session).success) return null;
  const brain = join(home, appDataDir, "brain");
  const dir = join(brain, session, ".system_generated", "swarm");
  const path = join(dir, "members.json");
  if (!(await optionalFile(path))?.isFile()) return null;
  const { members } = roster.parse(JSON.parse(await readFile(path, "utf8")));
  const { done, posts } = await reports(join(dir, "board.jsonl"));
  const workers: SwarmWorker[] = [];
  for (const [name, value] of Object.entries(members)) {
    const m = member.safeParse(value).data;
    if (!m || m.conversation_id === session || name === "coordinator") continue;
    const path = join(
      brain,
      m.conversation_id,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    const data = await activity(path);
    workers.push({
      name,
      state: status(m, done.has(name)),
      model: m.model,
      workspace: m.workspace_mode,
      ...data,
    });
  }
  workers.sort(
    (a, b) => (a.spans[0]?.[0] ?? Infinity) - (b.spans[0]?.[0] ?? Infinity),
  );
  return workers.length ? { workers, posts: posts.reverse() } : null;
}
