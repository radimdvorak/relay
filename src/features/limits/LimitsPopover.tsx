import { useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { worstPace, type ProviderUsage } from "../../../shared/provider-usage";
import { api } from "../../lib/api";
import {
  LimitsComputerHead,
  LimitsExtras,
  LimitsMeterRow,
  ProviderMark,
} from "./LimitsMeter";
import {
  entryAriaLabel,
  meterTooltip,
  type LimitsComputer,
  type LimitsEntry,
  type LimitsMeter,
} from "./limits-model";
import { useLimitsOverview } from "./useLimitsOverview";
import "./limits.css";

function SlotColumn({
  meters,
  showMicroSub = false,
  spanWide = false,
}: {
  meters: readonly LimitsMeter[];
  showMicroSub?: boolean;
  spanWide?: boolean;
}) {
  const plan = meters.filter((m) => !m.model);
  const shown = plan.length ? plan : meters;
  if (!shown.length) return <span className="lo-slot-blank" aria-hidden />;

  return (
    <span
      className={spanWide ? "lo-slot-stack span-wide" : "lo-slot-stack"}
      aria-hidden
    >
      {shown.map((meter) => {
        const onCredits = meter.limitLabel === "On credits";
        const pace = meter.stale || meter.hasResetSince ? "stale" : meter.pace;
        return (
          <span
            key={meter.id ?? meter.kind}
            className="lo-slot"
            data-kind={meter.kind}
            data-pace={pace}
            title={meterTooltip(meter)}
          >
            {onCredits ? (
              <span className="lo-slot-note">Credits</span>
            ) : meter.hasResetSince ? (
              <span className="lo-slot-note">Reset since</span>
            ) : (
              <>
                {showMicroSub && meter.subLabel && (
                  <span className="lo-slot-sub">{meter.subLabel}</span>
                )}
                <span className="lo-slot-track">
                  <span
                    className="lo-fill"
                    style={{ width: `${meter.leftPercent}%` }}
                  />
                  {!meter.stale && meter.paceLeftPercent != null && (
                    <span
                      className="lo-pace-mark"
                      style={{ left: `${meter.paceLeftPercent}%` }}
                    />
                  )}
                </span>
                <span className="lo-slot-pct">{meter.leftPercent}%</span>
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}

function PopoverEntryDetail({
  entry,
  onCodexUsage,
}: {
  entry: LimitsEntry;
  onCodexUsage: (accountId: string, usage: ProviderUsage) => Promise<void>;
}) {
  return (
    <div className="lo-oneliner-detail">
      {entry.subtitle && <p className="lo-state-msg">{entry.subtitle}</p>}
      {entry.meters.map((meter) => (
        <LimitsMeterRow key={meter.id ?? meter.kind} meter={meter} compact />
      ))}
      <LimitsExtras entry={entry} compact onCodexUsage={onCodexUsage} />
      {entry.usageUrl && (
        <a
          className="lo-detail-link"
          href={entry.usageUrl}
          onClick={(event) => {
            event.preventDefault();
            void api.openExternal(entry.usageUrl!).catch(() => {});
          }}
        >
          Open provider usage page
        </a>
      )}
    </div>
  );
}

function StaticEntryRow({ entry }: { entry: LimitsEntry }) {
  return (
    <div className="lo-oneliner-item">
      <div className="lo-oneliner-row static">
        <span className="lo-oneliner-left">
          <span className="lo-chev-spacer" aria-hidden />
          <ProviderMark provider={entry.provider} size={11} />
          <span className="lo-oneliner-name">{entry.title}</span>
        </span>
        <span className="lo-oneliner-state">
          {entry.loadState === "checking"
            ? "Checking…"
            : (entry.errorNote ?? "Couldn’t read")}
        </span>
      </div>
    </div>
  );
}

function PopoverEntryRow({
  entry,
  expanded,
  hasMonth,
  onToggle,
  onCodexUsage,
}: {
  entry: LimitsEntry;
  expanded: boolean;
  hasMonth: boolean;
  onToggle: () => void;
  onCodexUsage: (accountId: string, usage: ProviderUsage) => Promise<void>;
}) {
  if (entry.loadState !== "ready") return <StaticEntryRow entry={entry} />;

  const session = entry.meters.filter((m) => m.kind === "session");
  const weekly = entry.meters.filter((m) => m.kind === "weekly");
  const monthly = entry.meters.filter((m) => m.kind === "monthly");
  const extras = entry.meters.filter((m) => Boolean(m.model));
  const extraPace = extras.length ? worstPace(extras) : "ok";
  const extraText =
    extras.length === 1
      ? `${extras[0]!.subLabel ?? extras[0]!.model} ${extras[0]!.leftPercent}%`
      : `+${extras.length}`;
  const spanMonthly =
    hasMonth && weekly.length === 0 && monthly.some((m) => Boolean(m.subLabel));

  return (
    <div className="lo-oneliner-item" data-open={expanded || undefined}>
      <button
        type="button"
        className="lo-oneliner-row"
        aria-expanded={expanded}
        aria-label={entryAriaLabel(entry)}
        title={entry.tooltip}
        onClick={onToggle}
      >
        <span className="lo-oneliner-left">
          {expanded ? (
            <ChevronDown size={11} className="lo-chev" aria-hidden />
          ) : (
            <ChevronRight size={11} className="lo-chev" aria-hidden />
          )}
          <ProviderMark provider={entry.provider} size={11} />
          <span className="lo-oneliner-name">{entry.title}</span>
          {extras.length > 0 && (
            <span
              className="lo-extra-badge"
              data-pace={extraPace}
              title={extras.map(meterTooltip).join("\n")}
            >
              {extraText}
            </span>
          )}
        </span>
        <SlotColumn meters={session} />
        {spanMonthly ? (
          <SlotColumn meters={monthly} showMicroSub spanWide />
        ) : (
          <>
            <SlotColumn meters={weekly} />
            {hasMonth && <SlotColumn meters={monthly} showMicroSub />}
          </>
        )}
      </button>
      {expanded && (
        <PopoverEntryDetail entry={entry} onCodexUsage={onCodexUsage} />
      )}
    </div>
  );
}

function PopoverGroup({
  computer,
  items,
  multiComputer,
  hasMonth,
  expandedKey,
  onToggle,
  onCodexUsage,
}: {
  computer: LimitsComputer;
  items: readonly LimitsEntry[];
  multiComputer: boolean;
  hasMonth: boolean;
  expandedKey: string | null;
  onToggle: (key: string) => void;
  onCodexUsage: (accountId: string, usage: ProviderUsage) => Promise<void>;
}) {
  return (
    <section className="lo-pop-group">
      {multiComputer && <LimitsComputerHead computer={computer} compact />}
      {items.length === 0 ? (
        !multiComputer && (
          <p className="lo-empty-group">
            {computer.statusNote ?? "No plan limits reported yet."}
          </p>
        )
      ) : (
        <div className="lo-oneliner-list">
          {items.map((entry) => (
            <PopoverEntryRow
              key={entry.key}
              entry={entry}
              expanded={expandedKey === entry.key}
              hasMonth={hasMonth}
              onToggle={() => onToggle(entry.key)}
              onCodexUsage={onCodexUsage}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function LimitsPopoverBody({
  onOpenUsagePage,
}: {
  onOpenUsagePage: () => void;
}) {
  const overview = useLimitsOverview();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const multiComputer = overview.computers.length > 1;
  const hasMonth = overview.entries.some((entry) =>
    entry.meters.some((meter) => meter.kind === "monthly"),
  );
  const hasReady = overview.entries.some((entry) => entry.loadState === "ready");

  return (
    <div className="lo-popover" data-has-month={hasMonth || undefined}>
      <header className="lo-pop-head">
        <div className="lo-pop-title">
          <strong>Limits</strong>
          {overview.checkedText && (
            <span className="lo-pop-checked">{overview.checkedText}</span>
          )}
        </div>
        <button
          type="button"
          className="lo-icon-btn"
          title="Check limits again"
          aria-label="Check limits again"
          disabled={overview.checking}
          onClick={() => void overview.recheck()}
        >
          <RefreshCw
            size={12}
            className={overview.checking ? "spin" : undefined}
            aria-hidden
          />
        </button>
      </header>
      <div className="lo-pop-body">
        {hasReady && (
          <div className="lo-pop-cols" aria-hidden>
            <span />
            <span>5h</span>
            <span>Week</span>
            {hasMonth && <span>Month</span>}
          </div>
        )}
        {overview.computers.map((computer) => (
          <PopoverGroup
            key={computer.id}
            computer={computer}
            items={overview.entries.filter((e) => e.computerId === computer.id)}
            multiComputer={multiComputer}
            hasMonth={hasMonth}
            expandedKey={expandedKey}
            onToggle={(key) =>
              setExpandedKey((cur) => (cur === key ? null : key))
            }
            onCodexUsage={(accountId, usage) =>
              overview.put("codex", accountId, usage)
            }
          />
        ))}
      </div>
      <footer className="lo-pop-foot">
        <span className="lo-pop-hint">
          Click a row for resets &amp; pace · tick = even pace
        </span>
        <button
          type="button"
          className="lo-link-btn"
          onClick={onOpenUsagePage}
        >
          Usage page →
        </button>
      </footer>
    </div>
  );
}

/**
 * Activity Bar popover for plan limits. Polls only while open; closed, the
 * trigger uses cached readings alone so no background CLIs are spawned.
 */
export function LimitsPopover({
  open,
  onOpenChange,
  side,
  anchor,
  onOpenUsagePage,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: "right" | "top";
  anchor?: HTMLElement | null;
  onOpenUsagePage: () => void;
  trigger?: ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {trigger}
      {open && (
        <Popover.Portal>
          <Popover.Positioner
            className="lo-popover-positioner"
            anchor={anchor ?? undefined}
            side={side}
            align="end"
            sideOffset={8}
          >
            <Popover.Popup data-shortcut-passive className="lo-popover-popup">
              <LimitsPopoverBody
                onOpenUsagePage={() => {
                  onOpenChange(false);
                  onOpenUsagePage();
                }}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}
