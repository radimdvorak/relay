import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ChatSummary } from "../../../shared/projects";
import { opensInVsCode } from "../../../shared/terminal-sessions";
import { api } from "../../lib/api";
import { chatKey } from "../../lib/chat-events";
import { useWindowFocused } from "../../lib/window-focus";

/**
 * Brings what was written in VS Code into a thread that carries on a VS
 * Code Codex chat: when the thread opens, and each time Relay comes to the
 * front again, as it does after a turn in VS Code.
 */
export function useVsCodeCatchUp(chat: ChatSummary | undefined) {
  const qc = useQueryClient();
  const focused = useWindowFocused();
  const chatId = chat?.id;
  const catchesUp = !!chat && opensInVsCode(chat);
  useEffect(() => {
    if (!chatId || !catchesUp || !focused) return;
    api
      .catchUpFromVsCode(chatId)
      .then((added) => {
        if (added) void qc.invalidateQueries({ queryKey: chatKey(chatId) });
      })
      .catch(() => {}); // the next focus tries again
  }, [chatId, catchesUp, focused, qc]);
}
