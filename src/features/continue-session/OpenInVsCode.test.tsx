// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FromTerminal } from "../../../shared/terminal-sessions";
import { api } from "../../lib/api";
import {
  setCodexVsCodeLink,
  ThreadVsCodeLink,
  VsCodeLockStrip,
} from "./OpenInVsCode";

vi.mock("../../lib/api", () => ({
  api: { openThreadInVsCode: vi.fn(async () => {}) },
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  act(() => setCodexVsCodeLink(false));
});

const show = (
  agent: "codex" | "claude",
  chatId?: string,
  hasCodexSession = true,
  fromTerminal?: FromTerminal,
) =>
  act(() =>
    root.render(
      <ThreadVsCodeLink
        chat={
          chatId
            ? {
                id: chatId,
                ...(hasCodexSession ? { hasCodexSession: true } : {}),
                ...(fromTerminal ? { fromTerminal } : {}),
              }
            : undefined
        }
        agent={agent}
      />,
    ),
  );

it("offers a Codex thread to VS Code only when Settings ask for it, Codex has a session, and origin doesn't already show one", () => {
  show("codex", "t1");
  expect(container.textContent).toBe("");
  act(() => setCodexVsCodeLink(true));
  expect(container.textContent).toBe("Open in VS Code");
  show("codex", "t1", false);
  expect(container.textContent).toBe("");
  show("claude", "t1");
  expect(container.textContent).toBe("");
  // VS Code-origin threads already show Open in VS Code in their origin divider.
  show("codex", "t1", true, {
    provider: "codex",
    session: "s1",
    how: "resumed",
    open: false,
    vscode: true,
    through: "m1",
  });
  expect(container.textContent).toBe("");
  // No thread yet: nothing to open.
  show("codex");
  expect(container.textContent).toBe("");
});

it("opens the thread in VS Code", async () => {
  act(() => setCodexVsCodeLink(true));
  show("codex", "t1");
  await act(async () => container.querySelector("button")!.click());
  expect(api.openThreadInVsCode).toHaveBeenCalledWith("t1");
});

it("warns about VS Code's writer lock while held and not running, and lets you dismiss it", () => {
  act(() =>
    root.render(
      <VsCodeLockStrip chat={{ id: "t1", updated: 10, vsCodeHeld: true }} />,
    ),
  );
  expect(container.textContent).toContain("Developer: Reload Window");

  act(() => container.querySelector("button")!.click());
  expect(container.textContent).toBe("");

  // A new VS Code update brings the notice back; running hides it.
  act(() =>
    root.render(
      <VsCodeLockStrip chat={{ id: "t1", updated: 20, vsCodeHeld: true }} />,
    ),
  );
  expect(container.textContent).toContain("Developer: Reload Window");

  act(() =>
    root.render(
      <VsCodeLockStrip
        chat={{ id: "t1", updated: 20, vsCodeHeld: true, running: true }}
      />,
    ),
  );
  expect(container.textContent).toBe("");
});
