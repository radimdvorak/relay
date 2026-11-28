import type { ChatCore } from "./core";
import { assertHere } from "./handoff";
import { reloadSessions } from "./session-reload";

/**
 * Ends the thread's Codex process, so VS Code's Codex panel can carry on its
 * Codex thread: Codex lets one program at a time write to a thread. The next
 * turn here resumes it. Refused while an answer runs, which it would cut off.
 * Answers the Codex thread's id.
 */
function handOverCodex(core: ChatCore, id: string) {
  return core.control(id, async () => {
    const answering = core.active.has(id) || core.active.hasSide(id);
    if (answering)
      throw new Error(
        "Wait for the current answer before opening the thread in VS Code.",
      );
    const chat = await core.storage.load(id);
    assertHere(chat);
    const codexThread = chat.sessions?.codex?.thread;
    if (!codexThread)
      throw new Error("Codex hasn't answered in this thread yet.");
    await core.sessions.letGo(id, "codex");
    return codexThread;
  });
}

/** What a thread's controls do to its agent sessions. */
export const sessionControls = (core: ChatCore) => ({
  /** Restarts the thread's agent on its conversation, to load what changed on disk since. */
  reload: (id: string) => reloadSessions(core, id),
  handOverCodex: (id: string) => handOverCodex(core, id),
});
