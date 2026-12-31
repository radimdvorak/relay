import { usageProviders, type UsageProvider } from "../../../shared/agents";
import { SYSTEM_ACCOUNT } from "../../../shared/agent-accounts";
import { shortAge } from "../../../shared/chat-activity";
import type { PairedComputer } from "../../../shared/handoff";
import type { ProviderUsage } from "../../../shared/provider-usage";
import type { UsageAccount } from "../agents/provider-usage";
import type { LimitsComputer, LimitsSource } from "./limits-model";

const ACCOUNT_IN_USE_TOOLTIP =
  "May be the same subscription as on this computer.";

export interface PairedTarget extends UsageAccount {
  key: string;
  computerId: string;
  provider: UsageProvider;
}

export interface CachedPairedReading {
  data: ProviderUsage | undefined;
  dataUpdatedAt: number;
  isError: boolean;
  staleSince: number | undefined;
}

/**
 * A sleeping WSL distribution can still report online; only query a paired
 * computer that is actively awake and running so limits checks never wake it.
 */
export function isQueryablePairedComputer(computer: PairedComputer): boolean {
  return computer.status === "online" && !computer.asleep && !computer.stopped;
}

export function isUpdateNeededMessage(
  message: string | null | undefined,
): boolean {
  return Boolean(message && /^Update Relay\b/i.test(message));
}

/** Builds provider query targets only for online, awake paired computers. */
export function buildPairedTargets(
  paired: readonly PairedComputer[],
): PairedTarget[] {
  const targets: PairedTarget[] = [];
  for (const computer of paired) {
    if (!isQueryablePairedComputer(computer)) continue;
    for (const provider of usageProviders) {
      targets.push({
        key: `${computer.id}:${provider}:${SYSTEM_ACCOUNT}`,
        computerId: computer.id,
        provider,
        account: SYSTEM_ACCOUNT,
        there: { computerId: computer.id },
      });
    }
  }
  return targets;
}

function cachedAgeLabel(at: number | undefined, now: number): string | undefined {
  if (!at) return undefined;
  if (now - at < 60_000) return "checked just now";
  return `checked ${shortAge(at, now)} ago`;
}

export function toPairedLimitsComputer(
  computer: PairedComputer,
  needsUpdate: boolean,
  latestCachedAt: number | undefined,
  now: number,
): LimitsComputer {
  const staleAge = cachedAgeLabel(latestCachedAt, now);
  if (computer.stopped) {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "wsl-stopped",
      statusNote: staleAge ? `WSL stopped · ${staleAge}` : "WSL stopped",
      staleAge,
    };
  }
  if (computer.asleep) {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "asleep",
      statusNote: staleAge ? `Asleep · ${staleAge}` : "Asleep",
      staleAge,
    };
  }
  if (computer.status === "connecting") {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "connecting",
      statusNote: "Connecting…",
      staleAge,
    };
  }
  if (computer.status === "denied") {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "revoked",
      statusNote: "No longer accepts this computer",
    };
  }
  if (computer.status === "offline") {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "offline",
      statusNote: staleAge ? `Offline · ${staleAge}` : "Offline",
      staleAge,
    };
  }
  if (needsUpdate) {
    return {
      id: computer.id,
      name: computer.name,
      local: false,
      state: "needs-update",
      statusNote: "Update Relay there to see limits",
    };
  }
  return {
    id: computer.id,
    name: computer.name,
    local: false,
    state: "online",
    statusNote: "Account in use there",
    statusTooltip: ACCOUNT_IN_USE_TOOLTIP,
  };
}

function collectOnlineComputer(
  computer: PairedComputer,
  readingOf: (
    computerId: string,
    provider: UsageProvider,
  ) => CachedPairedReading | undefined,
  seenWithWindows: Set<string>,
  now: number,
): {
  computer: LimitsComputer;
  sources: LimitsSource[];
  latestUpdatedAt: number;
} {
  let needsUpdate = false;
  let latestUpdatedAt = 0;
  const sources: LimitsSource[] = [];

  for (const provider of usageProviders) {
    const reading = readingOf(computer.id, provider);
    if (!reading) continue;
    if (reading.dataUpdatedAt > latestUpdatedAt) {
      latestUpdatedAt = reading.dataUpdatedAt;
    }
    const usage = reading.data;
    if (isUpdateNeededMessage(usage?.message)) {
      needsUpdate = true;
      continue;
    }
    const key = `${computer.id}:${provider}:${SYSTEM_ACCOUNT}`;
    const hasWindows = Boolean(usage?.windows.length);
    if (hasWindows) seenWithWindows.add(key);

    if (hasWindows && usage) {
      const stale = reading.staleSince !== undefined;
      sources.push({
        computerId: computer.id,
        provider,
        accountId: SYSTEM_ACCOUNT,
        loadState: "ready",
        stale,
        staleAge: stale
          ? cachedAgeLabel(reading.staleSince, now)
          : undefined,
        usage,
      });
    } else if (seenWithWindows.has(key) && (reading.isError || usage?.message)) {
      sources.push({
        computerId: computer.id,
        provider,
        accountId: SYSTEM_ACCOUNT,
        loadState: "error",
        errorNote: usage?.message ?? "Couldn’t read limits",
        usage: usage ?? { provider, windows: [], message: null },
      });
    }
  }

  return {
    computer: toPairedLimitsComputer(
      computer,
      needsUpdate,
      latestUpdatedAt || undefined,
      now,
    ),
    sources: needsUpdate ? [] : sources,
    latestUpdatedAt,
  };
}

function collectInactiveComputer(
  computer: PairedComputer,
  cachedOf: (
    computerId: string,
    provider: UsageProvider,
  ) => { data: ProviderUsage | undefined; dataUpdatedAt: number } | undefined,
  now: number,
): { computer: LimitsComputer; sources: LimitsSource[] } {
  // Never surface stale readings for a revoked pairing.
  if (computer.status === "denied") {
    return {
      computer: toPairedLimitsComputer(computer, false, undefined, now),
      sources: [],
    };
  }
  let latestCachedAt = 0;
  const sources: LimitsSource[] = [];
  for (const provider of usageProviders) {
    const cached = cachedOf(computer.id, provider);
    if (!cached?.data?.windows.length) continue;
    if (cached.dataUpdatedAt > latestCachedAt) {
      latestCachedAt = cached.dataUpdatedAt;
    }
    sources.push({
      computerId: computer.id,
      provider,
      accountId: SYSTEM_ACCOUNT,
      loadState: "ready",
      stale: true,
      staleAge: cachedAgeLabel(cached.dataUpdatedAt || undefined, now),
      usage: cached.data,
    });
  }
  return {
    computer: toPairedLimitsComputer(
      computer,
      false,
      latestCachedAt || undefined,
      now,
    ),
    sources,
  };
}

/** Collects display groups and sources for every paired computer without waking sleeping ones. */
export function buildPairedLimits({
  paired,
  readingOf,
  cachedOf,
  seenWithWindows,
  now,
}: {
  paired: readonly PairedComputer[];
  readingOf: (
    computerId: string,
    provider: UsageProvider,
  ) => CachedPairedReading | undefined;
  cachedOf: (
    computerId: string,
    provider: UsageProvider,
  ) => { data: ProviderUsage | undefined; dataUpdatedAt: number } | undefined;
  seenWithWindows: Set<string>;
  now: number;
}): {
  computers: LimitsComputer[];
  sources: LimitsSource[];
  latestUpdatedAt: number;
} {
  const computers: LimitsComputer[] = [];
  const sources: LimitsSource[] = [];
  let latestUpdatedAt = 0;

  for (const computer of paired) {
    if (isQueryablePairedComputer(computer)) {
      const result = collectOnlineComputer(
        computer,
        readingOf,
        seenWithWindows,
        now,
      );
      computers.push(result.computer);
      sources.push(...result.sources);
      if (result.latestUpdatedAt > latestUpdatedAt) {
        latestUpdatedAt = result.latestUpdatedAt;
      }
      continue;
    }
    const result = collectInactiveComputer(computer, cachedOf, now);
    computers.push(result.computer);
    sources.push(...result.sources);
  }

  return { computers, sources, latestUpdatedAt };
}
