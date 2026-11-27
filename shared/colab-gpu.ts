import { z } from "zod";

export type ColabInstaller = "uv" | "pipx" | "pip3" | "pip";

/** Compute-unit reading reported by `colab usage`. */
export interface ColabUsage {
  balance: number;
  ratePerHour: number;
  activeAssignments: number;
}

/** Whether `google-colab-cli` is installed and signed in on this computer. */
export type ColabSetupState =
  | {
      status: "missing-cli";
      installer?: ColabInstaller;
      installCommand?: string;
    }
  | {
      status: "signed-out";
      cliPath: string;
      version?: string;
    }
  | {
      status: "ready";
      cliPath: string;
      version?: string;
      usage: ColabUsage;
    }
  | {
      status: "error";
      cliPath?: string;
      version?: string;
      message: string;
    };

export interface ColabSignInAttempt {
  attemptId: string;
  url: string;
}

export const colabSignInRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("start") }),
  z.object({
    kind: z.literal("complete"),
    attemptId: z.string().min(1).max(120),
    code: z.string().trim().min(1).max(4096),
  }),
  z.object({
    kind: z.literal("cancel"),
    attemptId: z.string().min(1).max(120),
  }),
]);

export type ColabSignInRequest = z.infer<typeof colabSignInRequest>;

export type ColabSignInResult =
  | { kind: "prompt"; attempt: ColabSignInAttempt }
  | { kind: "done"; setup: ColabSetupState };

export interface ColabGpuApi {
  /** Checks whether `google-colab-cli` is installed, signed in, and what CU balance it reports. */
  colabSetupStatus(): Promise<ColabSetupState>;
  /** Installs `google-colab-cli` via `uv`, `pipx`, or `pip`, then rechecks status. */
  colabInstallCli(): Promise<ColabSetupState>;
  /** Drives `colab`'s copy-paste Google OAuth flow without a terminal. */
  colabSignIn(input: ColabSignInRequest): Promise<ColabSignInResult>;
  /** Clears `colab`'s local OAuth credentials via `colab logout`. */
  colabSignOut(): Promise<ColabSetupState>;
}
