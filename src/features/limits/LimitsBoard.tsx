import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { errorMessage } from "../../../shared/error-message";
import type { ProviderUsage } from "../../../shared/provider-usage";
import { api } from "../../lib/api";
import {
  LimitsComputerHead,
  LimitsExtras,
  LimitsMeterRow,
  ProviderMark,
} from "./LimitsMeter";
import type { LimitsEntry } from "./limits-model";
import { useLimitsOverview } from "./useLimitsOverview";
import "./limits.css";

function PoolIdentity({
  entry,
  onOpenExternal,
}: {
  entry: LimitsEntry;
  onOpenExternal: (url: string) => void;
}) {
  return (
    <span className="lo-pool-ident" title={entry.tooltip}>
      <ProviderMark provider={entry.provider} size={12} />
      {entry.usageUrl ? (
        <a
          className="lo-pool-link"
          href={entry.usageUrl}
          title={
            entry.tooltip
              ? `${entry.tooltip} · Open usage page`
              : `Open ${entry.title} usage page`
          }
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpenExternal(entry.usageUrl!);
          }}
        >
          {entry.title}
        </a>
      ) : (
        <span className="lo-pool-name">{entry.title}</span>
      )}
      {entry.subtitle && <small className="lo-pool-sub">{entry.subtitle}</small>}
    </span>
  );
}

function LimitsCard({
  entry,
  lit,
  onOpenExternal,
  onCodexUsage,
}: {
  entry: LimitsEntry;
  lit: boolean;
  onOpenExternal: (url: string) => void;
  onCodexUsage: (accountId: string, usage: ProviderUsage) => Promise<void>;
}) {
  return (
    <div className="lo-bar-card" data-lit={lit || undefined}>
      <div className="lo-entry-head">
        <PoolIdentity entry={entry} onOpenExternal={onOpenExternal} />
        {lit && <span className="lo-lit-tag">Most room</span>}
      </div>
      {entry.loadState === "checking" ? (
        <p className="lo-state-msg">Checking limits…</p>
      ) : entry.loadState === "error" ? (
        <p className="lo-state-msg">
          {entry.errorNote ?? "Couldn’t read limits"}
        </p>
      ) : (
        <div className="lo-entry-bars">
          {entry.meters.map((meter) => (
            <LimitsMeterRow key={meter.id ?? meter.kind} meter={meter} />
          ))}
        </div>
      )}
      <LimitsExtras entry={entry} onCodexUsage={onCodexUsage} />
    </div>
  );
}

/** Plan limits & pace cards grouped by computer, shown on the Usage page. */
export function LimitsBoard() {
  const overview = useLimitsOverview();
  const [linkError, setLinkError] = useState<string | null>(null);
  const multiComputer = overview.computers.length > 1;

  const openExternal = (url: string) => {
    setLinkError(null);
    void api.openExternal(url).catch((error) => {
      setLinkError(errorMessage(error));
    });
  };

  return (
    <section className="us-block lo-page-section">
      <header className="lo-section-head">
        <h2>Limits &amp; pace</h2>
        {overview.checkedText && (
          <span className="lo-checked-label">{overview.checkedText}</span>
        )}
        <button
          type="button"
          className="lo-icon-btn lo-head-refresh"
          title="Check limits again"
          aria-label="Check limits again"
          disabled={overview.checking}
          onClick={() => void overview.recheck()}
        >
          <RefreshCw
            size={13}
            className={overview.checking ? "spin" : undefined}
            aria-hidden
          />
        </button>
      </header>
      <div className="lo-board-groups">
        {overview.computers.map((computer) => {
          const items = overview.entries.filter(
            (entry) => entry.computerId === computer.id,
          );
          return (
            <div key={computer.id} className="lo-board-group">
              {multiComputer && <LimitsComputerHead computer={computer} />}
              {items.length === 0 ? (
                !multiComputer && (
                  <p className="lo-empty-group">
                    {computer.statusNote ?? "No plan limits reported yet."}
                  </p>
                )
              ) : (
                <div className="lo-bars-grid">
                  {items.map((entry) => (
                    <LimitsCard
                      key={entry.key}
                      entry={entry}
                      lit={entry.key === overview.roomiestKey}
                      onOpenExternal={openExternal}
                      onCodexUsage={(accountId, usage) =>
                        overview.put("codex", accountId, usage)
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {linkError && (
        <p className="lo-state-msg" role="alert">
          {linkError}
        </p>
      )}
    </section>
  );
}
