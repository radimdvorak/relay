import type { AgentActivity } from "../../../shared/projects";
import { keptSteps, type ChecklistStep } from "../../../shared/agent-checklist";
import { foundNothing } from "../../../shared/call-actions";
import { normalizeWindowsDrivePath } from "../../platform/msys-path";
import { patchPaths } from "../activity";
import { acpWritten } from "../written-code";
import type { AcpToolCall } from "./protocol";

/** Tool kinds that change files. */
export const editKinds = new Set(["edit", "delete", "move"]);
/** Tool kinds that only look. */
export const lookKinds = new Set(["read", "search", "think", "fetch"]);

const kinds: Record<string, AgentActivity["kind"]> = {
  execute: "command",
  edit: "file",
  delete: "file",
  move: "file",
  read: "read",
  search: "search",
  fetch: "web",
};

/**
 * Shell tools an adapter left as kind "other". Amp on a GPT model calls the
 * Codex tools, and amp-acp only knows Claude's names.
 */
const shellTools = new Set([
  "shell_command",
  "shell",
  "exec_command",
  "local_shell",
  "bash",
]);

const statuses: Record<string, AgentActivity["status"]> = {
  completed: "complete",
  failed: "failed",
};

export const rawField = (raw: unknown, ...keys: string[]) => {
  if (typeof raw !== "object" || raw === null) return "";
  for (const key of keys) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
};

/** Antigravity calls a command that failed completed; its raw output says how it ended. */
function antigravityExitCode(rawOutput: unknown) {
  const code = (rawOutput as { exit_code?: unknown } | null | undefined)
    ?.exit_code;
  return typeof code === "number" ? code : undefined;
}

/**
 * What a call printed, out of its content blocks, or its raw output where it
 * has none. Some adapters pass a shell result on as its JSON, {output, exitCode}.
 */
function output(call: Partial<AcpToolCall>): {
  text: string;
  exitCode?: number;
} {
  const texts = (call.content ?? []).flatMap((item) =>
    item.type === "content" && item.content?.text ? [item.content.text] : [],
  );
  const raw = texts.length ? texts.join("\n") : call.rawOutput;
  // What went to stderr is often what says why it failed.
  const printed = () =>
    typeof raw === "string"
      ? raw
      : [rawField(raw, "output", "stdout"), rawField(raw, "stderr", "error", "message")]
          .filter(Boolean)
          .join("\n");
  const exitCode = antigravityExitCode(call.rawOutput);
  if (exitCode !== undefined) return { text: printed(), exitCode };
  if (typeof raw !== "string") return { text: printed() };
  if (!raw.trimStart().startsWith("{")) return { text: raw };
  try {
    const result = JSON.parse(raw) as {
      output?: unknown;
      exitCode?: unknown;
    } | null;
    const { output: text, exitCode } = result ?? {};
    if (typeof text === "string")
      return { text, ...(typeof exitCode === "number" ? { exitCode } : {}) };
  } catch {}
  return { text: raw };
}

const patchOf = (call: Partial<AcpToolCall>) =>
  rawField(call.rawInput, "patchText", "patch", "input");

/** Every file a call writes, from its diffs and, for edit kinds, its locations. */
export function acpEdits(
  call: Partial<AcpToolCall>,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const paths = new Set<string>();
  const add = (raw: string) => paths.add(normalizeWindowsDrivePath(raw, platform));
  for (const item of call.content ?? [])
    if (item.type === "diff" && item.path) add(item.path);
  if (call.kind && editKinds.has(call.kind))
    for (const location of call.locations ?? []) add(location.path);
  for (const path of patchPaths(patchOf(call))) add(path);
  return [...paths];
}

function activityKind(
  call: Partial<AcpToolCall>,
  patched: string[],
  command: string,
  tool: string,
): AgentActivity["kind"] {
  const mapped = kinds[call.kind ?? ""];
  if (mapped) return mapped;
  if (patched.length) return "file";
  if (command && shellTools.has(tool)) return "command";
  return "tool";
}

function activityPath(
  call: Partial<AcpToolCall>,
  patched: string[],
  platform: NodeJS.Platform,
) {
  const direct =
    call.locations?.[0]?.path ||
    rawField(call.rawInput, "Path", "path", "file_path", "filePath");
  if (direct) return normalizeWindowsDrivePath(direct, platform);
  if (patched.length > 1) return `${patched[0]} +${patched.length - 1} more`;
  return patched[0];
}

/**
 * A call as the trace shows it. ACP sends a call's fields once and then only
 * what changed, so `call` is everything heard about it so far.
 */
export function acpActivity(
  call: Partial<AcpToolCall> & { toolCallId: string },
  platform: NodeJS.Platform = process.platform,
): AgentActivity {
  const command = rawField(call.rawInput, "command", "cmd", "CommandLine");
  const tool =
    /^([\w.-]+)(?::|$)/.exec(call.title ?? "")?.[1]?.toLowerCase() ?? "";
  const patched = patchPaths(patchOf(call)).map((p) =>
    normalizeWindowsDrivePath(p, platform),
  );
  const kind = activityKind(call, patched, command, tool);
  const path = activityPath(call, patched, platform);
  const label =
    (kind === "command" && command) ||
    (kind === "file" && path) ||
    (kind === "read" && path) ||
    call.title ||
    call.kind ||
    "Tool";
  const printed = output(call);
  const detail = kind === "read" ? "" : printed.text;
  const status = statuses[call.status ?? ""] ?? "running";
  const exitCode = printed.exitCode ?? 0;
  const searchedEmpty = foundNothing(command, exitCode);
  const failedByExit =
    status === "complete" && exitCode !== 0 && !searchedEmpty;
  const written = acpWritten(call.content ?? [], platform);
  return {
    id: call.toolCallId.slice(0, 180),
    kind,
    status: failedByExit ? "failed" : status,
    label: label.slice(0, 500),
    ...(detail ? { detail: detail.slice(-8000) } : {}),
    ...(written.length ? { written } : {}),
  };
}

export type PlanEntry = { content: string; status?: string | null };

const planSuffix: Record<string, string> = {
  in_progress: " (working on it)",
  failed: " (failed)",
};

/** The agent's plan as a checklist. */
export const planText = (entries: PlanEntry[]) =>
  entries
    .map(
      (entry) =>
        `- [${entry.status === "completed" ? "x" : " "}] ${entry.content}${planSuffix[entry.status ?? ""] ?? ""}`,
    )
    .join("\n");

const stepStates: Record<string, ChecklistStep["state"]> = {
  in_progress: "now",
  completed: "done",
  failed: "failed",
};

/** The agent's checklist as the steps its row keeps. */
export const checklistSteps = (entries: { content: string; status?: string | null }[]) =>
  keptSteps(
    entries.map((entry) => ({
      text: entry.content,
      state: stepStates[entry.status ?? ""] ?? "next",
    })),
  );
