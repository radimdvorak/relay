package dev.relay.android.features.composer

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.relay.android.features.composer.logic.AgentAccounts
import dev.relay.android.features.composer.logic.LimitsLoadState
import dev.relay.android.features.composer.logic.LimitsMeterItem
import dev.relay.android.features.composer.logic.LimitsPoolEntry
import dev.relay.android.features.composer.logic.LimitsSource
import dev.relay.android.features.composer.logic.ProviderUsage
import dev.relay.android.features.composer.logic.UsageConnection
import dev.relay.android.features.composer.logic.UsageReading
import dev.relay.android.features.composer.logic.buildLimitsEntries
import dev.relay.android.features.composer.logic.buildLimitsTargets
import dev.relay.android.features.composer.logic.pickRoomiestKey
import dev.relay.android.remote.Bridge
import dev.relay.android.remote.Remote
import dev.relay.android.remote.client.LinkState
import dev.relay.android.remote.client.RemoteClient
import dev.relay.android.ui.CircleButton
import dev.relay.android.ui.Group
import dev.relay.android.ui.Icon
import dev.relay.android.ui.ListRow
import dev.relay.android.ui.ProviderIcon
import dev.relay.android.ui.RowSize
import dev.relay.android.ui.Sheet
import dev.relay.android.ui.Text
import dev.relay.android.ui.pressable
import dev.relay.android.ui.theme.RelayTheme
import io.github.lyxnx.compose.ui.tablericons.TablerIcons
import io.github.lyxnx.compose.ui.tablericons.outline.ChevronRight
import io.github.lyxnx.compose.ui.tablericons.outline.Gauge
import io.github.lyxnx.compose.ui.tablericons.outline.Refresh
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

private val seenWindowsByComputer = ConcurrentHashMap<String, MutableSet<String>>()

private fun seenSet(computer: String): MutableSet<String> =
    seenWindowsByComputer.computeIfAbsent(computer) { Collections.newSetFromMap(ConcurrentHashMap()) }

/** Computers-sheet entry row that opens [LimitsSheet] for the active computer. */
@Composable
fun LimitsMenuRow(computerName: String, onClick: () -> Unit) {
    val c = RelayTheme.colors
    Group {
        item {
            ListRow(
                "Limits & pace",
                subtitle = "Plan limits on $computerName",
                size = RowSize.Sm,
                leading = { Icon(TablerIcons.Outline.Gauge, null, tint = c.inkSoft, size = 20.dp) },
                chevron = true,
                onClick = onClick,
            )
        }
    }
}

/**
 * Plan limits & pace across every subscribed provider on the active computer.
 * Uses [Sheet] with a header refresh button and pushes into [UsageContent] on tap.
 */
@Composable
fun LimitsSheet(
    remote: Remote,
    computerName: String,
    onDismiss: () -> Unit,
) {
    val computer by remote.active.collectAsState()
    val client by remote.client.collectAsState()
    val status by remote.status.collectAsState()
    val overview by remote.overview.collectAsState()
    val online = status.state == LinkState.Online
    val supportsAccounts = (overview?.bridge ?: 0) >= Bridge.ACCOUNTS
    val connection = client?.let { cl -> cl.credentials?.key?.let { UsageConnection(it, cl) } }

    var accounts by remember(computer, supportsAccounts) { mutableStateOf<AgentAccounts?>(null) }
    var accountsLoaded by remember(computer, supportsAccounts) { mutableStateOf(!supportsAccounts) }
    var refreshing by remember { mutableStateOf(false) }
    var forceTick by remember { mutableIntStateOf(0) }
    var selectedKey by remember { mutableStateOf<String?>(null) }
    val readings = remember(computer) { mutableStateMapOf<String, UsageReading>() }
    val loadingKeys = remember(computer) { mutableStateMapOf<String, Boolean>() }
    val scope = rememberCoroutineScope()

    fun current(source: UsageConnection<RemoteClient>) =
        source.matches(remote.active.value, remote.client.value) && remote.status.value.state == LinkState.Online

    LaunchedEffect(computer, connection, online, supportsAccounts) {
        if (!online || connection == null || connection.computer != computer) return@LaunchedEffect
        if (!supportsAccounts) {
            accounts = null
            accountsLoaded = true
            return@LaunchedEffect
        }
        val fetched = runCatching { connection.client.agentAccounts() }.getOrNull()
        if (current(connection)) {
            accounts = fetched
            accountsLoaded = true
        }
    }

    val targets = remember(accounts, accountsLoaded) {
        if (!accountsLoaded) emptyList() else buildLimitsTargets(accounts)
    }

    LaunchedEffect(computer, connection, online, targets, forceTick) {
        val comp = computer ?: return@LaunchedEffect
        if (!online || connection == null || connection.computer != comp || targets.isEmpty()) return@LaunchedEffect
        val force = forceTick > 0
        if (force) refreshing = true
        try {
            coroutineScope {
                for (target in targets) {
                    val slot = if (target.accountId == "default") target.provider else "${target.provider}:${target.accountId}"
                    usageReadings[comp, slot]?.let { cached ->
                        if (readings[target.key] == null) readings[target.key] = cached
                    }
                    launch {
                        loadingKeys[target.key] = true
                        try {
                            val result = usageReadings.read(connection, slot, ::current) { cl ->
                                cl.providerUsage(target.provider, force, target.accountId.takeIf { it != "default" })
                            }
                            if (result != null && current(connection)) {
                                readings[target.key] = result
                            }
                        } finally {
                            loadingKeys[target.key] = false
                        }
                    }
                }
            }
        } finally {
            refreshing = false
        }
    }

    val compKey = computer.orEmpty()
    val seen = remember(compKey) { seenSet(compKey) }
    val sources = targets.mapNotNull { target ->
        val reading = readings[target.key]
        val usage = reading?.usage
        val hasWindows = !usage?.windows.isNullOrEmpty()
        if (hasWindows) seen.add(target.key)
        val hadWindows = target.key in seen
        val isLoading = loadingKeys[target.key] == true
        when {
            usage != null && hasWindows -> LimitsSource(
                target.provider, target.accountId, target.accountLabel, target.plan, target.inUse,
                LimitsLoadState.Ready, usage = usage,
            )
            usage == null && isLoading && (target.knownSignedIn || hadWindows) -> LimitsSource(
                target.provider, target.accountId, target.accountLabel, target.plan, target.inUse,
                LimitsLoadState.Checking, usage = ProviderUsage(target.provider),
            )
            hadWindows && (reading?.failed == true || usage?.message != null) -> LimitsSource(
                target.provider, target.accountId, target.accountLabel, target.plan, target.inUse,
                LimitsLoadState.Error, errorNote = usage?.message ?: "Couldn’t read limits",
                usage = usage ?: ProviderUsage(target.provider),
            )
            else -> null
        }
    }

    val now = System.currentTimeMillis()
    val entries = buildLimitsEntries(sources, now)
    val roomiestKey = pickRoomiestKey(entries)
    val selected = selectedKey?.let { key -> entries.find { it.key == key } }

    BackHandler(enabled = selected != null) { selectedKey = null }

    val resetAction: ResetAction? = selected?.takeIf {
        it.provider == "codex" && it.accountId == "default" && online && (overview?.bridge ?: 0) >= Bridge.CODEX_RESET
    }?.let { entry ->
        connection?.takeIf { it.computer == computer }?.let { source ->
            val slot = entry.provider
            ResetAction(
                waiting = { resetAttempts.waiting(source.computer) },
                redeem = { resets ->
                    val attempt = resetAttempts.next(source.computer, resets)
                    val result = source.client.redeemCodexReset(attempt)
                    resetAttempts.answered(source.computer, attempt, result.outcome)
                    usageReadings.put(source.computer, slot, result.usage)
                    if (current(source)) readings["${entry.provider}:${entry.accountId}"] = UsageReading(result.usage)
                    result.outcome
                },
            )
        }
    }

    val onRefresh: () -> Unit = {
        if (online && !refreshing) {
            scope.launch { forceTick += 1 }
        }
    }

    Sheet(
        onDismiss = onDismiss,
        title = selected?.title ?: "Limits",
        onBack = selected?.let { { selectedKey = null } },
        action = {
            CircleButton(
                TablerIcons.Outline.Refresh,
                "Check again",
                onClick = onRefresh,
                enabled = online && !refreshing,
            )
        },
    ) {
        LimitsSheetContent(
            computerName = computerName,
            online = online,
            entries = entries,
            roomiestKey = roomiestKey,
            selected = selected,
            resetAction = resetAction,
            onSelect = { selectedKey = it },
            onRefresh = onRefresh,
        )
    }
}

/** Stateless sheet body for [LimitsSheet] and visual shot tests. */
@Composable
internal fun LimitsSheetContent(
    computerName: String,
    online: Boolean,
    entries: List<LimitsPoolEntry>,
    roomiestKey: String?,
    selected: LimitsPoolEntry?,
    resetAction: ResetAction? = null,
    onSelect: (String) -> Unit,
    onRefresh: () -> Unit,
) {
    val c = RelayTheme.colors
    if (!online) {
        Group {
            item {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Can’t reach $computerName", style = RelayTheme.type.listTitle.copy(fontWeight = FontWeight.Medium))
                    Text("Connect to this computer to check its plan limits.", style = RelayTheme.type.meta, color = c.inkSoft)
                }
            }
        }
        return
    }

    if (selected != null) {
        UsageContent(
            provider = selected.provider,
            usage = selected.usage,
            context = null,
            cost = null,
            onRefresh = onRefresh,
            onCompact = null,
            resetAction = resetAction,
            showRefreshButton = false,
        )
        return
    }

    if (entries.isEmpty()) {
        Group(label = "On $computerName") {
            item {
                Text(
                    "No plan limits reported yet.",
                    Modifier.fillMaxWidth().padding(16.dp),
                    style = RelayTheme.type.meta,
                    color = c.inkSoft,
                )
            }
        }
        return
    }

    val stacked = LocalDensity.current.fontScale >= 1.3f
    Group(label = "On $computerName") {
        for (entry in entries) {
            item {
                LimitsPoolTile(
                    entry = entry,
                    lit = entry.key == roomiestKey,
                    stacked = stacked,
                    onClick = if (entry.loadState == LimitsLoadState.Ready) ({ onSelect(entry.key) }) else null,
                )
            }
        }
    }
    Text(
        "The tick marks an even pace.",
        Modifier.padding(horizontal = 4.dp),
        style = RelayTheme.type.small,
        color = c.inkSoft,
    )
}

@Composable
private fun LimitsPoolTile(
    entry: LimitsPoolEntry,
    lit: Boolean,
    stacked: Boolean,
    onClick: (() -> Unit)?,
) {
    val c = RelayTheme.colors
    val extras = entry.meters.filter { it.model != null }
    val primary = entry.meters.filter { it.model == null }.ifEmpty { entry.meters }
    val tileModifier = Modifier
        .fillMaxWidth()
        .semantics(mergeDescendants = true) { contentDescription = poolAriaLabel(entry) }
        .then(if (onClick != null) Modifier.pressable(onClick = onClick, scale = false) else Modifier)
        .padding(horizontal = 16.dp, vertical = 14.dp)

    Column(tileModifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ProviderIcon(entry.provider, c.inkSoft, size = 15.dp)
            Row(
                Modifier.weight(1f),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    entry.title,
                    style = RelayTheme.type.listTitle.copy(fontWeight = FontWeight.Medium),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val suffix = listOfNotNull(entry.subtitle, if (entry.inUse) "In use" else null).joinToString(" · ")
                if (suffix.isNotEmpty()) {
                    Text(
                        "· $suffix",
                        style = RelayTheme.type.small,
                        color = c.inkSoft,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (extras.isNotEmpty()) {
                for (extra in extras.take(2)) {
                    Text(
                        "${extra.subLabel ?: extra.model} ${extra.leftPercent}%",
                        style = RelayTheme.type.small,
                        color = paceColor(extra.pace, c.inkSoft, c),
                        maxLines = 1,
                    )
                }
            }
            if (lit) {
                Text("Most room", style = RelayTheme.type.small.copy(fontWeight = FontWeight.Medium), color = c.accent, maxLines = 1)
            }
            if (onClick != null) {
                Icon(TablerIcons.Outline.ChevronRight, null, tint = c.inkFaint, size = 16.dp)
            }
        }

        when (entry.loadState) {
            LimitsLoadState.Checking -> Text("Checking limits…", style = RelayTheme.type.small, color = c.inkSoft)
            LimitsLoadState.Error -> Text(entry.errorNote ?: "Couldn’t read limits", style = RelayTheme.type.small, color = c.inkSoft)
            LimitsLoadState.Ready -> {
                if (stacked) {
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (meter in primary) {
                            CompactMeter(meter, Modifier.fillMaxWidth())
                        }
                    }
                } else {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        for (meter in primary.take(3)) {
                            CompactMeter(meter, Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CompactMeter(meter: LimitsMeterItem, modifier: Modifier) {
    val c = RelayTheme.colors
    val onCredits = meter.limitLabel == "On credits"
    val label = meter.subLabel ?: meter.shortPeriod
    val valueText = when {
        onCredits -> "Credits"
        meter.hasResetSince -> "Reset since"
        else -> "${meter.leftPercent}%"
    }
    val baseColor = if (meter.kind == "session") c.strong else c.inkSoft
    val barColor = if (meter.stale) c.inkFaint else paceColor(meter.pace, baseColor, c)
    val valueColor = if (meter.stale || onCredits) c.inkSoft else paceColor(meter.pace, c.ink, c)
    val fillPercent = if (onCredits || meter.hasResetSince) 0.0 else meter.leftPercent.toDouble()
    val paceMark = if (meter.stale || onCredits) null else meter.paceLeftPercent

    Column(modifier, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(label, Modifier.weight(1f), style = RelayTheme.type.small, color = c.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(valueText, style = RelayTheme.type.small.copy(fontWeight = FontWeight.Medium), color = valueColor, maxLines = 1)
        }
        Track(fillPercent, barColor, paceMark, height = 4)
    }
}

private fun poolAriaLabel(entry: LimitsPoolEntry): String {
    val who = listOfNotNull(entry.title, entry.subtitle, if (entry.inUse) "in use" else null).joinToString(", ")
    return when (entry.loadState) {
        LimitsLoadState.Checking -> "$who, checking limits"
        LimitsLoadState.Error -> "$who, ${entry.errorNote ?: "couldn't read limits"}"
        LimitsLoadState.Ready -> {
            val detail = entry.meters.joinToString("; ") { m ->
                when {
                    m.hasResetSince -> "${m.label} has reset since"
                    m.limitLabel == "On credits" -> "${m.label} on credits"
                    else -> "${m.label} ${m.leftPercent}% left"
                }
            }
            "$who: $detail"
        }
    }
}
