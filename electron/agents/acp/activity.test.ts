import { describe, expect, it } from "vitest";
import { acpActivity, acpEdits } from "./activity";

// What amp-acp sends for Amp on a GPT model: Codex tool names, kind "other",
// and the shell result passed on as its JSON.
describe("Codex-style tools behind an ACP adapter", () => {
  it("shows a shell_command as the command it ran, with its output", () => {
    const call = {
      toolCallId: "TU-1",
      kind: "other",
      status: "completed",
      title: "shell_command: git status --short",
      rawInput: { command: "git status --short", workdir: "/p" },
      content: [
        {
          type: "content",
          content: {
            type: "text",
            text: JSON.stringify({ output: " M a.ts\n", exitCode: 0 }),
          },
        },
      ],
    };
    expect(acpActivity(call)).toEqual({
      id: "TU-1",
      kind: "command",
      status: "complete",
      label: "git status --short",
      detail: " M a.ts\n",
    });
  });

  it("fails a command that exited non-zero, though the adapter called it completed", () => {
    const call = {
      toolCallId: "TU-2",
      kind: "other",
      status: "completed",
      title: "shell_command: rg x",
      rawInput: { command: "rg x" },
      content: [
        {
          type: "content",
          content: {
            type: "text",
            text: JSON.stringify({
              output: "rg: command not found\n",
              exitCode: 127,
            }),
          },
        },
      ],
    };
    expect(acpActivity(call)).toMatchObject({
      status: "failed",
      detail: "rg: command not found\n",
    });
  });

  it("reports the files an apply_patch writes", () => {
    const call = {
      toolCallId: "TU-3",
      kind: "other",
      status: "completed",
      title: "apply_patch: *** Begin Patch",
      rawInput: {
        patchText:
          "*** Begin Patch\n*** Add File: src/a.ts\n+x\n*** Update File: src/b.ts\n@@\n-y\n+z\n*** End Patch",
      },
      content: [{ type: "content", content: { type: "text", text: "Done" } }],
    };
    expect(acpEdits(call)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(acpActivity(call)).toMatchObject({
      kind: "file",
      label: "src/a.ts +1 more",
    });
  });

  it("leaves an unknown tool with a command argument as a plain tool", () => {
    const call = {
      toolCallId: "TU-4",
      kind: "other",
      title: "deploy: prod",
      rawInput: { command: "prod" },
    };
    expect(acpActivity(call)).toMatchObject({
      kind: "tool",
      label: "deploy: prod",
    });
  });
});

describe("a command Antigravity ran", () => {
  const ran = (command: string, exitCode: number, printed: string) => ({
    toolCallId: "call_1",
    name: "run_command",
    kind: "execute",
    status: "completed",
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 5000 },
    rawOutput: { output: printed, exit_code: exitCode },
    content: [
      { type: "content" as const, content: { type: "text", text: printed } },
    ],
  });

  it("failed when it exited with an error, though its call completed", () => {
    expect(acpActivity(ran("npm test", 1, "1 failed"))).toMatchObject({
      status: "failed",
      label: "npm test",
      detail: "1 failed",
    });
    expect(acpActivity(ran("npm test", 0, "ok")).status).toBe("complete");
  });

  it("is done when a search found nothing", () => {
    expect(acpActivity(ran("grep nothing a.txt", 1, "")).status).toBe(
      "complete",
    );
  });
});

it("shows what a command printed beside its exit code, whatever the field", () => {
  const activity = acpActivity({
    toolCallId: "c",
    kind: "execute",
    status: "completed",
    rawInput: { command: "npm test" },
    rawOutput: { exit_code: 1, stdout: "1 failed", stderr: "" },
  });
  expect(activity).toMatchObject({ status: "failed", detail: "1 failed" });
  const stderr = acpActivity({
    toolCallId: "d",
    kind: "execute",
    status: "completed",
    rawInput: { command: "git push" },
    rawOutput: { exit_code: 128, stdout: "", stderr: "fatal: no remote" },
  });
  expect(stderr).toMatchObject({
    status: "failed",
    detail: "fatal: no remote",
  });
});

describe("Windows drive paths with a leading slash from ACP", () => {
  it("normalizes read and edit paths from Antigravity on Windows, leaving POSIX alone", () => {
    const readCall = {
      toolCallId: "call_img",
      kind: "read",
      status: "completed",
      title: "Read demo.png",
      locations: [{ path: "/C:/Users/dev/AppData/Local/Temp/demo.png" }],
      rawInput: { Path: "C:\\Users\\dev\\AppData\\Local\\Temp\\demo.png" },
    };
    expect(acpActivity(readCall, "win32")).toMatchObject({
      kind: "read",
      status: "complete",
      label: "C:\\Users\\dev\\AppData\\Local\\Temp\\demo.png",
    });
    expect(acpActivity(readCall, "darwin")).toMatchObject({
      label: "/C:/Users/dev/AppData/Local/Temp/demo.png",
    });

    const editCall = {
      toolCallId: "call_edit",
      kind: "edit",
      status: "completed",
      locations: [{ path: "/C:/Users/dev/proj/a.ts" }],
      content: [
        {
          type: "diff",
          path: "/C:/Users/dev/proj/a.ts",
          oldText: "old",
          newText: "new",
        },
      ],
    };
    expect(acpEdits(editCall, "win32")).toEqual(["C:\\Users\\dev\\proj\\a.ts"]);
    expect(acpActivity(editCall, "win32")).toMatchObject({
      kind: "file",
      label: "C:\\Users\\dev\\proj\\a.ts",
      written: [
        {
          kind: "swap",
          path: "C:\\Users\\dev\\proj\\a.ts",
          edits: [{ old: "old", new: "new" }],
        },
      ],
    });
  });

  it("falls back to Antigravity's capitalized Path input when locations is absent", () => {
    const call = {
      toolCallId: "call_path",
      kind: "read",
      status: "completed",
      title: "Read shot.png",
      rawInput: { Path: "/C:/Users/dev/shot.png" },
    };
    expect(acpActivity(call, "win32")).toMatchObject({
      kind: "read",
      label: "C:\\Users\\dev\\shot.png",
    });
  });
});
