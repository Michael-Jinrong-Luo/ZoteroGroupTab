# 04 · Roadmap and Architecture Decisions

> Status: Discussion draft v0.1 · 2026-12-21
> Related: [Product Plan](01-product-plan.md) · [Architecture](02-architecture.md) · [Extension Model](03-extension-model.md)

## 1. Roadmap Overview

```
M0 Technical Validation ──► M1 MVP Usable ──► M2 Refinement I ──► M3 Smart Workflows ──► M4 Ecosystem, Sync, and 7 Compatibility
  Risk retirement        Grouping/optional collapse/persistence  Workspaces/snapshots/command palette  Rules/statistics/templates  Public API/sync/legacy compatibility
```

Each milestone ends with an "acceptance-ready deliverable"; do not enter the next milestone until the previous milestone's exit criteria are met.

### M0 · Technical Validation (Spike)

Purpose: validate three high-risk assumptions first, to avoid building features on a wrong foundation.

| Validation item | Approach | Pass criteria |
| --- | --- | --- |
| Plugin skeleton loads | Minimal `manifest.json + bootstrap.js`; launch, disable, and uninstall on Zotero 10.0.11 and 9.x | No errors on either major version; no leftovers after uninstall |
| Native tab bar can be mounted | Inject a root container + read-only overlay and draw a fake group strip; observe React re-renders, scrolling, and window resizing | Overlay is positioned correctly and does not intercept native clicks; falls back to a standalone group bar when no anchor is found |
| Tab identity can be preserved | Write `tab.data.groupTab` on a tab and restart Zotero to check whether it survives; compare with `itemID` fingerprint matching | At least one method restores reliably after restart; failures have a clear fallback |
| Private API boundary | Try each of: enumerate tabs, move tabs, collapse/hide tabs (for `group-collapse` evaluation), unload tabs; compare 9.x and 10.x | Produce a "capability probe table": what works, what needs a fallback, and where 9/10 differ |
| Development workflow | esbuild build + XPI packaging + log files on disk + reload flow | From a one-line code change to visible result ≤ 1 minute (excluding manual reinstall) |

Exit criteria: produce a `docs/spike-report.md` (with Zotero versions, DOM snippets, API test results, and a go/no-go conclusion). **If the overlay approach does not hold up, M1 will directly adopt a standalone group bar as the primary UI instead of forcing it.**

> Status (2026-12-21): **Complete, Go.** Verified on real machines with Zotero **9.0.3 / 10.0.8 / 10.0.11** in isolated profiles: plugin load and uninstall cleanup, NDJSON logging to disk with redaction, tab-bar `data-id` probing, CSS tab hiding surviving React re-renders, and `tab.data.groupTab` surviving restarts. Key constraints: APIs such as `windowID` and `setPinned / unpin` do not exist, so all calls go through capability probes; the first tab has a hidden clone in `.pinned-tabs`, so DOM operations target only `.tabs-wrapper .tab[data-id]`.

### M1 · MVP "Usable"

Scope: group CRUD, tab join / leave group, Chrome-style group strips and chips, **optional collapse module `group-collapse`** (toggleable; supports native / panel / auto / off; **defaults to auto automatic fallback**), group lock `group-lock`, close group, undo close, group panel, multi-window binding, restart recovery, persistence and backup, logs and diagnostics export, Chinese and English, basic settings page.

Must ship at the same time (not added later):

- Kernel: Lifecycle, EventBus, Registry, ServiceContainer, StateStore, MigrationRunner, CommandBus, Audit.
- Feature contract and contribution points: `commands / menus / slots / events / settingsSections`.
- The four Features `groups-core`, `group-collapse`, `group-lock`, and `diagnostics` are implemented against the contract; turning off `group-collapse` or `group-lock` leaves all other functionality fully usable.
- Logging: runtime log + audit log + diagnostics bundle; DEVLOG and CHANGELOG recorded from the first commit.

Exit criteria (i.e., the success criteria in Section 7 of the Product Plan): on Zotero 9.x and 10.x, 3 groups with 10 tabs restore correctly after restart; 200-tab operations are smooth; toggling `group-collapse` and switching modes, and locking / unlocking `group-lock`, take effect without restart and do not interfere with each other; disable / uninstall leaves no leftovers; corrupt state can be rolled back; adding a read-only feature does not change the core.

### M2 · Refinement I "Pleasant to Use"

- `workspaces`: save / reopen / update / delete / import-export; snapshot before reopening; summary notice for missing items.
- Nested groups: tree display, parent aggregation, drag to adjust parent-child relationships (cycle prevention).
- `snapshots`: auto (debounced changes + timer + before close), manual, pre-restore, pre-migration; retention policy; recovery prompt after a crash; recycle bin.
- `recovery-center`: view recently closed groups, tabs, and workspaces in one place; searchable, selectively restorable; complements single-step undo.
- `reading-queue`: items "To Read / Reading / Read", saved per item and shared across tabs and workspaces; group progress and statistics; one-click jump to the next item.
- `batch-open`: batch-open PDFs from a collection or selected items as tabs and auto-assign them to a new group; confirm first above 20, show progress, cancellable; skip items without attachments and summarize.
- `duplicate-tabs`: detect tabs opened multiple times for the same item; prompt to keep one / move into the same group / keep all.
- `group-sort`: one-time sort of group tabs by title, year, date added, or reading status; manual drag mode unchanged.
- `quick-switcher`: `Ctrl/Cmd+K`; search tabs, groups, workspaces, and commands; keyboard operation.
- `group-hotkeys`: `Alt+1..9` jumps to the corresponding group; `Ctrl+Shift+←/→` switches groups; rebindable or disableable in settings.
- Batch actions: suspend whole group (when native unload is available), close other groups, open as library view.
- Native `main/tab` context menu integrated through `MenuManager`; hotkey conflict detection; settings page refinement.
- Standalone group bar as a manually selectable UI mode (automatically switched to when the overlay fails).

Exit criteria: save an 8-tab workspace, close all tabs and restart, then restore it in one click with reading positions restored as far as possible; force-kill the Zotero process and restart to get a snapshot recovery prompt; the recovery center can restore to any past closed group; the command palette reaches any group / workspace within 3 keystrokes; batch-opening 10 papers puts them all into a new group and can be cancelled.

### M3 · Smart Workflows "Understands Research"

- `rules`: condition groups (all / any / not), priority, enable/disable, dry-run preview, suggest-only mode; built-in condition providers (collection, tag, item type, author, year, journal, title regex, tab type, has annotations, reading status).
- `organize-wizard`: scan ungrouped tabs, get rule-based suggestions, preview, and apply in one click; the prominent entry point to the rule engine.
- `focus-mode`: project switching (switch to another workspace after closing or suspending current tabs) and focus mode (show only the current group).
- `group-notes`: bind a Zotero note to a group as its project home page; show it in the sidebar when opening the workspace; deleting the group only removes the binding, not the note.
- `collection-sync`: bind a group to a Zotero collection; opening collection items auto-groups them; creating a collection from a group requires user confirmation and can roll back on failure.

Exit criteria: rule preview matches actual grouping; dry runs modify no state; after applying the one-click organize wizard, every ungrouped tab has a clear destination or remains ungrouped; adding a condition provider only requires one contribution item + unit tests without changing the rule engine; project notes and collection sync can be undone / unbound without data loss.

### M4 · Ecosystem and Sync

- Public `Zotero.GroupTab` API and third-party Feature loading convention (docs + example plugin first).
- Sync adapter (approach TBD): WebDAV / user-chosen directory / other; revision conflict detection, merge strategy, deletion tombstones, cross-device recovery tests.
- Shared workspaces: read-only export package; optional link sharing (if a server is needed, that is a separate project).
- More import/export formats, theme packs.
- ~~Zotero 7 compatibility layer~~ — on 2026-12-22 the user decided to drop Zotero 7 support (see ADR-013); only 9.x / 10.x are maintained; no legacy menu injection / legacy FTL / 7.x smoke tests.
- **AI-assisted organization reference extension** (after M4, third-party example): connects to LLMs only through the public `Zotero.GroupTab` API for naming / classification suggestions; no built-in keys, not shipped with the core, no network access by default.

Exit criteria: two devices alternately modifying the same workspace merge correctly or produce an actionable conflict notice without silently losing data; the third-party example plugin can register commands and panel slots using only the Stable API; the AI reference extension does not affect the main plugin when there is no key or network. (Zotero 7 is out of scope; see ADR-013.)

> Status (v0.3.0, 2026-12-23): the M4 feature set is implemented for Zotero 9.x / 10.x — stable `Zotero.GroupTab.api` v1 with scoped extensions, user-chosen-directory workspace sync (three-way merge, revisioned tombstones, actionable conflicts), read-only shared workspace export/import, the standalone AI organizer reference plugin, archive notes/search, and a first-run Guide. Unit tests and 41-step smoke tests pass on Zotero 9.0.3 and 10.0.11. Remaining are manual GUI checks across upgrades/themes/multi-window; optional WebDAV / more import formats / theme packs remain future work. Zotero 7 was dropped (ADR-013).

## 2. Architecture Decision Records (ADR)

> Rule: accepted decisions are not deleted; to change one, append a new ADR and note the supersession.

### ADR-001 · Initial support for Zotero 9 + 10; Zotero 7 to be relaxed later (Zotero 7 part superseded by ADR-013)

- **Status**: Accepted (2026-12-21); the Zotero 7 part was superseded by ADR-013 (2026-12-22)
- **Context**: Current stable is 10.0.11; Zotero 9 has no major developer-facing changes, and 9/10 are both Firefox 140 ESR, so supporting them together is cheap. Zotero 7 is based on Firefox 115, has no `MenuManager`, and differs in FTL registration and tab capabilities, but still has users.
- **Decision**: Initially `strict_min_version: "9.0"`, `strict_max_version: "10.0.*"`; the business layer only reads capability probes. Zotero 7 was to be completed in M4 via a `zotero-7.ts` compatibility layer covering legacy menu injection, legacy FTL registration, and tab capability fallback, and `strict_min_version` relaxed only after real-machine testing. Zotero 8 is not a separate target and is supported as needed through capability probes.
- **Consequences**: 9/10 users are supported from the first release; Zotero 7 compatibility work was isolated in adapters and M4 so it would not slow down the MVP; 7.x was explicitly out of scope until the version range was relaxed.

### ADR-002 · Thin bootstrap + TypeScript bundled as a single-file IIFE

- **Status**: Proposed
- **Context**: Zotero 8+ internals moved to ESM, but the plugin entry point is still `bootstrap.js`; loading multiple files directly requires handling module resolution and paths.
- **Decision**: `bootstrap.js` only loads `content/index.js` and forwards lifecycle calls; business code is TypeScript bundled by esbuild into a single-file IIFE; zero runtime dependencies in the core.
- **Consequences**: Simple build, fast startup; debugging needs sourcemaps (enabled in dev builds); independent of `zotero-plugin-toolkit` release cadence.

### ADR-003 · Native tabs are the source of truth; the plugin only stores bindings

- **Status**: Proposed
- **Context**: Tab content, readers, and the note editor belong to Zotero; duplicating the tab system would mean maintaining both sync and rendering.
- **Decision**: The plugin maintains only `TabBinding` (tab → group + order + descriptor snapshot); closing / selecting / moving all call native APIs.
- **Consequences**: Consistent with native Zotero behavior; must handle tab identity across restarts and across windows; cannot exist independently of the Zotero session (workspaces can).

### ADR-004 · Tab bar uses "native bar + overlay"; collapse is an optional feature module

- **Status**: Accepted (2026-12-21; default mode `auto`, overlay details pending M0 validation)
- **Context**: The native tab bar is rendered by React, so rewriting its DOM tree directly is risky; a full replacement would require reimplementing dragging, pinning, audio, accessibility, etc. Collapse on the native bar needs to hide member tabs and is version-dependent in stability.
- **Decision**: Do not change the React tree; mount a `pointer-events: none` overlay outside the tab bar to draw group strips and chips; switch to a standalone group bar when mounting cannot be done safely. Collapse is not hard-coded in the core or the adapter; it is provided by the separate Feature `group-collapse`, can be disabled entirely, and supports four modes: `native` (visual collapse) / `panel` (panel-only collapse) / `auto` (try native first, fall back to panel) / `off`; **defaults to `auto`**; users can switch or disable it at any time.
- **Consequences**: Native experience is preserved; collapse risk is isolated in a disableable module; overlay positioning depends on DOM structure, requiring a selector adapter table and per-version smoke tests.

### ADR-005 · Do not write `zotero.sqlite`; use standalone JSON + atomic writes + backups

- **Status**: Proposed
- **Context**: Zotero 10 enables WAL, so writing directly to the main database carries corruption and sync risks; group data is small and simple.
- **Decision**: Store state at `<data directory>/group-tab/state.json`; temp file + atomic replace + `.bak`; snapshots and logs in separate directories; Feature data in `ext[featureId]`.
- **Consequences**: Does not pollute the main database and is easy to back up/export; large data volumes (future full-text indexing) need a separate Store adapter (e.g., standalone SQLite).

### ADR-006 · Features are modules; extension points before features

- **Status**: Proposed
- **Context**: Requirements explicitly call for "an open window for every feature", and features will keep growing.
- **Decision**: From M1, all features (including core grouping) are implemented as `FeatureModule`; the kernel provides only contracts, registries, events, and storage namespaces; contribution points and slots are locked down by docs and tests.
- **Consequences**: More boilerplate and tests up front; in exchange, features can be independently toggled, replaced, and removed, and new features do not change the core.

### ADR-007 · Three log layers, redacted by default

- **Status**: Proposed
- **Decision**: Runtime log (NDJSON, daily + size rotation, 7 days), audit log (user operations), development log (DEVLOG + ADR + CHANGELOG + daily project records); by default log item IDs only, not titles; diagnostics bundles are exported manually and never uploaded automatically.
- **Consequences**: Traceable and diagnosable; more logging code, but unified instrumentation through `CommandBus` and the event bus reduces duplication.

### ADR-008 · v1 is local only + import/export; sync deferred

- **Status**: Accepted (2026-12-21)
- **Context**: Zotero native sync does not cover plugin state; sync involves conflict merging, deletion tombstones, encryption, and accounts, which is complex.
- **Decision**: v1 has local state only + workspace import/export; `StatePort` keeps `revision` and backend replaceability; cross-device sync is a separate M4 project.
- **Consequences**: Faster v1 delivery; cross-device use requires manual export/import; when sync is needed, append a dedicated sync ADR rather than introducing a backend early.

### ADR-009 · Release path: GitHub first, plugin marketplace once stable

- **Status**: Accepted (2026-12-21)
- **Context**: The project is for personal use first and then public; the plugin marketplace has extra requirements for stability, compatibility declarations, and update manifests.
- **Decision**: GitHub repository + GitHub Releases distributing `.xpi` as phase one; once stable, complete marketplace requirements and list it. Enable `updates.json` after the GitHub channel is finalized, hosted on GitHub Pages or repository raw URLs. The repository uses the **GPL-3.0** license.
- **Consequences**: Fast early iteration; every public release must still pass the 9/10 smoke checklist and update CHANGELOG; GPL-3.0 requires derivative distributions to keep the same license and provide corresponding source, so place `LICENSE` before the first public commit.

### ADR-010 · English-first GitHub README, linking to Chinese docs

- **Status**: Accepted (2026-12-21)
- **Decision**: `README.md` is the primary English document, with prominent links at the top to `README.zh-CN.md` and the Chinese `docs/`; `README.zh-CN.md` keeps the full Chinese explanation and links back to the English version. Design docs are currently in Chinese; English translations will be completed as implementation progresses.
- **Consequences**: GitHub's first screen is English-friendly with one-click switching for Chinese users; the two READMEs must be kept in sync and checked together on release.

### ADR-011 · Feature extension scope, 2026-12-21

- **Status**: Accepted (2026-12-21, confirmed via multi-select dialog)
- **Context**: Building on the existing M0–M4, we discussed and selected enhancements that widen the gap with Chrome Tab Groups and fit the research workflow.
- **Decision**:
  - Include in M1: `group-lock` group locking.
  - Include in M2: `reading-queue` reading queue and status, `batch-open` batch-open literature, `duplicate-tabs` duplicate tab cleanup, `group-sort` auto-sort within a group, `recovery-center` recovery center, `group-hotkeys` group hotkeys; the original `reading-stats` is merged into `reading-queue`.
  - Include in M3: `organize-wizard` one-click organize wizard, `focus-mode` project switching / focus mode, `group-notes` group project notes, `collection-sync` bidirectional collection sync.
  - Include after M4: AI-assisted organization as a third-party reference extension, with no built-in keys and not shipped with the core.
  - Not included for now: status bar mini HUD, reading weekly report / checklist export, group templates.
- **Consequences**: M1 gains one small component; M2/M3 gain more features, each of which must be an independent Feature that can be disabled separately; implementation order may be adjusted within a milestone based on dependencies (e.g., `organize-wizard` depends on `rules`).

### ADR-012 · 2026-12-22 UI/UX polish first; M4 deferred but still required

- **Status**: Accepted (2026-12-22, decided by the user after real-machine trial)
- **Context**: After trying v0.1.0 on 10.0.8, the user reported: interactions are not smooth, the sidebar stacks too many settings and feature panels, selection and preview are missing, the native "Add to group" experience is insufficient, and the overall look is rough; the user asked for a round of UI/UX polish first, with M4 deferred but kept in the plan.
- **Decision**:
  - **Move configuration into Zotero settings**: add a protected `settings-pane` feature that registers the Group Tab settings pane via `Zotero.PreferencePanes`; the sidebar keeps only the tabs / groups / search / multi-select action bar and status bar (entries to settings and the command palette).
  - **Vertical-tab-bar-style sidebar**: group cards are collapsible (in sync with `group-collapse`), support drag-to-group and reordering within a group, search, and ungrouped / pinned sections; disabled group-level features (project notes / collection sync / sorting) no longer take up space, their actions move into the group context menu, and when bound / linked they show as compact rows; the reading progress row is kept.
  - **Move feature panels into a tool hub**: workspaces, reading queue, rules, organize wizard, focus mode, batch open, duplicate tabs, recovery center, and diagnostics move into a modal tool hub (`hub.panels` slot, extensible with new tabs).
  - **Multi-select**: the native tab bar and sidebar support Ctrl/Cmd toggle and Shift range selection; the multi-select action bar and native context menu execute in bulk on the selected set; a locked group blocks the whole operation without partial changes.
  - **Hover preview**: a toggleable read-only preview card (on hover in the sidebar and native tab bar), with data from read-only ports / optional services, cached for 60s.
  - **Visuals and performance**: automatic light/dark adaptation using Zotero theme variables, inline SVG icons, rewritten styles; fix edit-state detection failing due to lowercase XHTML `tagName` and full rebuilds, refresh immediately on selection changes, and refresh only overlay geometry on tab-bar DOM changes.
- **Consequences**: M4 (public extension API, sync adapter, shared workspaces, AI reference extension; the originally listed Zotero 7 compatibility layer has been cancelled by ADR-013) is deferred until after this round of polish is accepted, but remains the next milestone; the new `hub.panels` slot and the `selection` / `preferencePane` / `preferences` services and the `settings-pane` feature module are all registered in the extension model document.

### ADR-013 · 2026-12-22 Drop Zotero 7 support; support Zotero 9.x / 10.x only

- **Status**: Accepted (2026-12-22); supersedes the Zotero 7 part of ADR-001.
- **Context**: The user explicitly asked, "No more 7.0 — supporting 9.0 and 10.0 now is enough." The differences in menus, FTL, and tab capabilities between Zotero 7 and 9/10 would require extra adapters and real-machine testing, and the effort is not worth the benefit.
- **Decision**: `strict_min_version` stays `9.0` and `strict_max_version` stays `10.0.*`; do not implement `zotero-7.ts`, and do not plan legacy menu injection / legacy FTL / 7.x smoke tests; remove Zotero 7 promises from README, roadmap, and M4 docs. Capability probes remain, for 9/10 minor-version differences and optional feature fallback.
- **Consequences**: M4 exit criteria no longer include Zotero 7; the remaining M4 work, such as read-only shared workspace export / import, continues on 9/10. Zotero 7 users are out of support.

## 3. Confirmed Items and Open Questions

Confirmed (2026-12-21):

| # | Item | Decision |
| --- | --- | --- |
| 1 | Target Zotero versions | Support 9 + 10 only; Zotero 7 no longer supported (ADR-013, 2026-12-22) |
| 2 | Collapse | An optional feature module `group-collapse`, toggleable with selectable modes; defaults to `auto` automatic fallback |
| 3 | v1 sync | Local + import/export only; sync deferred to M4 |
| 4 | Release | Use it ourselves first and publish to GitHub; list on the plugin marketplace once stable |
| 5 | GitHub README | English first, linking to the Chinese `README.zh-CN.md` and Chinese `docs/` |
| 6 | Open-source license | GPL-3.0 |
| 7 | Feature extensions | M1 group lock; M2 reading queue, batch open, duplicate tab cleanup, group sorting, recovery center, group hotkeys; M3 one-click organize wizard, focus mode, group project notes, bidirectional collection sync; post-M4 AI reference extension (see ADR-011) |
| 8 | Group panel docking | Configurable (left / right / bottom), **defaults to right** |
| 9 | UI polish and M4 order (2026-12-22) | Finish UI/UX polish first (settings pane, vertical-tab-bar sidebar, preview, multi-select, tool hub, look and performance); M4 deferred but still required |

Open questions (do not block M0):

| Item | Options | Recommendation | When to decide |
| --- | --- | --- | --- |
| Whether to create Zotero collections in reverse from a workspace | Yes / No | Do it in M3 | Before starting M3 |
