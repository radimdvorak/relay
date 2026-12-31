package dev.relay.android.features.composer.logic

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 60 * MINUTE_MS
private const val DAY_MS = 24 * HOUR_MS
private const val SESSION_MS = 5 * HOUR_MS
private const val WEEK_MS = 7 * DAY_MS

/** Providers that report plan limits, in Relay's order. */
val usageProviders: List<String> = agentProviders.filter(::reportsUsage)

enum class LimitsLoadState { Ready, Checking, Error }

data class LimitsTarget(
    val key: String,
    val provider: String,
    val accountId: String,
    val accountLabel: String? = null,
    val plan: String? = null,
    val inUse: Boolean = false,
    val knownSignedIn: Boolean = false,
)

data class LimitsSource(
    val provider: String,
    val accountId: String,
    val accountLabel: String? = null,
    val plan: String? = null,
    val inUse: Boolean = false,
    val loadState: LimitsLoadState = LimitsLoadState.Ready,
    val errorNote: String? = null,
    val usage: ProviderUsage,
)

data class LimitsMeterItem(
    val id: String?,
    val kind: String,
    val label: String,
    val shortPeriod: String,
    val subLabel: String?,
    val model: String?,
    val leftPercent: Int,
    val paceLeftPercent: Double?,
    val pace: String,
    val limitLabel: String?,
    val resetLabel: String?,
    val hasResetSince: Boolean,
    val stale: Boolean,
)

data class LimitsPoolEntry(
    val key: String,
    val provider: String,
    val accountId: String,
    val title: String,
    val subtitle: String? = null,
    val inUse: Boolean = false,
    val loadState: LimitsLoadState = LimitsLoadState.Ready,
    val errorNote: String? = null,
    val usage: ProviderUsage,
    val meters: List<LimitsMeterItem>,
    val headroom: Int?,
    val pace: String,
    val onCredits: Boolean,
    val blocked: Boolean,
)

private val paceRank = mapOf("ok" to 0, "warn" to 1, "hot" to 2, "spent" to 3)

private val antigravityPools = listOf(
    "gemini-" to "Gemini",
    "3p-" to "Claude & GPT",
)

private fun near(a: Long, b: Long, slack: Long) = abs(a - b) <= slack

/** Short period label: "5h", "Week", "Month", or "Nd"/"Nh". */
fun windowShortPeriod(periodMs: Long): String {
    if (near(periodMs, SESSION_MS, MINUTE_MS)) return "5h"
    if (near(periodMs, WEEK_MS, HOUR_MS)) return "Week"
    val days = (periodMs.toDouble() / DAY_MS).roundToInt()
    if (days in 28..31) return "Month"
    return if (days >= 1) "${days}d" else "${max(1, (periodMs.toDouble() / HOUR_MS).roundToInt())}h"
}

/**
 * Targets to query on the active computer. Older desktops below Bridge.ACCOUNTS
 * pass `accounts = null`, falling back to each provider's default account.
 */
fun buildLimitsTargets(accounts: AgentAccounts?): List<LimitsTarget> {
    if (accounts == null) {
        return usageProviders.map { provider ->
            LimitsTarget(
                key = "$provider:default",
                provider = provider,
                accountId = "default",
                knownSignedIn = false,
            )
        }
    }
    val signedIn = accounts.accounts.filter { it.signedIn }
    return buildList {
        for (provider in usageProviders) {
            if (hasAccounts(provider)) {
                val matching = signedIn.filter { it.provider == provider }
                val several = matching.size > 1
                val activeId = accounts.inUse[provider]
                for (account in matching) {
                    add(
                        LimitsTarget(
                            key = "$provider:${account.id}",
                            provider = provider,
                            accountId = account.id,
                            accountLabel = if (several) account.label else null,
                            plan = account.plan,
                            inUse = several && account.id == activeId,
                            knownSignedIn = true,
                        ),
                    )
                }
            } else {
                add(
                    LimitsTarget(
                        key = "$provider:default",
                        provider = provider,
                        accountId = "default",
                        knownSignedIn = false,
                    ),
                )
            }
        }
    }
}

private fun sortWindows(windows: List<UsageWindow>): List<UsageWindow> =
    windows.sortedWith(compareBy<UsageWindow> { it.model != null }.thenBy { it.periodMs })

private fun subLabelFor(window: UsageWindow): String? = when {
    window.model != null -> window.model
    window.id == "api" || window.id == "total" -> window.label
    else -> null
}

private fun presentLimitsMeter(window: UsageWindow, usage: ProviderUsage, now: Long): LimitsMeterItem {
    val shortPeriod = windowShortPeriod(window.periodMs)
    val subLabel = subLabelFor(window)
    val label = if (subLabel != null) "$subLabel · $shortPeriod" else shortPeriod
    val hasResetSince = window.resetsAt != null && window.resetsAt <= now
    if (hasResetSince) {
        val left = min(100, max(0, (100.0 - window.usedPercent).roundToInt()))
        return LimitsMeterItem(
            id = window.id,
            kind = window.kind,
            label = label,
            shortPeriod = shortPeriod,
            subLabel = subLabel,
            model = window.model,
            leftPercent = left,
            paceLeftPercent = null,
            pace = "ok",
            limitLabel = null,
            resetLabel = "Has reset since",
            hasResetSince = true,
            stale = true,
        )
    }
    val presented = presentWindow(window, now, usage.activeHours)
    val credited = onCredits(presented, usage.credits)
    return LimitsMeterItem(
        id = window.id,
        kind = credited.kind,
        label = label,
        shortPeriod = shortPeriod,
        subLabel = subLabel,
        model = window.model,
        leftPercent = credited.leftPercent,
        paceLeftPercent = credited.paceLeftPercent,
        pace = credited.pace,
        limitLabel = credited.limitLabel,
        resetLabel = credited.resetLabel,
        hasResetSince = false,
        stale = false,
    )
}

private fun makeEntry(
    key: String,
    source: LimitsSource,
    title: String,
    subtitle: String?,
    usage: ProviderUsage,
    now: Long,
): LimitsPoolEntry {
    val meters = sortWindows(usage.windows).map { presentLimitsMeter(it, usage, now) }
    val onCredits = usage.credits != null && meters.any { it.limitLabel == "On credits" }
    val blocked = usage.credits == null && meters.any { it.pace == "spent" }
    val plan = meters.filter { it.model == null }.ifEmpty { meters }
    val measurable = plan.filter { it.limitLabel != "On credits" }
    val headroom = if (source.loadState != LimitsLoadState.Ready || measurable.isEmpty() || onCredits) {
        null
    } else {
        measurable.minOf { it.leftPercent }
    }
    val pace = if (source.loadState == LimitsLoadState.Ready && plan.isNotEmpty()) {
        plan.maxBy { paceRank[it.pace] ?: 0 }.pace
    } else {
        "ok"
    }
    return LimitsPoolEntry(
        key = key,
        provider = source.provider,
        accountId = source.accountId,
        title = title,
        subtitle = subtitle,
        inUse = source.inUse,
        loadState = source.loadState,
        errorNote = source.errorNote,
        usage = usage,
        meters = meters,
        headroom = headroom,
        pace = pace,
        onCredits = onCredits,
        blocked = blocked,
    )
}

private fun splitAntigravity(source: LimitsSource, now: Long): List<LimitsPoolEntry> {
    val byPool = LinkedHashMap<String, MutableList<UsageWindow>>()
    val other = mutableListOf<UsageWindow>()
    for (window in source.usage.windows) {
        val pool = antigravityPools.firstOrNull { (prefix, _) -> window.id?.startsWith(prefix) == true }?.second
        if (pool == null) other += window else byPool.getOrPut(pool) { mutableListOf() } += window
    }
    val subtitle = listOfNotNull("Antigravity", source.accountLabel).joinToString(" · ")
    return buildList {
        for ((_, name) in antigravityPools) {
            val windows = byPool[name] ?: continue
            add(makeEntry("${source.provider}:${source.accountId}:$name", source, name, subtitle, source.usage.copy(windows = windows), now))
        }
        if (other.isNotEmpty()) {
            val title = source.accountLabel?.let { "Antigravity · $it" } ?: "Antigravity"
            add(makeEntry("${source.provider}:${source.accountId}", source, title, null, source.usage.copy(windows = other), now))
        }
    }
}

/** Transforms raw provider readings into pool-level mobile rows. */
fun buildLimitsEntries(sources: List<LimitsSource>, now: Long): List<LimitsPoolEntry> =
    sources.flatMap { source ->
        if (source.provider == "antigravity" && source.usage.windows.isNotEmpty()) {
            splitAntigravity(source, now)
        } else {
            val name = agentName(source.provider)
            val title = source.accountLabel?.let { "$name · $it" } ?: name
            listOf(makeEntry("${source.provider}:${source.accountId}", source, title, null, source.usage, now))
        }
    }

/** Picks the entry with the most room when two or more ready pools exist. */
fun pickRoomiestKey(entries: List<LimitsPoolEntry>): String? {
    val ready = entries.filter { it.loadState == LimitsLoadState.Ready }
    if (ready.size < 2) return null
    val eligible = ready.filter { !it.onCredits && !it.blocked && it.pace != "hot" && it.pace != "spent" && it.headroom != null }
    return eligible.maxByOrNull { it.headroom!! }?.key
}
