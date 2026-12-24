# Changelog

This project adheres to [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) and Semantic Versioning.

## [0.4.0] - 2026-12-25

### Added

- **Held large tab preview**: while the normal hover preview is showing, hold the large-preview shortcut — **Tab** by default — to open a large, centred, high-resolution snapshot of the tab's live content (the PDF reader's current page / note view). Release the key to return immediately to the small preview. The large snapshot is captured on demand with `drawSnapshot` at up to 1400 px wide (capped at ~4 MP) and the large canvas bitmap is zeroed and removed as soon as the key is released or the hover ends, so no large bitmap is retained. See the [large-preview screenshot](README.md#hold-tab-for-a-large-live-preview).
- **Configurable shortcut**: `Zotero Settings → Group Tab → General → Large preview shortcut` (state `core.ui.previewLargeKey`, default `Tab`). Chords are supported with `+`, e.g. `Tab+A`: all keys must be held at once to open the large preview; releasing any of them closes it. New `ui.setPreviewLargeKey` command; settings normalizer/parser in `src/core/preview-shortcut.ts`.
- **Works while a PDF/note frame has keyboard focus**: key listeners are attached to both the Zotero window and every accessible tab content window while a preview is visible, because key events inside a focused reader/note iframe do not bubble to the chrome window. Frame listeners are refreshed while the large preview is held.

### Fixed

- **Blank small thumbnails**: a `drawSnapshot` result that is blank white/transparent is no longer accepted and drawn. The capture now activates the frame's `docShellIsActive`, samples the snapshot for visible content, retries briefly (2×150 ms per tick), and keeps retrying each 900 ms tick while showing “Loading preview…”; after repeated blank results it falls back to the placeholder instead of a blank canvas. This covers loaded background tabs, freshly woken `reader-unloaded` tabs, and reader paints that arrive late.
- Space remains reserved for the PDF reader; the new shortcut defaults to Tab and never handles Space.

### Tests

- 70 unit tests passing (13 files); 41-step smoke tests pass on Zotero 10.0.11 and 9.0.3 (9.0.3 had one transient LRU timing failure on the first run and passed on retry).
- New smoke assertions: small preview canvases (loaded note, reader, background reader, unloaded reader) must contain non-white pixels (`canvasHasInk`); reader step holds **Tab inside the reader frame document** → large canvas appears, contains ink and is >1.5× the small canvas width; the small card remains; releasing Tab removes the overlay and zeroes the large canvas bitmap. It then sets `Tab+A`, verifies a partial Tab chord does not open the large preview, opens it with Tab+A, releases one key to close, verifies the bitmap is zeroed, and restores `Tab`.
- Settings model smoke now checks the `previewLargeKey` field (default `Tab`).
- Version bumped to `0.4.0`.

## [0.3.3] - 2026-12-23

### Changed

- **Solo expand is now **Alt + click** (was Space + click).** Holding Alt by itself does nothing; only clicking a collapsed group chip, a sidebar group header/name/hint, or an entry in the `⋯ N` overflow chooser performs the solo expand. The modifier is read from the click/pointer event's `altKey`, so the old window-level Space tracker (and its conflict with Space in the PDF reader) is gone.
- **Space no longer activates a focused group chip.** Keyboard activation of group chips / the overflow chip is **Enter only**; holding Space no longer repeatedly toggles/refreshes a focused chip and Space keeps its normal PDF-reader/page-scrolling behavior.

### Added

- **Right-click and Alt + click for the `⋯ N` overflow chooser**: entries now open the same group actions menu (rename, archive, collapse, …) on right-click, and **Alt + click** solo-expands the chosen group (normal click still expands it).
- Runtime menu items (`MenuActionItem`) now receive the click event in `onSelect(event?)` and support an optional `onContextMenu(event)` callback; the overflow chooser uses both. Sidebar chevron / group name / header / collapsed hint pass `event.altKey` into collapse handling.

### Removed

- `src/ui/space-key-state.ts` (`observeSpaceKey`) — replaced by event-level Alt detection, so no global key listener is needed.

### Tests

- 70 unit tests passing (13 files); 41-step smoke tests pass on Zotero 10.0.11 and 9.0.3. The solo step is now `collapse.solo_alt_click`: it asserts a Space keydown on a focused collapsed chip does **not** toggle either group, then an Alt+click expands only the target group.
- Version bumped to `0.3.3`.

## [0.3.2] - 2026-12-23

### Fixed

- **Native tab-strip scroll arrows disappeared in a maximized window when every group was expanded.** Zotero shows its scroll arrows from `.tab-bar-inner-container.scrollable`, which it recalculates only on React tab updates and throttled window `resize` events. Group Tab adds leading margins for group chips after Zotero's initial check, so when the tabs fit before those margins (typical at maximum window width) the strip became scrollable without Zotero knowing — both arrows stayed hidden until the user resized the window.
  - `GroupLayer` now compares the real `scrollWidth !== clientWidth` with Zotero's `.scrollable` class. On mismatch it dispatches a synthetic window `resize` so Zotero's own (throttled) handler updates the arrows and overflow state, with a 500ms bounded re-check (max 3 attempts). This works in both directions: expanding all groups shows the arrows; collapsing groups hides them again when everything fits. The sync is cleared on dispose.

### Tests

- 70 unit tests passing (13 files); 41-step smoke tests pass on Zotero 10.0.11 and 9.0.3.
- Reproduced in an isolated copy of the user's real profile/data at 100% UI scale (1920 CSS-px maximized window, sidebar closed, 9 groups, 8 expanded, 15 tabs): pre-fix all groups expanded → scroll arrows absent; after 0.3.2 → arrows present; collapsing all hides them; expanding all shows them again; Scroll forwards reaches later groups. Screenshots: `.cache/arrow-bug-prefix-repro.png`, `.cache/arrow-bug-fix-after-expand.png`, `.cache/arrow-bug-fix-scrolled.png`.
- Version bumped to `0.3.2`.

## [0.3.1] - 2026-12-23

### Fixed

- **Multiple expanded groups overlapped the scroll arrows / other title-bar controls, and scrolling forward could not show all groups.** The old layout picked the "first visible member" of each group on every update and measured visibility against the whole `#tab-bar-container` (which includes the scroll arrows and title-bar space). When scrolling the native `.tabs` strip, the leading reservation moved between tabs, tabs jumped, and a group chip could be placed from a clipped tab rect far outside the strip — on top of the title bar and scroll buttons.
  - Layout now measures the native scrolled viewport (`.tabs-wrapper > .tabs`) and keeps the leading margin permanently on each expanded group's leading tab, even while that tab is scrolled out, so scrolling never reattaches the reservation to another tab.
  - A tab-bar chip is only drawn when its full width fits inside the visible strip (with the strip's 1px padding tolerance). Chips scrolled out are disposed; scrolling back recreates them at the correct position. Scroll arrows / title-bar controls are never covered.
- Updated the GitHub metadata to the real repository: `https://github.com/Michael-Jinrong-Luo/ZoteroGroupTab` (manifest homepage / update URL, package repository / homepage / bugs).

### Tests

- 70 unit tests passing (13 files).
- Verified in an isolated copy of the user's real profile/data (9 expanded groups, 15 tabs, 1463 CSS-px window): initial layout, repeated *Scroll forwards* reaching the end (scrollLeft 988, chips for Groups 4–9 inside the strip) and scrolling back to 0 (Group 1 & Group 3 chips restored). No chip intersects the scroll arrows or title bar. The scroll-clamp cause was also fixed: the layout no longer clears tab-reservation styles while measuring, because that temporarily shrank `scrollWidth` and clamped `scrollLeft` to the unreserved maximum. 41-step smoke tests on Zotero 10.0.11 and 9.0.3 also pass.
- Version bumped to `0.3.1`.

## [0.3.0] - 2026-12-23

### Added

- **Space + click solo expand**: Hold Space while clicking a collapsed group pill (native tab bar / menu bar) or sidebar group header to expand only that group and collapse every other expanded group. Added the `group.expandSolo` command, a context-menu entry *Expand only this group*, and a shared `observeSpaceKey` tracker (ignores Space typed in inputs/textareas/contenteditable).
- **Read-only shared workspaces**: `workspace.exportShared` writes a `kind: "grouptab-shared-workspace"` package (`formatVersion: 1`, `readOnly: true`); `workspace.importShared` imports it as a read-only workspace (the generic Import button also recognises shared packages). The workspaces hub panel has *Export shared* / *Import shared* buttons and a *Read-only* badge; update-from-window and rename are rejected for read-only workspaces (open / export / local delete remain available). New events: `workspace:shared_exported`, `workspace:shared_imported`.
- **Archive enhancements**: optional archive notes (`group.archiveNote`, `group:archiveNoteUpdated`), archive search across group name / member titles / notes, note display and add/edit button in the Archive hub panel, and the palette command `groupArchive.open`.
- **Guide & onboarding**: new `help-onboarding` feature with a first-run welcome dialog (shown once per profile, skipped during the smoke self-test), a **Guide** tab in the tools hub (basics, shortcuts, tools links, show-welcome-again), and the `help.openGuide` / `help.showWelcome` commands.

### Changed

- **Repository documentation is English-only**: translated `docs/01-product-plan.md`, `docs/02-architecture.md`, `docs/03-extension-model.md`, `docs/04-roadmap-and-decisions.md` and this changelog to English; `README.md` is English. Chinese is kept only in `README.zh-CN.md` and the product's `zh-CN` localization resources (`addon/locale/zh-CN`, `src/locale/messages.ts`).
- `.gitignore` now excludes local worktrees (`copilot-worktrees/`, `ZoteroGroupTab/`). Version bumped to `0.3.0`.

### Tests

- **70** unit tests passing (13 files): new solo-expand test, read-only shared workspace export/import test (including blocked update/rename and generic import), archive-note assertion.
- Zotero 10.0.11 and 9.0.3: **41-step** smoke (adds `collapse.solo_space_click`; hub now includes Archive, Workspace sync and Guide tabs).

## [0.2.1] - 2026-12-22

### Fixed

- **Hover preview flicker loop**: In v0.2.0, moving the mouse away immediately unloaded tabs that had been woken up for previews. Zotero's `unload` removes and rebuilds the native tab DOM, so if the pointer was still in the same position it triggered hover again, creating a "load → unload → reload" loop. Preview-woken tabs now **stay loaded** after the pointer moves away (managed by Zotero's own LRU unloading), and the tab DOM is no longer rebuilt.
- **Smoother interactions**: Hide 120ms after `mouseout` (`HIDE_GRACE_MS`). If Zotero re-renders the tab: the new node with the same tab id is adopted and the card repositioned without rebuilding the preview; a `mouseout` with an empty `relatedTarget` uses `anchor.matches(":hover")` to confirm whether the pointer is still over the tab (Zotero fires this kind of mouseout when loading the reader), avoiding false hides; mouseouts from re-rendered child nodes are ignored; when the anchor is detached, briefly wait for a new node (up to 1.2s). Window `mouseleave` hides immediately.
- **Scrolling no longer hides the preview incorrectly**: Scroll events only reposition the card; it hides only when the hovered tab/sidebar row scrolls out of the viewport. Unrelated content scrolling triggered by loading the reader no longer makes the preview flicker.
- Removed the now-unused `TabPort.releaseTabPreview` and the adapter's `previewLoaded` tracking to eliminate dead code.

### Changed

- **Zotero 7 is explicitly no longer supported**: Only Zotero 9.x / 10.x are supported and verified (`strict_min_version: "9.0"`, `strict_max_version: "10.0.*"` unchanged). Removed Zotero 7 compatibility promises from the README / roadmap / product plan / architecture / M4 docs and added ADR-013 to supersede the Zotero 7 portion of ADR-001; no legacy menu injection / legacy FTL / 7.x smoke tests. Capability detection is retained for 9/10 minor-version differences and optional feature degradation.
- Version bumped to `0.2.1`.

### Tests

- **68** unit tests passing (13 files).
- Preview-unloaded-tab smoke test updated: force `Zotero_Tabs.unload(readerTabId)` → hover wakes it in the background and captures a screenshot without switching the selected tab → simulate a `mouseout` (no relatedTarget) from tab DOM re-render during load and assert zero card removals within 450ms (MutationObserver) → moving away normally hides the card while the tab stays `reader` (no longer `-unloaded`). Results of the 40-step smoke tests on both versions are in DEVLOG.

## [0.2.0] - 2026-12-22

### Added

- **Group rename entry point**: Added "Rename" to the group context menu, opening an in-window text input (prefilled with the current name, Enter saves / Esc cancels). Sidebar double-click rename remains available; the `group.rename` command is unchanged, and `group.renamePrompt` is added.
- **Group archiving (`group-archive` feature)**: Context menu "Archive group" saves group metadata and member descriptions, closes member tabs and removes the group from the active workspace; a new **Archive** page in the Hub lets users restore (recreate with the original group id, reopen members in the background and rebind them; associated project notes / collection data are retained automatically) or permanently delete (with confirmation, cleaning up associated data). Locked groups cannot be archived. Added the `groupArchive` service and `group:beforeArchive` / `group:archived` / `group:unarchived` / `group:archiveDeleted` events; `CreateGroupInput` supports `id` / `createdAt` for restoration.
- **M4 stable extension API (apiVersion 1)**: `Zotero.GroupTab.api.createExtension({id,name,version})` returns a scoped extension handle that can register commands, menus, slots, command palette providers, settings sections, events / interceptors, and provides `execute` / `toast` / `getWindowIds` / `getSnapshot`; `ext.dispose()` removes only this extension's contributions. Full docs: [`docs/m4-public-api.md`](docs/m4-public-api.md).
- **M4 workspace directory sync (`workspace-sync` feature)**: `sync.configure` selects a directory; `sync.now` performs a three-way merge of saved workspaces (based on `base` content fingerprints): local-only changes are pushed, remote-only changes pulled, and differing changes on both sides are kept as conflicts; deletions propagate via revisioned tombstones; `sync.resolveConflict` supports `local` / `remote` / `both` (both saves the remote version as a conflict copy and syncs it). A new **Workspace Sync** page in the Hub shows the directory, last sync, statistics and actionable conflict buttons. The shared file is `workspace-sync.json` in the directory (`formatVersion: 1`). Added the `workspaceSync` service, `workspace-sync:completed` / `workspace-sync:resolved` events, and `workspace.putSynced` / `workspace.removeSynced` adapter windows.
- **M4 third-party reference extension**: `examples/ai-organizer/` is a standalone example plugin (not bundled into the core XPI) that registers commands and `hub.panels` slots only through `Zotero.GroupTab.api`: offline heuristic name suggestions by default; LLM requests are made only after the user configures an OpenAI-compatible endpoint / key (no built-in key, no network access by default). See its README.

### Fixed

- **Preview always showed "Preview unavailable"**: Root cause: Zotero 10 unloads reader / note tabs that have been idle for a while (`reader-unloaded` / `note-unloaded`); these `tab-content` elements have no iframe, and the old preview only looked for loaded frames. Now, for hovered unloaded tabs, the extension calls `Zotero_Tabs`' own load hook to wake them in the background (without switching the current tab), waits for the frame and captures it, then lets Zotero unload the tab when the pointer leaves (only if the user has not selected that tab). Added `TabPort.prepareTabPreview` / `releaseTabPreview` and `grouptab-preview-loading` strings. The fix applies to background tabs, selected tabs and unloaded tabs.

### Changed

- Added Archive and Sync panels to the Hub; updated README / extension model / M4 API docs; `strict_min_version` remains `9.0` (the Zotero 7 runtime compatibility layer and read-only shared export are deferred to the next batch; see docs).
- Version bumped to `0.2.0`.

### Tests

- **68** unit tests (13 files) passing: added group archiving (archive → restore → permanent delete, lock blocks archive), public API (scoped registration / execution / events / dispose / duplicate ids), and workspace sync (push → pull → deletion tombstone → conflict → both resolution).
- Zotero 10.0.11 / 9.0.3 real-machine 40-step smoke tests (including new `ui.group_rename_prompt`, `m4.public_api`, `m4.workspace_sync`; preview steps force-unload the reader tab and verify background wake-up, no switch of the selected tab, and unloading again after the pointer leaves).

## [0.1.3] - 2026-12-22

### Fixed

- **All items in the group context menu did nothing when clicked**: `ContextMenuController`'s outside-click detection used `event.target instanceof Object`; in chrome / Xray environments this check fails, so the menu closed as an "outside click" on its own `mousedown` and the later `click` command handler never received the event (no command records in the log). Now uses the cross-compartment-safe `composedPath()` / `contains()` check. Also added `-moz-window-dragging: no-drag` to the menu container so it stays clickable when its top overlaps the tab bar / menu bar drag area.
- **`⋯ N` overflow pill selection behavior**: Clicking no longer expands the "next" group directly; it opens a selection menu listing all collapsed groups that were tucked away (color dot + name + count), and clicking an item expands that group. Added `ContextMenuController.openActions()` as the open window for runtime menus; the `grouptab-more-collapsed` text is now "Click to choose".
- **"Show panel" floating pill got in the way**: It can now be dragged (a 4px threshold distinguishes dragging from clicking), and its position is clamped within the window; after dragging, the coordinates are written to `core.ui.launcherPosition` via `ui.setLauncherPosition` and persisted (automatically clamped when the window is resized). Dragging does not accidentally open the panel; a normal click still opens it; the drag state is released immediately after dragging stops.

### Changed

- **Hover previews are lighter and clear on leave**: A single fixed 340×212 in-memory `<canvas>` draws the cover-cropped `drawSnapshot` result directly (top-aligned, matching the old `<img>` composition), removing the 900 ms canvas→PNG→data URL→`<img>` decode chain. Only one preview card exists at a time for the hovered tab; moving away / scrolling / pressing the mouse immediately removes the card, sets the canvas to 0×0 to release the bitmap, stops the refresh timer, and invalidates any in-flight awaited `drawSnapshot` (when it returns it is immediately discarded with `close()`). Capture is skipped when the window / document is hidden; no preview frames are cached, only item metadata is cached.
- Added `launcherPosition` to the host / `UiState` (`{left, top} | null`; missing or invalid values normalize to `null`); `normalizeState` validates it.
- Version bumped to `0.1.3`.

### Tests

- 61 unit tests passing: added `normalizeState` cases for valid / invalid `launcherPosition` values.
- Added smoke test `ui.group_menu_click`: dispatches the menu item's `mousedown → mouseup → click`, asserts the menu is still open after mousedown, verifies `group.lock` actually runs and the menu closes, then unlocks; added `ui.launcher_drag`: dispatches pointerdown/move/up, asserts position persistence and clamping within the window, that the click after dragging does not open the panel, and that a later normal click still opens it.
- Preview smoke tests now assert the canvas size is 340×212, only one card exists at a time, and the canvas is 0×0 after the mouse leaves (bitmap released).
- **37-step** real-machine smoke tests passed on Zotero 10.0.11 / 9.0.3; on 10.0.11, `ui.preview` failed once due to interference from external input and passed on rerun (9.0.3 passed on the first try).
- Real-window verification with an isolated user-data copy: right-click the `Group 1` pill → click `Lock group`, the log shows `group.lock` and the group becomes locked; `⋯ 2` opens the selection menu, and clicking the second item `Group 9` expands only that group; after dragging the floating button, its coordinates are written to state.

## [0.1.2] - 2026-12-22

### Changed

- **Collapsed pills moved to the menu bar**: Groups collapsed with the native mode hide all member tabs and no longer occupy a 132px placeholder in the tab bar; the collapsed pill is shown in the window menu bar to the right of Help. Multiple collapsed groups are arranged in group order; when they do not fit, they collapse into a `⋯ N` pill, and clicking expands the next collapsed group one at a time.
- **Expanded pill is placed first and is more compact**: The pill is now positioned before the group's first tab (Chrome tab group style), with space reserved via `margin-left`; height reduced from 24px to 22px, width adapts to the name with a maximum of 136px; the count is hidden when expanded and shown when collapsed.
- **Open windows**: The `tabbar.groupChip.after` slot context adds `placement: "tabbar" | "menubar"`, continuing to host contributions such as the `group-lock` lock icon; context menus, commands and `contextMenu.group` remain available in both positions. Added `grouptab-more-collapsed` strings in English and Chinese.
- Position calculation split into color styling and reserved-space styling to avoid the element's own margin affecting measurement; the host adds a ResizeObserver for `#toolbar-menubar` and re-lays out when the menu bar width / visibility changes.
- Version bumped to `0.1.2`.

### Tests

- Unit tests updated for collapse semantics: after collapsing, all members are hidden (`t1`, `t2`) and no placeholder is produced; `collapse.mouse_sequence` confirms that after disabling the drag region, the collapsed pill in the menu bar can still be expanded by a full Gecko mouse sequence.
- Smoke tests add assertions: after collapsing, all members are `display:none`, no `132px` placeholder, the pill is inline in `#toolbar-menubar` to the right of Help; after expanding, the pill returns to the tab bar, 6px before the group's first tab, width ≤136px and the count is hidden.
- Isolated user-data copy verification: with Group 1 / Group 2 both collapsed they appear side by side after Help; after expanding one group, the other pills stay in the menu bar and the expanded group returns to the tab bar in "pill → tabs" order; with 8 long-named collapsed groups, 3 pills + `⋯ 5` are shown, and clicking expands them one by one. Windows `WM_NCHITTEST`: menu-bar pill returns `HTCLIENT (1)`, blank menu bar still returns `HTCAPTION (2)`.
- Zotero 10.0.11 / 9.0.3 35-step smoke tests all passed; `npm run check` 60 unit tests passed.

## [0.1.1] - 2026-12-22

### Fixed

- **Root cause of group pills not responding to real mouse clicks / seeming to need a double click**: The native tab bar `#tab-bar-container` is a window drag region (`-moz-window-dragging: drag`). The group pill overlay is not inside that container's subtree and previously did not declare `no-drag`, so on Windows the real mouse hit test classified pill pixels as `HTCAPTION` (title-bar drag region); clicks were swallowed as window drags and never reached the page's pointerdown/click. Synthetic events such as `element.click()` / `sendMouseEvent` bypass OS hit testing, so earlier smoke tests kept passing. Now `.gt-chip` and its children explicitly set `-moz-window-dragging: no-drag`, so real clicks reach the page; the blank tab bar can still drag the window.
- Also corrected the pill's `aria-expanded` semantics (`true` when expanded, `false` when collapsed).

### Tests

- Added smoke test `collapse.mouse_sequence`: dispatches a full pointerdown / mousedown / pointerup / mouseup / click sequence via `nsIDOMWindowUtils.sendMouseEvent`, and asserts the computed `-moz-window-dragging` of the pill is `no-drag`; single clicks on the pill / sidebar header / collapse hint all collapse and expand; added a unit test locking in this CSS regression. Real-machine smoke tests passed on both platforms.
- Measured with Windows `WM_NCHITTEST` in an isolated profile: before the fix, the pill center returned `HTCAPTION (2)`; after the fix it returns `HTCLIENT (1)`, and the blank tab bar still returns `HTCAPTION (2)`.

### Notes

- Version bumped to `0.1.1`. After installation, **fully quit and restart Zotero** before verifying; Zotero's profile startup cache may continue serving the old plugin script after a hot install / XPI overwrite (reproduced during this investigation; clearing `startupCache` or a full restart is required for the new code to take effect).

## [0.1.0] - 2026-12-22

### Added

- **M1 MVP core**: `EventBus` (observer + cancellable / rewritable / timeout-capable interceptors), `Registry` (owner-scoped contribution points), `ServiceContainer`, `StateStore` (single writer, atomic writes, `.bak` backups, retries and degraded mode, namespace migrations), `CommandBus` (opId / audit / events), `AuditLog`, `FeatureManager` (runtime enable/disable, dependency topology, rollback on failure), `L10nService` (plugin FTL + built-in fallback strings).
- **Core domain and ports**: `Group` / `TabBinding` / `TabDescriptor` / `TabHint` / `StateFile`, `TabPort`, `StatePersistencePort`, `PrefsPort`; `ZoteroTabAdapter` (`data-id` lookup, multi-window id allocation, multi-placeholder CSS hiding), `JsonFileStore` (`state.json` / `state.bak.json` / `snapshots/`), `ZoteroPrefsPort`.
- **Feature modules**:
  - `groups-core`: group create / rename / color / sort / delete, add tabs to a group and remove them, close group and close others, focus group, undo close / delete, reconciliation across restarts (hint → tabId → fingerprint matching, orphan bindings marked).
  - `group-collapse`: optional collapse module, modes `auto` (default) / `native` / `panel` / `off`; native collapse uses hidden styles + 104px placeholder tabs to carry the collapsed pill, and on failure automatically degrades to panel-only collapse with a notice; disabling the module restores all hidden tabs.
  - `group-lock`: protects locked groups via `group:beforeClose` / `group:beforeDelete` / `tab:beforeUnbind` / `tab:beforeBind` interceptors; disabling the module removes the restrictions.
  - `diagnostics`: panel diagnostics section (environment, capabilities, state, feature modules, contribution points, recent logs and operations) + `diagnostics.export` exports a diagnostics bundle to `<data directory>/group-tab/diagnostics/`.
  - `core-ui`: app-level commands for tab selection / closing / multi-select batch close, panel size, module enable/disable, hover preview toggle, open Hub / settings, refresh, etc.
  - `settings-pane`: migrates plugin configuration into Zotero's "Settings" window (registers a separate pane via `Zotero.PreferencePanes`): sidebar position / visibility, hover preview toggle, 20 feature module toggles and their settings (collapse mode, workspace default open mode, snapshot retention count / interval, batch-open threshold, hotkey toggle, etc.), plus diagnostics export, data / log directories and version info; bridges the script and the core via `Zotero.GroupTab.preferences`.
  - `tab-menu`: native tab context menu (`Zotero.MenuManager` `main/tab`): add to group (dynamic submenu listing groups + "New group…", with the current group / locked groups disabled and suffix hints), create new group from this tab, remove from group; **supports multi-select**: after Ctrl/Shift multi-select the menu title shows the count, and operations apply to all selected tabs (batch bind / batch unbind / create one new group); locked groups are blocked as a whole with no partial changes; pinned tabs (library tabs) do not show group items; disabling the module unregisters the menu.
- **Native menu adapter**: `ZoteroNativeMenuAdapter` (`infrastructure/zotero/zotero-menu-adapter.ts`) encapsulates `MenuManager` registration / unregistration, dynamic submenu population, `_key` / `_mainKey` and FTL localization; the core exposes it as the `nativeMenu` service to features, and other features can register their own `main/tab` menus.
  - `recovery-center`: snapshots (manual / automatic / before open / before restore / on close, configurable retention count), crash detection and notice based on `session.json` markers, recovery center panel (search, snapshot restore, close / delete groups, selective restore of opened workspaces); snapshot restore only rolls back `core` (groups / bindings / layout); missing item tabs are reopened by description and rebound; provides a `snapshots` service for other features to snapshot before opening a workspace.
  - `workspaces`: saves the current window's groups as a workspace; on open, a dialog offers "replace current group tabs / append to current window" with an option to remember the choice (the default mode can also be set in panel settings), automatically snapshots before opening, and summarizes missing items; supports update, rename, delete, export JSON to `<data directory>/group-tab/workspaces/`, import JSON (duplicate names automatically get a numeric suffix).
  - `reading-queue`: saves "to read / reading / read" status per Zotero item (shared across tabs and workspaces); group cards show a progress bar and a "next item" jump; the global queue panel supports adding the current tab, changing status, removing and next item (preferring "reading").
  - `group-sort`: one-shot sort of tabs in a group by title / year / date added / reading status (panel group card dropdown, group context menu, `group.sort` command); locked groups are blocked by the `group:beforeReorder` interceptor; provides a `groupSort` service.
  - `duplicate-tabs`: detects duplicate tabs pointing to the same item within a window, offering keep one / move into the same group / keep all (ignore in this window); duplicates in locked groups are skipped with a notice; provides a `duplicates` service.
  - `batch-open`: batch-open PDFs / notes from selected items or the current collection into a new group; when over the threshold (default 20), shows a confirmation dialog first; shows progress and is cancellable; skips items with no attachments / unsupported / failed to open and summarizes; provides a `batchOpen` service.
  - `quick-switcher` + `group-hotkeys`: `Ctrl/Cmd+K` command palette to search tabs, groups, commands (optional commands with `palette: true`) and providers registered through the `palette` service (workspaces are integrated); `Alt+1…9` jumps to the corresponding group, `Ctrl+Shift+←/→` switches groups, and both can be toggled in the panel.
  - `rules`: rules engine. 10 condition fields (collections / tags / item type / author / year / journal / title / tab type / has annotations / reading status), 11 operators (is / is not / contains / does not contain / regex / greater than / less than / in / not in / exists / does not exist), condition groups `all / any` with nested groups + per-condition `not` (API / JSON); rules support priority, enable/disable, target group, actions "auto-group / suggest only"; on new tab appearance (300ms debounce) rules are evaluated and matching auto rules bind (locked groups are intercepted by `group-lock`); the panel form can create rules (multiple conditions + field-adaptive value controls), and the list supports enable/disable / move up/down / delete; commands `rules.create / update / toggle / delete / move / export / import`; provides a `rules` service.
  - `organize-wizard`: scans ungrouped tabs and gives suggestions by rule priority (dry-run preview, no state changes); the panel allows applying some or all; suggestions for locked groups are skipped with a notice; commands `wizard.preview / wizard.apply`; provides an `organizeWizard` service; depends on `rules` (disabling rules cascades to disable it).
  - `focus-mode`: focus mode (each window shows only the current group's tabs and pinned tabs, hiding other group tabs and overlay pills / color bands; separate style element `grouptab-focus-<windowId>`, not overriding collapse styles) and project switching (switch from the panel to any workspace: replace mode closes current group tabs then opens, or append mode keeps current tabs; after switching, automatically focuses the new group); group card focus button, group context menu, `focus.enter / exit / toggle / switchWorkspace` commands; provides a `focusMode` service.
  - `group-notes`: binds a Zotero note to a group as a project homepage (`ext['group-notes']`); supports binding the current note tab, creating a new project note (written to the Zotero note library and bound), opening the note (reusing an open note tab or opening a new tab and selecting it), unbinding; displayed in the group card (sidebar); deleting a group only removes the binding, not the note; commands `groupNotes.bind / create / unbind / open`; provides a `groupNotes` service.
  - `collection-sync`: associates groups with Zotero collections (`ext['collection-sync']`); opening an item tab that belongs to an associated collection automatically files it into the corresponding group (locked groups skipped); writing from a group to a collection only happens after user confirmation (create a collection or add items to an associated collection; the adapter runs in a database transaction and rolls back on failure; collections are unchanged without confirmation); group card has "Link current collection / Create collection / Write to collection / Unlink" and a confirmation dialog; commands `collectionSync.link / unlink / list / pushGroup`; provides a `collectionSync` service.
- **Ports and core extensions**: `TabPort.openTab` (opens a reader / note tab for an item and waits for the new tab), read-only `ItemPort` / `ZoteroItemAdapter` and `LibraryPort` / `ZoteroLibraryAdapter` (current selection, current collection, resolution of items to openable PDFs / notes), `ItemPort.getFacts` (item type / author / year / journal / tags / collections / has annotations, for rules and future features), `LibraryPort` extensions (collection info / top-level item resolution / create collection and add items in a transaction / create Zotero notes), `EventBus.emitAsync` (serially awaits observers, used for pre-shutdown snapshots and cleanup markers on `app:shutdown`), generic in-window selection dialog `ui/modal.ts`, core-level `PaletteRegistry` (`palette` service, features can register search providers), `GroupService.reorderGroupMembers` + `group:beforeReorder` (`group-lock` intercepts synchronously), `CommandContribution.palette` flag.
- **UI (2026-12-22 UI polish)**:
  - **Sidebar redesigned as a vertical tab bar**: collapsible group cards (collapse state synced with `group-collapse`, collapsed shows only the title row), tab rows (type icon / title / reading status dot / close on hover), ungrouped and pinned sections, search filter, empty state, drag-to-group and drag-reorder within a group, multi-select highlighting; `Ctrl/Shift` multi-select native tabs and sidebar rows, showing a multi-select action bar (add-to-group dropdown, new group, remove, close, clear).
  - **Settings moved into Zotero Settings**: new `settings-pane` module registers a settings pane; the sidebar no longer stacks module toggles and config forms; unbound / unlinked states for group-level features (project notes, collection sync, sorting) no longer take up the sidebar; actions are in the group context menu and bound / linked states show as compact rows.
  - **Hub**: interactive panels for workspaces, reading queue, rules, organize wizard, focus mode, batch open, duplicate tabs, recovery center, diagnostics, etc. moved into a modal Hub (`hub.panels` slot, open window: new features can register their own tabs), keeping the sidebar focused.
  - **Hover preview**: hovering a sidebar tab or native tab bar shows a preview card (title, type, group, author / year / journal, tags, reading status), toggleable in settings; data fetched through read-only ports and services, cached 60s.
  - **Visuals and interactions (second polish round, Chrome style)**: native group tabs are filled directly with the group color (86% blend when unselected / full color + contrasting text when selected, no more semi-transparent color bands); group pills are solid rounded pills, width adapting to the name, with a 132px placeholder when collapsed; **a single click anywhere on the pill collapses / expands** (removed the separate inner arrow button, no more double-click needed); sidebar group titles get an always-visible "⋯" menu button, group cards have a subtle group-color background; keep it clean when group-level features are not enabled.
  - **Live hover preview**: preview cards show a **live thumbnail** of the tab content (reader `<browser>` / note editor `<iframe>`, captured via `browsingContext.currentWindowGlobal.drawSnapshot`, refreshed about every 0.9s, 60s item metadata cache), with the full title wrapped (no longer truncated), author, year / journal, tags, group and reading status; while a preview is shown, Zotero's native tab title tooltip and sidebar tab title are automatically hidden to avoid duplicate information; still toggleable in settings.
  - **Native tab context menu fixes and enhancements**: fixed the "Add to group" submenu not opening at all under real mouse hover / click (root cause: the empty `<menupopup>` created by MenuManager does not open in Firefox, and Fluent `data-l10n-id` on dynamic `<menu>` elements interferes with the submenu; the adapter prefills native submenu items after `updateMenuPopup` and uses `data-gt-menu-id` + pre-translated label); submenu follows Chrome order, listing "New group…" before groups; the current group is clickable (focus group), locked groups disabled; added "Collapse / expand group", "Focus group", "Close N selected tabs" menu items, applied in batch for multi-select; real mouse clicks verified `group.create` / `group.unbindTab` audit writes.
  - **Third polish round (2026-12-22, fixes from real-device feedback)**:
    - **Icons no longer depend on external PNGs**: brand icons are embedded in the script as base64 data URLs (`src/ui/brand.ts`); the sidebar header, Hub title and Zotero settings pane navigation icons all use embedded icons, fixing blank / incomplete icons.
    - **Settings pane fully inlined**: `settings-pane` registers XHTML / CSS / script as data URLs with `Zotero.PreferencePanes` (at build time the compiled script text is injected via `virtual:pane-assets`), no longer depending on whether extra resource files inside the XPI can be read from the jar; exception fallbacks at the settings script top level and during render prevent `loadSubScript` errors from leaving the previous plugin's content showing when clicking Group Tab.
    - **Sidebar collapse deduplication and single click**: the collapsed group's "N tabs hidden" hint no longer has a second triangle arrow (plain text, still clickable to expand); clicking the group title and the whole header row collapses / expands (Chrome style; double-clicking the title still renames); when collapsed, group extra rows (project notes / collection / reading progress) are hidden.
    - **Fix for the "needs a double click" root cause**: collapse toggling always reads the current collapsed state from live state rather than the stale value captured at render time; `GroupLayer` reuses the pill DOM (not rebuilt on refresh), responds on pointerdown and swallows the following click, and likewise reads live state; rapid toggling between the native pill and the sidebar no longer produces ineffective clicks.
  - **Performance and details**: full set of inline SVG icons replaces emoji; styles use Zotero theme variables (automatic light/dark adaptation), rewrote sidebar / dialog / Hub / settings pane / preview / command palette styles; multi-select refreshes immediately, sidebar updates incrementally by structural signature (in-place update when only selection changes), and tab bar DOM changes only refresh overlay geometry, avoiding sluggishness and lost input focus from full panel rebuilds; removed sidebar tab title attributes to avoid duplication with previews.
  - Native tab bar overlay (colored group bands + clickable pills, no nodes inserted into the React tree), plugin-owned context menus (group / tab), Toast.
- **English and Chinese strings**: `src/locale/messages.ts` and `addon/locale/{en-US,zh-CN}/grouptab.ftl` (397 entries, with sync unit tests).
- **Icons**: replaced with the new Group Tab icon (48px / 96px).
- **Tests**: core, state store, command bus, feature modules (end-to-end flows based on in-memory fake `TabPort` / `ItemPort` / `LibraryPort` / `FakeMenuManager`), rule evaluation and organize wizard, focus mode / project notes / collection sync, multi-select and batch lock interception, `SelectionStore`, `PreferencesBridge`, FTL sync unit tests — 59 in total (11 files); real-machine smoke self-check (hidden pref `extensions.grouptab.m1.selfTest`, 34 steps, including pill click collapse, title / hint click collapse, no second arrow, embedded icon rendering, settings pane data URL loading, live preview thumbnails (note + PDF reader), group menu, real right-click submenu commands).

### Changed

- Version bumped to `0.1.0`; `bootstrap.js` now loads the new core entry `Zotero.GroupTab`.
- `TabPort.hideTabs` supports multiple placeholder tabs; tab type parsing now splits on `-` and takes the first segment (compatible with loading states such as `note-loading`).
- Undo close now calls `Zotero_Tabs.undoClose()` once and then polls until all tabs are restored (consistent with Zotero history entry semantics).
- `GroupService.bindTab` triggers the `tab:beforeBind` interception before removing the tab from its old group, avoiding unbinding the tab from the original group first when moving it into a locked group; added `bindTabs` / `unbindTabs` batch operations and `group.create {tabIds}`, blocked as a whole for locked groups with no partial changes.
- `ZoteroPreferencePaneAdapter` (`preferencePane` service) and `PreferencesBridge` (`preferences` service / `Zotero.GroupTab.preferences`); `SelectionStore` as the core `selection` service; `SlotId` adds `hub.panels` (contributions may carry `title` / `icon`); `UiContext` adds `openHub` / `openSettings`.
- Build outputs a second entry `addon/content/preferences.js` (settings pane script); the XPI now contains 11 files (`content/preferences.{xhtml,css,js}`). The build script compiles the settings script first, then injects XHTML / CSS / script text into the main bundle via `virtual:pane-assets`; `settings-pane` registers the pane and embedded navigation icons using data URLs.

### Fixed

- The collapsed pill did not refresh when the window was unfocused / in the background because `requestAnimationFrame` was throttled: refresh now races rAF against a timer.
- Tabs in a loading state (e.g. `note-loading`) were misclassified as the library type, so they could not be rebound after undo.
- The main window is an XHTML document where `element.tagName` is lowercase: the old sidebar used uppercase `INPUT / TEXTAREA / SELECT` to detect edit state, causing the panel to rebuild on every refresh and inputs to lose focus; now case-insensitive, combined with structural-signature incremental updates to eliminate sluggish operations.
- `<details>` panels in the Hub rendered blank in XHTML documents because the case-sensitive check did not expand them; now handled uniformly with lowercase `tagName` and the `open` attribute is set explicitly.
- Multi-select action bar buttons read the selection captured at render time, so quick operations could use a stale selection; now they read the latest selection on click, and selection changes refresh the UI immediately.
- The collapse toggle handler captured `collapsed` at render time, so clicking while an async sidebar refresh had not finished issued an ineffective toggle (appearing as "need to click twice" when rapidly switching between native pill and sidebar); now each click reads live state, and `GroupLayer` reuses the pill DOM and responds on pointerdown.
- If reading resource files inside the XPI failed, Zotero's `_loadPane` rejected the settings pane and stayed on the previous plugin's pane; now all pane resources are inlined as data URLs with script exception fallbacks.

### Notes

- Real-machine smoke tests in isolated profiles with Zotero **9.0.3** and **10.0.11**: all 34 steps passed (panel / overlay mounting, group tabs directly colored with no overlaid color bands, Hub 9 tabs and content rendering, Group Tab pane rendering in the real Zotero settings window (4 sections / 23 toggles / 3 dropdowns), sidebar and native tab hover previews (including live thumbnails 340×263, native tooltip suppression and restoration, toggle), native tab Shift/Ctrl multi-select and multi-select action bar (new group / add to group), pill click collapse / expand, sidebar synced collapse, group "⋯" menu 17 items, group creation and adding to group, real native tab context menu and submenu commands (new group, verified with real mouse clicks), native collapse and expand, lock interception, close group, undo restore, reading queue, workspace save / replace open / append / export import, snapshot and history restore, group sort, duplicate tab detection and keep one, batch open selected items, hotkeys and command palette, rules and wizard, focus mode and workspace switching, project notes, collection association / write after confirmation and create collection, module disable / re-enable, diagnostics export, state persistence, pre-exit snapshot and cleanup markers), no warn/error in logs, paths redacted; and manually confirmed via screenshots in an isolated profile the appearance of the sidebar, Hub, settings pane, colored group tabs, live preview and real right-click submenu.
- M4 (public extension API, sync adapter, shared workspaces, Zotero 7 compatibility layer and AI reference extension) was **deferred** by the user's 2026-12-22 decision to finish UI polish first; M4 is still planned as the next step.
- Not yet done: manual GUI confirmation of multi-window / disable-uninstall / light and dark themes.

## [Unreleased]

### Added

- M0 technical validation skeleton: TypeScript + esbuild build, bootstrapped `addon/` (manifest, bootstrap, prefs, icons), redacted NDJSON file logs, read-only probing of `Zotero_Tabs` and the tab bar DOM written to `<data directory>/group-tab/m0-probe.json`.
- Unit tests for log format / redaction and probe summaries; `npm run check` and `npm run pack` (produces the XPI).
- Project planning and architecture discussion drafts (2026-12-21): product plan, overall architecture, extension model, roadmap and ADRs, development log.
- Established the Feature module contract, the three extension mechanisms (contribution points / UI slots / event hooks) and the three-layer logging design.
- Added a Chinese README (`README.zh-CN.md`); `README.md` becomes the English primary document and indexes the Chinese document.
- Added `LICENSE` (full GPL-3.0 text).

### Changed

- Initial target versions changed to **Zotero 9.0 + 10.0.x**; Zotero 7 may be relaxed later through a compatibility layer.
- Collapse became a separate optional feature module `group-collapse`, supporting four modes native / panel / auto / off, and can be disabled entirely; **the default `auto` degrades automatically**.
- Clarified that v1 is local storage only + import/export; release route is GitHub first, plugin market after stabilization; repository license is **GPL-3.0**.
- Feature extensions (discussed and confirmed 2026-12-21): M1 lock groups; M2 reading queue and status, batch-open literature, duplicate tab cleanup, automatic sorting within groups, recovery center, group-number hotkeys; M3 one-click organize wizard, project switching / focus mode, project notes for groups, bidirectional collection sync; M4 AI-assisted organizing as a third-party reference extension.
- Group panel docking position confirmed: configurable left / right / bottom, default right.

### Notes

- The M0 skeleton can be built and packaged, and was verified in isolated profiles on real Zotero **9.0.3 / 10.0.8 / 10.0.11** (log persistence, probing, `tab.data` across restarts, CSS collapse hiding, badge cleanup); no installable official release has been published yet.
- Real-device confirmation: the stable tab bar attribute is `data-id` (not `data-tab-id`); the first tab has a hidden clone in `.pinned-tabs`; APIs such as `Zotero_Tabs.windowID` and `setPinned / unpin` do not exist in current 9/10, so adapters must degrade based on capability detection.
