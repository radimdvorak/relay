import { expect, it, vi } from "vitest";
import { shell } from "electron";
import { reloadVsCodeWindow } from "../vscode-bridge";
import type { ApiContext } from "./context";
import { agentAppHandlers } from "./agent-apps";

vi.mock("electron", () => ({ shell: { openExternal: vi.fn() } }));

vi.mock("../vscode-bridge", () => ({
  reloadVsCodeWindow: vi.fn(),
}));

const THREAD = "11111111-1111-4111-8111-111111111111";
const COPY = "01a21950-3146-7713-9497-0b58062171a6";

function handlers(controls: {
  handOverCodex?: (id: string) => Promise<string>;
  vsCodeReloadTarget?: (id: string) => Promise<{
    folder: string;
    codexThread?: string;
    codexHomes: () => Promise<string[]>;
  }>;
  clearVsCodeHeld?: (id: string) => Promise<void>;
}) {
  const projectChats = { sessionControls: controls };
  return agentAppHandlers({ projectChats } as unknown as ApiContext);
}

it("lets go of the thread's Codex copy, then opens it in VS Code", async () => {
  const handOver = vi.fn(async () => COPY);
  await handlers({ handOverCodex: handOver }).openThreadInVsCode([THREAD]);
  expect(handOver).toHaveBeenCalledWith(THREAD);
  expect(shell.openExternal).toHaveBeenCalledWith(
    `vscode://openai.chatgpt/local/${COPY}`,
  );
});

it("opens nothing when Relay can't let go of the thread", async () => {
  vi.mocked(shell.openExternal).mockClear();
  const refused = async () => {
    throw new Error("Wait for the current answer");
  };
  await expect(
    handlers({ handOverCodex: refused }).openThreadInVsCode([THREAD]),
  ).rejects.toThrow("Wait for the current answer");
  expect(shell.openExternal).not.toHaveBeenCalled();
});

it("reloads VS Code for the thread and clears vsCodeHeld only when the lock releases", async () => {
  const clearVsCodeHeld = vi.fn(async () => {});
  const target = {
    folder: "/work/repo",
    codexThread: COPY,
    codexHomes: async () => ["/home/.codex"],
  };
  const api = handlers({
    vsCodeReloadTarget: vi.fn(async () => target),
    clearVsCodeHeld,
  });

  vi.mocked(reloadVsCodeWindow).mockResolvedValueOnce({
    installed: true,
    lockReleased: false,
  });
  expect(await api.reloadVsCodeForThread([THREAD])).toEqual({
    installed: true,
    lockReleased: false,
  });
  expect(clearVsCodeHeld).not.toHaveBeenCalled();

  vi.mocked(reloadVsCodeWindow).mockResolvedValueOnce({
    installed: false,
    lockReleased: true,
  });
  expect(await api.reloadVsCodeForThread([THREAD])).toEqual({
    installed: false,
    lockReleased: true,
  });
  expect(clearVsCodeHeld).toHaveBeenCalledWith(THREAD);
});
