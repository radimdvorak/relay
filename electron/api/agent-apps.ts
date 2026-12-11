import { shell } from "electron";
import { codexInVsCodeUrl } from "../../shared/terminal-sessions";
import { idSchema } from "../../shared/validation";
import { reloadVsCodeWindow } from "../vscode-bridge";
import { takes, type ApiContext } from "./context";

/** A thread's agent conversation, opened in the agent's own editor extension. */
export function agentAppHandlers(ctx: ApiContext) {
  const { projectChats } = ctx;
  return {
    openThreadInVsCode: takes([idSchema], async (id) => {
      // VS Code could show the thread but not carry it on while Relay holds it.
      const codexThread = await projectChats.sessionControls.handOverCodex(id);
      await shell.openExternal(codexInVsCodeUrl(codexThread));
    }),
    catchUpFromVsCode: takes([idSchema], (id) =>
      projectChats.sessionControls.catchUpFromVsCode(id),
    ),
    reloadVsCodeForThread: takes([idSchema], async (id) => {
      const target = await projectChats.sessionControls.vsCodeReloadTarget(id);
      const result = await reloadVsCodeWindow(
        target.folder,
        target.codexThread,
        {
          openExternal: (url) => shell.openExternal(url),
          codexHomes: target.codexHomes,
        },
      );
      if (result.lockReleased)
        await projectChats.sessionControls.clearVsCodeHeld(id);
      return result;
    }),
  };
}
