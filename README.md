# Group Tab for Zotero

> Tab groups and research workspaces for Zotero — more than Chrome Tab Groups.

**Status:** M3 complete + Chrome-style UI/UX polish + M4 (December 23, 2026, v0.3.2). Grouped native tabs are painted directly with their group color (no overlay tint), group pills toggle collapse in a single click, hover previews show a **live thumbnail** of the tab content with full untruncated metadata and suppress Zotero's duplicate tooltip, the vertical-tab sidebar has collapsible groups, Ctrl/Shift multi-select with an action bar, a group "⋯" menu and live previews, all configuration lives in a Zotero **Settings → Group Tab** pane, feature surfaces live in a modal tools hub, and the native tab context menu works on multi-selections (Add to group submenu, New group, Remove, Collapse/Expand, Focus, Close selected). Also includes optional native collapse, group lock, workspaces, recovery snapshots, reading queue, rules + organize wizard, focus mode, project notes, collection sync, command palette with hotkeys, diagnostics export, and structured runtime/audit logs. Verified in isolated profiles on **Zotero 9.0.3 and 10.0.11** (41-step smoke) and visually checked with real mouse interaction. Zotero 7 is no longer supported; 9.x and 10.x only. M4 includes the stable extension API, directory workspace sync, read-only shared workspaces, archive and an AI reference plugin.

**Chinese README:** [README.zh-CN.md](README.zh-CN.md) · all other repository documentation is in English.
**Repository:** <https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab>

## What Group Tab is

Group Tab is not a recoloring layer for Zotero tabs. It is a **tab-grouping layer plus a research workspace manager**:

- Organize PDF readers, notes, and library views by project or topic.
- Color, name, reorder, collapse, and close whole groups.
- Save groups as workspaces and reopen them later.
- Classify tabs automatically with rules based on Zotero collections, tags, item types, authors, and more.
- Stay extensible from day one: workspaces, rules, snapshots, collapse behavior, and the command palette are all pluggable feature modules.

## Target baseline

| Item | Decision |
| --- | --- |
| Zotero versions | **9.0 and 10.0.x first** (current stable: 10.0.11, Firefox 140 ESR) |
| Zotero 7 | Not supported — 9.x and 10.x only (user decision, 2026-12-22) |
| UI languages | Simplified Chinese and English |
| Data | Local-first JSON state + import/export; no native sync in v1 |
| Release | GitHub first; plugin marketplace after the plugin is stable |

## Documentation

The design documents are currently written in Chinese. English translations will be added as implementation starts.

| Document | What it covers |
| --- | --- |
| [Product plan](docs/01-product-plan.md) | Positioning, comparison with Chrome Tab Groups, feature map, MVP boundary |
| [Architecture](docs/02-architecture.md) | Layered architecture, module layout, data model, Zotero adapters, persistence, logging, testing, risks |
| [Extension model](docs/03-extension-model.md) | What "open extension points" means in code: feature contracts, contribution points, UI slots, event hooks, adding a feature |
| [Roadmap and decisions](docs/04-roadmap-and-decisions.md) | M0–M4 milestones, acceptance criteria, ADRs, open decisions |
| [Changelog](CHANGELOG.md) | User-facing changes |

## Core design principles

1. **Native tabs are the source of truth.** Group Tab never duplicates tab content; it only stores bindings and order.
2. **Local-first, never touch `zotero.sqlite`.** State lives in a dedicated JSON file under the Zotero data directory with atomic writes, backups, snapshots, and migrations.
3. **Ports and adapters.** Every private Zotero API, DOM detail, and file-system call is isolated in `infrastructure/zotero`.
4. **Features are modules.** Groups, collapse behavior, workspaces, rules, snapshots, and the quick switcher are independent features wired through registries, slots, and events.
5. **Everything is disposable.** Every registration returns a `Disposable`; disabling a feature or the plugin leaves no listeners, timers, or DOM behind.
6. **Logging is a first-class feature.** Runtime logs, audit logs, and development logs are required for every feature.

## Feature modules

**Implemented in v0.1.0 (M1–M3 + UI polish):**

- `groups-core` — create/rename/color/reorder/delete groups, assign tabs, close group / close others, focus, undo close & delete, restart reconciliation
- `group-collapse` — optional collapse feature: `auto` (default) / `native` / `panel` / `off`; native mode hides all member tabs with no tab-strip placeholder and shows the collapsed pill in the menu bar after Help (multiple pills line up); degrades to panel-only when native hiding fails
- `group-lock` — lock groups against close, close others, delete, unbind, and bind (cancellable `before` interceptors)
- `diagnostics` — environment, capabilities, state summary, module list, contribution counts, recent logs/audit, and JSON bundle export
- `core-ui` — app-level commands (tab select/close/close-many, panel sizing, module toggles, hover-preview toggle, open hub / Settings, refresh)
- `settings-pane` — registers the Group Tab pane in Zotero's Settings window via `Zotero.PreferencePanes`: sidebar position/visibility, hover preview toggle, all 20 module switches and their settings (collapse mode, workspace open mode, snapshot retention, batch threshold, hotkey toggles), diagnostics export, data/log folders and version info
- `tab-menu` — native tab right-click menu via `Zotero.MenuManager` (`main/tab`): Add to group (dynamic submenu with "New group…" first, then groups with current/locked hints), New group from tab(s), Remove from group, Collapse / Expand group, Focus group, Close selected tabs; works on Ctrl/Shift multi-selections (labels show counts, actions apply to all selected tabs, locked groups block atomically); hidden for pinned tabs and unregistered when the module is disabled
- `workspaces` — save the current window's groups as a workspace; open with a replace/append choice dialog (optionally remembered), pre-open snapshot, missing-item summary; update, rename, delete, export/import JSON
- `recovery-center` — snapshots (manual / auto / pre-open / pre-restore / shutdown) with retention limit, crash detection via a session marker, searchable recovery center for snapshots and closed/deleted groups or opened workspaces; exposes the `snapshots` service
- `reading-queue` — per-item to-read / reading / done state shared across tabs and workspaces, per-group progress bar with next-unread jump, global queue panel section
- `group-sort` — one-shot sorting by title / year / date added / reading status from the group context menu or command; locked groups are blocked
- `duplicate-tabs` — detect tabs showing the same item; keep one, move together into a group, or keep all; locked groups are skipped with a notice
- `batch-open` — open selected library items or the current collection as PDF/note tabs in a new group, with confirmation above the threshold (default 20), progress, cancel and skipped-item summary
- `quick-switcher` + `group-hotkeys` — Ctrl/Cmd+K command palette searching tabs, groups, commands and pluggable providers (workspaces included); Alt+1…9 group jump, Ctrl+Shift+←/→ group cycling, toggles in the panel
- `rules` — rule engine with 10 condition fields, 11 operators, all/any groups, nested groups and per-condition negation; priority, enable/disable, auto-assign (applied to new matching tabs) or suggest-only actions; panel form editor, JSON export/import, `rules` service
- `organize-wizard` — dry-run preview of rule suggestions for ungrouped tabs, apply selected or all, locked groups skipped with a notice; `organizeWizard` service
- `focus-mode` — show only the focused group's tabs (plus pinned tabs) and hide other groups' overlay chips; switch workspaces (close current grouped tabs or append) and focus the new group
- `group-notes` — bind a Zotero note (existing current note tab or a newly created one) as a group's project home note; unbound groups stay clean (actions live in the group context menu), bound groups show a compact row in the card; deleting a group only removes the binding
- `collection-sync` — link groups to Zotero collections; tabs of items in linked collections auto-join the group; writing a group back (create collection or add missing items) only runs after an explicit confirmation dialog and rolls back on failure; unlinked groups stay clean (actions in the group context menu), linked groups show a compact row

**UI highlights:**
- **Vertical-tab sidebar** — collapsible group sections synced with `group-collapse`, group color tint, always-visible "⋯" group menu, tab rows with kind icons, reading-status dot and hover close, search filter, drag to group / drag to reorder, ungrouped and pinned sections, empty state; feature surfaces live in the hub, not the sidebar.
- **Chrome-style native tab bar** — grouped tabs themselves are filled with the group color (selected tabs use the solid color, inactive tabs a slightly softened mix, with contrast text); the solid group pill sizes itself to the group name and toggles collapse/expand with a single click; no tinted overlay band.
- **Multi-select** — Ctrl/Cmd+click toggles a tab, Shift+click selects a range (native tab bar and sidebar); selected native tabs are highlighted and a multi-select bar offers Add to group / New group / Remove / Close / Clear.
- **Live hover previews** — toggleable preview card with a real-time thumbnail drawn directly into one 340×212 in-memory canvas from the reader/note content (refreshed about every 0.9s; leaving the tab removes the card, zeroes the canvas and invalidates any in-flight capture; no PNG / data URL / `<img>` decode round-trip), full wrapped title (no truncation), authors / year / publication, tags, group and reading status; Zotero's own title tooltip is suppressed while the card is visible; metadata cached and read-only.
- **Tools hub** — modal dialog with tabs contributed through the `hub.panels` slot (new features can add their own tab).
- **Settings pane** — all configuration and module switches live in Zotero Settings; sidebar footer has a settings shortcut.
- **Theming & performance** — Zotero theme tokens (automatic light/dark), inline SVG icons, embedded brand icon (no runtime PNG load), structure-signature diffing, instant selection updates, and tab-bar mutations refresh only the overlay geometry.
- **Reliable single-click collapse (v0.1.1)** — clicking the group pill, the sidebar group title/header, or the collapsed hint toggles collapse in one click; click handlers always read live state (no stale closures), the group pill is reused across refreshes and responds on pointer-down, and the collapsed hint has no duplicate chevron. **Key fix:** the native tab bar is a Windows window-drag region (`-moz-window-dragging: drag`); the pill overlay now explicitly sets `-moz-window-dragging: no-drag`, otherwise real mouse clicks are classified as `HTCAPTION` (window drags) and never reach the page. Empty tab-bar space remains draggable.
- **New pill placement (v0.1.2)** — collapsed group pills move to the window menu bar after Help and leave no placeholder in the tab strip. Several collapsed groups line up in group order; when they run out of room they fold into a `⋯ N` pill that opens a chooser for the hidden collapsed groups. Expanded pills return to the tab strip as compact, 22px-high Chrome-like leading labels before their group's first tab (no count shown while expanded). `tabbar.groupChip.after` now receives `placement` (`tabbar` / `menubar`), so feature contributions keep working in both locations.
- **Interaction fixes (v0.1.3)** — group context-menu items now really execute their commands (fixes the chrome-environment outside-click check treating an inside mousedown as outside and closing the menu first); the menu-bar `⋯ N` overflow pill now opens a chooser listing the hidden collapsed groups (color dot / name / count), and the chosen group expands; the floating “Show panel” pill can be dragged and remembers its position without accidentally opening the panel; previews draw directly onto one in-memory canvas and are cleared the moment the pointer leaves.
- **v0.2.0 — rename, archive, real preview, M4 foundation** — the group menu now has *Rename* (in-window prompt; sidebar double-click still works). **Archive group** saves metadata and member descriptors, closes the tabs and removes the group from active workspaces; the hub **Archive** tab restores it with the same id (reopening tabs and keeping group-notes / collection links) or deletes it permanently. Preview now wakes a Zotero-unloaded reader/note tab in the background for the hovered tab only, captures it without changing selection, and lets Zotero unload it again on leave — fixing “Preview unavailable” on older tabs. M4 adds the stable `Zotero.GroupTab.api` (scoped third-party extensions: commands / menus / slots / palette / events), a directory workspace-sync adapter with three-way merge, revisioned tombstones and actionable conflicts, and the `examples/ai-organizer` reference plugin. See [`docs/m4-public-api.md`](docs/m4-public-api.md).
- **Preview flicker fix & scope (v0.2.1)** — hover previews no longer loop. Tabs woken for preview are no longer unloaded on pointer leave (Zotero's unload rebuilds the native tab DOM under the cursor); Zotero's own LRU unload manages memory instead. A 120ms hide grace, `:hover` verification for re-render mouseouts, same-tab anchor adoption and scroll repositioning keep the card steady while a reader finishes loading. Zotero 7 is explicitly **not supported**; only 9.x / 10.x are maintained and tested.
- **v0.3.0 — solo expand, shared workspaces, archive notes, guide** — Hold Space while clicking a collapsed group pill or sidebar header to expand only that group and collapse the others. Workspaces can be exported as read-only shared packages and imported (read-only badge; update/rename blocked). Archive gains search and optional notes. A first-run welcome dialog and a Guide tab in the tools hub cover the basics, shortcuts and tool links. Repository documentation is now English-only; Chinese remains only in README.zh-CN.md and UI localization resources.
- **v0.3.1 — multi-group layout & scrolling fix** — Group chips for several expanded groups no longer jump or draw over the tab-strip scroll arrows / title bar. The leading gap stays attached to each group's real first tab while scrolling; chips are shown only when fully inside the native scroll viewport and removed when scrolled out (restored on scroll back). GitHub metadata now points to the real repository.
- **v0.3.2 — scroll arrows in a maximized window** — When all groups were expanded in a maximized window, the native tab-strip scroll arrows could stay hidden because Zotero's `.scrollable` state was calculated before Group Tab added its chip margins. Group Layer now detects that mismatch and asks Zotero's own resize handler to refresh the arrows (both when expanding and when collapsing), so scrolling to every group remains available.
- **Settings pane inlined** — the Group Tab Settings pane (markup, styles, script, nav icon) is registered as inline `data:` URLs, so it loads even if auxiliary files cannot be read from the XPI; the pane script is exception-safe.

**M4 feature set is complete for Zotero 9/10 (v0.3.0); remaining follow-ups:**
- Manual GUI verification / hardening across both supported versions (fresh install, upgrade, disable/uninstall, multi-window, themes).
- AI-assisted triage is **not built into the core**; the standalone `examples/ai-organizer` reference plugin shows the public API, offline heuristics, and optional user-configured LLM endpoint (no bundled key, no network by default).

## Roadmap at a glance

| Milestone | Goal |
| --- | --- |
| M0 | Technical spike: tab bar overlay, tab identity across restarts, private-API capability probe |
| M1 | MVP: groups, optional collapse, group lock, panel, multi-window, restart restore, logging, diagnostics |
| M2 | Workspaces, snapshots + recovery center, reading queue, batch open, duplicate cleanup, group sort, command palette, group hotkeys |
| M3 | Rules + organize wizard, focus mode, group notes, collection sync |
| UI polish | Settings pane, vertical-tab sidebar, hover preview, multi-select, tools hub, theme-aware styling (2026-12-22) |
| M4 | Public extension API, sync adapter, shared workspaces; AI triage reference extension afterward (Zotero 9/10 only) |

## Logging

- **Runtime log:** NDJSON, daily + size rotation, 7-day retention, redacted by default.
- **Audit log:** user-visible operations with operation IDs and results.
- **Development log:** an append-only DEVLOG maintained locally outside this repository, plus ADRs and `CHANGELOG.md`.

## License

[GPL-3.0](LICENSE). You may use, modify, and distribute Group Tab under the terms of the GNU General Public License v3.0.
