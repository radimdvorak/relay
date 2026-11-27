import {
  colabGpuStartOptions,
  colabSignInRequest,
} from "../../shared/colab-gpu";
import { agentRuntime } from "../agents";
import {
  colabGpuRuntime,
  colabInstallCli,
  colabSetupStatus,
  colabSignIn,
  colabSignOut,
} from "../agents/colab";
import { takes, type ApiContext, type Handlers } from "./context";

async function reloadOpenCodeModels(): Promise<string | undefined> {
  const opencode = agentRuntime("opencode");
  try {
    // OpenCode reloads its shared service for all projects; the session key is unused.
    await opencode.reloadSession?.("");
    return undefined;
  } catch {
    // OpenCode may be mid-turn or not started yet; drop Relay's cached catalog anyway.
    await opencode.reloadModels?.(async () => {}).catch(() => {});
    return "Added to opencode.json; reload OpenCode models if it doesn't show up yet.";
  }
}

/** Google Colab CLI setup, OAuth sign-in, and managed G4 GPU runtime for OpenCode Labs. */
export function colabHandlers(ctx: ApiContext) {
  colabGpuRuntime.setOpenCodeReload(reloadOpenCodeModels);
  colabGpuRuntime.subscribe((state) => {
    ctx.window.send("relay:colab-gpu", state);
  });

  return {
    colabSetupStatus: takes([], () => colabSetupStatus()),
    colabInstallCli: takes([], () => colabInstallCli()),
    colabSignIn: takes([colabSignInRequest], (input) => colabSignIn(input)),
    colabSignOut: takes([], () => colabSignOut()),
    colabGpuState: takes([], () => colabGpuRuntime.state()),
    colabStartGpu: takes([colabGpuStartOptions], (options) =>
      colabGpuRuntime.start(options),
    ),
    colabStopGpu: takes([], () => colabGpuRuntime.stop()),
    colabReconnectTunnel: takes([], () => colabGpuRuntime.reconnectTunnel()),
  } satisfies Handlers;
}
