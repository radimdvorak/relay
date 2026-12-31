package dev.relay.android.features.composer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LimitsOverviewTest {
    private val now = 1_760_450_000_000L
    private val minute = 60_000L
    private val hour = 60 * minute
    private val day = 24 * hour
    private val sessionMs = 5 * hour
    private val weekMs = 7 * day
    private val monthMs = 30 * day

    @Test
    fun fallsBackToDefaultAccountsOnOlderDesktops() {
        val targets = buildLimitsTargets(null)
        assertEquals(usageProviders, targets.map { it.provider })
        assertTrue(targets.all { it.accountId == "default" && !it.knownSignedIn })
    }

    @Test
    fun listsSignedInAccountsAndMarksActiveWhenSeveralExist() {
        val accounts = AgentAccounts(
            accounts = listOf(
                AgentAccount("claude", "work", "Work", signedIn = true),
                AgentAccount("claude", "personal", "Personal", signedIn = true),
                AgentAccount("codex", "default", "Default", signedIn = true),
                AgentAccount("codex", "out", "Signed out", signedIn = false),
            ),
            inUse = mapOf("claude" to "work", "codex" to "default"),
        )
        val targets = buildLimitsTargets(accounts)
        val claude = targets.filter { it.provider == "claude" }
        assertEquals(listOf("Work", "Personal"), claude.map { it.accountLabel })
        assertEquals(listOf(true, false), claude.map { it.inUse })
        val codex = targets.filter { it.provider == "codex" }
        assertEquals(listOf(null), codex.map { it.accountLabel })
        assertEquals(listOf("opencode", "cursor", "muse"), targets.filter { !it.knownSignedIn }.map { it.provider })
    }

    @Test
    fun splitsAntigravityPoolsAndKeepsUnknownBuckets() {
        val usage = ProviderUsage(
            provider = "antigravity",
            windows = listOf(
                UsageWindow("weekly", 60.0, now + 3 * day, weekMs, id = "3p-weekly", label = "Claude & GPT · Weekly"),
                UsageWindow("session", 15.0, now + 3 * hour, sessionMs, id = "gemini-5h", label = "Gemini · 5h"),
                UsageWindow("session", 25.0, now + 2 * hour, sessionMs, id = "other-5h", label = "Other"),
            ),
        )
        val entries = buildLimitsEntries(
            listOf(LimitsSource("antigravity", "work", accountLabel = "Work", usage = usage)),
            now,
        )
        assertEquals(
            listOf("Gemini" to "Antigravity · Work", "Claude & GPT" to "Antigravity · Work", "Antigravity · Work" to null),
            entries.map { it.title to it.subtitle },
        )
    }

    @Test
    fun marksPastResetsAsHasResetSinceWithoutPace() {
        val usage = ProviderUsage(
            provider = "muse",
            windows = listOf(UsageWindow("session", 55.0, now - 10 * minute, sessionMs)),
        )
        val entry = buildLimitsEntries(listOf(LimitsSource("muse", "default", usage = usage)), now).single()
        val meter = entry.meters.single()
        assertTrue(meter.hasResetSince)
        assertTrue(meter.stale)
        assertEquals("Has reset since", meter.resetLabel)
        assertNull(meter.paceLeftPercent)
    }

    @Test
    fun excludesCodexOnCreditsFromRoomiestPick() {
        val codex = LimitsSource(
            "codex",
            "default",
            usage = ProviderUsage(
                "codex",
                windows = listOf(
                    UsageWindow("session", 100.0, now + 2 * hour, sessionMs),
                    UsageWindow("weekly", 10.0, now + 4 * day, weekMs),
                ),
                credits = UsageCredits(42_500.0, unlimited = false),
            ),
        )
        val claude = LimitsSource(
            "claude",
            "default",
            usage = ProviderUsage(
                "claude",
                windows = listOf(UsageWindow("session", 40.0, now + 3 * hour, sessionMs)),
            ),
        )
        val entries = buildLimitsEntries(listOf(codex, claude), now)
        assertTrue(entries[0].onCredits)
        assertNull(entries[0].headroom)
        assertEquals(entries[1].key, pickRoomiestKey(entries))
    }

    @Test
    fun keepsCursorLabelsAndFormatsPeriods() {
        val cursor = LimitsSource(
            "cursor",
            "default",
            usage = ProviderUsage(
                "cursor",
                windows = listOf(
                    UsageWindow("monthly", 72.0, now + 10 * day, monthMs, id = "api", label = "API"),
                    UsageWindow("monthly", 44.0, now + 10 * day, monthMs, id = "total", label = "Total"),
                ),
            ),
        )
        val entry = buildLimitsEntries(listOf(cursor), now).single()
        assertEquals(listOf("API", "Total"), entry.meters.map { it.subLabel })
        assertEquals(listOf("Month", "Month"), entry.meters.map { it.shortPeriod })
    }
}
