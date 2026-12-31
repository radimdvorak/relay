import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usageProviders } from "../../../shared/agents";
import {
  SYSTEM_ACCOUNT,
  hasAccounts,
  type AgentAccount,
} from "../../../shared/agent-accounts";
import { shortAge } from "../../../shared/chat-activity";
import type { ProviderUsage } from "../../../shared/provider-usage";
import { useNow } from "../../lib/useNow";
import { useAgentAccounts } from "../accounts/agent-accounts";
import {
  usageKey,
  useUsageReadings,
  type UsageAccount,
} from "../agents/provider-usage";
import { usePairedComputers } from "../handoff/usePairedComputers";
import {
  buildLimitsEntries,
  summarizeLimits,
  type LimitsComputer,
  type LimitsSource,
} from "./limits-model";
import { buildPairedLimits, buildPairedTargets } from "./paired-limits";

const LOCAL_COMPUTER: LimitsComputer = {
  id: "local",
  name: "This computer",
  local: true,
  state: "online",
};

/**
 * Remembers which provider+account keys returned limits earlier in this session
 * so an unused provider stays hidden, while one that stops working shows its error.
 */
const seenWithWindows = new Set<string>();

interface LocalTarget extends UsageAccount {
  key: string;
  knownSignedIn: boolean;
  accountLabel?: string;
  plan?: string;
}

interface ReadingView {
  data: ProviderUsage | undefined;
  dataUpdatedAt: number;
  isFetching: boolean;
  isError: boolean;
  staleSince: number | undefined;
}

export function buildLocalTargets(
  accounts: readonly AgentAccount[] | undefined,
): LocalTarget[] {
  const signedIn = (accounts ?? []).filter((a) => a.signedIn);
  const targets: LocalTarget[] = [];

  for (const provider of usageProviders) {
    if (hasAccounts(provider)) {
      const matching = signedIn.filter((a) => a.provider === provider);
      const several = matching.length > 1;
      for (const account of matching) {
        targets.push({
          key: `local:${provider}:${account.id}`,
          provider,
          account: account.id,
          knownSignedIn: true,
          accountLabel: several ? account.label : undefined,
          plan: account.plan,
        });
      }
      continue;
    }

    targets.push({
      key: `local:${provider}:${SYSTEM_ACCOUNT}`,
      provider,
      account: SYSTEM_ACCOUNT,
      knownSignedIn: false,
    });
  }

  return targets;
}

function sourceForLocalReading(
  target: LocalTarget,
  reading: ReadingView,
  now: number,
): LimitsSource | null {
  const usage = reading.data;
  const hasWindows = Boolean(usage?.windows.length);
  if (hasWindows) seenWithWindows.add(target.key);
  const hadWindows = seenWithWindows.has(target.key);
  const accountId = target.account ?? SYSTEM_ACCOUNT;

  if (hasWindows && usage) {
    const stale = reading.staleSince !== undefined;
    return {
      computerId: LOCAL_COMPUTER.id,
      provider: target.provider,
      accountId,
      accountLabel: target.accountLabel,
      plan: target.plan,
      loadState: "ready",
      stale,
      staleAge: stale
        ? `Checked ${shortAge(reading.staleSince!, now)} ago`
        : undefined,
      usage,
    };
  }

  if (!usage && reading.isFetching && (target.knownSignedIn || hadWindows)) {
    return {
      computerId: LOCAL_COMPUTER.id,
      provider: target.provider,
      accountId,
      accountLabel: target.accountLabel,
      plan: target.plan,
      loadState: "checking",
      usage: { provider: target.provider, windows: [], message: null },
    };
  }

  if (hadWindows && (reading.isError || usage?.message)) {
    return {
      computerId: LOCAL_COMPUTER.id,
      provider: target.provider,
      accountId,
      accountLabel: target.accountLabel,
      plan: target.plan,
      loadState: "error",
      errorNote: usage?.message ?? "Couldn’t read limits",
      usage: usage ?? { provider: target.provider, windows: [], message: null },
    };
  }

  return null;
}

export function checkedLabel(at: number | undefined, now: number): string {
  if (!at) return "";
  if (now - at < 60_000) return "Checked just now";
  return `Checked ${shortAge(at, now)} ago`;
}

function collectLocalReadings(
  targets: readonly LocalTarget[],
  readings: readonly ReadingView[],
  now: number,
): { sources: LimitsSource[]; latestUpdatedAt: number } {
  const sources: LimitsSource[] = [];
  let latestUpdatedAt = 0;

  targets.forEach((target, index) => {
    const reading = readings[index];
    if (!reading) return;
    if (reading.dataUpdatedAt > latestUpdatedAt) {
      latestUpdatedAt = reading.dataUpdatedAt;
    }
    const source = sourceForLocalReading(target, reading, now);
    if (source) sources.push(source);
  });

  return { sources, latestUpdatedAt };
}

/**
 * Plan limits across every subscribed provider on this computer and on online
 * paired computers (without waking asleep/stopped WSL hosts), sharing the
 * composer's TanStack Query cache & poll.
 */
export function useLimitsOverview({
  enabled = true,
}: { enabled?: boolean } = {}) {
  const qc = useQueryClient();
  const accountState = useAgentAccounts();
  const paired = usePairedComputers(enabled).data ?? [];
  const localTargets = buildLocalTargets(accountState?.accounts);
  const pairedTargets = buildPairedTargets(paired);
  const allTargets: UsageAccount[] = [...localTargets, ...pairedTargets];
  const { readings, refresh, put } = useUsageReadings(allTargets, enabled);
  const now = useNow(20_000);
  const [checking, setChecking] = useState(false);

  const localResult = collectLocalReadings(localTargets, readings, now);
  const pairedReadingByKey = new Map<string, ReadingView>();
  pairedTargets.forEach((target, offset) => {
    const reading = readings[localTargets.length + offset];
    if (reading) pairedReadingByKey.set(target.key, reading);
  });

  const pairedResult = buildPairedLimits({
    paired,
    readingOf: (computerId, provider) =>
      pairedReadingByKey.get(`${computerId}:${provider}:${SYSTEM_ACCOUNT}`),
    cachedOf: (computerId, provider) => {
      const state = qc.getQueryState<ProviderUsage>(
        usageKey(provider, SYSTEM_ACCOUNT, { computerId }),
      );
      return state
        ? { data: state.data, dataUpdatedAt: state.dataUpdatedAt }
        : undefined;
    },
    seenWithWindows,
    now,
  });

  const latestUpdatedAt = Math.max(
    localResult.latestUpdatedAt,
    pairedResult.latestUpdatedAt,
  );
  const computers = [LOCAL_COMPUTER, ...pairedResult.computers];
  const entries = buildLimitsEntries(
    [...localResult.sources, ...pairedResult.sources],
    computers,
    now,
  );
  const summary = summarizeLimits(computers, entries);

  const recheck = async () => {
    setChecking(true);
    try {
      await Promise.allSettled(
        allTargets.map((target) =>
          refresh(target.provider, target.account, target.there),
        ),
      );
    } finally {
      setChecking(false);
    }
  };

  return {
    ...summary,
    checking,
    checkedText: checkedLabel(latestUpdatedAt || undefined, now),
    recheck,
    put,
  };
}

export type LimitsOverview = ReturnType<typeof useLimitsOverview>;
