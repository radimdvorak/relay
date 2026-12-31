import { agentName, type UsageProvider } from "../../../shared/agents";
import {
  ANTIGRAVITY_POOLS,
  SESSION_MS,
  WEEK_MS,
  antigravityPoolForWindow,
  paceGap,
  presentWindow,
  worstPace,
  type MeterPace,
  type ProviderUsage,
  type UsageMeter,
  type UsageWindow,
} from "../../../shared/provider-usage";
import { usagePage } from "../accounts/usage-page";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const URGENT_ETA_MS = HOUR;

export const PROVIDER_USAGE_URLS: Partial<Record<UsageProvider, string>> = {
  ...usagePage,
  cursor: "https://cursor.com/dashboard?tab=usage",
  opencode: "https://opencode.ai/console",
};

export type LimitsComputerState =
  | "online"
  | "offline"
  | "asleep"
  | "wsl-stopped"
  | "connecting"
  | "needs-update"
  | "revoked";

export interface LimitsComputer {
  id: string;
  name: string;
  local: boolean;
  state: LimitsComputerState;
  statusNote?: string;
  statusTooltip?: string;
  staleAge?: string;
}

export interface LimitsMeter extends UsageMeter {
  shortPeriod: string;
  subLabel?: string;
  hasResetSince: boolean;
  stale: boolean;
  etaMs: number | null;
}

export type LimitsLoadState = "ready" | "checking" | "error";

export interface LimitsEntry {
  key: string;
  computerId: string;
  computerName: string;
  local: boolean;
  provider: UsageProvider;
  accountId: string;
  title: string;
  subtitle?: string;
  tooltip?: string;
  loadState: LimitsLoadState;
  errorNote?: string;
  usage: ProviderUsage;
  meters: LimitsMeter[];
  headroom: number | null;
  pace: MeterPace;
  onCredits: boolean;
  blocked: boolean;
  usageUrl?: string;
}

export interface LimitsSource {
  computerId: string;
  provider: UsageProvider;
  accountId: string;
  /** Shown when a provider has multiple signed-in accounts. */
  accountLabel?: string;
  plan?: string;
  loadState?: LimitsLoadState;
  errorNote?: string;
  stale?: boolean;
  staleAge?: string;
  usage: ProviderUsage;
}

const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;

/** Short column label for a window's period: "5h", "Week", "Month". */
export function windowShortPeriod(periodMs: number): string {
  if (near(periodMs, SESSION_MS, MINUTE)) return "5h";
  if (near(periodMs, WEEK_MS, HOUR)) return "Week";
  const days = Math.round(periodMs / DAY);
  if (days >= 28 && days <= 31) return "Month";
  return days >= 1 ? `${days}d` : `${Math.max(1, Math.round(periodMs / HOUR))}h`;
}

function parseEtaMs(limitLabel: string | null): number | null {
  if (!limitLabel) return null;
  if (limitLabel === "Out soon") return 5 * MINUTE;
  const match = /^Out in ~(?:(\d+)d )?(?:(\d+)h )?(?:(\d+)m)?$/.exec(
    limitLabel,
  );
  if (!match) return null;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  return days * DAY + hours * HOUR + minutes * MINUTE;
}

function sortWindows(windows: readonly UsageWindow[]): UsageWindow[] {
  return [...windows].sort((a, b) => {
    if (Boolean(a.model) !== Boolean(b.model)) return a.model ? 1 : -1;
    return a.periodMs - b.periodMs;
  });
}

function subLabelFor(window: UsageWindow): string | undefined {
  if (window.model) return window.model;
  if (window.id === "api" || window.id === "total") return window.label;
  return undefined;
}

function presentLimitsMeter(
  window: UsageWindow,
  usage: ProviderUsage,
  now: number,
  staleSource: boolean,
  staleAge?: string,
): LimitsMeter {
  const shortPeriod = windowShortPeriod(window.periodMs);
  const subLabel = subLabelFor(window);
  const label = subLabel ? `${subLabel} · ${shortPeriod}` : shortPeriod;
  const hasResetSince = window.resetsAt != null && window.resetsAt <= now;

  if (staleSource || hasResetSince) {
    const leftPercent = Math.round(
      Math.min(100, Math.max(0, 100 - window.usedPercent)),
    );
    return {
      id: window.id,
      kind: window.kind,
      label,
      model: window.model,
      leftPercent,
      paceLeftPercent: null,
      pace: "ok",
      limitLabel: null,
      resetLabel: hasResetSince ? "Has reset since" : (staleAge ?? "Cached"),
      shortPeriod,
      subLabel,
      hasResetSince,
      stale: true,
      etaMs: null,
    };
  }

  const presented = presentWindow(window, now, usage.activeHours);
  return {
    ...presented,
    label,
    shortPeriod,
    subLabel,
    hasResetSince: false,
    stale: false,
    etaMs: parseEtaMs(presented.limitLabel),
  };
}

function makeEntry({
  key,
  computer,
  source,
  title,
  subtitle,
  usage,
  now,
}: {
  key: string;
  computer: LimitsComputer;
  source: LimitsSource;
  title: string;
  subtitle?: string;
  usage: ProviderUsage;
  now: number;
}): LimitsEntry {
  const loadState = source.loadState ?? "ready";
  const staleSource = Boolean(source.stale || computer.state !== "online");
  const staleAge = source.staleAge ?? computer.staleAge;
  const rawMeters = sortWindows(usage.windows).map((window) =>
    presentLimitsMeter(window, usage, now, staleSource, staleAge),
  );
  const hasCredits = Boolean(usage.credits);
  const onCredits =
    !staleSource && hasCredits && rawMeters.some((m) => m.pace === "spent");
  const blocked =
    !staleSource && !hasCredits && rawMeters.some((m) => m.pace === "spent");
  const meters = rawMeters.map((meter) =>
    meter.pace === "spent" && hasCredits
      ? {
          ...meter,
          pace: "ok" as const,
          paceLeftPercent: null,
          limitLabel: "On credits",
          etaMs: null,
        }
      : meter,
  );
  const planMeters = meters.filter((m) => !m.model);
  const primary = planMeters.length ? planMeters : meters;
  const measurable = primary.filter((m) => m.limitLabel !== "On credits");
  const headroom =
    loadState !== "ready" || !measurable.length || onCredits
      ? null
      : Math.min(...measurable.map((m) => m.leftPercent));
  const pace = loadState === "ready" ? worstPace(primary) : "ok";
  const tooltip = [source.plan, subtitle].filter(Boolean).join(" · ") || undefined;

  return {
    key,
    computerId: computer.id,
    computerName: computer.name,
    local: computer.local,
    provider: source.provider,
    accountId: source.accountId,
    title,
    subtitle,
    tooltip,
    loadState,
    errorNote: source.errorNote,
    usage,
    meters,
    headroom,
    pace,
    onCredits,
    blocked,
    usageUrl: PROVIDER_USAGE_URLS[source.provider],
  };
}

function splitAntigravitySource(
  source: LimitsSource,
  computer: LimitsComputer,
  now: number,
): LimitsEntry[] {
  const byPool = new Map<string, UsageWindow[]>();
  const other: UsageWindow[] = [];

  for (const window of source.usage.windows) {
    const pool = antigravityPoolForWindow(window.id)?.name;
    if (!pool) {
      other.push(window);
      continue;
    }
    const list = byPool.get(pool);
    if (list) list.push(window);
    else byPool.set(pool, [window]);
  }

  const entries: LimitsEntry[] = [];
  const subtitle = ["Antigravity", source.accountLabel]
    .filter(Boolean)
    .join(" · ");

  for (const pool of ANTIGRAVITY_POOLS) {
    const windows = byPool.get(pool.name);
    if (!windows?.length) continue;
    entries.push(
      makeEntry({
        key: `${source.computerId}:${source.provider}:${source.accountId}:${pool.name}`,
        computer,
        source,
        title: pool.name,
        subtitle,
        usage: { ...source.usage, windows },
        now,
      }),
    );
  }

  if (other.length > 0) {
    const title = source.accountLabel
      ? `Antigravity · ${source.accountLabel}`
      : "Antigravity";
    entries.push(
      makeEntry({
        key: `${source.computerId}:${source.provider}:${source.accountId}`,
        computer,
        source,
        title,
        usage: { ...source.usage, windows: other },
        now,
      }),
    );
  }

  return entries;
}

/** Transforms raw provider readings into pool-level display entries. */
export function buildLimitsEntries(
  sources: readonly LimitsSource[],
  computers: readonly LimitsComputer[],
  now: number,
): LimitsEntry[] {
  const byComputer = new Map(computers.map((c) => [c.id, c]));
  return sources.flatMap((source) => {
    const computer = byComputer.get(source.computerId);
    if (!computer) return [];
    if (source.provider === "antigravity" && source.usage.windows.length > 0) {
      return splitAntigravitySource(source, computer, now);
    }
    const name = agentName(source.provider);
    const title = source.accountLabel ? `${name} · ${source.accountLabel}` : name;
    return [
      makeEntry({
        key: `${source.computerId}:${source.provider}:${source.accountId}`,
        computer,
        source,
        title,
        usage: source.usage,
        now,
      }),
    ];
  });
}

/** Picks the roomiest local entry and any urgent local warning for the bar dot. */
export function summarizeLimits(
  computers: readonly LimitsComputer[],
  entries: readonly LimitsEntry[],
): {
  computers: readonly LimitsComputer[];
  entries: readonly LimitsEntry[];
  roomiestKey: string | undefined;
  urgentReason: string | undefined;
} {
  const readyLocal = entries.filter((e) => e.local && e.loadState === "ready");
  const eligible = readyLocal.filter(
    (e) =>
      !e.onCredits &&
      !e.blocked &&
      e.pace !== "hot" &&
      e.pace !== "spent" &&
      e.headroom != null,
  );
  const roomiest =
    readyLocal.length >= 2
      ? eligible.reduce<LimitsEntry | undefined>(
          (best, e) => (!best || e.headroom! > best.headroom! ? e : best),
          undefined,
        )
      : undefined;

  const blocked = entries.find((e) => e.local && e.blocked);
  const urgentMeter = !blocked
    ? entries
        .filter((e) => e.local && e.loadState === "ready" && !e.onCredits)
        .flatMap((entry) =>
          entry.meters
            .filter(
              (m) => !m.stale && m.etaMs != null && m.etaMs <= URGENT_ETA_MS,
            )
            .map((meter) => ({ entry, meter })),
        )[0]
    : undefined;

  let urgentReason: string | undefined;
  if (blocked) {
    urgentReason = `${blocked.title} reached its limit`;
  } else if (urgentMeter) {
    const label =
      urgentMeter.meter.limitLabel?.toLowerCase() ?? "running out soon";
    urgentReason = `${urgentMeter.entry.title} (${urgentMeter.meter.shortPeriod}) ${label}`;
  }

  return {
    computers,
    entries,
    roomiestKey: roomiest?.key,
    urgentReason,
  };
}

export function meterTooltip(meter: LimitsMeter): string {
  const value = meter.hasResetSince
    ? "has reset since"
    : meter.limitLabel === "On credits"
      ? "on credits"
      : `${meter.leftPercent}% left`;
  const limit = meter.limitLabel === "On credits" ? null : meter.limitLabel;
  return [
    `${meter.label}: ${value}`,
    meter.stale ? null : paceGap(meter),
    limit,
    meter.resetLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function entryAriaLabel(entry: LimitsEntry): string {
  const who = entry.subtitle ? `${entry.title} (${entry.subtitle})` : entry.title;
  if (entry.loadState === "checking") return `${who}: checking limits`;
  if (entry.loadState === "error")
    return `${who}: ${entry.errorNote ?? "couldn’t read limits"}`;
  const parts = entry.meters.map((meter) => {
    if (meter.hasResetSince) return `${meter.label} has reset since`;
    if (meter.limitLabel === "On credits") return `${meter.label} on credits`;
    return [
      `${meter.label} ${meter.leftPercent}% left`,
      meter.limitLabel?.toLowerCase(),
    ]
      .filter(Boolean)
      .join(", ");
  });
  return `${who}: ${parts.join("; ")}`;
}
