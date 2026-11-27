import { colabSignInRequest } from "../../shared/colab-gpu";
import {
  colabInstallCli,
  colabSetupStatus,
  colabSignIn,
  colabSignOut,
} from "../agents/colab";
import { takes, type Handlers } from "./context";

/** Google Colab CLI setup, OAuth sign-in, and balance check for OpenCode Labs. */
export function colabHandlers() {
  return {
    colabSetupStatus: takes([], () => colabSetupStatus()),
    colabInstallCli: takes([], () => colabInstallCli()),
    colabSignIn: takes([colabSignInRequest], (input) => colabSignIn(input)),
    colabSignOut: takes([], () => colabSignOut()),
  } satisfies Handlers;
}
