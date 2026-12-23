# 01 · Product Plan

> Status: Discussion draft v0.1 · 2026-12-21
> Related: [Architecture](02-architecture.md) · [Extension Model](03-extension-model.md) · [Roadmap and Decisions](04-roadmap-and-decisions.md)

## 1. Positioning

**Group Tab = a tab-grouping layer + research workspace for Zotero.**

Zotero tabs carry three kinds of content: library views (library), PDF/EPUB readers (reader), and notes (note). During research, a single project often has a dozen papers, several notes, and a few library filter views open at once. Zotero natively offers only "pinned tabs" and automatic unloading of unused tabs; it has no grouping, no workspaces, and no way to save and restore a session by project.

Group Tab fills exactly that gap:

- **Horizontally**: like Chrome Tab Groups, it lets you group, name, color, collapse, and close tabs as a group.
- **Vertically**: going beyond Chrome, groups can be saved as workspaces, classified automatically from Zotero library data, restored with session snapshots, and kept consistent across windows.
- **Extensible**: every capability is a pluggable module, so future features do not require changing the core.

## 2. Target Users and Typical Scenarios

| User | Scenario | Value provided by Group Tab |
| --- | --- | --- |
| Graduate students / researchers | Working on 2–3 projects at once, each with its own literature, notes, and PDFs | One group per project; collapse unrelated groups; save as a workspace and reopen anytime |
| Literature review writers | Need to read, compare, and take notes by theme in batches | Auto-group by collection / tag; show reading progress and note counts within groups |
| Heavy Zotero users | Dozens of tabs open at once; tabs return after a restart but are impossible to find | Groups restored with the session; quick switcher searches tabs / groups / workspaces |
| Plugin developers | Want to add rules, export formats, or panels to Group Tab | Public Feature contract, contribution points, UI slots, and event hooks |

## 3. Capability Comparison with Chrome Tab Groups

| Capability | Chrome Tab Groups | Group Tab (planned) | Milestone |
| --- | --- | --- | --- |
| Tab grouping, naming, colors | Yes | Yes, plus icons / custom colors / theme-adaptive colors | M1 |
| Collapse / expand | Yes | **Optional feature module `group-collapse`**: can be toggled; four modes — `native` visual collapse, `panel` panel-only collapse, `auto` automatic fallback, and `off` disabled; **defaults to `auto`** | M1 |
| Drag into a group / reorder within a group | Yes | Yes; the plugin layer handles dragging and syncs it to the native tab order | M1 |
| Close group / close others | Yes | Yes, with undo and optional snapshot first | M1 |
| Lock group | No | Once locked, the group cannot be closed as a whole, tabs cannot be dragged out, and the group cannot be deleted; unlock to modify | M1 |
| Pinned tabs | Independent of groups | Pinned tabs do not participate in grouping and keep native behavior; an optional "pinned group" may come later | M1 |
| Save / restore groups | Yes (Saved tab groups) | Yes, upgraded to "workspaces": save reading positions, notes, and library views; update, rename, and export | M2 |
| Cross-device sync | Yes (Chrome Sync) | **v1 is local only + import/export** (confirmed); sync as a replaceable Store adapter is deferred to M4 | M4 |
| Auto-grouping | No | Rule engine: auto-assign or suggest groups by collection, tag, item type, author, year, title regex, or tab type | M3 |
| Nested groups | No | Two or more levels of tree grouping ("project → sub-project"), with parent groups aggregating child tabs | M2 |
| Session snapshots / crash recovery | Limited | Auto + manual + pre-restore + pre-migration snapshots, with a recycle bin | M2 |
| Recovery center | Limited (recently closed) | One place to view recently closed groups, tabs, and workspaces; searchable and selectively restorable | M2 |
| Reading queue and status | No | Mark items "To Read / Reading / Read"; groups show progress; one-click jump to the next item | M2 |
| Batch-open literature | No | Batch-open PDFs from a collection or selected items as tabs and auto-group them; confirm first above 20, cancellable | M2 |
| Duplicate tab cleanup | No | Detect tabs opened multiple times for the same item; suggest keeping one or moving them into the same group | M2 |
| Auto-sort within a group | No (manual drag only) | One-time sort of group tabs by title / year / date added / reading status | M2 |
| Quick switcher / command palette | No (address bar autocomplete) | `Ctrl/Cmd+K` to search tabs, groups, and workspaces and run commands | M2 |
| Group-number hotkeys | No | `Alt+1..9` jumps to the corresponding group; `Ctrl+Shift+←/→` switches groups | M2 |
| Batch suspend / free memory | Yes (tab discarding) | Call Zotero's native unload capability; when unavailable, fall back to "close but keep the workspace reference" | M2 |
| Per-project reading progress | No | Group panel shows item count, read/unread, note count, and recent activity (part of `reading-queue`) | M2 |
| Project switching / focus mode | No | Switch to another workspace in one click; focus mode shows only the current group | M3 |
| Group project notes | No | Bind a Zotero note to a group as its project home page; show it in the sidebar when opening the workspace | M3 |
| One-click organize wizard | No | Scan ungrouped tabs, get rule-based suggestions, preview, and apply in one click | M3 |
| Bidirectional collection sync | No | Bind a group to a Zotero collection; opening collection items auto-groups them; creating a collection from a group requires confirmation | M3 |
| AI-assisted organization | No | No built-in models or keys; a third-party reference extension for the M4 public API | After M4 |
| Third-party extensions | Browser extension API | `Zotero.GroupTab` public API + Feature modules + contribution points + slots | M4 (internals follow this structure from M1) |

## 4. Core Concepts

| Concept | Definition | Lifecycle |
| --- | --- | --- |
| **Tab (tab reference)** | A reference to a native Zotero tab: `tabId` + window + descriptor snapshot (type, `itemID`, title, icon) | Created / closed with the native tab; the plugin does not own tab content |
| **Group** | Name, color, icon, order, collapsed state, optional parent group; members are linked via bindings | Created / deleted by the user; restorable |
| **Binding** | "A tab in a window belongs to a group and is at position N within it" | Updated when a tab joins / leaves a group or closes |
| **Workspace** | A saved group template / snapshot: records tab descriptors and the state needed to restore them, without depending on live `tabId`s | Saved by the user; can be reopened, updated, and exported |
| **Rule** | Condition expression + action (auto-group / suggest only), with priority and enable/disable | Configured by the user in the rules panel |
| **Snapshot** | A read-only copy of all groups + bindings + window layout at a point in time | Auto-triggered, manually created, or evicted by policy |
| **AuditEntry** | Append-only log of user-visible operations: who did what to which object and when | Produced with each operation, exportable; not the undo stack |
| **ReadingState** | Per-Zotero-item "To Read / Reading / Read" status, shared across tabs and workspaces | Changed manually by the user or advanced automatically by the reading queue; stored in `ext['reading-queue']` |
| **GroupNote** | The `itemID` of one Zotero note bound to a group as its project home page | Saved with the group; deleting the group only removes the binding, not the note |

## 5. Feature Map and Priorities

### P0 · MVP (M1, required)

- Group CRUD: create, rename, recolor, set icon, delete, reorder.
- Tab join / leave group: tab context menu, dragging in the group panel, dragging in the tab bar.
- Chrome-style group overlay: colored group strip + group tab chip (name, collapse arrow, member count).
- Optional collapse module `group-collapse`: toggleable in settings, with four modes — "native visual collapse / panel-only collapse / automatic fallback / off"; defaults to automatic fallback; not hard-coded into the core.
- Group lock `group-lock`: once locked, blocks closing the whole group, dragging tabs out, and deleting the group; unlock to modify.
- Close group; close other groups; undo close.
- Multiple windows: independent bindings per window; when a tab moves between windows, correct or unbind it automatically and notify.
- Persistence: restore group membership after restart from the Zotero session; fall back to backup on corrupt state.
- Group panel: lists all groups and ungrouped tabs in the current window; supports search.
- Runtime log + audit log + diagnostics export; Chinese and English UI.
- Internally implemented via the Feature contract: M1 consists of four Features — `groups-core`, `group-collapse`, `group-lock`, and `diagnostics`; the core contains no `if (featureX)`.

### P1 · Refinement I (M2)

- Workspaces `workspaces`: save from a group, reopen, update, delete, import / export JSON; nested groups and parent-group aggregate view.
- Session snapshots `snapshots` + recovery center `recovery-center`: auto / manual / pre-restore / pre-migration snapshots; view recently closed groups, tabs, and workspaces in one place; searchable and selectively restorable.
- Reading queue and status `reading-queue`: items "To Read / Reading / Read", group progress and statistics, one-click jump to the next item; status stored per item and shared across tabs and workspaces.
- Batch-open literature `batch-open`: batch-open PDFs from a collection or selected items as tabs and auto-group them; confirm first above 20, show progress, cancellable.
- Duplicate tab cleanup `duplicate-tabs`: detect tabs opened multiple times for the same item; suggest keeping one or moving them into the same group.
- Auto-sort within a group `group-sort`: one-time sort of group tabs by title / year / date added / reading status, without changing manual drag mode.
- Quick switcher / command palette `quick-switcher` (`Ctrl/Cmd+K`) + group hotkeys `group-hotkeys` (`Alt+1..9`, `Ctrl+Shift+←/→`).
- Batch actions: suspend whole group (calls native unload), close other groups, open as library view.
- More entry points: native tab context menu (`main/tab` in `Zotero.MenuManager`), group panel context menu, hotkeys.
- Settings panel: log level, snapshot retention count, collapse module toggle and mode, reading queue toggle, appearance.

### P2 · Smart Workflows (M3)

- Rule engine `rules`: condition groups (all / any / not) + priority + dry-run preview + suggest-only mode.
- One-click organize wizard `organize-wizard`: scan ungrouped tabs, get rule-based suggestions, preview, and apply in one click (the prominent entry point to the rule engine).
- Built-in condition providers: collection, tag, item type, author, year, journal, title regex, tab type (reader / note / library), has annotations, reading status.
- Project switching / focus mode `focus-mode`: switch to another workspace in one click, choosing to close or suspend current tabs; focus mode shows only the current group.
- Group project notes `group-notes`: bind a Zotero note to a group as its project home page; show it in the sidebar when opening the workspace; deleting the group only removes the binding.
- Bidirectional collection sync `collection-sync`: bind a group to a Zotero collection; opening collection items auto-groups them; creating a collection from a group requires user confirmation and can roll back on failure.

### P3 · Ecosystem and Sync (M4)

- Public extension API `Zotero.GroupTab`, allowing other plugins to register Features / commands / panels.
- Replaceable Store adapter and sync approach (candidates: WebDAV files, user-chosen directory, Zotero hidden objects), including conflict resolution and version vectors; v1 is confirmed to have no sync, only the interface.
- Shared workspaces (export as a read-only package / link).
- Theme packs, more import formats (Markdown outlines, BibTeX reading lists).
- ~~Zotero 7 compatibility layer~~ — on 2026-12-22 the user decided to drop Zotero 7 support (ADR-013); only 9.x / 10.x are supported.
- **AI-assisted organization reference extension** (after M4, third-party example): connects to LLMs through the public API for naming / classification suggestions; no built-in keys, not shipped with the core, no network access by default.

### Explicitly Out of Scope (at least for v1)

- Do not modify the `zotero.sqlite` schema and do not write to Zotero core tables.
- Do not copy or take over content rendering for PDFs / notes.
- Do not rewrite the entire native tab bar (preserve native dragging, pinning, audio status, accessibility, etc.).
- No account system, no cloud service, no telemetry.
- No built-in AI model calls or keys; AI-assisted organization is only a third-party reference extension after M4.
- Not included in this discussion and not in v1: status bar mini HUD, reading weekly report / checklist export, group templates (to be considered separately later if needed).
- Out of support: Zotero 7 and earlier; only 9.x / 10.x are supported (ADR-013).

## 6. Key Interaction Flows

### 6.1 Add a Tab to a Group

1. User right-clicks a native tab → "Group Tab" submenu → choose an existing group / "New group…".
2. Or drag a tab onto a group in the group panel; or drag it onto the group overlay strip in the tab bar.
3. `TabBindingService.bind()` validates: pinned tabs cannot join groups; a tab belongs to only one group at a time (v1 constraint; the data model allows extension).
4. When needed, call `Zotero_Tabs.move()` so tabs in the same group sit contiguously in the native tab bar.
5. Write state (debounced), emit the `tab:bound` event, write the audit log, and refresh the overlay and panel.

### 6.2 Collapse a Group (optional feature module `group-collapse`)

Collapse is not hard-coded into the core; it is a separate Feature. It can be turned off entirely in settings, or you can choose the collapse mode.

| Mode | Behavior | When to use |
| --- | --- | --- |
| `native` visual collapse | Member tabs are hidden in the native tab bar, leaving only the group chip; closest to Chrome | When the adapter confirms the current Zotero version can safely hide tabs |
| `panel` panel-only collapse | Group panel and chip show the collapsed state; all native tabs remain visible | Most stable; works on any version |
| `auto` automatic fallback | Try native visual collapse first; if the current version cannot safely hide tabs (DOM structure changes / React re-render overrides / active tab cannot switch), fall back to panel-only collapse automatically, notify once, and log a warning | When you want both experience and stability |
| `off` disable collapse | Do not register the collapse button or related styles; groups always stay expanded | Users who do not need collapse |

Flow (`native` / `auto`):

1. Click the collapse arrow on the group chip.
2. If the active tab belongs to the group, first select an adjacent uncollapsed tab (prefer a tab in the same window that is not in the group).
3. The adapter tries to hide the group's native tabs via a plugin-owned stylesheet; the overlay shrinks to a chip.
4. If hiding fails: `auto` mode falls back to panel-only collapse and notifies; `native` mode stays expanded and notifies; `panel` mode skips steps 2–3 entirely.
5. Click the chip to expand; the collapsed state is written to the group.

The default mode is `auto` (automatic fallback): try native visual collapse first; when tabs cannot be safely hidden, switch to panel-only collapse automatically and notify once. Users can change it to `native` / `panel` / `off` in settings, or turn off the module entirely.

### 6.3 Save and Reopen a Workspace

1. Group menu / panel → "Save as workspace": walk the tabs bound to the group and produce `WorkspaceTab[]`:
   - reader: `itemID` + reader position state (best-effort; if unreadable, store only `itemID`);
   - note: note `itemID`;
   - library: library view state (collection, search, focused item).
2. On reopen, create tabs one by one: `Zotero.Reader.open()` / `Zotero.Notes.open()` / new library tab; skip missing items and show a summary notice.
3. Before reopening, automatically create a `pre-restore` snapshot; after reopening, bind the new tabs to a new group (or the user chooses "Merge into existing group").
4. Write the audit log; the panel shows "Restored N, skipped M (item deleted / unsupported)".

### 6.4 Startup Recovery

1. On plugin startup, read the state file first (fall back to backup on failure), then wait for the Zotero session to restore tabs.
2. Prefer reading the ownership hint written by the plugin from the native tab's `tab.data.groupTab` (the Zotero session saves tab `data`).
3. If unreadable, match the descriptor snapshot saved in the binding against current-window tabs: `type + itemID + occurrence index`; for library tabs, fall back to window and order.
4. Matched bindings are restored; bindings whose tabs no longer exist are marked `orphaned`, do not block startup, and are visible in the diagnostics panel.
5. After everything finishes, emit `app:ready`; each Feature then mounts its own UI.

## 7. Success Criteria (MVP Acceptance)

- On Zotero 10.0.11 and 9.x, create 3 groups with 10 mixed-type tabs; after restarting Zotero, all memberships are restored correctly.
- Grouping, closing a whole group, and undoing close are smooth with 200 tabs in the library (single interaction blocks the main thread < 50ms; overlay positioning uses rAF coalescing).
- Core functionality works with `group-collapse` both on and off; switching modes takes effect without a restart.
- After disabling / enabling / uninstalling the plugin, the Zotero UI has no leftover DOM, no errors, and no state file corruption.
- If a state file write is interrupted or its content is corrupted, it can be recovered from `.bak`; a failed migration enters safe mode instead of clearing data.
- Every group operation can be found in `grouptab-*.log` and the audit log; the diagnostics bundle can be exported in one click.
- Adding one read-only feature (e.g., "group statistics") only requires adding a Feature directory and registering it, without touching core files — use this criterion to validate the extension model in reverse.

## 8. Confirmed Decisions and Open Items

Confirmed (2026-12-21):

1. **Target versions**: support only Zotero 9 and 10; Zotero 7 is no longer supported (ADR-013, 2026-12-22).
2. **Collapse**: an optional feature module `group-collapse`, toggleable with selectable modes; **defaults to `auto` automatic fallback**.
3. **Sync**: v1 is local storage + import/export only; cross-device sync is deferred.
4. **Release**: use it ourselves first and publish to GitHub; list on the plugin marketplace once stable.
5. **GitHub README**: English first (`README.md`), with links to the Chinese docs (`README.zh-CN.md` and `docs/`).
6. **Open-source license**: GPL-3.0.
7. **Feature extensions (confirmed in discussion on 2026-12-21)**:
   - M1: group lock `group-lock`.
   - M2: reading queue and status `reading-queue`, batch-open literature `batch-open`, duplicate tab cleanup `duplicate-tabs`, auto-sort within a group `group-sort`, recovery center `recovery-center`, group hotkeys `group-hotkeys`.
   - M3: one-click organize wizard `organize-wizard`, project switching / focus mode `focus-mode`, group project notes `group-notes`, bidirectional collection sync `collection-sync`.
   - After M4: AI-assisted organization as a third-party reference extension (no built-in keys or model calls).
   - Not included: status bar mini HUD, reading weekly report export, group templates.
8. **Group panel docking (confirmed 2026-12-21)**: configurable to left / right / bottom; **defaults to right**.

Open items:

- Whether to create Zotero collections in reverse from a workspace (recommended for M3; confirm via a dialog before starting M3).
