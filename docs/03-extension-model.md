# 03 · Extension Model: Making "Open Windows" Concrete

> Status: Discussion draft v0.1 · 2026-12-21
> Related: [Architecture](02-architecture.md) · [Roadmap and Decisions](04-roadmap-and-decisions.md)

## 1. First, Clarify "Open Windows"

Here, "every feature must have an open window" is understood at two levels, both verifiable in code:

1. **Pluggable feature modules**: each feature is an independent Feature that declares what it depends on, what it provides, and where it hooks into extension points; it can be enabled, disabled, or replaced individually without modifying the kernel.
2. **Mountable UI**: the UI reserves named slots (Slot) in advance, and later features mount buttons, menu items, and panel sections into them without changing the code of existing features.

This is not "each feature pops up its own system window," nor a pile of reserved empty functions nobody uses. **An open window must have contracts, a registry, a cleanup mechanism, documentation, and tests at the same time**, otherwise it is dead code.

Criterion: when adding a feature, ideally only add a `src/features/<id>/` directory + one line in the assembly manifest; only touch the kernel when a new contribution point is needed, and then write an ADR.

**The first acceptance sample is `group-collapse`**: collapse is not written into `groups-core` or the UI adapter, but is an independent Feature. It exposes "enable / mode (native / panel / auto / off)" via `settings`, mounts the collapse button on group chips via commands and slots, and controls group band shrinking via the `tabbar.overlay` context. When it is off, core grouping functionality is completely unaffected and no collapse arrow is shown — this is an "optional feature" rather than an `if` hidden in the core.

## 2. Feature Module Contract

Each Feature default-exports (or named-exports) a `FeatureModule`:

```ts
export interface FeatureModule {
  /** Globally unique, lowercase kebab-case; also the data namespace and log scope */
  id: string;
  name: string;
  version: string;

  /** Hard dependencies: if missing or failed to initialize, this feature is not enabled */
  requires?: string[];
  /** Soft dependencies: if missing, this feature must degrade gracefully; check with ctx.services.tryGet() */
  optional?: string[];

  /** Whether enabled by default; experimental features default to false and can be enabled in settings */
  enabledByDefault?: boolean;
  experimental?: boolean;

  /** Settings for this feature; rendered automatically on the settings page, stored under extensions.grouptab.features.<id>.* */
  settings?: SettingDefinition[];

  /** Declarative contributions; may also register dynamically in setup (for runtime-dependent cases) */
  commands?: CommandContribution[];
  menus?: MenuContribution[];
  slots?: SlotContribution[];
  events?: EventHookContribution[];

  /** Imperative initialization: register services, subscribe to events, start background tasks; return a cleanup function or use ctx.disposers */
  setup(ctx: FeatureContext): void | Promise<void>;
}
```

`FeatureContext` is the kernel's only entry point for each Feature, and **does not expose kernel internals**:

```ts
export interface FeatureContext {
  readonly featureId: string;
  readonly logger: Logger;                 // logger with scope already attached
  readonly events: EventBus;               // on / once / before / emit
  readonly commands: CommandRegistry;      // register
  readonly menus: MenuRegistry;
  readonly slots: SlotRegistry;
  readonly services: ServiceContainer;     // provide / get / tryGet
  readonly storage: FeatureStorage;        // feature-specific namespace + migrations
  readonly settings: FeatureSettings;      // schema-typed read/write and subscription
  readonly l10n: L10n;                     // formatValue / formatValues
  readonly ui: UiContext;                  // toast / current window / open panel
  readonly capabilities: Capabilities;     // Zotero capability probe results
  readonly disposables: DisposableStore;   // automatically cleaned up when the feature unloads
}
```

### 2.1 Lifecycle Rules

- Initialization order: topological sort by `requires`; detect circular dependencies and refuse to start the affected features (log error, do not crash the kernel).
- Each Feature's `setup` has a 5-second timeout; timeout or throw → mark the feature `failed`, roll back its registered contribution points, other features continue.
- Unload: reverse initialization order, run `ctx.disposables` first, then the cleanup function returned by `setup`; any cleanup exception is only logged.
- After a feature is disabled, its commands, slots, menus, services, event listeners, and timers must all disappear; state data is retained in `ext[featureId]` and restored when re-enabled.
- Features must not import each other directly; only `ctx.services` and events are allowed.

### 2.2 Settings and Data

- Settings are defined declaratively: `key / type / default / label(l10n id) / description / scope('global'|'window')`; values stored in `extensions.grouptab.features.<featureId>.<key>`.
- Business data goes through `ctx.storage`:

```ts
const store = ctx.storage.namespace<WorkspaceData>('workspaces', {
  schemaVersion: 1,
  defaultData: { items: {}, order: [] },
  migrations: [
    { to: 2, migrate: (old) => ({ ...old, archived: [] }) },
  ],
});
store.get();                 // read-only snapshot
await store.update((draft) => { ... });  // immutable update; the kernel validates, persists, and logs
store.subscribe((next) => { ... });      // change notification
```

- Kernel guarantees: `update` runs serially; on throw the change is discarded; on success, writes are debounced uniformly and one `state.updated` log entry is written.
- After a feature is removed, its `ext` data is retained by default (to prevent data loss on reinstall) and can be cleaned up manually in the diagnostics panel.

## 3. Contribution Points

All contribution points have the structure `{ id, owner, priority?, when?, ... }`; `id` is unique within its category; `owner` is filled in automatically by the registry; when `when(ctx)` returns false, it is not displayed / does not participate. Registration returns a `Disposable`.

| Contribution point | Purpose | Typical registrant | Milestone |
| --- | --- | --- | --- |
| `commands` | executable commands: title, icon, `run(args, ctx)`, `when`, shortcuts, undoable or not | all features | M1 |
| `menus` | plugin-owned menus (group chip context menu, panel context menu); native menus go through `ZoteroNativeMenuAdapter` to `Zotero.MenuManager` (kernel `nativeMenu` service; features can register `main/tab` and other menus themselves, e.g. `tab-menu`) | groups, workspaces, snapshots | M1 |
| `slots` | render content into named UI slots (see Section 4); `hub.panels` are tool center tabs (contributions may carry `title` / `icon`), `panel.group.header` / `panel.group.sections` are additional controls within group cards | tool center panel, chip supplementary info | M1 |
| `events` | subscribe to or intercept core events (see Section 5) | logs, rules, snapshots | M1 |
| `settingsSections` | settings page section metadata (the settings pane is registered by the protected `settings-pane` feature through `Zotero.PreferencePanes`; each feature's config items are declared in module `settings` and automatically appear in the settings pane) | all features | M1 |
| `rulePredicates` | rule conditions: field, operator, value source, evaluation function | rules engine, third-party extensions | M3 |
| `ruleActions` | rule actions: auto-add to group, suggest adding to group, add tag (requires confirmation), etc. | rules engine | M3 |
| `exporters` / `importers` | workspace import/export formats (JSON, Markdown, BibTeX lists…) | workspaces, third-party extensions | M2 |
| `paletteProviders` | command palette search providers: given a query, return executable entries | tabs, groups, workspaces, commands | M2 |
| `tabBadges` | small badges on group chips / panel tab items (reading progress, annotation count) | reading statistics | M3 |
| `migrations` | data migration steps (usually registered internally by `ctx.storage.namespace`, not exposed separately) | kernel / all features | M1 |

> Design constraint: once a contribution point type reaches "stable" status (see Section 7), only optional fields may be added, and the meaning of existing fields may not be changed. New contribution point types must be recorded in an ADR and synchronized with the registry list in [02-architecture.md](02-architecture.md).

## 4. UI Slots

Slots are "open windows in the UI". Each slot has a stable name, a clear context type, a fixed render position, and ordering rules.

| Slot ID | Position | Context passed | Milestone |
| --- | --- | --- | --- |
| `tabbar.overlay` | inside the native tab bar overlay, above the group bands | `{ windowId, groups, rects }` | M1 |
| `tabbar.groupChip.after` | inside a group chip, after the name and count; when the chip is expanded it sits before the group's first tab; after native collapse it moves after Help in the menu bar (the same slot renders in both positions) | `{ windowId, group, members, placement }`, where `placement` is `"tabbar" \| "menubar"` | M1; `placement` added in v0.1.2 |
| `panel.group.header` | right side of each group's title row in the group panel | `{ windowId, group, members }` | M1 |
| `panel.group.sections` | bottom of the expanded group content area in the group panel | `{ windowId, group, members }` | M2 |
| `hub.panels` | left tabs and content area of the tool center (modal dialog); contributions must provide `title` (FTL ID) and optional `icon`, sorted by `priority` | `{ document, windowId, l10n, services, snapshot, execute, refresh, close }` | UI polish |
| `panel.global.sections` | legacy sidebar bottom extension area (migrated to `hub.panels`, kept for compatibility) | `{ windowId }` | M1 |
| `contextMenu.group` | plugin-owned context menu for group chips / panel group items | `{ windowId, group, target }` | M1 |
| `contextMenu.tab` | context menu for tab items in the group panel | `{ windowId, tab, binding }` | M1 |
| `palette.providers` | command palette result list | `{ query, windowId }` | M2 |
| `prefs.sections` | sections within the "Group Tab" settings panel | `{ }` | M1 |
| `statusbar.items` | bottom status area of the main window (optional, shows current group / log alerts) | `{ windowId }` | M2 |
| `diagnostics.sections` | diagnostics panel sections | `{ }` | M1 |

Render contract:

```ts
interface SlotContribution<TContext = unknown> {
  slot: SlotId;
  id: string;
  owner?: string;
  title?: string;                    // hub.panels tab title (FTL ID)
  icon?: string;                     // hub.panels icon name (ui/icons.ts)
  priority?: number;                 // higher number = further front, default 0; same priority keeps registration order
  when?: (ctx: TContext) => boolean;
  render(ctx: TContext): SlotContent;
}

type SlotContent =
  | Node
  | string
  | { node: Node; dispose?: () => void };
```

- The slot host creates the mount point `<div class="gt-slot" data-gt-slot="panel.global.sections">` and renders in priority order; on each context change only affected slots re-render.
- Slot render exceptions are caught by the host → the slot position shows an unavailable placeholder (visible only in diagnostics mode), logs error, and does not affect other slots.
- The `ctx` passed to render functions is read-only data + command IDs; it cannot modify the store directly. To make changes, call `ctx.commands.execute('group.rename', ...)` (via the `execute` provided by `UiContext`).
- All styles start with `.gt-` or are scoped under `#grouptab-root` / `.gt-panel`; no global selectors.
- All text uses FTL IDs; never hard-code Chinese or English; when slot contributors bring their own FTL, IDs must start with `grouptab-<featureId>-`.
- Other open windows (kernel services): `selection` (`SelectionService`, per-window multi-selection sets and subscriptions shared by native menus / sidebar / later batch tools), `preferencePane` (`ZoteroPreferencePaneAdapter`, features can register their own Zotero settings panes), `preferences` (`PreferencesBridge`, the settings pane script reads the localized model via `Zotero.GroupTab.preferences` and modifies general settings / module enablement / module settings / executes actions), `palette` (command palette providers), `nativeMenu` (native menu adapter). `UiContext` provides `openHub(tabId?)` and `openSettings()` for commands and features to open the tool center / settings pane. Runtime menu: `ContextMenuController.openActions(items, x, y)` (v0.1.3) accepts `{ id, label, color?, meta?, disabled?, danger?, separatorBefore?, onSelect }[]`; the host uses it to render data-driven selection menus (currently used for the menu bar "more collapsed groups" selector); it reuses the same outside-click / Esc / blur close logic and `-moz-window-dragging: no-drag` styles as registry menus.

## 5. Events and Hooks

### 5.1 Core Event Catalog (from M1)

| Event | Type | Payload | Interceptable |
| --- | --- | --- | --- |
| `app:ready` | observe | `{ capabilities }` | no |
| `app:shutdown` | observe | `{ reason }` | no |
| `window:loaded` / `window:unloaded` | observe | `{ windowId }` | no |
| `group:beforeCreate` | intercept | `{ draft: GroupDraft }` | yes (patch / cancel) |
| `group:created` | observe | `{ group }` | no |
| `group:beforeUpdate` / `group:updated` | intercept / observe | `{ groupId, patch }` / `{ group }` | the former, yes |
| `group:beforeDelete` | intercept | `{ groupId, strategy }` | yes |
| `group:beforeClose` | intercept | `{ groupId, windowId, tabIds }` | yes (`group-lock` intercepts here) |
| `group:deleted` | observe | `{ groupId, affectedBindings }` | no |
| `tab:beforeBind` | intercept | `{ windowId, tabId, groupId }` | yes |
| `tab:beforeUnbind` | intercept | `{ windowId, tabId, groupId, reason }` | yes (`group-lock` intercepts here) |
| `tab:bound` / `tab:unbound` | observe | `{ binding }` / `{ windowId, tabId, groupId }` | no |
| `tab:selected` / `tab:closed` / `tab:added` | observe | `{ windowId, tabId, ... }` | no |
| `tab:moved` | observe | `{ windowId, tabId, from, to }` | no |
| `bindings:reconciled` | observe | `{ restored, orphaned, unmatched }` | no |
| `workspace:beforeOpen` | intercept | `{ workspaceId, mode }` | yes |
| `workspace:opened` | observe | `{ workspaceId, opened, skipped }` | no |
| `state:beforeSave` / `state:saved` / `state:saveFailed` | observe | `{ revision }` / `{ revision, ms }` / `{ error }` | no |
| `migration:before` / `migration:after` / `migration:failed` | observe | `{ from, to }` | no |
| `command:executed` | observe | `{ commandId, opId, ok, ms }` | no |
| `adapter:degraded` | observe | `{ adapter, capability, fallback }` | no |

Interceptor conventions:

```ts
ctx.events.before('group:beforeDelete', async (payload) => {
  const refs = await ctx.services.get('workspaces').findByGroup(payload.groupId);
  if (refs.length && !payload.force) {
    return { cancel: true, reason: 'referenced-by-workspace' };
  }
  return { patch: { strategy: 'keep-bindings' } };
}, { priority: 50 });
```

- Returning `undefined` means allow; `{ patch }` is merged into the payload; `{ cancel: true, reason }` aborts the operation, and the command returns the unified error `CANCELLED`.
- Interceptors run serially in descending priority; each has a 200ms timeout; timeout or throw only logs and skips, without blocking the operation.
- Observer errors are isolated and never bubble to the dispatcher.

`group-lock` is the standard interceptor example: it does not modify `groups-core`, only checks the locked set on `group:beforeClose`, `group:beforeDelete`, and `tab:beforeUnbind`, returning `{ cancel: true, reason: 'group-locked' }` when it matches; once unlocked, operations pass through naturally. When the `group-lock` module is disabled, all groups become operable again.

### 5.2 Feature Custom Events

Format `featureId:event`, e.g. `rules:matched`, `workspaces:imported`. Payload types must be declared in the feature's own README or `events.ts`; cross-feature consumption may only rely on declared events.

## 6. Standard Steps for Adding a Feature

Taking "group reading statistics" (M3's `reading-stats`) as an example:

1. **Create directory**: `src/features/reading-stats/{index.ts, service.ts, domain.ts, ui.ts, grouptab-reading-stats.ftl}`.
2. **Declare module**: `index.ts` exports `FeatureModule`, `id: 'reading-stats'`, `requires: ['groups-core']`, `optional: ['workspaces']`.
3. **Implement service**: `ctx.services.provide('readingStats', impl)` in `setup(ctx)`; data via `ctx.storage.namespace('reading-stats', ...)`.
4. **Mount UI**: `slots: [{ slot: 'panel.group.header', id: 'reading-stats.badge', render: ... }]`, without modifying `group-panel.ts`.
5. **Mount commands / menus**: declare the `reading-stats.refresh` command and a group context menu item; commands automatically write audit and timing logs via `CommandBus`.
6. **Subscribe to events**: `ctx.events.on('tab:closed', ...)` to update the cache; when needed, `ctx.events.on('app:ready', ...)` for initial computation.
7. **Register in assembly**: add one line to the manifest in `src/features/index.ts`; if experimental, `experimental: true`.
8. **Add tests and logs**: unit tests for domain computation, service tests with in-memory storage, slot rendering snapshot tests; write `logger.debug/info` on key paths.
9. **Add docs and records**: update this file's slot table (if a slot was added), the development log (DEVLOG), and `CHANGELOG.md`.

Acceptance: after deleting the `reading-stats` directory and its one manifest line, the project still compiles and runs with zero changes to core files; other features are unaffected. This is the hard criterion for whether an "open window" is up to standard.

## 7. API Stability Levels

| Level | Scope | Commitment |
| --- | --- | --- |
| **Stable** | `FeatureModule`, `FeatureContext`, `ctx.storage`, `ctx.commands`, `ctx.slots`, `ctx.events.on/before/emit`, core event names and payloads, published slot IDs, `CommandBus.execute`, `Zotero.GroupTab.api` (apiVersion 1, v0.2.0) | Follows SemVer; only optional fields are added; breaking changes require a major version + migration notes |
| **Beta** | rule contribution points, import/export contribution points | May change in minor versions; changes recorded in CHANGELOG |
| **Internal** | kernel internal classes, adapter implementations, `tabbar-selectors.ts`, `ext` internal structure of `state.json` | No external commitment; `state.json` compatibility is guaranteed only through migrations |

External plugins (M4) may only access the `Zotero.GroupTab` namespace (`api` / `preferences`), must not import internal modules directly, and must not read internal state files. `api.createExtension()` returns an owned extension handle; `ext.dispose()` removes only that extension's contributions. Full interfaces, archive / sync / compatibility status are in [`m4-public-api.md`](m4-public-api.md).

M4 adds open windows (v0.2.0): `groupArchive` service and `group:beforeArchive` / `group:archived` / `group:unarchived` events; `workspaceSync` service and `workspace-sync:completed` / `workspace-sync:resolved` events; `sync.now` / `sync.configure` / `sync.resolveConflict` commands; the tool center gains **Archive** and **Workspace sync** panels (`hub.panels` slots); `workspace.putSynced` / `workspace.removeSynced` for sync adapters. The third-party example `examples/ai-organizer/` uses only the Stable `Zotero.GroupTab.api`.

v0.3.0 open windows: `group.expandSolo` (Alt + click solo expansion since v0.3.3; also a group menu entry), the `group.archiveNote` / `group:archiveNoteUpdated`, `groupArchive.open`, read-only shared workspaces (`workspace.exportShared` / `workspace.importShared`, events `workspace:shared_exported` / `workspace:shared_imported`), and the `help-onboarding` feature (`help.openGuide`, `help.showWelcome`, Guide hub slot). Archive search and optional notes are inside the existing `group-archive` feature; no core changes are needed to add more archive actions. The v0.3.3 runtime chooser (`MenuActionItem`) now receives the click event in `onSelect(event)` and supports an optional `onContextMenu(event)`; the collapsed-group `⋯ N` overflow chooser uses these for Alt + click solo expansion and right-click group actions.

v0.4.0 adds the held large hover preview: the UI setting `core.ui.previewLargeKey` (default `Tab`; chords such as `Tab+A` are accepted) and the `ui.setPreviewLargeKey` command. The preview feature reads this setting through the state store and attaches key listeners to tab content frames while the preview is showing; no new public API is required.

## 8. Guardrails (Preventing "Open" from Becoming "Uncontrolled")

- **Ownership**: every contribution item, data namespace, and log scope carries an `owner`; the diagnostics panel can list "who registered what" for conflict troubleshooting.
- **Count limits**: default limit of 200 contribution points per category; the host controls the node limit per slot render; exceeding it logs a warning.
- **No privileges**: Features cannot access `Zotero_Tabs`, `_tabs`, the filesystem, or the `Zotero.Prefs` global object; only ports exposed through `ctx` are allowed. Core code review must check this.
- **Disableable**: each Feature can be disabled individually in settings; experimental features are off by default; if the core depends on a disabled feature, startup reports a clear error rather than silently skipping it.
- **Observable**: Feature initialization time, event timing, and slot render errors all go to logs and the diagnostics panel.
- **Documentation sync**: the three tables for contribution points / slots / events are exported from constants in code, and tests verify documentation matches code (preventing doc drift).
