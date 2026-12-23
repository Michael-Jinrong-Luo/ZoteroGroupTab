# 02 · Overall Architecture

> Status: Discussion draft v0.1 · 2026-12-21
> Related: [Product Plan](01-product-plan.md) · [Extension Model](03-extension-model.md) · [Roadmap and Decisions](04-roadmap-and-decisions.md)

## 1. Constraints and Baseline (Verified)

- Current stable release is **Zotero 10.0.11** (2026-12-16); Zotero 9 and 10 both use the **Firefox 140 ESR** engine; 10.0 was released on 2026-08-17.
- Since Zotero 7, plugins are bootstrapped extensions: `manifest.json` + `bootstrap.js`, managing their lifecycle through `startup / shutdown / onMainWindowLoad / onMainWindowUnload`; disabling / uninstalling does not require a restart.
- Since Zotero 8, Zotero itself and Firefox modules are fully ESM, and Bluebird has been removed; plugins still enter via `bootstrap.js` and can use `Services.scriptloader.loadSubScript()` to load bundled scripts.
- Zotero 8 added the official menu API `Zotero.MenuManager.registerMenu()`, supporting targets such as `main/tab` (main-window tab context menu), `main/library/item`, `main/library/collection`.
- Zotero 10 plugin-related changes: plugin operations can integrate with the undo stack (`saveTx({ undoAction })` / `Zotero.UndoHistory.stageAction()`); FTL registration is merged with language fallback; default `prefs.js` values disable script caching; `Zotero.DB` enables WAL; collection getters became plural after multi-select; local API supports write requests.
- Native tab capabilities (`chrome/content/zotero/tabs.js`): `Zotero_Tabs.add / close / select / move / getTabInfo / getState / restoreState / setTabData` were all verified working on Zotero 9.0.3, 10.0.8, and 10.0.11; `setPinned / unpin / addLibraryTab / getTabIDsByItemID / moveToWindow / isLibraryTab` do not exist in any of these three versions; `Zotero_Tabs.windowID` does not exist either. Tabs are stored as plain objects in `_tabs`; `getState()` writes `tab.data` into the session as well, so it can carry plugin-specific fields; the tab bar is rendered by React `<TabBar>` into `#tab-bar-container`, each tab node has a stable `data-id` attribute; `add / close / select / load` broadcast through the `tab` type of `Zotero.Notifier`, but `move` does not broadcast. See local `docs/spike-report.md` for M0 real-machine results.
- Zotero 9 has no major developer-side changes; Zotero 9 and 10 both use Firefox 140 ESR, so the **marginal cost of supporting both 9.0 and 10.0.x from the start is low**.
- Zotero 7 differences (historical note; as of 2026-12-22 it was decided not to support it, see ADR-013): based on Firefox 115; no `Zotero.MenuManager` (native context menus need manual injection / removal); plugin FTL registration uses the old mechanism (not the merged registration of 10); no Zotero 10 undo stack API; tab capabilities (pinning, moving, unloading, `tab.data` behavior) must be probed item by item and cannot be assumed to match 9/10.
- Conclusion: **target baseline is Zotero 9.0 + 10.0.x**; Zotero 7 is no longer supported (ADR-013). All dependencies on `_tabs`, React-rendered DOM, non-public `Zotero_Tabs` details, and version differences must be confined to adapters.

Research sources:
- <https://www.zotero.org/support/dev/zotero_7_for_developers>
- <https://www.zotero.org/support/dev/zotero_8_for_developers>
- <https://www.zotero.org/support/dev/zotero_9_for_developers>
- <https://www.zotero.org/support/dev/zotero_10_for_developers>
- <https://www.zotero.org/blog/zotero-7/>
- <https://www.zotero.org/support/changelog>
- <https://github.com/zotero/zotero/blob/main/chrome/content/zotero/tabs.js>

## 2. Design Principles

1. **Native tabs are the single source of truth**: the plugin does not store tab content, only binding relationships and order; when a native tab no longer exists, its binding becomes invalid or orphaned.
2. **Thin core, thick features**: the core only handles lifecycle, events, registry, service container, storage, and migrations; workspaces, rules, snapshots, and the command palette are all Features.
3. **Dependency inversion**: the domain layer does not import Zotero, DOM, or the filesystem; the core calls external capabilities through ports (Port), and adapters implement the ports.
4. **Failure isolation**: a single Feature failing to initialize, an event handler throwing, or a UI slot failing to render must not bring down the kernel or lose data.
5. **Graceful degradation**: Zotero version differences are expressed via capability detection (Capability); when a capability is missing, take a degraded path and log it, rather than hard-coding version checks.
6. **Rollback**: state writes use "temporary file + atomic replace + backup"; a snapshot is mandatory before structural migration; a failed migration enters read-only safe mode.
7. **Observability**: commands, events, state changes, and adapter degradation all have structured logs; user actions additionally have an audit log.
8. **Zero global pollution**: all CSS carries the `.gt-` prefix or is scoped under the plugin root node; DOM nodes carry `data-gt-owner`; FTL IDs carry the `grouptab-` prefix; everything is cleaned up on uninstall.

## 3. Technology Choices

| Aspect | Choice | Rationale |
| --- | --- | --- |
| Language | TypeScript (`strict: true`) | Many contracts and adapters; types are a prerequisite for long-term maintainability |
| Bundling | esbuild, single-file IIFE output `content/index.js` | Fast startup, minimal configuration; `bootstrap.js` only loads and forwards lifecycle |
| Entry | Very thin `bootstrap.js`, dynamically loads the bundle, forwards to `GroupTabKernel` | Decouples Zotero lifecycle from business logic, easy to unit test |
| UI | Native DOM / XUL + small reactive store + CSS variables; no React | Avoids conflicts with Zotero's bundled React version; the overlay needs precise DOM control |
| Localization | Fluent (`.ftl`), `zh-CN` + `en-US` | Zotero 10 already unifies plugin FTL registration and fallback |
| Testing | Vitest (domain / services / kernel with in-memory adapters) + manual smoke checklist | Ensure high coverage of pure logic first, then host integration tests |
| Quality | `tsc --noEmit`, ESLint (or Biome), `npm run check` | One pre-commit command runs typecheck, lint, and unit tests |
| Dependency policy | Zero runtime dependencies for the core; `zotero-plugin-toolkit` stays out of the core | Tool libraries often lag behind major Zotero releases; use only inside adapters when needed |

## 4. Layered Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                          Zotero 10 host                             │
│  React TabBar / Reader / Note / Library  ·  MenuManager             │
│  PreferencePanes  ·  Notifier  ·  Session  ·  IOUtils / PathUtils   │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │ native API calls                  │ events / DOM
┌───────────────┴───────────────────────────────────▼─────────────────┐
│            infrastructure adapter layer infrastructure/zotero       │
│  ZoteroTabAdapter  UIAnchorAdapter  MenuAdapter  ItemAdapter        │
│  PrefsStore  JsonFileStore  ZoteroLogger  Clock  IdGenerator        │
│  (the only place allowed to reference _tabs, #tab-bar-container,    │
│   Zotero_Tabs)                                                      │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │ Port interfaces                   │
┌───────────────┴───────────────────────────────────▼─────────────────┐
│                              kernel                                 │
│  Lifecycle  EventBus(interceptors+observers)  Registry(commands/    │
│  slots/menus/rules)  ServiceContainer  StateStore  MigrationRunner  │
│  CommandBus  Audit                                                  │
└───────────────▲───────────────────────────────────┬─────────────────┘
                │                                   │
┌───────────────┴──────────────┐   ┌────────────────▼─────────────────┐
│      core domain core/domain │   │        feature modules features/*│
│  Group  Binding  TabRef      │   │  groups-core  workspaces  rules  │
│  TabBindingService           │   │  snapshots  quick-switcher       │
│  Reconciler  UndoService     │   │  import-export  diagnostics      │
└──────────────────────────────┘   └────────────────┬─────────────────┘
                                                    │ contributions / slots
┌───────────────────────────────────────────────────▼─────────────────┐
│                        presentation layer ui/*                      │
│  TabBarGroupLayer (overlay)  GroupPanel (panel)  CommandPalette     │
│  PrefsPane  DiagnosticsPane  Toast — receives feature extensions    │
│  only through Slots                                                 │
└─────────────────────────────────────────────────────────────────────┘
```

Key rules:

- `core/` and `features/*/domain` are **forbidden** from importing `infrastructure/zotero` and `ui/`.
- Adapters only "translate": they translate Zotero objects into domain models and domain commands into native calls; they make no business decisions.
- The UI does not call `Zotero_Tabs` directly; it calls services or dispatches commands, and results flow back through store subscriptions.
- Features do not import each other's implementations directly; when they need to collaborate, they depend on interfaces exposed by the other feature via `ctx.services.provide()`, or subscribe to events.

## 5. Directory Structure (Planned)

> The paths below are rooted at the public repository root `github/`; the local development log (`docs/DEVLOG.md`) and workspace memory live outside the repository and are not published to GitHub.

```
github/                               # public repository root (ready to publish to GitHub)
├─ addon/                              # static files copied verbatim into the XPI
│  ├─ manifest.json
│  ├─ bootstrap.js                     # very thin entry: loads content/index.js, forwards lifecycle
│  ├─ prefs.js                         # default preferences extensions.grouptab.*
│  ├─ content/
│  │  ├─ index.js                      # esbuild output (IIFE)
│  │  └─ icons/
│  ├─ locale/
│  │  ├─ zh-CN/grouptab.ftl
│  │  └─ en-US/grouptab.ftl
│  └─ preferences.xhtml                # settings page fragment (XUL/XHTML)
├─ src/
│  ├─ index.ts                         # composition root: wires kernel, adapters, feature modules
│  ├─ kernel/
│  │  ├─ lifecycle.ts  event-bus.ts  registry.ts  services.ts
│  │  ├─ state-store.ts  migrations.ts  command-bus.ts  audit.ts
│  │  └─ logger.ts  errors.ts  disposables.ts
│  ├─ core/
│  │  ├─ domain/       # group.ts  binding.ts  tab-ref.ts  invariants.ts
│  │  ├─ ports.ts      # TabPort  UiPort  ItemPort  StatePort  LogPort  ClockPort
│  │  └─ services/     # group-service.ts  binding-service.ts  reconciler.ts  undo-service.ts
│  ├─ infrastructure/
│  │  ├─ zotero/       # zotero-tab-adapter.ts  ui-anchor-adapter.ts  menu-adapter.ts ...
│  │  └─ fs/           # json-file-store.ts  atomic-write.ts  log-sink.ts
│  ├─ ui/
│  │  ├─ tabbar/       # group-layer.ts  overlay-layout.ts  group-chip.ts  styles.css
│  │  ├─ panel/        # group-panel.ts  group-tree.ts  drag-controller.ts
│  │  ├─ palette/      # command-palette.ts
│  │  ├─ prefs/        # prefs-pane.ts
│  │  └─ diagnostics/  # diagnostics-pane.ts
│  └─ features/
│     ├─ groups-core/       # M1: group CRUD, joining, close whole group, undo
│     ├─ group-collapse/    # M1: optional collapse module (native visual / panel only / auto degrade / off)
│     ├─ group-lock/        # M1: lock groups, intercept close / drag-out / delete
│     ├─ diagnostics/       # M1: log viewer, capability report, diagnostics bundle export
│     ├─ workspaces/        # M2: save / reopen / update / import-export
│     ├─ snapshots/         # M2: automatic and manual snapshots, crash recovery
│     ├─ recovery-center/   # M2: close history, searchable, selective recovery
│     ├─ reading-queue/     # M2: reading status, group progress and statistics, jump to next item
│     ├─ batch-open/        # M2: batch-open collections / selected items as tabs
│     ├─ duplicate-tabs/    # M2: duplicate tab detection and cleanup
│     ├─ group-sort/        # M2: one-off sorting within a group
│     ├─ quick-switcher/    # M2: command palette
│     ├─ group-hotkeys/     # M2: group number hotkeys
│     ├─ rules/             # M3: rules engine
│     ├─ organize-wizard/   # M3: one-click organize wizard (depends on rules)
│     ├─ focus-mode/        # M3: project switching / focus mode
│     ├─ group-notes/       # M3: bind groups to project notes
│     └─ collection-sync/   # M3: two-way group ↔ collection sync
├─ tests/
│  ├─ unit/            # domain, services, kernel (in-memory adapters)
│  ├─ contract/        # adapter contract tests (mock Zotero globals)
│  └─ smoke/           # pre-release manual smoke checklist (Markdown)
├─ scripts/            # build.mjs  pack.mjs  dev.mjs
├─ docs/
├─ package.json  tsconfig.json  esbuild.config.mjs
└─ README.md  CHANGELOG.md
```

## 6. Kernel Design

### 6.1 Startup Order

```
bootstrap.startup()
  └─ load content/index.js → GroupTabKernel.boot({ rootURI, pluginID, version, reason })
       1. Read manifest / version info; probe Zotero capabilities
       2. Initialize Logger (in-memory + Zotero.debug first, then attach file sink)
       3. Initialize paths and StateStore; load state.json (fall back to .bak if needed)
       4. Run migrations (MigrationRunner: core + each Feature's migration list)
       5. Construct adapters (Tab / UI / Item / Menu / Prefs)
       6. Register core services and commands
       7. Initialize Features in dependency topological order; a single failure → mark disabled, log error, do not throw
       8. Call mountWindow(win) for already-open main windows; subscribe to window load / unload
       9. Wait for Zotero.initializationPromise and session restore → Reconciler restores bindings → emit('app:ready')
```

`shutdown()` is strictly reverse order: `app:shutdown` → unmount window UI → dispose Features in reverse order → flush state and logs → unregister Notifier / timers / styles / FTL → close file handles. **No path may throw and block shutdown**; log the exception and continue cleanup.

### 6.2 Event Bus (Two Semantics)

- **Observer**: `on(event, handler)`, for side effects (refresh UI, write logs). Dispatched synchronously, but each handler is wrapped in try/catch; returned Promises do not block other handlers, and rejections are logged.
- **Interceptor**: `before(event, handler)`, for modifying or cancelling operations. For example, `group:beforeDelete` can check whether a workspace references the group. Executed serially by `priority` from high to low; may return `{ cancel: true, reason }` or `{ patch: Partial<Payload> }`; an interceptor exceeding 200ms logs a warning and is skipped, preventing feature modules from stalling the core.
- Event names follow `domain:action` or `domain:beforeAction`; Feature custom events must be prefixed `featureId:event`. See [03-extension-model.md](03-extension-model.md) for the full catalog.

### 6.3 Registry and Command Bus

- `Registry` maintains ten contribution point types: `commands / slots / menus / paletteProviders / rulePredicates / ruleActions / exporters / importers / settingsSections / migrations`. Every contribution must carry an `owner` (Feature ID); registration returns a `Disposable`.
- `CommandBus.execute(commandId, args, context)` handles in a unified way: look up command → permission / `when` check → generate `operationId` → write audit start record → execute → record duration / result / error → emit `command:executed`. Features are not allowed to bypass CommandBus to expose user-visible operations.
- Commands may declare `undoable`; `UndoService` records the inverse operation; M1 supports undo for "close group" and "delete group" first, with more to follow.

### 6.4 Service Container

- Each Feature may call `ctx.services.provide('workspaces', impl)` in `setup(ctx)`; other Features get it via `ctx.services.get('workspaces')`. Missing optional dependencies return `undefined`, and callers must handle that.
- Service IDs use string constants + TypeScript declaration merging for type safety; service implementations must handle their own internal exceptions and must not leak host objects to callers.

## 7. Data Model

### 7.1 Entities

```ts
type GroupId = string;      // uuid
type TabId = string;        // Zotero_Tabs tab id, valid only for the current session
type WindowId = string;     // window identifier assigned by the plugin (Zotero 9/10's Zotero_Tabs has no windowID)

interface Group {
  id: GroupId;
  name: string;
  color: string;            // semantic color token (red/orange/yellow/green/blue/purple/pink/gray) or #RRGGBB
  icon?: string;            // built-in icon name or emoji
  parentId?: GroupId;       // nested groups (enabled in M2)
  order: number;            // sibling ordering
  collapsed: boolean;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

type TabKind = 'reader' | 'note' | 'library';

interface TabDescriptor {
  kind: TabKind;
  itemID?: number;          // reader / note
  title: string;            // for display and fallback matching only
  icon?: string;
  libraryState?: unknown;   // collection / search / focus state of a library tab
}

interface TabBinding {
  windowId: WindowId;
  tabId: TabId;
  groupId: GroupId;
  order: number;            // order within the group
  descriptor: TabDescriptor;
  boundAt: number;
  orphaned?: boolean;       // corresponding tab not found after restart
}

interface WorkspaceTab extends TabDescriptor {
  restore?: {
    readerState?: unknown;  // reading position / zoom / sidebar (best effort)
    noteScroll?: unknown;
  };
}

interface Workspace {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  description?: string;
  tabs: WorkspaceTab[];
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  openCount: number;
}
```

### 7.2 State File Structure

```jsonc
{
  "schemaVersion": 1,
  "revision": 42,
  "savedAt": 1790000000000,
  "core": {
    "groups": { "<uuid>": { /* Group */ } },
    "bindings": {
      "<windowId>": { "<tabId>": { /* TabBinding */ } }
    },
    "ui": { "panelWidth": 320, "collapsedWindows": [] }
  },
  "ext": {
    "workspaces": { "schemaVersion": 1, "data": { "items": {}, "order": [] } },
    "rules":      { "schemaVersion": 1, "data": { "rules": [] } },
    "snapshots":  { "schemaVersion": 1, "data": { "index": [] } }
  }
}
```

- **The core owns only `core`**; Features may only read/write `ext[featureId]` via `ctx.storage.namespace(featureId)` and cannot modify other Features' data.
- Snapshot bodies do not go into the main state file; they are stored separately as `snapshots/<id>.json`, and the main file keeps only an index to avoid bloat.
- Invariants (validated by `invariants.ts` before writing):
  1. Every `binding.groupId` must exist;
  2. At most one binding per `tabId` per window;
  3. Pinned tabs are not bound to groups;
  4. The group tree is acyclic; when deleting a group, subgroups and bindings are either handled by cascade or migrated first (decided by the `group:beforeDelete` interceptor; by default, promote to top level and keep bindings);
  5. `order` is unique and contiguous among siblings / within a group, and is normalized before writing.

### 7.3 Tab Identity and Recovery Across Restarts

Native `tabId` is a random value per session and unreliable after restart, so a **three-layer identity strategy** is used:

1. **Primary hint**: after binding, call `Zotero_Tabs.setTabData(tabId, { groupTab: { groupId, order, v: 1 } })`. `getState()` writes `tab.data` into the session, where it usually still exists after restart; `setTabData` also triggers `debounceSave()`.
2. **Descriptor fallback**: the plugin state file matches by `windowId + kind + itemID + occurrence index of the same item`; library tabs match by order within the window.
3. **Manual fallback**: bindings that still cannot be matched are marked `orphaned`, listed in the diagnostics panel, not automatically deleted, and do not block startup.

When moving across windows (`moveToWindow` / drag-to-detach), Zotero's `transfer` hook only keeps data it recognizes, so `tab.data.groupTab` may be lost; the adapter listens for tab close + new-window tab creation and correlates by `descriptor` within a short time window; if that fails, it unbinds and shows "Tab moved; group membership removed".

### 7.4 Startup Reconciler

```
Input: loaded state, current tab lists of each window
1. Clean up bindings for closed windows (may be kept as historical snapshots, not in active bindings)
2. First pass: read tab.data.groupTab; restore if groupId is valid
3. Second pass: greedily match remaining tabs and remaining bindings by (windowId, kind, itemID, index)
4. Third pass: match library tabs by window order
5. Mark remaining bindings orphaned; leave remaining tabs ungrouped
6. Normalize order for each group; emit bindings:reconciled event
```

## 8. Persistence and Migration

| Data | Location | Notes |
| --- | --- | --- |
| Groups / bindings / Feature data | `<Zotero data directory>/group-tab/state.json` | Same directory as `zotero.sqlite`, backed up / migrated with the user data directory; prefer `Zotero.DataDirectory.dir`, fall back to profile directory if not writable |
| Backup | `state.bak.json` in the same directory | Keep previous version before each successful write; on parse failure fall back automatically and log error |
| Snapshots | same directory `snapshots/<timestamp>-<kind>-<id>.json` | Retention: automatic snapshots default to 20, manual snapshots all kept by default |
| Runtime logs | same directory `logs/grouptab-YYYYMMDD.log` | NDJSON; max 2 MB per file, kept for 7 days |
| Audit log | same directory `logs/audit-YYYYMMDD.log` | NDJSON; also keep the latest 200 entries in memory for the panel |
| Settings | `extensions.grouptab.*` (`prefs.js` defaults) | Lightweight configuration only, no business data |
| Export package | user-chosen path `.grouptab.json` | Includes `formatVersion`, `appVersion`, checksum |

Write policy:

- Single-writer queue + 300ms debounce + immediate flush for critical operations (delete, restore, migration, uninstall).
- Atomic write: write `state.json.tmp` → `IOUtils.move(tmp, target, { noOverwrite: false })` (keeping `.bak` first) → update in-memory `lastSavedRevision`.
- Write failure: retry with exponential backoff 3 times; if still failing, enter `degraded` mode, show "State not saved" at the top of the UI, disallow delete-like operations, log error.
- Migration: `MigrationRunner` runs in `schemaVersion` order; automatically creates a `pre-migrate` snapshot before migrating; if any migration fails, stop, roll back in memory, start in read-only safe mode, and keep files and snapshots for diagnosis.
- **Do not write `zotero.sqlite`**: Zotero 10 has enabled WAL and officially does not recommend direct external read/write; plugin data is stored separately to avoid corrupting the main DB and sync conflicts.

## 9. Zotero Adapter Layer

### 9.1 ZoteroTabAdapter (Most Critical, Most Volatile)

Responsibilities: list / query / select / close / move / pin tabs; read tab descriptors; read/write `tab.data.groupTab`; subscribe to `tab` notifications; probe capabilities.

```ts
interface TabPort {
  listWindows(): WindowRef[];
  listTabs(windowId: WindowId): TabSnapshot[];
  getTab(windowId: WindowId, tabId: TabId): TabSnapshot | undefined;
  select(windowId: WindowId, tabId: TabId): Promise<void>;
  close(windowId: WindowId, tabIds: TabId[]): Promise<void>;
  move(windowId: WindowId, tabId: TabId, index: number): Promise<void>;
  setPinned?(windowId: WindowId, tabId: TabId, pinned: boolean): Promise<void>; // optional: no such API in current Zotero 9/10
  setGroupHint(windowId: WindowId, tabId: TabId, hint: GroupHint | null): void;
  onTabsChanged(cb: (evt: TabChangeEvent) => void): Disposable;
  capabilities: { pin: boolean; unload: boolean; moveToWindow: boolean; tabDataPersist: boolean; hideTabs: boolean };
}
```

Implementation notes:

- Get the window instance via `win.Zotero_Tabs`; prefer public methods (`getTabInfo / select / close / move / setTabData / getState`). `setPinned / unpin` do not exist in current Zotero 9/10, so pin-related functionality can only be an optional capability; when missing, disable the entry instead of throwing.
- Window identifiers are assigned by the adapter (e.g. `WeakMap<Window, WindowId>` + in-process sequence), not relying on `Zotero_Tabs.windowID` (does not exist in practice). In multi-window scenarios, window object identity is authoritative; persisted bindings do not rely on this ID being stable across restarts.
- To enumerate all tabs: `getTabInfo` does not provide a list, so only `_tabs` (private) can be read; mark this with `capabilities`; if the structure changes in a future version, degrade to only listening to `add` notifications to maintain a mirrored list, and fill it in from session data at startup.
- `move` does not trigger Notifier: the adapter uses a `MutationObserver` on tab bar order (coalesced with rAF) or wraps the `move` call to emit the `tab:moved` internal event itself; both stay inside the adapter.
- `unload` is native internal behavior (`Zotero_Tabs.unload`), called only when capability probing passes and the user explicitly triggers "Suspend group"; on failure, degrade to normal close + keep the workspace.
- Do not call `Zotero.Reader` / `Zotero.Notes` directly to open tabs; `WorkspaceService` calls `ItemPort.openTab()` uniformly, making it easier to replace the open strategy later.
- **Version adaptation table**: `zotero-9.ts` / `zotero-10.ts` only provide capability differences (menus, FTL, undo stack, tab behavior); Zotero 7 is no longer supported (ADR-013), so no `zotero-7.ts` is planned. The business layer reads only `capabilities` and does not check version numbers.
- The `hideTabs` capability indicates whether specific native tabs can be safely hidden via plugin styles (for collapse); verified on Zotero 9.0.3 / 10.0.8 / 10.0.11 that `.tabs-wrapper .tab[data-id="<tabId>"] { display: none !important; }` hides them and remains effective after React re-renders. If probing fails or the `group-collapse` module is turned off, this capability stays `false` and does not affect other features.

### 9.2 UIAnchorAdapter (Tab Bar Mounting)

- In `onMainWindowLoad`, inject into the main window: `<link rel="localization">`, the plugin `<style>`, and a root container `<div id="grouptab-root" data-gt-owner="grouptab">`.
- The native tab bar is rendered by React; **do not insert nodes into the React tree**. The group overlay is mounted inside the tab bar's outer container (the positioning parent of `#tab-bar-container`), with `pointer-events: none`; only group chips are clickable.
- Positioning: `ResizeObserver` + `MutationObserver` + `window resize` + tab scroll events, coalesced with rAF, then read `getBoundingClientRect()` of each tab DOM node, compute each group's contiguous range, and draw rounded group bands and chips.
- Tab DOM identification: verified that React `<Tab>` renders the stable attribute `data-id="<tabId>"` on `.tab` nodes (not `data-tab-id`); all selectors are centralized in `tabbar-selectors.ts`, with an adaptation table per Zotero version.
- **The first tab (library / `zotero-pane`) appears twice in the DOM**: `.pinned-tabs` always renders a hidden clone (0×0), while the visible node is in `.tabs-wrapper`. Mapping, measurement, and collapse hiding must use `.tabs-wrapper .tab[data-id]`; if library tabs are allowed to be hidden in the future, both nodes need handling; by default, library tabs should not participate in group collapse.
- **Degraded path**: if the tab bar anchor cannot be found or layout is abnormal, hide the overlay and fall back to a "group bar (standalone strip)" placed below the main window's top toolbar; functionality is unchanged, only the Chrome-style wrapping visuals are lost; log a warning, visible in the diagnostics panel.
- **Collapse is handled by the `group-collapse` module, not hard-coded in UIAnchorAdapter**: the module provides four modes: `native` (hide member tabs via styles) / `panel` (collapse only the panel and chips) / `auto` (try native first, fall back to panel) / `off` (do not register collapse UI); the stylesheet used for hiding is generated by this module and removed on disable / uninstall. `UIAnchorAdapter` only exposes `hideTabs(tabIds): boolean` and anchor measurement, and does not decide collapse strategy.

### 9.3 Other Adapters

| Adapter | Encapsulates | Notes |
| --- | --- | --- |
| `MenuAdapter` | `Zotero.MenuManager.registerMenu` for `main/tab`, `main/library/item`, `main/library/collection` | Native menu items are cleaned up automatically by Zotero on plugin uninstall; the plugin's own menus are still manually disposed |
| `ItemAdapter` | item / collection / tag / annotation queries; opening reader / note / library tabs | used by rules engine and workspaces; respects Zotero 10 plural getters (`getSelectedCollections()` etc.) |
| `PrefsAdapter` | `Zotero.Prefs.get/set` + `registerObserver` | only reads/writes `extensions.grouptab.*` |
| `JsonFileStore` | `IOUtils` / `PathUtils` atomic reads/writes, directory creation, rotation cleanup | does not use the removed `OS.File` directly |
| `ZoteroLogger` | `Zotero.debug` + `Components.utils.reportError` fallback | file sink is implemented by `FileLogSink` |

## 10. UI Structure

```
Main window
├─ Native tab bar  [Pinned tabs] [Tab A][Tab B][Tab C] ...
│    └─ #grouptab-root (overlay, pointer-events: none)
│         ├─ .gt-band × N       colored rounded group band (positioned by tab position)
│         └─ .gt-chip × N       group chip: arrow + name + member count (clickable / right-click / draggable)
├─ Group panel (collapsible on the right, draggable width, default 320px)
│    ├─ Header: search box + new group + save workspace
│    ├─ Group tree: groups / ungrouped / pinned; list of tabs in the group, draggable
│    └─ Extension area: slot "panel.global.sections" (workspaces / rules / snapshots / diagnostics)
├─ Command palette (Ctrl/Cmd+K, centered overlay)
├─ Settings page (PreferencePanes.register)
└─ Diagnostics panel (separate XUL window or in-panel tab): logs, capability probe, orphaned bindings, export diagnostics bundle
```

- All colors are defined through CSS variables `--gt-group-*`, automatically adapting to Zotero light / dark themes; group color tokens map to theme variables, and custom colors compute contrast to choose the foreground color.
- Collapse buttons, group band shrinking, and similar UI are injected by the `group-collapse` module through slots / commands; when the module is off, group chips do not show collapse arrows and the panel stays expanded.
- No global CSS reset; do not override Zotero native tab bar styles; overlay only.
- Drag and drop: M1 implements dragging inside the panel first (HTML5 drag events); dragging in the tab bar comes after M0 validates the DOM structure; both ultimately call `TabBindingService` rather than implementing business logic separately.
- Accessibility: chips and panel items are Tab-focusable, `aria-label` uses FTL; shortcut conflict detection (avoid Zotero native Cmd/Ctrl+W, Cmd/Ctrl+Shift+T, etc.).

## 11. Logging and Observability

### 11.1 Runtime Logs (Diagnostics)

```ts
logger.info('tab.bound', { opId, windowId, tabId, groupId, ms });
```

- Levels: `trace / debug / info / warn / error`; default `info`, configurable in settings; `debug` applies only to the current session (avoid long-term disk growth).
- Fields: `ts, level, scope, event, msg, data, opId, pluginVersion, zoteroVersion, windowId`.
- Sinks: `ZoteroDebugSink` (always on, visible during development), `FileSink` (NDJSON, daily + 2 MB rotation + 7-day cleanup), `MemorySink` (last 500 entries, for the diagnostics panel).
- Privacy mode: default `safe`, logs only item IDs and not titles / full paths; `full` logs titles, with a clear notice on the settings page.
- Audit log: user-visible operations are written separately to `audit-*.log`, fields `ts, opId, action, targetType, targetId, summary, ok`; separate from diagnostic logs, for "recent operations" display and issue tracing.
- Diagnostics bundle: `state.json` (redaction optional) + recent logs + capability probe + environment info, packed as zip and exported manually by the user; never uploaded automatically.

### 11.2 Development Log (Project Memory)

- Development log `DEVLOG.md`: append-only, write an entry each time a commit / deliverable step is completed (date, what was done, why, affected files, next steps, open issues). It is a local development record and is not published with the public repository.
- ADR section of `docs/04-roadmap-and-decisions.md`: architecture decision records; when a decision changes, add a new ADR, never delete old ones.
- `CHANGELOG.md`: user-facing, Keep a Changelog format.
- Project daily record: maintained locally, recording the day's decisions, progress, and open items; not published with the public repository.
- **Definition of Done (DoD)**: a new feature must include code, unit tests, logging instrumentation, extension point declarations (if introducing new contribution points), a DEVLOG entry, and a CHANGELOG entry; missing any one means not done.

## 12. Testing and Release

- **Unit tests**: domain invariants, binding service, reconciler matching algorithm, migrations, event bus (interceptor cancel / timeout / exception isolation), command bus. All use in-memory adapters, no Zotero dependency.
- **Contract tests**: reusable contract suites for `TabPort` / `StatePort`, run against both the in-memory implementation and the mock Zotero implementation; on Zotero upgrades, run contract tests first to locate breakages.
- **Manual smoke checklist** (per release candidate): fresh install, in-place upgrade, disable / enable, uninstall, restart recovery, multi-window, pinned tabs, four `group-collapse` modes (native / panel / auto / off), close whole group + undo, 200-tab performance, light/dark themes, Chinese and English, read-only data directory, corrupted state file, old-version state migration. **Run once each on 9.x and 10.x**; Zotero 7 is not supported (ADR-013).
- **Build**: `npm run build` → esbuild + copy `addon/` → `dist/`; `npm run pack` → generate `grouptab-<version>.xpi`; `npm run check` → typecheck + lint + test.
- **Versioning**: plugin SemVer; `schemaVersion` increments independently. Initial `manifest.json` sets `strict_min_version: "9.0"`, `strict_max_version: "10.0.*"`; only Zotero 9.x / 10.x supported, not relaxed to 7.
- **Release channels**: start with personal use + **GitHub Releases** distributing `.xpi`; once stable, list in the plugin marketplace (channel and review requirements to be researched then). `updates.json` is enabled after the GitHub release channel is settled (candidate hosting: GitHub Pages or repository raw URL); verify on real Zotero 9/10 before updating.
- **Repository documentation**: `README.md` is in English, with a prominent link at the top to `README.zh-CN.md`; all other repository documentation is in English. `README.zh-CN.md` keeps the complete Chinese documentation and links back to the English version. Repository license is **GPL-3.0**; the root `LICENSE` contains the full license text.

## 13. Key Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Zotero native tab bar DOM / React structure changes | Overlay misaligned or disappears | Centralized selectors + capability probing + independent group bar fallback; run smoke and contract tests on each major Zotero release |
| Private APIs such as `_tabs` change | Cannot enumerate tabs / reorder | Used in only one file; provide a "Notifier mirror only" degraded implementation; log capability probe results at startup |
| Collapse requires hiding native tabs | Native visual collapse unstable | Collapse is an optional `group-collapse` module: `native` hides member tabs via plugin styles; on failure degrade to `panel` by mode or notify; users can disable it entirely without blocking tab usage |
| Zotero 7 compatibility layer (cancelled, ADR-013) | No further investment | Only support 9.x / 10.x; capability probing is only for 9/10 minor-version differences and optional feature degradation |
| Tab identity lost across windows / restart | Group membership becomes incorrect | Three layers: `tab.data` hint + descriptor fingerprint + orphan marking; never auto-delete unmatched user data |
| State file corruption / migration failure | Users lose groups | Atomic write + `.bak` + pre-migration snapshot + read-only safe mode + diagnostics bundle |
| Sync needs underestimated | High cost of later refactoring | From M1, `StatePort` is designed for "replaceable backend + revision"; workspace import/export comes first; sync is a separate project |
| More features bloat the core | Hard to maintain | Feature contracts + contribution points + data namespace isolation; no `if (featureX)` in the core; use a "read-only statistics feature" as the extensibility acceptance test |
| Logs leak privacy | Titles / paths end up in diagnostics bundles | Default redaction mode; show content list before exporting the diagnostics bundle; never auto-upload |
| Conflicts with other Zotero plugins (also modifying tab bar) | UI overlap / errors | Independent plugin root node, CSS namespace; diagnostics panel lists installed plugins and conflict warnings; do not monkey-patch public `Zotero_Tabs` methods |
