package dev.relay.android.shots

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.relay.android.features.composer.LimitsSheetContent
import dev.relay.android.features.composer.logic.LimitsLoadState
import dev.relay.android.features.composer.logic.LimitsSource
import dev.relay.android.features.composer.logic.ProviderUsage
import dev.relay.android.features.composer.logic.SavedResetCredit
import dev.relay.android.features.composer.logic.SavedResets
import dev.relay.android.features.composer.logic.UsageCredits
import dev.relay.android.features.composer.logic.UsageWindow
import dev.relay.android.features.composer.logic.buildLimitsEntries
import dev.relay.android.features.composer.logic.pickRoomiestKey
import dev.relay.android.ui.CircleButton
import dev.relay.android.ui.RelaySheetFrame
import io.github.lyxnx.compose.ui.tablericons.TablerIcons
import io.github.lyxnx.compose.ui.tablericons.outline.Refresh
import org.junit.Test

private const val HOUR = 3_600_000L
private const val DAY = 24 * HOUR
private const val SESSION = 5 * HOUR
private const val WEEK = 7 * DAY
private const val MONTH = 30 * DAY

private fun sampleEntries(): List<dev.relay.android.features.composer.logic.LimitsPoolEntry> {
    val now = System.currentTimeMillis()
    val sources = listOf(
        LimitsSource(
            "claude",
            "work",
            accountLabel = "Work",
            inUse = true,
            usage = ProviderUsage(
                "claude",
                windows = listOf(
                    UsageWindow("session", 74.0, now + 2 * HOUR + 40 * 60_000L, SESSION),
                    UsageWindow("weekly", 46.0, now + 3 * DAY, WEEK),
                    UsageWindow("weekly", 95.0, now + 3 * DAY, WEEK, id = "model:Fable", label = "Fable", model = "Fable"),
                ),
            ),
        ),
        LimitsSource(
            "codex",
            "default",
            usage = ProviderUsage(
                "codex",
                windows = listOf(
                    UsageWindow("session", 100.0, now + 90 * 60_000L, SESSION),
                    UsageWindow("weekly", 76.0, now + 2 * DAY, WEEK),
                ),
                credits = UsageCredits(42_500.0, unlimited = false, messages = listOf(10_600.0, 55_200.0)),
                resets = SavedResets(2, usable = 2, credits = listOf(SavedResetCredit("rc-1", now + 5 * DAY))),
            ),
        ),
        LimitsSource(
            "antigravity",
            "default",
            usage = ProviderUsage(
                "antigravity",
                windows = listOf(
                    UsageWindow("session", 14.0, now + 3 * HOUR, SESSION, id = "gemini-5h", label = "Gemini · 5h"),
                    UsageWindow("weekly", 21.0, now + 4 * DAY, WEEK, id = "gemini-weekly", label = "Gemini · Weekly"),
                    UsageWindow("session", 68.0, now + 2 * HOUR, SESSION, id = "3p-5h", label = "Claude & GPT · 5h"),
                    UsageWindow("weekly", 54.0, now + 4 * DAY, WEEK, id = "3p-weekly", label = "Claude & GPT · Weekly"),
                ),
            ),
        ),
        LimitsSource(
            "cursor",
            "default",
            usage = ProviderUsage(
                "cursor",
                windows = listOf(
                    UsageWindow("monthly", 72.0, now + 11 * DAY, MONTH, id = "api", label = "API"),
                    UsageWindow("monthly", 44.0, now + 11 * DAY, MONTH, id = "total", label = "Total"),
                ),
            ),
        ),
        LimitsSource(
            "opencode",
            "default",
            loadState = LimitsLoadState.Checking,
            usage = ProviderUsage("opencode"),
        ),
    )
    return buildLimitsEntries(sources, now)
}

@Composable
private fun SampleLimitsSheet(detail: Boolean = false, fold: Boolean = false) {
    val entries = sampleEntries()
    val selected = if (detail) entries.first() else null
    RelaySheetFrame(
        title = selected?.title ?: "Limits",
        onClose = {},
        back = detail,
        handle = !fold,
        modifier = if (fold) Modifier.widthIn(max = 480.dp) else Modifier.fillMaxWidth(),
        action = { CircleButton(TablerIcons.Outline.Refresh, "Check again", {}) },
    ) {
        Column(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LimitsSheetContent(
                computerName = "Workstation",
                online = true,
                entries = entries,
                roomiestKey = pickRoomiestKey(entries),
                selected = selected,
                onSelect = {},
                onRefresh = {},
            )
        }
    }
}

class LimitsShots : ShotTest() {
    @Test
    fun listLight() = Shot("limits_list", ShotDevice.Phone, dark = false) { SampleLimitsSheet() }

    @Test
    fun listDark() = Shot("limits_list", ShotDevice.Phone, dark = true) { SampleLimitsSheet() }

    @Test
    fun detailDark() = Shot("limits_detail", ShotDevice.Phone, dark = true) { SampleLimitsSheet(detail = true) }

    @Test
    fun foldInnerDark() = Shot("limits_fold", ShotDevice.FoldInner, dark = true) { SampleLimitsSheet(fold = true) }

    @Test
    fun largeTextDark() = Shot("limits_large", ShotDevice.Phone, dark = true) {
        val base = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(base.density, fontScale = 1.4f)) {
            SampleLimitsSheet()
        }
    }
}
