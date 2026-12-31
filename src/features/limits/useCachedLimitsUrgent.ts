import { useEffect, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { reportsUsage, type UsageProvider } from "../../../shared/agents";
import { SYSTEM_ACCOUNT, type AgentAccount } from "../../../shared/agent-accounts";
import type { ProviderUsage } from "../../../shared/provider-usage";
import { useAgentAccounts } from "../accounts/agent-accounts";
import {
  buildLimitsEntries,
  summarizeLimits,
  type LimitsComputer,
  type LimitsSource,
} from "./limits-model";

const LOCAL_COMPUTER: LimitsComputer = {
  id: "local",
  name: "This computer",
  local: true,
  state: "online",
};

/**
 * Derives the Activity Bar urgent reason strictly from already-cached local
 * provider-usage queries. Never triggers a fetch or spawns a CLI.
 */
export function readCachedLocalUrgent(
  qc: QueryClient,
  accounts: readonly AgentAccount[] | undefined,
  now: number,
): string | undefined {
  const signedIn = (accounts ?? []).filter((a) => a.signedIn);
  const sources: LimitsSource[] = [];

  for (const query of qc.getQueryCache().findAll({ queryKey: ["provider-usage"] })) {
    const key = query.queryKey;
    // Remote readings carry a 4th `there` tuple element; only local limits drive the dot.
    if (key.length !== 3) continue;
    const provider = key[1];
    const accountId = key[2];
    if (typeof provider !== "string" || !reportsUsage(provider)) continue;
    if (typeof accountId !== "string") continue;

    const usage = query.state.data as ProviderUsage | undefined;
    if (!usage?.windows.length) continue;

    const matching = signedIn.filter((a) => a.provider === provider);
    const matched = matching.find((a) => a.id === accountId);
    const accountLabel =
      matching.length > 1 ? matched?.label : undefined;

    sources.push({
      computerId: LOCAL_COMPUTER.id,
      provider: provider as UsageProvider,
      accountId: accountId || SYSTEM_ACCOUNT,
      accountLabel,
      plan: matched?.plan,
      loadState: "ready",
      stale: query.state.status === "error",
      usage,
    });
  }

  if (!sources.length) return undefined;
  const entries = buildLimitsEntries(sources, [LOCAL_COMPUTER], now);
  return summarizeLimits([LOCAL_COMPUTER], entries).urgentReason;
}

/** Subscribes to cached local usage readings without starting any background polls. */
export function useCachedLimitsUrgent(): string | undefined {
  const qc = useQueryClient();
  const accounts = useAgentAccounts()?.accounts;
  const [urgent, setUrgent] = useState<string | undefined>(() =>
    readCachedLocalUrgent(qc, accounts, Date.now()),
  );

  useEffect(() => {
    const recompute = () =>
      setUrgent(readCachedLocalUrgent(qc, accounts, Date.now()));
    recompute();
    return qc.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === "provider-usage") recompute();
    });
  }, [qc, accounts]);

  return urgent;
}
