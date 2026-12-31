import { describe, expect, it } from "vitest";
import {
  SESSION_MS,
  WEEK_MS,
  type ProviderUsage,
} from "../../../shared/provider-usage";
import {
  buildLimitsEntries,
  entryAriaLabel,
  summarizeLimits,
  windowShortPeriod,
  type LimitsComputer,
  type LimitsSource,
} from "./limits-model";

const now = new Date(2026, 9, 14, 14, 20).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH_MS = 30 * DAY;

const local: LimitsComputer = {
  id: "local",
  name: "This computer",
  local: true,
  state: "online",
};

describe("buildLimitsEntries", () => {
  it("splits Antigravity into named pools and keeps unknown buckets in a fallback entry", () => {
    const usage: ProviderUsage = {
      provider: "antigravity",
      message: null,
      windows: [
        {
          id: "3p-weekly",
          label: "Claude & GPT · Weekly",
          kind: "weekly",
          usedPercent: 70,
          resetsAt: now + 3 * DAY,
          periodMs: WEEK_MS,
        },
        {
          id: "gemini-5h",
          label: "Gemini · 5h",
          kind: "session",
          usedPercent: 10,
          resetsAt: now + 3 * HOUR,
          periodMs: SESSION_MS,
        },
        {
          id: "experimental-5h",
          label: "Experimental",
          kind: "session",
          usedPercent: 25,
          resetsAt: now + 2 * HOUR,
          periodMs: SESSION_MS,
        },
      ],
    };

    const entries = buildLimitsEntries(
      [
        {
          computerId: "local",
          provider: "antigravity",
          accountId: "work",
          accountLabel: "Work",
          usage,
        },
      ],
      [local],
      now,
    );

    expect(entries.map((e) => [e.title, e.subtitle])).toEqual([
      ["Gemini", "Antigravity · Work"],
      ["Claude & GPT", "Antigravity · Work"],
      ["Antigravity · Work", undefined],
    ]);
    expect(entryAriaLabel(entries[0]!)).toContain("Gemini (Antigravity · Work)");
  });

  it("marks past reset timestamps as Has reset since without live pace", () => {
    const sources: LimitsSource[] = [
      {
        computerId: "local",
        provider: "muse",
        accountId: "default",
        usage: {
          provider: "muse",
          message: null,
          windows: [
            {
              kind: "session",
              usedPercent: 60,
              resetsAt: now - 5 * MINUTE,
              periodMs: SESSION_MS,
            },
          ],
        },
      },
    ];

    const [entry] = buildLimitsEntries(sources, [local], now);
    expect(entry!.meters[0]).toMatchObject({
      hasResetSince: true,
      stale: true,
      pace: "ok",
      paceLeftPercent: null,
      limitLabel: null,
      resetLabel: "Has reset since",
    });
  });

  it("treats Codex spent windows with credits as On credits and excludes from Most room", () => {
    const sources: LimitsSource[] = [
      {
        computerId: "local",
        provider: "codex",
        accountId: "default",
        usage: {
          provider: "codex",
          message: null,
          windows: [
            {
              kind: "session",
              usedPercent: 100,
              resetsAt: now + 2 * HOUR,
              periodMs: SESSION_MS,
            },
            {
              kind: "weekly",
              usedPercent: 10,
              resetsAt: now + 5 * DAY,
              periodMs: WEEK_MS,
            },
          ],
          credits: { balance: 1000, unlimited: false },
        },
      },
      {
        computerId: "local",
        provider: "claude",
        accountId: "default",
        usage: {
          provider: "claude",
          message: null,
          windows: [
            {
              kind: "session",
              usedPercent: 40,
              resetsAt: now + 3 * HOUR,
              periodMs: SESSION_MS,
            },
          ],
        },
      },
    ];

    const entries = buildLimitsEntries(sources, [local], now);
    const codex = entries[0]!;
    expect(codex.onCredits).toBe(true);
    expect(codex.blocked).toBe(false);
    expect(codex.headroom).toBeNull();
    expect(codex.meters[0]).toMatchObject({
      pace: "ok",
      limitLabel: "On credits",
    });

    const summary = summarizeLimits([local], entries);
    expect(summary.roomiestKey).toBe(entries[1]!.key);
    expect(summary.urgentReason).toBeUndefined();
  });

  it("keeps plan windows before model-scoped windows and preserves Cursor API/Total labels", () => {
    const sources: LimitsSource[] = [
      {
        computerId: "local",
        provider: "claude",
        accountId: "default",
        usage: {
          provider: "claude",
          message: null,
          windows: [
            {
              id: "model:Fable",
              label: "Fable",
              model: "Fable",
              kind: "weekly",
              usedPercent: 95,
              resetsAt: now + 3 * DAY,
              periodMs: WEEK_MS,
            },
            {
              kind: "weekly",
              usedPercent: 30,
              resetsAt: now + 3 * DAY,
              periodMs: WEEK_MS,
            },
            {
              kind: "session",
              usedPercent: 20,
              resetsAt: now + 3 * HOUR,
              periodMs: SESSION_MS,
            },
          ],
        },
      },
      {
        computerId: "local",
        provider: "cursor",
        accountId: "default",
        usage: {
          provider: "cursor",
          message: null,
          windows: [
            {
              id: "api",
              label: "API",
              kind: "monthly",
              usedPercent: 72,
              resetsAt: now + 10 * DAY,
              periodMs: MONTH_MS,
            },
            {
              id: "total",
              label: "Total",
              kind: "monthly",
              usedPercent: 44,
              resetsAt: now + 10 * DAY,
              periodMs: MONTH_MS,
            },
          ],
        },
      },
    ];

    const [claude, cursor] = buildLimitsEntries(sources, [local], now);
    expect(claude!.meters.map((m) => m.label)).toEqual([
      "5h",
      "Week",
      "Fable · Week",
    ]);
    expect(cursor!.meters.map((m) => [m.subLabel, m.label])).toEqual([
      ["API", "API · Month"],
      ["Total", "Total · Month"],
    ]);
  });

  it("reports urgentReason when a local pool is blocked without credits", () => {
    const sources: LimitsSource[] = [
      {
        computerId: "local",
        provider: "claude",
        accountId: "default",
        usage: {
          provider: "claude",
          message: null,
          windows: [
            {
              kind: "session",
              usedPercent: 100,
              resetsAt: now + HOUR,
              periodMs: SESSION_MS,
            },
          ],
        },
      },
    ];

    const entries = buildLimitsEntries(sources, [local], now);
    const summary = summarizeLimits([local], entries);
    expect(summary.urgentReason).toBe("Claude reached its limit");
  });

  it("formats short period labels", () => {
    expect(windowShortPeriod(SESSION_MS)).toBe("5h");
    expect(windowShortPeriod(WEEK_MS)).toBe("Week");
    expect(windowShortPeriod(MONTH_MS)).toBe("Month");
  });
});
