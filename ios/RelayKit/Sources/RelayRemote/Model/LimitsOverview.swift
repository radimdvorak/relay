import Foundation

private let minuteMs: Int64 = 60_000
private let hourMs: Int64 = 60 * minuteMs
private let dayMs: Int64 = 24 * hourMs
private let sessionMs: Int64 = 5 * hourMs
private let weekMs: Int64 = 7 * dayMs

/// Providers that report plan limits, in Relay's order.
public let usageProviders: [String] = agentProviders.filter(reportsUsage)

public enum LimitsLoadState: Sendable, Equatable {
    case ready
    case checking
    case error
}

public struct LimitsTarget: Sendable, Equatable, Identifiable {
    public var id: String { key }
    public let key: String
    public let provider: String
    public let accountId: String
    public let accountLabel: String?
    public let plan: String?
    public let inUse: Bool
    public let knownSignedIn: Bool

    public init(
        key: String,
        provider: String,
        accountId: String,
        accountLabel: String? = nil,
        plan: String? = nil,
        inUse: Bool = false,
        knownSignedIn: Bool = false
    ) {
        self.key = key
        self.provider = provider
        self.accountId = accountId
        self.accountLabel = accountLabel
        self.plan = plan
        self.inUse = inUse
        self.knownSignedIn = knownSignedIn
    }
}

public struct LimitsSource: Sendable, Equatable {
    public let provider: String
    public let accountId: String
    public let accountLabel: String?
    public let plan: String?
    public let inUse: Bool
    public let loadState: LimitsLoadState
    public let errorNote: String?
    public let usage: ProviderUsage

    public init(
        provider: String,
        accountId: String,
        accountLabel: String? = nil,
        plan: String? = nil,
        inUse: Bool = false,
        loadState: LimitsLoadState = .ready,
        errorNote: String? = nil,
        usage: ProviderUsage
    ) {
        self.provider = provider
        self.accountId = accountId
        self.accountLabel = accountLabel
        self.plan = plan
        self.inUse = inUse
        self.loadState = loadState
        self.errorNote = errorNote
        self.usage = usage
    }
}

public struct LimitsMeterItem: Sendable, Equatable, Identifiable {
    public var id: String { windowId ?? "\(kind):\(label)" }
    public let windowId: String?
    public let kind: String
    public let label: String
    public let shortPeriod: String
    public let subLabel: String?
    public let model: String?
    public let leftPercent: Int
    public let paceLeftPercent: Double?
    public let pace: UsageMeter.Pace
    public let limitLabel: String?
    public let resetLabel: String?
    public let hasResetSince: Bool
    public let stale: Bool
}

public struct LimitsPoolEntry: Sendable, Equatable, Identifiable {
    public var id: String { key }
    public let key: String
    public let provider: String
    public let accountId: String
    public let title: String
    public let subtitle: String?
    public let inUse: Bool
    public let loadState: LimitsLoadState
    public let errorNote: String?
    public let usage: ProviderUsage
    public let meters: [LimitsMeterItem]
    public let headroom: Int?
    public let pace: UsageMeter.Pace
    public let onCredits: Bool
    public let blocked: Bool
}

private let antigravityPools: [(prefix: String, name: String)] = [
    ("gemini-", "Gemini"),
    ("3p-", "Claude & GPT"),
]

private func near(_ a: Int64, _ b: Int64, _ slack: Int64) -> Bool {
    abs(a - b) <= slack
}

/// Short period label: "5h", "Week", "Month", or "Nd"/"Nh".
public func windowShortPeriod(_ periodMs: Int64) -> String {
    if near(periodMs, sessionMs, minuteMs) { return "5h" }
    if near(periodMs, weekMs, hourMs) { return "Week" }
    let days = Int((Double(periodMs) / Double(dayMs)).rounded())
    if (28...31).contains(days) { return "Month" }
    if days >= 1 { return "\(days)d" }
    let hours = max(1, Int((Double(periodMs) / Double(hourMs)).rounded()))
    return "\(hours)h"
}

/// Targets to query on the active computer. Older desktops below `Bridge.accounts`
/// pass `accounts = nil`, falling back to each provider's default account.
public func buildLimitsTargets(_ accounts: AgentAccounts?) -> [LimitsTarget] {
    guard let accounts else {
        return usageProviders.map { provider in
            LimitsTarget(key: "\(provider):default", provider: provider, accountId: "default")
        }
    }
    let signedIn = accounts.accounts.filter { $0.signedIn != false }
    var targets: [LimitsTarget] = []
    for provider in usageProviders {
        if hasAccounts(provider) {
            let matching = signedIn.filter { $0.provider == provider }
            let several = matching.count > 1
            let activeId = accounts.inUse[provider]
            for account in matching {
                targets.append(
                    LimitsTarget(
                        key: "\(provider):\(account.id)",
                        provider: provider,
                        accountId: account.id,
                        accountLabel: several ? account.label : nil,
                        plan: account.plan,
                        inUse: several && account.id == activeId,
                        knownSignedIn: true
                    )
                )
            }
        } else {
            targets.append(
                LimitsTarget(key: "\(provider):default", provider: provider, accountId: "default")
            )
        }
    }
    return targets
}

private func sortWindows(_ windows: [UsageWindow]) -> [UsageWindow] {
    windows.sorted { a, b in
        let aModel = a.model != nil
        let bModel = b.model != nil
        if aModel != bModel { return !aModel }
        return a.periodMs < b.periodMs
    }
}

private func subLabelFor(_ window: UsageWindow) -> String? {
    if let model = window.model { return model }
    if window.id == "api" || window.id == "total" { return window.label }
    return nil
}

private func presentLimitsMeter(_ window: UsageWindow, usage: ProviderUsage, now: Int64) -> LimitsMeterItem {
    let shortPeriod = windowShortPeriod(window.periodMs)
    let subLabel = subLabelFor(window)
    let label = subLabel.map { "\($0) · \(shortPeriod)" } ?? shortPeriod
    let hasResetSince = window.resetsAt.map { $0 <= now } ?? false
    if hasResetSince {
        let left = min(100, max(0, Int((100.0 - window.usedPercent).rounded())))
        return LimitsMeterItem(
            windowId: window.id,
            kind: window.kind,
            label: label,
            shortPeriod: shortPeriod,
            subLabel: subLabel,
            model: window.model,
            leftPercent: left,
            paceLeftPercent: nil,
            pace: .ok,
            limitLabel: nil,
            resetLabel: "Has reset since",
            hasResetSince: true,
            stale: true
        )
    }
    let presented = presentWindow(window, now: now, activeHours: usage.activeHours)
    let credited = onCredits(presented, usage.credits)
    return LimitsMeterItem(
        windowId: window.id,
        kind: credited.kind,
        label: label,
        shortPeriod: shortPeriod,
        subLabel: subLabel,
        model: window.model,
        leftPercent: credited.leftPercent,
        paceLeftPercent: credited.paceLeftPercent,
        pace: credited.pace,
        limitLabel: credited.limitLabel,
        resetLabel: credited.resetLabel,
        hasResetSince: false,
        stale: false
    )
}

private func makeEntry(
    key: String,
    source: LimitsSource,
    title: String,
    subtitle: String?,
    usage: ProviderUsage,
    now: Int64
) -> LimitsPoolEntry {
    let meters = sortWindows(usage.windows).map { presentLimitsMeter($0, usage: usage, now: now) }
    let hasCredits = usage.credits != nil
    let onCredits = hasCredits && meters.contains { $0.limitLabel == "On credits" }
    let blocked = !hasCredits && meters.contains { $0.pace == .spent }
    let planOnly = meters.filter { $0.model == nil }
    let primary = planOnly.isEmpty ? meters : planOnly
    let measurable = primary.filter { $0.limitLabel != "On credits" }
    let headroom: Int? =
        (source.loadState != .ready || measurable.isEmpty || onCredits)
        ? nil
        : measurable.map(\.leftPercent).min()
    let pace: UsageMeter.Pace =
        source.loadState == .ready ? (primary.map(\.pace).max() ?? .ok) : .ok
    return LimitsPoolEntry(
        key: key,
        provider: source.provider,
        accountId: source.accountId,
        title: title,
        subtitle: subtitle,
        inUse: source.inUse,
        loadState: source.loadState,
        errorNote: source.errorNote,
        usage: usage,
        meters: meters,
        headroom: headroom,
        pace: pace,
        onCredits: onCredits,
        blocked: blocked
    )
}

private func splitAntigravity(_ source: LimitsSource, now: Int64) -> [LimitsPoolEntry] {
    var byPool: [String: [UsageWindow]] = [:]
    var other: [UsageWindow] = []
    for window in source.usage.windows {
        if let match = antigravityPools.first(where: { window.id?.hasPrefix($0.prefix) == true }) {
            byPool[match.name, default: []].append(window)
        } else {
            other.append(window)
        }
    }
    let subtitle = ["Antigravity", source.accountLabel].compactMap { $0 }.joined(separator: " · ")
    var entries: [LimitsPoolEntry] = []
    for pool in antigravityPools {
        guard let windows = byPool[pool.name], !windows.isEmpty else { continue }
        var copy = source.usage
        copy.windows = windows
        entries.append(
            makeEntry(
                key: "\(source.provider):\(source.accountId):\(pool.name)",
                source: source,
                title: pool.name,
                subtitle: subtitle,
                usage: copy,
                now: now
            )
        )
    }
    if !other.isEmpty {
        var copy = source.usage
        copy.windows = other
        let title = source.accountLabel.map { "Antigravity · \($0)" } ?? "Antigravity"
        entries.append(
            makeEntry(
                key: "\(source.provider):\(source.accountId)",
                source: source,
                title: title,
                subtitle: nil,
                usage: copy,
                now: now
            )
        )
    }
    return entries
}

/// Transforms raw provider readings into pool-level mobile entries.
public func buildLimitsEntries(_ sources: [LimitsSource], now: Int64) -> [LimitsPoolEntry] {
    sources.flatMap { source in
        if source.provider == "antigravity", !source.usage.windows.isEmpty {
            return splitAntigravity(source, now: now)
        }
        let name = agentName(source.provider)
        let title = source.accountLabel.map { "\(name) · \($0)" } ?? name
        return [
            makeEntry(
                key: "\(source.provider):\(source.accountId)",
                source: source,
                title: title,
                subtitle: nil,
                usage: source.usage,
                now: now
            )
        ]
    }
}

/// Picks the entry with the most room when two or more ready pools exist.
public func pickRoomiestKey(_ entries: [LimitsPoolEntry]) -> String? {
    let ready = entries.filter { $0.loadState == .ready }
    guard ready.count >= 2 else { return nil }
    let eligible = ready.filter {
        !$0.onCredits && !$0.blocked && $0.pace != .hot && $0.pace != .spent && $0.headroom != nil
    }
    return eligible.max { ($0.headroom ?? -1) < ($1.headroom ?? -1) }?.key
}
