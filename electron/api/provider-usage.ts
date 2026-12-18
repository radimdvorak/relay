import { z } from "zod";
import { accountIdSchema } from "../../shared/agent-accounts";
import { usageProviderSchema } from "../../shared/agents";
import { redeemCodexReset } from "../agents/codex/codex-resets";
import { readProviderUsage } from "../agents/provider-usage";
import { takes, type Handlers } from "./context";

/** Each agent's plan limits, and spending a saved reset of one. */
export function providerUsageHandlers() {
  return {
    providerUsage: takes(
      [usageProviderSchema, z.boolean().optional(), accountIdSchema.optional()],
      (provider, force, account) => readProviderUsage(provider, force, account),
    ),
    redeemCodexReset: takes(
      [accountIdSchema, z.string().min(1).max(200).nullable(), z.uuid()],
      (account, creditId, attempt) =>
        redeemCodexReset(account, creditId, attempt),
    ),
  } satisfies Handlers;
}
