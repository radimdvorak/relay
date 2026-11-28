import { expect, it } from "vitest";
import { copyOpensInVsCode, type FromTerminal } from "./terminal-sessions";

const from = (over: Partial<FromTerminal>): FromTerminal => ({
  provider: "codex",
  session: "codex-vscode-01",
  how: "forked",
  open: false,
  vscode: true,
  through: "m1",
  ...over,
});

it("offers VS Code a Codex copy of its own chat once Codex has a session", () => {
  expect(
    copyOpensInVsCode({ fromTerminal: from({}), hasCodexSession: true }),
  ).toBe(true);
  expect(copyOpensInVsCode({ fromTerminal: from({}) })).toBe(false);
  expect(
    copyOpensInVsCode({
      fromTerminal: from({ vscode: undefined }),
      hasCodexSession: true,
    }),
  ).toBe(false);
  expect(
    copyOpensInVsCode({
      fromTerminal: from({ provider: "claude" }),
      hasCodexSession: true,
    }),
  ).toBe(false);
});
