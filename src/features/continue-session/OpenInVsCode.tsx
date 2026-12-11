import { memo, useState } from "react";
import type { AgentProvider } from "../../../shared/agents";
import type { ChatSummary } from "../../../shared/projects";
import { opensInVsCode } from "../../../shared/terminal-sessions";
import { errorMessage } from "../../../shared/error-message";
import { api } from "../../lib/api";
import { fileSetting } from "../../lib/settings-file";
import { VsCodeMark } from "../../ui/BrandIcons";
import "../handoff/waiting-strip.css";

/** Whether every Codex thread offers Continue in VS Code above its composer; off unless asked for. Kept in settings.json. */
const codexLink = fileSetting<boolean>({
  path: ["threads", "openInVsCode"],
  parse: (saved) => saved === true,
  serialize: (on) => (on ? true : undefined),
});

export const useCodexVsCodeLink = codexLink.use;
export const setCodexVsCodeLink = codexLink.set;

/**
 * Opens the thread's Codex conversation in VS Code, letting go of it here
 * first. VS Code's chat list shows a new one only after a reload, but a link
 * opens it straight away.
 */
export function OpenInVsCode({
  chatId,
  logo = false,
  label = "Open in VS Code",
}: {
  chatId: string;
  logo?: boolean;
  label?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const open = () => {
    setFailed(undefined);
    api
      .openThreadInVsCode(chatId)
      .catch((e: unknown) => setFailed(errorMessage(e)));
  };
  return (
    <button type="button" className="text-button" title={failed} onClick={open}>
      {logo && <VsCodeMark size={13} />}
      {failed ? "Couldn't open VS Code" : label}
    </button>
  );
}

/**
 * Continue in VS Code at the right of the composer's row: always shown on
 * threads already linked to VS Code (the origin divider scrolls out of sight),
 * and on every Codex thread when Settings ask for it.
 */
export const ThreadVsCodeLink = memo(function ThreadVsCodeLink({
  chat,
  agent,
}: {
  chat?: Pick<
    ChatSummary,
    "id" | "fromTerminal" | "hasCodexSession" | "openedInVsCode"
  >;
  agent?: AgentProvider;
}) {
  const on = useCodexVsCodeLink();
  if (!chat?.id) return null;
  const linked =
    opensInVsCode(chat) || (!!chat.openedInVsCode && !!chat.hasCodexSession);
  const optedIn = on && agent === "codex" && !!chat.hasCodexSession;
  if (!linked && !optedIn) return null;
  return (
    <span className="thread-vscode-link">
      <OpenInVsCode chatId={chat.id} label="Continue in VS Code" logo />
    </span>
  );
});

/**
 * Quiet reminder above the composer when VS Code may still hold Codex's
 * single-writer lock on this thread, so the user knows before hitting send.
 */
export function VsCodeLockStrip({
  chat,
}: {
  chat: Pick<ChatSummary, "id" | "updated" | "vsCodeHeld" | "running">;
}) {
  const key = `${chat.id}:${chat.updated}`;
  const [dismissedKey, setDismissedKey] = useState<string>();
  if (!chat.vsCodeHeld || chat.running || dismissedKey === key) return null;
  return (
    <div className="waiting-strip settled" role="status">
      <div className="waiting-strip-head">
        <VsCodeMark size={14} />
        <span className="waiting-strip-text">
          <b>Thread is open in VS Code</b>
          <span>
            {" "}
            · run Developer: Reload Window there before sending here
          </span>
        </span>
        <button type="button" onClick={() => setDismissedKey(key)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
