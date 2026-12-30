# Limits & Pace — Design & Implementation Plan

Live interactive design preview:
- Desktop & Mobile: `https://radimdvorak.github.io/relay/designs/limits-preview/`
- Direct to Mobile (Android + Fold + iOS): `https://radimdvorak.github.io/relay/designs/limits-preview/#mobile`

---

## 1. Goal & Scope

Give Relay users an at-a-glance view of **current plan limits and burn-rate pace** across all subscribed providers and model pools, on both **desktop** and **mobile**:

- **Granularity**: Account / independent model pool level (`Claude`, `Codex`, `Antigravity` split into `Gemini` and `Claude & GPT`, `Cursor` split into `API` and `Total`, `OpenCode Go`, `Muse`; `Amp` and ACP registry agents do not report limits).
- **Desktop surfaces**:
  1. **Usage page** (`src/features/usage/UsagePage.tsx`): Grouped cards per computer unified with the chat composer's `UsageRing` popover, replacing `RoomLeft` and rendering even when local usage history is empty.
  2. **Activity Bar popover** (`src/app/activity-bar/ActivityBar.tsx`): Dedicated `Limits` button right above `Usage` opening a fixed-height popover with sticky aligned `5h | Week | Month` one-liner rows per subscription, expanding in place (`0px` jump) to full chat-style pace bars + `ResetUsage`.
  3. **Paired remote computers**: Shown on both desktop surfaces using the existing `providerUsage` remote bridge (**account in use there** — no bridge changes required for v1).
- **Mobile surfaces** (Android Material 3 Expressive + iOS 26+ Liquid Glass):
  - Entry in the **Computer menu** (`ComputerName` `extraRows` on Android, `ComputerMenu` beside Manage on iOS) plus an `"All limits"` row on the thread usage sheet.
  - Compact side-by-side window rows per account/pool on the active computer, pushing to the existing native detail page (`UsageContent` / `UsagePage`) on tap.

---

## 2. What Already Exists in Relay

Most of the data collection and pacing math is already built and tested:

- **Desktop backend**:
  - `shared/agents.ts`: `usageProviders` = `["codex", "claude", "opencode", "cursor", "muse", "antigravity"]`.
  - `electron/agents/provider-usage.ts`: `readProviderUsage(provider, force, account)` with per-provider caching/TTLs (`45s`–`5m`) and deduplicated in-flight requests.
  - `shared/provider-usage.ts` + `shared/usage-history.ts`: `presentWindow(window, now, activeHours)` computes `leftPercent`, `paceLeftPercent` (weighted by learned active working hours for weekly/monthly windows), `pace` (`ok | warn | hot | spent`), `paceGap`, `limitLabel` (`Out in ~Xh`, `~X% spare`, `Limit reached`), and `resetLabel`.
  - `electron/handoff/remote-projects.ts` + `electron/handoff/hosted-projects.ts`: `providerUsage` over `computerCall` (`computerUsageBridge`) already reads the account in use on a paired computer, handles version checks (`Update Relay on the other computer to see its limits`), and strips `resets: null`.
- **Desktop renderer**:
  - `src/features/agents/provider-usage.ts`: `useUsageReadings()` shares one TanStack Query cache & poll per `(provider, account, there)` across views.
  - `src/features/composer/UsageRing.tsx`: Reference bar colors (`--accent` session, muted accent weekly/monthly, `#e3a23a` warn, `#ef6a5a` hot/spent) and pace-tick styling.
  - `src/features/agents/saved-resets/ResetUsage.tsx`: Idempotent Codex reset redemption flow with confirmation popover.
- **Mobile**:
  - `shared/remote-methods.ts`: `providerUsage`, `agentAccounts`, and `redeemCodexReset` are already exposed in `phoneDesktopMethods` (no bridge changes needed for active-computer overview).
  - `ios/Relay/Features/Composer/UsageViews.swift` & `android/.../features/composer/UsageViews.kt`: Already implement pace math, `UsageTrack`/`Track`, `UsagePage`/`UsageContent`, and `SavedResets`.

---

## 3. Real Gotchas & Edge Cases Discovered During Review

### Desktop & Paired Computers
1. **Do not wake sleeping WSL or asleep computers**: A sleeping WSL computer can report `online`. Only query paired computers when `status === "online" && !asleep && !stopped`, including on manual refresh. Render `WSL stopped`, `Asleep`, `Connecting…`, `Update Relay there to see limits`, `No longer accepts this computer`, and `Offline` cleanly.
2. **Avoid background CLI spawns**: Reading `claude` and `antigravity` spawns their CLIs on cache miss, and `readMuseUsage()` starts `muse serve` (which idles out after 60s).
   - Only poll while the Usage page or Limits popover is open.
   - **Activity Bar accent dot** (when popover is closed): derive strictly from **already-cached local readings** (zero background polling), lighting up only when a local pool is blocked (`spent` without credits) or runs out within 1 hour.
3. **Cache retention & offline staleness**:
   - `main.tsx` currently sets `gcTime: 120_000`, so cached readings vanish 2 minutes after closing a view. Raise `gcTime` for provider-usage queries so in-session cached readings survive while switching views (they still won't survive an app restart; after restart an offline computer shows plain `Offline`).
   - `staleSince` is only set on fetch failure; when skipping offline computers, derive staleness from the computer's status. Never draw a live pace tick or run-out ETA on stale readings.
4. **Past reset timestamps**: On stale/offline readings (and occasionally on Muse locally), `resetsAt <= now` would display `Resets soon` indefinitely. Treat any past reset as `Has reset since` / `Reset since` (never bare `Reset`, which looks like a button).
5. **Unused & failed providers**: Hide providers that have never returned windows (don't clutter the board with `Sign in with Cursor` for unused providers). If a provider had limits earlier in the session and later fails, keep its row and show the error note.
6. **Duplicate accounts across computers**: Without remote `agentAccounts` metadata, we cannot reliably tell whether two computers share a subscription. Never guess by matching percentages or sum them; label paired groups `Account in use there` with tooltip `"May be the same subscription as on this computer."`
7. **Old Relay on paired computer**: `providerUsage` returns the same update message for all 6 providers — collapse it into one group-level status note rather than 6 repeated errors.
8. **Codex on credits**: Show neutral `On credits` (never red `0%`), exclude from `Most room` ranking, and keep credits/resets in a clean footer row. Never offer `ResetUsage` on paired remote computers (`resets` is stripped server-side).
9. **Antigravity pools**: Split known prefixes (`gemini-`, `3p-`) into `Gemini` and `Claude & GPT`, but keep unknown bucket prefixes as a fallback Antigravity entry rather than dropping them.
10. **Bottom Activity Bar mode**: Put `Schedules` before the flex gap and `Limits` right before `Usage`. In narrow bottom-bar mode, `fitBar` folds `Usage` before `Limits` (or anchors the popover cleanly to `…` if `Limits` folds).
11. **Accessibility & motion**:
    - Mix amber/red text toward `--text` so small text hits >= 4.5:1 contrast on both light and dark themes.
    - Give every popover row button a complete `aria-label` (including `Antigravity` for its pools and model-scoped limits like Fable).
    - Use Relay's `.spin` class (pauses when window is unfocused / reduced motion) rather than a custom infinite animation.
    - Fixed-height popover (`height` + internal scroll + sticky column headers) so expanding a row causes `0px` jump and Windows scrollbars never shift column alignment.

### Mobile (Android + iOS)
1. **Existing iOS bug to fix first**: `ios/Relay/Features/Composer/UsageViews.swift` renders `SavedResetsSection` for any Codex account, but `redeemCodexReset` always sends `"default"`. On a secondary Codex account, redeeming a reset could spend the wrong account's credit. Pass the real `account` id and track pending attempts per `(computer, account)` (matching desktop) — or hide the button for non-default accounts as Android currently does until per-account tracking is wired.
2. **Android Material 3 Expressive fidelity**:
   - Use `Sheet(action = refresh)` (not `RelaySheet`, which has no action slot) on `raised` background; becomes a centered `480dp` card on Galaxy Z Fold inner screens.
   - Use one `ui/Group.kt` container (`container` fill, `24dp` outer / `6dp` inner corners, `2dp` gaps) with **zero hairlines** — Credits and Saved resets are separate labelled `Group`s on the detail page.
   - Entry in `ComputerName`'s `extraRows` avoids crowding Fold's `280dp` left pane (where Filter + Search|Settings leave no room for a header Gauge).
3. **iOS Liquid Glass fidelity**:
   - Use a `NavigationStack` sheet (`.medium` / `.large` detents) pushing from the compact grouped `Form` list to the existing `UsagePage` detail view (matching `ModelSheet.swift`).
   - Entry in `ComputerMenu` beside `Manage computers…` + an `"All limits"` row in the thread's `UsagePage`.
4. **Honest phone scope**:
   - Do not put a computer switcher inside the mobile Limits sheet (switching reconnects the whole phone and clears iOS navigation stacks).
   - Do not fabricate `"1m ago"` timestamps (readings carry no read timestamp over the bridge).
   - Load each provider independently while the sheet is open (up to 60s timeout) and handle older desktops below bridge 48 (where `agentAccounts` is unavailable) by falling back to default accounts.
   - Stack windows vertically at large Dynamic Type / font scales.

---

## 4. Implementation Slice Plan

Each slice lands as one user-visible change, verified with typecheck, unit tests (`tests/unit/layout.test.ts` + feature tests), and visual screenshots before starting the next.

### Desktop (PRs targeting `upstream/dev`)
- **Slice 1 — Usage page cards (all local providers)**
  - Build a shared local limits hook covering all `usageProviders` (`useAgentAccounts()` for multi-account `claude`/`codex`/`antigravity` + `cursor`/`opencode`/`muse`), replacing `useRoom`/`RoomLeft` on `UsagePage`.
  - Render grouped cards unified with `UsageRing`, visible even before local usage history exists; move `"Only on this computer; nothing leaves it."` and measure/period controls onto the History section.
  - Check `tests/unit/big-files.ts` / `big-functions.ts` before editing `UsagePage.tsx` and update `tests/e2e/usage-page.spec.ts`.
- **Slice 2 — Activity Bar Limits popover**
  - Add the `Limits` button to `ActivityBar` (and `bar-layout.ts` / `BarMore.tsx` for bottom-bar overflow) right above `Usage`.
  - Render the fixed-height popover with sticky aligned `5h | Week | Month` one-liners (Cursor `API` + `Total` spanning cleanly, named model-scoped badges like `Fable 5%`, static checking/error rows), expanding in place to full bars + `ResetUsage`.
  - Wire the cached-only accent dot (reads TanStack Query cache without starting background polls).
- **Slice 3 — Paired remote computers on Desktop**
  - Extend the shared limits hook to read `account in use` for paired computers via existing `providerUsage(..., { computerId })` only when `status === "online" && !asleep && !stopped`.
  - Handle `WSL stopped`, `Asleep`, `Connecting…`, `Update Relay there to see limits` (collapsed per computer), `No longer accepts this computer`, `Offline`, in-session cached readings (`gcTime` bump + stale no-pace rendering + `Has reset since`).

### Mobile (Separate Follow-up Slices)
- **Slice 4 — Android Limits sheet (Kotlin / Compose)**
  - Add `Limits & pace` to `ComputerName` (`extraRows`) + `"All limits"` on `UsageSheet`.
  - Implement compact multi-window `Group` list pushing to `UsageContent` detail inside `Sheet(action = refresh)`, verified with `android/scripts/shots.sh` in light/dark, Phone + Fold inner, and large font scale.
- **Slice 5 — iOS Limits sheet (SwiftUI, on macOS)**
  - Fix the existing secondary-account `redeemCodexReset` bug in `UsageViews.swift`.
  - Add `Limits` to `ComputerMenu` + `"All limits"` on `UsagePage`, implementing the `NavigationStack` sheet pushing to `UsagePage`, verified with `swift test`, `xcodebuild`, and Simulator screenshots.

### Optional Future Slice (Bridge Enhancement)
- Expose remote `agentAccounts` (account labels/ids/emails) + reading timestamps over the computer/phone bridge to enable multi-account remote listings, shared-account deduplication (`also on Workstation`), and desktop-paired computers on mobile without switching active computer.
