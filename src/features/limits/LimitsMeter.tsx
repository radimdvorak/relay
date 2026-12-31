import { Flame } from "lucide-react";
import type { UsageProvider } from "../../../shared/agents";
import {
  creditsLabel,
  creditsReach,
  paceGap,
  type ProviderUsage,
} from "../../../shared/provider-usage";
import {
  Antigravity,
  ClaudeAI,
  Meta,
  OpenAI,
  OpenCode,
} from "../agents/ProviderLogos";
import { CursorGlyph } from "../agents/CursorGlyph";
import { ResetUsage } from "../agents/saved-resets/ResetUsage";
import { expiryWords, resetCount } from "../agents/saved-resets/saved-resets";
import { DeviceIcon } from "../handoff/DeviceIcon";
import type {
  LimitsComputer,
  LimitsEntry,
  LimitsMeter,
} from "./limits-model";

const providerMarks: Record<UsageProvider, typeof OpenAI> = {
  claude: ClaudeAI,
  codex: OpenAI,
  opencode: OpenCode,
  cursor: CursorGlyph,
  muse: Meta,
  antigravity: Antigravity,
};

export function ProviderMark({
  provider,
  size = 12,
}: {
  provider: UsageProvider;
  size?: number;
}) {
  const Logo = providerMarks[provider];
  return (
    <Logo
      className="lo-mark"
      width={size}
      height={size}
      style={{ fill: "currentColor" }}
      aria-hidden
    />
  );
}

export function LimitsComputerHead({
  computer,
  compact = false,
}: {
  computer: LimitsComputer;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "lo-group-head compact" : "lo-group-head"}>
      <DeviceIcon name={computer.name} size={compact ? 12 : 14} />
      <strong>{computer.name}</strong>
      {computer.statusNote && (
        <span className="lo-group-note" title={computer.statusTooltip}>
          {computer.statusNote}
        </span>
      )}
    </div>
  );
}

export function LimitsMeterRow({
  meter,
  compact = false,
}: {
  meter: LimitsMeter;
  compact?: boolean;
}) {
  const hot = meter.pace === "hot" || meter.pace === "spent";
  const gap = meter.stale ? null : paceGap(meter);
  const onCredits = meter.limitLabel === "On credits";
  const rightText = meter.hasResetSince
    ? "—"
    : onCredits
      ? "On credits"
      : `${meter.leftPercent}% left`;
  const valueText = meter.hasResetSince
    ? "Has reset since"
    : onCredits
      ? "On credits"
      : [`${meter.leftPercent}% left`, gap, meter.limitLabel, meter.resetLabel]
          .filter(Boolean)
          .join(", ");

  return (
    <div
      className={compact ? "lo-meter compact" : "lo-meter"}
      data-kind={meter.kind}
      data-pace={meter.stale ? "stale" : meter.pace}
      data-scoped={meter.model ? "" : undefined}
    >
      <div className="lo-meter-top">
        <span className="lo-meter-label">{meter.label}</span>
        <span className="lo-meter-right">
          {gap && <span className="lo-meter-gap">{gap}</span>}
          <strong className="lo-meter-left">{rightText}</strong>
        </span>
      </div>
      <div
        className="lo-track"
        role="progressbar"
        aria-label={`${meter.label} usage left`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={meter.hasResetSince ? undefined : meter.leftPercent}
        aria-valuetext={valueText}
      >
        <span
          className="lo-fill"
          style={{
            width: `${meter.hasResetSince || onCredits ? 0 : meter.leftPercent}%`,
          }}
        />
        {!meter.stale && meter.paceLeftPercent != null && (
          <span
            className="lo-pace-mark"
            style={{ left: `${meter.paceLeftPercent}%` }}
            title={`Even pace: ${Math.round(meter.paceLeftPercent)}% left`}
          />
        )}
      </div>
      <div className="lo-meter-bottom">
        <span>{meter.resetLabel ?? ""}</span>
        {meter.limitLabel && !onCredits && (
          <span className="lo-meter-limit">
            {hot && <Flame size={10} aria-hidden />}
            {meter.limitLabel}
          </span>
        )}
      </div>
    </div>
  );
}

export function LimitsExtras({
  entry,
  onCodexUsage,
  compact = false,
}: {
  entry: LimitsEntry;
  onCodexUsage: (accountId: string, usage: ProviderUsage) => Promise<void>;
  compact?: boolean;
}) {
  const { credits, resets } = entry.usage;
  if (!credits && !resets) return null;
  const reach = credits ? creditsReach(credits) : null;
  const expiry = resets ? expiryWords(resets) : null;

  return (
    <div className={compact ? "lo-extras compact" : "lo-extras"}>
      {credits && (
        <div className="lo-extra-row" title="Spent once the limits run out">
          <span>{creditsLabel(credits)}</span>
          {reach && <small>{reach}</small>}
        </div>
      )}
      {resets && (
        <div className="lo-extra-row">
          <span>
            {resetCount(resets.count)}
            {expiry && <small> · {expiry}</small>}
          </span>
          {entry.local && entry.provider === "codex" && (
            <ResetUsage
              key={entry.accountId}
              compact={compact}
              accountId={entry.accountId}
              accountName={entry.title}
              resets={resets}
              low={entry.meters.some((m) => m.leftPercent < 20)}
              onUsage={(next) => onCodexUsage(entry.accountId, next)}
            />
          )}
        </div>
      )}
    </div>
  );
}
