import RelayRemote
import SwiftUI

private let warnColor = Color(red: 0xE3 / 255, green: 0xA2 / 255, blue: 0x3A / 255)
private let hotColor = Color(red: 0xEF / 255, green: 0x6A / 255, blue: 0x5A / 255)

private func limitsPaceColor(_ pace: UsageMeter.Pace, _ fallback: Color) -> Color {
    switch pace {
    case .ok: fallback
    case .warn: warnColor
    case .hot, .spent: hotColor
    }
}

/// Multi-provider plan limits & pace on the active computer, pushing into `UsagePage` on tap.
struct LimitsSheet: View {
    @Environment(Connection.self) private var connection
    @Environment(\.colors) private var colors
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var loadingKeys: Set<String> = []
    @State private var seenWithWindows: Set<String> = []
    @State private var accountsReady = false
    @State private var refreshing = false

    private var online: Bool { connection.status.state == .online }
    private var computerName: String { connection.computer?.name ?? "This computer" }

    private var targets: [LimitsTarget] {
        guard accountsReady else { return [] }
        return buildLimitsTargets(connection.takesAccounts ? connection.accounts : nil)
    }

    private var entries: [LimitsPoolEntry] {
        let now = nowMs()
        let sources: [LimitsSource] = targets.compactMap { target in
            let accountArg = target.accountId == "default" ? nil : target.accountId
            let usage = connection.usage[usageKey(target.provider, accountArg)]
                ?? (target.accountId == "default" ? connection.usage[usageKey(target.provider, "default")] : nil)
            let hasWindows = !(usage?.windows.isEmpty ?? true)
            let hadWindows = seenWithWindows.contains(target.key) || hasWindows
            let isLoading = loadingKeys.contains(target.key)
            if hasWindows, let usage {
                return LimitsSource(
                    provider: target.provider,
                    accountId: target.accountId,
                    accountLabel: target.accountLabel,
                    plan: target.plan,
                    inUse: target.inUse,
                    loadState: .ready,
                    usage: usage
                )
            }
            if usage == nil, isLoading, target.knownSignedIn || hadWindows {
                return LimitsSource(
                    provider: target.provider,
                    accountId: target.accountId,
                    accountLabel: target.accountLabel,
                    plan: target.plan,
                    inUse: target.inUse,
                    loadState: .checking,
                    usage: ProviderUsage(provider: target.provider)
                )
            }
            if hadWindows, connection.usageUnavailable(target.provider, account: accountArg) || usage?.message != nil {
                return LimitsSource(
                    provider: target.provider,
                    accountId: target.accountId,
                    accountLabel: target.accountLabel,
                    plan: target.plan,
                    inUse: target.inUse,
                    loadState: .error,
                    errorNote: usage?.message ?? "Couldn’t read limits",
                    usage: usage ?? ProviderUsage(provider: target.provider)
                )
            }
            return nil
        }
        return buildLimitsEntries(sources, now: now)
    }

    var body: some View {
        let list = entries
        let roomiestKey = pickRoomiestKey(list)
        NavigationStack {
            Form {
                if !online {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Can’t reach \(computerName)")
                                .font(.body.weight(.medium))
                            Text("Connect to this computer to check its plan limits.")
                                .font(.footnote)
                                .foregroundStyle(colors.muted)
                        }
                        .padding(.vertical, 4)
                    }
                    .cardRow()
                } else if list.isEmpty {
                    Section {
                        if !accountsReady || !loadingKeys.isEmpty {
                            Spinner(size: 20).frame(maxWidth: .infinity)
                        } else {
                            Text("No plan limits reported yet.")
                                .font(.footnote)
                                .foregroundStyle(colors.muted)
                        }
                    } header: {
                        Text("On \(computerName)")
                    }
                    .cardRow()
                } else {
                    Section {
                        ForEach(list) { entry in
                            if entry.loadState == .ready {
                                NavigationLink {
                                    UsagePage(
                                        provider: entry.provider,
                                        account: entry.accountId == "default" ? nil : entry.accountId,
                                        context: nil,
                                        cost: nil,
                                        showAllLimits: false
                                    )
                                } label: {
                                    poolRow(entry, lit: entry.key == roomiestKey)
                                }
                            } else {
                                poolRow(entry, lit: false)
                            }
                        }
                    } header: {
                        Text("On \(computerName)")
                    } footer: {
                        Text("The tick marks an even pace.")
                    }
                    .cardRow()
                }
            }
            .scrollContentBackground(.hidden)
            .presentationBackground(colors.background)
            .navigationTitle("Limits")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("Check again", systemImage: "arrow.clockwise") {
                        Task { await loadAll(force: true) }
                    }
                    .disabled(!online || refreshing)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .task(id: "\(connection.active ?? ""):\(online)") {
            await loadAll(force: false)
        }
    }

    private func loadAll(force: Bool) async {
        guard online else {
            accountsReady = true
            return
        }
        if force { refreshing = true }
        defer { refreshing = false }

        if connection.takesAccounts && (force || connection.accounts == nil) {
            await connection.loadAccounts()
        }
        accountsReady = true
        let currentTargets = buildLimitsTargets(connection.takesAccounts ? connection.accounts : nil)
        await withTaskGroup(of: (String, Bool).self) { group in
            for target in currentTargets {
                loadingKeys.insert(target.key)
                let accountArg = target.accountId == "default" ? nil : target.accountId
                group.addTask {
                    await connection.loadUsage(target.provider, account: accountArg, force: force)
                    let loaded = await MainActor.run {
                        !(connection.usage[usageKey(target.provider, accountArg)]?.windows.isEmpty ?? true)
                    }
                    return (target.key, loaded)
                }
            }
            for await (key, hasWindows) in group {
                loadingKeys.remove(key)
                if hasWindows { seenWithWindows.insert(key) }
            }
        }
    }

    private func poolRow(_ entry: LimitsPoolEntry, lit: Bool) -> some View {
        let extras = entry.meters.filter { $0.model != nil }
        let plan = entry.meters.filter { $0.model == nil }
        let primary = plan.isEmpty ? entry.meters : plan
        let suffix = [entry.subtitle, entry.inUse ? "In use" : nil].compactMap { $0 }.joined(separator: " · ")

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                ProviderMark(provider: entry.provider, size: 15)
                    .foregroundStyle(colors.muted)
                HStack(spacing: 4) {
                    Text(entry.title)
                        .font(.body.weight(.medium))
                        .lineLimit(1)
                    if !suffix.isEmpty {
                        Text("· \(suffix)")
                            .font(.caption)
                            .foregroundStyle(colors.muted)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                ForEach(extras.prefix(2)) { extra in
                    Text("\(extra.subLabel ?? extra.model ?? "") \(extra.leftPercent)%")
                        .font(.caption)
                        .foregroundStyle(limitsPaceColor(extra.pace, colors.muted))
                        .lineLimit(1)
                }
                if lit {
                    Text("Most room")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(colors.accent)
                        .lineLimit(1)
                }
            }

            switch entry.loadState {
            case .checking:
                Text("Checking limits…")
                    .font(.caption)
                    .foregroundStyle(colors.muted)
            case .error:
                Text(entry.errorNote ?? "Couldn’t read limits")
                    .font(.caption)
                    .foregroundStyle(colors.muted)
            case .ready:
                if dynamicTypeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(primary) { meter in compactMeter(meter) }
                    }
                } else {
                    HStack(spacing: 12) {
                        ForEach(primary.prefix(3)) { meter in compactMeter(meter) }
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func compactMeter(_ meter: LimitsMeterItem) -> some View {
        let onCredits = meter.limitLabel == "On credits"
        let label = meter.subLabel ?? meter.shortPeriod
        let valueText = onCredits ? "Credits" : (meter.hasResetSince ? "Reset since" : "\(meter.leftPercent)%")
        let baseColor = meter.kind == "session" ? colors.accent : colors.muted
        let barColor = meter.stale ? colors.faint : limitsPaceColor(meter.pace, baseColor)
        let valueColor = (meter.stale || onCredits) ? colors.muted : limitsPaceColor(meter.pace, colors.foreground)
        let fillPercent = (onCredits || meter.hasResetSince) ? 0.0 : Double(meter.leftPercent)
        let paceMark = (meter.stale || onCredits) ? nil : meter.paceLeftPercent

        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Text(label)
                    .foregroundStyle(colors.muted)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text(valueText)
                    .foregroundStyle(valueColor)
                    .fontWeight(.medium)
                    .monospacedDigit()
                    .lineLimit(1)
            }
            .font(.caption)
            UsageTrack(percent: fillPercent, color: barColor, mark: paceMark, height: 3)
        }
        .frame(maxWidth: .infinity)
    }
}
