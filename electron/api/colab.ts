import {
  colabGpuStartOptions,
  colabSignInRequest,
} from "../../shared/colab-gpu";
import {
  colabGpuRuntime,
  colabInstallCli,
  colabSetupStatus,
  colabSignIn,
  colabSignOut,
} from "../agents/colab";
import { takes, type ApiContext, type Handlers } from "./context";

/** Google Colab CLI setup, OAuth sign-in, and managed G4 GPU runtime for OpenCode Labs. */
export function colabHandlers(ctx: ApiContext) {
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
