import Foundation
import Testing
@testable import RelayRemote

struct LimitsOverviewTests {
    private let now: Int64 = 1_760_450_000_000
    private let minute: Int64 = 60_000
    private let hour: Int64 = 3_600_000
    private let day: Int64 = 86_400_000
    private var sessionMs: Int64 { 5 * hour }
    private var weekMs: Int64 { 7 * day }
    private var monthMs: Int64 { 30 * day }

    @Test func fallsBackToDefaultAccountsOnOlderDesktops() {
        let targets = buildLimitsTargets(nil)
        #expect(targets.map(\.provider) == usageProviders)
        #expect(targets.allSatisfy { $0.accountId == "default" && !$0.knownSignedIn })
    }

    @Test func listsSignedInAccountsAndMarksActive() {
        let accounts = AgentAccounts(
            accounts: [
                AgentAccount(provider: "claude", id: "work", label: "Work", system: false, signedIn: true, email: nil, plan: "Max"),
                AgentAccount(provider: "claude", id: "personal", label: "Personal", system: true, signedIn: true, email: nil, plan: "Pro"),
                AgentAccount(provider: "codex", id: "default", label: "Default", system: true, signedIn: true, email: nil, plan: nil),
                AgentAccount(provider: "codex", id: "out", label: "Out", system: false, signedIn: false, email: nil, plan: nil),
            ],
            inUse: ["claude": "work", "codex": "default"]
        )
        let targets = buildLimitsTargets(accounts)
        let claude = targets.filter { $0.provider == "claude" }
        #expect(claude.map(\.accountLabel) == ["Work", "Personal"])
        #expect(claude.map(\.inUse) == [true, false])
        let codex = targets.filter { $0.provider == "codex" }
        #expect(codex.map(\.accountLabel) == [nil])
    }

    @Test func splitsAntigravityPoolsAndKeepsUnknownBuckets() {
        let usage = ProviderUsage(
            provider: "antigravity",
            windows: [
                UsageWindow(kind: "weekly", usedPercent: 60, resetsAt: now + 3 * day, periodMs: weekMs, id: "3p-weekly", label: "Claude & GPT · Weekly"),
                UsageWindow(kind: "session", usedPercent: 15, resetsAt: now + 3 * hour, periodMs: sessionMs, id: "gemini-5h", label: "Gemini · 5h"),
                UsageWindow(kind: "session", usedPercent: 25, resetsAt: now + 2 * hour, periodMs: sessionMs, id: "other-5h", label: "Other"),
            ]
        )
        let entries = buildLimitsEntries(
            [LimitsSource(provider: "antigravity", accountId: "work", accountLabel: "Work", usage: usage)],
            now: now
        )
        #expect(entries.map(\.title) == ["Gemini", "Claude & GPT", "Antigravity · Work"])
        #expect(entries.map(\.subtitle) == ["Antigravity · Work", "Antigravity · Work", nil])
    }

    @Test func marksPastResetsAsHasResetSinceWithoutPace() {
        let usage = ProviderUsage(
            provider: "muse",
            windows: [UsageWindow(kind: "session", usedPercent: 55, resetsAt: now - 10 * minute, periodMs: sessionMs)]
        )
        let entry = buildLimitsEntries([LimitsSource(provider: "muse", accountId: "default", usage: usage)], now: now)[0]
        let meter = entry.meters[0]
        #expect(meter.hasResetSince)
        #expect(meter.stale)
        #expect(meter.resetLabel == "Has reset since")
        #expect(meter.paceLeftPercent == nil)
    }

    @Test func excludesCodexOnCreditsFromRoomiestPick() {
        let codex = LimitsSource(
            provider: "codex",
            accountId: "default",
            usage: ProviderUsage(
                provider: "codex",
                windows: [
                    UsageWindow(kind: "session", usedPercent: 100, resetsAt: now + 2 * hour, periodMs: sessionMs),
                    UsageWindow(kind: "weekly", usedPercent: 10, resetsAt: now + 4 * day, periodMs: weekMs),
                ],
                credits: UsageCredits(balance: 42_500, unlimited: false)
            )
        )
        let claude = LimitsSource(
            provider: "claude",
            accountId: "default",
            usage: ProviderUsage(
                provider: "claude",
                windows: [UsageWindow(kind: "session", usedPercent: 40, resetsAt: now + 3 * hour, periodMs: sessionMs)]
            )
        )
        let entries = buildLimitsEntries([codex, claude], now: now)
        #expect(entries[0].onCredits)
        #expect(entries[0].headroom == nil)
        #expect(pickRoomiestKey(entries) == entries[1].key)
    }

    @Test func keepsCursorLabelsAndFormatsPeriods() {
        let cursor = LimitsSource(
            provider: "cursor",
            accountId: "default",
            usage: ProviderUsage(
                provider: "cursor",
                windows: [
                    UsageWindow(kind: "monthly", usedPercent: 72, resetsAt: now + 10 * day, periodMs: monthMs, id: "api", label: "API"),
                    UsageWindow(kind: "monthly", usedPercent: 44, resetsAt: now + 10 * day, periodMs: monthMs, id: "total", label: "Total"),
                ]
            )
        )
        let entry = buildLimitsEntries([cursor], now: now)[0]
        #expect(entry.meters.map(\.subLabel) == ["API", "Total"])
        #expect(entry.meters.map(\.shortPeriod) == ["Month", "Month"])
    }
}
